// Media downloader: lists the qualities a page offers (yt-dlp -J), then
// downloads the one the user picks with live progress and cancel.
//
// yt-dlp runs with the tab's own cookies and proxy, so signed-in / age-gated /
// region-locked videos work the same as in the tab, and VPN/Tor routing is
// respected. Ghost tabs never hand their cookies to disk.
import { app, ipcMain, shell, type BrowserWindow, type Session, type WebContents } from 'electron'
import { spawn, execFile, type ChildProcess } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getMediaToolsStatus, ytdlpCommand, ffmpegLocation } from './mediaTools'

// ── Types shared with the renderer (mirrored in src/types.ts) ────────────────
export interface VideoOption { kind: 'video'; height: number; label: string; detail: string; size: number | null }
export interface AudioOption { kind: 'audio'; id: AudioId; label: string; detail: string; size: number | null }
export type AudioId = 'mp3-320' | 'mp3-192' | 'mp3-128' | 'm4a' | 'opus' | 'orig-m4a' | 'orig-webm'
export type MediaProbeResult =
  | { ok: true; title: string; thumbnail: string | null; duration: number | null; uploader: string | null; site: string
      hasFfmpeg: boolean; video: VideoOption[]; audio: AudioOption[] }
  | { ok: false; error: string; needsTools?: boolean }
export type JobChoice = { kind: 'video'; height: number } | { kind: 'audio'; id: AudioId } | { kind: 'stream'; url: string }
export interface MediaJob {
  id: string; title: string; label: string
  state: 'starting' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled'
  percent: number | null; speed: number | null; eta: number | null
  file?: string; error?: string
}

export interface TabRef { wc: WebContents; ghost: boolean; url: string; title: string }

// ── Helpers ──────────────────────────────────────────────────────────────────
const isHttp = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)

/** yt-dlp's last ERROR line, rewritten into something a person can act on. */
export function friendlyYtdlpError(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const err = [...lines].reverse().find(l => /^ERROR:/i.test(l))?.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]+:\s*)?/i, '') ?? lines[lines.length - 1] ?? ''
  const all = stderr
  if (/confirm you.?re not a bot|Sign in to confirm/i.test(all)) return 'YouTube wants a sign-in check. Sign in to YouTube in a normal tab, play the video once, then try again.'
  if (/Private video/i.test(all)) return 'This video is private.'
  if (/members-only|join this channel/i.test(all)) return 'This video is for channel members only. Sign in with a member account in a normal tab first.'
  if (/age-restricted|confirm your age|inappropriate for some users/i.test(all)) return 'This video is age-restricted. Sign in to the site in a normal tab, then try again.'
  if (/Requested format is not available/i.test(all)) return 'That quality is not available for this video. Pick another one.'
  if (/Unsupported URL/i.test(all)) return 'This site is not supported by yt-dlp. Use "Scan page" to look for direct media files instead.'
  if (/HTTP Error 403|Forbidden/i.test(all)) return 'The site refused the download (HTTP 403). Update yt-dlp in Media tools below and try again.'
  if (/HTTP Error 429|Too Many Requests/i.test(all)) return 'The site is rate-limiting downloads. Wait a few minutes and try again.'
  if (/ffmpeg.*not (found|installed)|ffprobe.*not found/i.test(all)) return 'ffmpeg is needed for this. Install media tools below.'
  if (/is not a valid URL|no video formats found|No media found/i.test(all)) return 'No downloadable video or audio was found on this page.'
  if (/Unable to download webpage|getaddrinfo|timed out|Connection refused|Network is unreachable/i.test(all)) return 'Could not reach the site. Check your connection, VPN or Tor, then try again.'
  if (/live event will begin|is not live|premieres in/i.test(all)) return 'This stream has not started yet.'
  return err ? err.slice(0, 240) : 'yt-dlp failed without an error message.'
}

/** Cookie domains worth exporting for a page (its site, plus Google for YouTube). */
function cookieDomainsFor(pageUrl: string): string[] {
  let host = ''
  try { host = new URL(pageUrl).hostname.replace(/^www\./, '') } catch { return [] }
  const labels = host.split('.')
  const twoPartTld = labels.length >= 3 && labels[labels.length - 1].length === 2 && /^(co|com|org|net|ac|gov|edu|ne|or)$/.test(labels[labels.length - 2])
  const site = labels.slice(twoPartTld ? -3 : -2).join('.')
  const out = [site]
  if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host)) out.push('youtube.com', 'google.com')
  return [...new Set(out)]
}

async function writeCookieFile(sess: Session, pageUrl: string): Promise<string | null> {
  const domains = cookieDomainsFor(pageUrl)
  if (!domains.length) return null
  const all = await sess.cookies.get({})
  const keep = all.filter(c => {
    const d = (c.domain || '').replace(/^\./, '')
    return domains.some(s => d === s || d.endsWith('.' + s))
  })
  if (!keep.length) return null
  const lines = ['# Netscape HTTP Cookie File', '# Written by Dhurta Black for one yt-dlp run; deleted afterwards.', '']
  for (const c of keep) {
    const domain = c.domain || ''
    const sub = domain.startsWith('.') ? 'TRUE' : 'FALSE'
    const exp = c.session || !c.expirationDate ? 0 : Math.floor(c.expirationDate)
    lines.push([(c.httpOnly ? '#HttpOnly_' : '') + domain, sub, c.path || '/', c.secure ? 'TRUE' : 'FALSE', exp, c.name, c.value].join('\t'))
  }
  const file = path.join(os.tmpdir(), `dhurta-ck-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`)
  fs.writeFileSync(file, lines.join('\n') + '\n', { mode: 0o600 })
  return file
}

/** The proxy the tab's session uses for this URL, as a yt-dlp --proxy value. */
async function proxyFor(sess: Session, pageUrl: string): Promise<string | null> {
  try {
    const first = (await sess.resolveProxy(pageUrl)).split(';')[0].trim()
    const m = first.match(/^(PROXY|HTTPS|SOCKS5|SOCKS4|SOCKS)\s+(\S+)$/i)
    if (!m) return null
    const scheme = { PROXY: 'http', HTTPS: 'https', SOCKS5: 'socks5', SOCKS4: 'socks4', SOCKS: 'socks5' }[m[1].toUpperCase()]
    return `${scheme}://${m[2]}`
  } catch { return null }
}

async function commonArgs(tab: TabRef, url: string): Promise<{ args: string[]; cleanup: () => void }> {
  const args = ['--no-playlist', '--no-warnings', '--user-agent', tab.wc.getUserAgent()]
  const proxy = await proxyFor(tab.wc.session, url)
  if (proxy) args.push('--proxy', proxy)
  let cookieFile: string | null = null
  if (!tab.ghost) {
    try { cookieFile = await writeCookieFile(tab.wc.session, url) } catch { cookieFile = null }
    if (cookieFile) args.push('--cookies', cookieFile)
  }
  const ff = ffmpegLocation()
  if (ff) args.push('--ffmpeg-location', ff)
  return { args, cleanup: () => { if (cookieFile) { try { fs.unlinkSync(cookieFile) } catch (_) {} } } }
}

// ── Format list ──────────────────────────────────────────────────────────────
const num = (v: unknown): number | null => (typeof v === 'number' && isFinite(v) && v > 0 ? v : null)
const codecName = (c: string) => /^avc|^h264/i.test(c) ? 'H.264' : /^vp0?9/i.test(c) ? 'VP9' : /^av01/i.test(c) ? 'AV1' : /^hev|^hvc|^h265/i.test(c) ? 'HEVC' : c.split('.')[0].toUpperCase()

/** Turn yt-dlp's -J output into the quality choices shown in the panel. */
export function buildOptions(info: any, hasFfmpeg: boolean): { video: VideoOption[]; audio: AudioOption[] } {
  const formats: any[] = Array.isArray(info?.formats) ? info.formats : (info?.url ? [info] : [])
  const duration = num(info?.duration)
  const hasVideo = (f: any) => f.vcodec && f.vcodec !== 'none' && !/^(mhtml|storyboard)/i.test(f.ext || '') && !/storyboard/i.test(f.format_note || '')
  const hasAudio = (f: any) => f.acodec && f.acodec !== 'none'
  const sizeOf = (f: any) => num(f.filesize) ?? num(f.filesize_approx) ?? (num(f.tbr) && duration ? Math.round(f.tbr * 125 * duration) : null)

  const audioOnly = formats.filter(f => hasAudio(f) && !hasVideo(f))
  const bestAudio = audioOnly.reduce<any>((b, f) => (!b || (num(f.abr) ?? num(f.tbr) ?? 0) > (num(b.abr) ?? num(b.tbr) ?? 0) ? f : b), null)
  const bestAudioSize = bestAudio ? sizeOf(bestAudio) : null

  // Video: one row per resolution, best stream per row (H.264 preferred ≤1080p for compatibility).
  const usable = formats.filter(f => hasVideo(f) && num(f.height) && (hasFfmpeg || hasAudio(f)))
  const byHeight = new Map<number, any[]>()
  for (const f of usable) {
    const h = f.height as number
    if (!byHeight.has(h)) byHeight.set(h, [])
    byHeight.get(h)!.push(f)
  }
  const video: VideoOption[] = []
  for (const [h, list] of [...byHeight.entries()].sort((a, b) => b[0] - a[0])) {
    if (h < 144) continue
    const pick = list.slice().sort((a, b) => {
      const av = (x: any) => (/^avc|^h264/i.test(x.vcodec) && h <= 1080 ? 1 : 0)
      return av(b) - av(a) || (num(b.fps) ?? 0) - (num(a.fps) ?? 0) || (num(b.tbr) ?? 0) - (num(a.tbr) ?? 0)
    })[0]
    const fps = Math.round(num(pick.fps) ?? 0)
    const progressive = hasAudio(pick)
    const vSize = sizeOf(pick)
    const size = vSize === null ? null : vSize + (progressive ? 0 : bestAudioSize ?? 0)
    const container = hasFfmpeg ? 'MP4' : String(pick.ext || 'mp4').toUpperCase()
    const tag = h >= 2160 ? '4K' : h >= 1440 ? '2K' : h >= 720 ? 'HD' : ''
    video.push({
      kind: 'video', height: h,
      label: `${h}p${fps > 30 ? fps : ''}`,
      detail: [tag, container, codecName(pick.vcodec), !progressive && !hasFfmpeg ? 'no sound' : ''].filter(Boolean).join(' · '),
      size,
    })
  }
  // Sites that expose a single stream without a height (generic/HLS pages).
  if (!video.length && formats.some(hasVideo)) {
    video.push({ kind: 'video', height: 0, label: 'Best available', detail: hasFfmpeg ? 'MP4' : 'Original format', size: null })
  }

  // Audio
  const anyAudio = formats.some(hasAudio)
  const audio: AudioOption[] = []
  const est = (kbps: number) => (duration ? Math.round(kbps * 125 * duration) : null)
  if (anyAudio && hasFfmpeg) {
    audio.push(
      { kind: 'audio', id: 'mp3-320', label: 'MP3 · 320 kbps', detail: 'Highest MP3 quality', size: est(320) },
      { kind: 'audio', id: 'mp3-192', label: 'MP3 · 192 kbps', detail: 'Good quality, smaller', size: est(192) },
      { kind: 'audio', id: 'mp3-128', label: 'MP3 · 128 kbps', detail: 'Smallest file', size: est(128) },
      { kind: 'audio', id: 'm4a', label: 'M4A · AAC', detail: 'Best AAC audio, no re-encode when available', size: audioOnly.find(f => f.ext === 'm4a') ? sizeOf(audioOnly.filter(f => f.ext === 'm4a').sort((a, b) => (num(b.abr) ?? 0) - (num(a.abr) ?? 0))[0]) : bestAudioSize },
    )
    if (audioOnly.some(f => /opus/i.test(f.acodec || ''))) {
      audio.push({ kind: 'audio', id: 'opus', label: 'Opus', detail: 'Original stream, best quality per MB', size: sizeOf(audioOnly.filter(f => /opus/i.test(f.acodec)).sort((a, b) => (num(b.abr) ?? 0) - (num(a.abr) ?? 0))[0]) })
    }
  } else if (anyAudio) {
    const m4a = audioOnly.filter(f => f.ext === 'm4a').sort((a, b) => (num(b.abr) ?? 0) - (num(a.abr) ?? 0))[0]
    const webm = audioOnly.filter(f => f.ext === 'webm').sort((a, b) => (num(b.abr) ?? 0) - (num(a.abr) ?? 0))[0]
    if (m4a) audio.push({ kind: 'audio', id: 'orig-m4a', label: `M4A · ${Math.round(num(m4a.abr) ?? 128)} kbps`, detail: 'Original audio stream', size: sizeOf(m4a) })
    if (webm) audio.push({ kind: 'audio', id: 'orig-webm', label: `WebM · ${Math.round(num(webm.abr) ?? 128)} kbps`, detail: 'Original Opus stream', size: sizeOf(webm) })
  }
  return { video, audio }
}

/** yt-dlp arguments for one choice. Exported for tests. */
export function choiceArgs(choice: JobChoice, hasFfmpeg: boolean): { args: string[]; label: string; parts: number } {
  if (choice.kind === 'stream') {
    return { args: ['-f', 'b/bv*+ba', ...(hasFfmpeg ? ['--merge-output-format', 'mp4'] : [])], label: 'Stream', parts: 1 }
  }
  if (choice.kind === 'video') {
    const h = Math.max(0, Math.floor(choice.height))
    if (!h) return { args: ['-f', hasFfmpeg ? 'bv*+ba/b' : 'b', ...(hasFfmpeg ? ['--merge-output-format', 'mp4'] : [])], label: 'Video', parts: hasFfmpeg ? 2 : 1 }
    if (!hasFfmpeg) return { args: ['-f', `b[height<=${h}]/b`], label: `${h}p`, parts: 1 }
    return {
      args: ['-f', `bv*[height<=${h}]+ba/b[height<=${h}]/bv*+ba/b`, '-S', `res:${h},vcodec:h264,acodec:aac`, '--merge-output-format', 'mp4'],
      label: `${h}p`, parts: 2,
    }
  }
  switch (choice.id) {
    case 'mp3-320': case 'mp3-192': case 'mp3-128':
      return { args: ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', `${choice.id.slice(4)}K`], label: `MP3 ${choice.id.slice(4)}k`, parts: 1 }
    case 'm4a':  return { args: ['-f', 'ba[ext=m4a]/ba/b', '-x', '--audio-format', 'm4a'], label: 'M4A', parts: 1 }
    case 'opus': return { args: ['-f', 'ba[acodec=opus]/ba/b', '-x', '--audio-format', 'opus'], label: 'Opus', parts: 1 }
    case 'orig-m4a':  return { args: ['-f', 'ba[ext=m4a]/ba'], label: 'M4A', parts: 1 }
    case 'orig-webm': return { args: ['-f', 'ba[ext=webm]/ba'], label: 'WebM audio', parts: 1 }
  }
  return { args: ['-f', 'ba/b'], label: 'Audio', parts: 1 }
}

// ── Process plumbing ─────────────────────────────────────────────────────────
function runCapture(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string; err: string }> {
  return new Promise(resolve => {
    const p = execFile(cmd, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as any).code === 'number' ? (error as any).code : 1) : 0
      resolve({ code, out: String(stdout || ''), err: String(stderr || '') + (error && !stderr ? String(error.message) : '') })
    })
    p.on('error', () => {})
  })
}

function killTree(p: ChildProcess) {
  if (!p.pid) return
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {})
  else { try { p.kill('SIGTERM') } catch (_) {} }
}

// ── IPC ──────────────────────────────────────────────────────────────────────
export function registerMediaDownloaderIpc(deps: { getTab: (tabId: number) => TabRef | null; getWindow: () => BrowserWindow | null }) {
  const jobs = new Map<string, { job: MediaJob; proc: ChildProcess | null }>()
  const producedFiles = new Set<string>()
  const probeCache = new Map<string, { at: number; result: MediaProbeResult }>()

  const emit = (job: MediaJob) => {
    const w = deps.getWindow()
    if (w && !w.isDestroyed()) w.webContents.send('media:job', job)
  }

  ipcMain.handle('media:probe', async (_e, { tabId, url, refresh }: { tabId: number; url?: string; refresh?: boolean }): Promise<MediaProbeResult> => {
    const tab = deps.getTab(tabId)
    const target = url || tab?.url
    if (!tab || !isHttp(target)) return { ok: false, error: 'Open a web page first.' }
    const status = await getMediaToolsStatus()
    if (!status.ytdlp.installed) return { ok: false, error: 'Install media tools to see the qualities this page offers.', needsTools: true }
    const key = `${tab.ghost ? 'g' : 'n'}|${target}`
    const cached = probeCache.get(key)
    if (!refresh && cached && Date.now() - cached.at < 10 * 60_000 && cached.result.ok) return cached.result

    const { args, cleanup } = await commonArgs(tab, target)
    try {
      const r = await runCapture(ytdlpCommand(), ['-J', '--no-progress', ...args, '--', target], 90_000)
      if (r.code !== 0 || !r.out.trim()) return { ok: false, error: friendlyYtdlpError(r.err) }
      let info: any
      try { info = JSON.parse(r.out) } catch { return { ok: false, error: 'yt-dlp returned data Dhurta could not read. Update yt-dlp and try again.' } }
      if (info?._type === 'playlist' && Array.isArray(info.entries) && info.entries[0]) info = info.entries[0]
      const hasFfmpeg = status.ffmpeg.installed
      const { video, audio } = buildOptions(info, hasFfmpeg)
      if (!video.length && !audio.length) return { ok: false, error: 'No downloadable video or audio was found on this page.' }
      const thumb = typeof info.thumbnail === 'string' && /^https:\/\//.test(info.thumbnail) ? info.thumbnail : null
      const result: MediaProbeResult = {
        ok: true, title: String(info.title || tab.title || 'Untitled'), thumbnail: thumb,
        duration: num(info.duration), uploader: info.uploader || info.channel || null,
        site: String(info.extractor_key || info.extractor || ''), hasFfmpeg, video, audio,
      }
      probeCache.set(key, { at: Date.now(), result })
      if (probeCache.size > 40) probeCache.delete(probeCache.keys().next().value as string)
      return result
    } finally { cleanup() }
  })

  ipcMain.handle('media:start', async (_e, { tabId, url, title, choice }: { tabId: number; url?: string; title?: string; choice: JobChoice }) => {
    const tab = deps.getTab(tabId)
    const target = choice?.kind === 'stream' ? choice.url : (url || tab?.url)
    if (!tab || !isHttp(target)) return { ok: false, error: 'Open a web page first.' }
    const status = await getMediaToolsStatus()
    if (!status.ytdlp.installed) return { ok: false, error: 'Install media tools first.' }
    const hasFfmpeg = status.ffmpeg.installed
    const { args: fmtArgs, label, parts } = choiceArgs(choice, hasFfmpeg)

    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const job: MediaJob = { id, title: title || tab.title || 'Download', label, state: 'starting', percent: null, speed: null, eta: null }
    jobs.set(id, { job, proc: null })
    emit(job)

    const { args: base, cleanup } = await commonArgs(tab, target)
    const outDir = app.getPath('downloads')
    const args = [
      ...base, ...fmtArgs,
      '--no-mtime', '--newline', '--progress', '--concurrent-fragments', '4',
      '--progress-template', 'download:DLP %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s',
      '--print', 'after_move:DLFILE %(filepath)s',
      '-o', path.join(outDir, '%(title).180B [%(id)s].%(ext)s'),
    ]
    if (choice.kind === 'stream' && isHttp(tab.url)) args.push('--referer', tab.url)
    args.push('--', target)

    let proc: ChildProcess
    try { proc = spawn(ytdlpCommand(), args, { windowsHide: true }) }
    catch (e) { cleanup(); job.state = 'error'; job.error = (e as Error).message; emit(job); return { ok: false, error: job.error } }
    jobs.get(id)!.proc = proc

    let part = 0, lastBytes = -1, stderr = '', lastEmit = 0, buf = ''
    const onLine = (line: string) => {
      if (line.startsWith('DLFILE ')) { job.file = line.slice(7).trim(); return }
      if (!line.startsWith('DLP ')) return
      const [status, done, total, estimate, speed, eta] = line.slice(4).trim().split(/\s+/)
      const d = Number(done), t = Number(total) || Number(estimate)
      if (isFinite(d) && d < lastBytes) part = Math.min(part + 1, parts - 1)  // next stream started
      if (isFinite(d)) lastBytes = d
      const pct = isFinite(d) && t > 0 ? Math.min(1, d / t) : null
      job.state = status === 'finished' && part >= parts - 1 ? 'processing' : 'downloading'
      job.percent = pct === null ? null : Math.round(((part + pct) / parts) * 1000) / 10
      job.speed = Number(speed) || null
      job.eta = Number(eta) || null
      const now = Date.now()
      if (now - lastEmit > 250 || status === 'finished') { lastEmit = now; emit(job) }
    }
    // Progress normally arrives on stdout, but yt-dlp routes "screen" output to
    // stderr in quiet mode (implied by --print) on some versions — read both.
    let errBuf = ''
    const drain = (chunk: string, prev: string): string => {
      let rest = prev + chunk, i: number
      while ((i = rest.search(/\r?\n/)) >= 0) { onLine(rest.slice(0, i).trim()); rest = rest.slice(rest[i] === '\r' ? i + 2 : i + 1) }
      return rest
    }
    proc.stdout?.on('data', (c: Buffer) => { buf = drain(c.toString(), buf) })
    proc.stderr?.on('data', (c: Buffer) => {
      const t = c.toString()
      stderr = (stderr + t).slice(-16_000)
      errBuf = drain(t, errBuf)
    })
    proc.on('error', e => { stderr += `\nERROR: ${e.message}` })
    proc.on('close', code => {
      cleanup()
      if (buf.trim()) onLine(buf.trim())
      const entry = jobs.get(id)
      if (!entry) return
      entry.proc = null
      if (job.state === 'cancelled') { emit(job); return }
      if (code === 0) {
        job.state = 'done'; job.percent = 100; job.speed = null; job.eta = null
        if (job.file) producedFiles.add(path.resolve(job.file))
      } else {
        job.state = 'error'; job.error = friendlyYtdlpError(stderr)
      }
      emit(job)
    })
    return { ok: true, id }
  })

  ipcMain.handle('media:cancel', (_e, id: string) => {
    const entry = jobs.get(id)
    if (!entry || !entry.proc) return false
    entry.job.state = 'cancelled'
    killTree(entry.proc)
    return true
  })

  ipcMain.handle('media:jobs', () => [...jobs.values()].map(j => j.job))

  ipcMain.handle('media:clearJobs', () => {
    for (const [id, j] of jobs) if (!j.proc) jobs.delete(id)
    return true
  })

  ipcMain.handle('media:showFile', (_e, file: string) => {
    // Only reveal files this session downloaded — never an arbitrary path.
    const p = typeof file === 'string' ? path.resolve(file) : ''
    if (!producedFiles.has(p) || !fs.existsSync(p)) return false
    shell.showItemInFolder(p)
    return true
  })

  ipcMain.handle('media:openDownloads', () => shell.openPath(app.getPath('downloads')))

  app.on('before-quit', () => { for (const j of jobs.values()) if (j.proc) killTree(j.proc) })
}
