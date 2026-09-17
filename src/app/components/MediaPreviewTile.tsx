import { Loader2, Download, Play } from "lucide-react";
import { MEDIA_SURFACE } from "./MediaOverlay";

/**
 * MediaPreviewTile (0 App Module.md 0.1.30) — der EINE Baustein für den
 * „Behalten je Gerät"-Zustand eines Mediums (Aufgabe 851, Stufe 2). Zeigt das
 * echte, verkleinerte „Spiegelbild" des Bildes — leicht gedimmt, solange nur die
 * Vorschau da ist — mit einer kleinen „Original laden"-Aufschrift darauf. Ist
 * das Volloriginal geladen, zeigt die Kachel es klar und ohne Aufschrift.
 *
 * Bewusst KEIN leerer Platzhalter mit Symbol (Aras): die Vorschau ist das Bild
 * selbst, nur klein. Die Aufschrift liegt auf `MEDIA_SURFACE` (0.1.27) — trägt
 * über jedem Bildinhalt, theme-unabhängig, weiß.
 *
 * REIN darstellend (kein eigener Knopf): der Aufrufer umschließt die Kachel mit
 * seinem eigenen anklickbaren Element (Galerie-Tile, Chat-Blase) und löst dort
 * „Original laden" aus — so gibt es keine verschachtelten Knöpfe (EAA). Die
 * „Original laden"-Aufschrift ist ein sichtbarer Hinweis (`aria-hidden`); die
 * Aktion trägt das umschließende Element im `aria-label`. Passt so auf Wolke,
 * Nest, Chat und Tagebuch gleich.
 *
 * ZWEI Anpass-Formen über `mediaClassName`: die Galerie-Kachel füllt ein festes
 * Quadrat (Default `w-full h-full object-cover`), die Chat-/Tagebuch-Blase sitzt
 * inline und behält das Seitenverhältnis (`max-h-64 max-w-full object-contain`).
 * Beide sind DERSELBE Baustein — nur die Medien-Klasse unterscheidet, damit ein
 * hochkant-Foto in der Blase nicht wie in der Galerie beschnitten wird.
 */
interface MediaPreviewTileProps {
  /** Kleines Spiegelbild (DataURL/Object-URL); gedimmt, solange das Original fehlt. */
  previewUrl: string | null;
  /** Volloriginal (Object-URL), falls es vorliegt — hat Vorrang vor der Vorschau. */
  fullUrl?: string | null;
  /** Das Original wird gerade geladen. */
  loading?: boolean;
  /** Screenreader-Name des Bildes (Pflicht, EAA). */
  alt: string;
  /** Video statt Bild → Play-Abzeichen auf der Vorschau. */
  isVideo?: boolean;
  /** Sichtbarer Hinweis-Text im Vorschau-Zustand, z.B. „Original laden". */
  loadLabel: string;
  /** Container-Overrides (z.B. `aspect-square`, Rundung). */
  className?: string;
  /**
   * Klasse des Medien-Elements (Bild/Video) selbst. Default füllt ein festes
   * Quadrat (`w-full h-full object-cover`, Galerie). Für inline sitzende Blasen
   * `max-h-64 max-w-full object-contain` o.Ä. übergeben — dann sizt der Container
   * auf das Bild statt umgekehrt.
   */
  mediaClassName?: string;
}

export default function MediaPreviewTile({
  previewUrl,
  fullUrl,
  loading = false,
  alt,
  isVideo = false,
  loadLabel,
  className,
  mediaClassName = "w-full h-full object-cover",
}: MediaPreviewTileProps) {
  const hasFull = !!fullUrl;
  const showsPreviewOnly = !hasFull && !!previewUrl;

  return (
    <div className={`relative overflow-hidden bg-surface-2 ${className ?? ""}`}>
      {hasFull ? (
        isVideo ? (
          // Stummes, nicht-interaktives Standbild — die Wiedergabe macht der
          // Aufrufer in seinem Betrachter (Lightbox), nie ein Knopf-in-Knopf.
          <video
            src={fullUrl!}
            muted
            playsInline
            preload="metadata"
            className={`${mediaClassName} pointer-events-none`}
          />
        ) : (
          <img src={fullUrl!} alt={alt} className={mediaClassName} />
        )
      ) : previewUrl ? (
        // Echtes Spiegelbild, leicht gedimmt — signalisiert „nur Vorschau".
        <img src={previewUrl} alt={alt} className={`${mediaClassName} brightness-90`} />
      ) : (
        // Selten: weder Vorschau noch Original da → ruhiges Skelett (kein Symbol).
        <div className="w-full h-full min-h-24 motion-safe:animate-pulse" aria-hidden="true" />
      )}

      {/* „Original laden"-Aufschrift nur im Vorschau-Zustand (sichtbarer Hinweis). */}
      {showsPreviewOnly && (
        <span
          className={`absolute bottom-2 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 backdrop-blur-sm ${MEDIA_SURFACE}`}
          aria-hidden="true"
        >
          {loading ? (
            <Loader2 size={14} className="motion-safe:animate-spin" />
          ) : (
            <Download size={14} />
          )}
          <span className="text-[11px] font-medium">{loadLabel}</span>
        </span>
      )}

      {/* Video-Abzeichen — auf Vorschau und Standbild, macht „Video" sichtbar. */}
      {isVideo && (
        <span
          className={`absolute top-2 start-2 inline-flex items-center justify-center w-8 h-8 rounded-full backdrop-blur-sm ${MEDIA_SURFACE}`}
          aria-hidden="true"
        >
          <Play size={14} />
        </span>
      )}
    </div>
  );
}
