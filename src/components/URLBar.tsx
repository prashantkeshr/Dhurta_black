import React, { useState, useRef, useEffect, useCallback, useId } from 'react'
import type { SecuritySettings, Extension, Download } from '../types'
import Icon from './ui/Icon'

interface Props {
  url: string
  loading: boolean
  ghost: boolean
  jsDisabled: boolean
  activeTabId: number
  zoomLevel: number
  securityStatus: SecuritySettings
  extensions?: Extension[]
  downloads?: Download[]
  theme?: 'dark' | 'light'
  warmthLevel?: number
  onNavigate: (url: string) => void
  onBack: () => void
  onForward: () => void
  onReload: () => void
  onToggleJS: () => void
  onBookmark: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  onZoomReset: () => void
  onOpenFile: () => void
  onOpenExtensions?: () => void
  onOpenDownloads?: () => void
  onThemeToggle?: () => void
  onWarmthChange?: (level: number) => void
  showBookmarksBar?: boolean
  onToggleBookmarksBar?: () => void
  readerMode?: boolean
  onToggleReader?: () => void
  /** Active page has a video — show the picture-in-picture button. */
  hasVideo?: boolean
  pipActive?: boolean
  onOpenSecurity?: () => void
}

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

export default function URLBar({
  url,
  loading,
  ghost,
  jsDisabled,
  activeTabId,
  zoomLevel,
  securityStatus,
  extensions = [],
  downloads = [],
  onNavigate,
  onBack,
  onForward,
  onReload,
  onToggleJS,
  onBookmark,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onOpenFile,
  onOpenExtensions: _onOpenExtensions,  // kept in Props for callers; native menu handles it via IPC
  onOpenDownloads,
  theme = 'dark',
  warmthLevel = 0,
  onThemeToggle,
  onWarmthChange: _onWarmthChange,  // warmth popup is native; kept in Props for callers
  showBookmarksBar = false,
  onToggleBookmarksBar,
  readerMode = false,
  onToggleReader,
  hasVideo = false,
  pipActive = false,
  onOpenSecurity,
}: Props) {
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState(url)
  const [bookmarked, setBookmarked] = useState(false)
  const [bookmarkFlash, setBookmarkFlash] = useState(false)
  const [findMode, setFindMode] = useState(false)
  const [findText, setFindText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const lockBtnRef = useRef<HTMLButtonElement>(null)

  // Picture-in-picture. Failures (menu, Alt+P or this button) come back as
  // 'pip:error' and show inline — a popover below the bar would sit under the page.
  const [pipNote, setPipNote] = useState<string | null>(null)
  const pipNoteTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    if (!isElectron) return
    const onErr = (msg: string) => {
      setPipNote(msg || 'Picture-in-picture failed')
      clearTimeout(pipNoteTimer.current)
      pipNoteTimer.current = setTimeout(() => setPipNote(null), 5000)
    }
    window.dhurta.on('pip:error', onErr as never)
    return () => { window.dhurta.off('pip:error', onErr as never); clearTimeout(pipNoteTimer.current) }
  }, [])
  useEffect(() => { setPipNote(null) }, [activeTabId])

  // Site info popup — a real child BrowserWindow that floats above the
  // BrowserView natively (like Downloads/Warmth), instead of the old approach
  // of concealing the BrowserView (hiding the whole page) so a React dropdown
  // could show through it. The page stays fully visible underneath, matching
  // how Chrome/Firefox/Edge show their own site-info popups.
  const openSitePopup = useCallback(async () => {
    if (!isElectron || !lockBtnRef.current) return
    const rect = lockBtnRef.current.getBoundingClientRect()
    const [wx, wy] = await (window as any).dhurta.getWindowPos() as [number, number]
    await (window as any).dhurta.showSitePopup(
      { x: Math.round(wx + rect.left), y: Math.round(wy + rect.bottom + 6) },
      activeTabId,
      url
    )
  }, [activeTabId, url])

  // Sync input when url changes from outside
  useEffect(() => {
    if (!editing) setInput(url)
  }, [url]) // eslint-disable-line react-hooks/exhaustive-deps

  // Check bookmark state when URL changes
  useEffect(() => {
    if (!isElectron || !url || url.startsWith('dhurta://') || url === '') {
      setBookmarked(false)
      return
    }
    window.dhurta.isBookmarked(url).then(setBookmarked).catch(() => setBookmarked(false))
  }, [url])

  // Listen for "open find bar" from native three-dot menu
  useEffect(() => {
    const handler = () => setFindMode(true)
    window.addEventListener('dhurta:findInPage', handler)
    return () => window.removeEventListener('dhurta:findInPage', handler)
  }, [])

  // Ctrl+L: focus address bar + select all (dispatched from App.tsx keyboard handler)
  useEffect(() => {
    const handler = () => {
      setEditing(true)
      setInput(url)
      setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 0)
    }
    window.addEventListener('dhurta:focusUrlBar', handler)
    return () => window.removeEventListener('dhurta:focusUrlBar', handler)
  }, [url])

  useEffect(() => {
    if (findMode) setTimeout(() => findRef.current?.focus(), 50)
  }, [findMode])

  const handleFocus = () => {
    setEditing(true)
    setInput(url)
    setTimeout(() => inputRef.current?.select(), 0)
  }

  const handleBlur = () => setEditing(false)

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { onNavigate(input); inputRef.current?.blur() }
    if (e.key === 'Escape') { setInput(url); inputRef.current?.blur() }
  }

  const handleBookmarkClick = useCallback(async () => {
    if (!isElectron || !url || url.startsWith('dhurta://')) return
    await onBookmark()
    setBookmarked(true)
    setBookmarkFlash(true)
    setTimeout(() => setBookmarkFlash(false), 1200)
  }, [onBookmark, url])

  const handleFindKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setFindMode(false)
      setFindText('')
      if (isElectron) window.dhurta.findInPageStop()
      return
    }
    if (e.key === 'Enter' && isElectron && findText.trim()) {
      window.dhurta.findInPageNext(findText.trim(), !e.shiftKey)
    }
  }

  const displayUrl = editing ? input : formatDisplay(url)
  const zoomPct = Math.round(zoomLevel * 100)
  const zoomedAway = zoomLevel < 0.95 || zoomLevel > 1.05
  const activeSecurityCount = Object.values(securityStatus).filter(Boolean).length
  const isRealPage = url && !url.startsWith('dhurta://') && url !== '' && url !== 'about:blank'
  // Ghost tabs never leak by design (always on some masking rail, or fail
  // closed) — always Protected. Normal/Chakra tabs are Protected only when VPN
  // is actually toggled on, matching what the security chips already reflect.
  const isProtected = ghost || securityStatus.ipRotation

  // Tools moved into the native ⋮ menu (reader, warmth, theme, bookmarks bar, open file)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const openWarmthPopup = useCallback(async () => {
    if (!isElectron || !moreBtnRef.current) return
    const rect = moreBtnRef.current.getBoundingClientRect()
    const [wx, wy] = await (window as any).dhurta.getWindowPos() as [number, number]
    await (window as any).dhurta.showWarmthPopup({ x: Math.round(wx + rect.right - 260), y: Math.round(wy + rect.bottom + 2) })
  }, [])
  useEffect(() => {
    if (!isElectron) return
    const handler = (p: { action: string; tool?: string }) => {
      if (p?.action !== 'urlbarTool') return
      if (p.tool === 'reader') onToggleReader?.()
      else if (p.tool === 'theme') onThemeToggle?.()
      else if (p.tool === 'bookmarksBar') onToggleBookmarksBar?.()
      else if (p.tool === 'openFile') onOpenFile()
      else if (p.tool === 'warmth') openWarmthPopup()
    }
    window.dhurta.on('menu:action', handler as never)
    return () => window.dhurta.off('menu:action', handler as never)
  }, [onToggleReader, onThemeToggle, onToggleBookmarksBar, onOpenFile, openWarmthPopup])

  const focusAddress = () => {
    setEditing(true)
    setInput(url)
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 0)
  }

  return (
    <div
      className={[
        'url-bar relative z-50 flex h-10 shrink-0 items-center gap-2 px-2',
        ghost ? 'bg-[rgb(var(--color-ghost-tab))]' : 'bg-surface-2',
      ].join(' ')}
    >
      {/* Navigation */}
      <div className="flex shrink-0 items-center">
        <BarBtn onClick={onBack} title="Back (Alt+←)"><Icon src="chrome/back" size={16} /></BarBtn>
        <BarBtn onClick={onForward} title="Forward (Alt+→)"><Icon src="chrome/forward" size={16} /></BarBtn>
        <BarBtn onClick={onReload} title={loading ? 'Stop loading (Esc)' : 'Reload (F5)'}>
          {loading
            ? <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="4.5" y1="4.5" x2="11.5" y2="11.5" /><line x1="11.5" y1="4.5" x2="4.5" y2="11.5" /></svg>
            : <Icon src="chrome/reload" size={16} />}
        </BarBtn>
      </div>

      {/* Dhurta Shield — protection state for this tab */}
      <button
        type="button"
        data-panel-toggle
        onClick={() => onOpenSecurity?.()}
        title={ghost
          ? 'Ghost tab — routed through Tor onion routing'
          : isProtected
            ? `Protected — ${activeSecurityCount} protection${activeSecurityCount === 1 ? '' : 's'} on (VPN active)`
            : `Exposed — your real IP is visible to sites. ${activeSecurityCount} protection${activeSecurityCount === 1 ? '' : 's'} on. Click to open Security.`}
        aria-label="Dhurta Shield"
        className={[
          'flex h-7 shrink-0 items-center gap-1 rounded-[7px] px-2 transition-colors duration-[120ms] hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
          ghost ? 'bg-purple/15 text-purple' : 'bg-surface',
        ].join(' ')}
      >
        <Icon src="chrome/shield" size={17} className={ghost ? 'text-purple' : isProtected ? 'text-success' : 'text-warning'} />
        {ghost
          ? <span className="text-[10px] font-medium italic">Ghost</span>
          : <span className={`font-mono text-[10px] tabular-nums ${isProtected ? 'text-success' : 'text-warning'}`}>{activeSecurityCount}</span>}
      </button>

      {/* Address field — display / edit / ghost (Figma 2:328, 2:5447, 2:5480) */}
      <div
        className={[
          'url-input-box relative flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[7px] border bg-obsidian px-2.5 transition-colors duration-[120ms]',
          editing
            ? (ghost ? 'border-purple' : 'border-accent')
            : (ghost ? 'border-purple/40 hover:border-purple/70' : 'border-border hover:border-muted/50'),
        ].join(' ')}
      >
        <button
          ref={lockBtnRef}
          type="button"
          onClick={openSitePopup}
          title="Site information and controls"
          aria-label="Site information"
          className="flex shrink-0 items-center justify-center rounded transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        >
          {url.startsWith('https://')
            ? <Icon src="chrome/lock" size={13} className="text-success" />
            : url.startsWith('file://')
              ? <Icon src="chrome/bookmark" size={13} className="text-info" />
              : isRealPage
                ? <Icon src="chrome/lock" size={13} className="text-warning" />
                : <Icon src="chrome/search" size={13} className="text-muted" />}
        </button>

        <div className="relative flex h-full min-w-0 flex-1 items-center">
          {!editing && (
            <div className="absolute inset-0 flex min-w-0 cursor-text items-center overflow-hidden" onClick={focusAddress}>
              <UrlDomainDisplay url={url} displayUrl={displayUrl} ghost={ghost} />
            </div>
          )}
          <input
            ref={inputRef}
            aria-label="Address and search bar"
            className={`h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted ${!editing ? 'absolute inset-0 w-full cursor-text opacity-0' : ''}`}
            value={editing ? input : displayUrl}
            placeholder="Search or enter address"
            onChange={(e) => setInput(e.target.value)}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        {editing
          ? <kbd className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">↵</kbd>
          : <Icon src="chrome/search" size={12} className="text-muted" />}
      </div>

      {/* Find in page (inline) */}
      {findMode && (
        <div className="flex h-7 shrink-0 items-center gap-1 rounded-[7px] border border-accent bg-obsidian px-2">
          <input
            ref={findRef}
            aria-label="Find in page"
            value={findText}
            onChange={e => {
              setFindText(e.target.value)
              if (isElectron && e.target.value) window.dhurta.findInPage(e.target.value)
            }}
            onKeyDown={handleFindKey}
            placeholder="Find in page"
            className="w-32 bg-transparent text-xs text-text outline-none placeholder:text-muted"
          />
          <button type="button" onClick={() => isElectron && findText && window.dhurta.findInPageNext(findText, false)} className="px-0.5 text-xs text-muted hover:text-text" title="Previous (Shift+Enter)" aria-label="Previous match">↑</button>
          <button type="button" onClick={() => isElectron && findText && window.dhurta.findInPageNext(findText, true)} className="px-0.5 text-xs text-muted hover:text-text" title="Next (Enter)" aria-label="Next match">↓</button>
          <button type="button" onClick={() => { setFindMode(false); setFindText(''); if (isElectron) window.dhurta.findInPageStop() }} className="px-0.5 text-xs text-muted hover:text-text" title="Close (Esc)" aria-label="Close find">✕</button>
        </div>
      )}

      {/* JS state */}
      <button
        type="button"
        onClick={onToggleJS}
        title={jsDisabled ? 'JavaScript is off — click to enable' : 'JavaScript is on — click to disable'}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 font-mono text-[11px] text-muted transition-colors duration-[120ms] hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        JS <span aria-hidden className={`h-[5px] w-[5px] rounded-full ${jsDisabled ? 'bg-danger' : 'bg-success'}`} />
      </button>

      {/* Zoom */}
      <div className="flex shrink-0 items-center font-mono text-[11px] text-muted">
        <button type="button" onClick={onZoomOut} title="Zoom out (Ctrl+-)" aria-label="Zoom out" className="flex h-7 w-5 items-center justify-center rounded hover:text-text">−</button>
        <button
          type="button"
          onClick={onZoomReset}
          title="Reset zoom (Ctrl+0)"
          className={`h-7 min-w-[38px] rounded px-1 tabular-nums transition-colors hover:text-text ${zoomedAway ? 'text-accent' : ''}`}
        >{zoomPct}%</button>
        <button type="button" onClick={onZoomIn} title="Zoom in (Ctrl++)" aria-label="Zoom in" className="flex h-7 w-5 items-center justify-center rounded hover:text-text">+</button>
      </div>

      {/* Actions */}
      <div className="flex shrink-0 items-center">
        {pipNote && (
          <span role="alert" className="mr-1 max-w-[260px] truncate rounded-md bg-danger/15 px-2 py-1 text-[11px] text-danger" title={pipNote}>{pipNote}</span>
        )}
        {(hasVideo || pipActive) && (
          <BarBtn
            onClick={() => { if (isElectron) { setPipNote(null); window.dhurta.pipVideoMode() } }}
            title={pipActive ? 'Exit picture-in-picture (Alt+P)' : 'Picture-in-picture (Alt+P)'}
            active={pipActive}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
              <rect x="1.5" y="3" width="13" height="10" rx="1.8" />
              <rect x="8" y="7.5" width="5" height="4" rx="0.8" fill="currentColor" stroke="none" />
            </svg>
          </BarBtn>
        )}
        {isRealPage && (
          <BarBtn
            onClick={handleBookmarkClick}
            title={bookmarked ? 'Bookmarked' : 'Bookmark this page (Ctrl+D)'}
            active={bookmarked}
            className={bookmarkFlash ? 'scale-110' : ''}
          >
            {bookmarked
              ? <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.6l1.98 4.01 4.42.64-3.2 3.12.76 4.4L8 11.69l-3.96 2.08.76-4.4L1.6 6.25l4.42-.64L8 1.6z" /></svg>
              : <Icon src="chrome/star" size={16} />}
          </BarBtn>
        )}
        <ExtensionTray extensions={extensions} />
        {downloads.some(d => d.state === 'progressing') && <DownloadTray downloads={downloads} onOpenPanel={onOpenDownloads} />}
        <BarBtn
          ref={moreBtnRef}
          onClick={() => isElectron && window.dhurta.showThreeDotMenu({ url, readerMode, theme, showBookmarksBar })}
          title="More options"
          active={readerMode || warmthLevel > 0}
        >
          <Icon src="chrome/more" size={16} />
        </BarBtn>
      </div>
    </div>
  )
}

const BarBtn = React.forwardRef<HTMLButtonElement, {
  children: React.ReactNode; onClick: () => void; title: string; active?: boolean; className?: string
}>(function BarBtn({ children, onClick, title, active, className = '' }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={[
        'relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-all duration-[120ms] hover:bg-hover active:scale-95 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
        active ? 'text-accent' : 'text-muted hover:text-text',
        className,
      ].join(' ')}
    >
      {children}
    </button>
  )
})

function formatDisplay(url: string) {
  try {
    const u = new URL(url)
    return u.hostname + (u.pathname !== '/' ? u.pathname : '')
  } catch { return url }
}

function UrlDomainDisplay({ url, displayUrl, ghost }: { url: string; displayUrl: string; ghost: boolean }) {
  if (!url || url.startsWith('dhurta://') || url === 'about:blank') {
    return <span className="truncate text-[13px] text-muted">{url.startsWith('dhurta://') && url !== 'dhurta://newtab' ? url : (ghost ? 'Ghost tab — search privately' : 'Search or enter address')}</span>
  }
  try {
    const u = new URL(url)
    const scheme = u.protocol === 'https:' ? '' : u.protocol + '//'
    const domain = u.hostname.replace(/^www\./, '')
    const path = (u.pathname !== '/' ? u.pathname : '') + (u.search || '')
    return (
      <span className={`flex min-w-0 items-baseline truncate text-[13px] ${ghost ? 'italic' : ''}`}>
        {scheme && <span className="shrink-0 text-muted">{scheme}</span>}
        <span className="shrink-0 text-text">{domain}</span>
        {path && <span className="truncate text-muted">{path}</span>}
      </span>
    )
  } catch {
    return <span className="truncate text-[13px] text-muted">{displayUrl}</span>
  }
}

// Extension tray — native OS menu so it renders above the BrowserView.
function ExtensionTray({ extensions }: { extensions: Extension[] }) {
  const handleClick = () => {
    if (!isElectron) return
    if (extensions.length === 0) window.dispatchEvent(new CustomEvent('dhurta:navigate', { detail: 'dhurta://extensions' }))
    window.dhurta.showExtensionTrayMenu()
  }
  const count = extensions.length
  return (
    <BarBtn onClick={handleClick} title={count ? `${count} extension${count !== 1 ? 's' : ''}` : 'Extensions — install one'}>
      <Icon src="chrome/extension" size={16} />
      {count > 0 && (
        <span className="pointer-events-none absolute right-0.5 top-0.5 flex h-3 min-w-[12px] items-center justify-center rounded-full bg-secondary px-0.5 font-mono text-[8px] font-bold leading-none text-on-accent">
          {count > 9 ? '9+' : count}
        </span>
      )}
    </BarBtn>
  )
}

// Download tray — only while something is downloading; opens a native child window above the page.
function DownloadTray({ downloads, onOpenPanel }: { downloads: Download[]; onOpenPanel?: () => void }) {
  const btnRef = useRef<HTMLButtonElement>(null)
  const active = downloads.filter(d => d.state === 'progressing')
  const openPopup = useCallback(async () => {
    if (!isElectron || !btnRef.current) { onOpenPanel?.(); return }
    const rect = btnRef.current.getBoundingClientRect()
    const [wx, wy] = await (window as any).dhurta.getWindowPos() as [number, number]
    await (window as any).dhurta.showDownloadPopup({ x: Math.round(wx + rect.right - 320), y: Math.round(wy + rect.bottom + 2) })
  }, [onOpenPanel])
  return (
    <BarBtn ref={btnRef} onClick={openPopup} title={`${active.length} download${active.length !== 1 ? 's' : ''} in progress`} active>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <line x1="8" y1="2" x2="8" y2="10" /><polyline points="4.5,7 8,10.5 11.5,7" /><line x1="3" y1="13.5" x2="13" y2="13.5" />
      </svg>
      <span className="pointer-events-none absolute right-0.5 top-0.5 flex h-3 min-w-[12px] items-center justify-center rounded-full bg-accent px-0.5 font-mono text-[8px] font-bold leading-none text-on-accent">
        {active.length > 9 ? '9+' : active.length}
      </span>
    </BarBtn>
  )
}
