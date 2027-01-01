/**
 * Einheitliches QR-System (Aufgabe 582a) — gemeinsame Download-Mechanik
 *
 * Lädt das von einer QrCodeTile (`components/QrCodeTile.tsx`) gerenderte QR-`<svg>`
 * als PNG herunter. EINE Mechanik für alle Zugangspunkte (Schritt c), damit der
 * „Als Bild speichern"-Knopf überall gleich funktioniert. Liegt bewusst als reine
 * Funktion getrennt von der Komponente (Fast-Refresh: Komponentendatei exportiert
 * nur Komponenten).
 */

import { saveFile, type SavedFile } from "@/app/lib/save-file";

/**
 * `tile` ist der Kachel-`<div>` (die `ref` der QrCodeTile). No-op, wenn kein `<svg>`
 * darin liegt. Rahmt den Code mit 24px weißem Rand für sauberes Scannen vom Bild.
 */
export async function downloadQrTilePng(tile: HTMLDivElement | null, filename: string): Promise<SavedFile | null> {
  const svg = tile?.querySelector("svg");
  if (!svg) return null;
  const svgData = new XMLSerializer().serializeToString(svg);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const img = new Image();
  const picture = new Promise<Blob>((resolve, reject) => {
    img.onerror = () => reject(new Error("qr_image_failed"));
    img.onload = () => {
      canvas.width = img.width + 48;
      canvas.height = img.height + 48;
      if (!ctx) { reject(new Error("qr_image_failed")); return; }
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 24, 24);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("qr_image_failed"))), "image/png");
    };
  });
  img.src = "data:image/svg+xml;base64," + btoa(svgData);
  return saveFile(picture, filename);
}

/**
 * 5356t: prints the code of a QrCodeTile — only it, with a title above, in an
 * invisible frame (as `LongValue` prints its codes), never the whole app.
 */
export function printQrTile(tile: HTMLDivElement | null, title: string): void {
  const svg = tile?.querySelector("svg");
  if (!svg) return;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  const h = doc.createElement("h1");
  h.textContent = title;
  h.style.font = "600 16pt sans-serif";
  doc.body.appendChild(h);
  const copy = doc.importNode(svg, true) as SVGElement;
  copy.setAttribute("width", "320");
  copy.setAttribute("height", "320");
  copy.style.width = "8cm";
  copy.style.height = "8cm";
  doc.body.appendChild(copy);
  frame.contentWindow?.focus();
  frame.contentWindow?.print();
  setTimeout(() => frame.remove(), 1000);
}
