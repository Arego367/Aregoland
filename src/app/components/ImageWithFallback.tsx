import React, { useState } from 'react'
import { useTranslation } from '@/i18n/react'

export function ImageWithFallback(props: React.ImgHTMLAttributes<HTMLImageElement>) {
  const { src, alt, style, className, ...rest } = props

  // The error belongs to the source that failed, not to the component: a new
  // `src` (a freshly picked group image, a reused avatar row) gets its own try
  // instead of staying on the placeholder (3201, audit P3-4).
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const didError = failedSrc !== null && failedSrc === (src ?? '')

  const handleError = () => {
    setFailedSrc(src ?? '')
  }

  return didError ? (
    <ImagePlaceholder className={className} style={style} originalUrl={src} />
  ) : (
    <img decoding="async" src={src} alt={alt} className={className} style={style} {...rest} onError={handleError} />
  )
}

/**
 * Der Platzhalter eines Bildes (0.1.26) — auch ohne Ladefehler nutzbar, etwa für
 * eine Kachel, deren Bytes auf diesem Gerät nicht liegen (0.1.69). `decorative`:
 * die Stelle sagt es mit einem eigenen Satz, der Platzhalter schweigt dann für
 * die Sprachausgabe.
 */
export function ImagePlaceholder({ className, style, originalUrl, decorative = false }: {
  className?: string
  style?: React.CSSProperties
  originalUrl?: string
  decorative?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div
      className={`inline-block bg-surface-2 text-fg-muted text-center align-middle ${className ?? ''}`}
      style={style}
      data-original-url={originalUrl}
      aria-hidden={decorative || undefined}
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
          {...(decorative ? {} : { role: 'img', 'aria-label': t('common.imageLoadFailed') })}
          className="w-full h-full max-w-[88px] max-h-[88px] opacity-50"
        >
          <rect x="16" y="16" width="56" height="56" rx="6" />
          <path d="m16 58 16-18 32 32" />
          <circle cx="53" cy="35" r="7" />
        </svg>
      </div>
    </div>
  )
}
