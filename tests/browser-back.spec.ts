import { test, expect, type Page } from '@playwright/test';

/**
 * 4114 / 5303h (card 0 P106): the browser's back follows the in-app back
 * (`src/app/lib/browser-back.ts`) — also after a reload.
 *
 * A reload keeps the history and the state of its entries. The page used to
 * forget that the entry it stood on was its own: it laid a second one on top,
 * and the first back landed on the old one and did nothing (two presses from
 * the appointment back into the group). Run on a static page of the site, so
 * the app itself does not install the module first.
 */

const MODUL = '/src/app/lib/browser-back.ts';

/** Installs the module with one in-app back arrow that counts its presses. */
async function boot(page: Page): Promise<void> {
  await page.evaluate(async (modul) => {
    const w = window as unknown as { presses: number; away: boolean; bb: { syncBrowserBack: () => void } };
    w.presses = 0;
    w.away = true;
    const arrow = document.createElement('button');
    arrow.setAttribute('data-device-back', '');
    arrow.textContent = '←';
    arrow.addEventListener('click', () => { w.presses += 1; });
    document.body.appendChild(arrow);
    // A static page has no React-refresh preamble; the .tsx the module pulls in asks for it.
    const g = window as unknown as Record<string, unknown>;
    g.$RefreshReg$ ??= () => {};
    g.$RefreshSig$ ??= () => (type: unknown) => type;
    const m = await import(modul);
    m.installBrowserBack(() => w.away);
    w.bb = m;
  }, MODUL);
}

async function sync(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { bb: { syncBrowserBack: () => void } }).bb.syncBrowserBack());
}

async function back(page: Page): Promise<number> {
  await page.evaluate(() => new Promise<void>((done) => {
    window.addEventListener('popstate', () => setTimeout(done, 50), { once: true });
    history.back();
  }));
  return page.evaluate(() => (window as unknown as { presses: number }).presses);
}

test.describe('Browser-Zurück (4114, 5303h)', () => {
  test('ein Druck drückt den Pfeil der App', async ({ page }) => {
    await page.goto('/impressum.html');
    await boot(page);
    await sync(page);
    expect(await back(page)).toBe(1);
  });

  test('nach einem Neuladen abseits der Startseite: wieder EIN Druck', async ({ page }) => {
    await page.goto('/impressum.html');
    await boot(page);
    await sync(page);
    const before = await page.evaluate(() => history.length);
    await page.reload();
    await boot(page);
    await sync(page);
    // No second entry on top of the one the page already stood on.
    expect(await page.evaluate(() => history.length)).toBe(before);
    expect(await back(page)).toBe(1);
  });

  test('Gegenprobe: zurück AUF die eigene Stelle ist kein Druck', async ({ page }) => {
    await page.goto('/impressum.html');
    await boot(page);
    await sync(page);
    // Another entry above ours (a link's own); back lands on ours again.
    await page.evaluate(() => history.pushState(null, '', location.href));
    expect(await back(page)).toBe(0);
    expect(await back(page)).toBe(1);
  });
});
