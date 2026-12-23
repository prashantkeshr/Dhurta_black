// Web pages must not be able to reach the browser's own IPC.
//
// Tab pages run a preload that can invoke main-process handlers. If a page ever
// breaks out of its context, every handler (settings, files, downloads, …) would
// be one call away. This wraps ipcMain.handle so requests from page webContents
// only reach the few handlers pages legitimately use.
//
// Must run before any handler is registered.
import { ipcMain, type WebContents, type IpcMainInvokeEvent } from 'electron'

const pageContents = new WeakSet<WebContents>()
export function markAsPage(wc: WebContents): void { pageContents.add(wc) }

const hostAllowed = (hosts: string[]) => (e: IpcMainInvokeEvent) => {
  try {
    const u = new URL(e.senderFrame?.url ?? '')
    return u.protocol === 'https:' && hosts.includes(u.hostname)
  } catch { return false }
}

const PAGE_CHANNELS: Record<string, (e: IpcMainInvokeEvent) => boolean> = {
  'display:getWarmth': () => true,
  'recorder:begin': () => true,
  'recorder:chunk': () => true,
  'recorder:end': () => true,
  'extensions:installFromWebStore': hostAllowed(['chromewebstore.google.com', 'chrome.google.com']),
  'extensions:installFromAMO': hostAllowed(['addons.mozilla.org']),
}

let installed = false
export function installIpcGuard(): void {
  if (installed) return
  installed = true
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => register(channel, (event, ...args) => {
    if (pageContents.has(event.sender) && !PAGE_CHANNELS[channel]?.(event)) {
      throw new Error('Not available to web pages')
    }
    return listener(event, ...args)
  })
}
