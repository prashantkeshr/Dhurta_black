import React, { useState, useEffect } from 'react'
import Icon from './ui/Icon'
import { Btn } from './panels/PanelKit'

const STORAGE_KEY = 'dhurta_onboarded_v1'

interface Step {
  icon: string
  title: string
  body: string
  tone: 'accent' | 'purple' | 'secondary' | 'success'
}

const STEPS: Step[] = [
  {
    icon: 'sidebar/shield',
    title: 'Privacy first',
    body: 'Your work stays yours. Trackers, ads and fingerprinting are blocked by default, and nothing is sent to the cloud — no telemetry, no sync.',
    tone: 'accent',
  },
  {
    icon: 'sidebar/code',
    title: 'Developer tools',
    body: 'Inspect and intercept requests, watch network traffic, run snippets in the code sandbox and scan page animations without leaving the browser.',
    tone: 'accent',
  },
  {
    icon: 'sidebar/ghost',
    title: 'Ghost mode',
    body: 'One click routes a tab through Tor, spoofs your fingerprint and keeps the session in memory only. Nothing touches disk.',
    tone: 'purple',
  },
  {
    icon: 'sidebar/ai',
    title: 'Local AI assistant',
    body: 'Run a model on your device or connect Ollama on localhost. Attach the page, recent requests or console errors as context — no data leaves your machine.',
    tone: 'secondary',
  },
  {
    icon: 'sidebar/keyboard',
    title: 'You’re all set',
    body: 'Tap the Chakra shield for full protection in one go. Explore the sidebar for panels, and press ? at any time to see every keyboard shortcut.',
    tone: 'success',
  },
]

const TONE: Record<Step['tone'], string> = {
  accent:    'bg-accent/15 text-accent',
  purple:    'bg-purple/15 text-purple',
  secondary: 'bg-secondary/15 text-secondary',
  success:   'bg-success/15 text-success',
}

export default function OnboardingModal() {
  const [step, setStep] = useState(0)
  const [visible, setVisible] = useState(false)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    try {
      if (!localStorage.getItem(STORAGE_KEY)) setVisible(true)
    } catch { /* localStorage unavailable */ }
  }, [])

  const dismiss = () => {
    setClosing(true)
    try { localStorage.setItem(STORAGE_KEY, '1') } catch {}
    setTimeout(() => setVisible(false), 200)
  }

  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
      else if (e.key === 'ArrowRight') setStep(s => Math.min(s + 1, STEPS.length - 1))
      else if (e.key === 'ArrowLeft') setStep(s => Math.max(s - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible])

  if (!visible) return null

  const current = STEPS[step]
  const isLast = step === STEPS.length - 1

  return (
    <div
      className={['fixed inset-0 z-[9998] flex items-center justify-center bg-black/70 backdrop-blur-sm transition-opacity duration-200', closing ? 'opacity-0' : 'opacity-100'].join(' ')}
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="relative flex max-h-[calc(100vh-32px)] w-[420px] max-w-[90vw] flex-col overflow-y-auto rounded-xl border border-border bg-surface px-6 pb-6 pt-6 shadow-2xl">
        {/* Progress line */}
        <div className="h-[2px] w-full overflow-hidden rounded-full bg-border">
          <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>

        <p className="mt-6 font-display text-base font-medium text-text">Dhurta Developer Browser</p>

        <div className={`mt-6 flex h-14 w-14 items-center justify-center rounded-xl ${TONE[current.tone]}`}>
          <Icon src={current.icon} size={22} />
        </div>

        <h2 id="onboarding-title" className="mt-6 font-display text-lg font-medium text-text">{current.title}</h2>
        <p className="mt-4 min-h-[54px] text-[12px] leading-relaxed text-muted">{current.body}</p>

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
          {step === 0 ? (
            <button onClick={dismiss} className="text-[12px] text-muted transition-colors hover:text-text">Skip for now</button>
          ) : (
            <button onClick={() => setStep(s => s - 1)} className="text-[12px] text-muted transition-colors hover:text-text">Back</button>
          )}
          <div className="flex-1" />
          {isLast ? (
            <Btn variant="primary" onClick={dismiss} className="h-9 px-5 text-[13px]">Start browsing →</Btn>
          ) : (
            <Btn variant="primary" onClick={() => setStep(s => s + 1)} className="h-9 px-5 text-[13px]">Next →</Btn>
          )}
        </div>
      </div>
    </div>
  )
}
