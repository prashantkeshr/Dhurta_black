import React, { useState, useRef, useEffect, useCallback } from 'react'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Mode = 'device' | 'api'
type EngineStatus = 'idle' | 'loading' | 'ready' | 'error'

interface Message {
  role: 'user' | 'assistant'
  content: string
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
  const sendDevice = useCallback(async (userText: string, contextPrefix?: string) => {
    if (!userText.trim() || streaming) return
    setError(null)

    const userMsg: Message = { role: 'user', content: contextPrefix ? `${contextPrefix}\n\n${userText}` : userText }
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
  const sendApi = useCallback(async (userText: string, contextPrefix?: string) => {
    if (!userText.trim() || streaming) return
    setError(null)

    const userMsg: Message = { role: 'user', content: contextPrefix ? `${contextPrefix}\n\n${userText}` : userText }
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

  const send = useCallback((userText: string, contextPrefix?: string) => {
    return mode === 'device' ? sendDevice(userText, contextPrefix) : sendApi(userText, contextPrefix)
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

  return (
    <div className="flex flex-col h-full bg-surface text-text text-[13px]">

      {/* ── Header ── */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border shrink-0">
        <div className="flex items-center gap-2">
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.4" className="text-saffron">
            <circle cx="6.5" cy="4.5" r="2.5" />
            <path d="M2 11c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4" />
          </svg>
          <span className="font-medium text-[12px] tracking-wide">AI Assistant</span>
          {mode === 'device' ? (
            engineStatus === 'ready' ? (
              <span className="text-[10px] text-[#BEDE91] bg-[#BEDE91]/10 border border-[#BEDE91]/30 px-1.5 py-0.5 rounded">● on-device</span>
            ) : engineStatus === 'loading' ? (
              <span className="text-[10px] text-saffron bg-saffron/10 border border-saffron/30 px-1.5 py-0.5 rounded flex items-center gap-1">
                <span className="w-2 h-2 border border-saffron border-t-transparent rounded-full animate-spin inline-block" />
                loading…
              </span>
            ) : (
              <span className="text-[10px] text-muted bg-surface/60 border border-border px-1.5 py-0.5 rounded">on-device</span>
            )
          ) : (
            availableModels.length > 0 ? (
              <span className="text-[10px] text-green-400 bg-green-900/20 border border-green-700/40 px-1.5 py-0.5 rounded">● connected</span>
            ) : (
              <span className="text-[10px] text-muted bg-surface/60 border border-border px-1.5 py-0.5 rounded">api</span>
            )
          )}
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
            <button onClick={handleClear} title="Clear conversation"
              className="text-muted hover:text-saffron transition-colors text-[10px] px-1.5 py-0.5 border border-border/50 hover:border-saffron/50 rounded">
              clear
            </button>
          )}
          <button onClick={() => setShowSettings(v => !v)} title="Settings"
            className={['w-6 h-6 flex items-center justify-center transition-colors', showSettings ? 'text-saffron' : 'text-muted hover:text-saffron'].join(' ')}>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3">
              <circle cx="6" cy="6" r="2" />
              <path d="M6 1v1.5M6 9.5V11M1 6h1.5M9.5 6H11M2.64 2.64l1.06 1.06M8.3 8.3l1.06 1.06M2.64 9.36l1.06-1.06M8.3 3.7l1.06-1.06" strokeLinecap="square" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── Settings drawer ── */}
      {showSettings && (
        <div className="px-3 py-2.5 border-b border-border bg-obsidian/40 shrink-0 space-y-2.5">

          {/* Mode toggle */}
          <div className="flex items-center gap-1 p-0.5 bg-obsidian rounded-lg border border-border">
            <button
              onClick={() => { setMode('device'); persist({ mode: 'device' }) }}
              className={['flex-1 text-[11px] py-1 rounded-md transition-colors font-medium', mode === 'device' ? 'bg-saffron/15 text-saffron border border-saffron/30' : 'text-muted hover:text-text'].join(' ')}
            >
              On-Device AI
            </button>
            <button
              onClick={() => { setMode('api'); persist({ mode: 'api' }); fetchModels(endpoint) }}
              className={['flex-1 text-[11px] py-1 rounded-md transition-colors font-medium', mode === 'api' ? 'bg-saffron/15 text-saffron border border-saffron/30' : 'text-muted hover:text-text'].join(' ')}
            >
              Ollama / API
            </button>
          </div>

          {mode === 'device' ? (
            <>
              <p className="text-[10px] text-muted">Runs entirely on your device — no data leaves your machine. Requires WebGPU-capable GPU.</p>
              <label className="block text-[11px] text-muted mb-0.5">Model</label>
              <select
                value={deviceModel}
                onChange={e => { setDeviceModel(e.target.value); setEngineStatus('idle'); engineRef.current = null; persist({ deviceModel: e.target.value }) }}
                className="w-full bg-surface border border-border text-text text-[11px] px-2 py-1 rounded outline-none focus:border-saffron/60"
              >
                {DEVICE_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              <button
                onClick={() => initEngine(deviceModel)}
                disabled={engineStatus === 'loading' || engineStatus === 'ready'}
                className="w-full py-1.5 text-[11px] rounded bg-saffron/10 border border-saffron/30 text-saffron hover:bg-saffron/20 disabled:opacity-40 disabled:cursor-default transition-colors font-medium"
              >
                {engineStatus === 'ready' ? '✓ Model loaded' : engineStatus === 'loading' ? 'Loading…' : 'Load Model'}
              </button>
              {engineStatus === 'loading' && engineProgress && (
                <div className="space-y-1">
                  <div className="w-full bg-border/40 rounded-full h-1">
                    <div className="bg-saffron h-1 rounded-full transition-all duration-300" style={{ width: `${engineProgressPct}%` }} />
                  </div>
                  <p className="text-[10px] text-muted/70 truncate">{engineProgress}</p>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="text-[10px] text-muted">Works with Ollama, LM Studio, or any OpenAI-compatible local server.</p>
              <label className="block text-[11px] text-muted mb-0.5">Endpoint</label>
              <input
                value={endpoint}
                onChange={e => { setEndpoint(e.target.value); persist({ endpoint: e.target.value }) }}
                onBlur={e => fetchModels(e.target.value)}
                placeholder="http://localhost:11434"
                className="w-full bg-surface border border-border text-text text-[11px] px-2 py-1 rounded outline-none focus:border-saffron/60 font-mono"
              />
              <div className="flex items-center justify-between">
                <label className="block text-[11px] text-muted">Model</label>
                <button onClick={() => fetchModels(endpoint)} disabled={loadingModels}
                  className="text-[10px] text-saffron hover:text-saffron/70 transition-colors disabled:opacity-40 font-mono">
                  {loadingModels ? '…' : '↺ detect'}
                </button>
              </div>
              {availableModels.length > 0 ? (
                <select value={model} onChange={e => { setModel(e.target.value); persist({ model: e.target.value }) }}
                  className="w-full bg-surface border border-border text-text text-[11px] px-2 py-1 rounded outline-none focus:border-saffron/60 font-mono">
                  {availableModels.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              ) : (
                <input value={model} onChange={e => { setModel(e.target.value); persist({ model: e.target.value }) }}
                  placeholder="llama3"
                  className="w-full bg-surface border border-border text-text text-[11px] px-2 py-1 rounded outline-none focus:border-saffron/60 font-mono"
                />
              )}
              <p className="text-[10px] text-muted/60">Ollama: <span className="font-mono">:11434</span> · LM Studio: <span className="font-mono">:1234</span></p>
            </>
          )}
        </div>
      )}

      {/* ── Device AI progress (shown outside settings too) ── */}
      {isDeviceLoading && !showSettings && (
        <div className="px-3 py-2 shrink-0 border-b border-border bg-obsidian/40">
          <div className="flex items-center gap-2 text-[11px] text-muted mb-1.5">
            <span className="inline-block w-3 h-3 border border-saffron border-t-transparent rounded-full animate-spin shrink-0" />
            <span className="truncate">{engineProgress || 'Loading model…'}</span>
          </div>
          <div className="w-full bg-border/40 rounded-full h-1">
            <div className="bg-saffron h-1 rounded-full transition-all duration-300" style={{ width: `${engineProgressPct}%` }} />
          </div>
        </div>
      )}

      {/* ── Device AI idle — show Load Model prompt ── */}
      {mode === 'device' && engineStatus === 'idle' && messages.length === 0 && !showSettings && (
        <div className="px-3 pt-4 pb-2 flex flex-col items-center text-center gap-3 shrink-0">
          <div className="w-10 h-10 rounded-full bg-saffron/10 border border-saffron/20 flex items-center justify-center">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" className="text-saffron">
              <rect x="2" y="2" width="14" height="14" rx="2" />
              <path d="M6 9h6M9 6v6" strokeLinecap="round" />
            </svg>
          </div>
          <div>
            <p className="text-[12px] font-medium text-text mb-0.5">On-Device AI</p>
            <p className="text-[11px] text-muted">Runs <span className="text-[#BEDE91]">entirely on your device</span> — no internet, no API key, complete privacy.</p>
          </div>
          <p className="text-[10px] text-muted/70">Model: {deviceLabel}</p>
          <button
            onClick={() => initEngine(deviceModel)}
            className="px-4 py-1.5 text-[12px] rounded bg-saffron/10 border border-saffron/30 text-saffron hover:bg-saffron/20 transition-colors font-medium"
          >
            Load Model
          </button>
          <p className="text-[10px] text-muted/50">First load downloads the model (~200 MB–2 GB). Cached after that.</p>
        </div>
      )}

      {/* ── Page-content loading indicator ── */}
      {pageLoading && (
        <div className="px-3 py-2 shrink-0 border-b border-border bg-obsidian/40">
          <div className="flex items-center gap-2 text-[11px] text-muted">
            <span className="inline-block w-3 h-3 border border-saffron border-t-transparent rounded-full animate-spin" />
            Reading page content…
          </div>
        </div>
      )}

      {/* ── Quick actions (shown when no messages yet and engine ready or mode=api) ── */}
      {messages.length === 0 && !streaming && !pageLoading && (isDeviceReady || mode === 'api') && (
        <div className="px-3 pt-3 pb-2 shrink-0">
          <p className="text-[11px] text-muted mb-2">Quick actions</p>
          <div className="flex flex-col gap-1.5">
            <QuickBtn label="Summarize this page" icon={<PageIcon />} onClick={handleSummarizePage} disabled={streaming} />
            <QuickBtn label="What is this page about?" icon={<InfoIcon />} disabled={streaming}
              onClick={async () => {
                const text = await getPageContext()
                const title = activeTabTitle ?? activeTabUrl ?? 'this page'
                send('What is this page about? Give a brief 2-3 sentence overview.',
                  text ? `Page: "${title}"\n\nContent:\n${text}` : `Page: "${title}"`)
              }}
            />
            <QuickBtn label="Extract key points" icon={<ListIcon />} disabled={streaming}
              onClick={async () => {
                const text = await getPageContext()
                const title = activeTabTitle ?? activeTabUrl ?? 'this page'
                send('Extract the key points from this page as a bullet list.',
                  text ? `Page: "${title}"\n\nContent:\n${text}` : `Page: "${title}"`)
              }}
            />
            <QuickBtn label="Explain selected text" icon={<SelectIcon />} disabled={streaming}
              onClick={async () => {
                if (!isElectron) return
                const res = await window.dhurta.executeInTab(activeTabId, 'window.getSelection()?.toString() ?? ""').catch(() => ({ result: '' }))
                const selection = typeof res?.result === 'string' ? res.result.trim() : ''
                if (!selection) { setError('No text selected — select some text on the page first.'); return }
                send('Explain this text clearly and concisely:', `Selected text:\n"${selection}"`)
              }}
            />
          </div>
        </div>
      )}

      {/* ── Messages ── */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3 min-h-0">
        {messages.map((msg, i) => <MessageBubble key={i} message={msg} />)}
        {streaming && streamBuffer && <MessageBubble message={{ role: 'assistant', content: streamBuffer }} streaming />}
        {error && (
          <div className="bg-red-950/40 border border-red-700/40 rounded px-2.5 py-2 text-[11px] text-red-400">
            <span className="font-medium">Error: </span>{error}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* ── Input area ── */}
      <div className="border-t border-border px-3 py-2 shrink-0">
        {mode === 'device' && engineStatus !== 'ready' && engineStatus !== 'loading' && (
          <p className="text-[10px] text-muted/50 mb-1.5 text-center">Load model in settings to chat</p>
        )}
        <div className="flex gap-2 items-end">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={mode === 'device' && engineStatus !== 'ready' && engineStatus !== 'loading'}
            placeholder={mode === 'device' && engineStatus === 'idle' ? 'Load model first…' : 'Ask anything… (Enter to send, Shift+Enter for newline)'}
            rows={2}
            className="flex-1 bg-obsidian/60 border border-border text-text text-[12px] px-2.5 py-1.5 rounded resize-none outline-none focus:border-saffron/60 placeholder:text-muted/50 leading-snug disabled:opacity-40"
          />
          {streaming ? (
            <button onClick={handleStop} title="Stop"
              className="w-8 h-8 flex items-center justify-center bg-red-900/40 border border-red-700/60 text-red-400 hover:text-red-300 rounded transition-colors shrink-0">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor"><rect x="1" y="1" width="8" height="8" rx="1" /></svg>
            </button>
          ) : (
            <button onClick={() => send(input)} disabled={!input.trim() || (mode === 'device' && engineStatus !== 'ready')}
              title="Send (Enter)"
              className="w-8 h-8 flex items-center justify-center bg-saffron/10 border border-saffron/40 text-saffron hover:bg-saffron/20 rounded transition-colors disabled:opacity-30 disabled:cursor-default shrink-0">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square">
                <line x1="2" y1="6" x2="10" y2="6" /><polyline points="7,3 10,6 7,9" />
              </svg>
            </button>
          )}
        </div>
        <p className="text-[10px] text-muted/40 mt-1">
          {mode === 'device' ? 'All inference runs locally on your GPU — zero data leaves your machine.' : 'Processed by your local AI server — no cloud.'}
        </p>
      </div>
    </div>
  )
}

// ── Icon helpers ──────────────────────────────────────────────────────────────
function PageIcon() {
  return <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.3"><rect x="1" y="1" width="9" height="9" rx="1" /><line x1="3" y1="3.5" x2="8" y2="3.5" /><line x1="3" y1="5.5" x2="8" y2="5.5" /><line x1="3" y1="7.5" x2="5.5" y2="7.5" /></svg>
}
function InfoIcon() {
  return <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="5.5" cy="5.5" r="4.5" /><path d="M5.5 5.5V5a1.2 1.2 0 1 1 1.2-1.2" /><circle cx="5.5" cy="7.5" r="0.6" fill="currentColor" stroke="none" /></svg>
}
function ListIcon() {
  return <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.3"><line x1="2" y1="2.5" x2="9" y2="2.5" /><circle cx="2" cy="5.5" r="0.8" fill="currentColor" stroke="none" /><line x1="3.5" y1="5.5" x2="9" y2="5.5" /><circle cx="2" cy="8.5" r="0.8" fill="currentColor" stroke="none" /><line x1="3.5" y1="8.5" x2="9" y2="8.5" /></svg>
}
function SelectIcon() {
  return <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M2 2h7M2 4.5h5M2 7h7M2 9.5h4" strokeLinecap="round" /><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor" stroke="none" /></svg>
}

function QuickBtn({ label, icon, onClick, disabled }: { label: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled}
      className="flex items-center gap-2 w-full text-left px-2.5 py-1.5 bg-obsidian/40 border border-border hover:border-saffron/50 hover:text-saffron text-muted rounded text-[11px] transition-colors disabled:opacity-40 disabled:cursor-default">
      <span className="shrink-0 text-saffron/70">{icon}</span>
      {label}
    </button>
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
        parts.push(<code key={k++} className="font-mono text-[11px] bg-obsidian/60 text-saffron px-1 rounded">{rem.slice(first.idx + 1, end)}</code>)
        rem = rem.slice(end + 1)
      } else {
        const end = rem.indexOf('*', first.idx + 1)
        if (end < 0) { parts.push(rem); break }
        parts.push(<em key={k++} className="italic text-text/80">{rem.slice(first.idx + 1, end)}</em>)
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
          <pre key={key++} className="bg-obsidian border border-border rounded p-2 text-[10px] font-mono text-saffron/90 overflow-x-auto my-1 leading-relaxed">
            <code>{codeLines.join('\n')}</code>
          </pre>
        )
        inCode = false
      }
      continue
    }
    if (inCode) { codeLines.push(line); continue }
    if (line.startsWith('### ')) { nodes.push(<h3 key={key++} className="text-[12px] font-semibold text-text mt-2 mb-0.5">{inlineFormat(line.slice(4))}</h3>); continue }
    if (line.startsWith('## '))  { nodes.push(<h2 key={key++} className="text-[13px] font-semibold text-text mt-2 mb-1">{inlineFormat(line.slice(3))}</h2>); continue }
    if (line.startsWith('# '))   { nodes.push(<h1 key={key++} className="text-[14px] font-bold text-saffron mt-2 mb-1">{inlineFormat(line.slice(2))}</h1>); continue }
    if (line.match(/^[-*] /))    { nodes.push(<div key={key++} className="flex gap-1.5 leading-snug"><span className="text-saffron/60 shrink-0 mt-0.5">•</span><span>{inlineFormat(line.slice(2))}</span></div>); continue }
    if (line.match(/^\d+\. /))   { const m = line.match(/^(\d+)\. (.*)/)!; nodes.push(<div key={key++} className="flex gap-1.5 leading-snug"><span className="text-saffron/60 shrink-0 tabular-nums min-w-[1rem]">{m[1]}.</span><span>{inlineFormat(m[2])}</span></div>); continue }
    if (line.trim() === '') { nodes.push(<div key={key++} className="h-1.5" />); continue }
    nodes.push(<p key={key++} className="leading-relaxed">{inlineFormat(line)}</p>)
  }
  return nodes
}

function MessageBubble({ message, streaming }: { message: Message; streaming?: boolean }) {
  const isUser = message.role === 'user'
  return (
    <div className={['flex flex-col gap-0.5', isUser ? 'items-end' : 'items-start'].join(' ')}>
      <span className="text-[10px] text-muted/60 px-1">{isUser ? 'you' : 'assistant'}</span>
      <div className={[
        'max-w-[92%] px-2.5 py-2 rounded text-[12px] break-words',
        isUser ? 'bg-saffron/10 border border-saffron/25 text-text whitespace-pre-wrap' : 'bg-surface border border-border text-text/90 space-y-0.5',
      ].join(' ')}>
        {isUser ? message.content : renderMarkdown(message.content)}
        {streaming && <span className="inline-block w-1.5 h-3 bg-saffron/70 ml-0.5 align-text-bottom animate-pulse" />}
      </div>
    </div>
  )
}
