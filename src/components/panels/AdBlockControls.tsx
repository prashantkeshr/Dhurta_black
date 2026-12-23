import { useCallback, useEffect, useState } from 'react'
import type { AdBlockStatus } from '../../types'
import { Toggle } from './PanelKit'

/** The browser's own ad blocker: everywhere, and for the site in front. */
export default function AdBlockControls({ activeTabUrl }: { activeTabUrl?: string }) {
  const [s, setS] = useState<AdBlockStatus | null>(null)
  const [showSites, setShowSites] = useState(false)
  const load = useCallback(() => { window.dhurta?.adBlockStatus().then(setS).catch(() => {}) }, [])

  useEffect(() => {
    if (!window.dhurta) return
    load()
    const timer = setInterval(load, 2000)
    window.dhurta.on('ads:changed', load as never)
    return () => { clearInterval(timer); window.dhurta.off('ads:changed', load as never) }
  }, [load, activeTabUrl])

  if (!s) return null
  const here = s.site && (s.on || s.ghost)
  return (
    <section aria-label="Ad blocker" className="mx-3 mt-2 flex flex-col gap-2 rounded-[10px] bg-surface-2 p-3">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[13px] leading-[19px] text-text">Ad blocker</span>
          <span className="text-[11px] leading-[16px] text-muted">
            {s.ghost && !s.on ? 'Off, but always on in Ghost tabs' : s.on ? 'Blocks ads and trackers on every site' : 'Off on every site'}
          </span>
        </div>
        <Toggle checked={s.on} onChange={v => { setS({ ...s, on: v }); window.dhurta.setAdBlock(v).then(load) }} label="Ad blocker" />
      </div>
      {here && (
        <div className="flex items-center gap-2 border-t border-border pt-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[12px] leading-[18px] text-text">On {s.site}</span>
            <span className="text-[11px] leading-[16px] text-muted">
              {s.neverHere ? 'Never blocked here, or videos stop playing' : s.siteOff ? 'Off for this site' : `${s.blocked.toLocaleString()} blocked on this page`}
            </span>
          </div>
          {!s.neverHere && <Toggle checked={!s.siteOff} onChange={v => { setS({ ...s, siteOff: !v }); window.dhurta.setAdBlockForSite(s.site, v).then(load) }} label={`Ad blocker on ${s.site}`} />}
        </div>
      )}
      <p className="text-[11px] leading-[16px] text-muted">
        {here && !s.neverHere ? 'Page broken? Turn it off for this site first. The page reloads by itself.' : 'A change applies when you reload a page.'}
      </p>
      {s.sites.length > 0 && (
        <>
          <button type="button" aria-expanded={showSites} onClick={() => setShowSites(v => !v)} className="w-fit text-left text-[11px] leading-[16px] text-muted hover:text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent">
            <span aria-hidden>{showSites ? '▾' : '▸'}</span> Off on {s.sites.length} {s.sites.length === 1 ? 'site' : 'sites'}
          </button>
          {showSites && s.sites.map(site => (
            <div key={site} className="flex items-center gap-2 text-[12px] leading-[18px] text-text">
              <span className="min-w-0 flex-1 truncate">{site}</span>
              <button type="button" onClick={() => window.dhurta.setAdBlockForSite(site, true).then(load)} className="shrink-0 text-[11px] text-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent">Turn on</button>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
