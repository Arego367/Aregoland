/**
 * The browser extension's toolbar and store icons (597r): the app's own
 * `public/icon.svg`, rendered by Chromium at exactly 16, 32, 48 and 128 px with
 * a transparent background — sharp at every size, instead of the 192-px app
 * icon scaled down. Run once when the icon changes; the PNGs are committed in
 * `extension/icons/` and `scripts/build-extension.ts` takes them from there.
 *
 * Run: npx tsx scripts/extension-icons.ts
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const svg = readFileSync(join(ROOT, "public/icon.svg"), "utf8");
const out = join(ROOT, "extension/icons");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
try {
  for (const size of [16, 32, 48, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    writeFileSync(join(out, `icon-${size}.png`), png);
    await page.close();
    console.log(`[icons] extension/icons/icon-${size}.png`);
  }
} finally {
  await browser.close();
}
