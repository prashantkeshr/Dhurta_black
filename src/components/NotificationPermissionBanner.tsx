import React, { useEffect, useState } from 'react'
import { Banner, BannerButton, BannerProgress } from './ui/Banner'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface PermRequest {
  tabId: number
  origin: string
}

interface Props {
  activeTabId: number
}

export default function NotificationPermissionBanner({ activeTabId }: Props) {
  const [request, setRequest] = useState<PermRequest | null>(null)
  const [remember, setRemember] = useState(false)

  useEffect(() => {
    if (!isElectron) return
    const handler = (data: PermRequest) => {
      // Only show for the active tab
      if (data.tabId === activeTabId) setRequest(data)
    }
    window.dhurta.on('permission:notify', handler as never)
    return () => window.dhurta.off('permission:notify', handler as never)
  }, [activeTabId])

  if (!request) return null

  const respond = async (allow: boolean) => {
    if (!isElectron) return
    await window.dhurta.respondPermission(request.tabId, request.origin, allow, remember)
    setRequest(null)
    setRemember(false)
  }

  return (
    <Banner
      tone="warning"
      icon="🔔"
      actions={<>
        <label className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-text-dim">
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="h-3 w-3 accent-warning" />
          Remember
        </label>
        <BannerButton tone="warning" variant="outline" onClick={() => respond(false)}>Block</BannerButton>
        <BannerButton tone="warning" variant="solid" onClick={() => respond(true)}>Allow</BannerButton>
      </>}
    >
      <span className="block truncate">
        <span className="font-medium">{request.origin}</span>
        <span className="text-text-dim"> wants to send notifications</span>
      </span>
    </Banner>
  )
}
