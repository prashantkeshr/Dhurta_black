// How much data the browser downloads, per day and per site. Kept on this
// device only. Ghost tabs count towards "this session" and are never saved.
//
// Most responses state their size. For the rest (compressed or streamed), the
// page's own resource timings fill it in; what neither knows is counted as
// "unsized" so the total can honestly be called approximate.
import { getDb } from './db'
import { siteOf } from './net/requestPolicy'
import { decrypt, encryptStable } from './vault'

const KEEP_DAYS = 90
type Row = { bytes: number; requests: number }

const buffer = new Map<string, Row>()                 // "day\nsite"
const unsized = new Map<string, { site: string; ghost: boolean; at: number; n: number }>() // "wc url"
const now = { bytes: 0, ghostBytes: 0, unsized: 0, since: Date.now() }
let flushTimer: ReturnType<typeof setTimeout> | null = null
let enabledCache: { on: boolean; at: number } | null = null

const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function enabled(): boolean {
  if (enabledCache && Date.now() - enabledCache.at < 2000) return enabledCache.on
  let on = true
  try { on = (getDb().prepare("SELECT value FROM settings WHERE key = 'dataUsage'").get() as { value: string } | undefined)?.value !== 'false' } catch (_) {}
  enabledCache = { on, at: Date.now() }
  return on
}

function add(site: string, ghost: boolean, bytes: number, requests: number): void {
  now.bytes += bytes
  if (ghost) { now.ghostBytes += bytes; return }
  const key = `${dayOf(new Date())}\n${site || 'Other'}`
  const row = buffer.get(key) ?? { bytes: 0, requests: 0 }
  row.bytes += bytes; row.requests += requests
  buffer.set(key, row)
  if (!flushTimer) flushTimer = setTimeout(flushUsage, 10_000)
}

export function flushUsage(): void {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  if (!buffer.size) return
  try {
    const db = getDb()
    const up = db.prepare(`INSERT INTO data_usage (day, site, bytes, requests) VALUES (?, ?, ?, ?)
      ON CONFLICT(day, site) DO UPDATE SET bytes = bytes + excluded.bytes, requests = requests + excluded.requests`)
    db.transaction(() => { for (const [k, r] of buffer) { const [day, site] = k.split('\n'); up.run(day, encryptStable(site), Math.round(r.bytes), r.requests) } })()
    buffer.clear()
  } catch (e) { console.error('[DataUsage] save failed:', e) }
}

export interface CompletedRequest { url: string; method: string; statusCode: number; fromCache: boolean; size?: number; page: string; wcId?: number; ghost: boolean }

export function recordCompleted(r: CompletedRequest): void {
  if (r.fromCache || r.method === 'HEAD' || r.statusCode === 304 || r.statusCode === 204 || !enabled()) return
  const site = siteOf(r.page) || siteOf(r.url)
  if (r.size !== undefined) { add(site, r.ghost, r.size, 1); return }
  add(site, r.ghost, 0, 1)
  now.unsized++
  const key = `${r.wcId} ${r.url}`, hit = unsized.get(key)
  if (hit) hit.n++
  else unsized.set(key, { site, ghost: r.ghost, at: Date.now(), n: 1 })
  if (unsized.size > 1500) unsized.delete(unsized.keys().next().value as string)
}

/** Sizes the page's resource timings know for responses that stated none. */
export function recordTimings(wcId: number, sizes: unknown): void {
  if (!Array.isArray(sizes)) return
  for (const it of sizes.slice(0, 500)) {
    const [url, bytes] = Array.isArray(it) ? it : []
    if (typeof url !== 'string' || typeof bytes !== 'number' || !(bytes > 0) || bytes > 4e9) continue
    const key = `${wcId} ${url}`, hit = unsized.get(key)
    if (!hit) continue
    if (--hit.n <= 0) unsized.delete(key)
    now.unsized = Math.max(0, now.unsized - 1)
    add(hit.site, hit.ghost, bytes, 0)
  }
}

export function getUsage(days: unknown) {
  flushUsage()
  const n = Math.min(KEEP_DAYS, Math.max(1, Math.round(Number(days)) || 7))
  const list: string[] = []
  for (let i = n - 1; i >= 0; i--) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); list.push(dayOf(d)) }
  const db = getDb()
  const byDay = new Map((db.prepare('SELECT day, SUM(bytes) AS bytes, SUM(requests) AS requests FROM data_usage WHERE day >= ? GROUP BY day').all(list[0]) as (Row & { day: string })[]).map(r => [r.day, r]))
  const sites = (db.prepare('SELECT site, SUM(bytes) AS bytes, SUM(requests) AS requests FROM data_usage WHERE day >= ? GROUP BY site HAVING SUM(bytes) > 0 ORDER BY 2 DESC LIMIT 8').all(list[0]) as (Row & { site: string })[]).map(r => ({ ...r, site: decrypt(r.site) ?? 'Unknown' }))
  const daily = list.map(day => ({ day, bytes: byDay.get(day)?.bytes ?? 0, requests: byDay.get(day)?.requests ?? 0 }))
  return {
    enabled: enabled(), daily, sites,
    total: daily.reduce((s, d) => s + d.bytes, 0), today: daily[daily.length - 1].bytes,
    session: { bytes: now.bytes, ghostBytes: now.ghostBytes, unsized: now.unsized, since: now.since },
  }
}

export function clearUsage(): void {
  buffer.clear(); unsized.clear()
  now.bytes = 0; now.ghostBytes = 0; now.unsized = 0; now.since = Date.now()
  getDb().prepare('DELETE FROM data_usage').run()
}

export function pruneUsage(): void {
  const d = new Date(); d.setDate(d.getDate() - KEEP_DAYS)
  try { getDb().prepare('DELETE FROM data_usage WHERE day < ?').run(dayOf(d)) } catch (_) {}
}
