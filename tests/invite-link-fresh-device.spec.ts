import { test, expect, type Page } from '@playwright/test';

/**
 * 3312r — an invitation link opened on a brand-new device.
 *
 * `?invite=<code>` was read once at app start, and only if an identity stood
 * there already. On a fresh device it does not yet — it is created a moment
 * later, and then the person goes through the onboarding. The effect never
 * ran again: after the onboarding the code still stood in the address and
 * nothing happened; only a reload opened the invitation (measured on dev,
 * 3312q). Every visitor from the public page is such a device.
 *
 * Now the invitation is looked up once the onboarding is done — not before,
 * so nothing happens behind the welcome screen.
 *
 * `/invite/<code>` and `/fsk/self-set` are answered by stand-ins: the local
 * dev server has no signaling behind it. The lookup answers 404, so the app
 * says the code is invalid — that sentence is the proof the link was handled.
 *
 * Counter-probe: a device that is already set up handles the link at once,
 * as before.
 *
 * 3347m: a device that HAS an identity but whose onboarding is not through
 * (it stopped at the welcome screen and came back with the link) waits as
 * well — before, `showOnboarding` stood `false` for the first moment of the
 * start and the link was taken behind the welcome screen.
 */
const CODE = 'ZZZZZZZZ';
const INVALID = 'Dieser Einladungscode ist ungültig oder abgelaufen.';
// 2957dk: the lookup waits up to 15 s for the session token (house-actions.ts,
// INVITE_TOKEN_WAIT_MS) — the local dev server has no signaling, so it waits
// all of it and the sentence comes ~20 s after the start.
const LOOKED_UP_MS = 45_000;
test.describe.configure({ timeout: 120_000 });

function countLookups(page: Page): { n: number } {
  const seen = { n: 0 };
  void page.route(`**/invite/${CODE}`, (route) => {
    seen.n += 1;
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not_found' }) });
  });
  return seen;
}

async function onboard(page: Page) {
  await page.route('**/fsk/self-set', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 30_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByRole('heading', { name: 'Was willst du ausprobieren?' })).toBeVisible({ timeout: 25_000 });
  await page.getByRole('radio', { name: /Ab 18/ }).click();
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByText('Willkommen bei Aregoland')).toHaveCount(0, { timeout: 15_000 });
}

test('a fresh device opens the invitation after the onboarding', async ({ page }) => {
  const seen = countLookups(page);
  await page.goto(`/?invite=${CODE}`);
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 30_000 });
  // Behind the welcome screen nothing is looked up yet, and the code waits in the address.
  expect(seen.n).toBe(0);
  expect(new URL(page.url()).searchParams.get('invite')).toBe(CODE);

  await onboard(page);

  await expect(page.getByText(INVALID)).toBeVisible({ timeout: LOOKED_UP_MS });
  expect(seen.n).toBe(1);
  expect(new URL(page.url()).searchParams.get('invite')).toBeNull();
});

test('counter-probe: a device already set up opens it at once', async ({ page }) => {
  await page.goto('/');
  await onboard(page);
  const seen = countLookups(page);
  await page.goto(`/?invite=${CODE}`);
  await expect(page.getByText(INVALID)).toBeVisible({ timeout: LOOKED_UP_MS });
  expect(seen.n).toBe(1);
  await expect(page.getByText('Willkommen bei Aregoland')).toHaveCount(0);
});

test('a device with an identity but no finished onboarding waits too (3347m)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 30_000 });
  // The identity stands now; the onboarding is not through. Come back with the link.
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem('aregoland_identity')), { timeout: 15_000 }).toBe(true);
  const seen = countLookups(page);
  await page.goto(`/?invite=${CODE}`);
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  expect(seen.n).toBe(0);
  expect(new URL(page.url()).searchParams.get('invite')).toBe(CODE);

  await onboard(page);

  await expect(page.getByText(INVALID)).toBeVisible({ timeout: LOOKED_UP_MS });
  expect(seen.n).toBe(1);
});
