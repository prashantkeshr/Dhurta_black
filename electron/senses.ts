/**
 * Senses backgrounds — free photos and clips from senses.dhurta.org for the
 * New Tab page.
 *
 * Fetching happens here (main process) rather than in the renderer so that:
 *   - only a fixed set of JSON paths can ever be requested,
 *   - responses are cached in memory and on disk (works offline, saves data),
 *   - every media URL is checked against the CDN host before the page sees it.
 */
import { app, ipcMain, net } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

const API_BASE      = 'https://senses.dhurta.org/data/pb'
const SITE_BASE     = 'https://senses.dhurta.org'
const MEDIA_HOST    = 'cdn.pixabay.com'
const TTL_MS        = 6 * 60 * 60 * 1000
const IMAGE_CHUNKS  = 50
const VIDEO_CHUNKS  = 50
const MAX_BODY      = 8 * 1024 * 1024

export type SensesKind = 'image' | 'video'

export interface SensesItem {
  id:       string
  kind:     SensesKind
  title:    string
  thumb:    string
  /** Full-size image, or the stream (medium) mp4 for videos */
  src:      string
  /** Higher-quality mp4 for videos (large); same as src for images */
  hiSrc:    string
  width:    number
  height:   number
  duration?: number
  author?:  string
  creditUrl: string
}

export interface SensesQuery {
  kind:  SensesKind
  tag?:  string
  page?: number
}

export interface SensesResult {
  items:    SensesItem[]
  page:     number
  stale?:   boolean
  error?:   string
}

// ── Validation ───────────────────────────────────────────────────────────────

const TAG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/

export function normaliseTag(tag: unknown): string | null {
  if (typeof tag !== 'string') return null
  const slug = tag.trim().toLowerCase().replace(/\s+/g, '-')
  if (!slug) return null
  return TAG_RE.test(slug) ? slug : null
}

export function apiPath(q: SensesQuery): string {
  const tag = normaliseTag(q.tag)
  const chunks = q.kind === 'video' ? VIDEO_CHUNKS : IMAGE_CHUNKS
  const page = Math.abs(Math.floor(Number(q.page) || 0)) % chunks
  const root = q.kind === 'video' ? '/videos' : ''
  return tag ? `${root}/tags/${tag}.json` : `${root}/chunks/${page}.json`
}

function safeMediaUrl(u: unknown): string | null {
  if (typeof u !== 'string') return null
  try {
    const url = new URL(u)
    if (url.protocol !== 'https:' || url.hostname !== MEDIA_HOST) return null
    return url.toString()
  } catch { return null }
}

function cleanTitle(t: unknown): string {
  if (typeof t !== 'string') return ''
  // Titles end in " — Free Photo"; some feeds carry the dash double-encoded.
  return t.replace(/\s*(?:—|â€”|â€”).*$/, '').trim().slice(0, 120)
}

function creditFor(creator: unknown): string {
  const m = typeof creator === 'string' ? creator.match(/(\d+)$/) : null
  return m ? `${SITE_BASE}/creator/pb-creator-${m[1]}/` : `${SITE_BASE}/`
}

/** Turns one raw feed entry into a SensesItem, or null when unsuitable as a backdrop. */
export function normaliseItem(raw: any, kind: SensesKind): SensesItem | null {
  if (!raw || typeof raw !== 'object') return null
  const d = (raw.data && typeof raw.data === 'object') ? raw.data : raw
  const id = typeof raw.id === 'string' ? raw.id.slice(0, 64) : ''
  if (!id) return null

  if (kind === 'image') {
    if (raw.type && raw.type !== 'photo') return null
    if (raw.orientation && raw.orientation !== 'landscape') return null
    const src   = safeMediaUrl(d.fullUrl ?? raw.fullUrl)
    const thumb = safeMediaUrl(d.previewUrl ?? raw.previewUrl) ?? safeMediaUrl(raw.thumbnail)
    if (!src || !thumb) return null
    const width  = Number(d.width  ?? raw.thumbnailWidth)  || 0
    const height = Number(d.height ?? raw.thumbnailHeight) || 0
    return {
      id, kind, title: cleanTitle(raw.title), thumb, src, hiSrc: src, width, height,
      author: typeof raw.creatorName === 'string' ? raw.creatorName.slice(0, 60) : undefined,
      creditUrl: creditFor(raw.creator),
    }
  }

  if (raw.videoType && raw.videoType !== 'film') return null
  const src   = safeMediaUrl(d.streamUrl ?? raw.streamUrl)
  const thumb = safeMediaUrl(d.thumbnail ?? raw.thumbnail)
  if (!src || !thumb) return null
  const width  = Number(d.width ?? raw.width) || 0
  const height = Number(d.height ?? raw.height) || 0
  if (width && height && width < height) return null
  const hiSrc = safeMediaUrl(d.fullUrl ?? raw.fullUrl) ?? src
  const duration = Number(d.duration ?? raw.duration) || undefined
  return {
    id, kind, title: cleanTitle(raw.title), thumb, src, hiSrc, width, height, duration,
    author: typeof raw.creatorName === 'string' ? raw.creatorName.slice(0, 60) : undefined,
    creditUrl: creditFor(raw.creator),
  }
}

export function normaliseFeed(body: unknown, kind: SensesKind): SensesItem[] {
  const list: unknown[] = Array.isArray(body)
    ? body
    : (body && typeof body === 'object' && Array.isArray((body as any).items)) ? (body as any).items : []
  const out: SensesItem[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const it = normaliseItem(raw, kind)
    if (it && !seen.has(it.id)) { seen.add(it.id); out.push(it) }
  }
  return out
}

// ── Cache ────────────────────────────────────────────────────────────────────

interface CacheEntry { at: number; items: SensesItem[] }
const mem = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<SensesItem[]>>()

function cacheDir(): string {
  return path.join(app.getPath('userData'), 'senses-cache')
}
function cacheFile(key: string): string {
  return path.join(cacheDir(), crypto.createHash('sha1').update(key).digest('hex') + '.json')
}
function readDisk(key: string): CacheEntry | null {
  try {
    const e = JSON.parse(fs.readFileSync(cacheFile(key), 'utf8'))
    if (e && typeof e.at === 'number' && Array.isArray(e.items)) return e
  } catch { /* missing or corrupt */ }
  return null
}
function writeDisk(key: string, e: CacheEntry): void {
  try {
    fs.mkdirSync(cacheDir(), { recursive: true })
    fs.writeFileSync(cacheFile(key), JSON.stringify(e))
  } catch { /* cache is best-effort */ }
}

async function fetchJson(url: string): Promise<unknown> {
  const f: typeof fetch = (net && typeof net.fetch === 'function') ? (net.fetch as any) : fetch
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15_000)
  try {
    const res = await f(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } } as any)
    if (res.status === 404) return []
    if (!res.ok) throw new Error(`Senses returned HTTP ${res.status}`)
    const text = await res.text()
    if (text.length > MAX_BODY) throw new Error('Senses response too large')
    return JSON.parse(text)
  } finally {
    clearTimeout(timer)
  }
}

export async function listSenses(q: SensesQuery): Promise<SensesResult> {
  const kind: SensesKind = q.kind === 'video' ? 'video' : 'image'
  const rel  = apiPath({ ...q, kind })
  const page = Number(rel.match(/chunks\/(\d+)\.json$/)?.[1] ?? 0)
  const key  = kind + ':' + rel

  const now = Date.now()
  const hit = mem.get(key) ?? readDisk(key)
  if (hit) mem.set(key, hit)
  if (hit && now - hit.at < TTL_MS) return { items: hit.items, page }

  let p = inflight.get(key)
  if (!p) {
    p = fetchJson(API_BASE + rel).then(body => normaliseFeed(body, kind))
    inflight.set(key, p)
    p.finally(() => inflight.delete(key)).catch(() => {})
  }
  try {
    const items = await p
    const entry = { at: Date.now(), items }
    mem.set(key, entry)
    writeDisk(key, entry)
    return { items, page }
  } catch (e) {
    if (hit) return { items: hit.items, page, stale: true }
    return { items: [], page, error: e instanceof Error ? e.message : String(e) }
  }
}

export function registerSensesIpc(): void {
  ipcMain.handle('senses:list', (_e, q: unknown) => {
    const o = (q && typeof q === 'object') ? q as Record<string, unknown> : {}
    return listSenses({
      kind: o.kind === 'video' ? 'video' : 'image',
      tag:  typeof o.tag === 'string' ? o.tag : undefined,
      page: typeof o.page === 'number' ? o.page : 0,
    })
  })
  ipcMain.handle('senses:clearCache', () => {
    mem.clear()
    try { fs.rmSync(cacheDir(), { recursive: true, force: true }) } catch { /* ignore */ }
    return true
  })
}
