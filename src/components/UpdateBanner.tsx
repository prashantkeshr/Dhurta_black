import React, { useEffect, useState } from 'react'
import { Banner, BannerButton, BannerProgress } from './ui/Banner'

const isElectron = typeof window !== 'undefined' && typeof (window as any).dhurta !== 'undefined'

interface UpdateInfo {
  version: string
  releaseNotes?: string | null
}

interface Props {
  onOpenUpdatePage: () => void
}

export default function UpdateBanner({ onOpenUpdatePage }: Props) {
  const [state, setState] = useState<'idle' | 'available' | 'downloading' | 'ready'>('idle')
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [percent, setPercent] = useState(0)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (!isElectron) return
    const api = (window as any).dhurta

    const onAvailable = (i: UpdateInfo) => {
      setInfo(i)
      setState('available')
      setDismissed(false)
    }
    const onProgress = (p: { percent: number }) => {
      setPercent(p.percent)
      setState('downloading')
    }
    const onDownloaded = (i: UpdateInfo) => {
      setInfo(i)
      setState('ready')
      setDismissed(false)
    }

    api.on('update:available',  onAvailable)
    api.on('update:progress',   onProgress)
    api.on('update:downloaded', onDownloaded)
    return () => {
      api.off('update:available',  onAvailable)
      api.off('update:progress',   onProgress)
      api.off('update:downloaded', onDownloaded)
    }
  }, [])

  if (dismissed || state === 'idle') return null

  const isReady = state === 'ready'

  return (
    <Banner
      tone="accent"
      icon={isReady ? '↻' : '⬇'}
      onClose={() => setDismissed(true)}
      actions={<>
        {isReady && (
          <BannerButton tone="accent" variant="solid" onClick={() => (window as any).dhurta.installUpdate?.()}>
            Restart &amp; update
          </BannerButton>
        )}
        <BannerButton tone="accent" onClick={onOpenUpdatePage}>Details</BannerButton>
      </>}
    >
      {isReady && (
        <><span className="font-medium">Dhurta {info?.version} is ready</span><span className="text-text-dim"> — restart to install the update</span></>
      )}
      {state === 'downloading' && (
        <span className="inline-flex items-center gap-2">
          <span className="font-medium">Downloading update…</span>
          <BannerProgress tone="accent" percent={percent} width={80} />
          <span className="font-mono text-[11px] text-text-dim">{Math.round(percent)}%</span>
        </span>
      )}
      {state === 'available' && (
        <><span className="font-medium">Dhurta {info?.version} available</span><span className="text-text-dim"> — downloading in the background…</span></>
      )}
    </Banner>
  )
}
