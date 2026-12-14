import { useCallback, useEffect, useState } from 'react'

/**
 * New Tab page preferences, shared by the page itself and Settings → New Tab.
 * Every value is stored as a string setting and broadcast through
 * `dhurta:settingChanged` so an open New Tab page updates immediately.
 */

export type NtpBackground = 'senses-image' | 'senses-video' | 'theme' | 'custom'
export type NtpRotate     = 'tab' | 'hour' | 'day'

export interface NtpSettings {
  background:    NtpBackground
  tag:           string
  speed:         number
  dim:           number
  blur:          number
  rotate:        NtpRotate
  clock24:       boolean
  seconds:       boolean
  shortcuts:     'pinned' | 'frequent'
  shortcutCount: number
  shortcutStyle: 'icon' | 'tile'
}

export const NTP_DEFAULTS: NtpSettings = {
  background:    'senses-image',
  tag:           '',
  speed:         0.5,
  dim:           30,
  blur:          0,
  rotate:        'tab',
  clock24:       true,
  seconds:       false,
  shortcuts:     'pinned',
  shortcutCount: 8,
  shortcutStyle: 'icon',
}

export const NTP_KEYS: { [K in keyof NtpSettings]: string } = {
  background:    'ntpBackground',
  tag:           'ntpSensesTag',
  speed:         'ntpVideoSpeed',
  dim:           'ntpDim',
  blur:          'ntpBlur',
  rotate:        'ntpRotate',
  clock24:       'ntpClock24',
  seconds:       'ntpSeconds',
  shortcuts:     'ntpShortcuts',
  shortcutCount: 'ntpShortcutCount',
  shortcutStyle: 'ntpShortcutStyle',
}

const KEY_TO_FIELD = Object.fromEntries(Object.entries(NTP_KEYS).map(([f, k]) => [k, f])) as Record<string, keyof NtpSettings>

/** Curated topics that have enough landscape photos *and* clips on Senses. */
export const SENSES_TOPICS: { slug: string; label: string }[] = [
  { slug: '',          label: 'Featured' },
  { slug: 'nature',    label: 'Nature' },
  { slug: 'mountains', label: 'Mountains' },
  { slug: 'ocean',     label: 'Ocean' },
  { slug: 'forest',    label: 'Forest' },
  { slug: 'sky',       label: 'Sky' },
  { slug: 'sunset',    label: 'Sunset' },
  { slug: 'lake',      label: 'Lakes' },
  { slug: 'waterfall', label: 'Waterfalls' },
  { slug: 'beach',     label: 'Beach' },
  { slug: 'snow',      label: 'Snow' },
  { slug: 'rain',      label: 'Rain' },
  { slug: 'flowers',   label: 'Flowers' },
  { slug: 'city',      label: 'City' },
  { slug: 'night',     label: 'Night' },
]

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const num = (raw: string | null | undefined, def: number, lo: number, hi: number) => {
  const n = Number(raw)
  return raw == null || raw === '' || !Number.isFinite(n) ? def : clamp(n, lo, hi)
}

function parse(field: keyof NtpSettings, raw: string | null | undefined): NtpSettings[keyof NtpSettings] {
  const d = NTP_DEFAULTS
  switch (field) {
    case 'background':    return (['senses-image', 'senses-video', 'theme', 'custom'] as const).includes(raw as NtpBackground) ? raw as NtpBackground : d.background
    case 'tag':           return typeof raw === 'string' ? raw.slice(0, 40) : d.tag
    case 'speed':         return num(raw, d.speed, 0.25, 1)
    case 'dim':           return num(raw, d.dim, 0, 80)
    case 'blur':          return num(raw, d.blur, 0, 16)
    case 'rotate':        return raw === 'hour' || raw === 'day' || raw === 'tab' ? raw : d.rotate
    case 'clock24':       return raw == null || raw === '' ? d.clock24 : raw !== 'false'
    case 'seconds':       return raw == null || raw === '' ? d.seconds : raw === 'true'
    case 'shortcuts':     return raw === 'frequent' ? 'frequent' : 'pinned'
    case 'shortcutCount': return Math.round(num(raw, d.shortcutCount, 4, 12))
    case 'shortcutStyle': return raw === 'tile' ? 'tile' : 'icon'
  }
}

const hasApi = () => typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

export async function loadNtpSettings(): Promise<NtpSettings> {
  const out = { ...NTP_DEFAULTS } as NtpSettings
  if (!hasApi()) return out
  const fields = Object.keys(NTP_KEYS) as (keyof NtpSettings)[]
  const raws = await Promise.all(fields.map(f => window.dhurta.getSetting(NTP_KEYS[f]).catch(() => null)))
  fields.forEach((f, i) => { (out as any)[f] = parse(f, raws[i]) })

  // First run after upgrade: keep whatever the user had picked before Senses existed.
  if (!raws[fields.indexOf('background')]) {
    const [wps, theme] = await Promise.all([
      window.dhurta.getSetting('wallpapers').catch(() => ''),
      window.dhurta.getSetting('newTabTheme').catch(() => ''),
    ])
    let hasCustom = false
    try { hasCustom = (JSON.parse(wps || '[]') as unknown[]).length > 0 } catch { /* ignore */ }
    out.background = hasCustom ? 'custom' : theme ? 'theme' : NTP_DEFAULTS.background
  }
  return out
}

/** Set once the user has seen (or acted on) the "background photos are on" notice. */
export const SENSES_NOTICE_KEY = 'ntpSensesNotice'

export function dismissSensesNotice(): void {
  if (hasApi()) window.dhurta.setSetting(SENSES_NOTICE_KEY, 'seen')
  window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: SENSES_NOTICE_KEY, value: 'seen' } }))
}

export function saveNtpSetting<K extends keyof NtpSettings>(field: K, value: NtpSettings[K]): void {
  const key = NTP_KEYS[field]
  const str = String(value)
  if (hasApi()) window.dhurta.setSetting(key, str)
  window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key, value: str } }))
  // Picking a background yourself answers the first-run notice.
  if (field === 'background') dismissSensesNotice()
}

export function useNtpSettings(): [NtpSettings, <K extends keyof NtpSettings>(field: K, value: NtpSettings[K]) => void, boolean] {
  const [s, setS] = useState<NtpSettings>(NTP_DEFAULTS)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    loadNtpSettings().then(v => { if (alive) { setS(v); setReady(true) } })
    const onChange = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail ?? {}
      const field = KEY_TO_FIELD[key]
      if (field) setS(prev => ({ ...prev, [field]: parse(field, value) }))
    }
    window.addEventListener('dhurta:settingChanged', onChange)
    return () => { alive = false; window.removeEventListener('dhurta:settingChanged', onChange) }
  }, [])

  const set = useCallback(<K extends keyof NtpSettings>(field: K, value: NtpSettings[K]) => {
    setS(prev => ({ ...prev, [field]: value }))
    saveNtpSetting(field, value)
  }, [])

  return [s, set, ready]
}
