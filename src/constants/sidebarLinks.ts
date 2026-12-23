import { useCallback, useEffect, useState } from 'react'

/** A site the user put on the sidebar. */
export interface SidebarLink { id: string; url: string; name: string; icon?: string }

const KEY = 'sidebarLinks'
export const MAX_SIDEBAR_LINKS = 30
/** Set before opening Settings to land in the “add a site” form. */
export const ADD_LINK_KEY = 'dhurta.addSidebarLink'

/** "github.com" → "https://github.com/"; null when it isn't a web address. */
export function toWebUrl(typed: string): string | null {
  const t = typed.trim()
  if (!t || /\s/.test(t)) return null
  const local = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[\da-f:]+\])([:/]|$)/i.test(t)
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(t) ? t : `${local ? 'http' : 'https'}://${t}`)
    if (!/^https?:$/.test(u.protocol)) return null
    return u.hostname.includes('.') || u.hostname === 'localhost' || u.hostname.startsWith('[') ? u.href : null
  } catch { return null }
}

export const siteName = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

function parse(raw: string | null | undefined): SidebarLink[] {
  try {
    const list = JSON.parse(raw || '[]')
    if (!Array.isArray(list)) return []
    return list.flatMap((l): SidebarLink[] => {
      const url = typeof l?.url === 'string' ? toWebUrl(l.url) : null
      if (!url || typeof l.id !== 'string') return []
      const icon = typeof l.icon === 'string' && /^(https:|data:image\/)/.test(l.icon) && l.icon.length < 20_000 ? l.icon : undefined
      return [{ id: l.id, url, name: String(l.name || '').slice(0, 60) || siteName(url), icon }]
    }).slice(0, MAX_SIDEBAR_LINKS)
  } catch { return [] }
}

/** The user's sidebar links, saved and kept in sync across the app. */
export function useSidebarLinks() {
  const [links, setLinks] = useState<SidebarLink[]>([])
  useEffect(() => {
    if (window.dhurta) window.dhurta.getSetting(KEY).then(raw => setLinks(parse(raw))).catch(() => {})
    const onChange = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail ?? {}
      if (key === KEY) setLinks(parse(value))
    }
    window.addEventListener('dhurta:settingChanged', onChange)
    return () => window.removeEventListener('dhurta:settingChanged', onChange)
  }, [])

  const save = useCallback((next: SidebarLink[]) => {
    const value = JSON.stringify(parse(JSON.stringify(next)))
    window.dhurta?.setSetting(KEY, value)
    window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: KEY, value } }))
  }, [])

  const has = (url: string) => links.some(l => l.url === url)
  const add = (url: string, name: string, icon?: string) => {
    if (!has(url) && links.length < MAX_SIDEBAR_LINKS) save([...links, { id: crypto.randomUUID(), url, name, icon }])
  }
  const remove = (id: string) => save(links.filter(l => l.id !== id))
  const update = (id: string, patch: Partial<SidebarLink>) => save(links.map(l => l.id === id ? { ...l, ...patch } : l))
  const move = (id: string, by: number) => {
    const from = links.findIndex(l => l.id === id), to = from + by
    if (from < 0 || to < 0 || to >= links.length) return
    const next = [...links]
    next.splice(to, 0, ...next.splice(from, 1))
    save(next)
  }
  return { links, has, add, remove, update, move }
}
