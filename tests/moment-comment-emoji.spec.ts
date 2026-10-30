/**
 * A smiley in a moment comment, in the real screen (4118, card 11.9).
 *
 * The comment line of the moment full view carries the chat's smiley button:
 * it opens the same emoji picker, the pick lands in the field at the cursor,
 * and the comment goes out with the emoji in it. An emoji typed or pasted
 * straight into the field goes through as it is.
 *
 * Uses the group of `moment-media-waiting.mount.ts` (one moment of Ben's).
 *
 * Runs as:  npx playwright test tests/moment-comment-emoji.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

async function oeffne(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/moment-media-waiting.mount.ts');
    await (m as never as { mount: (s: string) => Promise<void> }).mount('videoHere');
  });
  await page.locator('#tmp-1490af').getByRole('button', { name: /Kegelclub/ }).first().click();
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
}

const comments = (page: Page) => page.evaluate(() =>
  (JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.comments ?? []).map((c: { text: string }) => c.text));

test('the smiley button puts the picked emoji into the comment, and it is sent', async ({ page }) => {
  test.setTimeout(60_000);
  await oeffne(page);
  const field = page.getByRole('textbox', { name: 'Kommentar schreiben …' });
  await field.fill('Schön ');
  await page.getByRole('button', { name: 'Emoji einfügen' }).click();
  // emoji-mart draws into an open shadow root; Playwright's locators reach it.
  const grinning = page.locator('em-emoji-picker').getByRole('button', { name: '😀' }).first();
  await expect(grinning).toBeVisible({ timeout: 20_000 });
  await grinning.click();
  await expect(field).toHaveValue('Schön 😀');
  await expect(page.locator('em-emoji-picker')).toHaveCount(0);
  await page.getByRole('button', { name: 'Kommentar senden' }).click();
  await expect(field).toHaveValue('');
  expect(await comments(page)).toEqual(['Schön 😀']);
});

test('an emoji typed into the comment line goes through as it is', async ({ page }) => {
  await oeffne(page);
  const field = page.getByRole('textbox', { name: 'Kommentar schreiben …' });
  await field.fill('Super 👍🏽');
  await field.press('Enter');
  await expect(field).toHaveValue('');
  expect(await comments(page)).toEqual(['Super 👍🏽']);
});

test('the test-device scenario media.moment-comment-emoji runs green and writes nothing', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const before = await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'media.moment-comment-emoji');
    if (!s) return 'missing';
    const ctl = new AbortController();
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green');
  expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))).toBe(before);
});
