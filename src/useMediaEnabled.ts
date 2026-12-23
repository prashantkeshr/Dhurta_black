import { useCallback, useEffect, useState } from 'react'

const api = () => (window as any).dhurta

/** The Media Downloader switch. The main process owns it; null until it has answered. */
export function useMediaEnabled(): [boolean | null, (on: boolean) => Promise<void>] {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    if (!api()) { setOn(false); return }
    const onChange = (v: boolean) => setOn(v)
    api().on('media:enabledChanged', onChange)
    api().mediaGetEnabled().then(setOn).catch(() => setOn(false))
    return () => api().off('media:enabledChanged', onChange)
  }, [])
  const set = useCallback(async (v: boolean) => { setOn(await api().mediaSetEnabled(v)) }, [])
  return [on, set]
}
