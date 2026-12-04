import React, { useEffect, useState } from 'react'
import type { Container, Panel, RequestEntry, Tab } from '../types'
import { useOnlineStatus } from '../hooks/useOnlineStatus'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

const DEV_PANEL_LABEL: Partial<Record<Exclude<Panel, null>, string>> = {
  interceptor: 'Interceptor',
  network: 'Network',
  sandbox: 'Code Sandbox',
  animation: 'Animation',
  proxy: 'Proxy',
  containers: 'Containers',
  profiles: 'Profiles',
  ai: 'AI',
}

interface Props {
  activeTab: Tab | null | undefined
  activePanel: Panel
  jsDisabled: boolean
  zoomLevel: number
  mcp: { running: boolean; port: number | null }
  onToggleJS: () => void
  onZoomReset: () => void
  onOpenPanel: (panel: Exclude<Panel, null>) => void
}

/** Figma "Dev status bar" (2:382): 22px, JetBrains Mono 10px, live browser state. */
export default function DevStatusBar({ activeTab, activePanel, jsDisabled, zoomLevel, mcp, onToggleJS, onZoomReset, onOpenPanel }: Props) {
  const online = useOnlineStatus()
  const requests = useTabRequestCount(activeTab?.id)
  const containerName = useContainerName(activeTab?.containerId ?? null)
  const devPanel = activePanel ? DEV_PANEL_LABEL[activePanel] : undefined

  const state = !online
    ? { label: 'Offline', dot: 'bg-danger', text: 'text-danger' }
    : activeTab?.loading
      ? { label: 'Loading', dot: 'bg-warning animate-pulse', text: 'text-muted' }
      : { label: 'Ready', dot: 'bg-success', text: 'text-muted' }

  return (
    <footer
      role="status"
      aria-label="Browser status"
      className="flex h-[22px] shrink-0 select-none items-center gap-4 overflow-hidden whitespace-nowrap border-t-[0.5px] border-border bg-obsidian px-3 font-mono text-[10px] leading-none"
    >
      <Item className={state.text} title={online ? 'Network reachable' : 'No network connection'}>
        <Dot className={state.dot} />{state.label}
      </Item>
      {devPanel && (<><Sep /><Item className="text-secondary"><Dot className="bg-secondary" />{devPanel}</Item></>)}
      <Sep />
      <Item
        as="button"
        onClick={onToggleJS}
        title={jsDisabled ? 'JavaScript is off for this browser — click to enable' : 'JavaScript is on — click to disable'}
        className={jsDisabled ? 'text-danger' : 'text-success'}
      >
        JS {jsDisabled ? 'off' : 'on'}
      </Item>
      <Sep />
      <Item as="button" onClick={() => onOpenPanel('network')} title="Requests made by this tab — open Network panel" className="text-muted">
        <Dot className="bg-muted" />{requests} req
      </Item>

      <div className="flex-1" />

      <Item
        as="button"
        onClick={() => onOpenPanel('profiles')}
        title={mcp.running ? `MCP server listening on port ${mcp.port}` : 'MCP server stopped'}
        className={mcp.running ? 'text-success' : 'text-muted'}
      >
        MCP <Dot className={mcp.running ? 'bg-success' : 'bg-muted/60'} />{mcp.running && mcp.port ? `:${mcp.port}` : 'off'}
      </Item>
      <Sep />
      <Item as="button" onClick={() => onOpenPanel('containers')} title="Storage container for this tab" className="text-muted">
        {activeTab?.ghost ? 'Ghost session' : containerName}
      </Item>
      <Sep />
      <Item as="button" onClick={onZoomReset} title="Page zoom — click to reset" className="text-muted tabular-nums">
        {Math.round(zoomLevel * 100)}%
      </Item>
    </footer>
  )
}

function Dot({ className }: { className: string }) {
  return <span aria-hidden className={`h-[5px] w-[5px] shrink-0 rounded-full ${className}`} />
}

function Sep() {
  return <span aria-hidden className="text-border">│</span>
}

function Item({ as, className = '', children, ...rest }: {
  as?: 'button'
  className?: string
  children: React.ReactNode
  title?: string
  onClick?: () => void
}) {
  const cls = `flex items-center gap-1.5 ${className}`
  if (as === 'button') {
    return (
      <button type="button" className={`${cls} rounded-sm transition-colors duration-[120ms] hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent`} {...rest}>
        {children}
      </button>
    )
  }
  return <span className={cls} title={rest.title}>{children}</span>
}

/** Live count of requests the active tab has made (the main process keeps the last 500). */
function useTabRequestCount(tabId: number | undefined) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    setCount(0)
    if (!isElectron || !tabId || tabId <= 0) return
    let active = true
    window.dhurta.getRequests(tabId).then(list => { if (active) setCount(list.length) }).catch(() => {})
    const handler = (payload: { tabId: number; entry: RequestEntry }) => {
      if (payload?.tabId === tabId) setCount(c => Math.min(500, c + 1))
    }
    window.dhurta.on('interceptor:request', handler as never)
    return () => { active = false; window.dhurta.off('interceptor:request', handler as never) }
  }, [tabId])
  return count
}

function useContainerName(containerId: number | null) {
  const [name, setName] = useState('Default container')
  useEffect(() => {
    if (!isElectron || containerId == null) { setName('Default container'); return }
    let active = true
    window.dhurta.getContainers()
      .then((list: Container[]) => { if (active) setName(list.find(c => c.id === containerId)?.name ?? 'Default container') })
      .catch(() => {})
    return () => { active = false }
  }, [containerId])
  return name
}
