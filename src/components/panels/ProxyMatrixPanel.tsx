import React, { useEffect, useRef, useState } from 'react'
import type { ProxyRule, ProxyType } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, EmptyState, Btn, TextInput } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

const PROXY_TYPES: { value: ProxyType; label: string; route: string }[] = [
  { value: 'direct', label: 'Direct', route: 'Direct connection' },
  { value: 'vpn',    label: 'VPN',    route: 'VPN tunnel' },
  { value: 'tor',    label: 'Tor',    route: 'Tor circuit' },
  { value: 'socks5', label: 'SOCKS5', route: 'SOCKS5' },
  { value: 'http',   label: 'HTTP',   route: 'HTTP proxy' },
]
const needsAddress = (t: ProxyType) => t === 'socks5' || t === 'http'
const routeLabel = (r: { proxyType: ProxyType; proxyAddress: string }) => {
  const base = PROXY_TYPES.find(p => p.value === r.proxyType)?.route ?? r.proxyType
  return r.proxyAddress ? `${base} · ${r.proxyAddress}` : base
}

interface Draft { pattern: string; proxyType: ProxyType; proxyAddress: string }
const EMPTY: Draft = { pattern: '', proxyType: 'direct', proxyAddress: '' }

/** Figma "Proxy Matrix" (2:843): ordered routing rules with on/off, edit, delete, and a new-rule form. */
export default function ProxyMatrixPanel() {
  const [rules, setRules] = useState<ProxyRule[]>([])
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [editId, setEditId] = useState<number | null>(null)
  const [edit, setEdit] = useState<Draft>(EMPTY)
  const [confirmDel, setConfirmDel] = useState<number | null>(null)
  const formRef = useRef<HTMLFormElement>(null)

  const load = async () => { if (isElectron) try { setRules(await api().getProxyRules()) } catch { /* ignore */ } }
  useEffect(() => { load() }, [])

  const valid = (d: Draft) => d.pattern.trim() && (!needsAddress(d.proxyType) || /^[^\s:]+:\d{1,5}$/.test(d.proxyAddress.trim()))

  async function add() {
    if (!valid(draft)) return
    await api().addProxyRule({
      pattern: draft.pattern.trim(), proxyType: draft.proxyType,
      proxyAddress: needsAddress(draft.proxyType) ? draft.proxyAddress.trim() : '',
      enabled: true, sortOrder: rules.length,
    })
    setDraft(EMPTY); load()
  }
  async function saveEdit(id: number) {
    if (!valid(edit)) return
    await api().updateProxyRule(id, {
      pattern: edit.pattern.trim(), proxyType: edit.proxyType,
      proxyAddress: needsAddress(edit.proxyType) ? edit.proxyAddress.trim() : '',
    })
    setEditId(null); load()
  }
  async function toggle(r: ProxyRule) { await api().updateProxyRule(r.id, { enabled: !r.enabled }); load() }
  async function remove(id: number) { setConfirmDel(null); await api().deleteProxyRule(id); load() }
  async function move(i: number, dir: -1 | 1) {
    const j = i + dir
    if (j < 0 || j >= rules.length) return
    const next = [...rules];[next[i], next[j]] = [next[j], next[i]]
    setRules(next)
    await api().reorderProxyRules(next.map(r => r.id)); load()
  }

  const active = rules.filter(r => r.enabled).length

  return (
    <Panel>
      <PanelHeader
        title="Proxy Matrix"
        icon={<Icon src="sidebar/proxy" size={18} />}
        actions={<IconBtn label="New routing rule" onClick={() => formRef.current?.querySelector('input')?.focus()}>⌖</IconBtn>}
      />

      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 ${active ? 'bg-success/15 text-success' : 'bg-surface-3 text-muted'}`}>● {active} active</span>
        <span className="truncate text-[10px] text-muted">Rules evaluated top to bottom</span>
      </div>

      <PanelBody>
        {rules.length === 0 && (
          <EmptyState title="No routing rules" hint="Every site connects directly. Add a rule below to send matching domains through Tor, a VPN or your own proxy." />
        )}

        {rules.map((r, i) => (
          <React.Fragment key={r.id}>
            {editId === r.id ? (
              <form className="flex flex-col gap-2 p-4" onSubmit={e => { e.preventDefault(); saveEdit(r.id) }}>
                <RuleFields value={edit} onChange={setEdit} autoFocus />
                <div className="flex gap-2">
                  <Btn type="submit" variant="primary" className="flex-1" disabled={!valid(edit)}>Save</Btn>
                  <Btn variant="ghost" className="flex-1" onClick={() => setEditId(null)}>Cancel</Btn>
                </div>
              </form>
            ) : (
              <div className="group flex flex-col gap-2 p-4">
                <div className="flex items-center gap-2">
                  <p className={`min-w-0 flex-1 truncate font-mono text-[13px] leading-[19px] ${r.enabled ? 'text-text' : 'text-muted line-through'}`} title={r.pattern}>{r.pattern}</p>
                  <span className="hidden items-center gap-0.5 group-hover:flex group-focus-within:flex">
                    <IconBtn label="Move up" onClick={() => move(i, -1)}>↑</IconBtn>
                    <IconBtn label="Move down" onClick={() => move(i, 1)}>↓</IconBtn>
                  </span>
                </div>
                {confirmDel === r.id ? (
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-[12px] text-danger">Delete this rule?</span>
                    <button type="button" onClick={() => remove(r.id)} className="font-mono text-[11px] text-danger hover:underline">Delete</button>
                    <button type="button" onClick={() => setConfirmDel(null)} className="font-mono text-[11px] text-muted hover:text-text">Keep</button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className={`min-w-0 flex-1 truncate text-[12px] leading-[18px] ${r.enabled ? 'text-secondary' : 'text-muted'}`}>→ {routeLabel(r)}</span>
                    <button
                      type="button"
                      onClick={() => toggle(r)}
                      aria-pressed={r.enabled}
                      title={r.enabled ? 'Turn rule off' : 'Turn rule on'}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] leading-4 ${r.enabled ? 'bg-success/15 text-success' : 'bg-surface-3 text-muted'}`}
                    >{r.enabled ? 'On' : 'Off'}</button>
                    <IconBtn label="Edit rule" onClick={() => { setEditId(r.id); setEdit({ pattern: r.pattern, proxyType: r.proxyType, proxyAddress: r.proxyAddress }) }}>✎</IconBtn>
                    <IconBtn label="Delete rule" tone="danger" onClick={() => setConfirmDel(r.id)}>×</IconBtn>
                  </div>
                )}
              </div>
            )}
            <div className="h-px bg-border" />
          </React.Fragment>
        ))}

        <form ref={formRef} className="flex flex-col gap-2 p-4" onSubmit={e => { e.preventDefault(); add() }}>
          <p className="text-[15px] leading-[21px] text-text">New routing rule</p>
          <RuleFields value={draft} onChange={setDraft} />
          <Btn type="submit" variant="primary" className="w-full" disabled={!valid(draft)}>+ Add rule</Btn>
          <p className="text-[11px] leading-[16px] text-muted">Use <code className="font-mono text-secondary">*</code> as a wildcard, e.g. <code className="font-mono text-secondary">*.example.com</code>. A rule of just <code className="font-mono text-secondary">*</code> catches everything left over.</p>
        </form>
      </PanelBody>
    </Panel>
  )
}

function RuleFields({ value, onChange, autoFocus }: { value: Draft; onChange: (d: Draft) => void; autoFocus?: boolean }) {
  return (
    <>
      <label className="flex h-9 items-center gap-2 px-3">
        <span className="min-w-0 flex-1 text-[12px] text-text">Domain pattern</span>
        <TextInput
          autoFocus={autoFocus}
          value={value.pattern}
          onChange={e => onChange({ ...value, pattern: e.target.value })}
          placeholder="*.example.com"
          className="h-7 w-36 text-right font-mono text-[11px]"
        />
      </label>
      <label className="flex h-9 items-center gap-2 px-3">
        <span className="min-w-0 flex-1 text-[12px] text-text">Route via</span>
        <select
          value={value.proxyType}
          onChange={e => onChange({ ...value, proxyType: e.target.value as ProxyType })}
          className="h-7 w-36 rounded-lg border-[0.5px] border-border bg-obsidian px-2 text-right font-mono text-[11px] text-muted outline-none focus:border-accent"
        >
          {PROXY_TYPES.map(t => <option key={t.value} value={t.value}>{t.route}</option>)}
        </select>
      </label>
      {needsAddress(value.proxyType) && (
        <label className="flex h-9 items-center gap-2 px-3">
          <span className="min-w-0 flex-1 text-[12px] text-text">Proxy address</span>
          <TextInput
            value={value.proxyAddress}
            onChange={e => onChange({ ...value, proxyAddress: e.target.value })}
            placeholder="127.0.0.1:1080"
            className="h-7 w-36 text-right font-mono text-[11px]"
          />
        </label>
      )}
    </>
  )
}
