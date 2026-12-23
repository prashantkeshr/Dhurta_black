import crypto from 'crypto'
import path from 'path'
import fs from 'fs'
import { app } from 'electron'

// Keeps other people at this PC out of the browser window. It does not encrypt
// the profile on disk.

const lockFile = () => path.join(app.getPath('userData'), 'applock.json')

interface Secret { salt: string; hash: string }
interface LockData { v: 2; pin: Secret; recovery: Secret | null; fails: number; until: number }
export interface LockResult { ok: boolean; waitMs?: number }

const FREE_TRIES = 5
const MAX_WAIT_MS = 15 * 60 * 1000

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const normPin = (s: string) => String(s ?? '').trim()
const normPhrase = (s: string) => String(s ?? '').toLowerCase().trim().replace(/\s+/g, ' ')

// scrypt over the sha256 that older versions stored, so existing locks can be
// upgraded without knowing the PIN.
function derive(digest: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    crypto.scrypt(digest, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, key) => err ? reject(err) : resolve(key)))
}
async function seal(digest: string): Promise<Secret> {
  const salt = crypto.randomBytes(16).toString('hex')
  return { salt, hash: (await derive(digest, salt)).toString('hex') }
}
async function matches(digest: string, s: Secret | null): Promise<boolean> {
  if (!s) return false
  const want = Buffer.from(s.hash, 'hex')
  const got = await derive(digest, s.salt)
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}

function readRaw(): any {
  try { return JSON.parse(fs.readFileSync(lockFile(), 'utf8')) } catch { return null }
}
function write(d: LockData): void {
  const tmp = lockFile() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(d), 'utf8')
  fs.renameSync(tmp, lockFile())
}
async function read(): Promise<LockData | null> {
  const raw = readRaw()
  if (raw?.v === 2 && raw.pin) return raw
  if (!raw?.pinHash) return null
  const d: LockData = { v: 2, pin: await seal(raw.pinHash), recovery: raw.recoveryHash ? await seal(raw.recoveryHash) : null, fails: 0, until: 0 }
  write(d)
  return d
}

// One check at a time, so parallel guesses can't slip past the counter.
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

export function isLockEnabled(): boolean {
  const raw = readRaw()
  return !!(raw?.pin || raw?.pinHash)
}

async function check(which: 'pin' | 'recovery', value: string): Promise<LockResult> {
  const d = await read()
  if (!d) return { ok: which === 'pin' }
  const wait = Math.min(d.until - Date.now(), MAX_WAIT_MS)
  if (wait > 0) return { ok: false, waitMs: wait }
  const ok = await matches(sha256(which === 'pin' ? normPin(value) : normPhrase(value)), d[which])
  if (ok) {
    if (d.fails || d.until) write({ ...d, fails: 0, until: 0 })
    return { ok: true }
  }
  // Saved to disk, so restarting the browser doesn't reset the count.
  const fails = d.fails + 1
  const waitMs = fails < FREE_TRIES ? 0 : Math.min(30_000 * 2 ** (fails - FREE_TRIES), MAX_WAIT_MS)
  write({ ...d, fails, until: waitMs ? Date.now() + waitMs : 0 })
  return waitMs ? { ok: false, waitMs } : { ok: false }
}

export const verifyPin = (pin: string) => serial(() => check('pin', pin))
export const verifyRecovery = (phrase: string) => serial(() => check('recovery', phrase))

export function setupPin(pin: string): Promise<string> {
  return serial(async () => {
    const recovery = generatePhrase()
    write({ v: 2, pin: await seal(sha256(normPin(pin))), recovery: await seal(sha256(recovery)), fails: 0, until: 0 })
    return recovery
  })
}

export function changePin(oldPin: string, newPin: string): Promise<LockResult> {
  return serial(async () => {
    const r = await check('pin', oldPin)
    const d = r.ok ? await read() : null
    if (!d) return { ...r, ok: false }
    write({ ...d, pin: await seal(sha256(normPin(newPin))) })
    return { ok: true }
  })
}

export function clearPin(): void {
  try { fs.unlinkSync(lockFile()) } catch (_) {}
}

const WORDS = [
  'alpha','amber','blade','brave','brook','cedar','coral','crane',
  'delta','dream','ember','falcon','frost','grove','haven','ivory',
  'jade','karma','kite','lemon','lunar','maple','night','nova',
  'ocean','orbit','opal','pearl','pixel','quest','raven','ridge',
  'sigma','solar','storm','swift','titan','ultra','umbra','vapor',
  'vivid','vortex','water','whisper','xenon','zenith','arrow','blaze',
]

function generatePhrase(): string {
  return Array.from({ length: 6 }, () => WORDS[crypto.randomInt(WORDS.length)]).join(' ')
}
