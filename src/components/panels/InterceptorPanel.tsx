import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { RequestEntry } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, EmptyState, Btn } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

/** Method → badge tone, shared with the Network panel. */
export function MethodBadge({ method }: { method: string }) {
  const m = method.toUpperCase()
  const tone =
    m === 'GET' || m === 'HEAD' ? 'bg-success/15 text-success'
    : m === 'POST' ? 'bg-warning/15 text-warning'
    : m === 'DELETE' ? 'bg-danger/15 text-danger'
    : m === 'PUT' || m === 'PATCH' ? 'bg-info/15 text-info'
    : 'bg-surface-3 text-muted'
  return <span className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 ${tone}`}>{m}</span>
}

interface Props { activeTabId: number }

type View = 'requests' | 'xhr'

/** Figma "Interceptor" (2:482): live traffic list, selected request detail, action bar. */
export default function InterceptorPanel({ activeTabId }: Props) {
  const [requests, setRequests] = useState<RequestEntry[]>([])
  const [paused, setPaused] = useState(false)
  const [view, setView] = useState<View>('requests')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  useEffect(() => {
    setRequests([]); setSelectedId(null)
    if (!isElectron) return
    api().getRequests(activeTabId).then(setRequests).catch(() => {})
  }, [activeTabId])

  useEffect(() => {
    if (!isElectron) return
    const handler = (data: { tabId: number; entry: RequestEntry }) => {
      if (data.tabId !== activeTabId || paused) return
      setRequests(prev => [...prev, data.entry].slice(-500))
    }
    api().on('interceptor:request', handler as never)
    return () => api().off('interceptor:request', handler as never)
  }, [activeTabId, paused])

  useEffect(() => {
    if (!paused && stickToBottom.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [requests, paused])

  const visible = useMemo(
    () => view === 'xhr' ? requests.filter(r => r.type === 'xhr' || r.type === 'fetch') : requests,
    [requests, view],
  )
  const selected = requests.find(r => r.id === selectedId) ?? null

  const copyCurl = async () => {
    if (!selected) return
    const cmd = `curl -X ${selected.method} '${selected.url.replace(/'/g, "'\\''")}'`
    try { await navigator.clipboard.writeText(cmd); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* ignore */ }
  }

  return (
    <Panel>
      <PanelHeader
        title="Interceptor"
        icon={<Icon src="sidebar/intercept" size={18} />}
        actions={<IconBtn label="Clear captured requests" onClick={() => { setRequests([]); setSelectedId(null) }}>⌖</IconBtn>}
      />

      {/* Filters (Figma 2:489) */}
      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <button
          type="button"
          onClick={() => setPaused(p => !p)}
          title={paused ? 'Capture paused — click to resume' : 'Capturing — click to pause'}
          className={`rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 transition-colors ${paused ? 'bg-warning/15 text-warning' : 'bg-success/15 text-success'}`}
        >
          ● {paused ? 'Capture paused' : 'Intercept on'}
        </button>
        {(['requests', 'xhr'] as View[]).map(v => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={`text-[11px] transition-colors ${view === v ? 'text-text' : 'text-muted hover:text-text'}`}
          >
            {v === 'requests' ? 'Requests' : 'Fetch / XHR'}
          </button>
        ))}
      </div>

      <PanelBody className="flex flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 px-3">
          <span className="min-w-0 flex-1 text-[12px] text-text">Live traffic</span>
          <span className="font-mono text-[11px] text-secondary">{visible.length} request{visible.length === 1 ? '' : 's'}</span>
        </div>

        <div
          ref={listRef}
          onScroll={e => { const el = e.currentTarget; stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24 }}
          className={`overflow-y-auto ${selected ? 'max-h-[40%] shrink-0' : 'min-h-0 flex-1'}`}
        >
          {visible.length === 0 ? (
            <EmptyState title="No requests yet" hint="Load or reload a page in this tab to watch its traffic here." />
          ) : visible.map(r => {
            const u = safeUrl(r.url)
            const active = r.id === selectedId
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(active ? null : r.id)}
                title={r.url}
                className={`flex h-[35px] w-full items-center gap-2 px-3 text-left transition-colors duration-[120ms] ${active ? 'bg-surface-2' : 'hover:bg-surface-2/60'}`}
              >
                <MethodBadge method={r.method} />
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-text">{u ? u.pathname + u.search : r.url}</span>
                <span className="shrink-0 font-mono text-[11px] text-muted">{r.type}</span>
                <span className="w-12 shrink-0 text-right font-mono text-[10px] text-muted">{clock(r.timestamp)}</span>
              </button>
            )
          })}
        </div>

        {selected && (() => {
          const u = safeUrl(selected.url)
          const lines: [string, string][] = [
            [`${selected.method} ${u ? u.pathname + u.search : selected.url}`, 'text-warning'],
            [`host: ${u?.host ?? '—'}`, 'text-muted'],
            [`scheme: ${u?.protocol.replace(':', '') ?? '—'}`, 'text-muted'],
            [`resource-type: ${selected.type}`, 'text-muted'],
            [`sent-at: ${new Date(selected.timestamp).toLocaleTimeString()}`, 'text-muted'],
          ]
          const params = u ? [...u.searchParams.entries()] : []
          return (
            <>
              <div className="h-px shrink-0 bg-border" />
              <div className="flex shrink-0 flex-col gap-2.5 p-3">
                <div className="flex min-w-0 items-center gap-2">
                  <MethodBadge method={selected.method} />
                  <span className="min-w-0 truncate font-mono text-[13px] text-text">{u ? u.pathname : selected.url}</span>
                </div>
                <span className="text-[12px] text-secondary">Request line &amp; metadata</span>
              </div>
              <CodeBlock lines={lines} />
              {params.length > 0 && (
                <>
                  <div className="h-px shrink-0 bg-border" />
                  <div className="flex h-9 shrink-0 items-center gap-2 px-3">
                    <span className="min-w-0 flex-1 text-[13px] text-text">Query parameters</span>
                    <span className="font-mono text-[11px] text-muted">{params.length}</span>
                  </div>
                  <CodeBlock lines={params.map(([k, v]) => [`${k} = ${v}`, 'text-secondary'] as [string, string])} />
                </>
              )}
            </>
          )
        })()}
      </PanelBody>

      {/* Action bar (Figma 2:573) */}
      <div className="flex h-12 shrink-0 items-center gap-2 bg-surface-2 px-3 py-2">
        {selected ? (
          <>
            <Btn variant="primary" className="flex-1" onClick={copyCurl}>{copied ? 'Copied' : 'Copy as cURL'}</Btn>
            <Btn variant="danger" className="flex-1" onClick={() => setSelectedId(null)}>Close detail</Btn>
          </>
        ) : (
          <>
            <Btn variant="primary" className="flex-1" onClick={() => setPaused(p => !p)}>{paused ? 'Resume capture' : 'Pause capture'}</Btn>
            <Btn variant="danger" className="flex-1" onClick={() => { setRequests([]); setSelectedId(null) }} disabled={!requests.length}>Clear</Btn>
          </>
        )}
      </div>
    </Panel>
  )
}

export function CodeBlock({ lines }: { lines: [string, string][] }) {
  return (
    <div className="flex shrink-0 flex-col gap-[5px] overflow-x-auto bg-obsidian p-3 font-mono">
      {lines.map(([text, tone], i) => (
        <div key={i} className="flex items-center gap-3 whitespace-pre">
          <span className="w-4 shrink-0 text-right text-[11px] leading-[17px] text-muted">{i + 1}</span>
          <span className={`text-[12px] leading-[18px] ${tone}`}>{text}</span>
        </div>
      ))}
    </div>
  )
}

function safeUrl(url: string) { try { return new URL(url) } catch { return null } }
function clock(ms: number) {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}
