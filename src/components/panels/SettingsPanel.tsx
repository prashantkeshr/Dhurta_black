import { lockWaitText } from '../LockScreen'
import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { GRADIENT_THEMES, RIDGE_WALLPAPERS, WALLPAPER_THEMES, WIDGET_LABELS, parseLayout, type WidgetConfig, type WidgetAlign } from '../NewTabPage'
import { useNtpSettings, SENSES_TOPICS, type NtpBackground } from '../../hooks/useNtpSettings'
import SidebarLinksEditor from '../SidebarLinksEditor'
import { SIDEBAR_ITEMS, SIDEBAR_GROUPS, SIDEBAR_DEFAULT_HIDDEN, useSidebarHidden } from '../../constants/sidebarItems'
import { useTheme } from '../../store/useTheme'
import { SEARCH_ENGINES } from '../../constants/searchEngines'
import { Panel, PanelHeader, PanelSearch, Toggle as KitToggle, Btn, Segmented, TextInput, StatusPill } from './PanelKit'
import { SHORTCUT_GROUPS } from './ShortcutsPanel'
import { openFeatureTour } from '../OnboardingModal'

// Shared field styles for native controls the kit doesn't wrap
const FIELD = 'rounded-lg border-[0.5px] border-border bg-obsidian px-2.5 text-[12px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent'
const NOTE = 'text-[11px] leading-[16px] text-muted'

export { SEARCH_ENGINES }

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

const MAX_WALLPAPERS = 5

type Section = 'general' | 'appearance' | 'newtab' | 'privacy' | 'developer' | 'lock' | 'shortcuts' | 'about'

/** true when rendered as the full dhurta://settings page (wider, card layout). */
const PageCtx = createContext(false)

/** Ask the shell to open another internal page / side panel (handled in App.tsx). */
const openPage  = (url: string) => window.dispatchEvent(new CustomEvent('dhurta:navigate', { detail: url }))
const openPanel = (panel: string) => window.dispatchEvent(new CustomEvent('dhurta:openPanel', { detail: panel }))

const SECTION_ICONS: Record<Section, React.ReactNode> = {
  appearance: <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4c.9 0 1.4-.6 1.4-1.3 0-.4-.2-.7-.4-1-.2-.3-.4-.6-.4-1 0-.7.6-1.3 1.3-1.3h1.6A2.7 2.7 0 0 0 14.2 7 6.2 6.2 0 0 0 8 1.8zM4.6 7.4h.01M6.4 4.6h.01M9.8 4.6h.01" />,
  newtab:     <><rect x="1.8" y="2.5" width="12.4" height="11" rx="1.6" /><path d="M1.8 5.5h12.4M5 8.5h2M5 10.8h6" /></>,
  privacy:    <path d="M8 1.5 2.5 3.8v3.9c0 3.2 2.3 5.9 5.5 6.8 3.2-.9 5.5-3.6 5.5-6.8V3.8z" />,
  general:    <><circle cx="7" cy="7" r="4.5" /><path d="m10.4 10.4 3.6 3.6" /></>,
  developer:  <path d="m5.5 4.5-3.5 3.5 3.5 3.5M10.5 4.5l3.5 3.5-3.5 3.5" />,
  lock:       <><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></>,
  shortcuts:  <><rect x="1.5" y="4" width="13" height="8" rx="1.5" /><path d="M4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6" /></>,
  about:      <><circle cx="8" cy="8" r="6.5" /><path d="M8 7.2v4M8 4.8h.01" /></>,
}

/** Notify the rest of the app that a setting changed so the home page can update in real time. */
function notifyChange(key: string, value: string) {
  window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key, value } }))
}

function saveAndNotify(key: string, val: string) {
  api().setSetting(key, val)
  notifyChange(key, val)
}

export default function SettingsPanel({ variant = 'panel', initialSection }: { variant?: 'panel' | 'page'; initialSection?: Section } = {}) {
  const isPage = variant === 'page'
  const { theme: uiTheme, toggle: toggleUiTheme } = useTheme()
  const [section,         setSection]         = useState<Section>(() => {
    // Other pages (e.g. the New Tab background chip) can deep-link a section.
    try {
      const want = sessionStorage.getItem('dhurta.settingsSection')
      if (want) { sessionStorage.removeItem('dhurta.settingsSection'); return want as Section }
    } catch { /* ignore */ }
    return initialSection ?? 'appearance'
  })
  const [navSearch,       setNavSearch]       = useState('')
  const [ntp, setNtp, ntpReady]                       = useNtpSettings()
  const [topicDraft,      setTopicDraft]      = useState('')
  const [sensesCleared,   setSensesCleared]   = useState(false)
  const [wipeArmed,       setWipeArmed]       = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [cookiesCleared,  setCookiesCleared]  = useState(false)
  const [uiDensity,       setUiDensity]       = useState<'compact' | 'normal' | 'comfortable'>('normal')
  const [uiFontSize,      setUiFontSize]      = useState<'small' | 'normal' | 'large' | 'xlarge'>('normal')
  const [cookieGuard,     setCookieGuard]     = useState(true)
  const [adBlocker,       setAdBlocker]       = useState(true)
  const [httpsOnly,       setHttpsOnly]       = useState(false)
  const [incinerateDays,  setIncinerateDays]  = useState(30)
  const [searchEngine,    setSearchEngine]    = useState('brave')
  const [customSearchUrl, setCustomSearchUrl] = useState('')
  const [sessionRestore,  setSessionRestore]  = useState(false)
  const [gesturePinch,    setGesturePinch]    = useState(true)
  const [gestureSwipe,    setGestureSwipe]    = useState(true)
  const [wallpapers,      setWallpapers]      = useState<string[]>([])
  const [activeTheme,     setActiveTheme]     = useState('dark')
  const [downloadPath,    setDownloadPath]    = useState('')
  const [downloadAskWhere, setDownloadAskWhere] = useState(false)
  const [lockStatus,      setLockStatus]      = useState({ hasPin: false })
  const [lockRemoveMode,  setLockRemoveMode]  = useState<'none' | 'pin' | 'recovery'>('none')
  const [lockRemoveInput, setLockRemoveInput] = useState('')
  const [lockRemoveErr,   setLockRemoveErr]   = useState('')
  const [lockRemoveOk,    setLockRemoveOk]    = useState(false)

  useEffect(() => {
    if (typeof window.dhurta === 'undefined') return
    Promise.all([
      api().getSetting('security_cookieGuard'),
      api().getSetting('security_adBlocker'),
      api().getSetting('security_httpsOnly'),
      api().getSetting('incinerateDays'),
      api().getSetting('searchEngine'),
      api().getSetting('searchEngineCustomUrl'),
      api().getSetting('sessionRestore'),
      api().getSetting('wallpapers'),
      api().getSetting('newTabTheme'),
      api().getSetting('gesturePinchZoom'),
      api().getSetting('gestureSwipe'),
    ] as const).then(([cg, ab, ho, id, se, cu, sr, wps, nt, gp, gs]) => {
      setCookieGuard(cg !== 'false')
      setAdBlocker(ab !== 'false')
      setHttpsOnly(ho === 'true')
      setIncinerateDays(Number(id ?? 30))
      const validEngines = SEARCH_ENGINES.map(e => e.value)
      setSearchEngine(validEngines.includes(se ?? '') ? (se ?? 'brave') : 'brave')
      setCustomSearchUrl(cu ?? '')
      setSessionRestore(sr === 'true')
      try { setWallpapers(JSON.parse(wps || '[]')) } catch { setWallpapers([]) }
      setActiveTheme(nt ?? 'dark')
      setGesturePinch(gp !== 'false')
      setGestureSwipe(gs !== 'false')
    })
    api().getSetting('uiDensity').then(d => {
      const v = (d ?? 'normal') as 'compact' | 'normal' | 'comfortable'
      setUiDensity(v)
      if (v !== 'normal') document.documentElement.dataset.density = v
    }).catch(() => {})
    api().getSetting('uiFontSize').then(f => {
      const v = (f ?? 'normal') as 'small' | 'normal' | 'large' | 'xlarge'
      setUiFontSize(v)
      if (v !== 'normal') document.documentElement.dataset.fontsize = v
      else delete document.documentElement.dataset.fontsize
    }).catch(() => {})
    api().getDownloadDefaultPath().then(setDownloadPath).catch(() => {})
    api().getSetting('downloadAskWhere').then(v => setDownloadAskWhere(v === 'true')).catch(() => {})
    api().appLockStatus().then(s => setLockStatus({ hasPin: s.hasPin })).catch(() => {})
  }, [])

  // Sync Privacy toggles when Chakra fires setting-changed events
  useEffect(() => {
    const handler = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail
      if (key === 'security_cookieGuard') setCookieGuard(value === 'true')
      if (key === 'security_adBlocker')   setAdBlocker(value === 'true')
    }
    window.addEventListener('dhurta:settingChanged', handler)
    const onAds = () => { api().adBlockStatus().then(s => setAdBlocker(s.on)).catch(() => {}) }
    if (isElectron) api().on('ads:changed', onAds as never)
    return () => {
      window.removeEventListener('dhurta:settingChanged', handler)
      if (isElectron) api().off('ads:changed', onAds as never)
    }
  }, [])

  const saveWallpapers = (list: string[]) => {
    const json = JSON.stringify(list)
    api().setSetting('wallpapers', json)
    notifyChange('wallpapers', json)
  }

  const addWallpaper = async () => {
    if (wallpapers.length >= MAX_WALLPAPERS) return
    const url = await api().pickImage()
    if (!url) return
    const next = [...wallpapers, url]
    setWallpapers(next)
    saveWallpapers(next)
    setNtp('background', 'custom')
  }

  const removeWallpaper = (idx: number) => {
    const next = wallpapers.filter((_, i) => i !== idx)
    setWallpapers(next)
    saveWallpapers(next)
    if (next.length === 0) setNtp('background', 'theme')
  }

  const navItems: { id: Section; label: string; keywords: string }[] = [
    { id: 'appearance', label: 'Appearance', keywords: 'theme dark light night density text size font sidebar rail icons' },
    { id: 'newtab',     label: 'New Tab',    keywords: 'home start page background wallpaper gradient theme senses photo video clip slow motion speed dim blur shortcuts favourites frequent clock 12 24 widgets layout align' },
    { id: 'privacy',    label: 'Privacy',    keywords: 'cookie ad tracker blocker https dns doh ghost tor clear data' },
    { id: 'general',    label: 'Search',     keywords: 'search engine gestures pinch swipe startup session restore history auto-delete downloads save location' },
    { id: 'developer',  label: 'Developer',  keywords: 'mcp server port automation agent devtools' },
    { id: 'lock',       label: 'Lock',       keywords: 'pin lock password recovery phrase' },
    { id: 'shortcuts',  label: 'Shortcuts',  keywords: 'keyboard keys hotkeys shortcut ctrl' },
    { id: 'about',      label: 'About',      keywords: 'version publisher contact feature guide legal' },
  ]
  const q = navSearch.trim().toLowerCase()
  const filteredNavItems = q ? navItems.filter(i => `${i.label} ${i.keywords}`.toLowerCase().includes(q)) : null
  useEffect(() => {
    if (filteredNavItems && filteredNavItems.length && !filteredNavItems.some(i => i.id === section)) setSection(filteredNavItems[0].id)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps

  // MCP server (Developer section)
  const [mcp, setMcp] = useState<{ running: boolean; port: number | null; token: string | null }>({ running: false, port: null, token: null })
  const [mcpBusy, setMcpBusy] = useState(false)
  const [mcpCopied, setMcpCopied] = useState(false)
  useEffect(() => {
    if (!isElectron) return
    api().mcpServerStatus().then(setMcp).catch(() => {})
  }, [])
  const toggleMcp = async (on: boolean) => {
    setMcpBusy(true)
    setMcpCopied(false)
    try {
      if (on) await api().mcpServerStart()
      else await api().mcpServerStop()
    } catch { /* status refresh below */ } finally {
      setMcpBusy(false)
      api().mcpServerStatus().then(setMcp).catch(() => {})
    }
  }

  const changeDownloadPath = async () => {
    const chosen = await api().setDownloadDefaultPath()
    if (chosen) setDownloadPath(chosen)
  }

  const handleRemoveLock = async () => {
    setLockRemoveErr('')
    if (!lockRemoveInput.trim()) { setLockRemoveErr('Enter your PIN or recovery phrase.'); return }
    try {
      if (lockRemoveMode === 'pin') {
        const r = await api().appLockClear(lockRemoveInput)
        if (r.ok) {
          setLockStatus({ hasPin: false })
          setLockRemoveOk(true)
          setLockRemoveMode('none')
          setLockRemoveInput('')
        } else {
          setLockRemoveErr(r.waitMs ? lockWaitText(r.waitMs) : 'Incorrect PIN. Try again.')
        }
      } else {
        // Recovery phrase — appLockRecover also calls clearPin() internally
        const r = await api().appLockRecover(lockRemoveInput)
        if (r.ok) {
          setLockStatus({ hasPin: false })
          setLockRemoveOk(true)
          setLockRemoveMode('none')
          setLockRemoveInput('')
        } else {
          setLockRemoveErr('Recovery phrase is incorrect.')
        }
      }
    } catch {
      setLockRemoveErr('An error occurred. Please try again.')
    }
  }

  useEffect(() => {
    const onSection = (e: Event) => {
      const want = (e as CustomEvent<string>).detail
      if (navItems.some(i => i.id === want)) {
        setSection(want as Section)
        try { sessionStorage.removeItem('dhurta.settingsSection') } catch { /* ignore */ }
      }
    }
    window.addEventListener('dhurta:settingsSection', onSection)
    return () => window.removeEventListener('dhurta:settingsSection', onSection)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Each section starts at the top, and a half-armed wipe never carries over
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); setWipeArmed(false) }, [section])

  const navList = (
    <>
      {(filteredNavItems ?? navItems).map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => setSection(item.id)}
          aria-current={section === item.id ? 'page' : undefined}
          className={[
            'flex w-full shrink-0 items-center gap-2.5 rounded-md text-left transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
            isPage ? 'h-9 px-3 text-[13px]' : 'h-8 pl-2.5 text-[12px]',
            section === item.id ? 'bg-secondary-tint text-secondary' : 'text-muted hover:bg-surface-2 hover:text-text',
          ].join(' ')}
        >
          {isPage && (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
              {SECTION_ICONS[item.id]}
            </svg>
          )}
          {item.label}
        </button>
      ))}
      {filteredNavItems && filteredNavItems.length === 0 && (
        <p className="px-2.5 text-[11px] text-muted">No matching settings</p>
      )}
    </>
  )

  const content = (
      <>

        {/* ── Developer ── */}
        {section === 'developer' && (
          <>
            <PageTitle>Developer settings</PageTitle>
            <SettingGroup title="MCP server">
              <SettingRow label="Enable MCP server" desc="Lets tools on this PC see the current page and open links. They need the token below, which changes each time you turn this on.">
                <Toggle value={mcp.running} onChange={toggleMcp} disabled={mcpBusy || !isElectron} />
              </SettingRow>
              <ValueRow label="Port" value={mcp.port ? String(mcp.port) : '—'} />
              {mcp.token && (
                <SettingRow label="Token" desc="Send it as: Authorization: Bearer <token>">
                  <Btn variant="secondary" onClick={() => { navigator.clipboard.writeText(mcp.token!).then(() => setMcpCopied(true)).catch(() => {}) }}>{mcpCopied ? 'Copied ✓' : 'Copy token'}</Btn>
                </SettingRow>
              )}
              <ValueRow
                label="Status"
                value={mcpBusy ? 'Working…' : mcp.running ? '● Listening on localhost' : '○ Stopped'}
                tone={mcp.running ? 'success' : 'muted'}
              />
            </SettingGroup>
          </>
        )}

        {/* ── General ── */}
        {section === 'general' && (
          <>
            <PageTitle>Search &amp; browsing</PageTitle>

            <SettingGroup title="Search Engine">
              <p className={NOTE}>Used when typing a query on the new tab page or in the address bar.</p>
              <div className="grid grid-cols-1 gap-1">
                {SEARCH_ENGINES.map(e => (
                  <label
                    key={e.value}
                    className={[
                      'group flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors',
                      searchEngine === e.value
                        ? 'bg-secondary-tint ring-[0.5px] ring-secondary/40'
                        : 'hover:bg-surface-2',
                    ].join(' ')}
                  >
                    <input
                      type="radio"
                      name="searchEngine"
                      value={e.value}
                      checked={searchEngine === e.value}
                      onChange={() => { setSearchEngine(e.value); saveAndNotify('searchEngine', e.value) }}
                      className="sr-only"
                    />
                    {/* Engine logo */}
                    <span className="w-6 h-6 shrink-0 flex items-center justify-center">
                      <img
                        src={e.logo}
                        alt={e.label}
                        className="w-5 h-5 object-contain"
                        onError={(ev) => {
                          const t = ev.currentTarget
                          t.style.display = 'none'
                          const fb = t.nextElementSibling as HTMLElement | null
                          if (fb) fb.style.display = 'flex'
                        }}
                      />
                      <span
                        className="hidden h-5 w-5 items-center justify-center rounded border font-mono text-[10px] font-bold"
                        style={{ color: e.letterColor, borderColor: e.letterColor + '55', background: e.letterColor + '11' }}
                      >{e.letter}</span>
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className={`text-[12px] ${searchEngine === e.value ? 'text-secondary' : 'text-text'}`}>{e.label}</p>
                        {e.badge && (
                          <span
                            className="shrink-0 rounded px-1 py-px text-[10px] font-medium leading-tight"
                            style={{ color: e.badgeColor, background: e.badgeColor + '1f' }}
                          >
                            {e.badge}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted">{e.desc || e.url}</p>
                    </div>
                  </label>
                ))}
              </div>
              {searchEngine === 'custom' && (
                <div className="mt-2 space-y-1">
                  <label className={NOTE}>URL — use <span className="font-mono text-accent">%s</span> for the query</label>
                  <TextInput
                    placeholder="https://example.com/search?q=%s"
                    value={customSearchUrl}
                    onChange={e => setCustomSearchUrl(e.target.value)}
                    onBlur={() => saveAndNotify('searchEngineCustomUrl', customSearchUrl)}
                    className="w-full font-mono"
                  />
                </div>
              )}
            </SettingGroup>

            <SettingGroup title="Gestures">
              <SettingRow
                label="Pinch to zoom in"
                desc="Spread two fingers on the trackpad to zoom in. Pinch-in (zoom out) is intentionally disabled to prevent responsive layout issues."
              >
                <Toggle value={gesturePinch} onChange={v => { setGesturePinch(v); saveAndNotify('gesturePinchZoom', String(v)) }} />
              </SettingRow>
              <SettingRow
                label="Swipe to navigate"
                desc="Two-finger horizontal swipe on the trackpad goes back or forward. Only triggers at the page edge — won't interfere with horizontal scroll."
              >
                <Toggle value={gestureSwipe} onChange={v => { setGestureSwipe(v); saveAndNotify('gestureSwipe', String(v)) }} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="Startup">
              <SettingRow
                label="Restore last session"
                desc="Reopen every tab that was open when Dhurta was last closed."
              >
                <Toggle value={sessionRestore} onChange={v => { setSessionRestore(v); api().setSetting('sessionRestore', String(v)) }} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="History Auto-Delete">
              <div className="flex items-center gap-3">
                <p className="flex-1 text-[12px] text-text">Automatically delete history older than</p>
                <select
                  className={`h-8 cursor-pointer ${FIELD}`}
                  value={incinerateDays}
                  onChange={e => {
                    const v = Number(e.target.value)
                    setIncinerateDays(v)
                    api().setSetting('incinerateDays', String(v))
                    api().setIncinerate(v)
                  }}
                >
                  <option value={0}>Never</option>
                  <option value={1}>1 day</option>
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                </select>
              </div>
            </SettingGroup>

            <SettingGroup title="Downloads">
              <SettingRow
                label="Ask where to save"
                desc="Show a save dialog for every download instead of auto-saving to the folder below."
              >
                <Toggle value={downloadAskWhere} onChange={v => { setDownloadAskWhere(v); saveAndNotify('downloadAskWhere', String(v)) }} />
              </SettingRow>
              <SettingRow
                label="Save location"
                desc="Default folder when not asking. Ignored when 'Ask where to save' is on."
              >
                <Btn variant="ghost" onClick={changeDownloadPath} disabled={!isElectron}>Change…</Btn>
              </SettingRow>
              {downloadPath && (
                <div className="flex items-center gap-2 mt-1">
                  <svg width="11" height="9" viewBox="0 0 11 9" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" className="text-muted shrink-0">
                    <path d="M0.5 7.5V2.5h3L5 4h5.5v3.5H0.5z" />
                  </svg>
                  <span className="truncate font-mono text-[11px] text-muted" title={downloadPath}>{downloadPath}</span>
                </div>
              )}
            </SettingGroup>
          </>
        )}

        {/* ── Appearance ── */}
        {section === 'appearance' && (
          <>
            <PageTitle>Appearance</PageTitle>

            {/* ── Browser UI theme ── */}
            <SettingGroup title="Browser Theme">
              <SettingRow label="Night Mode" desc="Switch the browser interface between dark and light themes.">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted">{uiTheme === 'dark' ? 'Dark' : 'Light'}</span>
                  <Toggle value={uiTheme === 'light'} onChange={() => toggleUiTheme()} />
                </div>
              </SettingRow>
            </SettingGroup>

            {/* ── UI density ── */}
            <SettingGroup title="UI Density">
              <p className={NOTE}>Controls the overall scale of the browser interface.</p>
              <Segmented
                value={uiDensity}
                options={[{ value: 'compact', label: 'Compact' }, { value: 'normal', label: 'Normal' }, { value: 'comfortable', label: 'Comfortable' }]}
                onChange={d => {
                  setUiDensity(d)
                  if (d === 'normal') delete document.documentElement.dataset.density
                  else document.documentElement.dataset.density = d
                  api().setSetting('uiDensity', d)
                }}
              />
            </SettingGroup>

            {/* ── Text Size ── */}
            <SettingGroup title="Text Size">
              <p className={NOTE}>Controls the base text size across the browser interface.</p>
              <div className="flex gap-1.5">
                {([
                  { id: 'small',  label: 'Small',   hint: 'A' },
                  { id: 'normal', label: 'Normal',  hint: 'A' },
                  { id: 'large',  label: 'Large',   hint: 'A' },
                  { id: 'xlarge', label: 'X-Large', hint: 'A' },
                ] as const).map((opt, i) => (
                  <button
                    key={opt.id}
                    onClick={() => {
                      setUiFontSize(opt.id)
                      if (opt.id !== 'normal') document.documentElement.dataset.fontsize = opt.id
                      else delete document.documentElement.dataset.fontsize
                      api().setSetting('uiFontSize', opt.id)
                    }}
                    className={[
                      'flex flex-1 flex-col items-center gap-1 rounded-lg py-2 transition-colors',
                      uiFontSize === opt.id ? 'bg-secondary-tint text-secondary ring-[0.5px] ring-secondary/40' : 'bg-obsidian text-muted hover:bg-surface-2 hover:text-text',
                    ].join(' ')}
                  >
                    <span className="font-sans font-medium leading-none" style={{ fontSize: `${10 + i * 2}px` }}>{opt.hint}</span>
                    <span className="text-[10px]">{opt.label}</span>
                  </button>
                ))}
              </div>
            </SettingGroup>


            <SettingGroup title="Sidebar">
              <SidebarItemsEditor />
              <p className={NOTE}>Tip: right-click any sidebar icon to hide it, or press Ctrl+K to reach anything — shown or not.</p>
            </SettingGroup>
          </>
        )}

        {/* ── New Tab ── */}
        {section === 'newtab' && ntpReady && (
          <>
            <PageTitle>New Tab</PageTitle>

            <SettingGroup title="Background">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {([
                  { id: 'senses-image', label: 'Photos',      hint: 'Default · online' },
                  { id: 'senses-video', label: 'Slow motion', hint: 'Senses clips · online' },
                  { id: 'theme',        label: 'Theme',       hint: 'Wallpapers & colours · offline' },
                  { id: 'custom',       label: 'My images',   hint: wallpapers.length ? `${wallpapers.length} added · offline` : 'Upload your own' },
                ] as { id: NtpBackground; label: string; hint: string }[]).map(o => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => { setNtp('background', o.id); if (o.id === 'custom' && wallpapers.length === 0) addWallpaper() }}
                    aria-pressed={ntp.background === o.id}
                    className={[
                      'flex flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left transition-colors',
                      ntp.background === o.id ? 'bg-secondary-tint text-secondary ring-1 ring-accent/60' : 'bg-obsidian text-text hover:bg-surface-2',
                    ].join(' ')}
                  >
                    <span className="text-[12px] font-medium">{o.label}</span>
                    <span className="text-[10px] text-muted">{o.hint}</span>
                  </button>
                ))}
              </div>
              <p className={NOTE}>
                Photos is on by default. Photos and Slow motion load from senses.dhurta.org and cdn.pixabay.com
                to show a background. Choose Theme or My images to keep new tabs fully offline.
                Ghost tabs always use an offline theme or wallpaper, and their search box shows no suggestions, so nothing is fetched outside Tor.
              </p>
            </SettingGroup>

            {(ntp.background === 'senses-image' || ntp.background === 'senses-video') && (
              <SettingGroup title={ntp.background === 'senses-video' ? 'Slow-motion clips' : 'Photos'}>
                <div className="flex flex-col gap-1.5">
                  <p className="text-[12px] text-text">Topic</p>
                  <div className="flex flex-wrap gap-1.5">
                    {SENSES_TOPICS.map(t => (
                      <button
                        key={t.slug || 'featured'}
                        type="button"
                        onClick={() => { setNtp('tag', t.slug); setTopicDraft('') }}
                        className={[
                          'h-7 rounded-full px-3 text-[11px] transition-colors',
                          ntp.tag === t.slug ? 'bg-accent text-on-accent' : 'bg-obsidian text-muted ring-[0.5px] ring-border hover:text-text',
                        ].join(' ')}
                      >{t.label}</button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <TextInput
                      placeholder="Or type a topic, e.g. autumn"
                      value={topicDraft || (SENSES_TOPICS.some(t => t.slug === ntp.tag) ? '' : ntp.tag)}
                      onChange={e => setTopicDraft(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') setNtp('tag', topicDraft.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 40)) }}
                      className="flex-1"
                    />
                    <Btn variant="secondary" className="!h-7 !px-2.5"
                      disabled={!topicDraft.trim()}
                      onClick={() => setNtp('tag', topicDraft.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 40))}>Use</Btn>
                  </div>
                </div>

                {ntp.background === 'senses-video' && (
                  <RangeRow
                    label="Playback speed"
                    desc="Lower is slower. Clips are muted and pause when the tab is hidden."
                    min={0.25} max={1} step={0.05} value={ntp.speed}
                    format={v => `${v.toFixed(2)}×`}
                    onChange={v => setNtp('speed', v)}
                  />
                )}
                {ntp.background === 'senses-image' && (
                  <RangeRow
                    label="Drift speed"
                    desc="Photos pan and zoom very slowly. Turned off when the system asks for reduced motion."
                    min={0.25} max={1} step={0.05} value={ntp.speed}
                    format={v => `${v.toFixed(2)}×`}
                    onChange={v => setNtp('speed', v)}
                  />
                )}

                <SettingRow label="Change background" desc="Pick a new one for every new tab, or keep one for a while.">
                  <Segmented
                    value={ntp.rotate}
                    options={[{ value: 'tab', label: 'Every tab' }, { value: 'hour', label: 'Hourly' }, { value: 'day', label: 'Daily' }]}
                    onChange={v => setNtp('rotate', v)}
                    className="w-[220px]"
                  />
                </SettingRow>
                <SettingRow label="Saved backgrounds" desc="Lists are cached for 6 hours so new tabs open instantly and work offline.">
                  <Btn variant="ghost" className="!h-7 !px-2.5" disabled={!isElectron}
                    onClick={() => { (api() as any).sensesClearCache?.(); setSensesCleared(true); setTimeout(() => setSensesCleared(false), 2000) }}>
                    {sensesCleared ? 'Cleared' : 'Refresh now'}
                  </Btn>
                </SettingRow>
                <p className={NOTE}>
                  Photos and clips come from <span className="text-text">senses.dhurta.org</span> (Pixabay licence, free to use). The credit in the corner of the New Tab page links to the creator.
                </p>
              </SettingGroup>
            )}

              <SettingGroup title="Readability">
                <RangeRow label="Dim" desc="Darkens the background so the clock and shortcuts stay readable."
                  min={0} max={80} step={5} value={ntp.dim} format={v => `${v}%`} onChange={v => setNtp('dim', v)} />
                <RangeRow label="Blur" desc="Softens busy images."
                  min={0} max={16} step={1} value={ntp.blur} format={v => v ? `${v}px` : 'Off'} onChange={v => setNtp('blur', v)} />
                <p className={NOTE}>Applies to photos, clips and wallpaper images.</p>
              </SettingGroup>

            {ntp.background === 'theme' && (
              <>
            {/* ── Built-in wallpapers: the Dhurta Ridges pack, then the rest ── */}
            {[
              { title: 'Dhurta Ridges', items: RIDGE_WALLPAPERS, note: 'Our own wallpaper pack. Installed with the browser, so it works offline and in Ghost mode.' },
              { title: 'Wallpaper Themes', items: WALLPAPER_THEMES, note: 'Built-in wallpapers. Your own images are kept under My images.' },
            ].map(group => (
            <SettingGroup key={group.title} title={group.title}>
              <div className="grid grid-cols-3 gap-2">
                {group.items.map(t => (
                  <button
                    key={t.id}
                    title={t.label}
                    onClick={() => {
                      setActiveTheme(t.id)
                      saveAndNotify('newTabTheme', t.id)
                      setNtp('background', 'theme')
                    }}
                    className={[
                      'flex flex-col items-center gap-1.5 rounded-lg p-1.5 transition-colors',
                      activeTheme === t.id
                        ? 'bg-secondary-tint ring-1 ring-accent'
                        : 'bg-obsidian hover:bg-surface-2',
                    ].join(' ')}
                  >
                    <div className="relative w-full overflow-hidden rounded-md" style={{ aspectRatio: '16/9' }}>
                      <img
                        src={t.src}
                        alt={t.label}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                      
                    </div>
                    <span className="w-full truncate text-center text-[11px] text-muted">{t.label}</span>
                  </button>
                ))}
              </div>
              <p className={NOTE}>{group.note}</p>
            </SettingGroup>
            ))}

            {/* ── Gradient themes ── */}
            <SettingGroup title="Gradient Themes">
              <div className="grid grid-cols-4 gap-2">
                {GRADIENT_THEMES.map(t => (
                  <button
                    key={t.id}
                    title={t.label}
                    onClick={() => {
                      setActiveTheme(t.id)
                      saveAndNotify('newTabTheme', t.id)
                      setNtp('background', 'theme')
                    }}
                    className={[
                      'flex flex-col items-center gap-1.5 rounded-lg p-1.5 transition-colors',
                      activeTheme === t.id
                        ? 'bg-secondary-tint ring-1 ring-accent'
                        : 'bg-obsidian hover:bg-surface-2',
                    ].join(' ')}
                  >
                    <div className="h-8 w-full rounded-md ring-[0.5px] ring-border" style={{ background: t.bg }} />
                    <span className="w-full truncate text-center text-[11px] text-muted">{t.label}</span>
                  </button>
                ))}
              </div>
            </SettingGroup>

              </>
            )}

            {ntp.background === 'custom' && (
              <>
            {/* ── Custom wallpapers ── */}
            <SettingGroup title={`Custom Wallpapers (${wallpapers.length} / ${MAX_WALLPAPERS})`}>
              <div className="grid grid-cols-5 gap-2">
                {wallpapers.map((wp, i) => (
                  <div key={i} className="group relative overflow-hidden rounded-lg ring-[0.5px] ring-border" style={{ aspectRatio: '1' }}>
                    <img src={wp} alt={`Wallpaper ${i + 1}`} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-obsidian/0 transition-colors group-hover:bg-obsidian/50" />
                    <button
                      onClick={() => removeWallpaper(i)}
                      aria-label={`Remove wallpaper ${i + 1}`}
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-md bg-obsidian/85 text-[10px] text-text opacity-0 transition-all hover:bg-danger hover:text-on-accent group-hover:opacity-100"
                    >✕</button>
                    {i === 0 && wallpapers.length > 1 && (
                      <span className="absolute bottom-1 left-1 rounded bg-obsidian/85 px-1 font-mono text-[9px] text-accent">1st</span>
                    )}
                  </div>
                ))}

                {wallpapers.length < MAX_WALLPAPERS && (
                  <button
                    onClick={addWallpaper}
                    className="group flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-muted transition-colors hover:border-accent/60 hover:text-accent"
                    style={{ aspectRatio: '1' }}
                  >
                    <span className="text-lg leading-none">+</span>
                    <span className="text-[10px]">Add</span>
                  </button>
                )}
              </div>
              <p className={NOTE}>Up to 5 images · several images cycle every 18 s</p>
            </SettingGroup>
              </>
            )}

            <SettingGroup title="Shortcuts">
              <SettingRow label="Show" desc="Your pinned shortcuts, or the sites you visit most.">
                <Segmented
                  value={ntp.shortcuts}
                  options={[{ value: 'pinned', label: 'Pinned' }, { value: 'frequent', label: 'Most visited' }]}
                  onChange={v => setNtp('shortcuts', v)}
                  className="w-[200px]"
                />
              </SettingRow>
              <SettingRow label="Style" desc="Round app-style icons, or compact tiles.">
                <Segmented
                  value={ntp.shortcutStyle}
                  options={[{ value: 'icon', label: 'Icons' }, { value: 'tile', label: 'Tiles' }]}
                  onChange={v => setNtp('shortcutStyle', v)}
                  className="w-[200px]"
                />
              </SettingRow>
              <RangeRow label="How many" desc="Up to 6 per row."
                min={4} max={12} step={1} value={ntp.shortcutCount} format={v => String(v)} onChange={v => setNtp('shortcutCount', v)} />
              <p className={NOTE}>Site icons are fetched automatically. Pinned shortcuts are your first bookmarks: drag to reorder on the New Tab page.</p>
            </SettingGroup>

            <SettingGroup title="Clock">
              <SettingRow label="24-hour clock" desc="Shows local time. Off uses 12-hour time with AM/PM.">
                <Toggle value={ntp.clock24} onChange={v => setNtp('clock24', v)} />
              </SettingRow>
              <SettingRow label="Show seconds" desc="">
                <Toggle value={ntp.seconds} onChange={v => setNtp('seconds', v)} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="Layout">
              <NtpLayoutEditor />
              <p className={NOTE}>You can also press Customize on the New Tab page to arrange widgets in place.</p>
            </SettingGroup>
          </>
        )}

        {/* ── Privacy ── */}
        {section === 'privacy' && (
          <>
            <PageTitle>Privacy</PageTitle>
            <SettingGroup title="Tracking Protection">
              <SettingRow label="Cookie Guard" desc="Blocks cookies from other companies inside the pages you visit. If a site won’t let you sign in, turn this off and try again.">
                <Toggle value={cookieGuard} onChange={v => { setCookieGuard(v); api().setSetting('security_cookieGuard', String(v)) }} />
              </SettingRow>
              <SettingRow label="Ad & Tracker Blocker" desc="Blocks ads and trackers in all tabs. YouTube is left alone, because it stops playing when ads are blocked. If one site breaks, turn it off for that site only: click the shield next to the address bar.">
                <Toggle value={adBlocker} onChange={v => { setAdBlocker(v); api().setSetting('security_adBlocker', String(v)) }} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="Connection">
              <SettingRow
                label="HTTPS-Only Mode"
                desc="Opens http:// addresses as https://. Sites without https show a connection error. Local addresses are not changed."
              >
                <Toggle value={httpsOnly} onChange={v => { setHttpsOnly(v); saveAndNotify('security_httpsOnly', String(v)) }} />
              </SettingRow>
              <DohSetting />
            </SettingGroup>

            <SettingGroup title="Ghost Mode">
              <div className="flex flex-col gap-2 rounded-[10px] bg-purple/10 p-3 ring-[0.5px] ring-purple/25">
                <p className="text-[12px] font-medium text-purple">In-memory session · zero disk writes</p>
                <ul className="flex flex-col gap-1">
                  {['Routed through the bundled Tor binary (traffic + DNS)', 'Canvas / WebGL / Audio fingerprint spoofing', 'WebRTC IP leak blocked', 'User-Agent rotation every 5 min', 'All data wiped on tab close'].map(f => (
                    <li key={f} className="flex gap-2 text-[11px] text-text-dim">
                      <span className="shrink-0 text-purple">✓</span>{f}
                    </li>
                  ))}
                </ul>
                <p className={NOTE}>Turn it on with the ghost icon in the sidebar.</p>
              </div>
            </SettingGroup>

            <SettingGroup title="Data Management">
              <SettingRow label="Clear cookies" desc="Signs you out of sites in the default session. Containers keep their own cookies.">
                <Btn variant="secondary" onClick={() => { api().clearCookies(); setCookiesCleared(true) }} disabled={!isElectron}>{cookiesCleared ? 'Cleared ✓' : 'Clear cookies'}</Btn>
              </SettingRow>
              <SettingRow label="Security Shield" desc="VPN, Tor, fingerprint and WebRTC protection for each tab.">
                <Btn variant="ghost" onClick={() => openPanel('security')}>Open</Btn>
              </SettingRow>
              <SettingRow label="Privacy dashboard" desc="Live leak checks and what sites can currently see (Dhurta Omni).">
                <Btn variant="ghost" onClick={() => openPage('dhurta://omni')}>Open</Btn>
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="Danger zone">
              <div className="flex flex-col gap-2 rounded-[10px] bg-danger/10 p-3 ring-[0.5px] ring-danger/25">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-medium text-danger">Nuclear wipe</p>
                    <p className="text-[11px] leading-[16px] text-text-dim">Permanently deletes all history, bookmarks, cookies, downloads list and settings, then quits Dhurta. This cannot be undone.</p>
                  </div>
                  {!wipeArmed && <Btn variant="danger" onClick={() => setWipeArmed(true)} disabled={!isElectron}>Wipe…</Btn>}
                </div>
                {wipeArmed && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-danger/20 pt-2">
                    <span className="min-w-0 flex-1 text-[11px] text-danger">Delete everything and quit now?</span>
                    <Btn variant="danger" onClick={() => api().nuclearWipe()}>Yes, wipe and quit</Btn>
                    <Btn variant="ghost" onClick={() => setWipeArmed(false)}>Cancel</Btn>
                  </div>
                )}
              </div>
            </SettingGroup>
          </>
        )}

        {/* ── Lock ── */}
        {section === 'lock' && (
          <>
            <PageTitle>Browser Lock</PageTitle>

            {/* Status */}
            <SettingGroup title="Lock Status">
              <div className="flex items-center gap-3 rounded-[10px] bg-surface-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] text-text">{lockStatus.hasPin ? 'Lock is active' : 'No lock configured'}</p>
                  <p className={`mt-0.5 ${NOTE}`}>
                    {lockStatus.hasPin ? 'Dhurta asks for your PIN on startup. You can remove it below.' : 'Set up a lock from the lock icon in the sidebar.'}
                  </p>
                </div>
                <StatusPill tone={lockStatus.hasPin ? 'success' : 'muted'}>{lockStatus.hasPin ? '● On' : '○ Off'}</StatusPill>
              </div>
              {lockRemoveOk && <SuccessNote>Lock removed.</SuccessNote>}
            </SettingGroup>

            {/* Remove lock */}
            {lockStatus.hasPin && !lockRemoveOk && (
              <SettingGroup title="Remove Lock">
                <p className={NOTE}>Turn off the browser lock. Confirm with your PIN or your recovery phrase.</p>

                {lockRemoveMode === 'none' && (
                  <div className="flex gap-2">
                    <Btn variant="ghost" className="flex-1" onClick={() => { setLockRemoveMode('pin'); setLockRemoveInput(''); setLockRemoveErr('') }}>Use PIN</Btn>
                    <Btn variant="ghost" className="flex-1" onClick={() => { setLockRemoveMode('recovery'); setLockRemoveInput(''); setLockRemoveErr('') }}>Use recovery phrase</Btn>
                  </div>
                )}

                {lockRemoveMode !== 'none' && (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-text-dim">
                        {lockRemoveMode === 'pin' ? 'Enter your PIN' : 'Enter your recovery phrase'}
                      </span>
                      <button onClick={() => { setLockRemoveMode('none'); setLockRemoveErr('') }}
                        className="ml-auto text-[11px] text-muted transition-colors hover:text-text">
                        Cancel
                      </button>
                    </div>

                    {lockRemoveMode === 'pin' ? (
                      <input
                        type="password"
                        value={lockRemoveInput}
                        onChange={e => { setLockRemoveInput(e.target.value); setLockRemoveErr('') }}
                        onKeyDown={e => e.key === 'Enter' && handleRemoveLock()}
                        placeholder="Your current PIN"
                        autoFocus
                        className={`h-8 w-full font-mono tracking-widest ${FIELD}`}
                      />
                    ) : (
                      <textarea
                        value={lockRemoveInput}
                        onChange={e => { setLockRemoveInput(e.target.value); setLockRemoveErr('') }}
                        placeholder="word1 word2 word3 word4 word5 word6"
                        rows={2}
                        autoFocus
                        className={`w-full resize-none py-2 font-mono ${FIELD}`}
                      />
                    )}

                    {lockRemoveErr && <p className="text-[11px] text-danger" role="alert">{lockRemoveErr}</p>}

                    <Btn variant="danger" className="w-full" onClick={handleRemoveLock} disabled={!lockRemoveInput.trim()}>Remove lock</Btn>
                  </div>
                )}
              </SettingGroup>
            )}

            {/* Change PIN */}
            {lockStatus.hasPin && !lockRemoveOk && (
              <SettingGroup title="Change PIN">
                <ChangePinForm onChanged={() => {}} />
              </SettingGroup>
            )}
          </>
        )}

        {/* ── About ── */}
        {section === 'shortcuts' && (
          <>
            <PageTitle>Keyboard shortcuts</PageTitle>
            {SHORTCUT_GROUPS.map(g => (
              <SettingGroup key={g.title} title={g.title}>
                {g.items.map(item => (
                  <div key={item.label} className="flex min-h-9 items-center gap-3">
                    <span className="min-w-0 flex-1 text-[12px] text-text">{item.label}</span>
                    <span className="flex shrink-0 gap-1">
                      {item.keys.map(k => (
                        <kbd key={k} className="rounded-md border-[0.5px] border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-text-dim">{k}</kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </SettingGroup>
            ))}
            <p className={`${isPage ? "px-1" : "px-3"} ${NOTE}`}>Shortcuts work when focus is in the browser chrome, not inside a web page. Press <kbd className="font-mono">?</kbd> anywhere in the chrome for a quick list.</p>
          </>
        )}

        {section === 'about' && (
          <>
            <PageTitle>About Dhurta</PageTitle>
            <div className={`${isPage ? "rounded-xl border-[0.5px] border-border bg-surface" : "mx-3 rounded-[10px] bg-surface-2"} p-4 space-y-3`}>
              <div className="flex items-center gap-3">
                <img src="./dhurta-mark.png" alt="Dhurta" className="w-10 h-10 object-contain" />
                <div>
                  <p className="font-display text-[15px] font-medium text-text">Dhurta Developer Browser</p>
                  <p className="font-mono text-[11px] text-muted">v{__APP_VERSION__}</p>
                </div>
              </div>
              <div className="border-t border-border pt-3 space-y-1">
                {[
                  ['Engine',   'Chromium via Electron'],
                  ['Renderer', 'React 19 + Vite 5'],
                  ['Privacy',  'Zero telemetry · Zero cloud'],
                  ['Storage',  'SQLite (local only)'],
                ].map(([k, v]) => (
                  <div key={k} className="flex gap-4">
                    <span className="w-20 shrink-0 text-[11px] text-muted">{k}</span>
                    <span className="text-[11px] text-text">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            <SettingGroup title="Updates & policies">
              <SettingRow label="Feature tour" desc="A short walk through Dhurta's features and how to open each one.">
                <Btn variant="ghost" onClick={openFeatureTour}>Show</Btn>
              </SettingRow>
              <SettingRow label="Software updates" desc={`You're on v${__APP_VERSION__}. Release notes and update status.`}>
                <Btn variant="ghost" onClick={() => openPage('dhurta://update')}>Check</Btn>
              </SettingRow>
              <SettingRow label="Privacy policy" desc="What Dhurta stores (locally) and what it never collects.">
                <Btn variant="ghost" onClick={() => openPage('dhurta://privacy')}>Read</Btn>
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="Feature Guide">
              <div className="flex flex-col gap-1.5">
                {[
                  {
                    icon: '👻', title: 'Ghost Mode',
                    lines: [
                      'Click the ghost icon in the sidebar to enable.',
                      'Opens a new tab in a fully isolated, memory-only session.',
                      'Traffic and DNS go through the bundled Tor network — no VPN account needed. Tor takes about 15–25 s to start; pages wait until it is ready, and nothing is sent before then.',
                      'Canvas, WebGL, Audio fingerprints are spoofed. WebRTC is blocked. UA rotates every 5 min.',
                      'Cookies, history and cache live in memory only and are gone when the Ghost tab closes.',
                    ],
                  },
                  {
                    icon: '⚡', title: 'Chakra Shield',
                    lines: [
                      'Click the spinning-wheel icon below Ghost Mode.',
                      'One tap enables: Free VPN + Anti-Fingerprint + WebRTC Block + Cookie Guard + Ad Blocker + Auto-Clean.',
                      'Tap again to disable all six features at once.',
                      'Use this for everyday private browsing without Tor overhead.',
                    ],
                  },
                  {
                    icon: '🛡️', title: 'Free VPN',
                    lines: [
                      'Open Security panel → Free VPN → choose a country → Connect.',
                      'Routes all non-Ghost traffic through a free SOCKS5 server, hiding your real IP.',
                      'DNS is resolved remotely through the proxy, so your ISP cannot see which sites you visit.',
                      'Note: free proxy servers may be slower than paid VPNs. Reconnect to switch servers.',
                    ],
                  },
                  {
                    icon: '🎭', title: 'Anti-Fingerprint',
                    lines: [
                      'Enable via Security panel or Chakra Shield.',
                      'Adds invisible noise to Canvas and AudioContext to defeat fingerprint trackers.',
                      'Spoofs: WebGL GPU info, screen resolution (1920×1080), hardware concurrency (8), device memory (8 GB), platform (Win32), and languages (en-US). Ghost tabs also report UTC as the time zone.',
                      'Removes Battery API and Network Info API — both common leak vectors.',
                      'Takes effect on new tabs and after page reload.',
                    ],
                  },
                  {
                    icon: '🔇', title: 'Block WebRTC Leaks',
                    lines: [
                      'Enable via Security panel or Chakra Shield.',
                      'Removes RTCPeerConnection from all pages so your real IP cannot be discovered via STUN.',
                      'Chromium-level flag also blocks non-proxied UDP to prevent bypass.',
                      'Note: disables in-browser voice/video calls (Google Meet, Jitsi). Disable temporarily if needed.',
                    ],
                  },
                  {
                    icon: '🧩', title: 'Chrome Extensions',
                    lines: [
                      'Go to Settings → Extensions panel, or visit the Chrome Web Store (chromewebstore.google.com).',
                      'On any extension detail page, an "⚡ Install in Dhurta" button appears in the bottom-right corner.',
                      'Click it — the CRX is downloaded from Google\'s servers and installed automatically.',
                      'You can also drag-and-drop a .crx file onto the Extensions panel.',
                    ],
                  },
                  {
                    icon: '⠿', title: 'Apps Grid',
                    lines: [
                      'Click the 9-dot icon in the tab bar (top-right) or the 9-dot icon in the sidebar.',
                      'Shows your pinned productivity apps — YouTube, Google, Gmail, Drive, Docs, AI Studio by default.',
                      'Click any app to navigate to it in the current tab.',
                      'Add custom apps via the + slot; hover non-default apps to edit or remove them.',
                    ],
                  },
                  {
                    icon: '🧹', title: 'Auto-Clean Memory',
                    lines: [
                      'Enable via Security panel or Chakra Shield.',
                      'When you close a tab, all cookies, cache, session tokens, and IndexedDB from that tab are instantly wiped.',
                      'Useful to prevent sites from tracking sessions across browser restarts.',
                    ],
                  },
                  {
                    icon: '📋', title: 'Copy / Print Unlock',
                    lines: [
                      'Automatically active on every page.',
                      'Removes JS-based right-click blocks, text-selection blocks, and copy/paste restrictions.',
                      'Does NOT bypass DRM or Widevine-protected content — only annoyance JS used by news/blogs.',
                    ],
                  },
                  {
                    icon: '🍿', title: 'Video pop-up player',
                    lines: [
                      'Move the pointer over any video: a small icon appears at its top. Click it, or press Alt+P, to float the video above every app.',
                      'The pop-up has play/pause, 10-second skip, a seek bar, volume, speed, and a transparency slider. Space, arrow keys and M work too.',
                      'The pin button keeps it on top of all windows. Unpin it to let other windows cover it. Dhurta remembers your choice.',
                      'Embedded (iframe) and copy-protected videos open in the simpler system pop-up instead.',
                    ],
                  },
                ].map(({ icon, title, lines }) => (
                  <details key={title} className="group rounded-lg bg-surface-2">
                    <summary className="flex cursor-pointer list-none select-none items-center gap-2.5 rounded-lg px-3 py-2 text-[12px] text-text transition-colors hover:bg-surface-3">
                      <span className="text-sm shrink-0">{icon}</span>
                      <span className="flex-1">{title}</span>
                      <span className="text-muted text-[10px] group-open:rotate-90 transition-transform">▶</span>
                    </summary>
                    <div className="flex flex-col gap-1 px-3 pb-3 pt-1">
                      {lines.map((l, i) => (
                        <p key={i} className="flex gap-2 text-[11px] leading-[16px] text-muted">
                          <span className="shrink-0 text-accent">·</span>{l}
                        </p>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            </SettingGroup>

            <SettingGroup title="Publisher & Contact">
              <div className="rounded-[10px] bg-surface-2 p-4 space-y-1">
                {[
                  ['Publisher', 'Dhurta'],
                  ['Address',   'Main Road, Ranchi, Jharkhand, India'],
                  ['Contact',   'contact@dhurta.org'],
                ].map(([k, v]) => (
                  <div key={k} className="flex gap-4">
                    <span className="w-20 shrink-0 text-[11px] text-muted">{k}</span>
                    <span className="text-[11px] text-text">{v}</span>
                  </div>
                ))}
                <p className={`mt-2 border-t border-border pt-2 ${NOTE}`}>
                  Dhurta is provided "as is" for general-purpose private browsing. Privacy features
                  (Ghost Mode, fingerprint spoofing, ad/tracker blocking) reduce identifiability but
                  do not guarantee anonymity against a determined adversary, and do not authorize
                  any unlawful use, including bypassing DRM or accessing services in violation of
                  their terms. You remain responsible for complying with applicable local laws.
                </p>
              </div>
            </SettingGroup>
          </>
        )}
      </>
  )

  if (isPage) {
    return (
      <PageCtx.Provider value>
        <div className="flex h-full w-full bg-obsidian text-text">
          <aside aria-label="Settings sections" className="flex w-[240px] shrink-0 flex-col gap-1 border-r-[0.5px] border-border bg-surface px-3 py-5">
            <div className="mb-3 flex items-center gap-2.5 px-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-secondary-tint text-secondary">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden>
                  <circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v1.8M8 12.7v1.8M14.5 8h-1.8M3.3 8H1.5M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3M12.6 12.6l-1.3-1.3M4.7 4.7 3.4 3.4" />
                </svg>
              </span>
              <h1 className="font-display text-[18px] font-semibold">Settings</h1>
            </div>
            <label className="mb-2 flex h-9 items-center gap-2 rounded-lg border-[0.5px] border-border bg-obsidian px-2.5 focus-within:border-accent">
              <span aria-hidden className="text-[13px] text-muted">⌕</span>
              <input
                value={navSearch}
                onChange={e => setNavSearch(e.target.value)}
                placeholder="Search settings"
                aria-label="Search settings"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
              />
            </label>
            <nav className="flex flex-col gap-0.5">{navList}</nav>
            <p className="mt-auto px-3 font-mono text-[11px] text-muted">Dhurta v{__APP_VERSION__}</p>
          </aside>
          <main ref={scrollRef as React.RefObject<HTMLElement>} className="min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-8 py-8">{content}</div>
          </main>
        </div>
      </PageCtx.Provider>
    )
  }

  return (
    <Panel>
      <PanelHeader title="Settings" />
      <PanelSearch value={navSearch} onChange={setNavSearch} placeholder="Search settings…" />
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="flex w-[132px] shrink-0 flex-col gap-1.5 overflow-y-auto bg-obsidian px-2 pt-3">
          {navList}
          <p className="mt-auto pb-3 pl-2.5 font-mono text-[10px] text-muted">v{__APP_VERSION__}</p>
        </nav>
        <div ref={scrollRef} className="flex min-w-0 flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden pb-6">{content}</div>
      </div>
    </Panel>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────
function PageTitle({ children }: { children: React.ReactNode }) {
  const isPage = useContext(PageCtx)
  return isPage
    ? <h2 className="font-display text-[24px] font-semibold leading-8 text-text">{children}</h2>
    : <h2 className="flex h-10 shrink-0 items-center px-3 text-[12px] text-text">{children}</h2>
}

function SettingGroup({ title, children }: { title: string; children: React.ReactNode }) {
  const isPage = useContext(PageCtx)
  if (isPage) {
    return (
      <section className="flex flex-col gap-2">
        <h3 className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{title}</h3>
        <div className="flex flex-col gap-2 rounded-xl border-[0.5px] border-border bg-surface px-4 py-3">{children}</div>
      </section>
    )
  }
  return (
    <section className="flex flex-col">
      <h3 className="flex h-10 items-center px-3 text-[12px] uppercase text-text">{title}</h3>
      <div className="flex flex-col gap-2 px-3 pb-2">{children}</div>
    </section>
  )
}

function SettingRow({ label, desc, children }: { label: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-[12px] leading-[18px] text-text">{label}</p>
        {desc && <p className="text-[11px] leading-[16px] text-muted">{desc}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function RangeRow({ label, desc, min, max, step, value, format, onChange }: {
  label: string; desc: string; min: number; max: number; step: number; value: number
  format: (v: number) => string; onChange: (v: number) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex min-w-[160px] flex-1 flex-col gap-0.5">
        <p className="text-[12px] leading-[18px] text-text">{label}</p>
        {desc && <p className="text-[11px] leading-[16px] text-muted">{desc}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <input
          type="range" min={min} max={max} step={step} value={draft}
          aria-label={label}
          onChange={e => setDraft(Number(e.target.value))}
          onPointerUp={() => draft !== value && onChange(draft)}
          onKeyUp={() => draft !== value && onChange(draft)}
          onBlur={() => draft !== value && onChange(draft)}
          className="h-1 w-36 cursor-pointer accent-accent"
        />
        <span className="w-12 text-right font-mono text-[11px] text-muted">{format(draft)}</span>
      </div>
    </div>
  )
}

/** Which tools appear on the sidebar rail (same data as its right-click menu). */
function SidebarItemsEditor() {
  const [hidden, setHidden] = useSidebarHidden()
  return (
    <div className="flex flex-col gap-3">
      <SidebarLinksEditor />
      {SIDEBAR_GROUPS.map(g => {
        const items = SIDEBAR_ITEMS.filter(i => i.group === g.id)
        return (
          <div key={g.id} className="flex flex-col gap-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">{g.label}</p>
            <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
              {items.map(it => (
                <div key={it.id} className="flex h-9 items-center gap-3">
                  <p className={`min-w-0 flex-1 truncate text-[12px] ${hidden.includes(it.id) ? 'text-muted' : 'text-text'}`}>{it.label}</p>
                  <Toggle
                    value={it.locked || !hidden.includes(it.id)}
                    disabled={it.locked}
                    onChange={v => setHidden(v ? hidden.filter(x => x !== it.id) : [...hidden, it.id])}
                  />
                </div>
              ))}
            </div>
          </div>
        )
      })}
      <div>
        <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => setHidden(SIDEBAR_DEFAULT_HIDDEN)}>Reset sidebar</Btn>
      </div>
    </div>
  )
}

/** Order, visibility and alignment of the New Tab widgets (same data as the page's Customize mode). */
function NtpLayoutEditor() {
  const [layout, setLayout] = useState<WidgetConfig[]>(() => parseLayout(null))
  useEffect(() => {
    if (!isElectron) return
    const load = () => api().getSetting('homeLayout').then(raw => setLayout(parseLayout(raw))).catch(() => {})
    load()
    const onChange = (e: Event) => { if ((e as CustomEvent<{ key: string }>).detail?.key === 'homeLayout') load() }
    window.addEventListener('dhurta:settingChanged', onChange)
    return () => window.removeEventListener('dhurta:settingChanged', onChange)
  }, [])
  const save = (next: WidgetConfig[]) => { setLayout(next); saveAndNotify('homeLayout', JSON.stringify(next)) }
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= layout.length) return
    const next = [...layout]; [next[i], next[j]] = [next[j], next[i]]; save(next)
  }
  return (
    <div className="flex flex-col divide-y-[0.5px] divide-border">
      {layout.map((w, i) => (
        <div key={w.id} className="flex min-h-10 items-center gap-2 py-1">
          <div className="flex flex-col">
            <button type="button" aria-label={`Move ${WIDGET_LABELS[w.id]} up`} disabled={i === 0} onClick={() => move(i, -1)}
              className="h-4 w-5 text-[9px] text-muted hover:text-accent disabled:opacity-25">▲</button>
            <button type="button" aria-label={`Move ${WIDGET_LABELS[w.id]} down`} disabled={i === layout.length - 1} onClick={() => move(i, 1)}
              className="h-4 w-5 text-[9px] text-muted hover:text-accent disabled:opacity-25">▼</button>
          </div>
          <p className={`min-w-0 flex-1 text-[12px] ${w.visible ? 'text-text' : 'text-muted line-through'}`}>{WIDGET_LABELS[w.id]}</p>
          <Segmented<WidgetAlign>
            value={w.align ?? 'center'}
            options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]}
            onChange={a => save(layout.map(x => x.id === w.id ? { ...x, align: a } : x))}
            className="w-[168px]"
          />
          <Toggle value={w.visible} onChange={v => save(layout.map(x => x.id === w.id ? { ...x, visible: v } : x))} />
        </div>
      ))}
    </div>
  )
}

function ValueRow({ label, value, tone = 'muted' }: { label: string; value: string; tone?: 'muted' | 'success' }) {
  return (
    <div className="flex h-10 items-center gap-2">
      <p className="min-w-0 flex-1 text-[12px] text-text">{label}</p>
      <p className={`shrink-0 font-mono text-[11px] ${tone === 'success' ? 'text-success' : 'text-muted'}`}>{value}</p>
    </div>
  )
}

function SuccessNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-success/10 px-3 py-2 text-[12px] text-success ring-[0.5px] ring-success/25" role="status">
      <span aria-hidden>✓</span>{children}
    </div>
  )
}

function Toggle({ value, onChange, disabled }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <KitToggle checked={value} onChange={onChange} label={value ? 'On' : 'Off'} disabled={disabled} />
}

const DOH_PROVIDERS = [
  { value: 'off',        label: 'System DNS (off)',  url: '' },
  { value: 'cloudflare', label: 'Cloudflare 1.1.1.1', url: 'https://cloudflare-dns.com/dns-query' },
  { value: 'google',     label: 'Google 8.8.8.8',     url: 'https://dns.google/dns-query' },
  { value: 'quad9',      label: 'Quad9',              url: 'https://dns.quad9.net/dns-query' },
  { value: 'nextdns',    label: 'NextDNS',            url: 'https://dns.nextdns.io/dns-query' },
]

function DohSetting() {
  const [provider, setProvider] = useState(() => {
    try { return localStorage.getItem('dhurta_doh_provider') ?? 'off' } catch { return 'off' }
  })
  const [saved, setSaved] = useState(false)

  const handleChange = async (val: string) => {
    setProvider(val)
    try { localStorage.setItem('dhurta_doh_provider', val) } catch {}
    const found = DOH_PROVIDERS.find(p => p.value === val)
    if (isElectron) {
      await api().setSetting('doh_provider', val)
      await api().setSetting('doh_url', found?.url ?? '')
    }
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex-1">
        <p className="text-[12px] leading-[18px] text-text">DNS-over-HTTPS</p>
        <p className={`mt-0.5 ${NOTE}`}>Encrypts the lookup of site addresses, so your internet provider can’t read it. If the DNS provider can’t be reached, sites won’t open until you pick another or turn this off.</p>
        {saved && <p className="mt-1 text-[11px] text-success">✓ Applied</p>}
      </div>
      <select
        value={provider}
        onChange={e => handleChange(e.target.value)}
        className={`h-8 shrink-0 cursor-pointer ${FIELD}`}
      >
        {DOH_PROVIDERS.map(p => (
          <option key={p.value} value={p.value}>{p.label}</option>
        ))}
      </select>
    </div>
  )
}

function ChangePinForm({ onChanged }: { onChanged: () => void }) {
  const [oldPin,  setOldPin]  = useState('')
  const [newPin,  setNewPin]  = useState('')
  const [newPin2, setNewPin2] = useState('')
  const [err,     setErr]     = useState('')
  const [ok,      setOk]      = useState(false)

  const handleChange = async () => {
    setErr('')
    if (!oldPin.trim()) { setErr('Enter your current PIN.'); return }
    if (newPin.length < 4) { setErr('New PIN must be at least 4 characters.'); return }
    if (newPin !== newPin2) { setErr('New PINs do not match.'); return }
    const r = await api().appLockChangePin(oldPin, newPin)
    if (r.ok) {
      setOk(true)
      setOldPin(''); setNewPin(''); setNewPin2('')
      onChanged()
    } else {
      setErr('Incorrect current PIN.')
    }
  }

  if (ok) return (
    <SuccessNote>PIN changed.</SuccessNote>
  )

  return (
    <div className="flex flex-col gap-2">
      {(['Current PIN', 'New PIN (min 4)', 'Confirm new PIN'] as const).map((label, i) => (
        <div key={i}>
          <p className="mb-1 text-[11px] text-muted">{label}</p>
          <input
            type="password"
            value={[oldPin, newPin, newPin2][i]}
            onChange={e => {
              const v = e.target.value
              if (i === 0) { setOldPin(v); setErr('') }
              else if (i === 1) { setNewPin(v); setErr('') }
              else { setNewPin2(v); setErr('') }
            }}
            onKeyDown={e => e.key === 'Enter' && i === 2 && handleChange()}
            className={`h-8 w-full font-mono tracking-widest ${FIELD}`}
          />
        </div>
      ))}
      {err && <p className="text-[11px] text-danger" role="alert">{err}</p>}
      <Btn variant="primary" className="w-full" onClick={handleChange}>Change PIN</Btn>
    </div>
  )
}
