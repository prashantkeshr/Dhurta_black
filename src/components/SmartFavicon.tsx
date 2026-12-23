import React, { useState, useMemo, useEffect } from 'react'
import { bundledIcon } from '../constants/apps'

interface Props {
  url: string
  name: string
  /** The icon the site gave when it was visited, if known. */
  icon?: string
  size?: number
  className?: string
  letterClassName?: string
}

const TOOL_ICONS: Record<string, string> = {
  developer: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><polyline points="10,10 4,16 10,22" fill="none" stroke="#BEDE91" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><polyline points="22,10 28,16 22,22" fill="none" stroke="#BEDE91" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><line x1="18" y1="8" x2="14" y2="24" stroke="#BEDE91" stroke-width="2" stroke-linecap="round"/></svg>`,
  omni: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 4L6 9v7c0 5.5 4.2 10.5 10 12 5.8-1.5 10-6.5 10-12V9L16 4z" fill="none" stroke="#BEDE91" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="15" r="3" fill="#BEDE91"/></svg>`,
}

export default function SmartFavicon({ url, name, icon, size = 20, className = '', letterClassName = '' }: Props) {
  const [srcIdx, setSrcIdx] = useState(0)
  useEffect(() => { setSrcIdx(0) }, [url])

  const toolIcon = useMemo(() => {
    if (!url.startsWith('dhurta-tool://')) return bundledIcon(url) ?? null
    const id = url.replace('dhurta-tool://', '')
    const svg = TOOL_ICONS[id]
    if (!svg) return null
    return `data:image/svg+xml;base64,${btoa(svg)}`
  }, [url])

  const domain = useMemo(() => {
    if (url.startsWith('dhurta-tool://')) return ''
    try { return new URL(url.startsWith('http') ? url : 'https://' + url).hostname }
    catch { return '' }
  }, [url])

  // Icons come from the site itself, never from a lookup service that would
  // learn which sites you use. Large tiles want the site's own icon when it is sharp
  // enough (it is usually see-through), then the touch icon, then whatever there is.
  const sources = useMemo(() => {
    if (!domain) return []
    const own = icon && /^(https:|data:image\/)/.test(icon) ? [icon] : []
    const ico = `https://${domain}/favicon.ico`
    const small = [...own, ico].map(src => ({ src, min: 8 }))
    if (size < 28) return small
    return [...own.map(src => ({ src, min: 40 })), { src: `https://${domain}/apple-touch-icon.png`, min: 40 }, ...small]
  }, [domain, size, icon])

  const letter = (name || domain || '?')[0]?.toUpperCase() ?? '?'

  if (toolIcon) {
    return (
      <img src={toolIcon} alt="" width={size} height={size}
        className={className || 'object-contain'} style={{ flexShrink: 0 }} />
    )
  }

  if (!domain || srcIdx >= sources.length) {
    return (
      <div
        className={letterClassName || 'flex items-center justify-center text-[10px] font-mono text-saffron border border-saffron/40'}
        style={{ width: size, height: size, flexShrink: 0 }}
      >
        {letter}
      </div>
    )
  }

  return (
    <img
      key={srcIdx}          // key change forces re-mount on src change
      src={sources[srcIdx].src}
      alt=""
      width={size}
      height={size}
      className={className || 'object-contain'}
      style={{ flexShrink: 0 }}
      onError={() => setSrcIdx(i => i + 1)}
      onLoad={e => {
        const { src, min } = sources[srcIdx]
        if (e.currentTarget.naturalWidth < min && !/\.svg|^data:image\/svg/i.test(src)) setSrcIdx(i => i + 1)
      }}
    />
  )
}
