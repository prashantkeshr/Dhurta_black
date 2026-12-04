import React, { useEffect, useRef, useState } from 'react'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface MediaItem {
  url: string
  mimeType?: string
  pageTitle?: string
  pageUrl?: string
  tabId?: number
  isStream?: boolean
  detectedAt: number
  source: 'detected' | 'scanned'
  tag?: string
  duration?: number
  width?: number
  height?: number
  title?: string
}

interface Props {
  activeTabId: number | null
  activeTabUrl?: string
  activeTabTitle?: string
}

function getTypeIcon(item: MediaItem): React.ReactNode {
  if (item.mimeType?.startsWith('audio/') || item.tag === 'audio') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <path d="M3 10V6l8-2v4" /><circle cx="3" cy="11" r="1.5" /><circle cx="11" cy="9" r="1.5" />
      </svg>
    )
  }
  if (item.isStream) {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
        <path d="M4.5 11.5a4.9 4.9 0 0 1 0-7" /><path d="M11.5 4.5a4.9 4.9 0 0 1 0 7" />
        <path d="M2 13a7.9 7.9 0 0 1 0-10" /><path d="M14 3a7.9 7.9 0 0 1 0 10" />
      </svg>
    )
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
      <polygon points="6,5.5 11,8 6,10.5" fill="currentColor" stroke="none" />
    </svg>
  )
}

function formatFilename(url: string): string {
  try {
    const path = new URL(url).pathname
    const name = path.split('/').pop()?.split('?')[0] || ''
    if (name.length > 40) return name.slice(0, 38) + '…'
    return name || url.slice(0, 40) + '…'
  } catch {
    return url.slice(0, 40) + '…'
  }
}

function formatDuration(seconds: number): string {
  if (!seconds || isNaN(seconds) || !isFinite(seconds)) return ''
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function formatResolution(w: number, h: number): string {
  if (!w || !h) return ''
  return `${w}×${h}`
}

export default function MediaPanel({ activeTabId, activeTabUrl, activeTabTitle }: Props) {
  const [items, setItems]           = useState<MediaItem[]>([])
  const [scanning, setScanning]     = useState(false)
  const [ytdlpAvail, setYtdlpAvail] = useState<boolean | null>(null)
  const [ytdlpBusy, setYtdlpBusy]  = useState(false)
  const [toast, setToast]           = useState<string | null>(null)
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const toastTimer                  = useRef<ReturnType<typeof setTimeout>>()
  const prevTabId                   = useRef<number | null>(null)

  // Reset items on tab change
  useEffect(() => {
    if (activeTabId !== prevTabId.current) {
      prevTabId.current = activeTabId
      setItems([])
    }
  }, [activeTabId])

  // Check yt-dlp once
  useEffect(() => {
    if (!isElectron) return
    ;(window as any).dhurta.mediaYtdlpAvailable()
      .then((ok: boolean) => setYtdlpAvail(ok))
      .catch(() => setYtdlpAvail(false))
  }, [])

  // Listen for auto-detected media from network layer
  useEffect(() => {
    if (!isElectron) return
    const api = (window as any).dhurta

    const onDetected = (item: any) => {
      setItems(prev => {
        if (prev.some(p => p.url === item.url)) return prev
        return [{ ...item, source: 'detected' as const, detectedAt: item.detectedAt ?? Date.now() }, ...prev].slice(0, 30)
      })
    }
    const onYtdlpDone = () => {
      setYtdlpBusy(false)
      showToast('Download started — check Downloads folder')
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

  async function handleScan() {
    if (!isElectron || scanning || !activeTabId) return
    setScanning(true)
    try {
      const { items: found } = await (window as any).dhurta.mediaScanPage(activeTabId)
      if (found.length === 0) {
        showToast('No media elements found on this page')
      } else {
        setItems(prev => {
          const next = [...prev]
          for (const f of found) {
            if (!next.some(p => p.url === f.src)) {
              next.unshift({
                url: f.src,
                pageUrl: f.pageUrl,
                pageTitle: f.title,
                source: 'scanned',
                detectedAt: Date.now(),
                tag: f.tag,
                duration: f.duration,
                width: f.width,
                height: f.height,
              })
            }
          }
          return next.slice(0, 30)
        })
        showToast(`Found ${found.length} media element${found.length > 1 ? 's' : ''}`)
      }
    } catch {
      showToast('Scan failed')
    }
    setScanning(false)
  }

  async function handleDirectDownload(item: MediaItem) {
    if (!isElectron) return
    setDownloading(prev => new Set([...prev, item.url]))
    const { ok, error } = await (window as any).dhurta.mediaDownload(item.url)
    setDownloading(prev => { const n = new Set(prev); n.delete(item.url); return n })
    showToast(ok ? 'Downloading…' : 'Failed: ' + (error || 'unknown'))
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
  }

  function dismiss(url: string) {
    setItems(prev => prev.filter(p => p.url !== url))
  }

  const isYtLike = (url: string) =>
    /youtu|instagram|tiktok|twitter|x\.com|facebook|vimeo|dailymotion/i.test(url)

  return (
    <div className="flex flex-col h-full bg-base text-text text-xs select-none">

      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-3 border-b border-border shrink-0">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#BEDE91" strokeWidth="1.4" strokeLinecap="round">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <polygon points="6,5.5 11,8 6,10.5" fill="#BEDE91" stroke="none" />
          <path d="M1.5 5.5h13" strokeOpacity=".35" />
        </svg>
        <span className="font-semibold text-[13px] text-text">Media Downloader</span>
      </div>

      {/* Page info + scan button */}
      <div className="px-3 py-2.5 border-b border-border shrink-0 flex flex-col gap-2">
        <div className="text-muted text-[11px] truncate" title={activeTabUrl}>
          {activeTabTitle || activeTabUrl || 'No page loaded'}
        </div>
        <button
          onClick={handleScan}
          disabled={scanning || !activeTabId}
          className="flex items-center justify-center gap-2 w-full py-2 rounded-lg text-[12px] font-medium
            bg-[#BEDE91]/12 text-[#BEDE91] border border-[#BEDE91]/25
            hover:bg-[#BEDE91]/20 hover:border-[#BEDE91]/40
            disabled:opacity-40 disabled:cursor-not-allowed
            transition-all duration-150"
        >
          {scanning ? (
            <>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className="animate-spin">
                <path d="M6 1v2M6 9v2M1 6h2M9 6h2" />
              </svg>
              Scanning…
            </>
          ) : (
            <>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <circle cx="5" cy="5" r="3.5" /><path d="M8 8l2.5 2.5" />
              </svg>
              Scan Page for Media
            </>
          )}
        </button>
      </div>

      {/* Toast */}
      {toast && (
        <div className="flex items-center gap-2 px-3 py-2 bg-[#1A2029] border-b border-border text-[#BEDE91] text-[11px] shrink-0">
          <span>✓</span><span>{toast}</span>
        </div>
      )}

      {/* Media list */}
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 px-4 text-center">
            <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity=".25">
              <rect x="3" y="6" width="30" height="24" rx="3" />
              <polygon points="14,13 24,18 14,23" />
              <path d="M3 12h30" strokeOpacity=".5" />
            </svg>
            <div>
              <p className="text-muted text-[12px] font-medium mb-1">No media detected yet</p>
              <p className="text-muted/60 text-[11px]">Media is auto-detected as you browse.<br/>Use "Scan Page" to find embedded videos.</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-border/50">
            {items.map(item => {
              const filename = formatFilename(item.url)
              const isYt = isYtLike(item.pageUrl || item.url)
              const dur = formatDuration(item.duration || 0)
              const res = formatResolution(item.width || 0, item.height || 0)
              const busy = downloading.has(item.url)

              return (
                <div key={item.url} className="px-3 py-2.5 hover:bg-raised/50 transition-colors group">
                  {/* Row 1: icon + name + source badge + dismiss */}
                  <div className="flex items-start gap-2 mb-2">
                    <span className="text-[#BEDE91]/70 mt-0.5 shrink-0">{getTypeIcon(item)}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-text/90 font-medium leading-snug truncate" title={item.url}>
                        {filename}
                      </p>
                      {(dur || res) && (
                        <p className="text-muted/70 text-[10px] mt-0.5">
                          {[dur && `${dur}`, res && res].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <span className={`shrink-0 text-[9px] px-1.5 py-0.5 rounded-full font-medium mt-0.5 ${
                      item.source === 'detected'
                        ? 'bg-[#BEDE91]/12 text-[#BEDE91]/80'
                        : 'bg-[#9BA9BA]/12 text-[#9BA9BA]/80'
                    }`}>
                      {item.source === 'detected' ? 'network' : 'dom'}
                    </span>
                    <button
                      onClick={() => dismiss(item.url)}
                      className="shrink-0 text-muted/40 hover:text-[#F38E99] transition-colors mt-0.5 opacity-0 group-hover:opacity-100"
                    >
                      <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                        <path d="M2 2l7 7M9 2l-7 7" />
                      </svg>
                    </button>
                  </div>

                  {/* Row 2: action buttons */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {/* Direct download */}
                    {!isYt && (
                      <button
                        onClick={() => handleDirectDownload(item)}
                        disabled={busy}
                        className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium
                          bg-[#BEDE91]/12 text-[#BEDE91] border border-[#BEDE91]/20
                          hover:bg-[#BEDE91]/22 hover:border-[#BEDE91]/40
                          disabled:opacity-40 transition-all"
                        title="Download file directly"
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                          <path d="M5 1v5.5M2.5 4.5L5 7l2.5-2.5" /><path d="M1 8.5h8" />
                        </svg>
                        {busy ? 'Saving…' : 'Download'}
                      </button>
                    )}

                    {/* yt-dlp video */}
                    {ytdlpAvail && (
                      <button
                        onClick={() => handleYtdlp(item, 'video')}
                        disabled={ytdlpBusy}
                        className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium
                          bg-[#BEDE91]/12 text-[#BEDE91] border border-[#BEDE91]/20
                          hover:bg-[#BEDE91]/22 hover:border-[#BEDE91]/40
                          disabled:opacity-40 transition-all"
                        title="Download with yt-dlp (video)"
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                          <rect x="1" y="2" width="8" height="6" rx="1" />
                          <polygon points="4,4 7,5 4,6" fill="currentColor" stroke="none" />
                        </svg>
                        {ytdlpBusy ? '…' : 'yt-dlp video'}
                      </button>
                    )}

                    {/* yt-dlp audio */}
                    {ytdlpAvail && (
                      <button
                        onClick={() => handleYtdlp(item, 'audio')}
                        disabled={ytdlpBusy}
                        className="flex items-center gap-1 px-2 py-1 rounded text-[11px]
                          bg-raised text-muted border border-border
                          hover:text-text hover:border-border/80
                          disabled:opacity-40 transition-all"
                        title="Download audio only via yt-dlp"
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                          <path d="M2 7V4l6-1.5v3" /><circle cx="2" cy="8" r="1" /><circle cx="8" cy="6.5" r="1" />
                        </svg>
                        audio
                      </button>
                    )}

                    {/* yt-dlp hint */}
                    {ytdlpAvail === false && isYt && (
                      <span className="text-[10px] text-muted/50 italic">install yt-dlp to download</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      {items.length > 0 && (
        <div className="flex items-center justify-between px-3 py-2 border-t border-border shrink-0">
          <span className="text-muted/60 text-[10px]">{items.length} item{items.length !== 1 ? 's' : ''}</span>
          <button
            onClick={() => setItems([])}
            className="text-[10px] text-muted/50 hover:text-[#F38E99] transition-colors"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  )
}
