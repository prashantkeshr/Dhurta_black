import React, { useState, useEffect, useCallback } from 'react'
import Icon from './ui/Icon'
import { Btn } from './panels/PanelKit'

/**
 * First-run feature tour. Shown once on a new install (and once after this
 * tour changes, via the version in the key); skippable from every step and
 * reopened any time with the `dhurta:openTour` event — Command palette →
 * "Feature tour", or Settings → About.
 */
const STORAGE_KEY = 'dhurta_onboarded_v2'

export function openFeatureTour() {
  window.dispatchEvent(new CustomEvent('dhurta:openTour'))
}

type Tone = 'accent' | 'ghost' | 'secondary' | 'success'

interface Access { how: string; keys?: string[] }

interface Step {
  /** Image under public/ (e.g. ./chakra.svg) or an Icon src (e.g. sidebar/code). */
  img?: string
  icon?: string
  title: string
  body: string
  tone: Tone
  access?: Access[]
}

const STEPS: Step[] = [
  {
    img: './dhurta-mark.png',
    title: 'Welcome to Dhurta',
    body: 'A private browser with developer tools built in. This one-minute tour shows what is here and how to reach it. You can skip it now and reopen it later.',
    tone: 'accent',
    access: [{ how: 'Reopen this tour any time', keys: ['Ctrl', 'K'] }, { how: '…then type “Feature tour”, or use Settings → About' }],
  },
  {
    icon: 'sidebar/shield',
    title: 'Protected from the start',
    body: 'Ad and tracker blocking, Cookie Guard, fingerprint protection and WebRTC leak protection are on by default. Nothing is sent to us: no telemetry, no account, no sync.',
    tone: 'accent',
    access: [{ how: 'A page looks broken? Click the shield by the address bar and turn the ad blocker off for that site' }, { how: 'Fine-tune each protection in Settings → Privacy' }, { how: 'See what was blocked in Dhurta Omni (sidebar)' }],
  },
  {
    img: './chakra.svg',
    title: 'Chakra Shield',
    body: 'One switch for everything above plus IP rotation, which sends normal tabs through a free public proxy to hide your IP. IP rotation is off until you turn Chakra on: free proxies are slower and less trustworthy, so use it when you need it.',
    tone: 'accent',
    access: [{ how: 'Click the Chakra icon in the sidebar' }, { how: 'Or choose a browsing level on the Dhurta Omni page' }],
  },
  {
    img: './dhurta-mark.png',
    title: 'Ghost Mode',
    body: 'Opens tabs that go through Tor, with a spoofed fingerprint and an in-memory session that is wiped when you close it. Its home page shows the live route your pages take through Tor. Ghost tabs never load online backgrounds or search suggestions.',
    tone: 'ghost',
    access: [{ how: 'Click the Dhurta icon in the sidebar' }, { how: 'New Ghost tab', keys: ['Ctrl', 'Shift', 'N'] }],
  },
  {
    icon: 'sidebar/plus',
    title: 'Your New Tab page',
    body: 'Clock, search with your favourite engine, shortcuts and privacy stats over a background of your choice: free Senses photos (online), slow-motion clips, a theme, or your own images.',
    tone: 'secondary',
    access: [{ how: '⊞ Customize (bottom-right) to move, align or hide blocks' }, { how: 'Settings → New Tab for backgrounds, shortcuts and clock' }],
  },
  {
    icon: 'sidebar/profile',
    title: 'Profiles',
    body: 'Work, personal, testing: each profile opens in its own window with its own logins, history, bookmarks and extensions. Several can be open at once, so you can stay signed in to two accounts on the same site.',
    tone: 'secondary',
    access: [{ how: 'Click your profile name (top-right) to switch or add one' }, { how: 'Deleting a profile also deletes all its history and logins' }],
  },
  {
    icon: 'sidebar/keyboard',
    title: 'Command palette & shortcuts',
    body: 'Every command, page, setting and open tab in one search box. Shortcuts that a web page uses itself (like Ctrl+B in Google Docs) stay with the page.',
    tone: 'secondary',
    access: [
      { how: 'Command palette', keys: ['Ctrl', 'K'] },
      { how: 'Search open tabs', keys: ['Ctrl', 'Shift', 'K'] },
      { how: 'All shortcuts', keys: ['?'] },
    ],
  },
  {
    icon: 'sidebar/history',
    title: 'Sidebar & pages',
    body: 'History, Bookmarks and Downloads open as full pages. The sidebar holds tools, modes and any site you add; show only the ones you use.',
    tone: 'secondary',
    access: [
      { how: 'History · Bookmarks · Downloads', keys: ['Ctrl', 'H / B / J'] },
      { how: 'Dashed + in the sidebar adds the page you are on, or any address' },
      { how: 'Right-click the sidebar, or its ⋯ button, to show or hide items' },
      { how: '⋮ menu (top-right) for tabs, pages and Privacy & Data' },
    ],
  },
  {
    icon: 'sidebar/code',
    title: 'Developer tools',
    body: 'Intercept and mock API requests, watch network traffic, run JavaScript against the page, plus Animations, Proxy Matrix and Storage Containers (turn those on from the sidebar menu).',
    tone: 'accent',
    access: [
      { how: 'API Interceptor · Network Monitor · Code Sandbox (sidebar)' },
      { how: 'Chromium DevTools', keys: ['F12'] },
      { how: 'View source', keys: ['Ctrl', 'U'] },
    ],
  },
  {
    icon: 'sidebar/ai',
    title: 'AI assistant & media',
    body: 'Ask about the page you are on with a local model or Ollama on localhost. The Media Downloader records or saves video and audio from pages. It is off until you turn it on.',
    tone: 'secondary',
    access: [{ how: 'AI Assistant', keys: ['Ctrl', 'Shift', 'A'] }, { how: 'Media Downloader (sidebar)' }],
  },
  {
    icon: 'sidebar/data',
    title: 'Your data, in the open',
    body: 'See what each site has stored on your machine and clear it, and read a log of what Dhurta keeps. Your history is encrypted on this computer. Lock the browser with a PIN when you step away.',
    tone: 'success',
    access: [{ how: '⋮ menu → Privacy & Data → My Data Hub / Transparency Log' }, { how: 'Browser Lock (sidebar)' }],
  },
]

const TONE: Record<Tone, string> = {
  accent:    'bg-accent/15 text-accent',
  ghost:     'bg-neon/15 text-neon',
  secondary: 'bg-secondary/15 text-secondary',
  success:   'bg-success/15 text-success',
}

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {keys.map(k => (
        <kbd key={k} className="rounded border-[0.5px] border-border bg-obsidian px-1.5 py-0.5 font-mono text-[10px] leading-none text-text">{k}</kbd>
      ))}
    </span>
  )
}

export default function OnboardingModal() {
  const [step, setStep] = useState(0)
  const [visible, setVisible] = useState(false)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    try {
      // Someone adding a profile has already seen it.
      if (!localStorage.getItem(STORAGE_KEY) && !window.dhurta?.isExtraProfile) setVisible(true)
    } catch { /* localStorage unavailable */ }
    const open = () => { setStep(0); setClosing(false); setVisible(true) }
    window.addEventListener('dhurta:openTour', open)
    return () => window.removeEventListener('dhurta:openTour', open)
  }, [])

  const dismiss = useCallback(() => {
    setClosing(true)
    try { localStorage.setItem(STORAGE_KEY, '1') } catch {}
    setTimeout(() => setVisible(false), 200)
  }, [])

  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); dismiss() }
      else if (e.key === 'ArrowRight') setStep(s => Math.min(s + 1, STEPS.length - 1))
      else if (e.key === 'ArrowLeft') setStep(s => Math.max(s - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible, dismiss])

  if (!visible) return null

  const current = STEPS[step]
  const isFirst = step === 0
  const isLast = step === STEPS.length - 1

  return (
    <div
      className={['fixed inset-0 z-[9998] flex items-center justify-center bg-black/70 backdrop-blur-sm transition-opacity duration-200', closing ? 'opacity-0' : 'opacity-100'].join(' ')}
      role="dialog"
      aria-modal="true"
      aria-label="Feature tour"
      aria-labelledby="onboarding-title"
    >
      <div className="relative flex max-h-[calc(100vh-32px)] w-[460px] max-w-[92vw] flex-col overflow-y-auto rounded-xl border border-border bg-surface px-6 pb-6 pt-6 shadow-2xl">
        {/* Progress line + always-available skip */}
        <div className="flex items-center gap-3">
          <div className="h-[2px] flex-1 overflow-hidden rounded-full bg-border">
            <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
          </div>
          <span className="font-mono text-[10px] text-muted">{step + 1}/{STEPS.length}</span>
          {!isLast && (
            <button onClick={dismiss} className="text-[11px] text-muted transition-colors hover:text-text">Skip tour</button>
          )}
        </div>

        <div className={`mt-6 flex h-14 w-14 items-center justify-center rounded-xl ${current.img ? 'bg-obsidian' : TONE[current.tone]}`}>
          {current.img
            ? <img src={current.img} alt="" draggable={false}
                className={`h-11 w-11 object-contain ${current.tone === 'ghost' ? 'drop-shadow-[0_0_8px_rgb(var(--color-neon)/0.8)]' : ''}`} />
            : <Icon src={current.icon!} size={22} />}
        </div>

        <h2 id="onboarding-title" className="mt-5 font-display text-lg font-medium text-text">{current.title}</h2>
        <p className="mt-3 text-[12px] leading-relaxed text-muted">{current.body}</p>

        {current.access && (
          <div className="mt-4 flex flex-col gap-1.5 rounded-lg bg-obsidian px-3 py-2.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">How to open</p>
            {current.access.map(a => (
              <div key={a.how} className="flex items-center justify-between gap-3 text-[12px] text-text">
                <span className="min-w-0">{a.how}</span>
                {a.keys && <Keys keys={a.keys} />}
              </div>
            ))}
          </div>
        )}

        {/* Step dots */}
        <div className="mt-5 flex items-center gap-1.5">
          {STEPS.map((s, i) => (
            <button
              key={i}
              onClick={() => setStep(i)}
              aria-label={`Step ${i + 1}: ${s.title}`}
              aria-current={i === step ? 'step' : undefined}
              className={['h-[5px] rounded-full transition-all duration-200',
                i === step ? 'w-5 bg-accent' : 'w-[5px] bg-muted/40 hover:bg-muted'].join(' ')}
            />
          ))}
        </div>

        {/* Navigation */}
        <div className="mt-6 flex items-center">
          {isFirst ? (
            <button onClick={dismiss} className="text-[12px] text-muted transition-colors hover:text-text">Skip — I’ll explore</button>
          ) : (
            <button onClick={() => setStep(s => s - 1)} className="text-[12px] text-muted transition-colors hover:text-text">Back</button>
          )}
          <div className="flex-1" />
          {isLast ? (
            <Btn variant="primary" onClick={dismiss} className="h-9 px-5 text-[13px]">Start browsing →</Btn>
          ) : (
            <Btn variant="primary" onClick={() => setStep(s => s + 1)} className="h-9 px-5 text-[13px]">{isFirst ? 'Take the tour →' : 'Next →'}</Btn>
          )}
        </div>
      </div>
    </div>
  )
}
