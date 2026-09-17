import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  BOOT_WAIT_MS, DE, LOAD_TITLE, PIECE, openView, screenNames, seed,
} from './banner-row-helpers';

/**
 * At 400 % zoom the app stays usable while a banner stands (Deckblatt 1966,
 * finding 1966an, card 0.35) — R5 / WCAG 1.4.10 „Reflow".
 *
 * THE FALL. The shut-latch notice is its own row above the screen area, and the
 * screen below gets shorter instead of covered (1966r). At 320 × 256 CSS px —
 * 400 % zoom of 1280 × 1024 — that notice alone was 423 px tall: the screen area
 * was 0 px on all 19 views, nothing in any view could be reached, and the
 * notice's own text was cut off at the window edge and could not be scrolled
 * either. Neither the reason nor the way out (P14 on top of R5).
 *
 * WHAT HOLDS NOW, and it holds for every banner of that row, not only for this
 * one: the row takes at most the share of the window written in its own class
 * (`BannerRow.tsx`, read from the source here — one place), what does not fit
 * scrolls INSIDE the row, and the screen area keeps the rest.
 *
 * NOT A LIST OF BANNERS. The bound is measured against the row, and the last
 * case puts a banner of its own into it — 5000 px tall, more than any text we
 * could write. A banner that does not exist yet is covered by that, without
 * anyone adding it here. The views come from the app's own screen directory
 * (`banner-row-helpers.ts`).
 */

test.use({ viewport: { width: 320, height: 256 } });

/** The share of the window the row may take — from the class, the one place it stands. */
const MAX_SHARE = (() => {
  const src = readFileSync(new URL('../src/app/components/BannerRow.tsx', import.meta.url), 'utf8');
  const m = src.match(/max-h-\[(\d+)%\]/);
  if (!m) throw new Error('BannerRow.tsx: no `max-h-[N%]` — the bound moved, this run measures nothing');
  return Number(m[1]) / 100;
})();

interface Shell {
  window: number;
  row: number;
  area: number;
  rowScrollable: boolean;
  rowScrollTop: number;
  rowScrollMax: number;
}

async function shell(page: Page): Promise<Shell> {
  return page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-banner-row]');
    if (!row) throw new Error('no banner row in the shell');
    const area = row.nextElementSibling as HTMLElement | null;
    if (!area) throw new Error('no screen area below the banner row');
    // Gerollt wird IN der Karte des offenen Zustands, nie in der Zeile selbst
    // (1966ay): die Zeile schneidet ab, damit nichts sie verschieben kann.
    const scroll = row.querySelector<HTMLElement>('[data-banner-scroll]') ?? row;
    return {
      window: window.innerHeight,
      row: row.getBoundingClientRect().height,
      area: area.getBoundingClientRect().height,
      rowScrollable: scroll.scrollHeight > scroll.clientHeight + 1,
      rowScrollTop: scroll.scrollTop,
      rowScrollMax: scroll.scrollHeight - scroll.clientHeight,
    };
  });
}

/** The row keeps its share, and the screen area keeps the rest. */
function expectBound(s: Shell, label: string): void {
  expect(s.row, `${label}: the banner row takes more than its share of the window`)
    .toBeLessThanOrEqual(s.window * MAX_SHARE + 1);
  expect(s.area, `${label}: nothing is left for the screen`)
    .toBeGreaterThanOrEqual(s.window * (1 - MAX_SHARE) - 2);
}

/**
 * Can the last thing in this view be brought into sight? The view's own scrolling
 * has to do it — the screen area itself clips and cannot be scrolled (1966af), so
 * a view without a scrolling area of its own fails here, which is exactly the
 * state 1966an found.
 */
async function lastElementReachable(page: Page): Promise<{ ok: boolean; what: string }> {
  return page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-banner-row]');
    const area = row?.nextElementSibling as HTMLElement | null;
    if (!area) return { ok: false, what: 'no screen area' };
    const box = area.getBoundingClientRect();
    const seen = Array.from(area.querySelectorAll<HTMLElement>('*')).filter((el) => {
      // Only real content: the parts of an icon (`<path>` inside an `<svg>`) are
      // not something a user reaches — their button is, and it comes before them.
      if (!(el instanceof HTMLElement)) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
    });
    const last = seen[seen.length - 1];
    if (!last) return { ok: false, what: 'the view has no visible element' };
    last.scrollIntoView({ block: 'end' });
    const r = last.getBoundingClientRect();
    const inside = r.top < box.bottom && r.bottom > box.top;
    return {
      ok: inside,
      what: `${last.tagName}.${String(last.className).slice(0, 50)} at ${Math.round(r.top)}–${Math.round(r.bottom)} (area ${Math.round(box.top)}–${Math.round(box.bottom)})`,
    };
  });
}

test('400 % zoom: every view keeps a usable screen area while the notice stands', async ({ page }) => {
  test.setTimeout(600_000);
  const s = await seed(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText(LOAD_TITLE, { exact: true })).toBeVisible({ timeout: BOOT_WAIT_MS });

  const screens = await screenNames(page);
  expect(screens.length, 'SCREEN_CHUNKS could not be read').toBeGreaterThan(12);

  for (const screen of screens) {
    await openView(page, screen, s);
    const measured = await shell(page);
    expectBound(measured, screen);
    const reach = await lastElementReachable(page);
    expect(reach.ok, `${screen}: the last element cannot be brought into sight — ${reach.what}`).toBe(true);
  }
});

test('400 % zoom: the notice is readable to its end, and „Neu laden" can be pressed', async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  const title = page.getByText(LOAD_TITLE, { exact: true });
  await expect(title).toBeVisible({ timeout: BOOT_WAIT_MS });

  const measured = await shell(page);
  expectBound(measured, 'dashboard');
  // The whole text does not fit at this size — so it must scroll, not be cut off.
  expect(measured.rowScrollable, 'the notice fits at 320 × 256 — this run measures nothing').toBe(true);

  // The end of the text can be reached by scrolling inside the row.
  const end = await page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-banner-row]')!;
    const scroll = row.querySelector<HTMLElement>('[data-banner-scroll]')!;
    scroll.scrollTop = scroll.scrollHeight;
    const rowBox = scroll.getBoundingClientRect();
    const card = scroll.querySelector<HTMLElement>('[data-banner-entry]');
    const cardBox = card!.getBoundingClientRect();
    return { rowTop: rowBox.top, rowBottom: rowBox.bottom, cardBottom: cardBox.bottom, scrollTop: scroll.scrollTop };
  });
  expect(end.scrollTop, 'the row did not scroll').toBeGreaterThan(0);
  expect(end.cardBottom, 'the end of the notice stays below the row — text is cut off')
    .toBeLessThanOrEqual(end.rowBottom + 1);
  expect(end.cardBottom, 'the end of the notice is above the row').toBeGreaterThan(end.rowTop);
  expectBound(await shell(page), 'after scrolling');

  // „Neu laden" can be pressed, and the title is readable again from the top.
  const reload = page.getByRole('button', { name: DE.listenLatch.reload });
  await reload.scrollIntoViewIfNeeded();
  await expect(reload).toBeInViewport();
  await title.scrollIntoViewIfNeeded();
  await expect(title).toBeInViewport();
});

test('400 % zoom: an overlay still opens and its buttons are reachable', async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText(LOAD_TITLE, { exact: true })).toBeVisible({ timeout: BOOT_WAIT_MS });

  await page.getByRole('button', { name: DE.common.menu }).first().click({ timeout: BOOT_WAIT_MS });
  const item = page.getByRole('menuitem', { name: DE.common.qrCode }).first();
  await expect(item, 'the account menu did not open').toBeVisible({ timeout: BOOT_WAIT_MS });
  // The menu is taller than what is left of the window: it has to scroll inside
  // itself, like the row does — reachable, not cut off.
  await item.scrollIntoViewIfNeeded();
  await expect(item, 'the menu entry cannot be brought into sight').toBeInViewport();
  await item.click();
  await page.waitForFunction(() => document.documentElement.dataset.screen === 'qrcode', null, { timeout: BOOT_WAIT_MS });
});

test('400 % zoom: a banner of any size keeps the bound — 5000 px probe in the row', async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  await page.route(PIECE, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText(LOAD_TITLE, { exact: true })).toBeVisible({ timeout: BOOT_WAIT_MS });

  // A banner nobody has written yet: taller than any text could be.
  await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-banner-row] [data-banner-scroll]');
    if (!scroll) throw new Error('no banner row');
    const probe = document.createElement('div');
    probe.id = 'banner-probe';
    probe.style.height = '5000px';
    probe.textContent = 'Probe';
    scroll.appendChild(probe);
  });
  // The row measures itself — give the observer its frame.
  await expect.poll(async () => (await shell(page)).rowScrollable).toBe(true);

  const measured = await shell(page);
  expectBound(measured, 'with a 5000 px banner');
  expect(measured.rowScrollMax, 'the probe is not scrollable inside the row — it would be cut off')
    .toBeGreaterThan(1000);

  // The surfaces over the app still start below the row, not over it.
  const bottom = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--banner-row-bottom')));
  expect(bottom, 'the row no longer reports its lower edge').toBeGreaterThan(measured.row - 2);
});
