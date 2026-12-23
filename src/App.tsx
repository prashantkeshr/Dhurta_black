import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBrowser, SINGLETON_PAGES } from './store/useBrowser'
import { useTheme } from './store/useTheme'
import TitleBar from './components/TitleBar'
import AppDrawer, { type DrawerAnchor } from './components/AppDrawer'
import DevStatusBar from './components/DevStatusBar'
import Sidebar from './components/Sidebar'
import TabBar from './components/TabBar'
import URLBar from './components/URLBar'
import NewTabPage from './components/NewTabPage'
import HistoryPanel from './components/panels/HistoryPanel'
import BookmarksPanel from './components/panels/BookmarksPanel'
import InterceptorPanel from './components/panels/InterceptorPanel'
import NetworkPanel from './components/panels/NetworkPanel'
import SettingsPanel from './components/panels/SettingsPanel'
import SecurityPanel from './components/panels/SecurityPanel'
import ConnectPanel from './components/panels/ConnectPanel'
import DownloadsPanel from './components/panels/DownloadsPanel'
import ExtensionsPanel from './components/panels/ExtensionsPanel'
import DataHubPanel from './components/panels/DataHubPanel'
import TransparencyPanel from './components/panels/TransparencyPanel'
import ShortcutsPanel from './components/panels/ShortcutsPanel'
import AIPanel from './components/panels/AIPanel'
import MediaPanel from './components/panels/MediaPanel'
import ContainersPanel from './components/panels/ContainersPanel'
import ProxyMatrixPanel from './components/panels/ProxyMatrixPanel'
import CodeSandboxPanel from './components/panels/CodeSandboxPanel'
import AnimationPanel from './components/panels/AnimationPanel'
import ProfileManagerPanel from './components/panels/ProfileManagerPanel'
import BookmarksBar from './components/BookmarksBar'
import LockScreen from './components/LockScreen'
import NotificationPermissionBanner from './components/NotificationPermissionBanner'
import CaptchaBanner from './components/CaptchaBanner'
import SecurityBreachBanner from './components/SecurityBreachBanner'
import OnboardingModal, { openFeatureTour } from './components/OnboardingModal'
import TabSearchOverlay from './components/TabSearchOverlay'
import CommandPalette, { type PaletteCommand } from './components/CommandPalette'
import { SIDEBAR_ITEMS } from './constants/sidebarItems'
import { openSettingsSection } from './components/NewTabPage'
import UpdateBanner from './components/UpdateBanner'
import GhostBootstrapBanner from './components/GhostBootstrapBanner'
import ConnectionTroubleBanner from './components/ConnectionTroubleBanner'
import MediaDownloadBanner from './components/MediaDownloadBanner'
import HistoryPage from './pages/HistoryPage'
import BookmarksPage from './pages/BookmarksPage'
import DownloadsPage from './pages/DownloadsPage'
import OmniPage from './pages/OmniPage'
import UpdatePage from './pages/UpdatePage'
import PrivacyPage from './pages/PrivacyPage'
import type { SecuritySettings, Extension, LockStatus, Download, Bookmark } from './types'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

const EMPTY_SECURITY: SecuritySettings = {
  ipRotation: false,
  antiFingerprint: false,
  blockWebRTC: false,
  autoClean: false,
}

// Raw preferred widths — will be clamped to viewport at runtime
const PANEL_WIDTHS: Record<string, number> = {
  history: 288,
  bookmarks: 288,
  interceptor: 384,
  network: 384,
  settings: 580,
  security: 300,
  connect: 288,
  downloads: 300,
  extensions: 300,
  data: 360,
  transparency: 360,
  shortcuts: 272,
  ai: 320,
  media: 320,
  // ── Dhurta Black developer panels ──
  containers: 300,
  proxy: 340,
  sandbox: 360,
  animation: 320,
  profiles: 300,
}

export default function App() {
  const { theme, toggle: toggleTheme } = useTheme()

  const {
    tabs,
    activeTabId,
    activeTab,
    ghostMode,
    torActive,
    torConnecting,
    chakraActive,
    chakraBusy,
    chakraWarning,
    setChakraWarning,
    toggleChakra,
    activePanel,
    setActivePanel,
    urlInput,
    setUrlInput,
    jsDisabled,
    zoomLevel,
    isVideoFullscreen,
    newTab,
    closeTab,
    switchTab,
    navigate,
    openInternalPage,
    toggleGhost,
    toggleJS,
    zoomIn,
    zoomOut,
    zoomReset,
    zoomStep,
    duplicateTab,
    closeOtherTabs,
    pinTab,
    muteTab,
    groups,
    closedTabs,
    reopenTab,
    toggleReader,
    toggleTabGroup,
    renameTabGroup,
    deleteTabGroup,
    pipActive,
    pipTitle,
  } = useBrowser()

  const [securityStatus, setSecurityStatus] = useState<SecuritySettings>(EMPTY_SECURITY)
  const [wallpapers, setWallpapers] = useState<string[]>([])
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)
  const [extensions, setExtensions] = useState<Extension[]>([])
  const [lockStatus, setLockStatus] = useState<LockStatus>({ locked: false, hasPin: false })
  const [downloads, setDownloads] = useState<Download[]>([])
  const [warmthLevel, setWarmthLevel] = useState(0)
  const [tabSearchOpen, setTabSearchOpen] = useState(false)
  const [paletteOpen,   setPaletteOpen]   = useState(false)
  // Snapshot of the page shown while a chrome overlay hides the real page view.
  const [overlayShot,   setOverlayShot]   = useState<string | null>(null)
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [showBookmarksBar, setShowBookmarksBar] = useState(() => {
    try { return localStorage.getItem('dhurta_bookmarks_bar') === 'true' } catch { return false }
  })
  const contentRef = useRef<HTMLDivElement>(null)
  const contentAreaRef = useRef<HTMLDivElement>(null)

  // Track window width for responsive panel sizing
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Clamp panel width so the BrowserView always has at least 260px
  const activePanelWidth = useMemo(() => {
    if (!activePanel) return 0
    const raw = PANEL_WIDTHS[activePanel] ?? 288
    const maxAllowed = Math.max(200, windowWidth - 64 - 260) // 64=sidebar, 260=min browser area
    return Math.min(raw, maxAllowed)
  }, [activePanel, windowWidth])

  // ── Screen warmth ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isElectron) return
    window.dhurta.getWarmth().then(setWarmthLevel).catch(() => {})
  }, [])

  const handleWarmthChange = useCallback((level: number) => {
    setWarmthLevel(level)
    if (isElectron) window.dhurta.setWarmth(level).catch(() => {})
  }, [])

  // Compute warmth filter for the React chrome (sidebar, URLBar, panels)
  const warmthStyle = warmthLevel > 0
    ? { filter: `sepia(${(warmthLevel / 200).toFixed(3)}) brightness(${(1 - warmthLevel / 1000).toFixed(3)})` }
    : undefined

  // ── Bookmarks bar ────────────────────────────────────────────────────────────
  const loadBookmarks = useCallback(() => {
    if (!isElectron) return
    window.dhurta.getBookmarks().then(setBookmarks).catch(() => {})
  }, [])

  useEffect(() => { loadBookmarks() }, [loadBookmarks])

  useEffect(() => {
    const handler = () => loadBookmarks()
    window.addEventListener('dhurta:bookmarksChanged', handler)
    return () => window.removeEventListener('dhurta:bookmarksChanged', handler)
  }, [loadBookmarks])

  const toggleBookmarksBar = useCallback(() => {
    setShowBookmarksBar(v => {
      const next = !v
      try { localStorage.setItem('dhurta_bookmarks_bar', String(next)) } catch {}
      return next
    })
  }, [])

  const removeBookmarkFromBar = useCallback(async (id: number) => {
    if (!isElectron) return
    await window.dhurta.deleteBookmark(id)
    loadBookmarks()
  }, [loadBookmarks])

  // ── App Lock ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isElectron) return
    window.dhurta.appLockStatus().then(setLockStatus).catch(() => {})
    const onLocked = () => {
      window.dhurta.appLockStatus().then(setLockStatus).catch(() => {})
    }
    window.dhurta.on('appLock:locked', onLocked as never)
    return () => window.dhurta.off('appLock:locked', onLocked as never)
  }, [])

  // ── Extensions list (for toolbar) ───────────────────────────────────────────
  const refreshExtensions = useCallback(() => {
    if (!isElectron) return
    window.dhurta.getExtensions().then(setExtensions).catch(() => {})
  }, [])

  useEffect(() => { refreshExtensions() }, [refreshExtensions])

  useEffect(() => {
    if (!isElectron) return
    const handler = () => refreshExtensions()
    window.dhurta.on('extension:installed', handler as never)
    return () => window.dhurta.off('extension:installed', handler as never)
  }, [refreshExtensions])

  // ── Download tracking ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isElectron) return

    const onStart = (d: Download) => {
      setDownloads(prev => {
        // avoid duplicates on hot-reload
        const without = prev.filter(x => x.id !== d.id)
        return [d, ...without].slice(0, 20)
      })
    }

    const onUpdate = (u: { id: string; receivedBytes: number; totalBytes: number; state: string; percent: number }) => {
      setDownloads(prev => prev.map(d =>
        d.id === u.id
          ? { ...d, receivedBytes: u.receivedBytes, totalBytes: u.totalBytes, state: u.state as Download['state'], percent: u.percent }
          : d
      ))
    }

    const onDone = (u: { id: string; savePath: string; state: string; percent: number }) => {
      setDownloads(prev => prev.map(d =>
        d.id === u.id
          ? { ...d, savePath: u.savePath, state: u.state as Download['state'], percent: u.state === 'completed' ? 100 : u.percent }
          : d
      ))
    }

    window.dhurta.on('download:start',  onStart as never)
    window.dhurta.on('download:update', onUpdate as never)
    window.dhurta.on('download:done',   onDone as never)
    return () => {
      window.dhurta.off('download:start',  onStart as never)
      window.dhurta.off('download:update', onUpdate as never)
      window.dhurta.off('download:done',   onDone as never)
    }
  }, [])

  const loadWallpapers = useCallback(() => {
    if (!isElectron) return
    window.dhurta.getSetting('wallpapers').then(v => {
      try { setWallpapers(JSON.parse(v || '[]')) } catch { setWallpapers([]) }
    }).catch(() => {})
  }, [])

  // Load wallpapers once on mount — real-time updates come via dhurta:settingChanged
  useEffect(() => { loadWallpapers() }, [loadWallpapers])

  // Apply persisted UI density + font size before Settings panel opens
  useEffect(() => {
    if (!isElectron) return
    window.dhurta.getSetting('uiDensity').then(d => {
      if (d && d !== 'normal') document.documentElement.dataset.density = d
    }).catch(() => {})
    window.dhurta.getSetting('uiFontSize').then(f => {
      if (f && f !== 'normal') document.documentElement.dataset.fontsize = f
      else delete document.documentElement.dataset.fontsize
    }).catch(() => {})
  }, [])

  // Real-time reload when SettingsPanel saves wallpapers
  useEffect(() => {
    if (!isElectron) return
    const handler = (e: Event) => {
      const { key } = (e as CustomEvent<{ key: string }>).detail
      if (key === 'wallpapers') loadWallpapers()
    }
    window.addEventListener('dhurta:settingChanged', handler)
    return () => window.removeEventListener('dhurta:settingChanged', handler)
  }, [loadWallpapers])

  // Internal dhurta:// pages rendered as React full-page components (no BrowserView)
  const DHURTA_PAGES = ['dhurta://history', 'dhurta://bookmarks', 'dhurta://downloads', 'dhurta://omni', 'dhurta://update', 'dhurta://privacy', 'dhurta://settings'] as const
  const activeDhurtaPage = activeTab?.url && (DHURTA_PAGES as readonly string[]).includes(activeTab.url)
    ? activeTab.url as typeof DHURTA_PAGES[number]
    : null

  const isNewTab =
    !activeTab ||
    activeTab.url === 'dhurta://newtab' ||
    activeTab.url === '' ||
    activeTab.url === 'about:blank'

  const isInternalPage = isNewTab || activeDhurtaPage !== null

  // Load security status once on mount — real-time sync via dhurta:settingChanged below
  useEffect(() => {
    if (!isElectron) return
    window.dhurta.getSecuritySettings().then(setSecurityStatus).catch(() => {})
  }, [])

  useEffect(() => {
    if (!isElectron) return
    const handler = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail
      const on = value === 'true'
      if (key === 'security_ipRotation')      setSecurityStatus(s => ({ ...s, ipRotation: on }))
      if (key === 'security_antiFingerprint') setSecurityStatus(s => ({ ...s, antiFingerprint: on }))
      if (key === 'security_blockWebRTC')     setSecurityStatus(s => ({ ...s, blockWebRTC: on }))
      if (key === 'security_autoClean')       setSecurityStatus(s => ({ ...s, autoClean: on }))
    }
    window.addEventListener('dhurta:settingChanged', handler)
    return () => window.removeEventListener('dhurta:settingChanged', handler)
  }, [])

  const handleNavigate = useCallback(
    (url: string) => {
      navigate(url)
      setUrlInput(url)
    },
    [navigate, setUrlInput]
  )

  // History / Bookmarks / Downloads / Omni / Privacy / Updates open as a page of
  // their own (focus the existing tab, reuse a blank one, or open a new tab).
  // Everything else navigates the current tab as before. Typing a dhurta:// URL
  // in the address bar still navigates in place, like any other address.
  const openPage = useCallback((url: string) => {
    if (SINGLETON_PAGES.includes(url)) { openInternalPage(url); return }
    handleNavigate(url)
  }, [openInternalPage, handleNavigate])

  // A sidebar site: back to its tab if it has one, otherwise a tab of its own.
  // Never replaces the page in front.
  const openSite = useCallback((url: string) => {
    const home = new URL(url)
    const wholeSite = home.pathname === '/' && !home.search
    const open = tabs.find(t => !t.ghost && (t.url === url || (wholeSite && t.url.startsWith(home.origin + '/'))))
    openInternalPage(open?.url ?? url)
  }, [tabs, openInternalPage])

  // Custom navigate event fired from panels (e.g. "Open Chrome Web Store" in ExtensionsPanel)
  // and from native popups / menus (download popup → Downloads, menu → Omni)
  useEffect(() => {
    const handler = (e: Event) => openPage((e as CustomEvent).detail)
    window.addEventListener('dhurta:navigate', handler)
    return () => window.removeEventListener('dhurta:navigate', handler)
  }, [openPage])

  const handleOpenFile = useCallback(async () => {
    if (!isElectron) return
    const fileUrl = await window.dhurta.openFile()
    if (fileUrl) handleNavigate(fileUrl)
  }, [handleNavigate])

  const handleBookmark = useCallback(async () => {
    if (!activeTab || !isElectron) return
    await window.dhurta.addBookmark({
      url: activeTab.url,
      title: activeTab.title,
      favicon: activeTab.favicon,
    })
    window.dispatchEvent(new CustomEvent('dhurta:bookmarksChanged'))
  }, [activeTab])

  const handleBookmarkTab = useCallback(async (tabId: number) => {
    if (!isElectron) return
    const t = tabs.find(t => t.id === tabId)
    if (!t) return
    await window.dhurta.addBookmark({ url: t.url, title: t.title, favicon: t.favicon })
    window.dispatchEvent(new CustomEvent('dhurta:bookmarksChanged'))
  }, [tabs])

  const handleBack = useCallback(() => {
    if (activeTabId > 0 && isElectron) window.dhurta.goBack(activeTabId)
  }, [activeTabId])

  const handleForward = useCallback(() => {
    if (activeTabId > 0 && isElectron) window.dhurta.goForward(activeTabId)
  }, [activeTabId])

  const handleReload = useCallback(() => {
    if (!activeTab || !isElectron) return
    if (activeTab.loading) window.dhurta.stop(activeTabId)
    else window.dhurta.reload(activeTabId)
  }, [activeTab, activeTabId])

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A field inside a panel that already handled Esc (cancel rename / create) wins.
      if (e.key === 'Escape' && e.defaultPrevented) return
      if (e.key === 'Escape' && paletteOpen) { e.preventDefault(); setPaletteOpen(false); return }
      if (e.key === 'Escape' && tabSearchOpen) { e.preventDefault(); setTabSearchOpen(false); return }
      if (e.key === 'Escape' && activePanel) { e.preventDefault(); setActivePanel(null); return }
      if (!isElectron) return
      if (e.key === 'F11') { e.preventDefault(); window.dhurta.toggleFullscreen() }
      if (e.key === 'F5')  { e.preventDefault(); window.dhurta.reload(activeTabId) }
      if (e.key === 'F12') { e.preventDefault(); window.dhurta.devToolsToggle('detach') }
      if (e.key === '?' && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement).tagName
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault()
          setActivePanel(p => p === 'shortcuts' ? null : 'shortcuts')
        }
      }

      // Alt+Left / Alt+Right — back / forward (works when chrome has focus)
      if (e.altKey && !e.ctrlKey && e.key === 'ArrowLeft')  { e.preventDefault(); window.dhurta.goBack(activeTabId) }
      if (e.altKey && !e.ctrlKey && e.key === 'ArrowRight') { e.preventDefault(); window.dhurta.goForward(activeTabId) }
      if (e.altKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyP') { e.preventDefault(); window.dhurta.pipVideoMode() }

      if (e.ctrlKey && e.key === 'f') { e.preventDefault(); window.dispatchEvent(new CustomEvent('dhurta:findInPage')) }
      if (e.ctrlKey) {
        // ── Zoom ─────────────────────────────────────────────────────────────
        if      (e.key === '=' || e.key === '+') { e.preventDefault(); zoomIn() }
        else if (e.key === '-')                  { e.preventDefault(); zoomOut() }
        else if (e.key === '0')                  { e.preventDefault(); zoomReset() }
        // ── Navigation ───────────────────────────────────────────────────────
        else if (e.key === 'r' && !e.shiftKey)  { e.preventDefault(); window.dhurta.reload(activeTabId) }
        else if (e.shiftKey && (e.key === 'R' || e.key === 'r')) { e.preventDefault(); window.dhurta.reload(activeTabId) }
        // ── Address bar ──────────────────────────────────────────────────────
        else if (e.key === 'l') { e.preventDefault(); window.dispatchEvent(new CustomEvent('dhurta:focusUrlBar')) }
        // ── Command palette ──────────────────────────────────────────────────
        else if (e.key === 'k' && !e.shiftKey) { e.preventDefault(); setTabSearchOpen(false); setPaletteOpen(v => !v) }
        // ── Tabs ─────────────────────────────────────────────────────────────
        else if (e.key === 't' && !e.shiftKey) { e.preventDefault(); newTab() }
        else if (e.key === 'w')                { e.preventDefault(); closeTab(activeTabId) }
        else if (e.key === 'Tab' && !e.shiftKey) {
          e.preventDefault()
          const idx = tabs.findIndex(t => t.id === activeTabId)
          const next = tabs[(idx + 1) % tabs.length]
          if (next) switchTab(next.id)
        }
        else if (e.key === 'Tab' && e.shiftKey) {
          e.preventDefault()
          const idx = tabs.findIndex(t => t.id === activeTabId)
          const prev = tabs[(idx - 1 + tabs.length) % tabs.length]
          if (prev) switchTab(prev.id)
        }
        else if (!e.shiftKey && !e.altKey && e.key >= '1' && e.key <= '9') {
          e.preventDefault()
          if (e.key === '9') {
            switchTab(tabs[tabs.length - 1].id)
          } else {
            const t = tabs[parseInt(e.key) - 1]
            if (t) switchTab(t.id)
          }
        }
        // ── Panels ───────────────────────────────────────────────────────────
        else if (e.key === 'p')                { e.preventDefault(); window.dhurta.printPage() }
        else if (e.key === 'u' && !e.shiftKey) {
          e.preventDefault()
          const u = activeTab?.url ?? ''
          if (/^https?:\/\//.test(u)) newTab('view-source:' + u, activeTab?.ghost)
        }
        else if (e.key === 'h')                { e.preventDefault(); openPage('dhurta://history') }
        else if (e.key === 'b')                { e.preventDefault(); openPage('dhurta://bookmarks') }
        else if (e.key === 'j')                { e.preventDefault(); openPage('dhurta://downloads') }
        // ── Ctrl+Shift combos ────────────────────────────────────────────────
        else if (e.shiftKey && (e.key === 'A' || e.key === 'a')) { e.preventDefault(); setActivePanel(p => p === 'ai' ? null : 'ai') }
        else if (e.shiftKey && (e.key === 'T' || e.key === 't')) { e.preventDefault(); reopenTab() }
        else if (e.shiftKey && (e.key === 'K' || e.key === 'k')) { e.preventDefault(); setTabSearchOpen(v => !v) }
        else if (e.shiftKey && (e.key === 'N' || e.key === 'n')) { e.preventDefault(); newTab('', true) }
        else if (e.shiftKey && e.key === 'Delete') { e.preventDefault(); window.dhurta.clearCookies() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomIn, zoomOut, zoomReset, newTab, closeTab, switchTab, tabs, activeTabId, reopenTab, tabSearchOpen, paletteOpen, activePanel, openPage, activeTab])

  // ⋮ menu → Command Palette
  useEffect(() => {
    const open = () => { setTabSearchOpen(false); setPaletteOpen(true) }
    window.addEventListener('dhurta:openPalette', open)
    return () => window.removeEventListener('dhurta:openPalette', open)
  }, [])

  // Shortcuts pressed while a web page has focus arrive from the main process.
  useEffect(() => {
    if (!isElectron) return
    const onForward = (k: { key: string; code: string; ctrl: boolean; shift: boolean; alt: boolean }) => {
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: k.key, code: k.code, ctrlKey: k.ctrl, shiftKey: k.shift, altKey: k.alt, bubbles: true, cancelable: true,
      }))
    }
    window.dhurta.on('shortcut:forward', onForward as never)
    return () => window.dhurta.off('shortcut:forward', onForward as never)
  }, [])

  // Overlays are React; the page is a native view drawn above React. While one is
  // open, swap the page for a still snapshot so the overlay is actually visible.
  const [appsAnchor, setAppsAnchor] = useState<DrawerAnchor | null>(null)
  const closeApps = useCallback(() => setAppsAnchor(null), [])
  useEffect(() => {
    const on = (e: Event) => setAppsAnchor(a => a ? null : (e as CustomEvent<DrawerAnchor>).detail)
    window.addEventListener('dhurta:apps', on)
    return () => window.removeEventListener('dhurta:apps', on)
  }, [])
  useEffect(() => { window.dispatchEvent(new CustomEvent('dhurta:appsOpen', { detail: !!appsAnchor })) }, [appsAnchor])

  // Omni's command line opens pages.
  useEffect(() => {
    const on = (e: Event) => newTab((e as CustomEvent<string>).detail)
    window.addEventListener('dhurta:openTab', on)
    return () => window.removeEventListener('dhurta:openTab', on)
  }, [newTab])

  const overlayOpen = paletteOpen || tabSearchOpen || !!appsAnchor
  useEffect(() => {
    if (!isElectron) return
    let alive = true
    window.dhurta.setChromeOverlay(overlayOpen)
      .then(shot => { if (alive) setOverlayShot(overlayOpen ? shot : null) })
      .catch(() => {})
    if (!overlayOpen) setOverlayShot(null)
    return () => { alive = false }
  }, [overlayOpen])

  // Ctrl+Scroll zoom in the React chrome area (not inside BrowserView)
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!isElectron || !e.ctrlKey) return
      e.preventDefault()
      zoomStep(e.deltaY < 0 ? 'in' : 'out')
    }
    const el = contentRef.current
    el?.addEventListener('wheel', onWheel, { passive: false })
    return () => el?.removeEventListener('wheel', onWheel)
  }, [zoomStep])

  // Settings is a full page now — anything that still asks for the old
  // 'settings' side panel (native menu, older shortcuts) is routed to it.
  useEffect(() => {
    if (activePanel !== 'settings') return
    setActivePanel(null)
    openInternalPage('dhurta://settings')
  }, [activePanel, setActivePanel, openInternalPage])

  // Internal pages (e.g. Settings → "Security Shield") can ask for a side panel.
  useEffect(() => {
    const handler = (e: Event) => setActivePanel((e as CustomEvent<string>).detail as typeof activePanel)
    window.addEventListener('dhurta:openPanel', handler)
    return () => window.removeEventListener('dhurta:openPanel', handler)
  }, [setActivePanel])

  // ── Side panel dismissal ────────────────────────────────────────────────────
  // An open panel closes when the user clicks anywhere outside it — in the
  // browser chrome (DOM mousedown) or in the page itself (the page is a native
  // BrowserView, so main reports it via 'view:focused'). Pinning keeps a panel
  // docked for side-by-side work (Network, Interceptor, AI…).
  const [panelPinned, setPanelPinned] = useState(() => {
    try { return localStorage.getItem('dhurta_panel_pinned') === '1' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('dhurta_panel_pinned', panelPinned ? '1' : '0') } catch { /* storage unavailable */ }
  }, [panelPinned])

  // Hand keyboard focus to the chrome when a panel opens, so Esc closes it and
  // the next click into the page re-fires the BrowserView's focus event.
  useEffect(() => {
    if (activePanel && isElectron) window.dhurta.focusChrome?.().catch(() => {})
  }, [activePanel])

  useEffect(() => {
    if (!activePanel || panelPinned) return
    const onDown = (e: MouseEvent) => {
      const el = e.target as Element | null
      if (!el?.closest) return
      // The drawer itself, the sidebar rail (its buttons switch/toggle panels),
      // and anything a panel portals out (menus, dialogs) don't count as "outside".
      if (el.closest('[data-panel-drawer], [data-sidebar-rail], [data-panel-toggle], [data-panel-portal]')) return
      setActivePanel(null)
    }
    document.addEventListener('mousedown', onDown, true)
    if (!isElectron) return () => document.removeEventListener('mousedown', onDown, true)
    const onPageFocus = () => setActivePanel(null)
    window.dhurta.on('view:focused', onPageFocus as never)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      window.dhurta.off('view:focused', onPageFocus as never)
    }
  }, [activePanel, panelPinned, setActivePanel])

  // Tell main process the actual clamped panel width so it repositions BrowserView correctly
  useEffect(() => {
    if (!isElectron) return
    window.dhurta.setPanelWidth(activePanelWidth)
  }, [activePanelWidth])

  // Tell main process the ACTUAL chrome height (TitleBar + TabBar + URLBar +
  // whatever banners are currently stacked above the content area), not just
  // the static TitleBar/TabBar/URLBar baseline main.ts assumes by default.
  // The BrowserView is a native layer that always paints above the HTML
  // chrome — if a banner (security warning, update notice, Ghost bootstrap
  // progress, connection trouble) makes the chrome taller than that baseline
  // and main process doesn't know, the BrowserView silently paints over and
  // hides the extra banner rows instead of leaving room for them.
  useEffect(() => {
    if (!isElectron || !contentAreaRef.current) return
    const el = contentAreaRef.current
    const report = () => {
      const r = el.getBoundingClientRect()
      const bottomInset = Math.max(0, window.innerHeight - r.bottom)
      window.dhurta.setChromeHeight(Math.round(r.top), Math.round(r.left), Math.round(bottomInset))
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('resize', report)
    return () => { ro.disconnect(); window.removeEventListener('resize', report) }
  }, [])

  // MCP server state — drives the sidebar dot and the status bar.
  const [mcpStatus, setMcpStatus] = useState<{ running: boolean; port: number | null }>({ running: false, port: null })
  useEffect(() => {
    if (!isElectron) return
    let active = true
    const poll = () => window.dhurta.mcpServerStatus().then(st => { if (active) setMcpStatus(st) }).catch(() => {})
    poll()
    const t = setInterval(poll, 5000)
    return () => { active = false; clearInterval(t) }
  }, [])

  // Drag-drop files onto the browser window
  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    const file = e.dataTransfer.files[0] as File & { path?: string }
    if (file && file.path) {
      handleNavigate('file:///' + file.path.replace(/\\/g, '/'))
    }
  }, [handleNavigate])

  // ── Command palette (Ctrl+K) ──────────────────────────────────────────────
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    if (!paletteOpen) return []
    const api = () => window.dhurta
    const panel = (p: NonNullable<typeof activePanel>) => () => setActivePanel(p)
    const cmds: PaletteCommand[] = []

    for (const t of tabs) {
      if (t.id === activeTabId) continue
      const internal = !t.url || t.url.startsWith('dhurta://')
      cmds.push({
        id: `tab-${t.id}`, group: 'Tabs', title: t.title || 'New Tab',
        subtitle: internal ? undefined : t.url, iconUrl: internal ? undefined : t.url,
        keywords: t.ghost ? 'ghost' : undefined, run: () => switchTab(t.id),
      })
    }

    const action = (id: string, title: string, run: () => void, extra: Partial<PaletteCommand> = {}) =>
      cmds.push({ id, title, group: 'Actions', run, ...extra })
    action('new-tab',      'New tab',                 () => newTab(), { shortcut: 'Ctrl+T' })
    action('new-ghost',    'New Ghost tab',           () => newTab('', true), { shortcut: 'Ctrl+Shift+N', keywords: 'private incognito tor' })
    action('reopen',       'Reopen closed tab',       () => reopenTab(), { shortcut: 'Ctrl+Shift+T', keywords: 'undo restore' })
    action('close-tab',    'Close tab',               () => closeTab(activeTabId), { shortcut: 'Ctrl+W' })
    action('dup-tab',      'Duplicate tab',           () => duplicateTab(activeTabId))
    action('search-tabs',  'Search open tabs',        () => setTabSearchOpen(true), { shortcut: 'Ctrl+Shift+K' })
    action('reload',       'Reload page',             () => api().reload(activeTabId), { shortcut: 'F5', keywords: 'refresh' })
    action('find',         'Find in page',            () => window.dispatchEvent(new CustomEvent('dhurta:findInPage')), { shortcut: 'Ctrl+F' })
    action('pip',          'Pop out video', () => api().pipVideoMode(), { shortcut: 'Alt+P', keywords: 'pip float video' })
    action('popout',       'Pop out page',            () => api().pipOpenPage(), { keywords: 'float window always on top' })
    action('print',        'Print…',                  () => api().printPage(), { shortcut: 'Ctrl+P' })
    action('fullscreen',   'Toggle full screen',      () => api().toggleFullscreen(), { shortcut: 'F11' })
    action('devtools',     'Developer tools',         () => api().devToolsToggle('detach'), { shortcut: 'F12', keywords: 'inspect console' })
    action('zoom-in',      'Zoom in',                 () => zoomIn(), { shortcut: 'Ctrl+=' })
    action('zoom-out',     'Zoom out',                () => zoomOut(), { shortcut: 'Ctrl+-' })
    action('zoom-reset',   'Reset zoom',              () => zoomReset(), { shortcut: 'Ctrl+0' })
    action('theme',        theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', () => toggleTheme(), { keywords: 'night mode appearance' })
    action('ghost',        ghostMode ? 'Turn off Ghost Mode' : 'Turn on Ghost Mode', () => toggleGhost(), { keywords: 'tor private' })
    action('chakra',       chakraActive ? 'Turn off Chakra Shield' : 'Turn on Chakra Shield', () => toggleChakra(), { keywords: 'privacy protection' })
    action('shortcuts',    'Keyboard shortcuts',      panel('shortcuts'), { shortcut: '?' })
    action('tour',         'Feature tour',            () => openFeatureTour(), { keywords: 'welcome guide onboarding help intro features' })
    action('adblock',      'Ad blocker on or off',    panel('security'), { keywords: 'ads block tracker site broken disable' })
    action('profile',      'Switch profile',          panel('profiles'), { keywords: 'account user person window add' })
    if (lockStatus.hasPin) action('lock', 'Lock browser', async () => { await api().appLockLock(); setLockStatus({ locked: true, hasPin: true }) })

    const page = (id: string, title: string, url: string, extra: Partial<PaletteCommand> = {}) =>
      cmds.push({ id: `page-${id}`, title, group: 'Pages', run: () => openPage(url), ...extra })
    page('history',   'History',       'dhurta://history',   { shortcut: 'Ctrl+H' })
    page('bookmarks', 'Bookmarks',     'dhurta://bookmarks', { shortcut: 'Ctrl+B' })
    page('downloads', 'Downloads',     'dhurta://downloads', { shortcut: 'Ctrl+J' })
    page('settings',  'Settings',      'dhurta://settings',  { keywords: 'preferences options' })
    page('omni',      'Dhurta Omni',   'dhurta://omni',      { keywords: 'privacy dashboard' })
    page('privacy',   'Privacy report', 'dhurta://privacy')
    page('update',    'Check for updates', 'dhurta://update', { keywords: 'version' })

    for (const it of SIDEBAR_ITEMS) {
      if (!it.panel) continue
      cmds.push({ id: `panel-${it.id}`, title: it.label, group: 'Panels', keywords: it.keywords, shortcut: it.shortcut, run: panel(it.panel) })
    }
    cmds.push({ id: 'panel-extensions', title: 'Extensions', group: 'Panels', keywords: 'add-ons chrome web store firefox', run: panel('extensions') })
    cmds.push({ id: 'panel-security',   title: 'Security Shield', group: 'Panels', keywords: 'protection fingerprint webrtc', run: panel('security') })

    const setting = (id: string, title: string, keywords: string) =>
      cmds.push({ id: `set-${id}`, title: `Settings: ${title}`, group: 'Settings', keywords, run: () => openSettingsSection(id) })
    setting('appearance', 'Appearance', 'theme density text size sidebar')
    setting('newtab',     'New Tab',    'home background wallpaper senses shortcuts clock')
    setting('privacy',    'Privacy',    'cookies ads trackers https dns')
    setting('general',    'Search',     'search engine startup downloads gestures')
    setting('developer',  'Developer',  'mcp automation')
    setting('lock',       'Lock',       'pin password')
    setting('shortcuts',  'Shortcuts',  'keyboard')
    setting('about',      'About',      'version')
    return cmds
  }, [paletteOpen, tabs, activeTabId, newTab, reopenTab, closeTab, duplicateTab, switchTab, zoomIn, zoomOut, zoomReset,
      theme, toggleTheme, ghostMode, toggleGhost, chakraActive, toggleChakra, lockStatus.hasPin, openPage, setActivePanel])

  if (lockStatus.locked) {
    return <LockScreen hasPin={lockStatus.hasPin} onUnlocked={() => setLockStatus(s => ({ ...s, locked: false }))} />
  }

  return (
    <div
      className="flex flex-col h-screen w-screen bg-obsidian overflow-hidden"
      style={warmthStyle}
      onDrop={handleDrop}
      onDragOver={(e) => e.preventDefault()}
    >
      {appsAnchor && <AppDrawer anchor={appsAnchor} onClose={closeApps} onOpen={url => url.startsWith('dhurta://') ? openPage(url) : newTab(url)} />}

      {/* Chrome hidden when video is fullscreen — BrowserView covers entire window */}
      {!isVideoFullscreen && <TitleBar title={activeTab?.title ?? ''} />}

      <div className={['flex overflow-hidden', isVideoFullscreen ? 'h-screen' : 'flex-1'].join(' ')}>
        {/* Sidebar + panel drawer — hidden during video fullscreen */}
        {!isVideoFullscreen && (
          <>
            <div data-sidebar-rail className="contents">
            <Sidebar
              ghostMode={ghostMode}
              torActive={torActive}
              torConnecting={torConnecting}
              chakraActive={chakraActive}
              chakraBusy={chakraBusy}
              chakraWarning={chakraWarning}
              onDismissChakraWarning={() => setChakraWarning(null)}
              activePanel={activePanel}
              onToggleGhost={toggleGhost}
              onToggleChakra={toggleChakra}
              onSetPanel={setActivePanel}
              onNewTab={() => newTab()}
              onNavigate={url => { if (!panelPinned) setActivePanel(null); openPage(url) }}
              onLock={isElectron ? async () => {
                await window.dhurta.appLockLock()
                setLockStatus({ locked: true, hasPin: true })
              } : undefined}
              hasLock={lockStatus.hasPin}
              onSetupLock={() => setLockStatus({ locked: true, hasPin: false })}
              onOpenSite={url => { if (!panelPinned) setActivePanel(null); openSite(url) }}
              page={activeTab ?? undefined}
            />
            </div>
            {activePanel && activePanelWidth > 0 && (
              <div
                data-panel-drawer
                role="complementary"
                aria-label="Side panel"
                className="relative flex shrink-0 h-full bg-surface border-r border-border z-40 overflow-hidden transition-[width] duration-200 ease-out motion-safe:animate-panel-in"
                style={{ width: activePanelWidth }}
              >
                {activePanel === 'history' && <HistoryPanel onNavigate={handleNavigate} closedTabs={closedTabs} onReopenTab={reopenTab} />}
                {activePanel === 'bookmarks' && (
                  <BookmarksPanel
                    onNavigate={handleNavigate}
                    currentUrl={activeTab?.url ?? ''}
                    currentTitle={activeTab?.title ?? ''}
                  />
                )}
                {activePanel === 'interceptor' && <InterceptorPanel activeTabId={activeTabId} />}
                {activePanel === 'network' && <NetworkPanel activeTabId={activeTabId} />}
                {activePanel === 'security' && <SecurityPanel activeTabUrl={activeTab?.url} />}
                {activePanel === 'downloads' && <DownloadsPanel />}
                {activePanel === 'extensions' && <ExtensionsPanel />}
                {activePanel === 'data' && <DataHubPanel activeTabId={activeTabId} onNavigate={handleNavigate} />}
                {activePanel === 'transparency' && <TransparencyPanel />}
                {activePanel === 'shortcuts' && <ShortcutsPanel />}
                {activePanel === 'ai' && (
                  <AIPanel
                    activeTabId={activeTabId}
                    activeTabUrl={activeTab?.url}
                    activeTabTitle={activeTab?.title}
                  />
                )}
                {activePanel === 'media' && (
                  <MediaPanel
                    activeTabId={activeTabId}
                    activeTabUrl={activeTab?.url}
                    activeTabTitle={activeTab?.title}
                  />
                )}
                {/* ── Dhurta Black developer panels ── */}
                {activePanel === 'containers' && <ContainersPanel tabs={tabs} onSwitchTab={switchTab} onNewTab={id => newTab(undefined, false, id)} onCloseTab={closeTab} />}
                {activePanel === 'proxy' && <ProxyMatrixPanel />}
                {activePanel === 'sandbox' && <CodeSandboxPanel activeTabId={activeTabId} />}
                {activePanel === 'animation' && <AnimationPanel activeTabId={activeTabId} />}
                {activePanel === 'profiles' && <ProfileManagerPanel onOpenSecurity={() => setActivePanel('security')} />}
                {activePanel === 'connect' && (
                  <ConnectPanel
                    activeUrl={activeTab?.url ?? ''}
                    activeTitle={activeTab?.title ?? ''}
                    onNavigate={handleNavigate}
                  />
                )}
                {/* Pin + close — top-right of the panel header (PanelHeader reserves the space) */}
                <div className="absolute top-1.5 right-2 z-50 flex items-center gap-0.5">
                  <button
                    onClick={() => setPanelPinned(p => !p)}
                    title={panelPinned ? 'Unpin — close when clicking outside' : 'Pin — keep open while using the page'}
                    aria-label={panelPinned ? 'Unpin panel' : 'Pin panel'}
                    aria-pressed={panelPinned}
                    className={[
                      'w-7 h-7 flex items-center justify-center rounded-md transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                      panelPinned ? 'text-secondary bg-secondary-tint' : 'text-muted hover:text-text hover:bg-surface-3',
                    ].join(' ')}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill={panelPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
                      <path d="M10.5 1.8 14.2 5.5l-2.1.7-2.6 2.6.3 3.1-1.3 1.3-2.4-2.4L3 14l-1-1 3.2-3.1-2.4-2.4 1.3-1.3 3.1.3 2.6-2.6z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => setActivePanel(null)}
                    title="Close panel (Esc)"
                    aria-label="Close panel"
                    className="w-7 h-7 flex items-center justify-center rounded-md text-muted hover:text-text hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent transition-colors duration-[120ms]"
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" /></svg>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Main browser area — TabBar/URLBar hidden when BrowserView covers the window (video fullscreen) */}
        <div className="flex flex-col flex-1 overflow-hidden" ref={contentRef}>
          {!isVideoFullscreen && (
            <>
              <TabBar
                tabs={tabs}
                activeTabId={activeTabId}
                onSwitch={switchTab}
                onClose={closeTab}
                onNew={() => newTab()}
                onNewGhost={() => newTab(undefined, true)}
                onDuplicate={duplicateTab}
                onBookmark={handleBookmarkTab}
                onCloseOthers={closeOtherTabs}
                onPin={pinTab}
                onMute={muteTab}
                groups={groups}
                onToggleGroup={toggleTabGroup}
                onRenameGroup={renameTabGroup}
                onDeleteGroup={deleteTabGroup}
                pipActive={pipActive}
                pipTitle={pipTitle}
              />
              <div className="relative">
              <URLBar
                url={urlInput}
                loading={activeTab?.loading ?? false}
                ghost={activeTab?.ghost ?? false}
                jsDisabled={jsDisabled}
                activeTabId={activeTabId}
                zoomLevel={zoomLevel}
                securityStatus={securityStatus}
                extensions={extensions}
                onNavigate={handleNavigate}
                onBack={handleBack}
                onForward={handleForward}
                onReload={handleReload}
                onToggleJS={toggleJS}
                onBookmark={handleBookmark}
                onZoomIn={zoomIn}
                onZoomOut={zoomOut}
                onZoomReset={zoomReset}
                onOpenFile={handleOpenFile}
                onOpenExtensions={() => setActivePanel(activePanel === 'extensions' ? null : 'extensions')}
                downloads={downloads}
                onOpenDownloads={() => openInternalPage('dhurta://downloads')}
                theme={theme}
                onThemeToggle={toggleTheme}
                warmthLevel={warmthLevel}
                onWarmthChange={handleWarmthChange}
                showBookmarksBar={showBookmarksBar}
                onToggleBookmarksBar={toggleBookmarksBar}
                readerMode={activeTab?.readerMode ?? false}
                hasVideo={activeTab?.hasVideo ?? false}
                pipActive={pipActive}
                onToggleReader={() => activeTabId > 0 && toggleReader(activeTabId)}
                onOpenSecurity={() => setActivePanel(activePanel === 'security' ? null : 'security')}
              />
              {/* Page-load progress — on the URL bar's bottom edge so the native page view can't cover it */}
              <PageLoadBar loading={activeTab?.loading ?? false} />
              </div>
              {showBookmarksBar && (
                <BookmarksBar
                  bookmarks={bookmarks}
                  onNavigate={handleNavigate}
                  onRemove={removeBookmarkFromBar}
                />
              )}
            </>
          )}

          {/* Notification permission prompt — slides in when a site requests notifications */}
          {!isVideoFullscreen && (
            <NotificationPermissionBanner activeTabId={activeTabId} />
          )}

          {/* CAPTCHA helper — appears when a challenge page is detected */}
          {!isVideoFullscreen && (
            <CaptchaBanner
              activeTabId={activeTabId}
              ghostMode={ghostMode}
              onNavigate={handleNavigate}
            />
          )}

          {/* Security breach warnings — shown when VPN / WebRTC block / anti-fingerprint are off */}
          {!isVideoFullscreen && (
            <SecurityBreachBanner
              securityStatus={securityStatus}
              ghostMode={ghostMode}
              onOpenSecurity={() => setActivePanel('security')}
              onStatusChange={setSecurityStatus}
            />
          )}

          {/* Media download — shown when video/audio streams are detected on the page */}
          {!isVideoFullscreen && <MediaDownloadBanner activeTabId={activeTabId} hasVideo={!!activeTab?.hasVideo} pageUrl={activeTab?.url ?? ''} />}

          {/* Auto-update notification — shown when a new version is downloading or ready */}
          {!isVideoFullscreen && (
            <UpdateBanner onOpenUpdatePage={() => openInternalPage('dhurta://update')} />
          )}

          {/* Ghost Mode Tor bootstrap progress — stays up until Tor is fully ready */}
          {!isVideoFullscreen && (
            <GhostBootstrapBanner ghostMode={ghostMode} torActive={torActive} />
          )}

          {/* "This page failed / is slow — try switching server" — only shown when
              a swappable rail (VPN or Tor) is actually active on this tab. Owns
              no DOM of its own: it drives a separate always-on-top native
              popup window (see electron/connectionTroublePopup.html) that
              floats above the BrowserView instead of growing this header. */}
          {!isVideoFullscreen && (
            <ConnectionTroubleBanner
              activeTabId={activeTabId}
              activeTabLoading={activeTab?.loading ?? false}
              ghostMode={ghostMode}
              ipRotationActive={securityStatus.ipRotation}
            />
          )}

          {/* Content area */}
          <div ref={contentAreaRef} className="flex-1 relative bg-obsidian overflow-hidden">
            {overlayShot && overlayOpen && (
              <img src={overlayShot} alt="" aria-hidden className="pointer-events-none absolute inset-0 z-[1] h-full w-full object-fill" />
            )}

            {/* Internal dhurta:// pages have no BrowserView of their own, so the
                browser's normal Ctrl+scroll zoom (which sets zoom factor on the
                active tab's BrowserView) has no visible effect on them by default.
                Reusing the same zoomLevel value here via CSS zoom makes the
                existing shortcut/state apply visually to these pages too — no
                separate zoom control needed. */}
            <div style={{ zoom: zoomLevel, height: '100%' }}>
              {isNewTab && !isVideoFullscreen && (
                <NewTabPage
                  onNavigate={openPage}
                  ghost={activeTab?.ghost ?? ghostMode}
                  wallpapers={wallpapers}
                  browserTheme={theme}
                />
              )}
              {activeDhurtaPage === 'dhurta://history' && (
                <HistoryPage onNavigate={handleNavigate} />
              )}
              {activeDhurtaPage === 'dhurta://bookmarks' && (
                <BookmarksPage onNavigate={handleNavigate} />
              )}
              {activeDhurtaPage === 'dhurta://downloads' && (
                <DownloadsPage />
              )}
              {activeDhurtaPage === 'dhurta://omni' && (
                <OmniPage activeTabId={activeTabId} theme={theme} />
              )}
              {activeDhurtaPage === 'dhurta://update' && (
                <UpdatePage />
              )}
              {activeDhurtaPage === 'dhurta://privacy' && (
                <PrivacyPage />
              )}
              {activeDhurtaPage === 'dhurta://settings' && (
                <SettingsPanel variant="page" />
              )}
            </div>
            {/* BrowserView overlays this area for real pages */}
          </div>
        </div>
      </div>

      {!isVideoFullscreen && (
        <DevStatusBar
          activeTab={activeTab}
          activePanel={activePanel}
          jsDisabled={jsDisabled}
          zoomLevel={zoomLevel}
          mcp={mcpStatus}
          onToggleJS={toggleJS}
          onZoomReset={zoomReset}
          onOpenPanel={(p) => setActivePanel(p)}
        />
      )}

      {/* Tab search overlay — Ctrl+Shift+K */}
      {tabSearchOpen && (
        <TabSearchOverlay
          tabs={tabs}
          activeTabId={activeTabId}
          closedTabs={closedTabs}
          onSwitch={switchTab}
          onOpenClosed={handleNavigate}
          onClose={() => setTabSearchOpen(false)}
        />
      )}

      {/* Command palette — Ctrl+K */}
      {paletteOpen && (
        <CommandPalette
          commands={paletteCommands}
          searchLabel="Search the web"
          onSearch={text => handleNavigate(text)}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      {/* First-run onboarding — renders above everything as a fixed overlay */}
      <OnboardingModal />
    </div>
  )
}

// ── Page-load progress bar ────────────────────────────────────────────────────
// Chrome-style thin bar at the very top of the content area.
// Uses a fake-progress approach: sprints to ~85% while loading, then completes.
function PageLoadBar({ loading }: { loading: boolean }) {
  const [width, setWidth]     = React.useState(0)
  const [visible, setVisible] = React.useState(false)
  const timer  = React.useRef<ReturnType<typeof setInterval> | null>(null)
  const fadeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    if (loading) {
      // Start: appear at 5% and increment to ~85% over ~2 s
      setVisible(true)
      setWidth(5)
      if (timer.current) clearInterval(timer.current)
      if (fadeTimer.current) clearTimeout(fadeTimer.current)
      let w = 5
      timer.current = setInterval(() => {
        // Decelerate as we approach 85%
        const step = Math.max(0.4, (85 - w) * 0.06)
        w = Math.min(85, w + step)
        setWidth(w)
        if (w >= 85) { clearInterval(timer.current!); timer.current = null }
      }, 60)
    } else {
      // Complete: jump to 100% then fade out
      if (timer.current) { clearInterval(timer.current); timer.current = null }
      setWidth(100)
      fadeTimer.current = setTimeout(() => {
        setVisible(false)
        setWidth(0)
      }, 350)
    }
    return () => {
      if (timer.current) clearInterval(timer.current)
      if (fadeTimer.current) clearTimeout(fadeTimer.current)
    }
  }, [loading])

  if (!visible) return null

  return (
    <div
      aria-hidden
      className="absolute bottom-0 left-0 right-0 h-0.5 z-50 pointer-events-none"
    >
      <div
        style={{
          height: '100%',
          width: `${width}%`,
          background: 'rgb(var(--color-accent))',
          transition: width === 100 ? 'width 0.2s ease-out' : 'width 0.06s linear',
        }}
      />
    </div>
  )
}
