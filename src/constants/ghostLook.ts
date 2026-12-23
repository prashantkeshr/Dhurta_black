import type { CSSProperties } from 'react'

/** Everything a person can change about the Ghost home. Colours are #rrggbb, amounts 0 to 100. */
export interface GhostLook {
  bg: string; glow: string; side: string; digits: string; main: string
  glowAmount: number; sideAmount: number; digitsAmount: number; speed: number
  area: 'map' | 'page' | 'off'
}
type Colours = Pick<GhostLook, 'bg' | 'glow' | 'side' | 'digits' | 'main'>

export const GHOST_THEMES: { name: string; colours: Colours }[] = [
  { name: 'Red', colours: { bg: '#090507', glow: '#ff1f4b', side: '#00e8d6', digits: '#ff4864', main: '#ff3854' } },
  { name: 'Matrix', colours: { bg: '#040806', glow: '#12d66a', side: '#00e8d6', digits: '#35e07f', main: '#3ddc84' } },
  { name: 'Ocean', colours: { bg: '#04080d', glow: '#1f8bff', side: '#00e8d6', digits: '#4aa3ff', main: '#4db5ff' } },
  { name: 'Violet', colours: { bg: '#080510', glow: '#8a3dff', side: '#ff3d9a', digits: '#a878ff', main: '#a57bff' } },
  { name: 'Amber', colours: { bg: '#0a0704', glow: '#ff8a1f', side: '#ff3854', digits: '#ffab4a', main: '#ffb347' } },
  { name: 'Slate', colours: { bg: '#090d11', glow: '#d62848', side: '#00e8d6', digits: '#ff4864', main: '#68dbba' } },
]
export const DEFAULT_LOOK: GhostLook = { ...GHOST_THEMES[0].colours, glowAmount: 50, sideAmount: 35, digitsAmount: 20, speed: 85, area: 'map' }

/** Reads the saved look; anything missing or damaged falls back to the default. */
export function readLook(saved: string | null | undefined): GhostLook {
  let v: Record<string, unknown> = {}
  try { v = JSON.parse(saved || '{}') ?? {} } catch { /* keep the default */ }
  const out = { ...DEFAULT_LOOK }
  for (const k of ['bg', 'glow', 'side', 'digits', 'main'] as const) { const c = v[k]; if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) out[k] = c.toLowerCase() }
  for (const k of ['glowAmount', 'sideAmount', 'digitsAmount', 'speed'] as const) { const n = v[k]; if (typeof n === 'number' && n >= 0 && n <= 100) out[k] = n }
  if (v.area === 'map' || v.area === 'page' || v.area === 'off') out.area = v.area
  return out
}

type Rgb = [number, number, number]
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const mix = (a: Rgb, b: Rgb, t: number) => a.map((x, i) => Math.round(x + (b[i] - x) * t)) as Rgb
const light = (c: Rgb) => { const [r, g, b] = c.map(x => { const s = x / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b > .18 }
/** Black or white, whichever can be read on this colour. */
export const inkOn = (hex: string) => light(rgb(hex)) ? '#0b0e14' : '#ffffff'

/** The page's colour tokens. The default red ones live in index.css; other colours are worked out from the chosen two. */
export function lookStyle(l: GhostLook): CSSProperties {
  const t = (c: Rgb) => c.join(' ')
  const css: Record<string, string> = {
    '--glow-c': t(rgb(l.glow)), '--side-c': t(rgb(l.side)),
    // 50% is the strength the page was designed with.
    '--glow-a': String(l.glowAmount * .0044), '--side-a': String(l.sideAmount * .0048),
  }
  if (l.bg !== DEFAULT_LOOK.bg || l.main !== DEFAULT_LOOK.main) {
    const bg = rgb(l.bg), main = rgb(l.main), day = light(bg), text = mix(day ? [12, 14, 18] : [255, 255, 255], main, .07)
    Object.assign(css, {
      '--color-obsidian': t(bg), '--color-surface': t(mix(bg, main, .036)), '--color-surface2': t(mix(bg, main, .08)), '--color-surface3': t(mix(bg, main, .15)), '--color-border': t(mix(bg, main, .3)),
      '--color-text': t(text), '--color-text-dim': t(mix(text, bg, .2)), '--color-muted': t(mix(text, bg, .3)),
      '--color-neon': t(main), '--omni': t(main), colorScheme: day ? 'light' : 'dark',
      ...(day ? { '--color-success': '20 110 70', '--color-danger': '176 24 48', '--color-warning': '140 84 0' } : {}),
    })
  }
  return css as CSSProperties
}
