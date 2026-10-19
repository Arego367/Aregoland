import { test, expect } from '@playwright/test';

/**
 * „Text aus einem Foto lesen" (0.1.108) with the real engine: the files come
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
