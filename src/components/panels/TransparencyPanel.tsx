import React, { useCallback, useEffect, useState } from 'react'
import type { TransparencyData } from '../../types'
import { Panel, PanelHeader, PanelSearch, PanelBody, IconBtn, Btn, Toggle } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Status = 'idle' | 'loading' | 'done' | 'error'
type BlockedEvent = { url: string; type: string; timestamp: number }

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
function eventTitle(type: string) {
  if (type === 'script') return { label: 'Script blocked', tone: 'text-warning' }
  if (type === 'image' || type === 'ping' || type === 'beacon') return { label: 'Tracking pixel blocked', tone: 'text-purple' }
  if (type === 'xmlhttprequest' || type === 'fetch' || type === 'xhr') return { label: 'Tracker call blocked', tone: 'text-secondary' }
  return { label: 'Tracker blocked', tone: 'text-success' }
}
const shortUrl = (url: string) => { try { const u = new URL(url); return u.host + (u.pathname.length > 1 ? u.pathname : '') } catch { return url } }

/** Figma "Transparency" (2:1408): live privacy audit log, plus what Dhurta stores locally. */
export default function TransparencyPanel() {
  const [events, setEvents] = useState<BlockedEvent[]>([])
  const [query, setQuery] = useState('')
  const [live, setLive] = useState(true)
  const [data, setData] = useState<TransparencyData | null>(null)
  const [telemetry, setTelemetry] = useState(false)
  const [exportStatus, setExportStatus] = useState<Status>('idle')
  const [reportStatus, setReportStatus] = useState<Status>('idle')
  const [reportMsg, setReportMsg] = useState('')

  const loadData = useCallback(async () => {
    if (!isElectron) return
    try {
      const [d, tel] = await Promise.all([api().getTransparencyData(), api().getSetting('telemetry_enabled')])
      setData(d); setTelemetry(tel === 'true')
    } catch { /* ignore */ }
  }, [])

  useEffect(() => { loadData() }, [loadData])
  useEffect(() => {
    if (!isElectron || !live) return
    const pull = () => api().getBlockedLog().then(setEvents).catch(() => {})
    pull()
    const t = setInterval(pull, 2000)
    return () => clearInterval(t)
  }, [live])

  const handleExport = async () => {
    setExportStatus('loading')
    try {
      const json = await api().exportMyData()
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url; a.download = `dhurta-data-${new Date().toISOString().slice(0, 10)}.json`; a.click()
      URL.revokeObjectURL(url)
      setExportStatus('done'); setTimeout(() => setExportStatus('idle'), 3000)
    } catch { setExportStatus('error') }
  }
  const handleReport = async () => {
    setReportStatus('loading'); setReportMsg('')
    try {
      const r = await api().sendCrashReport()
      setReportStatus(r.success ? 'done' : 'error'); setReportMsg(r.success ? (r.url ?? '') : (r.error ?? 'Unknown error'))
    } catch (e) { setReportStatus('error'); setReportMsg(String(e)) }
  }
  const toggleTelemetry = async (v: boolean) => { setTelemetry(v); await api().setSetting('telemetry_enabled', v ? 'true' : 'false') }

  const q = query.trim().toLowerCase()
  const visible = [...events].reverse().filter(e => !q || `${e.url} ${eventTitle(e.type).label}`.toLowerCase().includes(q)).slice(0, 100)

  const stored: [string, string][] = data ? [
    ['Database size', `${data.dbSizeKb} KB`],
    ['History entries', String(data.history.count)],
    ['History encryption', data.history.sealed ? 'On, locked to your account' : 'On, key stored with the data'],
    ['Bookmarks', String(data.bookmarks.count)],
    ['Extensions', data.extensions.count ? `${data.extensions.count} · ${data.extensions.names.slice(0, 2).join(', ')}${data.extensions.count > 2 ? '…' : ''}` : '0'],
    ['Crash logs', String(data.crashLogs)],
  ] : []

  return (
    <Panel>
      <PanelHeader
        title="Transparency"
        icon={<Icon src="sidebar/log" size={18} />}
        actions={<IconBtn label={live ? 'Pause live log' : 'Resume live log'} onClick={() => setLive(v => !v)} active={!live}>{live ? '❚❚' : '▷'}</IconBtn>}
      />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search transparency…" />

      <PanelBody className="flex flex-col gap-2">
        <div className="flex h-10 items-center gap-2 px-3">
          <span className="min-w-0 flex-1 text-[12px] uppercase text-text">Privacy audit log</span>
          <span className={`font-mono text-[11px] ${live ? 'text-success' : 'text-muted'}`}>{live ? 'Live' : 'Paused'}</span>
        </div>

        {visible.length === 0 ? (
          <p className="px-3 pb-2 text-[11px] leading-[16px] text-muted">
            {events.length ? 'No events match your search.' : 'Ads and trackers blocked in normal tabs will appear here as they happen.'}
          </p>
        ) : visible.map((e, i) => {
          const t = eventTitle(e.type)
          return (
            <div key={`${e.timestamp}-${i}`} className="flex flex-col gap-2 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className={`min-w-0 flex-1 text-[12px] leading-[18px] ${t.tone}`}>{t.label}</span>
                <span className="font-mono text-[10px] leading-4 text-muted">{clock(e.timestamp)}</span>
              </div>
              <span className="truncate font-mono text-[11px] leading-[17px] text-muted" title={e.url}>{shortUrl(e.url)}</span>
            </div>
          )
        })}

        {!q && (
          <>
            <div className="mx-3 h-px bg-border" />
            <div className="flex h-10 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] uppercase text-text">Stored on this device</span>
              <IconBtn label="Refresh" onClick={loadData}>↺</IconBtn>
            </div>
            {stored.map(([k, v]) => (
              <div key={k} className="flex h-9 items-center gap-2 px-3">
                <span className="shrink-0 text-[12px] text-text">{k}</span>
                <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-muted" title={v}>{v}</span>
              </div>
            ))}
            <div className="flex min-h-10 items-center gap-2 px-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-[12px] leading-[18px] text-text">Send anonymous crash reports</span>
                <span className="text-[11px] leading-[16px] text-muted">Stack traces and version only — no URLs or identity.</span>
              </div>
              <Toggle checked={telemetry} onChange={toggleTelemetry} label="Send anonymous crash reports" />
            </div>
            <p className="px-3 text-[11px] leading-[16px] text-muted">Never stored: your real IP in Ghost mode, passwords or payment data, hardware IDs, or anything on remote servers.</p>
            <div className="flex flex-col gap-2 p-4">
              <Btn variant="primary" className="w-full" onClick={handleExport} disabled={exportStatus === 'loading'}>
                {exportStatus === 'loading' ? 'Preparing…' : exportStatus === 'done' ? 'Exported ✓' : exportStatus === 'error' ? 'Export failed — retry' : 'Export my data (JSON)'}
              </Btn>
              {data && data.crashLogs > 0 && (
                <Btn variant="secondary" className="w-full" onClick={handleReport} disabled={reportStatus === 'loading'}>
                  {reportStatus === 'loading' ? 'Sending…' : reportStatus === 'done' ? 'Crash report sent ✓' : reportStatus === 'error' ? 'Failed — retry' : `Send ${data.crashLogs} crash log${data.crashLogs === 1 ? '' : 's'}`}
                </Btn>
              )}
              {reportMsg && <p className={`break-all font-mono text-[10px] ${reportStatus === 'error' ? 'text-danger' : 'text-success'}`}>{reportMsg}</p>}
            </div>
          </>
        )}
      </PanelBody>
    </Panel>
  )
}
