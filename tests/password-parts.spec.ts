import { test, expect, type Page } from '@playwright/test';

/**
 * The vault's small parts (597h; 3372b test gap) — LongValue.tsx (0.1.98),
 * LetterTile.tsx, OneTimeCode.tsx (0.1.99) and GeneratorSheet.tsx — on their
 * own, for what passwords-screen.spec.ts does not reach:
 *
 *   L1 grouped: groups of four, the copy carries the value WITHOUT the gaps,
 *      „Kopiert" confirms; a refused clipboard says to copy by hand
 *   L2 list: a used code is struck through and says „verbraucht"
 *   T1 the tile shows the first letter upper-cased (leading spaces, umlauts,
 *      an emoji as one character) and „?" for a blank name
 *   C1 a running code copies exactly the code the key makes now and toasts;
 *      no key → „··· ···", both buttons off
 *   G1 all character sets off → the refusal, „Übernehmen" and „Neu würfeln"
 *      off; a new length gives a password of that length; only digits →
 *      digits only; „Übernehmen" hands the shown value over
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#password-parts-host';

async function mount(page: Page, clipboard: 'ok' | 'reject' = 'ok', generator = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([c, gen]) => {
    let m: typeof import('./password-parts.mount');
    try {
      m = await import('/tests/password-parts.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountParts(c as 'ok' | 'reject', gen as boolean);
  }, [clipboard, generator] as const);
  await expect(page.locator('#grouped')).toContainText('ABCD');
}
const copied = (page: Page) => page.evaluate(() => window.__copied);

test('L1 grouped value: groups, copy without gaps, refusal by hand', async ({ page }) => {
  await mount(page);
  const g = page.locator('#grouped');
  expect(await g.locator('[aria-hidden="true"].whitespace-nowrap').allInnerTexts()).toEqual(['ABCD', 'EFGH', 'IJ']);
  await g.getByRole('button', { name: 'Kopieren' }).click();
  await expect.poll(() => copied(page)).toEqual(['ABCDEFGHIJ']);
  await expect(g.getByRole('button', { name: 'Kopiert' })).toBeVisible();

  await mount(page, 'reject');
  await page.locator('#grouped').getByRole('button', { name: 'Kopieren' }).click();
  await expect(page.locator('#grouped')).toContainText('Dieses Gerät lässt das Kopieren hier nicht zu.');
});

test('L2 a used code is struck through and named used', async ({ page }) => {
  await mount(page);
  const items = page.locator('#list li');
  await expect(items).toHaveCount(3);
  await expect(items.nth(1)).toHaveClass(/line-through/);
  await expect(items.nth(1).locator('.sr-only')).toHaveText('2 2 2 2, verbraucht');
  await expect(items.nth(0)).not.toHaveClass(/line-through/);
});

test('T1 the tile letter', async ({ page }) => {
  await mount(page);
  expect(await page.locator('#tiles > span').allInnerTexts()).toEqual(['G', 'Ö', '🙂', '?']);
});

test('C1 the running code copies what the key makes now; no key, nothing to copy', async ({ page }) => {
  await mount(page);
  const row = page.locator('#code-row');
  // 597at: the code itself is the copy button — no „Kopieren" beside it.
  await expect(row.getByRole('button')).toHaveCount(1);
  await row.getByRole('button', { name: /^Code für GitHub kopieren: / }).click();
  const want1 = await page.evaluate(async () => (await import('/tests/password-parts.mount.ts')).codeNow());
  await expect.poll(() => copied(page)).toHaveLength(1);
  const got = (await copied(page))[0];
  const want2 = await page.evaluate(async () => (await import('/tests/password-parts.mount.ts')).codeNow());
  expect([want1, want2]).toContain(got);
  expect(got).toMatch(/^\d{6}$/);
  await expect(page.getByText('Code für GitHub kopiert').locator('visible=true').first()).toBeVisible();

  const none = page.locator('#code-none');
  await expect(none).toContainText('··· ···');
  await expect(none.getByRole('button', { name: 'Kein Code für Kaputt' })).toBeDisabled();
  await expect(page.locator('#code-large')).toContainText(/noch \d+ s/);
});

test('G1 generator: no set refuses, length and sets shape the value, take hands it over', async ({ page }) => {
  await mount(page, 'ok', true);
  const sheet = page.getByRole('dialog', { name: 'Passwort würfeln' });
  const value = async () => (await sheet.locator('[role="group"] [aria-hidden="true"]').first().innerText()).trim();
  expect((await value()).length).toBe(20);

  await sheet.getByLabel('Länge').fill('12');
  await expect.poll(async () => (await value()).length).toBe(12);

  for (const set of ['Großbuchstaben', 'Kleinbuchstaben', 'Sonderzeichen']) {
    await sheet.getByRole('switch', { name: new RegExp(set) }).click();
  }
  await expect.poll(value).toMatch(/^\d{12}$/);

  await sheet.getByRole('switch', { name: /Ziffern/ }).click();
  await expect(sheet).toContainText('Schalte mindestens eine Zeichenart ein.');
  await expect(sheet.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
  await expect(sheet.getByRole('button', { name: 'Neu würfeln' })).toBeDisabled();
  expect(await value()).toBe('—');

  await sheet.getByRole('switch', { name: /Kleinbuchstaben/ }).click();
  await expect.poll(value).toMatch(/^[a-z]{12}$/);
  const shown = await value();
  await sheet.getByRole('button', { name: 'Übernehmen' }).click();
  expect(await page.evaluate(() => window.__taken)).toEqual([shown]);
});
