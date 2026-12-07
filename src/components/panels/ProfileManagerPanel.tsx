import React, { useEffect, useState } from 'react'
import type { SecuritySettings } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, Btn, TextInput } from './PanelKit'
import Icon from '../ui/Icon'

interface Profile { id: string; name: string; createdAt: number }

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'
const DEFAULT_ID = '__default'

/** "Chrome 124 · Windows 11" for this machine, from the real user agent. */
function deviceLine() {
  const ua = navigator.userAgent
  const chrome = ua.match(/Chrome\/(\d+)/)?.[1]
  const os = /Windows NT 10/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS'
  return `${chrome ? `Chromium ${chrome}` : 'Chromium'} · ${os}`
}
const screenLine = () => `${window.screen.width}×${window.screen.height} / ${Intl.DateTimeFormat().resolvedOptions().timeZone}`

type Confirm = { kind: 'switch' | 'delete' | 'burn'; id?: string } | null

/** Figma "Profile Manager" (2:961): profile cards, fingerprint status, profile actions. */
export default function ProfileManagerPanel({ onOpenSecurity }: { onOpenSecurity: () => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [selected, setSelected] = useState(DEFAULT_ID)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [sec, setSec] = useState<SecuritySettings | null>(null)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const load = async () => { if (isElectron) try { setProfiles(await api().getProfiles()) } catch { /* ignore */ } }
  useEffect(() => {
    load()
    if (isElectron) api().getSecuritySettings().then(setSec).catch(() => {})
  }, [])

  async function create() {
    const n = name.trim()
    if (!n) return
    const p = await api().createProfile(n)
    setName(''); setCreating(false); await load(); setSelected(p.id)
  }
  async function doSwitch(id: string) {
    setConfirm(null)
    try { await api().switchProfile(id) } catch (e) { setMessage({ text: `Could not switch: ${String(e)}`, ok: false }) }
  }
  async function doDelete(id: string) {
    setConfirm(null)
    await api().deleteProfile(id)
    setSelected(DEFAULT_ID); load()
  }
  async function doBurn() {
    setConfirm(null)
    try { await api().burnSession(); setMessage({ text: 'Session burned. Restart Dhurta to begin fresh.', ok: true }) }
    catch (e) { setMessage({ text: String(e), ok: false }) }
  }

  const all: (Profile & { isDefault?: boolean })[] = [{ id: DEFAULT_ID, name: 'Default', createdAt: 0, isDefault: true }, ...profiles]
  const current = all.find(p => p.id === selected) ?? all[0]

  const protections = sec ? [sec.antiFingerprint, sec.blockWebRTC].filter(Boolean).length : 0
  const risk = !sec ? '—' : protections === 2 ? 'Low' : protections === 1 ? 'Medium' : 'High'
  const riskTone = risk === 'Low' ? 'text-success' : risk === 'Medium' ? 'text-warning' : risk === 'High' ? 'text-danger' : 'text-muted'

  return (
    <Panel>
      <PanelHeader
        title="Profile Manager"
        icon={<Icon src="sidebar/profile" size={18} />}
        actions={<IconBtn label="Burn current session" onClick={() => setConfirm({ kind: 'burn' })}>⌖</IconBtn>}
      />

      <div className="flex h-9 shrink-0 items-center px-3">
        <Btn variant="primary" className="h-8 flex-1" onClick={() => setCreating(v => !v)}>{creating ? 'Cancel' : '+ New profile'}</Btn>
      </div>

      {message && (
        <div role="status" className={`mx-3 mt-2 rounded-lg px-3 py-2 text-[12px] ${message.ok ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'}`}>{message.text}</div>
      )}

      <PanelBody>
        {creating && (
          <form className="flex gap-2 bg-surface-2 p-4" onSubmit={e => { e.preventDefault(); create() }}>
            <TextInput autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Profile name" aria-label="Profile name" className="flex-1" onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setCreating(false) } }} />
            <Btn type="submit" variant="secondary" disabled={!name.trim()}>Create</Btn>
          </form>
        )}

        {all.map(p => {
          const isSel = p.id === current.id
          return (
            <React.Fragment key={p.id}>
              <button
                type="button"
                onClick={() => { setSelected(p.id); setConfirm(null) }}
                aria-pressed={isSel}
                className={`flex w-full flex-col gap-2.5 p-4 text-left transition-colors ${isSel ? 'bg-surface-2' : 'hover:bg-surface-2/60'}`}
              >
                <span className="flex w-full items-center gap-2">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] ${p.isDefault ? 'bg-surface-3 text-accent' : 'bg-obsidian text-muted'}`}>
                    {p.name[0]?.toUpperCase() ?? '?'}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] leading-[19px] text-text">{p.name}</span>
                  {p.isDefault && <span className="shrink-0 rounded bg-success/15 px-1.5 py-0.5 font-mono text-[10px] leading-4 text-success">Active</span>}
                </span>
                {p.isDefault ? (
                  <>
                    <span className="text-[11px] leading-[17px] text-muted">{deviceLine()}</span>
                    <span className="font-mono text-[10px] leading-4 text-muted">{screenLine()}</span>
                  </>
                ) : (
                  <>
                    <span className="text-[11px] leading-[17px] text-muted">Separate history, bookmarks &amp; logins</span>
                    <span className="font-mono text-[10px] leading-4 text-muted">Created {new Date(p.createdAt).toLocaleDateString()}</span>
                  </>
                )}
              </button>
              <div className="h-px bg-border" />
            </React.Fragment>
          )
        })}

        <StatRow label="Fingerprint risk" value={risk} tone={riskTone} />
        <StatRow label="WebRTC" value={!sec ? '—' : sec.blockWebRTC ? 'Protected' : 'Exposed'} tone={sec?.blockWebRTC ? 'text-success' : 'text-warning'} />
        <StatRow label="Canvas fingerprint" value={!sec ? '—' : sec.antiFingerprint ? 'Noise applied' : 'Unprotected'} tone={sec?.antiFingerprint ? 'text-muted' : 'text-warning'} />

        <div className="flex flex-col gap-2 p-4">
          {confirm ? (
            <div className="flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
              <p className="text-[12px] leading-[18px] text-text">
                {confirm.kind === 'switch' && `Switch to “${current.name}”? Dhurta will restart.`}
                {confirm.kind === 'delete' && `Delete “${current.name}”? Its data cannot be recovered.`}
                {confirm.kind === 'burn' && 'Burn this session? All cookies, cache and storage are cleared.'}
              </p>
              <div className="flex gap-2">
                <Btn
                  variant={confirm.kind === 'switch' ? 'primary' : 'danger'}
                  className="flex-1"
                  onClick={() => confirm.kind === 'switch' ? doSwitch(current.id) : confirm.kind === 'delete' ? doDelete(current.id) : doBurn()}
                >{confirm.kind === 'switch' ? 'Restart & switch' : confirm.kind === 'delete' ? 'Delete' : 'Burn session'}</Btn>
                <Btn variant="ghost" className="flex-1" onClick={() => setConfirm(null)}>Cancel</Btn>
              </div>
            </div>
          ) : (
            <>
              {!current.isDefault && <Btn variant="primary" className="w-full" onClick={() => setConfirm({ kind: 'switch' })}>Switch to this profile</Btn>}
              <Btn variant="secondary" className="w-full" onClick={onOpenSecurity}>Edit fingerprint</Btn>
              {current.isDefault
                ? <Btn variant="danger" className="w-full" onClick={() => setConfirm({ kind: 'burn' })}>Burn current session</Btn>
                : <Btn variant="danger" className="w-full" onClick={() => setConfirm({ kind: 'delete' })}>Delete profile</Btn>}
            </>
          )}
        </div>
      </PanelBody>
    </Panel>
  )
}

function StatRow({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="flex h-9 items-center gap-2 px-3">
      <span className="min-w-0 flex-1 text-[12px] text-text">{label}</span>
      <span className={`font-mono text-[11px] ${tone}`}>{value}</span>
    </div>
  )
}
