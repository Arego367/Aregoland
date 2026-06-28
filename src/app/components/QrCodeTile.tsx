/**
 * Einheitliches QR-System (Aufgabe 582a) — gemeinsame Anzeige
 *
 * EIN Baustein für die Darstellung ALLER Aregoland-QR-Codes (Kontakt / Gerät /
 * Haus / …). Gleicher Look, gleiche Mechanik: weiße Kachel, feste Rundung, quadrat,
 * dunkler Code auf Weiß (fest, für zuverlässiges Scannen — unabhängig vom Theme,
 * darum keine Theme-Farben hier). Die Zugangspunkte (Schritt c) rendern damit statt
 * jeweils ein eigenes Tile zu basteln; den Inhalt (Wert) stempelt der Aufrufer vorher
 * mit dem Typ-Kennzeichen (`arego-code.ts`, stampAregoCode).
 *
 * Eigenbau-Regel (Aufgabe 604a): das QR-Bild erzeugt unser EIGENER Generator
 * (`lib/qr-encode.ts`, ISO/IEC 18004) — KEINE Fremd-Bibliothek mehr. Gerendert als
 * `<svg>` mit zwei Pfaden (heller Hintergrund + dunkle Module), damit die
 * PNG-Download-Mechanik (`qr-image.ts`, greift das `<svg>` ab) unverändert läuft.
 */

import { forwardRef, useMemo } from "react";
import { encodeQr, qrMatrixToPath, type QrEcLevel } from "@/app/lib/qr-encode";
import { cn } from "@/app/components/ui/utils";

/** Feste QR-Farben — dunkel auf Weiß, maximale Scan-Sicherheit. */
const QR_FG = "#111827";
const QR_BG = "#ffffff";

interface QrCodeTileProps {
  /** Der zu kodierende String (i.d.R. ein mit stampAregoCode markierter Code). */
  value: string;
  /** Innere QR-Auflösung in px (svg width/height; das Layout skaliert per CSS). Default 256. */
  size?: number;
  /** Fehlerkorrektur-Stufe. Default „M" (robust + EPC/GiroCode-konform). */
  ecLevel?: QrEcLevel;
  /** Pflicht: beschreibt für den Screenreader, was der Code ist. */
  ariaLabel: string;
  /** Abgelaufen/inaktiv: Kachel ausgegraut + unscharf (z.B. abgelaufener Timer). */
  dimmed?: boolean;
  /** Breiten-Deckel der Kachel. Default `max-w-[280px]`. */
  maxWidthClass?: string;
  /** Zusatz-Klassen für die Kachel (z.B. Außenabstand). */
  className?: string;
}

/**
 * Standardisierte weiße QR-Kachel. Die `ref` zeigt auf den Kachel-`<div>`, damit der
 * Aufrufer das enthaltene `<svg>` z.B. zum Herunterladen abgreifen kann
 * (siehe downloadQrTilePng).
 */
const QrCodeTile = forwardRef<HTMLDivElement, QrCodeTileProps>(function QrCodeTile(
  { value, size = 256, ecLevel = "M", ariaLabel, dimmed = false, maxWidthClass = "max-w-[280px]", className },
  ref
) {
  // Modul-Matrix + Pfad nur neu rechnen, wenn sich Wert/Stufe ändern.
  const { count, path } = useMemo(() => {
    const matrix = encodeQr(value, ecLevel);
    return { count: matrix.length, path: qrMatrixToPath(matrix) };
  }, [value, ecLevel]);

  return (
    <div
      ref={ref}
      role="img"
      aria-label={ariaLabel}
      className={cn(
        "bg-white p-6 rounded-3xl shadow-2xl w-full aspect-square flex items-center justify-center transition-all duration-500",
        maxWidthClass,
        dimmed && "blur-md grayscale opacity-50",
        className
      )}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${count} ${count}`}
        style={{ height: "100%", width: "100%" }}
        shapeRendering="crispEdges"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path d={`M0 0h${count}v${count}H0z`} fill={QR_BG} />
        <path d={path} fill={QR_FG} />
      </svg>
    </div>
  );
});

export default QrCodeTile;
