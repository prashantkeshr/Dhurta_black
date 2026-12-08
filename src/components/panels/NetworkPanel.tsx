import React, { useEffect, useMemo, useState } from 'react'
import type { RequestEntry } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, EmptyState } from './PanelKit'
import { MethodBadge } from './InterceptorPanel'
import Icon from '../ui/Icon'
import { useTabRequests } from '../../hooks/useTabRequests'

type Filter = 'all' | 'doc' | 'js' | 'css' | 'xhr' | 'img' | 'media' | 'font' | 'ws' | 'err'
const FILTERS: { id: Filter; label: string; match: (r: RequestEntry) => boolean }[] = [
  { id: 'all',   label: 'All',   match: () => true },
  { id: 'doc',   label: 'Doc',   match: r => r.type === 'mainFrame' || r.type === 'subFrame' },
  { id: 'xhr',   label: 'Fetch', match: r => r.type === 'xhr' || r.type === 'fetch' },
  { id: 'js',    label: 'JS',    match: r => r.type === 'script' },
  { id: 'css',   label: 'CSS',   match: r => r.type === 'stylesheet' },
  { id: 'img',   label: 'Img',   match: r => r.type === 'image' },
  { id: 'media', label: 'Media', match: r => r.type === 'media' },
  { id: 'font',  label: 'Font',  match: r => r.type === 'font' },
  { id: 'ws',    label: 'WS',    match: r => r.type === 'webSocket' },
  { id: 'err',   label: 'Errors', match: r => !!r.error || (r.status ?? 0) >= 400 },
]

const SHORT_TYPE: Record<string, string> = {
  mainFrame: 'doc', subFrame: 'frame', script: 'js', stylesheet: 'css', xhr: 'xhr', fetch: 'fetch',
  image: 'img', media: 'media', font: 'font', webSocket: 'ws', ping: 'ping', cspReport: 'csp', object: 'obj', other: 'other',
}

// One token colour per resource type — used by the waterfall and the legend.
const TYPE_TONE: Record<string, string> = {
  mainFrame: 'accent', subFrame: 'accent', script: 'warning', stylesheet: 'purple', image: 'info',
  media: 'info', font: 'purple', xhr: 'secondary', fetch: 'secondary', webSocket: 'success',
}
const tone = (r: RequestEntry) => (r.error || (r.status ?? 0) >= 400 ? 'danger' : TYPE_TONE[r.type] ?? 'muted')
const rgb = (t: string, a = 1) => `rgb(var(--color-${t}) / ${a})`

const WINDOW_S = 60

interface Props { activeTabId: number }

/** Network: live request-rate chart, filterable list with a real waterfall, request timing detail. */
export default function NetworkPanel({ activeTabId }: Props) {
  const [paused, setPaused] = useState(false)
  const [requests, setRequests] = useTabRequests(activeTabId, { paused, cap: 1000 })
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sort, setSort] = useState<'time' | 'type' | 'path' | 'status' | 'duration'>('time')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => { setSelectedId(null) }, [activeTabId])

  // Keep the chart anchored to "now" and grow in-flight bars. Ticks only while
  // something is happening, so an idle panel costs nothing.
  const lastActivity = requests.length ? Math.max(...requests.slice(-50).map(r => r.end ?? r.timestamp)) : 0
  const pending = requests.some(r => r.end === undefined)
  useEffect(() => {
    if (paused) return
    const live = pending || Date.now() - lastActivity < WINDOW_S * 1000
    if (!live) return
    const id = setInterval(() => setNow(Date.now()), pending ? 250 : 1000)
    return () => clearInterval(id)
  }, [paused, pending, lastActivity])

  const matcher = FILTERS.find(f => f.id === filter)!.match
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = requests.filter(r => matcher(r) && (!q || r.url.toLowerCase().includes(q) || r.method.toLowerCase().includes(q) || String(r.status ?? '').startsWith(q)))
    if (sort === 'time') return list
    const dur = (r: RequestEntry) => (r.end ?? now) - r.timestamp
    return [...list].sort((a, b) =>
      sort === 'type' ? a.type.localeCompare(b.type)
      : sort === 'status' ? (a.status ?? 0) - (b.status ?? 0)
      : sort === 'duration' ? dur(b) - dur(a)
      : pathOf(a.url).localeCompare(pathOf(b.url)))
  }, [requests, matcher, query, sort, now])

  // Waterfall window spans the visible requests. Requests still open after
  // 10 s (long-polls, sockets, streams) don't stretch it — their bars simply
  // run off the right edge — so normal requests stay readable.
  const t0 = visible.length ? Math.min(...visible.map(r => r.timestamp)) : 0
  const tEnd = visible.length
    ? Math.max(...visible.map(r => r.end ?? (r.type === 'webSocket' || now - r.timestamp > 10_000 ? r.timestamp : now)))
    : 0
  const span = Math.max(1, tEnd - t0)

  const stats = useMemo(() => {
    const done = requests.filter(r => r.end !== undefined && !r.error)
    const bytes = requests.reduce((n, r) => n + (r.fromCache ? 0 : r.size ?? 0), 0)
    const avg = done.length ? done.reduce((n, r) => n + (r.end! - r.timestamp), 0) / done.length : 0
    const errors = requests.filter(r => r.error || (r.status ?? 0) >= 400).length
    return { bytes, avg, errors, cached: requests.filter(r => r.fromCache).length }
  }, [requests])

  const selected = requests.find(r => r.id === selectedId) ?? null

  return (
    <Panel>
      <PanelHeader
        title="Network"
        icon={<Icon src="sidebar/network" size={18} />}
        actions={<>
          <IconBtn label={paused ? 'Resume recording' : 'Pause recording'} onClick={() => setPaused(p => !p)} active={!paused}>
            <span aria-hidden className={`block h-2.5 w-2.5 rounded-full ${paused ? 'border border-muted' : 'bg-danger'}`} />
          </IconBtn>
          <IconBtn label="Clear log" onClick={() => { setRequests([]); setSelectedId(null) }}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden><circle cx="8" cy="8" r="6" /><path d="M3.8 12.2l8.4-8.4" /></svg>
          </IconBtn>
        </>}
      />

      {/* Filters + search */}
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-2">
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Filter by URL, method or status…"
          aria-label="Filter requests"
          spellCheck={false}
          className="h-7 w-full rounded-md border-[0.5px] border-border bg-obsidian px-2 font-mono text-[11px] text-text outline-none placeholder:text-muted focus:border-accent"
        />
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(f => {
            const n = f.id === 'all' ? requests.length : requests.filter(f.match).length
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={`h-5 shrink-0 rounded px-1.5 font-mono text-[10px] transition-colors ${filter === f.id ? 'bg-secondary-tint text-secondary' : 'bg-surface-3 text-muted hover:text-text'} ${f.id === 'err' && n ? '!text-danger' : ''}`}
              >{f.label}{n ? <span className="ml-1 opacity-70">{n}</span> : null}</button>
            )
          })}
        </div>
      </div>

      <RateChart requests={requests} now={now} paused={paused} />

      {/* Summary */}
      <div className="grid shrink-0 grid-cols-4 gap-px bg-border">
        {[
          ['Requests', String(requests.length)],
          ['Transferred', fmtBytes(stats.bytes) || '0 B'],
          ['Avg time', stats.avg ? fmtMs(stats.avg) : '—'],
          ['Errors', String(stats.errors)],
        ].map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5 bg-surface px-3 py-2">
            <span className="text-[10px] text-muted">{k}</span>
            <span className={`font-mono text-[12px] ${k === 'Errors' && stats.errors ? 'text-danger' : 'text-text'}`}>{v}</span>
          </div>
        ))}
      </div>

      <PanelBody className="flex flex-col">
        {/* Columns */}
        <div className="sticky top-0 z-[1] flex h-7 shrink-0 items-center gap-2 bg-surface-2 px-3 font-mono text-[10px] text-muted">
          {([['type', 'w-9 text-left'], ['path', 'min-w-0 flex-1 text-left'], ['status', 'w-9 text-right'], ['duration', 'w-12 text-right']] as const).map(([c, cls]) => (
            <button key={c} type="button" onClick={() => setSort(sort === c ? 'time' : c)} className={`${cls} uppercase ${sort === c ? 'text-secondary' : 'hover:text-text'}`} title={`Sort by ${c}`}>
              {c === 'duration' ? 'time' : c}
            </button>
          ))}
          <span className="w-20 shrink-0 text-left">waterfall</span>
        </div>

        {visible.length === 0 ? (
          <EmptyState title={requests.length ? 'Nothing matches this filter' : 'No requests recorded'} hint={requests.length ? undefined : 'Reload the page to capture its network activity.'} />
        ) : visible.map((r, i) => {
          const end = r.end ?? now
          const left = ((r.timestamp - t0) / span) * 100
          const width = Math.max(1.5, ((end - r.timestamp) / span) * 100)  // clipped to the track below
          const waitPct = r.responseStart ? Math.min(100, ((r.responseStart - r.timestamp) / Math.max(1, end - r.timestamp)) * 100) : (r.end ? 0 : 100)
          const t = tone(r)
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedId(r.id === selectedId ? null : r.id)}
              title={r.url}
              className={`flex h-7 w-full shrink-0 items-center gap-2 px-3 text-left font-mono text-[11px] transition-colors ${r.id === selectedId ? 'bg-secondary-tint' : i % 2 ? 'bg-surface-2/60' : ''} hover:bg-hover`}
            >
              <span className="w-9 shrink-0 truncate" style={{ color: rgb(TYPE_TONE[r.type] ?? 'muted') }}>{SHORT_TYPE[r.type] ?? r.type}</span>
              <span className={`min-w-0 flex-1 truncate ${r.error ? 'text-danger' : 'text-text'}`}>{nameOf(r.url)}</span>
              <span className={`w-9 shrink-0 text-right ${statusTone(r)}`}>{r.error ? 'ERR' : r.status ?? '…'}</span>
              <span className="w-12 shrink-0 text-right text-[10px] text-muted">{r.end ? fmtMs(r.end - r.timestamp) : '…'}</span>
              <span className="relative h-3 w-20 shrink-0 overflow-hidden rounded-sm bg-obsidian/60" aria-hidden>
                <span className="absolute inset-y-[3px] flex overflow-hidden rounded-[2px]" style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}>
                  <span style={{ width: `${waitPct}%`, background: rgb(t, 0.35) }} />
                  <span className={r.end ? '' : 'animate-pulse'} style={{ flex: 1, background: rgb(t, 0.95) }} />
                </span>
              </span>
            </button>
          )
        })}
      </PanelBody>

      {selected && <RequestDetail r={selected} now={now} onClose={() => setSelectedId(null)} />}

      <div className="flex h-8 shrink-0 items-center gap-2 border-t-[0.5px] border-border px-3">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted">
          {visible.length} shown{filter !== 'all' || query ? ` of ${requests.length}` : ''}{stats.cached ? ` · ${stats.cached} cached` : ''}
        </span>
        <span className="font-mono text-[11px] text-muted" title="First request to last response">{visible.length ? fmtMs(span) : ''}</span>
      </div>
    </Panel>
  )
}

/** Requests per second over the last minute, anchored to now and stacked ok / cached / failed. */
function RateChart({ requests, now, paused }: { requests: RequestEntry[]; now: number; paused: boolean }) {
  const buckets = useMemo(() => {
    const b = Array.from({ length: WINDOW_S }, () => ({ ok: 0, cached: 0, err: 0 }))
    for (let i = requests.length - 1; i >= 0; i--) {
      const r = requests[i]
      const age = Math.floor((now - r.timestamp) / 1000)
      if (age >= WINDOW_S) { if (i < requests.length - 200) break; else continue }
      if (age < 0) continue
      const slot = b[WINDOW_S - 1 - age]
      if (r.error || (r.status ?? 0) >= 400) slot.err++
      else if (r.fromCache) slot.cached++
      else slot.ok++
    }
    return b
  }, [requests, now])
  const max = Math.max(1, ...buckets.map(x => x.ok + x.cached + x.err))
  const total = buckets.reduce((n, x) => n + x.ok + x.cached + x.err, 0)
  const H = 52, W = WINDOW_S * 6
  const peakNow = buckets[WINDOW_S - 1].ok + buckets[WINDOW_S - 1].cached + buckets[WINDOW_S - 1].err

  return (
    <div className="shrink-0 bg-obsidian px-3 pb-2 pt-2">
      <div className="mb-1 flex items-baseline gap-2 font-mono text-[10px] text-muted">
        <span className="text-text">{paused ? 'Paused' : `${peakNow} req/s`}</span>
        <span>· {total} in the last minute</span>
        <span className="ml-auto flex items-center gap-2">
          <Legend t="secondary" label="ok" /><Legend t="info" label="cache" /><Legend t="danger" label="failed" />
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[52px] w-full" role="img" aria-label={`${total} requests in the last minute, peak ${max} per second`}>
        {[0.5, 1].map(f => <line key={f} x1="0" x2={W} y1={H - (H - 2) * f} y2={H - (H - 2) * f} stroke={rgb('border', 0.6)} strokeWidth="0.5" vectorEffect="non-scaling-stroke" />)}
        {buckets.map((x, i) => {
          const hOk = ((H - 2) * x.ok) / max, hC = ((H - 2) * x.cached) / max, hE = ((H - 2) * x.err) / max
          const xPos = i * 6 + 1
          return (
            <g key={i}>
              <title>{`${WINDOW_S - 1 - i}s ago: ${x.ok + x.cached + x.err} request(s)`}</title>
              {hOk > 0 && <rect x={xPos} y={H - hOk} width="4" height={hOk} fill={rgb('secondary', 0.85)} rx="0.5" />}
              {hC > 0 && <rect x={xPos} y={H - hOk - hC} width="4" height={hC} fill={rgb('info', 0.7)} rx="0.5" />}
              {hE > 0 && <rect x={xPos} y={H - hOk - hC - hE} width="4" height={hE} fill={rgb('danger', 0.9)} rx="0.5" />}
              {hOk + hC + hE === 0 && <rect x={xPos} y={H - 1} width="4" height="1" fill={rgb('border', 0.8)} />}
            </g>
          )
        })}
      </svg>
      <div className="mt-0.5 flex justify-between font-mono text-[9px] text-muted">
        <span>-60s</span><span>-30s</span><span>now · peak {max}/s</span>
      </div>
    </div>
  )
}

function Legend({ t, label }: { t: string; label: string }) {
  return <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-sm" style={{ background: rgb(t) }} />{label}</span>
}

function RequestDetail({ r, now, onClose }: { r: RequestEntry; now: number; onClose: () => void }) {
  let host = r.url
  try { host = new URL(r.url).host } catch { /* keep */ }
  const total = (r.end ?? now) - r.timestamp
  const wait = r.responseStart ? r.responseStart - r.timestamp : null
  const download = r.responseStart && r.end ? r.end - r.responseStart : null
  const rows: [string, React.ReactNode][] = [
    ['Status', r.error ? <span className="text-danger">{r.error}</span> : r.status ? <span className={statusTone(r)}>{r.status}{STATUS_TEXT[r.status] ? ` ${STATUS_TEXT[r.status]}` : ''}</span> : 'Pending'],
    ['Type', `${r.type}${r.mimeType ? ` · ${r.mimeType}` : ''}`],
    ['Size', r.fromCache ? 'from cache' : r.size !== undefined ? fmtBytes(r.size) || '0 B' : '—'],
    ['Total', r.end ? fmtMs(total) : `${fmtMs(total)}…`],
    ['Waiting', wait !== null ? fmtMs(wait) : '—'],
    ['Download', download !== null ? fmtMs(download) : '—'],
    ['Remote', r.ip || '—'],
  ]
  return (
    <div className="max-h-[45%] shrink-0 overflow-y-auto border-t-[0.5px] border-border bg-surface-2">
      <div className="flex h-9 items-center gap-2 px-3">
        <MethodBadge method={r.method} />
        <span className="min-w-0 flex-1 truncate text-[12px] text-text">{host}</span>
        <IconBtn label="Copy URL" onClick={() => navigator.clipboard?.writeText(r.url).catch(() => {})}>⧉</IconBtn>
        <IconBtn label="Close details" onClick={onClose}>✕</IconBtn>
      </div>
      <p className="break-all px-3 pb-2 font-mono text-[10px] leading-[14px] text-muted">{r.url}</p>
      {/* timing bar */}
      {r.end && wait !== null && total > 0 && (
        <div className="mx-3 mb-2 flex h-1.5 overflow-hidden rounded-full bg-obsidian" title={`Waiting ${fmtMs(wait)} · Download ${fmtMs(download ?? 0)}`}>
          <span style={{ width: `${(wait / total) * 100}%`, background: rgb('warning', 0.8) }} />
          <span style={{ flex: 1, background: rgb('secondary', 0.9) }} />
        </div>
      )}
      <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1 px-3 pb-3 font-mono text-[11px]">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-muted">{k}</dt>
            <dd className="min-w-0 truncate text-text">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  )
}

const STATUS_TEXT: Record<number, string> = {
  200: 'OK', 201: 'Created', 204: 'No Content', 206: 'Partial', 301: 'Moved', 302: 'Found', 304: 'Not Modified',
  307: 'Redirect', 308: 'Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  429: 'Too Many', 500: 'Server Error', 502: 'Bad Gateway', 503: 'Unavailable', 504: 'Timeout',
}

function pathOf(url: string) {
  try { const u = new URL(url); return u.pathname + u.search } catch { return url }
}
function nameOf(url: string) {
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    return (last ? decodeURIComponent(last) : u.host) + (u.search && u.search.length < 40 ? u.search : u.search ? '?…' : '')
  } catch { return url }
}
function statusTone(r: RequestEntry) {
  if (r.error) return 'text-danger'
  const code = r.status
  if (!code) return 'text-muted'
  if (code < 300) return 'text-success'
  if (code < 400) return 'text-info'
  if (code < 500) return 'text-warning'
  return 'text-danger'
}
function fmtMs(ms: number) {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}
function fmtBytes(n: number) {
  if (!n) return ''
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}
