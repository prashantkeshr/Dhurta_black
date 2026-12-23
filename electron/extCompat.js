// Added by Dhurta to extensions from the stores. The engine under this browser
// offers only part of Chrome's extension functions, and many extensions stop at
// the first one that is missing. This fills in what is absent and nothing else:
// harmless answers for things this browser has no use for (toolbar menus,
// shortcuts, windows), and new tabs that really open.
;(function () {
  if (globalThis.__dhurtaCompat || typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.getManifest) return
  globalThis.__dhurtaCompat = true
  var manifest = chrome.runtime.getManifest()
  var asked = [].concat(manifest.permissions || [], manifest.optional_permissions || [])
  var roots = [chrome]
  if (typeof browser !== 'undefined' && browser !== chrome) roots.push(browser)

  function event() {
    var fns = new Set()
    return { addListener: function (f) { fns.add(f) }, removeListener: function (f) { fns.delete(f) }, hasListener: function (f) { return fns.has(f) }, hasListeners: function () { return fns.size > 0 } }
  }
  // Answers both styles: a callback as last argument, or a promise.
  function answer(value) {
    return function () {
      var args = [].slice.call(arguments), cb = typeof args[args.length - 1] === 'function' ? args.pop() : null
      var v = typeof value === 'function' ? value.apply(null, args) : value
      if (!cb) return Promise.resolve(v)
      Promise.resolve(v).then(function (r) { cb(r) })
    }
  }
  function fill(name, members) {
    roots.forEach(function (root) {
      try {
        if (!root[name]) Object.defineProperty(root, name, { value: {}, configurable: true, enumerable: true, writable: true })
        for (var k in members) if (root[name][k] === undefined) { try { root[name][k] = members[k] } catch (_) {} }
      } catch (_) {}
    })
  }

  var isV2 = manifest.manifest_version === 2

  var win = { id: 1, focused: true, top: 0, left: 0, width: 1280, height: 800, incognito: false, type: 'normal', state: 'normal', alwaysOnTop: false }
  function openTab(o) {
    var url = o && o.url ? new URL(Array.isArray(o.url) ? o.url[0] : o.url, chrome.runtime.getURL('/')).href : ''
    if (url && typeof window !== 'undefined' && window.open) window.open(url, '_blank')
    else if (url && globalThis.clients && clients.openWindow) return clients.openWindow(url).catch(function () {}).then(function () { return { id: -1, windowId: 1, url: url } })
    return { id: -1, windowId: 1, index: 0, active: true, url: url }
  }

  // The popup is a window of its own here, so "the active tab" would be the popup
  // itself. Dhurta tells the popup which page it was opened from; the background
  // asks the popup.
  var line = typeof BroadcastChannel === 'function' ? new BroadcastChannel('dhurta-active-tab') : null
  var mine = globalThis.__dhurtaTab
  if (line && mine) line.onmessage = function (e) { if (e.data === '?') line.postMessage(mine) }
  function activeTab() {
    if (mine || !line) return Promise.resolve(mine)
    return new Promise(function (done) {
      var got = function (e) { if (typeof e.data === 'number') { line.removeEventListener('message', got); done(e.data) } }
      line.addEventListener('message', got)
      line.postMessage('?')
      setTimeout(function () { line.removeEventListener('message', got); done(0) }, 150)
    })
  }
  roots.forEach(function (root) {
    try {
      var query = root.tabs.query.bind(root.tabs), get = root.tabs.get.bind(root.tabs)
      root.tabs.query = function (o, cb) {
        var p = !o || !o.active ? query(o || {}) : activeTab().then(function (id) {
          return id ? get(id).then(function (t) { t.active = true; return [t] }, function () { return query(o) }) : query(o)
        })
        if (!cb) return p
        p.then(cb, function () { cb([]) })
      }
    } catch (_) {}
  })

  var BUTTON = { setIcon: answer(undefined), setTitle: answer(undefined), getTitle: answer(''), setPopup: answer(undefined), getPopup: answer(''), setBadgeText: answer(undefined), getBadgeText: answer(''), setBadgeBackgroundColor: answer(undefined), setBadgeTextColor: answer(undefined), enable: answer(undefined), disable: answer(undefined), show: answer(undefined), hide: answer(undefined), onClicked: event() }
  if (isV2 && manifest.browser_action) fill('browserAction', BUTTON)
  if (isV2 && manifest.page_action) fill('pageAction', BUTTON)

  fill('extension', { isAllowedFileSchemeAccess: answer(true), isAllowedIncognitoAccess: answer(false), getViews: function () { return typeof window === 'undefined' ? [] : [window] } })
  fill('tabs', {
    create: answer(openTab), getCurrent: answer(undefined), remove: answer(undefined), move: answer(undefined), highlight: answer(undefined),
    duplicate: answer(undefined), group: answer(-1), ungroup: answer(undefined), captureVisibleTab: answer(undefined), detectLanguage: answer('und'),
    executeScript: undefined, TAB_ID_NONE: -1,
  })
  fill('windows', {
    WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2, get: answer(win), getCurrent: answer(win), getLastFocused: answer(win), getAll: answer([win]),
    create: answer(function (o) { openTab(o); return win }), update: answer(win), remove: answer(undefined),
    onCreated: event(), onRemoved: event(), onFocusChanged: event(), onBoundsChanged: event(),
  })
  fill('commands', { getAll: answer([]), onCommand: event() })
  fill('runtime', { openOptionsPage: answer(function () { var p = manifest.options_page || (manifest.options_ui && manifest.options_ui.page); if (p) openTab({ url: p }) }), setUninstallURL: answer(undefined), connectNative: undefined })

  var MENU = { create: function (o, cb) { if (cb) cb(); return (o && o.id) || 1 }, update: answer(undefined), remove: answer(undefined), removeAll: answer(undefined), onClicked: event(), onShown: event(), onHidden: event(), refresh: answer(undefined), ACTION_MENU_TOP_LEVEL_LIMIT: 6 }
  var BY_PERMISSION = {
    contextMenus: ['contextMenus', MENU], menus: ['menus', MENU],
    notifications: ['notifications', { create: answer(function (id) { return typeof id === 'string' ? id : 'n' }), update: answer(false), clear: answer(true), getAll: answer({}), getPermissionLevel: answer('denied'), onClicked: event(), onClosed: event(), onButtonClicked: event(), onPermissionLevelChanged: event(), onShowSettings: event() }],
    webNavigation: ['webNavigation', { getFrame: answer(null), getAllFrames: answer([]), onBeforeNavigate: event(), onCommitted: event(), onDOMContentLoaded: event(), onCompleted: event(), onErrorOccurred: event(), onCreatedNavigationTarget: event(), onReferenceFragmentUpdated: event(), onTabReplaced: event(), onHistoryStateUpdated: event() }],
    cookies: ['cookies', { get: answer(null), getAll: answer([]), set: answer(null), remove: answer(null), getAllCookieStores: answer([]), onChanged: event() }],
    idle: ['idle', { queryState: answer('active'), setDetectionInterval: function () {}, onStateChanged: event() }],
    fontSettings: ['fontSettings', { getFontList: answer([]), getFont: answer({ fontId: '' }) }],
    omnibox: ['omnibox', { setDefaultSuggestion: answer(undefined), onInputStarted: event(), onInputChanged: event(), onInputEntered: event(), onInputCancelled: event() }],
  }
  asked.forEach(function (p) { if (BY_PERMISSION[p]) fill(BY_PERMISSION[p][0], BY_PERMISSION[p][1]) })
  if (manifest.omnibox) fill('omnibox', BY_PERMISSION.omnibox[1])
  if (asked.indexOf('privacy') >= 0) {
    var setting = function () { return { get: answer({ value: undefined, levelOfControl: 'not_controllable' }), set: answer(undefined), clear: answer(undefined), onChange: event() } }
    var group = function () { return new Proxy({}, { get: function (t, k) { return typeof k === 'string' ? (t[k] = t[k] || setting()) : undefined } }) }
    fill('privacy', { network: group(), services: group(), websites: group(), IPHandlingPolicy: { DEFAULT: 'default', DISABLE_NON_PROXIED_UDP: 'disable_non_proxied_udp', DEFAULT_PUBLIC_INTERFACE_ONLY: 'default_public_interface_only', DEFAULT_PUBLIC_AND_PRIVATE_INTERFACES: 'default_public_and_private_interfaces' } })
  }
})()
