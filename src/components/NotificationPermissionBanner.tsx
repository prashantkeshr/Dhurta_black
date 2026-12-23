import React, { useEffect, useState } from 'react'
import { Banner, BannerButton, BannerProgress } from './ui/Banner'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Kind = 'notifications' | 'camera' | 'microphone' | 'camera-microphone' | 'geolocation' | 'clipboard-read' | 'openExternal'
interface PermRequest {
  tabId: number
  origin: string
  kind: Kind
  /** openExternal: the link that would leave the browser. */
  target?: string
}

const ASK: Record<Kind, { icon: string; text: string }> = {
  notifications:       { icon: '🔔', text: 'wants to send notifications' },
  camera:              { icon: '📷', text: 'wants to use your camera' },
  microphone:          { icon: '🎤', text: 'wants to use your microphone' },
  'camera-microphone': { icon: '📷', text: 'wants to use your camera and microphone' },
  geolocation:         { icon: '📍', text: 'wants to know your location' },
  'clipboard-read':    { icon: '📋', text: 'wants to read your clipboard' },
  openExternal:        { icon: '↗', text: 'wants to open another app' },
}

interface Props {
  activeTabId: number
}

/** Asks before a site gets anything sensitive. Questions wait until their tab is active. */
export default function NotificationPermissionBanner({ activeTabId }: Props) {
  const [requests, setRequests] = useState<PermRequest[]>([])
  const request = requests.find(r => r.tabId === activeTabId) ?? null
  const [remember, setRemember] = useState(false)

  useEffect(() => {
    if (!isElectron) return
    const same = (a: PermRequest, b: PermRequest) => a.tabId === b.tabId && a.origin === b.origin && a.kind === b.kind
    const handler = (data: PermRequest) => setRequests(prev => [...prev.filter(r => !same(r, data)), data].slice(-20))
    // Leaving the page withdraws its questions.
    const onLoad = (d: { id: number }) => setRequests(prev => prev.filter(r => r.tabId !== d.id))
    window.dhurta.on('permission:notify', handler as never)
    window.dhurta.on('tab:loadStart', onLoad as never)
    return () => {
      window.dhurta.off('permission:notify', handler as never)
      window.dhurta.off('tab:loadStart', onLoad as never)
    }
  }, [])

  if (!request) return null

  const respond = async (allow: boolean) => {
    if (!isElectron) return
    await window.dhurta.respondPermission(request.tabId, request.origin, request.kind, allow, remember)
    setRequests(prev => prev.filter(r => r !== request))
    setRemember(false)
  }

  return (
    <Banner
      tone="warning"
      icon={ASK[request.kind].icon}
      actions={<>
        {request.kind !== 'openExternal' && <label className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-text-dim">
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="h-3 w-3 accent-warning" />
          Remember
        </label>}
        <BannerButton tone="warning" variant="outline" onClick={() => respond(false)}>Block</BannerButton>
        <BannerButton tone="warning" variant="solid" onClick={() => respond(true)}>Allow</BannerButton>
      </>}
    >
      <span className="block truncate">
        <span className="font-medium">{request.origin}</span>
        <span className="text-text-dim"> {ASK[request.kind].text}{request.target ? `: ${request.target}` : ''}</span>
      </span>
    </Banner>
  )
}
