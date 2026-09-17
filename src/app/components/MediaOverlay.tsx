/**
 * Aufschrift auf Medien (0 App Module.md 0.1.27).
 *
 * Für Text und Knöpfe, die auf INHALT liegen statt auf einer Theme-Fläche:
 * Haus-Banner (Nutzer-Farbe oder eigenes Bild), Videobild im Anruf, Kamera-
 * Vorschau. Die Farb-Rollen (0.1.2) greifen dort nicht — sie klemmen gegen den
 * Theme-Grund, und der ist hier nicht der Grund. Eine Rolle wäre sogar falsch:
 * `text-fg` würde im Hell-Modus dunkel und säße auf einem dunkelvioletten Banner.
 *
 * Grundsatz: die Lesbarkeit trägt die eigene FLÄCHE, nicht die Schriftfarbe.
 * Alles hier ist theme-unabhängig — der Inhalt kennt unser Theme nicht.
 *
 * Aufschrift auf Medien ist immer WEISS; die Bedeutung trägt Symbol und Text,
 * nie die Farbe. Über unvorhersehbarem Grund kann Farbe ihre Aussage nicht
 * sicher tragen — auf der Fläche über hellem Videobild reissen genau die
 * Signalfarben (gelb 3,66:1 · grün 4,11:1 · rot 1,99:1). Dieselbe Regel wie bei
 * der Icon-Palette: Farbe ist nie das einzige Merkmal.
 *
 * Die 60 % kommen aus der Norm, nicht aus Geschmack: der ungünstigste Inhalt ist
 * ein WEISSES Foto (über Schwarz trägt jeder Wert). Weisse Schrift auf schwarzer
 * Fläche über weissem Grund — 40 %: 2,85:1 · 50 %: 3,98:1 · 55 %: 4,76:1 ·
 * 60 %: 5,74:1. Also der erste runde Wert mit Marge über WCAG-AA.
 */
import type { ReactNode } from 'react'

/** Fläche + Schrift für eine Aufschrift auf Inhalt. Trägt über jedem Grund. */
export const MEDIA_SURFACE = 'bg-black/60 text-white' /* rollen-umbau: nicht anfassen — theme-unabhängig, das ist der Kern des Bausteins */

/** Zusatz für anklickbare Aufschriften; bleibt beim Überfahren über der Norm. */
export const MEDIA_SURFACE_HOVER = 'hover:bg-black/75'

/**
 * Der EINGESCHALTETE Gegenpol zu MEDIA_SURFACE (0.1.27).
 *
 * Die weiche Akzent-Tönung, mit der ein Werkzeug-Knopf sonst „an" zeigt (0.1.7),
 * lebt davon, dass unter ihr die Theme-Fläche liegt — über einem Videobild ist
 * sie praktisch unsichtbar. Auf Medien wird „an" darum UMGEKEHRT: deckend weisse
 * Fläche, dunkles Symbol. Kein Akzent-Blau — Blau ist app-weit die EINE
 * Haupt-Aktion (in der Anruf-Leiste das Auflegen, nicht das Teilen).
 *
 * Deckend, damit das dunkle Symbol 21:1 hat, egal was darunter liegt. Der Rand
 * in derselben 60-%-Schwarz-Fläche: über einem WEISSEN Foto bliebe sonst zwar
 * das Symbol lesbar, die Knopf-Form aber verschwände — der Nutzer muss sehen,
 * wo er tippen kann. Beim Fokus färbt der Fokus-Ring genau diesen Rand um.
 */
export const MEDIA_SURFACE_ON = 'bg-white text-black ring-2 ring-black/60'

/** Zusatz für den eingeschalteten Zustand; bleibt deckend, nur leicht gedämpft. */
export const MEDIA_SURFACE_ON_HOVER = 'hover:bg-white/85'

interface MediaScrimProps {
  /** An welcher Kante der Verlauf ansetzt. */
  side?: 'top' | 'bottom'
  className?: string
}

/**
 * Verlauf an einer Bild-Kante: 60 % an der Kante, nach transparent auslaufend.
 * NUR für Text, der direkt an dieser Kante sitzt — weiter innen ist der Verlauf
 * zu schwach für die Norm, dort gehört der Text auf MEDIA_SURFACE.
 * Rein dekorativ, liegt unter dem Text (`pointer-events-none`).
 */
export function MediaScrim({ side = 'bottom', className }: MediaScrimProps) {
  const dir = side === 'bottom' ? 'bg-gradient-to-t' : 'bg-gradient-to-b'
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 ${dir} from-black/60 to-transparent ${className ?? ''}`}
    />
  )
}

interface MediaLabelProps {
  children: ReactNode
  className?: string
}

/** Fertige Aufschrift-Pille für Text auf Inhalt (Status, Bildunterschrift). */
export function MediaLabel({ children, className }: MediaLabelProps) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 backdrop-blur-sm ${MEDIA_SURFACE} ${className ?? ''}`}>
      {children}
    </span>
  )
}
