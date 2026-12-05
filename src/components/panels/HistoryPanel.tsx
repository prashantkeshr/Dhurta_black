import React, { useEffect, useState } from 'react'
import type { HistoryEntry } from '../../types'
import type { ClosedTab } from '../../store/useBrowser'
import { Panel, PanelHeader, PanelSearch, PanelBody, IconBtn, EmptyState, SectionLabel } from './PanelKit'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface Props {
  onNavigate: (url: string) => void
  closedTabs?: ClosedTab[]
  onReopenTab?: () => void
}

const RETENTION = [
  { value: 0, label: 'Keep forever' },
  { value: 1, label: 'Auto-delete after 1 day' },
  { value: 7, label: 'Auto-delete after 7 days' },
  { value: 30, label: 'Auto-delete after 30 days' },
  { value: 90, label: 'Auto-delete after 90 days' },
]

/** Figma "History" (2:1101): date groups with Clear, title + time, domain line. */
export default function HistoryPanel({ onNavigate, closedTabs = [], onReopenTab }: Props) {
  const [entries, setEntries] = useState<HistoryEntry[]>([])
  const [query, setQuery] = useState('')
  const [incinerateDays, setIncinerateDays] = useState(30)
  const [clearing, setClearing] = useState<string | null>(null)

  const load = async (q?: string) => {
    if (!isElectron) return
    setEntries(await api().getHistory(q || undefined, 200))
  }

  useEffect(() => {
    load()
    if (isElectron) api().getSetting('incinerateDays').then((v) => setIncinerateDays(Number(v ?? 30))).catch(() => {})
  }, [])

  useEffect(() => {
    const t = setTimeout(() => load(query), 200)
    return () => clearTimeout(t)
  }, [query])

  const deleteEntry = async (id: number) => { await api().deleteHistory(id); load(query) }

  const clearGroup = async (label: string, items: HistoryEntry[]) => {
    setClearing(label)
    try { for (const e of items) await api().deleteHistory(e.id) } finally { setClearing(null); load(query) }
  }

  const updateIncinerate = async (days: number) => {
    setIncinerateDays(days)
    await api().setIncinerate(days)
  }

  const groups = query ? [{ label: `${entries.length} result${entries.length === 1 ? '' : 's'}`, items: entries, clearable: false }] : groupByDate(entries)

  return (
    <Panel>
      <PanelHeader
        title="History"
        actions={onReopenTab && closedTabs.length > 0
          ? <IconBtn label="Reopen last closed tab (Ctrl+Shift+T)" onClick={onReopenTab}>↺</IconBtn>
          : undefined}
      />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search history…" />
      <PanelBody className="pb-3">
        {closedTabs.length > 0 && !query && (
          <div className="pb-1">
            <SectionLabel>Recently closed</SectionLabel>
            {closedTabs.slice(0, 5).map((t, i) => (
              <HistoryRow key={`closed-${i}`} title={t.title || t.url} url={t.url} favicon={t.favicon} time="Closed" onOpen={() => onNavigate(t.url)} />
            ))}
          </div>
        )}

        {entries.length === 0 ? (
          <EmptyState
            title={query ? 'No matches' : 'No history yet'}
            hint={query ? `Nothing you've visited matches “${query}”.` : 'Pages you visit will be listed here, grouped by day.'}
          />
        ) : groups.map(g => (
          <div key={g.label}>
            <div className="flex h-10 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 truncate text-[12px] uppercase text-text">{g.label}</span>
              {g.clearable && (
                <button
                  type="button"
                  disabled={clearing !== null}
                  onClick={() => clearGroup(g.label, g.items)}
                  className="rounded px-1 font-mono text-[11px] text-muted transition-colors hover:text-danger disabled:opacity-50"
                  title={`Delete all history from ${g.label.toLowerCase()}`}
                >
                  {clearing === g.label ? 'Clearing…' : 'Clear'}
                </button>
              )}
            </div>
            {g.items.map(e => (
              <HistoryRow
                key={e.id}
                title={e.title || hostname(e.url)}
                url={e.url}
                favicon={e.favicon}
                time={formatTime(e.visited_at)}
                onOpen={() => onNavigate(e.url)}
                onDelete={() => deleteEntry(e.id)}
              />
            ))}
          </div>
        ))}
      </PanelBody>

      <div className="flex h-9 shrink-0 items-center gap-2 border-t-[0.5px] border-border px-3">
        <span className="text-[11px] text-muted">Retention</span>
        <select
          aria-label="History retention"
          value={incinerateDays}
          onChange={(e) => updateIncinerate(Number(e.target.value))}
          className="ml-auto h-6 rounded-md border-[0.5px] border-border bg-obsidian px-1.5 text-[11px] text-text outline-none focus:border-accent"
        >
          {RETENTION.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>
    </Panel>
  )
}

function HistoryRow({ title, url, favicon, time, onOpen, onDelete }: {
  title: string; url: string; favicon?: string; time: string; onOpen: () => void; onDelete?: () => void
}) {
  return (
    <div className="group mx-1 flex items-center gap-2 rounded-md px-2 transition-colors duration-[120ms] hover:bg-surface-2">
      <button type="button" onClick={onOpen} title={url} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left focus-visible:outline-none">
        {favicon
          ? <img src={favicon} alt="" className="h-3.5 w-3.5 shrink-0 rounded-sm" />
          : <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-sm bg-surface-3" />}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] leading-[18px] text-text">{title}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted group-hover:hidden">{time}</span>
          </span>
          <span className="truncate text-[11px] leading-[17px] text-muted">{hostname(url)}</span>
        </span>
      </button>
      {onDelete && (
        <span className="hidden group-hover:flex">
          <IconBtn label="Remove from history" tone="danger" onClick={onDelete}>×</IconBtn>
        </span>
      )}
    </div>
  )
}

type Group = { label: string; items: HistoryEntry[]; clearable: boolean }

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

function groupByDate(entries: HistoryEntry[]): Group[] {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const todayMs = start.getTime()
  const yesterdayMs = todayMs - 86400000
  const weekMs = todayMs - 6 * 86400000
  const today = new Date()
  const buckets: [string, HistoryEntry[]][] = [
    [`Today · ${MONTHS[today.getMonth()]} ${today.getDate()}`, []],
    ['Yesterday', []],
    ['Last 7 days', []],
    ['Older', []],
  ]
  for (const e of entries) {
    const t = e.visited_at
    const i = t >= todayMs ? 0 : t >= yesterdayMs ? 1 : t >= weekMs ? 2 : 3
    buckets[i][1].push(e)
  }
  return buckets.filter(([, items]) => items.length).map(([label, items]) => ({ label, items, clearable: true }))
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
function formatTime(ms: number) {
  const diff = Date.now() - ms
  if (diff < 60_000) return 'Just now'
  const d = new Date(ms)
  const start = new Date(); start.setHours(0, 0, 0, 0)
  if (ms >= start.getTime() - 86400000) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (ms >= start.getTime() - 6 * 86400000) return DAYS[d.getDay()]
  return `${d.getDate()} ${MONTHS[d.getMonth()].charAt(0)}${MONTHS[d.getMonth()].slice(1).toLowerCase()}`
}

function hostname(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}
