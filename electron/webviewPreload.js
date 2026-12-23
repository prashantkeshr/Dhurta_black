// Runs inside every BrowserView page at document initialization
// Flags are injected via additionalArguments in webPreferences

// Bundled by electron/scripts/genInjection.cjs into one file, because tabs run
// sandboxed and a sandboxed preload can only require('electron').

// ── Extension install bridge ─────────────────────────────────────────────────
// Only the two extension stores get it (their install buttons need it). The main
// process checks the caller's address again.
try {
  const STORES = ['chromewebstore.google.com', 'chrome.google.com', 'addons.mozilla.org']
  if (location.protocol === 'https:' && STORES.includes(location.hostname)) {
    const { contextBridge, ipcRenderer: _ipc } = require('electron')
    contextBridge.exposeInMainWorld('__dhurta', {
      installExt:       (extId) => _ipc.invoke('extensions:installFromWebStore', extId),
      installExtFromAMO: (slug) => _ipc.invoke('extensions:installFromAMO', slug),
    })
  }
} catch (_) {}

// ── Data usage ───────────────────────────────────────────────────────────────
// Sizes of responses that didn't state one (dataUsage.ts matches them up).
;(function reportSizes() {
  try {
    if (!/^https?:$/.test(location.protocol)) return
    var ipc = require('electron').ipcRenderer, batch = [], timer = 0
    var send = function () { clearTimeout(timer); timer = 0; if (batch.length) ipc.send('usage:sizes', batch.splice(0)) }
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (e) {
        if (e.transferSize > 0 && /^https?:/.test(e.name)) batch.push([e.name, e.transferSize])
      })
      if (batch.length > 200) send()
      else if (batch.length && !timer) timer = setTimeout(send, 2500)
    }).observe({ entryTypes: ['resource', 'navigation'] })
    window.addEventListener('pagehide', send)
  } catch (_) {}
})()

// ── HTML5 fullscreen relay → main process ─────────────────────────────────────
// The built-in enter-html-full-screen event on webContents sometimes doesn't fire
// for shadow-DOM video players (YouTube, Netflix). Listening to fullscreenchange
// inside the renderer is more reliable and covers all fullscreen requests.
;(function setupFullscreenRelay() {
  try {
    var ipc = require('electron').ipcRenderer
    document.addEventListener('fullscreenchange', function () {
      ipc.send(document.fullscreenElement ? 'view:fullscreenEnter' : 'view:fullscreenLeave')
    })
  } catch (_) {}
})()

;(function () {
  const argv = process.argv
  const isGhost      = argv.includes('--ghost')
  const doFingerprint = isGhost || argv.includes('--anti-fingerprint')
  const doBlockWebRTC = isGhost || argv.includes('--block-webrtc')

  // ── CRITICAL: Inject into MAIN WORLD ─────────────────────────────────────────
  // With contextIsolation:true, Object.defineProperty in this preload only affects
  // the isolated preload world. The page's JavaScript runs in the MAIN world
  // (world 0) and sees the REAL navigator/screen/WebGL/WebRTC objects. We MUST
  // use webFrame.executeJavaScript to inject into the main world so the page's
  // own JS reads our spoofed values.
  const { webFrame } = require('electron')

  // Injection payloads are the single source of truth in @dhurta/core, rendered
  // and bundled in at build time (electron/scripts/genInjection.cjs), so desktop,
  // Android and iOS all inject the same surfaces.
  //
  // The require is guarded: if the generated file is somehow absent, we fall
  // back to inline copies so anti-fingerprint / WebRTC-block can never silently
  // become no-ops (a security regression). The fallbacks mirror the core output.
  var baselineScript, fingerprintScript, webrtcBlockScript
  try {
    var __inj = require('dhurta-injection-scripts')
    baselineScript = __inj.baselineScript
    fingerprintScript = __inj.fingerprintScript
    webrtcBlockScript = __inj.webrtcBlockScript
  } catch (_) {
    baselineScript = ''
    fingerprintScript = ''
    webrtcBlockScript = `(function(){'use strict';var names=['RTCPeerConnection','webkitRTCPeerConnection','mozRTCPeerConnection','RTCSessionDescription','webkitRTCSessionDescription','mozRTCSessionDescription','RTCIceCandidate','webkitRTCIceCandidate','mozRTCIceCandidate','RTCDataChannel','RTCPeerConnectionIceEvent','MediaStreamTrack','RTCRtpReceiver','RTCRtpSender','RTCRtpTransceiver','RTCDtlsTransport','RTCIceTransport','RTCSctpTransport','RTCCertificate','RTCStatsReport'];names.forEach(function(n){try{Object.defineProperty(window,n,{get:function(){return undefined},set:function(){},configurable:false,enumerable:false})}catch(e){}});try{Object.defineProperty(navigator,'mediaDevices',{get:function(){return undefined},configurable:false})}catch(e){}try{Object.defineProperty(navigator,'getUserMedia',{get:function(){return undefined},configurable:false})}catch(e){}try{Object.defineProperty(navigator,'webkitGetUserMedia',{get:function(){return undefined},configurable:false})}catch(e){}try{Object.defineProperty(navigator,'mozGetUserMedia',{get:function(){return undefined},configurable:false})}catch(e){}})();`
  }

  // Inject into main world (world 0) — runs BEFORE any page script
  try { webFrame.executeJavaScript(baselineScript) } catch (_) {}
  if (doFingerprint) { try { webFrame.executeJavaScript(fingerprintScript) } catch (_) {} }
  if (doBlockWebRTC) { try { webFrame.executeJavaScript(webrtcBlockScript) } catch (_) {} }

  // ── Screen warmth / eye-comfort overlay ──────────────────────────────────────
  // Injected here so it survives SPA navigations (YouTube's pushState) and can't
  // be wiped by framework re-renders. MutationObserver only acts when warmth > 0.
  ;(function setupWarmthOverlay() {
    try {
      const { ipcRenderer } = require('electron')
      let _warmth = 0

      function applyOverlay(level) {
        _warmth = level
        const root = document.documentElement || document.body
        if (!root) return
        let el = document.getElementById('__dw_overlay')
        if (level <= 0) {
          if (el) el.remove()
          return
        }
        if (!el) {
          el = document.createElement('div')
          el.id = '__dw_overlay'
          // Plain semi-transparent amber — no mix-blend-mode so it's visible on dark pages.
          el.style.cssText = [
            'position:fixed', 'top:0', 'left:0', 'width:100vw', 'height:100vh',
            'pointer-events:none', 'z-index:2147483647',
            'transition:background 0.25s ease',
          ].join(';') + ';'
          root.appendChild(el)
        }
        const alpha = ((level / 100) * 0.42).toFixed(3)
        el.style.background = 'rgba(255,150,40,' + alpha + ')'
      }

      // Fetch initial warmth from main process
      ipcRenderer.invoke('display:getWarmth').then(applyOverlay).catch(function () {})

      // Live updates when the user drags the slider
      ipcRenderer.on('display:warmthChanged', function (_, level) { applyOverlay(level) })

      // Re-apply after hard navigation (DOMContentLoaded fires again)
      document.addEventListener('DOMContentLoaded', function () { applyOverlay(_warmth) }, true)

      // Re-apply after SPA pushState/replaceState (YouTube, Google, etc.)
      var _origPush    = history.pushState.bind(history)
      var _origReplace = history.replaceState.bind(history)
      history.pushState = function () {
        _origPush.apply(history, arguments)
        setTimeout(function () { applyOverlay(_warmth) }, 100)
      }
      history.replaceState = function () {
        _origReplace.apply(history, arguments)
        setTimeout(function () { applyOverlay(_warmth) }, 100)
      }

      // MutationObserver: re-insert overlay if a framework removes it.
      // Only acts when warmth > 0 so it's a no-op on most pages/sessions.
      var _pending = false
      new MutationObserver(function () {
        if (_warmth <= 0 || document.getElementById('__dw_overlay')) return
        if (_pending) return
        _pending = true
        setTimeout(function () { _pending = false; applyOverlay(_warmth) }, 50)
      }).observe(document.documentElement || document.body, { childList: true, subtree: true })

      // Interval fallback for total DOM rebuilds (Next.js, React Router full reloads)
      setInterval(function () {
        if (_warmth > 0 && !document.getElementById('__dw_overlay')) applyOverlay(_warmth)
      }, 2000)

    } catch (_) {}
  })()

  // ── Browser shortcuts, page first (Chrome's model) ─────────────────────────────
  // Keys like Ctrl+B, Ctrl+K, Ctrl+F, Ctrl+H, F5 belong to the page first —
  // Google Docs uses Ctrl+B for bold, GitHub uses Ctrl+K for search. We listen
  // in the capture phase (so a page's stopPropagation can't hide the key from
  // us), wait until the page has had its turn, and only hand the key to the
  // browser if the page didn't call preventDefault(). Keys the browser always
  // owns (Ctrl+T/W, Ctrl+Tab, Ctrl+Shift+T/N) are handled in the main process.
  ;(function setupShortcutRelay() {
    var ipcRenderer = null
    try { ipcRenderer = require('electron').ipcRenderer } catch (_) {}
    if (!ipcRenderer) return
    var CTRL = ['l', 'k', 'h', 'b', 'j', 'f', 'r', 'u', 'p', '=', '+', '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']
    var CTRL_SHIFT = ['k', 'a', 'r', 'Delete', '+']
    function wanted(e) {
      if (e.metaKey) return false
      var k = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (k === 'F5') return !e.altKey && !e.shiftKey
      if (k === 'F11' || k === 'F12') return !e.ctrlKey && !e.altKey && !e.shiftKey
      if (e.altKey && !e.ctrlKey && !e.shiftKey) return k === 'ArrowLeft' || k === 'ArrowRight'
      if (!e.ctrlKey || e.altKey) return false
      return (e.shiftKey ? CTRL_SHIFT : CTRL).indexOf(k) >= 0
    }
    window.addEventListener('keydown', function (e) {
      if (!e.isTrusted || !wanted(e)) return
      setTimeout(function () {
        if (e.defaultPrevented) return
        try {
          ipcRenderer.send('shortcut:page', { key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })
        } catch (_) {}
      }, 0)
    }, true)
  })()

  // ── Gesture detection ─────────────────────────────────────────────────────────
  ;(function setupGestures() {
    const ipcRenderer = (function () {
      try { return require('electron').ipcRenderer } catch (_) { return null }
    })()
    if (!ipcRenderer) return

    const pointers = new Map()  // pointerId → {x, y}
    let swipeOrigin = null      // {x, y, time} midpoint when 2nd finger touched down

    window.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch') return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 2) {
        const pts = [...pointers.values()]
        swipeOrigin = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
          time: Date.now(),
        }
      }
    }, { passive: true })

    window.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' && pointers.has(e.pointerId)) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      }
    }, { passive: true })

    window.addEventListener('pointerup', function (e) {
      if (e.pointerType !== 'touch') return
      pointers.delete(e.pointerId)

      if (swipeOrigin && pointers.size < 2) {
        const pts = [...pointers.values()]
        const endX = pts.length ? (pts[0].x + e.clientX) / 2 : e.clientX
        const endY = pts.length ? (pts[0].y + e.clientY) / 2 : e.clientY
        const dx = endX - swipeOrigin.x
        const dy = endY - swipeOrigin.y
        const dt = Date.now() - swipeOrigin.time

        // Qualify: fast (<600ms), horizontal (>50px), and more horizontal than vertical
        if (dt < 600 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          ipcRenderer.send('gesture:swipe', dx > 0 ? 'right' : 'left')
        }
        swipeOrigin = null
      }
    }, { passive: true })

    window.addEventListener('pointercancel', function (e) {
      pointers.delete(e.pointerId)
      if (pointers.size < 2) swipeOrigin = null
    }, { passive: true })

    // ── Trackpad pinch-to-zoom ──────────────────────────────────────────────────
    ;(function setupPinchZoom() {
      window.addEventListener('wheel', function (e) {
        if (!e.ctrlKey) return
        e.preventDefault()
        if (e.deltaY === 0) return
        ipcRenderer.send('gesture:zoom', e.deltaY < 0 ? 'in' : 'out')
      }, { passive: false })
    })()

    // ── Trackpad two-finger horizontal swipe → back / forward ──────────────────
    ;(function setupTrackpadSwipe() {
      function isHScrollable(el) {
        while (el && el !== document.documentElement) {
          if (el.scrollWidth > el.clientWidth + 4) {
            var ov = window.getComputedStyle(el).overflowX
            if (ov === 'auto' || ov === 'scroll') return true
          }
          el = el.parentElement
        }
        return false
      }

      var hAccum   = 0
      var hTimer   = null
      var hCooldown = false

      window.addEventListener('wheel', function (e) {
        if (e.ctrlKey || hCooldown) return
        var dx = e.deltaX
        var dy = Math.abs(e.deltaY)
        if (Math.abs(dx) < 3) return
        if (Math.abs(dx) < dy * 1.2) return

        hAccum += dx
        clearTimeout(hTimer)
        hTimer = setTimeout(function () { hAccum = 0 }, 400)

        if (Math.abs(hAccum) > 60 && !isHScrollable(e.target)) {
          ipcRenderer.send('gesture:swipe', hAccum > 0 ? 'left' : 'right')
          hAccum = 0
          hCooldown = true
          setTimeout(function () { hCooldown = false }, 800)
        }
      }, { passive: true })
    })()
  })()

})()

// ── Pop-up video player and recorder ─────────────────────────────────────────
;(function setupVideo() {
  // The pop-up player's own window is a blank page we fill in from the tab.
  if (location.href === 'about:blank') return
  try {
    const { ipcRenderer } = require('electron')
    const { setupVideoPlayer, setupRecorder } = require('./videoPlayer.js')
    setupVideoPlayer(ipcRenderer)
    setupRecorder(ipcRenderer)
  } catch (e) { console.error('[Dhurta] video tools failed to start', e) }
})()
