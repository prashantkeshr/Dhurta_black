import React, { useEffect, useMemo, useRef, useState } from 'react'
import SmartFavicon from './SmartFavicon'

/**
 * Ctrl+K — one box for every command, page, panel and open tab.
 * Typing something that isn't a command offers to search or open it.
 */

export type PaletteGroup = 'Tabs' | 'Actions' | 'Pages' | 'Panels' | 'Settings'

export interface PaletteCommand {
  id:        string
  title:     string
  group:     PaletteGroup
  subtitle?: string
  keywords?: string
  shortcut?: string
  /** Page URL for a favicon (tabs) */
  iconUrl?:  string
  run:       () => void
}

const GROUP_ORDER: PaletteGroup[] = ['Tabs', 'Actions', 'Pages', 'Panels', 'Settings']

function score(cmd: PaletteCommand, q: string): number {
  if (!q) return 1
  const title = cmd.title.toLowerCase()
  const hay = `${title} ${cmd.subtitle ?? ''} ${cmd.keywords ?? ''} ${cmd.group}`.toLowerCase()
  if (title === q) return 100
  if (title.startsWith(q)) return 80
  if (title.split(/[\s—:·/-]+/).some(w => w.startsWith(q))) return 60
  if ((cmd.keywords ?? '').toLowerCase().split(/\s+/).some(w => w && w.startsWith(q))) return 50
  if (title.includes(q)) return 45
  const words = q.split(/\s+/).filter(Boolean)
  if (words.length > 1 && words.every(w => title.includes(w))) return 50
  if (words.length > 1 && words.every(w => hay.includes(w))) return 35
  if (hay.includes(q)) return 25
  // loose subsequence match on the title ("nwtb" → "New tab")
  let i = 0
  for (const ch of title) if (ch === q[i]) i++
  return i === q.length ? 10 : 0
}

const looksLikeUrl = (q: string) =>
  /^(https?:\/\/|dhurta:\/\/|file:\/\/)/i.test(q) || (/^[^\s]+\.[a-z]{2,}(\/|:|$)/i.test(q) && !q.includes(' '))

interface Props {
  commands: PaletteCommand[]
  searchLabel: string
  onSearch: (text: string) => void
  onClose: () => void
}

export default function CommandPalette({ commands, searchLabel, onSearch, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [])

  const q = query.trim().toLowerCase()

  const rows = useMemo(() => {
    const ranked = commands
      .map(c => ({ c, s: score(c, q) }))
      .filter(x => x.s > 0)
    if (!q) {
      // Calm default view: a few tabs, then the common actions and pages.
      const out: PaletteCommand[] = []
      for (const g of GROUP_ORDER) {
        const list = ranked.filter(x => x.c.group === g).map(x => x.c)
        out.push(...(g === 'Tabs' ? list.slice(0, 6) : g === 'Settings' ? [] : list.slice(0, 8)))
      }
      return out
    }
    ranked.sort((a, b) => b.s - a.s || GROUP_ORDER.indexOf(a.c.group) - GROUP_ORDER.indexOf(b.c.group))
    const list = ranked.slice(0, 40).map(x => x.c)
    const web: PaletteCommand = {
      id: '__web',
      title: looksLikeUrl(query.trim()) ? `Open ${query.trim()}` : `${searchLabel} for “${query.trim()}”`,
      group: 'Actions',
      subtitle: looksLikeUrl(query.trim()) ? 'Go to address' : 'Web search',
      run: () => onSearch(query.trim()),
    }
    // Strong command matches first; otherwise the search/open row leads.
    return ranked.length && ranked[0].s >= 45 ? [...list, web] : [web, ...list]
  }, [commands, q, query, searchLabel, onSearch])

  useEffect(() => { setSel(0) }, [q])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${sel}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const runAt = (i: number) => {
    const row = rows[i]
    if (!row) return
    onClose()
    // Let the overlay close (and the page view come back) before acting.
    setTimeout(() => row.run(), 0)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel(i => Math.min(i + 1, rows.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); runAt(sel) }
  }

  // Group headings only for the default view and when results span groups.
  let lastGroup: string | null = null

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center bg-black/45 pt-[12vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Command palette"
        className="flex max-h-[64vh] w-[620px] max-w-[92vw] flex-col overflow-hidden rounded-xl border-[0.5px] border-border bg-surface-2 shadow-2xl shadow-black/50"
        onMouseDown={e => e.stopPropagation()}
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-b-[0.5px] border-border px-4">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="shrink-0 text-muted" aria-hidden>
            <circle cx="7" cy="7" r="4.8" /><path d="m10.6 10.6 3.4 3.4" />
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onKey}
            placeholder="Type a command, page, tab — or search the web"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-text outline-none placeholder:text-muted"
            aria-controls="palette-list"
            aria-activedescendant={rows[sel] ? `palette-${rows[sel].id}` : undefined}
            spellCheck={false}
            autoComplete="off"
          />
          <kbd className="rounded border-[0.5px] border-border px-1.5 py-0.5 font-mono text-[10px] text-muted">Esc</kbd>
        </div>

        <div id="palette-list" ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto py-1.5">
          {rows.length === 0 && <p className="px-4 py-6 text-center text-[12px] text-muted">Nothing matches.</p>}
          {rows.map((row, i) => {
            const heading = (!q && row.group !== lastGroup) ? row.group : null
            lastGroup = row.group
            return (
              <React.Fragment key={row.id}>
                {heading && (
                  <p className="px-4 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">{heading}</p>
                )}
                <button
                  id={`palette-${row.id}`}
                  data-idx={i}
                  role="option"
                  aria-selected={i === sel}
                  onMouseMove={() => setSel(i)}
                  onClick={() => runAt(i)}
                  className={[
                    'mx-1.5 flex w-[calc(100%-12px)] items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-75',
                    i === sel ? 'bg-secondary-tint' : '',
                  ].join(' ')}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-obsidian text-[11px] text-muted ring-[0.5px] ring-border">
                    {row.iconUrl
                      ? <SmartFavicon url={row.iconUrl} name={row.title} size={14} className="h-3.5 w-3.5 object-contain" letterClassName="flex h-3.5 w-3.5 items-center justify-center font-mono text-[10px] text-secondary" />
                      : GROUP_GLYPH[row.group]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[13px] ${i === sel ? 'text-text' : 'text-text/90'}`}>{row.title}</span>
                    {row.subtitle && <span className="block truncate text-[11px] text-muted">{row.subtitle}</span>}
                  </span>
                  {q && <span className="shrink-0 text-[10px] text-muted">{row.group === 'Tabs' ? 'Switch to tab' : row.group}</span>}
                  {row.shortcut && (
                    <kbd className="shrink-0 rounded border-[0.5px] border-border px-1.5 py-0.5 font-mono text-[10px] text-muted">{row.shortcut}</kbd>
                  )}
                </button>
              </React.Fragment>
            )
          })}
        </div>

        <div className="flex h-8 shrink-0 items-center gap-4 border-t-[0.5px] border-border px-4 text-[10px] text-muted">
          <span><kbd className="font-mono">↑↓</kbd> move</span>
          <span><kbd className="font-mono">Enter</kbd> run</span>
          <span className="ml-auto"><kbd className="font-mono">Ctrl+Shift+K</kbd> search tabs only</span>
        </div>
      </div>
    </div>
  )
}

const GROUP_GLYPH: Record<PaletteGroup, React.ReactNode> = {
  Tabs:     '▭',
  Actions:  '›',
  Pages:    '◰',
  Panels:   '▤',
  Settings: '⚙',
}
