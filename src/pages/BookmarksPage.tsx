import React, { useEffect, useState } from 'react'
import type { Bookmark } from '../types'
import { PageShell, PageSearch, RowIconBtn, PageEmpty, Favicon } from './PageKit'
import { Btn, Segmented } from '../components/panels/PanelKit'

interface Props { onNavigate: (url: string) => void }

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

const FIELD = 'h-8 w-full rounded-lg border-[0.5px] border-border bg-obsidian px-2.5 text-[12px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent'

function getDomain(url: string) {
  try { return new URL(url).hostname.replace('www.', '') } catch { return url }
}

export default function BookmarksPage({ onNavigate }: Props) {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [query, setQuery]         = useState('')
  const [editing, setEditing]     = useState<number | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editUrl, setEditUrl]     = useState('')
  const [view, setView]           = useState<'grid' | 'list'>('grid')

  const load = () => !isElectron ? Promise.resolve() : api().getBookmarks().then(setBookmarks).catch(() => {})
  useEffect(() => { load() }, [])

  const filtered = query
    ? bookmarks.filter(b =>
        b.title.toLowerCase().includes(query.toLowerCase()) ||
        b.url.toLowerCase().includes(query.toLowerCase()))
    : bookmarks

  const startEdit = (b: Bookmark, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditing(b.id)
    setEditTitle(b.title)
    setEditUrl(b.url)
  }

  const saveEdit = async (id: number) => {
    await api().updateBookmark(id, { title: editTitle, url: editUrl }).catch(() => {})
    setBookmarks(prev => prev.map(b => b.id === id ? { ...b, title: editTitle, url: editUrl } : b))
    setEditing(null)
  }

  const del = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation()
    await api().deleteBookmark(id).catch(() => {})
    setBookmarks(prev => prev.filter(b => b.id !== id))
  }

  const rowProps = (b: Bookmark) => ({
    b, editing, editTitle, editUrl, onNavigate, onEdit: startEdit, onSave: saveEdit, onDelete: del,
    onEditTitle: setEditTitle, onEditUrl: setEditUrl, onCancel: () => setEditing(null),
  })

  return (
    <PageShell
      icon="sidebar/bookmark"
      title="Bookmarks"
      subtitle={`${bookmarks.length} saved${query ? ` · ${filtered.length} shown` : ''}`}
      maxWidth="max-w-5xl"
      search={<PageSearch value={query} onChange={setQuery} placeholder="Search bookmarks" />}
      actions={
        <Segmented
          value={view}
          onChange={setView}
          options={[{ value: 'grid', label: 'Grid' }, { value: 'list', label: 'List' }]}
          className="w-[120px]"
        />
      }
    >
      {filtered.length === 0 && (
        <PageEmpty
          icon="sidebar/bookmark"
          title={query ? 'No bookmarks match' : 'No bookmarks saved yet'}
          hint="Use the bookmark button in the address bar to save the page you’re on."
        />
      )}

      {view === 'grid' ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filtered.map(b => <BookmarkCard key={b.id} {...rowProps(b)} />)}
        </div>
      ) : (
        <div className="flex flex-col">
          {filtered.map(b => <BookmarkRow key={b.id} {...rowProps(b)} />)}
        </div>
      )}
    </PageShell>
  )
}

interface CardProps {
  b: Bookmark
  editing: number | null
  editTitle: string
  editUrl: string
  onNavigate(url: string): void
  onEdit(b: Bookmark, e: React.MouseEvent): void
  onSave(id: number): void
  onDelete(id: number, e: React.MouseEvent): void
  onEditTitle(v: string): void
  onEditUrl(v: string): void
  onCancel(): void
}

function EditFields({ b, editTitle, editUrl, onSave, onEditTitle, onEditUrl, onCancel, inline }: CardProps & { inline?: boolean }) {
  return (
    <div className={inline ? 'flex flex-1 items-center gap-2' : 'flex flex-col gap-1.5'} onClick={e => e.stopPropagation()}>
      <input value={editTitle} onChange={e => onEditTitle(e.target.value)} placeholder="Title" autoFocus
        onKeyDown={e => { if (e.key === 'Enter') onSave(b.id); if (e.key === 'Escape') onCancel() }}
        className={FIELD} />
      <input value={editUrl} onChange={e => onEditUrl(e.target.value)} placeholder="https://…"
        onKeyDown={e => { if (e.key === 'Enter') onSave(b.id); if (e.key === 'Escape') onCancel() }}
        className={`${FIELD} font-mono text-[11px]`} />
      <div className="flex shrink-0 gap-1.5">
        <Btn variant="ghost" onClick={onCancel} className={inline ? '' : 'flex-1'}>Cancel</Btn>
        <Btn variant="primary" onClick={() => onSave(b.id)} className={inline ? '' : 'flex-1'}>Save</Btn>
      </div>
    </div>
  )
}

function BookmarkCard(p: CardProps) {
  const { b, editing, onNavigate, onEdit, onDelete } = p
  const isEditing = editing === b.id
  return (
    <div onClick={() => !isEditing && onNavigate(b.url)}
      className={`group relative flex min-h-[96px] flex-col gap-2.5 rounded-[10px] border-[0.5px] p-3 transition-colors ${isEditing ? 'border-accent bg-surface-2' : 'cursor-pointer border-border bg-surface hover:border-accent/50 hover:bg-surface-2'}`}>
      {isEditing ? <EditFields {...p} /> : (
        <>
          <div className="flex items-center gap-2">
            <Favicon src={b.favicon} url={b.url} size={20} />
            <span className="truncate font-mono text-[11px] text-muted">{getDomain(b.url)}</span>
          </div>
          <p className="line-clamp-2 flex-1 text-[13px] leading-snug text-text">{b.title || getDomain(b.url)}</p>
          <div className="absolute right-1.5 top-1.5 flex gap-0.5 rounded-md bg-surface-2 opacity-0 transition-opacity group-hover:opacity-100">
            <RowIconBtn title="Edit" onClick={e => onEdit(b, e)}>✎</RowIconBtn>
            <RowIconBtn title="Delete" tone="danger" onClick={e => onDelete(b.id, e)}>✕</RowIconBtn>
          </div>
        </>
      )}
    </div>
  )
}

function BookmarkRow(p: CardProps) {
  const { b, editing, onNavigate, onEdit, onDelete } = p
  const isEditing = editing === b.id
  return (
    <div onClick={() => !isEditing && onNavigate(b.url)}
      className={`group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors ${isEditing ? 'bg-surface-2' : 'cursor-pointer hover:bg-surface-2'}`}>
      <Favicon src={b.favicon} url={b.url} />
      {isEditing ? <EditFields {...p} inline /> : (
        <>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] text-text">{b.title || getDomain(b.url)}</p>
            <p className="truncate font-mono text-[11px] text-muted">{b.url}</p>
          </div>
          <div className="flex shrink-0 gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
            <RowIconBtn title="Edit" onClick={e => onEdit(b, e)}>✎</RowIconBtn>
            <RowIconBtn title="Delete" tone="danger" onClick={e => onDelete(b.id, e)}>✕</RowIconBtn>
          </div>
        </>
      )}
    </div>
  )
}
