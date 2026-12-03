import React, { useEffect, useRef, useState } from 'react'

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

  return (
    <div className="flex flex-col shrink-0">

      {/* Toast */}
      {toast && (
        <div className="flex items-center gap-2 px-4 py-[6px] text-xs bg-[#1A2029] border-b border-[#303B49] text-[#BEDE91]">
          <span className="text-[#BEDE91]">✓</span>
          <span>{toast}</span>
        </div>
      )}

      {/* Media bar */}
      {items.length > 0 && (
        <div className="flex items-center gap-2 px-3 py-[6px] text-xs border-b border-[#303B49] bg-[#13171E] shrink-0">

          {/* Type icon */}
          <span className="text-[#9BA9BA] text-sm shrink-0 w-4 text-center leading-none">
            {getIcon(primary)}
          </span>

          {/* Label */}
          <span className="text-[#9BA9BA] truncate flex-1 max-w-[200px]" title={primary.url}>
            {formatLabel(primary)}
          </span>

          {/* Count badge */}
          {items.length > 1 && (
            <button
              onClick={() => setExpanded(e => !e)}
              className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#232B36] text-[#9BA9BA] hover:text-[#BEDE91] transition-colors shrink-0"
            >
              +{items.length - 1}
            </button>
          )}

          {/* Action buttons */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Direct download (always available for direct files) */}
            {!isYtLike && (
              <button
                onClick={() => handleDirectDownload(primary)}
                className="px-2 py-0.5 rounded text-[11px] bg-[#BEDE91]/15 text-[#BEDE91] hover:bg-[#BEDE91]/25 transition-colors font-medium"
                title="Download file directly"
              >
                ↓ Download
              </button>
            )}

            {/* yt-dlp buttons — for recognized sites or when direct download won't work */}
            {ytdlpAvail && (
              <>
                <button
                  onClick={() => handleYtdlp(primary, 'video')}
                  disabled={ytdlpBusy}
                  className="px-2 py-0.5 rounded text-[11px] bg-[#BEDE91]/15 text-[#BEDE91] hover:bg-[#BEDE91]/25 disabled:opacity-40 transition-colors font-medium"
                  title="Download video via yt-dlp"
                >
                  {ytdlpBusy ? '…' : '↓ Video'}
                </button>
                <button
                  onClick={() => handleYtdlp(primary, 'audio')}
                  disabled={ytdlpBusy}
                  className="px-2 py-0.5 rounded text-[11px] bg-[#232B36] text-[#9BA9BA] hover:text-[#BEDE91] disabled:opacity-40 transition-colors"
                  title="Download audio only via yt-dlp"
                >
                  ♪
                </button>
              </>
            )}

            {/* yt-dlp not installed hint */}
            {ytdlpAvail === false && isYtLike && (
              <span className="text-[10px] text-[#9BA9BA]/60 italic">
                install yt-dlp to download
              </span>
            )}
          </div>

          {/* Dismiss */}
          <button
            onClick={() => dismiss(primary.url)}
            className="text-[#9BA9BA]/50 hover:text-[#F38E99] transition-colors text-[10px] ml-1 shrink-0 w-4 h-4 flex items-center justify-center"
            title="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {/* Expanded list */}
      {expanded && items.length > 1 && (
        <div className="bg-[#0D1015] border-b border-[#303B49] py-1 px-3 flex flex-col gap-0.5">
          {items.slice(1).map(item => (
            <div key={item.url} className="flex items-center gap-2 py-0.5 text-[11px]">
              <span className="text-[#9BA9BA]/60 w-4 text-center">{getIcon(item)}</span>
              <span className="text-[#9BA9BA]/70 truncate flex-1 max-w-[220px]" title={item.url}>
                {formatLabel(item)}
              </span>
              <button
                onClick={() => handleDirectDownload(item)}
                className="text-[#9BA9BA]/60 hover:text-[#BEDE91] transition-colors"
                title="Download"
              >↓</button>
              {ytdlpAvail && (
                <button
                  onClick={() => handleYtdlp(item, 'video')}
                  disabled={ytdlpBusy}
                  className="text-[#9BA9BA]/60 hover:text-[#BEDE91] disabled:opacity-40 transition-colors"
                  title="yt-dlp video"
                >yt</button>
              )}
              <button
                onClick={() => dismiss(item.url)}
                className="text-[#9BA9BA]/40 hover:text-[#F38E99] transition-colors"
              >×</button>
            </div>
          ))}
          <button
            onClick={dismissAll}
            className="text-[10px] text-[#9BA9BA]/40 hover:text-[#F38E99] mt-0.5 self-end"
          >
            clear all
          </button>
        </div>
      )}
    </div>
  )
}
