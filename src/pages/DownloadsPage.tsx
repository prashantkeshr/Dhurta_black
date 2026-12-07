import React, { useEffect, useRef, useState } from 'react'
import type { Download } from '../types'
import { PageShell, PageSearch, SectionLabel, RowIconBtn, PageEmpty } from './PageKit'
import { Btn } from '../components/panels/PanelKit'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

function fmtBytes(b: number) {
  if (!b || b <= 0) return '0 B'
  const k = 1024, s = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(b) / Math.log(k))
  return `${(b / Math.pow(k, i)).toFixed(1)} ${s[i]}`
}

function fmtDate(ts: number) {
  const d = new Date(ts), now = new Date()
  if (d.toDateString() === now.toDateString()) return `Today ${d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}`
  const yest = new Date(now.getTime() - 86400000)
  if (d.toDateString() === yest.toDateString()) return `Yesterday ${d.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function getExt(f: string) { return (f || '').split('.').pop()?.toLowerCase() ?? '' }

/** File-type hue from the design palette (as a CSS colour). */
function extColor(ext: string) {
  const v = (name: string) => `rgb(var(--color-${name}))`
  if (['png','jpg','jpeg','gif','webp','svg','avif'].includes(ext)) return v('success')
  if (['mp4','webm','mkv','avi','mov'].includes(ext)) return v('info')
  if (['mp3','wav','ogg','flac','aac','m4a'].includes(ext)) return v('purple')
  if (ext === 'pdf') return v('danger')
  if (['zip','rar','7z','tar','gz','xpi','crx'].includes(ext)) return v('warning')
  if (['exe','msi','apk','dmg'].includes(ext)) return v('danger')
  if (['js','ts','py','go','rs','cpp','html','css','json'].includes(ext)) return v('secondary')
  return v('accent')
}

export default function DownloadsPage() {
  const [downloads, setDownloads]   = useState<Download[]>([])
  const [query, setQuery]           = useState('')
  const [savePath, setSavePath]     = useState('')
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = () =>
    api().getDownloads().then(list => setDownloads(list ?? [])).catch(() => {})

  useEffect(() => {
    if (!isElectron) return
    refresh()
    api().getDownloadDefaultPath().then(setSavePath).catch(() => {})

    const onStart  = (d: Download) =>
      setDownloads(prev => [d, ...prev.filter(x => x.id !== d.id)].slice(0, 200))
    const onUpdate = (u: Partial<Download> & { id: string }) =>
      setDownloads(prev => prev.map(d => d.id === u.id ? { ...d, ...u } : d))
    const onDone   = (u: Partial<Download> & { id: string; state: string }) =>
      setDownloads(prev => prev.map(d =>
        d.id === u.id
          ? { ...d, ...u, percent: u.state === 'completed' ? 100 : (d.percent ?? 0) }
          : d
      ))

    api().on('download:start',  onStart as never)
    api().on('download:update', onUpdate as never)
    api().on('download:done',   onDone as never)

    return () => {
      api().off('download:start',  onStart as never)
      api().off('download:update', onUpdate as never)
      api().off('download:done',   onDone as never)
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [])

  useEffect(() => {
    const hasActive = downloads.some(d => d.state === 'progressing')
    if (hasActive && !pollRef.current) pollRef.current = setInterval(refresh, 600)
    else if (!hasActive && pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }, [downloads])

  const clearDone = async () => {
    const remaining = await api().clearDownloads()
    setDownloads(remaining ?? [])
  }

  const changeSavePath = async () => {
    const chosen = await api().setDownloadDefaultPath()
    if (chosen) setSavePath(chosen)
  }

  const filtered = query
    ? downloads.filter(d => d.filename.toLowerCase().includes(query.toLowerCase()))
    : downloads

  const active    = filtered.filter(d => d.state === 'progressing' || d.state === 'paused')
  const completed = filtered.filter(d => d.state === 'completed')
  const failed    = filtered.filter(d => d.state === 'cancelled' || d.state === 'interrupted')

  const handleRemove = async (id: string) => {
    const remaining = await api().removeDownload(id)
    setDownloads(remaining ?? [])
  }

  // Row asks for confirmation inline before calling this
  const handleDeleteFile = async (id: string) => {
    const remaining = await api().deleteDownloadFile(id)
    setDownloads(remaining ?? [])
  }

  const downloading = active.some(d => d.state === 'progressing')

  return (
    <PageShell
      icon="sidebar/downloads"
      title="Downloads"
      subtitle={`${active.length > 0 ? `${active.length} active · ` : ''}${downloads.length} total`}
      search={<PageSearch value={query} onChange={setQuery} placeholder="Search downloads" />}
      actions={<>
        {downloading && (
          <span className="flex items-center gap-1.5 text-[12px] text-accent">
            <span className="relative flex h-2 w-2">
              <span className="absolute h-2 w-2 animate-ping rounded-full bg-accent opacity-50" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
            </span>
            Downloading
          </span>
        )}
        {completed.length > 0 && <Btn variant="ghost" onClick={clearDone}>Clear completed</Btn>}
      </>}
      footer={<>
        <span className="text-[12px] text-muted">Save location</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-text-dim" title={savePath}>{savePath || '—'}</span>
        <Btn variant="ghost" onClick={changeSavePath} disabled={!isElectron}>Change…</Btn>
      </>}
    >
      {downloads.length === 0 && (
        <PageEmpty icon="sidebar/downloads" title="No downloads yet" hint="Files you download appear here with live progress." />
      )}
      {downloads.length > 0 && filtered.length === 0 && (
        <PageEmpty icon="sidebar/downloads" title={`Nothing matches “${query}”`} />
      )}

      {active.length > 0 && (
        <section className="mb-6">
          <SectionLabel count={active.length}>Active</SectionLabel>
          <div className="flex flex-col gap-2">
            {active.map(d => (
              <DownloadRow key={d.id} d={d} onRemove={handleRemove} onDeleteFile={handleDeleteFile}
                onPause={() => api().pauseDownload(d.id)}
                onResume={() => api().resumeDownload(d.id)}
                onCancel={() => { api().cancelDownload(d.id); setDownloads(prev => prev.map(x => x.id === d.id ? { ...x, state: 'cancelled' } : x)) }} />
            ))}
          </div>
        </section>
      )}

      {completed.length > 0 && (
        <section className="mb-6">
          <SectionLabel count={completed.length}>Completed</SectionLabel>
          <div className="flex flex-col gap-1">
            {completed.map(d => <DownloadRow key={d.id} d={d} onRemove={handleRemove} onDeleteFile={handleDeleteFile} />)}
          </div>
        </section>
      )}

      {failed.length > 0 && (
        <section>
          <SectionLabel count={failed.length}>Failed or cancelled</SectionLabel>
          <div className="flex flex-col gap-1">
            {failed.map(d => <DownloadRow key={d.id} d={d} onRemove={handleRemove} onDeleteFile={handleDeleteFile} />)}
          </div>
        </section>
      )}
    </PageShell>
  )
}

interface RowProps {
  d: Download
  onRemove(id: string): void
  onDeleteFile(id: string): void
  onPause?(): void
  onResume?(): void
  onCancel?(): void
}

function DownloadRow({ d, onRemove, onDeleteFile, onPause, onResume, onCancel }: RowProps) {
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const isActive   = d.state === 'progressing'
  const isPaused   = d.state === 'paused'
  const isDone     = d.state === 'completed'
  const isFailed   = d.state === 'cancelled' || d.state === 'interrupted'
  const isRunning  = isActive || isPaused

  const ext   = getExt(d.filename)
  const color = isFailed ? 'rgb(var(--color-muted))' : extColor(ext)
  const pct   = d.percent >= 0 ? d.percent : (d.totalBytes > 0 ? Math.round(d.receivedBytes / d.totalBytes * 100) : null)
  const stop  = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn() }

  return (
    <div
      onClick={() => isDone && d.savePath && api().openDownloadItem(d.id)}
      className={[
        'group flex items-center gap-4 rounded-[10px] px-3 py-2.5 transition-colors',
        isRunning ? 'border-[0.5px] border-border bg-surface' : '',
        isDone ? 'cursor-pointer hover:bg-surface-2' : '',
        isFailed ? 'opacity-70 hover:opacity-100' : '',
      ].join(' ')}
    >
      {/* File-type tile */}
      <div className="relative flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg"
        style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}>
        <span className="text-[13px] leading-none">{isDone ? '✓' : isFailed ? '✕' : isPaused ? '❚❚' : '↓'}</span>
        {ext && <span className="mt-0.5 font-mono text-[8px] font-semibold uppercase leading-none">{ext.slice(0, 4)}</span>}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <p className="truncate text-[13px] text-text" title={d.filename}>{d.filename || 'Unnamed file'}</p>
          <span className={[
            'shrink-0 font-mono text-[11px]',
            isActive ? 'text-accent' : isPaused ? 'text-warning' : isDone ? 'text-success' : 'text-danger',
          ].join(' ')}>
            {isActive && (pct !== null ? `${pct}%` : '…')}
            {isPaused && 'Paused'}
            {isDone && 'Done'}
            {isFailed && (d.state === 'cancelled' ? 'Cancelled' : 'Failed')}
          </span>
        </div>

        <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-muted">
          {isRunning && <span>{fmtBytes(d.receivedBytes)}{d.totalBytes > 0 ? ` / ${fmtBytes(d.totalBytes)}` : ''}</span>}
          {isActive && d.speed && d.speed > 0 && <span className="text-accent">{fmtBytes(d.speed)}/s</span>}
          {isActive && d.speed && d.speed > 0 && d.totalBytes > 0 && (() => {
            const secs = Math.ceil((d.totalBytes - d.receivedBytes) / d.speed)
            const eta = secs < 60 ? `${secs}s` : secs < 3600 ? `${Math.ceil(secs / 60)}m` : `${Math.ceil(secs / 3600)}h`
            return <span>{eta} left</span>
          })()}
          {isDone && d.savePath && <span className="min-w-0 flex-1 truncate" title={d.savePath}>{d.savePath}</span>}
          {(isDone || isFailed) && <span className="shrink-0">{fmtDate(d.startTime)}</span>}
        </div>

        {isRunning && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
            {pct !== null ? (
              <div className="h-full rounded-full transition-[width] duration-200"
                style={{ width: `${pct}%`, background: isPaused ? 'rgb(var(--color-warning))' : color }} />
            ) : (
              <div className="h-full w-1/3 rounded-full" style={{ background: color, animation: 'dl-slide 1.2s ease-in-out infinite' }} />
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {confirmDelete ? (
          <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
            <span className="text-[12px] text-danger">Delete file from disk?</span>
            <Btn variant="ghost" onClick={() => setConfirmDelete(false)}>Keep</Btn>
            <Btn variant="danger" onClick={() => { setConfirmDelete(false); onDeleteFile(d.id) }}>Delete</Btn>
          </div>
        ) : (
          <>
            {isActive && onPause && <RowIconBtn title="Pause" onClick={stop(onPause)}>❚❚</RowIconBtn>}
            {isPaused && onResume && <RowIconBtn title="Resume" tone="accent" onClick={stop(onResume)}>▶</RowIconBtn>}
            {isRunning && onCancel && <RowIconBtn title="Cancel" tone="danger" onClick={stop(onCancel)}>✕</RowIconBtn>}
            {isDone && d.savePath && <RowIconBtn title="Open file" tone="accent" onClick={stop(() => api().openDownloadItem(d.id))}>↗</RowIconBtn>}
            {(isDone || isFailed) && d.savePath && <RowIconBtn title="Show in folder" onClick={stop(() => api().showDownloadInFolder(d.id))}><svg width="13" height="11" viewBox="0 0 13 11" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"><path d="M1 9.5V2h3.5L6 3.5h6v6H1z" /></svg></RowIconBtn>}
            {(isDone || isFailed) && (
              <span className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                <RowIconBtn title="Remove from list" onClick={stop(() => onRemove(d.id))}>⌫</RowIconBtn>
                {d.savePath && <RowIconBtn title="Delete file from disk" tone="danger" onClick={stop(() => setConfirmDelete(true))}><svg width="10" height="12" viewBox="0 0 10 12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"><path d="M1 3h8M3.5 3V1.5h3V3M2 3l.6 7.5h4.8L8 3" /></svg></RowIconBtn>}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  )
}
