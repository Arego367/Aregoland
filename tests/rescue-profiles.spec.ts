/**
 * 2941at — what Aras chose in 2941as, checked on the rendered screen.
 *
 *  1. „Lokal löschen" with other profiles on the device: the rescue lists
 *     every profile with a tick, all ticked; the split-off one says it is gone
 *     for good without a backup; the main button is „Alle sichern", the
 *     destructive one below is „Ohne Sicherung löschen". Unticking one makes
 *     the main button „Auswahl sichern".
 *  2. Counter-check: with the active profile alone the step stays as before —
 *     no list, „Archiv herunterladen".
 *  3. The account anchor on the FSK page is masked until the eye is tapped.
 *
 * Not in the deploy gate; run on its own with
 * `npx playwright test tests/rescue-profiles.spec.ts`. The archive itself (one
 * folder per sleeping profile, media shared) is held by
 * `tests/gdpr-export.smoke.mjs`.
 */
import { test, expect } from '@playwright/test';

test('several profiles: one list, all ticked, one archive', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/rescue-profiles.mount.ts');
    await m.mountRescue(2);
  });
  const rows = page.getByRole('checkbox');
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('checkbox', { name: 'Anna (aktiv)' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('checkbox', { name: 'Arbeit (schlafend)' })).toHaveAttribute('aria-checked', 'true');
  const split = page.getByRole('checkbox', { name: /Anna Verein, abgetrennt/ });
  await expect(split).toHaveAttribute('aria-checked', 'true');
  await expect(split).toContainText('für immer weg');
  await expect(page.getByRole('button', { name: 'Alle sichern' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ohne Sicherung löschen' })).toBeVisible();

  await page.getByRole('checkbox', { name: 'Arbeit (schlafend)' }).click();
  await expect(page.getByRole('button', { name: 'Auswahl sichern' })).toBeVisible();
  await expect(page.getByText('2 von 3 Profilen')).toBeVisible();
});

test('2941bj: „gesichert" only while every ticked profile is in the file', async ({ page }) => {
  // The app boots behind the rig and, seeing several profiles, may put its
  // profile picker over the dialog at any moment. Keeping the active profile
  // only closes it.
  const picker = page.getByRole('dialog', { name: 'Profil wählen' });
  await page.addLocatorHandler(picker, async () => {
    await picker.getByRole('button', { name: /^Anna Zuletzt aktiv/ }).click();
    await expect(picker).toHaveCount(0);
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/rescue-profiles.mount.ts');
    await m.mountRescue(2);
  });
  // Save with the split-off profile unticked …
  await page.getByRole('checkbox', { name: /Anna Verein, abgetrennt/ }).click();
  await page.getByRole('button', { name: 'Auswahl sichern' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportieren' }).click();
  await download;
  await expect(page.getByText(/Dein Archiv ist fertig/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeVisible();
  // … then tick it: it is in no file, so no „fertig" and no plain „Weiter".
  await page.getByRole('checkbox', { name: /Anna Verein, abgetrennt/ }).click();
  await expect(page.getByText(/Dein Archiv ist fertig/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ohne Sicherung löschen' })).toBeVisible();
  // Unticking it again: everything ticked is saved — „fertig" is true again.
  await page.getByRole('checkbox', { name: /Anna Verein, abgetrennt/ }).click();
  await expect(page.getByText(/Dein Archiv ist fertig/)).toBeVisible();
  // Saved with everything ticked, then closed and opened again (the dialog
  // stays mounted): that opening has saved nothing yet.
  await page.getByRole('checkbox', { name: /Anna Verein, abgetrennt/ }).click();
  await page.getByRole('button', { name: 'Alle sichern' }).click();
  const second = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportieren' }).click();
  await second;
  await expect(page.getByText(/Dein Archiv ist fertig/)).toBeVisible();
  await page.evaluate(() => (window as unknown as { __rescueReopen: () => Promise<void> }).__rescueReopen());
  await expect(page.getByText(/Dein Archiv ist fertig/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ohne Sicherung löschen' })).toBeVisible();
});

test('the active profile alone: the step as before', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/rescue-profiles.mount.ts');
    await m.mountRescue(0);
  });
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Archiv herunterladen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Weiter ohne Sicherung' })).toBeVisible();
});

test('the account anchor is masked until the eye is tapped', async ({ page }) => {
  const hash = 'ANKER-2941-SICHTBAR-NUR-AUF-TIPP';
  await page.goto('/');
  await page.evaluate(async (h) => {
    const m = await import('/tests/rescue-profiles.mount.ts');
    await m.mountAnchor(h);
  }, hash);
  await page.getByText('Konto-Anker', { exact: true }).first().click();
  const field = page.getByLabel('Konto-Anker');
  await expect(field).toHaveAttribute('type', 'password');
  await expect(field).toHaveValue(hash);
  await expect(page.getByText(hash)).toHaveCount(0);
  await page.getByRole('button', { name: 'Passwort anzeigen' }).click();
  await expect(field).toHaveAttribute('type', 'text');
});
