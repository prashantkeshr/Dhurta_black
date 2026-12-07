import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Bookmark, BookmarkFolder } from '../../types'
import { Panel, PanelHeader, PanelSearch, PanelBody, SectionRow, ItemRow, IconBtn, EmptyState, Btn } from './PanelKit'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface Props {
  onNavigate: (url: string) => void
  currentUrl: string
  currentTitle: string
}

/** Figma "Bookmarks" (2:1067): folders as collapsible groups with counts, two-line items. */
export default function BookmarksPanel({ onNavigate, currentUrl, currentTitle }: Props) {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [folders, setFolders]     = useState<BookmarkFolder[]>([])
  const [query, setQuery]         = useState('')
  const [open, setOpen]           = useState<Record<string, boolean>>({ unfiled: true })
  const [editingFolder, setEditingFolder] = useState<number | null>(null)
  const [editName, setEditName]   = useState('')
  const [movingBookmark, setMovingBookmark] = useState<number | null>(null)
  const editRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    if (!isElectron) return
    const [bms, flds] = await Promise.all([api().getBookmarks(), api().getBookmarkFolders()])
    setBookmarks(bms)
    setFolders(flds)
  }

  useEffect(() => {
    load()
    const handler = () => load()
    window.addEventListener('dhurta:bookmarksChanged', handler)
    return () => window.removeEventListener('dhurta:bookmarksChanged', handler)
  }, [])

  useEffect(() => { if (editingFolder !== null) editRef.current?.focus() }, [editingFolder])

  const canAddCurrent = !!currentUrl && !currentUrl.startsWith('dhurta://') && currentUrl !== 'about:blank'
  const addCurrent = async () => {
    if (!canAddCurrent) return
    await api().addBookmark({ url: currentUrl, title: currentTitle, folderId: null })
    window.dispatchEvent(new Event('dhurta:bookmarksChanged'))
  }
  const remove = async (id: number) => { await api().deleteBookmark(id); window.dispatchEvent(new Event('dhurta:bookmarksChanged')) }
  const createFolder = async () => {
    const result = await api().createBookmarkFolder('New folder')
    await load()
    setOpen(o => ({ ...o, [String(result.id)]: true }))
    setEditingFolder(result.id)
    setEditName('New folder')
  }
  const commitRename = async (id: number) => {
    const name = editName.trim()
    if (name) await api().renameBookmarkFolder(id, name)
    setEditingFolder(null)
    load()
  }
  const deleteFolder = async (id: number) => { await api().deleteBookmarkFolder(id); load() }
  const moveToFolder = async (bookmarkId: number, folderId: number | null) => {
    await api().moveBookmarkToFolder(bookmarkId, folderId)
    setMovingBookmark(null)
    load()
  }

  const q = query.trim().toLowerCase()
  const filtered = useMemo(
    () => q ? bookmarks.filter(b => (b.title ?? '').toLowerCase().includes(q) || b.url.toLowerCase().includes(q)) : bookmarks,
    [bookmarks, q],
  )

  const groups: { key: string; id: number | null; name: string; items: Bookmark[] }[] = [
    ...folders.map(f => ({ key: String(f.id), id: f.id, name: f.name, items: filtered.filter(b => b.folder_id === f.id) })),
    { key: 'unfiled', id: null, name: 'Unfiled', items: filtered.filter(b => !b.folder_id) },
  ]

  const renderItem = (b: Bookmark) => (
    <div key={b.id} className="relative">
      <ItemRow
        onClick={() => onNavigate(b.url)}
        leading={b.favicon ? <img src={b.favicon} className="h-3.5 w-3.5 rounded-sm" alt="" /> : <span className="text-[13px]">☆</span>}
        title={b.title || hostname(b.url)}
        meta={hostname(b.url)}
        trailing={
          <span className="flex opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            <IconBtn label="Move to folder" onClick={() => setMovingBookmark(movingBookmark === b.id ? null : b.id)} active={movingBookmark === b.id}>⇄</IconBtn>
            <IconBtn label="Delete bookmark" tone="danger" onClick={() => remove(b.id)}>×</IconBtn>
          </span>
        }
      />
      {movingBookmark === b.id && (
        <div
          role="menu"
          className="absolute right-3 top-full z-20 -mt-1 min-w-[160px] rounded-lg border-[0.5px] border-border bg-surface-3 py-1 shadow-xl"
          onMouseLeave={() => setMovingBookmark(null)}
        >
          {[{ id: null as number | null, name: 'Unfiled' }, ...folders].map(f => (
            <button
              key={f.id ?? 'none'}
              role="menuitem"
              type="button"
              disabled={(b.folder_id ?? null) === f.id}
              onClick={() => moveToFolder(b.id, f.id)}
              className="block w-full truncate px-3 py-1.5 text-left text-[12px] text-text hover:bg-hover disabled:text-muted disabled:hover:bg-transparent"
            >
              {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <Panel>
      <PanelHeader
        title="Bookmarks"
        actions={<>
          <IconBtn label={canAddCurrent ? 'Bookmark current page' : 'Open a web page to bookmark it'} onClick={addCurrent}>⌖</IconBtn>
          <IconBtn label="New folder" onClick={createFolder}>+</IconBtn>
        </>}
      />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search bookmarks…" />
      <PanelBody className="flex flex-col gap-0.5 pb-3">
        {bookmarks.length === 0 ? (
          <EmptyState
            title="No bookmarks yet"
            hint="Press the star in the address bar, or bookmark the current page here."
            action={canAddCurrent ? <Btn variant="secondary" onClick={addCurrent}>Bookmark this page</Btn> : undefined}
          />
        ) : q && filtered.length === 0 ? (
          <EmptyState title="No matches" hint={`Nothing in your bookmarks matches “${query}”.`} />
        ) : (
          groups.map(g => {
            if (g.id === null && g.items.length === 0 && folders.length > 0) return null
            const isOpen = q ? true : open[g.key] ?? false
            return (
              <div key={g.key}>
                {editingFolder !== null && editingFolder === g.id ? (
                  <div className="flex h-10 items-center px-3">
                    <input
                      ref={editRef}
                      aria-label="Folder name"
                      className="h-7 w-full rounded-md border-[0.5px] border-accent bg-obsidian px-2 text-[12px] text-text outline-none"
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      onBlur={() => commitRename(g.id!)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') commitRename(g.id!)
                        if (e.key === 'Escape') { e.preventDefault(); setEditingFolder(null) }
                      }}
                    />
                  </div>
                ) : (
                  <SectionRow
                    label={g.name}
                    count={g.items.length}
                    open={isOpen}
                    onToggle={() => setOpen(o => ({ ...o, [g.key]: !isOpen }))}
                    actions={g.id !== null ? <>
                      <IconBtn label="Rename folder" onClick={() => { setEditingFolder(g.id); setEditName(g.name) }}>✎</IconBtn>
                      <IconBtn label="Delete folder (bookmarks move to Unfiled)" tone="danger" onClick={() => deleteFolder(g.id!)}>×</IconBtn>
                    </> : undefined}
                  />
                )}
                {isOpen && (
                  g.items.length
                    ? <div className="flex flex-col pb-1">{g.items.map(renderItem)}</div>
                    : <p className="px-8 pb-2 text-[11px] text-muted">Empty folder</p>
                )}
              </div>
            )
          })
        )}
      </PanelBody>
    </Panel>
  )
}

function hostname(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}
