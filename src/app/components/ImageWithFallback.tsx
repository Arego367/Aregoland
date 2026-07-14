import React, { useState } from 'react'

export function ImageWithFallback(props: React.ImgHTMLAttributes<HTMLImageElement>) {
  const [didError, setDidError] = useState(false)

  const handleError = () => {
    setDidError(true)
  }

  const { src, alt, style, className, ...rest } = props

  return didError ? (
    <div
      className={`inline-block bg-surface-2 text-fg-muted text-center align-middle ${className ?? ''}`}
      style={style}
      data-original-url={src}
    >
      <div className="flex items-center justify-center w-full h-full">
        {/* Platzhalter-Glyph: stroke=currentColor, damit er die Text-Rolle des
            Wrappers erbt und in beiden Themes sichtbar bleibt. Als data-URI
            konnte er das nicht (fest schwarz → auf dunklem Grund unsichtbar). */}
        <svg
          viewBox="0 0 88 88"
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="3.7"
          role="img"
          aria-label="Bild konnte nicht geladen werden"
          className="w-full h-full max-w-[88px] max-h-[88px] opacity-50"
        >
          <rect x="16" y="16" width="56" height="56" rx="6" />
          <path d="m16 58 16-18 32 32" />
          <circle cx="53" cy="35" r="7" />
        </svg>
      </div>
    </div>
  ) : (
    <img src={src} alt={alt} className={className} style={style} {...rest} onError={handleError} />
  )
}
