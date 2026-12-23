import React, { useEffect, useRef, useState } from 'react'
import { LAND } from '../constants/land'
import { asPlace, latLon, useCanvas, type Place } from './omniCanvas'

const RAD = Math.PI / 180
type V3 = [number, number, number]
const vec = (lat: number, lon: number): V3 => [Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)]
const DOTS = LAND.filter(([lat], i) => i % (Math.abs(lat) > 60 ? 3 : 1) === 0).map(([lat, lon]) => vec(lat, lon))
const GRID = [
  ...[-60, -30, 0, 30, 60].map(lat => Array.from({ length: 61 }, (_, i) => vec(lat, i * 6))),
  ...Array.from({ length: 12 }, (_, k) => Array.from({ length: 31 }, (_, i) => vec(-90 + i * 6, k * 30))),
]

interface Props { real?: Partial<Place>; seen?: Partial<Place>; hidden: boolean }

/** A globe to turn by hand. Red is where you are, green is where sites think you are. */
export default function OmniGlobe({ real, seen, hidden }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const st = useRef({ lon: 60, lat: 18, vx: 0, zoom: 1, drag: false, x: 0, y: 0, fly: null as null | { lon: number; lat: number }, touched: 0 })
  const [at, setAt] = useState('')
  const a = asPlace(real), b = hidden ? asPlace(seen) : null
  const target = b ?? a

  // Turn to the place that matters when it becomes known or changes.
  useEffect(() => { if (target) st.current.fly = { lon: target.lon, lat: Math.max(-50, Math.min(50, target.lat)) } }, [target?.lat, target?.lon])

  const redraw = useCanvas(ref, 'square', (c, w, h, p, moving, t) => {
    const s = st.current, R = w * 0.4 * s.zoom, cx = w / 2, cy = h / 2
    if (s.fly) {
      const d = ((s.fly.lon - s.lon + 540) % 360) - 180, e = s.fly.lat - s.lat
      if (!moving) { s.lon += d; s.lat += e; s.fly = null } else { s.lon += d * 0.05; s.lat += e * 0.05; if (Math.abs(d) + Math.abs(e) < 0.4) { s.fly = null; s.touched = t } }
    } else if (moving && !s.drag) {
      s.lon += s.vx; s.vx *= 0.95
      if (t - s.touched > 6000) s.lon += 0.06
    }
    const sl = Math.sin(-s.lon * RAD), cl = Math.cos(-s.lon * RAD), sp = Math.sin(s.lat * RAD), cp = Math.cos(s.lat * RAD)
    const pr = ([x, y, z]: V3): V3 => { const x1 = x * cl + z * sl, z1 = -x * sl + z * cl; return [cx + x1 * R, cy - (y * cp - z1 * sp) * R, y * sp + z1 * cp] }

    const glow = c.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.25)
    glow.addColorStop(0, `rgb(${p.main} / .22)`); glow.addColorStop(1, `rgb(${p.main} / 0)`)
    c.fillStyle = glow; c.beginPath(); c.arc(cx, cy, R * 1.25, 0, 7); c.fill()
    c.fillStyle = `rgb(${p.surface} / .75)`; c.strokeStyle = `rgb(${p.main} / .55)`; c.lineWidth = 1
    c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fill(); c.stroke()

    c.strokeStyle = `rgb(${p.main} / .13)`
    for (const line of GRID) {
      c.beginPath(); let on = false
      for (const v of line) { const [x, y, z] = pr(v); if (z > 0) { if (on) c.lineTo(x, y); else c.moveTo(x, y); on = true } else on = false }
      c.stroke()
    }
    const dot = Math.max(1.3, R / 105)
    for (let band = 0; band < 3; band++) {
      c.fillStyle = `rgb(${p.main} / ${[0.35, 0.65, 0.95][band]})`
      for (const v of DOTS) { const [x, y, z] = pr(v); if (z > 0.02 && Math.min(2, Math.floor(z * 3)) === band) c.fillRect(x - dot / 2, y - dot / 2, dot, dot) }
    }

    if (a && b) { // the way your traffic goes
      const A = vec(a.lat, a.lon), B = vec(b.lat, b.lon), ang = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]))) || 1e-6
      const on = (k: number) => { const m = Math.sin((1 - k) * ang) / Math.sin(ang), n = Math.sin(k * ang) / Math.sin(ang), up = 1 + Math.sin(k * Math.PI) * Math.min(0.35, ang / 5); return pr([0, 1, 2].map(i => (A[i] * m + B[i] * n) * up) as V3) }
      c.strokeStyle = `rgb(${p.seen} / .9)`; c.lineWidth = 1.6; c.beginPath(); let pen = false
      for (let i = 0; i <= 48; i++) { const [x, y, z] = on(i / 48); if (z > -0.1) { if (pen) c.lineTo(x, y); else c.moveTo(x, y); pen = true } else pen = false }
      c.stroke()
      if (moving) for (let i = 0; i < 3; i++) { const [x, y, z] = on(((t / 2200) + i / 3) % 1); if (z > -0.1) { c.fillStyle = `rgb(${p.seen})`; c.beginPath(); c.arc(x, y, 2.6, 0, 7); c.fill() } }
    }
    const pin = (q: Place, color: string, name: string) => {
      const [x, y, z] = pr(vec(q.lat, q.lon))
      if (z < 0) return
      const k = moving ? (t / 1600) % 1 : 0.4
      c.strokeStyle = `rgb(${color} / ${1 - k})`; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, 5 + k * 15, 0, 7); c.stroke()
      c.fillStyle = `rgb(${color})`; c.beginPath(); c.arc(x, y, 4.5, 0, 7); c.fill()
      c.font = '600 11px "JetBrains Mono Variable", Consolas, monospace'
      const tw = c.measureText(name).width; c.fillStyle = `rgb(${p.surface} / .9)`; c.fillRect(x + 11, y - 20, tw + 10, 17); c.fillStyle = `rgb(${p.text})`; c.fillText(name, x + 16, y - 8)
    }
    if (a) pin(a, p.real, `YOU ${a.label ?? ''}`.trim())
    if (b) pin(b, p.seen, `SEEN AS ${b.label ?? ''}`.trim())
  })

  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const s = st.current
    const down = (e: PointerEvent) => { s.drag = true; s.fly = null; s.vx = 0; s.x = e.clientX; s.y = e.clientY; cv.setPointerCapture(e.pointerId) }
    const move = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect(), R = r.width * 0.4 * s.zoom
      if (s.drag) {
        s.vx = -(e.clientX - s.x) * 57 / R; s.lon += s.vx; s.lat = Math.max(-85, Math.min(85, s.lat + (e.clientY - s.y) * 57 / R)); s.x = e.clientX; s.y = e.clientY; s.touched = performance.now(); redraw.current()
      }
      // the point of the globe under the pointer
      const X = (e.clientX - r.left - r.width / 2) / R, Y = -(e.clientY - r.top - r.height / 2) / R, q = 1 - X * X - Y * Y
      if (q <= 0) { setAt(''); return }
      const Z = Math.sqrt(q), f = s.lat * RAD, y = Y * Math.cos(f) + Z * Math.sin(f), z = Z * Math.cos(f) - Y * Math.sin(f)
      setAt(latLon(Math.asin(y) / RAD, ((Math.atan2(X, z) / RAD + s.lon + 540) % 360 + 360) % 360 - 180))
    }
    const up = () => { s.drag = false; s.touched = performance.now() }
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.shiftKey) return; e.preventDefault(); e.stopPropagation(); zoom(e.deltaY < 0 ? 1.1 : 0.9) }
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('wheel', wheel, { passive: false })
    return () => { cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); cv.removeEventListener('wheel', wheel) }
  }, [])

  const zoom = (k: number) => { const s = st.current; s.zoom = Math.max(0.8, Math.min(2.6, s.zoom * k)); redraw.current() }
  const home = () => { const s = st.current; s.zoom = 1; if (target) s.fly = { lon: target.lon, lat: Math.max(-50, Math.min(50, target.lat)) }; redraw.current() }
  const key = (e: React.KeyboardEvent) => {
    const s = st.current, d = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key]
    if (d) { s.fly = null; s.touched = performance.now(); s.lon += d[0]; s.lat = Math.max(-85, Math.min(85, s.lat + d[1])); redraw.current() } else if (e.key === '+' || e.key === '=') zoom(1.15); else if (e.key === '-') zoom(0.87); else return
    e.preventDefault()
  }
  return (
    <div className="relative mx-auto w-full max-w-[420px] overflow-hidden" data-globe>
      <canvas ref={ref} tabIndex={0} role="img" onKeyDown={key} onDoubleClick={home} onPointerLeave={() => setAt('')} className="block w-full cursor-grab touch-none rounded-lg active:cursor-grabbing"
        aria-label={`Globe. ${a ? `You are near ${latLon(a.lat, a.lon)}.` : ''} ${b ? `Sites see you near ${latLon(b.lat, b.lon)}.` : ''} Arrow keys turn it.`} />
      <div className="absolute bottom-1 right-1 flex gap-1">
        <button type="button" className="omni-tool" aria-label="Zoom in" onClick={() => zoom(1.2)}>+</button>
        <button type="button" className="omni-tool" aria-label="Zoom out" onClick={() => zoom(0.83)}>−</button>
        <button type="button" className="omni-tool" aria-label="Back to your location" title="Back to your location" onClick={home}>⌖</button>
      </div>
      <p className="pointer-events-none absolute bottom-2 left-1 font-mono text-[11px] tabular-nums text-text-dim">{at || 'Drag to turn'}</p>
    </div>
  )
}
