import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { BridgePeerState } from '../../types'
import { Panel, PanelHeader, PanelBody, Btn, StatusPill } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta

type Mode = 'idle' | 'hosting' | 'connecting' | 'connected'

/** Figma "Connect" (2:1336): status hero, session rows and primary control — for the Dhurta tab bridge. */
export default function ConnectPanel({
  activeUrl,
  activeTitle,
  onNavigate,
}: {
  activeUrl: string
  activeTitle: string
  onNavigate: (url: string) => void
}) {
  const [mode, setMode] = useState<Mode>('idle')
  const [hostCode, setHostCode] = useState('')
  const [connectCode, setConnectCode] = useState('')
  const [peerState, setPeerState] = useState<BridgePeerState | null>(null)
  const [error, setError] = useState('')
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [since, setSince] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const [pushed, setPushed] = useState(false)

  const stopPoll = () => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }

  // When hosting, always push our current URL to connected peers who POST to us
  // (handled server-side in main process — nothing to do here)

  const startHosting = async () => {
    setError('')
    try {
      const { code } = await api().bridgeHost()
      setHostCode(code)
      setMode('hosting')
      setSince(Date.now())
    } catch (e: any) {
      setError('Could not start server: ' + e?.message)
    }
  }

  const stopHosting = async () => {
    await api().bridgeStop()
    setMode('idle')
    setHostCode('')
    setSince(null)
  }

  const startConnecting = async () => {
    if (connectCode.length !== 6) { setError('Enter the 6-digit code from the host.'); return }
    setError('')
    setMode('connecting')
    const result = await api().bridgePeek(connectCode)
    if (!result) {
      setError('Could not reach that browser. Make sure both are on the same machine and the code is correct.')
      setMode('idle')
      return
    }
    setPeerState(result)
    setMode('connected')
    setSince(Date.now())
    // Poll every 3 seconds for updates
    pollRef.current = setInterval(async () => {
      const s = await api().bridgePeek(connectCode)
      if (s) setPeerState(s)
    }, 3000)
  }

  const disconnect = () => {
    stopPoll()
    setMode('idle')
    setPeerState(null)
    setConnectCode('')
    setError('')
    setSince(null)
  }

  const pushMyUrl = useCallback(async () => {
    if (connectCode.length === 6 && activeUrl) {
      await api().bridgePush(connectCode, activeUrl, activeTitle)
      setPushed(true); setTimeout(() => setPushed(false), 2000)
    }
  }, [connectCode, activeUrl, activeTitle])

  useEffect(() => () => stopPoll(), [])
  useEffect(() => {
    if (since === null) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [since])

  const elapsed = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0
  const duration = [Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60].map(n => String(n).padStart(2, '0')).join(':')
  const canShare = !!activeUrl && !activeUrl.startsWith('dhurta://')

  return (
    <Panel>
      <PanelHeader title="Connect" icon={<Icon src="sidebar/connect" size={18} />} />

      <PanelBody className="flex flex-col gap-2">
        {/* Status hero (Figma 2:1343) */}
        <div className="flex min-h-[180px] flex-col gap-2 bg-info/10 p-6">
          {mode === 'hosting' ? (
            <>
              <p className="text-[18px] leading-6 text-info">Hosting session</p>
              <p className="text-[13px] leading-[19px] text-text">Enter this code in the other browser</p>
              <p className="select-all font-mono text-[28px] leading-9 tracking-[0.3em] text-info" aria-label={`Bridge code ${hostCode.split('').join(' ')}`}>{hostCode}</p>
              <StatusPill tone="info">Bridge · Waiting for peer</StatusPill>
            </>
          ) : mode === 'connected' && peerState ? (
            <>
              <p className="text-[18px] leading-6 text-info">Connected</p>
              <p className="truncate text-[13px] leading-[19px] text-text" title={peerState.title}>{peerState.title || 'Untitled page'}</p>
              <p className="truncate font-mono text-[13px] leading-[19px] text-info" title={peerState.url}>{peerState.url || '—'}</p>
              <StatusPill tone="info">Bridge · Code {connectCode}</StatusPill>
            </>
          ) : (
            <>
              <p className="text-[18px] leading-6 text-info">{mode === 'connecting' ? 'Connecting…' : 'Not connected'}</p>
              <p className="text-[13px] leading-[19px] text-text">Share tabs between two Dhurta windows</p>
              <p className="font-mono text-[13px] leading-[19px] text-info">Same machine or local network</p>
              <StatusPill tone="muted">Bridge · Idle</StatusPill>
            </>
          )}
        </div>

        {mode === 'idle' || mode === 'connecting' ? (
          <>
            <label className="flex h-10 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] text-text">Host code</span>
              <input
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={connectCode}
                onChange={e => setConnectCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={e => { if (e.key === 'Enter') startConnecting() }}
                aria-label="Six-digit host code"
                className="h-7 w-28 rounded-lg border-[0.5px] border-border bg-obsidian px-2 text-center font-mono text-[12px] tracking-[0.3em] text-text outline-none placeholder:text-muted focus:border-accent"
              />
            </label>
            <div className="flex flex-col gap-2 p-4">
              <Btn variant="primary" className="w-full" onClick={startConnecting} disabled={mode === 'connecting' || connectCode.length !== 6}>{mode === 'connecting' ? 'Connecting…' : 'Connect'}</Btn>
              <Btn variant="secondary" className="w-full" onClick={startHosting} disabled={mode === 'connecting'}>Host a session instead</Btn>
            </div>
          </>
        ) : (
          <>
            {mode === 'hosting' && <Row label="Shared tab" value={activeTitle || activeUrl || '—'} />}
            {mode === 'connected' && peerState && (
              <div className="flex h-10 items-center gap-2 px-3">
                <span className="min-w-0 flex-1 text-[12px] text-text">Their page</span>
                {peerState.url && !peerState.url.startsWith('dhurta://')
                  ? <button type="button" onClick={() => onNavigate(peerState.url)} className="font-mono text-[11px] text-secondary hover:text-text">Open ↗</button>
                  : <span className="font-mono text-[11px] text-muted">Internal page</span>}
              </div>
            )}
            <Row label="Session duration" value={duration} />
            <Row label="Updates" value={mode === 'hosting' ? 'Shared automatically' : 'Every 3 s'} />
            <div className="flex flex-col gap-2 p-4">
              {mode === 'connected' && (
                <Btn variant="secondary" className="w-full" onClick={pushMyUrl} disabled={!canShare}>{pushed ? 'Sent ✓' : 'Push my tab to host'}</Btn>
              )}
              <Btn variant="primary" className="w-full" onClick={mode === 'hosting' ? stopHosting : disconnect}>{mode === 'hosting' ? 'Stop hosting' : 'Disconnect'}</Btn>
            </div>
          </>
        )}

        {error && <div role="alert" className="mx-3 rounded-[10px] bg-danger/15 px-3 py-2 text-[12px] text-danger">{error}</div>}

        <p className="px-4 pb-4 text-[11px] leading-[16px] text-muted">One browser hosts and gets a 6-digit code; the other enters it to see and open the host's active tab.</p>
      </PanelBody>
    </Panel>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-10 items-center gap-2 px-3">
      <span className="shrink-0 text-[12px] text-text">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-muted" title={value}>{value}</span>
    </div>
  )
}
