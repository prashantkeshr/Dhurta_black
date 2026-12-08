import React, { useEffect, useRef, useState } from 'react'
import type { SensesItem, SensesKind } from '../types'
import type { NtpRotate } from '../hooks/useNtpSettings'

/**
 * Full-bleed New Tab background drawn from senses.dhurta.org.
 * Photos drift slowly; clips play muted, looped and slowed down.
 * New items crossfade in only once they have loaded, so the page never flashes.
 */

const CHUNKS = 50
const ROTATE_MS: Record<Exclude<NtpRotate, 'tab'>, number> = { hour: 3_600_000, day: 86_400_000 }

function seedFor(rotate: NtpRotate): number {
  if (rotate === 'tab') return Math.floor(Math.random() * 1e9)
  return Math.floor(Date.now() / ROTATE_MS[rotate])
}
const mix = (n: number) => (Math.imul(n ^ (n >>> 13), 2654435761) >>> 0)

function prefersReducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

async function fetchItems(kind: SensesKind, tag: string, seed: number): Promise<SensesItem[]> {
  const api = (window as any).dhurta
  if (!api?.sensesList) return []
  if (tag) {
    const r = await api.sensesList({ kind, tag })
    if (r.items.length) return r.items
  }
  // Featured: walk a few chunks from a seeded start until one has usable items.
  for (let i = 0; i < 4; i++) {
    const r = await api.sensesList({ kind, page: (mix(seed) + i * 7) % CHUNKS })
    if (r.items.length) return r.items
  }
  return []
}

interface Layer { item: SensesItem; key: string; ready: boolean }

interface Props {
  kind:    SensesKind
  tag:     string
  rotate:  NtpRotate
  speed:   number
  blur:    number
  /** Bump to skip to the next item. */
  nonce:   number
  paused?: boolean
  onItem?: (item: SensesItem | null) => void
  onError?: (msg: string | null) => void
}

export default function SensesBackdrop({ kind, tag, rotate, speed, blur, nonce, paused, onItem, onError }: Props) {
  const [items, setItems]   = useState<SensesItem[]>([])
  const [layers, setLayers] = useState<Layer[]>([])
  const seedRef = useRef(seedFor(rotate))
  const reduced = prefersReducedMotion()

  // Load the pool whenever the source changes.
  useEffect(() => {
    let alive = true
    seedRef.current = seedFor(rotate)
    fetchItems(kind, tag, seedRef.current)
      .then(list => {
        if (!alive) return
        setItems(list)
        onError?.(list.length ? null : 'No backgrounds available right now')
      })
      .catch(e => { if (alive) { setItems([]); onError?.(String(e?.message ?? e)) } })
    return () => { alive = false }
  }, [kind, tag, rotate]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pick an item from the pool (seeded, then stepped by `nonce`).
  useEffect(() => {
    if (!items.length) { onItem?.(null); return }
    const item = items[(mix(seedRef.current) + nonce) % items.length]
    const key = `${item.id}:${nonce}`
    setLayers(prev => prev.some(l => l.key === key) ? prev : [...prev.filter(l => l.ready).slice(-1), { item, key, ready: false }])
    onItem?.(item)
  }, [items, nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  const markReady = (key: string) => {
    setLayers(prev => prev.map(l => l.key === key ? { ...l, ready: true } : l))
    // Drop the layer underneath once the fade has finished.
    window.setTimeout(() => setLayers(prev => {
      const idx = prev.findIndex(l => l.key === key)
      return idx > 0 ? prev.slice(idx) : prev
    }), 1200)
  }

  const blurStyle: React.CSSProperties = blur > 0
    ? { filter: `blur(${blur}px)`, transform: 'scale(1.06)' }
    : {}

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {layers.map(l => (
        <div
          key={l.key}
          className="absolute inset-0 transition-opacity duration-1000 ease-out"
          style={{ opacity: l.ready ? 1 : 0, ...blurStyle }}
        >
          {l.item.kind === 'video' && !reduced ? (
            <BackdropVideo item={l.item} speed={speed} paused={!!paused} onReady={() => markReady(l.key)} />
          ) : (
            <img
              src={l.item.kind === 'video' ? l.item.thumb : l.item.src}
              alt=""
              draggable={false}
              decoding="async"
              onLoad={() => markReady(l.key)}
              onError={() => markReady(l.key)}
              className="h-full w-full object-cover"
              style={reduced || paused ? undefined : {
                animation: `ntp-drift ${Math.round(48 / Math.max(0.25, speed))}s ease-in-out infinite alternate`,
              }}
            />
          )}
        </div>
      ))}
    </div>
  )
}

function BackdropVideo({ item, speed, paused, onReady }: { item: SensesItem; speed: number; paused: boolean; onReady: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const readyOnce = useRef(false)

  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.defaultPlaybackRate = speed
    v.playbackRate = speed
  }, [speed])

  useEffect(() => {
    const v = ref.current
    if (!v) return
    const sync = () => {
      if (paused || document.hidden) v.pause()
      else v.play().catch(() => {})
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [paused])

  const ready = () => {
    if (readyOnce.current) return
    readyOnce.current = true
    const v = ref.current
    if (v) { v.playbackRate = speed; if (!paused) v.play().catch(() => {}) }
    onReady()
  }

  return (
    <video
      ref={ref}
      src={item.src}
      poster={item.thumb}
      muted
      loop
      playsInline
      autoPlay={!paused}
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      onCanPlay={ready}
      onError={ready}
      className="h-full w-full object-cover"
    />
  )
}
