// Video pop-up player: a small icon on every video opens it in a floating,
// always-on-top window with its own controls (play, seek, volume, speed,
// transparency). The page keeps its own player; this window mirrors the picture
// and drives the original <video>, so nothing on the site is moved or patched.
//
// Runs in the preload's isolated world: page scripts can't see or call any of
// it, and only real (trusted) clicks are accepted. All DOM is built with
// createElement and constructed stylesheets, because sites such as YouTube
// forbid innerHTML (Trusted Types) and inline <style> (CSP).
'use strict'

const SVG_NS = 'http://www.w3.org/2000/svg'
const MIN_W = 180, MIN_H = 110
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

const ICONS = {
  popout: ['M3 5.5A1.5 1.5 0 0 1 4.5 4h11A1.5 1.5 0 0 1 17 5.5V9', 'M3 5.5v8A1.5 1.5 0 0 0 4.5 15H8', 'M10.5 11.5h7v5h-7z'],
  play: ['M6 4l10 6-10 6z'],
  pause: ['M6 4h3v12H6z', 'M11 4h3v12h-3z'],
  prev: ['M15 4.5v11L7 10z', 'M4.5 4.5h1.6v11H4.5z'],
  next: ['M5 4.5v11l8-5.5z', 'M13.9 4.5h1.6v11h-1.6z'],
  back10: ['M10 4a6.5 6.5 0 1 1-6.2 4.5', 'M10 1.5L7 4l3 2.5'],
  fwd10: ['M10 4a6.5 6.5 0 1 0 6.2 4.5', 'M10 1.5L13 4l-3 2.5'],
  volume: ['M3 8h3l4-3.5v11L6 12H3z', 'M13 7.5a3.5 3.5 0 0 1 0 5', 'M15 5a7 7 0 0 1 0 10'],
  muted: ['M3 8h3l4-3.5v11L6 12H3z', 'M13 8l4 4', 'M17 8l-4 4'],
  toTab: ['M8 5H4.5v10.5h11V12', 'M16 4l-6 6', 'M10 6v4h4'],
  pin: ['M7.5 3h5', 'M8.5 3v5L6 11.5h8L11.5 8V3', 'M10 11.5V17'],
  close: ['M5 5l10 10', 'M15 5L5 15'],
  opacity: ['M10 3s5 5.2 5 8.6a5 5 0 0 1-10 0C5 8.2 10 3 10 3z'],
}
const FILLED = new Set(['play', 'pause', 'prev', 'next'])

function icon(doc, name, size) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('width', size); svg.setAttribute('height', size)
  svg.setAttribute('fill', FILLED.has(name) ? 'currentColor' : 'none')
  svg.setAttribute('stroke', FILLED.has(name) ? 'none' : 'currentColor')
  svg.setAttribute('stroke-width', '1.5')
  svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of ICONS[name]) {
    const p = doc.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    svg.appendChild(p)
  }
  return svg
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
function fmt(s) {
  if (!isFinite(s) || s < 0) s = 0
  s = Math.floor(s)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** Biggest visible video wins; a playing one beats any paused one. */
function pickVideo() {
  let best = null, bestScore = 0
  for (const v of document.querySelectorAll('video')) {
    const r = v.getBoundingClientRect()
    const score = (Math.max(0, r.width) * Math.max(0, r.height) || 1)
      + (!v.paused && v.readyState >= 2 ? 1e9 : 0) + (v.readyState >= 1 ? 1e6 : 0)
    if (score > bestScore) { best = v; bestScore = score }
  }
  return best
}

// Previous / next. The site's own button knows its playlist best; without one,
// the neighbouring video on the page is used.
const SKIP = {
  next: { css: '.ytp-next-button,#navigation-button-down button,[data-uia="control-next"],.vjs-next-button,.jw-icon-next', label: /^(play |skip to )*next( (video|episode|track|clip|reel))?( *[([].*)?$/i },
  prev: { css: '.ytp-prev-button,#navigation-button-up button,[data-uia="control-previous"],.vjs-prev-button,.jw-icon-prev', label: /^(play |skip to )*prev(ious)?( (video|episode|track|clip|reel))?( *[([].*)?$/i },
}
function usable(b) {
  if (b.disabled || b.getAttribute('aria-disabled') === 'true') return false
  for (let n = b; n && n !== document.body; n = n.parentElement) if (getComputedStyle(n).display === 'none') return false
  return true
}
function siteButton(video, dir) {
  for (const b of document.querySelectorAll(SKIP[dir].css)) if (usable(b)) return b
  let box = video.parentElement
  for (let i = 0; box && i < 5 && box !== document.documentElement; i++, box = box.parentElement) {
    for (const b of box.querySelectorAll('button,[role=button]')) {
      if (SKIP[dir].label.test((b.getAttribute('aria-label') || b.title || '').trim()) && usable(b)) return b
    }
  }
  return null
}
function neighbour(video, dir) {
  const list = [...document.querySelectorAll('video')].filter(v => v === video || (v.readyState >= 1 && v.videoWidth >= 160 && v.getBoundingClientRect().width >= MIN_W))
  return list[list.indexOf(video) + (dir === 'next' ? 1 : -1)] || null
}

const PLAYER_CSS = `
*{box-sizing:border-box;user-select:none;-webkit-user-drag:none}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000;color:#fff;font:12px/1 Inter,system-ui,sans-serif}
canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}
.bar{position:absolute;left:0;right:0;display:flex;align-items:center;gap:4px;padding:6px 8px;opacity:0;transition:opacity .16s;pointer-events:none}
.on .bar,.paused .bar{opacity:1;pointer-events:auto}
.top{top:0;padding-bottom:18px;background:linear-gradient(rgba(0,0,0,.78),transparent);-webkit-app-region:drag}
.top>*{-webkit-app-region:no-drag}
.title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px;color:rgba(255,255,255,.82);-webkit-app-region:drag}
.bottom{bottom:0;flex-wrap:wrap;padding-top:22px;background:linear-gradient(transparent,rgba(0,0,0,.82))}
.seek{flex:1 0 100%;display:flex;align-items:center;gap:8px;padding:0 4px 2px}
.time{font-variant-numeric:tabular-nums;font-size:11px;color:rgba(255,255,255,.86);white-space:nowrap}
.space{flex:1}
button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:#fff;cursor:pointer}
button:hover{background:rgba(255,255,255,.18)}
button:disabled{opacity:.35;cursor:default;background:transparent}
button[aria-pressed=true]{color:#0D1015;background:#BEDE91}
button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #BEDE91;outline-offset:1px}
input[type=range]{accent-color:#BEDE91;height:14px;margin:0;cursor:pointer}
.scrub{flex:1;min-width:0}.vol{width:62px}.op{width:58px}
select{height:24px;border:0;border-radius:6px;background:rgba(255,255,255,.14);color:#fff;font:inherit;padding:0 4px;cursor:pointer}
select option{color:#111;background:#fff}
@media (max-width:360px){.vol,.op{width:40px}button{width:25px}}
`

function setupVideoPlayer(ipc) {
  let current = null   // { win, video }
  let reported = false

  // ── The floating window ───────────────────────────────────────────────────
  function buildWindow(win, firstVideo, startPinned) {
    let video = firstVideo
    const doc = win.document
    const sheet = new win.CSSStyleSheet()
    sheet.replaceSync(PLAYER_CSS)
    doc.adoptedStyleSheets = [sheet]
    doc.title = document.title || 'Video'

    const root = doc.body
    const el = (tag, cls, parent) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (parent) parent.appendChild(n); return n }
    const button = (parent, id, name, label, fn) => {
      const b = el('button', '', parent)
      b.id = id; b.title = label; b.setAttribute('aria-label', label)
      b.appendChild(icon(doc, name, 16))
      b.addEventListener('click', e => { if (e.isTrusted) fn() })
      return b
    }
    const range = (parent, id, cls, label, min, max, value, fn) => {
      const r = el('input', cls, parent)
      r.type = 'range'; r.id = id; r.min = min; r.max = max; r.value = value; r.title = label; r.setAttribute('aria-label', label)
      r.addEventListener('input', () => fn(Number(r.value)))
      return r
    }
    const swapIcon = (b, name, label) => {
      if (b.dataset.icon === name) return
      b.dataset.icon = name; b.replaceChildren(icon(doc, name, 16)); b.title = label; b.setAttribute('aria-label', label)
    }

    const canvas = el('canvas', '', root)
    const ctx = canvas.getContext('2d', { alpha: false })

    const live = () => !isFinite(video.duration)
    const seekBy = d => { if (!live()) video.currentTime = clamp(video.currentTime + d, 0, video.duration || 0) }
    const togglePlay = () => { if (video.paused) video.play().catch(() => {}); else video.pause() }
    const setVolume = v => { video.volume = clamp(v, 0, 1); video.muted = v <= 0 }
    const setOpacity = v => { op.value = String(v); ipc.send('player:opacity', v / 100) }

    const top = el('div', 'bar top', root)
    const title = el('span', 'title', top)
    title.textContent = document.title || location.hostname
    top.appendChild(icon(doc, 'opacity', 14))
    const op = range(top, 'opacity', 'op', 'Window transparency', 25, 100, 100, setOpacity)
    let pinned = startPinned
    const togglePin = () => { pinned = !pinned; ipc.send('player:pin', pinned); showPin() }
    const pin = button(top, 'pin', 'pin', 'Keep on top of all windows (P)', togglePin)
    const showPin = () => {
      pin.setAttribute('aria-pressed', String(pinned))
      pin.title = pinned ? 'On top of all windows. Click to let other windows cover it (P)' : 'Other windows can cover it. Click to keep it on top (P)'
    }
    showPin()
    button(top, 'to-tab', 'toTab', 'Back to tab', () => ipc.send('player:back'))
    button(top, 'close', 'close', 'Close (Esc)', () => win.close())

    const bottom = el('div', 'bar bottom', root)
    const seek = el('div', 'seek', bottom)
    let scrubbing = false
    const scrub = range(seek, 'scrub', 'scrub', 'Seek', 0, 1000, 0, () => { scrubbing = true })
    scrub.addEventListener('change', () => { scrubbing = false; if (!live()) video.currentTime = Number(scrub.value) / 1000 * video.duration })
    const time = el('span', 'time', seek)
    // Next moves on in the page; previous undoes that, or restarts the video.
    let skipped = 0
    const use = v => { if (v !== video) { video.pause(); video = v; current.video = v; lastT = -1 } video.play().catch(() => {}) }
    const goNext = () => {
      const b = siteButton(video, 'next')
      if (b) { skipped++; b.click(); return }
      const v = neighbour(video, 'next')
      if (v) use(v)
    }
    const goPrev = () => {
      const b = siteButton(video, 'prev')
      if (b) { b.click(); return }
      const v = neighbour(video, 'prev')
      if (v) use(v)
      else if (skipped > 0 && video.currentTime < 5) { skipped--; window.history.back() }
      else if (!live()) { video.currentTime = 0; video.play().catch(() => {}) }
    }
    button(bottom, 'prev', 'prev', 'Previous (B)', goPrev)
    button(bottom, 'back10', 'back10', 'Back 10 seconds (←)', () => seekBy(-10))
    const play = button(bottom, 'play', 'play', 'Play (Space)', togglePlay)
    button(bottom, 'fwd10', 'fwd10', 'Forward 10 seconds (→)', () => seekBy(10))
    const next = button(bottom, 'next', 'next', 'Next (N)', goNext)
    const mute = button(bottom, 'mute', 'volume', 'Mute (M)', () => { video.muted = !video.muted })
    const vol = range(bottom, 'volume', 'vol', 'Volume (↑ ↓)', 0, 100, Math.round(video.volume * 100), v => setVolume(v / 100))
    el('span', 'space', bottom)
    const speed = el('select', '', bottom)
    speed.id = 'speed'; speed.title = 'Playback speed'; speed.setAttribute('aria-label', 'Playback speed')
    for (const s of SPEEDS) { const o = el('option', '', speed); o.value = String(s); o.textContent = `${s}×` }
    speed.addEventListener('change', () => { video.playbackRate = Number(speed.value) })

    // Controls show while the pointer moves and hide after a short rest.
    let hideTimer = 0, lastT = -1
    const wake = () => { root.classList.add('on'); win.clearTimeout(hideTimer); hideTimer = win.setTimeout(() => root.classList.remove('on'), 2200) }
    doc.addEventListener('pointermove', wake)
    doc.addEventListener('mouseleave', () => root.classList.remove('on'))
    canvas.addEventListener('click', e => { if (e.isTrusted) togglePlay() })
    doc.addEventListener('keydown', e => {
      if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey) return
      const onSlider = e.target && e.target.tagName === 'INPUT', onControl = e.target && /^(BUTTON|SELECT)$/.test(e.target.tagName)
      if (e.key === 'Escape') win.close()
      else if (e.key === ' ' && !onControl) togglePlay()
      else if (e.key === 'ArrowLeft' && !onSlider) seekBy(-10)
      else if (e.key === 'ArrowRight' && !onSlider) seekBy(10)
      else if (e.key === 'ArrowUp' && !onSlider && !onControl) setVolume(video.volume + 0.05)
      else if (e.key === 'ArrowDown' && !onSlider && !onControl) setVolume(video.volume - 0.05)
      else if (e.key === 'm' || e.key === 'M') video.muted = !video.muted
      else if (e.key === 'n' || e.key === 'N') { if (!next.disabled) goNext() }
      else if (e.key === 'b' || e.key === 'B') goPrev()
      else if (e.key === 'p' || e.key === 'P') togglePin()
      else return
      e.preventDefault(); wake()
    })

    // One loop, driven by this (visible) window, draws the frame and syncs the controls.
    let lastUi = 0, lastSkip = 0, lostSince = 0
    const tick = now => {
      if (win.closed || !current || current.win !== win) return
      win.requestAnimationFrame(tick)
      if (!video.isConnected) {
        // Sites that switch pages in place may replace the player.
        const next = pickVideo()
        if (next && next.readyState >= 1) { video = next; current.video = next; lostSince = 0 }
        else { lostSince = lostSince || now; if (now - lostSince > 4000) win.close(); return }
      }
      if (video.readyState >= 2 && video.videoWidth) {
        const scale = Math.min(1, (win.innerWidth * win.devicePixelRatio) / video.videoWidth, (win.innerHeight * win.devicePixelRatio) / video.videoHeight)
        const w = Math.max(2, Math.round(video.videoWidth * scale)), h = Math.max(2, Math.round(video.videoHeight * scale))
        const resized = canvas.width !== w || canvas.height !== h
        if (resized) { canvas.width = w; canvas.height = h }
        if (resized || video.currentTime !== lastT) { lastT = video.currentTime; try { ctx.drawImage(video, 0, 0, w, h) } catch (_) {} }
      }
      if (now - lastUi < 200) return
      lastUi = now
      root.classList.toggle('paused', video.paused)
      if (now - lastSkip > 1000) {
        lastSkip = now
        next.disabled = !siteButton(video, 'next') && !neighbour(video, 'next')
        next.title = next.disabled ? 'No next video on this page' : 'Next (N)'
        const name = document.title || location.hostname
        if (title.textContent !== name) { title.textContent = name; doc.title = name }
      }
      swapIcon(play, video.paused ? 'play' : 'pause', video.paused ? 'Play (Space)' : 'Pause (Space)')
      const silent = video.muted || video.volume === 0
      swapIcon(mute, silent ? 'muted' : 'volume', silent ? 'Unmute (M)' : 'Mute (M)')
      if (doc.activeElement !== vol || silent) vol.value = String(silent ? 0 : Math.round(video.volume * 100))
      if (doc.activeElement !== speed) speed.value = String(video.playbackRate)
      scrub.disabled = live()
      if (live()) time.textContent = 'LIVE'
      else {
        const t = scrubbing ? Number(scrub.value) / 1000 * video.duration : video.currentTime
        if (!scrubbing && video.duration) scrub.value = String(Math.round(video.currentTime / video.duration * 1000))
        time.textContent = `${fmt(t)} / ${fmt(video.duration)}`
      }
    }
    win.requestAnimationFrame(tick)
    wake()
  }

  function close() { if (current) { try { current.win.close() } catch (_) {} } }

  /** Returns {ok} | {needNative} | {error}. */
  function open(video) {
    if (current && !current.win.closed) { close(); return { ok: true, action: 'exit' } }
    if (!video) return { error: 'No video found on this page.' }
    if (video.readyState < 1) return { error: 'The video has not loaded yet. Press play first, then try again.' }
    // Protected (DRM) video can't be mirrored; the system pop-up still works.
    if (video.mediaKeys) return { needNative: true }
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9
    const armed = ipc.sendSync('player:arm', { ratio, title: document.title || location.hostname })
    if (!armed) return { needNative: true }
    let win = null
    try { win = window.open('about:blank', armed.name, 'width=480,height=270') } catch (_) {}
    if (!win) return { needNative: true }
    current = { win, video }
    try { buildWindow(win, video, armed.pinned) }
    catch (e) { current = null; try { win.close() } catch (_) {} return { needNative: true, error: String(e) } }
    return { ok: true, action: 'enter' }
  }

  function nativePip(video) {
    try { if (video.disablePictureInPicture) video.disablePictureInPicture = false } catch (_) {}
    return video.requestPictureInPicture().catch(() => {})
  }

  ipc.on('player:closed', () => { current = null })
  ipc.on('player:toggle', (_e, id) => {
    let r
    try { r = open(pickVideo()) } catch (e) { r = { error: String((e && e.message) || e) } }
    ipc.send('player:result', id, r)
  })

  // ── The icon shown on a video ─────────────────────────────────────────────
  let host = null, pill = null, target = null, hideTimer = 0, raf = 0
  function buildPill() {
    host = document.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647'
    const shadow = host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(`
      button{all:unset;position:fixed;display:flex;align-items:center;justify-content:center;width:34px;height:28px;border-radius:8px;cursor:pointer;
        color:#BEDE91;background:rgba(13,16,21,.86);box-shadow:0 0 0 1px rgba(255,255,255,.16),0 3px 12px rgba(0,0,0,.4);
        opacity:0;visibility:hidden;transform:translateX(-50%);transition:opacity .14s,visibility .14s}
      button.on{opacity:1;visibility:visible}
      button:hover{color:#0D1015;background:#BEDE91}
      button:focus-visible{outline:2px solid #BEDE91;outline-offset:2px}`)
    shadow.adoptedStyleSheets = [sheet]
    pill = document.createElement('button')
    pill.type = 'button'
    pill.title = 'Pop out video (Alt+P)'
    pill.setAttribute('aria-label', 'Pop out video')
    pill.appendChild(icon(document, 'popout', 18))
    pill.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation()
      if (!e.isTrusted || !target) return
      const v = target, r = open(v)
      if (r.needNative) nativePip(v)
      hide()
    })
    // Keep the site's own player from reacting to presses on the icon.
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick']) pill.addEventListener(t, e => e.stopPropagation())
    shadow.appendChild(pill)
  }
  function hide() { if (pill) pill.classList.remove('on') }
  function videoAt(x, y) {
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect()
      if (r.width >= MIN_W && r.height >= MIN_H && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && v.readyState >= 1) return { v, r }
    }
    return null
  }
  // Player overlays sit above <video>, so hit-test the pointer against its box.
  document.addEventListener('pointermove', e => {
    if (raf || !e.isTrusted) return
    const x = e.clientX, y = e.clientY
    raf = requestAnimationFrame(() => {
      raf = 0
      const hit = videoAt(x, y)
      if (!hit) { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 250); return }
      if (!host) buildPill()
      if (!host.isConnected) document.documentElement.appendChild(host)
      target = hit.v
      pill.style.left = `${hit.r.left + hit.r.width / 2}px`
      pill.style.top = `${Math.max(8, hit.r.top + 10)}px`
      pill.classList.add('on')
      clearTimeout(hideTimer); hideTimer = setTimeout(hide, 2600)
    })
  }, { passive: true, capture: true })
  window.addEventListener('scroll', hide, { passive: true, capture: true })

  // Media events don't bubble but do pass document in the capture phase, so one
  // listener covers every video without watching the DOM.
  const report = e => {
    const v = e.target
    if (reported || !(v instanceof HTMLVideoElement) || (v.videoWidth < 160 && v.paused)) return
    reported = true
    ipc.send('pip:hasVideo')
  }
  document.addEventListener('loadedmetadata', report, true)
  document.addEventListener('playing', report, true)
  document.addEventListener('enterpictureinpicture', () => ipc.send('pip:opened', document.title || location.hostname), true)
  document.addEventListener('leavepictureinpicture', () => ipc.send('pip:closed'), true)
}

// ── Recording ────────────────────────────────────────────────────────────────
// Saves what the page is already playing, in real time. It makes no requests of
// its own, so the site sees nothing but normal playback.
function setupRecorder(ipc) {
  let active = null // { id, rec }
  const MIMES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']

  function start(id, audioOnly) {
    if (active) return 'Already recording this tab.'
    const v = pickVideo() || document.querySelector('audio')
    if (!v || v.readyState < 2) return 'Press play on the video first, then record.'
    if (v.mediaKeys) return 'This video is copy-protected and cannot be recorded.'
    let stream
    try { stream = v.captureStream() } catch (_) { return 'This site does not allow its video to be recorded.' }
    const audio = stream.getAudioTracks(), video = stream.getVideoTracks()
    const tracks = audioOnly ? audio : [...video, ...audio]
    if (!tracks.length) return audioOnly ? 'No sound found on this page.' : 'Nothing is playing yet. Press play, then record.'
    const mimeType = audioOnly ? 'audio/webm;codecs=opus' : MIMES.find(m => MediaRecorder.isTypeSupported(m))
    const px = (v.videoWidth || 0) * (v.videoHeight || 0)
    const rec = new MediaRecorder(new MediaStream(tracks), {
      mimeType, audioBitsPerSecond: 160_000,
      videoBitsPerSecond: audioOnly ? undefined : clamp(Math.round(px * 4), 1_500_000, 12_000_000),
    })
    let queue = Promise.resolve()
    const stop = () => { if (rec.state !== 'inactive') rec.stop() }
    rec.ondataavailable = e => {
      if (!e.data.size) return
      queue = queue.then(async () => ipc.invoke('recorder:chunk', id, new Uint8Array(await e.data.arrayBuffer()))).catch(stop)
    }
    rec.onstop = () => {
      v.removeEventListener('ended', stop)
      active = null
      queue.finally(() => ipc.invoke('recorder:end', id).catch(() => {}))
    }
    rec.onerror = stop
    v.addEventListener('ended', stop)
    active = { id, rec }
    rec.start(1000)
    return null
  }

  ipc.on('recorder:start', (_e, id, audioOnly) => {
    let error
    try { error = start(id, !!audioOnly) } catch (e) { active = null; error = String((e && e.message) || e) }
    ipc.invoke('recorder:begin', id, error).catch(() => {})
  })
  ipc.on('recorder:stop', (_e, id) => { if (active && active.id === id && active.rec.state !== 'inactive') active.rec.stop() })
}

module.exports = { setupVideoPlayer, setupRecorder }
