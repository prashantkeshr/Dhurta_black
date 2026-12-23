import React, { useEffect, useRef, useState } from 'react'

export interface TermLine { id: number; at: string; kind: 'in' | 'out' | 'ok' | 'bad' | 'event'; text: string }
export type Command = { help: string; run: (arg: string) => string | void | Promise<string | void> }

const COLORS = { in: 'text-text', out: 'text-text-dim', ok: 'text-success', bad: 'text-danger', event: 'text-text-dim' }

/** Omni's command line. It drives the same switches as the buttons, and logs what happens. */
export default function OmniTerminal({ lines, commands, print, clear }: { lines: TermLine[]; commands: Record<string, Command>; print: (kind: TermLine['kind'], text: string) => void; clear: () => void }) {
  const [text, setText] = useState('')
  const past = useRef<string[]>([]), pos = useRef(0)
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null)
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight }, [lines])

  const run = async () => {
    const line = text.trim()
    setText('')
    if (!line) return
    past.current.push(line); pos.current = past.current.length
    const [name, ...rest] = line.split(/\s+/), key = name.toLowerCase()
    if (key === 'clear') { clear(); return }
    print('in', line)
    if (key === 'help') { for (const [k, c] of Object.entries(commands)) print('out', `${k.padEnd(9)} ${c.help}`); print('out', 'clear     empty this window'); return }
    const cmd = commands[key]
    if (!cmd) { print('bad', `No command "${name}". Type help to see them all.`); return }
    try { const r = await cmd.run(rest.join(' ')); if (r) print('ok', r) } catch (e) { print('bad', e instanceof Error ? e.message : String(e)) }
  }

  const key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') run()
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      pos.current = Math.max(0, Math.min(past.current.length, pos.current + (e.key === 'ArrowUp' ? -1 : 1)))
      setText(past.current[pos.current] ?? ''); e.preventDefault()
    } else if (e.key === 'Tab' && text && !text.includes(' ')) {
      const hit = ['help', 'clear', ...Object.keys(commands)].filter(k => k.startsWith(text.toLowerCase()))
      if (hit.length === 1) { setText(hit[0] + ' '); e.preventDefault() }
    }
  }
  return (
    <div className="omni-term flex h-full min-h-[260px] flex-col rounded-lg border border-border bg-obsidian/70 font-mono text-[12px]" onClick={() => { if (!getSelection()?.toString()) input.current?.focus() }}>
      <div ref={box} role="log" aria-label="Omni log" className="omni-scroll min-h-0 flex-1 basis-0 select-text overflow-y-auto px-3 py-2 leading-[1.6]">
        {lines.map(l => (
          <p key={l.id} className={`omni-row whitespace-pre-wrap break-words ${COLORS[l.kind]}`}>
            {l.kind === 'in' ? <span className="omni-ink">{'> '}</span> : l.kind === 'event' ? <span className="opacity-70">{l.at} </span> : null}{l.text}
          </p>
        ))}
      </div>
      <label className="flex items-center gap-2 border-t border-border px-3 py-2">
        <span className="omni-ink" aria-hidden>{'>'}</span>
        <input ref={input} value={text} onChange={e => setText(e.target.value)} onKeyDown={key} spellCheck={false} autoComplete="off" aria-label="Omni command" placeholder="type help" className="min-w-0 flex-1 bg-transparent text-text outline-none placeholder:text-muted" />
      </label>
    </div>
  )
}
