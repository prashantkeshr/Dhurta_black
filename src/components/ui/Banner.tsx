import React from 'react'

/**
 * Shared inline banner (design ref: "Banner / Ghost", "Banner / Update"): a
 * rounded, tone-tinted bar that sits under the toolbar. Tone colours the
 * border, background, icon and lead text; secondary copy should use
 * `text-text-dim` so it stays readable on every tint.
 */
export type BannerTone = 'accent' | 'secondary' | 'success' | 'warning' | 'danger' | 'info' | 'purple'

// Static class strings so Tailwind can see them.
const SHELL: Record<BannerTone, string> = {
  accent:    'border-accent/25 bg-accent/10 text-accent',
  secondary: 'border-secondary/25 bg-secondary/10 text-secondary',
  success:   'border-success/25 bg-success/10 text-success',
  warning:   'border-warning/25 bg-warning/10 text-warning',
  danger:    'border-danger/30 bg-danger/10 text-danger',
  info:      'border-info/25 bg-info/10 text-info',
  purple:    'border-purple/25 bg-purple/10 text-purple',
}
const SOLID: Record<BannerTone, string> = {
  accent:    'bg-accent text-on-accent',
  secondary: 'bg-secondary text-on-accent',
  success:   'bg-success text-on-accent',
  warning:   'bg-warning text-on-accent',
  danger:    'bg-danger text-white',
  info:      'bg-info text-on-accent',
  purple:    'bg-purple text-on-accent',
}
const GHOST: Record<BannerTone, string> = {
  accent:    'hover:bg-accent/15',
  secondary: 'hover:bg-secondary/15',
  success:   'hover:bg-success/15',
  warning:   'hover:bg-warning/15',
  danger:    'hover:bg-danger/15',
  info:      'hover:bg-info/15',
  purple:    'hover:bg-purple/15',
}
const BAR: Record<BannerTone, string> = {
  accent: 'bg-accent', secondary: 'bg-secondary', success: 'bg-success', warning: 'bg-warning',
  danger: 'bg-danger', info: 'bg-info', purple: 'bg-purple',
}

export function Banner({ tone, icon, children, actions, onClose, closeLabel = 'Dismiss', details, className = '' }: {
  tone: BannerTone
  icon?: React.ReactNode
  children: React.ReactNode
  actions?: React.ReactNode
  onClose?: () => void
  closeLabel?: string
  /** Optional extra rows shown under the main line, inside the same tinted shell. */
  details?: React.ReactNode
  className?: string
}) {
  return (
    <div className={`shrink-0 px-2 py-1 ${className}`} role="status">
      <div className={`overflow-hidden rounded-[10px] border text-[12px] ${SHELL[tone]}`}>
      <div className="flex min-h-8 items-center gap-2.5 px-3 py-1">
        {icon && <span className="flex shrink-0 items-center text-[13px] leading-none" aria-hidden>{icon}</span>}
        <div className="min-w-0 flex-1 leading-snug">{children}</div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        {onClose && (
          <button
            onClick={onClose}
            title={closeLabel}
            aria-label={closeLabel}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] text-muted transition-colors hover:text-text ${GHOST[tone]}`}
          >✕</button>
        )}
      </div>
      {details && <div className="border-t border-white/5">{details}</div>}
      </div>
    </div>
  )
}

export function BannerButton({ tone, variant = 'ghost', onClick, children, title, disabled }: {
  tone: BannerTone
  variant?: 'solid' | 'ghost' | 'outline'
  onClick?: () => void
  children: React.ReactNode
  title?: string
  disabled?: boolean
}) {
  const v = variant === 'solid'
    ? `${SOLID[tone]} hover:brightness-110`
    : variant === 'outline'
      ? 'border border-border text-text-dim hover:text-text hover:bg-hover'
      : GHOST[tone]
  return (
    <button
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={`h-6 whitespace-nowrap rounded-md px-2.5 text-[11px] font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${v}`}
    >{children}</button>
  )
}

export function BannerProgress({ tone, percent, width = 90 }: { tone: BannerTone; percent: number; width?: number }) {
  return (
    <span className="inline-block h-1 overflow-hidden rounded-full bg-border align-middle" style={{ width }}>
      <span className={`block h-full rounded-full transition-[width] duration-300 ${BAR[tone]}`} style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </span>
  )
}
