import { test, expect, type Page } from '@playwright/test';

/**
 * The delivery mark under a guardian's line (DeliveryMark.tsx, 0.1.88; the X
 * since 3356b; 3372l test gap): a clock with „In Zustellung" / „Antwort in
 * Zustellung" while it is tried — no button; once the child refused for good
 * an X with „Nicht zugestellt" / „Antwort nicht zugestellt" and „Erneut
 * senden" that calls back; no reason, no number, no device anywhere.
 */

const M = "/tests/misc-screens.mount.ts";
async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (m) => {
    try { await import(m); } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
  }, M);
}
const HOST = "#misc-host";

test('waiting and refused marks, words and the one button', async ({ page }) => {
  await load(page);
  await page.evaluate(async (m) => (await import(m)).mountDeliveryMarks(), M);
  await expect(page.locator('#setting-waiting')).toHaveText('In Zustellung');
  await expect(page.locator('#answer-waiting')).toHaveText('Antwort in Zustellung');
  await expect(page.locator('#setting-waiting').getByRole('button')).toHaveCount(0);
  await expect(page.locator('#setting-refused')).toContainText('Nicht zugestellt');
  await expect(page.locator('#answer-refused')).toContainText('Antwort nicht zugestellt');
  await expect(page.locator('#setting-refused [data-delivery-state="refused"]')).toHaveCount(1);
  await expect(page.locator('#refused-no-resend').getByRole('button')).toHaveCount(0);
  await page.locator('#answer-refused').getByRole('button', { name: 'Erneut senden' }).click();
  await page.locator('#setting-refused').getByRole('button', { name: 'Erneut senden' }).click();
  expect(await page.evaluate(() => window.__resent)).toBe(2);
  const all = await page.locator(HOST).innerText();
  expect(all).not.toMatch(/\d/);
});
