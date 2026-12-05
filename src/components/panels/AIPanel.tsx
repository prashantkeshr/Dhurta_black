import React, { useState, useRef, useEffect, useCallback } from 'react'
import { Panel, PanelHeader, PanelBody, IconBtn, Btn, Segmented, StatusPill, TextInput } from './PanelKit'
import Icon from '../ui/Icon'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Mode = 'device' | 'api'
type EngineStatus = 'idle' | 'loading' | 'ready' | 'error'

interface Message {
  role: 'user' | 'assistant'
  content: string
  /** What the bubble shows for user turns (content also carries injected context). */
  display?: string
  context?: string[]
}

const STORAGE_KEY = 'dhurta_ai_settings'

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw)
  } catch {}
  return {}
}

function saveSettings(s: Record<string, string>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)) } catch {}
}

const DEVICE_MODELS = [
  { id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',   label: 'SmolLM2 360M · ~200 MB (Fastest)' },
  { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',   label: 'Qwen2.5 0.5B · ~350 MB' },
  { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',   label: 'Llama 3.2 1B · ~700 MB' },
  { id: 'Phi-3.5-mini-instruct-q4f16_1-MLC',    label: 'Phi-3.5 Mini 3.8B · ~2 GB (Smartest)' },
]

interface Props {
  activeTabId: number
  activeTabUrl?: string
  activeTabTitle?: string
}

function friendlyError(err: string): string {
  if (err.includes('ECONNREFUSED') || err.includes('Failed to fetch') || err.includes('NetworkError')) {
    return 'Cannot connect — is Ollama / LM Studio running?'
  }
  if (err.includes('WebGPU') || err.includes('gpu') || err.includes('GPU')) {
    return 'WebGPU not available — your GPU driver may need updating'
  }
  if (err.includes('503') || err.includes('Service Unavailable')) {
    return 'Model server unavailable — check that your local AI is running'
  }
  if (err.includes('404') || err.includes('Not Found')) {
    return 'Model not found — check the model name in settings'
  }
  if (err.includes('401') || err.includes('Unauthorized')) {
    return 'Authentication failed — check your API key'
  }
  if (err.includes('timeout') || err.includes('Timeout')) {
    return 'Request timed out — the model may be loading, try again'
  }
  return err.length > 120 ? err.slice(0, 120) + '…' : err
}

export default function AIPanel({ activeTabId, activeTabUrl, activeTabTitle }: Props) {
  const stored = loadSettings()

  // ── mode ─────────────────────────────────────────────────────────────────
  const [mode, setMode] = useState<Mode>(stored.mode ?? 'device')

  // ── device AI state ───────────────────────────────────────────────────────
  const [deviceModel, setDeviceModel] = useState<string>(stored.deviceModel ?? DEVICE_MODELS[0].id)
  const [engineStatus, setEngineStatus] = useState<EngineStatus>('idle')
  const [engineProgress, setEngineProgress] = useState<string>('')
  const [engineProgressPct, setEngineProgressPct] = useState<number>(0)
  const engineRef = useRef<any>(null)
  const engineModelRef = useRef<string>('')

  // ── API (Ollama / LM Studio) state ────────────────────────────────────────
  const [endpoint, setEndpoint] = useState<string>(stored.endpoint ?? 'http://localhost:11434')
  const [model, setModel] = useState<string>(stored.model ?? 'llama3')
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [loadingModels, setLoadingModels] = useState(false)

  // ── shared chat state ─────────────────────────────────────────────────────
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamBuffer, setStreamBuffer] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pageLoading, setPageLoading] = useState(false)
  const [attached, setAttached] = useState<{ label: string; text: string }[]>([])
  const bottomRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // ── persist settings ──────────────────────────────────────────────────────
  const persist = useCallback((patch: Record<string, string>) => {
    saveSettings({ mode, endpoint, model, deviceModel, ...loadSettings(), ...patch })
  }, [mode, endpoint, model, deviceModel])

  // ── Ollama model detection ────────────────────────────────────────────────
  const fetchModels = useCallback(async (ep: string) => {
    setLoadingModels(true)
    try {
      const base = ep.replace(/\/$/, '')
      const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) })
      if (res.ok) {
        const data = await res.json()
        const names: string[] = (data.models ?? []).map((m: { name: string }) => m.name)
        setAvailableModels(names)
      }
    } catch {}
    setLoadingModels(false)
  }, [])

  useEffect(() => {
    if (mode === 'api') fetchModels(endpoint)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, streamBuffer])

  // ── WebLLM engine init ────────────────────────────────────────────────────
  const initEngine = useCallback(async (modelId: string) => {
    if (engineRef.current && engineModelRef.current === modelId && engineStatus === 'ready') return true
    setEngineStatus('loading')
    setEngineProgress('Initializing…')
    setEngineProgressPct(0)
    try {
      const { CreateMLCEngine } = await import('@mlc-ai/web-llm')
      const engine = await CreateMLCEngine(modelId, {
        initProgressCallback: (p: { text: string; progress: number }) => {
          setEngineProgress(p.text)
          setEngineProgressPct(Math.round((p.progress ?? 0) * 100))
        },
      })
      engineRef.current = engine
      engineModelRef.current = modelId
      setEngineStatus('ready')
      setEngineProgress('')
      setEngineProgressPct(100)
      return true
    } catch (err: any) {
      const msg = friendlyError(err?.message ?? 'Failed to load model')
      setEngineStatus('error')
      setEngineProgress(msg)
      setError(msg)
      return false
    }
  }, [engineStatus])

  // ── send (device AI) ──────────────────────────────────────────────────────
  const sendDevice = useCallback(async (userText: string, contextPrefix?: string, contextLabels?: string[]) => {
    if (!userText.trim() || streaming) return
    setError(null)

    const userMsg: Message = { role: 'user', content: contextPrefix ? `${contextPrefix}\n\n${userText}` : userText, display: userText, context: contextLabels }
    const history = [...messages, userMsg]
    setMessages(history)
    setInput('')
    setStreaming(true)
    setStreamBuffer('')

    let engine = engineRef.current
    if (!engine || engineModelRef.current !== deviceModel) {
      const ok = await initEngine(deviceModel)
      if (!ok) { setStreaming(false); return }
      engine = engineRef.current
    }

    const SYSTEM_PROMPT = `You are an AI assistant embedded in Dhurta Developer Browser, a privacy-focused desktop browser. Help the user browse the web, understand page content, and answer questions. Be concise and helpful.`

    try {
      const stream = await engine.chat.completions.create({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          ...history.map((m: Message) => ({ role: m.role, content: m.content })),
        ],
        stream: true,
        temperature: 0.7,
        max_tokens: 1024,
      })

      let assistant = ''
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content ?? ''
        if (delta) {
          assistant += delta
          setStreamBuffer(assistant)
        }
      }
      setMessages(prev => [...prev, { role: 'assistant', content: assistant }])
    } catch (err: any) {
      if (err?.name !== 'AbortError') setError(friendlyError(err?.message ?? 'Generation failed'))
    } finally {
      setStreaming(false)
      setStreamBuffer('')
    }
  }, [messages, streaming, deviceModel, initEngine])

  // ── send (API) ────────────────────────────────────────────────────────────
  const sendApi = useCallback(async (userText: string, contextPrefix?: string, contextLabels?: string[]) => {
    if (!userText.trim() || streaming) return
    setError(null)

    const userMsg: Message = { role: 'user', content: contextPrefix ? `${contextPrefix}\n\n${userText}` : userText, display: userText, context: contextLabels }
    const history = [...messages, userMsg]
    setMessages(history)
    setInput('')
    setStreaming(true)
    setStreamBuffer('')

    abortRef.current = new AbortController()

    const base = endpoint.replace(/\/$/, '')
    const url = `${base}/v1/chat/completions`

    const SYSTEM_PROMPT = `You are an AI assistant embedded in Dhurta Developer Browser, a privacy-focused desktop browser. Help the user browse the web, understand page content, and answer questions. Be concise and helpful. When analyzing web page content, focus on the most useful information.`

    const apiMessages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history.map(m => ({ role: m.role, content: m.content })),
    ]

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abortRef.current.signal,
        body: JSON.stringify({ model, messages: apiMessages, stream: true }),
      })

      if (!res.ok) {
        const txt = await res.text().catch(() => res.statusText)
        throw new Error(friendlyError(`${res.status}: ${txt}`))
      }

      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let assistant = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        for (const line of chunk.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          const data = trimmed.slice(5).trim()
          if (data === '[DONE]') continue
          try {
            const parsed = JSON.parse(data)
            const delta = parsed.choices?.[0]?.delta?.content ?? ''
            if (delta) { assistant += delta; setStreamBuffer(assistant) }
          } catch {}
        }
      }
      setMessages(prev => [...prev, { role: 'assistant', content: assistant }])
    } catch (err: any) {
      if (err.name !== 'AbortError') setError(friendlyError(err.message ?? 'Request failed'))
    } finally {
      setStreaming(false)
      setStreamBuffer('')
      abortRef.current = null
    }
  }, [endpoint, model, messages, streaming])

  const send = useCallback((userText: string, contextPrefix?: string, contextLabels?: string[]) => {
    return mode === 'device' ? sendDevice(userText, contextPrefix, contextLabels) : sendApi(userText, contextPrefix, contextLabels)
  }, [mode, sendDevice, sendApi])

  // ── page helpers ──────────────────────────────────────────────────────────
  const getPageContext = useCallback(async () => {
    if (!isElectron || !activeTabId) return ''
    return window.dhurta.getPageTextForAI(activeTabId).catch(() => '')
  }, [activeTabId])

  const handleSummarizePage = useCallback(async () => {
    setPageLoading(true)
    try {
      const text = await getPageContext()
      const title = activeTabTitle ?? activeTabUrl ?? 'this page'
      await send('Please summarize the key information from this page clearly and concisely.', `Page: "${title}"\n\nContent:\n${text}`)
    } catch (e: any) { setError(friendlyError(e.message ?? 'Failed to get page content')) }
    finally { setPageLoading(false) }
  }, [getPageContext, activeTabTitle, activeTabUrl, send])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input) }
  }

  const handleStop = () => {
    abortRef.current?.abort()
    setStreaming(false)
    if (streamBuffer) setMessages(prev => [...prev, { role: 'assistant', content: streamBuffer }])
    setStreamBuffer('')
  }

  const handleClear = () => { setMessages([]); setStreamBuffer(''); setError(null) }

  // ── ui helpers ────────────────────────────────────────────────────────────
  const deviceLabel = DEVICE_MODELS.find(m => m.id === deviceModel)?.label ?? deviceModel
  const isDeviceReady = mode === 'device' && engineStatus === 'ready'
  const isDeviceLoading = mode === 'device' && engineStatus === 'loading'


  // ── page context to attach to the next message (Figma "Add page context") ──
  const injectors: { id: string; label: string; run: () => Promise<{ label: string; text: string } | string> }[] = [
    {
      id: 'dom', label: '+ Inject current page DOM',
      run: async () => {
        const text = await getPageContext()
        return text ? { label: 'Page content', text: `Page: "${activeTabTitle ?? activeTabUrl ?? ''}" (${activeTabUrl ?? ''})\n\n${text}` } : 'This page has no readable text.'
      },
    },
    {
      id: 'requests', label: '+ Inject recent network requests',
      run: async () => {
        const reqs = await window.dhurta.getRequests(activeTabId).catch(() => [])
        if (!reqs.length) return 'No requests recorded for this tab yet — reload the page first.'
        const recent = reqs.slice(-40)
        return { label: `Requests (${recent.length})`, text: recent.map(r => `${r.method} ${r.status ?? '—'} ${r.type} ${r.url}`).join('\n') }
      },
    },
    {
      id: 'console', label: '+ Inject page console errors',
      run: async () => {
        const logs = await window.dhurta.getConsoleErrors(activeTabId).catch(() => [])
        if (!logs.length) return 'No console warnings or errors on this page.'
        return { label: `Console (${logs.length})`, text: logs.map(l => `[${l.level}] ${l.message}${l.source ? ` (${l.source}:${l.line})` : ''}`).join('\n') }
      },
    },
    {
      id: 'selection', label: '+ Inject selected text',
      run: async () => {
        const res = await window.dhurta.executeInTab(activeTabId, 'window.getSelection()?.toString() ?? ""').catch(() => ({ result: '' }))
        const sel = typeof res?.result === 'string' ? res.result.trim() : ''
        return sel ? { label: 'Selection', text: `Selected text:\n"${sel.slice(0, 6000)}"` } : 'No text selected — select some text on the page first.'
      },
    },
  ]

  const inject = async (id: string) => {
    if (!isElectron || !activeTabId) { setError('Open a web page in a tab first.'); return }
    const item = injectors.find(i => i.id === id)!
    setPageLoading(true); setError(null)
    try {
      const r = await item.run()
      if (typeof r === 'string') setError(r)
      else setAttached(prev => [...prev.filter(a => a.label.split(' (')[0] !== r.label.split(' (')[0]), r])
    } catch (e: any) { setError(friendlyError(e?.message ?? 'Could not read the page')) }
    setPageLoading(false)
  }

  const submit = (text = input) => {
    if (!text.trim() || streaming || chatLocked) return
    const prefix = attached.length ? attached.map(a => `### ${a.label}\n${a.text}`).join('\n\n') : undefined
    const labels = attached.length ? attached.map(a => a.label) : undefined
    setAttached([])
    send(text, prefix, labels)
  }

  const chatLocked = mode === 'device' && engineStatus !== 'ready'
  const modelName = mode === 'device' ? deviceLabel.split(' ·')[0] : model

  return (
    <Panel>
      <PanelHeader
        title="AI Panel"
        icon={<Icon src="sidebar/ai" size={18} />}
        actions={<>
          {messages.length > 0 && <IconBtn label="Clear conversation" onClick={handleClear}>⌫</IconBtn>}
          <IconBtn label="Model settings" onClick={() => setShowSettings(v => !v)} active={showSettings}>⌖</IconBtn>
        </>}
      />

      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <button type="button" onClick={() => setShowSettings(v => !v)} aria-expanded={showSettings} className="min-w-0 truncate text-left text-[12px] text-text hover:text-accent">
          Model: {modelName} ▾
        </button>
        <span className="flex-1" />
        {mode === 'device'
          ? <StatusPill tone={engineStatus === 'ready' ? 'success' : engineStatus === 'loading' ? 'warning' : engineStatus === 'error' ? 'danger' : 'muted'}>
              ● {engineStatus === 'ready' ? 'On-device' : engineStatus === 'loading' ? `${engineProgressPct}%` : engineStatus === 'error' ? 'Error' : 'Not loaded'}
            </StatusPill>
          : <StatusPill tone={availableModels.length ? 'success' : 'muted'}>● {availableModels.length ? 'Connected' : 'Local API'}</StatusPill>}
      </div>

      {showSettings && (
        <div className="flex shrink-0 flex-col gap-2.5 bg-surface-2 p-3">
          <Segmented
            value={mode}
            onChange={v => { setMode(v); persist({ mode: v }); if (v === 'api') fetchModels(endpoint) }}
            options={[{ value: 'device', label: 'On-device' }, { value: 'api', label: 'Ollama / API' }]}
          />
          {mode === 'device' ? (
            <>
              <p className="text-[11px] leading-[16px] text-muted">Runs entirely on your GPU (WebGPU). Nothing leaves this machine.</p>
              <select
                value={deviceModel}
                onChange={e => { setDeviceModel(e.target.value); setEngineStatus('idle'); engineRef.current = null; persist({ deviceModel: e.target.value }) }}
                aria-label="On-device model"
                className="h-8 w-full rounded-lg border-[0.5px] border-border bg-obsidian px-2 text-[12px] text-text outline-none focus:border-accent"
              >
                {DEVICE_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              <Btn variant="secondary" onClick={() => initEngine(deviceModel)} disabled={engineStatus === 'loading' || engineStatus === 'ready'}>
                {engineStatus === 'ready' ? '✓ Model loaded' : engineStatus === 'loading' ? 'Loading…' : 'Load model'}
              </Btn>
            </>
          ) : (
            <>
              <p className="text-[11px] leading-[16px] text-muted">Ollama, LM Studio or any OpenAI-compatible server on this machine.</p>
              <TextInput value={endpoint} onChange={e => { setEndpoint(e.target.value); persist({ endpoint: e.target.value }) }} onBlur={e => fetchModels(e.target.value)} placeholder="http://localhost:11434" aria-label="Endpoint" className="font-mono text-[11px]" />
              <div className="flex gap-2">
                {availableModels.length > 0 ? (
                  <select value={model} onChange={e => { setModel(e.target.value); persist({ model: e.target.value }) }} aria-label="Model"
                    className="h-8 min-w-0 flex-1 rounded-lg border-[0.5px] border-border bg-obsidian px-2 font-mono text-[11px] text-text outline-none focus:border-accent">
                    {availableModels.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                ) : (
                  <TextInput value={model} onChange={e => { setModel(e.target.value); persist({ model: e.target.value }) }} placeholder="llama3" aria-label="Model" className="flex-1 font-mono text-[11px]" />
                )}
                <Btn variant="ghost" onClick={() => fetchModels(endpoint)} disabled={loadingModels}>{loadingModels ? '…' : '↺ Detect'}</Btn>
              </div>
              <p className="font-mono text-[10px] text-muted">Ollama :11434 · LM Studio :1234</p>
            </>
          )}
        </div>
      )}

      {isDeviceLoading && (
        <div className="flex shrink-0 flex-col gap-1.5 px-3 pb-2">
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${engineProgressPct}%` }} />
          </div>
          <p className="truncate text-[10px] text-muted">{engineProgress || 'Loading model…'}</p>
        </div>
      )}

      <PanelBody className="flex flex-col">
        <div className="flex shrink-0 flex-col gap-2 p-3">
          <p className="text-[10px] uppercase leading-4 text-muted">Add page context</p>
          {injectors.map(i => (
            <Btn key={i.id} variant="secondary" className="w-full" onClick={() => inject(i.id)} disabled={pageLoading || streaming}>{i.label}</Btn>
          ))}
        </div>
        <div className="h-px shrink-0 bg-border" />

        <div className="flex flex-col gap-3 p-3">
          {messages.length === 0 && !streaming && (
            mode === 'device' && engineStatus === 'idle' ? (
              <div className="flex flex-col items-center gap-2 rounded-[10px] bg-surface-2 p-4 text-center">
                <p className="text-[13px] text-text">On-device AI</p>
                <p className="text-[11px] leading-[16px] text-muted">No internet, no API key. The first load downloads {deviceLabel.split('· ')[1]?.split(' ')[0] ?? 'the model'} and caches it.</p>
                <Btn variant="primary" onClick={() => initEngine(deviceModel)}>Load {modelName}</Btn>
              </div>
            ) : !chatLocked && (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] leading-[16px] text-muted">Attach page context above, then ask a question — or start with:</p>
                <Btn variant="ghost" className="w-full" onClick={handleSummarizePage} disabled={pageLoading}>Summarize this page</Btn>
              </div>
            )
          )}
          {messages.map((m, i) => <MessageBubble key={i} message={m} />)}
          {streaming && <MessageBubble message={{ role: 'assistant', content: streamBuffer || '…' }} streaming />}
          {pageLoading && <p className="text-[11px] text-muted">Reading the page…</p>}
          {error && <div role="alert" className="rounded-[10px] bg-danger/15 px-3 py-2 text-[12px] text-danger">{error}</div>}
          <div ref={bottomRef} />
        </div>
      </PanelBody>

      {/* Composer (Figma 2:1044) */}
      <div className="flex shrink-0 flex-col gap-2 bg-surface-2 p-3">
        {attached.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attached.map(a => (
              <span key={a.label} className="inline-flex items-center gap-1 rounded bg-secondary-tint px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                {a.label}
                <button type="button" aria-label={`Remove ${a.label}`} onClick={() => setAttached(prev => prev.filter(x => x !== a))} className="hover:text-text">×</button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-start gap-2">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
            disabled={chatLocked && !isDeviceLoading}
            placeholder={chatLocked ? 'Load a model to start…' : 'Ask about this page…'}
            aria-label="Message"
            rows={2}
            className="min-h-[36px] min-w-0 flex-1 resize-none bg-transparent text-[12px] leading-[18px] text-text outline-none placeholder:text-muted disabled:opacity-50"
          />
          {streaming
            ? <IconBtn label="Stop generating" tone="danger" onClick={handleStop}>■</IconBtn>
            : <IconBtn label="Send (Enter)" onClick={() => submit()}>↵</IconBtn>}
        </div>
        <div className="flex justify-between text-[10px] leading-4 text-muted">
          <span>↵ Send</span>
          <span>{mode === 'device' ? 'Runs locally' : 'Local server · no cloud'}</span>
          <span>Shift+↵ new line</span>
        </div>
      </div>
    </Panel>
  )
}

function renderMarkdown(text: string): React.ReactNode[] {
  const lines = text.split('\n')
  const nodes: React.ReactNode[] = []
  let inCode = false
  let codeLines: string[] = []
  let key = 0

  const inlineFormat = (s: string): React.ReactNode => {
    const parts: React.ReactNode[] = []
    let rem = s
    let k = 0
    while (rem.length > 0) {
      const boldIdx = rem.indexOf('**')
      const codeIdx = rem.indexOf('`')
      const italIdx = rem.indexOf('*')
      const candidates = [
        boldIdx >= 0 ? { idx: boldIdx, type: 'bold' as const } : null,
        codeIdx >= 0 ? { idx: codeIdx, type: 'code' as const } : null,
        italIdx >= 0 && italIdx !== boldIdx ? { idx: italIdx, type: 'italic' as const } : null,
      ].filter(Boolean) as { idx: number; type: 'bold' | 'code' | 'italic' }[]
      candidates.sort((a, b) => a.idx - b.idx)
      const first = candidates[0]
      if (!first) { parts.push(rem); break }
      if (first.idx > 0) parts.push(rem.slice(0, first.idx))
      if (first.type === 'bold') {
        const end = rem.indexOf('**', first.idx + 2)
        if (end < 0) { parts.push(rem); break }
        parts.push(<strong key={k++} className="font-semibold text-text">{rem.slice(first.idx + 2, end)}</strong>)
        rem = rem.slice(end + 2)
      } else if (first.type === 'code') {
        const end = rem.indexOf('`', first.idx + 1)
        if (end < 0) { parts.push(rem); break }
        parts.push(<code key={k++} className="rounded bg-obsidian px-1 font-mono text-[11px] text-secondary">{rem.slice(first.idx + 1, end)}</code>)
        rem = rem.slice(end + 1)
      } else {
        const end = rem.indexOf('*', first.idx + 1)
        if (end < 0) { parts.push(rem); break }
        parts.push(<em key={k++} className="italic">{rem.slice(first.idx + 1, end)}</em>)
        rem = rem.slice(end + 1)
      }
    }
    return parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : <>{parts}</>
  }

  for (const line of lines) {
    if (line.startsWith('```')) {
      if (!inCode) { inCode = true; codeLines = [] }
      else {
        nodes.push(
          <pre key={key++} className="my-1 overflow-x-auto rounded-lg bg-obsidian p-2 font-mono text-[11px] leading-[17px] text-secondary">
            <code>{codeLines.join('\n')}</code>
          </pre>,
        )
        inCode = false
      }
      continue
    }
    if (inCode) { codeLines.push(line); continue }
    if (line.startsWith('### ')) { nodes.push(<h3 key={key++} className="mt-1 text-[12px] font-semibold text-text">{inlineFormat(line.slice(4))}</h3>); continue }
    if (line.startsWith('## '))  { nodes.push(<h2 key={key++} className="mt-1 text-[13px] font-semibold text-text">{inlineFormat(line.slice(3))}</h2>); continue }
    if (line.startsWith('# '))   { nodes.push(<h1 key={key++} className="mt-1 text-[14px] font-semibold text-accent">{inlineFormat(line.slice(2))}</h1>); continue }
    if (line.match(/^[-*] /))    { nodes.push(<div key={key++} className="flex gap-1.5"><span className="shrink-0 text-secondary">•</span><span>{inlineFormat(line.slice(2))}</span></div>); continue }
    if (line.match(/^\d+\. /))   { const m = line.match(/^(\d+)\. (.*)/)!; nodes.push(<div key={key++} className="flex gap-1.5"><span className="min-w-[1rem] shrink-0 tabular-nums text-secondary">{m[1]}.</span><span>{inlineFormat(m[2])}</span></div>); continue }
    if (line.trim() === '') { nodes.push(<div key={key++} className="h-1.5" />); continue }
    nodes.push(<p key={key++}>{inlineFormat(line)}</p>)
  }
  return nodes
}

/** Figma "You message" (raised) / "Dhurta AI message" (surface) cards. */
function MessageBubble({ message, streaming }: { message: Message; streaming?: boolean }) {
  const isUser = message.role === 'user'
  return (
    <div className={`flex w-full flex-col gap-2 rounded-[10px] p-3 ${isUser ? 'bg-surface-3' : 'bg-surface-2'}`}>
      <span className={`text-[10px] leading-4 ${isUser ? 'text-muted' : 'text-secondary'}`}>{isUser ? 'You' : 'Dhurta AI'}</span>
      {isUser && message.context && message.context.length > 0 && (
        <span className="flex flex-wrap gap-1">
          {message.context.map(c => <span key={c} className="rounded bg-secondary-tint px-1.5 py-0.5 font-mono text-[10px] text-secondary">{c}</span>)}
        </span>
      )}
      <div className={`break-words text-[12px] leading-[18px] text-text ${isUser ? 'whitespace-pre-wrap' : 'flex flex-col gap-0.5'}`}>
        {isUser ? (message.display ?? message.content) : renderMarkdown(message.content)}
        {streaming && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-accent align-text-bottom" />}
      </div>
    </div>
  )
}
