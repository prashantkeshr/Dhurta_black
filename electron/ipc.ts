import {
  ipcMain,
  BrowserWindow,
  BrowserView,
  session,
  app,
  dialog,
  shell,
  Menu,
  MenuItem,
  clipboard,
  nativeImage,
  DownloadItem,
  net,
} from 'electron'
import http from 'http'
import path from 'path'
import fs from 'fs'
import { pathToFileURL } from 'url'
import { getDb, nukeDatabase, runIncinerate } from './db'
import { getMainWindow } from './main'
import {
  registerNetworkLayer, restoreVpnOnStartup, netContext,
  openGhostSession, ensureTor, isTorReady, hardenNormalSession, webRTCPolicyFor,
  type NetHostDeps,
} from './net'
import { getBlockedCount, getBlockedLog } from './adBlocker'
import { adsOffSites, answerAdCard, blockedOnPage, closeAdCard, isAdsOff, setAdsOff, watchAdTrouble } from './adGuide'
import { applyDnsProvider } from './net/dns'
import { NO_AD_BLOCKING, siteOf } from './net/requestPolicy'
import { isLockEnabled, verifyPin, verifyRecovery, setupPin, changePin, clearPin } from './appLock'
import { resolveToolUrl, shutdownAllTools } from './tools'
import { getMediaToolsStatus, installMediaTools, ytdlpCommand, ffmpegLocation } from './mediaTools'
import { registerMediaDownloaderIpc } from './mediaDownloader'
import { registerSensesIpc } from './senses'
import { unpackExtension, downloadWebStoreCrx, httpsGetFollow, stripReservedEntries, friendlyLoadError, ExtInstallError, webStoreVersion, isNewer, describePermissions, type Progress } from './extInstall'
import { attachStoreButtons } from './storeButtons'
import { recordCompleted, recordTimings, getUsage, clearUsage, flushUsage, pruneUsage } from './dataUsage'
import {
  dbGetContainers, dbCreateContainer, dbUpdateContainer, dbDeleteContainer,
  clearContainerData, getContainerSession, partitionForContainer, touchContainerSession,
} from './containers'
import { installIpcGuard, markAsPage } from './ipcGuard'
import { installPermissionPolicy, answerPermission, dropPermissionRequests, storedKey, type PermissionDeps, type PromptKind } from './permissions'
import { unpark, armPlayer, playerWindowFor, takeArmedPlayer, attachPlayerWindow, openPlayer, closePlayer, isPlayerOpen, onPlayerMessage } from './playerWindow'
import { startMcpServer, stopMcpServer, getMcpStatus } from './mcp-server'
import { httpsUpgrade } from './net/requestPolicy'
import { forceUtc } from './net/ghostTimezone'
import { getProfiles, createProfile, deleteProfile, renameProfile, openProfile, dot } from './profiles'
import { addHistory, getHistory, deleteHistory, deleteHistoryOf, forgetHistoryCache } from './history'
import { decrypt, encrypt, isEncrypted, isSealedByOs } from './vault'

// ── App Lock — session state ──────────────────────────────────────────────────
let _sessionUnlocked = false

// ── Extension persistence registry ───────────────────────────────────────────
// Tracks every installed extension dir so they reload automatically on startup.
// Unpacked extensions point to the user's own directory; extracted (crx/amo/webstore)
// point inside userData so they survive across restarts until explicitly removed.

interface ExtEntry {
  id: string
  name: string
  path: string
  source: 'unpacked' | 'crx' | 'webstore' | 'amo'
  enabled?: boolean
}

const extSession = () => session.fromPartition('persist:default')

function _extRegistryPath() {
  return path.join(app.getPath('userData'), 'extensions-registry.json')
}

function readExtRegistry(): ExtEntry[] {
  try { return JSON.parse(fs.readFileSync(_extRegistryPath(), 'utf8')) } catch { return [] }
}

function writeExtRegistry(entries: ExtEntry[]) {
  try { fs.writeFileSync(_extRegistryPath(), JSON.stringify(entries, null, 2), 'utf8') }
  catch (e) { console.error('[Extensions] registry write failed:', e) }
}

function addToExtRegistry(entry: ExtEntry) {
  const reg = readExtRegistry().filter(e => e.id !== entry.id && e.path !== entry.path)
  reg.push(entry)
  writeExtRegistry(reg)
}

// Returns the path to delete (null for unpacked extensions — don't delete user's folder)
function removeFromExtRegistry(id: string): string | null {
  const reg = readExtRegistry()
  const entry = reg.find(e => e.id === id)
  writeExtRegistry(reg.filter(e => e.id !== id))
  return (entry && entry.source !== 'unpacked') ? entry.path : null
}

// Load an extension into every browsing session. Returns the real Chromium
// error (made readable) instead of swallowing it, so the UI can show it.
async function _loadExt(extPath: string, opts: { fixReserved?: boolean } = {}): Promise<{ ext?: Electron.Extension; error?: string }> {
  const load = async () => {
    // Popups and options open in this session too, so they talk to the same
    // running copy of the extension as the pages do.
    const ext = await session.fromPartition('persist:default').extensions.loadExtension(extPath, { allowFileAccess: true })
    for (const sess of _containerSessions.values()) {
      try { await sess.extensions.loadExtension(extPath, { allowFileAccess: true }) } catch (_) {}
    }
    return ext
  }
  try {
    return { ext: await load() }
  } catch (e) {
    const raw = String((e as Error)?.message ?? e)
    // Chromium refuses folders holding _metadata (the Web Store signature) —
    // it's never needed to run, so drop it and retry once.
    if (opts.fixReserved !== false && /reserved for use by the system/i.test(raw)) {
      const removed = stripReservedEntries(extPath)
      if (removed.length) {
        try { return { ext: await load() } } catch (e2) {
          const raw2 = String((e2 as Error)?.message ?? e2)
          console.warn('[Extensions] load failed:', extPath, raw2)
          return { error: friendlyLoadError(raw2) }
        }
      }
    }
    console.warn('[Extensions] load failed:', extPath, raw)
    return { error: friendlyLoadError(raw) }
  }
}

async function _loadExtIntoSessions(extPath: string): Promise<Electron.Extension | null> {
  return (await _loadExt(extPath)).ext ?? null
}

// Unpack an archive into a managed folder, load it, register it, notify the UI.
// Reinstalling over the same folder replaces the old copy in every session.
async function _installArchive(
  archive: Buffer,
  destDir: string,
  source: ExtEntry['source'],
  opts: { openPanel?: boolean; displayName?: string; polyfillFile?: string; postUnpack?: (dir: string, manifest: any) => void; quiet?: boolean } = {},
): Promise<{ id?: string; name?: string; version?: string; error?: string }> {
  try {
    const previous = readExtRegistry().find(e => e.path === destDir)
    const manifest = await unpackExtension(archive, destDir, {
      polyfillFile: opts.polyfillFile,
      confirm: async (m, dir) => {
        // An update asks again only if it wants more than before.
        const wants = describePermissions(m)
        if (previous) {
          let had: string[] = []
          try { had = describePermissions(JSON.parse(fs.readFileSync(path.join(destDir, 'manifest.json'), 'utf8'))) } catch (_) {}
          if (wants.every(w => had.includes(w))) { await _removeExtFromSessions(previous.id); return true }
        }
        const name = opts.displayName || resolveExtMessage(m.name, dir, m.default_locale)
        const { response } = await dialog.showMessageBox(getMainWindow()!, {
          type: 'question', title: 'Dhurta Black', noLink: true,
          message: previous ? `“${name}” wants more access. Allow it?` : `Add “${name}”?`,
          detail: (wants.length ? `It can:\n${wants.map(w => `• ${w}`).join('\n')}` : 'It asks for no special access.')
            // The engine ignores extensions' request rules while the browser filters requests itself.
            + ([...(m.permissions ?? []), ...(m.optional_permissions ?? [])].some((p: unknown) => /^(declarativeNetRequest|webRequestBlocking)/.test(String(p)))
              ? '\n\nNote: its own request blocking does not run in Dhurta. To block ads and trackers, use the Ad Blocker in the Security panel.' : ''),
          buttons: [previous ? 'Update' : 'Add extension', 'Cancel'], defaultId: 0, cancelId: 1,
        })
        if (response === 0 && previous) await _removeExtFromSessions(previous.id)
        return response === 0
      },
    })
    opts.postUnpack?.(destDir, manifest)
    const { ext, error } = await _loadExt(destDir)
    if (!ext) return { error: error || 'The extension could not be loaded.' }
    const name = opts.displayName || ext.name
    addToExtRegistry({ id: ext.id, name, path: destDir, source })
    const win = getMainWindow()
    if (win && !opts.quiet) {
      win.webContents.send('extension:installed', { id: ext.id, name })
      if (opts.openPanel) win.webContents.send('menu:action', { action: 'panel', panel: 'extensions' })
    }
    return { id: ext.id, name, version: ext.version ?? manifest.version ?? '' }
  } catch (e) {
    return { error: e instanceof ExtInstallError ? e.message : `Install failed: ${(e as Error).message}` }
  }
}

// Firefox add-ons call browser.*; Chromium only has chrome.*. Ship Mozilla's
// webextension-polyfill and load it ahead of the add-on's own scripts.
function _applyFirefoxPolyfill(dir: string, manifest: any): void {
  const isFirefoxExt = !!(manifest.browser_specific_settings?.gecko || manifest.applications?.gecko)
  const generatedSw = fs.existsSync(path.join(dir, 'dhurta-background-sw.js'))
  const src = path.join(__dirname, 'browser-polyfill.min.js')
  if (!(isFirefoxExt || generatedSw) || !fs.existsSync(src)) return
  const P = 'browser-polyfill.min.js'
  fs.copyFileSync(src, path.join(dir, P))
  if (!isFirefoxExt) return
  let changed = false
  if (manifest.manifest_version === 2 && Array.isArray(manifest.background?.scripts) && !manifest.background.scripts.includes(P)) {
    manifest.background.scripts.unshift(P); changed = true
  }
  if (Array.isArray(manifest.content_scripts)) {
    for (const cs of manifest.content_scripts) {
      if (Array.isArray(cs.js) && !cs.js.includes(P)) { cs.js.unshift(P); changed = true }
    }
  }
  if (changed) fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
}

// Unload an extension from every browsing session it was loaded into.
async function _removeExtFromSessions(id: string): Promise<void> {
  try { await session.defaultSession.extensions.removeExtension(id) } catch (_) {}
  try { await session.fromPartition('persist:default').extensions.removeExtension(id) } catch (_) {}
  for (const sess of _containerSessions.values()) {
    try { await sess.extensions.removeExtension(id) } catch (_) {}
  }
}

// ── Video picture-in-picture ────────────────────────────────────────────────
// Videos often live in cross-origin iframes (embeds), so probe every frame and
// act in the one with the best candidate. Both calls pass userGesture=true:
// Chromium rejects requestPictureInPicture/requestWindow without activation.
const PIP_PROBE_JS = `(function(){
  var inPip = !!document.pictureInPictureElement
  var best = 0, vids = document.querySelectorAll('video')
  for (var i = 0; i < vids.length; i++) {
    var v = vids[i], r = v.getBoundingClientRect()
    var s = (Math.max(0, r.width) * Math.max(0, r.height) || 1) + (!v.paused && v.readyState >= 2 ? 1e9 : 0) + (v.readyState >= 1 ? 1e6 : 0)
    if (s > best) best = s
  }
  return { inPip: inPip, score: best }
})()`
const PIP_TOGGLE_JS = `(function(){
  function fail(e) { return { error: String((e && e.message) || e || 'Picture-in-Picture failed') } }
  if (document.pictureInPictureElement) return document.exitPictureInPicture().then(function () { return { ok: true, action: 'exit' } }, fail)
  var best = null, bestS = 0, vids = document.querySelectorAll('video')
  for (var i = 0; i < vids.length; i++) {
    var v = vids[i], r = v.getBoundingClientRect()
    var s = (Math.max(0, r.width) * Math.max(0, r.height) || 1) + (!v.paused && v.readyState >= 2 ? 1e9 : 0) + (v.readyState >= 1 ? 1e6 : 0)
    if (s > bestS) { best = v; bestS = s }
  }
  if (!best) return { error: 'No video found on this page.' }
  if (best.readyState < 1) return { error: 'The video has not loaded yet. Press play first, then try again.' }
  if (!document.pictureInPictureEnabled) return { error: 'This site blocks Picture-in-Picture.' }
  try { if (best.disablePictureInPicture) best.disablePictureInPicture = false } catch (_) {}
  return best.requestPictureInPicture().then(function () { return { ok: true, action: 'enter' } }, fail)
})()`

async function _probePipFrames(wc: Electron.WebContents): Promise<Array<{ frame: Electron.WebFrameMain; inPip: boolean; score: number }>> {
  if (wc.isDestroyed()) return []
  const frames = wc.mainFrame.framesInSubtree
  const out = await Promise.all(frames.map(async frame => {
    try {
      const r: any = await frame.executeJavaScript(PIP_PROBE_JS)
      return { frame, inPip: !!r?.inPip, score: Number(r?.score) || 0 }
    } catch { return { frame, inPip: false, score: 0 } }
  }))
  return out
}

async function togglePipInWebContents(wc: Electron.WebContents): Promise<{ ok?: boolean; action?: string; error?: string }> {
  if (isPlayerOpen(wc)) { closePlayer(wc); return { ok: true, action: 'exit' } }
  const probes = await _probePipFrames(wc)
  if (!probes.length) return { error: 'This page cannot be reached.' }
  const target = probes.find(p => p.inPip) ?? probes.reduce((a, b) => (b.score > a.score ? b : a))
  if (!target.inPip && target.score <= 0) return { error: 'No video found on this page.' }
  // Videos in the page itself get the pop-up player. Embedded (iframe) and
  // copy-protected videos can't be mirrored, so they use the system pop-up.
  if (!target.inPip && target.frame === wc.mainFrame) {
    const r = await openPlayer(wc)
    if (!r.needNative) return r
  }
  try {
    const r = await target.frame.executeJavaScript(PIP_TOGGLE_JS, true)
    return r && typeof r === 'object' ? r : { error: 'Picture-in-Picture failed' }
  } catch (e) {
    return { error: String((e as Error)?.message ?? e) }
  }
}

async function togglePipForActiveTab(): Promise<{ ok?: boolean; action?: string; error?: string }> {
  const tab = tabs.get(activeTabId)
  if (!tab || tab.view.webContents.isDestroyed()) return { error: 'No active tab' }
  const r = await togglePipInWebContents(tab.view.webContents)
  if (r.error) { const w = getMainWindow(); if (w) safeSend(w, 'pip:error', r.error) }
  return r
}

// ── Container sessions ───────────────────────────────────────────────────────
// Each storage container is its own persist:container_<id> partition. Electron
// creates partitions lazily, so the one-time wiring persist:default gets at
// startup (permission baseline, download tracking, media sniffing, extensions)
// has to be applied the first time a tab opens in a container. Per-tab wiring
// (hardenNormalSession, interceptor, WebRTC policy) runs in createBrowserView /
// attachViewEvents for every tab regardless of partition.
const _containerSessions = new Map<number, Electron.Session>()

async function wireContainerSession(containerId: number): Promise<Electron.Session> {
  const existing = _containerSessions.get(containerId)
  if (existing) return existing
  const sess = touchContainerSession(containerId)
  _containerSessions.set(containerId, sess)
  attachDownloadSession(sess)
  _attachMediaSniffSession(sess)
  // Mirror whatever extensions are live in the shared session.
  for (const ext of session.fromPartition('persist:default').extensions.getAllExtensions()) {
    try { await sess.extensions.loadExtension(ext.path, { allowFileAccess: true }) } catch (_) {}
  }
  return sess
}

// A containerId from the renderer (or a restored session) only counts if the
// container still exists — otherwise the tab falls back to the shared session.
function resolveContainerId(containerId: unknown): number | null {
  if (typeof containerId !== 'number' || !Number.isInteger(containerId) || containerId <= 0) return null
  try {
    const row = getDb().prepare('SELECT id FROM containers WHERE id = ?').get(containerId)
    return row ? containerId : null
  } catch { return null }
}

// Called once at startup — reloads all previously installed extensions.
// Also scans userData/crx-extensions and userData/amo-extensions as a
// migration path for extensions installed before the registry existed.
export async function loadInstalledExtensions() {
  const registry = readExtRegistry()
  const loadedPaths = new Set<string>()

  // 1. Load everything in the registry (skip explicitly-disabled entries)
  for (const entry of registry) {
    if (entry.enabled === false) continue
    const manifestPath = path.join(entry.path, 'manifest.json')
    if (!fs.existsSync(manifestPath)) {
      console.warn('[Extensions] manifest missing, skipping:', entry.path)
      continue
    }
    const ext = await _loadExtIntoSessions(entry.path)
    if (ext) {
      loadedPaths.add(entry.path)
      if (ext.id !== entry.id) addToExtRegistry({ ...entry, id: ext.id })
      console.log(`[Extensions] ✓ ${ext.name} (${ext.id})`)
    }
  }

  // 2. Scan disk dirs for extensions not yet in the registry (migration / recovery)
  const scanDirs: Array<[string, ExtEntry['source']]> = [
    [path.join(app.getPath('userData'), 'crx-extensions'), 'crx'],
    [path.join(app.getPath('userData'), 'amo-extensions'), 'amo'],
  ]
  for (const [dir, source] of scanDirs) {
    if (!fs.existsSync(dir)) continue
    for (const sub of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, sub)
      if (loadedPaths.has(fullPath)) continue
      if (!fs.existsSync(path.join(fullPath, 'manifest.json'))) continue
      const ext = await _loadExtIntoSessions(fullPath)
      if (ext) {
        loadedPaths.add(fullPath)
        addToExtRegistry({ id: ext.id, name: ext.name, path: fullPath, source })
        console.log(`[Extensions] ✓ (migrated) ${ext.name}`)
      }
    }
  }
}

// ── Extension helpers ─────────────────────────────────────────────────────────

// Resolve __MSG_key__ localized names from _locales/<locale>/messages.json
function resolveExtMessage(msg: string, extPath: string, defaultLocale?: string): string {
  if (!msg || !msg.startsWith('__MSG_')) return msg
  const key = msg.slice(6, -2) // strip __MSG_ prefix and __ suffix
  const locales = [defaultLocale, 'en', 'en_US', 'en_GB'].filter(Boolean) as string[]
  for (const locale of locales) {
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(extPath, '_locales', locale, 'messages.json'), 'utf8'))
      const entry = msgs[key] || msgs[key.toLowerCase()]
      if (entry?.message) return entry.message
    } catch (_) {}
  }
  return msg
}

// Find the best URL to launch for an extension. Tries in order:
// 1. Standard popup (action.default_popup / browser_action.default_popup)
// 2. Sandbox pages (game extensions use these to bypass CSP)
// 3. chrome.tabs.create URL from background script (game extensions often do this)
// 4. Options page
// 5. Common HTML files at extension root
function findExtensionLaunchUrl(manifest: any, extId: string, extPath: string): string | undefined {
  const pp = manifest.action?.default_popup || manifest.browser_action?.default_popup
  if (pp) return `chrome-extension://${extId}/${pp.replace(/^\//, '')}`

  const sandboxPage = manifest.sandbox?.pages?.[0]
  if (sandboxPage) return `chrome-extension://${extId}/${sandboxPage.replace(/^\//, '')}`

  const bgFile = manifest.background?.service_worker
    || (Array.isArray(manifest.background?.scripts) ? manifest.background.scripts[0] : undefined)
  if (bgFile) {
    try {
      const bgContent = fs.readFileSync(path.join(extPath, bgFile), 'utf8')
      const m = bgContent.match(/chrome\.tabs\.create\s*\(\s*\{[^}]*url\s*:\s*["']([^"']+)["']/)
      if (m && !m[1].startsWith('http')) {
        return `chrome-extension://${extId}/${m[1].replace(/^\//, '')}`
      }
    } catch (_) {}
  }

  const op = manifest.options_page || manifest.options_ui?.page
  if (op) return `chrome-extension://${extId}/${op.replace(/^\//, '')}`

  for (const candidate of ['popup.html', 'index.html', 'game.html', 'main.html', 'app.html']) {
    if (fs.existsSync(path.join(extPath, candidate))) {
      return `chrome-extension://${extId}/${candidate}`
    }
  }

  return undefined
}

// ── Download / Warmth popup windows ─────────────────────────────────────────
// These are native BrowserWindow children positioned below the URL bar button.
// BrowserView renders as a native OS layer above all React HTML, so only a
// child BrowserWindow can appear above it — the same technique Chrome uses for
// extension popups.
let _downloadPopupWin: BrowserWindow | null = null
let _warmthPopupWin:   BrowserWindow | null = null
let _sitePopupWin:     BrowserWindow | null = null

// ── Connection-trouble popup ─────────────────────────────────────────────────
// Unlike the on-demand popups above (opened by a click, closed on blur), this
// one appears AUTOMATICALLY whenever the active tab's load is failing/slow and
// must stay open while the user keeps browsing — so it does NOT close on blur,
// and its bounds are kept in sync with the main window's resize/move instead of
// being positioned once at open time.
let _connTroublePopupWin: BrowserWindow | null = null
const CONN_TROUBLE_POPUP_WIDTH = 340
// Fixed tall enough for the longest realistic combination (2-line title +
// 3-line hint + action message + button) so nothing clips — the alternative
// (measuring actual DOM height from the popup page and resizing live) adds a
// round trip for a cosmetic few pixels of slack that's cheaper to just reserve.
let _connTroublePopupHeight = 160
let _connTroublePopupData: Record<string, unknown> | null = null

function _connTroublePopupPos(win: BrowserWindow) {
  // BrowserWindow x/y are ABSOLUTE screen coordinates, not relative to the
  // parent — win.getBounds().x/y (the main window's own screen position, which
  // isn't always {0,0}) must be added, or this positions relative to the
  // display's top-left instead of the actual window, drifting off whenever the
  // window itself isn't flush against the screen origin.
  const { x: winX, y: winY, width: w } = win.getBounds()
  // Sits just under the URL bar / page-load progress bar, right-aligned —
  // matches where the other dismissible banners (security, update, ghost
  // bootstrap) start, independent of whether any of them are also showing.
  return { x: Math.round(winX + w - CONN_TROUBLE_POPUP_WIDTH - 16), y: Math.round(winY + CHROME_HEIGHT + 6) }
}

function _repositionConnTroublePopup() {
  const win = getMainWindow()
  if (!win || !_connTroublePopupWin || _connTroublePopupWin.isDestroyed()) return
  const pos = _connTroublePopupPos(win)
  _connTroublePopupWin.setBounds({ ...pos, width: CONN_TROUBLE_POPUP_WIDTH, height: _connTroublePopupHeight })
}

function showConnTroublePopup(data: Record<string, unknown>) {
  const win = getMainWindow()
  if (!win) return
  _connTroublePopupData = data
  if (!_connTroublePopupWin || _connTroublePopupWin.isDestroyed()) {
    const pos = _connTroublePopupPos(win)
    _connTroublePopupWin = new BrowserWindow({
      parent: win,
      modal: false,
      x: pos.x, y: pos.y,
      width: CONN_TROUBLE_POPUP_WIDTH, height: _connTroublePopupHeight,
      frame: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,   // must be above the BrowserView native layer
      transparent: true,
      hasShadow: false,
      // Don't show yet if Dhurta itself isn't the focused app — the blur
      // handler below would otherwise have nothing to hide, and the popup
      // would flash on top of whatever OTHER app the user is currently in.
      show: win.isFocused(),
      focusable: false,    // never steal focus from the page/URL bar
      webPreferences: {
        preload: path.join(__dirname, 'popupPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })
    _connTroublePopupWin.setMenu(null)
    _connTroublePopupWin.loadFile(path.join(__dirname, 'connectionTroublePopup.html'))
    _connTroublePopupWin.on('closed', () => { _connTroublePopupWin = null })
  } else {
    _connTroublePopupWin.webContents.send('conn-trouble:data', data)
    _repositionConnTroublePopup()
  }
}

function hideConnTroublePopup() {
  _connTroublePopupData = null
  if (_connTroublePopupWin && !_connTroublePopupWin.isDestroyed()) {
    _connTroublePopupWin.close()
  }
  _connTroublePopupWin = null
}

function _createPopup(
  win: BrowserWindow,
  htmlFile: string,
  width: number, height: number,
  screenX: number, screenY: number,
  query?: Record<string, string>,
): BrowserWindow {
  const popup = new BrowserWindow({
    parent: win,
    modal: false,
    x: Math.round(screenX),
    y: Math.round(screenY),
    width,
    height,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,  // must be above BrowserView native layer on Windows
    backgroundColor: '#0D1015',
    webPreferences: {
      preload: path.join(__dirname, 'popupPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  popup.setMenu(null)
  popup.loadFile(htmlFile, query ? { query } : undefined)
  popup.on('blur', () => { if (!popup.isDestroyed()) popup.close() })
  return popup
}

// ── Extension popup window (Chrome-style per-extension popup) ─────────────────
let _extPopupWin: BrowserWindow | null = null

function openExtensionPopup(
  win: BrowserWindow,
  ext: { id: string; name: string; path: string; popupPage?: string; optionsPage?: string }
) {
  // Close any existing popup first
  if (_extPopupWin && !_extPopupWin.isDestroyed()) {
    _extPopupWin.close()
    _extPopupWin = null
  }

  const targetUrl = ext.popupPage || ext.optionsPage
  if (!targetUrl) {
    win.webContents.send('menu:action', { action: 'panel', panel: 'extensions' })
    return
  }

  // Position: bottom-right corner, just below the URLBar (~90px from top)
  // Use getBounds() (includes frame) so coordinates are correct on all platforms.
  const wb = win.getBounds()
  const popupW = 520
  const popupH = 700
  const px = Math.max(0, wb.x + wb.width - popupW - 4)
  const py = Math.max(0, wb.y + 90)

  const popup = new BrowserWindow({
    // NO parent — parent/child relationship triggers focus ping-pong that
    // fires blur on the popup immediately during creation, hiding it before
    // the user can see it.
    width:  popupW,
    height: popupH,
    x: px,
    y: py,
    frame:       true,   // show title bar so user can drag/close game windows
    transparent: false,
    resizable:   true,   // games need to be resizable
    movable:     true,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#0a0a0a',
    title:       ext.name || 'Extension',
    // show: true — don't wait for ready-to-show; if the URL fails to load
    // ready-to-show never fires and the window stays hidden forever.
    show: true,
    webPreferences: {
      nodeIntegration:  false,
      contextIsolation: true,
      sandbox:          true,
      session:          extSession(), // where its background page runs
      preload:          path.join(__dirname, 'extPopupPreload.js'),
    },
  })

  // Links and new tabs opened from the popup go to the browser's tab strip.
  popup.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|chrome-extension):/.test(url)) safeSend(win, 'tab:openUrl', url)
    return { action: 'deny' }
  })

  // Shrink the window to the popup's own size; games and wide pages keep the big one.
  popup.webContents.once('did-finish-load', () => setTimeout(async () => {
    if (popup.isDestroyed()) return
    const [w, h] = await popup.webContents.executeJavaScript('(()=>{const r=document.body.getBoundingClientRect();return [Math.ceil(r.width+r.left*2),Math.ceil(r.height+r.top*2)]})()').catch(() => [0, 0]) as number[]
    if (popup.isDestroyed()) return
    const [cw, ch] = popup.getContentSize()
    if (w < 200 || h < 60 || (w >= cw && h >= ch)) return
    popup.setContentSize(Math.min(w, cw), Math.min(h, ch))
    popup.setPosition(px + popupW - popup.getSize()[0], py)
  }, 500))

  _extPopupWin = popup

  popup.loadURL(targetUrl).catch(err => {
    console.error('[ExtPopup] load failed:', targetUrl, err)
  })

  // Bring popup to front after a tick so it renders above the main window
  // even though alwaysOnTop is set (needed on some Windows DWM states)
  setTimeout(() => {
    if (popup && !popup.isDestroyed()) {
      popup.moveTop()
      popup.focus()
    }
  }, 80)

  popup.once('closed', () => { _extPopupWin = null })

  // Close when the MAIN WINDOW regains focus — this is the reliable "click
  // outside the popup" signal.  We delay registration so that the focus
  // transfer from main→popup during window creation doesn't trigger it.
  let _focusHandler: (() => void) | null = null
  const registerClose = () => {
    if (popup.isDestroyed()) return
    _focusHandler = () => {
      if (popup && !popup.isDestroyed()) popup.close()
      _focusHandler = null
    }
    win.once('focus', _focusHandler)
  }
  const t = setTimeout(registerClose, 900)

  popup.once('closed', () => {
    clearTimeout(t)
    if (_focusHandler) { win.removeListener('focus', _focusHandler); _focusHandler = null }
  })
}

// ── Pop-out floating window ───────────────────────────────────────────────────
let popoutWin: BrowserWindow | null = null
let popoutView: BrowserView | null = null
// The tab whose own BrowserView is living in the pop-out window right now.
let popoutTab: Tab | null = null
let popoutUnhook: (() => void) | null = null

const POPOUT_CHROME_HTML = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
:root{--accent:#BEDE91;--bg:#0D1015;--surface:#13171E;--border:#303B49;--muted:#9BA9BA;--text:#E8EDF4}
html,body{background:var(--bg);font-family:Inter,'Segoe UI',system-ui,sans-serif;overflow:hidden;height:36px;color:var(--text);border-radius:12px 12px 0 0}
.bar{display:flex;align-items:center;height:36px;background:var(--surface);border-bottom:1px solid var(--border);gap:2px;padding:0 6px;-webkit-app-region:drag;user-select:none;border-radius:12px 12px 0 0}
.no-drag{-webkit-app-region:no-drag}
button{-webkit-app-region:no-drag;background:transparent;border:none;color:var(--muted);cursor:pointer;width:24px;height:24px;display:flex;align-items:center;justify-content:center;border-radius:7px;font-size:12px;transition:background .12s,color .12s;flex-shrink:0}
button:hover{color:var(--text);background:rgba(255,255,255,.08)}
button:disabled{opacity:.3;cursor:default}
button:disabled:hover{background:none;color:var(--muted)}
#close:hover{color:#0D1015;background:#F38E99}
.badge{font-size:8px;color:var(--accent);border:1px solid var(--accent);padding:1px 5px;border-radius:5px;letter-spacing:.06em;flex-shrink:0;line-height:14px;margin-right:2px}
.url{flex:1;font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 6px;font-family:'JetBrains Mono',Consolas,monospace}
.sep{width:1px;height:16px;background:var(--border);flex-shrink:0;margin:0 2px}
.active{color:var(--accent)!important}
</style></head>
<body><div class="bar">
  <span class="badge no-drag">PIP</span>
  <button id="back" class="no-drag" title="Back">&#9664;</button>
  <button id="fwd" class="no-drag" title="Forward">&#9654;</button>
  <button id="reload" class="no-drag" title="Reload">&#8635;</button>
  <span class="url" id="url-disp">Loading&#8230;</span>
  <button id="trans" class="no-drag" title="Transparency">&#9711;</button>
  <button id="pin" class="no-drag active" title="Toggle always-on-top">&#128204;</button>
  <div class="sep no-drag"></div>
  <button id="focus" class="no-drag" title="Back to browser (focus)">&#10697;</button>
  <button id="main" class="no-drag" title="Put back as a tab">&#8599;</button>
  <div class="sep no-drag"></div>
  <button id="min" class="no-drag" title="Minimize">&#9472;</button>
  <button id="max" class="no-drag" title="Maximize">&#9723;</button>
  <button id="close" class="no-drag" title="Close pop-out (page returns to its tab)">&#10005;</button>
</div>
<script>
const a=window.dhurtaPip;
if(a){
  document.getElementById('back').onclick=()=>a.goBack();
  document.getElementById('fwd').onclick=()=>a.goForward();
  document.getElementById('reload').onclick=()=>a.reload();
  document.getElementById('close').onclick=()=>a.close();
  document.getElementById('main').onclick=()=>a.openInMain();
  document.getElementById('focus').onclick=()=>a.focusMain();
  document.getElementById('min').onclick=()=>a.minimize();

  const maxBtn=document.getElementById('max');
  maxBtn.onclick=()=>a.toggleMaximize();
  a.onMaximizeState(isMax=>{
    maxBtn.innerHTML=isMax?'&#10064;':'&#9723;';
    maxBtn.title=isMax?'Restore':'Maximize';
  });

  let pinned=true;
  const pinBtn=document.getElementById('pin');
  pinBtn.onclick=()=>{pinned=!pinned;a.setAlwaysOnTop(pinned);pinBtn.className='no-drag'+(pinned?' active':'')};

  const transVals=[1,0.85,0.68,0.5];
  let transIdx=0;
  const transBtn=document.getElementById('trans');
  transBtn.onclick=()=>{
    transIdx=(transIdx+1)%transVals.length;
    a.setOpacity(transVals[transIdx]);
    transBtn.className='no-drag'+(transIdx>0?' active':'');
    transBtn.title='Opacity: '+Math.round(transVals[transIdx]*100)+'%';
  };

  a.onUrlChanged(u=>{const el=document.getElementById('url-disp');el.textContent=u;el.title=u});
  a.onTitleChanged(t=>{document.title=t});
  a.onNavState(s=>{
    document.getElementById('back').disabled=!s.canGoBack;
    document.getElementById('fwd').disabled=!s.canGoForward;
  });
}
</script></body></html>`

interface DownloadRecord {
  id: string
  filename: string
  url: string
  savePath: string
  totalBytes: number
  receivedBytes: number
  percent: number   // 0-100, or -1 when size unknown
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted'
  startTime: number
  speed?: number    // bytes/sec, smoothed EMA
}

// Some failure modes (a dead SOCKS proxy in particular) make Chromium retry
// the same navigation many times within a couple seconds, each retry firing
// its own did-fail-load. Re-triggering wc.loadFile(offlinePage) on every one
// of those races multiple competing navigations against each other and, in
// the renderer, fires far more extra did-start-loading events than the
// single-shot suppress flag in ConnectionTroubleBanner.tsx can account for —
// wiping the error banner it had just shown. Debounce so a burst of retries
// for the same tab+URL only triggers the offline-page swap once.
const _lastFailShown = new Map<number, { url: string; at: number }>()
const FAIL_DEBOUNCE_MS = 1500
// Ghost tabs on the waiting page → the address to load once Tor is up.
const _waitingForTor = new Map<number, string>()

const downloads    = new Map<string, DownloadRecord>()
const downloadItems = new Map<string, DownloadItem>()  // live item refs for pause/resume/cancel
// Speed tracking: last snapshot per download id
const _dlLastBytes = new Map<string, number>()
const _dlLastMs    = new Map<string, number>()

interface Tab {
  id: number
  view: BrowserView
  url: string
  title: string
  favicon: string
  loading: boolean
  ghost: boolean
  jsDisabled: boolean
  pinned: boolean
  muted: boolean
  playing: boolean
  groupId: number | null
  readerMode: boolean
  requests: RequestEntry[]
  // Storage container this tab lives in (null = shared persist:default session).
  // Fixed for the tab's lifetime: a BrowserView's session can't be swapped.
  containerId: number | null
}

interface TabGroup {
  id: number
  name: string
  color: string
  collapsed: boolean
}

interface RequestEntry {
  id: string
  method: string
  url: string
  type: string
  timestamp: number
  status?: number
  responseStart?: number
  end?: number
  size?: number
  mimeType?: string
  fromCache?: boolean
  ip?: string
  error?: string
}

let tabIdCounter = 1
const tabs = new Map<number, Tab>()
let groupIdCounter = 1
const tabGroups = new Map<number, TabGroup>()
let activeTabId = -1
let currentPanelWidth = 0
let warmthLevel = 0  // 0-100; applied as sepia+brightness filter to every BrowserView page


// Warmth is now managed by webviewPreload.js via ipcRenderer.
// Main process only needs to push level changes to each tab's webContents.
function applyWarmthToWebContents(wc: Electron.WebContents) {
  if (wc.isDestroyed()) return
  wc.send('display:warmthChanged', warmthLevel)
}

// Gesture flags — cached from DB so we don't hit SQLite on every wheel event.
// Updated immediately when the user changes settings.
let gesturePinchZoom = true   // pinch-out (zoom in) via trackpad
let gestureSwipe     = true   // two-finger horizontal swipe → back / forward

// Bridge (browser-to-browser connect)
let bridgeServer: http.Server | null = null
let bridgeCode: string | null = null

// Layout constants (Figma "02 Browser chrome"):
//   TitleBar 32 + TabBar 34 + URLBar 40 = 106px above the page,
//   Dev status bar 22px below it. The renderer reports the measured values via
// layout:setChromeHeight; these are only the baseline until it does.
const CHROME_HEIGHT = 106
const STATUS_BAR_HEIGHT = 22

// Dismissible banners (security warnings, update notices, the Ghost bootstrap
// progress bar, the connection-trouble card) render BELOW the URL bar and
// ABOVE the BrowserView, adding variable extra height that CHROME_HEIGHT alone
// doesn't know about. Since the BrowserView is a native layer that always
// paints above the HTML chrome regardless of z-index, any banner taller than
// the static 115px reservation gets silently painted over and hidden — the
// renderer measures its own actual chrome height (see App.tsx's ResizeObserver
// on contentAreaRef) and reports it here via layout:setChromeHeight so
// getTabBounds() can react to it instead of assuming a fixed value.
let dynamicChromeHeight = CHROME_HEIGHT
// Measured left edge of the content area (sidebar + open panel); -1 until the renderer reports it.
let dynamicContentLeft = -1
// Space reserved below the page (the dev status bar); 0 while it is hidden (video fullscreen).
let dynamicContentBottom = STATUS_BAR_HEIGHT

/**
 * Chrome's reserved shortcuts: the browser handles these even while a page has
 * focus, and the page never sees them (new/close tab, cycle tabs, reopen tab,
 * new private window).
 */
function _isReservedShortcut(i: Electron.Input): boolean {
  if (i.meta || i.alt || !i.control) return false
  const k = i.key.length === 1 ? i.key.toLowerCase() : i.key
  if (i.shift) return k === 't' || k === 'n' || k === 'Tab'
  return k === 't' || k === 'w' || k === 'Tab'
}

/** Validates a page-relayed shortcut ('shortcut:page') before it reaches the chrome. */
function _pageShortcut(raw: unknown): { key: string; code: string; ctrl: boolean; shift: boolean; alt: boolean } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.key !== 'string' || r.key.length > 16 || typeof r.code !== 'string' || r.code.length > 24) return null
  const out = { key: r.key, code: r.code, ctrl: r.ctrl === true, shift: r.shift === true, alt: r.alt === true }
  const k = out.key.length === 1 ? out.key.toLowerCase() : out.key
  const ok =
    (k === 'F5' && !out.alt && !out.shift) ||
    ((k === 'F11' || k === 'F12') && !out.ctrl && !out.alt && !out.shift) ||
    (out.alt && !out.ctrl && !out.shift && (k === 'ArrowLeft' || k === 'ArrowRight')) ||
    (out.ctrl && !out.alt && (out.shift
      ? ['k', 'a', 'r', 'Delete', '+'].includes(k)
      : ['l', 'k', 'h', 'b', 'j', 'f', 'r', 'u', 'p', '=', '+', '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(k)))
  return ok ? out : null
}

/**
 * Chrome overlays (command palette, tab search) are drawn by the React layer,
 * which sits *under* the page's BrowserView. While one is open the page view is
 * detached and the renderer shows a snapshot of it instead.
 */
let overlayOpen = false
async function setChromeOverlay(open: boolean): Promise<string | null> {
  const win = getMainWindow()
  const tab = tabs.get(activeTabId)
  if (!win || win.isDestroyed()) return null
  const isWebPage = !!tab && !isNewTabUrl(tab.url) && !DHURTA_INTERNAL_PAGES.has(tab.url) && !tab.view.webContents.isDestroyed()
  if (open) {
    if (overlayOpen) return null
    overlayOpen = true
    if (!isWebPage || !win.getBrowserViews().includes(tab!.view)) { win.webContents.focus(); return null }
    let shot: string | null = null
    try {
      const img = await tab!.view.webContents.capturePage()
      if (!img.isEmpty()) shot = 'data:image/jpeg;base64,' + img.toJPEG(70).toString('base64')
    } catch { /* snapshot is cosmetic */ }
    if (overlayOpen) {
      win.removeBrowserView(tab!.view)
      win.webContents.focus()   // so the overlay's input gets the keystrokes
    }
    return shot
  }
  if (!overlayOpen) return null
  overlayOpen = false
  if (isWebPage && popoutTab?.id !== tab!.id && !win.getBrowserViews().includes(tab!.view)) {
    attachTabView(win, tab!)
  }
  return null
}

/**
 * Pages are native views drawn above the React interface, so an attached page
 * would cover the lock screen. This is the only place that puts one in the main
 * window, and it refuses while the lock screen is up.
 */
let lockScreenUp = false
const isLocked = () => isLockEnabled() && !_sessionUnlocked
function attachTabView(win: BrowserWindow, tab: Tab): void {
  if (lockScreenUp || isLocked()) return
  unpark(tab.view)
  win.addBrowserView(tab.view)
  tab.view.setBounds(getTabBounds(win))
  tab.view.setAutoResize({ width: true, height: true })
}
function setLockScreen(up: boolean): void {
  lockScreenUp = up
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return
  if (up) {
    playerWindowFor()?.close()
    if (popoutWin && !popoutWin.isDestroyed()) popoutWin.close()
    for (const v of win.getBrowserViews()) win.removeBrowserView(v)
    win.webContents.focus()
  } else if (!isLocked()) {
    showTab(activeTabId)
  }
}

function getTabBounds(win: BrowserWindow) {
  // setBounds() and getBounds() both use logical (device-independent) pixels on
  // all platforms — no DPI scaling needed. The original bug was getContentSize()
  // returning wrong values; getBounds() is correct and must NOT be multiplied by
  // the display scaleFactor.
  const { width: w, height: h } = win.getBounds()
  const x = dynamicContentLeft >= 0 ? dynamicContentLeft : 64 + currentPanelWidth
  return {
    x,
    y: dynamicChromeHeight,
    width:  Math.max(100, w - x),
    height: Math.max(100, h - dynamicChromeHeight - dynamicContentBottom),
  }
}

// Internal dhurta:// pages that render as React components — BrowserView is hidden for these.
const DHURTA_INTERNAL_PAGES = new Set([
  'dhurta://newtab', 'dhurta://history', 'dhurta://downloads', 'dhurta://bookmarks', 'dhurta://omni', 'dhurta://privacy', 'dhurta://update', 'dhurta://settings',
])

// Tab title + favicon for each internal page — shared by tab:create (opening a
// page straight into a new tab) and nav:loadURL (navigating an existing tab).
const _svgFavicon = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
const _ico = (inner: string, color = '#BEDE91') =>
  _svgFavicon(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`)
const INTERNAL_PAGE_META: Record<string, { title: string; favicon: string }> = {
  'dhurta://newtab':    { title: 'New Tab',   favicon: '' },
  'dhurta://history':   { title: 'History',   favicon: _ico('<circle cx="8" cy="8" r="6.5"/><path d="M8 4.5v3.5l2.5 1.5"/>') },
  'dhurta://downloads': { title: 'Downloads', favicon: _ico('<line x1="8" y1="2" x2="8" y2="11"/><polyline points="4.5,7.5 8,11.5 11.5,7.5"/><line x1="2" y1="14" x2="14" y2="14"/>') },
  'dhurta://bookmarks': { title: 'Bookmarks', favicon: _ico('<path d="M3 2h10v12l-5-3-5 3V2z"/>') },
  'dhurta://omni':      { title: 'Dhurta Omni — Privacy', favicon: _ico('<path d="M8 1.5L2 4v4c0 3 2.5 5.5 6 6.5 3.5-1 6-3.5 6-6.5V4L8 1.5z"/><circle cx="8" cy="7.5" r="1.6" fill="#BEDE91"/>') },
  'dhurta://privacy':   { title: 'Privacy Policy', favicon: _ico('<circle cx="8" cy="8" r="6.5"/><line x1="8" y1="5" x2="8" y2="9"/><circle cx="8" cy="11" r="0.6" fill="#EBC084"/>', '#EBC084') },
  'dhurta://settings':  { title: 'Settings',  favicon: _ico('<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v1.8M8 12.7v1.8M14.5 8h-1.8M3.3 8H1.5M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3M12.6 12.6l-1.3-1.3M4.7 4.7 3.4 3.4"/>', '#85C8BD') },
  'dhurta://update':    { title: 'Updates',   favicon: _ico('<path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1"/><polyline points="13.5,2 13.5,5 10.5,5"/>', '#85C8BD') },
}

function isNewTabUrl(url: string) {
  return !url || url === 'about:blank' || url === '' || DHURTA_INTERNAL_PAGES.has(url)
}

function getSecurityFlag(key: string): boolean {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as any
    return row?.value === 'true'
  } catch { return false }
}

function getSearchUrl(query: string): string {
  const q = encodeURIComponent(query)
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('searchEngine') as any
    const engine = row?.value ?? 'google'
    const customRow = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('searchEngineCustomUrl') as any
    const customUrl = customRow?.value ?? ''
    switch (engine) {
      case 'brave':      return `https://search.brave.com/search?q=${q}`
      case 'google':     return `https://www.google.com/search?q=${q}`
      case 'bing':       return `https://www.bing.com/search?q=${q}`
      case 'duckduckgo': return `https://duckduckgo.com/?q=${q}`
      case 'custom':     return customUrl ? customUrl.replace('%s', query) : `https://search.brave.com/search?q=${q}`
      default:           return `https://search.brave.com/search?q=${q}`
    }
  } catch { return `https://www.google.com/search?q=${q}` }
}


function codeToPort(code: string): number {
  return 40000 + (parseInt(code, 10) % 20000)
}


async function createBrowserView(ghost: boolean, containerId: number | null = null): Promise<{ view: BrowserView }> {
  // Ghost = isolated in-memory session (nothing persists to disk), routed through
  // the bundled Tor binary so traffic — including DNS, via SOCKS5 remote resolution —
  // exits via the Tor network instead of the real ISP connection.
  // Otherwise the tab lives in its storage container's partition (persist:default
  // when containerId is null). Ghost always wins over a container.
  const partition = ghost ? `memory:ghost-${Date.now()}` : partitionForContainer(containerId)
  const sess = session.fromPartition(partition)
  if (!ghost && containerId) await wireContainerSession(containerId)

  const antiFP = ghost || getSecurityFlag('security_antiFingerprint')
  const blockWebRTC = ghost || getSecurityFlag('security_blockWebRTC')

  // Session hardening is owned by the net layer (net/sessions.ts / net/index.ts).
  // Ghost sessions only ever use Tor; their requests wait until it is up. Normal sessions get anti-fingerprint hardening
  // + VPN/direct proxy per current settings. MUST be awaited — setProxy hands off
  // to the network service asynchronously, and a caller that navigates immediately
  // (tab:duplicate) would otherwise fire the first request before the proxy is
  // wired up, leaking the real IP/DNS.
  const ctx = netContext()
  if (ghost) await openGhostSession(ctx, sess)
  else       await hardenNormalSession(ctx, sess)

  sess.cookies.on('changed', (_e, _cookie, _cause, _removed) => {})

  const additionalArguments: string[] = []
  if (ghost) additionalArguments.push('--ghost')
  if (antiFP) additionalArguments.push('--anti-fingerprint')
  if (blockWebRTC) additionalArguments.push('--block-webrtc')

  const view = new BrowserView({
    webPreferences: {
      preload: require('path').join(__dirname, 'webviewPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      session: sess,
      webSecurity: true,
      additionalArguments,
      // Allow PDF viewer and local file access
      plugins: true,
    },
  })

  // WebRTC IP handling policy — Chromium-level enforcement that prevents the
  // network stack from gathering ICE candidates with the real IP. The JS-side
  // RTCPeerConnection block in webviewPreload.js stops page code from calling
  // the API, but without this policy Chromium's internal ICE agent can still
  // leak real IPs in STUN/TURN candidates before JS even runs.
  const webrtcPolicy = webRTCPolicyFor(ghost, blockWebRTC)
  if (webrtcPolicy !== 'default') {
    view.webContents.setWebRTCIPHandlingPolicy(webrtcPolicy)
  }

  if (ghost) await forceUtc(view.webContents)

  markAsPage(view.webContents)
  return { view }
}

// Guards win.webContents.send() against "Object has been destroyed" crashes.
// The main window captured at attachViewEvents() time can be destroyed later
// (e.g. app closing while a tab is still loading), so always check first.
/** Tell the window's own switches that ad blocking was changed elsewhere. */
function adsChanged(): void {
  const win = getMainWindow()
  if (win) safeSend(win, 'ads:changed')
}
function setAdBlock(on: boolean): void {
  getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('security_adBlocker', String(on))
  adsChanged()
}
/** Switch blocking for one site and reload the tab in front if it shows it. */
function setAdBlockForSite(site: string, on: boolean): void {
  const tab = tabs.get(activeTabId)
  setAdsOff(site, !on, !!tab?.ghost)
  closeAdCard()
  adsChanged()
  if (tab && siteOf(tab.url) === site) setTimeout(() => { if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reload() }, 50)
}
function adBlockStatus() {
  const tab = tabs.get(activeTabId)
  const site = tab ? siteOf(tab.url) : ''
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('security_adBlocker') as { value: string } | undefined
  return {
    on: row?.value === 'true', ghost: !!tab?.ghost, site, siteOff: isAdsOff(site, !!tab?.ghost),
    neverHere: NO_AD_BLOCKING.test(site), blocked: tab && site ? blockedOnPage(tab.view.webContents) : 0, sites: adsOffSites(),
  }
}

function safeSend(win: BrowserWindow, channel: string, ...args: unknown[]): void {
  if (!win.isDestroyed()) win.webContents.send(channel, ...args)
}

// Per-tab console warnings/errors (last 50 since the last top-level navigation),
// read by the AI panel's "Inject page console errors".
interface ConsoleEntry { level: 'warning' | 'error'; message: string; source: string; line: number; timestamp: number }
const consoleLogs = new Map<number, ConsoleEntry[]>()

const permissionDeps: PermissionDeps = {
  tabFor: wc => {
    if (!wc) return undefined
    const all = [...tabs.values(), ...(popoutTab ? [popoutTab] : [])]
    return all.find(t => !t.view.webContents.isDestroyed() && t.view.webContents.id === wc.id)
  },
  antiFingerprint: () => getSecurityFlag('security_antiFingerprint'),
  getSetting: key => (getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null,
  setSetting: (key, value) => { getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value) },
  notify: req => { const w = getMainWindow(); if (w) safeSend(w, 'permission:notify', req) },
}

function attachViewEvents(tab: Tab) {
  const win = getMainWindow()
  if (!win) return

  const wc = tab.view.webContents
  _attachNetCapture(wc.session)

  // Fires when the user clicks into the page. The renderer uses it to close an
  // unpinned side panel ("click anywhere else to dismiss") — the page lives in
  // a native BrowserView, so DOM mousedown listeners in the chrome never see it.
  wc.on('focus', () => { const w = getMainWindow(); if (w) safeSend(w, 'view:focused', tab.id) })

  consoleLogs.set(tab.id, [])
  wc.on('console-message', ({ level, message, lineNumber, sourceId }) => {
    if (level !== 'warning' && level !== 'error') return
    const list = consoleLogs.get(tab.id)
    if (!list) return
    list.push({ level, message: String(message).slice(0, 2000), source: sourceId, line: lineNumber, timestamp: Date.now() })
    if (list.length > 50) list.shift()
  })
  wc.on('did-navigate', () => {
    consoleLogs.set(tab.id, [])
    safeSend(win, 'tab:hasVideo', { id: tab.id, hasVideo: false })
  })
  // Embedded players run in iframes our page script never sees; probe on play.
  wc.on('media-started-playing', () => {
    _probePipFrames(wc).then(p => {
      if (p.some(x => x.score > 0)) safeSend(win, 'tab:hasVideo', { id: tab.id, hasVideo: true })
    }).catch(() => {})
  })
  wc.once('destroyed', () => consoleLogs.delete(tab.id))

  // Screen warmth overlay is now managed by webviewPreload.js (ipcRenderer-based).
  // It fetches the current level on load and listens for 'display:warmthChanged' pushes.

  // Disable trackpad pinch-to-zoom. Pinch zoom changes the visual viewport scale,
  // which makes window.innerWidth appear smaller to the page → responsive sites
  // switch to mobile breakpoints even though the window is full-width.
  // Keyboard zoom (Ctrl+/-) still works because it goes through setZoomFactor(),
  // which is separate from the visual zoom level clamped here.
  // Needs a live page, so it is set again on each one.
  wc.on('dom-ready', () => { wc.setVisualZoomLevelLimits(1, 1).catch(() => {}) })

  wc.on('did-start-loading', () => {
    tab.loading = true
    tab.requests = []
    // Navigation clears reader mode — the overlay no longer exists on the new page
    if (tab.readerMode) {
      tab.readerMode = false
      safeSend(win, 'tab:readerChanged', { id: tab.id, readerMode: false })
    }
    safeSend(win, 'tab:loadStart', tab.id)
  })

  wc.on('did-stop-loading', () => {
    tab.loading = false
    const waitingFor = wc.getURL().includes('torConnecting.html') ? _waitingForTor.get(tab.id) : undefined
    tab.url = waitingFor ?? wc.getURL()
    tab.title = wc.getTitle()

    // Electron's BrowserView has a race between setBounds (compositor path) and
    // the page's first CSS layout pass. The compositor update arrives too late,
    // so responsive sites pick mobile breakpoints because they see a zero-width
    // viewport. The fix: use the DevTools Protocol directly via
    // enableDeviceEmulation to explicitly tell the renderer its correct
    // dimensions, then immediately release the override with
    // disableDeviceEmulation. This is identical to what Chrome does internally
    // when you toggle the DevTools Device Toolbar off — it forces a full
    // viewport recalculation at the correct size. The 50 ms delay gives the
    // compositor time to commit the intermediate override before we release it,
    // ensuring the renderer re-reads the actual frame dimensions (which
    // setBounds already set correctly). No visual flicker occurs because this
    // runs after the page has already painted.
    const currentWin = getMainWindow()
    if (currentWin && !isNewTabUrl(tab.url)) {
      const b = getTabBounds(currentWin)
      try {
        wc.enableDeviceEmulation({
          screenPosition: 'desktop',
          screenSize: { width: b.width, height: b.height },
          viewPosition: { x: 0, y: 0 },
          viewSize: { width: b.width, height: b.height },
          deviceScaleFactor: 0,
          scale: 1,
        })
        setTimeout(() => {
          if (!wc.isDestroyed()) wc.disableDeviceEmulation()
        }, 50)
      } catch (_) {}
    }

    safeSend(win, 'tab:loadStop', {
      id: tab.id,
      url: tab.url,
      title: tab.title,
    })

    if (!tab.ghost && tab.url && !tab.url.startsWith('dhurta://')) {
      addHistory(tab.url, tab.title, tab.favicon)
    }
  })

  attachStoreButtons(wc)
  watchAdTrouble(wc, {
    ghost: tab.ghost,
    isActive: () => activeTabId === tab.id && tabs.has(tab.id),
    show: card => showConnTroublePopup({ ...card }),
    hide: () => { if (_connTroublePopupData?.kind === 'ads') hideConnTroublePopup() },
    changed: adsChanged,
  })



  wc.on('page-title-updated', (_e, title) => {
    tab.title = title
    safeSend(win, 'tab:titleChanged', { id: tab.id, title })
  })

  wc.on('page-favicon-updated', (_e, favicons) => {
    if (favicons[0]) {
      tab.favicon = favicons[0]
      safeSend(win, 'tab:faviconChanged', { id: tab.id, favicon: favicons[0] })
    }
  })

  wc.on('render-process-gone', (_e, details) => {
    console.error(`[Dhurta] Tab renderer crashed (tab ${tab.id}):`, JSON.stringify(details))
    if (wc.isDestroyed()) return
    const crashPage = path.join(__dirname, 'offline.html')
    wc.loadFile(crashPage, { query: { code: 'CRASH', url: wc.getURL() || '' } }).catch(() => {
      if (wc.isDestroyed()) return
      wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
        `<html style="background:#0D1015;color:#E8EDF4;font-family:Inter,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%">` +
        `<div style="font-size:12px;font-weight:600;letter-spacing:.18em;color:#9BA9BA;margin-bottom:12px">DHURTA</div>` +
        `<div style="font-size:18px;margin-bottom:8px">Tab crashed — ${details.reason}</div>` +
        `<button onclick="location.reload()" style="background:#BEDE91;border:0;border-radius:8px;color:#0D1015;padding:9px 22px;font:600 13px Inter,system-ui,sans-serif;cursor:pointer">↺ Reload</button>` +
        `</html>`
      )).catch(() => {})
    })
    safeSend(win, 'tab:loadError', { id: tab.id, code: -2, desc: 'Renderer crashed', url: '' })
  })

  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    // -3 = ERR_ABORTED (user navigated away) — not a real error.
    // isMainFrame=false = sub-resource (ad/tracker blocked by ad-blocker) — not a page error.
    if (code === -3 || !isMainFrame) return
    if (wc.isDestroyed()) return
    // Ghost page asked for before Tor was up: wait here, then load it.
    if (tab.ghost && code === -20 && !isTorReady()) {
      _waitingForTor.set(tab.id, url)
      wc.loadFile(path.join(__dirname, 'torConnecting.html')).catch(() => {})
      ensureTor().then(ready => {
        if (_waitingForTor.get(tab.id) !== url) return
        _waitingForTor.delete(tab.id)
        if (wc.isDestroyed() || !wc.getURL().includes('torConnecting.html')) return
        if (ready) wc.loadURL(url).catch(() => {})
        else wc.loadFile(path.join(__dirname, 'offline.html'), { query: { code: '-130', url } }).catch(() => {})
      })
      return
    }
    safeSend(win, 'tab:loadError', { id: tab.id, code, desc, url })

    // A dead proxy makes Chromium retry the same navigation several times a
    // second — only swap in the offline page for the first of a burst, so we
    // don't race multiple competing loadFile() navigations against each other
    // (see _lastFailShown comment above).
    const last = _lastFailShown.get(tab.id)
    const now = Date.now()
    if (last && last.url === url && now - last.at < FAIL_DEBOUNCE_MS) return
    _lastFailShown.set(tab.id, { url, at: now })

    const offlinePage = path.join(__dirname, 'offline.html')
    wc.loadFile(offlinePage, { query: { code: String(code), url: url || '' } }).catch(() => {
      if (wc.isDestroyed()) return
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
      wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
        `<html style="background:#0D1015;color:#E8EDF4;font-family:Inter,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%">` +
        `<div style="font-size:12px;font-weight:600;letter-spacing:.18em;color:#9BA9BA;margin-bottom:12px">DHURTA</div>` +
        `<div style="font-size:18px;margin-bottom:8px">No internet connection</div>` +
        `<div style="font-size:11px;color:#9BA9BA;margin-bottom:20px;font-family:'JetBrains Mono',Consolas,monospace">${esc(url || '')}</div>` +
        `<button onclick="history.back()" style="background:#BEDE91;border:0;border-radius:8px;color:#0D1015;padding:9px 22px;font:600 13px Inter,system-ui,sans-serif;cursor:pointer">↺ Try Again</button>` +
        `</html>`
      )).catch(() => {})
    })
  })

  // Popup windows: explicitly-sized popups (OAuth, install dialogs, payment flows, etc.)
  // open as real child BrowserWindows with alwaysOnTop so they appear above the BrowserView.
  // Large or unsized opens become new tabs instead.
  wc.setWindowOpenHandler(({ url, features, frameName }) => {
    // The pop-up player, and only when our own preload just asked for it.
    const player = takeArmedPlayer(wc, frameName)
    if (player && url === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: player }
    // Pages may only open web addresses: never files, internal pages or scripts.
    if (!/^(https?|blob):/i.test(url)) return { action: 'deny' }
    // Parse width/height tolerantly — some sites use "width = 600" with spaces
    const fw = parseInt(features.replace(/\s/g, '').match(/width=(\d+)/i)?.[1] ?? '0', 10)
    const fh = parseInt(features.replace(/\s/g, '').match(/height=(\d+)/i)?.[1] ?? '0', 10)
    // Treat any explicitly-sized window smaller than 1400×900 as a popup
    const isPopup = fw > 0 && fh > 0 && fw < 1400 && fh < 900
    if (isPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          // No parent — child windows on Windows are constrained inside the parent
          // and can't be dragged freely. alwaysOnTop makes it float above the BrowserView.
          width: fw, height: fh,
          alwaysOnTop: true,
          movable: true,
          resizable: true,
          autoHideMenuBar: true,
          frame: true,
          webPreferences: {
            preload: path.join(__dirname, 'webviewPreload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            session: tab.view.webContents.session,
          },
        },
      }
    }
    // Carry the triggering tab's ghost flag so a link that opens in a new tab
    // from inside Ghost Mode stays inside Ghost Mode — without this, a plain
    // target="_blank" link (anything not matching the small-popup-size check
    // above) silently created a NORMAL tab with the real IP/connection, which
    // is a real anonymity leak, not just a UX quirk.
    safeSend(win, 'tab:openUrl', { url, ghost: tab.ghost, containerId: tab.containerId })
    return { action: 'deny' }
  })

  // Attach right-click context menu to any popup created via setWindowOpenHandler
  wc.on('did-create-window', (popupWin, { frameName }) => {
    markAsPage(popupWin.webContents)
    if (attachPlayerWindow(wc, popupWin, frameName, {
      onOpen: title => { const w = getMainWindow(); if (w) safeSend(w, 'pip:opened', title) },
      onClose: () => { const w = getMainWindow(); if (w) safeSend(w, 'pip:closed') },
      view: tab.view,
      showInBrowser: () => {
        const w = getMainWindow()
        if (!w || w.isMinimized() || !w.isVisible() || overlayOpen || activeTabId !== tab.id || popoutTab?.id === tab.id) return
        if (tabs.has(tab.id) && !isNewTabUrl(tab.url) && !DHURTA_INTERNAL_PAGES.has(tab.url) && !w.getBrowserViews().includes(tab.view)) attachTabView(w, tab)
      },
    })) return
    if (tab.ghost) forceUtc(popupWin.webContents).catch(() => { if (!popupWin.isDestroyed()) popupWin.destroy() })
    // A site's popup may not open further windows of its own.
    popupWin.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) safeSend(win, 'tab:openUrl', { url, ghost: tab.ghost, containerId: tab.containerId })
      return { action: 'deny' }
    })
    popupWin.webContents.on('context-menu', (_e, params) => {
      const items: Electron.MenuItemConstructorOptions[] = []
      if (params.isEditable) {
        if (params.editFlags?.canCut)   items.push({ label: 'Cut',   click: () => popupWin.webContents.cut() })
        if (params.editFlags?.canCopy || params.selectionText)
                                        items.push({ label: 'Copy',  click: () => popupWin.webContents.copy() })
        if (params.editFlags?.canPaste) items.push({ label: 'Paste', click: () => popupWin.webContents.paste() })
        items.push({ type: 'separator' })
      }
      if (params.selectionText && !params.isEditable) {
        items.push({ label: 'Copy', click: () => clipboard.writeText(params.selectionText) })
        items.push({ type: 'separator' })
      }
      if (params.linkURL) {
        items.push({ label: 'Open Link in New Tab', click: () => safeSend(win, 'context-menu:action', { action: 'openInNewTab', url: params.linkURL, ghost: tab.ghost, containerId: tab.containerId }) })
        items.push({ label: 'Copy Link Address',    click: () => clipboard.writeText(params.linkURL) })
        items.push({ type: 'separator' })
      }
      if (params.mediaType === 'image' && params.srcURL) {
        items.push({ label: 'Copy Image Address', click: () => clipboard.writeText(params.srcURL) })
        items.push({ label: 'Save Image As…',     click: () => popupWin.webContents.downloadURL(params.srcURL) })
        items.push({ type: 'separator' })
      }
      items.push({ label: 'Back',    enabled: popupWin.webContents.canGoBack(),    click: () => popupWin.webContents.goBack() })
      items.push({ label: 'Forward', enabled: popupWin.webContents.canGoForward(), click: () => popupWin.webContents.goForward() })
      items.push({ label: 'Reload',  click: () => popupWin.webContents.reload() })
      items.push({ type: 'separator' })
      items.push({ label: 'Inspect', click: () => popupWin.webContents.inspectElement(params.x, params.y) })
      if (items.length === 0) items.push({ label: 'Paste', click: () => popupWin.webContents.paste() })
      Menu.buildFromTemplate(items).popup({ window: popupWin })
    })
  })

  // Zoom sync: keyboard zoom (Ctrl +/-/0) via before-input-event.
  // Pinch-to-zoom via input-event below — we use setZoomFactor (layout zoom) so
  // visualViewport.scale stays at 1 and responsive sites keep their desktop layout.
  wc.on('zoom-changed', (_e, _direction) => {
    // Keep the zoom level indicator in sync when zoom changes by any means.
    setTimeout(() => {
      if (wc.isDestroyed() || win.isDestroyed()) return
      win.webContents.send('zoom:level', { tabId: tab.id, level: wc.getZoomFactor() })
    }, 50)
  })


  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.alt && !input.control && !input.meta && !input.shift && input.code === 'KeyP') {
      e.preventDefault()
      if (tab.id === activeTabId) togglePipForActiveTab()
      return
    }
    // Keys the browser always owns (Chrome's "reserved" set) never reach the page.
    // Everything else is page-first: webviewPreload relays it as 'shortcut:page'
    // only if the page didn't preventDefault() it.
    if (input.type === 'keyDown' && popoutTab?.id !== tab.id && _isReservedShortcut(input)) {
      e.preventDefault()
      safeSend(win, 'shortcut:forward', { key: input.key, code: input.code, ctrl: input.control, shift: input.shift, alt: input.alt })
      return
    }
  })

  // HTTPS-only: intercept in-page link clicks / JS-initiated navigations
  wc.on('will-navigate', (event, navUrl) => {
    const secure = getSecurityFlag('security_httpsOnly') ? httpsUpgrade(navUrl) : null
    if (secure) { event.preventDefault(); wc.loadURL(secure) }
  })

  // HTML5 fullscreen via preload's fullscreenchange listener (more reliable than
  // enter-html-full-screen which sometimes doesn't fire for shadow-DOM video players)
  wc.on('ipc-message-sync', (e, channel, ...args) => {
    if (channel === 'player:arm') e.returnValue = armPlayer(wc, args[0])
  })
  wc.on('ipc-message', (_e, channel, ...args) => {
    const w = getMainWindow()
    if (channel === 'usage:sizes') { recordTimings(wc.id, args[0]); return }
    if (onPlayerMessage(wc, channel, args)) return
    if (channel === 'player:back') {
      closePlayer(wc)
      if (w && tabs.has(tab.id)) { showTab(tab.id); safeSend(w, 'tab:attached', { id: tab.id }); if (w.isMinimized()) w.restore(); w.focus(); w.moveTop() }
      return
    }
    if (channel === 'view:fullscreenEnter') {
      if (!w) return
      tab.view.setAutoResize({ width: false, height: false })
      const { width, height } = w.getBounds()
      tab.view.setBounds({ x: 0, y: 0, width, height })
      w.webContents.send('browser:fullscreen', true)
    } else if (channel === 'view:fullscreenLeave') {
      if (!w) return
      tab.view.setBounds(getTabBounds(w))
      tab.view.setAutoResize({ width: true, height: true })
      w.webContents.send('browser:fullscreen', false)
    } else if (channel === 'pip:opened') {
      w?.webContents.send('pip:opened', args[0] ?? '')
    } else if (channel === 'pip:closed') {
      w?.webContents.send('pip:closed')
    } else if (channel === 'pip:hasVideo') {
      if (w) safeSend(w, 'tab:hasVideo', { id: tab.id, hasVideo: true })
    } else if (channel === 'shortcut:page') {
      // Page-first shortcut the page didn't use — only from the active tab in the main window.
      const sc = _pageShortcut(args[0])
      if (sc && w && tab.id === activeTabId && popoutTab?.id !== tab.id) safeSend(w, 'shortcut:forward', sc)
    }
  })

  // HTML5 video fullscreen — expand BrowserView to cover entire window
  // (kept as belt-and-suspenders alongside the preload ipc-message approach above)
  wc.on('enter-html-full-screen', () => {
    if (win.isDestroyed()) return
    const { width: w, height: h } = win.getBounds()
    tab.view.setAutoResize({ width: false, height: false })
    tab.view.setBounds({ x: 0, y: 0, width: w, height: h })
    safeSend(win, 'browser:fullscreen', true)
    // Re-apply after a short delay in case Chromium layout raced the setBounds call
    setTimeout(() => {
      if (!win.isDestroyed() && !tab.view.webContents.isDestroyed()) {
        const { width: w2, height: h2 } = win.getBounds()
        tab.view.setBounds({ x: 0, y: 0, width: w2, height: h2 })
      }
    }, 150)
    // Inject a brief "Press Esc to exit fullscreen" hint into the page
    wc.executeJavaScript(`
      ;(function(){
        let el = document.getElementById('__dhurta_fs_hint')
        if (el) { el.style.opacity='1'; setTimeout(()=>{ el.style.opacity='0' }, 3000); return }
        el = document.createElement('div')
        el.id = '__dhurta_fs_hint'
        el.style.cssText = 'position:fixed;top:10px;right:12px;z-index:2147483647;background:rgba(0,0,0,.7);color:#fff;font:11px/26px Consolas,monospace;padding:0 12px;border-radius:3px;opacity:1;transition:opacity .6s;pointer-events:auto;cursor:pointer;'
        el.textContent = '✕  Press Esc or F11 to exit fullscreen'
        el.onclick = () => document.exitFullscreen && document.exitFullscreen()
        document.body && document.body.appendChild(el)
        setTimeout(() => { el.style.opacity = '0' }, 3000)
      })()
    `).catch(() => {})
  })

  wc.on('leave-html-full-screen', () => {
    if (win.isDestroyed()) return
    tab.view.setBounds(getTabBounds(win))
    tab.view.setAutoResize({ width: true, height: true })
    safeSend(win, 'browser:fullscreen', false)
    // Remove hint if still visible
    wc.executeJavaScript(`const h=document.getElementById('__dhurta_fs_hint');if(h)h.remove()`).catch(()=>{})
  })

  wc.on('media-started-playing', () => {
    tab.playing = true
    safeSend(win, 'tab:playingChanged', { id: tab.id, playing: true })
  })

  wc.on('media-paused', () => {
    tab.playing = false
    safeSend(win, 'tab:playingChanged', { id: tab.id, playing: false })
  })

  // ── Notification permission prompt ──────────────────────────────────────────
  // One policy for the whole session; see electron/permissions.ts.
  installPermissionPolicy(wc.session, permissionDeps)
  wc.on('did-navigate', () => dropPermissionRequests(tab.id))
  wc.once('destroyed', () => dropPermissionRequests(tab.id))

  // ── CAPTCHA detection ───────────────────────────────────────────────────────
  // Fires after did-stop-loading checks for common CAPTCHA challenge signatures.
  wc.on('did-stop-loading', () => {
    const url = wc.getURL()
    if (!url || url.startsWith('dhurta://')) return
    const title = wc.getTitle().toLowerCase()
    const isCaptcha =
      url.includes('/cdn-cgi/challenge') ||
      url.includes('/cdn-cgi/l/chk_jschl') ||
      url.includes('captcha') ||
      url.includes('google.com/sorry') ||
      title.includes('attention required') ||
      title.includes('just a moment') ||
      title.includes('are you human') ||
      title.includes('checking your browser') ||
      title.includes("i'm not a robot") ||
      title.includes('recaptcha') ||
      title.includes('verify you are human')
    if (isCaptcha) {
      // For Google's sorry page, extract the original blocked URL from the
      // `continue` query param so the renderer can offer alternative actions.
      let blockedUrl: string | undefined
      try {
        const parsed = new URL(url)
        const cont = parsed.searchParams.get('continue')
        if (cont) blockedUrl = decodeURIComponent(cont)
      } catch (_) {}
      safeSend(win, 'captcha:detected', { tabId: tab.id, url, title: wc.getTitle(), blockedUrl })
    }
  })

  // ── Answer renderer permission response ────────────────────────────────────
  // Handled below in the main ipcMain.handle block as 'permission:respond'.
  // We expose the pending map via a closure captured on the tab object.

  // Right-click context menu — native OS menu that renders above the BrowserView
  wc.on('context-menu', (_e, params) => {
    const win = getMainWindow()
    if (!win) return

    const items: Electron.MenuItemConstructorOptions[] = []

    // Navigation
    items.push({ label: 'Back',    enabled: wc.canGoBack(),    click: () => wc.goBack() })
    items.push({ label: 'Forward', enabled: wc.canGoForward(), click: () => wc.goForward() })
    items.push({ label: 'Reload',  click: () => wc.reload() })
    items.push({ type: 'separator' })

    // Link actions
    if (params.linkURL) {
      items.push({ label: 'Open Link in New Tab', click: () => safeSend(win, 'context-menu:action', { action: 'openInNewTab', url: params.linkURL, ghost: tab.ghost, containerId: tab.containerId }) })
      items.push({ label: 'Copy Link Address',    click: () => clipboard.writeText(params.linkURL) })
      items.push({ type: 'separator' })
    }

    // Image actions
    if (params.mediaType === 'image' && params.srcURL) {
      items.push({ label: 'Open Image in New Tab', click: () => safeSend(win, 'context-menu:action', { action: 'openInNewTab', url: params.srcURL, ghost: tab.ghost, containerId: tab.containerId }) })
      items.push({ label: 'Copy Image Address',    click: () => clipboard.writeText(params.srcURL) })
      items.push({ label: 'Save Image As…',        click: () => wc.downloadURL(params.srcURL) })
      items.push({ type: 'separator' })
    }

    // Text / clipboard
    if (params.selectionText) {
      items.push({ label: 'Copy', click: () => wc.copy() })
      items.push({
        label: `Search for "${params.selectionText.slice(0, 30)}${params.selectionText.length > 30 ? '…' : ''}"`,
        click: () => {
          const url = getSearchUrl(params.selectionText)
          safeSend(win, 'context-menu:action', { action: 'openInNewTab', url, ghost: tab.ghost, containerId: tab.containerId })
        },
      })
      items.push({ type: 'separator' })
    }

    if (params.isEditable) {
      if (params.editFlags.canCut)   items.push({ label: 'Cut',        click: () => wc.cut() })
      if (params.editFlags.canCopy)  items.push({ label: 'Copy',       click: () => wc.copy() })
      if (params.editFlags.canPaste) items.push({ label: 'Paste',      click: () => wc.paste() })
      items.push({ label: 'Paste and Match Style', click: () => wc.pasteAndMatchStyle() })
      items.push({ label: 'Select All',            click: () => wc.selectAll() })
      items.push({ type: 'separator' })
    }

    // Page actions
    items.push({
      label: 'Save Page As…',
      click: () => wc.savePage(
        path.join(app.getPath('downloads'), (wc.getTitle() || 'page') + '.html'),
        'HTMLComplete'
      ).catch(() => {}),
    })
    items.push({ label: 'Print…',           click: () => wc.print() })
    items.push({ label: 'View Page Source',  click: () => safeSend(win, 'context-menu:action', { action: 'openInNewTab', url: 'view-source:' + wc.getURL(), ghost: tab.ghost, containerId: tab.containerId }) })
    items.push({ type: 'separator' })
    items.push({ label: 'Inspect Element',   click: () => wc.inspectElement(params.x, params.y) })
    items.push({ type: 'separator' })
    items.push({
      label: tab.muted ? 'Unmute Tab' : 'Mute Tab',
      click: () => {
        tab.muted = !tab.muted
        try { wc.setAudioMuted(tab.muted) } catch (_) {}
        safeSend(win, 'tab:muteChanged', { id: tab.id, muted: tab.muted })
      },
    })
    items.push({
      label: 'Add to Bookmarks',
      click: () => {
        const url = wc.getURL()
        const title = wc.getTitle()
        if (url && !isNewTabUrl(url)) {
          try {
            getDb().prepare('INSERT OR IGNORE INTO bookmarks (url, title, favicon) VALUES (?, ?, ?)').run(url, title, '')
            safeSend(win, 'context-menu:action', { action: 'bookmarkAdded' })
          } catch (_) {}
        }
      },
    })

    Menu.buildFromTemplate(items).popup({ window: win })
  })
}

// When a tab has no more back history, "going back" returns to the home page
// by resetting the tab URL and hiding the BrowserView so the React NewTabPage shows.
function goBackOrHome(wc: Electron.WebContents, tabId: number) {
  if (wc.canGoBack()) {
    wc.goBack()
    return
  }
  const tab = tabs.get(tabId)
  if (!tab || isNewTabUrl(tab.url)) return
  tab.url = ''
  tab.title = 'New Tab'
  const win = getMainWindow()
  if (win) {
    win.removeBrowserView(tab.view)
    win.webContents.send('tab:loadStop', { id: tabId, url: '', title: 'New Tab' })
  }
}

function showTab(id: number) {
  const win = getMainWindow()
  if (!win) return

  for (const [, t] of tabs) {
    win.removeBrowserView(t.view)
  }

  const tab = tabs.get(id)
  if (!tab) return

  if (activeTabId !== id) closeAdCard()
  activeTabId = id

  if (!isNewTabUrl(tab.url)) attachTabView(win, tab)
}

const POPOUT_BAR_HEIGHT = 36

// Pop-out moves the tab's real BrowserView into a small always-on-top window —
// same session (Ghost, container, profile), same page state, no reload, video
// keeps playing. While popped out the tab leaves the tab strip; closing the
// pop-out or "Put back" returns it as a tab.
function popOutTab(tabId: number): { success?: boolean; error?: string } {
  const tab = tabs.get(tabId)
  if (!tab || tab.view.webContents.isDestroyed()) return { error: 'No page to pop out' }
  if (isNewTabUrl(tab.url) || DHURTA_INTERNAL_PAGES.has(tab.url)) return { error: 'Internal pages cannot be popped out' }
  const win = getMainWindow()
  if (!win) return { error: 'No browser window' }

  // One pop-out at a time: return the current one first.
  if (popoutTab) returnPoppedTab()

  // Detach from the main window and the tab strip.
  win.removeBrowserView(tab.view)
  tabs.delete(tab.id)
  popoutTab = tab
  popoutView = tab.view
  let nextId = -1
  if (activeTabId === tab.id) {
    const remaining = [...tabs.keys()]
    if (remaining.length) { nextId = remaining[remaining.length - 1]; showTab(nextId) }
    else activeTabId = -1
  }
  safeSend(win, 'tab:detached', { id: tab.id, nextId })

  if (!popoutWin || popoutWin.isDestroyed()) {
    popoutWin = new BrowserWindow({
      width: 480, height: 340, minWidth: 300, minHeight: 180,
      alwaysOnTop: true, frame: false, resizable: true, movable: true,
      hasShadow: true, roundedCorners: true, backgroundColor: '#0D1015',
      title: tab.title || 'Dhurta pop-out',
      webPreferences: { preload: path.join(__dirname, 'popoutPreload.js'), contextIsolation: true, nodeIntegration: false },
    })
    popoutWin.setAlwaysOnTop(true, 'screen-saver')
    popoutWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(POPOUT_CHROME_HTML)}`)
    const pw = popoutWin
    pw.on('resize', () => layoutPopout())
    pw.on('maximize',   () => pw.webContents.send('pip:maximizeState', true))
    pw.on('unmaximize', () => pw.webContents.send('pip:maximizeState', false))
    // Hand the page back BEFORE the window goes away, so its view survives.
    pw.on('close', () => { if (popoutTab) returnPoppedTab() })
    pw.on('closed', () => {
      popoutWin = null
      const mainWin = getMainWindow()
      if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); mainWin.moveTop() }
    })
    pw.webContents.once('did-finish-load', () => sendPopoutState())
  }

  popoutWin.addBrowserView(tab.view)
  tab.view.setAutoResize({ width: false, height: false })
  layoutPopout()

  // Keep the pop-out's bar in sync with the page.
  const wc = tab.view.webContents
  const onNav = () => sendPopoutState()
  const onTitle = (_e: Electron.Event, title: string) => { if (popoutWin && !popoutWin.isDestroyed()) { popoutWin.setTitle(title); popoutWin.webContents.send('pip:titleChanged', title) } }
  wc.on('did-navigate', onNav)
  wc.on('did-navigate-in-page', onNav)
  wc.on('page-title-updated', onTitle)
  popoutUnhook = () => {
    wc.removeListener('did-navigate', onNav)
    wc.removeListener('did-navigate-in-page', onNav)
    wc.removeListener('page-title-updated', onTitle)
  }
  sendPopoutState()
  popoutWin.show()
  popoutWin.focus()
  return { success: true }
}

function layoutPopout() {
  if (!popoutWin || popoutWin.isDestroyed() || !popoutView) return
  const [w, h] = popoutWin.getContentSize()
  popoutView.setBounds({ x: 0, y: POPOUT_BAR_HEIGHT, width: w, height: Math.max(0, h - POPOUT_BAR_HEIGHT) })
}

function sendPopoutState() {
  if (!popoutWin || popoutWin.isDestroyed() || !popoutView || popoutView.webContents.isDestroyed()) return
  const wc = popoutView.webContents
  popoutWin.webContents.send('pip:urlChanged', wc.getURL())
  popoutWin.webContents.send('pip:titleChanged', wc.getTitle())
  popoutWin.webContents.send('pip:navState', { canGoBack: wc.canGoBack(), canGoForward: wc.canGoForward() })
}

/** Move the popped-out page back into the main window as a tab. */
function returnPoppedTab() {
  const tab = popoutTab
  if (!tab) return
  popoutTab = null
  popoutView = null
  popoutUnhook?.(); popoutUnhook = null
  if (popoutWin && !popoutWin.isDestroyed()) {
    try { popoutWin.removeBrowserView(tab.view) } catch (_) {}
  }
  if (tab.view.webContents.isDestroyed()) return
  tabs.set(tab.id, tab)
  tab.url = tab.view.webContents.getURL() || tab.url
  tab.title = tab.view.webContents.getTitle() || tab.title
  showTab(tab.id)
  const win = getMainWindow()
  if (win) {
    safeSend(win, 'tab:attached', { id: tab.id })
    if (win.isMinimized()) win.restore()
  }
}

// Tabs live in persist:default and, for containers, persist:container_<id>.
// session.defaultSession only holds Dhurta's own interface and extension popups,
// so clearing that alone leaves every website's data in place.
async function clearBrowsingData(scope: 'cookies' | 'everything', containers: boolean): Promise<void> {
  if (scope === 'everything') clearUsage()
  const targets = [session.defaultSession, session.fromPartition('persist:default')]
  if (containers) targets.push(...dbGetContainers().map(c => getContainerSession(c.id)))
  await Promise.all(targets.map(async s => {
    if (scope === 'cookies') await s.clearStorageData({ storages: ['cookies'] })
    else {
      await s.clearStorageData()
      await Promise.all([s.clearCache(), s.clearAuthCache(), s.clearHostResolverCache(), s.clearCodeCaches({})])
    }
    s.flushStorageData()
    await s.cookies.flushStore()
  }))
}

// Every non-ghost session that VPN/kill-switch proxy changes must reach:
// the default session, the shared persist:default partition, and each open
// normal tab's session (ghost tabs are excluded — they route through Tor).
function getNonGhostSessions(): Electron.Session[] {
  return [
    session.defaultSession,
    session.fromPartition('persist:default'),
    ...[...tabs.values(), ...(popoutTab ? [popoutTab] : [])]
      .filter(t => !t.ghost && !t.view.webContents.isDestroyed())
      .map(t => t.view.webContents.session),
  ]
}

function getDownloadDir(): string {
  try {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('downloadPath') as any
    if (row?.value && fs.existsSync(row.value)) return row.value
  } catch (_) {}
  return app.getPath('downloads')
}

// Module-level download handler — shared by all sessions (regular + ghost).
// Window is resolved lazily at event-fire time so this works before createWindow().
function _handleWillDownload(_event: Electron.Event, item: DownloadItem) {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) return

  // Auto-save to configured download folder (user-settable, defaults to ~/Downloads).
  // Without setSavePath(), Electron shows a native dialog hidden behind BrowserView.
  const downloadDir  = getDownloadDir()
  const baseFilename = item.getFilename() || 'download'
  let savePath = path.join(downloadDir, baseFilename)
  if (fs.existsSync(savePath)) {
    const ext  = path.extname(baseFilename)
    const base = path.basename(baseFilename, ext)
    let n = 1
    do { savePath = path.join(downloadDir, `${base} (${n++})${ext}`) }
    while (fs.existsSync(savePath))
  }

  // "Ask where to save" — show a synchronous save dialog in place of auto-save
  try {
    const askRow = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('downloadAskWhere') as any
    if (askRow?.value === 'true') {
      const chosen = dialog.showSaveDialogSync(win, {
        title: 'Save File',
        defaultPath: savePath,
        buttonLabel: 'Save',
      })
      if (!chosen) { item.cancel(); return }
      savePath = chosen
    }
  } catch (_) {}

  item.setSavePath(savePath)

  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const record: DownloadRecord = {
    id,
    filename: path.basename(savePath),
    url: item.getURL(),
    savePath,
    totalBytes: item.getTotalBytes(),
    receivedBytes: 0,
    percent: 0,
    state: 'progressing',
    startTime: Date.now(),
  }
  downloads.set(id, record)
  downloadItems.set(id, item)
  win.webContents.send('download:start', { ...record })
  // Mirror to the download popup if it's open
  if (_downloadPopupWin && !_downloadPopupWin.isDestroyed()) {
    _downloadPopupWin.webContents.send('download:start', { ...record })
  }

  item.on('updated', (_e, state) => {
    const w = getMainWindow()
    if (!w) return
    // Distinguish genuinely interrupted from user-paused (both fire as 'interrupted')
    const isPaused = state === 'interrupted' && item.isPaused()
    record.state         = isPaused ? 'paused' : state as 'progressing' | 'interrupted'
    record.receivedBytes = item.getReceivedBytes()
    record.totalBytes    = item.getTotalBytes()
    record.percent       = record.totalBytes > 0
      ? Math.round((record.receivedBytes / record.totalBytes) * 100)
      : -1

    // Speed calculation — exponential moving average (α=0.3) for smoothness
    if (record.state === 'progressing') {
      const now      = Date.now()
      const lastMs   = _dlLastMs.get(id)
      const lastBytes = _dlLastBytes.get(id)
      if (lastMs !== undefined && lastBytes !== undefined) {
        const dt = (now - lastMs) / 1000   // seconds
        if (dt > 0.05) {                   // skip if < 50 ms (no meaningful delta)
          const instant = (record.receivedBytes - lastBytes) / dt
          record.speed  = record.speed !== undefined
            ? 0.3 * instant + 0.7 * record.speed
            : instant
        }
      }
      _dlLastMs.set(id, now)
      _dlLastBytes.set(id, record.receivedBytes)
    } else {
      record.speed = 0
    }

    const upd = {
      id,
      receivedBytes: record.receivedBytes,
      totalBytes:    record.totalBytes,
      state:         record.state,
      percent:       record.percent,
      speed:         record.speed ?? 0,
    }
    w.webContents.send('download:update', upd)
    if (_downloadPopupWin && !_downloadPopupWin.isDestroyed()) {
      _downloadPopupWin.webContents.send('download:update', upd)
    }
  })

  item.once('done', (_e, state) => {
    const w = getMainWindow()
    downloadItems.delete(id)
    _dlLastMs.delete(id)
    _dlLastBytes.delete(id)
    record.state         = state as 'completed' | 'cancelled' | 'interrupted'
    record.savePath      = item.getSavePath()
    record.receivedBytes = item.getReceivedBytes()
    record.percent       = state === 'completed' ? 100 : record.percent
    const done = { id, savePath: record.savePath, state: record.state, percent: record.percent }
    w?.webContents.send('download:done', done)
    if (_downloadPopupWin && !_downloadPopupWin.isDestroyed()) {
      _downloadPopupWin.webContents.send('download:done', done)
    }
  })
}

// Track a session's downloads. Safe to call multiple times with the same session —
// Electron deduplicates event listeners by reference, and _handleWillDownload is a
// stable module-level function, so re-registering is a no-op.
function attachDownloadSession(sess: Electron.Session) {
  sess.on('will-download', _handleWillDownload)
}

// Called unconditionally at registerIpcHandlers() time (BEFORE createWindow).
// The handler resolves getMainWindow() lazily, so no win reference is needed here.
function setupDownloadTracking() {
  attachDownloadSession(session.defaultSession)
  attachDownloadSession(session.fromPartition('persist:default'))
}

// ── Media detection — sniff video responses in BrowserViews ─────────────────
// Reports detected media files/streams to the renderer so the MediaDownload
// banner can offer one-click download. Deduplicates within a 30-second window
// per URL so a looping stream doesn't spam the banner.

const VIDEO_MIME_RE = /^(video\/|audio\/|application\/(x-mpegURL|vnd\.apple\.mpegurl|dash\+xml|x-mpeg))/i
const STREAM_EXT_RE = /\.(m3u8|mpd|ts|mp4|webm|mkv|mov|avi|flv|opus|m4a|m4v)(\?|$)/i

// The Media Downloader's switch. Off by default, and while it is off nothing
// inspects responses, scans pages or runs a download.
let mediaEnabled = false

const _mediaSeenUrls  = new Map<string, number>()   // url → timestamp
const MEDIA_TTL_MS    = 30_000

function _isMediaUrl(url: string): boolean {
  return STREAM_EXT_RE.test(url.split('?')[0].split('#')[0])
}

// ── Network capture (Network + Interceptor panels, status bar) ──────────────
// Electron keeps ONE listener per webRequest event per session, and tabs share
// sessions (persist:default, containers). So capture is wired once per session
// and each request is routed to its tab by webContentsId. Updates are batched
// (~8/s) so a busy page can't flood the renderer with IPC.
const _netSessions = new WeakSet<Electron.Session>()
const _netPending = new Map<string, { tabId: number; entry: RequestEntry }>()
const _netQueue = new Map<number, Map<string, RequestEntry>>()
let _netFlushTimer: ReturnType<typeof setTimeout> | null = null

function _netTabFor(webContentsId: number | undefined): Tab | undefined {
  if (!webContentsId) return undefined
  for (const t of tabs.values()) if (!t.view.webContents.isDestroyed() && t.view.webContents.id === webContentsId) return t
  return undefined
}

function _netQueueUpdate(tabId: number, entry: RequestEntry) {
  let m = _netQueue.get(tabId)
  if (!m) { m = new Map(); _netQueue.set(tabId, m) }
  m.set(entry.id, entry)
  if (_netFlushTimer) return
  _netFlushTimer = setTimeout(() => {
    _netFlushTimer = null
    const win = getMainWindow()
    const batch = [..._netQueue.entries()].map(([id, es]) => ({ tabId: id, entries: [...es.values()] }))
    _netQueue.clear()
    if (win && !win.isDestroyed()) win.webContents.send('interceptor:batch', batch)
  }, 120)
}

function _netHeader(headers: Record<string, string[]> | undefined, name: string): string | undefined {
  if (!headers) return undefined
  for (const k of Object.keys(headers)) if (k.toLowerCase() === name) return headers[k]?.[0]
  return undefined
}

// Called from the media sniffer's onResponseStarted (the session's only slot).
function _netOnResponseStarted(details: Electron.OnResponseStartedListenerDetails) {
  const p = _netPending.get(String(details.id))
  if (!p) return
  p.entry.responseStart = Date.now()
  p.entry.status = details.statusCode
  _netQueueUpdate(p.tabId, p.entry)
}

function _attachNetCapture(sess: Electron.Session) {
  if (_netSessions.has(sess)) return
  _netSessions.add(sess)
  const filter = { urls: ['*://*/*'] }
  sess.webRequest.onSendHeaders(filter, details => {
    const tab = _netTabFor(details.webContentsId)
    if (!tab) return
    const entry: RequestEntry = {
      id: String(details.id), method: details.method, url: details.url,
      type: details.resourceType, timestamp: Date.now(),
    }
    tab.requests.push(entry)
    if (tab.requests.length > 500) tab.requests.shift()
    _netPending.set(entry.id, { tabId: tab.id, entry })
    if (_netPending.size > 2000) _netPending.delete(_netPending.keys().next().value as string)
    _netQueueUpdate(tab.id, entry)
  })
  sess.webRequest.onCompleted(filter, details => {
    const key = String(details.id)
    const p = _netPending.get(key)
    const stated = Number(_netHeader(details.responseHeaders, 'content-length') ?? NaN)
    const from = p ? tabs.get(p.tabId) : _netTabFor(details.webContentsId)
    recordCompleted({
      url: details.url, method: details.method, statusCode: details.statusCode, fromCache: details.fromCache,
      size: isFinite(stated) && stated >= 0 ? stated : undefined,
      page: details.resourceType === 'mainFrame' ? details.url : from?.view.webContents.isDestroyed() === false ? from.view.webContents.getURL() : details.referrer,
      wcId: details.webContentsId, ghost: from?.ghost ?? !sess.storagePath,
    })
    if (!p) return
    _netPending.delete(key)
    const e = p.entry
    e.end = Date.now()
    e.status = details.statusCode
    e.fromCache = details.fromCache
    e.ip = (details as { ip?: string }).ip
    const len = Number(_netHeader(details.responseHeaders, 'content-length'))
    if (isFinite(len) && len >= 0) e.size = len
    const ct = _netHeader(details.responseHeaders, 'content-type')
    if (ct) e.mimeType = ct.split(';')[0].trim()
    _netQueueUpdate(p.tabId, e)
  })
  sess.webRequest.onErrorOccurred(filter, details => {
    const key = String(details.id)
    const p = _netPending.get(key)
    if (!p) return
    _netPending.delete(key)
    p.entry.end = Date.now()
    p.entry.error = details.error.replace(/^net::/, '')
    _netQueueUpdate(p.tabId, p.entry)
  })
}

function _isStreamFragment(url: string): boolean {
  return /(^https?:\/\/[^/]*googlevideo\.com\/)|\/videoplayback\?|[?&](range|rn|sq|rbuf)=|\.(m4s|ts|cmfv|cmfa)(\?|$)|\/(seg|segment|chunk|frag)[-_]?\d+/i.test(url)
}

function _attachMediaSniffSession(sess: Electron.Session) {
  sess.webRequest.onResponseStarted(
    { urls: ['http://*/*', 'https://*/*'] },
    (details) => {
      _netOnResponseStarted(details)
      if (!mediaEnabled) return
      try {
        const ct = (details.responseHeaders?.['content-type']?.[0] || '').toLowerCase()
        const url = details.url
        const isMedia = VIDEO_MIME_RE.test(ct) || (ct === '' && _isMediaUrl(url))
        if (!isMedia) return
        // Adaptive-stream fragments (YouTube's googlevideo chunks, DASH .m4s,
        // HLS .ts segments, byte-range requests) aren't downloadable on their
        // own — the page itself is, via the quality picker.
        if (_isStreamFragment(url)) return
        // De-duplicate
        const now = Date.now()
        const last = _mediaSeenUrls.get(url) || 0
        if (now - last < MEDIA_TTL_MS) return
        _mediaSeenUrls.set(url, now)
        // Prune old entries so the map doesn't grow unbounded
        if (_mediaSeenUrls.size > 200) {
          for (const [k, v] of _mediaSeenUrls) {
            if (now - v > MEDIA_TTL_MS * 4) _mediaSeenUrls.delete(k)
          }
        }
        const win = getMainWindow()
        if (!win || win.isDestroyed()) return
        const tab = [...tabs.values()].find(t => t.view.webContents.id === details.webContentsId)
        win.webContents.send('media:detected', {
          url,
          mimeType: ct || 'video/mp4',
          pageTitle: tab?.title || '',
          pageUrl:   tab?.url   || '',
          tabId:     tab?.id    || -1,
          isStream:  /m3u8|mpd/i.test(url),
        })
      } catch (_) {}
    }
  )
}

function setupMediaDetection() {
  _attachMediaSniffSession(session.defaultSession)
  _attachNetCapture(session.defaultSession) // the browser's own downloads count as data used too
  _attachMediaSniffSession(session.fromPartition('persist:default'))
}

export function saveSession() {
  try {
    // A popped-out tab is still a tab — restore it next launch too.
    const tabsToSave = [...tabs.values(), ...(popoutTab ? [popoutTab] : [])]
      .filter((t) => !t.ghost && !isNewTabUrl(t.url))
      .map((t) => ({ url: t.url, title: t.title, containerId: t.containerId }))
    getDb()
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('sessionTabs', encrypt(JSON.stringify(tabsToSave)))
  } catch (e) {
    console.error('[Dhurta] Failed to save session:', e)
  }
}

export function registerIpcHandlers() {
  installIpcGuard()
  // All security features are STRICTLY off by default — never activate until the user explicitly enables them.
  // INSERT OR IGNORE seeds false rows on first run without overwriting any value the user has set.
  const SECURITY_DEFAULTS: [string, string][] = [
    ['security_autoClean',       'false'],
    ['security_antiFingerprint', 'false'],
    ['security_blockWebRTC',     'false'],
    ['security_ipRotation',      'false'],
    ['security_cookieGuard',     'false'],
    ['security_adBlocker',       'false'],
  ]
  for (const [key, val] of SECURITY_DEFAULTS) {
    getDb().prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, val)
  }

  // ── Network layer ───────────────────────────────────────────────────────────
  // Registers every network IPC handler (ghost:*, tor:*, vpn:*, net:*, omni:check*,
  // security:setIPRotation/rotateProxy) and owns the NEWNYM auto-rotation timer.
  // We supply the hooks it needs into tab state + settings; it stays decoupled.
  const netDeps: NetHostDeps = {
    getNonGhostSessions,
    getTabSession: (tabId?: number) => {
      const tab = tabId != null ? tabs.get(tabId) : tabs.get(activeTabId)
      return tab?.view.webContents.session ?? session.defaultSession
    },
    getMainWindow,
    getSetting: (key: string) => {
      const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as any
      return row?.value ?? null
    },
    setSetting: (key: string, value: string) => {
      getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value)
    },
  }
  registerNetworkLayer(netDeps)

  // Restore persisted warmth level so the setting survives restarts
  const _wRow = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('display_warmth') as any
  if (_wRow?.value) warmthLevel = Math.max(0, Math.min(100, Number(_wRow.value) || 0))

  // Screen warmth — reduces blue light / eye strain by applying sepia+brightness to all pages
  ipcMain.handle('display:setWarmth', (_e, level: number) => {
    warmthLevel = Math.max(0, Math.min(100, Math.round(level)))
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('display_warmth', String(warmthLevel))
    for (const [, tab] of tabs) {
      applyWarmthToWebContents(tab.view.webContents)
    }
  })
  ipcMain.handle('display:getWarmth', () => warmthLevel)

  // Window controls
  ipcMain.handle('window:minimize', () => getMainWindow()?.minimize())
  ipcMain.handle('window:maximize', () => {
    const win = getMainWindow()
    if (!win) return
    win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  ipcMain.handle('window:close', () => getMainWindow()?.close())
  ipcMain.handle('window:isMaximized', () => getMainWindow()?.isMaximized())
  ipcMain.handle('window:getPos', () => getMainWindow()?.getPosition() ?? [0, 0])

  // ── Native popup windows for Download tray and Warmth slider ─────────────
  // BrowserView is a native OS layer above React HTML; the only way to show a
  // popup above it is a child BrowserWindow (same technique Chrome uses for
  // extension popups). The renderer sends button screen coordinates so we
  // position the popup directly below the clicked button.

  ipcMain.handle('popup:showDownloads', (_e, pos: { x: number; y: number }) => {
    const win = getMainWindow()
    if (!win) return
    if (_downloadPopupWin && !_downloadPopupWin.isDestroyed()) {
      _downloadPopupWin.close()
      return
    }
    _downloadPopupWin = _createPopup(
      win, path.join(__dirname, 'downloadPopup.html'), 320, 420, pos.x, pos.y
    )
    _downloadPopupWin.on('closed', () => { _downloadPopupWin = null })
    _downloadPopupWin.webContents.once('did-finish-load', () => {
      if (!_downloadPopupWin || _downloadPopupWin.isDestroyed()) return
      const list = [...downloads.values()].sort((a, b) => b.startTime - a.startTime).slice(0, 20)
      _downloadPopupWin.webContents.send('downloads:data', list)
    })
  })

  ipcMain.handle('popup:showWarmth', (_e, pos: { x: number; y: number }) => {
    const win = getMainWindow()
    if (!win) return
    if (_warmthPopupWin && !_warmthPopupWin.isDestroyed()) {
      _warmthPopupWin.close()
      return
    }
    _warmthPopupWin = _createPopup(
      win, path.join(__dirname, 'warmthPopup.html'), 260, 100, pos.x, pos.y
    )
    _warmthPopupWin.on('closed', () => { _warmthPopupWin = null })
    _warmthPopupWin.webContents.once('did-finish-load', () => {
      if (!_warmthPopupWin || _warmthPopupWin.isDestroyed()) return
      _warmthPopupWin.webContents.send('warmth:value', warmthLevel)
    })
  })

  // Site info popup — clicking the URL bar's lock/info icon used to conceal the
  // BrowserView (hiding the whole page) so a React dropdown could show through it.
  // Like Downloads/Warmth, this is now a real child BrowserWindow that floats
  // above the BrowserView natively, so the page stays fully visible underneath —
  // matching how Chrome/Firefox/Edge show their own site-info popups.
  ipcMain.handle('popup:showSiteInfo', (_e, pos: { x: number; y: number }, tabId: number, url: string) => {
    const win = getMainWindow()
    if (!win) return
    if (_sitePopupWin && !_sitePopupWin.isDestroyed()) {
      _sitePopupWin.close()
      return
    }
    const isDhurtaPage = !url || url.startsWith('dhurta://') || url === 'about:blank'
    _sitePopupWin = _createPopup(
      win, path.join(__dirname, 'sitePopup.html'), 288, isDhurtaPage ? 130 : 540, pos.x, pos.y,
      { tabId: String(tabId), url: url || '' }
    )
    _sitePopupWin.on('closed', () => { _sitePopupWin = null })
  })

  // Close the popup that sent this request (used by popup's own "Close" button)
  ipcMain.handle('popup:close', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.close()
  })

  // "View all downloads" in the download popup navigates the main window
  ipcMain.handle('popup:navigateMain', async (_e, url: string) => {
    const win = getMainWindow()
    if (!win || !url) return
    // Handle dhurta-tool:// protocol — routes to local tool projects
    if (url.startsWith('dhurta-tool://')) {
      const toolId = url.replace('dhurta-tool://', '')
      const resolved = await resolveToolUrl(toolId)
      if (resolved) win.webContents.send('menu:action', { action: 'navigate', url: resolved })
      return
    }
    win.webContents.send('menu:action', { action: 'navigate', url })
  })

  pruneUsage()
  app.on('before-quit', flushUsage)
  ipcMain.handle('usage:get', (_e, days: number) => getUsage(days))
  ipcMain.handle('usage:clear', () => clearUsage())

  // Tools dispatcher — opens the selected tool in the appropriate context
  ipcMain.handle('tools:open', async (_e, toolId: string) => {
    const win = getMainWindow()
    if (!win) return
    switch (toolId) {
      case 'connect': {
        const resolved = await resolveToolUrl(toolId)
        if (resolved) win.webContents.send('menu:action', { action: 'navigate', url: resolved })
        break
      }
      case 'developer': {
        const tab = tabs.get(activeTabId)
        if (tab) tab.view.webContents.toggleDevTools()
        break
      }
      case 'omni':
        win.webContents.send('menu:action', { action: 'navigate', url: 'dhurta://omni' })
        break
      case 'bridge':
        win.webContents.send('menu:action', { action: 'panel', panel: 'connect' })
        break
    }
  })

  // Focus the main browser window — called by PiP "back to browser" button via preload IPC relay
  ipcMain.handle('window:focusChrome', () => {
    const win = getMainWindow()
    if (win && !win.webContents.isFocused()) win.webContents.focus()
  })

  ipcMain.handle('window:focusMain', () => {
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
    win.moveTop()
  })

  // Close PiP from the tab-bar chip — executes JS in the active BrowserView
  ipcMain.handle('pip:close', () => {
    const open = playerWindowFor()
    if (open) { open.close(); return }
    const tab = tabs.get(activeTabId)
    if (!tab || tab.view.webContents.isDestroyed()) return
    for (const frame of tab.view.webContents.mainFrame.framesInSubtree) {
      frame.executeJavaScript(`(function(){
        if (document.pictureInPictureElement) document.exitPictureInPicture().catch(function(){})
      })()`).catch(() => {})
    }
  })

  // Tab management
  ipcMain.handle('tab:create', async (_e, url?: string, ghost = false, rawContainerId?: number | null) => {
    if (url?.startsWith('dhurta-tool://')) url = (await resolveToolUrl(url.slice(14))) ?? undefined
    const id = tabIdCounter++
    const containerId = ghost ? null : resolveContainerId(rawContainerId)
    // Await so the session's proxy (Tor for ghost, VPN/direct otherwise)
    // is fully applied before anything below can navigate — see createBrowserView.
    const { view } = await createBrowserView(ghost, containerId)
    const internalMeta = url ? INTERNAL_PAGE_META[url] : undefined
    const tab: Tab = {
      id,
      view,
      url: url || 'dhurta://newtab',
      title: internalMeta && url !== 'dhurta://newtab' ? internalMeta.title : ghost ? 'Ghost Tab' : 'New Tab',
      favicon: internalMeta?.favicon ?? '',
      loading: false,
      ghost,
      jsDisabled: false,
      pinned: false,
      muted: false,
      playing: false,
      groupId: null,
      readerMode: false,
      requests: [],
      containerId,
    }
    tabs.set(id, tab)
    attachViewEvents(tab)
    // Ghost tabs use a unique per-tab session not covered by setupDownloadTracking.
    // Register the download handler on it now so ghost downloads auto-save too.
    if (ghost) {
      attachDownloadSession(view.webContents.session)
      _attachMediaSniffSession(view.webContents.session)
    }
    showTab(id)
    if (url && !DHURTA_INTERNAL_PAGES.has(url)) {
      view.webContents.loadURL(url)
    }
    return { id, url: tab.url, title: tab.title, ghost, containerId }
  })

  ipcMain.handle('tab:close', async (_e, id: number) => {
    const tab = tabs.get(id)
    if (!tab) return
    const win = getMainWindow()
    if (win) win.removeBrowserView(tab.view)

    // Ghost tabs use an in-memory partition that never persists to disk, but we
    // explicitly clear all storage and cache on close to free RAM immediately and
    // ensure nothing lingers between sessions even within the same app run.
    if (tab.ghost) {
      try {
        await tab.view.webContents.session.clearStorageData({
          storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage', 'serviceworkers'],
        })
        await tab.view.webContents.session.clearCache()
      } catch (_) {}
    } else if (getSecurityFlag('security_autoClean')) {
      try {
        await tab.view.webContents.session.clearStorageData()
        await tab.view.webContents.session.clearCache()
      } catch (_) {}
    }

    ;(tab.view.webContents as any).close?.()
    tabs.delete(id)
    _lastFailShown.delete(id)
    _waitingForTor.delete(id)

    if (activeTabId === id) {
      const remaining = [...tabs.keys()]
      if (remaining.length > 0) showTab(remaining[remaining.length - 1])
      else activeTabId = -1
    }
    return true
  })

  ipcMain.handle('tab:switch', (_e, id: number) => {
    showTab(id)
    return true
  })

  ipcMain.handle('tab:getAll', () => {
    return [...tabs.values()].map((t) => ({
      id: t.id,
      url: t.url,
      title: t.title,
      favicon: t.favicon,
      loading: t.loading,
      ghost: t.ghost,
      pinned: t.pinned,
      muted: t.muted,
      playing: t.playing,
      groupId: t.groupId,
      readerMode: t.readerMode,
      containerId: t.containerId,
      active: t.id === activeTabId,
    }))
  })

  // Pin / unpin a tab — toggles pinned state; returns new pinned value
  ipcMain.handle('tab:pin', (_e, id: number) => {
    const tab = tabs.get(id)
    if (!tab) return false
    tab.pinned = !tab.pinned
    const win = getMainWindow()
    if (win) win.webContents.send('menu:action', { action: 'pinTab', tabId: id, pinned: tab.pinned })
    return tab.pinned
  })

  // Mute / unmute a tab — toggles audio mute state; returns new muted value
  ipcMain.handle('tab:mute', (_e, id: number) => {
    const tab = tabs.get(id)
    if (!tab) return false
    tab.muted = !tab.muted
    try { tab.view.webContents.setAudioMuted(tab.muted) } catch (_) {}
    const win = getMainWindow()
    if (win) win.webContents.send('tab:muteChanged', { id, muted: tab.muted })
    return tab.muted
  })

  // ── Tab Groups ─────────────────────────────────────────────────────────────
  const broadcastGroups = () => {
    const win = getMainWindow()
    if (!win) return
    win.webContents.send('tabGroup:changed', {
      groups: [...tabGroups.values()],
      tabs: [...tabs.values()].map(t => ({ id: t.id, groupId: t.groupId })),
    })
  }

  ipcMain.handle('tabGroup:getAll', () => ({
    groups: [...tabGroups.values()],
    tabs: [...tabs.values()].map(t => ({ id: t.id, groupId: t.groupId })),
  }))

  ipcMain.handle('tabGroup:create', (_e, color: string, name?: string) => {
    const id = groupIdCounter++
    const group: TabGroup = { id, name: name || 'Group', color, collapsed: false }
    tabGroups.set(id, group)
    broadcastGroups()
    return group
  })

  ipcMain.handle('tabGroup:assignTab', (_e, tabId: number, groupId: number | null) => {
    const tab = tabs.get(tabId)
    if (!tab) return false
    tab.groupId = groupId
    // Remove empty groups
    for (const [gid] of tabGroups) {
      if (![...tabs.values()].some(t => t.groupId === gid)) tabGroups.delete(gid)
    }
    broadcastGroups()
    return true
  })

  ipcMain.handle('tabGroup:update', (_e, groupId: number, updates: { name?: string; color?: string }) => {
    const group = tabGroups.get(groupId)
    if (!group) return false
    if (updates.name  !== undefined) group.name  = updates.name
    if (updates.color !== undefined) group.color = updates.color
    broadcastGroups()
    return true
  })

  ipcMain.handle('tabGroup:delete', (_e, groupId: number) => {
    for (const tab of tabs.values()) if (tab.groupId === groupId) tab.groupId = null
    tabGroups.delete(groupId)
    broadcastGroups()
    return true
  })

  ipcMain.handle('tabGroup:toggle', (_e, groupId: number) => {
    const group = tabGroups.get(groupId)
    if (!group) return false
    group.collapsed = !group.collapsed
    broadcastGroups()
    return group.collapsed
  })

  // ── Reader Mode ────────────────────────────────────────────────────────────
  const READER_SCRIPT = `(function() {
  var OVERLAY_ID = '__dhurta_reader__';
  var existing = document.getElementById(OVERLAY_ID);
  if (existing) {
    document.body.style.overflow = '';
    existing.remove();
    return { active: false };
  }
  function bestArticle() {
    var selectors = ['article','[role="article"]','main article','.article-body',
      '.post-content','.entry-content','.story-body','.article__body',
      '.post-body','.article-text','[class*="ArticleBody"]','[class*="article-body"]',
      '[class*="post-content"]','[itemprop="articleBody"]','main','[role="main"]'];
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el && el.querySelectorAll('p').length >= 2) return el;
    }
    var divs = Array.prototype.slice.call(document.querySelectorAll('div,section'));
    divs = divs.filter(function(d) { return d.querySelectorAll('p').length >= 3; });
    divs.sort(function(a, b) { return b.innerText.length - a.innerText.length; });
    return divs[0] || document.body;
  }
  var src    = bestArticle();
  var title  = (document.querySelector('h1') || {}).innerText || document.title || '';
  title = title.trim();
  var bylineEl = document.querySelector('[rel~="author"],[class*="author"],[class*="byline"],[itemprop="author"]');
  var byline = bylineEl ? (bylineEl.innerText || '').trim() : '';
  var siteMeta = document.querySelector('meta[property="og:site_name"]');
  var siteName = (siteMeta && siteMeta.getAttribute('content')) || location.hostname;
  var clone = src.cloneNode(true);
  var junk = ['script','style','nav','header','footer','aside','iframe','noscript',
    '[class*="-ad-"],[class*=" ad "]','[id*="ad-"],[class*="cookie"],[class*="banner"]'];
  junk.forEach(function(sel) { try { clone.querySelectorAll(sel).forEach(function(el){ el.remove(); }); } catch(e){} });
  var ov = document.createElement('div');
  ov.id = OVERLAY_ID;
  ov.setAttribute('style','position:fixed;inset:0;z-index:2147483647;overflow-y:auto;background:#141414;color:#ddd8d0;box-sizing:border-box;');
  ov.innerHTML = '<div style="max-width:680px;margin:0 auto;padding:44px 24px 88px;box-sizing:border-box;">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:36px;font-family:system-ui,sans-serif;">' +
    '<span style="font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.1em;">' + siteName + '</span>' +
    '<button id="__dhurta_reader_close__" style="background:none;border:1px solid #444;color:#888;font-size:11px;padding:4px 14px;cursor:pointer;font-family:monospace;border-radius:2px;transition:all .15s;">✕ Exit Reader</button>' +
    '</div>' +
    '<h1 style="font-size:28px;line-height:1.3;margin:0 0 10px;color:#f0ede8;font-family:Georgia,serif;font-weight:400;">' + title + '</h1>' +
    (byline ? '<p style="font-size:13px;color:#888;margin:0 0 36px;font-family:system-ui,sans-serif;">' + byline + '</p>' : '<div style="height:36px"></div>') +
    '<div id="__dhurta_reader_body__" style="font-size:19px;line-height:1.8;color:#ccc8c0;font-family:Georgia,serif;"></div>' +
    '</div>';
  document.getElementById('__dhurta_reader_body__') || ov.querySelector('#__dhurta_reader_body__');
  document.body.appendChild(ov);
  ov.querySelector('#__dhurta_reader_body__').appendChild(clone);
  ov.querySelectorAll('img').forEach(function(img){ img.style.cssText='max-width:100%;height:auto;border-radius:4px;margin:16px 0;display:block;'; });
  ov.querySelectorAll('a').forEach(function(a){ a.style.color='#f8a000'; a.style.textDecoration='none'; });
  ov.querySelectorAll('p').forEach(function(p){ p.style.margin='0 0 22px'; });
  ov.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(function(h){ h.style.cssText='color:#f0ede8;margin:36px 0 12px;line-height:1.3;font-weight:500;'; });
  ov.querySelectorAll('blockquote').forEach(function(bq){ bq.style.cssText='border-left:3px solid #f8a000;padding-left:18px;color:#999;margin:28px 0;font-style:italic;'; });
  ov.querySelectorAll('pre').forEach(function(pre){ pre.style.cssText='background:#1e1e1e;padding:16px;border-radius:4px;overflow-x:auto;font-size:14px;margin:24px 0;'; });
  ov.querySelectorAll('code').forEach(function(c){ if (!c.closest('pre')) c.style.cssText='background:#1e1e1e;color:#e8b56a;padding:2px 6px;border-radius:3px;font-size:15px;'; });
  document.body.style.overflow = 'hidden';
  ov.querySelector('#__dhurta_reader_close__').addEventListener('click', function() {
    document.body.style.overflow = '';
    ov.remove();
  });
  return { active: true, title: title };
})();`

  ipcMain.handle('reader:toggle', async (_e, tabId: number) => {
    const tab = tabs.get(tabId)
    if (!tab) return null
    let result: { active: boolean; title: string } | null = null
    try {
      result = await tab.view.webContents.executeJavaScript(READER_SCRIPT) as any
    } catch (_) { return null }
    if (!result) return null
    tab.readerMode = result.active
    const win = getMainWindow()
    if (win) win.webContents.send('tab:readerChanged', { id: tabId, readerMode: tab.readerMode })
    return result
  })

  // Notification permission response from renderer (Allow / Deny + optionally remember)
  ipcMain.handle('permission:respond', (_e, tabId: number, origin: string, kind: PromptKind, allow: boolean, remember: boolean) => {
    answerPermission(permissionDeps, tabId, origin, kind, allow, remember)
    return allow
  })

  // Forget a stored notification permission for an origin
  ipcMain.handle('permission:forget', (_e, origin: string) => {
    const kinds: PromptKind[] = ['notifications', 'camera', 'microphone', 'camera-microphone', 'geolocation', 'clipboard-read']
    for (const kind of kinds) getDb().prepare('DELETE FROM settings WHERE key = ?').run(storedKey(origin, kind))
  })

  // AI assistant — extract readable page text for local LLM
  ipcMain.handle('ai:getConsoleErrors', (_e, tabId: number) => consoleLogs.get(tabId) ?? [])

  ipcMain.handle('ai:getPageText', async (_e, tabId: number) => {
    const tab = tabs.get(tabId)
    if (!tab) return ''
    try {
      const text = await tab.view.webContents.executeJavaScript(`
        (() => {
          const sel = ['article','[role="article"]','main','#content','.content','.post-body','.article-body','body']
          for (const s of sel) {
            const el = document.querySelector(s)
            if (el) {
              const t = el.innerText || el.textContent || ''
              if (t.trim().length > 200) return t.trim().slice(0, 12000)
            }
          }
          return (document.body.innerText || '').trim().slice(0, 12000)
        })()
      `)
      return typeof text === 'string' ? text : ''
    } catch (_) { return '' }
  })

  // Media — scan active tab for <video>/<audio> src elements
  ipcMain.handle('media:scanPage', async (_e, tabId: number) => {
    if (!mediaEnabled) return { items: [] }
    const tab = tabs.get(tabId)
    if (!tab) return { items: [] }
    try {
      const items = await tab.view.webContents.executeJavaScript(`
        (() => {
          const seen = new Set()
          const results = []
          document.querySelectorAll('video, audio').forEach(el => {
            const sources = [el.currentSrc, el.src, ...Array.from(el.querySelectorAll('source')).map(s => s.src)]
            sources.forEach(src => {
              if (src && !seen.has(src) && !src.startsWith('blob:') && src.startsWith('http')) {
                seen.add(src)
                results.push({
                  src,
                  tag: el.tagName.toLowerCase(),
                  duration: el.duration || 0,
                  width: el.videoWidth || 0,
                  height: el.videoHeight || 0,
                  title: document.title || '',
                  pageUrl: location.href,
                })
              }
            })
          })
          return results
        })()
      `)
      return { items: Array.isArray(items) ? items : [] }
    } catch (_) { return { items: [] } }
  })

  // Navigation
  ipcMain.handle('nav:loadURL', async (_e, url: string) => {
    const tab = tabs.get(activeTabId)
    if (!tab) return
    // Block javascript: protocol to prevent XSS injection via the URL bar
    if (!url || url.trim().toLowerCase().startsWith('javascript:')) return
    // dhurta-tool:// protocol — resolve to local project files
    if (url.startsWith('dhurta-tool://')) {
      const toolId = url.replace('dhurta-tool://', '')
      const resolved = await resolveToolUrl(toolId)
      if (!resolved) return
      tab.url = resolved
      const win = getMainWindow()
      if (win) {
        for (const [, t] of tabs) win.removeBrowserView(t.view)
        attachTabView(win, tab)
      }
      tab.view.webContents.loadURL(resolved)
      return
    }
    let resolved = url
    if (
      !url.startsWith('http://') &&
      !url.startsWith('https://') &&
      !url.startsWith('dhurta://') &&
      !url.startsWith('file://')
    ) {
      if (url.includes('.') && !url.includes(' ')) {
        resolved = 'https://' + url
      } else {
        resolved = getSearchUrl(url)
      }
    }
    // HTTPS-only: upgrade http:// → https:// on explicit user navigation
    if (getSecurityFlag('security_httpsOnly')) resolved = httpsUpgrade(resolved) ?? resolved
    // dhurta:// internal pages render in React — hide BrowserView, don't loadURL.
    if (DHURTA_INTERNAL_PAGES.has(resolved)) {
      tab.url = resolved
      const meta = INTERNAL_PAGE_META[resolved] ?? INTERNAL_PAGE_META['dhurta://newtab']
      tab.title = meta.title
      tab.favicon = meta.favicon
      tab.loading = false
      const win = getMainWindow()
      if (win) for (const [, t] of tabs) win.removeBrowserView(t.view)
      getMainWindow()?.webContents.send('tab:updated', {
        id: activeTabId, url: tab.url, title: tab.title,
        loading: false, favicon: tab.favicon, ghost: tab.ghost, active: true,
      })
      return
    }

    tab.url = resolved

    const win = getMainWindow()
    if (win) {
      for (const [, t] of tabs) win.removeBrowserView(t.view)
      attachTabView(win, tab)
    }

    tab.view.webContents.loadURL(resolved)
  })

  ipcMain.handle('nav:goBack', (_e, id: number) => {
    const tab = tabs.get(id)
    if (!tab) return
    goBackOrHome(tab.view.webContents, id)
  })
  ipcMain.handle('nav:goForward', (_e, id: number) => {
    tabs.get(id)?.view.webContents.goForward()
  })
  ipcMain.handle('nav:reload', (_e, id: number) => {
    tabs.get(id)?.view.webContents.reload()
  })
  ipcMain.handle('nav:stop', (_e, id: number) => {
    tabs.get(id)?.view.webContents.stop()
  })

  // Ghost Mode, Tor circuits, VPN, kill-switch and IP-leak checks are all
  // registered by the network layer — see registerNetworkLayer(...) below.

  // Zoom
  ipcMain.handle('zoom:in', (_e, tabId: number) => {
    const wc = tabs.get(tabId)?.view.webContents
    if (!wc) return 1
    const next = Math.min(3, Math.round((wc.getZoomFactor() + 0.1) * 10) / 10)
    wc.setZoomFactor(next)
    return next
  })
  ipcMain.handle('zoom:out', (_e, tabId: number) => {
    const wc = tabs.get(tabId)?.view.webContents
    if (!wc) return 1
    const next = Math.max(0.3, Math.round((wc.getZoomFactor() - 0.1) * 10) / 10)
    wc.setZoomFactor(next)
    return next
  })
  ipcMain.handle('zoom:reset', (_e, tabId: number) => {
    const wc = tabs.get(tabId)?.view.webContents
    if (!wc) return 1
    wc.setZoomFactor(1)
    return 1
  })
  ipcMain.handle('zoom:get', (_e, tabId: number) => {
    return tabs.get(tabId)?.view.webContents.getZoomFactor() ?? 1
  })
  // Ctrl+Scroll from renderer chrome area
  ipcMain.handle('zoom:step', (_e, tabId: number, direction: 'in' | 'out') => {
    const wc = tabs.get(tabId)?.view.webContents
    if (!wc) return 1
    const delta = direction === 'in' ? 0.1 : -0.1
    const next = Math.max(0.3, Math.min(3, Math.round((wc.getZoomFactor() + delta) * 10) / 10))
    wc.setZoomFactor(next)
    return next
  })
  // Set an exact zoom factor — used to default internal dhurta:// pages to 200%
  ipcMain.handle('zoom:set', (_e, tabId: number, level: number) => {
    const wc = tabs.get(tabId)?.view.webContents
    if (!wc) return 1
    const clamped = Math.max(0.3, Math.min(3, level))
    wc.setZoomFactor(clamped)
    return clamped
  })

  // Privacy
  ipcMain.handle('privacy:nukeJS', (_e, tabId: number) => {
    const tab = tabs.get(tabId)
    if (!tab) return
    tab.jsDisabled = !tab.jsDisabled
    tab.view.webContents.executeJavaScript(
      tab.jsDisabled
        ? `document.querySelectorAll('script').forEach(s=>s.remove())`
        : ''
    )
    return tab.jsDisabled
  })

  ipcMain.handle('privacy:clearCookies', () => clearBrowsingData('cookies', false))

  ipcMain.handle('privacy:nuclearWipe', async () => {
    const win = getMainWindow()
    for (const [, t] of tabs) {
      if (win) win.removeBrowserView(t.view)
      ;(t.view.webContents as any).close?.()
    }
    tabs.clear()
    await clearBrowsingData('everything', true)
    nukeDatabase()
    app.exit(0)
  })

  // File open dialog
  ipcMain.handle('file:open', async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      filters: [
        { name: 'All Supported Files', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'mp4', 'webm', 'mkv', 'avi', 'mov', 'mp3', 'wav', 'ogg', 'flac', 'html', 'htm'] },
        { name: 'PDF', extensions: ['pdf'] },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] },
        { name: 'Video', extensions: ['mp4', 'webm', 'mkv', 'avi', 'mov'] },
        { name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'flac'] },
        { name: 'Web', extensions: ['html', 'htm'] },
      ],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return 'file:///' + result.filePaths[0].replace(/\\/g, '/')
  })

  // History
  ipcMain.handle('history:add', (_e, entry: { url: string; title: string; favicon?: string }) => {
    addHistory(entry.url, entry.title, entry.favicon ?? '')
  })

  ipcMain.handle('history:get', (_e, query?: string, limit = 200) => getHistory(query, limit))

  ipcMain.handle('history:delete', (_e, id: number) => {
    deleteHistory(id)
  })

  ipcMain.handle('history:setIncinerate', (_e, days: number) => {
    getDb()
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('incinerateDays', String(days))
    runIncinerate()
    forgetHistoryCache()
  })

  // Bookmarks
  ipcMain.handle('bookmark:add', (_e, b: { url: string; title: string; favicon?: string; folderId?: number | null }) => {
    getDb()
      .prepare('INSERT OR IGNORE INTO bookmarks (url, title, favicon, folder_id) VALUES (?, ?, ?, ?)')
      .run(b.url, b.title, b.favicon ?? '', b.folderId ?? null)
  })
  ipcMain.handle('bookmark:getAll', () => {
    return getDb().prepare('SELECT * FROM bookmarks ORDER BY created_at DESC').all()
  })
  ipcMain.handle('bookmark:delete', (_e, id: number) => {
    getDb().prepare('DELETE FROM bookmarks WHERE id = ?').run(id)
  })
  ipcMain.handle('bookmark:reorder', (_e, orderedIds: number[]) => {
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('bookmarkOrder', JSON.stringify(orderedIds))
  })
  ipcMain.handle('bookmark:getOrder', () => {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('bookmarkOrder') as { value: string } | undefined
    try { return JSON.parse(row?.value ?? '[]') } catch { return [] }
  })

  // Bookmark folders
  ipcMain.handle('bookmark:getFolders', () => {
    return getDb().prepare('SELECT * FROM bookmark_folders ORDER BY sort_order ASC, name ASC').all()
  })
  ipcMain.handle('bookmark:createFolder', (_e, name: string) => {
    const res = getDb().prepare('INSERT INTO bookmark_folders (name) VALUES (?)').run(name)
    return { id: res.lastInsertRowid, name }
  })
  ipcMain.handle('bookmark:renameFolder', (_e, id: number, name: string) => {
    getDb().prepare('UPDATE bookmark_folders SET name = ? WHERE id = ?').run(name, id)
    return true
  })
  ipcMain.handle('bookmark:deleteFolder', (_e, id: number) => {
    getDb().prepare('UPDATE bookmarks SET folder_id = NULL WHERE folder_id = ?').run(id)
    getDb().prepare('DELETE FROM bookmark_folders WHERE id = ?').run(id)
    return true
  })
  ipcMain.handle('bookmark:moveToFolder', (_e, bookmarkId: number, folderId: number | null) => {
    getDb().prepare('UPDATE bookmarks SET folder_id = ? WHERE id = ?').run(folderId, bookmarkId)
    return true
  })

  // Settings
  ipcMain.handle('settings:get', (_e, key: string) => {
    const row = getDb()
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(key) as { value: string } | undefined
    return decrypt(row?.value) ?? undefined // the saved tabs are encrypted
  })
  ipcMain.handle('settings:set', (_e, key: string, value: string) => {
    getDb()
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run(key, value)
    // Keep gesture caches in sync so input-event handlers don't need to hit the DB
    if (key === 'doh_url') applyDnsProvider(String(value))
    if (key === 'gesturePinchZoom') gesturePinchZoom = value !== 'false'
    if (key === 'gestureSwipe')     gestureSwipe     = value !== 'false'
  })

  // API Interceptor
  ipcMain.handle('interceptor:getRequests', (_e, tabId: number) => {
    return tabs.get(tabId)?.requests ?? []
  })

  // Security settings
  ipcMain.handle('security:getSettings', () => ({
    ipRotation: getSecurityFlag('security_ipRotation'),
    antiFingerprint: getSecurityFlag('security_antiFingerprint'),
    blockWebRTC: getSecurityFlag('security_blockWebRTC'),
    autoClean: getSecurityFlag('security_autoClean'),
  }))

  // security:setIPRotation and security:rotateProxy are registered by the
  // network layer (registerNetworkLayer) — same free-proxy engine as vpn:*.

  ipcMain.handle('security:setAntiFingerprint', (_e, enabled: boolean) => {
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('security_antiFingerprint', String(enabled))
  })
  ipcMain.handle('security:setBlockWebRTC', (_e, enabled: boolean) => {
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('security_blockWebRTC', String(enabled))
  })
  ipcMain.handle('security:setAutoClean', (_e, enabled: boolean) => {
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('security_autoClean', String(enabled))
  })

  // Panel width sync
  ipcMain.handle('overlay:set', (_e, open: unknown) => setChromeOverlay(open === true))

  // Sidebar setup menu (Opera-style): hide the clicked item or toggle any item.
  ipcMain.handle('sidebar:menu', (_e, opts: unknown) => new Promise(resolve => {
    const win = getMainWindow()
    if (!win || !opts || typeof opts !== 'object') return resolve(null)
    const o = opts as { target?: { id?: unknown; label?: unknown; locked?: unknown }; link?: { label?: unknown; first?: unknown; last?: unknown }; page?: unknown; groups?: unknown }
    const str = (v: unknown, n = 60) => typeof v === 'string' ? v.slice(0, n) : ''
    let done = false
    const finish = (v: unknown) => { if (!done) { done = true; resolve(v) } }
    const tpl: Electron.MenuItemConstructorOptions[] = []
    const t = o.target
    if (t && str(t.id) && !t.locked) {
      tpl.push({ label: `Hide “${str(t.label)}”`, click: () => finish({ action: 'hide', id: str(t.id) }) }, { type: 'separator' })
    }
    const link = o.link
    if (link && str(link.label)) {
      tpl.push(
        { label: `Remove “${str(link.label)}”`, click: () => finish({ action: 'linkRemove' }) },
        { label: 'Move Up', enabled: !link.first, click: () => finish({ action: 'linkUp' }) },
        { label: 'Move Down', enabled: !link.last, click: () => finish({ action: 'linkDown' }) },
        { type: 'separator' })
    }
    if (str(o.page)) tpl.push({ label: `Add This Page (${str(o.page)})`, click: () => {
      const tab = tabs.get(activeTabId)
      finish({ action: 'addPage', title: tab?.view.webContents.getTitle(), icon: tab?.favicon })
    } })
    tpl.push({ label: 'Add a Site…', click: () => finish({ action: 'addSite' }) })
    const groups = Array.isArray(o.groups) ? o.groups.slice(0, 8) : []
    groups.forEach((g: any) => {
      tpl.push({ type: 'separator' }, { label: str(g?.label), enabled: false })
      const items = Array.isArray(g?.items) ? g.items.slice(0, 40) : []
      for (const it of items) {
        const id = str(it?.id)
        if (!id) continue
        tpl.push({ label: str(it.label), type: 'checkbox', checked: !!it.checked, enabled: !it.locked, click: () => finish({ action: 'toggle', id }) })
      }
    })
    if (groups.length) tpl.push({ type: 'separator' },
      { label: 'Reset sidebar', click: () => finish({ action: 'reset' }) },
      { label: 'Sidebar settings…', click: () => finish({ action: 'settings' }) })
    Menu.buildFromTemplate(tpl).popup({ window: win, callback: () => setTimeout(() => finish(null), 50) })
  }))

  ipcMain.handle('panel:setWidth', (_e, width: number) => {
    // The measured left edge (layout:setChromeHeight) already includes the panel.
    // Adding its width here as well pushed the page out of place.
    currentPanelWidth = width
    const win = getMainWindow()
    const tab = tabs.get(activeTabId)
    if (win && tab && !isNewTabUrl(tab.url)) {
      tab.view.setBounds(getTabBounds(win))
    }
  })

  // Chrome height sync — see dynamicChromeHeight's comment above CHROME_HEIGHT.
  // Never shrinks below the static baseline (TitleBar+TabBar+URLBar); only
  // grows to cover whatever banners are currently stacked above the content area.
  ipcMain.handle('layout:setChromeHeight', (_e, height: number, left?: number, bottom?: number) => {
    dynamicChromeHeight = Math.max(CHROME_HEIGHT, Math.round(height))
    if (typeof left === 'number' && Number.isFinite(left) && left >= 0) dynamicContentLeft = Math.round(left)
    if (typeof bottom === 'number' && Number.isFinite(bottom) && bottom >= 0) dynamicContentBottom = Math.min(200, Math.round(bottom))
    const win = getMainWindow()
    const tab = tabs.get(activeTabId)
    if (win && tab && !isNewTabUrl(tab.url)) {
      tab.view.setBounds(getTabBounds(win))
    }
  })

  // ── Connection-trouble popup ────────────────────────────────────────────────
  // Renders as a real native window above the BrowserView instead of an HTML
  // banner in the chrome flow, so it floats over the page like a pop-out
  // instead of growing the header. State (error/slow detection, dismissal,
  // retry) still lives in ConnectionTroubleBanner.tsx — this just shows it.
  ipcMain.handle('connTrouble:show', (_e, data: Record<string, unknown>) => {
    showConnTroublePopup(data)
  })
  ipcMain.handle('connTrouble:hide', () => {
    if (_connTroublePopupData?.kind !== 'ads') hideConnTroublePopup() // not the ad blocker's card
  })
  // The popup's own HTML calls this once on load to pick up whatever data was
  // already current at creation time (avoids a blank flash before the first
  // conn-trouble:data push arrives).
  ipcMain.handle('connTrouble:ready', () => _connTroublePopupData)
  // Button clicks inside the popup are forwarded to the main renderer, which
  // owns the actual retry/dismiss logic (torNewnym/vpnRotate/loadURL calls) —
  // the popup itself is presentation-only, no duplicated logic.
  ipcMain.handle('connTrouble:action', (_e, action: string) => {
    if (_connTroublePopupData?.kind === 'ads') { answerAdCard(action); return }
    const win = getMainWindow()
    win?.webContents.send('connTrouble:action', action)
  })

  // Native tab context menu — renders above BrowserViews via Menu.popup()
  // Actions are dispatched back to React via menu:action so the React state updates.
  ipcMain.handle('tab:showContextMenu', (_e, opts: { tabId: number; tabCount: number; x: number; y: number }) => {
    const win = getMainWindow()
    if (!win) return
    const send = (action: string, extra?: Record<string, unknown>) =>
      win.webContents.send('menu:action', { action, ...extra })
    const tab     = tabs.get(opts.tabId)
    const isPinned = tab?.pinned ?? false
    const currentGroupId = tab?.groupId ?? null

    const GROUP_COLORS = [
      { label: '🔴 Red',    color: 'red' },
      { label: '🟠 Orange', color: 'orange' },
      { label: '🟡 Yellow', color: 'yellow' },
      { label: '🟢 Green',  color: 'green' },
      { label: '🔵 Blue',   color: 'blue' },
      { label: '🟣 Purple', color: 'purple' },
      { label: '🩷 Pink',   color: 'pink' },
      { label: '⬜ Gray',   color: 'gray' },
    ]

    const existingGroups = [...tabGroups.values()]
    const newGroupItems: Electron.MenuItemConstructorOptions[] = GROUP_COLORS.map(({ label, color }) => ({
      label,
      click: () => {
        const id = groupIdCounter++
        const group: TabGroup = { id, name: 'Group', color, collapsed: false }
        tabGroups.set(id, group)
        if (tab) tab.groupId = id
        broadcastGroups()
      },
    }))

    const addToGroupSubmenu: Electron.MenuItemConstructorOptions[] = [
      ...existingGroups.map(g => ({
        label: `${g.name}`,
        click: () => {
          if (tab) { tab.groupId = g.id; broadcastGroups() }
        },
      } as Electron.MenuItemConstructorOptions)),
      ...(existingGroups.length ? [{ type: 'separator' } as Electron.MenuItemConstructorOptions] : []),
      { label: 'New Group', submenu: newGroupItems },
    ]

    const items: Electron.MenuItemConstructorOptions[] = [
      { label: 'New Tab',       click: () => send('newTab') },
      { label: 'New Ghost Tab', click: () => send('newGhostTab') },
      { type: 'separator' },
      { label: isPinned ? 'Unpin Tab' : 'Pin Tab', click: () => {
        if (tab) {
          tab.pinned = !tab.pinned
          send('pinTab', { tabId: opts.tabId, pinned: tab.pinned })
        }
      }},
      { label: 'Add to Group', submenu: addToGroupSubmenu },
      ...(currentGroupId !== null
        ? [{ label: 'Remove from Group', click: () => {
            if (tab) {
              tab.groupId = null
              for (const [gid] of tabGroups) {
                if (![...tabs.values()].some(t => t.groupId === gid)) tabGroups.delete(gid)
              }
              broadcastGroups()
            }
          }} as Electron.MenuItemConstructorOptions]
        : []),
      { label: 'Duplicate Tab',       click: () => send('duplicateTab') },
      { label: 'Bookmark This Tab',   click: () => send('bookmarkTab',   { tabId: opts.tabId }) },
      { type: 'separator' },
      { label: 'Close Tab',           click: () => send('closeTab',      { tabId: opts.tabId }) },
      ...(opts.tabCount > 1
        ? [{ label: 'Close Other Tabs', click: () => send('closeOtherTabs', { tabId: opts.tabId }) } as Electron.MenuItemConstructorOptions]
        : []),
    ]
    Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(opts.x), y: Math.round(opts.y) })
  })

  // App-level fullscreen (F11)
  ipcMain.handle('window:toggleFullscreen', () => {
    const win = getMainWindow()
    if (!win) return false
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    // Reposition BrowserView on both enter and leave so the view never overlaps
    // the React chrome (URL bar, tab bar, sidebar).  When entering fullscreen the
    // window dimensions change but setAutoResize only adjusts width/height, not
    // x/y — an explicit setBounds call keeps the view correctly anchored.
    const tab = tabs.get(activeTabId)
    if (tab && !isNewTabUrl(tab.url)) {
      // Delay slightly so win.getBounds() returns the post-transition size.
      setTimeout(() => {
        const w = getMainWindow()
        if (w && tab) tab.view.setBounds(getTabBounds(w))
      }, 80)
    }
    return next
  })

  // DevTools — open/close for active tab
  ipcMain.handle('devtools:toggle', (_e, mode: 'detach' | 'right' | 'bottom' = 'detach') => {
    const tab = tabs.get(activeTabId)
    if (!tab) return
    const wc = tab.view.webContents
    if (wc.isDevToolsOpened()) wc.closeDevTools()
    else wc.openDevTools({ mode })
  })

  // Duplicate tab
  ipcMain.handle('tab:duplicate', async () => {
    const tab = tabs.get(activeTabId)
    if (!tab) return null
    const id = tabIdCounter++
    // Await — this handler immediately loadURL()s the SAME real page the
    // original tab was on, with zero delay. Without waiting for the new
    // session's proxy to actually be applied first, duplicating a Ghost tab
    // would fire that first request through an unconfigured (direct) session,
    // leaking the real IP/DNS for exactly the site the user was trying to
    // browse anonymously.
    const { view } = await createBrowserView(tab.ghost, tab.containerId)
    const newTab: Tab = {
      id, view,
      url: tab.url,
      title: tab.title,
      favicon: tab.favicon,
      loading: false,
      ghost: tab.ghost,
      jsDisabled: false,
      pinned: false,
      muted: false,
      playing: false,
      groupId: null,
      readerMode: false,
      requests: [],
      containerId: tab.containerId,
    }
    tabs.set(id, newTab)
    if (tab.ghost) {
      attachDownloadSession(view.webContents.session)
      _attachMediaSniffSession(view.webContents.session)
    }
    attachViewEvents(newTab)
    showTab(id)
    if (tab.url && !isNewTabUrl(tab.url)) view.webContents.loadURL(tab.url)
    return { id, url: newTab.url, title: newTab.title, ghost: newTab.ghost, containerId: newTab.containerId }
  })

  // Print / Save as PDF
  ipcMain.handle('page:print', () => {
    tabs.get(activeTabId)?.view.webContents.print()
  })
  ipcMain.handle('page:savePDF', async () => {
    const tab = tabs.get(activeTabId)
    const win = getMainWindow()
    if (!tab || !win) return { error: 'No active tab' }
    const { filePath } = await dialog.showSaveDialog(win, {
      title: 'Save Page as PDF',
      defaultPath: `${tab.title || 'page'}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (!filePath) return { cancelled: true }
    try {
      const data = await tab.view.webContents.printToPDF({})
      fs.writeFileSync(filePath, data)
      shell.showItemInFolder(filePath)
      return { ok: true, filePath }
    } catch (e) {
      return { error: String(e) }
    }
  })

  // Find in page
  ipcMain.handle('findInPage:start', (_e, text: string) => {
    tabs.get(activeTabId)?.view.webContents.findInPage(text, { forward: true, findNext: false })
  })
  ipcMain.handle('findInPage:next', (_e, text: string, forward = true) => {
    tabs.get(activeTabId)?.view.webContents.findInPage(text, { forward, findNext: true })
  })
  ipcMain.handle('findInPage:stop', () => {
    tabs.get(activeTabId)?.view.webContents.stopFindInPage('clearSelection')
  })

  // Downloads — read + lifecycle controls
  ipcMain.handle('downloads:getAll', () => [...downloads.values()].sort((a, b) => b.startTime - a.startTime))
  ipcMain.handle('downloads:clear', () => {
    downloads.forEach((d, id) => { if (d.state !== 'progressing' && d.state !== 'paused') downloads.delete(id) })
    return [...downloads.values()].sort((a, b) => b.startTime - a.startTime)
  })
  ipcMain.handle('downloads:openItem', (_e, id: string) => {
    const d = downloads.get(id)
    if (d?.savePath) shell.openPath(d.savePath)
  })
  ipcMain.handle('downloads:showInFolder', (_e, id: string) => {
    const d = downloads.get(id)
    if (d?.savePath) shell.showItemInFolder(d.savePath)
  })
  ipcMain.handle('downloads:pause', (_e, id: string) => {
    downloadItems.get(id)?.pause()
  })
  ipcMain.handle('downloads:resume', (_e, id: string) => {
    downloadItems.get(id)?.resume()
  })
  ipcMain.handle('downloads:cancel', (_e, id: string) => {
    downloadItems.get(id)?.cancel()
  })
  ipcMain.handle('downloads:remove', (_e, id: string) => {
    downloadItems.get(id)?.cancel()
    downloads.delete(id)
    downloadItems.delete(id)
    return [...downloads.values()].sort((a, b) => b.startTime - a.startTime)
  })
  ipcMain.handle('downloads:deleteFile', (_e, id: string) => {
    const d = downloads.get(id)
    if (d?.savePath) { try { fs.unlinkSync(d.savePath) } catch (_) {} }
    downloadItems.get(id)?.cancel()
    downloads.delete(id)
    downloadItems.delete(id)
    return [...downloads.values()].sort((a, b) => b.startTime - a.startTime)
  })
  ipcMain.handle('downloads:getDefaultPath', () => getDownloadDir())
  ipcMain.handle('downloads:setDefaultPath', async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win!, {
      title: 'Choose Download Folder',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Select Folder',
    })
    if (result.canceled || !result.filePaths[0]) return null
    const chosen = result.filePaths[0]
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('downloadPath', chosen)
    return chosen
  })

  // Extensions
  ipcMain.handle('extensions:load', async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win!, {
      title: 'Load Unpacked Extension',
      properties: ['openDirectory'],
      buttonLabel: 'Load Extension',
    })
    if (result.canceled || !result.filePaths[0]) return { error: 'Cancelled' }
    try {
      let extPath = result.filePaths[0]
      // Picked the folder one level above manifest.json (common after unzipping)?
      if (!fs.existsSync(path.join(extPath, 'manifest.json'))) {
        const inner = fs.readdirSync(extPath)
          .map(n => path.join(extPath, n))
          .filter(p => { try { return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'manifest.json')) } catch { return false } })
        if (inner.length === 1) extPath = inner[0]
        else return { error: 'No manifest.json in that folder. Pick the folder that directly contains manifest.json.' }
      }
      const { ext, error } = await _loadExt(extPath)
      if (!ext) return { error: error || 'Failed to load extension' }
      addToExtRegistry({ id: ext.id, name: ext.name, path: extPath, source: 'unpacked' })
      const win2 = getMainWindow()
      if (win2) win2.webContents.send('extension:installed', { id: ext.id, name: ext.name })
      return { id: ext.id, name: ext.name, version: (ext as any).version ?? '' }
    } catch (e) {
      return { error: String(e) }
    }
  })
  ipcMain.handle('extensions:getAll', () => {
    const registry = readExtRegistry()
    const loadedMap = new Map<string, Electron.Extension>()
    for (const e of extSession().extensions.getAllExtensions()) loadedMap.set(e.id, e)

    function _buildExtData(extPath: string, extId: string, extName: string, extEnabled: boolean) {
      let optionsPage: string | undefined
      let popupPage: string | undefined
      let icons: Record<string, string> | undefined
      let name = extName
      let description = ''
      let version = ''
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8'))
        name = resolveExtMessage(extName, extPath, manifest.default_locale)
        description = resolveExtMessage(manifest.description ?? '', extPath, manifest.default_locale)
        version = manifest.version ?? ''
        const op = manifest.options_page || manifest.options_ui?.page
        if (op) optionsPage = `chrome-extension://${extId}/${op.replace(/^\//, '')}`
        const launchUrl = findExtensionLaunchUrl(manifest, extId, extPath)
        if (launchUrl) popupPage = launchUrl
        if (manifest.icons) icons = manifest.icons
      } catch (_) {}
      return {
        id: extId, name, path: extPath, version, description, enabled: extEnabled,
        ...(optionsPage && { optionsPage }),
        ...(popupPage && { popupPage }),
        ...(icons && { icons }),
      }
    }

    const result: ReturnType<typeof _buildExtData>[] = []
    const seen = new Set<string>()

    // Registry order (enabled + disabled)
    for (const entry of registry) {
      seen.add(entry.id)
      const isEnabled = entry.enabled !== false
      const live = loadedMap.get(entry.id)
      const extPath = (live ?? entry).path
      result.push(_buildExtData(extPath, entry.id, (live?.name ?? entry.name), isEnabled))
    }

    // Loaded but not in registry (edge case — migration, manual load)
    for (const e of loadedMap.values()) {
      if (!seen.has(e.id)) {
        result.push(_buildExtData(e.path, e.id, e.name, true))
      }
    }

    return result
  })

  ipcMain.handle('extensions:openOptions', (_e, extId: string) => {
    const ext = extSession().extensions.getAllExtensions().find(e => e.id === extId)
    if (!ext) return { error: 'Extension not found' }
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(ext.path, 'manifest.json'), 'utf8'))
      const op = manifest.options_page || manifest.options_ui?.page
      const pp = manifest.action?.default_popup || manifest.browser_action?.default_popup
      const target = op || pp
      if (!target) return { error: 'No options or popup page defined' }
      const url = `chrome-extension://${extId}/${target}`
      return { url }
    } catch (e) {
      return { error: String(e) }
    }
  })
  ipcMain.handle('extensions:remove', async (_e, id: string) => {
    try {
      // Remove from both sessions
      await _removeExtFromSessions(id)

      // Remove from registry and delete extracted files (not unpacked user dirs)
      const dirToDelete = removeFromExtRegistry(id)
      if (dirToDelete && fs.existsSync(dirToDelete)) {
        try { fs.rmSync(dirToDelete, { recursive: true, force: true }) }
        catch (e) { console.warn('[Extensions] Could not delete dir:', dirToDelete, e) }
      }

      // Close popup if it was showing this extension
      if (_extPopupWin && !_extPopupWin.isDestroyed()) {
        _extPopupWin.close()
        _extPopupWin = null
      }

      return true
    } catch (e) {
      console.error('[Extensions] remove failed:', e)
      return false
    }
  })

  ipcMain.handle('extensions:toggle', async (_e, id: string) => {
    const reg = readExtRegistry()
    const entry = reg.find(e => e.id === id)
    if (!entry) return { error: 'Extension not found in registry' }

    const wasEnabled = entry.enabled !== false
    if (wasEnabled) {
      // Disable: unload from sessions but keep registry entry
      await _removeExtFromSessions(id)
      writeExtRegistry(reg.map(e => e.id === id ? { ...e, enabled: false } : e))
      return { enabled: false }
    } else {
      // Enable: reload from disk
      const ext = await _loadExtIntoSessions(entry.path)
      if (!ext) return { error: 'Failed to load extension' }
      const newId = ext.id
      writeExtRegistry(reg.map(e => e.id === id ? { ...e, id: newId, enabled: true } : e))
      return { enabled: true, newId }
    }
  })

  // Open a specific extension's popup window directly (from Extensions panel "Open" button)
  ipcMain.handle('extensions:openPopup', (_e, extId: string) => {
    const win = getMainWindow()
    if (!win) return { error: 'No window' }
    const exts = extSession().extensions.getAllExtensions()
    const ext  = exts.find(e => e.id === extId)
    if (!ext) {
      console.error('[ExtPopup] Extension not found in session:', extId, '— loaded:', exts.map(e => e.id))
      return { error: 'Extension not loaded in session' }
    }
    let popupPage: string | undefined
    let optionsPage: string | undefined
    let name = ext.name
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(ext.path, 'manifest.json'), 'utf8'))
      name = resolveExtMessage(ext.name, ext.path, manifest.default_locale)
      const op = manifest.options_page || manifest.options_ui?.page
      if (op) optionsPage = `chrome-extension://${extId}/${op.replace(/^\//, '')}`
      popupPage = findExtensionLaunchUrl(manifest, extId, ext.path)
    } catch (e) {
      console.error('[ExtPopup] Failed to read manifest for', extId, e)
    }
    console.log('[ExtPopup] Launching', name, '→', popupPage || optionsPage || 'NO URL FOUND')
    openExtensionPopup(win, { id: ext.id, name, path: ext.path, popupPage, optionsPage })
    return { ok: true }
  })

  // Show the extension tray as a native OS popup menu — avoids BrowserView z-index issues.
  // Clicking an extension with a popup opens a child BrowserWindow (Chrome-style).
  ipcMain.handle('extensions:showTrayMenu', () => {
    const win = getMainWindow()
    if (!win) return

    const exts = extSession().extensions.getAllExtensions()
    const menuItems: MenuItem[] = []

    for (const ext of exts) {
      let popupPage: string | undefined
      let optionsPage: string | undefined
      try {
        const manifest = JSON.parse(fs.readFileSync(path.join(ext.path, 'manifest.json'), 'utf8'))
        const pp = manifest.action?.default_popup || manifest.browser_action?.default_popup
        if (pp) popupPage = `chrome-extension://${ext.id}/${pp}`
        const op = manifest.options_page || manifest.options_ui?.page
        if (op) optionsPage = `chrome-extension://${ext.id}/${op}`
      } catch (_) {}

      const extSnap = { id: ext.id, name: ext.name, path: ext.path, popupPage, optionsPage }
      menuItems.push(new MenuItem({
        label: ext.name || ext.id,
        click: () => openExtensionPopup(win, extSnap),
      }))
    }

    if (menuItems.length === 0) {
      menuItems.push(new MenuItem({ label: 'No extensions installed', enabled: false }))
    }

    menuItems.push(new MenuItem({ type: 'separator' }))
    menuItems.push(new MenuItem({
      label: 'Manage Extensions',
      click: () => win.webContents.send('menu:action', { action: 'panel', panel: 'extensions' }),
    }))

    const menu = Menu.buildFromTemplate(menuItems)
    menu.popup({ window: win })
  })

  // Install extension from a .crx file — extracts it and loads as unpacked
  ipcMain.handle('extensions:installCrx', async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win!, {
      title: 'Install Extension (.crx, .zip or .xpi)',
      properties: ['openFile'],
      filters: [{ name: 'Browser extension', extensions: ['crx', 'zip', 'xpi'] }],
    })
    if (result.canceled || !result.filePaths[0]) return { error: 'Cancelled' }
    const file = result.filePaths[0]
    const base = path.basename(file).replace(/\.(crx|zip|xpi)$/i, '').replace(/[^\w.-]+/g, '-').slice(0, 40) || 'ext'
    const isXpi = /\.xpi$/i.test(file)
    return _installArchive(fs.readFileSync(file), path.join(app.getPath('userData'), isXpi ? 'amo-extensions' : 'crx-extensions', `file-${base}`), isXpi ? 'amo' : 'crx')
  })

  // Install extension directly from Chrome Web Store using the extension ID.
  // Fetches the official CRX from Google's update server (same source Chrome uses),
  // extracts it, and loads it via session.loadExtension.
  // Says how far an install is, on the store page's button and in the panel.
  const extProgress = (sender: Electron.WebContents): Progress => {
    let last = 0
    return (received, total) => {
      const t = Date.now()
      if (t - last < 250 && received !== total) return
      last = t
      const mb = (n: number) => (n / 1048576).toFixed(1)
      const text = received === total && total ? 'Installing…' : total ? `Downloading ${Math.floor(received / total * 100)}% of ${mb(total)} MB` : `Downloading ${mb(received)} MB`
      const win = getMainWindow()
      if (win && sender === win.webContents) safeSend(win, 'extension:progress', text)
      else if (!sender.isDestroyed()) sender.executeJavaScript(`window.__dhurtaExtProgress&&window.__dhurtaExtProgress(${JSON.stringify(text)})`).catch(() => {})
    }
  }

  const installWebStore = async (extId: string, onProgress?: Progress, quiet = false) => {
    if (!extId || !/^[a-p]{32}$/.test(extId)) return { error: 'Invalid extension ID' }
    let crx: Buffer
    try { crx = await downloadWebStoreCrx(extId, onProgress) }
    catch (e) { return { error: e instanceof ExtInstallError ? e.message : `Download failed: ${(e as Error).message}` } }
    return _installArchive(crx, path.join(app.getPath('userData'), 'crx-extensions', `ws-${extId}`), 'webstore', { openPanel: true, quiet })
  }
  ipcMain.handle('extensions:installFromWebStore', (e, extId: string) => installWebStore(extId, extProgress(e.sender)))

  // Store extensions with a newer version than the installed one.
  const findExtUpdates = async () => {
    const found: { id: string; name: string; from: string; to: string }[] = []
    await Promise.all(readExtRegistry().map(async e => {
      try {
        const from = String(JSON.parse(fs.readFileSync(path.join(e.path, 'manifest.json'), 'utf8')).version)
        const key = path.basename(e.path)
        let to: string | null = null
        if (e.source === 'webstore') to = await webStoreVersion(key.replace(/^ws-/, ''))
        else if (e.source === 'amo' && !key.startsWith('file-')) {
          const r = await httpsGetFollow(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(key)}/`, { Accept: 'application/json' })
          if (r.status === 200) to = JSON.parse(r.body.toString('utf8'))?.current_version?.version ?? null
        }
        if (to && isNewer(to, from)) found.push({ id: e.id, name: e.name, from, to })
      } catch (_) { /* offline or removed from the store */ }
    }))
    return found
  }
  ipcMain.on('ext:openedFrom', e => {
    const from = tabs.get(activeTabId ?? -1)?.view.webContents
    e.returnValue = _extPopupWin && !_extPopupWin.isDestroyed() && e.sender === _extPopupWin.webContents && from && !from.isDestroyed() ? from.id : 0
  })
  ipcMain.handle('extensions:checkUpdates', findExtUpdates)
  ipcMain.handle('extensions:update', async (e, id: string) => {
    const entry = readExtRegistry().find(x => x.id === id)
    if (!entry) return { error: 'Extension not found' }
    const key = path.basename(entry.path)
    if (entry.source === 'webstore') return installWebStore(key.replace(/^ws-/, ''), extProgress(e.sender), true)
    if (entry.source === 'amo' && !key.startsWith('file-')) return installAmo(key, extProgress(e.sender), true)
    return { error: 'Only extensions from a store can be updated here.' }
  })

  // Install Firefox Add-on (XPI) from the Mozilla AMO catalogue.
  // Flow: AMO API → XPI URL → download → extract ZIP → patch manifest → inject polyfill → loadExtension.
  ipcMain.handle('extensions:installFromAMO', (e, input: string) => installAmo(input, extProgress(e.sender)))
  const installAmo = async (input: string, onProgress?: Progress, quiet = false) => {
    // Accept a bare slug or a full addons.mozilla.org URL.
    const slug = String(input || '').trim().match(/addons\.mozilla\.org\/[^/]+\/firefox\/addon\/([^/?#]+)/)?.[1] ?? String(input || '').trim()
    if (!slug || !/^[\w.-]+$/.test(slug)) return { error: 'Invalid add-on name. Use the part after /addon/ in the AMO link, e.g. ublock-origin.' }
    try {
      // 1. Resolve the XPI URL from the AMO API v5
      const meta = await httpsGetFollow(`https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(slug)}/`, { Accept: 'application/json' })
      if (meta.status === 404) return { error: `No add-on called "${slug}" on Firefox Add-ons. Copy the name from its AMO link.` }
      if (meta.status !== 200) return { error: `Firefox Add-ons is unavailable right now (HTTP ${meta.status}).` }
      let addonMeta: any
      try { addonMeta = JSON.parse(meta.body.toString('utf8')) } catch { return { error: 'Firefox Add-ons returned an unreadable response.' } }
      const xpiUrl: string =
        addonMeta?.current_version?.file?.url ||
        addonMeta?.current_version?.files?.[0]?.url ||
        addonMeta?.current_version?.download_url || ''
      if (!xpiUrl) return { error: `"${slug}" has no downloadable version on Firefox Add-ons.` }
      const addonName: string =
        (typeof addonMeta?.name === 'object' ? (addonMeta.name?.['en-US'] ?? Object.values(addonMeta.name)[0]) : addonMeta?.name) ||
        addonMeta?.slug || slug

      // 2. Download the XPI (redirects to the AMO CDN)
      const xpi = await httpsGetFollow(xpiUrl, {}, onProgress)
      if (xpi.status !== 200) return { error: `Add-on download failed (HTTP ${xpi.status}).` }

      // 3. Unpack, then bridge browser.* → chrome.* for Firefox-only add-ons
      return _installArchive(xpi.body, path.join(app.getPath('userData'), 'amo-extensions', slug), 'amo', {
        openPanel: true, quiet,
        displayName: addonName,
        polyfillFile: 'browser-polyfill.min.js',
        postUnpack: (dir, manifest) => _applyFirefoxPolyfill(dir, manifest),
      })
    } catch (e) {
      return { error: e instanceof ExtInstallError ? e.message : `Install failed: ${(e as Error).message}` }
    }
  }

  // Bookmark update — edit URL or title of an existing bookmark
  ipcMain.handle('bookmark:update', (_e, id: number, updates: { url?: string; title?: string }) => {
    try {
      const sets: string[] = []
      const vals: (string | number)[] = []
      if (updates.url  !== undefined) { sets.push('url = ?');   vals.push(updates.url) }
      if (updates.title !== undefined) { sets.push('title = ?'); vals.push(updates.title) }
      if (sets.length === 0) return false
      vals.push(id)
      getDb().prepare(`UPDATE bookmarks SET ${sets.join(', ')} WHERE id = ?`).run(...vals)
      return true
    } catch { return false }
  })

  // Bookmark check — does the current URL already exist in bookmarks?
  ipcMain.handle('bookmark:check', (_e, url: string) => {
    try {
      const row = getDb().prepare('SELECT id FROM bookmarks WHERE url = ?').get(url) as any
      return !!row
    } catch { return false }
  })

  // ── Transparency Dashboard ────────────────────────────────────────────────────
  ipcMain.handle('transparency:getData', () => {
    const db = getDb()
    const histCount  = (db.prepare('SELECT COUNT(*) as n FROM history').get() as any).n
    const histRange  = db.prepare('SELECT MIN(visited_at) as oldest, MAX(visited_at) as newest FROM history').get() as any
    const bmCount    = (db.prepare('SELECT COUNT(*) as n FROM bookmarks').get() as any).n
    const exts       = extSession().extensions.getAllExtensions()
    const settingRows = db.prepare('SELECT key, value FROM settings').all() as any[]
    const settingsMap: Record<string, string> = {}
    settingRows.forEach((r: any) => { settingsMap[r.key] = isEncrypted(r.value) ? '(encrypted)' : r.value })
    const dbPath = path.join(app.getPath('userData'), 'dhurta.db')
    let dbSizeKb = 0
    try { dbSizeKb = Math.round(fs.statSync(dbPath).size / 1024) } catch (_) {}
    const crashPath = path.join(app.getPath('userData'), 'crash-log.json')
    let crashLogs = 0
    try { crashLogs = (JSON.parse(fs.readFileSync(crashPath, 'utf8')) as any[]).length } catch (_) {}
    const fmt = (ts: number | null) => ts ? new Date(ts * 1000).toLocaleDateString() : null
    return {
      history:    { count: histCount, sealed: isSealedByOs(), oldestDate: fmt(histRange?.oldest), newestDate: fmt(histRange?.newest) },
      bookmarks:  { count: bmCount },
      extensions: { count: exts.length, names: exts.map((e: any) => e.name) },
      settings:   settingsMap,
      dbSizeKb,
      crashLogs,
    }
  })

  ipcMain.handle('transparency:export', () => {
    const db = getDb()
    const history   = getHistory(undefined, Infinity).map(({ url, title, visited_at }) => ({ url, title, visited_at }))
    const bookmarks = db.prepare('SELECT url, title, created_at FROM bookmarks ORDER BY created_at DESC').all()
    const settings  = db.prepare("SELECT key, value FROM settings WHERE value NOT LIKE 'enc1:%'").all()
    const exts      = extSession().extensions.getAllExtensions().map((e: any) => ({ id: e.id, name: e.name, version: e.version }))
    return JSON.stringify({ history, bookmarks, settings, extensions: exts, exportedAt: new Date().toISOString() }, null, 2)
  })

  ipcMain.handle('transparency:sendCrashReport', async () => {
    const crashPath = path.join(app.getPath('userData'), 'crash-log.json')
    let logs: any[] = []
    try { logs = JSON.parse(fs.readFileSync(crashPath, 'utf8')) } catch (_) {}
    if (logs.length === 0) return { success: false, error: 'No crash logs to send' }
    try {
      const body = JSON.stringify({
        description: 'Dhurta anonymous crash report',
        public: false,
        files: { 'crash-report.json': { content: JSON.stringify({ version: app.getVersion(), platform: process.platform, crashes: logs }, null, 2) } },
      })
      const result: any = await new Promise((resolve, reject) => {
        const req = http.request({ hostname: 'api.github.com', path: '/gists', method: 'POST',
          headers: { 'User-Agent': 'Dhurta-Browser', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
          (res) => {
            let data = ''
            res.on('data', (c) => { data += c })
            res.on('end', () => { try { resolve(JSON.parse(data)) } catch { resolve({}) } })
          })
        req.on('error', reject)
        req.write(body)
        req.end()
      })
      fs.writeFileSync(crashPath, '[]', 'utf8')
      return { success: true, url: result.html_url }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  })

  // ── App Lock ──────────────────────────────────────────────────────────────────
  ipcMain.handle('appLock:status', () => ({
    locked: isLockEnabled() && !_sessionUnlocked,
    hasPin: isLockEnabled(),
  }))

  // The lock screen says when it appears and goes, including while setting a PIN.
  ipcMain.handle('appLock:screen', (_e, up: boolean) => setLockScreen(up === true))

  ipcMain.handle('appLock:setup', async (_e, pin: string) => {
    const recovery = await setupPin(pin)
    _sessionUnlocked = true
    return { recovery }
  })

  ipcMain.handle('appLock:unlock', async (_e, pin: string) => {
    const r = await verifyPin(pin)
    if (r.ok) _sessionUnlocked = true
    return r
  })

  ipcMain.handle('appLock:lock', () => {
    _sessionUnlocked = false
    setLockScreen(true)
    const win = getMainWindow()
    if (win) win.webContents.send('appLock:locked')
    return true
  })

  ipcMain.handle('appLock:clear', async (_e, pin: string) => {
    const r = await verifyPin(pin)
    if (r.ok) clearPin()
    return r
  })

  ipcMain.handle('appLock:changePin', (_e, oldPin: string, newPin: string) => changePin(oldPin, newPin))

  ipcMain.handle('appLock:recover', async (_e, phrase: string) => {
    const r = await verifyRecovery(phrase)
    if (r.ok) { clearPin(); _sessionUnlocked = true }
    return r
  })

  // Native three-dot menu — renders at OS level so it appears ABOVE BrowserViews
  ipcMain.handle('menu:showThreeDot', (_e, opts: { url: string; readerMode?: boolean; theme?: 'dark' | 'light'; showBookmarksBar?: boolean }) => {
    const win = getMainWindow()
    if (!win) return

    const send = (action: string, payload?: object) =>
      win.webContents.send('menu:action', { action, ...payload })

    const menu = Menu.buildFromTemplate([
      // ── Tabs ──────────────────────────────────────────────────────────────
      { label: 'New Tab',          accelerator: 'CmdOrCtrl+T', registerAccelerator: false, click: () => send('newTab') },
      { label: 'New Ghost Tab',    accelerator: 'CmdOrCtrl+Shift+N', registerAccelerator: false, click: () => send('newGhostTab') },
      { label: 'Duplicate Tab',    click: () => send('duplicateTab') },
      { type: 'separator' },
      // ── Pages (full pages, like the sidebar) ──────────────────────────────
      { label: 'History',          accelerator: 'CmdOrCtrl+H', registerAccelerator: false, click: () => send('navigate', { url: 'dhurta://history' }) },
      { label: 'Bookmarks',        accelerator: 'CmdOrCtrl+B', registerAccelerator: false, click: () => send('navigate', { url: 'dhurta://bookmarks' }) },
      { label: 'Downloads',        accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: () => send('navigate', { url: 'dhurta://downloads' }) },
      { label: 'Extensions',       click: () => send('panel', { panel: 'extensions' }) },
      { label: 'Privacy & Data', submenu: [
        { label: 'Dhurta Omni',        click: () => send('navigate', { url: 'dhurta://omni' }) },
        { label: 'Security Shield',    click: () => send('panel', { panel: 'security' }) },
        { label: 'My Data Hub',        click: () => send('panel', { panel: 'data' }) },
        { label: 'Transparency Log',   click: () => send('panel', { panel: 'transparency' }) },
        { label: 'Privacy Report',     click: () => send('navigate', { url: 'dhurta://privacy' }) },
      ]},
      { label: 'Ad Blocker', submenu: (() => {
        const ads = adBlockStatus()
        return [
          { label: 'Block Ads', type: 'checkbox' as const, checked: ads.on, click: () => setAdBlock(!ads.on) },
          ...(ads.site && !ads.neverHere ? [{ label: `Block Ads on ${ads.site}`, type: 'checkbox' as const, checked: !ads.siteOff && (ads.on || ads.ghost), enabled: ads.on || ads.ghost, click: () => setAdBlockForSite(ads.site, ads.siteOff) }] : []),
        ]
      })() },
      { label: 'Command Palette…', accelerator: 'CmdOrCtrl+K', registerAccelerator: false, click: () => send('commandPalette') },
      { type: 'separator' },
      // ── Page tools ────────────────────────────────────────────────────────
      { label: 'Find in Page',     accelerator: 'CmdOrCtrl+F', click: () => send('findInPage') },
      { label: 'Reader Mode',      type: 'checkbox', checked: !!opts?.readerMode, click: () => send('urlbarTool', { tool: 'reader' }) },
      { label: 'Eye Protection…',  click: () => send('urlbarTool', { tool: 'warmth' }) },
      { label: opts?.theme === 'light' ? 'Dark Theme' : 'Light Theme', click: () => send('urlbarTool', { tool: 'theme' }) },
      { label: 'Show Bookmarks Bar', type: 'checkbox', checked: !!opts?.showBookmarksBar, click: () => send('urlbarTool', { tool: 'bookmarksBar' }) },
      { label: 'Open File…',       click: () => send('urlbarTool', { tool: 'openFile' }) },
      { label: 'Pop Out Page',     click: () => { popOutTab(activeTabId) } },
      { label: 'Video Picture-in-Picture', accelerator: 'Alt+P', registerAccelerator: false, click: () => { togglePipForActiveTab() } },
      { type: 'separator' },
      // ── Page ──────────────────────────────────────────────────────────────
      { label: 'Bookmark This Page', click: () => {
        const tab = tabs.get(activeTabId)
        if (!tab || isNewTabUrl(tab.url)) return
        try {
          getDb().prepare('INSERT OR IGNORE INTO bookmarks (url, title, favicon) VALUES (?, ?, ?)').run(tab.url, tab.title, tab.favicon)
          win.webContents.send('context-menu:action', { action: 'bookmarkAdded' })
        } catch (_) {}
      }},
      { label: 'Copy URL',          click: () => { const tab = tabs.get(activeTabId); if (tab) clipboard.writeText(tab.url) }},
      { label: 'View Source',        click: () => { const tab = tabs.get(activeTabId); if (tab) send('openInNewTab', { url: 'view-source:' + tab.url, ghost: tab.ghost, containerId: tab.containerId }) }},
      { label: 'Print…',            accelerator: 'CmdOrCtrl+P', click: () => { tabs.get(activeTabId)?.view.webContents.print() }},
      { label: 'Save as PDF…',      click: async () => {
        const tab = tabs.get(activeTabId)
        if (!tab) return
        const win2 = getMainWindow()
        if (!win2) return
        const { filePath } = await dialog.showSaveDialog(win2, {
          title: 'Save Page as PDF',
          defaultPath: `${tab.title || 'page'}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        })
        if (!filePath) return
        try {
          const data = await tab.view.webContents.printToPDF({})
          fs.writeFileSync(filePath, data)
          shell.showItemInFolder(filePath)
        } catch (e) { console.error('[Print] PDF failed:', e) }
      }},
      { type: 'separator' },
      // ── DevTools ──────────────────────────────────────────────────────────
      { label: 'DevTools',           accelerator: 'F12', click: () => {
        const wc = tabs.get(activeTabId)?.view.webContents
        if (!wc) return
        wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach' })
      }},
      { label: 'DevTools — Mobile',  click: () => {
        const wc = tabs.get(activeTabId)?.view.webContents
        if (!wc) return
        wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'bottom' })
      }},
      { type: 'separator' },
      { label: 'Keyboard Shortcuts',  accelerator: '?', registerAccelerator: false, click: () => send('panel', { panel: 'shortcuts' }) },
      { label: 'Settings',            click: () => send('navigate', { url: 'dhurta://settings' }) },
    ])
    menu.popup({ window: win })
  })

  // ── Picture-in-Picture / Pop-out window ─────────────────────────────────────
  // Video PiP — triggers HTML5 requestPictureInPicture() on the playing video
  ipcMain.handle('pip:videoMode', () => togglePipForActiveTab())

  // Page pop-out — move the active tab into a floating always-on-top window
  ipcMain.handle('pip:openPage', () => popOutTab(activeTabId))

  ipcMain.handle('pip:winClose', () => {
    if (popoutWin && !popoutWin.isDestroyed()) popoutWin.close()
  })

  ipcMain.handle('pip:goBack', () => {
    popoutView?.webContents.goBack()
  })

  ipcMain.handle('pip:goForward', () => {
    popoutView?.webContents.goForward()
  })

  ipcMain.handle('pip:reload', () => {
    popoutView?.webContents.reload()
  })

  ipcMain.handle('pip:setAlwaysOnTop', (_e, val: boolean) => {
    if (popoutWin && !popoutWin.isDestroyed()) popoutWin.setAlwaysOnTop(val, 'screen-saver')
  })

  ipcMain.handle('pip:setOpacity', (_e, val: number) => {
    if (popoutWin && !popoutWin.isDestroyed()) popoutWin.setOpacity(val)
  })

  ipcMain.handle('pip:minimize', () => {
    if (popoutWin && !popoutWin.isDestroyed()) popoutWin.minimize()
  })

  ipcMain.handle('pip:toggleMaximize', () => {
    if (!popoutWin || popoutWin.isDestroyed()) return
    if (popoutWin.isMaximized()) popoutWin.unmaximize()
    else popoutWin.maximize()
  })

  // Focus the main browser window without closing the pop-out (matches video PiP's ⬡ Browser button)
  ipcMain.handle('pip:focusMain', () => {
    const win = getMainWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
    win.moveTop()
  })

  ipcMain.handle('pip:openInMain', () => {
    returnPoppedTab()
    if (popoutWin && !popoutWin.isDestroyed()) popoutWin.close()
  })

  ipcMain.handle('pip:status', () => ({
    isOpen: !!(popoutWin && !popoutWin.isDestroyed()),
    url: popoutView?.webContents.getURL() ?? '',
  }))

  // ── Gesture routing ──────────────────────────────────────────────────────────
  // webviewPreload.js sends these IPCs from inside BrowserView pages.
  // event.sender is the BrowserView's webContents — operate on it directly.

  ipcMain.on('gesture:swipe', (event, direction: string) => {
    if (!gestureSwipe) return
    const wc = event.sender
    if (direction === 'left') {
      for (const [id, t] of tabs) {
        if (t.view.webContents === wc) { goBackOrHome(wc, id); break }
      }
    } else if (direction === 'right') {
      wc.goForward()
    }
  })

  // Pinch-to-zoom detected in the preload via Ctrl+Wheel.
  //   'in'  = pinch out (spread fingers) → zoom in,  capped at 200%
  //   'out' = pinch in  (squeeze)        → zoom out, floored at 90%
  ipcMain.on('gesture:zoom', (event, direction: 'in' | 'out') => {
    if (!gesturePinchZoom) return
    const wc = event.sender
    if (wc.isDestroyed()) return
    const current = wc.getZoomFactor()
    const next = direction === 'in'
      ? Math.min(2.0, parseFloat((current + 0.05).toFixed(2)))
      : Math.max(0.9, parseFloat((current - 0.05).toFixed(2)))
    if (next === current) return
    wc.setZoomFactor(next)
    const win = getMainWindow()
    if (win) {
      for (const [id, t] of tabs) {
        if (t.view.webContents === wc) {
          win.webContents.send('zoom:level', { tabId: id, level: next })
          break
        }
      }
    }
  })

  // Load gesture flags from DB so the in-memory cache is correct from the first gesture.
  try {
    const pg = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('gesturePinchZoom') as any
    const gs = getDb().prepare('SELECT value FROM settings WHERE key = ?').get('gestureSwipe') as any
    if (pg) gesturePinchZoom = pg.value !== 'false'
    if (gs) gestureSwipe     = gs.value !== 'false'
  } catch (_) {}

  // Download tracking: register will-download on all known sessions immediately.
  // This MUST be called unconditionally — getMainWindow() is null here (createWindow
  // hasn't run yet), so the old `if (win)` guard silently skipped it every launch.
  // The handler now resolves the window lazily at event-fire time.
  setupDownloadTracking()

  // Media detection: sniff video/audio responses so the UI can offer downloads.
  setupMediaDetection()

  // ── Media download IPC ────────────────────────────────────────────────────
  // Direct download: hand off to Electron's built-in downloader (same as right-
  // click → "Save as") which uses the existing download tracking / panel.
  mediaEnabled = permissionDeps.getSetting('mediaDownloaderEnabled') === 'true'
  ipcMain.handle('media:getEnabled', () => mediaEnabled)
  ipcMain.handle('media:setEnabled', (_e, on: boolean) => {
    mediaEnabled = on === true
    permissionDeps.setSetting('mediaDownloaderEnabled', String(mediaEnabled))
    if (!mediaEnabled) { _mediaSeenUrls.clear(); stopAllMediaJobs() }
    const w = getMainWindow()
    if (w) safeSend(w, 'media:enabledChanged', mediaEnabled)
    return mediaEnabled
  })

  ipcMain.handle('media:download', async (_e, url: string) => {
    if (!mediaEnabled) return { ok: false, error: 'Media Downloader is off.' }
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { ok: false, error: 'Only web addresses can be downloaded.' }
    const win = getMainWindow()
    if (!win) return { ok: false, error: 'no window' }
    try {
      // Find the active BrowserView's webContents to trigger the download in
      // that session (important for authenticated content on partitioned sessions).
      const tab = [...tabs.values()].find(t => t.id === activeTabId)
      const wc = tab?.view.webContents ?? win.webContents
      wc.downloadURL(url)
      return { ok: true }
    } catch (e: any) {
      return { ok: false, error: String(e?.message) }
    }
  })

  // yt-dlp / ffmpeg presence, and user-approved install into userData
  ipcMain.handle('media:ytdlpAvailable', async () => (await getMediaToolsStatus()).ytdlp.installed)
  ipcMain.handle('media:toolsStatus', () => getMediaToolsStatus())
  ipcMain.handle('media:installTools', (_e, opts?: { updateYtdlp?: boolean }) => {
    if (!mediaEnabled) return { ok: false, error: 'Media Downloader is off.' }
    const win = getMainWindow()
    return installMediaTools(win, { updateYtdlp: !!opts?.updateYtdlp }, p => {
      if (win && !win.isDestroyed()) win.webContents.send('media:installProgress', p)
    })
  })

  // New Tab backgrounds from senses.dhurta.org (electron/senses.ts)
  registerSensesIpc()

  // Quality picker + yt-dlp jobs (electron/mediaDownloader.ts)
  const stopAllMediaJobs = registerMediaDownloaderIpc({
    isEnabled: () => mediaEnabled,
    getTab: (tabId: number) => {
      const t = tabs.get(tabId)
      if (!t || t.view.webContents.isDestroyed()) return null
      return { wc: t.view.webContents, ghost: !!t.ghost, url: t.url, title: t.title }
    },
    getWindow: getMainWindow,
  })

  // NOTE: Window resize listeners and VPN restoration are deferred to
  // setupWindowListeners(), which must be called from main.ts AFTER createWindow()
  // runs.  getMainWindow() is null here, so any code inside an `if (win)` guard
  // placed here would silently never execute.

  // Image picker for wallpaper — read file and return base64 data URL so it
  // works reliably regardless of spaces/special chars in the file path.
  ipcMain.handle('file:pickImage', async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win!, {
      title: 'Choose Wallpaper',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    try {
      const filePath = result.filePaths[0]
      const data = fs.readFileSync(filePath)
      const ext = path.extname(filePath).slice(1).toLowerCase()
      const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
      return `data:${mime};base64,${data.toString('base64')}`
    } catch {
      // Fallback: use properly-encoded file:// URL
      return pathToFileURL(result.filePaths[0]).href
    }
  })

  // Kill-switch, VPN (vpn:*), and IP-leak checks (omni:checkIp / omni:checkRealIp)
  // are registered by the network layer — see registerNetworkLayer(...) below.

  // Network connectivity check — actual internet reachability (not just adapter status).
  // The renderer's navigator.onLine only reflects whether a network adapter exists,
  // which is always true in Electron even when the real internet is unreachable.
  ipcMain.handle('net:checkOnline', async () => {
    try {
      const resp = await net.fetch('https://clients3.google.com/generate_204', {
        signal: AbortSignal.timeout(5000),
      } as any)
      return resp.status === 204 || resp.ok
    } catch {
      try {
        const resp = await net.fetch('http://www.gstatic.com/generate_204', {
          signal: AbortSignal.timeout(4000),
        } as any)
        return resp.status === 204 || resp.ok
      } catch { return false }
    }
  })

  // Ad/tracker blocking counter — concrete "here's what was stopped" stat.
  ipcMain.handle('omni:getBlockedCount', () => getBlockedCount())
  ipcMain.handle('ads:status', () => adBlockStatus())
  ipcMain.handle('ads:set', (_e, on: boolean) => setAdBlock(!!on))
  ipcMain.handle('ads:setSite', (_e, site: string, on: boolean) => setAdBlockForSite(String(site), !!on))
  ipcMain.handle('omni:getBlockedLog', () => getBlockedLog())

  // Live fingerprint scan of the active tab — reads the ACTUAL values a real
  // website sees right now (not this internal dhurta:// page's own values,
  // which run in a different, unprotected context). Flags each surface as
  // leaking or protected against the baseline-normalized values webviewPreload.js
  // sets on every tab.
  ipcMain.handle('omni:getFingerprint', async (_e, tabId?: number) => {
    const tab = tabId != null ? tabs.get(tabId) : tabs.get(activeTabId)
    if (!tab || isNewTabUrl(tab.url)) {
      return { error: 'No website open in the active tab — open a page to scan it.' }
    }
    try {
      const result = await tab.view.webContents.executeJavaScript(`
        (function () {
          var gl = null
          try {
            var c = document.createElement('canvas')
            gl = c.getContext('webgl') || c.getContext('experimental-webgl')
          } catch (_) {}
          var vendor = '', renderer = ''
          try {
            if (gl) {
              var ext = gl.getExtension('WEBGL_debug_renderer_info')
              if (ext) {
                vendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)
                renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
              }
            }
          } catch (_) {}
          return {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            screenWidth: screen.width,
            screenHeight: screen.height,
            colorDepth: screen.colorDepth,
            devicePixelRatio: window.devicePixelRatio,
            hardwareConcurrency: navigator.hardwareConcurrency,
            deviceMemory: navigator.deviceMemory,
            languages: (navigator.languages || []).join(', '),
            doNotTrack: navigator.doNotTrack,
            webdriver: navigator.webdriver,
            pluginsCount: navigator.plugins ? navigator.plugins.length : 0,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            webglVendor: vendor,
            webglRenderer: renderer,
          }
        })()
      `)
      return { success: true, ...result }
    } catch (e) {
      return { error: String(e) }
    }
  })

  // Bridge — browser-to-browser connect via 6-digit code
  ipcMain.handle('bridge:host', () => {
    if (bridgeServer) { try { bridgeServer.close() } catch (_) {} }
    bridgeCode = String(Math.floor(100000 + Math.random() * 900000))
    const port = codeToPort(bridgeCode)

    bridgeServer = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST')
      if (req.method === 'GET') {
        const tab = tabs.get(activeTabId)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ url: tab?.url ?? '', title: tab?.title ?? '', favicon: tab?.favicon ?? '' }))
      } else if (req.method === 'POST') {
        let body = ''
        req.on('data', (d) => { body += d })
        req.on('end', () => {
          try {
            const data = JSON.parse(body)
            if (data.url) getMainWindow()?.webContents.send('bridge:incoming', data)
          } catch (_) {}
          res.writeHead(200); res.end('ok')
        })
      } else {
        res.writeHead(404); res.end()
      }
    })
    bridgeServer.listen(port, '0.0.0.0')
    return { code: bridgeCode, port }
  })

  ipcMain.handle('bridge:stop', () => {
    if (bridgeServer) { try { bridgeServer.close() } catch (_) {} }
    bridgeServer = null
    bridgeCode = null
  })

  // Peek at a peer's state (main process does the HTTP fetch — no CSP issues)
  ipcMain.handle('bridge:peek', (_e, code: string) => {
    const port = codeToPort(code)
    return new Promise<object | null>((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/`, { timeout: 3000 }, (res) => {
        let body = ''
        res.on('data', (d) => { body += d })
        res.on('end', () => { try { resolve(JSON.parse(body)) } catch { resolve(null) } })
      })
      req.on('error', () => resolve(null))
      req.on('timeout', () => { req.destroy(); resolve(null) })
    })
  })

  // Push our URL to a peer that is hosting
  ipcMain.handle('bridge:push', (_e, code: string, url: string, title: string) => {
    const port = codeToPort(code)
    const data = JSON.stringify({ url, title })
    return new Promise<boolean>((resolve) => {
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', timeout: 3000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } },
        (res) => { res.resume(); res.on('end', () => resolve(true)) }
      )
      req.on('error', () => resolve(false))
      req.write(data)
      req.end()
    })
  })

  // Search suggestions — fetched server-side so CORS never blocks the renderer.
  // Returns up to 8 suggestion strings in OpenSearch list format.
  ipcMain.handle('suggest:fetch', async (_e, engine: string, query: string) => {
    // Ghost tabs never send keystrokes anywhere: this request would go out on the
    // default session, outside Tor. (Tor Browser turns suggestions off too.)
    if (tabs.get(activeTabId)?.ghost) return []
    const q = typeof query === 'string' ? query.trim().slice(0, 200) : ''
    if (!q) return []
    const enc = encodeURIComponent(q)
    let url: string
    switch (engine) {
      case 'google':     url = `https://suggestqueries.google.com/complete/search?client=firefox&q=${enc}`; break
      case 'bing':       url = `https://api.bing.com/osjson.aspx?query=${enc}`; break
      case 'ecosia':     url = `https://ac.ecosia.org/?q=${enc}&type=list`; break
      case 'yahoo':      url = `https://ff.search.yahoo.com/gossip?command=${enc}&output=fxjson`; break
      // startpage, qwant, brave, duckduckgo, custom all fall through to DDG
      default:           url = `https://duckduckgo.com/ac/?q=${enc}&type=list`; break
    }
    try {
      const resp = await net.fetch(url, { signal: AbortSignal.timeout(3000) } as any)
      if (!resp.ok) return []
      const json = await resp.json() as any
      // OpenSearch format: [queryStr, [s1, s2, ...]]
      if (Array.isArray(json) && Array.isArray(json[1])) return (json[1] as string[]).slice(0, 8)
      // DDG ac format: [{phrase: "..."}, ...]
      if (Array.isArray(json) && json.length > 0 && json[0]?.phrase)
        return (json as Array<{ phrase: string }>).map(x => x.phrase).slice(0, 8)
      return []
    } catch { return [] }
  })

  // Site info — connection, cookie count, and permission status for the active tab's origin
  ipcMain.handle('site:getInfo', async (_e, tabId: number) => {
    const tab = tabs.get(tabId) ?? tabs.get(activeTabId)
    if (!tab) return null
    const url = tab.view.webContents.getURL()
    if (!url || url.startsWith('dhurta://') || url === 'about:blank' || url === '') return null
    let domain = '', isHttps = false, origin = ''
    try {
      const u = new URL(url)
      domain = u.hostname
      isHttps = u.protocol === 'https:'
      origin = u.origin
    } catch { return null }
    const ses = tab.view.webContents.session
    const cookies = await ses.cookies.get({ domain }).catch(() => [] as any[])
    return { url, domain, isHttps, origin, cookieCount: cookies.length }
  })

  // Clear cookies + storage for the active tab's origin
  ipcMain.handle('site:clearData', async (_e, tabId: number) => {
    const tab = tabs.get(tabId) ?? tabs.get(activeTabId)
    if (!tab) return false
    const url = tab.view.webContents.getURL()
    if (!url || url.startsWith('dhurta://')) return false
    let origin = ''
    try { origin = new URL(url).origin } catch { return false }
    const ses = tab.view.webContents.session
    await ses.clearStorageData({ origin, storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage', 'serviceworkers'] }).catch(() => {})
    await ses.clearCache().catch(() => {})
    return true
  })

  // Clear site from history by domain
  ipcMain.handle('site:clearHistory', async (_e, domain: string) => {
    if (!domain) return
    deleteHistoryOf(domain)
  })

  // Data Hub — cookie counts per site in the normal (persistent) session
  ipcMain.handle('data:cookieDomains', async () => {
    const ses = session.fromPartition('persist:default')
    const all = await ses.cookies.get({}).catch(() => [] as Electron.Cookie[])
    const counts = new Map<string, number>()
    for (const c of all) {
      const d = (c.domain ?? '').replace(/^\./, '')
      if (d) counts.set(d, (counts.get(d) ?? 0) + 1)
    }
    return [...counts.entries()].map(([domain, cookies]) => ({ domain, cookies })).sort((a, b) => b.cookies - a.cookies)
  })

  // Data Hub — storage usage of the page open in a tab (measured inside the page)
  ipcMain.handle('data:siteUsage', async (_e, tabId: number) => {
    const tab = tabs.get(tabId)
    if (!tab) return null
    const url = tab.view.webContents.getURL()
    if (!/^https?:/.test(url)) return null
    try {
      return await tab.view.webContents.executeJavaScript(`(async () => {
        const e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}
        const d = e.usageDetails || {}
        let ls = 0
        try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; ls += (k.length + (localStorage.getItem(k) || '').length) * 2 } } catch {}
        return { host: location.host, usage: e.usage || 0, indexedDB: d.indexedDB || 0, caches: d.caches || 0, serviceWorkers: d.serviceWorkerRegistrations || 0, localStorage: ls }
      })()`, true)
    } catch { return null }
  })

  // Data Hub — clear cookies + site storage for one domain in the normal session
  ipcMain.handle('data:clearDomain', async (_e, domain: string) => {
    if (typeof domain !== 'string' || !/^[a-z0-9.-]+(:\d+)?$/i.test(domain)) return false
    const ses = session.fromPartition('persist:default')
    const host = domain.replace(/:\d+$/, '')
    const cookies = await ses.cookies.get({ domain: host }).catch(() => [] as Electron.Cookie[])
    await Promise.all(cookies.map(c => {
      const d = (c.domain ?? host).replace(/^\./, '')
      return ses.cookies.remove(`${c.secure ? 'https' : 'http'}://${d}${c.path ?? '/'}`, c.name).catch(() => {})
    }))
    for (const scheme of ['https', 'http']) {
      await ses.clearStorageData({ origin: `${scheme}://${domain}`, storages: ['localstorage', 'indexdb', 'cachestorage', 'serviceworkers', 'filesystem'] }).catch(() => {})
    }
    return true
  })
}

// ── Post-window setup ─────────────────────────────────────────────────────────
// Must be called from main.ts AFTER createWindow() so getMainWindow() is valid.
// registerIpcHandlers() runs before the window exists, so anything that needs the
// BrowserWindow instance must live here instead.
export function setupWindowListeners() {
  const win = getMainWindow()
  if (!win) {
    console.warn('[Dhurta] setupWindowListeners: no main window yet — call after createWindow()')
    return
  }

  // Right-click menu for the React chrome (new-tab page, URL bar, search bar).
  // BrowserView tabs have their own handler wired up in attachViewEvents.
  win.webContents.on('context-menu', (_e, params) => {
    const items: Electron.MenuItemConstructorOptions[] = []
    if (params.isEditable) {
      if (params.editFlags?.canCut)   items.push({ label: 'Cut',        click: () => win.webContents.cut() })
      if (params.editFlags?.canCopy || params.selectionText)
                                      items.push({ label: 'Copy',       click: () => win.webContents.copy() })
                                      items.push({ label: 'Paste',      click: () => win.webContents.paste() })
                                      items.push({ label: 'Select All', click: () => win.webContents.selectAll() })
    } else if (params.selectionText) {
      items.push({ label: 'Copy', click: () => win.webContents.copy() })
    }
    // Always show a menu — non-editable blank areas get Paste (so users can paste URLs)
    if (items.length === 0) {
      items.push({ label: 'Paste', click: () => win.webContents.paste() })
    }
    Menu.buildFromTemplate(items).popup({ window: win })
  })

  // ── BrowserView bounds ────────────────────────────────────────────────────
  // Recalculate BrowserView bounds on every window state change so the view
  // never overlaps the React chrome (sidebar 64 px left, URL bar + tab bar 112 px top).
  // setAutoResize({ width, height }) handles proportional resize but does NOT
  // update x/y — explicit setBounds is needed after maximize/restore/fullscreen.
  const updateActiveBounds = () => {
    const tab = tabs.get(activeTabId)
    if (!tab || isNewTabUrl(tab.url)) return
    tab.view.setBounds(getTabBounds(win))
  }
  // Double-fire: once immediately (for synchronous transitions) and once after a
  // short delay (so getBounds() reflects the settled post-transition size on Windows).
  const updateWithDelay = () => {
    updateActiveBounds()
    _repositionConnTroublePopup()
    setTimeout(() => { updateActiveBounds(); _repositionConnTroublePopup() }, 80)
  }
  win.on('resize',           updateWithDelay)
  win.on('restore',          updateWithDelay)
  win.on('maximize',         updateWithDelay)
  win.on('unmaximize',       updateWithDelay)
  win.on('enter-full-screen', updateWithDelay)
  win.on('leave-full-screen', updateWithDelay)
  win.on('move',             () => _repositionConnTroublePopup())

  // alwaysOnTop is a Windows/OS-level flag — it has no concept of "on top of
  // just this app's own page area," so left alone it keeps the popup floating
  // above EVERY other window on the desktop, including apps the user has
  // switched to. Hiding it whenever the main window itself isn't the focused/
  // visible one confines it to reading as part of Dhurta's own page, not a
  // stray system-wide overlay. showInactive() on the way back avoids stealing
  // focus away from whatever the user just clicked into.
  win.on('blur',     () => _connTroublePopupWin?.hide())
  win.on('minimize', () => _connTroublePopupWin?.hide())
  win.on('focus',    () => { if (_connTroublePopupData) _connTroublePopupWin?.showInactive() })
  win.on('restore',  () => { if (_connTroublePopupData) _connTroublePopupWin?.showInactive() })

  // ── macOS 3-finger swipe navigation ──────────────────────────────────────
  ;(win as any).on('swipe', (_e: unknown, direction: string) => {
    if (!gestureSwipe) return
    const tab = tabs.get(activeTabId)
    if (!tab) return
    if (direction === 'left')  goBackOrHome(tab.view.webContents, activeTabId)
    else if (direction === 'right') tab.view.webContents.goForward()
  })

  // ── Chakra Shield startup defaults ────────────────────────────────────────
  // On a brand-new install OR after Nuclear Wipe (which deletes the entire DB),
  // the 'chakra_initialized' key is absent. Write all Chakra security flags as
  // enabled so the browser launches with full protection by default — the user
  // never has to manually activate it — except IP rotation (see below).
  {
    const initialized = getDb()
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('chakra_initialized') as { value: string } | undefined
    if (!initialized) {
      const db = getDb()
      const set = (k: string, v: string) =>
        db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, v)
      set('security_antiFingerprint', 'true')
      set('security_blockWebRTC',     'true')
      // Auto-Clean stays OFF by default even in the out-of-box Chakra bundle —
      // it wipes cookies/cache/session storage on every tab close, which is a
      // more disruptive default than the other protections (it can log users
      // out of sites they want to stay signed into). Users opt in explicitly;
      // Ghost Mode still forces it on for its own session (see enableGhostMode
      // in OmniPage.tsx / useBrowser.ts), since Ghost Mode's whole point is
      // leaving nothing behind.
      set('security_autoClean',       'false')
      set('security_cookieGuard',     'true')
      set('security_adBlocker',       'true')
      // IP rotation stays OFF on a new install. It routes every normal tab through a
      // random free public proxy: for ~30 s at launch everything is blocked while one
      // is found, and the proxies are slow and can't be trusted with traffic (one
      // served an invalid HTTPS certificate in testing). Chakra Shield turns it on
      // when the user clicks it, with the risk warning shown there.
      set('security_ipRotation',      'false')
      set('chakra_initialized',       'true')
    }
  }

  // ── VPN restoration ───────────────────────────────────────────────────────
  // Re-apply a previously active proxy so VPN survives app restarts (net layer
  // handles the "active but no saved proxy yet" first-run case by fetching fresh).
  restoreVpnOnStartup().catch(() => {})

  // ── Dhurta Black: Storage Containers ─────────────────────────────────────
  ipcMain.handle('containers:get',    () => dbGetContainers())
  ipcMain.handle('containers:create', (_e, name: string, color: string, icon: string) => dbCreateContainer(name, color, icon))
  ipcMain.handle('containers:update', (_e, id: number, updates: { name?: string; color?: string; icon?: string }) => dbUpdateContainer(id, updates))
  ipcMain.handle('containers:delete', (_e, id: number) => {
    clearContainerData(id).catch(() => {})
    _containerSessions.delete(id)
    return dbDeleteContainer(id)
  })
  ipcMain.handle('containers:assignTab', (_e, _tabId: number, _containerId: number | null) => true)
  // Wipe one container's cookies / storage / cache without deleting it, then
  // reload its open tabs so they pick up the signed-out state immediately.
  ipcMain.handle('containers:clearData', async (_e, id: number) => {
    if (!id) return false
    await clearContainerData(id)
    for (const [, t] of tabs) {
      if (t.containerId === id && !t.view.webContents.isDestroyed() && !isNewTabUrl(t.url)) t.view.webContents.reload()
    }
    return true
  })

  // ── Dhurta Black: Per-site fingerprint overrides ─────────────────────────
  ipcMain.handle('fp:getOverrides', () => {
    const rows = getDb().prepare('SELECT origin, mode FROM fp_overrides').all() as { origin: string; mode: string }[]
    return rows.map(r => ({ origin: r.origin, mode: r.mode }))
  })
  ipcMain.handle('fp:setOverride', (_e, origin: string, mode: string) => {
    getDb().prepare('INSERT OR REPLACE INTO fp_overrides (origin, mode) VALUES (?, ?)').run(origin, mode)
  })
  ipcMain.handle('fp:deleteOverride', (_e, origin: string) => {
    getDb().prepare('DELETE FROM fp_overrides WHERE origin = ?').run(origin)
  })

  // ── Dhurta Black: Proxy Matrix ────────────────────────────────────────────
  ipcMain.handle('proxy:getRules', () => {
    const rows = getDb().prepare('SELECT id, pattern, proxy_type, proxy_address, enabled, sort_order FROM proxy_rules ORDER BY sort_order').all() as any[]
    return rows.map(r => ({ id: r.id, pattern: r.pattern, proxyType: r.proxy_type, proxyAddress: r.proxy_address, enabled: !!r.enabled, sortOrder: r.sort_order }))
  })
  ipcMain.handle('proxy:addRule', (_e, rule: { pattern: string; proxyType: string; proxyAddress: string; enabled: boolean; sortOrder: number }) => {
    const db = getDb()
    const info = db.prepare('INSERT INTO proxy_rules (pattern, proxy_type, proxy_address, enabled, sort_order) VALUES (?,?,?,?,?)').run(rule.pattern, rule.proxyType, rule.proxyAddress, rule.enabled ? 1 : 0, rule.sortOrder)
    const row = db.prepare('SELECT id, pattern, proxy_type, proxy_address, enabled, sort_order FROM proxy_rules WHERE id = ?').get(info.lastInsertRowid) as any
    return { id: row.id, pattern: row.pattern, proxyType: row.proxy_type, proxyAddress: row.proxy_address, enabled: !!row.enabled, sortOrder: row.sort_order }
  })
  ipcMain.handle('proxy:updateRule', (_e, id: number, updates: { proxyType?: string; proxyAddress?: string; enabled?: boolean }) => {
    const fields: string[] = []; const vals: unknown[] = []
    if (updates.proxyType  !== undefined) { fields.push('proxy_type = ?');    vals.push(updates.proxyType) }
    if (updates.proxyAddress !== undefined) { fields.push('proxy_address = ?'); vals.push(updates.proxyAddress) }
    if (updates.enabled !== undefined) { fields.push('enabled = ?'); vals.push(updates.enabled ? 1 : 0) }
    if (!fields.length) return false
    vals.push(id)
    return getDb().prepare(`UPDATE proxy_rules SET ${fields.join(', ')} WHERE id = ?`).run(...vals as []).changes > 0
  })
  ipcMain.handle('proxy:deleteRule', (_e, id: number) => getDb().prepare('DELETE FROM proxy_rules WHERE id = ?').run(id).changes > 0)
  ipcMain.handle('proxy:reorder',   (_e, orderedIds: number[]) => {
    const stmt = getDb().prepare('UPDATE proxy_rules SET sort_order = ? WHERE id = ?')
    orderedIds.forEach((id, i) => stmt.run(i, id))
  })

  // ── Dhurta Black: MCP Server ──────────────────────────────────────────────
  ipcMain.handle('mcp:start', () => startMcpServer({
    state: () => { const t = tabs.get(activeTabId); return { url: t?.url ?? '', title: t?.title ?? '', tabCount: tabs.size } },
    open: url => { const w = getMainWindow(); if (w) safeSend(w, 'tab:openUrl', { url, ghost: false, containerId: null }) },
  }))
  ipcMain.handle('mcp:stop',   async () => { await stopMcpServer() })
  ipcMain.handle('mcp:status', () => getMcpStatus())

  // ── Dhurta Black: Code Sandbox ────────────────────────────────────────────
  ipcMain.handle('sandbox:execute', async (_e, tabId: number, code: string) => {
    const win = getMainWindow()
    if (!win) return { error: 'No main window', logs: [] }
    const views = (win as any).getBrowserViews?.() ?? []
    const view: BrowserView | undefined = views.find((v: BrowserView) => (v as any).__tabId === tabId) ?? views[0]
    if (!view) return { error: 'Tab not found', logs: [] }
    const logs: string[] = []
    const wrapped = `
      (function() {
        const _logs = [];
        const _origLog = console.log.bind(console);
        console.log = (...a) => { _logs.push(a.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' ')); _origLog(...a) };
        try {
          const _result = eval(${JSON.stringify(code)});
          return { result: _result, logs: _logs };
        } catch(e) {
          return { error: e.message, logs: _logs };
        } finally {
          console.log = _origLog;
        }
      })()`
    try {
      const r = await view.webContents.executeJavaScript(wrapped, true)
      return { result: r?.result, error: r?.error, logs: r?.logs ?? logs }
    } catch (e: any) {
      return { error: String(e), logs }
    }
  })

  ipcMain.handle('sandbox:getSnippets', () => {
    const rows = getDb().prepare('SELECT id, name, code, created_at FROM snippets ORDER BY id DESC').all() as any[]
    return rows.map(r => ({ id: r.id, name: r.name, code: r.code, createdAt: r.created_at }))
  })
  ipcMain.handle('sandbox:saveSnippet', (_e, name: string, code: string) => {
    const db = getDb()
    const info = db.prepare('INSERT INTO snippets (name, code) VALUES (?, ?)').run(name, code)
    const row = db.prepare('SELECT id, name, code, created_at FROM snippets WHERE id = ?').get(info.lastInsertRowid) as any
    return { id: row.id, name: row.name, code: row.code, createdAt: row.created_at }
  })
  ipcMain.handle('sandbox:deleteSnippet', (_e, id: number) => getDb().prepare('DELETE FROM snippets WHERE id = ?').run(id).changes > 0)

  // ── Dhurta Black: Profiles ────────────────────────────────────────────────
  ipcMain.handle('profiles:get',    () => getProfiles())
  ipcMain.handle('profiles:create', (_e, name: string) => createProfile(name))
  ipcMain.handle('profiles:rename', (_e, id: string, name: string) => renameProfile(id, name))
  ipcMain.handle('profiles:delete', (_e, id: string) => deleteProfile(id))
  ipcMain.handle('profiles:open',   (_e, id: string) => openProfile(id))
  // The avatar in the title bar. A native menu, so it shows above web pages.
  ipcMain.handle('profiles:menu', (_e, x: number, y: number) => {
    const win = getMainWindow()
    if (!win) return
    const panel = (create: boolean) => () => safeSend(win, 'menu:action', { action: 'panel', panel: 'profiles', create })
    Menu.buildFromTemplate([
      ...getProfiles().map(p => ({
        label: p.name.replace(/&/g, '&&') + (p.current ? '  (this window)' : p.running ? '  (open)' : ''),
        icon: dot(p.color, 16), enabled: !p.current, click: () => { openProfile(p.id) },
      })),
      { type: 'separator' },
      { label: 'Add Profile…', click: panel(true) },
      { label: 'Manage Profiles…', click: panel(false) },
    ]).popup({ window: win, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) })
  })
  ipcMain.handle('profiles:burn',   () => clearBrowsingData('everything', true))
}
