import React, { useCallback, useEffect, useState } from 'react'
import type { Extension } from '../../types'
import { Panel, PanelHeader, PanelSearch, PanelBody, IconBtn, EmptyState, Btn, Toggle, TextInput } from './PanelKit'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'
const navigate = (url: string) => window.dispatchEvent(new CustomEvent('dhurta:navigate', { detail: url }))

/** Figma "Extensions" (2:1187): installed list with toggles, details row, store button. */
export default function ExtensionsPanel() {
  const [extensions, setExtensions] = useState<Extension[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null)
  const [slug, setSlug] = useState('')
  const [showMore, setShowMore] = useState(false)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!isElectron) return
    try { setExtensions(await api().getExtensions()) } catch { /* ignore */ }
  }, [])

  const toastTimer = React.useRef<ReturnType<typeof setTimeout>>()
  const showToast = (text: string, ok = true) => {
    setToast({ text, ok })
    clearTimeout(toastTimer.current)
    // Errors stay until dismissed — they usually explain what to fix.
    if (ok) toastTimer.current = setTimeout(() => setToast(null), 4000)
  }

  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    if (!isElectron) return
    const handler = (p: { id: string; name: string }) => { refresh(); showToast(`Installed ${p.name || p.id}`) }
    api().on('extension:installed', handler as never)
    return () => api().off('extension:installed', handler as never)
  }, [refresh])

  // Download progress of an install or update started from this panel.
  const [progress, setProgress] = useState('')
  useEffect(() => {
    if (!isElectron) return
    const on = (text: string) => setProgress(text)
    api().on('extension:progress', on as never)
    return () => api().off('extension:progress', on as never)
  }, [])

  const [updates, setUpdates] = useState<{ id: string; name: string; from: string; to: string }[] | null>(null)
  const checkUpdates = () => withLoading(async () => {
    const found = await api().checkExtensionUpdates()
    setUpdates(found)
    if (!found.length) showToast('All store extensions are up to date')
  })
  const updateAll = () => withLoading(async () => {
    const failed: string[] = []
    for (const u of updates ?? []) {
      const r = await api().updateExtension(u.id)
      if (r.error && r.error !== 'Cancelled') failed.push(`${u.name}: ${r.error}`)
    }
    setUpdates(null); await refresh()
    if (failed.length) showToast(failed.join(' · '), false)
    else showToast('Extensions updated. Reload open pages to use the new versions.')
  })

  const withLoading = async (fn: () => Promise<void>) => {
    setLoading(true)
    try { await fn() } finally { setLoading(false); setProgress('') }
  }

  const handleLoad = () => withLoading(async () => {
    const r = await api().loadExtension()
    if (r.error && r.error !== 'Cancelled') showToast(r.error, false)
    else if (r.id) { showToast(`Loaded ${r.name}`); await refresh() }
  })
  const handleLoadCrx = () => withLoading(async () => {
    const r = await api().loadCrxExtension()
    if (r.error && r.error !== 'Cancelled') showToast(r.error, false)
    else if (r.id) { showToast(`Installed ${r.name} v${r.version}`); await refresh() }
  })
  // One field takes a Chrome Web Store link/ID or a Firefox Add-ons link/name.
  const webStoreId = (v: string) => v.match(/(?:^|\/)([a-p]{32})(?:[/?#]|$)/)?.[1] ?? null
  const handleInstallBySlug = () => {
    const s = slug.trim()
    if (!s) return
    withLoading(async () => {
      const wsId = webStoreId(s)
      showToast(wsId ? 'Downloading from Chrome Web Store…' : 'Downloading from Firefox Add-ons…')
      const r = wsId ? await api().installExtensionFromWebStore(wsId) : await api().installExtensionFromAMO(s)
      if (r.error === 'Cancelled') setToast(null)
      else if (r.error) showToast(r.error, false)
      else if (r.id) { setSlug(''); showToast(`Installed ${r.name}`); await refresh() }
    })
  }
  const handleRemove = async (ext: Extension) => {
    setConfirmRemoveId(null)
    const ok = await api().removeExtension(ext.id)
    if (ok) { showToast(`Removed ${ext.name || ext.id}`); await refresh() } else showToast('Could not remove the extension', false)
  }
  const handleToggle = async (ext: Extension) => {
    const r = await api().toggleExtension(ext.id)
    if (r.error) { showToast(r.error, false); return }
    setExtensions(prev => prev.map(e => e.id === ext.id ? { ...e, enabled: r.enabled, id: r.newId ?? e.id } : e))
  }
  const openDetails = async (ext: Extension) => {
    if (ext.optionsPage) {
      const r = await api().openExtensionOptions(ext.id)
      if (r?.error) showToast(r.error, false)
      else if (r?.url) navigate(r.url)
    } else if (ext.popupPage) {
      const r = await api().openExtensionPopup(ext.id) as { error?: string } | void
      if (r && r.error) showToast(r.error, false)
    }
  }

  const q = query.trim().toLowerCase()
  const visible = q ? extensions.filter(e => `${e.name} ${e.description}`.toLowerCase().includes(q)) : extensions
  const activeCount = extensions.filter(e => e.enabled !== false).length

  return (
    <Panel>
      <PanelHeader
        title="Extensions"
        actions={<IconBtn label="Install options" onClick={() => setShowMore(v => !v)} active={showMore}>⌖</IconBtn>}
      />
      <PanelSearch value={query} onChange={setQuery} placeholder="Search extensions…" />

      {toast && (
        <div role={toast.ok ? 'status' : 'alert'} className={`mx-3 mt-2 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px] leading-[17px] ${toast.ok ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'}`}>
          <span className="min-w-0 flex-1 break-words">{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">✕</button>
        </div>
      )}

      {progress && <p role="status" className="mx-3 mt-2 rounded-lg bg-surface-2 px-3 py-2 font-mono text-[11px] text-text">{progress}</p>}

      <PanelBody className="pb-2">
        {showMore && (
          <div className="mx-3 mt-2 flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
            <p className="text-[12px] text-text">Install from a store link</p>
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); handleInstallBySlug() }}>
              <TextInput value={slug} onChange={e => setSlug(e.target.value)} placeholder="Chrome Web Store or Firefox Add-ons link" className="flex-1" aria-label="Store link, extension ID or add-on name" />
              <Btn type="submit" variant="secondary" disabled={!slug.trim() || loading}>{loading ? 'Installing…' : 'Install'}</Btn>
            </form>
            <div className="flex gap-2">
              <Btn variant="ghost" className="flex-1" onClick={handleLoad} disabled={loading}>Load unpacked</Btn>
              <Btn variant="ghost" className="flex-1" onClick={handleLoadCrx} disabled={loading}>Install from file</Btn>
            </div>
            <p className="text-[11px] leading-[16px] text-muted">Paste a store link, a 32-letter Chrome extension ID or a Firefox add-on name. Files can be .crx, .xpi or .zip. Extensions run on normal and container tabs; Ghost tabs stay isolated.</p>
          </div>
        )}

        <div className="flex h-10 items-center gap-2 px-3">
          <span className="min-w-0 flex-1 text-[12px] uppercase text-text">Installed</span>
          <span className="font-mono text-[11px] text-muted" title={`${activeCount} enabled`}>{extensions.length}</span>
        </div>

        {extensions.length > 0 && (
          <div className="px-3 pb-1">
            {updates?.length
              ? <Btn variant="secondary" className="w-full" onClick={updateAll} disabled={loading}>{`Update ${updates.length === 1 ? updates[0].name : `${updates.length} extensions`}`}</Btn>
              : <button type="button" onClick={checkUpdates} disabled={loading} className="text-[11px] text-muted hover:text-text disabled:opacity-50">{loading ? 'Working…' : 'Check for updates'}</button>}
          </div>
        )}

        {extensions.length === 0 ? (
          <EmptyState title="No extensions installed" hint="Browse a store below, or use ⌖ to install by name or from a file." />
        ) : visible.length === 0 ? (
          <EmptyState title="No matches" hint={`No installed extension matches “${query}”.`} />
        ) : visible.map(ext => {
          const enabled = ext.enabled !== false
          return (
            <div key={ext.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-center gap-2">
                <p className={`min-w-0 flex-1 truncate text-[13px] leading-[19px] ${enabled ? 'text-text' : 'text-muted'}`} title={ext.name}>{ext.name || ext.id}</p>
                <Toggle checked={enabled} onChange={() => handleToggle(ext)} label={enabled ? `Disable ${ext.name}` : `Enable ${ext.name}`} />
              </div>
              <p className="truncate text-[11px] leading-[17px] text-muted" title={ext.description}>
                {(ext.description || 'Extension').split(/[.\n]/)[0].slice(0, 60)} · v{ext.version}
              </p>
              {confirmRemoveId === ext.id ? (
                <div className="flex h-10 items-center gap-2 px-3">
                  <span className="min-w-0 flex-1 text-[12px] text-danger">Remove this extension?</span>
                  <button type="button" onClick={() => handleRemove(ext)} className="font-mono text-[11px] text-danger hover:underline">Remove</button>
                  <button type="button" onClick={() => setConfirmRemoveId(null)} className="font-mono text-[11px] text-muted hover:text-text">Keep</button>
                </div>
              ) : (
                <div className="group flex h-10 items-center gap-2 rounded-md px-3 hover:bg-surface-2">
                  <span className="min-w-0 flex-1 text-[12px] text-text">{ext.optionsPage ? 'Options' : ext.popupPage ? 'Popup' : 'Permissions'}</span>
                  <button type="button" onClick={() => setConfirmRemoveId(ext.id)} className="hidden font-mono text-[11px] text-muted hover:text-danger group-hover:inline">Remove</button>
                  {(ext.optionsPage || ext.popupPage) && (
                    <button type="button" onClick={() => openDetails(ext)} className="font-mono text-[11px] text-muted hover:text-text">Details&nbsp;&nbsp;↗</button>
                  )}
                </div>
              )}
            </div>
          )
        })}

        <div className="flex flex-col gap-2 p-4">
          <Btn variant="primary" className="w-full" onClick={() => navigate('https://chromewebstore.google.com')}>Browse extension store</Btn>
          <button type="button" onClick={() => navigate('https://addons.mozilla.org/en-US/firefox/')} className="text-[11px] text-muted hover:text-text">or browse Firefox Add-ons</button>
        </div>
      </PanelBody>
    </Panel>
  )
}
