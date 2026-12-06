import React, { useState, useEffect, useCallback } from 'react'
import type { SecuritySettings } from '../types'
import { Banner, BannerButton } from './ui/Banner'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'
const api = () => (window as any).dhurta

interface Threat {
  id: keyof SecuritySettings
  short: string
  detail: string
  fixLabel: string
  fix: () => Promise<void>
}

interface Props {
  securityStatus: SecuritySettings
  ghostMode: boolean
  onOpenSecurity: () => void
  onStatusChange: (s: SecuritySettings) => void
}

export default function SecurityBreachBanner({ securityStatus, ghostMode, onOpenSecurity, onStatusChange }: Props) {
  const [dismissed, setDismissed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [fixing, setFixing] = useState<string | null>(null)

  // Re-show banner when a threat reappears after being fixed
  useEffect(() => {
    const hasThreats = !securityStatus.ipRotation || !securityStatus.blockWebRTC || !securityStatus.antiFingerprint
    if (hasThreats) setDismissed(false)
  }, [securityStatus.ipRotation, securityStatus.blockWebRTC, securityStatus.antiFingerprint])

  const threats: Threat[] = [
    {
      id: 'ipRotation',
      short: 'IP exposed',
      detail: 'Your real IP is visible to every website. Enable VPN to mask it.',
      fixLabel: 'Connect VPN',
      fix: async () => {
        const res = await api().vpnConnect()
        if (!res?.success) throw new Error(res?.error ?? 'VPN failed')
        window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: 'security_ipRotation', value: 'true' } }))
      },
    },
    {
      id: 'blockWebRTC',
      short: 'WebRTC leak',
      detail: 'WebRTC can bypass VPNs and reveal your real IP to sites.',
      fixLabel: 'Block WebRTC',
      fix: async () => {
        await api().setBlockWebRTC(true)
        window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: 'security_blockWebRTC', value: 'true' } }))
      },
    },
    {
      id: 'antiFingerprint',
      short: 'Fingerprint exposed',
      detail: 'Your browser fingerprint identifies you across sites without cookies.',
      fixLabel: 'Enable Anti-FP',
      fix: async () => {
        await api().setAntiFingerprint(true)
        window.dispatchEvent(new CustomEvent('dhurta:settingChanged', { detail: { key: 'security_antiFingerprint', value: 'true' } }))
      },
    },
  ]

  const active = threats.filter(t => !securityStatus[t.id])

  const applyFix = useCallback(async (t: Threat) => {
    if (!isElectron) return
    setFixing(t.id)
    try {
      await t.fix()
      const updated = await api().getSecuritySettings()
      onStatusChange(updated)
    } catch {}
    finally { setFixing(null) }
  }, [onStatusChange])

  const fixAll = useCallback(async () => {
    if (!isElectron) return
    setFixing('all')
    try {
      for (const t of active) await t.fix()
      const updated = await api().getSecuritySettings()
      onStatusChange(updated)
    } catch {}
    finally { setFixing(null) }
  }, [active, onStatusChange]) // eslint-disable-line react-hooks/exhaustive-deps

  if (ghostMode || dismissed) return null
  if (active.length === 0) return null

  return (
    <Banner
      tone="warning"
      icon={<span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warning" />}
      onClose={() => setDismissed(true)}
      closeLabel="Dismiss warnings"
      actions={<>
        <BannerButton tone="warning" variant="solid" onClick={fixAll} disabled={fixing !== null}>
          {fixing === 'all' ? 'Fixing…' : 'Fix all'}
        </BannerButton>
        <BannerButton tone="warning" onClick={() => setExpanded(v => !v)} title={expanded ? 'Collapse' : 'Show details'}>
          {expanded ? 'Less ▴' : 'Details ▾'}
        </BannerButton>
      </>}
      details={expanded ? (
        <div className="divide-y divide-white/5">
          {active.map(t => (
            <div key={t.id} className="flex items-center gap-3 px-3 py-1.5">
              <p className="flex-1 text-[11px] leading-snug text-text-dim">{t.detail}</p>
              <BannerButton tone="warning" variant="outline" onClick={() => applyFix(t)} disabled={fixing !== null}>
                {fixing === t.id ? '…' : t.fixLabel}
              </BannerButton>
              <BannerButton tone="warning" onClick={onOpenSecurity}>Security panel</BannerButton>
            </div>
          ))}
        </div>
      ) : undefined}
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        <span className="shrink-0 font-medium">{active.length === 1 ? '1 privacy gap' : `${active.length} privacy gaps`}</span>
        {active.map(t => (
          <span key={t.id} className="shrink-0 whitespace-nowrap rounded-full bg-warning/15 px-2 py-px text-[10px] font-medium">
            {t.short}
          </span>
        ))}
      </div>
    </Banner>
  )
}
