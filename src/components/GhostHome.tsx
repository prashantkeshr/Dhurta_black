import React, { useCallback, useEffect, useRef, useState } from 'react'
import { LAND } from '../constants/land'
import { COUNTRY_POINT, TOR_EXIT_COUNTRIES } from '../constants/torCountries'
import { DHURTA_SEARCH_NOTE, SEARCH_ENGINES } from '../constants/searchEngines'
import { DEFAULT_ENGINE, searchUrl } from '../../electron/searchUrls'
import { formatBytes } from './DataUsageCard'
import { DEFAULT_LOOK, GHOST_THEMES, inkOn, lookStyle, readLook, type GhostLook } from '../constants/ghostLook'
import { useCanvas } from './omniCanvas'
import OmniTerminal, { type Command, type TermLine } from './OmniTerminal'

type Live = NonNullable<Awaited<ReturnType<typeof window.dhurta.torLive>>>
type Boot = { percent: number; summary: string }
interface Sample { down: number; up: number }

const EVERY = 2000, KEEP = 60
const api = () => window.dhurta
const names = new Intl.DisplayNames(['en'], { type: 'region' })
const country = (cc: string) => { try { return cc ? names.of(cc) ?? cc : 'Unknown place' } catch { return cc } }
const toUrl = (s: string) => /^https?:\/\//i.test(s) ? s : /^[^\s/]+\.[^\s]+$/.test(s) ? `https://${s}` : null
const speed = (n: number) => `${formatBytes(n)}/s`

/** The Ghost tab's home page: search, plus what Tor is really doing right now. */
export default function GhostHome({ onNavigate, connected }: { onNavigate: (url: string) => void; connected: boolean }) {
  const [live, setLive] = useState<Live | null>(null)
  const [boot, setBoot] = useState<Boot | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [totals, setTotals] = useState({ ghost: 0, blocked: 0, routes: 0, tabs: 0 })
  const [exit, setExit] = useState('any')
  const [busy, setBusy] = useState<'' | 'route' | 'exit'>('')
  const [lines, setLines] = useState<TermLine[]>([])
  const [engine, setEngine] = useState(DEFAULT_ENGINE)
  const [custom, setCustom] = useState('')
  const [text, setText] = useState('')
  const [look, setLook] = useState<GhostLook>(DEFAULT_LOOK)
  const unsaved = useRef<{ timer: number; save: () => void } | null>(null)
  // Dragging a slider changes the look many times a second; save once it settles.
  const changeLook = (l: GhostLook) => {
    setLook(l)
    if (unsaved.current) clearTimeout(unsaved.current.timer)
    const save = () => { unsaved.current = null; api().setSetting('ghostLook', JSON.stringify(l)) }
    unsaved.current = { save, timer: window.setTimeout(save, 300) }
  }
  useEffect(() => () => { if (unsaved.current) { clearTimeout(unsaved.current.timer); unsaved.current.save() } }, [])
  const last = useRef<{ read: number; written: number; at: number } | null>(null)
  const route = useRef('')

  const print = useCallback((kind: TermLine['kind'], t: string) => {
    const at = new Date().toLocaleTimeString([], { hour12: false })
    setLines(l => [...l, { id: (l[l.length - 1]?.id ?? 0) + 1, at, kind, text: t }].slice(-150))
  }, [])

  useEffect(() => {
    api().getSetting('searchEngine').then(v => v && setEngine(v)).catch(() => {})
    api().getSetting('customSearchUrl').then(v => setCustom(v ?? '')).catch(() => {})
    api().getSetting('torExitNode').then(v => setExit(v || 'any')).catch(() => {})
    api().getTorBootstrapProgress().then(setBoot).catch(() => {})
    api().getSetting('ghostLook').then(v => setLook(readLook(v))).catch(() => {})
    let told = -1
    const onBoot = (...a: unknown[]) => {
      const p = a[0] as Boot
      setBoot(p)
      if (p.summary && p.percent !== told) { told = p.percent; print('event', `Tor ${p.percent}%: ${p.summary}`) }
    }
    const onSetting = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.key === 'searchEngine') setEngine(d.value) }
    api().on('tor:bootstrapProgress', onBoot)
    window.addEventListener('dhurta:settingChanged', onSetting)
    print('out', 'Ghost session. Type help to see the commands.')
    return () => { api().off('tor:bootstrapProgress', onBoot); window.removeEventListener('dhurta:settingChanged', onSetting) }
  }, [print])

  useEffect(() => {
    let alive = true, timer = 0
    const tick = async () => {
      const [t, usage, blocked, routes, tabs] = await Promise.all([api().torLive(), api().getDataUsage(1), api().getBlockedCount(), api().torCircuitCount(), api().getTabs()].map(p => (p as Promise<any>).catch(() => null)))
      if (!alive) return
      setLive(t)
      setTotals({ ghost: usage?.session.ghostBytes ?? 0, blocked: Number(blocked ?? 0), routes: routes ?? 0, tabs: tabs?.filter((x: { ghost: boolean }) => x.ghost).length ?? 0 })
      if (t) {
        const now = Date.now(), p = last.current
        if (p) { const s = Math.max(.5, (now - p.at) / 1000); setSamples(l => [...l, { down: Math.max(0, t.read - p.read) / s, up: Math.max(0, t.written - p.written) / s }].slice(-KEEP)) }
        last.current = { read: t.read, written: t.written, at: now }
        const key = t.route.map((r: { country: string }) => r.country || '??').join(' > ')
        if (key && key !== route.current) { route.current = key; print('event', `Route: you > ${key} > website`) }
      } else last.current = null
      timer = window.setTimeout(tick, document.hidden ? 10_000 : EVERY)
    }
    tick()
    return () => { alive = false; clearTimeout(timer) }
  }, [print])

  const ready = connected || !!live
  const search = (q: string) => { const s = q.trim(); if (s) onNavigate(toUrl(s) ?? searchUrl(engine, s, custom)) }
  const eng = SEARCH_ENGINES.find(e => e.value === engine) ?? SEARCH_ENGINES.find(e => e.value === DEFAULT_ENGINE)!
  const chooseEngine = (v: string) => {
    setEngine(v); api().setSetting('searchEngine', v)
    window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: 'searchEngine', value: v } }))
  }
  const newRoute = async () => {
    setBusy('route')
    const r = await api().torNewnym().catch(e => ({ success: false, error: String(e) }))
    setBusy('')
    if (!ready || !r.success) throw new Error(ready ? r.error ?? 'Tor did not answer.' : 'Tor is still connecting.')
    return 'New identity. The next page you open takes a new route.'
  }
  const chooseExit = async (code: string) => {
    const c = TOR_EXIT_COUNTRIES.find(x => x.code === code)
    if (!c) throw new Error(`Choose one of: ${TOR_EXIT_COUNTRIES.map(x => x.code.toLowerCase()).join(', ')}`)
    setExit(code); setBusy('exit')
    print('event', ready ? 'Tor restarts to change the exit country. This takes up to a minute.' : 'Saved.')
    const r = await api().setExitNode(code === 'any' ? null : code)
    setBusy('')
    if (!r.success) throw new Error(r.error ?? 'Tor could not use that country.')
    return code === 'any' ? 'Sites can see any country.' : `Sites will see you in ${c.label}.`
  }
  const act = (p: Promise<string>) => p.then(t => print('ok', t), e => print('bad', e instanceof Error ? e.message : String(e)))

  const commands: Record<string, Command> = {
    search: { help: 'search <words>: search through Tor', run: a => { if (!a) return 'Add what to search for.'; search(a) } },
    open: { help: 'open <site>: open a page through Tor', run: a => { const u = toUrl(a); if (!u) return 'Add a site, like example.com.'; onNavigate(u) } },
    newid: { help: 'take a new route', run: newRoute },
    exit: { help: 'exit <code>: country sites see, or any', run: a => chooseExit(a.toLowerCase() === 'any' ? 'any' : a.toUpperCase()) },
    status: { help: 'what is protected now', run: () => ready ? `Tor connected, ${live?.circuits ?? 0} routes open, ${formatBytes(totals.ghost)} loaded in Ghost tabs.` : `Tor is connecting, ${boot?.percent ?? 0}%.` },
    check: { help: 'ask the Tor Project if it works', run: () => onNavigate('https://check.torproject.org') },
  }

  const hops = live?.route ?? []
  const exitName = hops.length ? country(hops[hops.length - 1].country) : null

  return (
    <div className="ghost-home relative h-full w-full select-none overflow-hidden" style={lookStyle(look)} data-ghost-home>
      <div aria-hidden className="ghost-glow" />
      {look.area === 'page' && <Rain look={look} />}
      <div className="ghost-scroll relative h-full overflow-y-auto">
      <GlowControl look={look} onChange={changeLook} />
      <div className="relative mx-auto flex max-w-[1240px] flex-col gap-8 px-6 pb-12 pt-10">
        <header className="flex flex-col items-center gap-5">
          <div className="flex items-center gap-4">
            <img src="./dhurta-mark.png" alt="" draggable={false} className="h-14 w-14 object-contain" style={{ filter: 'drop-shadow(0 0 12px rgb(240 96 116 / .35))' }} />
            <div>
              <h1 className="font-display text-[26px] font-medium leading-tight">Ghost mode</h1>
              <p role="status" className="mt-0.5 flex items-center gap-2 text-[13px] text-text-dim">
                <i className={`h-2 w-2 rounded-full ${ready ? 'bg-success' : 'animate-pulse bg-warning'}`} />
                {ready ? 'Connected through Tor. Nothing you do here is remembered.' : `Connecting to Tor, ${boot?.percent ?? 0}%. Pages wait until it is ready.`}
              </p>
            </div>
          </div>
          <form className="w-full max-w-[680px]" onSubmit={e => { e.preventDefault(); search(text) }}>
            <div className="ghost-search flex h-12 items-center gap-2 rounded-xl pl-3 pr-1.5">
              <img src={eng.logo} alt="" className="h-5 w-5 shrink-0 object-contain" />
              <select value={engine} onChange={e => chooseEngine(e.target.value)} aria-label="Search engine" className="h-8 max-w-[130px] shrink-0 rounded-md bg-surface-2 text-[12px] text-text-dim outline-none">
                {SEARCH_ENGINES.map(e => <option key={e.value} value={e.value} className="bg-surface-2 text-text">{e.label}</option>)}
              </select>
              <span aria-hidden className="omni-ink font-mono text-[15px]">&gt;</span>
              <input autoFocus value={text} onChange={e => setText(e.target.value)} spellCheck={false} autoComplete="off" aria-label="Search or enter address" placeholder="Search privately or type an address" className="min-w-0 flex-1 bg-transparent font-mono text-[14px] text-text outline-none placeholder:text-muted" />
              <button type="submit" className="ghost-btn">Search</button>
            </div>
            {engine === 'dhurta' && <p role="note" title={DHURTA_SEARCH_NOTE} className="mt-2.5 text-center text-[12px] text-text-dim">Runs on your device. For your privacy, not every site shows up in the results.</p>}
          </form>
        </header>

        <section data-ghost-route>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto">Your route through Tor</h2>
            <label className="flex items-center gap-2 text-[12px] text-text-dim">Sites see
              <select value={exit} disabled={busy === 'exit'} onChange={e => act(chooseExit(e.target.value))} className="h-[34px] rounded-[9px] bg-surface-2 px-2.5 text-[12px] text-text">
                {TOR_EXIT_COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            </label>
            <button type="button" className="ghost-btn" disabled={!ready || !!busy} onClick={() => act(newRoute())}>{busy === 'route' ? 'Changing…' : 'New identity'}</button>
          </div>
          <div className="relative mt-4">{look.area === 'map' && <Rain look={look} />}<RouteMap hops={hops.map(h => h.country)} ink={inkOn(look.main)} /></div>
          <Hops hops={hops} ready={ready} ink={inkOn(look.main)} />
          {hops.length > 0 && <p className="mt-4 text-[12px] text-text-dim" data-route-note>{live?.inUse ? 'The route your last page took. Another site can take a different one.' : 'A route Tor has ready. The page you open can take a different one.'}</p>}
        </section>

        <section className="ghost-panel">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="mr-auto">What sites see</h2>
            <button type="button" className="ghost-btn" disabled={!ready} onClick={() => onNavigate('https://check.torproject.org')}>Check with the Tor Project</button>
          </div>
          <dl className="mt-4 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-5">
            {[
              ['Your address', !ready ? 'Nothing yet' : exitName && live?.inUse ? `Hidden. The last site saw ${exitName}` : 'Hidden'],
              ['Your device', 'Disguised'],
              ['WebRTC', 'Off, so it can’t leak your address'],
              ['Cookies', 'Gone when you close the tab'],
              ['Saved on this computer', 'No history or cookies'],
            ].map(([k, v]) => <div key={k}><dt className="text-[12px] text-text-dim">{k}</dt><dd className="mt-1 text-[13px] leading-snug">{v}</dd></div>)}
          </dl>
          <p className="mt-4 text-[12px] text-text-dim">Signing in to a site still tells it who you are.</p>
        </section>

        <div className="grid gap-5 lg:grid-cols-3">
          <section className="ghost-panel" data-ghost-traffic><h2>Traffic through Tor</h2><Traffic samples={samples} /></section>

          <section className="ghost-panel" data-ghost-session>
            <h2>This session</h2>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-6">
              {[
                [formatBytes(totals.ghost), 'loaded in Ghost tabs'], [totals.blocked.toLocaleString(), 'ads and trackers blocked, all tabs'],
                [String(totals.routes), totals.routes === 1 ? 'identity used' : 'identities used'], [String(totals.tabs), totals.tabs === 1 ? 'Ghost tab open' : 'Ghost tabs open'],
              ].map(([n, l]) => <div key={l} className="flex flex-col-reverse justify-end"><dt className="mt-1 text-[12px] leading-snug text-text-dim">{l}</dt><dd className="font-mono text-[24px] font-semibold leading-none">{n}</dd></div>)}
            </dl>
          </section>

          <section className="ghost-panel flex flex-col"><h2 className="mb-3">Command line</h2><div className="min-h-0 flex-1"><OmniTerminal lines={lines} commands={commands} print={print} clear={() => setLines([])} /></div></section>
        </div>
      </div>
      </div>
    </div>
  )
}

const COLOURS = [['bg', 'Background'], ['glow', 'Top glow'], ['side', 'Side glow'], ['digits', 'Numbers'], ['main', 'Map and buttons']] as const
const AMOUNTS = [['glowAmount', 'Top glow', 'Off'], ['sideAmount', 'Side glow', 'Off'], ['digitsAmount', 'Numbers', 'Off'], ['speed', 'Number speed', 'Still']] as const
const AREAS = [['map', 'Behind the map'], ['page', 'Whole page'], ['off', 'Off']] as const

function GlowControl({ look, onChange }: { look: GhostLook; onChange: (l: GhostLook) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', out); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('pointerdown', out); window.removeEventListener('keydown', esc) }
  }, [open])
  const title = (t: string) => <p className="mb-2 mt-5 text-[12px] font-semibold">{t}</p>
  return (
    <div ref={box} className="absolute right-5 top-4 z-10" data-glow>
      <button type="button" className="ghost-btn" aria-expanded={open} onClick={() => setOpen(o => !o)}>Adjust glow</button>
      {open && (
        <div role="group" aria-label="Adjust how this page looks" className="absolute right-0 top-[calc(100%+8px)] max-h-[calc(100vh-236px)] w-[300px] overflow-y-auto rounded-xl border border-border bg-surface-2 p-4 text-[12px] shadow-2xl">
          <p className="mb-2 font-semibold">Theme</p>
          <div className="grid grid-cols-3 gap-2">
            {GHOST_THEMES.map(({ name, colours }) => {
              const on = COLOURS.every(([k]) => look[k] === colours[k])
              return (
                <button key={name} type="button" aria-pressed={on} onClick={() => onChange({ ...look, ...colours })} className="flex h-9 items-center gap-2 rounded-lg border px-2" style={{ background: colours.bg, color: '#f2f4f8', borderColor: on ? colours.main : 'rgb(var(--color-border))', boxShadow: on ? `0 0 0 1px ${colours.main}` : undefined }}>
                  <i className="h-3 w-3 shrink-0 rounded-full" style={{ background: colours.main }} />{name}
                </button>
              )
            })}
          </div>
          {title('Colours')}
          {COLOURS.map(([k, label]) => (
            <label key={k} className="flex h-9 items-center justify-between">{label}
              <input type="color" value={look[k]} onChange={e => onChange({ ...look, [k]: e.target.value })} className="h-7 w-11 cursor-pointer rounded border border-border bg-transparent p-0.5" />
            </label>
          ))}
          {title('Strength and speed')}
          {AMOUNTS.map(([k, label, zero]) => (
            <label key={k} className="mb-3 block">
              <span className="flex justify-between"><span>{label}</span><span className="font-mono text-text-dim">{look[k] ? `${look[k]}%` : zero}</span></span>
              <input type="range" min={0} max={100} step={5} value={look[k]} onChange={e => onChange({ ...look, [k]: Number(e.target.value) })} className="mt-1.5 w-full" />
            </label>
          ))}
          <label className="flex h-9 items-center justify-between">Show numbers
            <select value={look.area} onChange={e => onChange({ ...look, area: e.target.value as GhostLook['area'] })} className="h-8 rounded-md bg-surface-3 px-2 text-text">
              {AREAS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <button type="button" className="ghost-btn mt-4 w-full" onClick={() => onChange(DEFAULT_LOOK)}>Reset to default</button>
        </div>
      )}
    </div>
  )
}

/** Falling hex digits, behind the map or the whole page. Still when the system asks for less motion. */
function Rain({ look }: { look: GhostLook }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const now = useRef(look)
  now.current = look
  useEffect(() => {
    const cv = ref.current, c = cv?.getContext('2d'), box = cv?.parentElement
    if (!cv || !c || !box) return
    const CELL = 20, calm = matchMedia('(prefers-reduced-motion: reduce)')
    let drops: number[] = [], timer = 0
    const step = () => {
      c.globalCompositeOperation = 'destination-out'; c.fillStyle = 'rgb(0 0 0 / .08)'; c.fillRect(0, 0, cv.width, cv.height)
      c.globalCompositeOperation = 'source-over'; c.font = '13px "JetBrains Mono Variable", Consolas, monospace'; c.fillStyle = now.current.digits
      drops.forEach((y, i) => {
        c.fillText(Math.floor(Math.random() * 16).toString(16).toUpperCase(), i * CELL, y * CELL)
        drops[i] = y * CELL > cv.height && Math.random() > .95 ? 0 : y + 1
      })
    }
    const size = () => {
      cv.width = box.clientWidth; cv.height = box.clientHeight
      const rows = cv.height / CELL
      drops = Array.from({ length: Math.ceil(cv.width / CELL) }, () => (Math.random() * 2 - 1) * rows)
      for (let i = 0; i < 40; i++) step() // start already filled
    }
    // A step every 330 ms at the slowest, every 50 ms at the fastest.
    const loop = () => { const { speed } = now.current; if (speed && !document.hidden && !calm.matches) step(); timer = window.setTimeout(loop, 330 - speed * 2.8) }
    size(); loop()
    const ro = new ResizeObserver(() => { if (cv.width !== box.clientWidth || cv.height !== box.clientHeight) size() }); ro.observe(box)
    return () => { ro.disconnect(); clearTimeout(timer) }
  }, [])
  // A new colour applies at once, also to digits that are standing still.
  useEffect(() => {
    const cv = ref.current, c = cv?.getContext('2d')
    if (cv && c) { c.globalCompositeOperation = 'source-in'; c.fillStyle = look.digits; c.fillRect(0, 0, cv.width, cv.height) }
  }, [look.digits])
  return <div aria-hidden data-rain={look.area} style={{ opacity: look.digitsAmount / 100 }} className={`pointer-events-none absolute inset-x-0 ${look.area === 'map' ? 'ghost-rain-map -inset-y-4' : 'inset-y-0'}`}><canvas ref={ref} className="absolute left-0 top-0" /></div>
}

/** The world, with the relays your pages pass through. */
function RouteMap({ hops, ink }: { hops: string[]; ink: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useCanvas(ref, 300, (c, w, h, p, moving, t) => {
    const TOP = 76, BOTTOM = -52
    const X = (lon: number) => ((lon + 180) / 360) * w, Y = (lat: number) => ((TOP - lat) / (TOP - BOTTOM)) * h
    const cell = Math.max(1.5, (w / 240) * .6)
    c.fillStyle = `rgb(${p.main} / .26)`
    for (const [lat, lon] of LAND) if (lat <= TOP && lat >= BOTTOM) c.fillRect(X(lon) - cell / 2, Y(lat) - cell / 2, cell, cell)
    // Relays in the same country sit side by side.
    const seen: Record<string, number> = {}
    const pts = hops.flatMap((cc, i) => { const q = COUNTRY_POINT[cc]; if (!q) return []; const n = seen[cc] = (seen[cc] ?? 0) + 1; return [{ x: X(q[1]) + (n - 1) * 16, y: Y(q[0]) + (n - 1) * 5, i }] })
    pts.slice(1).forEach((b, k) => {
      const a = pts[k], mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - Math.min(60, Math.abs(a.x - b.x) / 3 + 12)
      c.strokeStyle = `rgb(${p.text} / .7)`; c.lineWidth = 1.6; c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(mx, my, b.x, b.y); c.stroke()
      if (moving) { const f = (t / 1800 + k / 2) % 1, u = 1 - f; c.fillStyle = `rgb(${p.text})`; c.beginPath(); c.arc(u * u * a.x + 2 * u * f * mx + f * f * b.x, u * u * a.y + 2 * u * f * my + f * f * b.y, 2.6, 0, 7); c.fill() }
    })
    for (const q of pts) {
      c.fillStyle = `rgb(${q.i === 2 ? p.exit : p.main})`; c.strokeStyle = `rgb(${p.surface})`; c.lineWidth = 2; c.beginPath(); c.arc(q.x, q.y, 8, 0, 7); c.fill(); c.stroke()
      c.fillStyle = ink; c.font = '600 10px "JetBrains Mono Variable", Consolas, monospace'; c.textAlign = 'center'; c.fillText(String(q.i + 1), q.x, q.y + 3.5)
    }
  })
  return <canvas ref={ref} className="ghost-map relative block w-full" role="img" aria-label={hops.length ? `World map. Your route goes through ${hops.map(country).join(', ')}.` : 'World map. No route yet.'} />
}

const KNOWS = ['Knows you, not the site', 'Knows neither', 'Knows the site, not you']

function Hops({ hops, ready, ink }: { hops: Live['route']; ready: boolean; ink: string }) {
  const line = <svg aria-hidden viewBox="0 0 40 4" preserveAspectRatio="none" className="mt-[9px] hidden h-1 min-w-[12px] flex-1 sm:block"><path d="M0 2H40" stroke="rgb(var(--omni) / .6)" strokeWidth="2" vectorEffect="non-scaling-stroke" className={`ghost-hop ${hops.length ? 'ghost-hop-on' : ''}`} /></svg>
  const end = (t: string) => <span className="shrink-0 font-mono text-[13px]">{t}</span>
  return (
    <div className="mt-5 flex flex-col items-start gap-3 sm:flex-row sm:gap-2" data-hops={hops.length}>
      {end('You')}
      {(hops.length ? hops.slice(0, 3) : [null, null, null]).map((h, i) => (
        <React.Fragment key={i}>
          {line}
          <div className="min-w-0 max-w-[150px]">
            <p className="flex items-center gap-1.5 text-[13px]"><b className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full font-mono text-[10px]" style={{ color: ink, background: i === 2 ? 'rgb(var(--color-neon))' : 'rgb(var(--omni))' }}>{i + 1}</b><span className="truncate">{h ? country(h.country) : ready ? 'Choosing…' : 'Waiting…'}</span></p>
            <p className="mt-1 text-[11px] leading-snug text-text-dim">{KNOWS[i]}</p>
            {h?.name && <p className="mt-0.5 truncate font-mono text-[11px] text-muted" title={`Relay ${h.name}`}>{h.name}</p>}
          </div>
        </React.Fragment>
      ))}
      {line}
      {end('Website')}
    </div>
  )
}

/** Speed over the last two minutes. */
function Traffic({ samples }: { samples: Sample[] }) {
  const [at, setAt] = useState<number | null>(null)
  const W = 300, H = 120, peak = Math.max(1024, ...samples.map(s => Math.max(s.down, s.up)))
  const x = (i: number) => W - (samples.length - 1 - i) * (W / (KEEP - 1)), y = (v: number) => H - 2 - (v / peak) * (H - 8)
  const path = (k: keyof Sample) => samples.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(s[k]).toFixed(1)}`).join('')
  const s = samples[at ?? samples.length - 1]
  const UP = '#C07F3C', DOWN = '#2BA98A'
  return (
    <div className="mt-3">
      <div className="flex gap-6">
        {([['Down', DOWN, s?.down], ['Up', UP, s?.up]] as const).map(([l, c, v]) => (
          <p key={l} className="text-[12px] text-text-dim"><span className="flex items-center gap-1.5"><i className="h-[3px] w-3 rounded" style={{ background: c }} />{l}</span><span className="mt-0.5 block font-mono text-[17px] text-text">{speed(v ?? 0)}</span></p>
        ))}
      </div>
      <div className="relative mt-3" onPointerLeave={() => setAt(null)} onPointerMove={e => {
        const r = e.currentTarget.getBoundingClientRect(), i = samples.length - 1 - Math.round((1 - (e.clientX - r.left) / r.width) * (KEEP - 1))
        setAt(i >= 0 && i < samples.length ? i : null)
      }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[130px] w-full" role="img" aria-label={`Traffic through Tor. Now ${speed(samples[samples.length - 1]?.down ?? 0)} down, ${speed(samples[samples.length - 1]?.up ?? 0)} up.`}>
          {[.5, 1].map(f => <path key={f} d={`M0 ${y(peak * f)}H${W}`} stroke="rgb(var(--color-border))" vectorEffect="non-scaling-stroke" />)}
          <path d={`M0 ${H - 1}H${W}`} stroke="rgb(var(--color-muted))" vectorEffect="non-scaling-stroke" />
          {samples.length > 1 && <>
            <path d={`${path('down')}L${W} ${H}L${x(0)} ${H}Z`} fill={DOWN} opacity=".16" />
            <path d={path('up')} fill="none" stroke={UP} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <path d={path('down')} fill="none" stroke={DOWN} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </>}
          {at !== null && <path d={`M${x(at)} 0V${H}`} stroke="rgb(var(--color-text))" vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="absolute left-0 top-0 bg-surface/80 pr-1 font-mono text-[11px] text-text-dim">{speed(peak)}</span>
      </div>
      <p className="mt-1.5 flex justify-between text-[11px] text-text-dim"><span>2 minutes ago</span><span>{at !== null ? `${(samples.length - 1 - at) * EVERY / 1000} seconds ago` : 'now'}</span></p>
    </div>
  )
}
