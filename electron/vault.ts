// Encrypts what says which sites you visited, inside the browser's database.
//
// The key is random, made once per profile, and stored sealed by the operating
// system for this user account (Windows DPAPI, macOS Keychain, Linux keyring).
// A copy of the files is unreadable on another PC or in another account. It
// can't stop programs that already run as you.
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { app, safeStorage } from 'electron'

const MARK = 'enc1:'
let key: Buffer | null = null
let sealedByOs = false

function osSeals(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}

/** Call once the app is ready, before the database is used. */
export function openVault(): void {
  const file = path.join(app.getPath('userData'), 'vault.key')
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { os: boolean; key: string }
    const raw = Buffer.from(saved.key, 'base64')
    const k = saved.os ? Buffer.from(safeStorage.decryptString(raw), 'base64') : raw
    if (k.length === 32) { key = k; sealedByOs = saved.os }
  } catch (e) {
    if (fs.existsSync(file)) {
      // Another account or PC, or a damaged file. Keep it: the old entries can
      // only ever be read with it.
      console.error('[Vault] key can’t be opened, starting a new one:', e)
      try { fs.renameSync(file, `${file}.${Date.now()}.old`) } catch (_) {}
    }
  }
  if (!key) {
    const k = crypto.randomBytes(32)
    sealedByOs = osSeals()
    const stored = sealedByOs ? safeStorage.encryptString(k.toString('base64')) : k
    const tmp = `${file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ os: sealedByOs, key: stored.toString('base64') }), { mode: 0o600 })
    fs.renameSync(tmp, file)
    key = k
  }
}
/** False where the system has no keyring: the key then lies next to the data. */
export const isSealedByOs = () => sealedByOs

function seal(text: string, iv: Buffer): string {
  if (!key) throw new Error('Vault is not open')
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return MARK + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}
export const encrypt = (text: string) => seal(text, crypto.randomBytes(12))
/** Same text, same result, so the database can still group by it. */
export function encryptStable(text: string): string {
  if (!key) throw new Error('Vault is not open')
  return seal(text, crypto.createHmac('sha256', key).update('stable:' + text).digest().subarray(0, 12))
}
export const isEncrypted = (v: unknown): v is string => typeof v === 'string' && v.startsWith(MARK)
/** The original text; unencrypted values as they are; null if it can't be read. */
export function decrypt(v: string | null | undefined): string | null {
  if (v == null || !isEncrypted(v)) return v ?? null
  try {
    const b = Buffer.from(v.slice(MARK.length), 'base64')
    const d = crypto.createDecipheriv('aes-256-gcm', key!, b.subarray(0, 12))
    d.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
  } catch { return null }
}
