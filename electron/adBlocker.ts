import { ElectronBlocker, Request } from '@cliqz/adblocker-electron'
import type { CallbackResponse } from 'electron'
import path from 'path'
import fs from 'fs'
import { Worker } from 'worker_threads'
import { app } from 'electron'

// The filter engine only. net/requestPolicy.ts asks it about each request; it
// never registers its own webRequest listeners.
let engine: ElectronBlocker | null = null

// Session-lifetime counter of blocked ad/tracker requests — surfaced in the
// Omni dashboard as a concrete "here's what was actually stopped" stat.
let blockedCount = 0
export function getBlockedCount() { return blockedCount }

// Last 200 blocked requests, newest last — the Transparency panel's audit log.
export interface BlockedEvent { url: string; type: string; timestamp: number }
const blockedLog: BlockedEvent[] = []
export function getBlockedLog() { return blockedLog.slice() }

const REFRESH_MS = 4 * 24 * 60 * 60 * 1000
const cacheFile = () => path.join(app.getPath('userData'), 'adblock-engine.bin')

async function download(): Promise<ElectronBlocker> {
  const data = await new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'filterWorker.js'))
    const timeout = setTimeout(() => { reject(new Error('timed out')); worker.terminate() }, 120_000)
    worker.once('message', (m: { data?: Uint8Array; error?: string }) => {
      clearTimeout(timeout)
      m.data ? resolve(m.data) : reject(new Error(m.error))
      worker.terminate()
    })
    worker.once('error', e => { clearTimeout(timeout); reject(e) })
  })
  const fresh = ElectronBlocker.deserialize(data)
  const tmp = cacheFile() + '.tmp'
  await fs.promises.writeFile(tmp, data)
  await fs.promises.rename(tmp, cacheFile())
  return fresh
}

/** Load the filter lists: from disk when present, so blocking works at once and
 *  offline; refreshed in the background every few days. Never blocks startup. */
export async function loadAdBlocker(): Promise<void> {
  let age = Infinity
  try {
    age = Date.now() - (await fs.promises.stat(cacheFile())).mtimeMs
    engine = ElectronBlocker.deserialize(await fs.promises.readFile(cacheFile()))
  } catch (_) { engine = null }

  if (engine && age < REFRESH_MS) return
  const update = (retryMs: number) => {
    download().then(e => { engine = e }).catch(err => {
      console.error('[Dhurta] Filter lists not updated:', err?.message ?? err)
      setTimeout(() => update(Math.min(retryMs * 2, 60 * 60 * 1000)), retryMs).unref()
    })
  }
  if (engine) setTimeout(() => update(5 * 60 * 1000), 60_000).unref()
  else update(30_000)
}

export function matchAd(r: { id: number; url: string; type: string; page: string }): CallbackResponse {
  if (!engine) return {}
  const { match, redirect } = engine.match(Request.fromRawDetails({
    requestId: String(r.id), url: r.url, sourceUrl: r.page, type: (r.type || 'other') as never,
  }))
  if (!match && !redirect) return {}
  blockedCount++
  blockedLog.push({ url: r.url.slice(0, 500), type: r.type || 'other', timestamp: Date.now() })
  if (blockedLog.length > 200) blockedLog.shift()
  return redirect ? { redirectURL: redirect.dataUrl } : { cancel: true }
}
