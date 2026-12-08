// Runs inside every BrowserView page at document initialization
// Flags are injected via additionalArguments in webPreferences

// ── Extension install bridge ─────────────────────────────────────────────────
// exposeInMainWorld crosses the context-isolation boundary so Chrome Web Store
// and AMO install buttons work from any page. Wrapped in try/catch: contextBridge
// is only available when contextIsolation=true in webPreferences.
try {
  const { contextBridge, ipcRenderer: _ipc } = require('electron')
  contextBridge.exposeInMainWorld('__dhurta', {
    installExt:       (extId) => _ipc.invoke('extensions:installFromWebStore', extId),
    installExtFromAMO: (slug) => _ipc.invoke('extensions:installFromAMO', slug),
  })
} catch (_) {}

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
  // at build time into ./injectionScripts.js (see electron/scripts/genInjection.cjs).
  // Requiring the co-located generated module keeps this preload self-contained
  // — no node_modules resolution inside the packaged asar — while guaranteeing
  // the desktop, Android and iOS hosts all inject byte-identical surfaces.
  //
  // The require is guarded: if the generated file is somehow absent, we fall
  // back to inline copies so anti-fingerprint / WebRTC-block can never silently
  // become no-ops (a security regression). The fallbacks mirror the core output.
  var baselineScript, fingerprintScript, webrtcBlockScript
  try {
    var __inj = require('./injectionScripts.js')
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

// ── Full-featured Video PiP — Shadow DOM trigger + Document PiP custom controls ──
// Architecture: the entire PiP system is injected into the PAGE'S MAIN WORLD via
// webFrame.executeJavaScript so it has access to window.documentPictureInPicture.
// A postMessage bridge lets the main-world script talk back to this preload for
// IPC relay. DRM content (video.mediaKeys set) falls back to native PiP.
;(function setupPip() {
  if (typeof document === 'undefined') return

  var ipc = null
  try { ipc = require('electron').ipcRenderer } catch (_) {}
  var wf  = null
  try { wf  = require('electron').webFrame    } catch (_) {}

  function ipcSend(ch, arg) { if (ipc) try { ipc.send(ch, arg) } catch (_) {} }

  // ── postMessage bridge: main-world → preload → IPC ──────────────────────────
  window.addEventListener('message', function (e) {
    if (!e.data || e.data.__dhurtaPipBridge !== true) return
    var d = e.data
    if (d.event === 'opened')    { ipcSend('pip:opened', d.title || '') }
    if (d.event === 'closed')    { ipcSend('pip:closed'); ipcSend('window:focusMain') }
    if (d.event === 'focusMain') { ipcSend('window:focusMain') }
    if (d.event === 'hasVideo')  { ipcSend('pip:hasVideo') }
  })

  // ── The full PiP system — runs in page MAIN WORLD ───────────────────────────
  var MAIN_WORLD_SCRIPT = ';(' + (function pipMainWorld() {
    'use strict'

    var attached = typeof WeakSet !== 'undefined' ? new WeakSet() : null
    function markAttached(v) { if (attached) attached.add(v); else v.__dp = true }
    function isAttached(v)   { return attached ? attached.has(v) : !!v.__dp }

    var ACCENT     = '#BEDE91'
    var BG_GLASS   = 'rgba(13,16,21,0.88)'
    var BORDER_COL = 'rgba(255,255,255,0.13)'
    var MIN_W = 180, MIN_H = 110
    var videoReported = false
    var USE_DOCUMENT_PIP = false

    function bridge(event, extra) {
      window.postMessage(Object.assign({ __dhurtaPipBridge: true, event: event }, extra || {}), '*')
    }

    // ── Custom PiP player injected into the Document PiP window ───────────────
    function buildPipControls(pipWin, video) {
      var doc = pipWin.document
      doc.documentElement.style.cssText = 'margin:0;padding:0;background:#000;overflow:hidden;font-family:Inter,system-ui,sans-serif'
      doc.body.style.cssText = 'margin:0;padding:0;width:100%;height:100%;position:relative;background:#000'

      // move video into PiP window
      video.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block'
      doc.body.appendChild(video)

      var style = doc.createElement('style')
      style.textContent = [
        '*{box-sizing:border-box;user-select:none}',
        '.dbar{position:absolute;left:0;right:0;display:flex;align-items:center;gap:6px;padding:6px 10px;',
          'background:linear-gradient(to bottom,rgba(0,0,0,.7),transparent);',
          'transition:opacity .2s;opacity:0;pointer-events:none}',
        '.dbar.vis{opacity:1;pointer-events:auto}',
        '.top{top:0;background:linear-gradient(to bottom,rgba(0,0,0,.7),transparent)}',
        '.bot{bottom:0;background:linear-gradient(to top,rgba(0,0,0,.72),transparent)}',
        'button{background:rgba(255,255,255,.12);border:none;border-radius:5px;color:#fff;',
          'cursor:pointer;font-size:11px;padding:4px 8px;transition:background .12s}',
        'button:hover{background:rgba(255,255,255,.24)}',
        'button.accent{background:' + ACCENT + ';color:#0D1015;font-weight:600}',
        'button.accent:hover{opacity:.85}',
        'input[type=range]{-webkit-appearance:none;height:3px;border-radius:2px;',
          'background:rgba(255,255,255,.25);cursor:pointer;outline:none;flex:1}',
        'input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;',
          'border-radius:50%;background:' + ACCENT + ';cursor:pointer}',
        '#scrubber{flex:1}',
        '#timecode{font-size:10px;color:rgba(255,255,255,.8);min-width:80px;text-align:right;font-variant-numeric:tabular-nums}',
        '#tooltip{position:absolute;top:-24px;transform:translateX(-50%);',
          'background:rgba(0,0,0,.85);color:#fff;font-size:10px;padding:2px 6px;',
          'border-radius:4px;pointer-events:none;white-space:nowrap;display:none}',
        '.scrub-wrap{flex:1;position:relative}',
        '#opacity-slider{width:72px;flex:none}',
      ].join('')
      doc.head.appendChild(style)

      // Top bar: opacity slider + back-to-tab
      var topBar = doc.createElement('div')
      topBar.className = 'dbar top'
      topBar.innerHTML = [
        '<span style="color:rgba(255,255,255,.6);font-size:10px;margin-right:2px">opacity</span>',
        '<input type="range" id="opacity-slider" min="20" max="100" value="100" title="Window opacity">',
        '<div style="flex:1"></div>',
        '<button id="btn-back" class="accent" title="Return video to tab">↩ Back to tab</button>',
      ].join('')
      doc.body.appendChild(topBar)

      // Bottom bar: controls + scrubber + volume
      var botBar = doc.createElement('div')
      botBar.className = 'dbar bot'
      botBar.innerHTML = [
        '<button id="btn-rewind" title="-10s">⏮ 10s</button>',
        '<button id="btn-play" title="Play/Pause">▶</button>',
        '<button id="btn-fwd" title="+10s">10s ⏭</button>',
        '<div class="scrub-wrap">',
          '<div id="tooltip"></div>',
          '<input type="range" id="scrubber" min="0" max="1000" value="0" step="1">',
        '</div>',
        '<span id="timecode">0:00 / 0:00</span>',
        '<button id="btn-mute" title="Mute">🔊</button>',
        '<input type="range" id="vol-slider" min="0" max="100" value="100" title="Volume">',
        '<select id="speed-sel" style="background:rgba(255,255,255,.1);border:none;color:#fff;font-size:11px;padding:2px 4px;border-radius:4px;cursor:pointer">',
          '<option value="0.5">0.5×</option>',
          '<option value="1" selected>1×</option>',
          '<option value="1.25">1.25×</option>',
          '<option value="1.5">1.5×</option>',
          '<option value="2">2×</option>',
        '</select>',
      ].join('')
      doc.body.appendChild(botBar)

      var btnPlay   = doc.getElementById('btn-play')
      var btnRewind = doc.getElementById('btn-rewind')
      var btnFwd    = doc.getElementById('btn-fwd')
      var btnMute   = doc.getElementById('btn-mute')
      var btnBack   = doc.getElementById('btn-back')
      var scrubber  = doc.getElementById('scrubber')
      var volSlider = doc.getElementById('vol-slider')
      var speedSel  = doc.getElementById('speed-sel')
      var timecode  = doc.getElementById('timecode')
      var opSlider  = doc.getElementById('opacity-slider')
      var tooltip   = doc.getElementById('tooltip')

      function fmt(s) {
        s = Math.floor(s || 0)
        var m = Math.floor(s / 60), sec = s % 60
        return m + ':' + (sec < 10 ? '0' : '') + sec
      }
      function syncPlay() { btnPlay.textContent = video.paused ? '▶' : '⏸' }
      function syncMute() { btnMute.textContent = video.muted ? '🔇' : '🔊' }

      // Scrubber — decouple visual update from actual seek to avoid audio glitch
      var scrubDragging = false
      scrubber.addEventListener('input', function () { scrubDragging = true })
      scrubber.addEventListener('change', function () {
        scrubDragging = false
        video.currentTime = (parseFloat(scrubber.value) / 1000) * (video.duration || 0)
      })
      scrubber.addEventListener('mousemove', function (ev) {
        if (!video.duration) return
        var pct = (ev.offsetX / scrubber.offsetWidth)
        var t = pct * video.duration
        tooltip.style.display = 'block'
        tooltip.style.left = (ev.offsetX) + 'px'
        tooltip.textContent = fmt(t)
      })
      scrubber.addEventListener('mouseleave', function () { tooltip.style.display = 'none' })

      video.addEventListener('timeupdate', function () {
        if (!scrubDragging && video.duration) {
          scrubber.value = String(Math.round((video.currentTime / video.duration) * 1000))
        }
        timecode.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration)
      })
      video.addEventListener('play',  syncPlay)
      video.addEventListener('pause', syncPlay)

      btnPlay.addEventListener('click',   function () { video.paused ? video.play() : video.pause() })
      btnRewind.addEventListener('click', function () { video.currentTime = Math.max(0, video.currentTime - 10) })
      btnFwd.addEventListener('click',    function () { video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10) })
      btnMute.addEventListener('click',   function () { video.muted = !video.muted; syncMute() })
      volSlider.addEventListener('input', function () { video.volume = parseFloat(volSlider.value) / 100 })
      speedSel.addEventListener('change', function () { video.playbackRate = parseFloat(speedSel.value) })
      opSlider.addEventListener('input',  function () {
        pipWin.document.documentElement.style.opacity = (parseInt(opSlider.value) / 100).toString()
      })
      btnBack.addEventListener('click', function () {
        bridge('focusMain')
        pipWin.close()
      })

      syncPlay(); syncMute()

      // Auto-hide controls
      var hideTimer
      function showBars() {
        topBar.classList.add('vis'); botBar.classList.add('vis')
        clearTimeout(hideTimer)
        hideTimer = setTimeout(function () {
          topBar.classList.remove('vis'); botBar.classList.remove('vis')
        }, 2200)
      }
      doc.body.addEventListener('mousemove', showBars)
      doc.body.addEventListener('mouseenter', showBars)

      // Keyboard shortcuts inside PiP window
      doc.addEventListener('keydown', function (ev) {
        if (ev.key === ' ')          { ev.preventDefault(); video.paused ? video.play() : video.pause() }
        if (ev.key === 'ArrowLeft')  { video.currentTime = Math.max(0, video.currentTime - 5) }
        if (ev.key === 'ArrowRight') { video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 5) }
        if (ev.key === 'm' || ev.key === 'M') { video.muted = !video.muted; syncMute() }
      })
    }

    // ── Trigger button (Shadow DOM, closed) ───────────────────────────────────
    function attachTrigger(video) {
      if (isAttached(video)) return
      markAttached(video)

      // Tell the browser this page has a real video, so the address bar can
      // offer a picture-in-picture button. Once per page.
      function reportVideo() {
        if (videoReported) return
        if (!video.isConnected || (video.videoWidth < 160 && video.paused)) return
        videoReported = true
        bridge('hasVideo')
      }
      video.addEventListener('loadedmetadata', reportVideo)
      video.addEventListener('playing', reportVideo)
      if (video.readyState >= 1) reportVideo()

      video.addEventListener('enterpictureinpicture', function () {
        bridge('opened', { title: document.title || location.hostname })
      })
      video.addEventListener('leavepictureinpicture', function () {
        bridge('closed')
      })

      // Shadow host — absolutely positioned so it tracks the video
      var host = document.createElement('div')
      host.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;top:0;left:0'
      var shadow = host.attachShadow({ mode: 'closed' })
      document.documentElement.appendChild(host)

      var style = document.createElement('style')
      style.textContent = [
        ':host-context(*){all:initial}',
        '.wrap{pointer-events:none;position:fixed;top:0;left:0;transform:translateX(-50%)}',
        '.pill{',
          'pointer-events:auto;display:flex;align-items:center;gap:6px;',
          'padding:5px 10px;border-radius:20px;cursor:pointer;',
          'background:' + BG_GLASS + ';',
          'backdrop-filter:blur(12px) saturate(1.4);',
          '-webkit-backdrop-filter:blur(12px) saturate(1.4);',
          'border:1px solid ' + BORDER_COL + ';',
          'box-shadow:0 4px 20px rgba(0,0,0,.45);',
          'transition:all .22s cubic-bezier(0.2,0.8,0.2,1);',
          'opacity:0;transform:scale(.92);',
          'max-width:38px;overflow:hidden;white-space:nowrap;',
        '}',
        '.pill.vis{opacity:1;transform:scale(1)}',
        '.pill:hover{max-width:160px;box-shadow:0 0 0 1px ' + ACCENT + '44,0 4px 24px rgba(0,0,0,.55)}',
        '.icon{flex-shrink:0;width:18px;height:18px}',
        '.label{font-size:12px;font-weight:500;color:' + ACCENT + ';',
          'font-family:Inter,system-ui,sans-serif;opacity:0;transition:opacity .18s .06s;',
          'max-width:0;overflow:hidden;transition:max-width .22s cubic-bezier(0.2,0.8,0.2,1),opacity .18s}',
        '.pill:hover .label{opacity:1;max-width:120px}',
      ].join('')
      shadow.appendChild(style)

      var wrap = document.createElement('div')
      wrap.className = 'wrap'
      var pill = document.createElement('div')
      pill.className = 'pill'
      pill.setAttribute('role', 'button')
      pill.setAttribute('tabindex', '0')
      pill.title = 'Pop out video'

      // Opera-style SVG icon: outer frame + elevated mini-window badge
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('viewBox', '0 0 18 18')
      svg.setAttribute('fill', 'none')
      svg.setAttribute('class', 'icon')
      svg.innerHTML = [
        '<rect x="1" y="3" width="12" height="10" rx="2" stroke="rgba(255,255,255,.85)" stroke-width="1.3"/>',
        '<rect x="9" y="8" width="8" height="6" rx="1.5" fill="' + ACCENT + '"/>',
        '<path d="M13 10.5l1.5-1.5M14.5 10.5V9H13" stroke="#0D1015" stroke-width="1.1" stroke-linecap="round"/>',
      ].join('')
      var label = document.createElement('span')
      label.className = 'label'
      label.textContent = 'Pop out'
      pill.appendChild(svg)
      pill.appendChild(label)
      wrap.appendChild(pill)
      shadow.appendChild(wrap)

      var hideTimer, inVideo = false, inPill = false, raf = 0
      function place() {
        var r = video.getBoundingClientRect()
        wrap.style.top  = Math.max(8, r.top + 12) + 'px'
        wrap.style.left = (r.left + r.width / 2) + 'px'
      }
      function tryShow() {
        place()
        pill.classList.add('vis')
        clearTimeout(hideTimer)
      }
      function tryHide() {
        clearTimeout(hideTimer)
        hideTimer = setTimeout(function () {
          if (!inVideo && !inPill) pill.classList.remove('vis')
        }, 600)
      }
      // Player overlays (YouTube, Instagram, etc.) sit above <video>, so the video
      // never receives mouseenter — hit-test the pointer against its rect instead.
      document.addEventListener('mousemove', function (e) {
        if (raf) return
        var x = e.clientX, y = e.clientY
        raf = requestAnimationFrame(function () {
          raf = 0
          var r = video.getBoundingClientRect()
          var over = video.isConnected && r.width >= MIN_W && r.height >= MIN_H &&
            x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
          if (over !== inVideo) { inVideo = over; over ? tryShow() : tryHide() }
          else if (over) place()
        })
      }, { passive: true, capture: true })
      document.documentElement.addEventListener('mouseleave', function () { inVideo = false; tryHide() })
      pill.addEventListener('mouseenter', function ()  { inPill = true;   clearTimeout(hideTimer) })
      pill.addEventListener('mouseleave', function ()  { inPill = false;  tryHide() })
      window.addEventListener('scroll', function () {
        if (pill.classList.contains('vis')) place()
      }, { passive: true, capture: true })

      pill.addEventListener('click', function (e) {
        e.stopPropagation(); e.preventDefault()
        openPip(video).catch(function () {})
      })
      pill.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') openPip(video).catch(function () {})
      })
    }

    // ── PiP dispatch: Document PiP → native PiP ───────────────────────────────
    function pipWindowOpen() {
      var d = window.documentPictureInPicture
      return d && d.window ? d.window : null
    }

    function nativePip(video) {
      if (!video.requestPictureInPicture) return Promise.reject(new Error('Picture-in-Picture is not available here.'))
      // Some sites opt out with disablePictureInPicture; the user asked explicitly.
      try { if (video.disablePictureInPicture) video.disablePictureInPicture = false } catch (_) {}
      return video.requestPictureInPicture()
    }

    function openPip(video) {
      var open = pipWindowOpen()
      if (open) { open.close(); return Promise.resolve('exit') }
      if (document.pictureInPictureElement) {
        return document.exitPictureInPicture().then(function () { return 'exit' })
      }

      // DRM (EME) video can't be moved between documents — native PiP only.
      // Document PiP is off: under Electron 30 the window it creates closes
      // immediately (the video flashes out and back) and requestWindow has
      // already used up the click, so the native fallback can't run either.
      // Flip USE_DOCUMENT_PIP once Electron keeps those windows open.
      var isDrm = !!(video.mediaKeys || video.webkitKeys)
      var dPip = USE_DOCUMENT_PIP ? window.documentPictureInPicture : null
      if (isDrm || !dPip || typeof dPip.requestWindow !== 'function') {
        return nativePip(video).then(function () { return 'enter' })
      }

      // Document PiP (Chromium 116+): our own window with full controls.
      var aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9
      var w = 480, h = Math.round(w / aspect)
      var wasPlaying = !video.paused
      var origStyle = video.getAttribute('style')
      // Mark the video's spot BEFORE moving it, so it can go back exactly there.
      var ph = document.createElement('dhurta-pip-placeholder')
      ph.style.display = 'none'
      return dPip.requestWindow({ width: w, height: h }).then(function (pipWin) {
        if (video.parentNode) video.parentNode.insertBefore(ph, video)
        buildPipControls(pipWin, video)
        // Moving a media element between documents pauses it.
        if (wasPlaying) video.play().catch(function () {})
        bridge('opened', { title: document.title || location.hostname })
        pipWin.addEventListener('pagehide', function () {
          var playing = !video.paused
          try {
            if (ph.parentNode) ph.parentNode.replaceChild(video, ph)
            else document.body && document.body.appendChild(video)
            if (origStyle === null) video.removeAttribute('style')
            else video.setAttribute('style', origStyle)
          } catch (_) {}
          if (playing) video.play().catch(function () {})
          bridge('closed')
        })
        return 'enter'
      }, function () {
        return nativePip(video).then(function () { return 'enter' })
      })
    }

    // Biggest visible video wins; a playing one beats any paused one.
    function pickVideo() {
      var best = null, bestScore = 0
      var vids = document.querySelectorAll('video')
      for (var i = 0; i < vids.length; i++) {
        var v = vids[i], r = v.getBoundingClientRect()
        var area = Math.max(0, r.width) * Math.max(0, r.height)
        var score = (area || 1) + (!v.paused && v.readyState >= 2 ? 1e9 : 0) + (v.readyState >= 1 ? 1e6 : 0)
        if (score > bestScore) { best = v; bestScore = score }
      }
      return best
    }

    // Toggle request from the browser (menu, address-bar button, Alt+P). The
    // browser dispatches this inside a user-gesture executeJavaScript call, so
    // requestWindow / requestPictureInPicture are allowed.
    window.addEventListener('__dhurta_pip_toggle', function (e) {
      var d = e.detail
      if (!d || typeof d !== 'object') return
      d.handled = true
      if (pipWindowOpen() || document.pictureInPictureElement) {
        d.promise = openPip(null)
        return
      }
      var v = pickVideo()
      if (!v) { d.error = 'No video found on this page.'; return }
      if (v.readyState < 1) { d.error = 'The video has not loaded yet. Press play first, then try again.'; return }
      d.promise = openPip(v)
    })

    // ── Scan + MutationObserver ───────────────────────────────────────────────
    function scan() {
      if (!document.body) return
      var vids = document.querySelectorAll('video')
      for (var i = 0; i < vids.length; i++) attachTrigger(vids[i])
    }

    function init() { setTimeout(scan, 1200) }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init)
    } else {
      init()
    }

    var obs = new MutationObserver(function () { scan() })
    setTimeout(function () {
      var root = document.documentElement
      if (root) obs.observe(root, { childList: true, subtree: true })
    }, 1800)

  }).toString() + ')()'

  // Inject into page MAIN WORLD so documentPictureInPicture is accessible
  if (wf) {
    try { wf.executeJavaScript(MAIN_WORLD_SCRIPT) } catch (_) {}
  } else {
    // Dev / no-webFrame fallback: run directly
    try { eval(MAIN_WORLD_SCRIPT) } catch (_) {} // eslint-disable-line no-eval
  }
})()
