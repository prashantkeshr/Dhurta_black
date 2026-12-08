import { useEffect, useRef, useState } from 'react'
import type { RequestEntry } from '../types'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

type Batch = { tabId: number; entries: RequestEntry[] }[]

/**
 * Live request log for one tab. The main process sends batched upserts on
 * 'interceptor:batch' — a request first appears when it's sent, then updates
 * in place with status, timing and size when it completes or fails.
 */
export function useTabRequests(tabId: number | undefined, opts: { paused?: boolean; cap?: number } = {}) {
  const { paused = false, cap = 1000 } = opts
  const [requests, setRequests] = useState<RequestEntry[]>([])
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    setRequests([])
    if (!isElectron || !tabId || tabId <= 0) return
    let alive = true
    window.dhurta.getRequests(tabId).then(list => { if (alive) setRequests(list.map(r => ({ ...r }))) }).catch(() => {})
    const onBatch = (batch: Batch) => {
      const group = batch.find(g => g.tabId === tabId)
      if (!group || !group.entries.length) return
      setRequests(prev => {
        let next: RequestEntry[] | null = null
        const index = new Map<string, number>()
        prev.forEach((r, i) => index.set(r.id, i))
        for (const e of group.entries) {
          const i = index.get(e.id)
          if (i !== undefined) {
            if (!next) next = prev.slice()
            next[i] = { ...e }
          } else if (!pausedRef.current) {
            // While paused, finish requests already listed but don't add new ones.
            if (!next) next = prev.slice()
            index.set(e.id, next.length)
            next.push({ ...e })
          }
        }
        if (!next) return prev
        return next.length > cap ? next.slice(-cap) : next
      })
    }
    window.dhurta.on('interceptor:batch', onBatch as never)
    return () => { alive = false; window.dhurta.off('interceptor:batch', onBatch as never) }
  }, [tabId, cap])

  return [requests, setRequests] as const
}

/** Just the number of requests a tab has made (status bar). */
export function useTabRequestCount(tabId: number | undefined) {
  const [count, setCount] = useState(0)
  const seen = useRef(new Set<string>())
  useEffect(() => {
    setCount(0)
    seen.current = new Set()
    if (!isElectron || !tabId || tabId <= 0) return
    let alive = true
    window.dhurta.getRequests(tabId).then(list => {
      if (!alive) return
      for (const r of list) seen.current.add(r.id)
      setCount(seen.current.size)
    }).catch(() => {})
    const onBatch = (batch: Batch) => {
      const group = batch.find(g => g.tabId === tabId)
      if (!group) return
      let added = 0
      for (const e of group.entries) if (!seen.current.has(e.id)) { seen.current.add(e.id); added++ }
      if (seen.current.size > 5000) seen.current = new Set([...seen.current].slice(-500))
      if (added) setCount(c => Math.min(500, c + added))
    }
    window.dhurta.on('interceptor:batch', onBatch as never)
    return () => { alive = false; window.dhurta.off('interceptor:batch', onBatch as never) }
  }, [tabId])
  return count
}
