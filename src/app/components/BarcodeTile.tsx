/**
 * Der Strichcode auf der weißen Kachel (`0 App Module.md` 0.1.103, Look-Regel 1
 * von 0.1.19): eine Kundenkarte an der Kasse (597ay).
 *
 * Eigener Encoder (`lib/barcode-encode.ts`), keine Fremd-Bibliothek. Die Maße
 * sind die des Bausteins, weil ein Kassen-Scanner sonst nichts liest:
 *   - jedes Modul auf ganzen CSS-Pixeln (`crispEdges`), **mindestens 2 px** —
 *     reicht die Breite dafür nicht, geht die Kachel auf die volle
 *     Bildschirmbreite; dünner werden die Striche nie;
 *   - **Ruhezone** weiß, in der Kachel und zusätzlich zu ihrem Innenabstand:
 *     10 Module je Seite, bei EAN-13/UPC-A 11 links und 7 rechts;
 *   - mindestens 96 px hoch.
 * Die Nummer gehört nicht zur Kachel — sie steht darunter (0.1.98 `grouped`).
 */

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { barcodeToPath, encodeBarcode, type BarcodeFormat } from "@/app/lib/barcode-encode";
import { cn } from "@/app/components/ui/utils";

const BAR_FG = "#111827";
const MIN_MODULE_PX = 2;
const HEIGHT_PX = 110;
/** `p-4` der Kachel, je Seite. */
const TILE_PAD_PX = 16;

function quietZone(format: BarcodeFormat): [number, number] {
  return format === "ean13" || format === "upca" ? [11, 7] : [10, 10];
}

export default function BarcodeTile({
  value,
  format,
  ariaLabel,
  className,
}: {
  value: string;
  format: BarcodeFormat;
  ariaLabel: string;
  className?: string;
}) {
  const barcode = useMemo(() => encodeBarcode(value, format), [value, format]);
  const [left, right] = quietZone(format);
  const total = (barcode?.modules.length ?? 0) + left + right;
  const hostRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number | null>(null);

  // Die Breite, die die Kachel im Inhalt hat — daraus die ganze Pixelzahl je Modul.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => setAvailable(host.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  if (!barcode) return null;
  const inTile = available === null ? 0 : available - 2 * TILE_PAD_PX;
  // Passen 2 px je Modul nicht in die Kachel, nimmt sie die ganze Bildschirmbreite.
  const fullBleed = available !== null && Math.floor(inTile / total) < MIN_MODULE_PX;
  const room = fullBleed && typeof window !== "undefined" ? window.innerWidth : inTile;
  const modulePx = Math.max(MIN_MODULE_PX, Math.floor(room / total));
  const width = total * modulePx;

  return (
    <div ref={hostRef} className={cn("w-full", className)}>
      <div
        role="img"
        aria-label={ariaLabel}
        data-module-px={modulePx}
        className={cn(
          "bg-white flex justify-center overflow-x-auto",
          fullBleed ? "w-screen relative left-1/2 -translate-x-1/2 py-4" : "rounded-3xl shadow-2xl p-4",
        )}
      >
        {available !== null && (
          <svg
            width={width}
            height={HEIGHT_PX}
            viewBox={`0 0 ${total} ${HEIGHT_PX}`}
            preserveAspectRatio="none"
            shapeRendering="crispEdges"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect width={total} height={HEIGHT_PX} fill="#ffffff" />
            <path d={barcodeToPath(barcode.modules, HEIGHT_PX, left)} fill={BAR_FG} />
          </svg>
        )}
      </div>
    </div>
  );
}
