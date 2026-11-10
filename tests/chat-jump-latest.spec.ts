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

// 4433e (card 0.1.118): a deep link to a message above the drawn window — the
// Menschen search opening an old message — draws down to it and lands on it.
test('a deep link to a message older than the newest 100 is drawn, reached and highlighted', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/chat-jump-latest.mount.ts');
    await (m as never as { mountLongChat: (n: number, id: string) => Promise<void> }).mountLongChat(250, 'm1');
  });
  const first = page.locator('#jump-host [data-msg-id="m1"]');
  await expect(first).toHaveCount(1, { timeout: 5000 });
  await expect(first).toHaveClass(/ring-warning/, { timeout: 3000 });
  await expect(first).toBeInViewport();
  const consumed = await page.evaluate(async () => (await import('/tests/chat-jump-latest.mount.ts') as never as { deepLinkConsumed: number }).deepLinkConsumed);
  expect(consumed).toBe(1);
});
