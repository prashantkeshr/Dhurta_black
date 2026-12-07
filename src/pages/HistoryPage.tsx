import React, { useEffect, useRef, useState } from 'react'
import type { HistoryEntry } from '../types'
import { PageShell, PageSearch, SectionLabel, RowIconBtn, Checkbox, PageEmpty, Favicon } from './PageKit'
import { Btn } from '../components/panels/PanelKit'

interface Props { onNavigate: (url: string) => void }

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

function fmtDate(ts: number) {
  const d = new Date(ts)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yest = new Date(now.getTime() - 86400000)
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
}

function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function groupByDate(entries: HistoryEntry[]) {
  const groups = new Map<string, HistoryEntry[]>()
  for (const e of entries) {
    const label = fmtDate(e.visited_at)
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label)!.push(e)
  }
  return [...groups.entries()].map(([label, items]) => ({ label, items }))
}

export default function HistoryPage({ onNavigate }: Props) {
  const [entries, setEntries] = useState<HistoryEntry[]>([])
  const [query, setQuery]     = useState('')
  const [selected, setSelected] = useState(new Set<number>())
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = (q = '') =>
    !isElectron ? Promise.resolve() : api().getHistory(q || undefined, 500).then(setEntries).catch(() => {})

  useEffect(() => { load() }, [])

  const handleSearch = (v: string) => {
    setQuery(v)
    if (debounce.current) clearTimeout(debounce.current)
    debounce.current = setTimeout(() => load(v), 220)
  }

  const deleteEntry = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation()
    await api().deleteHistory(id).catch(() => {})
    setEntries(prev => prev.filter(x => x.id !== id))
    setSelected(prev => { const n = new Set(prev); n.delete(id); return n })
  }

  const deleteSelected = async () => {
    await Promise.all([...selected].map(id => api().deleteHistory(id).catch(() => {})))
    setEntries(prev => prev.filter(x => !selected.has(x.id)))
    setSelected(new Set())
  }

  const toggleSelect = (id: number) =>
    setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })

  const groups = groupByDate(entries)

  return (
    <PageShell
      icon="sidebar/history"
      title="History"
      subtitle={`${entries.length} ${entries.length === 1 ? 'visit' : 'visits'}${query ? ' matching' : ''}`}
      search={<PageSearch value={query} onChange={handleSearch} placeholder="Search history" />}
      actions={selected.size > 0 && (
        <>
          <Btn variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Btn>
          <Btn variant="danger" onClick={deleteSelected}>Delete {selected.size}</Btn>
        </>
      )}
    >
      {entries.length === 0 && (
        <PageEmpty
          icon="sidebar/history"
          title={query ? `No results for “${query}”` : 'No browsing history yet'}
          hint={query ? 'Try a shorter search or a different word.' : 'Pages you visit show up here. Ghost tabs are never recorded.'}
        />
      )}

      {groups.map(({ label, items }) => (
        <section key={label} className="mb-6">
          <SectionLabel count={items.length}>{label}</SectionLabel>
          <div className="flex flex-col">
            {items.map(e => (
              <div
                key={e.id}
                onClick={() => onNavigate(e.url)}
                className={`group flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors ${selected.has(e.id) ? 'bg-secondary-tint' : 'hover:bg-surface-2'}`}
              >
                <Checkbox checked={selected.has(e.id)} onToggle={ev => { ev.stopPropagation(); toggleSelect(e.id) }} label={`Select ${e.title || e.url}`} />
                <Favicon src={e.favicon} url={e.url} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] leading-tight text-text">{e.title || e.url}</p>
                  <p className="truncate font-mono text-[11px] text-muted">{e.url}</p>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">{fmtTime(e.visited_at)}</span>
                <span className="opacity-0 transition-opacity group-hover:opacity-100">
                  <RowIconBtn tone="danger" title="Remove from history" onClick={ev => deleteEntry(e.id, ev)}>✕</RowIconBtn>
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </PageShell>
  )
}
