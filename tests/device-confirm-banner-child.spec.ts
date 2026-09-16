import { test, expect, type Page } from '@playwright/test';

/**
 * Geräte-Bestätigung auf dem Zweitgerät eines Kindes (1951a, `2 Mein Konto
 * Modul.md` 2.7.10), am echt gerenderten `DeviceConfirmBanner`.
 *
 * Ein Kind-Konto unter FSK 12 mit Verwalter hat kein eigenes EUDI — das Banner
 * darf dort nichts verlangen, was das Kind nie erfüllen kann: kein EUDI-Wort,
 * kein Bestätigen-Knopf. Stattdessen der Grund und der Verwalter als NAME (P14).
 * Den Server-Riegel misst `signaling-server/device-trust-gate.smoke.mjs` (10–12).
 *
 * Gegenproben am selben Banner: Erwachsener, Kind ab 12, Kind ohne Verwalter —
 * dort bleibt der Knopf. Ohne sie bewiese das Fehlen des Knopfs nichts.
 */

const PAPA = 'AC-1111-2222-3333-4444-5555-6666';
const MAMA = 'AC-7777-8888-9999-AAAA-BBBB-CCCC';

async function mount(page: Page, setup: Record<string, unknown>): Promise<string> {
  await page.goto('/');
  return page.evaluate(async (s) => {
    const m = await import('/tests/device-confirm-banner-child.mount.ts');
    return m.mountBanner(s as never);
  }, setup);
}

const banner = (page: Page) => page.locator('#banner-host');

test('Kind unter 12 mit Verwalter: kein EUDI, kein Knopf, der Verwalter als Name', async ({ page }) => {
  const hint = await mount(page, { isChild: true, fsk: 6, guardians: [PAPA], names: { [PAPA]: 'Papa Tom' } });
  await expect(banner(page)).toContainText('Dieses Gerät ist noch nicht bestätigt');
  await expect(banner(page)).toContainText('wenn dein Verwalter Papa Tom es freigegeben hat');
  await expect(banner(page)).not.toContainText('EUDI');
  await expect(banner(page)).not.toContainText(PAPA);
  await expect(banner(page).getByRole('button')).toHaveCount(0);
  expect(hint).toContain('Papa Tom');
  expect(hint).not.toContain('Knopf');
});

test('Zwei Verwalter: beide Namen', async ({ page }) => {
  await mount(page, { isChild: true, fsk: 0, guardians: [PAPA, MAMA], names: { [PAPA]: 'Papa Tom', [MAMA]: 'Mama Ana' } });
  await expect(banner(page)).toContainText('Papa Tom oder Mama Ana');
  await expect(banner(page).getByRole('button')).toHaveCount(0);
});

test('Verwalter ohne bekannten Namen: keine Kennung, das Rollenwort', async ({ page }) => {
  const hint = await mount(page, { isChild: true, fsk: 0, guardians: [PAPA], names: {} });
  await expect(banner(page)).toContainText('wenn dein Verwalter es freigegeben hat.');
  await expect(banner(page)).not.toContainText(PAPA);
  expect(hint).not.toContain(PAPA);
});

for (const [label, setup] of [
  ['Erwachsener', { isChild: false, fsk: 18, guardians: [], names: {} }],
  ['Kind ab 12', { isChild: true, fsk: 12, guardians: [PAPA], names: { [PAPA]: 'Papa Tom' } }],
  ['Kind ohne Verwalter', { isChild: true, fsk: 6, guardians: [], names: {} }],
] as const) {
  test(`Gegenprobe ${label}: Knopf und EUDI-Text bleiben`, async ({ page }) => {
    const hint = await mount(page, setup);
    await expect(banner(page)).toContainText('EUDI');
    await expect(banner(page).getByRole('button', { name: 'Gerät bestätigen' })).toHaveCount(1);
    expect(hint).toContain('Knopf');
  });
}
