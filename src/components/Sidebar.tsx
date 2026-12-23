import React, { useRef, useEffect } from 'react'
import type { Panel } from '../types'
import SmartFavicon from './SmartFavicon'
import { ADD_LINK_KEY, siteName, toWebUrl, useSidebarLinks, type SidebarLink } from '../constants/sidebarLinks'
import { AppsDots, toggleApps } from './AppDrawer'
import { SIDEBAR_ITEMS, SIDEBAR_GROUPS, SIDEBAR_DEFAULT_HIDDEN, useSidebarHidden, type SidebarItemDef } from '../constants/sidebarItems'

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
  onNewTab: () => void
  onNavigate?: (url: string) => void
  onLock?: () => void
  hasLock?: boolean
  onSetupLock?: () => void
  onOpenSite?: (url: string) => void
  /** The tab in front, for “Add this page”. */
  page?: { url: string; ghost: boolean }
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
  onContextMenu?: (e: React.MouseEvent) => void
  children: React.ReactNode
}>(function RailBtn({ label, active, tone = 'secondary', dev, hoverTone, disabled, onClick, onContextMenu, children }, ref) {
  const hover = hoverTone === 'danger' ? 'hover:bg-danger/15 hover:text-danger' : 'hover:bg-surface-3 hover:text-text'
  return (
    <button
      ref={ref}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      onContextMenu={onContextMenu}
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
  onNewTab, onNavigate, onLock, hasLock, onSetupLock, onOpenSite, page,
}: Props) {
  const toggle = (p: Panel) => onSetPanel(activePanel === p ? null : p)
  const appsRef  = useRef<HTMLButtonElement>(null)
  const [hidden, setHidden] = useSidebarHidden()
  const { links, has, add, remove, move } = useSidebarLinks()

  useEffect(() => {
    if (!chakraWarning) return
    const t = setTimeout(() => onDismissChakraWarning?.(), 5000)
    return () => clearTimeout(t)
  }, [chakraWarning, onDismissChakraWarning])

  // Opera-style setup: right-click any rail button (or the ⋯ button) for a
  // native menu — it draws above the page, which React popovers can't.
  // short: just the two ways to add a site.
  const openSetupMenu = async (target?: SidebarItemDef, link?: SidebarLink, short = false) => {
    if (!isElectron) return
    // Not from Ghost tabs: the link and its icon would be kept outside Tor.
    const pageUrl = page && !page.ghost ? toWebUrl(page.url) : null
    const index = link ? links.indexOf(link) : -1
    const res = await (window.dhurta as any).showSidebarMenu({
      target: target ? { id: target.id, label: target.label, locked: !!target.locked } : undefined,
      link: link && { label: link.name, first: index === 0, last: index === links.length - 1 },
      page: pageUrl && !has(pageUrl) ? siteName(pageUrl) : undefined,
      groups: short ? undefined : SIDEBAR_GROUPS.map(g => ({
        label: g.label,
        items: SIDEBAR_ITEMS.filter(i => i.group === g.id).map(i => ({ id: i.id, label: i.label, checked: !hidden.includes(i.id), locked: !!i.locked })),
      })),
    }).catch(() => null) as { action: string; id?: string; title?: string; icon?: string } | null
    if (!res) return
    if (res.action === 'addPage' && pageUrl) return add(pageUrl, res.title?.slice(0, 60) || siteName(pageUrl), res.icon)
    if (link && res.action === 'linkRemove') return remove(link.id)
    if (link && res.action === 'linkUp') return move(link.id, -1)
    if (link && res.action === 'linkDown') return move(link.id, 1)
    if (res.action === 'hide' && res.id) setHidden([...hidden, res.id])
    else if (res.action === 'toggle' && res.id) setHidden(hidden.includes(res.id) ? hidden.filter(x => x !== res.id) : [...hidden, res.id])
    else if (res.action === 'reset') setHidden(SIDEBAR_DEFAULT_HIDDEN)
    else if (res.action === 'settings' || res.action === 'addSite') {
      if (res.action === 'addSite') sessionStorage.setItem(ADD_LINK_KEY, '1')
      try { sessionStorage.setItem('dhurta.settingsSection', 'appearance') } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent('dhurta:settingsSection', { detail: 'appearance' }))
      onNavigate?.('dhurta://settings')
    }
  }

  const ghostLabel = ghostMode
    ? (torActive ? 'Ghost ON · Tor active' : 'Ghost ON · upgrading to Tor…')
    : 'Enable Ghost Mode — Tor routing + fingerprint spoofing'

  const renderItem = (item: SidebarItemDef) => {
    const ctx = (e: React.MouseEvent) => { e.preventDefault(); openSetupMenu(item) }
    const common = { onContextMenu: ctx }
    const withKey = (label: string) => item.shortcut ? `${label} (${item.shortcut})` : label
    switch (item.id) {
      case 'newtab':
        return <RailBtn {...common} label={withKey('New Tab')} onClick={onNewTab}><FigmaIcon name="plus" /></RailBtn>
      case 'bookmarks':
        return <RailBtn {...common} label={withKey('Bookmarks')} onClick={() => onNavigate?.(item.url!)}><FigmaIcon name="bookmark" /></RailBtn>
      case 'history':
        return <RailBtn {...common} label={withKey('History')} onClick={() => onNavigate?.(item.url!)}><FigmaIcon name="history" /></RailBtn>
      case 'downloads':
        return <RailBtn {...common} label={withKey('Downloads')} onClick={() => onNavigate?.(item.url!)}><FigmaButtonArt name="downloads" /></RailBtn>
      case 'media':
        return (
          <RailBtn {...common} label="Media Downloader" active={activePanel === 'media'} tone="accent" onClick={() => toggle('media')}>
            <Glyph>
              <rect x="2.5" y="4" width="15" height="12" rx="2" />
              <path d="M8.5 7.5v5l4-2.5z" fill="currentColor" stroke="none" />
            </Glyph>
          </RailBtn>
        )
      case 'apps':
        return (
          <RailBtn {...common} ref={appsRef} label="Dhurta Apps" onClick={() => appsRef.current && toggleApps(appsRef.current, 'right')}>
            <AppsDots size={18} />
          </RailBtn>
        )
      case 'addsite':
        return (
          <RailBtn {...common} label="Add a site to the sidebar" onClick={() => openSetupMenu(undefined, undefined, true)}>
            <Glyph>
              <rect x="3.5" y="3.5" width="13" height="13" rx="3" strokeDasharray="2.6 2.2" />
              <path d="M10 7.5v5M7.5 10h5" />
            </Glyph>
          </RailBtn>
        )
      case 'network':
        return <RailBtn {...common} label="Network Traffic Monitor" active={activePanel === 'network'} onClick={() => toggle('network')}><FigmaButtonArt name="network" /></RailBtn>
      case 'interceptor':
      case 'sandbox':
      case 'animation':
      case 'proxy':
      case 'containers':
      case 'profiles':
      case 'ai': {
        const icon = { interceptor: 'intercept', sandbox: 'code', animation: 'animation', proxy: 'proxy', containers: 'container', profiles: 'profile', ai: 'ai' }[item.id]!
        const title = {
          interceptor: 'API Interceptor', sandbox: 'Code Sandbox — run JS in active tab',
          animation: 'Animations — inspect & control CSS animations', proxy: 'Proxy Matrix — per-domain routing',
          containers: 'Storage Containers — tab isolation', profiles: 'Profiles — separate windows with their own logins', ai: 'AI Assistant',
        }[item.id]!
        return <RailBtn {...common} dev label={withKey(title)} active={activePanel === item.panel} onClick={() => toggle(item.panel!)}><FigmaIcon name={icon} /></RailBtn>
      }
      case 'ghost':
        return (
          <RailBtn {...common} label={ghostLabel} active={ghostMode} tone="purple" onClick={onToggleGhost}>
            <img src="./dhurta-mark-64.png" alt="" width={20} height={20} draggable={false}
              className={['h-5 w-5 shrink-0 object-contain transition-[filter,opacity] duration-150',
                ghostMode ? 'drop-shadow-[0_0_6px_rgb(var(--color-purple)/0.9)]' : 'opacity-75 grayscale-[40%]'].join(' ')} />
            {torConnecting && <span aria-hidden className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-warning animate-pulse" />}
          </RailBtn>
        )
      case 'chakra':
        return (
          <>
            <RailBtn
              onContextMenu={ctx}
              label={chakraBusy ? 'Activating…' : chakraActive ? 'Chakra Shield ON — click to disable' : 'Chakra Shield — enable all privacy features'}
              active={chakraActive} tone="accent" disabled={chakraBusy} onClick={onToggleChakra}
            >
              <FigmaIcon name="chakra" />
            </RailBtn>
            {chakraWarning && (
              <div role="alert" className="w-11 shrink-0 rounded-md border border-warning/50 bg-warning/10 px-1 py-1 text-[9px] leading-tight text-warning">
                <p className="font-semibold">Risk</p>
                <p className="text-warning/80 break-words">{chakraWarning}</p>
                <button onClick={onDismissChakraWarning} className="mt-0.5 text-warning/60 hover:text-warning">Dismiss</button>
              </div>
            )}
          </>
        )
      case 'omni':
        return (
          <RailBtn {...common} label="Dhurta Omni — Privacy Dashboard" onClick={() => onNavigate?.(item.url!)}>
            <Glyph>
              <path d="M10 2.5 4 5v4.2c0 3.5 2.6 6.4 6 7.3 3.4-.9 6-3.8 6-7.3V5z" />
              <circle cx="10" cy="9.5" r="2" />
            </Glyph>
          </RailBtn>
        )
      case 'data':
        return <RailBtn {...common} label="My Data Hub" active={activePanel === 'data'} onClick={() => toggle('data')}><FigmaIcon name="data" /></RailBtn>
      case 'transparency':
        return <RailBtn {...common} label="Transparency Dashboard" active={activePanel === 'transparency'} onClick={() => toggle('transparency')}><FigmaIcon name="log" /></RailBtn>
      case 'connect':
        return <RailBtn {...common} label="Browser Connect — sync tabs between Dhurta instances" active={activePanel === 'connect'} onClick={() => toggle('connect')}><FigmaButtonArt name="connect" /></RailBtn>
      case 'lock':
        return <RailBtn {...common} label={hasLock ? 'Lock Browser' : 'Set up Browser Lock'} onClick={hasLock ? onLock : onSetupLock}><FigmaIcon name="lock" /></RailBtn>
      case 'settings':
        return <RailBtn {...common} label="Settings" onClick={() => onNavigate?.(item.url!)}><FigmaIcon name="settings" /></RailBtn>
      default:
        return null
    }
  }

  const siteLinks = links.map(l => (
    <RailBtn key={l.id} label={l.name} onClick={() => onOpenSite?.(l.url)} onContextMenu={e => { e.preventDefault(); openSetupMenu(undefined, l) }}>
      <SmartFavicon url={l.url} name={l.name} icon={l.icon} size={20} className="rounded bg-[#E8EDF4] object-contain p-0.5"
        letterClassName="flex items-center justify-center rounded bg-surface-3 text-[11px] font-semibold text-text" />
    </RailBtn>
  ))

  const visible = (g: string) => SIDEBAR_ITEMS.filter(i => i.group === g && (i.locked || !hidden.includes(i.id)))
  const top    = (['browse', 'developer'] as const).map(visible).filter(list => list.length)
  const bottom = (['privacy'] as const).map(visible).filter(list => list.length)
  const system = visible('system')

  return (
    <aside
      className="relative w-12 shrink-0 z-50 flex flex-col items-center gap-0.5 py-2 bg-obsidian border-r-[0.5px] border-border overflow-y-auto overflow-x-hidden no-scrollbar"
      onContextMenu={e => { if (e.target === e.currentTarget) { e.preventDefault(); openSetupMenu() } }}
    >
      {top.map((list, gi) => (
        <React.Fragment key={gi}>
          {gi > 0 && <Separator />}
          {list.map(i => (
            <React.Fragment key={i.id}>
              {i.id === 'addsite' && siteLinks}
              {renderItem(i)}
            </React.Fragment>
          ))}
          {gi === 0 && hidden.includes('addsite') && siteLinks}
        </React.Fragment>
      ))}

      <div className="flex-1 min-h-2" onContextMenu={e => { e.preventDefault(); openSetupMenu() }} />

      {bottom.map((list, gi) => (
        <React.Fragment key={gi}>
          {list.map(i => <React.Fragment key={i.id}>{renderItem(i)}</React.Fragment>)}
        </React.Fragment>
      ))}
      <RailBtn label="Customize sidebar" onClick={() => openSetupMenu()}>
        <Glyph><circle cx="5" cy="10" r="1.1" fill="currentColor" stroke="none" /><circle cx="10" cy="10" r="1.1" fill="currentColor" stroke="none" /><circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" /></Glyph>
      </RailBtn>
      {system.map(i => <React.Fragment key={i.id}>{renderItem(i)}</React.Fragment>)}
    </aside>
  )
}
