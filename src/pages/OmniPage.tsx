import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import type { DataUsage, SecuritySettings, TransparencyData, RequestEntry, DhurtaAPI } from '../types'
import OmniGlobe from '../components/OmniGlobe'
import OmniWorldMap from '../components/OmniWorldMap'
import OmniTerminal, { type Command, type TermLine } from '../components/OmniTerminal'
import { VPN_COUNTRIES } from '../constants/vpnCountries'
import DataUsageCard, { formatBytes } from '../components/DataUsageCard'
import { ActivityMap, BlockedReport, ConnectionWeb, KeptHere, PrivacyControls } from '../components/OmniSections'
import OmniCustomize, { OMNI_COLORS, SECTION_LABELS, useOmniLayout, type SectionId } from '../components/OmniCustomize'

const api = () => window.dhurta

type IpInfo = Awaited<ReturnType<DhurtaAPI['checkPublicIp']>>

interface LayerDef {
  id: string
  title: string
  desc: string
  active: boolean
  steps: string[]
  onEnable?: () => void
  enableLabel?: string
}

interface Props {
  activeTabId?: number
  theme?: 'dark' | 'light'
}

type Tone = 'success' | 'danger' | 'secondary' | 'purple' | 'neon' | 'accent' | 'muted' | 'info' | 'warning'
/** Theme-aware token colour, optionally with alpha (tokens are bare RGB triplets). */
const tc = (t: Tone, a = 1) => `rgb(var(--color-${t}) / ${a})`

export default function OmniPage({ activeTabId, theme = 'dark' }: Props) {
  const [settings, setSettings] = useState<SecuritySettings>({
    ipRotation: false, antiFingerprint: false, blockWebRTC: false, autoClean: false,
  })
  const [ghostMode, setGhostMode] = useState(false)
  const [data, setData] = useState<TransparencyData | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)

  const [layout, setLayout] = useOmniLayout()
  const [customizing, setCustomizing] = useState(false)

  // ── Data used today and download speed, all tabs ─────────────────────────
  const [live, setLive] = useState<DataUsage | null>(null)
  const [speed, setSpeed] = useState<number[]>([])
  useEffect(() => {
    if (typeof window.dhurta === 'undefined') return
    let last: { bytes: number; at: number } | null = null
    const poll = () => api().getDataUsage(1).then(u => {
      const at = Date.now()
      if (last) { const v = Math.max(0, (u.session.bytes - last.bytes) / ((at - last.at) / 1000)); setSpeed(s => [...s.slice(-59), v]) }
      last = { bytes: u.session.bytes, at }
      setLive(u)
    }).catch(() => {})
    poll()
    const t = setInterval(poll, 2000)
    return () => clearInterval(t)
  }, [])

  // ── IP / DNS leak check ──────────────────────────────────────────────────
  const [ipInfo, setIpInfo] = useState<IpInfo | null>(null)
  const [ipStatus, setIpStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [realIpInfo, setRealIpInfo] = useState<IpInfo | null>(null)
  const [realIpStatus, setRealIpStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')

  // ── Live GET/POST request feed ───────────────────────────────────────────
  const [requests, setRequests] = useState<RequestEntry[]>([])
  const requestPoll = useRef<ReturnType<typeof setInterval> | null>(null)
  const [blockedCount, setBlockedCount] = useState(0)

  // ── Tor configuration status ─────────────────────────────────────────────
  const [torReady, setTorReady] = useState<boolean | null>(null)

  // ── Fingerprint surface scanner ──────────────────────────────────────────
  const [fp, setFp] = useState<Awaited<ReturnType<DhurtaAPI['getFingerprint']>> | null>(null)
  const [fpStatus, setFpStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')

  // ── Power Modes: Chakra (moderate) — derived from the settings it controls,
  // so it stays in sync whether toggled here or from the sidebar Chakra icon.
  const chakraActive = settings.antiFingerprint && settings.blockWebRTC && settings.ipRotation
  const [chakraBusy, setChakraBusy] = useState(false)
  const currentMode: 'normal' | 'chakra' | 'ghost' = ghostMode ? 'ghost' : chakraActive ? 'chakra' : 'normal'

  // ── Built-in VPN control widget ──────────────────────────────────────────
  const [vpnCountry, setVpnCountry] = useState('all')
  const [vpnBusy, setVpnBusy] = useState(false)
  const [vpnMsg, setVpnMsg] = useState('')

  // ── Built-in Tor/onion control widget ────────────────────────────────────
  const [exitCountry, setExitCountry] = useState('any')
  const [torBusy, setTorBusy] = useState(false)
  const [torMsg, setTorMsg] = useState('')

  // ── Tor circuit rotation ──────────────────────────────────────────────────
  const [circuitCount, setCircuitCount] = useState(0)
  const [newnymBusy, setNewnymBusy] = useState(false)
  const [lastRotation, setLastRotation] = useState<Date | null>(null)

  const load = useCallback(async () => {
    if (typeof window.dhurta === 'undefined') return
    setLoading(true)
    try {
      const [s, ghost, td] = await Promise.all([
        api().getSecuritySettings(),
        api().getGhostState().catch(() => false),
        api().getTransparencyData(),
      ])
      setSettings(s)
      setGhostMode(!!ghost)
      setData(td)
    } catch (_) {}
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  // Tor configuration/onion-routing status — polled since bootstrap can
  // complete after this page has already mounted.
  useEffect(() => {
    if (typeof window.dhurta === 'undefined') return
    const poll = () => api().getTorStatus().then(setTorReady).catch(() => setTorReady(false))
    poll()
    const t = setInterval(poll, 4000)
    return () => clearInterval(t)
  }, [])

  // Circuit count — poll and listen for auto-rotation events
  useEffect(() => {
    if (typeof window.dhurta === 'undefined') return
    const refresh = () => api().torCircuitCount().then(setCircuitCount).catch(() => {})
    refresh()
    const t = setInterval(refresh, 5000)
    const onRotated = (count: unknown) => {
      setCircuitCount(Number(count))
      setLastRotation(new Date())
    }
    api().on('tor:circuitRotated', onRotated)
    return () => {
      clearInterval(t)
      api().off('tor:circuitRotated', onRotated)
    }
  }, [])

  const checkIp = useCallback(async () => {
    setIpStatus('loading')
    try {
      const res = await api().checkPublicIp(activeTabId)
      if (res.success) { setIpInfo(res); setIpStatus('done') }
      else { setIpInfo(res); setIpStatus('error') }
    } catch (_) {
      setIpStatus('error')
    }
  }, [activeTabId])

  useEffect(() => { checkIp() }, [checkIp])

  const checkRealIp = useCallback(async () => {
    setRealIpStatus('loading')
    try {
      const res = await api().checkRealIp()
      setRealIpInfo(res)
      setRealIpStatus(res.success ? 'done' : 'error')
    } catch (_) {
      setRealIpStatus('error')
    }
  }, [])

  useEffect(() => { checkRealIp() }, [checkRealIp])

  const scanFingerprint = useCallback(async () => {
    setFpStatus('loading')
    try {
      const res = await api().getFingerprint(activeTabId)
      setFp(res)
      setFpStatus(res.success ? 'done' : 'error')
    } catch (_) {
      setFpStatus('error')
    }
  }, [activeTabId])

  useEffect(() => { scanFingerprint() }, [scanFingerprint])

  // Poll the active tab's request log for a live GET/POST feed
  useEffect(() => {
    if (typeof window.dhurta === 'undefined' || activeTabId == null) return
    const poll = () => api().getRequests(activeTabId).then(setRequests).catch(() => {})
    poll()
    requestPoll.current = setInterval(poll, 1500)
    return () => { if (requestPoll.current) clearInterval(requestPoll.current) }
  }, [activeTabId])

  // Poll the ad/tracker blocked counter
  useEffect(() => {
    if (typeof window.dhurta === 'undefined') return
    const poll = () => api().getBlockedCount().then(setBlockedCount).catch(() => {})
    poll()
    const t = setInterval(poll, 3000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const handler = (e: Event) => {
      const { key, value } = (e as CustomEvent<{ key: string; value: string }>).detail
      const on = value === 'true'
      if (key === 'security_antiFingerprint') setSettings(s => ({ ...s, antiFingerprint: on }))
      if (key === 'security_blockWebRTC')     setSettings(s => ({ ...s, blockWebRTC: on }))
      if (key === 'security_autoClean')       setSettings(s => ({ ...s, autoClean: on }))
      if (key === 'security_ipRotation')      setSettings(s => ({ ...s, ipRotation: on }))
    }
    window.addEventListener('dhurta:settingChanged', handler)
    return () => window.removeEventListener('dhurta:settingChanged', handler)
  }, [])

  // Ghost Mode can also be toggled from the sidebar icon, not just here —
  // listen for the shared broadcast so this page's status stays correct either way.
  useEffect(() => {
    const handler = (e: Event) => setGhostMode((e as CustomEvent<boolean>).detail)
    window.addEventListener('dhurta:ghostChanged', handler)
    return () => window.removeEventListener('dhurta:ghostChanged', handler)
  }, [])

  const notify = (key: string, value: string) => {
    api().setSetting(key, value)
    window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key, value } }))
  }

  const toggle = async (id: 'antiFingerprint' | 'blockWebRTC' | 'autoClean', value: boolean) => {
    setBusy(id)
    setSettings(s => ({ ...s, [id]: value }))
    try {
      if (id === 'antiFingerprint') await api().setAntiFingerprint(value)
      if (id === 'blockWebRTC') await api().setBlockWebRTC(value)
      if (id === 'autoClean') await api().setAutoClean(value)
    } finally {
      setBusy(null)
    }
  }

  const connectVpn = async () => {
    setBusy('ipRotation')
    setVpnMsg('Connecting…')
    try {
      const res = await api().vpnConnect()
      if (res.success) {
        setSettings(s => ({ ...s, ipRotation: true }))
        notify('security_ipRotation', 'true')
        setVpnMsg(`Connected via ${res.proxy}`)
        checkIp()
      } else {
        setVpnMsg(res.error ?? 'Failed to connect')
      }
    } finally {
      setBusy(null)
    }
  }

  // Shared with setMode() below — dispatches the same broadcast useBrowser.ts
  // listens for, and mirrors the same settings sync so the sidebar, Security
  // panel, and this dashboard all agree on what's active, however it was toggled.
  const disableGhostMode = async () => {
    await api().disableGhost()
    setGhostMode(false)
    window.dispatchEvent(new CustomEvent('dhurta:ghostChanged', { detail: false }))
    notify('security_antiFingerprint', 'false')
    notify('security_blockWebRTC', 'false')
    notify('security_autoClean', 'false')
    notify('security_ipRotation', 'false')
    notify('security_cookieGuard', 'false')
    notify('security_adBlocker', 'false')
  }

  const enableGhostMode = async () => {
    await api().enableGhost()
    setGhostMode(true)
    window.dispatchEvent(new CustomEvent('dhurta:ghostChanged', { detail: true }))
    // Full bundle — same as Chakra plus real Tor onion routing — so nothing
    // is left unprotected while Ghost Mode is active.
    notify('security_antiFingerprint', 'true')
    notify('security_blockWebRTC', 'true')
    notify('security_autoClean', 'true')
    notify('security_ipRotation', 'true')
    notify('security_cookieGuard', 'true')
    notify('security_adBlocker', 'true')
  }

  const toggleGhost = async () => {
    setBusy('ghost')
    try {
      if (ghostMode) await disableGhostMode()
      else await enableGhostMode()
      checkIp()
    } finally {
      setBusy(null)
    }
  }

  // ── VPN widget handlers ───────────────────────────────────────────────────
  const vpnConnectFull = async (country = vpnCountry) => {
    setVpnBusy(true)
    setVpnMsg('Connecting…')
    try {
      const res = await api().vpnConnect(country)
      if (res.success) {
        setSettings(s => ({ ...s, ipRotation: true }))
        notify('security_ipRotation', 'true')
        setVpnMsg(`Connected via ${res.proxy}`)
        checkIp()
      } else {
        setVpnMsg(res.error ?? 'Failed to connect')
      }
    } finally {
      setVpnBusy(false)
    }
  }

  const vpnDisconnectFull = async () => {
    setVpnBusy(true)
    try {
      await api().vpnDisconnect()
      setSettings(s => ({ ...s, ipRotation: false }))
      notify('security_ipRotation', 'false')
      setVpnMsg('Disconnected — direct connection restored')
      checkIp()
    } finally {
      setVpnBusy(false)
    }
  }

  const vpnRotateFull = async () => {
    setVpnBusy(true)
    setVpnMsg('Switching server…')
    try {
      const res = await api().vpnRotate()
      setVpnMsg(res.success ? `Now via ${res.proxy}` : (res.error ?? 'Failed'))
      if (res.success) checkIp()
    } finally {
      setVpnBusy(false)
    }
  }

  // ── Tor/onion widget handlers ─────────────────────────────────────────────
  const requestNewnym = async () => {
    setNewnymBusy(true)
    try {
      const res = await api().torNewnym()
      if (res.success) {
        setCircuitCount(res.count ?? circuitCount + 1)
        setLastRotation(new Date())
        setTorMsg('New Tor circuit established')
      } else {
        setTorMsg(res.error ?? 'NEWNYM failed')
      }
    } finally {
      setNewnymBusy(false)
    }
  }

  const applyExitNode = async () => {
    setTorBusy(true)
    setTorMsg('Applying…')
    try {
      const cc = exitCountry === 'any' ? null : exitCountry
      const res = await api().setExitNode(cc)
      if (res.success) {
        setTorMsg(res.restarted ? `New Tor circuit via ${cc ?? 'any country'}` : 'Will apply when Ghost Mode starts')
        if (res.restarted) checkIp()
      } else {
        setTorMsg(res.error ?? 'Failed to set exit node')
      }
    } finally {
      setTorBusy(false)
    }
  }

  // ── Chakra Mode toggle — mirrors useBrowser.ts's toggleChakra exactly (VPN +
  // Anti-Fingerprint + WebRTC block + Cookie Guard + Ad Blocker in one action),
  // so "moderate protection" is a single real button here too, not just a
  // pointer to the sidebar icon.
  const disableChakra = async () => {
    await api().vpnDisconnect().catch(() => {})
    notify('security_antiFingerprint', 'false')
    notify('security_blockWebRTC', 'false')
    notify('security_cookieGuard', 'false')
    notify('security_adBlocker', 'false')
    notify('security_ipRotation', 'false')
    setSettings(s => ({ ...s, antiFingerprint: false, blockWebRTC: false, ipRotation: false }))
  }

  const enableChakra = async () => {
    const vpnResult = await api().vpnConnect().catch(() => ({ success: false }))
    notify('security_antiFingerprint', 'true')
    notify('security_blockWebRTC', 'true')
    notify('security_cookieGuard', 'true')
    notify('security_adBlocker', 'true')
    const vpnOk = (vpnResult as { success?: boolean }).success ?? false
    notify('security_ipRotation', vpnOk ? 'true' : 'false')
    setSettings(s => ({ ...s, antiFingerprint: true, blockWebRTC: true, ipRotation: vpnOk }))
  }

  const toggleChakraMode = async () => {
    setChakraBusy(true)
    try {
      if (chakraActive) await disableChakra()
      else await enableChakra()
      checkIp()
    } finally {
      setChakraBusy(false)
    }
  }

  // ── Three mutually-exclusive browsing levels, matching the sidebar's own
  // Ghost/Chakra icons and glow treatment — selecting one here is the same
  // real action as clicking the corresponding sidebar icon, not a separate
  // fourth control.
  const setMode = async (mode: 'normal' | 'chakra' | 'ghost') => {
    if (mode === currentMode) return
    setChakraBusy(true)
    try {
      // Seal traffic for the whole switch-over so the real IP can't leak through
      // in-flight requests during the disable→enable gap. Fail closed until the
      // destination mode has applied its own proxy (or we release to direct).
      await api().netKillSwitch().catch(() => {})

      if (currentMode === 'chakra') await disableChakra()
      if (currentMode === 'ghost') await disableGhostMode()

      if (mode === 'normal') await api().netRelease().catch(() => {})
      if (mode === 'chakra') await enableChakra()               // vpnConnect re-seals then applies the proxy
      if (mode === 'ghost') {
        await enableGhostMode()                                 // ghost tabs wait for Tor
        await api().netRelease().catch(() => {})                // normal-tab sessions return to their direct baseline
      }
      checkIp()
    } finally {
      setChakraBusy(false)
    }
  }

  const layers: LayerDef[] = [
    {
      id: 'ghost',
      title: 'Ghost Mode',
      desc: 'A tab that goes through Tor, hides your fingerprint and is forgotten when you close it.',
      active: ghostMode,
      enableLabel: ghostMode ? 'Disable' : 'Enable Ghost Mode',
      onEnable: toggleGhost,
      steps: [
        'Click the Ghost Mode icon near the bottom of the sidebar.',
        'A Ghost tab opens right away. Its pages wait while Tor starts (about 15–25 s).',
        'When the banner clears, pages load through Tor.',
      ],
    },
    {
      id: 'ipRotation',
      title: 'VPN',
      desc: 'Sends normal tabs through another server, so sites don\'t see your real address.',
      active: settings.ipRotation,
      enableLabel: settings.ipRotation ? undefined : 'Connect VPN',
      onEnable: settings.ipRotation ? undefined : connectVpn,
      steps: [
        'Open the sidebar Security panel (shield icon).',
        'Pick a server location, or leave it on Auto.',
        'Click "Connect VPN" — takes effect on new requests immediately.',
      ],
    },
    {
      id: 'antiFingerprint',
      title: 'Stronger fingerprint protection',
      desc: 'Disguises your graphics card and changes how pages draw and play sound. Can affect some protected video.',
      active: settings.antiFingerprint,
      enableLabel: settings.antiFingerprint ? 'Disable' : 'Enable',
      onEnable: () => toggle('antiFingerprint', !settings.antiFingerprint),
      steps: [
        'Open the sidebar Security panel.',
        'Toggle "Anti-Fingerprint Engine" on.',
        'Reload any open tabs for it to take effect.',
      ],
    },
    {
      id: 'blockWebRTC',
      title: 'Block WebRTC leaks',
      desc: 'Stops sites finding your real address behind a VPN. Voice and video calls in the browser stop working.',
      active: settings.blockWebRTC,
      enableLabel: settings.blockWebRTC ? 'Disable' : 'Enable',
      onEnable: () => toggle('blockWebRTC', !settings.blockWebRTC),
      steps: [
        'Open the sidebar Security panel.',
        'Toggle "Block WebRTC Leaks" on.',
        'New tabs opened after this will have WebRTC disabled.',
      ],
    },
    {
      id: 'autoClean',
      title: 'Clean up when a tab closes',
      desc: 'Deletes cookies, cache and site storage when you close a tab. You will be signed out of sites.',
      active: settings.autoClean,
      enableLabel: settings.autoClean ? 'Disable' : 'Enable',
      onEnable: () => toggle('autoClean', !settings.autoClean),
      steps: [
        'Open the sidebar Security panel.',
        'Toggle "Auto-Clean Memory" on.',
        'Every tab you close from now on is wiped instantly.',
      ],
    },
    {
      id: 'baseline',
      title: 'Basic fingerprint masking',
      desc: 'Screen size, plugins, processor, memory and languages are reported as common values on every tab.',
      active: true,
      steps: [
        'No action needed — this runs automatically on every tab, every session.',
        'Covers: screen size, navigator.plugins, hardwareConcurrency, deviceMemory, languages, Do-Not-Track.',
      ],
    },
  ]

  const activeCount = layers.filter(l => l.active).length
  // isMasked must reflect what was ACTUALLY measured, not just whether a privacy
  // toggle is on somewhere in the app. Omni renders inside its own tab (reusing
  // whatever tab was active when you opened it) — that tab is not automatically
  // the same tab as a separately-opened Ghost tab, so "Ghost Mode is ON" does NOT
  // mean THIS tab's connection is masked. Once both IPs are in, trust the real
  // comparison; only fall back to the toggle-based guess while data is still
  // loading (so the badge isn't blank), and that fallback is itself corrected
  // below the moment the real check lands.
  const ipsCompared = ipStatus === 'done' && realIpStatus === 'done' && !!ipInfo?.ip && !!realIpInfo?.ip
  const isMasked = ipsCompared ? ipInfo!.ip !== realIpInfo!.ip : (ghostMode || settings.ipRotation)

  // Every distinct destination the active tab has actually talked to, ranked by
  // frequency — the most-contacted host is treated as the page's own (first-party)
  // domain, everything else is a third party that also observed the visit.
  const dataLeaving = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of requests) {
      try {
        const host = new URL(r.url).hostname
        counts.set(host, (counts.get(host) ?? 0) + 1)
      } catch (_) { /* skip unparsable URLs */ }
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
    const primaryHost = sorted[0]?.[0]
    const uniqueHosts = sorted.map(([host, count]) => ({ host, count, isPrimary: host === primaryHost }))
    return { uniqueHosts, thirdPartyCount: uniqueHosts.filter(h => !h.isPrimary).length }
  }, [requests])

  const tone = theme === 'light' ? 1 : 0
  const here = realIpStatus === 'done' && realIpInfo ? { lat: realIpInfo.lat, lon: realIpInfo.lon, label: realIpInfo.countryCode } : undefined
  const there = ipStatus === 'done' && ipInfo ? { lat: ipInfo.lat, lon: ipInfo.lon, label: ipInfo.countryCode } : undefined

  // ── Command line: the same actions as the buttons, plus a log of real events ──
  const [lines, setLines] = useState<TermLine[]>([])
  const lineId = useRef(0)
  const print = useCallback((kind: TermLine['kind'], text: string) => {
    const at = new Date().toLocaleTimeString([], { hour12: false })
    setLines(l => [...l.slice(-199), { id: ++lineId.current, at, kind, text }])
  }, [])
  useLog(!loading && `Mode: ${{ normal: 'Normal browsing', chakra: 'Chakra Shield', ghost: 'Ghost Mode' }[currentMode]}. ${activeCount} of ${layers.length} layers on`, print)
  useLog(ipsCompared && (isMasked ? `Address hidden. Sites see ${ipInfo?.ip} (${ipInfo?.countryCode})` : `Sites see your real address, ${realIpInfo?.ip} (${realIpInfo?.countryCode})`), print)
  useLog(torReady !== null && `Tor is ${torReady ? 'running' : 'off'}`, print)
  useLog(vpnMsg && `VPN: ${vpnMsg}`, print)
  useLog(torMsg && `Tor: ${torMsg}`, print)
  useLog(circuitCount > 0 && `Tor route changed (${circuitCount})`, print)
  useLog(blockedCount > 0 && `${blockedCount} trackers and ads blocked so far`, print)
  const lastRequest = requests[requests.length - 1]
  useLog(lastRequest && (() => { try { return `${lastRequest.method} ${new URL(lastRequest.url).hostname}` } catch { return '' } })(), print)

  const commands: Record<string, Command> = {
    status: { help: 'show what is protecting you', run: () => layers.map(l => `[${l.active ? 'x' : ' '}] ${l.title}`).join('\n') },
    ip: { help: 'check which address sites see', run: async () => { await Promise.all([checkIp(), checkRealIp()]) } },
    vpn: { help: 'vpn on, vpn off, or a country: vpn jp', run: async arg => {
      const a = arg.trim().toUpperCase()
      if (a === 'OFF') { await vpnDisconnectFull(); return }
      const c = VPN_COUNTRIES.find(v => v.code === a || v.name.toUpperCase() === a)
      if (a && a !== 'ON' && !c) throw new Error(`Countries: ${VPN_COUNTRIES.map(v => v.code.toLowerCase()).join(' ')}`)
      setVpnCountry(c?.code ?? 'all')
      await vpnConnectFull(c?.code ?? 'all')
    } },
    normal: { help: 'browse normally', run: () => setMode('normal') },
    chakra: { help: 'turn on Chakra Shield', run: () => setMode('chakra') },
    ghost: { help: 'open a Ghost tab through Tor', run: () => setMode('ghost') },
    scan: { help: 'scan the fingerprint of the active tab', run: async () => { await scanFingerprint(); return 'Done. See Fingerprint check.' } },
    usage: { help: 'show how much data you used', run: async () => { const u = await api().getDataUsage(30); return `Today ${formatBytes(u.today)}, last 30 days ${formatBytes(u.total)}` + (u.sites[0] ? `\nMost: ${u.sites.slice(0, 3).map(s => `${s.site} ${formatBytes(s.bytes)}`).join(', ')}` : '') } },
    open: { help: 'open a page: open example.com', run: arg => { if (!arg) throw new Error('Which page? Example: open example.com'); window.dispatchEvent(new CustomEvent('dhurta:openTab', { detail: /^[a-z-]+:\/\//i.test(arg) ? arg : `https://${arg}` })) } },
  }
  const modeName = { normal: 'Normal browsing', chakra: 'Chakra Shield', ghost: 'Ghost Mode' }[currentMode]
  const visible = layout.order.filter(id => !layout.hidden.includes(id))

  const sections: Record<SectionId, { wide?: boolean; aside?: React.ReactNode; body: React.ReactNode }> = {
    usage: { wide: true, body: <DataUsageCard /> },
    privacy: { wide: true, body: <PrivacyControls settings={settings} busy={busy} vpnBusy={vpnBusy || busy === 'ipRotation'} vpnMsg={vpnMsg} onToggle={toggle} onVpn={on => (on ? vpnConnectFull() : vpnDisconnectFull())} notify={notify} /> },
    web: { wide: true, body: <ConnectionWeb /> },
    blocked: { body: <BlockedReport total={blockedCount} /> },
    activity: { body: <ActivityMap /> },
    kept: { wide: true, body: <KeptHere data={data} /> },

    location: {
      wide: true,
      aside: <button className="omni-btn" onClick={() => { checkRealIp(); checkIp() }} disabled={realIpStatus === 'loading' || ipStatus === 'loading'}>{ipStatus === 'loading' ? 'Checking…' : 'Check again'}</button>,
      body: (
        <>
          <p className={`text-[13px] ${ipsCompared ? (isMasked ? 'text-success' : 'text-danger') : 'text-text-dim'}`}>
            {!ipsCompared ? (ipStatus === 'error' || realIpStatus === 'error' ? 'Could not compare your addresses. You may be offline.' : 'Comparing your real address with the one sites see…')
              : isMasked ? '✓ Sites see a different address from your real one.' : '✕ Sites see your real address. Connect the VPN or use a Ghost tab to hide it.'}
          </p>
          {ghostMode && ipsCompared && !isMasked && (
            <p className="mt-1 text-[12px] text-text-dim">This checks the tab you opened Omni from. Your Ghost tab is separate and goes through Tor.</p>
          )}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <IpBox title="Your real address" status={realIpStatus} info={realIpInfo} />
            <IpBox title="What sites see" status={ipStatus} info={ipInfo} />
          </div>
          <div className="mt-4">
            <OmniWorldMap real={here} seen={there} hidden={isMasked} picked={vpnCountry} connected={settings.ipRotation} onPick={setVpnCountry} />
            {!settings.ipRotation && vpnCountry !== 'all' && (
              <div className="omni-in mt-3 flex flex-wrap items-center gap-3">
                <button onClick={() => vpnConnectFull()} disabled={vpnBusy} className="omni-btn omni-btn-main">{vpnBusy ? 'Connecting…' : `Connect through ${VPN_COUNTRIES.find(v => v.code === vpnCountry)?.name}`}</button>
                <button onClick={() => setVpnCountry('all')} disabled={vpnBusy} className="omni-btn">Cancel</button>
                {vpnMsg && <span role="status" className="text-[12px] text-text-dim">{vpnMsg}</span>}
              </div>
            )}
          </div>
        </>
      ),
    },

    modes: {
      wide: true,
      body: (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <ModeCard active={currentMode === 'normal'} busy={chakraBusy} accent="secondary" iconSrc="./mode-normal.svg" title="Normal" subtitle="Everyday browsing"
            desc="Sites see your real address. Basic fingerprint masking stays on in every mode." onClick={() => setMode('normal')} buttonLabel="Switch to Normal" />
          <ModeCard active={currentMode === 'chakra'} busy={chakraBusy} accent="accent" iconSrc="./chakra.svg" title="Chakra Shield" subtitle="Stronger, still fast"
            desc="VPN, anti-fingerprint, WebRTC block, cookie guard and ad blocker in one switch. The VPN takes a few seconds to connect." onClick={() => setMode('chakra')} buttonLabel="Switch to Chakra" />
          <ModeCard active={currentMode === 'ghost'} busy={chakraBusy || busy === 'ghost'} accent="neon" iconSrc="./dhurta-mark.png" title="Ghost Mode" subtitle="Most private, slower"
            desc="Opens a Ghost tab that goes through Tor and is forgotten when you close it. Tor needs 15 to 25 seconds to start." onClick={() => setMode('ghost')} buttonLabel="Switch to Ghost" />
        </div>
      ),
    },

    tunnels: {
      wide: true,
      body: (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <Status on={settings.ipRotation} label="Free VPN" text={settings.ipRotation ? 'Connected' : 'Off'} />
            <select aria-label="VPN country" value={vpnCountry} onChange={e => setVpnCountry(e.target.value)} disabled={settings.ipRotation} className="omni-select mt-3">
              <option value="all">Auto (fastest)</option>
              {VPN_COUNTRIES.map(v => <option key={v.code} value={v.code}>{v.name}</option>)}
            </select>
            <div className="mt-2 flex gap-2">
              {settings.ipRotation ? (
                <>
                  <button onClick={vpnRotateFull} disabled={vpnBusy} className="omni-btn omni-btn-main flex-1">{vpnBusy ? 'Working…' : 'Switch server'}</button>
                  <button onClick={vpnDisconnectFull} disabled={vpnBusy} className="omni-btn flex-1">Disconnect</button>
                </>
              ) : <button onClick={() => vpnConnectFull()} disabled={vpnBusy} className="omni-btn omni-btn-main flex-1">{vpnBusy ? 'Connecting…' : 'Connect VPN'}</button>}
            </div>
            {vpnMsg && <p role="status" className="mt-2 truncate text-[12px] text-text-dim" title={vpnMsg}>{vpnMsg}</p>}
          </div>
          <div>
            <Status on={!!torReady} label="Tor" text={torReady === null ? 'Checking' : torReady ? 'Running' : 'Off. It starts with Ghost Mode'} />
            <div className="mt-3 flex gap-2">
              <select aria-label="Tor exit country" value={exitCountry} onChange={e => setExitCountry(e.target.value)} disabled={torBusy} className="omni-select">
                <option value="any">Any exit country</option><option value="US">United States</option><option value="DE">Germany</option><option value="NL">Netherlands</option>
                <option value="FR">France</option><option value="GB">United Kingdom</option><option value="CH">Switzerland</option><option value="SE">Sweden</option><option value="JP">Japan</option>
              </select>
              <button onClick={applyExitNode} disabled={torBusy} className="omni-btn">Apply</button>
            </div>
            <div className="mt-2 flex gap-2">
              <button onClick={toggleGhost} disabled={busy === 'ghost'} className={`omni-btn flex-1 ${ghostMode ? '' : 'omni-btn-main'}`}>{busy === 'ghost' ? 'Working…' : ghostMode ? 'Turn off Ghost Mode' : 'Turn on Ghost Mode'}</button>
              {ghostMode && torReady && <button onClick={requestNewnym} disabled={newnymBusy} className="omni-btn flex-1">{newnymBusy ? 'Requesting…' : 'New Tor route'}</button>}
            </div>
            {ghostMode && torReady && (
              <p className="mt-2 text-[12px] text-text-dim">Route {circuitCount}, changes every 5 minutes{lastRotation && `. Last change ${lastRotation.toLocaleTimeString()}`}</p>
            )}
            {torMsg && <p role="status" className="mt-2 truncate text-[12px] text-text-dim" title={torMsg}>{torMsg}</p>}
          </div>
        </div>
      ),
    },

    traffic: {
      wide: true,
      aside: <span className="text-[12px] tabular-nums text-text-dim">{requests.length} requests from the active tab</span>,
      body: (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="min-w-0">
            <h3 className="text-[12px] font-medium text-text-dim">Latest requests</h3>
            <div className="omni-scroll mt-2 max-h-56 overflow-y-auto pr-1">
              {requests.length === 0 && <p className="text-[12px] text-muted">Nothing yet. Open a page in this tab, then come back.</p>}
              {[...requests].reverse().slice(0, 60).map(r => (
                <div key={r.id} className="omni-row flex items-center gap-2 border-b border-border/60 py-1 font-mono text-[11px]">
                  <span className="w-12 shrink-0 text-text">{r.method}</span>
                  <span className={`w-8 shrink-0 tabular-nums ${(r.status ?? 0) >= 400 ? 'text-danger' : 'text-text-dim'}`}>{r.status ?? '…'}</span>
                  <span className="flex-1 truncate text-text-dim" title={r.url}>{r.url}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="min-w-0">
            <h3 className="text-[12px] font-medium text-text-dim">Who it talked to</h3>
            <div className="omni-scroll mt-2 max-h-56 overflow-y-auto pr-1">
              {dataLeaving.uniqueHosts.length === 0 && <p className="text-[12px] text-muted">No destinations yet.</p>}
              {dataLeaving.uniqueHosts.map(({ host, count, isPrimary }) => (
                <div key={host} className="flex items-center gap-2 border-b border-border/60 py-1 text-[12px]">
                  <span className="flex-1 truncate text-text" title={host}>{host}</span>
                  <span className="shrink-0 text-text-dim">{isPrimary ? 'main site' : 'other company or server'}</span>
                  <span className="w-9 shrink-0 text-right tabular-nums text-text-dim">{count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ),
    },

    fingerprint: {
      aside: <button onClick={scanFingerprint} disabled={fpStatus === 'loading'} className="omni-btn">{fpStatus === 'loading' ? 'Scanning…' : 'Scan again'}</button>,
      body: (
        <>
          <p className="text-[12px] leading-relaxed text-text-dim">What a website can read about this computer. Common values make you harder to tell apart.</p>
          {fpStatus === 'error' && <p className="mt-3 text-[12px] text-muted">{fp?.error ?? 'Open a website in the active tab, then scan again.'}</p>}
          {fpStatus === 'done' && fp && (
            <div className="mt-2">
              <FpRow label="Screen size" value={`${fp.screenWidth}×${fp.screenHeight}`} ok={fp.screenWidth === 1920 && fp.screenHeight === 1080} why="An unusual size narrows you down to few devices." />
              <FpRow label="CPU cores" value={String(fp.hardwareConcurrency)} ok={fp.hardwareConcurrency === 8} why="The real number helps recognise you again." />
              <FpRow label="Memory" value={`${fp.deviceMemory} GB`} ok={fp.deviceMemory === 8} why="Narrows down your kind of computer." />
              <FpRow label="Plugins" value={String(fp.pluginsCount)} ok={fp.pluginsCount === 0} why="A list of plugins stands out." />
              <FpRow label="Languages" value={fp.languages ?? 'unknown'} ok={fp.languages === 'en-US, en'} why="The full list can reveal your region." />
              <FpRow label="Do Not Track" value={fp.doNotTrack ?? 'not set'} ok={fp.doNotTrack === '1'} why="Asks sites not to track you." />
              <FpRow label="Automation flag" value={String(fp.webdriver)} ok={fp.webdriver === false} why="True makes the browser look like a robot." />
              <FpRow label="Platform" value={fp.platform ?? 'unknown'} ok={fp.platform === 'Win32'} why="Must match the browser's name." />
              <FpRow label="Graphics card" value={fp.webglRenderer || 'unknown'} ok={!!fp.webglRenderer && fp.webglRenderer.includes('GTX 1060')} why="The real name is a strong identifier." />
              <FpRow label="Time zone" value={fp.timezone ?? 'unknown'} ok={fp.timezone === 'UTC' ? true : null} why="Your local time zone is normal here. Ghost tabs report UTC." />
              <FpRow label="Browser name" value={fp.userAgent ?? 'unknown'} ok={null} why="The same for everyone on this version." />
            </div>
          )}
        </>
      ),
    },

    layers: {
      aside: <span className="text-[12px] tabular-nums text-text-dim">{activeCount} of {layers.length} on</span>,
      body: (
        <ul>
          {layers.map(layer => (
            <li key={layer.id} id={`omni-layer-${layer.id}`} className="border-b border-border/60 py-3 first:pt-0 last:border-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-text">{layer.title}</p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-text-dim">{layer.desc}</p>
                </div>
                {layer.onEnable
                  ? <button onClick={layer.onEnable} disabled={busy === layer.id} className={`omni-btn shrink-0 ${layer.active ? '' : 'omni-btn-main'}`}>{busy === layer.id ? 'Working…' : layer.active ? 'Turn off' : 'Turn on'}</button>
                  : <span className="shrink-0 text-[12px] text-success">✓ {layer.id === 'baseline' ? 'Always on' : 'On'}</span>}
              </div>
              <button onClick={() => setExpanded(expanded === layer.id ? null : layer.id)} aria-expanded={expanded === layer.id} className="mt-1 text-[12px] text-muted hover:text-text">
                {expanded === layer.id ? 'Hide steps' : 'How it works'}
              </button>
              {expanded === layer.id && (
                <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-text-dim">{layer.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              )}
            </li>
          ))}
        </ul>
      ),
    },
  }

  return (
    <div className="omni-root h-full w-full overflow-y-auto relative bg-obsidian text-text" data-omni-theme={theme} data-motion={layout.motion ? 'on' : 'off'} data-hacker={layout.hacker ? '' : undefined}
      style={{ '--omni': OMNI_COLORS[layout.color].rgb[tone] } as React.CSSProperties}>
      <OmniStyles />
      <div className="omni-glow" data-mode={currentMode} />
      <div className="relative z-10 mx-auto max-w-[1360px] px-5 py-8 sm:px-8 sm:py-10">
        <header className="flex items-center justify-between gap-4">
          <h1 className="omni-title text-[26px] font-semibold">Omni</h1>
          <button type="button" className="omni-btn" aria-expanded={customizing} onClick={() => setCustomizing(c => !c)}>Customize</button>
        </header>

        {customizing && <OmniCustomize layout={layout} theme={theme} onChange={setLayout} onClose={() => setCustomizing(false)} />}

        {loading ? (
          <p className="mt-10 text-[13px] text-muted">Reading your settings…</p>
        ) : (
          <>
            <section aria-label="Status" className="omni-panel omni-in mt-6 p-6 sm:p-8">
              <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] xl:grid-cols-[210px_minmax(0,1fr)_minmax(0,1fr)]">
                <div className="flex flex-col items-center text-center lg:col-span-2 lg:flex-row lg:gap-6 lg:text-left xl:col-span-1 xl:flex-col xl:gap-0 xl:text-center">
                  <ShieldDial layers={layers} />
                  <div className="mt-3">
                    <p className="omni-title text-[20px] font-semibold leading-tight">{modeName}</p>
                    <p className="mt-1 text-[12px] leading-relaxed text-text-dim">
                      {activeCount} of {layers.length} layers on.{' '}
                      {ipsCompared ? (isMasked ? 'Your real address is hidden.' : 'Sites can see your real address.') : ''}
                    </p>
                  </div>
                </div>
                <OmniGlobe real={here} seen={there} hidden={isMasked} />
                <div className="h-[340px] min-w-0"><OmniTerminal lines={lines} commands={commands} print={print} clear={() => setLines([])} /></div>
              </div>
              <div className="mt-8 grid gap-x-12 gap-y-6 border-t border-border/60 pt-7 lg:grid-cols-[1.2fr_1fr]">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
                  <Kpi label="Trackers blocked" value={blockedCount} />
                  <Kpi label="Data today" value={live?.today ?? 0} format={formatBytes} />
                  <Kpi label="Pages in history" value={data?.history?.count ?? 0} />
                  <Kpi label="Extensions" value={data?.extensions?.count ?? 0} />
                </dl>
                <LiveSpeed samples={speed} />
              </div>
            </section>

            <div className="mt-6 grid grid-flow-dense grid-cols-1 gap-6 xl:grid-cols-2">
              {visible.map((id, i) => {
                const s = sections[id]
                return (
                  <section key={id} aria-label={SECTION_LABELS[id]} data-section={id} style={{ animationDelay: `${60 + i * 50}ms` }} className={`omni-panel omni-in min-w-0 p-6 sm:p-7 ${s.wide ? 'xl:col-span-2' : ''}`}>
                    <div className="mb-5 flex min-h-[30px] items-center justify-between gap-3"><h2 className="omni-h">{SECTION_LABELS[id]}</h2>{s.aside}</div>
                    {s.body}
                  </section>
                )
              })}
            </div>
            {visible.length === 0 && <p className="mt-8 text-center text-[13px] text-text-dim">All sections are hidden. Use Customize to bring them back.</p>}

            <p className="mx-auto mb-2 mt-8 max-w-[62ch] text-center text-[12px] leading-relaxed text-text-dim">
              History, passwords, bookmarks and these numbers stay on this computer. Dhurta Black has no account and sends no telemetry. The address check asks a public lookup service.
            </p>
          </>
        )}
      </div>
    </div>
  )
}

/** Logs a message each time it changes to something new. */
function useLog(text: string | false | undefined, print: (kind: TermLine['kind'], text: string) => void) {
  useEffect(() => { if (text) print('event', text) }, [text, print])
}

/** One arc per protection layer, lit when it is on. Click one to go to its switch. */
function ShieldDial({ layers }: { layers: LayerDef[] }) {
  const R = 84, gap = 9, span = 360 / layers.length
  const pt = (deg: number) => { const a = (deg - 90) * Math.PI / 180; return `${100 + R * Math.cos(a)} ${100 + R * Math.sin(a)}` }
  const on = layers.filter(l => l.active).length
  return (
    <div className="relative mx-auto h-[200px] w-[200px]" role="img" aria-label={`${on} of ${layers.length} protection layers are on`}>
      <span className="omni-pulse" aria-hidden />
      <svg viewBox="0 0 200 200" className="absolute inset-0">
        {layers.map((l, i) => {
          const a = i * span + gap / 2, b = (i + 1) * span - gap / 2
          return (
            <path key={l.id} d={`M ${pt(a)} A ${R} ${R} 0 0 1 ${pt(b)}`} fill="none" strokeWidth="10" strokeLinecap="round" pathLength={1}
              className={`omni-arc cursor-pointer ${l.active ? 'omni-arc-on' : ''}`} style={{ animationDelay: `${200 + i * 90}ms` }}
              onClick={() => document.getElementById(`omni-layer-${l.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
              <title>{`${l.title}: ${l.active ? 'on' : 'off'}`}</title>
            </path>
          )
        })}
      </svg>
      <img src="./dhurta-mark.png" alt="" draggable={false} className="absolute left-1/2 top-1/2 h-[104px] w-[104px] -translate-x-1/2 -translate-y-1/2 object-contain" />
    </div>
  )
}

const stillMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!document.querySelector('.omni-root[data-motion="off"]')

function Kpi({ label, value, format = n => Math.round(n).toLocaleString() }: { label: string; value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(value)
  const from = useRef(0)
  useEffect(() => {
    if (stillMotion()) { from.current = value; setShown(value); return }
    const a = from.current, t0 = performance.now()
    let raf = 0
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 600), v = a + (value - a) * (1 - (1 - p) ** 3)
      from.current = v; setShown(v)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return (
    <div>
      <dt className="text-[12px] text-text-dim">{label}</dt>
      <dd className="omni-num mt-0.5 text-[22px] font-semibold leading-tight text-text">{format(shown)}</dd>
    </div>
  )
}

/** Download speed over the last two minutes, all tabs together. */
function LiveSpeed({ samples }: { samples: number[] }) {
  const N = 60, W = 600, H = 44
  const top = Math.max(50 * 1024, ...samples)
  const pts = samples.map((v, i) => `${((N - samples.length + i) / (N - 1)) * W},${H - 2 - (v / top) * (H - 6)}`)
  const now = samples[samples.length - 1] ?? 0
  return (
    <div>
      <div className="flex justify-between text-[12px] text-text-dim"><span>Download speed, last 2 minutes</span><span className="tabular-nums text-text">{formatBytes(now)}/s</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-1.5 h-11 w-full" role="img" aria-label={`Download speed now ${formatBytes(now)} per second`}>
        <line x1="0" x2={W} y1={H - 1} y2={H - 1} className="stroke-border" vectorEffect="non-scaling-stroke" />
        {pts.length > 1 && (
          <>
            <polygon points={`${pts[0].split(',')[0]},${H} ${pts.join(' ')} ${W},${H}`} fill="rgb(var(--omni) / .14)" />
            <polyline points={pts.join(' ')} fill="none" stroke="rgb(var(--omni))" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </>
        )}
      </svg>
    </div>
  )
}

function Status({ on, label, text }: { on: boolean; label: string; text: string }) {
  return (
    <p className="flex items-center gap-2 text-[13px]">
      <span aria-hidden className={`h-2 w-2 rounded-full ${on ? 'bg-success' : 'border border-muted'}`} />
      <span className="font-semibold text-text">{label}</span><span className="text-text-dim">{text}</span>
    </p>
  )
}

function IpBox({ title, status, info }: { title: string; status: 'idle' | 'loading' | 'done' | 'error'; info: IpInfo | null }) {
  return (
    <div className="rounded-lg bg-surface-2 p-3.5">
      <p className="text-[12px] text-text-dim">{title}</p>
      {status === 'error' ? <p className="mt-1 text-[13px] text-danger">{info?.error ?? 'Lookup failed. You may be offline.'}</p>
        : status !== 'done' || !info ? <p className="mt-1 text-[13px] text-muted">Checking…</p> : (
          <>
            <p className="omni-num mt-1 select-text break-all text-[17px] font-semibold text-text">{info.ip}</p>
            <p className="mt-0.5 text-[12px] text-text-dim">{[info.city, info.country, info.org].filter(Boolean).join(' · ')}</p>
          </>
        )}
    </div>
  )
}

function FpRow({ label, value, ok, why }: { label: string; value: string; ok: boolean | null; why: string }) {
  return (
    <div className="flex items-start gap-3 border-b border-border/60 py-2 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="flex gap-2 text-[12px]"><span className="w-28 shrink-0 text-text-dim">{label}</span><span className="min-w-0 flex-1 truncate text-text" title={value}>{value}</span></p>
        <p className="mt-0.5 text-[11px] text-text-dim">{why}</p>
      </div>
      <span className={`shrink-0 text-[12px] ${ok === null ? 'text-text-dim' : ok ? 'text-success' : 'text-danger'}`}>{ok === null ? 'Info' : ok ? '✓ Common' : '✕ Stands out'}</span>
    </div>
  )
}

function ModeCard({ active, busy, accent, iconSrc, title, subtitle, desc, onClick, buttonLabel }: {
  active: boolean; busy: boolean; accent: Tone; iconSrc: string; title: string; subtitle: string; desc: string; onClick: () => void; buttonLabel: string
}) {
  return (
    <div className="flex flex-col rounded-[10px] border border-border p-4 transition-colors" style={active ? { borderColor: tc(accent, .6), background: tc(accent, .07) } : undefined}>
      <div className="flex items-center gap-3">
        <img src={iconSrc} alt="" draggable={false} className="h-9 w-9 shrink-0 object-contain" style={{ opacity: active ? 1 : .7 }} />
        <div className="min-w-0"><p className="text-[14px] font-semibold text-text">{title}</p><p className="text-[12px] text-text-dim">{subtitle}</p></div>
      </div>
      <p className="mt-3 flex-1 text-[12px] leading-relaxed text-text-dim">{desc}</p>
      <button onClick={onClick} disabled={busy || active} className="omni-btn mt-3 w-full">{active ? '✓ In use' : busy ? 'Working…' : buttonLabel}</button>
    </div>
  )
}

function OmniStyles() {
  return (
    <style>{`
      .omni-root { font-family: 'Inter Variable', Inter, system-ui, sans-serif; }
      /* The app's light "muted" is too faint for text this small. */
      .omni-root[data-omni-theme="light"] { --color-muted: 88 100 124; }
      .omni-glow { position: absolute; inset: 0 0 auto 0; height: 460px; pointer-events: none; z-index: 0; overflow: hidden;
        background: radial-gradient(ellipse 55% 75% at 12% 0%, rgb(var(--omni) / .16), transparent 70%); }
      .omni-glow[data-mode="ghost"] { background: radial-gradient(ellipse 55% 75% at 12% 0%, rgb(var(--color-neon) / .2), transparent 70%); }
      .omni-title, .omni-num { font-family: 'Space Grotesk Variable', 'Space Grotesk', Inter, sans-serif; letter-spacing: -.01em; }
      .omni-num { font-variant-numeric: tabular-nums; }
      .omni-h { font-size: 17px; font-weight: 600; color: rgb(var(--color-text)); font-family: 'Space Grotesk Variable', 'Space Grotesk', Inter, sans-serif; }
      .omni-panel { background: rgb(var(--color-surface)); border: 1px solid rgb(var(--color-border)); border-radius: 14px; }
      .omni-btn { min-height: 30px; padding: 4px 12px; border-radius: 8px; border: 1px solid rgb(var(--color-border)); color: rgb(var(--color-text)); font-size: 12px; font-weight: 500; transition: background .12s, border-color .12s; }
      .omni-btn:hover:not(:disabled) { background: rgb(var(--color-surface3)); }
      .omni-btn:disabled { opacity: .55; cursor: default; }
      .omni-btn-main { border-color: rgb(var(--omni) / .6); background: rgb(var(--omni) / .12); }
      .omni-btn-main:hover:not(:disabled) { background: rgb(var(--omni) / .22); }
      .omni-btn:focus-visible, .omni-root button:focus-visible { outline: 2px solid rgb(var(--omni)); outline-offset: 2px; }
      .omni-select { width: 100%; min-height: 34px; padding: 4px 10px; border-radius: 8px; font-size: 12px; color: rgb(var(--color-text)); background: rgb(var(--color-surface2)); border: 1px solid rgb(var(--color-border)); }
      .omni-select option { background: rgb(var(--color-surface2)); color: rgb(var(--color-text)); }
      .omni-bar, .omni-fill { background: rgb(var(--omni)); }
      .omni-arc { stroke: rgb(var(--color-surface3)); transition: stroke .3s; }
      .omni-arc-on { stroke: rgb(var(--omni)); }
      .omni-pulse { position: absolute; inset: 34px; border-radius: 999px; background: radial-gradient(circle, rgb(var(--omni) / .28), transparent 68%); }
      .omni-scroll::-webkit-scrollbar { width: 6px; }
      .omni-scroll::-webkit-scrollbar-thumb { background: rgb(var(--color-border)); border-radius: 6px; }
      @media (prefers-reduced-motion: no-preference) {
        [data-motion="on"] .omni-in { animation: omni-in .45s cubic-bezier(.2,.7,.3,1) backwards; }
        [data-motion="on"] .omni-bar { transform-origin: bottom; animation: omni-grow .5s cubic-bezier(.2,.7,.3,1) backwards; transition: height .4s, opacity .12s; }
        [data-motion="on"] .omni-fill { transition: width .4s; }
        [data-motion="on"] .omni-arc-on { stroke-dasharray: 1; animation: omni-draw .5s ease-out backwards; }
        [data-motion="on"] .omni-pulse { animation: omni-breathe 4.5s ease-in-out infinite; }
        [data-motion="on"] .omni-row { animation: omni-row .25s ease-out; }
      }
      .omni-flow { stroke-dasharray: 3 7; stroke-linecap: round; }
      @media (prefers-reduced-motion: no-preference) { [data-motion="on"] .omni-flow { animation: omni-flow 1.1s linear infinite; } }
      @keyframes omni-flow { to { stroke-dashoffset: -20; } }
      @keyframes omni-in { from { opacity: 0; transform: translateY(10px); } }
      @keyframes omni-grow { from { transform: scaleY(0); } }
      @keyframes omni-draw { from { stroke-dashoffset: 1; opacity: 0; } }
      @keyframes omni-breathe { 50% { opacity: .45; transform: scale(1.14); } }
      @keyframes omni-row { from { opacity: 0; } }
      .omni-ink { color: rgb(var(--omni)); }
      .omni-tool { min-width: 28px; height: 28px; border-radius: 7px; border: 1px solid rgb(var(--color-border)); background: rgb(var(--color-surface2) / .85); color: rgb(var(--color-text)); font-size: 14px; line-height: 1; }
      .omni-tool:hover { border-color: rgb(var(--omni)); }
      .omni-node { position: absolute; transform: translate(-50%, -50%); padding: 2px 5px; border-radius: 5px; font: 600 10px/1.3 'JetBrains Mono Variable', Consolas, monospace; color: rgb(var(--color-text)); background: rgb(var(--color-surface2) / .88); border: 1px solid rgb(var(--omni) / .55); transition: transform .12s, background .12s; }
      .omni-node:hover:not(:disabled), .omni-node-on { background: rgb(var(--omni)); color: rgb(var(--color-obsidian)); transform: translate(-50%, -50%) scale(1.2); z-index: 2; }
      .omni-node:disabled { opacity: .45; }
      /* Hacker style: terminal type, corner marks, a faint raster over the page. */
      [data-hacker] .omni-title, [data-hacker] .omni-num, [data-hacker] .omni-h, [data-hacker] .omni-btn { font-family: 'JetBrains Mono Variable', Consolas, monospace; letter-spacing: -.02em; }
      [data-hacker] .omni-h::before { content: '// '; color: rgb(var(--omni)); }
      .omni-root[data-hacker] h1::before { content: '> '; color: rgb(var(--omni)); }
      .omni-root[data-hacker] h1::after { content: ''; display: inline-block; width: .5em; height: .95em; margin-left: .25em; vertical-align: -.1em; background: rgb(var(--omni)); }
      [data-hacker] .omni-panel { position: relative; border-radius: 4px; border-color: rgb(var(--omni) / .22); background: rgb(var(--color-surface) / .82);
        --c: rgb(var(--omni)); background-image: linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c)), linear-gradient(var(--c), var(--c));
        background-repeat: no-repeat; background-origin: border-box; background-size: 16px 2px, 2px 16px, 16px 2px, 2px 16px, 16px 2px, 2px 16px, 16px 2px, 2px 16px; background-position: 0 0, 0 0, 100% 0, 100% 0, 0 100%, 0 100%, 100% 100%, 100% 100%; }
      [data-hacker] .omni-btn, [data-hacker] .omni-select, [data-hacker] .omni-term { border-radius: 4px; }
      [data-hacker] .omni-glow { height: 100%; min-height: 460px; }
      [data-hacker] .omni-glow::after { content: ''; position: absolute; inset: 0; background-image: linear-gradient(rgb(var(--omni) / .045) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--omni) / .045) 1px, transparent 1px); background-size: 32px 32px; }
      @media (prefers-reduced-motion: no-preference) {
        .omni-root[data-hacker][data-motion="on"] h1::after { animation: omni-blink 1.1s steps(1) infinite; }
      }
      @keyframes omni-blink { 50% { opacity: 0; } }
    `}</style>
  )
}
