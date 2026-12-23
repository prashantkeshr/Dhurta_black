import React, { useRef, useState } from 'react'
import { LAND } from '../constants/land'
import { VPN_COUNTRIES } from '../constants/vpnCountries'
import { asPlace, latLon, useCanvas, type Place } from './omniCanvas'

const TOP = 80, BOTTOM = -58, H = 330
const RAD = Math.PI / 180

/** Where the sun is overhead right now. */
function sun(): { lat: number; lon: number } {
  const d = new Date(), start = Date.UTC(d.getUTCFullYear(), 0, 0), day = (d.getTime() - start) / 864e5
  return { lat: -23.44 * Math.cos((2 * Math.PI / 365.24) * (day + 10)), lon: 180 - (d.getUTCHours() + d.getUTCMinutes() / 60) * 15 }
}

interface Props { real?: Partial<Place>; seen?: Partial<Place>; hidden: boolean; picked: string; connected: boolean; onPick: (code: string) => void }

/** The world with day and night. Click a VPN country to choose it. */
export default function OmniWorldMap({ real, seen, hidden, picked, connected, onPick }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const mouse = useRef<{ x: number; y: number } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const a = asPlace(real), b = hidden ? asPlace(seen) : null

  const redraw = useCanvas(ref, H, (c, w, h, p, moving, t) => {
    const X = (lon: number) => ((lon + 180) / 360) * w, Y = (lat: number) => ((TOP - lat) / (TOP - BOTTOM)) * h
    c.strokeStyle = `rgb(${p.main} / .09)`; c.lineWidth = 1; c.beginPath()
    for (let lon = -150; lon < 180; lon += 30) { c.moveTo(X(lon), 0); c.lineTo(X(lon), h) }
    for (let lat = -30; lat < TOP; lat += 30) { c.moveTo(0, Y(lat)); c.lineTo(w, Y(lat)) }
    c.stroke()

    const s = sun(), sinS = Math.sin(s.lat * RAD), cosS = Math.cos(s.lat * RAD)
    const cell = Math.max(1.6, (w / 240) * 0.62), sweep = moving ? ((t / 7000) % 1) * w : -1
    for (const [lat, lon] of LAND) {
      if (lat > TOP || lat < BOTTOM) continue
      const day = Math.sin(lat * RAD) * sinS + Math.cos(lat * RAD) * cosS * Math.cos((lon - s.lon) * RAD) > 0
      const x = X(lon), lag = sweep - x, lit = lag > 0 && lag < 70 ? (1 - lag / 70) * 0.45 : 0
      c.fillStyle = `rgb(${p.main} / ${Math.min(1, (day ? 0.62 : 0.24) + lit)})`
      c.fillRect(x - cell / 2, Y(lat) - cell / 2, cell, cell)
    }
    if (sweep >= 0) { c.fillStyle = `rgb(${p.main} / .35)`; c.fillRect(sweep, 0, 1, h) }

    if (a && b) {
      const ax = X(a.lon), ay = Y(a.lat), bx = X(b.lon), by = Y(b.lat), mx = (ax + bx) / 2, my = Math.min(ay, by) - Math.min(90, Math.abs(ax - bx) / 3)
      c.strokeStyle = `rgb(${p.seen})`; c.lineWidth = 1.8; c.beginPath(); c.moveTo(ax, ay); c.quadraticCurveTo(mx, my, bx, by); c.stroke()
      if (moving) for (let i = 0; i < 3; i++) { const k = ((t / 2200) + i / 3) % 1, u = 1 - k; c.fillStyle = `rgb(${p.seen})`; c.beginPath(); c.arc(u * u * ax + 2 * u * k * mx + k * k * bx, u * u * ay + 2 * u * k * my + k * k * by, 3, 0, 7); c.fill() }
    }
    const pin = (q: Place, color: string) => {
      const x = X(q.lon), y = Y(q.lat), k = moving ? (t / 1600) % 1 : 0.4
      c.strokeStyle = `rgb(${color} / ${1 - k})`; c.lineWidth = 1.6; c.beginPath(); c.arc(x, y, 5 + k * 18, 0, 7); c.stroke()
      c.fillStyle = `rgb(${color})`; c.beginPath(); c.arc(x, y, 4.5, 0, 7); c.fill()
    }
    if (a) pin(a, p.real)
    if (b) pin(b, p.seen)

    if (mouse.current) {
      const { x, y } = mouse.current, lat = TOP - (y / h) * (TOP - BOTTOM), lon = (x / w) * 360 - 180
      c.strokeStyle = `rgb(${p.main} / .5)`; c.lineWidth = 1; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.moveTo(0, y); c.lineTo(w, y); c.stroke()
      c.font = '11px "JetBrains Mono Variable", Consolas, monospace'
      const txt = latLon(lat, lon), tw = c.measureText(txt).width, tx = x + tw + 22 > w ? x - tw - 16 : x + 8, ty = y < 26 ? y + 22 : y - 8
      c.fillStyle = `rgb(${p.surface} / .92)`; c.fillRect(tx - 4, ty - 12, tw + 8, 17); c.fillStyle = `rgb(${p.text})`; c.fillText(txt, tx, ty)
    }
  })

  const label = VPN_COUNTRIES.find(v => v.code === over)?.name
  return (
    <div data-map>
      <div className="relative" onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); mouse.current = { x: e.clientX - r.left, y: e.clientY - r.top }; redraw.current() }} onPointerLeave={() => { mouse.current = null; redraw.current() }}>
        <canvas ref={ref} className="block w-full cursor-crosshair" role="img" aria-label={`World map. ${a ? `You are near ${latLon(a.lat, a.lon)}.` : ''} ${b ? `Sites see you near ${latLon(b.lat, b.lon)}.` : ''}`} />
        {VPN_COUNTRIES.map(v => (
          <button key={v.code} type="button" aria-label={`Choose ${v.name} for the VPN`} aria-pressed={picked === v.code} disabled={connected}
            onClick={() => onPick(v.code)} onPointerEnter={() => setOver(v.code)} onPointerLeave={() => setOver(null)} onFocus={() => setOver(v.code)} onBlur={() => setOver(null)}
            className={`omni-node ${picked === v.code ? 'omni-node-on' : ''}`} style={{ left: `${((v.lon + 180) / 360) * 100}%`, top: `${((TOP - v.lat) / (TOP - BOTTOM)) * 100}%` }}>
            {v.code}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-text-dim">
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-danger" />You</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-success" />{b ? 'Where sites see you' : 'Where sites see you (same place now)'}</span>
        <span>Brighter land is in daylight</span>
        <span className="ml-auto text-text">{label ? (connected ? `${label}. Disconnect the VPN to change country` : `Route the VPN through ${label}`) : ''}</span>
      </div>
    </div>
  )
}
