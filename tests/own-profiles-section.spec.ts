import { test, expect, type Page } from '@playwright/test';

/**
 * „Deine Profile" on Mein Profil (3301 U1, sheet Profile-3217 way 1).
 *
 * Measured on the rendered section over a laid store:
 *   1. one card per visible profile: nickname as title, its Haus (or „liegt
 *      bereit") below; no „Aktiv", no „Wechseln"; the hidden one has no card;
 *   2. an open card shows its AL-ID and how its Haus sees it;
 *   3. the line naming the Häuser that know the main profile;
 *   4. „Bild und Spitzname ändern" changes the profile's nickname, stamped;
 *   5. the hidden profile comes only after the unlock secret, a wrong one
 *      shows nothing; „Verstecken" takes a card off again;
 *   6. the „immer Hauptprofil" switch is stored;
 *   7. under 12 the section is not there.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#own-profiles-host';

async function mount(page: Page, level = 18): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (lv) => {
    const m = await import('/tests/own-profiles-section.mount.ts');
    await m.mountOwnProfiles(lv);
  }, level);
}

async function store(page: Page) {
  return page.evaluate(async () => (await import('/tests/own-profiles-section.mount.ts')).storeState());
}

test('cards, status, main-profile line, card change, hidden, setting', async ({ page }) => {
  await mount(page);
  const host = page.locator(HOST);
  await expect(host.getByText('Deine Profile')).toBeVisible();

  // 1.
  const piaHead = host.getByRole('button', { name: /^Lena B\./ });
  await expect(piaHead).toBeVisible();
  await expect(host.getByText('in Haus Sonnenweg')).toBeVisible();
  await expect(host.getByRole('button', { name: /^Leni/ })).toBeVisible();
  await expect(host.getByText('liegt bereit · noch in keinem Haus')).toBeVisible();
  await expect(host.getByText('Nachtfalter')).toHaveCount(0);
  await expect(host.getByText('Mondschein')).toHaveCount(0);
  await expect(host.getByText(/Aktiv|Wechseln/)).toHaveCount(0);

  // 2.
  await piaHead.click();
  await expect(host.getByText('AL-3HX9TP')).toBeVisible();
  await expect(host.getByText('So sieht dich das Haus „Sonnenweg“')).toBeVisible();
  await expect(host.getByText('Als „Lena B.“ mit dieser AL-ID. Deine anderen Profile sieht dort niemand.')).toBeVisible();

  // 3.
  await expect(host.getByText('In 2 Häusern bist du mit deinem Hauptprofil: Elternrat Klasse 4b, Lauftreff Ost.')).toBeVisible();

  // 4.
  await host.getByRole('button', { name: 'Bild und Spitzname von „Lena B.“ ändern' }).click();
  const dialog = page.getByRole('dialog');
  const nick = dialog.getByRole('textbox', { name: 'Spitzname' });
  await nick.fill('Lena vom Sonnenweg');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(host.getByRole('button', { name: /^Lena vom Sonnenweg/ })).toBeVisible();
  const afterCard = (await store(page)).identities.find((r) => r.id === 'pia');
  expect(afterCard?.nickname).toBe('Lena vom Sonnenweg');
  expect(afterCard?.cardAt).toBeTruthy();

  // 5. wrong secret → nothing
  await host.getByRole('button', { name: 'Zeigen' }).click();
  const unlock = page.getByRole('dialog');
  await unlock.getByRole('textbox').fill('falsch');
  await unlock.getByRole('button', { name: 'Zeigen' }).click();
  await expect(unlock.getByText('Das stimmt nicht. Bitte noch einmal.')).toBeVisible();
  await unlock.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(host.getByText('Nachtfalter')).toHaveCount(0);
  // right one → the hidden card is there, with „Sichtbar machen"
  await host.getByRole('button', { name: 'Zeigen' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('hash-own-profiles-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Zeigen' }).click();
  const hiddenHead = host.getByRole('button', { name: /^Nachtfalter/ });
  await expect(hiddenHead).toBeVisible();
  await hiddenHead.click();
  await expect(host.getByText('Versteckt', { exact: true })).toBeVisible();
  await host.getByRole('button', { name: '„Nachtfalter“ sichtbar machen' }).click();
  expect((await store(page)).identities.find((r) => r.id === 'geheim')?.hidden).toBe(false);

  // „Verstecken" on a fresh mount (no secret entered): the card goes.
  await mount(page);
  await host.getByRole('button', { name: /^Leni/ }).click();
  await host.getByRole('button', { name: '„Leni“ verstecken' }).click();
  await expect(host.getByRole('button', { name: /^Leni/ })).toHaveCount(0);
  expect((await store(page)).identities.find((r) => r.id === 'leni')?.hidden).toBe(true);

  // 6.
  const sw = host.getByRole('switch', { name: 'Häusern immer mit meinem Hauptprofil beitreten' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  expect((await store(page)).alwaysMain).toBe('1');
});

test('under 12 there is no section', async ({ page }) => {
  await mount(page, 6);
  await page.waitForTimeout(300);
  await expect(page.locator(HOST).getByText('Deine Profile')).toHaveCount(0);
  await expect(page.locator(HOST).getByText('Lena B.')).toHaveCount(0);
});
