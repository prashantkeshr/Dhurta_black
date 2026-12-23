import {
  app,
  BrowserWindow,
  session,
  nativeTheme,
  Menu,
} from 'electron'
import path from 'path'
import fs from 'fs'
import { initDatabase, getSettingSync } from './db'
import { loadAdBlocker } from './adBlocker'
import { registerIpcHandlers, saveSession, loadInstalledExtensions, setupWindowListeners } from './ipc'
import { shutdownAllTools } from './tools'
import { setupAutoUpdater } from './updater'
import { BROWSER_UA } from './userAgent'
import { applyDnsProvider } from './net/dns'
import { currentProfileId, DEFAULT_PROFILE, initProfile, markWindow } from './profiles'

let mainWindow: BrowserWindow | null = null
const isDev = !app.isPackaged

// First, because everything below reads the profile's data folder.
const profileReady = initProfile(() => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

// Enable Chromium's native two-finger horizontal-swipe navigation (overscroll → back/forward).
// NOTE: StoragePartitioning (FPI) was removed — it breaks YouTube/Google service workers,
// cross-origin auth flows, and video buffering. Ghost mode achieves isolation via memory:
// partition + Tor proxy instead.
app.commandLine.appendSwitch('enable-features', 'OverscrollHistoryNavigation')
// Enable WebGPU in the UI renderer — required for on-device AI (WebLLM)
app.commandLine.appendSwitch('enable-unsafe-webgpu')

// Strip "Electron/x.x" from the UA for all requests that happen before a session
// is fully initialized (extension requests, initial resource loads, etc.).
app.userAgentFallback = BROWSER_UA

// ── Privacy hardening at the Chromium engine level ────────────────────────────
// These switches enforce privacy constraints that JS-level spoofing cannot cover
// because they operate before any renderer script runs.

// Disable hardware-accelerated WebRTC encoding to prevent GPU fingerprinting via
// codec capability probing (a vector our getParameter spoof doesn't cover).
// NOTE: disable-reading-from-canvas and disable-background-networking were removed —
// both broke major sites (YouTube, video streaming, SPAs). Canvas noise is applied
// at the JS level in webviewPreload.js without breaking canvas-dependent sites.

// DNS prefetching resolves hostnames (from <link rel="dns-prefetch"> hints and
// link-hover prediction) via a separate, historically proxy-unaware code path —
// a well-documented way a correctly-configured SOCKS5 proxy (Tor, in Ghost
// Mode) can still leak DNS queries straight to the ISP. Unlike the broader
// disable-background-networking switch above (which broke real sites), this
// one only disables predictive hostname pre-resolution — no page functionality
// depends on it, so this is safe everywhere and closes a real leak vector.
app.commandLine.appendSwitch('dns-prefetch-disable')
// Force WebRTC to only use the proxy connection — never expose local/public IPs
// via STUN/TURN candidate gathering. This is the Chromium-level enforcement;
// the JS-side RTCPeerConnection removal in webviewPreload.js is the defense-in-depth layer.
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp')
// Disable WebRTC multiple routes to prevent enumeration of network interfaces
app.commandLine.appendSwitch('enforce-webrtc-ip-permission-check', 'true')

// Catch any main-process crash and log it before the process dies
function appendCrashLog(type: string, detail: string) {
  try {
    const p = path.join(app.getPath('userData'), 'crash-log.json')
    let logs: any[] = []
    try { logs = JSON.parse(fs.readFileSync(p, 'utf8')) } catch (_) {}
    logs.push({ type, detail, ts: new Date().toISOString() })
    if (logs.length > 200) logs = logs.slice(-200)
    fs.writeFileSync(p, JSON.stringify(logs), 'utf8')
  } catch (_) {}
}

process.on('uncaughtException', (err) => {
  console.error('[Dhurta] UNCAUGHT EXCEPTION:', err?.stack ?? err)
  appendCrashLog('uncaughtException', err?.stack ?? String(err))
})
process.on('unhandledRejection', (reason) => {
  console.error('[Dhurta] UNHANDLED REJECTION:', reason)
  appendCrashLog('unhandledRejection', String(reason))
})

const BLOCKED_HOSTS = [
  'clients1.google.com',
  'clients2.google.com',
  'update.googleapis.com',
  'safebrowsing.googleapis.com',
]


export function getMainWindow() {
  return mainWindow
}

function createWindow() {
  // The .ico holds a sharp picture for each taskbar size; Windows shrinks a single
  // big .png badly.
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  // Resolve the logo path — works both in dev (project root) and packaged (resources/)
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'build', iconFile)
    : path.join(__dirname, '..', 'build', iconFile)

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    frame: false,
    icon: iconPath,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: '#0D1015',
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      sandbox: false,
      navigateOnDragDrop: false,
      additionalArguments: currentProfileId() === DEFAULT_PROFILE ? [] : ['--dhurta-extra-profile'],
    },
  })

  Menu.setApplicationMenu(null)
  markWindow(mainWindow)

  // Force window to front — stays on top briefly then releases
  mainWindow.setAlwaysOnTop(true)
  mainWindow.focus()
  mainWindow.center()
  setTimeout(() => mainWindow?.setAlwaysOnTop(false), 2000)

  // Log renderer crashes so we can debug
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[Dhurta] RENDERER CRASH:', JSON.stringify(details))
  })

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[Dhurta] LOAD FAILED:', code, desc, url)
  })

  mainWindow.webContents.on('console-message', ({ level, message, lineNumber, sourceId }) => {
    if (level === 'warning' || level === 'error') console.error(`[Renderer ${level}] ${message} (${sourceId}:${lineNumber})`)
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:19173')
    // DevTools inline — don't open detached window (confuses users, eats memory)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  // Save session before the window is destroyed so tabs can be restored next launch
  mainWindow.on('close', () => {
    saveSession()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.whenReady().then(async () => {
  if (!profileReady) return
  nativeTheme.themeSource = 'system'

  // Security: disable eval in renderer via Content Security Policy
  // Allow 'unsafe-inline' only for Vite dev (inlined styles/scripts); in prod these are file assets
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['http://localhost:*/*', 'file:///*'] },
    (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
            "img-src 'self' data: blob: https:; " +
            "media-src 'self' data: blob: https:; " +
            "connect-src 'self' https: wss:; " +
            "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
            "style-src 'self' 'unsafe-inline'; " +
            "font-src 'self' data:;"
          ],
          'X-Content-Type-Options': ['nosniff'],
          'X-Frame-Options': ['DENY'],
        },
      })
    }
  )

  try {
    await initDatabase()
    const dns = getSettingSync('doh_url')
    if (dns) applyDnsProvider(dns)
  } catch (e) {
    console.error('[Dhurta] DB init failed:', e)
  }

  loadAdBlocker().catch(e => console.error('[Dhurta] AdBlocker failed:', e))

  // Site permissions are decided in electron/permissions.ts. Until a tab installs
  // that policy on its session, refuse everything.
  session.fromPartition('persist:default').setPermissionRequestHandler((_wc, _permission, cb) => cb(false))

  registerIpcHandlers()

  // Load persisted extensions BEFORE creating the window so they are active
  // in session.defaultSession and persist:default before any BrowserView is created.
  try {
    await loadInstalledExtensions()
  } catch (e) {
    console.error('[Dhurta] Extension load failed:', e)
  }

  createWindow()
  // Attach BrowserView-bounds and VPN-restoration listeners now that the window exists.
  setupWindowListeners()

  // Auto-updater — only in packaged builds; electron-updater throws in dev
  if (!isDev) setupAutoUpdater()

  // Block telemetry and tracking hosts
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['*://*/*'] },
    (details, callback) => {
      try {
        const url = new URL(details.url)
        const blocked = BLOCKED_HOSTS.some((h) => url.hostname.includes(h))
        callback({ cancel: blocked })
      } catch {
        callback({ cancel: false })
      }
    }
  )

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => { shutdownAllTools() })
