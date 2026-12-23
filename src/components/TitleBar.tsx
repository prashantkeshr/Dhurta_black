import React, { useCallback, useEffect, useState } from 'react'
import type { BrowserProfile } from '../types'

interface Props {
  /** Active page title — mirrored to the OS window title (taskbar / Alt+Tab). */
  title: string
}

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

/** Figma "Title bar" (2:294): 32px, Dhurta mark + "Dhurta Black" + "Dev Browser" badge, drag region, window controls. */
export default function TitleBar({ title }: Props) {
  const [profile, setProfile] = useState<BrowserProfile | null>(null)
  const loadProfile = useCallback(() => {
    if (isElectron) window.dhurta.getProfiles().then(all => setProfile(all.find(p => p.current) ?? null)).catch(() => {})
  }, [])
  useEffect(() => {
    loadProfile()
    window.addEventListener('dhurta:profilesChanged', loadProfile)
    return () => window.removeEventListener('dhurta:profilesChanged', loadProfile)
  }, [loadProfile])

  const extra = isElectron && window.dhurta.isExtraProfile && profile ? ` (${profile.name})` : ''
  useEffect(() => {
    document.title = (title ? `${title} — Dhurta Black` : 'Dhurta Black Dev Browser') + extra
  }, [title, extra])

  const showWinControls = !isElectron || window.dhurta.platform !== 'darwin'

  return (
    <div className="drag-region relative z-[9999] flex h-8 shrink-0 select-none items-center gap-2 bg-obsidian pl-3">
      <img src="./dhurta-mark-64.png" alt="" width={16} height={16} draggable={false} className="h-4 w-4 shrink-0 object-contain" />
      <span className="text-[11px] font-medium leading-none text-text">Dhurta Black</span>
      <span className="flex h-4 items-center rounded bg-surface-2 px-1.5 font-mono text-[10px] leading-none text-accent">Dev Browser</span>
      <div className="h-full flex-1" />

      {profile && (
        <button
          type="button"
          aria-haspopup="menu"
          aria-label={`Profile: ${profile.name}. Switch profile`}
          title={`Profile: ${profile.name}`}
          onClick={e => { const r = e.currentTarget.getBoundingClientRect(); window.dhurta.showProfileMenu(r.left, r.bottom) }}
          className="no-drag flex h-6 max-w-[160px] shrink-0 items-center gap-1.5 rounded-full px-1.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        >
          <span aria-hidden className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-semibold leading-none" style={{ background: profile.color, color: '#0D1015' }}>{[...profile.name][0]?.toUpperCase()}</span>
          <span className="truncate text-[11px] leading-none text-text">{profile.name}</span>
        </button>
      )}

      {showWinControls && (
        <div className="no-drag flex h-full shrink-0 items-center">
          <WinBtn label="Minimize" onClick={() => isElectron && window.dhurta.minimize()}>
            <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1"><line x1="0" y1="5.5" x2="10" y2="5.5" /></svg>
          </WinBtn>
          <WinBtn label="Maximize" onClick={() => isElectron && window.dhurta.maximize()}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
          </WinBtn>
          <WinBtn label="Close" danger onClick={() => isElectron && window.dhurta.close()}>
            <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.1"><line x1="0" y1="0" x2="10" y2="10" /><line x1="10" y1="0" x2="0" y2="10" /></svg>
          </WinBtn>
        </div>
      )}
    </div>
  )
}

function WinBtn({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={[
        'flex h-8 w-[46px] items-center justify-center text-muted transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent',
        danger ? 'hover:bg-danger hover:text-on-accent' : 'hover:bg-surface-2 hover:text-text',
      ].join(' ')}
    >
      {children}
    </button>
  )
}
