// Browsing history. Addresses, titles and icons are encrypted in the database
// (vault.ts), so SQL can't search them: a readable copy is kept in memory instead.
import { getDb } from './db'
import { decrypt, encrypt } from './vault'

interface Row { id: number; url: string; title: string | null; favicon: string | null; visited_at: number }
type Entry = Pick<Row, 'id' | 'visited_at'> & { url: string; title: string }

let cache: Entry[] | null = null // newest first
/** Call after rows were removed behind this module's back. */
export function forgetHistoryCache(): void { cache = null }

function entries(): Entry[] {
  if (cache) return cache
  const list: Entry[] = []
  for (const r of getDb().prepare('SELECT id, url, title, visited_at FROM history ORDER BY visited_at DESC, id DESC').iterate() as Iterable<Row>) {
    const url = decrypt(r.url)
    if (url !== null) list.push({ id: r.id, url, title: decrypt(r.title) ?? '', visited_at: r.visited_at })
  }
  return (cache = list)
}

export function addHistory(url: string, title: string, favicon: string): void {
  const at = Math.floor(Date.now() / 1000)
  const { lastInsertRowid } = getDb().prepare('INSERT INTO history (url, title, favicon, visited_at) VALUES (?, ?, ?, ?)')
    .run(encrypt(url), encrypt(title ?? ''), favicon ? encrypt(favicon) : '', at)
  cache?.unshift({ id: Number(lastInsertRowid), url, title: title ?? '', visited_at: at })
}

export function getHistory(query?: string, limit = 200): (Entry & { favicon: string })[] {
  const q = query?.toLowerCase()
  const max = Math.max(0, Math.floor(Number(limit)) || 0)
  const found: Entry[] = []
  for (const e of entries()) {
    if (found.length >= max) break
    if (!q || e.url.toLowerCase().includes(q) || e.title.toLowerCase().includes(q)) found.push(e)
  }
  const icon = getDb().prepare('SELECT favicon FROM history WHERE id = ?').pluck()
  return found.map(e => ({ ...e, favicon: decrypt(icon.get(e.id) as string | null) ?? '' }))
}

export function deleteHistory(id: number): void {
  getDb().prepare('DELETE FROM history WHERE id = ?').run(id)
  if (cache) cache = cache.filter(e => e.id !== id)
}

export function deleteHistoryOf(domain: string): void {
  const d = domain.toLowerCase(), gone = entries().filter(e => e.url.toLowerCase().includes(d))
  const del = getDb().prepare('DELETE FROM history WHERE id = ?')
  getDb().transaction(() => { for (const e of gone) del.run(e.id) })()
  cache = null
}
