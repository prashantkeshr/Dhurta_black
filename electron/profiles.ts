// Profiles work like Chrome's: each has its own window, logins, history,
// extensions, settings and lock, and several can be open at once.
//
// Each open profile is a separate Dhurta process with its own data folder, so
// nothing can leak between them. The first profile uses the original folder;
// the others live in <that folder>/profiles/<id>/.
import path from 'path'
import fs from 'fs'
import { spawn } from 'child_process'
import { app, nativeImage, type BrowserWindow, type NativeImage } from 'electron'
import { PORTS } from './net/types'

export const DEFAULT_PROFILE = 'default'
const COLORS = ['#BEDE91', '#7AB8FF', '#FF9D7A', '#C9A2FF', '#FFD166', '#6FE0C8', '#FF8FB8', '#A9B4C8']
const ID = /^(default|profile_\d+)$/

interface ProfileEntry { id: string; name: string; createdAt: number; color?: string; slot?: number }
export interface ProfileInfo { id: string; name: string; createdAt: number; color: string; running: boolean; current: boolean }

const argOf = (argv: string[], name: string) => argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)

let base = ''
let currentId = DEFAULT_PROFILE

/** The folder of the first profile. Things worth sharing (downloaded tools) live here. */
export const baseDir = () => base || app.getPath('userData')
export const currentProfileId = () => currentId
const dirOf = (id: string) => id === DEFAULT_PROFILE ? baseDir() : path.join(baseDir(), 'profiles', id)
const registryPath = () => path.join(baseDir(), 'profiles-registry.json')
const pidFile = (id: string) => path.join(dirOf(id), 'running.pid')

function readRegistry(): ProfileEntry[] {
  try {
    const list = JSON.parse(fs.readFileSync(registryPath(), 'utf8'))
    return Array.isArray(list) ? list.filter(p => p && ID.test(p.id)) : []
  } catch { return [] }
}
function writeRegistry(entries: ProfileEntry[]): void {
  const tmp = `${registryPath()}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8')
  fs.renameSync(tmp, registryPath())
}
/** Every profile, the first one included, each with a colour and a number of its own. */
function allEntries(): Required<ProfileEntry>[] {
  const reg = readRegistry()
  const first = reg.find(p => p.id === DEFAULT_PROFILE) ?? { id: DEFAULT_PROFILE, name: 'Default', createdAt: 0 }
  const used = new Set(reg.map(p => p.slot))
  let next = 1
  return [first, ...reg.filter(p => p.id !== DEFAULT_PROFILE)].map(p => {
    let slot = p.id === DEFAULT_PROFILE ? 0 : p.slot
    if (slot === undefined) { while (used.has(next)) next++; slot = next; used.add(next) }
    return { ...p, slot, color: p.color ?? COLORS[slot % COLORS.length] }
  })
}

function isRunning(id: string): boolean {
  if (id === currentId) return true
  try {
    const pid = Number(fs.readFileSync(pidFile(id), 'utf8'))
    if (!(pid > 0)) return false
    process.kill(pid, 0) // only asks whether it exists
    return true
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/**
 * Picks the profile this process is for. Must run before anything reads the data
 * folder. Returns false when that profile is already open: its window is then
 * brought forward, and this process has nothing left to do.
 */
export function initProfile(onSecondLaunch: () => void): boolean {
  const wanted = argOf(process.argv, 'dhurta-profile')
  base = argOf(process.argv, 'dhurta-base') ?? app.getPath('userData')
  if (wanted && wanted !== DEFAULT_PROFILE && ID.test(wanted) && readRegistry().some(p => p.id === wanted)) {
    currentId = wanted
    fs.mkdirSync(dirOf(wanted), { recursive: true })
  }
  if (app.getPath('userData') !== dirOf(currentId)) app.setPath('userData', dirOf(currentId))

  // Closing a profile from another window is a second launch that carries this flag.
  const quitting = process.argv.includes('--dhurta-quit')
  if (!app.requestSingleInstanceLock() || quitting) { app.exit(0); return false }
  app.on('second-instance', (_e, argv) => argv.includes('--dhurta-quit') ? app.quit() : onSecondLaunch())

  // Two profiles can use Tor at once, each on its own ports.
  const slot = allEntries().find(p => p.id === currentId)!.slot
  PORTS.torSocks += slot * 10; PORTS.torControl += slot * 10; PORTS.torDns += slot * 10

  try { fs.writeFileSync(pidFile(currentId), String(process.pid)) } catch (_) {}
  app.on('quit', () => { try { fs.unlinkSync(pidFile(currentId)) } catch (_) {} })
  // Separate taskbar buttons, as Chrome does.
  if (process.platform === 'win32' && currentId !== DEFAULT_PROFILE) app.setAppUserModelId(`inc.dhurta.black.${currentId}`)
  return true
}

export function getProfiles(): ProfileInfo[] {
  return allEntries().map(({ id, name, createdAt, color }) => ({ id, name, createdAt, color, running: isRunning(id), current: id === currentId }))
}
export const currentProfile = (): ProfileInfo => getProfiles().find(p => p.current)!

const cleanName = (name: unknown) => String(name ?? '').replace(/[\x00-\x1f]/g, '').trim().slice(0, 40)

export function createProfile(rawName: unknown): ProfileInfo {
  const name = cleanName(rawName)
  if (!name) throw new Error('Give the profile a name')
  const entries = allEntries()
  const slots = new Set(entries.map(p => p.slot))
  let slot = 1
  while (slots.has(slot)) slot++
  const entry = { id: `profile_${Date.now()}`, name, createdAt: Date.now(), slot, color: COLORS[slot % COLORS.length] }
  writeRegistry([...entries, entry])
  return getProfiles().find(p => p.id === entry.id)!
}

export function renameProfile(id: string, rawName: unknown): boolean {
  const name = cleanName(rawName), entries = allEntries(), p = entries.find(e => e.id === id)
  if (!p || !name) return false
  p.name = name
  writeRegistry(entries)
  return true
}

function launch(id: string, ...extra: string[]): void {
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), `--dhurta-profile=${id}`, `--dhurta-base=${baseDir()}`, ...extra]
  spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd: path.dirname(process.execPath) }).unref()
}
/** Opens the profile in its own window, or brings that window forward. */
export function openProfile(id: string): boolean {
  if (!allEntries().some(p => p.id === id)) return false
  if (id !== currentId) launch(id)
  return true
}

/** Deletes a profile and everything in it: history, logins, bookmarks, settings. Its window is closed first. */
export async function deleteProfile(id: string): Promise<{ ok: boolean; error?: string }> {
  if (id === DEFAULT_PROFILE || !ID.test(id)) return { ok: false, error: 'The first profile can’t be deleted.' }
  if (id === currentId) return { ok: false, error: 'You are using this profile. Open another profile and delete it from there.' }
  if (isRunning(id)) {
    launch(id, '--dhurta-quit')
    for (const end = Date.now() + 15_000; isRunning(id) && Date.now() < end;) await new Promise(r => setTimeout(r, 250))
    if (isRunning(id)) return { ok: false, error: 'Its window did not close. Close it yourself, then try again.' }
  }
  try {
    await fs.promises.rm(dirOf(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    await fs.promises.rm(path.join(baseDir(), 'profiles', `${id}.db`), { force: true }) // from older versions
  } catch (e) {
    return { ok: false, error: `Some of its files are still in use. Try again in a moment. (${(e as NodeJS.ErrnoException).code ?? e})` }
  }
  writeRegistry(allEntries().filter(p => p.id !== id))
  return { ok: true }
}

// ── Updates replace the program all open profiles run from ───────────────────
export const otherProfilesOpen = () => allEntries().some(p => p.id !== currentId && isRunning(p.id))
/** Only one open profile looks for updates: the first in the list. */
export const isUpdateLeader = () => allEntries().find(p => isRunning(p.id))?.id === currentId
export async function closeOtherProfiles(): Promise<boolean> {
  for (const p of allEntries()) if (p.id !== currentId && isRunning(p.id)) launch(p.id, '--dhurta-quit')
  for (const end = Date.now() + 15_000; Date.now() < end;) {
    if (!otherProfilesOpen()) return true
    await new Promise(r => setTimeout(r, 250))
  }
  return false
}

/** A dot in the profile's colour on its taskbar button. */
export function dot(hex: string, n = 32): NativeImage {
  const c = (n - 1) / 2, px = Buffer.alloc(n * n * 4), [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = Math.min(1, Math.max(0, c - Math.hypot(x - c, y - c)))
    px.set([b * a, g * a, r * a, 255 * a].map(Math.round), (y * n + x) * 4)
  }
  return nativeImage.createFromBitmap(px, { width: n, height: n })
}
export function markWindow(win: BrowserWindow): void {
  const p = currentProfile()
  if (process.platform === 'win32' && p.id !== DEFAULT_PROFILE) win.setOverlayIcon(dot(p.color), `Profile: ${p.name}`)
}
