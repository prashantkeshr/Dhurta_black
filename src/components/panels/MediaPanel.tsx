import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Panel, PanelHeader, PanelBody, SectionLabel, Segmented, Btn, IconBtn, StatusPill, Toggle } from './PanelKit'
import { useMediaEnabled } from '../../useMediaEnabled'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'
const api = () => (window as any).dhurta

// ── Types (mirror electron/mediaDownloader.ts) ──────────────────────────────
type AudioId = 'mp3-320' | 'mp3-192' | 'mp3-128' | 'm4a' | 'opus' | 'orig-m4a' | 'orig-webm'
interface VideoOption { kind: 'video'; height: number; label: string; detail: string; size: number | null }
interface AudioOption { kind: 'audio'; id: AudioId; label: string; detail: string; size: number | null }
type Probe =
  | { ok: true; title: string; thumbnail: string | null; duration: number | null; uploader: string | null; site: string; hasFfmpeg: boolean; video: VideoOption[]; audio: AudioOption[] }
  | { ok: false; error: string; needsTools?: boolean }
type Choice = { kind: 'video'; height: number } | { kind: 'audio'; id: AudioId } | { kind: 'stream'; url: string }
interface Job {
  id: string; title: string; label: string
  state: 'starting' | 'recording' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled'
  percent: number | null; speed: number | null; eta: number | null; file?: string; error?: string
  bytes?: number; startedAt?: number
}
const ACTIVE: Job['state'][] = ['starting', 'recording', 'downloading', 'processing']
interface FoundItem { url: string; mimeType?: string; isStream?: boolean; tag?: string; duration?: number; width?: number; height?: number; source: 'network' | 'page' }
interface ToolStatus { installed: boolean; source: 'bundled' | 'system' | null; version: string | null }
interface ToolsStatus { ytdlp: ToolStatus; ffmpeg: ToolStatus; canInstallYtdlp: boolean; canInstallFfmpeg: boolean; installing: boolean }
interface InstallProgress { stage: 'checking' | 'yt-dlp' | 'ffmpeg' | 'extracting' | 'done' | 'error' | 'cancelled'; received?: number; total?: number; message?: string }

// ── Formatting ───────────────────────────────────────────────────────────────
const fmtBytes = (n: number | null | undefined) => {
  if (!n || n <= 0) return ''
  if (n >= 1_073_741_824) return `${(n / 1_073_741_824).toFixed(2)} GB`
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(n >= 104_857_600 ? 0 : 1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}
const fmtTime = (s: number | null | undefined) => {
  if (!s || !isFinite(s)) return ''
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60)
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}
const fileName = (u: string) => {
  try { const n = decodeURIComponent(new URL(u).pathname.split('/').pop() || ''); return n.length > 44 ? n.slice(0, 42) + '…' : n || u.slice(0, 44) } catch { return u.slice(0, 44) }
}
const isHttp = (u?: string) => !!u && /^https?:\/\//i.test(u)

interface Props { activeTabId: number | null; activeTabUrl?: string; activeTabTitle?: string }

const ICON = <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="2.5" y="4" width="15" height="12" rx="2" /><path d="M10 7v6m-2.5-2.5L10 13l2.5-2.5" /></svg>

/** Media Downloader. Off by default; while off nothing on any page is inspected. */
export default function MediaPanel(props: Props) {
  const [enabled, setEnabled] = useMediaEnabled()
  const toggle = <Toggle checked={!!enabled} onChange={setEnabled} disabled={enabled === null} label={enabled ? 'Turn Media Downloader off' : 'Turn Media Downloader on'} />
  if (enabled) return <MediaPanelOn {...props} toggle={toggle} />
  return (
    <Panel>
      <PanelHeader title="Media Downloader" icon={ICON} actions={toggle} />
      <PanelBody className="pb-3">
        {enabled === false && (
          <div className="mx-3 mt-3 flex flex-col gap-3 rounded-[10px] bg-surface-2 p-3">
            <p className="text-[12px] leading-[18px] text-text">Media Downloader is off.</p>
            <p className="text-[12px] leading-[18px] text-muted">While it is off, Dhurta does not look for media on pages and nothing can be downloaded or recorded from here. Turn it on when you want to save a video or song.</p>
            <Btn variant="primary" className="w-full" onClick={() => setEnabled(true)}>Turn on</Btn>
          </div>
        )}
      </PanelBody>
    </Panel>
  )
}

function MediaPanelOn({ activeTabId, activeTabUrl, activeTabTitle, toggle }: Props & { toggle: React.ReactNode }) {
  const [tools, setTools] = useState<ToolsStatus | null>(null)
  const [install, setInstall] = useState<InstallProgress | null>(null)
  const [probe, setProbe] = useState<Probe | null>(null)
  const [probing, setProbing] = useState(false)
  const [useSignIn, setUseSignIn] = useState(false)
  const [tab, setTab] = useState<'video' | 'audio'>('video')
  const [jobs, setJobs] = useState<Job[]>([])
  const [found, setFound] = useState<FoundItem[]>([])
  const [scanning, setScanning] = useState(false)
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null)
  const noteTimer = useRef<ReturnType<typeof setTimeout>>()
  const probeSeq = useRef(0)

  const flash = (text: string, ok = true) => {
    setNote({ text, ok })
    clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(() => setNote(null), ok ? 3500 : 7000)
  }

  const refreshTools = useCallback(async () => {
    if (!isElectron) return
    try { setTools(await api().mediaToolsStatus()) } catch { /* ignore */ }
  }, [])

  // Read the qualities this page offers (yt-dlp -J, cached in main for 10 min).
  // Runs only when the user asks: the site sees it as an extra visitor.
  const runProbe = useCallback(async (refresh = false) => {
    if (!isElectron || !activeTabId || !isHttp(activeTabUrl)) return
    const seq = ++probeSeq.current
    setProbing(true)
    try {
      const r: Probe = await api().mediaProbe({ tabId: activeTabId, url: activeTabUrl, refresh, useSignIn })
      if (seq !== probeSeq.current) return
      setProbe(r)
      if (r.ok) setTab(r.video.length ? 'video' : 'audio')
    } catch (e) {
      if (seq === probeSeq.current) setProbe({ ok: false, error: String((e as Error)?.message || e) })
    } finally {
      if (seq === probeSeq.current) setProbing(false)
    }
  }, [activeTabId, activeTabUrl, useSignIn])

  useEffect(() => { refreshTools() }, [refreshTools])

  // New page → forget the old results.
  useEffect(() => {
    probeSeq.current++
    setProbe(null); setProbing(false); setFound([])
  }, [activeTabId, activeTabUrl])

  // Live events: jobs, tool install progress, network-detected files.
  useEffect(() => {
    if (!isElectron) return
    api().mediaJobs().then((js: Job[]) => setJobs(js.slice().reverse())).catch(() => {})
    const onJob = (j: Job) => {
      setJobs(prev => {
        const i = prev.findIndex(x => x.id === j.id)
        if (i < 0) return [j, ...prev]
        const next = prev.slice(); next[i] = j; return next
      })
      if (j.state === 'done') flash(`Saved: ${j.title}`)
    }
    const onInstall = (p: InstallProgress) => {
      setInstall(p)
      if (p.stage === 'done') { refreshTools(); flash(p.message || 'Media tools installed') }
      if (p.stage === 'done' || p.stage === 'cancelled') setTimeout(() => setInstall(null), 1200)
    }
    const onDetected = (m: { url: string; mimeType?: string; isStream?: boolean; tabId?: number }) => {
      if (m.tabId !== activeTabId) return
      setFound(prev => prev.some(p => p.url === m.url) ? prev : [{ ...m, source: 'network' as const }, ...prev].slice(0, 20))
    }
    api().on('media:job', onJob)
    api().on('media:installProgress', onInstall)
    api().on('media:detected', onDetected)
    return () => {
      api().off('media:job', onJob)
      api().off('media:installProgress', onInstall)
      api().off('media:detected', onDetected)
    }
  }, [activeTabId, refreshTools])

  const installing = !!install && !['done', 'error', 'cancelled'].includes(install.stage)
  const installTools = async (updateYtdlp = false) => {
    if (!isElectron || installing) return
    setInstall({ stage: 'checking', message: 'Waiting for your approval…' })
    const res = await api().mediaInstallTools({ updateYtdlp })
    if (!res?.ok && !res?.cancelled) setInstall({ stage: 'error', message: res?.error || 'Install failed' })
    await refreshTools()
  }

  const start = async (choice: Choice, title?: string) => {
    if (!isElectron || !activeTabId) return
    const r = await api().mediaStart({ tabId: activeTabId, url: activeTabUrl, title: title ?? (probe?.ok ? probe.title : activeTabTitle), choice, useSignIn })
    if (!r?.ok) flash(r?.error || 'Could not start the download', false)
  }

  const record = async (audioOnly: boolean) => {
    if (!isElectron || !activeTabId) return
    const r = await api().mediaRecord({ tabId: activeTabId, audioOnly })
    if (!r?.ok) flash(r?.error || 'Could not start recording', false)
  }

  const scan = async () => {
    if (!isElectron || !activeTabId || scanning) return
    setScanning(true)
    try {
      const { items } = await api().mediaScanPage(activeTabId)
      setFound(prev => {
        const next = prev.slice()
        for (const f of items as Array<{ src: string; tag: string; duration: number; width: number; height: number }>) {
          if (!next.some(p => p.url === f.src)) next.push({ url: f.src, tag: f.tag, duration: f.duration, width: f.width, height: f.height, source: 'page' })
        }
        return next.slice(0, 20)
      })
      if (!items.length) flash('No direct media files on this page. Use the qualities above instead.', false)
    } catch { flash('Scan failed', false) }
    setScanning(false)
  }

  const ytReady = !!tools?.ytdlp.installed
  const options = probe?.ok ? (tab === 'video' ? probe.video : probe.audio) : []
  const running = jobs.filter(j => ACTIVE.includes(j.state))

  return (
    <Panel>
      <PanelHeader
        title="Media Downloader"
        icon={ICON}
        actions={toggle}
        subtitle={running.length ? `${running.length} active` : undefined}
      />

      <PanelBody className="pb-3">
        {note && (
          <div role={note.ok ? 'status' : 'alert'} className={`mx-3 mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px] leading-[17px] ${note.ok ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}`}>
            <span className="min-w-0 flex-1 break-words">{note.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setNote(null)} className="shrink-0 opacity-70 hover:opacity-100">✕</button>
          </div>
        )}

        {/* ── Record: no extra requests, works wherever the video plays ──── */}
        <SectionLabel>Record what is playing</SectionLabel>
        <div className="mx-3 flex flex-col gap-3 rounded-[10px] bg-surface-2 p-3">
          <p className="text-[12px] leading-[18px] text-muted">Saves the video from where it is now, as it plays, including any ads. Nothing extra is requested from the site. Copy-protected video cannot be recorded.</p>
          <div className="flex gap-2">
            <Btn variant="primary" className="flex-1" disabled={!isHttp(activeTabUrl)} onClick={() => record(false)}>Record video</Btn>
            <Btn variant="secondary" className="flex-1" disabled={!isHttp(activeTabUrl)} onClick={() => record(true)}>Sound only</Btn>
          </div>
        </div>

        {/* ── This page ─────────────────────────────────────────────────── */}
        <SectionLabel right={probe?.ok ? <button type="button" onClick={() => runProbe(true)} className="text-[11px] text-muted hover:text-text" title="Read the qualities again">Refresh</button> : undefined}>Full file by quality</SectionLabel>
        <div className="mx-3 flex flex-col gap-3 rounded-[10px] bg-surface-2 p-3">
          {!isHttp(activeTabUrl) ? (
            <p className="text-[12px] leading-[18px] text-muted">Open a page with a video or song (YouTube, Vimeo, Instagram, SoundCloud and 1,800+ other sites) to see the qualities you can save.</p>
          ) : !tools ? (
            <div className="h-16 animate-pulse rounded-lg bg-surface-3" />
          ) : !ytReady ? (
            <>
              <p className="text-[12px] leading-[18px] text-text">Media tools are needed to list qualities and save video or audio.</p>
              <p className="text-[11px] leading-[16px] text-muted">Installs yt-dlp and ffmpeg into Dhurta's own folder after you confirm. Nothing runs until then.</p>
              {tools.canInstallYtdlp
                ? <Btn variant="primary" className="w-full" onClick={() => installTools(false)} disabled={installing}>Install media tools</Btn>
                : <p className="text-[11px] text-muted">Install yt-dlp and ffmpeg with your package manager, then reopen this panel.</p>}
            </>
          ) : probing && !probe?.ok ? (
            <div className="flex flex-col gap-2" role="status" aria-live="polite">
              <div className="flex gap-3">
                <div className="h-[54px] w-24 shrink-0 animate-pulse rounded-md bg-surface-3" />
                <div className="flex flex-1 flex-col gap-1.5 pt-1"><div className="h-3 w-4/5 animate-pulse rounded bg-surface-3" /><div className="h-3 w-1/2 animate-pulse rounded bg-surface-3" /></div>
              </div>
              <p className="text-[11px] text-muted">Reading available qualities…</p>
            </div>
          ) : probe && !probe.ok ? (
            <div className="flex flex-col gap-2">
              <p role="alert" className="text-[12px] leading-[18px] text-danger">{probe.error}</p>
              <div className="flex gap-2">
                <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => runProbe(true)}>Try again</Btn>
                {/403|Update yt-dlp|could not read/i.test(probe.error) && tools.canInstallYtdlp && (
                  <Btn variant="secondary" className="!h-7 !px-2.5" onClick={() => installTools(true)} disabled={installing}>Update yt-dlp</Btn>
                )}
              </div>
            </div>
          ) : probe?.ok ? (
            <>
              <div className="flex gap-3">
                {probe.thumbnail ? (
                  <div className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded-md bg-surface-3">
                    <img src={probe.thumbnail} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" draggable={false} />
                    {probe.duration && <span className="absolute bottom-0.5 right-0.5 rounded bg-obsidian/85 px-1 font-mono text-[9px] leading-[14px] text-text">{fmtTime(probe.duration)}</span>}
                  </div>
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-[12px] leading-[17px] text-text" title={probe.title}>{probe.title}</p>
                  <p className="mt-0.5 truncate text-[11px] leading-4 text-muted">{[probe.uploader, probe.site].filter(Boolean).join(' · ')}</p>
                </div>
              </div>

              <Segmented
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'video', label: `Video · ${probe.video.length}` },
                  { value: 'audio', label: `Audio · ${probe.audio.length}` },
                ]}
              />

              {options.length === 0 ? (
                <p className="text-[12px] text-muted">{tab === 'video' ? 'No video streams on this page.' : 'No separate audio on this page.'}</p>
              ) : (
                <ul className="-mx-1 flex flex-col">
                  {options.map(o => {
                    const key = o.kind === 'video' ? `v${o.height}` : o.id
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => start(o.kind === 'video' ? { kind: 'video', height: o.height } : { kind: 'audio', id: o.id })}
                          className="group flex h-10 w-full items-center gap-2 rounded-md px-2 text-left transition-colors duration-[120ms] hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                          title={`Download ${o.label}`}
                        >
                          <span className={`${o.kind === 'video' ? 'w-[72px]' : 'w-[118px]'} shrink-0 truncate font-mono text-[12px] text-text`}>{o.label}</span>
                          <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{o.detail}</span>
                          <span className="shrink-0 font-mono text-[11px] text-muted">{o.size ? `~${fmtBytes(o.size)}` : ''}</span>
                          <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-secondary group-hover:bg-secondary-tint">
                            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 1.5v7M3 5.5l3 3 3-3M2 10.5h8" /></svg>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}

              {!probe.hasFfmpeg && (
                <p className="text-[11px] leading-[16px] text-warning">
                  Without ffmpeg only lower qualities with sound and original audio are offered.{' '}
                  {tools.canInstallFfmpeg && <button type="button" className="underline hover:text-text" onClick={() => installTools(false)}>Install ffmpeg</button>}
                </p>
              )}
            </>
          ) : (
            <Btn variant="secondary" className="w-full" onClick={() => runProbe()}>Find video &amp; audio qualities</Btn>
          )}
          {ytReady && isHttp(activeTabUrl) && (
            <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-[16px] text-muted">
              <input type="checkbox" checked={useSignIn} onChange={e => { setUseSignIn(e.target.checked); setProbe(null) }} className="mt-0.5 h-3 w-3 accent-accent" />
              <span>Use my sign-in for this site. Needed for private or age-restricted video, but the site can link the download to your account.</span>
            </label>
          )}
        </div>

        {/* ── Downloads ─────────────────────────────────────────────────── */}
        {jobs.length > 0 && (
          <>
            <SectionLabel right={jobs.some(j => !ACTIVE.includes(j.state)) ? (
              <button type="button" onClick={async () => { await api().mediaClearJobs(); setJobs(prev => prev.filter(j => ACTIVE.includes(j.state))) }} className="text-[11px] text-muted hover:text-text">Clear finished</button>
            ) : undefined}>Downloads</SectionLabel>
            <ul className="mx-3 flex flex-col gap-2">
              {jobs.map(j => <JobRow key={j.id} job={j} />)}
            </ul>
          </>
        )}

        {/* ── Direct files ──────────────────────────────────────────────── */}
        <SectionLabel right={<button type="button" onClick={scan} disabled={scanning || !activeTabId} className="text-[11px] text-muted hover:text-text disabled:opacity-40">{scanning ? 'Scanning…' : 'Scan page'}</button>}>Files on this page</SectionLabel>
        {found.length === 0 ? (
          <p className="mx-3 text-[11px] leading-[16px] text-muted">Direct video and audio files (not streaming chunks) show up here as the page loads them. Scan to look for embedded players.</p>
        ) : (
          <ul className="mx-3 flex flex-col">
            {found.map(f => (
              <li key={f.url} className="flex h-10 items-center gap-2 rounded-md px-2 hover:bg-hover">
                <span className="w-10 shrink-0 font-mono text-[10px] uppercase text-muted">{f.isStream ? 'stream' : f.tag === 'audio' || f.mimeType?.startsWith('audio/') ? 'audio' : 'video'}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-text" title={f.url}>{fileName(f.url)}</span>
                {f.width && f.height ? <span className="shrink-0 font-mono text-[10px] text-muted">{f.height}p</span> : null}
                {f.isStream ? (
                  <Btn variant="ghost" className="!h-7 !px-2.5" disabled={!ytReady} title={ytReady ? 'Save this stream as a file' : 'Install media tools first'} onClick={() => start({ kind: 'stream', url: f.url }, activeTabTitle)}>Save</Btn>
                ) : (
                  <Btn variant="ghost" className="!h-7 !px-2.5" onClick={async () => { const r = await api().mediaDownload(f.url); flash(r?.ok ? 'Downloading — see Downloads' : `Failed: ${r?.error || 'unknown'}`, !!r?.ok) }}>Save</Btn>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* ── Tools ─────────────────────────────────────────────────────── */}
        <SectionLabel>Media tools</SectionLabel>
        <div className="mx-3 flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
          {([['yt-dlp', tools?.ytdlp], ['ffmpeg', tools?.ffmpeg]] as const).map(([name, st]) => (
            <div key={name} className="flex items-center gap-2 text-[12px]">
              <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${st?.installed ? 'bg-success' : 'bg-muted/60'}`} />
              <span className="font-mono text-text">{name}</span>
              <span className="ml-auto truncate font-mono text-[10px] text-muted">
                {!tools ? '…' : st?.installed ? `${st.version ?? 'ready'}${st.source === 'system' ? ' · system' : ''}` : 'not installed'}
              </span>
            </div>
          ))}
          {install && installing && (
            <div className="flex flex-col gap-1.5 pt-1" role="status" aria-live="polite">
              <div className="flex justify-between text-[10px] text-muted">
                <span>{install.stage === 'checking' ? 'Waiting for your approval…' : install.stage === 'extracting' ? 'Unpacking ffmpeg…' : `Downloading ${install.stage}`}</span>
                {(install.stage === 'yt-dlp' || install.stage === 'ffmpeg') && <span className="font-mono">{fmtBytes(install.received)}{install.total ? ` / ${fmtBytes(install.total)}` : ''}</span>}
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-surface-3">
                <div className={`h-full bg-accent transition-[width] duration-200 ${install.total ? '' : 'w-1/3 animate-dl-slide'}`} style={install.total ? { width: `${Math.min(100, ((install.received || 0) / install.total) * 100)}%` } : undefined} />
              </div>
            </div>
          )}
          {install?.stage === 'error' && <p role="alert" className="break-words text-[12px] text-danger">{install.message}</p>}
          {tools && !installing && (
            <div className="flex flex-wrap gap-2 pt-1">
              {(!tools.ytdlp.installed && tools.canInstallYtdlp) || (!tools.ffmpeg.installed && tools.canInstallFfmpeg)
                ? <Btn variant="primary" className="!h-7 !px-2.5" onClick={() => installTools(false)}>Install missing tools</Btn>
                : null}
              {tools.ytdlp.installed && tools.canInstallYtdlp && (
                <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => installTools(true)} title="Sites change often — a fresh yt-dlp fixes most download errors">Update yt-dlp</Btn>
              )}
              <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => api().mediaOpenDownloads()}>Open Downloads folder</Btn>
            </div>
          )}
        </div>
      </PanelBody>
    </Panel>
  )
}

function JobRow({ job }: { job: Job }) {
  const active = ACTIVE.includes(job.state)
  const status =
    job.state === 'starting' ? 'Starting…'
    : job.state === 'recording' ? [`Recording ${fmtTime((Date.now() - (job.startedAt ?? Date.now())) / 1000)}`, fmtBytes(job.bytes)].filter(Boolean).join(' · ')
    : job.state === 'processing' ? 'Finishing the file…'
    : job.state === 'downloading' ? [job.percent !== null ? `${job.percent.toFixed(0)}%` : '', job.speed ? `${fmtBytes(job.speed)}/s` : '', job.eta ? `${fmtTime(job.eta)} left` : ''].filter(Boolean).join(' · ') || 'Downloading…'
    : job.state === 'done' ? 'Saved to Downloads'
    : job.state === 'cancelled' ? 'Cancelled'
    : job.error || 'Failed'
  const tone = job.state === 'done' ? 'success' : job.state === 'error' ? 'danger' : job.state === 'cancelled' ? 'muted' : 'secondary'
  return (
    <li className="flex flex-col gap-1.5 rounded-[10px] bg-surface-2 p-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[12px] text-text" title={job.title}>{job.title}</p>
        <StatusPill tone={tone}>{job.label}</StatusPill>
        {active ? (
          <IconBtn label={job.state === 'recording' ? 'Stop and save' : 'Cancel download'} tone="danger" onClick={() => api().mediaCancel(job.id)}>{job.state === 'recording' ? '■' : '✕'}</IconBtn>
        ) : job.state === 'done' && job.file ? (
          <IconBtn label="Show in folder" onClick={() => api().mediaShowFile(job.file)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" /></svg>
          </IconBtn>
        ) : null}
      </div>
      {active && (
        <div className="h-1 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={job.percent ?? undefined} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={`h-full rounded-full ${job.state === 'processing' ? 'w-1/3 animate-dl-slide bg-secondary' : 'bg-accent transition-[width] duration-300'} ${job.percent === null && job.state !== 'processing' ? 'w-1/3 animate-dl-slide' : ''}`}
            style={job.state === 'downloading' && job.percent !== null ? { width: `${Math.max(2, job.percent)}%` } : undefined}
          />
        </div>
      )}
      <p className={`break-words text-[11px] leading-[16px] ${job.state === 'error' ? 'text-danger' : 'text-muted'}`}>{status}</p>
    </li>
  )
}
