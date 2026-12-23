import { useCallback, useEffect, useState } from 'react'
import type { Panel } from '../types'

/**
 * Everything the sidebar rail can show. The rail, its right-click menu,
 * Settings → Appearance → Sidebar and the Ctrl+K command palette all read this
 * list, so an entry added here shows up everywhere.
 */

export type SidebarGroup = 'browse' | 'developer' | 'privacy' | 'system'
export type SidebarAction = 'newTab' | 'apps' | 'ghost' | 'chakra' | 'lock' | 'addSite'

export interface SidebarItemDef {
  id:        string
  label:     string
  group:     SidebarGroup
  panel?:    Exclude<Panel, null>
  url?:      string
  action?:   SidebarAction
  keywords?: string
  shortcut?: string
  /** Off until the user turns it on (keeps the rail calm on first run). */
  defaultHidden?: boolean
  /** Always shown — the user's way back to everything else. */
  locked?:   boolean
}

export const SIDEBAR_GROUPS: { id: SidebarGroup; label: string }[] = [
  { id: 'browse',    label: 'Browse' },
  { id: 'developer', label: 'Developer' },
  { id: 'privacy',   label: 'Privacy' },
  { id: 'system',    label: 'System' },
]

export const SIDEBAR_ITEMS: SidebarItemDef[] = [
  { id: 'newtab',       label: 'New Tab',            group: 'browse',    action: 'newTab', shortcut: 'Ctrl+T' },
  { id: 'bookmarks',    label: 'Bookmarks',          group: 'browse',    url: 'dhurta://bookmarks', shortcut: 'Ctrl+B', keywords: 'favourites saved' },
  { id: 'history',      label: 'History',            group: 'browse',    url: 'dhurta://history',   shortcut: 'Ctrl+H', keywords: 'visited' },
  { id: 'downloads',    label: 'Downloads',          group: 'browse',    url: 'dhurta://downloads', shortcut: 'Ctrl+J', keywords: 'files' },
  { id: 'media',        label: 'Media Downloader',   group: 'browse',    panel: 'media', keywords: 'video audio youtube save mp3 mp4 yt-dlp' },
  { id: 'apps',         label: 'Dhurta Apps',        group: 'browse',    action: 'apps', keywords: 'connect tools drawer launcher' },
  { id: 'addsite',      label: 'Add Site Button',    group: 'browse',    action: 'addSite', keywords: 'link shortcut pin custom' },

  { id: 'interceptor',  label: 'API Interceptor',    group: 'developer', panel: 'interceptor', keywords: 'requests mock rewrite' },
  { id: 'network',      label: 'Network Monitor',    group: 'developer', panel: 'network', keywords: 'traffic waterfall requests' },
  { id: 'sandbox',      label: 'Code Sandbox',       group: 'developer', panel: 'sandbox', keywords: 'javascript console run' },
  { id: 'animation',    label: 'Animations',         group: 'developer', panel: 'animation', keywords: 'css keyframes', defaultHidden: true },
  { id: 'proxy',        label: 'Proxy Matrix',       group: 'developer', panel: 'proxy', keywords: 'routing per domain', defaultHidden: true },
  { id: 'containers',   label: 'Storage Containers', group: 'developer', panel: 'containers', keywords: 'isolation cookies', defaultHidden: true },
  { id: 'profiles',     label: 'Profiles',           group: 'developer', panel: 'profiles', keywords: 'sessions accounts switch user window', defaultHidden: true },
  { id: 'ai',           label: 'AI Assistant',       group: 'developer', panel: 'ai', shortcut: 'Ctrl+Shift+A', keywords: 'chat summarize' },

  { id: 'ghost',        label: 'Ghost Mode',         group: 'privacy',   action: 'ghost', keywords: 'tor private incognito' },
  { id: 'chakra',       label: 'Chakra Shield',      group: 'privacy',   action: 'chakra', keywords: 'protection all privacy' },
  { id: 'omni',         label: 'Dhurta Omni',        group: 'privacy',   url: 'dhurta://omni', keywords: 'privacy dashboard trackers map' },
  { id: 'data',         label: 'My Data Hub',        group: 'privacy',   panel: 'data', keywords: 'stored data cookies export', defaultHidden: true },
  { id: 'transparency', label: 'Transparency',       group: 'privacy',   panel: 'transparency', keywords: 'log what dhurta stores', defaultHidden: true },
  { id: 'connect',      label: 'Browser Connect',    group: 'privacy',   panel: 'connect', keywords: 'sync devices' },
  { id: 'lock',         label: 'Browser Lock',       group: 'privacy',   action: 'lock', keywords: 'pin password' },

  { id: 'settings',     label: 'Settings',           group: 'system',    url: 'dhurta://settings', locked: true, keywords: 'preferences options' },
]

const KEY = 'sidebarHidden'
const DEFAULT_HIDDEN = SIDEBAR_ITEMS.filter(i => i.defaultHidden).map(i => i.id)

function parseHidden(raw: string | null | undefined): string[] {
  if (!raw) return DEFAULT_HIDDEN
  try {
    const arr = JSON.parse(raw)
    if (Array.isArray(arr)) return arr.filter((x): x is string => typeof x === 'string' && SIDEBAR_ITEMS.some(i => i.id === x && !i.locked))
  } catch { /* ignore */ }
  return DEFAULT_HIDDEN
}

const hasApi = () => typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

/** Hidden sidebar item ids, persisted and kept in sync across the app. */
export function useSidebarHidden(): [string[], (next: string[]) => void] {
  const [hidden, setHidden] = useState<string[]>(DEFAULT_HIDDEN)
  useEffect(() => {
    if (hasApi()) window.dhurta.getSetting(KEY).then(raw => setHidden(parseHidden(raw))).catch(() => {})
    const onChange = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail ?? {}
      if (key === KEY) setHidden(parseHidden(value))
    }
    window.addEventListener('dhurta:settingChanged', onChange)
    return () => window.removeEventListener('dhurta:settingChanged', onChange)
  }, [])
  const save = useCallback((next: string[]) => {
    const clean = parseHidden(JSON.stringify(next))
    const json = JSON.stringify(clean)
    setHidden(clean)
    if (hasApi()) window.dhurta.setSetting(KEY, json)
    window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: KEY, value: json } }))
  }, [])
  return [hidden, save]
}

export const SIDEBAR_DEFAULT_HIDDEN = DEFAULT_HIDDEN
