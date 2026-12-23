export interface Tab {
  id: number
  url: string
  title: string
  favicon: string
  loading: boolean
  ghost: boolean
  active: boolean
  pinned?: boolean
  muted?: boolean
  playing?: boolean
  groupId?: number | null
  readerMode?: boolean
  containerId?: number | null
  /** The page has a real <video> — enables the address-bar PiP button. */
  hasVideo?: boolean
}

// ── Storage Containers (Phase 2) ────────────────────────────────────────────
export interface Container {
  id: number
  name: string
  color: string    // hex e.g. #85C8BD
  icon: string     // emoji or SVG key
  createdAt: number
}

// ── Proxy Matrix (Phase 6) ──────────────────────────────────────────────────
export type ProxyType = 'direct' | 'vpn' | 'tor' | 'socks5' | 'http'
export interface ProxyRule {
  id: number
  pattern: string    // e.g. "*.google.com"
  proxyType: ProxyType
  proxyAddress: string  // empty for direct/vpn/tor
  enabled: boolean
  sortOrder: number
}

// ── Code Sandbox (Phase 8) ──────────────────────────────────────────────────
export interface CodeSnippet {
  id: number
  name: string
  code: string
  createdAt: number
}

// ── Per-site Fingerprint Override (Phase 5) ─────────────────────────────────
export type FpMode = 'global' | 'real' | 'spoofed'
export interface FpOverride {
  origin: string   // e.g. "localhost" or "example.com"
  mode: FpMode
}

export interface TabGroup {
  id: number
  name: string
  color: string
  collapsed: boolean
}

export interface HistoryEntry {
  id: number
  url: string
  title: string
  favicon: string
  visited_at: number
}

export interface Bookmark {
  id: number
  url: string
  title: string
  favicon: string
  folder_id?: number | null
  created_at: number
}

export interface BookmarkFolder {
  id: number
  name: string
  sort_order: number
  created_at: number
}

export interface RequestEntry {
  id: string
  method: string
  url: string
  type: string
  /** Request sent (ms epoch). */
  timestamp: number
  status?: number
  /** First response byte (ms epoch). */
  responseStart?: number
  /** Finished or failed (ms epoch). */
  end?: number
  /** Content-Length when the server sent one. */
  size?: number
  mimeType?: string
  fromCache?: boolean
  ip?: string
  /** Chromium net error, e.g. ERR_BLOCKED_BY_CLIENT. */
  error?: string
}

export type Panel =
  | null
  | 'history'
  | 'bookmarks'
  | 'interceptor'
  | 'network'
  | 'settings'
  | 'security'
  | 'connect'
  | 'downloads'
  | 'extensions'
  | 'data'
  | 'transparency'
  | 'shortcuts'
  | 'ai'
  | 'media'
  // ── Dhurta Black developer panels ──
  | 'containers'
  | 'proxy'
  | 'sandbox'
  | 'animation'
  | 'profiles'

export interface LockStatus {
  locked: boolean
  hasPin: boolean
}

export interface TransparencyData {
  history:     { sealed: boolean; count: number; oldestDate: string | null; newestDate: string | null }
  bookmarks:   { count: number }
  extensions:  { count: number; names: string[] }
  settings:    Record<string, string>
  dbSizeKb:    number
  crashLogs:   number
}

export interface Download {
  id: string
  filename: string
  url: string
  savePath: string
  totalBytes: number
  receivedBytes: number
  percent: number        // 0-100, or -1 if size unknown
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted'
  startTime: number
  speed?: number         // bytes/sec, present during active downloads
}

export interface Extension {
  id: string
  name: string
  version: string
  description: string
  path?: string
  icons?: Record<string, string>
  optionsPage?: string
  popupPage?: string
  enabled?: boolean
}

export interface SecuritySettings {
  ipRotation: boolean
  antiFingerprint: boolean
  blockWebRTC: boolean
  autoClean: boolean
}

export interface BridgePeerState {
  url: string
  title: string
  favicon?: string
}

export interface DataUsage {
  enabled: boolean
  daily: { day: string; bytes: number; requests: number }[]
  sites: { site: string; bytes: number; requests: number }[]
  total: number
  today: number
  session: { bytes: number; ghostBytes: number; unsized: number; since: number }
}

export interface DhurtaAPI {
  platform: string
  minimize(): Promise<void>
  maximize(): Promise<void>
  close(): Promise<void>
  isMaximized(): Promise<boolean>
  loadURL(url: string): Promise<void>
  goBack(id: number): Promise<void>
  goForward(id: number): Promise<void>
  reload(id: number): Promise<void>
  stop(id: number): Promise<void>
  createTab(url?: string, ghost?: boolean, containerId?: number | null): Promise<Tab>
  closeTab(id: number): Promise<void>
  switchTab(id: number): Promise<void>
  getTabs(): Promise<Tab[]>
  enableGhost(): Promise<void>
  disableGhost(): Promise<void>
  getGhostState(): Promise<boolean>
  getTorStatus(): Promise<boolean>
  setExitNode(country: string | null): Promise<{ success: boolean; restarted?: boolean; error?: string }>
  torNewnym(): Promise<{ success: boolean; count?: number; error?: string }>
  torCircuitCount(): Promise<number>
  getTorBootstrapProgress(): Promise<{
    percent: number; tag: string; summary: string; elapsedMs: number; etaMs: number | null
  }>
  setWarmth(level: number): Promise<void>
  getWarmth(): Promise<number>
  showDownloadPopup(pos: { x: number; y: number }): Promise<void>
  showWarmthPopup(pos: { x: number; y: number }): Promise<void>
  showSitePopup(pos: { x: number; y: number }, tabId: number, url: string): Promise<void>
  getWindowPos(): Promise<[number, number]>
  zoomIn(tabId: number): Promise<number>
  zoomOut(tabId: number): Promise<number>
  zoomReset(tabId: number): Promise<number>
  zoomGet(tabId: number): Promise<number>
  zoomStep(tabId: number, direction: 'in' | 'out'): Promise<number>
  zoomSet(tabId: number, level: number): Promise<number>
  nukeJS(tabId: number): Promise<boolean>
  nuclearWipe(): Promise<void>
  clearCookies(): Promise<void>
  openFile(): Promise<string | null>
  pickImage(): Promise<string | null>
  toggleFullscreen(): Promise<boolean>
  checkOnline(): Promise<boolean>
  vpnConnect(country?: string): Promise<{ success: boolean; proxy?: string; country?: string; error?: string }>
  vpnDisconnect(): Promise<void>
  vpnRotate(): Promise<{ success: boolean; proxy?: string; error?: string }>
  netKillSwitch(): Promise<void>
  netRelease(): Promise<void>
  checkPublicIp(tabId?: number): Promise<{
    success: boolean; ip?: string; country?: string; countryCode?: string
    city?: string; region?: string; lat?: number; lon?: number; org?: string; error?: string
  }>
  checkRealIp(): Promise<{
    success: boolean; ip?: string; country?: string; countryCode?: string
    city?: string; region?: string; lat?: number; lon?: number; org?: string; error?: string
  }>
  getBlockedCount(): Promise<number>
  adBlockStatus(): Promise<AdBlockStatus>
  setAdBlock(on: boolean): Promise<void>
  /** Also reloads the page in front if it belongs to that site. */
  setAdBlockForSite(site: string, on: boolean): Promise<void>
  getBlockedLog(): Promise<{ url: string; type: string; timestamp: number }[]>
  siteGetInfo(tabId: number): Promise<{ url: string; domain: string; isHttps: boolean; origin: string; cookieCount: number } | null>
  getCookieDomains(): Promise<{ domain: string; cookies: number }[]>
  clearDomainData(domain: string): Promise<boolean>
  getSiteUsage(tabId: number): Promise<{ host: string; usage: number; indexedDB: number; caches: number; serviceWorkers: number; localStorage: number } | null>
  getFingerprint(tabId?: number): Promise<{
    success?: boolean; error?: string
    userAgent?: string; platform?: string
    screenWidth?: number; screenHeight?: number; colorDepth?: number; devicePixelRatio?: number
    hardwareConcurrency?: number; deviceMemory?: number; languages?: string
    doNotTrack?: string | null; webdriver?: boolean; pluginsCount?: number
    timezone?: string; webglVendor?: string; webglRenderer?: string
  }>
  addHistory(entry: { url: string; title: string; favicon?: string }): Promise<void>
  getHistory(query?: string, limit?: number): Promise<HistoryEntry[]>
  deleteHistory(id: number): Promise<void>
  setIncinerate(days: number): Promise<void>
  addBookmark(b: { url: string; title: string; favicon?: string; folderId?: number | null }): Promise<void>
  getBookmarks(): Promise<Bookmark[]>
  deleteBookmark(id: number): Promise<void>
  getBookmarkFolders(): Promise<BookmarkFolder[]>
  createBookmarkFolder(name: string): Promise<{ id: number; name: string }>
  renameBookmarkFolder(id: number, name: string): Promise<boolean>
  deleteBookmarkFolder(id: number): Promise<boolean>
  moveBookmarkToFolder(bookmarkId: number, folderId: number | null): Promise<boolean>
  updateBookmark(id: number, updates: { url?: string; title?: string }): Promise<boolean>
  reorderBookmarks(orderedIds: number[]): Promise<void>
  getBookmarkOrder(): Promise<number[]>
  getSetting(key: string): Promise<string>
  setSetting(key: string, value: string): Promise<void>
  setPanelWidth(width: number): Promise<void>
  setChromeHeight(height: number, left?: number, bottom?: number): Promise<void>
  /** Detach the page view while a React overlay is open; resolves to a JPEG snapshot of the page. */
  setChromeOverlay(open: boolean): Promise<string | null>
  showSidebarMenu(opts: unknown): Promise<{ action: 'hide' | 'toggle' | 'reset' | 'settings'; id?: string } | null>
  showConnTroublePopup(data: Record<string, unknown>): Promise<void>
  hideConnTroublePopup(): Promise<void>
  getSecuritySettings(): Promise<SecuritySettings>
  setIPRotation(enabled: boolean): Promise<{ success: boolean; proxy?: string; error?: string }>
  setAntiFingerprint(enabled: boolean): Promise<void>
  setBlockWebRTC(enabled: boolean): Promise<void>
  setAutoClean(enabled: boolean): Promise<void>
  rotateProxy(): Promise<{ success: boolean; proxy?: string; error?: string }>
  bridgeHost(): Promise<{ code: string; port: number }>
  bridgeStop(): Promise<void>
  bridgePeek(code: string): Promise<BridgePeerState | null>
  bridgePush(code: string, url: string, title: string): Promise<boolean>
  getRequests(tabId: number): Promise<RequestEntry[]>
  pipVideoMode(): Promise<{ success?: boolean; action?: string; error?: string }>
  pipOpenPage(url?: string): Promise<{ success?: boolean; error?: string }>
  pipClose(): Promise<void>
  pipStatus(): Promise<{ isOpen: boolean; url: string }>
  devToolsToggle(mode?: string): Promise<void>
  duplicateTab(): Promise<Tab | null>
  findInPage(text: string): Promise<void>
  findInPageNext(text: string, forward?: boolean): Promise<void>
  findInPageStop(): Promise<void>
  getDownloads(): Promise<Download[]>
  clearDownloads(): Promise<Download[]>
  openDownloadItem(id: string): Promise<void>
  showDownloadInFolder(id: string): Promise<void>
  pauseDownload(id: string): Promise<void>
  resumeDownload(id: string): Promise<void>
  cancelDownload(id: string): Promise<void>
  removeDownload(id: string): Promise<Download[]>
  deleteDownloadFile(id: string): Promise<Download[]>
  getDownloadDefaultPath(): Promise<string>
  setDownloadDefaultPath(): Promise<string | null>
  openExtensionPopup(id: string): Promise<{ ok?: boolean; error?: string } | void>
  loadExtension(): Promise<{ id?: string; name?: string; version?: string; error?: string }>
  loadCrxExtension(): Promise<{ id?: string; name?: string; version?: string; error?: string }>
  installExtensionFromAMO(slug: string): Promise<{ id?: string; name?: string; error?: string }>
  installExtensionFromWebStore(extId: string): Promise<{ id?: string; name?: string; error?: string }>
  getExtensions(): Promise<Extension[]>
  removeExtension(id: string): Promise<boolean>
  toggleExtension(id: string): Promise<{ enabled?: boolean; newId?: string; error?: string }>
  printPage(): Promise<void>
  savePageAsPDF(): Promise<{ ok?: boolean; filePath?: string; cancelled?: boolean; error?: string }>
  pinTab(id: number): Promise<boolean>
  muteTab(id: number): Promise<boolean>
  getTabGroups(): Promise<{ groups: TabGroup[]; tabs: { id: number; groupId: number | null }[] }>
  createTabGroup(color: string, name?: string): Promise<TabGroup>
  assignTabToGroup(tabId: number, groupId: number | null): Promise<boolean>
  updateTabGroup(groupId: number, updates: { name?: string; color?: string }): Promise<boolean>
  deleteTabGroup(groupId: number): Promise<boolean>
  toggleTabGroup(groupId: number): Promise<boolean>
  toggleReaderMode(tabId: number): Promise<{ active: boolean; title: string } | null>
  openExtensionOptions(id: string): Promise<{ url?: string; error?: string }>
  showExtensionTrayMenu(): Promise<void>
  isBookmarked(url: string): Promise<boolean>
  showThreeDotMenu(opts: { url: string; readerMode?: boolean; theme?: 'dark' | 'light'; showBookmarksBar?: boolean }): Promise<void>
  showTabContextMenu(opts: { tabId: number; tabCount: number; x: number; y: number }): Promise<void>
  getDataUsage(days: number): Promise<DataUsage>
  clearDataUsage(): Promise<void>
  checkExtensionUpdates(): Promise<{ id: string; name: string; from: string; to: string }[]>
  updateExtension(id: string): Promise<{ id?: string; name?: string; version?: string; error?: string }>
  closePip(): Promise<void>
  focusMain(): Promise<void>
  /** Move keyboard focus from the page (BrowserView) back to the browser chrome. */
  focusChrome(): Promise<void>
  appLockStatus(): Promise<LockStatus>
  appLockSetup(pin: string): Promise<{ recovery: string }>
  appLockScreen(up: boolean): Promise<void>
  appLockUnlock(pin: string): Promise<{ ok: boolean; waitMs?: number }>
  appLockLock(): Promise<boolean>
  appLockClear(pin: string): Promise<{ ok: boolean; waitMs?: number }>
  appLockChangePin(oldPin: string, newPin: string): Promise<{ ok: boolean; waitMs?: number }>
  appLockRecover(phrase: string): Promise<{ ok: boolean; waitMs?: number }>
  getTransparencyData(): Promise<TransparencyData>
  exportMyData(): Promise<string>
  sendCrashReport(): Promise<{ success: boolean; url?: string; error?: string }>
  getPageTextForAI(tabId: number): Promise<string>
  getConsoleErrors(tabId: number): Promise<{ level: 'warning' | 'error'; message: string; source: string; line: number; timestamp: number }[]>
  respondPermission(tabId: number, origin: string, kind: string, allow: boolean, remember: boolean): Promise<boolean>
  forgetPermission(origin: string): Promise<void>
  torNewCircuit(): Promise<{ success: boolean; count?: number; error?: string }>
  on(channel: string, cb: (...args: unknown[]) => void): void
  off(channel: string, cb: (...args: unknown[]) => void): void

  // ── Containers (Phase 2) ──
  getContainers(): Promise<Container[]>
  createContainer(name: string, color: string, icon: string): Promise<Container>
  updateContainer(id: number, updates: { name?: string; color?: string; icon?: string }): Promise<boolean>
  deleteContainer(id: number): Promise<boolean>
  assignTabContainer(tabId: number, containerId: number | null): Promise<boolean>
  /** Wipe a container's cookies, storage and cache (keeps the container). */
  clearContainerData(id: number): Promise<boolean>

  // ── Per-site fingerprint (Phase 5) ──
  getFpOverrides(): Promise<FpOverride[]>
  setFpOverride(origin: string, mode: FpMode): Promise<void>
  deleteFpOverride(origin: string): Promise<void>

  // ── Proxy matrix (Phase 6) ──
  getProxyRules(): Promise<ProxyRule[]>
  addProxyRule(rule: Omit<ProxyRule, 'id'>): Promise<ProxyRule>
  updateProxyRule(id: number, updates: Partial<ProxyRule>): Promise<boolean>
  deleteProxyRule(id: number): Promise<boolean>
  reorderProxyRules(orderedIds: number[]): Promise<void>

  // ── MCP server (Phase 7) ──
  mcpServerStart(): Promise<{ running: boolean; port: number | null; token: string | null }>
  mcpServerStop(): Promise<void>
  mcpServerStatus(): Promise<{ running: boolean; port: number | null; token: string | null }>

  // ── Code sandbox (Phase 8) ──
  executeInTab(tabId: number, code: string): Promise<{ result?: unknown; error?: string; logs: string[] }>
  getSnippets(): Promise<CodeSnippet[]>
  saveSnippet(name: string, code: string): Promise<CodeSnippet>
  deleteSnippet(id: number): Promise<boolean>

  // ── Profiles (Phase 10) ──
  /** True in every profile but the first. */
  isExtraProfile: boolean
  getProfiles(): Promise<BrowserProfile[]>
  createProfile(name: string): Promise<BrowserProfile>
  renameProfile(id: string, name: string): Promise<boolean>
  /** Opens the profile in its own window, or brings that window forward. */
  openProfile(id: string): Promise<boolean>
  showProfileMenu(x: number, y: number): Promise<void>
  deleteProfile(id: string): Promise<{ ok: boolean; error?: string }>
  burnSession(): Promise<void>

  // ── New Tab backgrounds (senses.dhurta.org) ──
  sensesList(q: { kind: SensesKind; tag?: string; page?: number }): Promise<{ items: SensesItem[]; page: number; stale?: boolean; error?: string }>
  sensesClearCache(): Promise<boolean>
}

export type SensesKind = 'image' | 'video'
export interface SensesItem {
  id: string
  kind: SensesKind
  title: string
  thumb: string
  src: string
  hiSrc: string
  width: number
  height: number
  duration?: number
  author?: string
  creditUrl: string
}

declare global {
  interface Window {
    dhurta: DhurtaAPI
  }
}

export interface BrowserProfile { id: string; name: string; createdAt: number; color: string; running: boolean; current: boolean }

/** For the tab in front. `site` is '' when it isn't a web page. */
export interface AdBlockStatus { on: boolean; ghost: boolean; site: string; siteOff: boolean; neverHere: boolean; blocked: number; sites: string[] }
