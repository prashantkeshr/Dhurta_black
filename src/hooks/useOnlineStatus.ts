import { useEffect, useState } from 'react'

/** Real connectivity (main-process probe every 10s), falling back to navigator.onLine. */
export function useOnlineStatus() {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    let active = true
    const check = async () => {
      if (!active) return
      try {
        const result = await (window as any).dhurta?.checkOnline?.()
        if (active) setOnline(result !== false)
      } catch {
        if (active) setOnline(navigator.onLine)
      }
    }
    check()
    const interval = setInterval(check, 10000)
    const goOnline = () => { check() }
    const goOffline = () => { setOnline(false) }
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      active = false
      clearInterval(interval)
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])
  return online
}
