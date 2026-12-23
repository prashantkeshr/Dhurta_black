import React, { useState, useRef, useCallback, useEffect } from 'react'
import type { Tab, TabGroup } from '../types'
import Icon from './ui/Icon'

const GROUP_COLOR_MAP: Record<string, string> = {
  red:    '#F38E99',
  orange: '#EBC084',
  yellow: '#E6D58A',
  green:  '#80D5AC',
  teal:   '#85C8BD',
  blue:   '#99BCED',
  purple: '#C0AAF0',
  pink:   '#F0A8CF',
  gray:   '#9BA9BA',
}

interface Props {
  tabs: Tab[]
  activeTabId: number
  onSwitch: (id: number) => void
  onClose: (id: number) => void
  onNew: () => void
  onNewGhost: () => void
  onDuplicate: (id: number) => void
  onBookmark: (id: number) => void
  onCloseOthers: (id: number) => void
  onPin: (id: number) => void
  onMute: (id: number) => void
  groups: TabGroup[]
  onToggleGroup: (groupId: number) => void
  onRenameGroup: (groupId: number, name: string) => void
  onDeleteGroup: (groupId: number) => void
  pipActive?: boolean
  pipTitle?: string
}

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

/** Figma "Tab bar" (2:307) + "Tab chip" states (2:5446): 34px strip, 28px chips. */
export default function TabBar({ tabs, activeTabId, onSwitch, onClose, onNew, onMute, groups, onToggleGroup, onRenameGroup, onDeleteGroup, pipActive, pipTitle }: Props) {
  // PiP chip drag state — position in viewport coords
  const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null)
  const pipDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)

  const handlePipMouseDown = useCallback((e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button[data-close]')) return
    e.preventDefault()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    pipDragRef.current = { startX: e.clientX, startY: e.clientY, origX: rect.left, origY: rect.top }
    const onMove = (ev: MouseEvent) => {
      if (!pipDragRef.current) return
      const dx = ev.clientX - pipDragRef.current.startX
      const dy = ev.clientY - pipDragRef.current.startY
      setPipPos({ x: pipDragRef.current.origX + dx, y: pipDragRef.current.origY + dy })
    }
    const onUp = () => {
      pipDragRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  // Keep the current tab in view when there are too many to show.
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => { strip.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [activeTabId, tabs.length])

  const [editingGroupId, setEditingGroupId] = useState<number | null>(null)
  const [editGroupName, setEditGroupName]   = useState('')

  // Tab hover preview tooltip
  const [tooltip, setTooltip] = useState<{ id: number; x: number; y: number } | null>(null)
  const tooltipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTooltip = () => {
    if (tooltipTimer.current) clearTimeout(tooltipTimer.current)
    setTooltip(null)
  }
  const scheduleTooltip = (id: number, rect: DOMRect) => {
    clearTooltip()
    tooltipTimer.current = setTimeout(() => setTooltip({ id, x: rect.left, y: rect.bottom + 4 }), 500)
  }
  useEffect(() => () => { if (tooltipTimer.current) clearTimeout(tooltipTimer.current) }, [])

  // Pinned first, then grouped (by group id, preserving insertion order), then ungrouped
  const sortedTabs = [...tabs].sort((a, b) => {
    if (a.pinned && !b.pinned) return -1
    if (!a.pinned && b.pinned) return 1
    const ag = a.groupId ?? Infinity
    const bg = b.groupId ?? Infinity
    return ag === bg ? 0 : ag < bg ? -1 : 1
  })

  // Tab right-click: native OS menu (renders above the BrowserView)
  const handleTabContextMenu = async (e: React.MouseEvent, tabId: number) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isElectron) return
    await window.dhurta.showTabContextMenu({ tabId, tabCount: tabs.length, x: e.clientX, y: e.clientY })
  }

  const els: React.ReactNode[] = []
  let lastGroupId: number | null | undefined = undefined

  for (const tab of sortedTabs) {
    const group = tab.groupId != null ? groups.find(g => g.id === tab.groupId) : null
    const groupColor = group ? (GROUP_COLOR_MAP[group.color] ?? '#9BA9BA') : null

    // Group label before the first tab of each group
    if (group && tab.groupId !== lastGroupId) {
      const isEditing = editingGroupId === group.id
      els.push(
        <div key={`group-chip-${group.id}`} className="flex h-7 shrink-0 items-center">
          {isEditing ? (
            <input
              autoFocus
              aria-label="Group name"
              className="h-6 w-24 rounded-md border bg-obsidian px-2 text-[11px] text-text outline-none"
              style={{ borderColor: groupColor ?? undefined }}
              value={editGroupName}
              onChange={e => setEditGroupName(e.target.value)}
              onBlur={() => { onRenameGroup(group.id, editGroupName.trim() || group.name); setEditingGroupId(null) }}
              onKeyDown={e => {
                if (e.key === 'Enter') { onRenameGroup(group.id, editGroupName.trim() || group.name); setEditingGroupId(null) }
                if (e.key === 'Escape') setEditingGroupId(null)
              }}
            />
          ) : (
            <div
              className="group/grp flex h-6 select-none items-center gap-1 rounded-md pl-2 pr-1 text-[11px] font-medium"
              style={{ background: `${groupColor}26`, color: groupColor ?? undefined }}
            >
              <button
                type="button"
                title={group.collapsed ? `Expand group "${group.name}" (double-click to rename)` : `Collapse group "${group.name}" (double-click to rename)`}
                onDoubleClick={() => { setEditingGroupId(group.id); setEditGroupName(group.name) }}
                onClick={() => onToggleGroup(group.id)}
                className="flex items-center gap-1 focus-visible:outline-none"
              >
                <span className="text-[8px]">{group.collapsed ? '▶' : '▼'}</span>
                <span>{group.name}</span>
              </button>
              <button
                type="button"
                className="flex h-4 w-4 items-center justify-center rounded opacity-50 hover:opacity-100"
                title="Delete group"
                aria-label="Delete tab group"
                onClick={e => { e.stopPropagation(); onDeleteGroup(group.id) }}
              >×</button>
            </div>
          )}
        </div>
      )
    }
    lastGroupId = tab.groupId

    // Collapsed groups show only their label
    if (group?.collapsed) continue

    const active = tab.id === activeTabId
    const topBar = tab.ghost ? 'bg-neon' : groupColor ? '' : active ? 'bg-accent' : ''

    const base = [
      'tab-chip group relative flex h-7 cursor-pointer select-none items-center rounded-[6px] transition-colors duration-[120ms]',
      tab.ghost
        ? (active ? 'bg-surface-3 text-text' : 'bg-surface text-muted hover:bg-surface-2 hover:text-text')
        : (active ? 'bg-surface-3 text-text' : 'bg-surface text-muted hover:bg-surface-2 hover:text-text'),
    ].join(' ')

    const favicon = (
      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        {tab.loading
          ? <Icon src="chrome/spinner" size={14} className="animate-spin text-accent" />
          : tab.favicon
            ? <img src={tab.favicon} className="h-3.5 w-3.5 rounded-sm" alt="" draggable={false} />
            : <Icon src="chrome/globe" size={14} className={tab.ghost ? 'text-neon' : 'text-muted'} />}
      </span>
    )

    const marker = (topBar || groupColor) ? (
      <span
        aria-hidden
        className={`pointer-events-none absolute left-2 right-2 top-0 h-0.5 rounded-b-sm ${topBar}`}
        style={groupColor && !tab.ghost ? { background: groupColor } : undefined}
      />
    ) : null

    if (tab.pinned) {
      els.push(
        <div
          key={tab.id}
          role="tab"
          aria-selected={active}
          tabIndex={0}
          onClick={() => onSwitch(tab.id)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSwitch(tab.id) } }}
          onContextMenu={(e) => handleTabContextMenu(e, tab.id)}
          title={tab.title || 'New Tab'}
          data-active={active}
          className={`${base} w-9 shrink-0 justify-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent`}
        >
          {marker}
          {favicon}
        </div>
      )
      continue
    }

    els.push(
      <div
        key={tab.id}
        role="tab"
        aria-selected={active}
        tabIndex={0}
        onClick={() => onSwitch(tab.id)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSwitch(tab.id) } }}
        onAuxClick={e => { if (e.button === 1) { e.preventDefault(); onClose(tab.id) } }}
        onContextMenu={(e) => handleTabContextMenu(e, tab.id)}
        onMouseEnter={(e) => scheduleTooltip(tab.id, e.currentTarget.getBoundingClientRect())}
        onMouseLeave={clearTooltip}
        aria-label={tab.title || 'New Tab'}
        data-active={active}
        className={`${base} tab-fit ${active ? 'min-w-[64px]' : 'min-w-[34px]'} focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent`}
      >
        {marker}
        {favicon}
        <span className={`tab-title min-w-0 flex-1 truncate text-xs leading-none ${tab.ghost ? 'italic' : ''}`}>
          {tab.title || 'New Tab'}
        </span>
        {(tab.playing || tab.muted) && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onMute(tab.id) }}
            title={tab.muted ? 'Unmute tab' : 'Mute tab'}
            aria-label={tab.muted ? 'Unmute tab' : 'Mute tab'}
            className={`tab-sound flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] leading-none transition-colors hover:text-text ${tab.muted ? 'text-muted line-through' : 'text-accent'} ${tab.playing && !tab.muted ? 'tab-audio-playing' : ''}`}
          >♩</button>
        )}
        <button
          type="button"
          aria-label="Close tab"
          title="Close tab (Ctrl+W)"
          onClick={(e) => { e.stopPropagation(); onClose(tab.id) }}
          className={[
            'tab-close h-4 w-4 shrink-0 items-center justify-center rounded text-muted transition-opacity duration-[120ms] hover:bg-hover hover:text-text',
            active ? 'flex' : 'hidden group-hover:flex',
          ].join(' ')}
        >
          <Icon src="chrome/tab-close" size={12} />
        </button>
      </div>
    )
  }

  return (
    <div
      role="tablist"
      aria-label="Tabs"
      className="tab-bar no-drag relative flex h-[34px] shrink-0 items-center gap-[5px] bg-obsidian pl-2 pr-2"
    >
      {/* Like Chrome: tabs share the space and shrink to their icon, then the strip scrolls. */}
      <div ref={strip} onWheel={e => { if (!e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY + e.deltaX }} className="no-scrollbar flex h-full min-w-0 items-center gap-[5px] overflow-x-auto overflow-y-hidden">
        {els}
      </div>

      <button
        type="button"
        onClick={onNew}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted transition-colors duration-[120ms] hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        title="New tab (Ctrl+T)"
        aria-label="New tab"
      >
        <Icon src="chrome/new-tab" size={18} />
      </button>

      {/* Tab hover preview */}
      {tooltip && (() => {
        const t = tabs.find(t => t.id === tooltip.id)
        if (!t) return null
        return (
          <div
            style={{ position: 'fixed', left: Math.min(tooltip.x, window.innerWidth - 260), top: tooltip.y, zIndex: 9999 }}
            className="pointer-events-none max-w-[256px] animate-fade-in rounded-lg border-[0.5px] border-border bg-surface-3 px-3 py-2 shadow-xl"
          >
            <p className="truncate text-[11px] text-text">{t.title || 'New Tab'}</p>
            {t.url && t.url !== 'about:blank' && (
              <p className="mt-0.5 truncate font-mono text-[10px] text-muted">{t.url}</p>
            )}
          </div>
        )
      })()}

      {/* PiP active chip — draggable indicator */}
      {pipActive && (
        <div
          onMouseDown={handlePipMouseDown}
          style={pipPos
            ? { position: 'fixed', left: pipPos.x, top: pipPos.y, zIndex: 9999 }
            : { position: 'fixed', right: 150, top: 4, zIndex: 9999 }}
          className="no-drag flex h-6 cursor-grab select-none items-center gap-1.5 rounded-md border-[0.5px] border-accent/50 bg-surface-3 px-2 font-mono text-[10px] text-accent shadow-lg"
          title="A video is popped out. Drag to move this label"
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.3">
            <rect x="1" y="3" width="9" height="7" rx="1.5" />
            <rect x="5.5" y="5" width="4" height="3" rx="1" fill="currentColor" stroke="none" />
          </svg>
          <span className="max-w-[80px] truncate">{pipTitle || 'PiP'}</span>
          <button
            type="button"
            data-close
            onClick={() => isElectron && window.dhurta.closePip()}
            className="ml-0.5 cursor-pointer text-muted transition-colors hover:text-text"
            title="Close video pop-up"
            aria-label="Close video pop-up"
          >✕</button>
        </div>
      )}
    </div>
  )
}
