import Database from 'better-sqlite3'
import path from 'path'
import { app } from 'electron'
import fs from 'fs'
import { encrypt, encryptStable, openVault } from './vault'

let db: Database.Database

export function initDatabase() {
  const userDataPath = app.getPath('userData')
  const dbPath = path.join(userDataPath, 'dhurta.db')

  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('secure_delete = ON') // overwrite deleted rows instead of only unlinking them

  db.exec(`
    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT,
      favicon TEXT,
      visited_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    );

    CREATE TABLE IF NOT EXISTS bookmark_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL UNIQUE,
      title TEXT,
      favicon TEXT,
      folder_id INTEGER REFERENCES bookmark_folders(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_history_visited ON history(visited_at DESC);
    DROP INDEX IF EXISTS idx_history_url; -- addresses are encrypted

    -- ── Dhurta Black: Storage Containers ───────────────────────────────────
    CREATE TABLE IF NOT EXISTS containers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#00D4FF',
      icon TEXT NOT NULL DEFAULT '📦',
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    );

    -- ── Dhurta Black: Proxy Matrix ──────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS proxy_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pattern TEXT NOT NULL,
      proxy_type TEXT NOT NULL DEFAULT 'direct',
      proxy_address TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    -- ── Dhurta Black: Code Snippets ─────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS snippets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    );

    -- ── Dhurta Black: Per-site fingerprint overrides ─────────────────────────
    CREATE TABLE IF NOT EXISTS fp_overrides (
      origin TEXT PRIMARY KEY,
      mode TEXT NOT NULL DEFAULT 'global'
    );
  `)

  // Default settings — ALL security features OFF so they never activate without
  // explicit user action. Gestures stay on (they're not a security risk).
  const defaults: Record<string, string> = {
    incinerateDays: '30',
    ghostMode: 'false',
    downloadAskWhere: 'false',
    gesturePinchZoom: 'true',
    gestureSwipe: 'true',
    security_antiFingerprint: 'true',
    security_blockWebRTC: 'true',
    security_autoClean: 'false',
    security_ipRotation: 'false',
    security_cookieGuard: 'false',
    security_adBlocker: 'false',
    security_httpsOnly: 'false',
  }

  const insert = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  )
  for (const [k, v] of Object.entries(defaults)) {
    insert.run(k, v)
  }

  // One-time migration: older versions seeded security flags as 'true' by mistake.
  // Reset them all to 'false' once so existing installs match the new default.
  // After this runs, the marker row prevents it from firing again, so any
  // security features the user later enables are preserved across restarts.
  const migrated = db.prepare("SELECT value FROM settings WHERE key = '_migration_v2_secoff'").get()
  if (!migrated) {
    const forceOff = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    ;['security_antiFingerprint','security_blockWebRTC','security_autoClean',
      'security_ipRotation','security_cookieGuard','security_adBlocker','security_httpsOnly'].forEach(k => forceOff.run(k, 'false'))
    forceOff.run('_migration_v2_secoff', '1')
  }

  // v3 migration: unify bare 'cookieGuard'/'adBlocker' keys into their
  // security_-prefixed canonical forms so the net layer (which always reads
  // security_cookieGuard / security_adBlocker) and the UI share one row.
  const migratedV3 = db.prepare("SELECT value FROM settings WHERE key = '_migration_v3_unify_keys'").get()
  if (!migratedV3) {
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    const del    = db.prepare('DELETE FROM settings WHERE key = ?')
    for (const [bare, canonical] of [['cookieGuard', 'security_cookieGuard'], ['adBlocker', 'security_adBlocker']] as const) {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(bare) as { value: string } | undefined
      if (row?.value === 'true') upsert.run(canonical, 'true')
      del.run(bare)
    }
    upsert.run('_migration_v3_unify_keys', '1')
  }

  // Seed default favourites on first run only (table starts empty)
  const bmCount = (db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get() as { n: number }).n
  if (bmCount === 0) {
    db.prepare('INSERT OR IGNORE INTO bookmarks (url, title, favicon) VALUES (?, ?, ?)').run('https://sync.dhurta.com/', 'Dhurta Sync', '')
  }

  // v5 migration: enable WebRTC block + anti-fingerprint by default for all installs.
  // These are browser-level protections that don't require VPN/Tor and should always
  // be on. Only runs once; any explicit user choice made afterwards is preserved.
  const migratedV5 = db.prepare("SELECT value FROM settings WHERE key = '_migration_v5_privacy_defaults'").get()
  if (!migratedV5) {
    const setOn = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    setOn.run('security_blockWebRTC', 'true')
    setOn.run('security_antiFingerprint', 'true')
    setOn.run('_migration_v5_privacy_defaults', '1')
  }

  // v4 migration: add folder_id column to bookmarks for existing installs
  const migratedV4 = db.prepare("SELECT value FROM settings WHERE key = '_migration_v4_bookmark_folders'").get()
  if (!migratedV4) {
    try { db.exec('ALTER TABLE bookmarks ADD COLUMN folder_id INTEGER REFERENCES bookmark_folders(id) ON DELETE SET NULL') } catch (_) {}
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('_migration_v4_bookmark_folders', '1')").run()
  }

  // Dhurta Setu left the browser; its shortcut becomes Dhurta Sync, in the same place.
  db.prepare("UPDATE OR IGNORE bookmarks SET url = 'https://sync.dhurta.com/', title = 'Dhurta Sync', favicon = '' WHERE url = 'dhurta-tool://setu'").run()
  // Shortcuts to tools that left the browser would open nothing.
  db.prepare("DELETE FROM bookmarks WHERE url IN ('dhurta-tool://setu', 'dhurta-tool://connect', 'dhurta-tool://bridge')").run()

  db.exec('CREATE TABLE IF NOT EXISTS data_usage (day TEXT NOT NULL, site TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, site)) WITHOUT ROWID')

  // Seed default containers for new installs
  const containerCount = (db.prepare('SELECT COUNT(*) AS n FROM containers').get() as { n: number }).n
  if (containerCount === 0) {
    const ins = db.prepare('INSERT INTO containers (name, color, icon) VALUES (?, ?, ?)')
    ins.run('Personal',  '#00D4FF', '👤')
    ins.run('Work',      '#FF9500', '💼')
    ins.run('Dev',       '#7C3AED', '⚡')
    ins.run('Dark',      '#FF0033', '🕶')
  }

  openVault()
  encryptOldRecords()

  // Run incinerate on startup
  runIncinerate()
}

/** Older versions stored visited sites as plain text. Runs until none is left. */
function encryptOldRecords() {
  const history = db.prepare("SELECT id, url, title, favicon FROM history WHERE url NOT LIKE 'enc1:%'").all() as { id: number; url: string; title: string | null; favicon: string | null }[]
  const usage = db.prepare("SELECT day, site FROM data_usage WHERE site NOT LIKE 'enc1:%'").all() as { day: string; site: string }[]
  const tabs = db.prepare("SELECT value FROM settings WHERE key = 'sessionTabs' AND value NOT LIKE 'enc1:%'").pluck().get() as string | undefined
  if (!history.length && !usage.length && tabs === undefined) return
  const h = db.prepare('UPDATE history SET url = ?, title = ?, favicon = ? WHERE id = ?')
  const u = db.prepare('UPDATE data_usage SET site = ? WHERE day = ? AND site = ?')
  db.transaction(() => {
    for (const r of history) h.run(encrypt(r.url), encrypt(r.title ?? ''), r.favicon ? encrypt(r.favicon) : '', r.id)
    for (const r of usage) u.run(encryptStable(r.site), r.day, r.site)
    if (tabs !== undefined) db.prepare("UPDATE settings SET value = ? WHERE key = 'sessionTabs'").run(encrypt(tabs))
  })()
  // Rewrite the file and empty the log, so the plain text isn't left in either.
  db.exec('VACUUM')
  db.pragma('wal_checkpoint(TRUNCATE)')
}

export function getDb() {
  return db
}

export function getSettingSync(key: string): string {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return row?.value ?? ''
  } catch { return '' }
}

export function runIncinerate() {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('incinerateDays') as { value: string } | undefined
  const days = parseInt(row?.value ?? '30', 10)
  if (days > 0) {
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400
    db.prepare('DELETE FROM history WHERE visited_at < ?').run(cutoff)
  }
}

export function nukeDatabase() {
  const userDataPath = app.getPath('userData')
  const dbPath = path.join(userDataPath, 'dhurta.db')
  db.close()
  fs.unlinkSync(dbPath)
}
