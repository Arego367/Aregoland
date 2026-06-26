/**
 * Einheitliches QR-System (Aufgabe 582a) — gemeinsame Download-Mechanik
 *
 * Lädt das von einer QrCodeTile (`components/QrCodeTile.tsx`) gerenderte QR-`<svg>`
 * als PNG herunter. EINE Mechanik für alle Zugangspunkte (Schritt c), damit der
 * „Als Bild speichern"-Knopf überall gleich funktioniert. Liegt bewusst als reine
 * Funktion getrennt von der Komponente (Fast-Refresh: Komponentendatei exportiert
 * nur Komponenten).
 */

/**
 * `tile` ist der Kachel-`<div>` (die `ref` der QrCodeTile). No-op, wenn kein `<svg>`
 * darin liegt. Rahmt den Code mit 24px weißem Rand für sauberes Scannen vom Bild.
 */
export function downloadQrTilePng(tile: HTMLDivElement | null, filename: string): void {
  const svg = tile?.querySelector("svg");
  if (!svg) return;
  const svgData = new XMLSerializer().serializeToString(svg);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const img = new Image();
  img.onload = () => {
    canvas.width = img.width + 48;
    canvas.height = img.height + 48;
    if (!ctx) return;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 24, 24);
    const a = document.createElement("a");
    a.download = filename;
    a.href = canvas.toDataURL("image/png");
    a.click();
  };
  img.src = "data:image/svg+xml;base64," + btoa(svgData);
}
