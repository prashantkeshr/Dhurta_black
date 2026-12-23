import React, { useEffect, useState } from 'react'

export type SectionId = 'privacy' | 'web' | 'blocked' | 'activity' | 'kept' | 'usage' | 'location' | 'modes' | 'tunnels' | 'traffic' | 'fingerprint' | 'layers'
export const SECTION_LABELS: Record<SectionId, string> = {
  privacy: 'Privacy controls', location: 'Where you appear', web: 'Connection web', usage: 'Data usage', blocked: 'What was blocked', activity: 'Your activity, 90 days',
  modes: 'Browsing level', tunnels: 'VPN and Tor', traffic: 'Live traffic', kept: 'What is kept on this computer', fingerprint: 'Fingerprint check', layers: 'Protection layers',
}
const IDS = Object.keys(SECTION_LABELS) as SectionId[]

/** Highlight colours: [dark theme, light theme], as RGB triplets like the app's tokens. */
export const OMNI_COLORS: Record<string, { name: string; rgb: [string, string] }> = {
  matrix: { name: 'Terminal green', rgb: ['74 235 145', '12 112 60'] },
  gold:   { name: 'Emblem gold', rgb: ['224 176 80', '138 96 14'] },
  lichen: { name: 'Lichen',      rgb: ['190 222 145', '84 116 40'] },
  teal:   { name: 'Teal',        rgb: ['133 200 189', '32 112 100'] },
  violet: { name: 'Violet',      rgb: ['192 170 240', '104 76 186'] },
  rose:   { name: 'Rose',        rgb: ['243 158 172', '184 48 80'] },
}

export interface OmniLayout { order: SectionId[]; hidden: SectionId[]; color: string; motion: boolean; hacker: boolean }
const DEFAULT: OmniLayout = { order: IDS, hidden: [], color: 'matrix', motion: true, hacker: true }
const KEY = 'omniLayout'

function parse(raw: string | null | undefined): OmniLayout {
  try {
    const v = JSON.parse(raw ?? '') as Partial<OmniLayout>
    const known = (a: unknown) => (Array.isArray(a) ? [...new Set(a)].filter((x): x is SectionId => IDS.includes(x as SectionId)) : [])
    const order = known(v.order)
    // Sections added since the layout was saved go next to their usual neighbour.
    IDS.forEach((id, i) => { if (!order.includes(id)) order.splice(i ? order.indexOf(IDS[i - 1]) + 1 : 0, 0, id) })
    return {
      order, hidden: known(v.hidden),
      color: v.color && OMNI_COLORS[v.color] ? v.color : DEFAULT.color, motion: v.motion !== false, hacker: v.hacker !== false,
    }
  } catch { return DEFAULT }
}

export function useOmniLayout(): [OmniLayout, (next: OmniLayout) => void] {
  const [layout, setLayout] = useState(DEFAULT)
  useEffect(() => { window.dhurta?.getSetting(KEY).then(raw => setLayout(parse(raw))).catch(() => {}) }, [])
  return [layout, next => { setLayout(next); window.dhurta?.setSetting(KEY, JSON.stringify(next)) }]
}

export default function OmniCustomize({ layout, theme, onChange, onClose }: { layout: OmniLayout; theme: 'dark' | 'light'; onChange: (l: OmniLayout) => void; onClose: () => void }) {
  const move = (i: number, by: number) => {
    const order = [...layout.order], [x] = order.splice(i, 1)
    order.splice(i + by, 0, x)
    onChange({ ...layout, order })
  }
  const arrow = 'flex h-7 w-7 items-center justify-center rounded-md text-text-dim transition-colors hover:bg-surface-3 hover:text-text disabled:opacity-30'
  return (
    <section aria-label="Customize Omni" className="omni-panel omni-in mt-5 grid gap-6 p-5 md:grid-cols-[1.3fr_1fr]">
      <div>
        <h2 className="omni-h">Sections</h2>
        <ul className="mt-2">
          {layout.order.map((id, i) => (
            <li key={id} className="flex items-center gap-1 border-b border-border/60 py-1 last:border-0">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-[13px] text-text">
                <input type="checkbox" className="h-4 w-4" style={{ accentColor: 'rgb(var(--omni))' }} checked={!layout.hidden.includes(id)}
                  onChange={e => onChange({ ...layout, hidden: e.target.checked ? layout.hidden.filter(h => h !== id) : [...layout.hidden, id] })} />
                {SECTION_LABELS[id]}
              </label>
              <button type="button" className={arrow} disabled={i === 0} aria-label={`Move ${SECTION_LABELS[id]} up`} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className={arrow} disabled={i === layout.order.length - 1} aria-label={`Move ${SECTION_LABELS[id]} down`} onClick={() => move(i, 1)}>↓</button>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-5">
        <div>
          <h2 className="omni-h">Highlight colour</h2>
          <div role="radiogroup" aria-label="Highlight colour" className="mt-2.5 flex flex-wrap gap-2">
            {Object.entries(OMNI_COLORS).map(([id, c]) => (
              <button key={id} type="button" role="radio" aria-checked={layout.color === id} title={c.name} aria-label={c.name} onClick={() => onChange({ ...layout, color: id })}
                className={`h-9 w-9 rounded-full border-2 transition-transform hover:scale-105 ${layout.color === id ? 'border-text' : 'border-transparent'}`}
                style={{ background: `rgb(${c.rgb[theme === 'light' ? 1 : 0]})`, backgroundClip: 'content-box', padding: 3 }} />
            ))}
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-text">
          <input type="checkbox" className="h-4 w-4" style={{ accentColor: 'rgb(var(--omni))' }} checked={layout.motion} onChange={e => onChange({ ...layout, motion: e.target.checked })} />
          Animations
        </label>
        <label className="-mt-2 flex cursor-pointer items-center gap-2.5 text-[13px] text-text">
          <input type="checkbox" className="h-4 w-4" style={{ accentColor: 'rgb(var(--omni))' }} checked={layout.hacker} onChange={e => onChange({ ...layout, hacker: e.target.checked })} />
          Hacker style
        </label>
        <div className="mt-auto flex gap-2">
          <button type="button" className="omni-btn omni-btn-main" onClick={onClose}>Done</button>
          <button type="button" className="omni-btn" onClick={() => onChange(DEFAULT)}>Restore defaults</button>
        </div>
      </div>
    </section>
  )
}
