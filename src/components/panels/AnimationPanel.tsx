import React, { useEffect, useRef, useState } from 'react'
import { Panel, PanelHeader, PanelBody, IconBtn, EmptyState } from './PanelKit'
import Icon from '../ui/Icon'

interface AnimEntry {
  name: string
  duration: number
  delay: number
  easing: string
  iterations: string
  direction: string
  state: string
  selector: string
  rate: number
}

const api = () => (window as any).dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

const SCAN_SCRIPT = `
(function() {
  return document.getAnimations().map(function (a) {
    var el = a.effect && a.effect.target
    var t = (a.effect && a.effect.getComputedTiming) ? a.effect.getComputedTiming() : {}
    var cls = el && typeof el.className === 'string' ? el.className.trim().split(/\\s+/)[0] : ''
    return {
      name: a.animationName || a.transitionProperty || a.id || 'animation',
      duration: typeof t.duration === 'number' ? t.duration : 0,
      delay: t.delay || 0,
      easing: t.easing || 'linear',
      iterations: t.iterations === Infinity ? 'infinite' : String(t.iterations == null ? 1 : t.iterations),
      direction: t.direction || 'normal',
      state: a.playState,
      selector: el ? (el.id ? '#' + el.id : el.tagName.toLowerCase() + (cls ? '.' + cls : '')) : '?',
      rate: a.playbackRate,
    }
  })
})()
`

const RATES = [1, 0.5, 0.25]
const BAR_TONES = ['bg-secondary-tint', 'bg-accent', 'bg-purple/30']

/** Keyword / cubic-bezier() easing → control points; null for steps() or unknown. */
function bezierOf(easing: string): [number, number, number, number] | null {
  const named: Record<string, [number, number, number, number]> = {
    linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1],
    'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1],
  }
  if (named[easing]) return named[easing]
  const m = easing.match(/cubic-bezier\(([^)]+)\)/)
  if (!m) return null
  const n = m[1].split(',').map(Number)
  return n.length === 4 && n.every(Number.isFinite) ? [n[0], n[1], n[2], n[3]] : null
}

/** Figma "Animation Inspector" (2:799): element filter, timeline, controls, details, easing curve. */
export default function AnimationPanel({ activeTabId }: { activeTabId: number | null }) {
  const [anims, setAnims] = useState<AnimEntry[]>([])
  const [scanning, setScanning] = useState(false)
  const [selected, setSelected] = useState(0)
  const [rate, setRate] = useState(1)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  async function scan() {
    if (!activeTabId || !isElectron) return
    setScanning(true)
    try {
      const res = await api().executeInTab(activeTabId, SCAN_SCRIPT)
      if (Array.isArray(res.result)) setAnims(res.result as AnimEntry[])
    } catch { /* tab may be navigating */ }
    setScanning(false)
  }

  const runInTab = async (js: string) => {
    if (!activeTabId || !isElectron) return
    try { await api().executeInTab(activeTabId, js) } catch { /* ignore */ }
    scan()
  }

  const anyRunning = anims.some(a => a.state === 'running')
  const togglePlay = () => runInTab(`document.getAnimations().forEach(a => a.${anyRunning ? 'pause' : 'play'}())`)
  const replay = () => runInTab(`document.getAnimations().forEach(a => { a.currentTime = 0; a.play() })`)
  const cycleRate = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length]
    setRate(next)
    runInTab(`document.getAnimations().forEach(a => { a.playbackRate = ${next} })`)
  }

  useEffect(() => {
    setAnims([]); setSelected(0)
    scan()
    intervalRef.current = setInterval(scan, 2000)
    return () => { if (intervalRef.current) clearInterval(intervalRef.current) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId])

  const current = anims[Math.min(selected, anims.length - 1)]
  const total = Math.max(1, ...anims.map(a => a.delay + (Number.isFinite(a.duration) ? a.duration : 0)))
  const bars = anims.slice(0, 6)
  const curve = current ? bezierOf(current.easing) : null

  return (
    <Panel>
      <PanelHeader
        title="Animation Inspector"
        icon={<Icon src="sidebar/animation" size={18} />}
        actions={<IconBtn label={scanning ? 'Scanning…' : 'Rescan animations'} onClick={scan}>↺</IconBtn>}
      />

      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <span className="text-[12px] text-muted">Element:</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-text">{current?.selector ?? '—'}</span>
        <span className="font-mono text-[11px] text-muted">{anims.length} found</span>
      </div>

      <PanelBody className="flex flex-col">
        {!current ? (
          <EmptyState
            title={scanning ? 'Scanning…' : 'No animations on this page'}
            hint="CSS animations, transitions and Web Animations running in the active tab show up here."
          />
        ) : (
          <>
            <div className="flex h-9 shrink-0 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] text-text">Timeline</span>
              <span className="font-mono text-[11px] text-muted">{Math.round(total)} ms</span>
            </div>

            {/* Property bars */}
            <div className="flex h-[160px] shrink-0 flex-col gap-2 overflow-hidden bg-obsidian p-3">
              <div className="flex justify-between font-mono text-[10px] leading-4 text-muted">
                {[0, 0.25, 0.5, 0.75, 1].map(f => <span key={f}>{Math.round(total * f)}</span>)}
              </div>
              {bars.map((a, i) => {
                const dur = Number.isFinite(a.duration) ? a.duration : total
                const isSel = anims.indexOf(a) === selected
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelected(i)}
                    title={`${a.name} on ${a.selector}`}
                    className="relative flex h-[14px] w-full items-center"
                  >
                    <span
                      className={`absolute h-[10px] rounded-sm ${BAR_TONES[i % BAR_TONES.length]} ${isSel ? 'ring-1 ring-accent' : ''}`}
                      style={{ left: `${(a.delay / total) * 100}%`, width: `${Math.max(3, (dur / total) * 100)}%` }}
                    />
                  </button>
                )
              })}
            </div>

            {/* Controls */}
            <div className="flex h-11 shrink-0 items-center gap-3 px-3">
              <button type="button" onClick={togglePlay} className="flex items-center gap-1.5 text-[12px] text-text hover:text-accent">
                <span aria-hidden>{anyRunning ? '❚❚' : '▷'}</span>{anyRunning ? 'Pause' : 'Play'}
              </button>
              <IconBtn label="Replay from start" onClick={replay}>↺</IconBtn>
              <span className="flex-1" />
              <button type="button" onClick={cycleRate} title="Playback speed" className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-secondary hover:text-text">{rate}×</button>
            </div>

            {/* Animation list (when several) */}
            {anims.length > 1 && (
              <div className="flex shrink-0 flex-wrap gap-1.5 px-3 pb-2">
                {anims.slice(0, 12).map((a, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelected(i)}
                    className={`max-w-[140px] truncate rounded px-1.5 py-0.5 font-mono text-[10px] ${i === selected ? 'bg-secondary-tint text-secondary' : 'bg-surface-3 text-muted hover:text-text'}`}
                  >{a.name}</button>
                ))}
              </div>
            )}

            <div className="h-px shrink-0 bg-border" />
            {([
              ['Animation', current.name],
              ['Duration', Number.isFinite(current.duration) ? `${Math.round(current.duration)}ms` : 'auto'],
              ['Delay', `${Math.round(current.delay)}ms`],
              ['Iterations', current.iterations],
              ['Direction', current.direction],
              ['State', current.state],
              ['Timing function', current.easing],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className="flex h-9 shrink-0 items-center gap-2 px-3">
                <span className="min-w-0 flex-1 text-[12px] text-text">{k}</span>
                <span className={`max-w-[60%] truncate font-mono text-[11px] ${k === 'State' && v === 'running' ? 'text-success' : k === 'State' && v === 'paused' ? 'text-warning' : 'text-muted'}`} title={v}>{v}</span>
              </div>
            ))}

            {/* Easing curve */}
            <div className="flex h-[150px] shrink-0 flex-col gap-2 bg-obsidian p-3">
              {curve ? (
                <svg viewBox="-0.05 -0.35 1.1 1.7" preserveAspectRatio="none" className="min-h-0 w-full flex-1" aria-label={`Easing curve ${current.easing}`} role="img">
                  <line x1="0" y1="1" x2="1" y2="0" className="stroke-border" strokeWidth="0.01" strokeDasharray="0.03 0.03" />
                  <path d={`M0 1 C${curve[0]} ${1 - curve[1]} ${curve[2]} ${1 - curve[3]} 1 0`} fill="none" className="stroke-secondary" strokeWidth="0.025" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2 }} />
                  <line x1="0" y1="1" x2={curve[0]} y2={1 - curve[1]} className="stroke-muted" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                  <line x1="1" y1="0" x2={curve[2]} y2={1 - curve[3]} className="stroke-muted" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                </svg>
              ) : (
                <p className="flex-1 pt-8 text-center text-[11px] text-muted">{current.easing} has no bezier curve</p>
              )}
              <span className="font-mono text-[10px] text-secondary">{curve ? `cubic-bezier(${curve.join(', ')})` : current.easing}</span>
            </div>
          </>
        )}
      </PanelBody>
    </Panel>
  )
}
