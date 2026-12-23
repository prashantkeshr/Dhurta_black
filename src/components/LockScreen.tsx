import React, { useState, useEffect, useRef, useCallback } from 'react'
import Icon from './ui/Icon'
import { Btn } from './panels/PanelKit'

type Mode = 'enter-pin' | 'setup-pin' | 'confirm-pin' | 'show-recovery' | 'recovery' | 'change-pin'

interface Props {
  hasPin: boolean
  onUnlocked: () => void
}

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'
const api = () => window.dhurta

export function lockWaitText(ms: number) {
  const s = Math.ceil(ms / 1000)
  return `Too many tries. Wait ${s < 60 ? `${s} seconds` : `${Math.ceil(s / 60)} min`}.`
}

export default function LockScreen({ hasPin, onUnlocked }: Props) {
  const [mode,      setMode]      = useState<Mode>(hasPin ? 'enter-pin' : 'setup-pin')
  const [pin,       setPin]       = useState('')
  const [confirm,   setConfirm]   = useState('')
  const [oldPin,    setOldPin]    = useState('')
  const [newPin,    setNewPin]    = useState('')
  const [newPinC,   setNewPinC]   = useState('')
  const [recovery,  setRecovery]  = useState('')
  const [recoveryInput, setRecoveryInput] = useState('')
  const [error,     setError]     = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const pinRef     = useRef<HTMLInputElement>(null)
  const recRef     = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTimeout(() => pinRef.current?.focus(), 80)
  }, [mode])

  // Web pages are drawn above this window's content; hide them while this is up.
  useEffect(() => {
    if (!isElectron) return
    api().appLockScreen(true).catch(() => {})
    return () => { api().appLockScreen(false).catch(() => {}) }
  }, [])

  const handleUnlock = useCallback(async () => {
    if (!pin.trim()) return
    const r = await api().appLockUnlock(pin)
    if (r.ok) { onUnlocked(); return }
    setError(r.waitMs ? lockWaitText(r.waitMs) : 'Incorrect PIN. Try again.')
    setPin('')
    setTimeout(() => pinRef.current?.focus(), 50)
  }, [pin, onUnlocked])

  const handleSetup = useCallback(async () => {
    if (pin.length < 4) { setError('PIN must be at least 4 characters.'); return }
    if (mode === 'setup-pin') { setMode('confirm-pin'); setError(''); return }
    if (pin !== confirm) { setError('PINs do not match.'); setConfirm(''); return }
    const r = await api().appLockSetup(pin)
    setRecovery(r.recovery)
    setMode('show-recovery')
    setError('')
  }, [pin, confirm, mode])

  const handleRecover = useCallback(async () => {
    if (!recoveryInput.trim()) return
    const r = await api().appLockRecover(recoveryInput)
    if (r.ok) {
      setMode('setup-pin')
      setPin(''); setConfirm(''); setError('')
    } else {
      setError(r.waitMs ? lockWaitText(r.waitMs) : 'Recovery phrase is incorrect.')
    }
  }, [recoveryInput])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      if (mode === 'enter-pin')    handleUnlock()
      else if (mode === 'setup-pin')   handleSetup()
      else if (mode === 'confirm-pin') handleSetup()
      else if (mode === 'recovery')    handleRecover()
    }
  }

  // Keypad edits whichever PIN field the current step is collecting
  const pinValue = mode === 'confirm-pin' ? confirm : pin
  const setPinValue = (v: string | ((prev: string) => string)) => { setError(''); if (mode === 'confirm-pin') setConfirm(v); else setPin(v) }
  const submitPin = () => { if (mode === 'enter-pin') handleUnlock(); else handleSetup() }

  const title =
    mode === 'show-recovery' ? 'Save your recovery phrase' :
    mode === 'recovery'      ? 'Recover access' :
    mode === 'setup-pin'     ? 'Create a browser lock' :
    mode === 'confirm-pin'   ? 'Confirm your PIN' :
    'Browser locked'
  const subtitle =
    mode === 'show-recovery' ? 'This is the only way back in if you forget your PIN. It won’t be shown again.' :
    mode === 'recovery'      ? 'Enter your 6-word recovery phrase exactly as written.' :
    mode === 'setup-pin'     ? 'You’ll need this PIN every time Dhurta starts. Minimum 4 characters.' :
    mode === 'confirm-pin'   ? 'Enter the same PIN again to confirm.' :
    'Your workspace is private. Enter your PIN to continue.'

  const isPinStep = mode === 'enter-pin' || mode === 'setup-pin' || mode === 'confirm-pin'

  return (
    <div className="fixed inset-0 z-[9999] flex overflow-y-auto bg-obsidian">
      {/* Back — only during first-time setup, lets the user cancel enabling the lock */}
      {!hasPin && (mode === 'setup-pin' || mode === 'confirm-pin') && (
        <button
          onClick={onUnlocked}
          className="absolute left-4 top-4 flex items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-text"
        >
          <span aria-hidden>←</span> Cancel
        </button>
      )}

      <div className="relative m-auto flex w-[300px] flex-col items-center py-10">
        <div className={`flex h-[68px] w-[68px] items-center justify-center rounded-[18px] ${error ? 'bg-danger/15 text-danger' : 'bg-accent/15 text-accent'}`}>
          <Icon src="sidebar/lock" size={26} />
        </div>
        <h1 className="mt-6 text-center font-display text-[22px] font-medium text-text">{title}</h1>
        <p className="mt-3 text-center text-[12px] leading-relaxed text-muted">{subtitle}</p>

        {/* ── PIN entry / setup ── */}
        {isPinStep && (
          <>
            {/* The input stays focused for typing (PINs may contain letters); dots mirror its length */}
            <label className="relative mt-5 flex h-4 cursor-text items-center justify-center" onClick={() => pinRef.current?.focus()}>
              <PinDots value={pinValue} error={!!error} />
              <input
                ref={pinRef}
                type="password"
                value={pinValue}
                onChange={e => setPinValue(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label={mode === 'confirm-pin' ? 'Confirm PIN' : 'PIN'}
                className="absolute inset-0 w-full opacity-0"
                autoComplete={mode === 'enter-pin' ? 'off' : 'new-password'}
              />
            </label>
            <p className={`mt-2 h-4 text-center text-[11px] ${error ? 'text-danger' : 'text-transparent'}`} role="alert">{error || '·'}</p>

            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {['1','2','3','4','5','6','7','8','9'].map(d => (
                <KeyBtn key={d} onPress={() => setPinValue(p => p + d)}>{d}</KeyBtn>
              ))}
              <span />
              <KeyBtn onPress={() => setPinValue(p => p + '0')}>0</KeyBtn>
              <KeyBtn onPress={() => setPinValue(p => p.slice(0, -1))} label="Delete last digit">⌫</KeyBtn>
            </div>

            <Btn variant="primary" onClick={submitPin} disabled={!pinValue} className="mt-4 w-full">
              {mode === 'enter-pin' ? 'Unlock' : mode === 'setup-pin' ? 'Next' : 'Create lock'}
            </Btn>

            {mode === 'enter-pin' && (
              <button onClick={() => { setMode('recovery'); setError('') }}
                className="mt-3 text-[11px] text-muted transition-colors hover:text-accent">
                Forgot PIN? Use recovery phrase
              </button>
            )}
            {mode === 'confirm-pin' && (
              <button onClick={() => { setMode('setup-pin'); setConfirm(''); setError('') }}
                className="mt-3 text-[11px] text-muted transition-colors hover:text-accent">
                ← Choose a different PIN
              </button>
            )}
          </>
        )}

        {/* ── Show recovery phrase ── */}
        {mode === 'show-recovery' && (
          <>
            <div className="mt-5 grid w-full grid-cols-3 gap-1.5">
              {recovery.split(' ').map((word, i) => (
                <div key={i} className="flex items-baseline gap-1.5 rounded-md border border-border bg-surface px-2 py-1.5">
                  <span className="font-mono text-[10px] text-muted">{i + 1}</span>
                  <span className="font-mono text-[12px] text-text">{word}</span>
                </div>
              ))}
            </div>
            <label className="mt-4 flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}
                className="h-3.5 w-3.5 accent-accent" />
              <span className="text-[12px] text-text-dim">I have saved my recovery phrase</span>
            </label>
            <Btn variant="primary" onClick={() => { if (confirmed) onUnlocked() }} disabled={!confirmed} className="mt-4 w-full">
              Enter Dhurta
            </Btn>
          </>
        )}

        {/* ── Recovery ── */}
        {mode === 'recovery' && (
          <>
            <textarea
              ref={recRef as any}
              value={recoveryInput}
              onChange={e => { setRecoveryInput(e.target.value); setError('') }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleRecover() } }}
              placeholder="word1 word2 word3 word4 word5 word6"
              rows={3}
              autoFocus
              className="mt-5 w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 font-mono text-[12px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent"
              autoComplete="off"
            />
            <p className={`mt-2 h-4 text-center text-[11px] ${error ? 'text-danger' : 'text-transparent'}`} role="alert">{error || '·'}</p>
            <Btn variant="primary" onClick={handleRecover} disabled={!recoveryInput.trim()} className="mt-1 w-full">
              Recover access
            </Btn>
            <button onClick={() => { setMode('enter-pin'); setError('') }}
              className="mt-3 text-[11px] text-muted transition-colors hover:text-accent">
              ← Back to PIN entry
            </button>
            <p className="mt-4 text-center text-[11px] leading-relaxed text-muted/70">
              Recovery works offline. The phrase was shown once when you set up the lock.
            </p>
          </>
        )}

        <p className="mt-8 text-center text-[10px] text-muted/70">Protected by Dhurta · Stored only on this device</p>
      </div>
    </div>
  )
}

function KeyBtn({ children, onPress, label }: { children: React.ReactNode; onPress: () => void; label?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      // keep focus on the hidden PIN input so typing still works after a click
      onMouseDown={e => e.preventDefault()}
      onClick={onPress}
      className="flex h-11 w-14 items-center justify-center rounded-lg border border-border bg-surface-2 text-[16px] text-text transition-colors hover:bg-surface-3 active:scale-95"
    >{children}</button>
  )
}

function PinDots({ value, error }: { value: string; error?: boolean }) {
  const filled = Math.min(value.length, 12)
  return (
    <div className="pointer-events-none flex items-center gap-3">
      {Array.from({ length: Math.max(filled, 6) }, (_, i) => (
        <span key={i}
          className={['h-2 w-2 rounded-full transition-all duration-150',
            i < filled ? (error ? 'bg-danger' : 'bg-accent') : 'border border-muted/60',
          ].join(' ')} />
      ))}
    </div>
  )
}
