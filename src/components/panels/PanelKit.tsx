import React from 'react'

/**
 * Shared building blocks for side panels — Figma "03 Panel shell"
 * (header 2:1047, search toolbar 2:1052) and the list patterns used by
 * the 04–06 panel screens. App.tsx renders the global close (×) button at
 * the header's top-right, so headers keep right padding clear for it.
 */

export function Panel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`flex h-full w-full min-w-0 flex-col bg-surface ${className}`}>{children}</div>
}

export function PanelHeader({ title, icon, actions, subtitle }: {
  title: string
  icon?: React.ReactNode
  actions?: React.ReactNode
  subtitle?: React.ReactNode
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 bg-surface-2 pl-3 pr-[76px]">
      {icon && <span className="flex shrink-0 items-center text-secondary">{icon}</span>}
      <h2 className="min-w-0 flex-1 truncate text-[15px] leading-[21px] text-text">{title}</h2>
      {subtitle && <span className="shrink-0 font-mono text-[11px] text-muted">{subtitle}</span>}
      {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
    </div>
  )
}

export function PanelSearch({ value, onChange, placeholder, right }: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  right?: React.ReactNode
}) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b-[0.5px] border-border px-3">
      <span aria-hidden className="text-[12px] text-muted">⌕</span>
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder.replace(/…$/, '')}
        spellCheck={false}
        className="h-full min-w-0 flex-1 bg-transparent text-[12px] text-text outline-none placeholder:text-muted"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="Clear search" className="text-[12px] text-muted hover:text-text">×</button>
      )}
      {right}
    </div>
  )
}

/** Thin toolbar row under the header — filters, segmented controls, counts. */
export function PanelToolbar({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`flex min-h-9 shrink-0 items-center gap-2 border-b-[0.5px] border-border px-3 py-1.5 ${className}`}>{children}</div>
}

export function PanelBody({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${className}`}>{children}</div>
}

/** Collapsible group row: "▾  Name ......... 12" (Figma 2:1074). */
export function SectionRow({ label, count, open, onToggle, actions }: {
  label: React.ReactNode
  count?: number | string
  open?: boolean
  onToggle?: () => void
  actions?: React.ReactNode
}) {
  const content = (
    <>
      {onToggle !== undefined && <span aria-hidden className="w-2.5 shrink-0 text-[9px] text-muted">{open ? '▾' : '▸'}</span>}
      <span className="min-w-0 flex-1 truncate text-left text-[12px] text-text">{label}</span>
      {count !== undefined && <span className="shrink-0 font-mono text-[11px] text-muted">{count}</span>}
    </>
  )
  return (
    <div className="group flex h-10 shrink-0 items-center gap-2 px-3">
      {onToggle
        ? <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent">{content}</button>
        : <div className="flex min-w-0 flex-1 items-center gap-2">{content}</div>}
      {actions && <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">{actions}</div>}
    </div>
  )
}

/** Small uppercase-free section caption used inside panel bodies. */
export function SectionLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-3 pb-1 pt-3">
      <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-muted">{children}</span>
      {right}
    </div>
  )
}

/** Two-line item: 13px title + 11px mono meta (Figma bookmark / history rows). */
export function ItemRow({ title, meta, leading, trailing, onClick, active, indent = true, titleClassName = '' }: {
  title: React.ReactNode
  meta?: React.ReactNode
  leading?: React.ReactNode
  trailing?: React.ReactNode
  onClick?: () => void
  active?: boolean
  indent?: boolean
  titleClassName?: string
}) {
  return (
    <div className={`group relative flex items-center gap-2 rounded-md transition-colors duration-[120ms] hover:bg-surface-2 ${indent ? 'mx-1 px-3' : 'px-3'} ${active ? 'bg-surface-2' : ''}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left focus-visible:outline-none disabled:cursor-default"
      >
        {leading && <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted">{leading}</span>}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={`truncate text-[13px] leading-[19px] text-text ${titleClassName}`}>{title}</span>
          {meta && <span className="truncate font-mono text-[11px] leading-[17px] text-muted">{meta}</span>}
        </span>
      </button>
      {trailing && <div className="flex shrink-0 items-center gap-0.5">{trailing}</div>}
    </div>
  )
}

/** 24px icon button shown on hover in rows / headers. */
export function IconBtn({ label, onClick, children, tone = 'default', className = '', active, disabled }: {
  label: string
  onClick: () => void
  children: React.ReactNode
  tone?: 'default' | 'danger'
  className?: string
  active?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={label}
      aria-label={label}
      onClick={e => { e.stopPropagation(); onClick() }}
      className={[
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[13px] leading-none disabled:pointer-events-none disabled:opacity-30 transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
        active ? 'bg-secondary-tint text-secondary' : 'text-muted hover:bg-hover',
        tone === 'danger' ? 'hover:text-danger' : 'hover:text-text',
        className,
      ].join(' ')}
    >
      {children}
    </button>
  )
}

export function Btn({ children, onClick, variant = 'secondary', disabled, className = '', type = 'button', title }: {
  children: React.ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  disabled?: boolean
  className?: string
  type?: 'button' | 'submit'
  title?: string
}) {
  const styles = {
    primary: 'bg-accent text-on-accent hover:brightness-110',
    secondary: 'bg-secondary-tint text-secondary hover:brightness-125',
    ghost: 'border-[0.5px] border-border text-text hover:bg-hover',
    danger: 'bg-danger/15 text-danger hover:bg-danger/25',
  }[variant]
  return (
    <button
      type={type}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[12px] font-medium transition-all duration-[120ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40 ${styles} ${className}`}
    >
      {children}
    </button>
  )
}

/** Segmented filter control (All / Images / …). */
export function Segmented<T extends string>({ value, options, onChange, className = '' }: {
  value: T
  options: { value: T; label: React.ReactNode }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div role="tablist" className={`flex min-w-0 items-center gap-0.5 rounded-lg bg-obsidian p-0.5 ${className}`}>
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={[
            'h-6 min-w-0 flex-1 truncate rounded-md px-2 text-[11px] transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
            value === o.value ? 'bg-surface-3 text-text' : 'text-muted hover:text-text',
          ].join(' ')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** On/off switch — Figma "Toggle on" / "Toggle off" assets, 32×18. */
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative h-[18px] w-8 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-40"
    >
      <img src={checked ? './icons/ui/toggle-on.svg' : './icons/ui/toggle-off.svg'} width={32} height={18} alt="" draggable={false} className="block" />
    </button>
  )
}

/** Labelled setting row with a control on the right. */
export function SettingRow({ title, description, control }: { title: React.ReactNode; description?: React.ReactNode; control: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] leading-[19px] text-text">{title}</span>
        {description && <span className="text-[11px] leading-[16px] text-muted">{description}</span>}
      </div>
      {control}
    </div>
  )
}

/** Rounded card container (raised surface). */
export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-[10px] bg-surface-3 p-3 ${className}`}>{children}</div>
}

/** Status pill: tone dot + mono label. */
export function StatusPill({ tone, children }: { tone: 'success' | 'warning' | 'danger' | 'info' | 'muted' | 'secondary'; children: React.ReactNode }) {
  const t = {
    success: 'bg-success/15 text-success', warning: 'bg-warning/15 text-warning', danger: 'bg-danger/15 text-danger',
    info: 'bg-info/15 text-info', muted: 'bg-surface-3 text-muted', secondary: 'bg-secondary-tint text-secondary',
  }[tone]
  return <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[10px] ${t}`}>{children}</span>
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-[13px] text-text">{title}</p>
      {hint && <p className="max-w-[240px] text-[11px] leading-[16px] text-muted">{hint}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  )
}

export const TextInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function TextInput(props, ref) {
  const { className = '', ...rest } = props
  return (
    <input
      ref={ref}
      spellCheck={false}
      {...rest}
      className={`h-8 min-w-0 rounded-lg border-[0.5px] border-border bg-obsidian px-2.5 text-[12px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent ${className}`}
    />
  )
})
