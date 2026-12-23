// Media download helpers (yt-dlp + ffmpeg): locate them, and install them into
// userData on explicit user approval. Binaries come only from the yt-dlp
// project's GitHub releases and are checked against its published SHA-256 lists.
import { app, net, dialog, BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { execFile } from 'child_process'
import { baseDir } from './profiles'

const YTDLP_RELEASE  = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/'
const FFMPEG_RELEASE = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/'
const EXE = process.platform === 'win32' ? '.exe' : ''

export interface ToolStatus {
  installed: boolean
  source: 'bundled' | 'system' | null
  version: string | null
}
export interface MediaToolsStatus {
  ytdlp: ToolStatus
  ffmpeg: ToolStatus
  canInstallYtdlp: boolean
  canInstallFfmpeg: boolean
  installing: boolean
  installDir: string
}
export interface InstallProgress {
  stage: 'checking' | 'yt-dlp' | 'ffmpeg' | 'extracting' | 'done' | 'error' | 'cancelled'
  received?: number
  total?: number
  message?: string
}

const toolsDir    = () => path.join(baseDir(), 'media-tools') // shared by all profiles
const ytdlpLocal  = () => path.join(toolsDir(), `yt-dlp${EXE}`)
const ffmpegDir   = () => path.join(toolsDir(), 'ffmpeg')
const ffmpegLocal = () => path.join(ffmpegDir(), `ffmpeg${EXE}`)

function assets(): { ytdlp: string | null; ffmpeg: string | null } {
  const arm = process.arch === 'arm64'
  switch (process.platform) {
    case 'win32':  return { ytdlp: arm ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe',
                            ffmpeg: arm ? 'ffmpeg-master-latest-winarm64-gpl.zip' : 'ffmpeg-master-latest-win64-gpl.zip' }
    case 'linux':  return { ytdlp: arm ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux',
                            ffmpeg: arm ? 'ffmpeg-master-latest-linuxarm64-gpl.tar.xz' : 'ffmpeg-master-latest-linux64-gpl.tar.xz' }
    case 'darwin': return { ytdlp: 'yt-dlp_macos', ffmpeg: null }
    default:       return { ytdlp: null, ffmpeg: null }
  }
}

function runVersion(bin: string, args: string[]): Promise<string | null> {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: 15_000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null)
      resolve(String(stdout).split(/\r?\n/)[0].trim() || null)
    })
  })
}

async function probe(localPath: string, systemName: string, args: string[], parse: (s: string) => string): Promise<ToolStatus> {
  if (fs.existsSync(localPath)) {
    const v = await runVersion(localPath, args)
    if (v) return { installed: true, source: 'bundled', version: parse(v) }
  }
  const v = await runVersion(systemName, args)
  if (v) return { installed: true, source: 'system', version: parse(v) }
  return { installed: false, source: null, version: null }
}

let installing = false

export async function getMediaToolsStatus(): Promise<MediaToolsStatus> {
  const a = assets()
  const [ytdlp, ffmpeg] = await Promise.all([
    probe(ytdlpLocal(), `yt-dlp${EXE}`, ['--version'], s => s),
    probe(ffmpegLocal(), `ffmpeg${EXE}`, ['-version'], s => s.replace(/^ffmpeg version\s+/i, '').split(' ')[0]),
  ])
  return { ytdlp, ffmpeg, canInstallYtdlp: !!a.ytdlp, canInstallFfmpeg: !!a.ffmpeg, installing, installDir: toolsDir() }
}

/** Binary to spawn for yt-dlp — the bundled copy when present, else whatever is on PATH. */
export function ytdlpCommand(): string {
  return fs.existsSync(ytdlpLocal()) ? ytdlpLocal() : `yt-dlp${EXE}`
}

/** Directory to pass as --ffmpeg-location, or null to let yt-dlp search PATH. */
export function ffmpegLocation(): string | null {
  return fs.existsSync(ffmpegLocal()) ? ffmpegDir() : null
}

async function headSize(url: string): Promise<number> {
  try {
    const r = await net.fetch(url, { method: 'HEAD' })
    return Number(r.headers.get('content-length')) || 0
  } catch { return 0 }
}

async function fetchChecksums(url: string): Promise<Map<string, string>> {
  const r = await net.fetch(url)
  if (!r.ok) throw new Error(`Could not fetch checksum list (HTTP ${r.status})`)
  const map = new Map<string, string>()
  for (const line of (await r.text()).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
    if (m) map.set(m[2].trim(), m[1].toLowerCase())
  }
  return map
}

async function downloadVerified(
  url: string, dest: string, expected: string,
  onBytes: (received: number, total: number) => void,
): Promise<void> {
  const r = await net.fetch(url)
  if (!r.ok || !r.body) throw new Error(`Download failed (HTTP ${r.status})`)
  const total = Number(r.headers.get('content-length')) || 0
  const hash = crypto.createHash('sha256')
  const out = fs.createWriteStream(dest)
  const reader = r.body.getReader()
  let received = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      hash.update(value)
      received += value.length
      if (!out.write(value)) await new Promise<void>(res => out.once('drain', () => res()))
      onBytes(received, total)
    }
  } finally {
    await new Promise<void>(res => out.end(() => res()))
  }
  const actual = hash.digest('hex')
  if (actual !== expected) {
    fs.rmSync(dest, { force: true })
    throw new Error(`Checksum mismatch for ${path.basename(url)} — file discarded`)
  }
}

function extractArchive(archive: string, into: string): Promise<void> {
  // Windows 10+ ships bsdtar, which reads .zip; Linux tar handles .tar.xz.
  const args = archive.endsWith('.zip') ? ['-xf', archive, '-C', into] : ['-xJf', archive, '-C', into]
  // Pin System32's bsdtar: a GNU tar earlier on PATH (e.g. from Git) can't read .zip.
  const tar = process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar'
  return new Promise((resolve, reject) => {
    execFile(tar, args, { windowsHide: true, timeout: 10 * 60_000 }, err => err ? reject(new Error(`Could not extract ffmpeg: ${err.message}`)) : resolve())
  })
}

function findFile(dir: string, name: string): string | null {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { const f = findFile(p, name); if (f) return f }
    else if (e.name === name) return p
  }
  return null
}

const mb = (n: number) => n ? `${(n / 1_048_576).toFixed(n < 10_485_760 ? 1 : 0)} MB` : 'size unknown'

/**
 * Ask the user, then download whichever tools are missing (or yt-dlp again when
 * `updateYtdlp` is set, since sites change faster than yt-dlp releases).
 */
export async function installMediaTools(
  win: BrowserWindow | null,
  opts: { updateYtdlp?: boolean },
  report: (p: InstallProgress) => void,
): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  if (installing) return { ok: false, error: 'An install is already running' }
  installing = true
  let lastSend = 0
  const progress = (p: InstallProgress, force = false) => {
    const now = Date.now()
    if (force || now - lastSend > 100) { lastSend = now; report(p) }
  }
  const tmpFiles: string[] = []

  try {
    progress({ stage: 'checking', message: 'Checking what is needed…' }, true)
    const a = assets()
    const status = await getMediaToolsStatus()
    const wantYtdlp  = !!a.ytdlp  && (opts.updateYtdlp || !status.ytdlp.installed)
    const wantFfmpeg = !!a.ffmpeg && !status.ffmpeg.installed
    if (!wantYtdlp && !wantFfmpeg) {
      progress({ stage: 'done', message: 'Media tools are already installed' }, true)
      return { ok: true }
    }

    const [ySize, fSize] = await Promise.all([
      wantYtdlp  ? headSize(YTDLP_RELEASE + a.ytdlp)   : Promise.resolve(0),
      wantFfmpeg ? headSize(FFMPEG_RELEASE + a.ffmpeg) : Promise.resolve(0),
    ])
    const lines: string[] = []
    if (wantYtdlp)  lines.push(`• yt-dlp (${mb(ySize)}) — downloads video and audio from sites\n   from github.com/yt-dlp/yt-dlp · Unlicense`)
    if (wantFfmpeg) lines.push(`• ffmpeg (${mb(fSize)} download) — merges video + audio and converts to MP3\n   from github.com/yt-dlp/FFmpeg-Builds · GPL`)
    if (!a.ffmpeg && !status.ffmpeg.installed) lines.push('• ffmpeg is not available as a download on this platform — install it with your package manager (e.g. brew install ffmpeg) for merged video and MP3.')

    const boxOpts: Electron.MessageBoxOptions = {
      type: 'question',
      title: 'Install media download tools',
      message: opts.updateYtdlp && status.ytdlp.installed ? 'Update yt-dlp to the latest release?' : 'Install media download tools?',
      detail: [
        ...lines,
        '',
        `Saved to: ${toolsDir()}`,
        'Each file is checked against the SHA-256 list published by the yt-dlp project before it is used. Nothing is added to your system PATH and no admin rights are needed.',
      ].join('\n'),
      buttons: ['Install', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }
    const choice = win ? await dialog.showMessageBox(win, boxOpts) : await dialog.showMessageBox(boxOpts)
    if (choice.response !== 0) {
      progress({ stage: 'cancelled' }, true)
      return { ok: false, cancelled: true }
    }

    fs.mkdirSync(toolsDir(), { recursive: true })

    if (wantYtdlp && a.ytdlp) {
      const sums = await fetchChecksums(YTDLP_RELEASE + 'SHA2-256SUMS')
      const expected = sums.get(a.ytdlp)
      if (!expected) throw new Error(`No published checksum for ${a.ytdlp}`)
      const tmp = ytdlpLocal() + '.download'
      tmpFiles.push(tmp)
      await downloadVerified(YTDLP_RELEASE + a.ytdlp, tmp, expected,
        (received, total) => progress({ stage: 'yt-dlp', received, total }))
      fs.renameSync(tmp, ytdlpLocal())
      if (process.platform !== 'win32') fs.chmodSync(ytdlpLocal(), 0o755)
    }

    if (wantFfmpeg && a.ffmpeg) {
      const sums = await fetchChecksums(FFMPEG_RELEASE + 'checksums.sha256')
      const expected = sums.get(a.ffmpeg)
      if (!expected) throw new Error(`No published checksum for ${a.ffmpeg}`)
      const archive = path.join(toolsDir(), a.ffmpeg + '.download')
      const extractDir = path.join(toolsDir(), 'ffmpeg-extract')
      tmpFiles.push(archive, extractDir)
      await downloadVerified(FFMPEG_RELEASE + a.ffmpeg, archive, expected,
        (received, total) => progress({ stage: 'ffmpeg', received, total }))

      progress({ stage: 'extracting', message: 'Unpacking ffmpeg…' }, true)
      fs.rmSync(extractDir, { recursive: true, force: true })
      fs.mkdirSync(extractDir, { recursive: true })
      await extractArchive(archive, extractDir)
      fs.mkdirSync(ffmpegDir(), { recursive: true })
      for (const name of [`ffmpeg${EXE}`, `ffprobe${EXE}`]) {
        const found = findFile(extractDir, name)
        if (!found) throw new Error(`${name} missing from the ffmpeg archive`)
        const dest = path.join(ffmpegDir(), name)
        fs.copyFileSync(found, dest)
        if (process.platform !== 'win32') fs.chmodSync(dest, 0o755)
      }
    }

    progress({ stage: 'done', message: 'Media tools installed' }, true)
    return { ok: true }
  } catch (e: any) {
    const message = String(e?.message || e)
    progress({ stage: 'error', message }, true)
    return { ok: false, error: message }
  } finally {
    for (const f of tmpFiles) { try { fs.rmSync(f, { recursive: true, force: true }) } catch (_) {} }
    installing = false
  }
}
