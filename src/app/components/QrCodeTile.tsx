/**
 * Einheitliches QR-System (Aufgabe 582a) — gemeinsame Anzeige
 *
 * EIN Baustein für die Darstellung ALLER Aregoland-QR-Codes (Kontakt / Gerät /
 * Haus / …). Gleicher Look, gleiche Mechanik: weiße Kachel, feste Rundung, quadrat,
 * dunkler Code auf Weiß (fest, für zuverlässiges Scannen — unabhängig vom Theme,
 * darum keine Theme-Farben hier). Die Zugangspunkte (Schritt c) rendern damit statt
 * jeweils ein eigenes `<QRCode>`-Tile zu basteln; den Inhalt (Wert) stempelt der
 * Aufrufer vorher mit dem Typ-Kennzeichen (`arego-code.ts`, stampAregoCode).
 *
 * Eigenbau-Regel: das eigentliche QR-Rendering nutzt das bereits freigegebene
 * `react-qr-code` (schon im Projekt, keine neue Fremd-Abhängigkeit).
 */

import { forwardRef } from "react";
import QRCode from "react-qr-code";
import { cn } from "@/app/components/ui/utils";

/** Feste QR-Farben — dunkel auf Weiß, maximale Scan-Sicherheit. */
const QR_FG = "#111827";
const QR_BG = "#ffffff";

interface QrCodeTileProps {
  /** Der zu kodierende String (i.d.R. ein mit stampAregoCode markierter Code). */
  value: string;
  /** Innere QR-Auflösung in px (viewBox/size). Default 256. */
  size?: number;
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
  { value, size = 256, ariaLabel, dimmed = false, maxWidthClass = "max-w-[280px]", className },
  ref
) {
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
      <QRCode
        value={value}
        size={size}
        bgColor={QR_BG}
        fgColor={QR_FG}
        style={{ height: "100%", width: "100%" }}
        viewBox={`0 0 ${size} ${size}`}
      />
    </div>
  );
});

export default QrCodeTile;
