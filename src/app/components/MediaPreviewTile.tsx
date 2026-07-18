import { Loader2, Download, Play } from "lucide-react";
import { MEDIA_SURFACE, MEDIA_SURFACE_HOVER } from "./MediaOverlay";

/**
 * MediaPreviewTile (0 App Modul.md 0.1.30) — der EINE Baustein für den
 * „Behalten je Gerät"-Zustand eines Mediums (Aufgabe 851, Stufe 2). Zeigt das
 * echte, verkleinerte „Spiegelbild" des Bildes — leicht gedimmt, solange nur die
 * Vorschau da ist — mit einer kleinen „Original laden"-Aufschrift darauf. Ist
 * das Volloriginal geladen, zeigt die Kachel es klar und ohne Aufschrift.
 *
 * Bewusst KEIN leerer Platzhalter mit Symbol (Aras): die Vorschau ist das Bild
 * selbst, nur klein. Aufschrift liegt auf `MEDIA_SURFACE` (0.1.27) — trägt über
 * jedem Bildinhalt, theme-unabhängig, weiß.
 *
 * Reiner Anzeige-Baustein: Vorschau/Original bekommt er als URLs herein, das
 * Laden (Rückholweg) macht der Aufrufer über `onLoadOriginal`. So passt er auf
 * Wolke, Nest, Chat und Tagebuch gleich.
 */
interface MediaPreviewTileProps {
  /** Kleines Spiegelbild (DataURL/Object-URL); gedimmt, solange das Original fehlt. */
  previewUrl: string | null;
  /** Volloriginal (Object-URL), falls es vorliegt — hat Vorrang vor der Vorschau. */
  fullUrl?: string | null;
  /** Das Original wird gerade von einem Behalten-Gerät geholt. */
  loading?: boolean;
  /** „Original laden" wurde angetippt. Fehlt der Handler, wird kein Knopf gezeigt. */
  onLoadOriginal?: () => void;
  /** Screenreader-Name des Bildes (Pflicht, EAA). */
  alt: string;
  /** Video statt Bild → Play-Abzeichen auf der Vorschau. */
  isVideo?: boolean;
  /** Sichtbarer + Screenreader-Text des Lade-Knopfs, z.B. „Original laden". */
  loadLabel: string;
  /** Container-Overrides (z.B. `aspect-square`, Rundung). */
  className?: string;
}

export default function MediaPreviewTile({
  previewUrl,
  fullUrl,
  loading = false,
  onLoadOriginal,
  alt,
  isVideo = false,
  loadLabel,
  className,
}: MediaPreviewTileProps) {
  const hasFull = !!fullUrl;
  const showsPreviewOnly = !hasFull && !!previewUrl;

  return (
    <div className={`relative overflow-hidden bg-surface-2 ${className ?? ""}`}>
      {hasFull ? (
        isVideo ? (
          <video src={fullUrl!} className="w-full h-full object-cover" controls playsInline />
        ) : (
          <img src={fullUrl!} alt={alt} className="w-full h-full object-cover" />
        )
      ) : previewUrl ? (
        // Echtes Spiegelbild, leicht gedimmt — signalisiert „nur Vorschau".
        <img
          src={previewUrl}
          alt={alt}
          className="w-full h-full object-cover brightness-90"
        />
      ) : (
        // Selten: weder Vorschau noch Original da → ruhiges Skelett (kein Symbol).
        <div className="w-full h-full motion-safe:animate-pulse" aria-hidden="true" />
      )}

      {/* Dimm-Schleier + „Original laden" nur im Vorschau-Zustand. */}
      {showsPreviewOnly && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/20">
          {loading ? (
            <span
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 backdrop-blur-sm ${MEDIA_SURFACE}`}
              role="status"
            >
              <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />
              <span className="text-xs font-medium">{loadLabel}</span>
            </span>
          ) : onLoadOriginal ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLoadOriginal();
              }}
              aria-label={loadLabel}
              className={`inline-flex items-center gap-2 rounded-lg px-3 min-h-[44px] backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER}`}
            >
              <Download size={16} aria-hidden="true" />
              <span className="text-xs font-medium">{loadLabel}</span>
            </button>
          ) : null}
        </div>
      )}

      {/* Video-Abzeichen (nur wenn noch nicht das volle Video läuft). */}
      {isVideo && !hasFull && (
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
