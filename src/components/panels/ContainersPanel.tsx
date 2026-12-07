import React, { useEffect, useState } from 'react'
import type { Container, Tab } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, Btn, TextInput } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

/** Figma container tones — stored as hex so the existing DB rows keep working. */
const TONES: { hex: string; chip: string }[] = [
  { hex: '#85C8BD', chip: 'bg-secondary-tint text-secondary' },
  { hex: '#BEDE91', chip: 'bg-accent/15 text-accent' },
  { hex: '#C0AAF0', chip: 'bg-purple/15 text-purple' },
  { hex: '#EBC084', chip: 'bg-warning/15 text-warning' },
  { hex: '#80D5AC', chip: 'bg-success/15 text-success' },
  { hex: '#F09A9A', chip: 'bg-danger/15 text-danger' },
]
const toneFor = (hex: string) => TONES.find(t => t.hex.toLowerCase() === hex.toLowerCase())

function Chip({ color, children }: { color: string; children: React.ReactNode }) {
  const t = toneFor(color)
  return t
    ? <span className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 ${t.chip}`}>{children}</span>
    : <span className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-mono text-[10px] leading-4" style={{ background: color + '26', color }}>{children}</span>
}

function ago(ms: number) {
  const s = (Date.now() - ms) / 1000
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)} minute${s < 120 ? '' : 's'} ago`
  if (s < 86400) return `${Math.floor(s / 3600)} hour${s < 7200 ? '' : 's'} ago`
  if (s < 172800) return 'Yesterday'
  return new Date(ms).toLocaleDateString()
}

interface Props {
  tabs: Tab[]
  onSwitchTab: (id: number) => void
  /** Open a new tab in a container's isolated session (null = shared Default session). */
  onNewTab: (containerId: number | null) => void
  onCloseTab: (id: number) => Promise<void> | void
}

/** Figma "Containers" (2:900): identity cards with tab counts, selected container's open tabs. */
export default function ContainersPanel({ tabs, onSwitchTab, onNewTab, onCloseTab }: Props) {
  const [containers, setContainers] = useState<Container[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [color, setColor] = useState(TONES[0].hex)
  const [editId, setEditId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [confirmDel, setConfirmDel] = useState<number | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)

  const load = async () => { if (isElectron) try { setContainers(await api().getContainers()) } catch { /* ignore */ } }
  useEffect(() => { load() }, [])
  // Transient confirmations fade on their own
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 3200)
    return () => clearTimeout(t)
  }, [notice])
  useEffect(() => { setConfirmClear(false) }, [selected])

  async function create() {
    const n = name.trim()
    if (!n || busy) return
    if (containers.some(c => c.name.toLowerCase() === n.toLowerCase())) {
      setNotice({ tone: 'danger', text: `A container named “${n}” already exists.` })
      return
    }
    setBusy(true)
    try {
      const c = await api().createContainer(n, color, '●')
      setCreating(false); setName(''); setColor(TONES[(containers.length + 1) % TONES.length].hex)
      await load(); if (c?.id) setSelected(c.id)
      setNotice({ tone: 'success', text: `“${n}” created — open a tab in it to start an isolated session.` })
    } catch {
      setNotice({ tone: 'danger', text: 'Could not create the container.' })
    } finally { setBusy(false) }
  }
  async function clearData(id: number) {
    setConfirmClear(false); setBusy(true)
    try {
      await api().clearContainerData(id)
      setNotice({ tone: 'success', text: 'Cookies, storage and cache cleared — open tabs reloaded.' })
    } catch {
      setNotice({ tone: 'danger', text: 'Could not clear this container’s data.' })
    } finally { setBusy(false) }
  }
  async function rename(id: number) {
    const n = editName.trim()
    setEditId(null)
    if (n) { await api().updateContainer(id, { name: n }); load() }
  }
  async function remove(id: number) {
    setConfirmDel(null); setBusy(true)
    try {
      // Close the container's tabs first so none keep running on a wiped partition.
      for (const t of tabsIn(id)) await onCloseTab(t.id)
      await api().deleteContainer(id)
      if (selected === id) setSelected(null)
      await load()
    } finally { setBusy(false) }
  }

  const normalTabs = tabs.filter(t => !t.ghost)
  const tabsIn = (id: number | null) => normalTabs.filter(t => (t.containerId ?? null) === id)
  const sel = containers.find(c => c.id === selected)
  const selTabs = tabsIn(sel ? sel.id : null)

  return (
    <Panel>
      <PanelHeader
        title="Containers"
        icon={<Icon src="sidebar/container" size={18} />}
        subtitle={containers.length ? `${containers.length}` : undefined}
      />

      <div className="flex shrink-0 items-center px-3 py-2">
        <Btn variant={creating ? 'secondary' : 'primary'} className="flex-1" onClick={() => setCreating(v => !v)}>{creating ? 'Cancel' : '+ New container'}</Btn>
      </div>

      {notice && (
        <p role="status" className={`mx-3 mb-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-4 ${notice.tone === 'success' ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}`}>
          {notice.text}
        </p>
      )}

      <PanelBody>
        {creating && (
          <form className="flex flex-col gap-3 bg-surface-2 p-4" onSubmit={e => { e.preventDefault(); create() }}>
            <TextInput autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Container name, e.g. Work" aria-label="Container name" maxLength={40} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setCreating(false) } }} />
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[12px] text-text">Colour</span>
              {TONES.map(t => (
                <button
                  key={t.hex}
                  type="button"
                  onClick={() => setColor(t.hex)}
                  aria-label={`Colour ${t.hex}`}
                  aria-pressed={color === t.hex}
                  className={`h-5 w-5 rounded-full transition-transform ${color === t.hex ? 'ring-2 ring-text ring-offset-2 ring-offset-surface-2' : 'hover:scale-110'}`}
                  style={{ background: t.hex }}
                />
              ))}
            </div>
            <Btn type="submit" variant="secondary" disabled={!name.trim() || busy}>{busy ? 'Creating…' : 'Create container'}</Btn>
          </form>
        )}

        {/* Default (shared) session */}
        <button
          type="button"
          onClick={() => setSelected(null)}
          className={`flex w-full flex-col gap-2 p-4 text-left transition-colors ${selected === null ? 'bg-surface-2' : 'hover:bg-surface-2/60'}`}
        >
          <span className="flex w-full items-center gap-2">
            <span className="inline-flex shrink-0 items-center rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] leading-4 text-muted">●</span>
            <span className="min-w-0 flex-1 truncate text-[13px] leading-[19px] text-text">Default</span>
            <span className="inline-flex shrink-0 items-center rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] leading-4 text-muted">{tabsIn(null).length} tabs</span>
          </span>
          <span className="text-[11px] leading-[17px] text-muted">Shared session — no isolation</span>
        </button>
        <div className="h-px bg-border" />

        {containers.map(c => (
          <React.Fragment key={c.id}>
            <div
              role="button"
              tabIndex={0}
              onClick={() => setSelected(c.id)}
              onKeyDown={e => { if (e.key === 'Enter' && editId !== c.id) setSelected(c.id) }}
              className={`group flex cursor-pointer flex-col gap-2 p-4 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${selected === c.id ? 'bg-surface-2' : 'hover:bg-surface-2/60'}`}
            >
              <div className="flex items-center gap-2">
                <Chip color={c.color}>●</Chip>
                {editId === c.id ? (
                  <input
                    autoFocus
                    value={editName}
                    onClick={e => e.stopPropagation()}
                    onChange={e => setEditName(e.target.value)}
                    onBlur={() => rename(c.id)}
                    onKeyDown={e => { if (e.key === 'Enter') rename(c.id); if (e.key === 'Escape') { e.preventDefault(); setEditId(null) } }}
                    maxLength={40}
                    aria-label="Container name"
                    className="h-6 min-w-0 flex-1 rounded border-[0.5px] border-accent bg-obsidian px-1.5 text-[13px] text-text outline-none"
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate text-[13px] leading-[19px] text-text">{c.name}</span>
                )}
                <span className={`items-center ${selected === c.id ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'}`}>
                  <IconBtn label={`Open new tab in ${c.name}`} onClick={() => { setSelected(c.id); onNewTab(c.id) }}>+</IconBtn>
                  <IconBtn label="Rename" onClick={() => { setEditId(c.id); setEditName(c.name) }}>✎</IconBtn>
                  <IconBtn label="Delete container" tone="danger" onClick={() => setConfirmDel(c.id)}>×</IconBtn>
                </span>
                <Chip color={c.color}>{tabsIn(c.id).length} tabs</Chip>
              </div>
              {confirmDel === c.id ? (
                <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                  <span className="min-w-0 flex-1 text-[11px] text-danger">
                    {tabsIn(c.id).length > 0
                      ? `Close ${tabsIn(c.id).length} tab${tabsIn(c.id).length === 1 ? '' : 's'} and wipe its cookies & storage?`
                      : 'Delete and wipe its cookies & storage?'}
                  </span>
                  <Btn variant="danger" className="!h-7 !px-2.5" onClick={() => remove(c.id)} disabled={busy}>Delete</Btn>
                  <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => setConfirmDel(null)}>Keep</Btn>
                </div>
              ) : (
                <span className="text-[11px] leading-[17px] text-muted">Created {ago(c.createdAt).toLowerCase()} · isolated cookies &amp; storage</span>
              )}
            </div>
            <div className="h-px bg-border" />
          </React.Fragment>
        ))}

        <div className="flex h-9 items-center px-3">
          <span className="min-w-0 flex-1 truncate text-[12px] uppercase text-text">{sel ? sel.name : 'Default'} / Open tabs</span>
          <button
            type="button"
            onClick={() => onNewTab(sel ? sel.id : null)}
            className="shrink-0 font-mono text-[11px] text-secondary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
          >
            + Open new tab
          </button>
        </div>
        {selTabs.length === 0 ? (
          <p className="px-3 pb-2 text-[11px] leading-[16px] text-muted">No open tabs in this container.</p>
        ) : selTabs.map(t => (
          <div key={t.id} className="group/tab flex h-9 w-full items-center gap-2 px-3 hover:bg-surface-2">
            <button
              type="button"
              onClick={() => onSwitchTab(t.id)}
              title={t.url}
              className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent rounded"
            >
              {t.favicon
                ? <img src={t.favicon} alt="" className="h-3.5 w-3.5 shrink-0 rounded-sm" draggable={false} />
                : <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-sm bg-surface-3" />}
              <span className={`min-w-0 flex-1 truncate text-[12px] ${t.active ? 'text-accent' : 'text-text'}`}>{t.title || t.url || 'New tab'}</span>
              {t.active && <span className="shrink-0 rounded bg-accent/15 px-1.5 font-mono text-[10px] leading-4 text-accent">active</span>}
            </button>
            <IconBtn label="Close tab" tone="danger" className="opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100" onClick={() => onCloseTab(t.id)}>×</IconBtn>
          </div>
        ))}
        <div className="flex min-h-9 flex-wrap items-center gap-2 px-3 py-1.5">
          <span className="min-w-0 flex-1 text-[12px] text-text">Cookies &amp; storage</span>
          {!sel ? (
            <span className="font-mono text-[11px] text-muted">shared</span>
          ) : confirmClear ? (
            <>
              <span className="w-full text-[11px] leading-4 text-danger">Sign out of every site in “{sel.name}” and wipe its storage & cache?</span>
              <Btn variant="danger" className="!h-7 !px-2.5" onClick={() => clearData(sel.id)} disabled={busy}>Clear data</Btn>
              <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => setConfirmClear(false)}>Keep</Btn>
            </>
          ) : (
            <>
              <span className="font-mono text-[11px] text-muted">isolated</span>
              <Btn variant="ghost" className="!h-7 !px-2.5" onClick={() => setConfirmClear(true)} disabled={busy}>Clear…</Btn>
            </>
          )}
        </div>
      </PanelBody>
    </Panel>
  )
}
