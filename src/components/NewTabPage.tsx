import React, { useState, useEffect, useCallback, useRef } from 'react'
import type { Bookmark, SensesItem } from '../types'
import SmartFavicon from './SmartFavicon'
import { AppsButton } from './AppDrawer'
import { formatBytes } from './DataUsageCard'
import SensesBackdrop from './SensesBackdrop'
import { useNtpSettings, SENSES_NOTICE_KEY, dismissSensesNotice } from '../hooks/useNtpSettings'
import { SEARCH_ENGINES } from '../constants/searchEngines'

const isElectron = typeof window !== 'undefined' && typeof window.dhurta !== 'undefined'

// Ordered list of engine IDs for cycler — excludes 'custom'
const CYCLE_ENGINES = SEARCH_ENGINES.filter(e => e.value !== 'custom').map(e => e.value)

// ── Built-in themes ─────────────────────────────────────────────────────────
export interface ThemeDef {
  id: string
  label: string
  bg: string        // CSS background (used as fallback thumbnail for wallpaper themes)
  light: boolean
  src?: string      // optional: path to a built-in wallpaper image
  pack?: 'ridges'   // optional: wallpaper pack it belongs to
}

export const THEMES: ThemeDef[] = [
  // ── Gradient themes ──
  { id: 'dark',     label: 'Dark',       bg: '#0D1015',                                                              light: false },
  { id: 'bw',       label: 'B&W',        bg: 'linear-gradient(135deg,#1a1a1a 0%,#3a3a3a 40%,#f5f5f5 100%)',         light: false },
  { id: 'midnight', label: 'Midnight',   bg: 'linear-gradient(135deg,#0a0a2e 0%,#1a1a4e 50%,#0d0d1f 100%)',         light: false },
  { id: 'ocean',    label: 'Ocean',      bg: 'linear-gradient(160deg,#0a1628 0%,#0d2847 40%,#1a3d6e 100%)',         light: false },
  { id: 'forest',   label: 'Forest',     bg: 'linear-gradient(135deg,#0a1a0a 0%,#0f2d0f 50%,#1a3d1a 100%)',         light: false },
  { id: 'sunset',   label: 'Sunset',     bg: 'linear-gradient(160deg,#1a0a00 0%,#3d1800 40%,#5a2800 100%)',         light: false },
  { id: 'rose',     label: 'Rose',       bg: 'linear-gradient(135deg,#1a0a0f 0%,#2d0f1a 50%,#3d1a24 100%)',         light: false },
  { id: 'slate',    label: 'Slate',      bg: 'linear-gradient(135deg,#0f1419 0%,#1e2a38 100%)',                     light: false },
  { id: 'carbon',   label: 'Carbon',     bg: 'linear-gradient(135deg,#111 0%,#1c1c1c 100%)',                        light: false },
  { id: 'pearl',    label: 'Pearl',      bg: 'linear-gradient(160deg,#F8F9FC 0%,#EEF0F8 100%)',                     light: true  },
  { id: 'paper',    label: 'Paper',      bg: 'linear-gradient(135deg,#FDFCF8 0%,#F5F2EB 100%)',                     light: true  },
  { id: 'mist',     label: 'Mist',       bg: 'linear-gradient(160deg,#EEF3FA 0%,#E4EAF5 50%,#EDF1FA 100%)',         light: true  },

  // ── Dhurta Ridges wallpaper pack (own artwork, works offline) ──
  { id: 'wp-ridge-amber',  label: 'Amber',  bg: '#3a2c18', light: false, pack: 'ridges', src: './wallpaper/dhurta-ridge-amber.jpg'  },
  { id: 'wp-ridge-sea',    label: 'Sea',    bg: '#16323c', light: false, pack: 'ridges', src: './wallpaper/dhurta-ridge-sea.jpg'    },
  { id: 'wp-ridge-rose',   label: 'Rose',   bg: '#3c1e26', light: false, pack: 'ridges', src: './wallpaper/dhurta-ridge-rose.jpg'   },
  { id: 'wp-ridge-moss',   label: 'Moss',   bg: '#24341c', light: false, pack: 'ridges', src: './wallpaper/dhurta-ridge-moss.jpg'   },
  { id: 'wp-ridge-violet', label: 'Violet', bg: '#251c40', light: false, pack: 'ridges', src: './wallpaper/dhurta-ridge-violet.jpg' },

  // ── Built-in wallpaper themes ──
  { id: 'wp-bali',   label: 'Bali',      bg: '#0d1a0d', light: false, src: './wallpaper/dhurta-bali.png'   },
  { id: 'wp-robo',   label: 'Robo',      bg: '#0a0a1a', light: false, src: './wallpaper/dhurta-robo.png'   },
  { id: 'wp-avatar', label: 'Avatar',    bg: '#1a0a0a', light: false, src: './wallpaper/dhurta-avatar.png' },
  { id: 'wp-flash',  label: 'Flash',     bg: '#1a1000', light: false, src: './wallpaper/dhurta-flash.png'  },
  { id: 'wp-scada',  label: 'Scada',     bg: '#0a1a1a', light: false, src: './wallpaper/dhurta-scada.png'  },
  { id: 'wp-nova',   label: 'Nova',      bg: '#0a0a2a', light: false, src: './wallpaper/dhurta-nova.png'   },
]

export const GRADIENT_THEMES = THEMES.filter(t => !t.src)
export const RIDGE_WALLPAPERS = THEMES.filter(t => t.pack === 'ridges')
export const WALLPAPER_THEMES = THEMES.filter(t => !!t.src && !t.pack)

// ── Widget ordering ──────────────────────────────────────────────────────────
export type WidgetId = 'logo' | 'clock' | 'search' | 'favourites' | 'status'
export type WidgetAlign = 'left' | 'center' | 'right'

export interface WidgetConfig { id: WidgetId; visible: boolean; align?: WidgetAlign }

export const WIDGET_LABELS: Record<WidgetId, string> = {
  logo: 'Logo', clock: 'Clock & greeting', search: 'Search box', favourites: 'Shortcuts', status: 'Privacy stats',
}

export const DEFAULT_LAYOUT: WidgetConfig[] = [
  { id: 'logo',       visible: true, align: 'center' },
  { id: 'clock',      visible: true, align: 'center' },
  { id: 'search',     visible: true, align: 'center' },
  { id: 'favourites', visible: true, align: 'center' },
  { id: 'status',     visible: true, align: 'center' },
]

export function parseLayout(raw: string | null | undefined): WidgetConfig[] {
  try {
    const arr = JSON.parse(raw || '')
    if (Array.isArray(arr) && arr.length > 0) {
      const known = (arr as WidgetConfig[]).filter(w => w && w.id in WIDGET_LABELS)
      // Append any widget added in a newer version so it can't go missing.
      for (const d of DEFAULT_LAYOUT) if (!known.some(w => w.id === d.id)) known.push({ ...d })
      return known
    }
  } catch { /* ignore */ }
  return DEFAULT_LAYOUT
}

function persistLayout(json: string) {
  if (isElectron) window.dhurta.setSetting('homeLayout', json)
  // Deferred so it runs outside React's state updater.
  setTimeout(() => window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: 'homeLayout', value: json } })), 0)
}

function useTime() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

function pad(n: number) { return String(n).padStart(2, '0') }

const DATE_FMT = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' })

/** Opens dhurta://settings on a given section (read once by SettingsPanel). */
export function openSettingsSection(section: string) {
  try { sessionStorage.setItem('dhurta.settingsSection', section) } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('dhurta:settingsSection', { detail: section }))
  window.dispatchEvent(new CustomEvent('dhurta:navigate', { detail: 'dhurta://settings' }))
}

/** Most-visited sites from history, one entry per host. */
async function loadFrequentSites(limit: number): Promise<Bookmark[]> {
  if (!isElectron) return []
  const hist = await window.dhurta.getHistory(undefined, 1500).catch(() => [])
  const byHost = new Map<string, { url: string; title: string; count: number; last: number }>()
  for (const h of hist) {
    let u: URL
    try { u = new URL(h.url) } catch { continue }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue
    const host = u.hostname.replace(/^www\./, '')
    const cur = byHost.get(host)
    if (cur) { cur.count++; cur.last = Math.max(cur.last, h.visited_at) }
    else byHost.set(host, { url: `${u.protocol}//${u.host}/`, title: (h.title || host).split(/ [-|·–—] /)[0].slice(0, 40), count: 1, last: h.visited_at })
  }
  return [...byHost.values()]
    .sort((a, b) => b.count - a.count || b.last - a.last)
    .slice(0, limit)
    .map((s, i) => ({ id: -1000 - i, url: s.url, title: s.title, favicon: '', created_at: s.last }))
}

// ── Props ────────────────────────────────────────────────────────────────────
interface Props {
  onNavigate: (url: string) => void
  ghost: boolean
  /** Array of wallpaper data-URLs (up to 5). Cycles automatically. */
  wallpapers: string[]
  /** Current browser chrome theme ('light' | 'dark'). Auto-selects pearl when light and no saved theme. */
  browserTheme?: string
}

// ── Component ────────────────────────────────────────────────────────────────
export default function NewTabPage({ onNavigate, ghost, wallpapers, browserTheme }: Props) {
  const [search,          setSearch]          = useState('')
  const [searchEngine,    setSearchEngine]    = useState('brave')
  const [customSearchUrl, setCustomSearchUrl] = useState('')
  const [bookmarks,       setBookmarks]       = useState<Bookmark[]>([])
  const [themeBg,     setThemeBg]     = useState('#0D1015')
  const [themeId,     setThemeId]     = useState('dark')
  const [editBm,      setEditBm]      = useState<Bookmark | null>(null)
  const [editUrl,     setEditUrl]     = useState('')
  const [editTitle,   setEditTitle]   = useState('')
  const [layout,      setLayout]      = useState<WidgetConfig[]>(DEFAULT_LAYOUT)
  const [customizing, setCustomizing] = useState(false)
  const [wpIdx,       setWpIdx]       = useState(0)
  const [wpVisible,   setWpVisible]   = useState(true)
  const [ntp, setNtp, ntpReady]       = useNtpSettings()
  // First-run notice for the default online background: null until loaded.
  const [noticeSeen,  setNoticeSeen]  = useState<boolean | null>(null)
  const [bgNonce,     setBgNonce]     = useState(0)
  const [bgPaused,    setBgPaused]    = useState(false)
  const [bgItem,      setBgItem]      = useState<SensesItem | null>(null)
  const [bgError,     setBgError]     = useState<string | null>(null)
  const [frequent,    setFrequent]    = useState<Bookmark[]>([])
  const wpTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const now = useTime()

  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [showToolPicker, setShowToolPicker] = useState(false)

  // Search suggestions
  const [suggestions,  setSuggestions]  = useState<string[]>([])
  const [suggIdx,      setSuggIdx]      = useState(-1)
  const [showSugg,     setShowSugg]     = useState(false)
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Engine switcher animation
  const [engineFlip, setEngineFlip] = useState(false)

  // Real tracker-blocked count for the privacy stats row
  const [blockedCount, setBlockedCount] = useState<number | null>(null)
  const [usedToday, setUsedToday] = useState<number | null>(null)
  useEffect(() => {
    if (!isElectron || ghost) return
    let alive = true
    const tick = () => {
      window.dhurta.getBlockedCount().then(n => { if (alive) setBlockedCount(n) }).catch(() => {})
      window.dhurta.getDataUsage(1).then(u => { if (alive) setUsedToday(u.enabled ? u.today : null) }).catch(() => {})
    }
    tick()
    const t = setInterval(tick, 5000)
    return () => { alive = false; clearInterval(t) }
  }, [ghost])

  const reload = useCallback(async () => {
    if (!isElectron || ghost) return
    const [bms, order] = await Promise.all([
      window.dhurta.getBookmarks().catch(() => [] as Bookmark[]),
      window.dhurta.getBookmarkOrder().catch(() => [] as number[]),
    ])
    if (order.length > 0) {
      const byId = new Map(bms.map(b => [b.id, b]))
      const sorted: Bookmark[] = []
      for (const id of order) { const b = byId.get(id); if (b) { sorted.push(b); byId.delete(id) } }
      for (const b of byId.values()) sorted.push(b)
      setBookmarks(sorted)
    } else {
      setBookmarks(bms)
    }
  }, [ghost])

  const loadSettings = useCallback(() => {
    if (!isElectron) return
    window.dhurta.getSetting('newTabTheme').then(id => {
      const t = THEMES.find(x => x.id === id)
      if (t) {
        setThemeBg(t.bg); setThemeId(t.id)
      } else if (browserTheme === 'light') {
        // No saved theme + browser is light mode → default new tab to Pearl
        const pearl = THEMES.find(x => x.id === 'pearl')!
        setThemeBg(pearl.bg); setThemeId('pearl')
      }
    }).catch(() => {})
    window.dhurta.getSetting('homeLayout').then(raw => setLayout(parseLayout(raw))).catch(() => {})
    Promise.all([
      window.dhurta.getSetting('searchEngine'),
      window.dhurta.getSetting('searchEngineCustomUrl'),
    ]).then(([se, cu]) => {
      setSearchEngine(se ?? 'brave')
      setCustomSearchUrl(cu ?? '')
    }).catch(() => {})
  }, [browserTheme])

  useEffect(() => {
    reload()
    loadSettings()
  }, [ghost, reload, loadSettings])

  useEffect(() => {
    if (!isElectron) { setNoticeSeen(true); return }
    let alive = true
    window.dhurta.getSetting(SENSES_NOTICE_KEY)
      .then(v => { if (alive) setNoticeSeen(v === 'seen') })
      .catch(() => { if (alive) setNoticeSeen(true) })
    const onChange = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail ?? {}
      if (key === SENSES_NOTICE_KEY) setNoticeSeen(value === 'seen')
    }
    window.addEventListener('dhurta:settingChanged', onChange)
    return () => { alive = false; window.removeEventListener('dhurta:settingChanged', onChange) }
  }, [])

  // Real-time reload when SettingsPanel changes theme or layout
  useEffect(() => {
    const handler = (e: Event) => {
      const { key } = (e as CustomEvent<{ key: string; value: string }>).detail
      if (key === 'newTabTheme' || key === 'homeLayout' || key === 'searchEngine' || key === 'searchEngineCustomUrl') loadSettings()
    }
    window.addEventListener('dhurta:settingChanged', handler)
    return () => window.removeEventListener('dhurta:settingChanged', handler)
  }, [loadSettings])

  // Wallpaper slideshow — crossfade every 18 s when multiple wallpapers exist
  useEffect(() => {
    if (wpTimer.current) clearInterval(wpTimer.current)
    if (wallpapers.length <= 1) { setWpIdx(0); return }
    wpTimer.current = setInterval(() => {
      setWpVisible(false)
      setTimeout(() => {
        setWpIdx(i => (i + 1) % wallpapers.length)
        setWpVisible(true)
      }, 400)
    }, 18000)
    return () => { if (wpTimer.current) clearInterval(wpTimer.current) }
  }, [wallpapers])

  useEffect(() => {
    setWpIdx(i => Math.min(i, Math.max(0, wallpapers.length - 1)))
  }, [wallpapers.length])

  // Frequently-visited shortcuts come from history.
  useEffect(() => {
    if (ghost || ntp.shortcuts !== 'frequent') return
    let alive = true
    loadFrequentSites(12).then(list => { if (alive) setFrequent(list) })
    return () => { alive = false }
  }, [ghost, ntp.shortcuts])

  const cycleEngine = useCallback(() => {
    const cur = CYCLE_ENGINES.indexOf(searchEngine)
    const next = CYCLE_ENGINES[(cur + 1) % CYCLE_ENGINES.length]
    setSearchEngine(next)
    setSuggestions([]); setShowSugg(false)
    if (isElectron) window.dhurta.setSetting('searchEngine', next)
    window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: 'searchEngine', value: next } }))
    setEngineFlip(true)
    setTimeout(() => setEngineFlip(false), 300)
  }, [searchEngine])

  const doSearch = useCallback((s: string) => {
    setSuggestions([]); setShowSugg(false); setSuggIdx(-1)
    const trimmed = s.trim()
    if (!trimmed) return
    const isUrl = trimmed.startsWith('http://') || trimmed.startsWith('https://') ||
      (trimmed.includes('.') && !trimmed.includes(' '))
    if (isUrl) {
      onNavigate(trimmed.startsWith('http') ? trimmed : 'https://' + trimmed)
      return
    }
    const q = encodeURIComponent(trimmed)
    let url: string
    switch (searchEngine) {
      case 'google':     url = `https://www.google.com/search?q=${q}`; break
      case 'bing':       url = `https://www.bing.com/search?q=${q}`; break
      case 'duckduckgo': url = `https://duckduckgo.com/?q=${q}`; break
      case 'startpage':  url = `https://www.startpage.com/search?q=${q}`; break
      case 'qwant':      url = `https://www.qwant.com/?q=${q}`; break
      case 'ecosia':     url = `https://www.ecosia.org/search?q=${q}`; break
      case 'yahoo':      url = `https://search.yahoo.com/search?p=${q}`; break
      case 'custom':     url = customSearchUrl ? customSearchUrl.replace('%s', trimmed) : `https://search.brave.com/search?q=${q}`; break
      default:           url = `https://search.brave.com/search?q=${q}`
    }
    onNavigate(url)
  }, [onNavigate, searchEngine, customSearchUrl])

  const handleSearch = useCallback((e: React.FormEvent) => {
    e.preventDefault()
    doSearch(suggIdx >= 0 && suggestions[suggIdx] ? suggestions[suggIdx] : search)
  }, [search, doSearch, suggIdx, suggestions])

  const fetchSuggestions = useCallback((q: string) => {
    if (suggestTimer.current) clearTimeout(suggestTimer.current)
    if (ghost || !q.trim() || q.startsWith('http') || (q.includes('.') && !q.includes(' '))) {
      setSuggestions([]); setShowSugg(false); return
    }
    suggestTimer.current = setTimeout(async () => {
      if (!isElectron) return
      try {
        const results = await (window.dhurta as any).fetchSuggestions(searchEngine, q)
        setSuggestions(results ?? [])
        setShowSugg((results ?? []).length > 0)
      } catch { setSuggestions([]); setShowSugg(false) }
    }, 220)
  }, [searchEngine, ghost])

  const handleDelete = useCallback(async (id: number) => {
    if (!isElectron) return
    await window.dhurta.deleteBookmark(id)
    reload()
  }, [reload])

  const openEdit = (bm: Bookmark) => { setEditBm(bm); setEditUrl(bm.url); setEditTitle(bm.title || '') }
  const openAdd  = () => { setEditBm({ id: -1, url: '', title: '', favicon: '', created_at: 0 }); setEditUrl(''); setEditTitle('') }

  const handleSave = async () => {
    if (!isElectron || !editBm) return
    const rawUrl = editUrl.trim()
    if (!rawUrl) return
    const url = rawUrl.startsWith('http') ? rawUrl : 'https://' + rawUrl
    const title = editTitle.trim() || url
    if (editBm.id === -1) {
      await window.dhurta.addBookmark({ url, title, favicon: '' })
    } else {
      await window.dhurta.updateBookmark(editBm.id, { url, title })
    }
    setEditBm(null)
    reload()
  }

  // Layout mutators — update state immediately, persist in background
  const moveWidget = (id: WidgetId, dir: -1 | 1) => {
    setLayout(prev => {
      const idx = prev.findIndex(w => w.id === id)
      const next = idx + dir
      if (next < 0 || next >= prev.length) return prev
      const arr = [...prev]
      ;[arr[idx], arr[next]] = [arr[next], arr[idx]]
      const json = JSON.stringify(arr)
      persistLayout(json)
      return arr
    })
  }

  const toggleWidget = (id: WidgetId) => {
    setLayout(prev => {
      const arr = prev.map(w => w.id === id ? { ...w, visible: !w.visible } : w)
      const json = JSON.stringify(arr)
      persistLayout(json)
      return arr
    })
  }

  const cycleAlign = (id: WidgetId) => {
    const order: WidgetAlign[] = ['left', 'center', 'right']
    setLayout(prev => {
      const arr = prev.map(w => {
        if (w.id !== id) return w
        const cur = w.align || 'center'
        const next = order[(order.indexOf(cur) + 1) % 3]
        return { ...w, align: next }
      })
      const json = JSON.stringify(arr)
      persistLayout(json)
      return arr
    })
  }

  // Local time (the clock used to show UTC).
  const hour24  = now.getHours()
  const hourStr = ntp.clock24 ? pad(hour24) : String(hour24 % 12 || 12)
  const timeStr = `${hourStr}:${pad(now.getMinutes())}`
  const secStr  = pad(now.getSeconds())
  const ampm    = ntp.clock24 ? '' : hour24 < 12 ? 'AM' : 'PM'
  const dateStr = DATE_FMT.format(now)
  const greeting = hour24 < 5 ? 'Good night' : hour24 < 12 ? 'Good morning' : hour24 < 17 ? 'Good afternoon' : hour24 < 21 ? 'Good evening' : 'Good night'

  const shortcutMax = ntp.shortcutCount
  const usingFrequent = ntp.shortcuts === 'frequent'
  const pinned  = usingFrequent ? frequent.slice(0, shortcutMax) : bookmarks.slice(0, shortcutMax)
  // Brave-style grid: up to 6 per row; 8 shortcuts sit as two rows of 4.
  const perRow   = shortcutMax > 8 ? 6 : shortcutMax > 6 ? 4 : shortcutMax
  const tileCount = pinned.length + (!usingFrequent && pinned.length < shortcutMax ? 1 : 0)
  const gridCols = Math.max(1, Math.min(perRow, tileCount))

  // Background source. Ghost mode never reaches out to Senses (it would bypass Tor).
  const bgMode = ghost
    ? 'theme'
    : ntp.background === 'custom' && wallpapers.length === 0 ? 'theme' : ntp.background
  const sensesKind = !ntpReady ? null : bgMode === 'senses-video' ? 'video' : bgMode === 'senses-image' ? 'image' : null
  const activeThemeObj   = THEMES.find(t => t.id === themeId)
  const activeWallpaper  = bgMode === 'custom' ? (wallpapers[wpIdx] ?? '') : ''   // user-uploaded
  const themeWallpaper   = bgMode === 'theme' ? (activeThemeObj?.src ?? '') : ''  // built-in wallpaper theme
  const displayWallpaper = activeWallpaper || themeWallpaper
  const hasWallpaper     = !!displayWallpaper || !!sensesKind
  // Light-mode: only for gradient light themes, not for wallpaper-based themes
  const isLight = !hasWallpaper && (activeThemeObj?.light ?? false)

  // Theme-aware tokens. Dark (default) uses the design-system surfaces; wallpapers
  // get a glass treatment so the image shows through; light gradients stay light.
  const tt = isLight ? {
    text: 'text-gray-800', textDim: 'text-gray-500', textMuted: 'text-gray-400', textFaint: 'text-gray-400/70',
    textPlaceholder: 'placeholder:text-gray-400',
    bgGlass: 'bg-white/85', borderGlass: 'border-gray-300/70',
    bgTile: 'bg-white/70 hover:bg-white/90', borderTile: 'border-gray-200',
    ctrlBg: 'bg-white/70', ctrlBorder: 'border-gray-300/70', ctrlText: 'text-gray-500',
    modal: 'bg-white border-gray-200', field: 'bg-gray-50 border-gray-200 text-gray-800',
  } : hasWallpaper ? {
    text: 'text-white', textDim: 'text-white/85', textMuted: 'text-white/75', textFaint: 'text-white/50',
    textPlaceholder: 'placeholder:text-white/45',
    bgGlass: 'bg-black/40 backdrop-blur-md', borderGlass: 'border-white/20',
    bgTile: 'bg-black/30 backdrop-blur-sm hover:bg-black/45', borderTile: 'border-white/15',
    ctrlBg: 'bg-black/45 backdrop-blur-sm', ctrlBorder: 'border-white/20', ctrlText: 'text-white/60',
    modal: 'bg-surface-2 border-border', field: 'bg-surface border-border text-text',
  } : {
    text: 'text-text', textDim: 'text-text-dim', textMuted: 'text-muted', textFaint: 'text-muted/70',
    textPlaceholder: 'placeholder:text-muted',
    bgGlass: 'bg-surface-3', borderGlass: 'border-border',
    bgTile: 'bg-surface hover:bg-surface-2', borderTile: 'border-border',
    ctrlBg: 'bg-surface-2', ctrlBorder: 'border-border', ctrlText: 'text-muted',
    modal: 'bg-surface-2 border-border', field: 'bg-surface border-border text-text',
  }

  const TOOL_GROUPS = [
    { label: 'Ecosystem', tools: [
      { id: 'sync',      name: 'Dhurta Sync',     desc: 'Files & text between devices', url: 'https://sync.dhurta.com/' },
      { id: 'connect',   name: 'Dhurta Connect',  desc: 'P2P chat & file share', url: 'dhurta-tool://connect' },
    ] },
    { label: 'Built-in', tools: [
      { id: 'omni',      name: 'Dhurta Omni',     desc: 'Privacy dashboard',     url: 'dhurta://omni' },
      { id: 'developer', name: 'Developer Tools', desc: 'Inspect & debug pages', url: 'dhurta-tool://developer' },
      { id: 'bridge',    name: 'Browser Connect', desc: 'Cross-device sync',     url: 'dhurta-tool://bridge' },
    ] },
  ]

  const eng = SEARCH_ENGINES.find(e => e.value === searchEngine) ?? SEARCH_ENGINES[0]

  // ── Widget render map ──
  const widgetMap: Partial<Record<WidgetId, React.ReactNode>> = {
    logo: (
      <div className="flex flex-col items-center gap-2">
        <img
          src="./dhurta-mark.png"
          alt="Dhurta"
          draggable={false}
          className="w-16 h-16 object-contain select-none transition-all duration-500"
          style={{ filter: ghost
            ? 'drop-shadow(0 0 18px rgb(var(--color-purple) / 0.55))'
            : 'drop-shadow(0 0 14px rgb(var(--color-accent) / 0.25))' }}
        />
        {ghost ? (
          <div className="flex flex-col items-center gap-1">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-purple/40 bg-purple/15 px-3 py-0.5 text-[11px] font-medium text-purple">
              <span className="h-1.5 w-1.5 rounded-full bg-purple" /> Ghost mode
            </span>
            <p className={`text-[10px] font-mono uppercase tracking-[0.12em] ${tt.textMuted}`}>
              No WebRTC · Spoofed fingerprint · Zero disk
            </p>
          </div>
        ) : (
          <h1 className={`font-display text-[13px] font-medium uppercase tracking-[0.4em] ${tt.textDim}`}>Dhurta Black</h1>
        )}
      </div>
    ),

    clock: (
      <div className="flex flex-col items-center gap-1">
        <div className="flex items-start gap-2">
          <p className={`font-display text-6xl font-light leading-none tabular-nums tracking-tight ${tt.text} ${hasWallpaper ? 'drop-shadow-[0_2px_12px_rgba(0,0,0,0.45)]' : ''}`}>
            {timeStr}
            {ntp.seconds && <span className={`ml-1 text-2xl ${tt.textMuted}`}>{secStr}</span>}
          </p>
          {ampm && <span className={`mt-1 font-mono text-[11px] tracking-widest ${tt.textMuted}`}>{ampm}</span>}
        </div>
        <p className={`font-mono text-[10px] uppercase tracking-[0.14em] ${tt.textMuted}`}>{dateStr}</p>
        <p className={`mt-3 font-display text-lg font-medium ${tt.text}`}>
          {ghost ? 'Nothing you do here is remembered.' : `${greeting}. Browse on your terms.`}
        </p>
      </div>
    ),

    search: (
      <form onSubmit={handleSearch} className="relative w-[540px] max-w-full">
        <div className={[
          'relative z-20 flex h-11 items-center rounded-full border pl-1.5 pr-1.5 transition-all duration-200',
          tt.borderGlass, tt.bgGlass,
          ghost ? 'focus-within:border-purple/70' : 'focus-within:border-accent/70',
          isLight ? 'shadow-md' : 'shadow-lg shadow-black/20',
        ].join(' ')}>
          {/* Engine switcher */}
          <button
            type="button"
            onClick={cycleEngine}
            title={`Search engine: ${eng.label} — click to switch`}
            className={[
              'flex h-8 shrink-0 items-center gap-1.5 rounded-full pl-2 pr-1.5 transition-all duration-150',
              engineFlip ? 'scale-90 opacity-50' : 'opacity-100',
              isLight ? 'hover:bg-black/5' : 'hover:bg-white/5',
            ].join(' ')}
          >
            <span className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center">
              <img
                src={eng.logo}
                alt={eng.label}
                className="h-[18px] w-[18px] object-contain"
                onError={(ev) => {
                  const t = ev.currentTarget
                  t.style.display = 'none'
                  const fb = t.nextElementSibling as HTMLElement | null
                  if (fb) fb.style.display = 'flex'
                }}
              />
              <span
                className="absolute inset-0 hidden h-[18px] w-[18px] items-center justify-center rounded border font-mono text-[9px] font-bold leading-none"
                style={{ color: eng.letterColor, borderColor: eng.letterColor + '55', background: eng.letterColor + '18' }}
              >{eng.letter}</span>
            </span>
            <svg width="8" height="10" viewBox="0 0 8 10" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"
              className={`${tt.textMuted} shrink-0`}>
              <polyline points="2.5,1 0.5,3 2.5,5" />
              <polyline points="5.5,5 7.5,7 5.5,9" />
            </svg>
          </button>
          <span className={`mx-1 h-4 w-px ${isLight ? 'bg-gray-300' : hasWallpaper ? 'bg-white/20' : 'bg-border'}`} />
          <span className={`pl-1 text-sm ${ghost ? 'text-purple' : 'text-accent'}`} aria-hidden>⌕</span>

          <input
            className={`min-w-0 flex-1 bg-transparent px-2.5 font-sans text-[13px] outline-none ${tt.text} ${tt.textPlaceholder}`}
            placeholder={ghost ? `Search privately via ${eng.label} or type a URL` : `Search with ${eng.label} or type a URL`}
            value={search}
            onChange={e => { setSearch(e.target.value); setSuggIdx(-1); fetchSuggestions(e.target.value) }}
            onKeyDown={e => {
              if (!showSugg || suggestions.length === 0) return
              if (e.key === 'ArrowDown') { e.preventDefault(); setSuggIdx(i => Math.min(i + 1, suggestions.length - 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSuggIdx(i => Math.max(i - 1, -1)) }
              else if (e.key === 'Escape') { setShowSugg(false); setSuggIdx(-1) }
            }}
            onFocus={() => { if (suggestions.length > 0) setShowSugg(true) }}
            onBlur={() => setTimeout(() => { setShowSugg(false); setSuggIdx(-1) }, 150)}
            autoFocus={!customizing}
            autoComplete="off"
          />
          <button
            type="submit"
            aria-label="Search"
            className={[
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm transition-all active:scale-95',
              ghost ? 'text-purple hover:bg-purple/15' : 'text-accent hover:bg-accent/15',
            ].join(' ')}
          >→</button>
        </div>
        {/* Suggestions dropdown */}
        {showSugg && suggestions.length > 0 && (
          <div className={`absolute left-0 right-0 top-[calc(100%+6px)] z-10 overflow-hidden rounded-[10px] border py-1 shadow-xl ${tt.borderGlass} ${isLight ? 'bg-white' : hasWallpaper ? 'bg-black/70 backdrop-blur-md' : 'bg-surface-2'}`}>
            {suggestions.map((s, i) => (
              <button
                key={i}
                type="button"
                onMouseDown={() => { setSearch(s); doSearch(s) }}
                className={[
                  'flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] transition-colors',
                  i === suggIdx ? 'bg-accent/15 text-accent' : `${tt.text} hover:bg-accent/10`,
                ].join(' ')}
              >
                <span className={`text-xs ${i === suggIdx ? 'text-accent' : tt.textMuted}`}>⌕</span>
                {s}
              </button>
            ))}
          </div>
        )}
      </form>
    ),

    favourites: !ghost ? (
      <div className="flex w-full max-w-[720px] flex-col items-center gap-2">
        <div className={ntp.shortcutStyle === 'icon'
          ? 'grid justify-center gap-x-2 gap-y-3'
          : 'flex flex-wrap justify-center gap-3'}
          style={ntp.shortcutStyle === 'icon'
            ? { gridTemplateColumns: `repeat(${gridCols}, 84px)` }
            : undefined}>
          {pinned.map((b, i) => (
            <SpeedDialTile
              key={b.id}
              bookmark={b}
              variant={ntp.shortcutStyle}
              onNavigate={onNavigate}
              onEdit={usingFrequent ? undefined : openEdit}
              onDelete={usingFrequent ? undefined : handleDelete}
              tileClass={`${tt.bgTile} ${tt.borderTile}`}
              labelClass={hasWallpaper ? 'text-white/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]' : tt.textMuted}
              draggable={!usingFrequent}
              onDragStart={() => setDragIdx(i)}
              onDragOver={e => e.preventDefault()}
              onDrop={() => {
                if (usingFrequent || dragIdx === null || dragIdx === i) return
                const arr = [...pinned]
                const [moved] = arr.splice(dragIdx, 1)
                arr.splice(i, 0, moved)
                const full = [...arr, ...bookmarks.slice(shortcutMax)]
                setBookmarks(full)
                setDragIdx(null)
                if (isElectron) window.dhurta.reorderBookmarks(full.map(x => x.id))
              }}
              onDragEnd={() => setDragIdx(null)}
              isDragging={dragIdx === i}
            />
          ))}
          {!usingFrequent && pinned.length < shortcutMax && (ntp.shortcutStyle === 'icon' ? (
            <button onClick={openAdd} title="Add shortcut" className="group flex w-[84px] flex-col items-center gap-1.5">
              <span className={`flex h-14 w-14 items-center justify-center rounded-2xl border border-dashed text-2xl font-light transition-colors group-hover:border-accent/70 group-hover:text-accent ${tt.borderTile} ${hasWallpaper ? 'bg-black/20 text-white/70 backdrop-blur-sm' : tt.textMuted}`}>+</span>
              <span className={`text-[11px] ${hasWallpaper ? 'text-white/70' : tt.textMuted}`}>Add</span>
            </button>
          ) : (
            <button
              onClick={openAdd}
              className={`flex h-20 w-[100px] flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed transition-colors hover:border-accent/60 ${tt.borderTile} ${tt.textMuted} hover:text-accent`}
            >
              <span className="text-2xl font-light leading-none">+</span>
              <span className="text-[11px]">Add shortcut</span>
            </button>
          ))}
          {usingFrequent && pinned.length === 0 && (
            <p className={`col-span-full text-[12px] ${tt.textMuted}`}>Sites you visit often will appear here.</p>
          )}
        </div>
        <button onClick={() => setShowToolPicker(true)} title="Add a Dhurta tool as a shortcut"
          className={`rounded-full px-2.5 py-0.5 text-[11px] transition-colors hover:text-accent ${tt.textMuted}`}>
          + Add Dhurta tool
        </button>

        {showToolPicker && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setShowToolPicker(false)}>
            <div className={`w-80 rounded-[10px] border p-4 shadow-2xl ${tt.modal}`} onClick={e => e.stopPropagation()}>
              <div className="mb-3 flex items-center justify-between">
                <h3 className={`text-[13px] font-semibold ${isLight ? 'text-gray-800' : 'text-text'}`}>Add Dhurta tool</h3>
                <button onClick={() => setShowToolPicker(false)} aria-label="Close" className={`text-sm leading-none ${tt.textMuted} hover:text-accent`}>✕</button>
              </div>
              {TOOL_GROUPS.map(g => (
                <div key={g.label} className="mb-2">
                  <p className={`mb-1 font-mono text-[10px] uppercase tracking-[0.12em] ${tt.textMuted}`}>{g.label}</p>
                  {g.tools.map(t => {
                    const exists = bookmarks.some(b => b.url === t.url)
                    return (
                      <button key={t.id} disabled={exists}
                        onClick={async () => {
                          if (!isElectron) return
                          await window.dhurta.addBookmark({ url: t.url, title: t.name })
                          setShowToolPicker(false)
                          reload()
                        }}
                        className={`mb-1 flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors ${
                          exists ? 'cursor-not-allowed opacity-40 ' + tt.borderTile : `${tt.borderTile} hover:border-accent/60`
                        }`}>
                        <SmartFavicon url={t.id === 'sync' ? t.url : `dhurta-tool://${t.id}`} name={t.name} size={16} />
                        <div className="min-w-0">
                          <p className={`text-[12px] font-medium ${isLight ? 'text-gray-800' : 'text-text'}`}>{t.name}</p>
                          <p className={`text-[11px] ${tt.textMuted}`}>{exists ? 'Already added' : t.desc}</p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    ) : undefined,

    status: ghost ? (
      <div className="flex flex-col items-center gap-2.5">
        <p className={`font-mono text-[10px] tracking-[0.12em] ${tt.textMuted}`}>In-memory session · wiped on close</p>
        <button
          onClick={() => onNavigate('https://check.torproject.org')}
          className="group flex items-center gap-2 rounded-full border border-purple/35 bg-purple/10 px-4 py-1.5 text-[12px] font-medium text-purple transition-colors hover:border-purple hover:bg-purple/20"
          title="Opens check.torproject.org to verify your Tor connection"
        >
          <svg width="12" height="14" viewBox="0 0 14 16" fill="none" stroke="currentColor" className="shrink-0">
            <ellipse cx="7" cy="8" rx="6.5" ry="7.5" strokeWidth="1" opacity="0.5" />
            <ellipse cx="7" cy="8" rx="4.5" ry="5.5" strokeWidth="1" opacity="0.75" />
            <ellipse cx="7" cy="8" rx="2.5" ry="3.5" strokeWidth="1" />
          </svg>
          Verify Tor circuit
          <span className="opacity-60 transition-opacity group-hover:opacity-100">→</span>
        </button>
      </div>
    ) : (
      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2">
        {[
          { value: blockedCount === null ? '—' : blockedCount.toLocaleString(), label: 'trackers blocked' },
          ...(usedToday === null ? [] : [{ value: formatBytes(usedToday), label: 'data used today' }]),
          { value: '0', label: 'bytes of telemetry' },
          { value: eng.label, label: 'search engine' },
        ].map(s => (
          <div key={s.label} className="flex items-baseline gap-1.5">
            <span className={`font-mono text-[13px] ${s.label === 'trackers blocked' ? 'text-accent' : tt.text}`}>{s.value}</span>
            <span className={`text-[11px] ${tt.textMuted}`}>{s.label}</span>
          </div>
        ))}
      </div>
    ),
  }

  const ctrlBtn = `flex h-5 w-5 items-center justify-center rounded text-[10px] border transition-colors ${tt.ctrlBg} ${tt.ctrlBorder} ${tt.ctrlText}`

  return (
    <div
      className="relative flex h-full w-full select-none flex-col items-center justify-center overflow-y-auto py-10"
      style={hasWallpaper ? {} : { background: themeBg }}
    >
      {/* Wallpaper — built-in theme wallpaper (static) */}
      {themeWallpaper && !activeWallpaper && (
        <img src={themeWallpaper} className="pointer-events-none absolute inset-0 h-full w-full object-cover" alt="" aria-hidden />
      )}

      {/* Wallpaper — user-uploaded (with crossfade slideshow support) */}
      {activeWallpaper && (
        <img
          src={activeWallpaper}
          className={[
            'pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-500',
            wpVisible ? 'opacity-100' : 'opacity-0',
          ].join(' ')}
          alt=""
          aria-hidden
        />
      )}
      {/* Senses photo / slow-motion clip */}
      {sensesKind && (
        <>
          <div className="pointer-events-none absolute inset-0" style={{ background: themeBg }} />
          <SensesBackdrop
            kind={sensesKind}
            tag={ntp.tag}
            rotate={ntp.rotate}
            speed={ntp.speed}
            blur={ntp.blur}
            nonce={bgNonce}
            paused={bgPaused}
            onItem={setBgItem}
            onError={setBgError}
          />
        </>
      )}
      {hasWallpaper && (
        <div className="pointer-events-none absolute inset-0" style={{
          background: [
            // soft pool of shade behind the centred widgets
            `radial-gradient(ellipse 60% 55% at 50% 45%, rgba(0,0,0,${Math.min(0.5, 0.08 + ntp.dim / 400)}) 0%, rgba(0,0,0,0) 100%)`,
            `linear-gradient(to bottom, rgba(0,0,0,${Math.min(0.9, ntp.dim / 100 + 0.12)}) 0%, rgba(0,0,0,${ntp.dim / 100}) 35%, rgba(0,0,0,${ntp.dim / 100}) 70%, rgba(0,0,0,${Math.min(0.9, ntp.dim / 100 + 0.2)}) 100%)`,
          ].join(', '),
        }} />
      )}

      {/* Slideshow indicator dots — only for user-uploaded multi-wallpaper */}
      {bgMode === 'custom' && wallpapers.length > 1 && (
        <div className="absolute bottom-12 left-1/2 z-20 flex -translate-x-1/2 gap-1.5">
          {wallpapers.map((_, i) => (
            <button
              key={i}
              aria-label={`Wallpaper ${i + 1}`}
              onClick={() => { setWpIdx(i); setWpVisible(true) }}
              className={[
                'h-1.5 w-1.5 rounded-full transition-all',
                i === wpIdx ? 'scale-125 bg-accent' : 'bg-white/30 hover:bg-white/60',
              ].join(' ')}
            />
          ))}
        </div>
      )}

      {/* Ordered widgets */}
      <div className={`relative z-10 flex w-full flex-col items-center gap-7 px-4 ${hasWallpaper ? '[text-shadow:0_1px_10px_rgba(0,0,0,0.55)]' : ''}`}>
        {layout.map((w, idx) => {
          if (!w.visible && !customizing) return null
          const node = widgetMap[w.id]
          if (!node && !customizing) return null
          const align = w.align || 'center'
          const justifyClass = align === 'left' ? 'justify-start' : align === 'right' ? 'justify-end' : 'justify-center'
          const alignIcon = align === 'left' ? '◧' : align === 'right' ? '◨' : '▣'

          return (
            <div key={w.id} className={[
              'flex w-full items-center justify-center gap-2',
              customizing ? `rounded-[10px] border border-dashed p-1.5 ${tt.ctrlBorder}` : '',
              !w.visible ? 'opacity-30' : '',
            ].join(' ')}>
              {customizing && (
                <div className="flex shrink-0 flex-col gap-0.5">
                  <button onClick={() => moveWidget(w.id, -1)} disabled={idx === 0} title="Move up"
                    className={`${ctrlBtn} hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-20`}>▲</button>
                  <button onClick={() => moveWidget(w.id, 1)} disabled={idx === layout.length - 1} title="Move down"
                    className={`${ctrlBtn} hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-20`}>▼</button>
                </div>
              )}

              <div className={`flex flex-1 ${justifyClass}`}>
                {node ?? <span className={`font-mono text-[10px] italic ${tt.textFaint}`}>{w.id}</span>}
              </div>

              {customizing && (
                <div className="flex shrink-0 flex-col gap-0.5">
                  <button onClick={() => cycleAlign(w.id)} title={`Align: ${align} → click to cycle`}
                    className={`${ctrlBtn} hover:border-accent hover:text-accent`}>{alignIcon}</button>
                  <button onClick={() => toggleWidget(w.id)} title={w.visible ? 'Hide widget' : 'Show widget'}
                    className={w.visible
                      ? `${ctrlBtn} hover:border-danger hover:text-danger`
                      : `${ctrlBtn} border-accent/50 text-accent`}>
                    {w.visible ? '✕' : '+'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <AppsButton className={`absolute right-3 top-3 z-20 ${hasWallpaper ? 'bg-black/30 text-white/85 backdrop-blur-sm hover:bg-black/50 hover:text-white' : isLight ? 'text-gray-600 hover:bg-black/5 hover:text-gray-900' : 'text-muted hover:bg-surface-2 hover:text-text'}`} />

      {/* Background credit + controls */}
      {sensesKind && (
        <div className="absolute bottom-3 left-3 z-20 flex max-w-[min(460px,60vw)] items-center gap-1 rounded-full bg-black/45 py-1 pl-3 pr-1 text-white/80 backdrop-blur-md">
          {bgItem ? (
            <button
              onClick={() => onNavigate(bgItem.creditUrl)}
              title={`${bgItem.title || 'Untitled'}${bgItem.author ? ` by ${bgItem.author}` : ''} — open on Senses`}
              className="min-w-0 truncate text-left text-[11px] hover:text-white"
            >
              <span className="text-white/55">{bgItem.kind === 'video' ? 'Clip' : 'Photo'}</span>{' '}
              {bgItem.title || 'Untitled'}
              {bgItem.author && <span className="text-white/55"> · {bgItem.author}</span>}
              <span className="text-white/40"> · Senses</span>
            </button>
          ) : (
            <span className="truncate text-[11px] text-white/55">{bgError ?? 'Loading background…'}</span>
          )}
          <span className="mx-1 h-3.5 w-px shrink-0 bg-white/20" />
          {sensesKind === 'video' && (
            <button onClick={() => setBgPaused(p => !p)} aria-label={bgPaused ? 'Play background' : 'Pause background'}
              title={bgPaused ? 'Play background' : 'Pause background'}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] hover:bg-white/15 hover:text-white">
              {bgPaused ? '▶' : '❚❚'}
            </button>
          )}
          <button onClick={() => setBgNonce(n => n + 1)} aria-label="Next background" title="Next background"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] hover:bg-white/15 hover:text-white">↻</button>
          <button onClick={() => openSettingsSection('newtab')} aria-label="Background settings" title="Background settings"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-white/15 hover:text-white">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <path d="M2 4h7M13 4h1M2 12h1M7 12h7M11 2.5v3M5 10.5v3" />
            </svg>
          </button>
        </div>
      )}

      {/* First-run notice: online backgrounds are on by default — say so and offer the switch */}
      {sensesKind && noticeSeen === false && (
        <div role="dialog" aria-label="About new tab backgrounds"
          className="absolute bottom-12 left-3 z-30 w-[340px] max-w-[calc(100vw-24px)] rounded-[12px] border border-white/15 bg-black/70 p-4 text-white shadow-2xl backdrop-blur-md [text-shadow:none]">
          <div className="flex items-start justify-between gap-3">
            <p className="font-display text-[13px] font-semibold">Background photos are on</p>
            <button onClick={dismissSensesNotice} aria-label="Dismiss" title="Dismiss"
              className="-mr-1 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] text-white/60 hover:bg-white/15 hover:text-white">✕</button>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-white/75">
            New tabs show a free photo from <span className="text-white">senses.dhurta.org</span>. To load it,
            Dhurta connects to senses.dhurta.org and cdn.pixabay.com. Ghost tabs never do.
          </p>
          <p className="mt-1.5 text-[12px] leading-relaxed text-white/75">
            Prefer new tabs that stay offline? Switch to a theme. You can change this any time in
            Settings → New Tab → Background.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={dismissSensesNotice}
              className="h-7 rounded-md bg-accent px-3 text-[12px] font-semibold text-on-accent hover:opacity-90">Keep photos</button>
            <button onClick={() => setNtp('background', 'theme')}
              className="h-7 rounded-md border border-white/25 px-3 text-[12px] text-white/90 hover:border-white/60">Use a plain theme</button>
            <button onClick={() => { dismissSensesNotice(); openSettingsSection('newtab') }}
              className="h-7 rounded-md px-2 text-[12px] text-white/70 hover:text-white">Options…</button>
          </div>
        </div>
      )}

      {/* Customize toggle */}
      {!ghost && (
        <button
          onClick={() => setCustomizing(c => !c)}
          className={[
            'absolute bottom-3 right-3 z-20 rounded-md border px-2.5 py-1 text-[11px] transition-colors',
            customizing
              ? `border-accent text-accent ${tt.ctrlBg}`
              : `${tt.ctrlBorder} ${tt.ctrlBg} ${tt.textMuted} hover:text-accent`,
          ].join(' ')}
        >
          {customizing ? '✓ Done' : '⊞ Customize'}
        </button>
      )}
      {!ghost && customizing && (
        <button
          onClick={() => openSettingsSection('newtab')}
          className={`absolute bottom-3 right-[104px] z-20 rounded-md border px-2.5 py-1 text-[11px] transition-colors hover:text-accent ${tt.ctrlBorder} ${tt.ctrlBg} ${tt.textMuted}`}
        >More settings…</button>
      )}

      {/* Edit / Add favourite modal */}
      {editBm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => setEditBm(null)}>
          <div className={`w-80 rounded-[10px] border p-5 shadow-2xl ${tt.modal}`} onClick={e => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className={`text-[13px] font-semibold ${isLight ? 'text-gray-800' : 'text-text'}`}>
                {editBm.id === -1 ? 'Add shortcut' : 'Edit shortcut'}
              </h3>
              <button onClick={() => setEditBm(null)} aria-label="Close" className={`text-sm leading-none ${tt.textMuted} hover:text-accent`}>✕</button>
            </div>
            <div className="space-y-3">
              <label className="block">
                <span className={`font-mono text-[10px] uppercase tracking-[0.12em] ${tt.textMuted}`}>Name</span>
                <input
                  value={editTitle}
                  onChange={e => setEditTitle(e.target.value)}
                  placeholder="My site"
                  className={`mt-1 w-full rounded-md border px-2.5 py-1.5 text-[13px] outline-none focus:border-accent ${tt.field}`}
                />
              </label>
              <label className="block">
                <span className={`font-mono text-[10px] uppercase tracking-[0.12em] ${tt.textMuted}`}>URL</span>
                <input
                  value={editUrl}
                  onChange={e => setEditUrl(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSave()}
                  placeholder="https://example.com"
                  className={`mt-1 w-full rounded-md border px-2.5 py-1.5 font-mono text-[12px] outline-none focus:border-accent ${tt.field}`}
                  autoFocus={editBm.id === -1}
                />
              </label>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setEditBm(null)}
                className={`flex-1 rounded-md border py-1.5 text-[12px] transition-colors hover:border-accent/60 ${tt.borderTile} ${tt.textDim}`}
              >Cancel</button>
              <button
                onClick={handleSave}
                disabled={!editUrl.trim()}
                className="flex-1 rounded-md bg-accent py-1.5 text-[12px] font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
              >Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Speed Dial Tile ──────────────────────────────────────────────────────────
function SpeedDialTile({ bookmark, variant = 'tile', onNavigate, onEdit, onDelete, tileClass, labelClass,
  draggable, onDragStart, onDragOver, onDrop, onDragEnd, isDragging,
}: {
  bookmark: Bookmark
  variant?: 'icon' | 'tile'
  onNavigate: (url: string) => void
  onEdit?: (bm: Bookmark) => void
  onDelete?: (id: number) => void
  tileClass: string
  labelClass: string
  draggable?: boolean
  onDragStart?: () => void
  onDragOver?: (e: React.DragEvent) => void
  onDrop?: () => void
  onDragEnd?: () => void
  isDragging?: boolean
}) {
  const domain = (() => {
    try { return new URL(bookmark.url).hostname.replace(/^www\./, '') }
    catch { return bookmark.title || bookmark.url }
  })()
  const label = bookmark.title || domain

  const actions = (onEdit || onDelete) && (
    <div className={`pointer-events-none absolute z-10 flex gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 ${variant === 'icon' ? 'right-2 -top-1' : 'right-1 top-1'}`}>
      {onEdit && (
        <button
          onClick={e => { e.stopPropagation(); onEdit(bookmark) }}
          title="Edit"
          className="flex h-[18px] w-[18px] items-center justify-center rounded bg-surface-3 text-[10px] text-muted transition-colors hover:bg-accent hover:text-on-accent"
        >✎</button>
      )}
      {onDelete && (
        <button
          onClick={e => { e.stopPropagation(); onDelete(bookmark.id) }}
          title="Remove"
          className="flex h-[18px] w-[18px] items-center justify-center rounded bg-surface-3 text-[10px] text-muted transition-colors hover:bg-danger hover:text-white"
        >✕</button>
      )}
    </div>
  )

  return (
    <div className={`group relative ${isDragging ? 'opacity-40' : ''}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      {variant === 'icon' ? (
        <button
          onClick={() => onNavigate(bookmark.url)}
          title={`${label}
${bookmark.url}`}
          className="flex w-[84px] flex-col items-center gap-1.5 rounded-xl px-1 py-1.5 outline-none focus-visible:ring-1 focus-visible:ring-accent"
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/90 shadow-[0_2px_10px_rgba(0,0,0,0.25)] ring-1 ring-black/5 transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:shadow-[0_6px_18px_rgba(0,0,0,0.3)]">
            <SmartFavicon
              url={bookmark.url}
              name={label}
              icon={bookmark.favicon}
              size={30}
              className="h-[30px] w-[30px] shrink-0 rounded-md object-contain"
              letterClassName="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg bg-obsidian font-display text-[16px] font-semibold text-accent"
            />
          </span>
          <span className={`w-full truncate text-center text-[11px] leading-tight ${labelClass}`}>{label}</span>
        </button>
      ) : (
        <button
          onClick={() => onNavigate(bookmark.url)}
          title={bookmark.url}
          className={`flex h-20 w-[100px] flex-col items-center justify-center gap-2 rounded-[10px] border px-2 transition-colors hover:border-accent/60 ${tileClass}`}
        >
          <SmartFavicon
            url={bookmark.url}
            name={label}
            icon={bookmark.favicon}
            size={24}
            className="h-6 w-6 shrink-0 object-contain"
            letterClassName="flex h-6 w-6 shrink-0 items-center justify-center font-mono text-[18px] font-medium text-secondary"
          />
          <span className={`w-full truncate text-center text-[11px] leading-tight transition-colors group-hover:text-accent ${labelClass}`}>
            {label}
          </span>
        </button>
      )}
      {actions}
    </div>
  )
}
