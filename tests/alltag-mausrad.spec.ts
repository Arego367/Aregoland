/**
 * Das Mausrad blättert, wo sonst nur gewischt wird (4935, 0 App Module.md
 * 0.1.55 „Mouse wheel", 5 Day Module.md 5.70). Echte Rad-Ereignisse über CDP
 * (`page.mouse.wheel`) — der Weg, den die Maus nimmt.
 *
 * Am nackten Baustein (`mountProbe`) die Regeln einzeln, am echten Kalender
 * (`mountCalendar`) alle drei Ansichten.
 */
import { test, expect, type Page } from '@playwright/test';
import { leistenDatum } from './alltag-leiste.helpers';

type Opts = { blocked?: boolean; rtl?: boolean; noRoller?: boolean };

async function probe(page: Page, opts: Opts = {}): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (opts) => {
    const m = (await import('/tests/alltag-wischen.mount.ts')) as unknown as Record<string, (o?: unknown) => Promise<void>>;
    await m.mountProbe(opts);
  }, opts);
}

const log = (page: Page) => page.getByTestId('wisch-log').innerText();

async function over(page: Page, testId: string): Promise<void> {
  const box = (await page.getByTestId(testId).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(20, box.height / 2));
}

/** Eine Raste, dann Ruhe, bis die Sperre sicher vorbei ist. */
async function raste(page: Page, dx: number, dy: number): Promise<void> {
  await page.mouse.wheel(dx, dy);
  await page.waitForTimeout(400);
}

test.describe('Baustein', () => {
  test('schlichtes Rad blättert, wenn nichts rollt — runter vor, hoch zurück', async ({ page }) => {
    await probe(page, { noRoller: true });
    await over(page, 'wisch-flaeche');
    await raste(page, 0, 100);
    await raste(page, 0, -100);
    expect(await log(page)).toBe('vor,zurueck');
  });

  test('schlichtes Rad über einer rollenden Liste rollt und blättert nicht', async ({ page }) => {
    await probe(page);
    await over(page, 'wisch-flaeche');
    await raste(page, 0, 100);
    expect(await log(page)).toBe('');
    expect(await page.getByTestId('wisch-roller').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });

  test('quer und Umschalt + Rad blättern auch über einer rollenden Liste', async ({ page }) => {
    await probe(page);
    await over(page, 'wisch-flaeche');
    await raste(page, 100, 0);
    await raste(page, -100, 0);
    await page.keyboard.down('Shift');
    await raste(page, 0, 100);
    await page.keyboard.up('Shift');
    expect(await log(page)).toBe('vor,zurueck,vor');
    expect(await page.getByTestId('wisch-roller').evaluate((el) => el.scrollTop)).toBe(0);
  });

  test('eine Raste = ein Schritt: ein Schwall blättert einmal, nach der Ruhe wieder', async ({ page }) => {
    await probe(page, { noRoller: true });
    await over(page, 'wisch-flaeche');
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, 30);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(400);
    expect(await log(page)).toBe('vor');
    await raste(page, 0, 100);
    expect(await log(page)).toBe('vor,vor');
  });

  test('ein Zucken blättert nicht', async ({ page }) => {
    await probe(page, { noRoller: true });
    await over(page, 'wisch-flaeche');
    await raste(page, 0, 10);
    expect(await log(page)).toBe('');
  });

  test('Eingabefeld und quer rollender Streifen behalten das Rad', async ({ page }) => {
    await probe(page);
    await over(page, 'wisch-streifen');
    await raste(page, 100, 0);
    expect(await page.getByTestId('wisch-streifen').evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await over(page, 'wisch-feld');
    await raste(page, 100, 0);
    expect(await log(page)).toBe('');
  });

  test('gesperrt (Dialog, Zug) blättert nicht', async ({ page }) => {
    await probe(page, { blocked: true, noRoller: true });
    await over(page, 'wisch-flaeche');
    await raste(page, 100, 0);
    await raste(page, 0, 100);
    expect(await log(page)).toBe('');
  });

  test('Strg + Rad zoomt und blättert nie', async ({ page }) => {
    await probe(page, { noRoller: true });
    await over(page, 'wisch-flaeche');
    await page.keyboard.down('Control');
    await raste(page, 0, 100);
    await page.keyboard.up('Control');
    expect(await log(page)).toBe('');
  });

  test('rtl: quer gespiegelt, senkrecht nicht', async ({ page }) => {
    await probe(page, { rtl: true, noRoller: true });
    await over(page, 'wisch-flaeche');
    await raste(page, 100, 0);
    await raste(page, 0, 100);
    expect(await log(page)).toBe('zurueck,vor');
  });
});

async function calendar(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = (await import('/tests/alltag-wischen.mount.ts')) as unknown as Record<string, () => Promise<void>>;
    await m.mountCalendar();
  });
}

/** Mitte der Inhaltsfläche, 160 px unter der Leiste — wie `wischen()`. */
async function overContent(page: Page): Promise<void> {
  const r = (await page.locator('[data-bar-date]').first().evaluate((el) => el.parentElement!.getBoundingClientRect().toJSON())) as DOMRect;
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width / 2, r.bottom + 160);
}

async function step(page: Page, dx: number, dy: number, shift = false): Promise<string> {
  const before = await leistenDatum(page);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.wheel(dx, dy);
  if (shift) await page.keyboard.up('Shift');
  await page.waitForFunction(
    (b) => (document.querySelector('[data-bar-date]')?.textContent ?? '').replace(/\s+/g, ' ').trim() !== b,
    before,
    { timeout: 3_000 },
  ).catch(() => {});
  await page.waitForTimeout(350);
  return leistenDatum(page);
}

for (const view of ['Monat', 'Woche', 'Tag'] as const) {
  test(`Kalender ${view}: Umschalt + Rad und Rad quer blättern vor und zurück`, async ({ page }) => {
    await calendar(page);
    await page.getByRole('tab', { name: view, exact: true }).click();
    await overContent(page);
    const start = await leistenDatum(page);
    const next = await step(page, 0, 100, true);
    expect(next).not.toBe(start);
    expect(await step(page, 0, -100, true)).toBe(start);
    expect(await step(page, 100, 0)).toBe(next);
    expect(await step(page, -100, 0)).toBe(start);
  });
}

for (const view of ['Monat', 'Woche'] as const) {
  test(`Kalender ${view}: das schlichte Rad blättert, wenn nichts rollt`, async ({ page }) => {
    await calendar(page);
    await page.getByRole('tab', { name: view, exact: true }).click();
    await overContent(page);
    const start = await leistenDatum(page);
    const next = await step(page, 0, 100);
    expect(next).not.toBe(start);
    expect(await step(page, 0, -100)).toBe(start);
  });
}

test('Kalender Tag, niedriges Fenster: das schlichte Rad rollt die Karten und blättert nicht', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 360 });
  await calendar(page);
  await page.getByRole('tab', { name: 'Tag', exact: true }).click();
  await overContent(page);
  const start = await leistenDatum(page);
  expect(await step(page, 0, 100)).toBe(start);
  // … und quer blättert es trotzdem.
  expect(await step(page, 0, 100, true)).not.toBe(start);
});
