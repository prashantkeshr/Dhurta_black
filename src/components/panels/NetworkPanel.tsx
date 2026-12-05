import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { RequestEntry } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, EmptyState } from './PanelKit'
import { MethodBadge } from './InterceptorPanel'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Filter = 'all' | 'doc' | 'js' | 'css' | 'xhr' | 'img' | 'ws'
const FILTERS: { id: Filter; label: string; match: (t: string) => boolean }[] = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'doc', label: 'Doc', match: t => t === 'mainFrame' || t === 'subFrame' },
  { id: 'js',  label: 'JS',  match: t => t === 'script' },
  { id: 'css', label: 'CSS', match: t => t === 'stylesheet' },
  { id: 'xhr', label: 'XHR', match: t => t === 'xhr' || t === 'fetch' },
  { id: 'img', label: 'Img', match: t => t === 'image' },
  { id: 'ws',  label: 'WS',  match: t => t === 'webSocket' },
]

const SHORT_TYPE: Record<string, string> = {
  mainFrame: 'doc', subFrame: 'frame', script: 'js', stylesheet: 'css', xhr: 'xhr', fetch: 'xhr',
  image: 'img', media: 'media', font: 'font', webSocket: 'ws', ping: 'ping', other: 'other',
}

interface Props { activeTabId: number }

/** Figma "Network" (2:578): type filters, timeline, sortable list, selection summary, request-rate sparkline. */
export default function NetworkPanel({ activeTabId }: Props) {
  const [requests, setRequests] = useState<RequestEntry[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [paused, setPaused] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [sort, setSort] = useState<'time' | 'type' | 'path' | 'status'>('time')
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setRequests([]); setSelectedId(null)
    if (!isElectron) return
    api().getRequests(activeTabId).then(setRequests).catch(() => {})
  }, [activeTabId])

  useEffect(() => {
    if (!isElectron) return
    const handler = (data: { tabId: number; entry: RequestEntry }) => {
      if (data.tabId !== activeTabId || paused) return
      setRequests(prev => [...prev, data.entry].slice(-1000))
    }
    api().on('interceptor:request', handler as never)
    return () => api().off('interceptor:request', handler as never)
  }, [activeTabId, paused])

  const matcher = FILTERS.find(f => f.id === filter)!.match
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = requests.filter(r => matcher(r.type) && (!q || r.url.toLowerCase().includes(q) || r.method.toLowerCase().includes(q)))
    if (sort === 'time') return list
    return [...list].sort((a, b) =>
      sort === 'type' ? a.type.localeCompare(b.type)
      : sort === 'status' ? (a.status ?? 0) - (b.status ?? 0)
      : pathOf(a.url).localeCompare(pathOf(b.url)))
  }, [requests, matcher, query, sort])

  const t0 = requests[0]?.timestamp ?? 0
  const span = requests.length > 1 ? requests[requests.length - 1].timestamp - t0 : 0
  const selected = requests.find(r => r.id === selectedId) ?? null

  // Timeline: last 8 requests positioned by start time.
  const recent = visible.slice(-8)
  const tStart = recent[0]?.timestamp ?? 0
  const tSpan = Math.max(1, (recent[recent.length - 1]?.timestamp ?? 0) - tStart)

  // Requests per second over the last 40 s.
  const spark = useMemo(() => {
    const now = requests[requests.length - 1]?.timestamp ?? 0
    const buckets = new Array(40).fill(0)
    for (const r of requests) {
      const i = 39 - Math.floor((now - r.timestamp) / 1000)
      if (i >= 0 && i < 40) buckets[i]++
    }
    const max = Math.max(1, ...buckets)
    return buckets.map(n => n / max)
  }, [requests])

  return (
    <Panel>
      <PanelHeader
        title="Network"
        icon={<Icon src="sidebar/network" size={18} />}
        actions={<IconBtn label="Clear log" onClick={() => { setRequests([]); setSelectedId(null) }}>⌖</IconBtn>}
      />

      <div className="flex h-9 shrink-0 items-center gap-2 overflow-x-auto px-3 no-scrollbar">
        {FILTERS.map(f => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            aria-pressed={filter === f.id}
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 transition-colors ${filter === f.id ? 'bg-secondary-tint text-secondary' : 'bg-surface-3 text-muted hover:text-text'}`}
          >{f.label}</button>
        ))}
      </div>

      <PanelBody className="flex flex-col">
        <div className="flex h-[42px] shrink-0 items-center gap-2 px-3">
          <button type="button" onClick={() => setPaused(p => !p)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] text-text" title={paused ? 'Resume recording' : 'Pause recording'}>
            <span aria-hidden className={`h-2 w-2 rounded-full ${paused ? 'bg-muted' : 'animate-pulse bg-danger'}`} />
            {paused ? 'Paused' : 'Recording'}
          </button>
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Filter URL…"
            aria-label="Filter requests by URL"
            spellCheck={false}
            className="h-6 w-28 rounded-md border-[0.5px] border-border bg-obsidian px-2 font-mono text-[11px] text-text outline-none placeholder:text-muted focus:border-accent"
          />
        </div>

        {/* Timeline */}
        <div className="flex h-[170px] shrink-0 flex-col gap-2 bg-obsidian p-3">
          <div className="flex justify-between font-mono text-[10px] leading-4 text-muted">
            {[0, 0.33, 0.66, 1].map((f, i) => <span key={i}>{Math.round(tSpan * f)}{i === 3 ? 'ms' : ''}</span>)}
          </div>
          {recent.length === 0
            ? <p className="pt-6 text-center text-[11px] text-muted">The request timeline appears here</p>
            : recent.map((r, i) => {
              const left = ((r.timestamp - tStart) / tSpan) * 80
              return (
                <button key={r.id} type="button" onClick={() => setSelectedId(r.id)} title={r.url} className="relative h-[11px] w-full">
                  <span
                    className={`absolute top-[2.5px] h-1.5 rounded-sm ${i % 3 === 0 || r.id === selectedId ? 'bg-accent' : 'bg-secondary-tint'}`}
                    style={{ left: `${left}%`, width: '18%' }}
                  />
                </button>
              )
            })}
        </div>

        {/* Columns */}
        <div className="flex h-[30px] shrink-0 items-center gap-2 bg-surface-2 px-3 font-mono text-[10px] text-muted">
          {(['type', 'path', 'status', 'time'] as const).map(c => (
            <button
              key={c}
              type="button"
              onClick={() => setSort(c)}
              className={`${c === 'path' ? 'min-w-0 flex-1 text-left' : c === 'type' ? 'w-9 text-left' : 'w-12 text-right'} uppercase ${sort === c ? 'text-secondary' : 'hover:text-text'}`}
            >{c}</button>
          ))}
        </div>

        <div ref={listRef} className="min-h-[120px] flex-1 overflow-y-auto">
          {visible.length === 0 ? (
            <EmptyState title={requests.length ? 'Nothing matches this filter' : 'No requests recorded'} hint={requests.length ? undefined : 'Reload the page to capture its network activity.'} />
          ) : visible.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedId(r.id === selectedId ? null : r.id)}
              title={r.url}
              className={`flex h-[33px] w-full items-center gap-2 px-3 text-left font-mono text-[11px] transition-colors ${r.id === selectedId ? 'bg-secondary-tint' : i % 2 ? 'bg-surface-2' : ''} hover:bg-hover`}
            >
              <span className="w-9 shrink-0 text-secondary">{SHORT_TYPE[r.type] ?? r.type}</span>
              <span className="min-w-0 flex-1 truncate text-text">{pathOf(r.url)}</span>
              <span className={`w-12 shrink-0 text-right ${statusTone(r.status)}`}>{r.status ?? '—'}</span>
              <span className="w-12 shrink-0 text-right text-[10px] text-muted">+{Math.max(0, r.timestamp - t0)}ms</span>
            </button>
          ))}
        </div>

        {selected && (() => {
          let host = selected.url
          try { host = new URL(selected.url).host } catch { /* keep */ }
          return (
            <div className="shrink-0">
              <div className="h-px bg-border" />
              <div className="flex h-9 items-center gap-2 px-3">
                <MethodBadge method={selected.method} />
                <span className="min-w-0 flex-1 truncate text-[12px] text-text">{host}</span>
                <span className="font-mono text-[11px] text-muted">{selected.type}</span>
              </div>
              <div className="flex h-9 items-center gap-2 px-3">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted" title={selected.url}>{selected.url}</span>
                <IconBtn label="Copy URL" onClick={() => navigator.clipboard?.writeText(selected.url).catch(() => {})}>⧉</IconBtn>
              </div>
            </div>
          )
        })()}

        {/* Requests per second */}
        <div className="flex h-[54px] shrink-0 items-end gap-1 overflow-hidden bg-obsidian p-3" aria-label="Requests per second, last 40 seconds" role="img">
          {spark.map((v, i) => <span key={i} className="w-1 shrink-0 bg-secondary-tint" style={{ height: `${Math.max(2, v * 30)}px` }} />)}
        </div>
      </PanelBody>

      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <span className="min-w-0 flex-1 truncate text-[12px] text-text">{visible.length} request{visible.length === 1 ? '' : 's'}{filter !== 'all' ? ` of ${requests.length}` : ''}</span>
        <span className="font-mono text-[11px] text-muted">{span} ms</span>
      </div>
    </Panel>
  )
}

function pathOf(url: string) {
  try { const u = new URL(url); return u.pathname + u.search } catch { return url }
}
function statusTone(code?: number) {
  if (!code) return 'text-muted'
  if (code < 300) return 'text-success'
  if (code < 400) return 'text-info'
  if (code < 500) return 'text-warning'
  return 'text-danger'
}
