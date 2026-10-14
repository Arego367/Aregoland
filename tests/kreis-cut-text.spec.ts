import { test, expect, type Page, type Locator } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Kreis texts stand whole on a phone (3283: tests owed for 3272a,
 * 3110p, 3110s). Checked at the REAL KreisScreen:
 *   - 3272a: „Ganzes Kassenbuch ansehen (5 Buchungen)" wraps instead of
 *     running out of its button;
 *   - 3110p: the hint line of the „+ Gruppe" / „+ Kind" cards is not cut
 *     with an ellipsis — measured at 320 px (old device, 0 App Module.md):
 *     at 390 px the German hints fit even when truncated, the test would
 *     see nothing;
 *   - 3110s: the Kinder row says how many children, nothing more.
 *
 * „Whole" is measured, not read from a class: the element's content is no
 * wider than its box (`scrollWidth <= clientWidth`).
 *
 * Measured mutants, each red: the ledger button without `whitespace-normal`
 * (shipped: tests/mutants/tests/kreis-cut-text.spec.ts.patch); `truncate` back
 * on the card hint; the old `kreis.childrenRowSubtitle` key.
 *
 * Cases: `kreis-cut-text.mount.ts`.
 */
const MODUL = '/tests/kreis-cut-text.mount.ts';

async function mount(page: Page, width = 390): Promise<void> {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/');
  await page.evaluate(async (modul) => {
    const m = await import(/* @vite-ignore */ modul);
    await m.mountCase('kreis/taschengeld', false);
  }, MODUL);
  await waitForAppCss(page);
}

async function overflowPx(el: Locator): Promise<number> {
  return el.evaluate((n) => n.scrollWidth - n.clientWidth);
}

test('3110s/3110p: Kinder row counts, card hints stand whole', async ({ page }) => {
  await mount(page, 320);
  await expect(page.getByRole('button', { name: 'Kinder 2 Kinder', exact: true })).toBeVisible();
  for (const name of ['Gruppe erstellen', 'Kind hinzufügen']) {
    const card = page.getByRole('button', { name, exact: true });
    await expect(card).toBeVisible();
    const hint = card.locator('[id]').last();
    await expect(hint).not.toBeEmpty();
    expect(await overflowPx(hint), `hint of „${name}" cut`).toBeLessThanOrEqual(0);
  }
});

test('3272a: the ledger line wraps inside its button', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Kinder 2 Kinder', exact: true }).click();
  const ledger = page.getByRole('button', { name: /^Ganzes Kassenbuch ansehen \(\d+ Buchungen\)$/ });
  await expect(ledger).toBeVisible();
  expect(await overflowPx(ledger), 'ledger line runs out of its button').toBeLessThanOrEqual(0);
  const box = await ledger.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(390);
});
