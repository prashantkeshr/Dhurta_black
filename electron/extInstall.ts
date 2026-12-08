// Shared plumbing for installing browser extensions from packed archives
// (.crx from the Chrome Web Store or disk, .xpi from Firefox Add-ons, .zip).
//
// Why this exists: Chromium refuses to load a directory that contains any
// top-level entry starting with "_" other than _locales — and every Web Store
// CRX ships a _metadata/ folder. Archives are also often wrapped in a single
// sub-folder, and Windows-only PowerShell extraction broke on other platforms.
import fs from 'fs'
import path from 'path'
import https from 'https'
import { execFile } from 'child_process'
import { app } from 'electron'

const CHROME_VERSION = process.versions.chrome || '124.0.0.0'
const CHROME_MAJOR = parseInt(CHROME_VERSION, 10) || 124

/** Error type whose message is safe to show the user as-is. */
export class ExtInstallError extends Error {}

// ── Download ────────────────────────────────────────────────────────────────

/** HTTPS GET that follows up to `maxHops` redirects (relative ones too). */
export function httpsGetFollow(url: string, headers: Record<string, string> = {}, maxHops = 10): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    let hops = 0
    const go = (u: string) => {
      if (++hops > maxHops) { reject(new ExtInstallError('Download failed: too many redirects')); return }
      const req = https.get(u, { headers: { 'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`, Accept: '*/*', ...headers } }, res => {
        const code = res.statusCode ?? 0
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume()
          go(new URL(res.headers.location, u).toString())
          return
        }
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: code, body: Buffer.concat(chunks) }))
        res.on('error', reject)
      })
      req.setTimeout(60_000, () => req.destroy(new ExtInstallError('Download timed out')))
      req.on('error', reject)
    }
    go(url)
  })
}

/**
 * Fetch a Chrome Web Store extension as CRX bytes. prodversion is the engine's
 * real Chromium version, so Google serves the newest build that can run here
 * instead of one that needs a newer Chrome and then refuses to load.
 */
export async function downloadWebStoreCrx(extId: string): Promise<Buffer> {
  const url = `https://clients2.google.com/service/update2/crx?response=redirect&os=win&arch=x64&nacl_arch=x86-64&prod=chromecrx&prodchannel=stable&prodversion=${CHROME_VERSION}&acceptformat=crx2,crx3&x=id%3D${extId}%26uc`
  const { status, body } = await httpsGetFollow(url)
  if (status === 204 || (status === 200 && body.length === 0)) {
    throw new ExtInstallError(`The Web Store has no version of this extension that runs on Chromium ${CHROME_MAJOR}. It may need a newer browser engine, or it was removed from the store.`)
  }
  if (status === 404) throw new ExtInstallError('Extension not found on the Chrome Web Store.')
  if (status !== 200) throw new ExtInstallError(`Chrome Web Store download failed (HTTP ${status}).`)
  return body
}

// ── Archive handling ────────────────────────────────────────────────────────

/** Strip the CRX2/CRX3 header, returning the ZIP payload. Plain ZIP/XPI pass through. */
export function crxToZip(data: Buffer): Buffer {
  if (data.length >= 12 && data.slice(0, 4).toString('latin1') === 'Cr24') {
    const version = data.readUInt32LE(4)
    if (version === 3) return data.slice(12 + data.readUInt32LE(8))
    if (version === 2 && data.length >= 16) return data.slice(16 + data.readUInt32LE(8) + data.readUInt32LE(12))
    throw new ExtInstallError(`Unsupported CRX version ${version}.`)
  }
  // Some CRX files have junk before the ZIP; find the first local-file header.
  if (data.slice(0, 4).toString('latin1') !== 'PK\u0003\u0004') {
    const at = data.indexOf(Buffer.from('PK\u0003\u0004', 'latin1'))
    if (at > 0) return data.slice(at)
    throw new ExtInstallError('This file is not a valid extension package (.crx, .xpi or .zip).')
  }
  return data
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new Error((stderr && String(stderr).trim()) || err.message))
      else resolve()
    })
  })
}

/** Extract a ZIP using whatever the OS provides: bsdtar → unzip → PowerShell. */
async function unzipTo(zipPath: string, dest: string): Promise<void> {
  const attempts: Array<[string, string[]]> = []
  if (process.platform === 'win32') {
    // System32's bsdtar reads .zip; a GNU tar earlier on PATH (Git) can't.
    attempts.push([path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zipPath, '-C', dest]])
    attempts.push(['powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`]])
  } else {
    attempts.push(['unzip', ['-o', '-q', zipPath, '-d', dest]])
    attempts.push(['bsdtar', ['-xf', zipPath, '-C', dest]])
    attempts.push(['tar', ['-xf', zipPath, '-C', dest]])
  }
  let last = ''
  for (const [cmd, args] of attempts) {
    try { await run(cmd, args); return } catch (e) { last = (e as Error).message }
  }
  throw new ExtInstallError(`Could not unpack the extension archive${last ? `: ${last.slice(0, 200)}` : ''}.`)
}

/**
 * If an archive was wrapped in a single folder (common for GitHub/zip
 * downloads), hoist its contents so manifest.json sits at the root.
 */
function hoistManifestRoot(dir: string): void {
  if (fs.existsSync(path.join(dir, 'manifest.json'))) return
  const entries = fs.readdirSync(dir).filter(n => n !== '__MACOSX' && !n.startsWith('.'))
  if (entries.length === 1) {
    const inner = path.join(dir, entries[0])
    if (fs.statSync(inner).isDirectory() && fs.existsSync(path.join(inner, 'manifest.json'))) {
      for (const n of fs.readdirSync(inner)) fs.renameSync(path.join(inner, n), path.join(dir, n))
      fs.rmSync(inner, { recursive: true, force: true })
    }
  }
}

/**
 * Remove top-level entries Chromium reserves ("_" prefix except _locales) —
 * chiefly the Web Store's _metadata/ signature folder. Returns what was removed.
 */
export function stripReservedEntries(dir: string): string[] {
  const removed: string[] = []
  for (const n of fs.readdirSync(dir)) {
    if (n.startsWith('_') && n !== '_locales') {
      try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); removed.push(n) } catch (_) {}
    }
  }
  for (const junk of ['__MACOSX']) {
    const p = path.join(dir, junk)
    if (fs.existsSync(p)) { try { fs.rmSync(p, { recursive: true, force: true }) } catch (_) {} }
  }
  return removed
}

/**
 * Check manifest.json for problems Chromium would reject with a cryptic error,
 * and patch the ones we can fix (Firefox-only MV3 background scripts).
 */
export function validateAndPatchManifest(dir: string, polyfillFile?: string): any {
  const manifestPath = path.join(dir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) throw new ExtInstallError('No manifest.json found — this does not look like a browser extension.')
  let raw = fs.readFileSync(manifestPath, 'utf8')
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1)
  let manifest: any
  try { manifest = JSON.parse(raw) }
  catch (e) {
    // Some manifests carry // comments, which Chrome tolerates.
    try { manifest = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '')) }
    catch { throw new ExtInstallError(`manifest.json is not valid JSON: ${(e as Error).message}`) }
  }
  const mv = manifest.manifest_version
  if (mv !== 2 && mv !== 3) throw new ExtInstallError(`Unsupported manifest_version ${mv ?? '(missing)'}. Only MV2 and MV3 extensions can run.`)
  if (!manifest.name) throw new ExtInstallError('manifest.json has no "name".')
  if (!manifest.version) throw new ExtInstallError('manifest.json has no "version".')
  const minChrome = parseInt(String(manifest.minimum_chrome_version || '0'), 10)
  if (minChrome > CHROME_MAJOR) {
    throw new ExtInstallError(`This extension needs Chrome ${minChrome}+, but this browser runs Chromium ${CHROME_MAJOR}.`)
  }

  let changed = false
  // Firefox MV3 add-ons use background.scripts (an event page); Chromium MV3
  // only accepts a service worker. Wrap the scripts in a generated worker.
  if (mv === 3 && Array.isArray(manifest.background?.scripts) && !manifest.background.service_worker) {
    const scripts: string[] = manifest.background.scripts
    const pre = polyfillFile && !scripts.includes(polyfillFile) ? [polyfillFile] : []
    const sw = 'dhurta-background-sw.js'
    fs.writeFileSync(path.join(dir, sw),
      `// Generated by Dhurta: runs this add-on's background scripts as an MV3 service worker.\n` +
      `try { importScripts(${[...pre, ...scripts].map(s => JSON.stringify(s)).join(', ')}) } catch (e) { console.error('[Dhurta] background script failed', e) }\n`, 'utf8')
    manifest.background = { service_worker: sw }
    changed = true
  }
  if (changed) fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  return manifest
}

/**
 * Unpack an extension archive into `destDir` (replacing anything there),
 * normalise the layout and validate the manifest. Returns the parsed manifest.
 */
export async function unpackExtension(archive: Buffer, destDir: string, opts: { polyfillFile?: string } = {}): Promise<any> {
  const zip = crxToZip(archive)
  const tmpZip = path.join(app.getPath('temp'), `dhurta-ext-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.zip`)
  const staging = `${destDir}.partial-${Date.now()}`
  fs.writeFileSync(tmpZip, zip)
  try {
    fs.mkdirSync(staging, { recursive: true })
    await unzipTo(tmpZip, staging)
    hoistManifestRoot(staging)
    stripReservedEntries(staging)
    const manifest = validateAndPatchManifest(staging, opts.polyfillFile)
    // Swap in atomically so a failed update never leaves a half-written extension.
    fs.rmSync(destDir, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(destDir), { recursive: true })
    fs.renameSync(staging, destDir)
    return manifest
  } catch (e) {
    try { fs.rmSync(staging, { recursive: true, force: true }) } catch (_) {}
    throw e
  } finally {
    try { fs.unlinkSync(tmpZip) } catch (_) {}
  }
}

/** Turn Chromium's loadExtension errors into something a person can act on. */
export function friendlyLoadError(raw: string): string {
  const msg = raw.replace(/^Error:\s*/, '').trim()
  if (/reserved for use by the system/i.test(msg)) return 'The folder contains system-reserved files (e.g. _metadata). Delete folders starting with "_" (except _locales) and try again.'
  if (/Manifest file is missing or unreadable/i.test(msg)) return 'No readable manifest.json in that folder. Pick the folder that directly contains manifest.json.'
  if (/Could not load (background script|javascript|icon|options page)/i.test(msg)) return `A file the manifest points to is missing: ${msg}`
  if (/service_worker/i.test(msg)) return `Background service worker problem: ${msg}`
  return msg || 'The extension could not be loaded.'
}
