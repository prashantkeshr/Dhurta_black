import { autoUpdater } from 'electron-updater'
import { app, ipcMain, shell } from 'electron'
import { getMainWindow } from './main'
import { closeOtherProfiles, isUpdateLeader, otherProfilesOpen } from './profiles'

// MS Store publication details for Dhurta Developer Browser
const STORE_ID       = '9N408TJZ6G49'
const STORE_URL      = `https://apps.microsoft.com/detail/${STORE_ID}`
const STORE_DEEPLINK = `ms-windows-store://pdp/?productid=${STORE_ID}`

// true when running as an AppX package installed from the Windows Store.
// Electron sets process.windowsStore for Store installs; fall back to path
// check as a defence-in-depth since the flag is documented as Electron 6+.
const IS_WINDOWS_STORE =
  process.platform === 'win32' &&
  (Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore) ||
   process.execPath.toLowerCase().includes('\\windowsapps\\'))

function send(channel: string, ...args: unknown[]) {
  const win = getMainWindow()
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

export function setupAutoUpdater() {
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  // The installer closes every Dhurta window. Wait for the last profile to close.
  app.on('before-quit', () => { autoUpdater.autoInstallOnAppQuit = !otherProfilesOpen() })

  autoUpdater.on('checking-for-update', () => {
    send('update:checking')
  })

  autoUpdater.on('update-available', (info) => {
    send('update:available', info)
  })

  autoUpdater.on('update-not-available', () => {
    send('update:not-available')
  })

  autoUpdater.on('download-progress', (progress) => {
    send('update:progress', {
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    send('update:downloaded', info)
  })

  autoUpdater.on('error', (err) => {
    send('update:error', err.message)
  })

  ipcMain.handle('update:check', () => autoUpdater.checkForUpdates())
  ipcMain.handle('update:install', async () => {
    if (!await closeOtherProfiles()) { send('update:error', 'Close your other Dhurta profile windows, then try again.'); return }
    autoUpdater.quitAndInstall(false, true)
  })

  // Let the renderer know which update channel is active so it can show the
  // right message ("Open in Store" vs "Downloading…").
  ipcMain.handle('update:channel', () => ({
    isStore: IS_WINDOWS_STORE,
    storeUrl: STORE_URL,
    storeDeepLink: STORE_DEEPLINK,
    storeId: STORE_ID,
  }))

  // Open the Store listing — used by the About page and update notifications.
  ipcMain.handle('update:open-store', () => shell.openExternal(STORE_DEEPLINK))

  // Store installs are updated by Windows automatically — skip GitHub polling.
  if (!IS_WINDOWS_STORE) {
    setTimeout(() => {
      if (isUpdateLeader()) autoUpdater.checkForUpdates().catch(() => {})
    }, 5000)

    setInterval(() => {
      if (isUpdateLeader()) autoUpdater.checkForUpdates().catch(() => {})
    }, 4 * 60 * 60 * 1000)
  }
}
