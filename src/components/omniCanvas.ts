import { useEffect, useRef, type RefObject } from 'react'

export interface Place { lat: number; lon: number; label?: string }
export const asPlace = (p?: { lat?: number; lon?: number; label?: string }): Place | null =>
  p && typeof p.lat === 'number' && typeof p.lon === 'number' ? { lat: p.lat, lon: p.lon, label: p.label } : null

export interface Palette { main: string; text: string; dim: string; real: string; seen: string; surface: string; exit: string }

/** The page's own colours, as "r g b", so canvases follow the theme and highlight. */
function palette(el: Element): Palette {
  const s = getComputedStyle(el), v = (n: string) => s.getPropertyValue(n).trim()
  return { main: v('--omni'), text: v('--color-text'), dim: v('--color-text-dim'), real: v('--color-danger'), seen: v('--color-success'), surface: v('--color-surface2'), exit: v('--color-neon') }
}

/**
 * Draws a canvas every frame while it is on screen. With animations off, or when
 * the system asks for less motion, it only draws when something changed.
 */
export function useCanvas(ref: RefObject<HTMLCanvasElement>, height: number | 'square', draw: (c: CanvasRenderingContext2D, w: number, h: number, p: Palette, moving: boolean, t: number) => void) {
  const fn = useRef(draw)
  fn.current = draw
  const redraw = useRef(() => {})
  useEffect(() => {
    const cv = ref.current, ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    let raf = 0, seen = true, w = 0, h = 0, colors = palette(cv), tick = 0
    const root = cv.closest('.omni-root')
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    const moving = () => !calm.matches && root?.getAttribute('data-motion') !== 'off'
    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = cv.clientWidth; h = height === 'square' ? w : height
      cv.style.height = `${h}px`; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const paint = (t: number) => {
      raf = 0
      if (tick++ % 30 === 0) colors = palette(cv)
      if (w > 0) { ctx.clearRect(0, 0, w, h); fn.current(ctx, w, h, colors, moving(), t) }
      if (seen && moving()) raf = requestAnimationFrame(paint)
    }
    const kick = () => { tick = 0; if (!raf) raf = requestAnimationFrame(paint) }
    redraw.current = kick
    const ro = new ResizeObserver(() => { size(); kick() }), io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) kick() })
    const mo = new MutationObserver(kick)
    size(); ro.observe(cv.parentElement ?? cv); io.observe(cv); if (root) mo.observe(root, { attributes: true, attributeFilter: ['style', 'data-motion', 'data-omni-theme'] })
    kick()
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); mo.disconnect() }
  }, [ref, height])
  useEffect(() => { redraw.current() })
  return redraw
}

export const latLon = (lat: number, lon: number) => `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`
