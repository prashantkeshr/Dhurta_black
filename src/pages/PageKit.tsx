import React from 'react'
import Icon from '../components/ui/Icon'

/**
 * Building blocks for full-page dhurta:// views (History, Bookmarks, Downloads…).
 * Same tokens and rhythm as the side panels, scaled up for a full content area.
 */

export function PageShell({ icon, title, subtitle, search, actions, footer, children, maxWidth = 'max-w-4xl' }: {
  icon: string
  title: string
  subtitle?: React.ReactNode
  search?: React.ReactNode
  actions?: React.ReactNode
  footer?: React.ReactNode
  children: React.ReactNode
  maxWidth?: string
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-obsidian text-text">
      <header className="shrink-0 border-b-[0.5px] border-border bg-surface">
        <div className={`mx-auto flex w-full flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4 ${maxWidth}`}>
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent">
              <Icon src={icon} size={18} />
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-[18px] font-medium leading-tight text-text">{title}</h1>
              {subtitle && <p className="mt-0.5 font-mono text-[11px] text-muted">{subtitle}</p>}
            </div>
          </div>
          {search && <div className="min-w-[200px] max-w-md flex-1">{search}</div>}
          {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      </header>
      <main className="flex-1 overflow-y-auto">
        <div className={`mx-auto w-full px-6 py-5 ${maxWidth}`}>{children}</div>
      </main>
      {footer && (
        <footer className="shrink-0 border-t-[0.5px] border-border bg-surface">
          <div className={`mx-auto flex w-full items-center gap-3 px-6 py-2.5 ${maxWidth}`}>{footer}</div>
        </footer>
      )}
    </div>
  )
}

export function PageSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative flex h-9 items-center rounded-full border-[0.5px] border-border bg-surface-3 pl-3.5 pr-2 transition-colors focus-within:border-accent/70">
      <span className="text-[13px] text-accent" aria-hidden>⌕</span>
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent px-2.5 text-[13px] text-text outline-none placeholder:text-muted"
      />
      {value && (
        <button onClick={() => onChange('')} aria-label="Clear search"
          className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] text-muted transition-colors hover:bg-hover hover:text-text">✕</button>
      )}
    </div>
  )
}

export function SectionLabel({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="mb-1.5 flex items-center gap-2 px-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
      {children}
      {count != null && <span className="rounded bg-surface-3 px-1.5 py-px text-[10px] tracking-normal text-text-dim">{count}</span>}
    </h2>
  )
}

export function RowIconBtn({ children, onClick, title, tone = 'default' }: {
  children: React.ReactNode
  onClick: (e: React.MouseEvent) => void
  title: string
  tone?: 'default' | 'accent' | 'danger'
}) {
  const t = tone === 'accent'
    ? 'text-accent hover:bg-accent/15'
    : tone === 'danger'
      ? 'text-muted hover:bg-danger/15 hover:text-danger'
      : 'text-muted hover:bg-hover hover:text-text'
  return (
    <button onClick={onClick} title={title} aria-label={title}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[12px] transition-colors ${t}`}>
      {children}
    </button>
  )
}

export function Checkbox({ checked, onToggle, label }: { checked: boolean; onToggle: (e: React.MouseEvent) => void; label: string }) {
  return (
    <button
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={[
        'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
        checked ? 'border-accent bg-accent text-on-accent' : 'border-border group-hover:border-muted',
      ].join(' ')}
    >
      {checked && <span className="text-[10px] leading-none">✓</span>}
    </button>
  )
}

export function PageEmpty({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-2 text-muted">
        <Icon src={icon} size={22} />
      </span>
      <p className="text-[14px] text-text">{title}</p>
      {hint && <p className="max-w-[280px] text-[12px] leading-relaxed text-muted">{hint}</p>}
    </div>
  )
}

export function Favicon({ src, url, size = 16 }: { src?: string; url: string; size?: number }) {
  const [failed, setFailed] = React.useState(false)
  const letter = (() => { try { return new URL(url).hostname.replace(/^www\./, '')[0] ?? '?' } catch { return '?' } })()
  if (src && !failed) {
    return <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-sm object-contain" onError={() => setFailed(true)} />
  }
  return (
    <span className="flex shrink-0 items-center justify-center rounded bg-surface-3 font-mono uppercase text-secondary"
      style={{ width: size, height: size, fontSize: Math.max(8, size * 0.55) }}>
      {letter}
    </span>
  )
}
