// Main-process side of the video pop-up player (see videoPlayer.js).
//
// The page's preload asks for a window with a one-time name; only a window.open
// carrying that name within a second is allowed through as an always-on-top
// player. A page can't create one itself.
import { screen, BrowserWindow, type BrowserView, type BrowserWindowConstructorOptions, type WebContents } from 'electron'
import crypto from 'crypto'
import { getDb } from './db'

interface Armed { wc: WebContents; name: string; ratio: number; title: string; at: number }
interface Hooks {
  onOpen: (title: string) => void
  onClose: () => void
  /** The tab's page. */
  view: BrowserView
  /** Put the page back in the browser window, if its tab is the one showing. */
  showInBrowser: () => void
}

let armed: Armed | null = null
let player: { win: BrowserWindow; owner: WebContents } | null = null
let lastBounds: { x: number; y: number; width: number } | null = null

const MARGIN = 24

// The engine draws a page that no window shows only 4 times a second, and the
// player copies its pictures from the page. So while the tab isn't showing, the
// page sits in the player window with a single pixel of its corner inside.
let parked: BrowserView | null = null
function park(view: BrowserView, win: BrowserWindow): void {
  const { width, height } = view.getBounds()
  view.setAutoResize({ width: false, height: false })
  win.addBrowserView(view)
  view.setBounds({ x: 1 - width, y: 1 - height, width, height })
  parked = view
}
/** Call before attaching a page to another window. */
export function unpark(view?: BrowserView): void {
  if (!parked || (view && parked !== view)) return
  const v = parked
  parked = null
  if (player && alive(player.win)) { try { player.win.removeBrowserView(v) } catch (_) {} }
}

// Pinned: above every window of every app. Unpinned: an ordinary window that
// others can cover. The choice is remembered.
const PIN_KEY = 'videoPlayerPinned'
function isPinned(): boolean {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(PIN_KEY) as { value: string } | undefined
    return row?.value !== 'false'
  } catch { return true }
}
function applyPin(win: BrowserWindow, on: boolean): void {
  if (on) win.setAlwaysOnTop(true, 'screen-saver')
  else win.setAlwaysOnTop(false)
}
const alive = (w: BrowserWindow | undefined | null): w is BrowserWindow => !!w && !w.isDestroyed()

/** The open player window, optionally only if it belongs to `owner`. */
export function playerWindowFor(owner?: WebContents): BrowserWindow | null {
  if (!player || !alive(player.win)) return null
  return !owner || player.owner === owner ? player.win : null
}
export const isPlayerOpen = (owner: WebContents): boolean => !!playerWindowFor(owner)
export function closePlayer(owner?: WebContents): void { playerWindowFor(owner)?.close() }

export function armPlayer(wc: WebContents, opts: unknown): { name: string; pinned: boolean } {
  const o = (opts ?? {}) as { ratio?: unknown; title?: unknown }
  const ratio = typeof o.ratio === 'number' && isFinite(o.ratio) ? Math.min(4, Math.max(0.3, o.ratio)) : 16 / 9
  armed = { wc, name: `dhurta-player-${crypto.randomUUID()}`, ratio, title: String(o.title ?? '').slice(0, 200), at: Date.now() }
  return { name: armed.name, pinned: isPinned() }
}

export function takeArmedPlayer(wc: WebContents, frameName: string): BrowserWindowConstructorOptions | null {
  const a = armed
  if (!a || a.wc !== wc || a.name !== frameName || Date.now() - a.at > 1000) return null
  closePlayer() // one player at a time

  const area = screen.getPrimaryDisplay().workArea
  const width = lastBounds?.width ?? (a.ratio >= 1 ? 480 : 300)
  const height = Math.round(width / a.ratio)
  let x = lastBounds?.x ?? area.x + area.width - width - MARGIN
  let y = lastBounds?.y ?? area.y + area.height - height - MARGIN
  // Keep it on a screen that still exists.
  const d = screen.getDisplayMatching({ x, y, width, height }).workArea
  x = Math.min(Math.max(x, d.x), d.x + d.width - width)
  y = Math.min(Math.max(y, d.y), d.y + d.height - height)
  return {
    x, y, width, height, minWidth: 260, minHeight: 146,
    frame: false, resizable: true, movable: true, maximizable: false, fullscreenable: false,
    alwaysOnTop: isPinned(), skipTaskbar: false, hasShadow: true, backgroundColor: '#000000',
    title: a.title || 'Video',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  }
}

/** Adopts a window created for the player. Returns false for any other popup. */
export function attachPlayerWindow(owner: WebContents, win: BrowserWindow, frameName: string, hooks: Hooks): boolean {
  if (!armed || armed.wc !== owner || armed.name !== frameName) return false
  const { ratio, title } = armed
  armed = null
  player = { win, owner }
  win.setMenu(null)
  applyPin(win, isPinned())
  win.setAspectRatio(ratio)
  // The page must keep decoding frames while its tab is in the background.
  owner.setBackgroundThrottling(false)

  // The window only ever shows our own controls.
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const remember = () => { if (alive(win)) { const b = win.getBounds(); lastBounds = { x: b.x, y: b.y, width: b.width } } }
  win.on('moved', remember)
  win.on('resized', remember)

  // Tabs are taken out of the browser window in many places, so look instead of
  // relying on each of them to say so.
  const keepDrawing = () => {
    if (!alive(win) || owner.isDestroyed()) return
    const shown = BrowserWindow.getAllWindows().some(w => w !== win && w.isVisible() && !w.isMinimized() && w.getBrowserViews().includes(hooks.view))
    if (shown) return
    if (parked) hooks.showInBrowser()
    else park(hooks.view, win)
  }
  const watch = setInterval(keepDrawing, 300)
  win.on('close', () => { clearInterval(watch); unpark() })

  const closeOnLeave = () => { if (alive(win)) win.close() }
  owner.on('did-navigate', closeOnLeave)
  owner.once('destroyed', closeOnLeave)
  owner.once('render-process-gone', closeOnLeave)
  win.once('closed', () => {
    clearInterval(watch)
    if (player?.win === win) { player = null; parked = null }
    if (!owner.isDestroyed()) {
      owner.removeListener('did-navigate', closeOnLeave)
      owner.removeListener('destroyed', closeOnLeave)
      owner.removeListener('render-process-gone', closeOnLeave)
      owner.setBackgroundThrottling(true)
      owner.send('player:closed')
    }
    hooks.onClose()
    hooks.showInBrowser()
  })
  hooks.onOpen(title)
  return true
}

type OpenResult = { ok?: boolean; action?: string; error?: string; needNative?: boolean }
const waiting = new Map<string, { owner: WebContents; done: (r: OpenResult) => void }>()

/** Ask the page's preload to pop out its main video. */
export function openPlayer(wc: WebContents): Promise<OpenResult> {
  return new Promise(resolve => {
    const id = crypto.randomUUID()
    const timer = setTimeout(() => { waiting.delete(id); resolve({ needNative: true }) }, 3000)
    waiting.set(id, { owner: wc, done: r => { clearTimeout(timer); waiting.delete(id); resolve(r) } })
    wc.send('player:toggle', id)
  })
}

/** Handles the player's messages from a page preload. Returns true if consumed. */
export function onPlayerMessage(wc: WebContents, channel: string, args: unknown[]): boolean {
  if (channel === 'player:opacity') {
    const v = Number(args[0])
    if (isFinite(v)) playerWindowFor(wc)?.setOpacity(Math.min(1, Math.max(0.25, v)))
    return true
  }
  if (channel === 'player:pin') {
    const win = playerWindowFor(wc)
    if (win) {
      const on = args[0] === true
      applyPin(win, on)
      try { getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(PIN_KEY, String(on)) } catch (_) {}
    }
    return true
  }
  if (channel === 'player:result') {
    const w = waiting.get(String(args[0]))
    if (w && w.owner === wc) w.done((args[1] ?? {}) as OpenResult)
    return true
  }
  return false
}
