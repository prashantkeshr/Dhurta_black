import React, { useEffect, useRef, useState } from 'react'
import { Banner, BannerButton } from './ui/Banner'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface MediaItem {
  url: string
  mimeType: string
  pageTitle: string
  pageUrl: string
  tabId: number
  isStream: boolean
  detectedAt: number
}

function formatLabel(item: MediaItem): string {
  const url = item.url
  const filename = url.split('/').pop()?.split('?')[0] || 'media'
  if (item.isStream) return 'Live stream detected'
  if (filename.length > 36) return filename.slice(0, 34) + '…'
  return filename
}

function getIcon(item: MediaItem): string {
  if (item.mimeType.startsWith('audio/')) return '♪'
  if (item.isStream) return '⏿'
  return '▶'
}

export default function MediaDownloadBanner() {
  const [items, setItems]           = useState<MediaItem[]>([])
  const [ytdlpAvail, setYtdlpAvail] = useState<boolean | null>(null)
  const [ytdlpBusy, setYtdlpBusy]  = useState(false)
  const [toast, setToast]           = useState<string | null>(null)
  const toastTimer                  = useRef<ReturnType<typeof setTimeout>>()
  const [expanded, setExpanded]     = useState(false)

  // Check yt-dlp availability once
  useEffect(() => {
    if (!isElectron) return
    ;(window as any).dhurta.mediaYtdlpAvailable().then((ok: boolean) => setYtdlpAvail(ok)).catch(() => setYtdlpAvail(false))
  }, [])

  // Listen for detected media
  useEffect(() => {
    if (!isElectron) return
    const api = (window as any).dhurta

    const onDetected = (item: MediaItem & { detectedAt?: number }) => {
      item.detectedAt = item.detectedAt ?? Date.now()
      setItems(prev => {
        if (prev.some(p => p.url === item.url)) return prev
        // keep only 8 most recent
        return [item, ...prev].slice(0, 8)
      })
    }

    const onYtdlpDone = () => {
      setYtdlpBusy(false)
      showToast('Download started — check your Downloads folder')
    }

    api.on('media:detected',  onDetected)
    api.on('media:ytdlpDone', onYtdlpDone)
    return () => {
      api.off('media:detected',  onDetected)
      api.off('media:ytdlpDone', onYtdlpDone)
    }
  }, [])

  function showToast(msg: string) {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3500)
  }

  async function handleDirectDownload(item: MediaItem) {
    if (!isElectron) return
    const { ok, error } = await (window as any).dhurta.mediaDownload(item.url)
    if (ok) {
      showToast('Downloading…')
    } else {
      showToast('Failed: ' + (error || 'unknown'))
    }
  }

  async function handleYtdlp(item: MediaItem, format: 'video' | 'audio') {
    if (!isElectron || ytdlpBusy) return
    setYtdlpBusy(true)
    showToast(`Starting yt-dlp ${format} download…`)
    const { ok, error } = await (window as any).dhurta.mediaYtdlpDownload({
      pageUrl: item.pageUrl || item.url,
      format,
    })
    if (!ok) {
      setYtdlpBusy(false)
      showToast('yt-dlp error: ' + (error || 'check yt-dlp is installed'))
    }
    // success → onYtdlpDone event resets busy + shows toast
  }

  function dismiss(url: string) {
    setItems(prev => prev.filter(p => p.url !== url))
  }

  function dismissAll() {
    setItems([])
    setExpanded(false)
  }

  if (items.length === 0 && !toast) return null

  const primary = items[0]
  const isYtLike = primary && /youtu|instagram|tiktok|twitter|x\.com|facebook|vimeo|dailymotion/i.test(primary.pageUrl)

  const toastFailed = !!toast && /^(failed|yt-dlp error)/i.test(toast)

  return (
    <>
      {toast && (
        <Banner tone={toastFailed ? 'danger' : 'success'} icon={toastFailed ? '!' : '✓'} onClose={() => setToast(null)}>
          <span className="text-text">{toast}</span>
        </Banner>
      )}

      {items.length > 0 && (
        <Banner
          tone="secondary"
          icon={getIcon(primary)}
          onClose={() => dismiss(primary.url)}
          actions={<>
            {!isYtLike && (
              <BannerButton tone="secondary" variant="solid" onClick={() => handleDirectDownload(primary)} title="Download file directly">
                ↓ Download
              </BannerButton>
            )}
            {ytdlpAvail && (
              <>
                <BannerButton tone="secondary" variant={isYtLike ? 'solid' : 'ghost'} onClick={() => handleYtdlp(primary, 'video')} disabled={ytdlpBusy} title="Download video via yt-dlp">
                  {ytdlpBusy ? 'Working…' : '↓ Video'}
                </BannerButton>
                <BannerButton tone="secondary" onClick={() => handleYtdlp(primary, 'audio')} disabled={ytdlpBusy} title="Download audio only via yt-dlp">
                  ♪ Audio
                </BannerButton>
              </>
            )}
            {ytdlpAvail === false && isYtLike && (
              <span className="text-[11px] text-muted">Install media tools in the Media panel to download</span>
            )}
          </>}
          details={expanded && items.length > 1 ? (
            <div className="flex flex-col px-3 py-1">
              {items.slice(1).map(item => (
                <div key={item.url} className="flex items-center gap-2 py-0.5 text-[11px]">
                  <span className="w-4 text-center text-muted">{getIcon(item)}</span>
                  <span className="min-w-0 flex-1 truncate text-text-dim" title={item.url}>{formatLabel(item)}</span>
                  <BannerButton tone="secondary" onClick={() => handleDirectDownload(item)} title="Download">↓</BannerButton>
                  {ytdlpAvail && (
                    <BannerButton tone="secondary" onClick={() => handleYtdlp(item, 'video')} disabled={ytdlpBusy} title="Download video via yt-dlp">Video</BannerButton>
                  )}
                  <button onClick={() => dismiss(item.url)} aria-label="Dismiss" className="px-1 text-muted transition-colors hover:text-danger">✕</button>
                </div>
              ))}
              <button onClick={dismissAll} className="self-end py-0.5 text-[10px] text-muted transition-colors hover:text-danger">Clear all</button>
            </div>
          ) : undefined}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium" title={primary.url}>{formatLabel(primary)}</span>
            {items.length > 1 && (
              <button
                onClick={() => setExpanded(e => !e)}
                className="shrink-0 rounded-full bg-secondary/15 px-1.5 py-px text-[10px] font-medium transition-colors hover:bg-secondary/25"
                title={expanded ? 'Hide other media' : 'Show other detected media'}
              >+{items.length - 1}</button>
            )}
          </span>
        </Banner>
      )}
    </>
  )
}
