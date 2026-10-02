import { test, expect, type Page } from '@playwright/test';

/**
 * The support window opens at its newest entry and follows it (2729ax, 2789).
 *
 * Why this test exists: the tester saw the newest card cut off below the first
 * screen — the thread opened at its top, where the oldest question stands.
 * 2729ax scrolls the thread to its end on opening and whenever a question or
 * an answer is added; this nails it down at the real window.
 *
 * Checked:
 *   - opened with a thread longer than the screen, the newest question is on
 *     screen and the oldest is not
 *   - scrolled back up, an arriving answer brings the thread to its end again
 *   - scrolled back up, a new question does the same
 */

const host = (page: Page) => page.locator('#support-window-scroll-host');
const thread = (page: Page) => host(page).locator('[role="log"]').locator('..');

async function mount(page: Page, count: number): Promise<void> {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/');
  await page.evaluate(async (n) => {
    const m = await import('/tests/support-window-scroll.mount.ts');
    await m.mountSupportWindow(n);
  }, count);
}

/** Pixels between the visible bottom and the thread's end. */
async function distanceToEnd(page: Page): Promise<number> {
  return thread(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
}

async function scrollToTop(page: Page): Promise<void> {
  await thread(page).evaluate((el) => { el.scrollTop = 0; });
  await expect.poll(() => thread(page).evaluate((el) => el.scrollTop)).toBe(0);
}

test.describe('Support window: the newest entry is on screen', () => {
  test('opens at its end', async ({ page }) => {
    await mount(page, 12);
    await expect(host(page).getByText('Frage 12')).toBeInViewport();
    // The thread really is longer than the screen — otherwise the check says nothing.
    expect(await thread(page).evaluate((el) => el.scrollHeight > el.clientHeight * 2)).toBe(true);
    await expect.poll(() => distanceToEnd(page)).toBeLessThanOrEqual(1);
    await expect(host(page).getByText('Frage 1', { exact: false }).first()).not.toBeInViewport();
  });

  test('follows an arriving answer', async ({ page }) => {
    await mount(page, 12);
    await expect(host(page).getByText('Frage 12')).toBeInViewport();
    await scrollToTop(page);
    await expect(host(page).getByText('Frage 12')).not.toBeInViewport();
    await page.evaluate(async () => (await import('/tests/support-window-scroll.mount.ts')).answerArrives('So geht es: in den Einstellungen.'));
    await expect(host(page).getByText('So geht es: in den Einstellungen.')).toBeInViewport();
    await expect.poll(() => distanceToEnd(page)).toBeLessThanOrEqual(1);
  });

  test('follows a new question', async ({ page }) => {
    await mount(page, 12);
    await expect(host(page).getByText('Frage 12')).toBeInViewport();
    await scrollToTop(page);
    await page.evaluate(async () => (await import('/tests/support-window-scroll.mount.ts')).questionSent('Frage 13 kommt dazu'));
    await expect(host(page).getByText('Frage 13 kommt dazu')).toBeInViewport();
    await expect.poll(() => distanceToEnd(page)).toBeLessThanOrEqual(1);
  });
});
