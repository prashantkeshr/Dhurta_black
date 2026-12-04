import React, { useRef, useEffect } from 'react'
import type { Panel } from '../types'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface Props {
  ghostMode: boolean
  torActive?: boolean
  torConnecting?: boolean
  chakraActive?: boolean
  chakraBusy?: boolean
  chakraWarning?: string | null
  onDismissChakraWarning?: () => void
  activePanel: Panel
  onToggleGhost: () => void
  onToggleChakra?: () => void
  onSetPanel: (p: Panel) => void
  onNuclearWipe: () => void
  onNewTab: () => void
  onNavigate?: (url: string) => void
  onLock?: () => void
  hasLock?: boolean
  onSetupLock?: () => void
  mcpRunning?: boolean
}

type Tone = 'secondary' | 'accent' | 'purple' | 'danger'

const ACTIVE_TONE: Record<Tone, string> = {
  secondary: 'bg-secondary-tint text-secondary',
  accent:    'bg-accent/15 text-accent',
  purple:    'bg-purple/15 text-purple',
  danger:    'bg-danger/15 text-danger',
}
const MARKER_TONE: Record<Tone, string> = {
  secondary: 'bg-secondary',
  accent:    'bg-accent',
  purple:    'bg-purple',
  danger:    'bg-danger',
}

// Figma "Sidebar icon button": 40×32, radius 8, 20px icon; states default/hover/active/focused/disabled.
const RailBtn = React.forwardRef<HTMLButtonElement, {
  label: string
  active?: boolean
  tone?: Tone
  dev?: boolean
  hoverTone?: Tone
  disabled?: boolean
  onClick?: () => void
  children: React.ReactNode
}>(function RailBtn({ label, active, tone = 'secondary', dev, hoverTone, disabled, onClick, children }, ref) {
  const hover = hoverTone === 'danger' ? 'hover:bg-danger/15 hover:text-danger' : 'hover:bg-surface-3 hover:text-text'
  return (
    <button
      ref={ref}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={[
        'relative w-10 h-8 shrink-0 flex items-center justify-center rounded-lg',
        'transition-colors duration-[120ms] outline-none',
        'focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset',
        'disabled:opacity-40 disabled:pointer-events-none',
        active ? ACTIVE_TONE[tone] : `${dev ? 'bg-surface' : ''} text-muted ${hover}`,
      ].join(' ')}
    >
      {children}
      {active && <span aria-hidden className={`absolute -left-1 top-1 h-6 w-0.5 rounded-full ${MARKER_TONE[tone]}`} />}
    </button>
  )
})

// Figma icon assets rendered as masks so the unaltered SVG takes the button's currentColor.
function FigmaIcon({ name }: { name: string }) {
  const url = `url(./icons/sidebar/${name}.svg)`
  return (
    <span
      aria-hidden
      className="block w-5 h-5 shrink-0 bg-current"
      style={{
        WebkitMaskImage: url, maskImage: url,
        WebkitMaskSize: '20px 20px', maskSize: '20px 20px',
        WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center', maskPosition: 'center',
      }}
    />
  )
}

// Figma ships these three as full 40×32 button artwork (icon + activity badge).
function FigmaButtonArt({ name }: { name: 'downloads' | 'network' | 'connect' }) {
  return <img src={`./icons/sidebar/${name}.svg`} alt="" width={40} height={32} draggable={false} className="block" />
}

// Icons for actions the Figma rail doesn't cover — drawn on the same 20px / 1.5 stroke grid.
function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}

function Separator() {
  return <div aria-hidden className="w-6 h-px bg-border shrink-0 my-1" />
}

export default function Sidebar({
  ghostMode, torActive, torConnecting, chakraActive, chakraBusy, chakraWarning,
  onDismissChakraWarning, activePanel, onToggleGhost, onToggleChakra, onSetPanel,
  onNuclearWipe, onNewTab, onNavigate, onLock, hasLock, onSetupLock, mcpRunning,
}: Props) {
  const toggle = (p: Panel) => onSetPanel(activePanel === p ? null : p)
  const appsRef  = useRef<HTMLButtonElement>(null)
  const toolsRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!chakraWarning) return
    const t = setTimeout(() => onDismissChakraWarning?.(), 5000)
    return () => clearTimeout(t)
  }, [chakraWarning, onDismissChakraWarning])

  const handleAppsClick = async () => {
    if (!isElectron || !appsRef.current) return
    const rect = appsRef.current.getBoundingClientRect()
    const [wx, wy] = await window.dhurta.getWindowPos()
    await window.dhurta.showAppsPopup({ x: Math.round(wx + rect.right + 4), y: Math.round(wy + rect.top) })
  }

  const handleToolsClick = async () => {
    if (!isElectron || !toolsRef.current) return
    const rect = toolsRef.current.getBoundingClientRect()
    const [wx, wy] = await window.dhurta.getWindowPos()
    await (window as any).dhurta.showToolsPopup({ x: Math.round(wx + rect.right + 4), y: Math.round(wy + rect.top) })
  }

  const ghostLabel = ghostMode
    ? (torActive ? 'Ghost ON · Tor active' : 'Ghost ON · upgrading to Tor…')
    : 'Enable Ghost Mode — Tor routing + fingerprint spoofing'

  return (
    <aside className="relative w-12 shrink-0 z-50 flex flex-col items-center gap-0.5 py-2 bg-obsidian border-r-[0.5px] border-border overflow-y-auto overflow-x-hidden no-scrollbar">

      {/* ── Navigation ── */}
      <RailBtn label="New Tab (Ctrl+T)" onClick={onNewTab}><FigmaIcon name="plus" /></RailBtn>
      <RailBtn label="Bookmarks (Ctrl+B)" onClick={() => onNavigate?.('dhurta://bookmarks')}><FigmaIcon name="bookmark" /></RailBtn>
      <RailBtn label="History (Ctrl+H)" onClick={() => onNavigate?.('dhurta://history')}><FigmaIcon name="history" /></RailBtn>
      <RailBtn label="Downloads" onClick={() => onNavigate?.('dhurta://downloads')}><FigmaButtonArt name="downloads" /></RailBtn>
      <RailBtn label="Media Downloader" active={activePanel === 'media'} tone="accent" onClick={() => toggle('media')}>
        <Glyph>
          <rect x="2.5" y="4" width="15" height="12" rx="2" />
          <path d="M8.5 7.5v5l4-2.5z" fill="currentColor" stroke="none" />
        </Glyph>
      </RailBtn>
      <RailBtn label="Extensions" active={activePanel === 'extensions'} onClick={() => toggle('extensions')}><FigmaIcon name="extension" /></RailBtn>
      <RailBtn ref={appsRef} label="Dhurta Apps" onClick={handleAppsClick}>
        <Glyph>
          <circle cx="5" cy="5" r="1.2" /><circle cx="10" cy="5" r="1.2" /><circle cx="15" cy="5" r="1.2" />
          <circle cx="5" cy="10" r="1.2" /><circle cx="10" cy="10" r="1.2" /><circle cx="15" cy="10" r="1.2" />
          <circle cx="5" cy="15" r="1.2" /><circle cx="10" cy="15" r="1.2" /><circle cx="15" cy="15" r="1.2" />
        </Glyph>
      </RailBtn>
      <RailBtn ref={toolsRef} label="Dhurta Tools — Setu, Connect, Developer, Omni, Bridge" onClick={handleToolsClick}>
        <Glyph><path d="M12.5 3.5a3.5 3.5 0 0 0-3.9 5.6L3.5 14.2l2.3 2.3 5.1-5.1a3.5 3.5 0 0 0 5.6-3.9l-2.2 2.2-2.1-.5-.5-2.1z" /></Glyph>
      </RailBtn>

      <Separator />

      {/* ── Developer tools ── */}
      <RailBtn dev label="API Interceptor" active={activePanel === 'interceptor'} onClick={() => toggle('interceptor')}><FigmaIcon name="intercept" /></RailBtn>
      <RailBtn label="Network Traffic Monitor" active={activePanel === 'network'} onClick={() => toggle('network')}><FigmaButtonArt name="network" /></RailBtn>
      <RailBtn dev label="Code Sandbox — run JS in active tab" active={activePanel === 'sandbox'} onClick={() => toggle('sandbox')}><FigmaIcon name="code" /></RailBtn>
      <RailBtn dev label="Animations — inspect & control CSS animations" active={activePanel === 'animation'} onClick={() => toggle('animation')}><FigmaIcon name="animation" /></RailBtn>
      <RailBtn dev label="Proxy Matrix — per-domain routing" active={activePanel === 'proxy'} onClick={() => toggle('proxy')}><FigmaIcon name="proxy" /></RailBtn>
      <RailBtn dev label="Storage Containers — tab isolation" active={activePanel === 'containers'} onClick={() => toggle('containers')}><FigmaIcon name="container" /></RailBtn>
      <RailBtn dev label="Profiles — multiple isolated browser sessions" active={activePanel === 'profiles'} onClick={() => toggle('profiles')}><FigmaIcon name="profile" /></RailBtn>
      <RailBtn dev label={`MCP Server${mcpRunning ? ' — running' : ' — stopped'}`} onClick={() => toggle('profiles')}>
        <Glyph>
          <rect x="3" y="5.5" width="14" height="9" rx="2" />
          <path d="M7 10h.01M10.5 8v4M13 8v4" />
        </Glyph>
        {mcpRunning && <span aria-hidden className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-success" />}
      </RailBtn>
      <RailBtn dev label="AI Assistant" active={activePanel === 'ai'} onClick={() => toggle('ai')}><FigmaIcon name="ai" /></RailBtn>

      <Separator />
      <div className="flex-1 min-h-2" />

      {/* ── Privacy & system ── */}
      <RailBtn label={ghostLabel} active={ghostMode} tone="purple" onClick={onToggleGhost}>
        <FigmaIcon name="ghost" />
        {torConnecting && <span aria-hidden className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-warning animate-pulse" />}
      </RailBtn>
      <RailBtn
        label={chakraBusy ? 'Activating…' : chakraActive ? 'Chakra Shield ON — click to disable' : 'Chakra Shield — enable all privacy features'}
        active={chakraActive} tone="accent" disabled={chakraBusy} onClick={onToggleChakra}
      >
        <FigmaIcon name="shield" />
      </RailBtn>

      {chakraWarning && (
        <div role="alert" className="w-11 shrink-0 rounded-md border border-warning/50 bg-warning/10 px-1 py-1 text-[9px] leading-tight text-warning">
          <p className="font-semibold">Risk</p>
          <p className="text-warning/80 break-words">{chakraWarning}</p>
          <button onClick={onDismissChakraWarning} className="mt-0.5 text-warning/60 hover:text-warning">Dismiss</button>
        </div>
      )}

      <RailBtn label="Dhurta Omni — Privacy Dashboard" onClick={() => onNavigate?.('dhurta://omni')}>
        <Glyph>
          <path d="M10 2.5 4 5v4.2c0 3.5 2.6 6.4 6 7.3 3.4-.9 6-3.8 6-7.3V5z" />
          <circle cx="10" cy="9.5" r="2" />
        </Glyph>
      </RailBtn>
      <RailBtn label="My Data Hub" active={activePanel === 'data'} onClick={() => toggle('data')}><FigmaIcon name="data" /></RailBtn>
      <RailBtn label="Transparency Dashboard" active={activePanel === 'transparency'} onClick={() => toggle('transparency')}><FigmaIcon name="log" /></RailBtn>
      <RailBtn label="Keyboard Shortcuts" active={activePanel === 'shortcuts'} onClick={() => toggle('shortcuts')}><FigmaIcon name="keyboard" /></RailBtn>
      <RailBtn label="Security Shield" active={activePanel === 'security'} onClick={() => toggle('security')}><FigmaIcon name="lock" /></RailBtn>
      <RailBtn label="Dhurta Connect" active={activePanel === 'connect'} onClick={() => toggle('connect')}><FigmaButtonArt name="connect" /></RailBtn>
      <RailBtn label={hasLock ? 'Lock Browser' : 'Set up Browser Lock'} onClick={hasLock ? onLock : onSetupLock}><FigmaIcon name="lock" /></RailBtn>
      <RailBtn label="Privacy Policy" onClick={() => onNavigate?.('dhurta://privacy')}>
        <Glyph><circle cx="10" cy="10" r="7" /><path d="M10 6.5v4M10 13.5h.01" /></Glyph>
      </RailBtn>
      <RailBtn label="Settings" active={activePanel === 'settings'} onClick={() => toggle('settings')}><FigmaIcon name="settings" /></RailBtn>
      <RailBtn label="Nuclear Wipe — destroy all data and quit" hoverTone="danger" onClick={onNuclearWipe}>
        <Glyph>
          <circle cx="10" cy="10" r="7" />
          <path d="M10 3v7l5.5 3.2M10 10l-5.5 3.2" />
          <circle cx="10" cy="10" r="1.8" fill="currentColor" stroke="none" />
        </Glyph>
      </RailBtn>
    </aside>
  )
}
