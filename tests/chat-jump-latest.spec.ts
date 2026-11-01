import { test, expect, type Page } from '@playwright/test';

/**
 * A chat stays at its newest message, and a button leads back to it (card 4
 * 4.62, 4220u, Aras 4220p: „wenn ich Chat irgendwo aufmache, wird mir öfters
 * nicht sofort ganz unten angezeigt … Knopf, um sofort nach unten zu springen").
 *
 *   1. a scroll the browser makes by itself (no input of the person) does not
 *      let go of the bottom — the view goes back down at once;
 *   2. the person's own scroll up keeps the view where they put it, and the
 *      button „Zur neuesten Nachricht" stands there;
 *   3. the button brings the newest message back and goes.
 *
 * Runs as:  npx playwright test tests/chat-jump-latest.spec.ts
 */

async function call<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(async (f) => {
    const m = (await import('/tests/chat-jump-latest.mount.ts')) as unknown as Record<string, () => unknown>;
    return m[f]!() as T;
  }, fn);
}

test('the chat keeps to the newest message; the button leads back to it', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountLongChat');
  const host = page.locator('#jump-host');
  await expect(host.getByText('Neueste', { exact: true })).toBeInViewport();
  const jump = host.getByRole('button', { name: 'Zur neuesten Nachricht' });
  await expect(jump).toHaveCount(0);

  // 1. The browser scrolls by itself — the view does not stay up there.
  await call(page, 'browserScrollToTop');
  await expect.poll(() => call<number>(page, 'distanceFromBottom')).toBeLessThan(48);
  await expect(jump).toHaveCount(0);

  // 2. The person scrolls up — the view stays, the button shows.
  await call(page, 'personScrollsUp');
  await page.waitForTimeout(600);
  expect(await call<number>(page, 'distanceFromBottom')).toBeGreaterThan(200);
  await expect(jump).toBeVisible();

  // 3. One tap: back at the newest message, the button gone.
  await jump.click();
  await expect(host.getByText('Neueste', { exact: true })).toBeInViewport();
  await expect(jump).toHaveCount(0);
});
