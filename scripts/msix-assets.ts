/**
 * The Windows Store package's pictures (597dg): the app's own `public/icon.svg`,
 * rendered by Chromium at exactly the sizes the MSIX manifest names
 * (`desktop/msix/AppxManifest.xml`) with a transparent background — the tile
 * colour comes from Windows. Run once when the icon changes; the PNGs are
 * committed in `desktop/msix/Assets/` and `scripts/build-msix.ts` packs them.
 * Only the plain names the manifest uses — size variants (`.targetsize-…`)
 * would need a resources.pri, which this package does not carry.
 *
 * Run: npx tsx scripts/msix-assets.ts
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const svg = readFileSync(join(ROOT, "public/icon.svg"), "utf8");
const out = join(ROOT, "desktop/msix/Assets");
mkdirSync(out, { recursive: true });

/** name, width, height, icon size inside (the wide tile keeps the icon square in its middle). */
export const MSIX_ASSETS: ReadonlyArray<[string, number, number, number]> = [
  ["StoreLogo.png", 50, 50, 50],
  ["Square44x44Logo.png", 44, 44, 44],
  ["Square150x150Logo.png", 150, 150, 120],
  ["Wide310x150Logo.png", 310, 150, 120],
];

const browser = await chromium.launch();
try {
  for (const [name, w, h, icon] of MSIX_ASSETS) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const sized = svg.replace("<svg ", `<svg width="${icon}" height="${icon}" `);
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:transparent;width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center">${sized}</body></html>`,
    );
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
    writeFileSync(join(out, name), png);
    await page.close();
    console.log(`[msix] desktop/msix/Assets/${name}`);
  }
} finally {
  await browser.close();
}
