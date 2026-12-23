// One permission policy for every tab session.
//
// Electron keeps a single request handler per session and allows everything when
// none denies it, so the rules live here instead of being set (and overwritten)
// in several places. Anything that can expose the user (camera, microphone,
// location, notifications, clipboard contents, launching other apps) is asked
// about; harmless features are allowed; device access is refused.
import type { Session, WebContents } from 'electron'

export type PromptKind = 'notifications' | 'camera' | 'microphone' | 'camera-microphone' | 'geolocation' | 'clipboard-read' | 'openExternal'
export type Decision = 'allow' | 'deny' | { ask: PromptKind }

const HARMLESS = new Set([
  'fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write',
  'mediaKeySystem', 'window-management', 'storage-access', 'top-level-storage-access',
])

export interface PolicyContext { ghost: boolean; antiFingerprint: boolean }

/** Pure policy: what to do with a permission request. */
export function decidePermission(permission: string, mediaTypes: readonly string[] | undefined, ctx: PolicyContext): Decision {
  if (HARMLESS.has(permission)) return 'allow'
  switch (permission) {
    case 'media': {
      if (ctx.ghost) return 'deny'
      const video = mediaTypes?.includes('video'), audio = mediaTypes?.includes('audio')
      return { ask: video && audio ? 'camera-microphone' : video ? 'camera' : audio ? 'microphone' : 'camera-microphone' }
    }
    case 'geolocation':
      // A precise position defeats both Ghost routing and fingerprint protection.
      return ctx.ghost || ctx.antiFingerprint ? 'deny' : { ask: 'geolocation' }
    case 'notifications':
      return ctx.ghost ? 'deny' : { ask: 'notifications' }
    case 'clipboard-read':
      return { ask: 'clipboard-read' }
    case 'openExternal':
      return { ask: 'openExternal' }
    default:
      return 'deny' // midi sysex, hid, serial, usb, idle-detection, unknown
  }
}

export interface PermissionDeps {
  /** The tab a request belongs to (sessions are shared by many tabs). */
  tabFor(wc: WebContents | null): { id: number; ghost: boolean } | undefined
  antiFingerprint(): boolean
  getSetting(key: string): string | null
  setSetting(key: string, value: string): void
  notify(req: { tabId: number; origin: string; kind: PromptKind; target?: string }): void
}

const pending = new Map<string, Array<(allow: boolean) => void>>()
const keyOf = (tabId: number, origin: string, kind: string) => `${tabId}|${origin}|${kind}`
// Notifications keep their original key so earlier choices still apply.
export const storedKey = (origin: string, kind: string) =>
  kind === 'notifications' ? `perm_notify_${origin}` : `perm_${kind}_${origin}`

const originOf = (url: string | undefined): string => {
  try { const o = new URL(url || '').origin; return o === 'null' ? '' : o } catch { return '' }
}

export function installPermissionPolicy(sess: Session, deps: PermissionDeps): void {
  sess.setPermissionRequestHandler((wc, permission, callback, details) => {
    const d = details as { requestingUrl?: string; mediaTypes?: string[]; externalURL?: string } | undefined
    const tab = deps.tabFor(wc)
    const decision = decidePermission(permission, d?.mediaTypes, {
      ghost: !!tab?.ghost, antiFingerprint: deps.antiFingerprint(),
    })
    if (decision === 'allow') return callback(true)
    // No tab means nowhere to show the question, so refuse.
    if (decision === 'deny' || !tab) return callback(false)

    const origin = originOf(d?.requestingUrl) || originOf(wc?.getURL())
    if (!origin) return callback(false)
    // Opening another app is confirmed every time: the target differs per link.
    if (decision.ask !== 'openExternal') {
      const stored = deps.getSetting(storedKey(origin, decision.ask))
      if (stored === 'allow') return callback(true)
      if (stored === 'deny') return callback(false)
    }
    const key = keyOf(tab.id, origin, decision.ask)
    const waiting = pending.get(key)
    if (waiting) { waiting.push(callback); return }
    pending.set(key, [callback])
    deps.notify({ tabId: tab.id, origin, kind: decision.ask, target: d?.externalURL?.slice(0, 200) })
  })
}

export function answerPermission(deps: PermissionDeps, tabId: number, origin: string, kind: PromptKind, allow: boolean, remember: boolean): void {
  const key = keyOf(tabId, origin, kind)
  const waiting = pending.get(key) ?? []
  pending.delete(key)
  for (const cb of waiting) { try { cb(allow) } catch (_) {} }
  if (remember && waiting.length && kind !== 'openExternal') deps.setSetting(storedKey(origin, kind), allow ? 'allow' : 'deny')
}

/** The page went away: refuse whatever it was still asking for. */
export function dropPermissionRequests(tabId: number): void {
  for (const [key, waiting] of pending) {
    if (!key.startsWith(`${tabId}|`)) continue
    pending.delete(key)
    for (const cb of waiting) { try { cb(false) } catch (_) {} }
  }
}
