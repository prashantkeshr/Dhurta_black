import { contextBridge, ipcRenderer } from 'electron'

// ── IPC listener registry ─────────────────────────────────────────────────────
// ipcRenderer.on() wraps each cb in an anonymous function. Without tracking
// those wrappers, removeListener(channel, cb) silently fails (cb !== wrapper),
// causing listener accumulation and duplicate events (e.g. every window.open()
// opening N tabs because N copies of the handler piled up over tab switches).
const _wrappers = new Map<string, Map<Function, (...args: unknown[]) => void>>()

const VALID_CHANNELS = new Set([
  'tab:updated', 'tab:titleChanged', 'tab:faviconChanged',
  'tab:loadStart', 'tab:loadStop', 'tab:loadError', 'view:focused',
  'interceptor:batch', 'bridge:incoming', 'extension:progress', 'tab:openUrl',
  'zoom:level', 'browser:fullscreen',
  'download:start', 'download:update', 'download:done',
  'pip:loadInMain', 'menu:action', 'context-menu:action',
  'extension:installed', 'appLock:locked',
  'ghost:tor-crashed', 'ghost:tor-failed', 'ghost:torReady',
  'tor:circuitRotated', 'tor:bootstrapProgress', 'pip:opened', 'pip:closed',
  'update:checking', 'update:available', 'update:not-available',
  'update:progress', 'update:downloaded', 'update:error',
  'connTrouble:action',
  'ads:changed',
  'tab:muteChanged', 'tab:playingChanged',
  'tabGroup:changed',
  'tab:readerChanged',
  'permission:notify',
  'captcha:detected',
  'media:detected', 'media:job', 'media:enabledChanged', 'media:installProgress',
  'tab:hasVideo', 'pip:error', 'tab:detached', 'tab:attached',
  'shortcut:forward',
])

contextBridge.exposeInMainWorld('dhurta', {
  platform: process.platform,
  isExtraProfile: process.argv.includes('--dhurta-extra-profile'),

  // Window controls
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),

  // Navigation
  loadURL: (url: string) => ipcRenderer.invoke('nav:loadURL', url),
  goBack: (id: number) => ipcRenderer.invoke('nav:goBack', id),
  goForward: (id: number) => ipcRenderer.invoke('nav:goForward', id),
  reload: (id: number) => ipcRenderer.invoke('nav:reload', id),
  stop: (id: number) => ipcRenderer.invoke('nav:stop', id),

  // Tabs
  createTab: (url?: string, ghost?: boolean, containerId?: number | null) => ipcRenderer.invoke('tab:create', url, ghost, containerId),
  closeTab: (id: number) => ipcRenderer.invoke('tab:close', id),
  switchTab: (id: number) => ipcRenderer.invoke('tab:switch', id),
  getTabs: () => ipcRenderer.invoke('tab:getAll'),

  // Ghost mode
  enableGhost: () => ipcRenderer.invoke('ghost:enable'),
  disableGhost: () => ipcRenderer.invoke('ghost:disable'),
  getGhostState: () => ipcRenderer.invoke('ghost:state'),
  getTorStatus: () => ipcRenderer.invoke('ghost:torStatus'),
  setExitNode: (country: string | null) => ipcRenderer.invoke('ghost:setExitNode', country),
  torNewnym: () => ipcRenderer.invoke('tor:newnym'),
  torCircuitCount: () => ipcRenderer.invoke('tor:circuitCount'),
  getTorBootstrapProgress: () => ipcRenderer.invoke('tor:getBootstrapProgress'),

  // Screen warmth (eye-protection blue-light filter)
  setWarmth: (level: number) => ipcRenderer.invoke('display:setWarmth', level),
  getWarmth: () => ipcRenderer.invoke('display:getWarmth'),

  // Native popup windows (download tray + warmth slider + site info)
  // pos = { x, y } in SCREEN coordinates (viewport coords + window position)
  showDownloadPopup: (pos: { x: number; y: number }) => ipcRenderer.invoke('popup:showDownloads', pos),
  showWarmthPopup:   (pos: { x: number; y: number }) => ipcRenderer.invoke('popup:showWarmth', pos),
  showSitePopup: (pos: { x: number; y: number }, tabId: number, url: string) =>
    ipcRenderer.invoke('popup:showSiteInfo', pos, tabId, url),
  getWindowPos: () => ipcRenderer.invoke('window:getPos') as Promise<[number, number]>,

  // Zoom
  zoomIn: (tabId: number) => ipcRenderer.invoke('zoom:in', tabId),
  zoomOut: (tabId: number) => ipcRenderer.invoke('zoom:out', tabId),
  zoomReset: (tabId: number) => ipcRenderer.invoke('zoom:reset', tabId),
  zoomGet: (tabId: number) => ipcRenderer.invoke('zoom:get', tabId),
  zoomStep: (tabId: number, direction: 'in' | 'out') => ipcRenderer.invoke('zoom:step', tabId, direction),
  zoomSet: (tabId: number, level: number) => ipcRenderer.invoke('zoom:set', tabId, level),

  // Privacy
  nukeJS: (tabId: number) => ipcRenderer.invoke('privacy:nukeJS', tabId),
  nuclearWipe: () => ipcRenderer.invoke('privacy:nuclearWipe'),
  clearCookies: () => ipcRenderer.invoke('privacy:clearCookies'),

  // File open dialog
  openFile: () => ipcRenderer.invoke('file:open'),
  pickImage: () => ipcRenderer.invoke('file:pickImage'),

  // History
  addHistory: (entry: { url: string; title: string; favicon?: string }) => ipcRenderer.invoke('history:add', entry),
  getHistory: (query?: string, limit?: number) => ipcRenderer.invoke('history:get', query, limit),
  deleteHistory: (id: number) => ipcRenderer.invoke('history:delete', id),
  setIncinerate: (days: number) => ipcRenderer.invoke('history:setIncinerate', days),

  // Bookmarks
  addBookmark: (b: { url: string; title: string; favicon?: string; folderId?: number | null }) => ipcRenderer.invoke('bookmark:add', b),
  getBookmarks: () => ipcRenderer.invoke('bookmark:getAll'),
  deleteBookmark: (id: number) => ipcRenderer.invoke('bookmark:delete', id),
  reorderBookmarks: (orderedIds: number[]) => ipcRenderer.invoke('bookmark:reorder', orderedIds),
  getBookmarkOrder: () => ipcRenderer.invoke('bookmark:getOrder'),

  // Bookmark folders
  getBookmarkFolders: () => ipcRenderer.invoke('bookmark:getFolders'),
  createBookmarkFolder: (name: string) => ipcRenderer.invoke('bookmark:createFolder', name),
  renameBookmarkFolder: (id: number, name: string) => ipcRenderer.invoke('bookmark:renameFolder', id, name),
  deleteBookmarkFolder: (id: number) => ipcRenderer.invoke('bookmark:deleteFolder', id),
  moveBookmarkToFolder: (bookmarkId: number, folderId: number | null) => ipcRenderer.invoke('bookmark:moveToFolder', bookmarkId, folderId),

  // Settings
  getSetting: (key: string) => ipcRenderer.invoke('settings:get', key),
  setSetting: (key: string, value: string) => ipcRenderer.invoke('settings:set', key, value),

  // Panel layout sync
  setPanelWidth: (width: number) => ipcRenderer.invoke('panel:setWidth', width),
  showSidebarMenu: (opts: unknown) => ipcRenderer.invoke('sidebar:menu', opts),
  setChromeOverlay: (open: boolean) => ipcRenderer.invoke('overlay:set', open) as Promise<string | null>,
  setChromeHeight: (height: number, left?: number, bottom?: number) => ipcRenderer.invoke('layout:setChromeHeight', height, left, bottom),

  // Connection-trouble popup — floats above the BrowserView instead of growing the header
  showConnTroublePopup: (data: Record<string, unknown>) => ipcRenderer.invoke('connTrouble:show', data),
  hideConnTroublePopup: () => ipcRenderer.invoke('connTrouble:hide'),

  // Security
  getSecuritySettings: () => ipcRenderer.invoke('security:getSettings'),
  setIPRotation: (enabled: boolean) => ipcRenderer.invoke('security:setIPRotation', enabled),
  rotateProxy: () => ipcRenderer.invoke('security:rotateProxy'),
  setAntiFingerprint: (enabled: boolean) => ipcRenderer.invoke('security:setAntiFingerprint', enabled),
  setBlockWebRTC: (enabled: boolean) => ipcRenderer.invoke('security:setBlockWebRTC', enabled),
  setAutoClean: (enabled: boolean) => ipcRenderer.invoke('security:setAutoClean', enabled),

  // Window fullscreen
  toggleFullscreen: () => ipcRenderer.invoke('window:toggleFullscreen'),

  // Network connectivity (real internet check, not just adapter)
  checkOnline: () => ipcRenderer.invoke('net:checkOnline') as Promise<boolean>,

  // VPN
  vpnConnect: (country?: string) => ipcRenderer.invoke('vpn:connect', country),
  vpnDisconnect: () => ipcRenderer.invoke('vpn:disconnect'),
  vpnRotate: () => ipcRenderer.invoke('vpn:rotate'),

  // Kill-switch — seals traffic during privacy-mode transitions (fail closed)
  netKillSwitch: () => ipcRenderer.invoke('net:killSwitch'),
  netRelease: () => ipcRenderer.invoke('net:release'),
  checkPublicIp: (tabId?: number) => ipcRenderer.invoke('omni:checkIp', tabId),
  checkRealIp: () => ipcRenderer.invoke('omni:checkRealIp'),
  getBlockedCount: () => ipcRenderer.invoke('omni:getBlockedCount'),
  adBlockStatus: () => ipcRenderer.invoke('ads:status'),
  setAdBlock: (on: boolean) => ipcRenderer.invoke('ads:set', on),
  setAdBlockForSite: (site: string, on: boolean) => ipcRenderer.invoke('ads:setSite', site, on),
  getBlockedLog: () => ipcRenderer.invoke('omni:getBlockedLog'),
  getFingerprint: (tabId?: number) => ipcRenderer.invoke('omni:getFingerprint', tabId),

  // Picture-in-Picture / Pop-out
  pipVideoMode: () => ipcRenderer.invoke('pip:videoMode'),
  pipOpenPage: (url?: string) => ipcRenderer.invoke('pip:openPage', url),
  pipClose: () => ipcRenderer.invoke('pip:winClose'),
  pipStatus: () => ipcRenderer.invoke('pip:status'),

  // DevTools
  devToolsToggle: (mode?: string) => ipcRenderer.invoke('devtools:toggle', mode),

  // Tab actions
  duplicateTab: () => ipcRenderer.invoke('tab:duplicate'),

  // Find in page
  findInPage: (text: string) => ipcRenderer.invoke('findInPage:start', text),
  findInPageNext: (text: string, forward?: boolean) => ipcRenderer.invoke('findInPage:next', text, forward),
  findInPageStop: () => ipcRenderer.invoke('findInPage:stop'),

  // Media download (video/audio detection + yt-dlp)
  mediaDownload:          (url: string)   => ipcRenderer.invoke('media:download', url),
  mediaYtdlpAvailable:    ()              => ipcRenderer.invoke('media:ytdlpAvailable'),
  mediaGetEnabled:        ()              => ipcRenderer.invoke('media:getEnabled'),
  mediaSetEnabled:        (on: boolean)   => ipcRenderer.invoke('media:setEnabled', on),
  mediaRecord:            (opts: { tabId: number; audioOnly?: boolean }) => ipcRenderer.invoke('media:record', opts),
  mediaProbe:             (opts: { tabId: number; url?: string; refresh?: boolean; useSignIn?: boolean }) => ipcRenderer.invoke('media:probe', opts),
  mediaStart:             (opts: { tabId: number; url?: string; title?: string; choice: unknown; useSignIn?: boolean }) => ipcRenderer.invoke('media:start', opts),
  mediaCancel:            (id: string) => ipcRenderer.invoke('media:cancel', id),
  mediaJobs:              () => ipcRenderer.invoke('media:jobs'),
  mediaClearJobs:         () => ipcRenderer.invoke('media:clearJobs'),
  mediaShowFile:          (file: string) => ipcRenderer.invoke('media:showFile', file),
  mediaOpenDownloads:     () => ipcRenderer.invoke('media:openDownloads'),
  mediaScanPage:          (tabId: number) => ipcRenderer.invoke('media:scanPage', tabId),
  // New Tab backgrounds (senses.dhurta.org)
  sensesList:             (q: { kind: 'image' | 'video'; tag?: string; page?: number }) => ipcRenderer.invoke('senses:list', q),
  sensesClearCache:       () => ipcRenderer.invoke('senses:clearCache'),
  mediaToolsStatus:       ()              => ipcRenderer.invoke('media:toolsStatus'),
  mediaInstallTools:      (opts?: { updateYtdlp?: boolean }) => ipcRenderer.invoke('media:installTools', opts),

  // Downloads
  getDownloads:           () =>           ipcRenderer.invoke('downloads:getAll'),
  clearDownloads:         () =>           ipcRenderer.invoke('downloads:clear'),
  openDownloadItem:       (id: string) => ipcRenderer.invoke('downloads:openItem', id),
  showDownloadInFolder:   (id: string) => ipcRenderer.invoke('downloads:showInFolder', id),
  pauseDownload:          (id: string) => ipcRenderer.invoke('downloads:pause', id),
  resumeDownload:         (id: string) => ipcRenderer.invoke('downloads:resume', id),
  cancelDownload:         (id: string) => ipcRenderer.invoke('downloads:cancel', id),
  removeDownload:         (id: string) => ipcRenderer.invoke('downloads:remove', id),
  deleteDownloadFile:     (id: string) => ipcRenderer.invoke('downloads:deleteFile', id),
  getDownloadDefaultPath: ()           => ipcRenderer.invoke('downloads:getDefaultPath'),
  setDownloadDefaultPath: ()           => ipcRenderer.invoke('downloads:setDefaultPath'),

  // Extensions
  openExtensionPopup: (id: string) => ipcRenderer.invoke('extensions:openPopup', id),
  loadExtension: () => ipcRenderer.invoke('extensions:load'),
  loadCrxExtension: () => ipcRenderer.invoke('extensions:installCrx'),
  installExtensionFromWebStore: (extId: string) => ipcRenderer.invoke('extensions:installFromWebStore', extId),
  installExtensionFromAMO: (slug: string) => ipcRenderer.invoke('extensions:installFromAMO', slug),
  checkExtensionUpdates: () => ipcRenderer.invoke('extensions:checkUpdates'),
  updateExtension: (id: string) => ipcRenderer.invoke('extensions:update', id),
  getExtensions: () => ipcRenderer.invoke('extensions:getAll'),
  removeExtension: (id: string) => ipcRenderer.invoke('extensions:remove', id),
  toggleExtension: (id: string) => ipcRenderer.invoke('extensions:toggle', id),
  printPage: () => ipcRenderer.invoke('page:print'),
  savePageAsPDF: () => ipcRenderer.invoke('page:savePDF'),
  openExtensionOptions: (id: string) => ipcRenderer.invoke('extensions:openOptions', id),
  showExtensionTrayMenu: () => ipcRenderer.invoke('extensions:showTrayMenu'),

  // Bookmark utilities
  isBookmarked: (url: string) => ipcRenderer.invoke('bookmark:check', url),
  updateBookmark: (id: number, updates: { url?: string; title?: string }) => ipcRenderer.invoke('bookmark:update', id, updates),

  // App Lock
  appLockStatus:    () => ipcRenderer.invoke('appLock:status'),
  appLockSetup:     (pin: string) => ipcRenderer.invoke('appLock:setup', pin),
  appLockUnlock:    (pin: string) => ipcRenderer.invoke('appLock:unlock', pin),
  appLockScreen:    (up: boolean) => ipcRenderer.invoke('appLock:screen', up),
  appLockLock:      () => ipcRenderer.invoke('appLock:lock'),
  appLockClear:     (pin: string) => ipcRenderer.invoke('appLock:clear', pin),
  appLockChangePin: (oldPin: string, newPin: string) => ipcRenderer.invoke('appLock:changePin', oldPin, newPin),
  appLockRecover:   (phrase: string) => ipcRenderer.invoke('appLock:recover', phrase),

  // Transparency Dashboard
  getTransparencyData: () => ipcRenderer.invoke('transparency:getData'),
  exportMyData: () => ipcRenderer.invoke('transparency:export'),
  sendCrashReport: () => ipcRenderer.invoke('transparency:sendCrashReport'),

  // Native OS menus — render above BrowserViews
  showThreeDotMenu: (opts: { url: string; readerMode?: boolean; theme?: 'dark' | 'light'; showBookmarksBar?: boolean }) => ipcRenderer.invoke('menu:showThreeDot', opts),

  // Tab context menu — native OS menu so it renders above BrowserViews
  showTabContextMenu: (opts: { tabId: number; tabCount: number; x: number; y: number }) =>
    ipcRenderer.invoke('tab:showContextMenu', opts),

  // Pin / unpin a tab
  pinTab: (id: number) => ipcRenderer.invoke('tab:pin', id),

  // Mute / unmute a tab
  muteTab: (id: number) => ipcRenderer.invoke('tab:mute', id),

  // Reader mode
  toggleReaderMode: (tabId: number) => ipcRenderer.invoke('reader:toggle', tabId),

  // AI assistant — extract page text for local LLM
  getPageTextForAI: (tabId: number) => ipcRenderer.invoke('ai:getPageText', tabId),
  getConsoleErrors: (tabId: number) => ipcRenderer.invoke('ai:getConsoleErrors', tabId),

  // Notification permission — respond to a pending request
  respondPermission: (tabId: number, origin: string, kind: string, allow: boolean, remember: boolean) =>
    ipcRenderer.invoke('permission:respond', tabId, origin, kind, allow, remember),
  forgetPermission: (origin: string) => ipcRenderer.invoke('permission:forget', origin),

  // Tor new circuit (shortcut exposed for CAPTCHA helper)
  torNewCircuit: () => ipcRenderer.invoke('tor:newnym'),

  // Tab groups
  getTabGroups: () => ipcRenderer.invoke('tabGroup:getAll'),
  createTabGroup: (color: string, name?: string) => ipcRenderer.invoke('tabGroup:create', color, name),
  assignTabToGroup: (tabId: number, groupId: number | null) => ipcRenderer.invoke('tabGroup:assignTab', tabId, groupId),
  updateTabGroup: (groupId: number, updates: { name?: string; color?: string }) => ipcRenderer.invoke('tabGroup:update', groupId, updates),
  deleteTabGroup: (groupId: number) => ipcRenderer.invoke('tabGroup:delete', groupId),
  toggleTabGroup: (groupId: number) => ipcRenderer.invoke('tabGroup:toggle', groupId),

  // Sidebar apps popup — native BrowserWindow like the download popup
  getDataUsage: (days: number) => ipcRenderer.invoke('usage:get', days),
  clearDataUsage: () => ipcRenderer.invoke('usage:clear') as Promise<void>,

  // PiP controls from the main window (tab-bar chip)
  closePip: () => ipcRenderer.invoke('pip:close'),
  focusMain: () => ipcRenderer.invoke('window:focusMain'),
  focusChrome: () => ipcRenderer.invoke('window:focusChrome'),

  // Auto-updater
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate:   () => ipcRenderer.invoke('update:install'),

  // Search suggestions (fetched via main process to bypass CORS)
  fetchSuggestions: (engine: string, query: string) =>
    ipcRenderer.invoke('suggest:fetch', engine, query) as Promise<string[]>,

  // Site info panel — connection, cookie count, clear data, history wipe
  siteGetInfo:      (tabId: number) => ipcRenderer.invoke('site:getInfo', tabId),
  siteClearData:    (tabId: number) => ipcRenderer.invoke('site:clearData', tabId) as Promise<boolean>,
  siteClearHistory: (domain: string) => ipcRenderer.invoke('site:clearHistory', domain),
  getCookieDomains: () => ipcRenderer.invoke('data:cookieDomains') as Promise<{ domain: string; cookies: number }[]>,
  clearDomainData:  (domain: string) => ipcRenderer.invoke('data:clearDomain', domain) as Promise<boolean>,
  getSiteUsage:     (tabId: number) => ipcRenderer.invoke('data:siteUsage', tabId),

  // Bridge — browser-to-browser connect
  bridgeHost: () => ipcRenderer.invoke('bridge:host'),
  bridgeStop: () => ipcRenderer.invoke('bridge:stop'),
  bridgePeek: (code: string) => ipcRenderer.invoke('bridge:peek', code),
  bridgePush: (code: string, url: string, title: string) => ipcRenderer.invoke('bridge:push', code, url, title),

  // API interceptor
  getRequests: (tabId: number) => ipcRenderer.invoke('interceptor:getRequests', tabId),

  // ── Dhurta Black: Storage Containers ──────────────────────────────────────
  getContainers: () => ipcRenderer.invoke('containers:get'),
  createContainer: (name: string, color: string, icon: string) => ipcRenderer.invoke('containers:create', name, color, icon),
  updateContainer: (id: number, updates: { name?: string; color?: string; icon?: string }) => ipcRenderer.invoke('containers:update', id, updates),
  deleteContainer: (id: number) => ipcRenderer.invoke('containers:delete', id),
  assignTabContainer: (tabId: number, containerId: number | null) => ipcRenderer.invoke('containers:assignTab', tabId, containerId),
  clearContainerData: (id: number) => ipcRenderer.invoke('containers:clearData', id),

  // ── Dhurta Black: Per-site fingerprint overrides ───────────────────────────
  getFpOverrides: () => ipcRenderer.invoke('fp:getOverrides'),
  setFpOverride: (origin: string, mode: string) => ipcRenderer.invoke('fp:setOverride', origin, mode),
  deleteFpOverride: (origin: string) => ipcRenderer.invoke('fp:deleteOverride', origin),

  // ── Dhurta Black: Proxy Matrix ─────────────────────────────────────────────
  getProxyRules: () => ipcRenderer.invoke('proxy:getRules'),
  addProxyRule: (rule: { pattern: string; proxyType: string; proxyAddress: string; enabled: boolean; sortOrder: number }) => ipcRenderer.invoke('proxy:addRule', rule),
  updateProxyRule: (id: number, updates: { proxyType?: string; proxyAddress?: string; enabled?: boolean }) => ipcRenderer.invoke('proxy:updateRule', id, updates),
  deleteProxyRule: (id: number) => ipcRenderer.invoke('proxy:deleteRule', id),
  reorderProxyRules: (orderedIds: number[]) => ipcRenderer.invoke('proxy:reorder', orderedIds),

  // ── Dhurta Black: MCP Server ───────────────────────────────────────────────
  mcpServerStart: () => ipcRenderer.invoke('mcp:start'),
  mcpServerStop: () => ipcRenderer.invoke('mcp:stop'),
  mcpServerStatus: () => ipcRenderer.invoke('mcp:status'),

  // ── Dhurta Black: Code Sandbox ─────────────────────────────────────────────
  executeInTab: (tabId: number, code: string) => ipcRenderer.invoke('sandbox:execute', tabId, code),
  getSnippets: () => ipcRenderer.invoke('sandbox:getSnippets'),
  saveSnippet: (name: string, code: string) => ipcRenderer.invoke('sandbox:saveSnippet', name, code),
  deleteSnippet: (id: number) => ipcRenderer.invoke('sandbox:deleteSnippet', id),

  // ── Dhurta Black: Profiles ─────────────────────────────────────────────────
  getProfiles: () => ipcRenderer.invoke('profiles:get'),
  createProfile: (name: string) => ipcRenderer.invoke('profiles:create', name),
  renameProfile: (id: string, name: string) => ipcRenderer.invoke('profiles:rename', id, name),
  openProfile: (id: string) => ipcRenderer.invoke('profiles:open', id),
  showProfileMenu: (x: number, y: number) => ipcRenderer.invoke('profiles:menu', x, y),
  deleteProfile: (id: string) => ipcRenderer.invoke('profiles:delete', id),
  burnSession: () => ipcRenderer.invoke('profiles:burn'),

  // Events from main — wrapper-tracked so off() actually removes the right listener
  on: (channel: string, cb: (...args: unknown[]) => void) => {
    if (!VALID_CHANNELS.has(channel)) return
    // Guard: if cb is already registered, remove the old wrapper first so it
    // cannot accumulate (e.g. if off() was skipped due to an early return).
    if (!_wrappers.has(channel)) _wrappers.set(channel, new Map())
    const chMap = _wrappers.get(channel)!
    const existing = chMap.get(cb)
    if (existing) ipcRenderer.removeListener(channel, existing)
    const wrapper = (_e: unknown, ...args: unknown[]) => cb(...args)
    chMap.set(cb, wrapper)
    ipcRenderer.on(channel, wrapper)
  },
  off: (channel: string, cb: (...args: unknown[]) => void) => {
    const chMap = _wrappers.get(channel)
    if (!chMap) return
    const wrapper = chMap.get(cb)
    if (wrapper) {
      ipcRenderer.removeListener(channel, wrapper)
      chMap.delete(cb)
    }
  },
})
