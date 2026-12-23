import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { APPS, type AppItem } from '../constants/apps'

const COLS = 3
const WIDTH = 320
const GAP = 8

export interface DrawerAnchor {
  el: HTMLElement
  /** 'below' hangs under the button, right edges level. 'right' opens beside the sidebar. */
  side: 'below' | 'right'
}

/** Any button can open the drawer: the app shell mounts the only copy of it. */
export const toggleApps = (el: HTMLElement, side: DrawerAnchor['side']) =>
  window.dispatchEvent(new CustomEvent<DrawerAnchor>('dhurta:apps', { detail: { el, side } }))

/** Whether the drawer is open, for a button's aria-expanded. */
export function useAppsOpen(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<boolean>).detail)
    window.addEventListener('dhurta:appsOpen', on)
    return () => window.removeEventListener('dhurta:appsOpen', on)
  }, [])
  return open
}

export function AppsButton({ className = '', side = 'below' }: { className?: string; side?: DrawerAnchor['side'] }) {
  const open = useAppsOpen()
  return (
    <button
      type="button" data-apps-trigger
      title="Dhurta Apps" aria-label="Dhurta Apps" aria-haspopup="dialog" aria-expanded={open}
      onClick={e => toggleApps(e.currentTarget, side)}
      className={`flex items-center justify-center rounded-xl p-2.5 transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
    >
      <AppsDots size={20} />
    </button>
  )
}

export function AppsDots({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      {[5, 12, 19].flatMap(y => [5, 12, 19].map(x => <circle key={`${x}${y}`} cx={x} cy={y} r="2" />))}
    </svg>
  )
}

export default function AppDrawer({ anchor, onClose, onOpen }: { anchor: DrawerAnchor; onClose: () => void; onOpen: (url: string) => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null)

  const sections = useMemo(() => {
    const m = new Map<string, AppItem[]>()
    for (const a of APPS) m.set(a.section, [...(m.get(a.section) ?? []), a])
    return [...m]
  }, [])

  // Anchored to its button; on a phone-sized window CSS turns it into a sheet.
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.el.getBoundingClientRect(), h = panel.current?.scrollHeight ?? 0
      const w = Math.min(WIDTH, window.innerWidth - 24)
      const left = anchor.side === 'below' ? r.right - w : r.right + GAP
      const wantTop = anchor.side === 'below' ? r.bottom + GAP : r.top
      const top = Math.max(12, Math.min(wantTop, window.innerHeight - h - 12))
      setPos({ left: Math.max(12, Math.min(left, window.innerWidth - w - 12)), top, maxHeight: window.innerHeight - top - 12 })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])

  const tiles = () => [...(panel.current?.querySelectorAll<HTMLElement>('[data-tile]') ?? [])]
  const placed = !!pos
  useEffect(() => { if (placed) tiles()[0]?.focus({ preventScroll: true }) }, [placed])

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Element
      if (!panel.current?.contains(t) && !anchor.el.contains(t)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      const list = tiles(), i = list.indexOf(document.activeElement as HTMLElement)
      const go = (n: number) => list[(n + list.length) % list.length]?.focus()
      if (e.key === 'Escape') { onClose(); anchor.el.focus() }
      else if (e.key === 'Tab') go(i < 0 ? 0 : i + (e.shiftKey ? -1 : 1))
      else if (e.key === 'ArrowRight') go(i + 1)
      else if (e.key === 'ArrowLeft') go(i < 0 ? -1 : i - 1)
      else if (e.key === 'ArrowDown') { if (i + COLS < list.length) go(i + COLS); else go(list.length - 1) }
      else if (e.key === 'ArrowUp') { if (i - COLS >= 0) go(i - COLS); else go(0) }
      else if (e.key === 'Home') go(0)
      else if (e.key === 'End') go(list.length - 1)
      else return
      e.preventDefault(); e.stopPropagation()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [anchor, onClose])

  return (
    <div className="fixed inset-0 z-[10000] pointer-events-none max-sm:pointer-events-auto max-sm:bg-black/50">
      <div
        ref={panel} role="dialog" aria-label="Dhurta Apps" data-panel-portal
        style={pos ? { '--l': `${pos.left}px`, '--t': `${pos.top}px`, '--mh': `${pos.maxHeight}px` } as React.CSSProperties : { visibility: 'hidden' }}
        className={[
          'pointer-events-auto absolute left-[var(--l)] top-[var(--t)] max-h-[var(--mh)] w-[320px] max-w-[calc(100vw-1.5rem)]',
          'overflow-y-auto overflow-x-hidden rounded-2xl border border-border bg-surface/85 shadow-[0_24px_64px_-12px_rgba(0,0,0,.55)] backdrop-blur-xl',
          'max-sm:inset-x-0 max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:max-h-[85vh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)]',
          'motion-safe:animate-fade-in',
        ].join(' ')}
      >
        {sections.map(([label, apps], si) => (
          <section key={label} aria-label={label} className={`p-3 ${si ? 'border-t border-border' : ''}`}>
            <h2 className="px-2 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-dim">{label}</h2>
            <div className="grid grid-cols-3 gap-0.5">
              {apps.map(a => (
                <a
                  key={a.id} data-tile href={a.url} target="_blank" rel="noopener noreferrer" title={a.name} draggable={false}
                  onClick={e => { e.preventDefault(); onClose(); onOpen(a.url) }}
                  className="group flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-2 text-text-dim transition-colors duration-[120ms] hover:bg-surface-3 hover:text-text focus-visible:bg-surface-3 focus-visible:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 ring-1 ring-border/60">
                    <AppIcon app={a} />
                  </span>
                  <span className="w-full truncate text-center text-[10px] font-medium leading-[14px]">{a.name}</span>
                </a>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

function AppIcon({ app }: { app: AppItem }) {
  const [failed, setFailed] = useState(false)
  if (!app.icon || failed) {
    return (
      <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-accent to-secondary text-[12px] font-semibold text-on-accent">
        {app.name[0].toUpperCase()}
      </span>
    )
  }
  return (
    <img src={app.icon} alt="" width={24} height={24} draggable={false} onError={() => setFailed(true)}
      className="h-6 w-6 object-contain opacity-90 transition-opacity duration-[120ms] group-hover:opacity-100 group-focus-visible:opacity-100" />
  )
}
