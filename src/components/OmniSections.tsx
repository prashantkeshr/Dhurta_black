import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdBlockStatus, DataUsage, DhurtaAPI, TransparencyData } from '../types'
import { DNS_PROVIDERS } from '../constants/dnsProviders'
import { Toggle } from './panels/PanelKit'
import { formatBytes } from './DataUsageCard'

const api = () => window.dhurta
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** Runs `load` now and every `ms` while the section is on the page. */
function usePoll(load: () => void, ms: number) {
  useEffect(() => { load(); const t = setInterval(load, ms); return () => clearInterval(t) }, [load, ms])
}

// ── Privacy controls ─────────────────────────────────────────────────────────

interface Shared { ipRotation: boolean; antiFingerprint: boolean; blockWebRTC: boolean; autoClean: boolean }
interface ControlsProps {
  settings: Shared
  busy: string | null
  vpnBusy: boolean
  vpnMsg: string
  onToggle: (id: 'antiFingerprint' | 'blockWebRTC' | 'autoClean', on: boolean) => void
  onVpn: (on: boolean) => void
  notify: (key: string, value: string) => void
}
interface Control { title: string; desc: string; on: boolean; control: React.ReactNode }

const GROUP_ART: Record<string, React.ReactNode> = {
  Trackers: <><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>,
  Identity: <><path d="M4 9c3-2 13-2 16 0-.3 5-2.6 8-5 8-1.5 0-1.9-1.5-3-1.5S10.5 17 9 17c-2.4 0-4.7-3-5-8z" /><path d="M8 11.5h2M14 11.5h2" /></>,
  Connection: <><rect x="5" y="10.5" width="14" height="9" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  Traces: <><path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7" /></>,
}

/** Every privacy switch of the browser in one place. They change the same settings as the Security panel and Settings. */
export function PrivacyControls({ settings, busy, vpnBusy, vpnMsg, onToggle, onVpn, notify }: ControlsProps) {
  const [ads, setAds] = useState<AdBlockStatus | null>(null)
  const [vals, setVals] = useState<Record<string, string>>({})
  const loadAds = useCallback(() => { api()?.adBlockStatus().then(setAds).catch(() => {}) }, [])

  useEffect(() => {
    if (!window.dhurta) return
    loadAds()
    const keys = ['security_cookieGuard', 'security_httpsOnly', 'doh_provider', 'incinerateDays']
    Promise.all(keys.map(k => api().getSetting(k))).then(v => setVals(Object.fromEntries(keys.map((k, i) => [k, v[i] ?? ''])))).catch(() => {})
    const onChange = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail
      setVals(v => ({ ...v, [key]: value }))
      if (key === 'security_adBlocker') loadAds()
    }
    window.addEventListener('dhurta:settingChanged', onChange)
    api().on('ads:changed', loadAds as never)
    return () => { window.removeEventListener('dhurta:settingChanged', onChange); api().off('ads:changed', loadAds as never) }
  }, [loadAds])

  const flag = (key: string, label: string) => <Toggle checked={vals[key] === 'true'} onChange={on => notify(key, String(on))} label={label} />
  const own = (id: 'antiFingerprint' | 'blockWebRTC' | 'autoClean', label: string) =>
    <Toggle checked={settings[id]} disabled={busy === id} onChange={on => onToggle(id, on)} label={label} />
  const dns = vals.doh_provider || 'off', days = vals.incinerateDays || '0'

  const groups: { name: string; items: Control[] }[] = [
    { name: 'Trackers', items: [
      { title: 'Ad blocker', desc: 'Stops ads and trackers before they load. If a page breaks, turn it off for that site in the Security panel.', on: !!ads?.on,
        control: <Toggle checked={!!ads?.on} disabled={!ads} onChange={on => { setAds(a => a && { ...a, on }); notify('security_adBlocker', String(on)); api().setAdBlock(on).then(loadAds) }} label="Ad blocker" /> },
      { title: 'Cookie guard', desc: 'Blocks cookies from other companies inside the page you visit.', on: vals.security_cookieGuard === 'true', control: flag('security_cookieGuard', 'Cookie guard') },
    ] },
    { name: 'Identity', items: [
      { title: 'Free VPN', desc: vpnBusy ? 'Working on it…' : vpnMsg || 'Sites see another address instead of yours.', on: settings.ipRotation,
        control: <Toggle checked={settings.ipRotation} disabled={vpnBusy} onChange={onVpn} label="Free VPN" /> },
      { title: 'Fingerprint protection', desc: 'Disguises your graphics, drawing and sound details. For new and reloaded pages.', on: settings.antiFingerprint, control: own('antiFingerprint', 'Fingerprint protection') },
      { title: 'WebRTC leak block', desc: 'Keeps your real address from leaking. Browser calls stop working.', on: settings.blockWebRTC, control: own('blockWebRTC', 'WebRTC leak block') },
    ] },
    { name: 'Connection', items: [
      { title: 'HTTPS only', desc: 'Asks for the encrypted version of every page.', on: vals.security_httpsOnly === 'true', control: flag('security_httpsOnly', 'HTTPS only') },
      { title: 'Encrypted DNS', desc: 'Hides which sites you look up from your internet provider.', on: dns !== 'off', control: (
        <select aria-label="Encrypted DNS" value={dns} className="omni-select !w-[118px] shrink-0" onChange={e => {
          const p = DNS_PROVIDERS.find(x => x.value === e.target.value)!
          notify('doh_provider', p.value); notify('doh_url', p.url)
        }}>{DNS_PROVIDERS.map(p => <option key={p.value} value={p.value}>{p.value === 'off' ? 'Off' : p.label}</option>)}</select>
      ) },
    ] },
    { name: 'Traces', items: [
      { title: 'Clean up closed tabs', desc: 'Deletes cookies and site storage when a tab closes. You will be signed out.', on: settings.autoClean, control: own('autoClean', 'Clean up closed tabs') },
      { title: 'Delete old history', desc: 'Older pages are deleted as soon as you choose.', on: days !== '0', control: (
        <select aria-label="Delete history older than" value={days} className="omni-select !w-[118px] shrink-0" onChange={e => { notify('incinerateDays', e.target.value); api().setIncinerate(Number(e.target.value)) }}>
          <option value="0">Never</option>
          {[1, 7, 30, 90].concat([1, 7, 30, 90, 0].includes(Number(days)) ? [] : [Number(days)]).map(d => <option key={d} value={d}>After {plural(d, 'day')}</option>)}
        </select>
      ) },
    ] },
  ]
  const all = groups.flatMap(g => g.items), on = all.filter(i => i.on).length

  return (
    <div data-controls>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <p className="omni-num text-[40px] font-semibold leading-none text-text">{on}<span className="text-[20px] text-text-dim"> of {all.length} on</span></p>
        <div className="flex min-w-[220px] flex-1 gap-1 pb-1.5" role="img" aria-label={`${on} of ${all.length} privacy controls are on`}>
          {all.map(i => <span key={i.title} title={`${i.title}: ${i.on ? 'on' : 'off'}`} className={`h-2.5 flex-1 rounded-[3px] transition-colors ${i.on ? 'omni-fill' : 'bg-surface-3'}`} />)}
        </div>
      </div>
      <div className="mt-7 grid grid-cols-1 gap-x-10 gap-y-8 md:grid-cols-2">
        {groups.map(g => (
          <div key={g.name}>
            <h3 className="flex items-center gap-2.5 border-b border-border/60 pb-2.5 text-[13px] font-semibold text-text">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="omni-ink">{GROUP_ART[g.name]}</svg>
              {g.name}<span className="ml-auto text-[12px] font-normal tabular-nums text-text-dim">{g.items.filter(i => i.on).length} of {g.items.length}</span>
            </h3>
            <ul className="mt-4 space-y-5">
              {g.items.map(i => (
                <li key={i.title} className="flex items-start gap-4">
                  <div className="min-w-0 flex-1"><p className="text-[13px] font-medium text-text">{i.title}</p><p className="mt-0.5 text-[12px] leading-relaxed text-text-dim">{i.desc}</p></div>
                  <div className="pt-0.5">{i.control}</div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Connection web ───────────────────────────────────────────────────────────

interface WebSite { host: string; requests: number; others: { host: string; requests: number }[]; more: number }
interface WebNode { x: number; y: number; r: number; host: string; requests: number; site: string; own: boolean }

const MAX_SITES = 6, MAX_OTHERS = 9

/** You in the middle, your open sites around you, and every other server those sites talk to. */
export function ConnectionWeb() {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  const [sites, setSites] = useState<WebSite[] | null>(null)
  const [hover, setHover] = useState<WebNode | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.max(300, el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  usePoll(useCallback(async () => {
    if (!window.dhurta) return
    try {
      const tabs = (await api().getTabs()).filter(t => !t.ghost && /^https?:/.test(t.url))
      const bySite = new Map<string, Map<string, number>>()
      await Promise.all(tabs.map(async t => {
        const site = hostOf(t.url), hosts = bySite.get(site) ?? new Map<string, number>()
        bySite.set(site, hosts)
        for (const r of await api().getRequests(t.id)) { const h = hostOf(r.url); if (h) hosts.set(h, (hosts.get(h) ?? 0) + 1) }
      }))
      setSites([...bySite].map(([host, hosts]) => {
        const others = [...hosts].filter(([h]) => h !== host).sort((a, b) => b[1] - a[1]).map(([h, requests]) => ({ host: h, requests }))
        return { host, requests: hosts.get(host) ?? 0, others: others.slice(0, MAX_OTHERS), more: Math.max(0, others.length - MAX_OTHERS) }
      }).sort((a, b) => b.others.length - a.others.length).slice(0, MAX_SITES))
    } catch { /* tab closed while reading */ }
  }, []), 3000)

  const H = 400, cx = width / 2, cy = H / 2
  const nodes = useMemo(() => {
    const out: WebNode[] = [], n = sites?.length ?? 0
    sites?.forEach((s, i) => {
      // One site sits beside you; more spread around, wide rather than tall like the panel.
      const a = n === 1 ? 0 : -Math.PI / 2 + Math.PI / Math.max(2, n) + (i * 2 * Math.PI) / n
      const sx = cx + Math.cos(a) * width * .24, sy = cy + Math.sin(a) * H * .25
      out.push({ x: sx, y: sy, r: 11, host: s.host, requests: s.requests, site: s.host, own: true })
      const spread = n === 1 ? 2.3 : Math.min(2.2, (2 * Math.PI) / n + .35)
      s.others.forEach((o, j) => {
        const b = a + (s.others.length === 1 ? 0 : (j / (s.others.length - 1) - .5) * spread)
        const reach = j % 2 ? .86 : 1
        out.push({
          x: Math.min(width - 12, Math.max(12, sx + Math.cos(b) * width * .2 * reach)), y: Math.min(H - 12, Math.max(12, sy + Math.sin(b) * H * .24 * reach)),
          r: 3.5 + Math.min(5, Math.sqrt(o.requests) * .8), host: o.host, requests: o.requests, site: s.host, own: false,
        })
      })
    })
    return out
  }, [sites, width, cx])

  const others = new Set(sites?.flatMap(s => s.others.map(o => o.host))).size, more = sites?.reduce((n, s) => n + s.more, 0) ?? 0
  const siteNodes = nodes.filter(n => n.own)
  const dim = (site: string) => hover && hover.site !== site ? .18 : 1

  return (
    <div data-web>
      <p className="text-[13px] leading-relaxed text-text-dim">
        {!sites ? 'Looking at your open tabs…' : sites.length === 0 ? 'Open a website in another tab and it appears here, with every server it talks to.'
          : <><span className="font-semibold text-text">{plural(sites.length, 'open site')}</span> {sites.length === 1 ? 'talks' : 'talk'} to <span className="font-semibold text-text">{plural(others + more, 'other server')}</span>. Point at a dot to see its name.</>}
      </p>
      <div ref={box} className="relative mt-4 overflow-hidden rounded-xl bg-surface-2/50" style={{ height: H }} onMouseLeave={() => setHover(null)}>
        <svg width={width} height={H} role="group" aria-label="Map of the servers your open sites talk to">
          {[.24, .44].map(k => <ellipse key={k} cx={cx} cy={cy} rx={width * k} ry={H * (k + .01)} fill="none" className="stroke-border/60" strokeDasharray="2 6" />)}
          {siteNodes.map(s => (
            <g key={s.host} style={{ opacity: dim(s.host), transition: 'opacity .15s' }}>
              <line x1={cx} y1={cy} x2={s.x} y2={s.y} stroke="rgb(var(--omni) / .7)" strokeWidth="2" className="omni-flow" />
              {nodes.filter(n => !n.own && n.site === s.host).map(n => <line key={n.host} x1={s.x} y1={s.y} x2={n.x} y2={n.y} stroke="rgb(var(--color-muted) / .45)" strokeWidth="1" />)}
            </g>
          ))}
          <circle cx={cx} cy={cy} r="21" className="fill-surface" stroke="rgb(var(--omni))" strokeWidth="2" />
          <image href="./dhurta-mark-64.png" x={cx - 14} y={cy - 14} width="28" height="28" />
          {nodes.map(n => (
            <g key={`${n.site} ${n.host}`} tabIndex={0} role="img" aria-label={`${n.host}, ${plural(n.requests, 'request')}${n.own ? '' : `, contacted by ${n.site}`}`} style={{ opacity: dim(n.site), transition: 'opacity .15s', outline: 'none' }}
              onMouseEnter={() => setHover(n)} onFocus={() => setHover(n)} onBlur={() => setHover(null)}>
              <circle cx={n.x} cy={n.y} r={Math.max(13, n.r + 5)} fill="transparent" />
              <circle cx={n.x} cy={n.y} r={n.r} fill={n.own ? 'rgb(var(--omni))' : 'rgb(var(--color-surface))'} stroke={n.own ? 'rgb(var(--color-surface))' : 'rgb(var(--color-text-dim))'} strokeWidth={hover === n ? 3 : 2} />
            </g>
          ))}
          {siteNodes.map(s => (
            <text key={s.host} x={s.x} y={s.y + (s.y < cy ? -18 : 28)} textAnchor="middle" className="pointer-events-none fill-text text-[12px] font-semibold" stroke="rgb(var(--color-surface2))" strokeWidth="4" paintOrder="stroke" style={{ opacity: dim(s.host) }}>
              {s.host.length > 26 ? `${s.host.slice(0, 25)}…` : s.host}
            </text>
          ))}
        </svg>
        {hover && !hover.own && (
          <div role="status" className="pointer-events-none absolute z-10 max-w-[260px] rounded-lg border border-border bg-surface-2 px-3 py-2 text-[12px] shadow-lg"
            style={{ ...(hover.x > width / 2 ? { right: width - hover.x + 14 } : { left: hover.x + 14 }), top: Math.min(H - 62, Math.max(6, hover.y - 24)) }}>
            <p className="break-all font-semibold text-text">{hover.host}</p>
            <p className="text-text-dim">{plural(hover.requests, 'request')} from {hover.site}</p>
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[12px] text-text-dim">
        <span className="flex items-center gap-2"><span aria-hidden className="omni-fill h-3 w-3 rounded-full" />A site you have open</span>
        <span className="flex items-center gap-2"><span aria-hidden className="h-2.5 w-2.5 rounded-full border-2 border-text-dim" />Another server it uses. Bigger means more requests</span>
        <span>{more > 0 && `${more.toLocaleString()} quieter ones not drawn. `}Ghost tabs are never shown.</span>
      </div>
    </div>
  )
}

// ── What was blocked ─────────────────────────────────────────────────────────

const KINDS: Record<string, string> = {
  script: 'Scripts', image: 'Images and pixels', xhr: 'Background requests', xmlhttprequest: 'Background requests', fetch: 'Background requests', sub_frame: 'Embedded frames', subFrame: 'Embedded frames',
  stylesheet: 'Styles', ping: 'Tracking pings', media: 'Video and sound', font: 'Fonts', websocket: 'Live connections', webSocket: 'Live connections',
}
const MINUTES = 30

function RankBars({ rows, empty }: { rows: [string, number][]; empty: string }) {
  const top = Math.max(1, ...rows.map(r => r[1]))
  if (!rows.length) return <p className="mt-2 text-[12px] text-muted">{empty}</p>
  return (
    <ul className="mt-3 space-y-2.5">
      {rows.map(([name, n]) => (
        <li key={name} title={`${name}: ${n.toLocaleString()}`}>
          <div className="flex justify-between gap-3 text-[12px]"><span className="truncate text-text">{name}</span><span className="shrink-0 tabular-nums text-text-dim">{n.toLocaleString()}</span></div>
          <span className="omni-fill mt-1 block h-1.5 rounded-r-[4px]" style={{ width: `max(2px, ${(n / top) * 100}%)` }} />
        </li>
      ))}
    </ul>
  )
}

const rank = (names: string[], keep: number) => {
  const m = new Map<string, number>()
  for (const n of names) if (n) m.set(n, (m.get(n) ?? 0) + 1)
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, keep)
}

export function BlockedReport({ total }: { total: number }) {
  const [log, setLog] = useState<Awaited<ReturnType<DhurtaAPI['getBlockedLog']>>>([])
  const [hover, setHover] = useState<number | null>(null)
  usePoll(useCallback(() => { api()?.getBlockedLog().then(setLog).catch(() => {}) }, []), 3000)

  const perMinute = useMemo(() => {
    const now = Date.now(), out = Array<number>(MINUTES).fill(0)
    for (const e of log) { const ago = Math.floor((now - e.timestamp) / 60_000); if (ago >= 0 && ago < MINUTES) out[MINUTES - 1 - ago]++ }
    return out
  }, [log])
  const max = Math.max(4, ...perMinute)
  const when = (i: number) => i === MINUTES - 1 ? 'in the last minute' : `${plural(MINUTES - 1 - i, 'minute')} ago`

  return (
    <div data-blocked>
      <p className="omni-num text-[32px] font-semibold leading-none text-text">{total.toLocaleString()}</p>
      <p className="mt-1.5 text-[12px] text-text-dim">ads and trackers blocked since you opened Dhurta</p>
      <div className="mt-6 flex gap-2">
        <div className="flex h-[92px] w-6 shrink-0 flex-col justify-between text-right text-[11px] leading-none tabular-nums text-text-dim"><span>{max}</span><span>0</span></div>
        <div className="min-w-0 flex-1">
          <div className="relative flex h-[92px] items-end gap-[2px] border-b border-border" onMouseLeave={() => setHover(null)}>
            {perMinute.map((n, i) => (
              <button key={i} type="button" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} aria-label={`${n} blocked ${when(i)}`}
                className="flex h-full min-w-0 flex-1 cursor-default items-end focus-visible:outline-none">
                <span className="omni-bar block w-full rounded-t-[3px]" style={{ height: n ? `max(3px, ${(n / max) * 100}%)` : 0, opacity: hover === null || hover === i ? 1 : .45 }} />
              </button>
            ))}
            {hover !== null && (
              <span role="status" className="pointer-events-none absolute -top-1 z-[2] -translate-y-full whitespace-nowrap rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-[12px] text-text-dim shadow-lg"
                style={hover > MINUTES / 2 ? { right: `${(1 - (hover + 1) / MINUTES) * 100}%` } : { left: `${(hover / MINUTES) * 100}%` }}><b className="font-semibold text-text">{perMinute[hover]}</b> blocked {when(hover)}</span>
            )}
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-text-dim"><span>30 minutes ago</span><span>now</span></div>
        </div>
      </div>
      <div className="mt-7 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
        <div className="min-w-0"><h3 className="text-[12px] font-medium text-text-dim">Who was stopped</h3><RankBars rows={rank(log.map(e => hostOf(e.url)), 5)} empty="Nobody yet." /></div>
        <div className="min-w-0"><h3 className="text-[12px] font-medium text-text-dim">What it was</h3><RankBars rows={rank(log.map(e => KINDS[e.type] ?? 'Other'), 5)} empty="Nothing yet." /></div>
      </div>
      <p className="mt-5 text-[12px] text-text-dim">The chart and lists cover the latest 200. They are kept in memory only and vanish when you close Dhurta.</p>
    </div>
  )
}

// ── Activity over 90 days ────────────────────────────────────────────────────

const LEVELS = [0, .28, .5, .74, 1]
const localDay = (d: string) => new Date(`${d}T12:00:00`)

export function ActivityMap() {
  const [data, setData] = useState<DataUsage | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  usePoll(useCallback(() => { api()?.getDataUsage(90).then(setData).catch(() => {}) }, []), 15_000)
  if (!data) return <p className="text-[12px] text-muted">Reading the counter…</p>

  const days = data.daily, lead = days.length ? (localDay(days[0].day).getDay() + 6) % 7 : 0
  const max = Math.max(1, ...days.map(d => d.bytes)), weeks = Math.ceil((lead + days.length) / 7)
  const level = (b: number) => b === 0 ? 0 : 1 + Math.min(3, Math.floor(Math.sqrt(b / max) * 4))
  const used = days.filter(d => d.bytes > 0), best = used.reduce((a, d) => (d.bytes > a.bytes ? d : a), used[0])
  const fmt = (d: string) => localDay(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  const byWeekday = Array.from({ length: 7 }, (_, w) => days.reduce((n, d) => n + ((localDay(d.day).getDay() + 6) % 7 === w ? d.bytes : 0), 0))
  const topWeekday = Math.max(1, ...byWeekday)
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const shown = hover === null ? null : days[hover]
  const cell = (b: number): React.CSSProperties => level(b) ? { background: `rgb(var(--omni) / ${LEVELS[level(b)]})` } : { background: 'rgb(var(--color-surface3) / .7)' }

  return (
    <div data-activity>
      <p className="omni-num text-[32px] font-semibold leading-none text-text">{plural(used.length, 'day')}</p>
      <p className="mt-1.5 text-[12px] text-text-dim">with browsing in the last 90{best && `. Busiest: ${fmt(best.day)}, ${formatBytes(best.bytes)}`}</p>
      <div className="mt-6 flex gap-2">
        <div className="grid shrink-0 grid-rows-7 gap-[4px] pt-[20px] text-[11px] leading-none text-text-dim">{names.map((n, i) => <span key={n} className="flex items-center">{i % 2 ? '' : n}</span>)}</div>
        <div className="min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
          <div className="grid h-[20px] text-[11px] leading-none text-text-dim" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
            {Array.from({ length: weeks }, (_, w) => {
              const first = days[Math.max(0, w * 7 - lead)], before = w ? days[Math.max(0, (w - 1) * 7 - lead)] : null
              const m = (d?: { day: string } | null) => d ? localDay(d.day).toLocaleDateString(undefined, { month: 'short' }) : ''
              return <span key={w} className="whitespace-nowrap">{m(first) !== m(before) && (w > 0 || lead < 4) ? m(first) : ''}</span>
            })}
          </div>
          <div className="grid grid-flow-col grid-rows-7 gap-[4px]" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
            {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
            {days.map((d, i) => (
              <span key={d.day} role="img" aria-label={`${fmt(d.day)}: ${formatBytes(d.bytes)}`} onMouseEnter={() => setHover(i)}
                className={`h-[18px] rounded-[4px] ${hover === i ? 'ring-2 ring-text' : ''}`} style={cell(d.bytes)} />
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex min-h-[18px] flex-wrap items-center justify-between gap-3 text-[12px] text-text-dim">
        <span role="status">{shown ? <><b className="font-semibold text-text">{formatBytes(shown.bytes)}</b> · {fmt(shown.day)} · {plural(shown.requests, 'request')}</> : 'Point at a day for its numbers'}</span>
        <span className="flex items-center gap-1.5">Less {LEVELS.map((a, i) => <span key={a} aria-hidden className="h-3 w-3 rounded-[3px]" style={i ? { background: `rgb(var(--omni) / ${a})` } : { background: 'rgb(var(--color-surface3) / .7)' }} />)} More</span>
      </div>
      <h3 className="mt-7 text-[12px] font-medium text-text-dim">By day of the week</h3>
      <ul className="mt-3 grid grid-cols-7 gap-2">
        {names.map((n, i) => (
          <li key={n} title={`${n}: ${formatBytes(byWeekday[i])}`} className="text-center text-[11px] text-text-dim">
            <span className="flex h-[64px] items-end justify-center"><span className="omni-bar block w-full max-w-[28px] rounded-t-[4px]" style={{ height: byWeekday[i] ? `max(3px, ${(byWeekday[i] / topWeekday) * 100}%)` : 0 }} /></span>
            <span className="mt-1.5 block border-t border-border pt-1.5">{n}</span><span className="block tabular-nums text-text">{byWeekday[i] ? formatBytes(byWeekday[i]) : '–'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ── What is kept on this computer ────────────────────────────────────────────

export function KeptHere({ data }: { data: TransparencyData | null }) {
  const [sites, setSites] = useState<{ domain: string; cookies: number }[] | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const load = useCallback(() => { api()?.getCookieDomains().then(setSites).catch(() => {}) }, [])
  usePoll(load, 10_000)

  const total = sites?.reduce((n, s) => n + s.cookies, 0) ?? 0, top = Math.max(1, ...(sites ?? []).map(s => s.cookies))
  const clear = async (domain: string) => { setAsking(null); if (domain === '*') await api().clearCookies(); else await api().clearDomainData(domain); load() }
  const facts: [string, string, string][] = [
    ['Pages in history', (data?.history.count ?? 0).toLocaleString(), data?.history.sealed ? 'Encrypted, and the key is locked to your computer account' : 'Encrypted'],
    ['Cookies', total.toLocaleString(), `From ${plural(sites?.length ?? 0, 'site')}`],
    ['Bookmarks', (data?.bookmarks.count ?? 0).toLocaleString(), 'Never uploaded'],
    ['Extensions', (data?.extensions.count ?? 0).toLocaleString(), data?.extensions.names.slice(0, 2).join(', ') || 'None installed'],
    ['Size of all of it', formatBytes((data?.dbSizeKb ?? 0) * 1024), 'History, bookmarks and settings in one file'],
    ['Sent to Dhurta', '0', 'No account, no telemetry'],
  ]
  return (
    <div data-kept className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-2">
      <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-6">
        {facts.map(([k, v, note]) => <div key={k} className="min-w-0"><dt className="text-[12px] text-text-dim">{k}</dt><dd className="omni-num mt-1 text-[24px] font-semibold leading-tight text-text">{v}</dd><dd className="mt-0.5 text-[12px] leading-relaxed text-text-dim">{note}</dd></div>)}
      </dl>
      <div className="min-w-0">
        <div className="flex min-h-[30px] items-center justify-between gap-3">
          <h3 className="text-[12px] font-medium text-text-dim">Sites that keep the most cookies</h3>
          {total > 0 && (asking === '*'
            ? <span className="text-[12px] text-text">Clear all? You will be signed out everywhere. <button type="button" className="ml-2 text-danger hover:underline" onClick={() => clear('*')}>Clear</button><button type="button" className="ml-3 text-text-dim hover:underline" onClick={() => setAsking(null)}>Keep</button></span>
            : <button type="button" className="omni-btn" onClick={() => setAsking('*')}>Clear all cookies</button>)}
        </div>
        {sites?.length === 0 && <p className="mt-2 text-[12px] text-muted">No cookies are stored.</p>}
        <ul className="mt-3 space-y-3">
          {sites?.slice(0, 7).map(s => (
            <li key={s.domain} className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-3 text-[12px]"><span className="truncate text-text" title={s.domain}>{s.domain}</span><span className="tabular-nums text-text-dim">{s.cookies}</span></div>
                <span className="omni-fill mt-1 block h-1.5 rounded-r-[4px]" style={{ width: `max(2px, ${(s.cookies / top) * 100}%)` }} />
              </div>
              {asking === s.domain
                ? <button type="button" className="w-[92px] shrink-0 text-right text-[12px] text-danger hover:underline" onClick={() => clear(s.domain)} onBlur={() => setAsking(null)}>Yes, clear it</button>
                : <button type="button" className="w-[92px] shrink-0 text-right text-[12px] text-text-dim hover:text-text hover:underline" aria-label={`Clear ${s.domain}`} onClick={() => setAsking(s.domain)}>Clear</button>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
