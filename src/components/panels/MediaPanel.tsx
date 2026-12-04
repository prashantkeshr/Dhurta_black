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


  const secondaryBtn = 'h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg text-[12px] leading-[18px] bg-secondary-tint text-secondary hover:bg-secondary/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40 disabled:pointer-events-none transition-colors duration-[120ms]'
  const primaryBtn   = 'h-7 inline-flex items-center gap-1.5 px-3 rounded-lg text-[12px] leading-[18px] bg-accent text-on-accent hover:brightness-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:opacity-40 disabled:pointer-events-none transition-[filter] duration-[120ms]'
  const ghostBtn     = 'h-7 inline-flex items-center gap-1.5 px-3 rounded-lg text-[12px] leading-[18px] bg-surface-3 text-text hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40 disabled:pointer-events-none transition-colors duration-[120ms]'

  return (
    <div className="flex flex-col h-full w-full bg-surface text-text select-none">

      {/* Panel header — 40px, surface, 18px icon, 15px title (close button is drawn by App) */}
      <div className="h-10 shrink-0 flex items-center gap-2 px-3 pr-11 bg-surface-2">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-secondary shrink-0" aria-hidden>
          <rect x="2.5" y="4" width="15" height="12" rx="2" />
          <path d="M8.5 7.5v5l4-2.5z" fill="currentColor" stroke="none" />
        </svg>
        <h2 className="flex-1 min-w-0 truncate text-[15px] leading-[21px] font-normal">Media Downloader</h2>
      </div>

      {/* Panel filters — 36px, current page */}
      <div className="h-9 shrink-0 flex items-center px-3 bg-surface border-b border-border">
        <p className="truncate text-[12px] leading-[18px] text-text" title={activeTabUrl}>
          {activeTabTitle || activeTabUrl || 'No page loaded'}
        </p>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        {/* Page actions */}
        <section className="flex flex-col gap-2 p-3">
          <p className="text-[10px] leading-4 uppercase tracking-[0.06em] text-muted">Find media on this page</p>
          <button onClick={handleScan} disabled={scanning || !activeTabId} className={`${secondaryBtn} w-full`}>
            {scanning ? 'Scanning…' : '+ Scan page for video & audio'}
          </button>
          {ytdlpAvail === false && (
            <p className="text-[10px] leading-4 text-muted">
              Install <span className="font-mono text-text">yt-dlp</span> to download from YouTube, Instagram, TikTok and similar sites.
            </p>
          )}
        </section>

        {toast && (
          <div role="status" className="mx-3 mb-3 flex items-center gap-2 h-9 px-3 rounded-lg bg-success/10 text-success text-[12px]">
            <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-success shrink-0" />
            <span className="truncate">{toast}</span>
          </div>
        )}

        <div aria-hidden className="h-px bg-border" />

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <p className="text-[12px] leading-[18px] text-text">No media detected yet</p>
            <p className="text-[12px] leading-[18px] text-muted">
              Video and audio streams are picked up automatically as the page plays. Scan the page to find embedded players.
            </p>
          </div>
        ) : (
          <section className="flex flex-col gap-3 p-3">
            <div className="flex items-center justify-between">
              <p className="text-[10px] leading-4 uppercase tracking-[0.06em] text-muted">
                Detected · <span className="font-mono">{items.length}</span>
              </p>
              <button onClick={() => setItems([])} className="text-[12px] text-muted hover:text-danger transition-colors duration-[120ms]">
                Clear all
              </button>
            </div>

            {items.map(item => {
              const filename = formatFilename(item.url)
              const isYt = isYtLike(item.pageUrl || item.url)
              const dur = formatDuration(item.duration || 0)
              const res = formatResolution(item.width || 0, item.height || 0)
              const busy = downloading.has(item.url)
              const meta = [item.source === 'detected' ? 'network' : 'page', dur, res].filter(Boolean).join(' · ')

              return (
                <article key={item.url} className="group flex flex-col gap-2 p-3 rounded-[10px] bg-surface-3">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0 text-secondary">{getTypeIcon(item)}</span>
                    <div className="flex-1 min-w-0">
                      <p className="truncate text-[12px] leading-[18px] text-text" title={item.url}>{filename}</p>
                      <p className="font-mono text-[10px] leading-4 text-muted">{meta}</p>
                    </div>
                    <button
                      onClick={() => dismiss(item.url)}
                      aria-label="Remove"
                      className="shrink-0 -mr-1 -mt-0.5 w-6 h-6 flex items-center justify-center rounded-md text-muted hover:text-text hover:bg-hover opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                    >
                      <span aria-hidden className="text-[16px] leading-none">×</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isYt && (
                      <button onClick={() => handleDirectDownload(item)} disabled={busy} className={primaryBtn}>
                        {busy ? 'Saving…' : 'Download'}
                      </button>
                    )}
                    {ytdlpAvail && (
                      <button onClick={() => handleYtdlp(item, 'video')} disabled={ytdlpBusy} className={isYt ? primaryBtn : ghostBtn}>
                        {ytdlpBusy ? 'Working…' : 'Video'}
                      </button>
                    )}
                    {ytdlpAvail && (
                      <button onClick={() => handleYtdlp(item, 'audio')} disabled={ytdlpBusy} className={ghostBtn}>
                        Audio
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </section>
        )}
      </div>
    </div>
  )
}
