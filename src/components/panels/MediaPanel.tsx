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

interface ToolStatus { installed: boolean; source: 'bundled' | 'system' | null; version: string | null }
interface MediaToolsStatus {
  ytdlp: ToolStatus
  ffmpeg: ToolStatus
  canInstallYtdlp: boolean
  canInstallFfmpeg: boolean
  installing: boolean
  installDir: string
}
interface InstallProgress {
  stage: 'checking' | 'yt-dlp' | 'ffmpeg' | 'extracting' | 'done' | 'error' | 'cancelled'
  received?: number
  total?: number
  message?: string
}

const fmtMB = (n?: number) => `${((n || 0) / 1_048_576).toFixed(1)} MB`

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

  const [tools, setTools]           = useState<MediaToolsStatus | null>(null)
  const [install, setInstall]       = useState<InstallProgress | null>(null)

  async function refreshTools() {
    if (!isElectron) return
    try {
      const s: MediaToolsStatus = await (window as any).dhurta.mediaToolsStatus()
      setTools(s)
      setYtdlpAvail(s.ytdlp.installed)
    } catch {
      setYtdlpAvail(false)
    }
  }

  useEffect(() => { refreshTools() }, [])

  useEffect(() => {
    if (!isElectron) return
    const api = (window as any).dhurta
    const onProgress = (p: InstallProgress) => {
      setInstall(p)
      if (p.stage === 'done') { refreshTools(); showToast(p.message || 'Media tools installed') }
      if (p.stage === 'done' || p.stage === 'cancelled') setTimeout(() => setInstall(null), 1200)
    }
    api.on('media:installProgress', onProgress)
    return () => api.off('media:installProgress', onProgress)
  }, [])

  async function handleInstallTools(updateYtdlp = false) {
    if (!isElectron || installing) return
    setInstall({ stage: 'checking', message: 'Checking what is needed…' })
    const res = await (window as any).dhurta.mediaInstallTools({ updateYtdlp })
    if (!res?.ok && !res?.cancelled) setInstall({ stage: 'error', message: res?.error || 'Install failed' })
    refreshTools()
  }

  const installing = !!install && !['done', 'error', 'cancelled'].includes(install.stage)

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
      showToast('Saved to your Downloads folder')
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
      <div className="h-10 shrink-0 flex items-center gap-2 px-3 pr-[76px] bg-surface-2">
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
        </section>

        {/* Media tools — yt-dlp + ffmpeg, installed only after the user approves */}
        <section className="flex flex-col gap-2 px-3 pb-3">
          <p className="text-[10px] leading-4 uppercase tracking-[0.06em] text-muted">Media tools</p>
          <div className="flex flex-col gap-2 p-3 rounded-[10px] bg-surface-2">
            {([['yt-dlp', tools?.ytdlp], ['ffmpeg', tools?.ffmpeg]] as const).map(([name, st]) => (
              <div key={name} className="flex items-center gap-2 text-[12px] leading-[18px]">
                <span aria-hidden className={`w-1.5 h-1.5 rounded-full shrink-0 ${st?.installed ? 'bg-success' : 'bg-muted/60'}`} />
                <span className="font-mono text-text">{name}</span>
                <span className="ml-auto truncate font-mono text-[10px] text-muted">
                  {!tools ? '…' : st?.installed ? `${st.version ?? 'ready'}${st.source === 'system' ? ' · system' : ''}` : 'not installed'}
                </span>
              </div>
            ))}

            {install && installing && (
              <div className="flex flex-col gap-1.5 pt-1" role="status" aria-live="polite">
                <div className="flex justify-between text-[10px] leading-4 text-muted">
                  <span>
                    {install.stage === 'checking' ? 'Waiting for your approval…'
                      : install.stage === 'extracting' ? 'Unpacking ffmpeg…'
                      : `Downloading ${install.stage}`}
                  </span>
                  {(install.stage === 'yt-dlp' || install.stage === 'ffmpeg') && (
                    <span className="font-mono">{fmtMB(install.received)}{install.total ? ` / ${fmtMB(install.total)}` : ''}</span>
                  )}
                </div>
                <div className="h-1 rounded-full bg-surface-3 overflow-hidden">
                  <div
                    className={`h-full bg-accent transition-[width] duration-200 ${install.total ? '' : 'w-1/3 animate-dl-slide'}`}
                    style={install.total ? { width: `${Math.min(100, ((install.received || 0) / install.total) * 100)}%` } : undefined}
                  />
                </div>
              </div>
            )}

            {install?.stage === 'error' && (
              <p role="alert" className="text-[12px] leading-[18px] text-danger break-words">{install.message}</p>
            )}

            {tools && !installing && (
              (!tools.ytdlp.installed && tools.canInstallYtdlp) || (!tools.ffmpeg.installed && tools.canInstallFfmpeg) ? (
                <>
                  <p className="text-[12px] leading-[18px] text-muted">
                    Needed to save video and audio from YouTube, Instagram, TikTok and most other sites. You'll be asked to confirm before anything downloads.
                  </p>
                  <button onClick={() => handleInstallTools(false)} className={`${primaryBtn} h-8 justify-center w-full`}>
                    Install media tools
                  </button>
                </>
              ) : tools.ytdlp.installed && tools.canInstallYtdlp ? (
                <button onClick={() => handleInstallTools(true)} className="self-start text-[12px] text-secondary hover:underline">
                  Update yt-dlp
                </button>
              ) : !tools.ffmpeg.installed ? (
                <p className="text-[12px] leading-[18px] text-muted">Install ffmpeg with your package manager for merged video and MP3 audio.</p>
              ) : null
            )}
          </div>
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
                    {!ytdlpAvail && isYt && (
                      <span className="text-[10px] leading-4 text-muted">Install media tools above to save this</span>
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
