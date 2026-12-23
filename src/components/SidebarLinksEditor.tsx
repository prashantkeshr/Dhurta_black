import { useEffect, useRef, useState } from 'react'
import { ADD_LINK_KEY, MAX_SIDEBAR_LINKS, siteName, toWebUrl, useSidebarLinks } from '../constants/sidebarLinks'
import { Btn, IconBtn, TextInput } from './panels/PanelKit'
import SmartFavicon from './SmartFavicon'

/** Settings → Appearance → Sidebar: the user's own site links. */
export default function SidebarLinksEditor() {
  const { links, has, add, remove, update, move } = useSidebarLinks()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const urlRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const start = () => {
      if (!sessionStorage.getItem(ADD_LINK_KEY)) return
      sessionStorage.removeItem(ADD_LINK_KEY)
      setTimeout(() => { urlRef.current?.scrollIntoView({ block: 'center' }); urlRef.current?.focus() }, 100)
    }
    start()
    window.addEventListener('dhurta:settingsSection', start)
    return () => window.removeEventListener('dhurta:settingsSection', start)
  }, [])

  const reset = () => { setUrl(''); setName(''); setError(''); setEditing(null) }
  const submit = () => {
    const web = toWebUrl(url)
    if (!web) return setError('Enter a web address, like github.com')
    if (has(web) && links.find(l => l.url === web)?.id !== editing) return setError('That site is already on the sidebar')
    const label = name.trim() || siteName(web)
    if (editing) {
      const old = links.find(l => l.id === editing)
      update(editing, { url: web, name: label, icon: old?.url === web ? old.icon : undefined })
    } else add(web, label)
    reset()
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Your sites</p>
      {links.map((l, i) => (
        <div key={l.id} className="flex h-9 items-center gap-2">
          <SmartFavicon url={l.url} name={l.name} icon={l.icon} size={20} className="rounded bg-[#E8EDF4] object-contain p-0.5"
            letterClassName="flex items-center justify-center rounded bg-surface-3 text-[11px] font-semibold text-text" />
          <span className="min-w-0 flex-1 truncate text-[12px] text-text" title={l.url}>{l.name} <span className="text-muted">{siteName(l.url)}</span></span>
          <IconBtn label={`Move ${l.name} up`} disabled={i === 0} onClick={() => move(l.id, -1)}>↑</IconBtn>
          <IconBtn label={`Move ${l.name} down`} disabled={i === links.length - 1} onClick={() => move(l.id, 1)}>↓</IconBtn>
          <IconBtn label={`Edit ${l.name}`} onClick={() => { setEditing(l.id); setUrl(l.url); setName(l.name); setError(''); urlRef.current?.focus() }}>✎</IconBtn>
          <IconBtn label={`Remove ${l.name}`} onClick={() => { remove(l.id); if (editing === l.id) reset() }}>✕</IconBtn>
        </div>
      ))}
      {links.length < MAX_SIDEBAR_LINKS || editing ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); submit() }}>
          <TextInput ref={urlRef} value={url} onChange={e => { setUrl(e.target.value); setError('') }} placeholder="Site address, like github.com" aria-label="Site address" aria-invalid={!!error} className="min-w-[180px] flex-[2]" />
          <TextInput value={name} maxLength={60} onChange={e => setName(e.target.value)} placeholder="Name (optional)" aria-label="Name" className="min-w-[120px] flex-1" />
          <Btn type="submit" variant="secondary" disabled={!url.trim()}>{editing ? 'Save' : 'Add site'}</Btn>
          {editing && <Btn type="button" variant="ghost" onClick={reset}>Cancel</Btn>}
        </form>
      ) : <p className="text-[11px] text-muted">The sidebar holds up to {MAX_SIDEBAR_LINKS} sites.</p>}
      {error && <p role="alert" className="text-[11px] text-danger">{error}</p>}
    </div>
  )
}
