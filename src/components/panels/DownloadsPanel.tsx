import React, { useEffect, useRef, useState } from 'react'
import type { Download } from '../../types'
import { Panel, PanelHeader, PanelSearch, PanelBody, IconBtn, EmptyState } from './PanelKit'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

function fmtBytes(bytes: number) {
  if (!bytes || bytes <= 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'kB', 'MB', 'GB']
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)))
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`
}

function fmtEta(received: number, total: number, speed: number) {
  if (!speed || speed <= 0 || total <= 0) return ''
  const secs = Math.ceil((total - received) / speed)
  if (secs <= 0) return ''
  if (secs < 60) return `${secs} second${secs === 1 ? '' : 's'} left`
  if (secs < 3600) { const m = Math.ceil(secs / 60); return `${m} minute${m === 1 ? '' : 's'} left` }
  const h = Math.ceil(secs / 3600); return `${h} hour${h === 1 ? '' : 's'} left`
}

/** Figma "Downloads" (2:1148): Active card with progress, Completed list with status lines. */
export default function DownloadsPanel() {
  const [downloads, setDownloads] = useState<Download[]>([])
  const [query, setQuery] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = () => {
    if (!isElectron) return
    api().getDownloads().then(list => setDownloads(list ?? [])).catch(() => {})
  }

  useEffect(() => {
    if (!isElectron) return
    refresh()
    const onStart = (d: Download) => setDownloads(prev => [d, ...prev.filter(x => x.id !== d.id)].slice(0, 50))
    const onUpdate = (u: Partial<Download> & { id: string }) => setDownloads(prev => prev.map(d => d.id === u.id ? { ...d, ...u } : d))
    const onDone = (u: Partial<Download> & { id: string; state: string }) =>
      setDownloads(prev => prev.map(d => d.id === u.id ? { ...d, ...u, percent: u.state === 'completed' ? 100 : (d.percent ?? 0), speed: 0 } : d))
    api().on('download:start', onStart as never)
    api().on('download:update', onUpdate as never)
    api().on('download:done', onDone as never)
    return () => {
      api().off('download:start', onStart as never)
      api().off('download:update', onUpdate as never)
      api().off('download:done', onDone as never)
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const hasActive = downloads.some(d => d.state === 'progressing')
    if (hasActive && !pollRef.current) pollRef.current = setInterval(refresh, 800)
    else if (!hasActive && pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }, [downloads])

  const handleClear = async () => setDownloads((await api().clearDownloads()) ?? [])
  const handleRemove = async (id: string) => setDownloads((await api().removeDownload(id)) ?? [])
  const handleDeleteFile = async (id: string) => { setConfirmDelete(null); setDownloads((await api().deleteDownloadFile(id)) ?? []) }
  const handleCancel = (id: string) => {
    api().cancelDownload(id)
    setDownloads(prev => prev.map(d => d.id === id ? { ...d, state: 'cancelled' as const } : d))
  }

  const q = query.trim().toLowerCase()
  const visible = q ? downloads.filter(d => d.filename.toLowerCase().includes(q) || d.url.toLowerCase().includes(q)) : downloads
  const active = visible.filter(d => d.state === 'progressing' || d.state === 'paused')
  const finished = visible.filter(d => d.state !== 'progressing' && d.state !== 'paused')

  return (
    <Panel>
      <PanelHeader
        title="Downloads"
        actions={<>
          {isElectron && <IconBtn label="Change download folder" onClick={() => api().setDownloadDefaultPath()}>⌖</IconBtn>}
          {downloads.some(d => d.state !== 'progressing' && d.state !== 'paused') && (
            <IconBtn label="Clear finished downloads from the list" onClick={handleClear}>⌫</IconBtn>
          )}
        </>}
      />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search downloads…" />
      <PanelBody className="pb-3">
        {downloads.length === 0 ? (
          <EmptyState title="No downloads yet" hint="Files save to your Downloads folder and show up here with live progress." />
        ) : visible.length === 0 ? (
          <EmptyState title="No matches" hint={`No download matches “${query}”.`} />
        ) : (
          <>
            {active.length > 0 && (
              <>
                <GroupHeader label="Active" right={<span className="font-mono text-[11px] text-secondary">{active.length}</span>} />
                <div className="flex flex-col gap-2">
                  {active.map(d => {
                    const pct = d.percent >= 0 ? d.percent : -1
                    const paused = d.state === 'paused'
                    return (
                      <div key={d.id} className="flex flex-col gap-2 bg-surface-2 p-4">
                        <p className="truncate text-[13px] leading-[19px] text-text" title={d.filename}>↓&nbsp;&nbsp;{d.filename}</p>
                        <p className="truncate text-[11px] leading-[17px] text-muted">
                          {d.totalBytes > 0 ? `${fmtBytes(d.receivedBytes)} of ${fmtBytes(d.totalBytes)}` : fmtBytes(d.receivedBytes)}
                          {paused ? ' · Paused' : fmtEta(d.receivedBytes, d.totalBytes, d.speed ?? 0) ? ` · ${fmtEta(d.receivedBytes, d.totalBytes, d.speed ?? 0)}` : ''}
                        </p>
                        <div className="h-[3px] w-full overflow-hidden bg-border" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct >= 0 ? pct : undefined}>
                          {pct >= 0
                            ? <div className={`h-full transition-[width] duration-200 ${paused ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
                            : <div className="h-full w-1/4 animate-dl-slide bg-accent" />}
                        </div>
                        <div className="flex h-8 items-center gap-2 pl-3">
                          <span className="min-w-0 flex-1 truncate text-[12px] text-text">{paused ? 'Paused' : (d.speed ? `${fmtBytes(d.speed)}/s` : 'Starting…')}</span>
                          {paused
                            ? <IconBtn label="Resume" onClick={() => api().resumeDownload(d.id)}>▶</IconBtn>
                            : <IconBtn label="Pause" onClick={() => api().pauseDownload(d.id)}>Ⅱ</IconBtn>}
                          <IconBtn label="Cancel download" tone="danger" onClick={() => handleCancel(d.id)}>×</IconBtn>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            {finished.length > 0 && (
              <>
                <GroupHeader label="Completed" right={<span className="font-mono text-[11px] text-muted">{relativeDay(finished[0].startTime)}</span>} />
                {finished.map(d => {
                  const ok = d.state === 'completed'
                  return (
                    <div key={d.id} className="group mx-1 rounded-md px-2 py-1 transition-colors duration-[120ms] hover:bg-surface-2">
                      <div className="flex h-8 items-center gap-2">
                        <button
                          type="button"
                          disabled={!ok}
                          onClick={() => api().openDownloadItem(d.id)}
                          title={ok ? `Open ${d.filename}` : d.filename}
                          className="min-w-0 flex-1 truncate text-left text-[12px] text-text disabled:cursor-default"
                        >{d.filename}</button>
                        <span className="shrink-0 font-mono text-[11px] text-muted group-hover:hidden">{fmtBytes(d.totalBytes || d.receivedBytes)}</span>
                        <span className="hidden shrink-0 items-center group-hover:flex">
                          {ok && <IconBtn label="Show in folder" onClick={() => api().showDownloadInFolder(d.id)}>⌖</IconBtn>}
                          {ok && <IconBtn label="Delete file from disk" tone="danger" onClick={() => setConfirmDelete(d.id)}>⌫</IconBtn>}
                          <IconBtn label="Remove from list" onClick={() => handleRemove(d.id)}>×</IconBtn>
                        </span>
                      </div>
                      {confirmDelete === d.id ? (
                        <div className="flex h-7 items-center gap-2 text-[12px]">
                          <span className="min-w-0 flex-1 text-danger">Delete this file from disk?</span>
                          <button type="button" onClick={() => handleDeleteFile(d.id)} className="font-mono text-[11px] text-danger hover:underline">Delete</button>
                          <button type="button" onClick={() => setConfirmDelete(null)} className="font-mono text-[11px] text-muted hover:text-text">Keep</button>
                        </div>
                      ) : (
                        <div className="flex h-7 items-center gap-2">
                          <span className={`min-w-0 flex-1 truncate text-[12px] ${ok ? 'text-text' : 'text-danger'}`}>
                            {ok ? '✓ Download complete' : d.state === 'cancelled' ? '× Cancelled' : '! Failed — connection interrupted'}
                          </span>
                          {ok && (
                            <button type="button" onClick={() => api().openDownloadItem(d.id)} className="shrink-0 font-mono text-[11px] text-success hover:underline">Open&nbsp;&nbsp;↗</button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}
          </>
        )}
      </PanelBody>
    </Panel>
  )
}

function GroupHeader({ label, right }: { label: string; right?: React.ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-2 px-3">
      <span className="min-w-0 flex-1 text-[12px] uppercase text-text">{label}</span>
      {right}
    </div>
  )
}

function relativeDay(ms: number) {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  if (ms >= start.getTime()) return 'Today'
  if (ms >= start.getTime() - 86400000) return 'Yesterday'
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
