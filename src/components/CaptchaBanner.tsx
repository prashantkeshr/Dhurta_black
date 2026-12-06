import React, { useEffect, useState, useCallback, useRef } from 'react'
import { Banner, BannerButton } from './ui/Banner'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface CaptchaEvent { tabId: number; url: string; title: string; blockedUrl?: string }

interface Props {
  activeTabId: number
  ghostMode: boolean
  onNavigate: (url: string) => void
}

function extractGoogleQuery(url: string): string | null {
  try { return new URL(url).searchParams.get('q') } catch { return null }
}

function isGoogleCaptcha(url: string): boolean {
  return url.includes('google.com/sorry') || url.includes('google.com/recaptcha')
}

function buildBraveUrl(q: string) {
  return `https://search.brave.com/search?q=${encodeURIComponent(q)}`
}

export default function CaptchaBanner({ activeTabId, ghostMode, onNavigate }: Props) {
  const [event, setEvent]       = useState<CaptchaEvent | null>(null)
  const [busy,  setBusy]        = useState(false)
  const [status, setStatus]     = useState('')
  const [autoMsg, setAutoMsg]   = useState('')   // shown after auto-redirect
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!isElectron) return
    const handler = (data: CaptchaEvent) => {
      if (data.tabId === activeTabId) { setEvent(data); setStatus(''); setAutoMsg('') }
    }
    window.dhurta.on('captcha:detected', handler as never)
    return () => window.dhurta.off('captcha:detected', handler as never)
  }, [activeTabId])

  // Auto-dismiss when active tab changes
  useEffect(() => {
    if (event && event.tabId !== activeTabId) setEvent(null)
  }, [activeTabId, event])

  // ── Auto-redirect: Google CAPTCHA + Ghost Mode → Brave Search instantly ──
  useEffect(() => {
    if (!event) return
    if (!isGoogleCaptcha(event.url) || !ghostMode) return
    const q = extractGoogleQuery(event.blockedUrl ?? event.url)
    if (!q) return

    // Redirect immediately, show a brief auto-dismiss notice
    onNavigate(buildBraveUrl(q))
    setEvent(null)
    setAutoMsg(`Google blocked · Redirected to Brave Search for "${q}"`)

    if (autoTimer.current) clearTimeout(autoTimer.current)
    autoTimer.current = setTimeout(() => setAutoMsg(''), 5000)
    return () => { if (autoTimer.current) clearTimeout(autoTimer.current) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event?.url, event?.blockedUrl, ghostMode])

  const newCircuit = useCallback(async () => {
    if (!isElectron || busy) return
    setBusy(true); setStatus('Rotating Tor circuit…')
    try {
      const res = await window.dhurta.torNewCircuit()
      if (res.success) {
        setStatus('New circuit · reloading…')
        setTimeout(() => { window.dhurta.reload(activeTabId); setEvent(null); setStatus('') }, 800)
      } else {
        setStatus(res.error ?? 'Circuit rotation failed')
      }
    } catch (e: any) { setStatus(e.message ?? 'Error') }
    finally { setBusy(false) }
  }, [activeTabId, busy])

  const bypass = useCallback(() => {
    if (!event) return
    try { window.dhurta.createTab(event.url, false) } catch {}
    setEvent(null)
  }, [event])

  const switchToBrave = useCallback(() => {
    if (!event) return
    const q = extractGoogleQuery(event.blockedUrl ?? event.url)
    if (q) onNavigate(buildBraveUrl(q))
    setEvent(null)
  }, [event, onNavigate])

  const switchToDDG = useCallback(() => {
    if (!event) return
    const q = extractGoogleQuery(event.blockedUrl ?? event.url)
    if (q) onNavigate(`https://duckduckgo.com/?q=${encodeURIComponent(q)}`)
    setEvent(null)
  }, [event, onNavigate])

  // Auto-redirect notice (shown after auto-redirect, no event)
  if (!event && autoMsg) {
    return (
      <Banner tone="success" icon="✓" onClose={() => setAutoMsg('')}>
        <span className="text-text">{autoMsg}</span>
      </Banner>
    )
  }

  if (!event) return null

  const isGoogle  = isGoogleCaptcha(event.url)
  const query     = extractGoogleQuery(event.blockedUrl ?? event.url)

  return (
    <Banner
      tone="warning"
      icon="⚠"
      onClose={() => setEvent(null)}
      actions={<>
        {status && <span className="max-w-[160px] truncate text-[11px] italic text-muted">{status}</span>}
        {isGoogle && !ghostMode && query && (
          <>
            <BannerButton tone="warning" variant="solid" onClick={switchToBrave}>Search on Brave</BannerButton>
            <BannerButton tone="warning" onClick={switchToDDG}>DuckDuckGo</BannerButton>
          </>
        )}
        {!isGoogle && ghostMode && (
          <BannerButton tone="warning" onClick={newCircuit} disabled={busy}>New circuit</BannerButton>
        )}
        <BannerButton tone="warning" variant="outline" onClick={bypass}>Open normally</BannerButton>
      </>}
      details={isGoogle && !ghostMode ? (
        <p className="px-3 py-1 text-[11px] text-text-dim">
          Google flagged your IP. Brave Search and DuckDuckGo work without a CAPTCHA.
        </p>
      ) : undefined}
    >
      <span className="block truncate">
        <span className="font-medium">{isGoogle ? 'Google blocked this IP' : 'CAPTCHA detected'}</span>
        {isGoogle && query && <span className="text-text-dim"> · “{query}”</span>}
        {ghostMode && !isGoogle && <span className="text-text-dim"> — the Tor exit IP may be blocked</span>}
      </span>
    </Banner>
  )
}
