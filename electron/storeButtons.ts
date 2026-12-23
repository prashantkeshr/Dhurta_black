// "Add to Dhurta" on the Chrome Web Store and Firefox Add-ons.
//
// Both stores only offer their own browser's button (Google greys its out here),
// so on an extension's page ours takes its place. Without a store button to
// replace, it floats in the corner. window.__dhurta comes from webviewPreload.js.
import type { WebContents } from 'electron'

const STORE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)(\/|$)/

// String.raw: in a plain template literal "\/" loses its backslash, which turned
// the first regex into a comment and silently stopped the whole script.
const SCRIPT = String.raw`
;(function () {
  if (window.__dhurtaStoreHook) return
  window.__dhurtaStoreHook = true
  var AMO = location.hostname === 'addons.mozilla.org'
  var ID = AMO ? /\/addon\/([^/?#]+)/ : /\/detail\/(?:[^/]+\/)?([a-p]{32})(?:[/?#]|$)/
  var LABEL = 'Add to Dhurta', btn = null, shownFor = '', busy = false

  function currentId() { var m = location.pathname.match(ID); return m ? decodeURIComponent(m[1]) : '' }
  function paint(text, bg) { btn.textContent = text; btn.style.background = bg || '#BEDE91'; btn.disabled = busy; btn.style.opacity = busy ? '.8' : '1' }
  window.__dhurtaExtProgress = function (text) { if (busy && btn) btn.textContent = text }

  function install() {
    var id = currentId(), bridge = window.__dhurta
    if (!id || busy) return
    if (!bridge) { paint('Reload the page and try again', '#F38E99'); return }
    busy = true; paint('Starting…')
    ;(AMO ? bridge.installExtFromAMO(id) : bridge.installExt(id)).then(function (r) { return r || {} }, function (e) { return { error: String(e && e.message || e) } }).then(function (r) {
      busy = false
      if (r.error === 'Cancelled') paint(LABEL)
      else if (r.error) { paint(r.error, '#F38E99'); btn.title = r.error }
      else paint('✓ Added to Dhurta', '#80D5AC')
    })
  }

  function nativeButton() {
    if (AMO) return document.querySelector('.InstallButtonWrapper, .GetFirefoxButton')
    var all = document.querySelectorAll('button')
    for (var i = 0; i < all.length; i++) if (/^(add to chrome|add to browser|add extension)$/i.test((all[i].textContent || '').trim())) return all[i]
    return null
  }

  function sync() {
    var id = currentId()
    if (!id) { if (btn) btn.remove(); shownFor = ''; return }
    if (!btn) {
      btn = document.createElement('button')
      btn.id = '__dhurta_install_btn'; btn.type = 'button'
      btn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (e.isTrusted) install() }, true)
    }
    if (shownFor !== id && !busy) { shownFor = id; btn.title = ''; paint(LABEL) }
    var base = 'position:relative;z-index:9999;border:0;cursor:pointer;color:#0D1015;background:' + btn.style.background + ';opacity:' + btn.style.opacity + ';font:600 14px/1.3 system-ui,sans-serif;border-radius:999px;padding:14px 26px;max-width:420px;'
    var native = nativeButton()
    if (native && native.parentNode) {
      if (native.previousSibling !== btn) { btn.style.cssText = base; native.parentNode.insertBefore(btn, native) }
      native.style.setProperty('display', 'none', 'important')
    } else if (!btn.isConnected) {
      btn.style.cssText = base + 'position:fixed;right:24px;bottom:24px;z-index:2147483647;box-shadow:0 6px 20px rgba(0,0,0,.35)'
      document.body.appendChild(btn)
    }
  }

  var queued = false
  new MutationObserver(function () { if (queued) return; queued = true; setTimeout(function () { queued = false; sync() }, 120) })
    .observe(document.documentElement, { childList: true, subtree: true })
  window.addEventListener('popstate', sync)
  sync()
})()`

export function attachStoreButtons(wc: WebContents): void {
  wc.on('dom-ready', () => {
    if (!STORE.test(wc.getURL())) return
    wc.executeJavaScript(SCRIPT).catch(e => console.error('[Extensions] store button failed:', e))
  })
}
