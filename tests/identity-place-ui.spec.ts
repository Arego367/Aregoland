import { test, expect, type Page } from '@playwright/test';

/**
 * „über Haus X" (3301 U4, sheet Profile-3217 ways 5/6):
 *   1. the Post row of a Haus profile's conversation carries the tag „über
 *      Haus Sonnenweg"; the main profile's conversation carries none;
 *   2. an incoming call to the profile shows „als Lena B. · über Haus
 *      Sonnenweg" under the caller's name;
 *   3. a hidden profile: no line on the call banner (its name stays — CEO
 *      3301bq), and its conversation stands nowhere in the Post;
 *   4. behind a lock with the caller's name off, no line either.
 */
const HOST = '#identity-place-host';
async function mount(page: Page, opts: { hidden?: boolean; locked?: boolean } = {}) {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/identity-place-ui.mount.ts');
    await m.mountPlaces(o);
  }, opts);
}

test('tag in the Post, line on the call', async ({ page }) => {
  test.setTimeout(90_000);
  await mount(page);
  const host = page.locator(HOST);
  await expect(host.getByText('Jonas Weber')).toBeVisible();
  await expect(host.getByText('über Haus Sonnenweg', { exact: true })).toHaveCount(1);
  await expect(host.getByText('Mama')).toBeVisible();
  await expect(host.getByText('als Lena B. · über Haus Sonnenweg')).toBeVisible();
  await expect(host.getByText('Svenja K.').first()).toBeVisible();
});

test('hidden profile: no tag, no line; locked without names: no line', async ({ page }) => {
  test.setTimeout(90_000);
  await mount(page, { hidden: true });
  const host = page.locator(HOST);
  await expect(host.getByText('Mama')).toBeVisible();
  await expect(host.getByText('Jonas Weber')).toHaveCount(0);
  await expect(host.getByText(/über Haus Sonnenweg/)).toHaveCount(0);
  await expect(host.getByText('Svenja K.').first()).toBeVisible();
  await mount(page, { locked: true });
  await expect(page.locator(HOST).getByText('als Lena B. · über Haus Sonnenweg')).toHaveCount(0);
});

/**
 * 3301di: the chat head, mounted with what App really passes — the plain peer
 * as `chatId`, the profile's pair room as `roomId` (never `<peer>@<identity>`).
 */
test('chat head: the line for a profile chat, none for the main profile or a hidden one', async ({ page }) => {
  test.setTimeout(90_000);
  const head = async (opts: { profileRoom?: boolean; hidden?: boolean }) => {
    await page.goto('/');
    await page.evaluate(async (o) => {
      const m = await import('/tests/identity-place-ui.mount.ts');
      await m.mountChatHead(o);
    }, opts);
  };
  await head({ profileRoom: true });
  await expect(page.locator(HOST).getByRole('heading', { name: 'Jonas Weber' })).toBeVisible();
  await expect(page.locator(HOST).getByText('als Lena B. · über Haus Sonnenweg')).toBeVisible();
  await head({ profileRoom: false });
  await expect(page.locator(HOST).getByRole('heading', { name: 'Mama' })).toBeVisible();
  await expect(page.locator(HOST).getByText(/über Haus/)).toHaveCount(0);
  await head({ profileRoom: true, hidden: true });
  await expect(page.locator(HOST).getByRole('heading', { name: 'Jonas Weber' })).toBeVisible();
  await expect(page.locator(HOST).getByText(/über Haus/)).toHaveCount(0);
});
