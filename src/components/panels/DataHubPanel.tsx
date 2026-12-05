import React, { useCallback, useEffect, useState } from 'react'
import { Panel, PanelHeader, PanelSearch, PanelBody, IconBtn, EmptyState, Btn } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Usage = { host: string; usage: number; indexedDB: number; caches: number; serviceWorkers: number; localStorage: number }

function bytes(n: number) {
  if (!n) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`
  return `${(n / 1073741824).toFixed(2)} GB`
}

interface Props { activeTabId: number | null; onNavigate: (url: string) => void }

/** Figma "Data Hub" (2:1368): this site's storage breakdown, sites by cookies, clear selected. */
export default function DataHubPanel({ activeTabId, onNavigate }: Props) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [siteCookies, setSiteCookies] = useState<number | null>(null)
  const [domains, setDomains] = useState<{ domain: string; cookies: number }[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!isElectron) return
    const [u, info, list] = await Promise.all([
      activeTabId ? api().getSiteUsage(activeTabId).catch(() => null) : Promise.resolve(null),
      activeTabId ? api().siteGetInfo(activeTabId).catch(() => null) : Promise.resolve(null),
      api().getCookieDomains().catch(() => []),
    ])
    setUsage(u); setSiteCookies(info?.cookieCount ?? null); setDomains(list)
  }, [activeTabId])

  useEffect(() => { load() }, [load])
  useEffect(() => { if (usage?.host && selected === null) setSelected(usage.host.replace(/:\d+$/, '')) }, [usage, selected])

  async function clearSelected() {
    if (!selected) return
    setConfirming(false); setBusy(true)
    const ok = await api().clearDomainData(selected).catch(() => false)
    setBusy(false)
    setToast(ok ? `Cleared cookies & storage for ${selected}` : `Could not clear ${selected}`)
    setTimeout(() => setToast(null), 3500)
    load()
  }

  const q = query.trim().toLowerCase()
  const visible = q ? domains.filter(d => d.domain.toLowerCase().includes(q)) : domains

  const rows: [string, string][] = usage ? [
    ['Cookies', siteCookies === null ? '—' : String(siteCookies)],
    ['localStorage', bytes(usage.localStorage)],
    ['IndexedDB', bytes(usage.indexedDB)],
    ['Cache storage', bytes(usage.caches)],
    ...(usage.serviceWorkers ? [['Service workers', bytes(usage.serviceWorkers)] as [string, string]] : []),
  ] : []

  return (
    <Panel>
      <PanelHeader
        title="Data Hub"
        icon={<Icon src="sidebar/data" size={18} />}
        actions={<IconBtn label="Refresh" onClick={load}>↺</IconBtn>}
      />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search data hub…" />

      {toast && <div role="status" className="mx-3 mt-2 rounded-lg bg-success/15 px-3 py-2 text-[12px] text-success">{toast}</div>}

      <PanelBody className="flex flex-col gap-2">
        {!q && (
          usage ? (
            <>
              <div className="flex h-10 items-center gap-2 px-3">
                <span className="min-w-0 flex-1 truncate text-[12px] uppercase text-text" title={usage.host}>Site storage · {usage.host}</span>
                <span className="font-mono text-[11px] text-secondary">{bytes(usage.usage + usage.localStorage)}</span>
              </div>
              {rows.map(([k, v]) => (
                <div key={k} className="flex h-10 items-center gap-2 px-3">
                  <span className="min-w-0 flex-1 text-[12px] text-text">{k}</span>
                  <span className="font-mono text-[11px] text-muted">{v}</span>
                </div>
              ))}
            </>
          ) : (
            <p className="px-3 pt-3 text-[11px] leading-[16px] text-muted">Open a website in the active tab to see what it stores on this device.</p>
          )
        )}

        <div className="flex h-10 items-center gap-2 px-3">
          <span className="min-w-0 flex-1 text-[12px] text-text">DOMAIN ↓</span>
          <span className="font-mono text-[11px] text-muted">COOKIES</span>
        </div>
        {visible.length === 0 ? (
          <EmptyState title={domains.length ? 'No matching sites' : 'No cookies stored'} hint={domains.length ? undefined : 'Sites you visit in normal tabs appear here. Ghost tabs never store anything.'} />
        ) : (
          <div role="listbox" aria-label="Sites with stored data">
            {visible.slice(0, 200).map(d => {
              const isSel = d.domain === selected
              return (
                <div
                  key={d.domain}
                  role="option"
                  aria-selected={isSel}
                  tabIndex={0}
                  onClick={() => { setSelected(d.domain); setConfirming(false) }}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(d.domain); setConfirming(false) } }}
                  className={`group flex h-10 cursor-pointer items-center gap-2 px-3 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${isSel ? 'bg-secondary-tint' : 'hover:bg-surface-2'}`}
                >
                  <span className={`min-w-0 flex-1 truncate text-[12px] ${isSel ? 'text-secondary' : 'text-text'}`}>{d.domain}</span>
                  <span className="hidden group-hover:inline">
                    <IconBtn label={`Open ${d.domain}`} onClick={() => onNavigate(`https://${d.domain}`)}>↗</IconBtn>
                  </span>
                  <span className="font-mono text-[11px] text-muted">{d.cookies}</span>
                </div>
              )
            })}
          </div>
        )}

        <div className="flex flex-col gap-2 p-4">
          {confirming ? (
            <div className="flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
              <p className="text-[12px] leading-[18px] text-text">Clear all cookies and storage for <span className="font-mono text-secondary">{selected}</span>? You'll be signed out of it.</p>
              <div className="flex gap-2">
                <Btn variant="danger" className="flex-1" onClick={clearSelected}>Clear data</Btn>
                <Btn variant="ghost" className="flex-1" onClick={() => setConfirming(false)}>Cancel</Btn>
              </div>
            </div>
          ) : (
            <Btn variant="primary" className="w-full" onClick={() => setConfirming(true)} disabled={!selected || busy}>
              {busy ? 'Clearing…' : selected ? `Clear ${selected} data` : 'Select a site to clear'}
            </Btn>
          )}
        </div>
      </PanelBody>
    </Panel>
  )
}
