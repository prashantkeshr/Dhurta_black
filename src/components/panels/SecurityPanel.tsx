import React, { useEffect, useState } from 'react'
import type { SecuritySettings } from '../../types'
import { Panel, PanelHeader, PanelSearch, PanelBody, Btn, Toggle, StatusPill } from './PanelKit'
import AdBlockControls from './AdBlockControls'
import Icon from '../ui/Icon'

const api = () => window.dhurta

const TOR_EXIT_COUNTRIES = [
  { code: 'any', label: 'Any country (default)' },
  { code: 'US', label: 'United States' },
  { code: 'DE', label: 'Germany' },
  { code: 'NL', label: 'Netherlands' },
  { code: 'FR', label: 'France' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'CH', label: 'Switzerland' },
  { code: 'SE', label: 'Sweden' },
  { code: 'JP', label: 'Japan' },
  { code: 'CA', label: 'Canada' },
]

const VPN_COUNTRIES = [
  { code: 'all', label: 'Auto (fastest)' },
  { code: 'US', label: 'United States' },
  { code: 'GB', label: 'United Kingdom' },
  { code: 'DE', label: 'Germany' },
  { code: 'FR', label: 'France' },
  { code: 'NL', label: 'Netherlands' },
  { code: 'CA', label: 'Canada' },
  { code: 'JP', label: 'Japan' },
  { code: 'SG', label: 'Singapore' },
  { code: 'AU', label: 'Australia' },
]

/** Figma "Security" (2:1293): threat summary, protection toggles, VPN, this-page connection, Ghost exit node. */
export default function SecurityPanel({ activeTabUrl }: { activeTabUrl?: string }) {
  const [query, setQuery] = useState('')
  const [blocked, setBlocked] = useState<number | null>(null)
  const [vpnOpen, setVpnOpen] = useState(false)
  const [settings, setSettings] = useState<SecuritySettings>({
    ipRotation: false,
    antiFingerprint: false,
    blockWebRTC: false,
    autoClean: false,
  })
  const [vpnCountry, setVpnCountry] = useState('all')
  const [vpnStatus, setVpnStatus] = useState('')
  const [vpnBusy, setVpnBusy] = useState(false)
  const [loading, setLoading] = useState<Exclude<keyof SecuritySettings, 'ipRotation'> | null>(null)
  const [exitCountry, setExitCountry] = useState('any')
  const [exitBusy, setExitBusy] = useState(false)
  const [exitStatus, setExitStatus] = useState('')

  useEffect(() => {
    if (typeof window.dhurta === 'undefined') return
    api().getSecuritySettings().then(setSettings)
    api().getBlockedCount().then(setBlocked).catch(() => {})
    api().getSetting('vpnCountry').then(v => setVpnCountry(v ?? 'all')).catch(() => {})
    api().getSetting('security_ipRotation').then(v => {
      if (v === 'true') setVpnStatus('VPN connected')
    }).catch(() => {})
  }, [])

  // Sync with Chakra toggle — it fires dhurta:settingChanged for each setting it changes
  useEffect(() => {
    const handler = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail
      const on = value === 'true'
      if (key === 'security_antiFingerprint') setSettings(s => ({ ...s, antiFingerprint: on }))
      if (key === 'security_blockWebRTC')     setSettings(s => ({ ...s, blockWebRTC: on }))
      if (key === 'security_autoClean')       setSettings(s => ({ ...s, autoClean: on }))
      if (key === 'security_ipRotation') {
        setSettings(s => ({ ...s, ipRotation: on }))
        setVpnStatus(on ? 'VPN connected via Chakra' : 'Disconnected')
      }
    }
    window.addEventListener('dhurta:settingChanged', handler)
    return () => window.removeEventListener('dhurta:settingChanged', handler)
  }, [])

  const handleSetExitNode = async () => {
    setExitBusy(true)
    setExitStatus('Applying…')
    try {
      const cc = exitCountry === 'any' ? null : exitCountry
      const res = await api().setExitNode(cc)
      if (res.success) {
        setExitStatus(res.restarted
          ? `Exit node set — new Tor circuit via ${cc ? TOR_EXIT_COUNTRIES.find(c => c.code === cc)?.label ?? cc : 'any country'}`
          : `Will apply when Ghost Mode starts`)
      } else {
        setExitStatus(res.error ?? 'Failed to set exit node')
      }
    } finally {
      setExitBusy(false)
    }
  }

  const handleVpnConnect = async () => {
    setVpnBusy(true)
    setVpnStatus('Connecting…')
    try {
      const res = await api().vpnConnect(vpnCountry)
      if (res.success) {
        setSettings(s => ({ ...s, ipRotation: true }))
        setVpnStatus(`Connected via ${res.proxy}`)
      } else {
        setVpnStatus(res.error ?? 'Failed to connect')
        setSettings(s => ({ ...s, ipRotation: false }))
      }
    } finally {
      setVpnBusy(false)
    }
  }

  const handleVpnDisconnect = async () => {
    setVpnBusy(true)
    try {
      await api().vpnDisconnect()
      setSettings(s => ({ ...s, ipRotation: false }))
      setVpnStatus('Disconnected — direct connection restored')
    } finally {
      setVpnBusy(false)
    }
  }

  const handleVpnRotate = async () => {
    setVpnBusy(true)
    setVpnStatus('Switching server…')
    try {
      const res = await api().vpnRotate()
      setVpnStatus(res.success ? `Now via ${res.proxy}` : (res.error ?? 'Failed'))
    } finally {
      setVpnBusy(false)
    }
  }

  const handleToggle = async (key: Exclude<keyof SecuritySettings, 'ipRotation'>, value: boolean) => {
    setSettings(prev => ({ ...prev, [key]: value }))
    setLoading(key)
    try {
      if (key === 'antiFingerprint') await api().setAntiFingerprint(value)
      else if (key === 'blockWebRTC') await api().setBlockWebRTC(value)
      else if (key === 'autoClean') await api().setAutoClean(value)
    } finally {
      setLoading(null)
    }
  }

  const layers: { key: Exclude<keyof SecuritySettings, 'ipRotation'>; label: string; hint: string }[] = [
    { key: 'antiFingerprint', label: 'Anti-fingerprinting', hint: 'Canvas/audio noise, WebGL and screen spoofing. New tabs & reloads.' },
    { key: 'blockWebRTC', label: 'WebRTC leak guard', hint: 'Stops sites learning your real IP. May break calls. New tabs.' },
    { key: 'autoClean', label: 'Auto-clean closed tabs', hint: 'Wipes cookies, cache and storage when a tab closes.' },
  ]
  const onCount = layers.filter(l => settings[l.key]).length
  const allOn = onCount === layers.length
  const q = query.trim().toLowerCase()
  const match = (...words: string[]) => !q || words.join(' ').toLowerCase().includes(q)

  let pageUrl: URL | null = null
  try { if (activeTabUrl && /^https?:/.test(activeTabUrl)) pageUrl = new URL(activeTabUrl) } catch { /* not a web page */ }
  const secure = pageUrl?.protocol === 'https:'

  return (
    <Panel>
      <PanelHeader title="Security" icon={<Icon src="sidebar/shield" size={18} />} />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search security…" />

      <PanelBody className="flex flex-col gap-2 pb-4">
        {!q && (
          <div className={`flex flex-col gap-2 p-4 ${allOn ? 'bg-success/10' : 'bg-warning/10'}`}>
            <p className={`text-[15px] leading-[21px] ${allOn ? 'text-success' : 'text-warning'}`}>
              {allOn ? 'All protection layers active' : `${layers.length - onCount} of ${layers.length} protection layers off`}
            </p>
            <p className="text-[12px] leading-[18px] text-muted">
              {blocked !== null ? `${blocked.toLocaleString()} ads & trackers blocked this session` : ''}
              {settings.ipRotation ? ' · VPN on' : ''}
            </p>
            {!allOn && (
              <Btn variant="secondary" className="mt-1 w-fit" onClick={() => layers.forEach(l => { if (!settings[l.key]) handleToggle(l.key, true) })}>Turn all on</Btn>
            )}
          </div>
        )}

        {match('ad blocker ads trackers block site broken') && <AdBlockControls activeTabUrl={activeTabUrl} />}

        {layers.filter(l => match(l.label, l.hint)).map(l => (
          <div key={l.key} className="flex min-h-10 items-center gap-2 px-3" title={l.hint}>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-[12px] leading-[18px] text-text">{l.label}</span>
              {q && <span className="text-[11px] text-muted">{l.hint}</span>}
            </div>
            <Toggle checked={settings[l.key]} disabled={loading === l.key} onChange={v => handleToggle(l.key, v)} label={l.label} />
          </div>
        ))}

        {match('vpn ip server location free') && (
          <>
            <div className="flex min-h-10 items-center gap-2 px-3">
              <button type="button" onClick={() => setVpnOpen(v => !v)} aria-expanded={vpnOpen} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] leading-[18px] text-text">
                <span aria-hidden className="w-2.5 text-[9px] text-muted">{vpnOpen ? '▾' : '▸'}</span>Free VPN
              </button>
              <Toggle checked={settings.ipRotation} disabled={vpnBusy} onChange={v => (v ? handleVpnConnect() : handleVpnDisconnect())} label={settings.ipRotation ? 'Disconnect VPN' : 'Connect VPN'} />
            </div>
            {(vpnOpen || vpnBusy) && (
              <div className="mx-3 flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
                <label className="flex items-center gap-2">
                  <span className="flex-1 text-[12px] text-text">Server location</span>
                  <select value={vpnCountry} onChange={e => setVpnCountry(e.target.value)} disabled={settings.ipRotation || vpnBusy}
                    className="h-7 rounded-lg border-[0.5px] border-border bg-obsidian px-2 font-mono text-[11px] text-text outline-none focus:border-accent disabled:opacity-50">
                    {VPN_COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                  </select>
                </label>
                {vpnStatus && <p className="truncate font-mono text-[11px] text-muted" title={vpnStatus}>{vpnStatus}</p>}
                {settings.ipRotation && <Btn variant="ghost" onClick={handleVpnRotate} disabled={vpnBusy}>{vpnBusy ? 'Switching…' : '↻ Switch server'}</Btn>}
                <p className="text-[11px] leading-[16px] text-muted">Routes traffic through a free public server — no sign-up. Slower than a paid VPN; applies to new requests.</p>
              </div>
            )}
          </>
        )}

        {match('connection certificate https page host') && (
          <>
            <div className="mx-3 h-px bg-border" />
            <Row label="Connection" value={!pageUrl ? '—' : secure ? 'HTTPS · Encrypted' : 'HTTP · Not encrypted'} tone={!pageUrl ? 'text-muted' : secure ? 'text-success' : 'text-danger'} />
            <Row label="Site" value={pageUrl?.host ?? 'No web page open'} />
          </>
        )}

        {match('ghost tor exit node country') && (
          <>
            <div className="mx-3 h-px bg-border" />
            <div className="flex h-10 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] uppercase text-text">Ghost mode</span>
              <StatusPill tone="secondary">Tor</StatusPill>
            </div>
            <div className="mx-3 flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
              <p className="text-[11px] leading-[16px] text-muted">Ghost tabs route traffic and DNS through Tor, keep everything in memory, block WebRTC, clamp timers and partition storage per site.</p>
              <label className="flex items-center gap-2">
                <span className="flex-1 text-[12px] text-text">Exit country</span>
                <select value={exitCountry} onChange={e => { setExitCountry(e.target.value); setExitStatus('') }} disabled={exitBusy}
                  className="h-7 rounded-lg border-[0.5px] border-border bg-obsidian px-2 font-mono text-[11px] text-text outline-none focus:border-accent disabled:opacity-50">
                  {TOR_EXIT_COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                </select>
              </label>
              <Btn variant="secondary" onClick={handleSetExitNode} disabled={exitBusy}>{exitBusy ? 'Applying…' : 'Apply exit country'}</Btn>
              {exitStatus && <p className="font-mono text-[11px] leading-[16px] text-muted">{exitStatus}</p>}
            </div>
          </>
        )}
      </PanelBody>
    </Panel>
  )
}

function Row({ label, value, tone = 'text-muted' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex h-10 items-center gap-2 px-3">
      <span className="min-w-0 flex-1 text-[12px] text-text">{label}</span>
      <span className={`max-w-[60%] truncate font-mono text-[11px] ${tone}`} title={value}>{value}</span>
    </div>
  )
}
