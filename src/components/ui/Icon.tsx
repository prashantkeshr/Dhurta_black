import React from 'react'

/**
 * Renders a Figma-exported SVG from /public/icons as a CSS mask, so the file is
 * used unaltered while its colour follows `currentColor` for hover/active states.
 */
export default function Icon({ src, size = 16, className = '' }: { src: string; size?: number; className?: string }) {
  const url = `url(./icons/${src}.svg)`
  return (
    <span
      aria-hidden
      className={`block shrink-0 bg-current ${className}`}
      style={{
        width: size, height: size,
        WebkitMaskImage: url, maskImage: url,
        WebkitMaskSize: `${size}px ${size}px`, maskSize: `${size}px ${size}px`,
        WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center', maskPosition: 'center',
      }}
    />
  )
}
