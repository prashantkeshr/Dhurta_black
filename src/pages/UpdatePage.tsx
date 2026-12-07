import React, { useEffect, useState } from 'react'
import { Btn } from '../components/panels/PanelKit'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

// electron-updater's UpdateInfo subset we care about
interface UpdateInfo {
  version: string
  releaseDate?: string
  releaseNotes?: string | Array<{ version: string; note: string }> | null
}

interface ProgressInfo {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

type UpdateState = 'checking' | 'available' | 'downloading' | 'ready' | 'up-to-date' | 'error' | 'idle'

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function formatSpeed(bps: number) {
  if (bps < 1024) return `${bps} B/s`
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`
  return `${(bps / 1024 / 1024).toFixed(1)} MB/s`
}

function parseNotes(raw: UpdateInfo['releaseNotes']): string {
  if (!raw) return ''
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw.map(r => `**v${r.version}:** ${r.note}`).join('\n\n')
  return ''
}

// Very minimal markdown → HTML: bold, bullets, newlines
function renderNotes(md: string) {
  const html = md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^[-*] /gm, '• ')
    .replace(/\n/g, '<br/>')
  return { __html: html }
}

export default function UpdatePage() {
  const [state, setState] = useState<UpdateState>('idle')
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [progress, setProgress] = useState<ProgressInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)
  const [deferred, setDeferred] = useState(false)

  // Current installed version from package.json injected by Vite or from Electron
  const currentVersion: string = __APP_VERSION__

  useEffect(() => {
    if (!isElectron) return
    const api = (window as any).dhurta

    const onChecking  = ()                 => { setState('checking'); setError(null) }
    const onAvailable = (i: UpdateInfo)    => { setInfo(i); setState('available') }
    const onNotAvail  = ()                 => setState('up-to-date')
    const onProgress  = (p: ProgressInfo) => { setProgress(p); setState('downloading') }
    const onDownloaded= (i: UpdateInfo)    => { setInfo(i); setState('ready'); setProgress(null) }
    const onError     = (msg: string)      => { setError(msg); setState('error') }

    api.on('update:checking',    onChecking)
    api.on('update:available',   onAvailable)
    api.on('update:not-available', onNotAvail)
    api.on('update:progress',    onProgress)
    api.on('update:downloaded',  onDownloaded)
    api.on('update:error',       onError)

    return () => {
      api.off('update:checking',    onChecking)
      api.off('update:available',   onAvailable)
      api.off('update:not-available', onNotAvail)
      api.off('update:progress',    onProgress)
      api.off('update:downloaded',  onDownloaded)
      api.off('update:error',       onError)
    }
  }, [])

  const checkNow = () => {
    if (!isElectron) return
    setState('checking')
    setError(null)
    ;(window as any).dhurta.checkForUpdates?.().catch((e: Error) => {
      setState('error')
      setError(e.message)
    })
  }

  const install = () => {
    if (!isElectron) return
    setInstalling(true)
    ;(window as any).dhurta.installUpdate?.()
  }

  const notes = info ? parseNotes(info.releaseNotes) : ''

  const tone =
    state === 'error' ? 'danger' :
    state === 'up-to-date' || state === 'ready' ? 'success' :
    state === 'idle' ? 'muted' : 'accent'
  const TILE = {
    danger: 'bg-danger/15 text-danger', success: 'bg-success/15 text-success',
    accent: 'bg-accent/15 text-accent', muted: 'bg-surface-3 text-muted',
  }[tone]
  const glyph = state === 'error' ? '!' : state === 'up-to-date' ? '✓' : state === 'ready' ? '↻' : state === 'checking' ? '⟳' : '↓'

  const rows: [string, React.ReactNode][] = [
    ['Current version', `v${currentVersion}`],
    ...(info?.version && info.version !== currentVersion ? [['Available version', <span key="v" className="text-accent">v{info.version}</span>] as [string, React.ReactNode]] : []),
    ...(info?.releaseDate ? [['Release date', new Date(info.releaseDate).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })] as [string, React.ReactNode]] : []),
    ['Publisher', 'Dhurta.inc'],
    ['Update source', 'GitHub Releases · prashantkeshr/Dhurta_black'],
    ['Auto-update', 'On — checks every 4 hours'],
  ]

  return (
    <div className="h-full w-full overflow-auto bg-obsidian text-text">
      <div className="mx-auto flex max-w-[680px] flex-col gap-6 px-6 pb-20 pt-12">

        <header className="flex items-center gap-4">
          <img src="./dhurta-logo.png" alt="" className="h-14 w-14 object-contain" />
          <div>
            <h1 className="font-display text-[24px] font-medium leading-tight">Dhurta Developer Browser</h1>
            <p className="mt-1 font-mono text-[12px] text-muted">Dhurta.inc · v{currentVersion}</p>
          </div>
        </header>

        {/* Status card */}
        <section className="rounded-xl border-[0.5px] border-border bg-surface p-6" aria-live="polite">
          <div className="flex items-start gap-4">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[18px] ${TILE} ${state === 'checking' ? '[&>span]:animate-spin' : ''}`}>
              <span className="inline-block">{glyph}</span>
            </span>
            <div className="min-w-0 flex-1">
              {state === 'idle' && <>
                <p className="text-[15px] font-medium">Check for updates</p>
                <p className="mt-1 text-[13px] text-muted">Dhurta checks automatically every 4 hours. You can also check now.</p>
              </>}
              {state === 'checking' && <p className="pt-2.5 text-[14px] text-text-dim">Checking for updates…</p>}
              {state === 'up-to-date' && <>
                <p className="text-[15px] font-medium text-success">You’re up to date</p>
                <p className="mt-1 text-[13px] text-muted">v{currentVersion} is the latest version.</p>
              </>}
              {state === 'available' && <>
                <p className="text-[15px] font-medium text-accent">Update available — v{info?.version}</p>
                <p className="mt-1 text-[13px] text-muted">Downloading in the background…</p>
              </>}
              {state === 'downloading' && progress && <>
                <p className="text-[15px] font-medium text-accent">Downloading v{info?.version}</p>
                <p className="mt-1 font-mono text-[12px] text-muted">
                  {formatBytes(progress.transferred)} of {formatBytes(progress.total)} · {formatSpeed(progress.bytesPerSecond)}
                </p>
                <div className="mt-4 flex items-center gap-3">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
                    <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress.percent}%` }} />
                  </div>
                  <span className="w-10 text-right font-mono text-[12px] text-text-dim">{Math.round(progress.percent)}%</span>
                </div>
              </>}
              {state === 'ready' && <>
                <p className="text-[15px] font-medium text-success">v{info?.version} is ready to install</p>
                <p className="mt-1 text-[13px] text-muted">The update is downloaded. Restart Dhurta to finish installing.</p>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <Btn variant="primary" onClick={install} disabled={installing || deferred} className="h-9 px-4 text-[13px]">
                    {installing ? 'Restarting…' : 'Restart & install now'}
                  </Btn>
                  {!deferred ? (
                    <Btn variant="ghost" onClick={() => setDeferred(true)} className="h-9 px-4 text-[13px]"
                      title="The update installs automatically the next time you close Dhurta">
                      Install on next restart
                    </Btn>
                  ) : (
                    <span className="px-1 text-[13px] text-success">✓ Queued — installs when you close Dhurta</span>
                  )}
                </div>
              </>}
              {state === 'error' && <>
                <p className="text-[15px] font-medium text-danger">Update check failed</p>
                {error && <p className="mt-1 break-words font-mono text-[12px] text-muted">{error}</p>}
              </>}
            </div>
          </div>
          {(state === 'idle' || state === 'up-to-date' || state === 'error') && (
            <div className="mt-5 flex justify-end">
              <Btn variant={state === 'error' ? 'primary' : 'secondary'} onClick={checkNow} disabled={!isElectron} className="h-9 px-4 text-[13px]">
                {state === 'error' ? 'Try again' : 'Check now'}
              </Btn>
            </div>
          )}
        </section>

        {notes && (
          <section className="rounded-xl border-[0.5px] border-border bg-surface p-6">
            <h2 className="mb-3 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">What’s new in v{info?.version}</h2>
            <div className="text-[13px] leading-relaxed text-text-dim [&_strong]:text-text" dangerouslySetInnerHTML={renderNotes(notes)} />
          </section>
        )}

        <dl className="grid grid-cols-[160px_1fr] gap-y-2 border-t-[0.5px] border-border pt-5 text-[12px]">
          {rows.map(([k, v]) => (
            <React.Fragment key={k}>
              <dt className="text-muted">{k}</dt>
              <dd className="text-text-dim">{v}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
    </div>
  )
}
