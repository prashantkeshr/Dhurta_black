import type { Session } from 'electron'
import { getDomain } from 'tldts-experimental'
import { matchAd } from '../adBlocker'
import { isAdsOff, noteBlocked } from '../adGuide'

// Electron keeps ONE listener per webRequest event per session: a second
// registration silently replaces the first. So everything that blocks or rewrites
// a tab's requests lives here, and nothing else may register onBeforeRequest,
// onBeforeSendHeaders or onHeadersReceived on a tab session.
//
// The switches are read live, so turning one on or off applies to open tabs.

export interface RequestPolicyDeps {
  ghost: boolean
  flag(key: string): boolean
  /** Ghost only: whether Tor carries traffic yet. */
  torReady?(): boolean
}

// Companies that sign you in on one domain for use on another.
const SAME_OWNER: RegExp[] = [
  /^(google\.[a-z.]{2,6}|youtube\.com|youtube-nocookie\.com|gstatic\.com|googleusercontent\.com|googleapis\.com|googlevideo\.com|ggpht\.com)$/,
  /^(microsoft\.com|microsoftonline\.com|live\.com|office\.com|office\.net|office365\.com|outlook\.com|sharepoint\.com|msauth\.net|msftauth\.net|skype\.com|bing\.com)$/,
  /^(facebook\.com|fbcdn\.net|instagram\.com|cdninstagram\.com|messenger\.com|whatsapp\.com)$/,
  /^(twitter\.com|x\.com|twimg\.com)$/,
  /^(github\.com|githubusercontent\.com|githubassets\.com)$/,
  /^(apple\.com|icloud\.com|cdn-apple\.com)$/,
  /^(paypal\.com|paypalobjects\.com)$/,
]

// YouTube refuses to play for people it catches blocking ads, so it is left alone.
export const NO_AD_BLOCKING = /^(youtube\.com|youtube-nocookie\.com|googlevideo\.com)$/

const _sites = new Map<string, string>()
/** Registrable domain ("a.b.co.uk" → "b.co.uk"); '' for anything that isn't a web page. */
export function siteOf(url: string): string {
  let host: string
  try {
    const u = new URL(url)
    if (!/^(https?|wss?):$/.test(u.protocol)) return ''
    host = u.hostname
  } catch { return '' }
  let site = _sites.get(host)
  if (site === undefined) {
    site = getDomain(host) || host
    if (_sites.size > 2000) _sites.clear()
    _sites.set(host, site)
  }
  return site
}

export function isThirdParty(url: string, pageUrl: string): boolean {
  const a = siteOf(url), b = siteOf(pageUrl)
  if (!a || !b || a === b) return false
  return !SAME_OWNER.some(group => group.test(a) && group.test(b))
}

/** HTTPS-Only: the https:// form of a web address, or null to leave it alone.
 *  Local development servers rarely have certificates, so they are exempt. */
export function httpsUpgrade(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:') return null
    const h = u.hostname
    if (!h.includes('.') || /^[\d.]+$/.test(h) || h.startsWith('[') || /\.(localhost|local|test|internal)$/.test(h)) return null
    u.protocol = 'https:'
    return u.toString()
  } catch { return null }
}

type AnyDetails = { url: string; resourceType: string; referrer: string; webContents?: Electron.WebContents }

/** The page a request belongs to: its tab's address, or the referrer for workers. */
function pageOf(d: AnyDetails): string {
  try { if (d.webContents && !d.webContents.isDestroyed()) return d.webContents.getURL() } catch (_) {}
  return d.referrer || ''
}

const _installed = new WeakSet<Session>()

export function installRequestPolicy(sess: Session, deps: RequestPolicyDeps): void {
  if (_installed.has(sess)) return
  _installed.add(sess)

  // Flags live in SQLite; a page can make hundreds of requests a second.
  const cache = new Map<string, { on: boolean; at: number }>()
  const on = (key: string): boolean => {
    const now = Date.now(), hit = cache.get(key)
    if (hit && now - hit.at < 400) return hit.on
    let value = false
    try { value = deps.flag(key) } catch (_) {}
    cache.set(key, { on: value, at: now })
    return value
  }
  const guardCookies = (d: AnyDetails) =>
    d.resourceType !== 'mainFrame' && (deps.ghost || on('security_cookieGuard')) && isThirdParty(d.url, pageOf(d))

  const web = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }

  // Always answer at once. Electron crashes the whole browser when a callback is
  // called after its request is gone, e.g. because the tab was closed meanwhile.
  sess.webRequest.onBeforeRequest(web, (d, callback) => {
    const decide = (): Electron.CallbackResponse => {
      // Ghost uses Tor or nothing. The tab shows a waiting page and retries (ipc.ts).
      if (deps.ghost && deps.torReady && !deps.torReady()) return { cancel: true }
      const page = pageOf(d)
      if (d.resourceType === 'mainFrame') {
        const secure = on('security_httpsOnly') ? httpsUpgrade(d.url) : null
        return secure ? { redirectURL: secure } : {}
      }
      if (!deps.ghost && !on('security_adBlocker')) return {}
      if (NO_AD_BLOCKING.test(siteOf(page)) || NO_AD_BLOCKING.test(siteOf(d.referrer))) return {}
      if (isAdsOff(siteOf(page), deps.ghost)) return {}
      const verdict = matchAd({ id: d.id, url: d.url, type: d.resourceType, page })
      if (verdict.cancel || verdict.redirectURL) noteBlocked(d.webContents)
      return verdict
    }
    let response: Electron.CallbackResponse = {}
    try { response = decide() } catch (_) { if (deps.ghost) response = { cancel: true } }
    callback(response)
  })

  sess.webRequest.onBeforeSendHeaders(web, (d, callback) => {
    const headers = d.requestHeaders
    // Matches the page-side navigator.language / doNotTrack values; a mismatch
    // between the two would itself identify the browser.
    if (deps.ghost || on('security_antiFingerprint')) {
      headers['DNT'] = '1'
      headers['Sec-GPC'] = '1'
      headers['Accept-Language'] = 'en-US,en;q=0.9'
    }
    if (guardCookies(d)) {
      for (const k of Object.keys(headers)) if (k.toLowerCase() === 'cookie') delete headers[k]
    }
    callback({ requestHeaders: headers })
  })

  sess.webRequest.onHeadersReceived(web, (d, callback) => {
    const headers = d.responseHeaders
    const names = headers ? Object.keys(headers).filter(k => k.toLowerCase() === 'set-cookie') : []
    if (!headers || !names.length || !guardCookies(d)) { callback({}); return }
    for (const k of names) delete headers[k]
    callback({ responseHeaders: headers })
  })
}
