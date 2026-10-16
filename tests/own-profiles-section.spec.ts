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
 *   7. under 12 the section is not there;
 *   8. (3301 U1b) „Hauptprofil in diesem Haus zeigen" and „In einem Haus
 *      verwenden" ask first and say plainly that THIS Haus will see both names
 *      are one person (CEO 3301cl); a swap waiting for its Haus, or refused by
 *      it, is what the card says, and then it offers no swap;
 *   9. (3301 U2) „Neues Profil" from 12: the Häuser with the main profile to
 *      choose from (none = ready, a choice shows the link hint), the nickname,
 *      and „Vom Hauptprofil übernehmen" with ONLY picture, name and status
 *      (Aras 3301da) — a field the main profile has not is off; what is taken
 *      lands on the new profile's record;
 *  10. (3301 U5) a profile that left its Haus says „Haus verlassen · <Haus>"
 *      and „Haus verlassen am …"; 6 months on, „Brauchst du „<Spitzname>" aus
 *      „<Haus>" noch?" with „Behalten" (asked once — gone for good) and
 *      „Löschen" (the two-step delete).
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const HOST = '#own-profiles-host';

async function mount(page: Page, level = 18, pending?: unknown[], realKeys = false, leftProfile = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([lv, p, rk, lp]) => {
    const m = await import('/tests/own-profiles-section.mount.ts');
    await m.mountOwnProfiles(lv as number, p as unknown[] | undefined, { realKeys: rk as boolean, leftProfile: lp as boolean });
  }, [level, pending, realKeys, leftProfile] as const);
}

async function store(page: Page) {
  return page.evaluate(async () => (await import('/tests/own-profiles-section.mount.ts')).storeState());
}

test('cards, status, main-profile line, card change, hidden, setting', async ({ page }) => {
  test.setTimeout(90_000);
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

  // 5. wrong secret → nothing (the open card closed first: the mount does not scroll)
  await host.getByRole('button', { name: /^Lena vom Sonnenweg/ }).click();
  await host.getByRole('button', { name: 'Zeigen', exact: true }).click();
  const unlock = page.getByRole('dialog');
  await unlock.getByRole('textbox').fill('falsch');
  await unlock.getByRole('button', { name: 'Zeigen', exact: true }).click();
  await expect(unlock.getByText('Das stimmt nicht. Bitte noch einmal.')).toBeVisible();
  await unlock.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(host.getByText('Nachtfalter')).toHaveCount(0);
  // right one → the hidden card is there, with „Sichtbar machen"
  await host.getByRole('button', { name: 'Zeigen', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('hash-own-profiles-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Zeigen', exact: true }).click();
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

test('swap rows ask first and name the link; waiting and refused states', async ({ page }) => {
  test.setTimeout(90_000);
  await mount(page);
  const host = page.locator(HOST);
  // „Hauptprofil in diesem Haus zeigen"
  await host.getByRole('button', { name: /^Lena B\./ }).click();
  await host.getByRole('button', { name: 'Hauptprofil in „Sonnenweg“ zeigen' }).click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dlg.getByText('Hauptprofil in „Sonnenweg“ zeigen?')).toBeVisible();
  await expect(dlg.getByText(/Was sie schon gesehen haben, lässt sich nicht zurücknehmen\./)).toBeVisible();
  await expect(dlg.getByText('Das Haus „Sonnenweg“ sieht danach, dass „Lena B.“ und „Lena Brandt“ dieselbe Person sind. In deinen anderen Häusern erfährt das niemand.')).toBeVisible();
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();

  // „In einem Haus verwenden"
  await host.getByRole('button', { name: /^Leni/ }).click();
  await host.getByRole('button', { name: '„Leni“ in einem Haus verwenden' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('„Leni“ in einem Haus verwenden').first()).toBeVisible();
  const use = sheet.getByRole('button', { name: 'Verwenden', exact: true });
  await expect(use).toBeDisabled();
  await expect(sheet.getByText('Mondschein')).toHaveCount(0);
  await sheet.getByText('Lauftreff Ost', { exact: true }).click();
  await expect(use).toBeEnabled();
  await expect(sheet.getByText('Das Haus „Lauftreff Ost“ sieht danach, dass „Lena Brandt“ und „Leni“ dieselbe Person sind. In deinen anderen Häusern erfährt das niemand.')).toBeVisible();

  // waiting / refused
  const at = Date.now();
  const stmt = (old: string, next: string, space: string) => ({ kind: 'space-member-continue', v: 1, space_id: space, at, old: { device_id: old }, next: { device_id: next }, next_name: 'x' });
  await mount(page, 18, [
    { spaceId: 'space-sonnenweg', toIdentityId: null, message: stmt('AC-PIA', 'AC-PAGE', 'space-sonnenweg') },
    { spaceId: 'space-lauftreff', toIdentityId: 'leni', message: stmt('AC-PAGE', 'AC-LENI', 'space-lauftreff'), refused: 'blocked' },
  ]);
  await host.getByRole('button', { name: /^Lena B\./ }).click();
  await expect(host.getByText('Wartet auf das Haus „Sonnenweg“')).toBeVisible();
  await expect(host.getByText('Sobald das Haus es annimmt, sieht es dich mit deinem Hauptprofil.')).toBeVisible();
  await expect(host.getByRole('button', { name: 'Hauptprofil in „Sonnenweg“ zeigen' })).toHaveCount(0);
  await host.getByRole('button', { name: /^Leni/ }).click();
  await expect(host.getByText('Das Haus „Lauftreff Ost“ hat nicht gewechselt')).toBeVisible();
  await expect(host.getByText('Für dich gilt dort gerade eine Sperre. Solange sie läuft, geht das nicht.')).toBeVisible();
  await host.getByRole('button', { name: 'Verstanden' }).click();
  await expect(host.getByText('Das Haus „Lauftreff Ost“ hat nicht gewechselt')).toHaveCount(0);
  await expect(host.getByRole('button', { name: '„Leni“ in einem Haus verwenden' })).toBeVisible();
});

test('new profile sheet: Haus choice, nickname, take-over of picture, name, status', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/identity/separate', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, al_id: 'AL-NEU-3301' }) }));
  await mount(page, 12, undefined, true);
  const host = page.locator(HOST);
  await host.getByRole('button', { name: 'Erstellen', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Neues Profil', { exact: true }).first()).toBeVisible();
  await expect(sheet.getByText('Für welches Haus?')).toBeVisible();
  await expect(sheet.getByText('Elternrat Klasse 4b')).toBeVisible();
  await expect(sheet.getByText('Sonnenweg')).toHaveCount(0);
  await sheet.getByText('Lauftreff Ost', { exact: true }).click();
  await expect(sheet.getByText(/Das Haus „Lauftreff Ost“ sieht danach, dass „Lena Brandt“ und/)).toBeVisible();
  await sheet.getByText('Lauftreff Ost', { exact: true }).click(); // again: no Haus — the profile lies ready
  await expect(sheet.getByText(/Das Haus „Lauftreff Ost“ sieht danach/)).toHaveCount(0);
  await sheet.getByRole('textbox', { name: 'Spitzname' }).fill('Lenchen');
  await sheet.getByRole('button', { name: /Vom Hauptprofil übernehmen/ }).click();
  await expect(sheet.getByText('Adressen')).toHaveCount(0);
  const avatarSw = sheet.getByRole('switch', { name: 'Profilbild' });
  await expect(avatarSw).toBeDisabled();
  await sheet.getByRole('switch', { name: 'Vor- und Nachname' }).click();
  await sheet.getByRole('switch', { name: 'Info / Status' }).click();
  await expect(sheet.getByText('2 Angaben')).toBeVisible();
  await sheet.getByRole('button', { name: 'Erstellen', exact: true }).click();
  await expect(host.getByRole('button', { name: /^Lenchen/ })).toBeVisible();
  await expect(host.getByRole('button', { name: /^Lenchen liegt bereit/ })).toBeVisible();
  const rec = (await store(page)).identities.find((r) => r.nickname === 'Lenchen') as { fields?: Record<string, string>; avatar?: string | null; alId?: string } | undefined;
  expect(rec?.fields).toEqual({ firstName: 'Lena', lastName: 'Brandt', status: 'Gärtnerin' });
  expect(rec?.avatar ?? null).toBeNull();
  expect(rec?.alId).toBe('AL-NEU-3301');
});

test('left profile: card state, the question once, delete goes through the two steps', async ({ page }) => {
  test.setTimeout(90_000);
  await mount(page, 18, undefined, false, true);
  const host = page.locator(HOST);
  await expect(host.getByText('Brauchst du „Lena G.“ aus „Gartenverein Nord“ noch?')).toBeVisible();
  await expect(host.getByText(/^Seit [67] Monaten nicht benutzt\. Es bleibt, bis du es löschst\.$/)).toBeVisible();
  await expect(host.getByText('Haus verlassen · Gartenverein Nord')).toBeVisible();
  await host.getByRole('button', { name: /^Lena G\./ }).click();
  await expect(host.getByText(/^Haus verlassen am /)).toBeVisible();
  await expect(host.getByText('Das Profil bleibt, bis du es löschst.')).toBeVisible();
  // „Löschen" opens the ordinary two-step delete; cancel it.
  await host.getByRole('button', { name: 'Löschen', exact: true }).first().click();
  await expect(page.getByText('Profil „Lena G.“ löschen?')).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).first().click();
  // „Behalten" ends it for good.
  await host.getByRole('button', { name: 'Behalten' }).click();
  await expect(host.getByText(/Brauchst du/)).toHaveCount(0);
  expect((await store(page)).identities.find((r) => r.id === 'garten')?.keptAt).toBeTruthy();
});
