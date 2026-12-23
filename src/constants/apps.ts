// The Apps drawer. To add an app, add one line: it shows up in its section, in
// this order. Icons are files in public/apps, so opening the drawer never tells
// another company which sites you use. Without an icon it shows its first letter.

export interface AppItem {
  id: string
  name: string
  /** https://, or dhurta:// (a page of this browser). */
  url: string
  icon?: string
  section: string
}

export const APPS: AppItem[] = [
  { id: 'sync',        name: 'Sync',        url: 'https://sync.dhurta.com/',        icon: './apps/sync.png',        section: 'Dhurta apps' },
  { id: 'omni',        name: 'Omni',        url: 'dhurta://omni',                   icon: './apps/omni.svg',        section: 'Dhurta apps' },
  { id: 'search',      name: 'Search',      url: 'https://search.dhurta.com/',      icon: './apps/search.png',      section: 'Dhurta apps' },
  { id: 'suite',       name: 'Suite',       url: 'https://suite.dhurta.org/',       icon: './apps/suite.png',       section: 'Dhurta apps' },
  { id: 'senses',      name: 'Senses',      url: 'https://senses.dhurta.org/',      icon: './apps/senses.png',      section: 'Dhurta apps' },
  { id: 'kernal',      name: 'Kernal',      url: 'https://kernal.dhurta.org/',      icon: './apps/kernal.png',      section: 'Dhurta apps' },
  { id: 'veda',        name: 'Veda',        url: 'https://veda.dhurta.org/',        icon: './apps/veda.png',        section: 'Dhurta apps' },
  { id: 'ganit',       name: 'Ganit',       url: 'https://ganit.dhurta.com/',       icon: './apps/ganit.png',       section: 'Dhurta apps' },
  { id: 'voltara',     name: 'Voltara',     url: 'https://voltara.dhurta.com/',     icon: './apps/voltara.svg',     section: 'Dhurta apps' },
  { id: 'telepathy',   name: 'Telepathy',   url: 'https://telepathy.dhurta.com/',   icon: './apps/telepathy.svg',   section: 'Dhurta apps' },
  { id: 'personality', name: 'Personality', url: 'https://personality.dhurta.org/', icon: './apps/personality.png', section: 'Dhurta apps' },

  { id: 'youtube',  name: 'YouTube',   url: 'https://www.youtube.com/',      icon: './apps/youtube.png',  section: 'More' },
  { id: 'google',   name: 'Google',    url: 'https://www.google.com/',       icon: './apps/google.svg',   section: 'More' },
  { id: 'gmail',    name: 'Gmail',     url: 'https://mail.google.com/',      icon: './apps/gmail.png',    section: 'More' },
  { id: 'docs',     name: 'Docs',      url: 'https://docs.google.com/',      icon: './apps/docs.png',     section: 'More' },
  { id: 'drive',    name: 'Drive',     url: 'https://drive.google.com/',     icon: './apps/drive.png',    section: 'More' },
  { id: 'aistudio', name: 'AI Studio', url: 'https://aistudio.google.com/',  icon: './apps/aistudio.svg', section: 'More' },
]

const host = (url: string) => { try { return new URL(url).hostname } catch { return '' } }

const home = (url: string) => { try { const u = new URL(url); return u.pathname === '/' && !u.search ? u.hostname.replace(/^www\./, '') : '' } catch { return '' } }

/** The bundled icon for an address we ship one for. Matches whole sites, not pages of Google. */
export function bundledIcon(url: string): string | undefined {
  const h = url.startsWith('http') ? host(url) : ''
  const at = home(url)
  return APPS.find(a => a.url === url || (at && at === home(a.url)) || (h && h.includes('dhurta.') && h === host(a.url)))?.icon
}
