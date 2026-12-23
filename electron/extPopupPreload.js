// Tells an extension's popup which tab it was opened from (read by extCompat.js).
// Asked for, not passed as an argument: the popup may share a process that is already running.
const { contextBridge, ipcRenderer } = require('electron')
if (location.protocol === 'chrome-extension:') contextBridge.exposeInMainWorld('__dhurtaTab', Number(ipcRenderer.sendSync('ext:openedFrom')) || 0)
