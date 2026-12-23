import React, { useEffect, useState } from 'react'
import { Banner, BannerButton } from './ui/Banner'
import { useMediaEnabled } from '../useMediaEnabled'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface MediaItem {
  url: string
  mimeType: string
  pageTitle: string
  pageUrl: string
  tabId: number
  isStream: boolean
}

const openMediaPanel = () => window.dispatchEvent(new CustomEvent('dhurta:openPanel', { detail: 'media' }))

const hostOf = (u: string) => { try { return new URL(u).hostname } catch { return '' } }

/**
 * One-line prompt when the active page is playing downloadable media. All the
 * actual choosing (quality, audio format) and progress lives in the Media panel,
 * so there's a single download flow instead of two.
 */
export default function MediaDownloadBanner({ activeTabId, hasVideo, pageUrl }: { activeTabId: number; hasVideo: boolean; pageUrl: string }) {
  const [enabled] = useMediaEnabled()
  const [item, setItem] = useState<MediaItem | null>(null)
  // Dismissing hides the prompt for that site for the rest of the session.
  const [dismissedHosts, setDismissedHosts] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (!isElectron) return
    const api = (window as any).dhurta
    const onDetected = (m: MediaItem) => { if (m.tabId === activeTabId) setItem(prev => prev ?? m) }
    api.on('media:detected', onDetected)
    return () => api.off('media:detected', onDetected)
  }, [activeTabId])

  // A new tab or page starts fresh.
  useEffect(() => { setItem(null) }, [activeTabId, pageUrl])

  const host = hostOf(pageUrl)
  if (!enabled) return null
  if (!/^https?:/i.test(pageUrl) || !host || dismissedHosts.has(host)) return null
  if (!item && !hasVideo) return null
  const isAudio = !!item?.mimeType?.startsWith('audio/') && !hasVideo
  const label = item?.isStream ? 'Video stream on this page' : isAudio ? 'Audio on this page' : 'Video on this page'

  return (
    <Banner
      tone="secondary"
      icon={isAudio ? '♪' : '▶'}
      onClose={() => setDismissedHosts(prev => new Set(prev).add(host))}
      actions={
        <BannerButton tone="secondary" variant="solid" onClick={() => { openMediaPanel(); setDismissedHosts(prev => new Set(prev).add(host)) }} title="Open the Media Downloader">
          ↓ Save…
        </BannerButton>
      }
    >
      <span className="truncate" title={pageUrl}>{label} <span className="text-muted">· record it or save a file</span></span>
    </Banner>
  )
}
