import { test, expect, type Page } from '@playwright/test';

/**
 * The profile part of the join dialog (3301 U3, sheet Profile-3217 ways 2/3):
 *   1. „Hauptprofil verwenden" is OFF by default and says what the Haus sees;
 *      on, it names the main profile and the choice goes away;
 *   2. off: „Mit welchem Profil?" = „Neues Profil" (default, with the nickname
 *      field) or a ready profile — never one in a Haus, never a hidden one;
 *   3. where no profile can be made, only the ready ones stand;
 *   4. with „immer mit dem Hauptprofil" there is no switch, only the sentence.
 */
const HOST = '#join-choice-host';

async function mount(page: Page, alwaysMain: boolean, canCreate: boolean) {
  await page.goto('/');
  await page.evaluate(async ([a, c]) => {
    const m = await import('/tests/join-profile-choice.mount.ts');
    await m.mountJoinChoice(a as boolean, c as boolean);
  }, [alwaysMain, canCreate] as const);
}
const choice = (page: Page) => page.evaluate(async () => (await import('/tests/join-profile-choice.mount.ts')).choiceNow());

test('switch, choice, nickname', async ({ page }) => {
  await mount(page, false, true);
  const host = page.locator(HOST);
  const sw = host.getByRole('switch', { name: 'Hauptprofil verwenden' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(host.getByText('Aus: Das Haus sieht ein eigenes Profil mit eigener AL-ID, nicht dein Hauptprofil.')).toBeVisible();
  await expect(host.getByText('Mit welchem Profil?')).toBeVisible();
  await expect(host.getByText('Neues Profil', { exact: true })).toBeVisible();
  await expect(host.getByText('Leni', { exact: true })).toBeVisible();
  await expect(host.getByText('Lena B.')).toHaveCount(0);
  await expect(host.getByText('Nachtfalter')).toHaveCount(0);
  const nick = host.getByRole('textbox', { name: 'Dein Spitzname in diesem Haus' });
  await expect(nick).toHaveAttribute('placeholder', 'z. B. Lena');
  await nick.fill('Lenchen');
  expect(await choice(page)).toEqual({ useMain: false, pick: 'neu', nick: 'Lenchen' });
  await host.getByText('Leni', { exact: true }).click();
  await expect(nick).toHaveCount(0);
  expect((await choice(page)).pick).toBe('leni');
  await sw.click();
  await expect(host.getByText('Das Haus sieht dein Hauptprofil: Lena Brandt · AL-LENA-0001')).toBeVisible();
  await expect(host.getByText('Mit welchem Profil?')).toHaveCount(0);
  expect((await choice(page)).useMain).toBe(true);
});

test('without making a profile only the ready one; the setting leaves only the sentence', async ({ page }) => {
  await mount(page, false, false);
  const host = page.locator(HOST);
  await expect(host.getByText('Neues Profil', { exact: true })).toHaveCount(0);
  await expect(host.getByRole('textbox')).toHaveCount(0);
  await mount(page, true, true);
  await expect(page.locator(HOST).getByText('Mit deinem Hauptprofil — so ist es bei deinem Profil eingestellt.')).toBeVisible();
  await expect(page.locator(HOST).getByRole('switch')).toHaveCount(0);
});
