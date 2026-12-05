import React, { useEffect, useRef, useState } from 'react'
import type { CodeSnippet } from '../../types'
import { Panel, PanelHeader, PanelBody, IconBtn, EmptyState, Btn } from './PanelKit'
import Icon from '../ui/Icon'

const api = () => window.dhurta
const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Lang = 'html' | 'css' | 'js'

const STARTER: Record<Lang, string> = {
  js: `// Runs in the active tab — console.log output appears below\nconst links = [...document.querySelectorAll('a')]\nconsole.log(links.length + ' links on this page')\ndocument.title`,
  css: `/* Injected into the active tab; run again to replace */\n* { outline: 1px solid rgba(190, 222, 145, .35); }`,
  html: `<h1>Hello from the sandbox</h1>\n<p>Rendered in an isolated iframe with scripts disabled.</p>`,
}
const FILE: Record<Lang, string> = { js: 'playground.js', css: 'inject.css', html: 'preview.html' }

/** Figma "Code Sandbox" (2:722): language chips, numbered editor, preview, console, run bar. */
export default function CodeSandboxPanel({ activeTabId }: { activeTabId: number | null }) {
  const [lang, setLang] = useState<Lang>('js')
  const [sources, setSources] = useState<Record<Lang, string>>(STARTER)
  const [saved, setSaved] = useState<Record<Lang, string>>(STARTER)
  const [output, setOutput] = useState<{ text: string; tone: 'muted' | 'success' | 'danger' | 'text' }[]>([])
  const [result, setResult] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [snippets, setSnippets] = useState<CodeSnippet[]>([])
  const [showLib, setShowLib] = useState(false)
  const [saveName, setSaveName] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const gutterRef = useRef<HTMLDivElement>(null)

  const code = sources[lang]
  const setCode = (v: string) => setSources(s => ({ ...s, [lang]: v }))
  const dirty = code !== saved[lang]

  const loadSnippets = async () => { if (isElectron) try { setSnippets(await api().getSnippets()) } catch { /* ignore */ } }
  useEffect(() => { loadSnippets() }, [])

  async function run() {
    if (lang === 'html') { setResult(null); setOutput([{ text: '✓ Preview updated', tone: 'success' }]); setSaved(s => ({ ...s, html: code })); return }
    if (!isElectron || !activeTabId) { setOutput([{ text: '! Open a web page in a tab first', tone: 'danger' }]); return }
    setRunning(true); setOutput([]); setResult(null)
    const started = performance.now()
    try {
      const script = lang === 'css'
        ? `(function(){var s=document.getElementById('dhurta-sandbox-css');if(!s){s=document.createElement('style');s.id='dhurta-sandbox-css';document.documentElement.appendChild(s)}s.textContent=${JSON.stringify(code)};return 'Injected ' + s.textContent.length + ' characters of CSS'})()`
        : code
      const res = await api().executeInTab(activeTabId, script)
      const lines: { text: string; tone: 'muted' | 'success' | 'danger' | 'text' }[] = (res.logs ?? []).map(l => ({ text: `▸ ${l}`, tone: 'muted' as const }))
      const ms = Math.round(performance.now() - started)
      if (res.error) lines.push({ text: `✕ ${res.error}`, tone: 'danger' })
      else {
        if (res.result !== undefined) setResult(typeof res.result === 'string' ? res.result : JSON.stringify(res.result, null, 2))
        lines.push({ text: `✓ Script completed in ${ms}ms`, tone: 'success' })
      }
      setOutput(lines)
    } catch (e) {
      setOutput([{ text: `✕ ${String(e)}`, tone: 'danger' }])
    }
    setRunning(false)
  }

  async function saveSnippet() {
    const name = saveName.trim()
    if (!name || !isElectron) return
    await api().saveSnippet(name, code)
    setSaveName(''); setSaved(s => ({ ...s, [lang]: code })); loadSnippets()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run() }
    if (e.key === 'Tab') {
      e.preventDefault()
      const el = e.currentTarget
      const s = el.selectionStart, end = el.selectionEnd
      setCode(code.substring(0, s) + '  ' + code.substring(end))
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 2 })
    }
  }

  const lineCount = Math.max(1, code.split('\n').length)

  return (
    <Panel>
      <PanelHeader
        title="Code Sandbox"
        icon={<Icon src="sidebar/code" size={18} />}
        actions={<IconBtn label="Saved snippets" onClick={() => setShowLib(v => !v)} active={showLib}>⌖</IconBtn>}
      />

      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        {(['html', 'css', 'js'] as Lang[]).map(l => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            aria-pressed={lang === l}
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase leading-4 transition-colors ${lang === l ? 'bg-secondary-tint text-secondary' : 'bg-surface-3 text-muted hover:text-text'}`}
          >{l}</button>
        ))}
      </div>

      <PanelBody className="flex flex-col">
        {showLib ? (
          <div className="flex flex-col">
            <div className="flex h-9 items-center gap-2 px-3">
              <span className="flex-1 text-[12px] text-text">Saved snippets</span>
              <span className="font-mono text-[11px] text-muted">{snippets.length}</span>
            </div>
            <form className="flex gap-2 px-3 pb-2" onSubmit={e => { e.preventDefault(); saveSnippet() }}>
              <input
                value={saveName}
                onChange={e => setSaveName(e.target.value)}
                placeholder={`Save current ${lang.toUpperCase()} as…`}
                aria-label="Snippet name"
                className="h-8 min-w-0 flex-1 rounded-lg border-[0.5px] border-border bg-obsidian px-2.5 text-[12px] text-text outline-none placeholder:text-muted focus:border-accent"
              />
              <Btn type="submit" variant="secondary" disabled={!saveName.trim()}>Save</Btn>
            </form>
            {snippets.length === 0
              ? <EmptyState title="No saved snippets" hint="Name the code in the editor and save it to reuse later." />
              : snippets.map(s => (
                <div key={s.id} className="group mx-1 flex items-center gap-2 rounded-md px-2 hover:bg-surface-2">
                  <button type="button" onClick={() => { setCode(s.code); setShowLib(false) }} className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5 text-left">
                    <span className="truncate text-[12px] text-text">{s.name}</span>
                    <span className="truncate font-mono text-[10px] text-muted">{s.code.split('\n')[0]}</span>
                  </button>
                  <span className="hidden group-hover:flex">
                    <IconBtn label="Delete snippet" tone="danger" onClick={async () => { await api().deleteSnippet(s.id); loadSnippets() }}>×</IconBtn>
                  </span>
                </div>
              ))}
          </div>
        ) : (
          <>
            <div className="flex h-9 shrink-0 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] text-text">{FILE[lang]}</span>
              {dirty
                ? <span className="font-mono text-[11px] text-warning">● Unsaved</span>
                : <span className="font-mono text-[11px] text-muted">Saved</span>}
            </div>

            {/* Editor */}
            <div className="relative flex h-[260px] shrink-0 bg-obsidian">
              <div ref={gutterRef} aria-hidden className="w-9 shrink-0 select-none overflow-hidden py-3 pr-1 text-right font-mono text-[11px] leading-[23px] text-muted">
                {Array.from({ length: lineCount }, (_, i) => <div key={i}>{i + 1}</div>)}
              </div>
              <textarea
                ref={textareaRef}
                value={code}
                onChange={e => setCode(e.target.value)}
                onKeyDown={handleKeyDown}
                onScroll={e => { if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop }}
                spellCheck={false}
                aria-label={`${lang.toUpperCase()} source`}
                className="min-w-0 flex-1 resize-none bg-transparent py-3 pl-2 pr-3 font-mono text-[12px] leading-[23px] text-secondary caret-accent outline-none"
              />
            </div>

            <div className="h-px shrink-0 bg-border" />
            <div className="flex h-9 shrink-0 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] text-text">Preview</span>
              <span className="font-mono text-[11px] text-success">{lang === 'html' ? 'Sandboxed iframe' : 'Active tab'}</span>
            </div>
            {lang === 'html' ? (
              <iframe
                title="HTML preview"
                sandbox=""
                srcDoc={`<style>body{font:13px Inter,system-ui,sans-serif;color:#E8EDF4;background:#1A2029;margin:16px}</style>${saved.html}`}
                className="h-[125px] w-full shrink-0 border-0 bg-surface-2"
              />
            ) : (
              <div className="flex h-[125px] shrink-0 flex-col gap-2 overflow-auto bg-surface-2 p-4">
                {result !== null ? (
                  <>
                    <p className="break-words text-[18px] leading-6 text-text">{result.length > 160 ? result.slice(0, 160) + '…' : result}</p>
                    <span className="w-fit rounded bg-success/15 px-1.5 py-0.5 font-mono text-[10px] text-success">Return value</span>
                  </>
                ) : (
                  <p className="text-[11px] text-muted">{lang === 'css' ? 'CSS is applied directly to the page in the active tab.' : 'The value of the last expression shows here after you run.'}</p>
                )}
              </div>
            )}

            <div className="flex h-9 shrink-0 items-center gap-2 px-3">
              <span className="min-w-0 flex-1 text-[12px] text-text">Console</span>
              <span className="font-mono text-[11px] text-muted">{output.length} result{output.length === 1 ? '' : 's'}</span>
            </div>
            <div className="flex min-h-[60px] flex-1 flex-col gap-[5px] overflow-auto bg-obsidian p-3 font-mono">
              {output.length === 0
                ? <span className="text-[11px] text-muted">Press Ctrl+Enter to run</span>
                : output.map((o, i) => (
                  <div key={i} className="flex gap-3">
                    <span className="w-4 shrink-0 text-right text-[11px] leading-[17px] text-muted">{i + 1}</span>
                    <span className={`whitespace-pre-wrap break-all text-[12px] leading-[18px] ${o.tone === 'success' ? 'text-success' : o.tone === 'danger' ? 'text-danger' : o.tone === 'text' ? 'text-text' : 'text-muted'}`}>{o.text}</span>
                  </div>
                ))}
            </div>
          </>
        )}
      </PanelBody>

      <div className="shrink-0 p-3">
        <Btn variant="primary" className="w-full justify-between px-4" onClick={run} disabled={running}>
          <span>{running ? 'Running…' : lang === 'html' ? '▷ Update preview' : lang === 'css' ? '▷ Inject CSS' : '▷ Run script'}</span>
          <span className="font-mono text-[11px] opacity-70">Ctrl+Enter</span>
        </Btn>
      </div>
    </Panel>
  )
}
