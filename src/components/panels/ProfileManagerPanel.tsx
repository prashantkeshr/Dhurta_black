import React, { useEffect, useState } from 'react'
import type { BrowserProfile, SecuritySettings } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, Btn, TextInput } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'
const FALLBACK: BrowserProfile = { id: 'default', name: 'Default', createdAt: 0, color: '#BEDE91', running: true, current: true }

/** "Chrome 156 · Windows 11" for this machine, from the real user agent. */
function deviceLine() {
  const ua = navigator.userAgent
  const chrome = ua.match(/Chrome\/(\d+)/)?.[1]
  const os = /Windows NT 10/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS'
  return `${chrome ? `Chromium ${chrome}` : 'Chromium'} · ${os}`
}
const screenLine = () => `${window.screen.width}×${window.screen.height} / ${Intl.DateTimeFormat().resolvedOptions().timeZone}`

type Confirm = 'delete' | 'burn' | null

/** Set before opening the panel to land on the “new profile” form. */
export const NEW_PROFILE_KEY = 'dhurta-new-profile'

/** Figma "Profile Manager" (2:961): profile cards, fingerprint status, profile actions. */
export default function ProfileManagerPanel({ onOpenSecurity }: { onOpenSecurity: () => void }) {
  const [profiles, setProfiles] = useState<BrowserProfile[]>([FALLBACK])
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(() => { const v = sessionStorage.getItem(NEW_PROFILE_KEY); sessionStorage.removeItem(NEW_PROFILE_KEY); return !!v })
  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [sec, setSec] = useState<SecuritySettings | null>(null)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const load = async () => { if (isElectron) try { setProfiles(await api().getProfiles()) } catch { /* ignore */ } }
  useEffect(() => {
    load()
    if (isElectron) api().getSecuritySettings().then(setSec).catch(() => {})
    // Profiles open and close in other windows.
    const again = () => load(), startNew = () => { sessionStorage.removeItem(NEW_PROFILE_KEY); setCreating(true) }
    const timer = setInterval(again, 2000)
    window.addEventListener('dhurta:newProfile', startNew)
    return () => { clearInterval(timer); window.removeEventListener('dhurta:newProfile', startNew) }
  }, [])

  async function create() {
    const n = name.trim()
    if (!n) return
    try {
      const p = await api().createProfile(n)
      setName(''); setCreating(false); await load(); setSelected(p.id)
      await open(p)
    } catch (e) { setMessage({ text: String(e), ok: false }) }
  }
  async function open(p: BrowserProfile) {
    setMessage({ text: p.running ? `Showing the “${p.name}” window.` : `Opening “${p.name}” in its own window…`, ok: true })
    setTimeout(() => setMessage(null), 5000)
    await api().openProfile(p.id)
  }
  async function rename(p: BrowserProfile, to: string) {
    setRenaming(null)
    if (!to.trim() || to.trim() === p.name) return
    await api().renameProfile(p.id, to)
    await load()
    window.dispatchEvent(new Event('dhurta:profilesChanged'))
  }
  async function doDelete(id: string) {
    setConfirm(null)
    const p = profiles.find(x => x.id === id)
    setMessage({ text: `Deleting “${p?.name}”…`, ok: true })
    const r = await api().deleteProfile(id)
    if (!r.ok) setMessage({ text: r.error ?? 'Could not delete the profile.', ok: false })
    else { setSelected(null); setMessage({ text: `“${p?.name}” is deleted, with all its history and logins.`, ok: true }) }
    load()
  }
  async function doBurn() {
    setConfirm(null)
    try { await api().burnSession(); setMessage({ text: 'Session burned. Restart Dhurta to begin fresh.', ok: true }) }
    catch (e) { setMessage({ text: String(e), ok: false }) }
  }

  const all = profiles
  const current = all.find(p => p.id === selected) ?? all.find(p => p.current) ?? all[0]

  const protections = sec ? [sec.antiFingerprint, sec.blockWebRTC].filter(Boolean).length : 0
  const risk = !sec ? '—' : protections === 2 ? 'Low' : protections === 1 ? 'Medium' : 'High'
  const riskTone = risk === 'Low' ? 'text-success' : risk === 'Medium' ? 'text-warning' : risk === 'High' ? 'text-danger' : 'text-muted'

  return (
    <Panel>
      <PanelHeader
        title="Profile Manager"
        icon={<Icon src="sidebar/profile" size={18} />}
        actions={<IconBtn label="Burn current session" onClick={() => setConfirm('burn')}>⌖</IconBtn>}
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
                onClick={() => { setSelected(p.id); setConfirm(null); setRenaming(null) }}
                onDoubleClick={() => { if (!p.current) open(p) }}
                aria-pressed={isSel}
                className={`flex w-full flex-col gap-2.5 p-4 text-left transition-colors ${isSel ? 'bg-surface-2' : 'hover:bg-surface-2/60'}`}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold" style={{ background: p.color, color: '#0D1015' }}>
                    {[...p.name][0]?.toUpperCase() ?? '?'}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] leading-[19px] text-text">{p.name}</span>
                  {(p.current || p.running) && <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 ${p.current ? 'bg-success/15 text-success' : 'bg-surface-3 text-muted'}`}>{p.current ? 'This window' : 'Open'}</span>}
                </span>
                {p.current ? (
                  <>
                    <span className="text-[11px] leading-[17px] text-muted">{deviceLine()}</span>
                    <span className="font-mono text-[10px] leading-4 text-muted">{screenLine()}</span>
                  </>
                ) : (
                  <>
                    <span className="text-[11px] leading-[17px] text-muted">Own window, logins, history &amp; extensions</span>
                    {p.createdAt > 0 && <span className="font-mono text-[10px] leading-4 text-muted">Created {new Date(p.createdAt).toLocaleDateString()}</span>}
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
              {confirm === 'burn' && <p className="text-[12px] leading-[18px] text-text">Burn this session? All cookies, cache and storage are cleared. History and bookmarks stay.</p>}
              {confirm === 'delete' && (
                <div className="text-[12px] leading-[18px] text-text">
                  <p className="font-semibold">Delete “{current.name}” and all its history?</p>
                  <p className="mt-1.5">This deletes for good:</p>
                  <ul className="mt-0.5 list-disc pl-4">
                    <li>All browsing and search history</li>
                    <li>Logins, cookies and site data</li>
                    <li>Bookmarks, extensions and settings</li>
                  </ul>
                  <p className="mt-1.5 text-text-dim">{current.running ? 'Its window closes first. ' : ''}Files you downloaded stay in your Downloads folder. You can’t undo this.</p>
                </div>
              )}
              <div className="flex gap-2">
                <Btn variant="danger" className="flex-1" onClick={() => confirm === 'delete' ? doDelete(current.id) : doBurn()}>{confirm === 'delete' ? 'Delete everything' : 'Burn session'}</Btn>
                <Btn variant="ghost" className="flex-1" onClick={() => setConfirm(null)}>Cancel</Btn>
              </div>
            </div>
          ) : renaming !== null ? (
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); rename(current, renaming) }}>
              <TextInput autoFocus value={renaming} maxLength={40} onChange={e => setRenaming(e.target.value)} aria-label="New profile name" className="flex-1" onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setRenaming(null) } }} />
              <Btn type="submit" variant="secondary" disabled={!renaming.trim()}>Save</Btn>
            </form>
          ) : (
            <>
              {!current.current && <Btn variant="primary" className="w-full" onClick={() => open(current)}>{current.running ? 'Show its window' : 'Open in new window'}</Btn>}
              <Btn variant="secondary" className="w-full" onClick={() => setRenaming(current.name)}>Rename</Btn>
              {current.current && <Btn variant="secondary" className="w-full" onClick={onOpenSecurity}>Edit fingerprint</Btn>}
              {current.current && <Btn variant="danger" className="w-full" onClick={() => setConfirm('burn')}>Burn current session</Btn>}
              {current.id !== 'default' && !current.current && <Btn variant="danger" className="w-full" onClick={() => setConfirm('delete')}>Delete profile</Btn>}
              {current.current && current.id !== 'default' && <p className="text-[11px] leading-[17px] text-muted">To delete this profile, open another one and delete it from there. All its history goes with it.</p>}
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
