// Per-site ad blocker switch, and the card that suggests using it when a page
// looks broken. The guess is made on this computer, from the page itself.
import type { WebContents } from 'electron'
import { getDb } from './db'
import { decrypt, encrypt } from './vault'
import { siteOf } from './net/requestPolicy'

const KEY = 'adblock_off_sites'
let offSites: Set<string> | null = null
const ghostOffSites = new Set<string>() // never written to disk

function saved(): Set<string> {
  if (offSites) return offSites
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
    offSites = new Set(JSON.parse(decrypt(row?.value) || '[]') as string[])
  } catch { offSites = new Set() }
  return offSites
}

export const adsOffSites = (): string[] => [...saved()].sort()
export const isAdsOff = (site: string, ghost: boolean): boolean => !!site && (ghost ? ghostOffSites : saved()).has(site)

export function setAdsOff(site: string, off: boolean, ghost: boolean): void {
  if (!site) return
  const set = ghost ? ghostOffSites : saved()
  if (off) set.add(site); else set.delete(site)
  if (!ghost) getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(KEY, encrypt(JSON.stringify([...set])))
}

// ── What was blocked on the page now showing in each tab ─────────────────────
interface PageState { blocked: number; url: string; loads: number[] }
const pages = new WeakMap<WebContents, PageState>()
export function noteBlocked(wc: WebContents | undefined): void {
  const p = wc && pages.get(wc)
  if (p) p.blocked++
}
export const blockedOnPage = (wc: WebContents): number => pages.get(wc)?.blocked ?? 0

// ── The card ─────────────────────────────────────────────────────────────────
export interface AdCard { title: string; hint: string; buttonLabel: string; secondLabel: string; kind: 'ads' }
interface GuideHost { ghost: boolean; isActive(): boolean; show(card: AdCard): void; hide(): void; changed(): void }

const answered = new Set<string>() // sites the user already said no to, this session
let open: { wc: WebContents; site: string; host: GuideHost; step: 'ask' | 'check' } | null = null
let checkNext: { wc: WebContents; site: string } | null = null

const REASONS: Record<string, string> = {
  ask: 'This site is asking you to turn off your ad blocker.',
  blank: 'The page came up empty, and the ad blocker stopped part of it.',
  media: 'A video on this page failed, and the ad blocker stopped part of the page.',
  reload: 'You have reloaded this page a few times, and the ad blocker stopped part of it.',
}

// Runs in an isolated world, so the page can't see it or fake its tools.
const LOOK = `(() => {
  const says = /(disabl|turn(ing)? off|paus|deactivat|switch(ing)? off|whitelist|allow)\\w*\\W+(\\w+\\W+){0,6}?ad[\\s-]?block|ad[\\s-]?block\\w*\\W+(\\w+\\W+){0,6}?(detected|enabled|disabl|turned off|active|turn off)/i
  const body = document.body
  if (!body) return ''
  const all = (body.innerText || '').trim()
  if (all.length < 1500 && says.test(all)) return 'ask'
  const seen = new Set()
  for (const [x, y] of [[.5, .5], [.5, .25], [.5, .95], [.5, .04], [.9, .9], [.1, .9]]) {
    for (let e = document.elementFromPoint(innerWidth * x, innerHeight * y); e && e !== body; e = e.parentElement) {
      if (seen.has(e)) break
      seen.add(e)
      if (e.tagName !== 'DIALOG' && e.getAttribute('role') !== 'dialog' && getComputedStyle(e).position !== 'fixed') continue
      const t = e.innerText || ''
      if (t.length < 1500 && says.test(t)) return 'ask'
    }
  }
  for (const v of document.querySelectorAll('video')) if (v.error && v.error.code > 1 && v.getBoundingClientRect().width > 150) return 'media'
  const big = [...document.querySelectorAll('img,svg,canvas,video,iframe,input,button,object,embed')].some(e => { const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 10 })
  return all.length < 5 && !big ? 'blank' : ''
})()`

/** Watch a tab for signs that blocking broke its page. */
export function watchAdTrouble(wc: WebContents, host: GuideHost): void {
  pages.set(wc, { blocked: 0, url: '', loads: [] })
  let timers: NodeJS.Timeout[] = []
  const stop = () => { timers.forEach(clearTimeout); timers = [] }

  const suggest = (reason: string) => {
    const url = wc.getURL(), site = siteOf(url)
    if (!site || !blockedOnPage(wc) || answered.has(site) || isAdsOff(site, host.ghost) || !host.isActive() || open) return
    open = { wc, site, host, step: 'ask' }
    host.show({
      kind: 'ads', title: `Is ${site} not working?`,
      hint: `${REASONS[reason]} Try once with the ad blocker off for this site.`,
      buttonLabel: 'Turn off here & reload', secondLabel: 'Not now',
    })
  }

  wc.on('did-navigate', (_e, url) => {
    const p = pages.get(wc)!, now = Date.now()
    p.loads = p.url === url ? [...p.loads.filter(t => now - t < 30_000), now] : [now]
    p.url = url
    if (open?.wc === wc) { open.host.hide(); open = null }
  })
  // Before the new page asks for anything, so its first requests are counted.
  wc.on('did-start-navigation', d => {
    if (!d.isMainFrame || d.isSameDocument) return
    stop()
    pages.get(wc)!.blocked = 0
  })
  wc.on('did-stop-loading', () => {
    stop()
    if (checkNext?.wc === wc) {
      const { site } = checkNext
      checkNext = null
      if (siteOf(wc.getURL()) !== site || !host.isActive()) return
      open = { wc, site, host, step: 'check' }
      host.show({
        kind: 'ads', title: `Ad blocker is off on ${site}`,
        hint: 'Is the page working now? If not, the ad blocker was not the cause and you can turn it back on.',
        buttonLabel: 'Works, keep it off', secondLabel: 'Turn back on',
      })
      return
    }
    const look = async () => {
      if (wc.isDestroyed() || open || !blockedOnPage(wc)) return
      const found = await wc.executeJavaScriptInIsolatedWorld(1207, [{ code: LOOK }]).catch(() => '') as string
      if (wc.isDestroyed()) return
      const reason = found || (pages.get(wc)!.loads.length >= 3 ? 'reload' : '')
      if (reason) suggest(reason)
    }
    // Twice: "please turn off your ad blocker" notices often come late.
    timers = [setTimeout(look, 2000), setTimeout(look, 7000)]
  })
  wc.once('destroyed', () => {
    stop()
    if (checkNext?.wc === wc) checkNext = null
    if (open?.wc === wc) { open.host.hide(); open = null }
  })
}

/** The other tab came to the front: the card was about the one left behind. */
export function closeAdCard(): void {
  if (!open) return
  open.host.hide()
  open = null
}

/** A button on the card. */
export function answerAdCard(action: string): void {
  const card = open
  closeAdCard()
  if (!card || card.wc.isDestroyed()) return
  const { wc, site, host, step } = card
  if (step === 'ask' && action === 'switch') {
    setAdsOff(site, true, host.ghost)
    checkNext = { wc, site }
    host.changed()
    wc.reload()
    return
  }
  answered.add(site)
  if (step === 'check' && action === 'second') {
    setAdsOff(site, false, host.ghost)
    host.changed()
    wc.reload()
  }
}
