import React from 'react'
import type { Bookmark } from '../types'
import Icon from './ui/Icon'

interface Props {
  bookmarks: Bookmark[]
  onNavigate: (url: string) => void
  onRemove: (id: number) => void
}

/** Figma "Bookmarks bar" (2:361): 28px, 12px bookmark glyph + 11px muted label. */
export default function BookmarksBar({ bookmarks, onNavigate, onRemove }: Props) {
  return (
    <nav
      aria-label="Bookmarks bar"
      className="bookmarks-bar no-drag flex h-7 shrink-0 items-center gap-1 overflow-x-auto bg-surface pl-2 pr-2 no-scrollbar"
    >
      {bookmarks.length === 0 ? (
        <span className="select-none px-1 text-[11px] text-muted">
          No bookmarks yet — press the star in the address bar to add one
        </span>
      ) : (
        bookmarks.slice(0, 30).map((b) => (
          <BookmarkChip key={b.id} bookmark={b} onNavigate={onNavigate} onRemove={onRemove} />
        ))
      )}
    </nav>
  )
}

function BookmarkChip({ bookmark: b, onNavigate, onRemove }: {
  bookmark: Bookmark
  onNavigate: (url: string) => void
  onRemove: (id: number) => void
}) {
  return (
    <div className="group relative flex h-6 max-w-[180px] shrink-0 items-center rounded-md transition-colors duration-[120ms] hover:bg-surface-2">
      <button
        type="button"
        onClick={() => onNavigate(b.url)}
        title={`${b.title || hostname(b.url)}\n${b.url}`}
        className="flex h-full min-w-0 items-center gap-1.5 rounded-md pl-1.5 pr-2 text-muted transition-colors group-hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        {b.favicon
          ? <img src={b.favicon} className="h-3 w-3 shrink-0 rounded-sm" alt="" draggable={false} />
          : <Icon src="chrome/bookmark" size={12} />}
        <span className="truncate text-[11px] leading-none">{b.title || hostname(b.url)}</span>
      </button>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onRemove(b.id) }}
        title="Remove bookmark"
        aria-label={`Remove bookmark ${b.title || hostname(b.url)}`}
        className="absolute -right-1 -top-1 z-10 hidden h-3.5 w-3.5 items-center justify-center rounded-full border-[0.5px] border-border bg-surface-3 text-[9px] leading-none text-muted hover:text-danger group-hover:flex focus-visible:flex"
      >×</button>
    </div>
  )
}

function hostname(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}
