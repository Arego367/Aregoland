import { test, expect } from '@playwright/test';

/**
 * „Text aus einem Foto lesen" (0.1.114) with the real engine: the files come
 * from our own origin (`/ocr/`), never from a CDN, and the text comes back
 * line by line with a confidence per word.
 */
test('Foto-Text: liest eine Karte, nur vom eigenen Ursprung', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const own = new URL(page.url()).origin;
  const foreign: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol.startsWith('http') && u.origin !== own) foreign.push(r.url());
  });
  const result = await page.evaluate(async () => {
    const m = await import('/tests/photo-text.mount.ts');
    return m.readCard(['Pfannkuchen', '250 g Mehl', '500 ml Milch', '3 Eier']);
  });
  expect(result.lines.map((l: { text: string }) => l.text)).toEqual(['Pfannkuchen', '250 g Mehl', '500 ml Milch', '3 Eier']);
  expect(result.lines[1].words[0].confidence).toBeGreaterThan(50);
  expect(foreign, 'no request left our origin').toEqual([]);
});

/**
 * The native apps (Android, iOS, desktop) run the bundle under the policy in
 * `desktop/src-tauri/tauri.conf.json`. Without `'wasm-unsafe-eval'` there the
 * engine's WebAssembly is refused inside its worker and the read HANGS
 * (measured, 3428t). So: under that policy the photo reads; under the old
 * one (an installed shell not yet updated) it refuses at once.
 */
import { readFileSync } from 'node:fs';
const NATIVE_CSP = JSON.parse(readFileSync('desktop/src-tauri/tauri.conf.json', 'utf-8')).app.security.csp as string;

for (const [name, csp, expected] of [
  ['the native apps’ policy', NATIVE_CSP, 'ok:Linsensuppe'],
  ['an old shell without wasm-unsafe-eval', NATIVE_CSP.replace(" 'wasm-unsafe-eval'", ''), 'err:photo_text_blocked'],
] as const) {
  test(`Foto-Text unter ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.route('**/csp-probe', (route) => route.fulfill({ status: 200, contentType: 'text/html', headers: { 'content-security-policy': csp }, body: '<!doctype html><html><body></body></html>' }));
    await page.goto('/csp-probe');
    const out = await page.evaluate(async () => {
      const m = await import('/tests/photo-text.mount.ts');
      try { return 'ok:' + (await m.readCard(['Linsensuppe'])).text; } catch (e) { return 'err:' + (e as Error).message; }
    });
    expect(out).toBe(expected);
  });
}
