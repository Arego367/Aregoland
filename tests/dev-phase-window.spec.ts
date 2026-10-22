/**
 * Das Entwicklungs-Fenster (Card 9.7) — auf jeder Stufe da, samt Verweis.
 *
 * Das FENSTER steht auf jeder Stufe: wer einen Bezahl-Knopf sieht, soll auch die
 * Ansage sehen. Der VERWEIS „Aregoland unterstützen" hing bis 2948g an einer
 * eigenen Spenden-Stufe (12). Aras hat sie aufgehoben — wer spenden will, darf
 * es; die Kachel steht bei 0. Geprüft wird darum an 6 UND 18: der Verweis steht
 * beide Male, und nirgends steht ein Alter.
 *
 * Und was nie im Fenster steht, auf keiner Stufe: IBAN, Empfänger, QR. Die
 * Spenden-Daten stehen im Geld-Bereich; das Fenster zeigt nur hin.
 *
 * Die Dialog-Fläche liegt als Portal am Dokument-Rumpf, nicht im Host — darum
 * wird an `role="dialog"` gemessen.
 */

import { test, expect, type Page } from '@playwright/test';

import { DONATION_IBAN, DONATION_RECIPIENT } from '../src/app/lib/donation';

const TEXT = 'Aregoland ist in der Entwicklungsphase, und solange sie läuft, ist alles kostenlos.';

async function openWindow(page: Page, level: number, inMoney = false) {
  await page.goto('/');
  await page.evaluate(async ([lvl, money]) => {
    const m = await import('/tests/dev-phase-window.mount.ts');
    await m.mountDevPhaseWindow(lvl, money);
  }, [level, inMoney] as const);
  const dialog = page.getByRole('dialog', { name: 'Zurzeit kostet es nichts' });
  // Anker vor jedem „steht nicht da": ohne ihn wäre jede Abwesenheit an einem
  // noch leeren Schirm trivial wahr.
  await expect(dialog, 'das Fenster muss mit seinem Titel stehen').toBeVisible();
  return dialog;
}

for (const level of [6, 18]) {
  test(`FSK ${level}: Fenster mit Ansage, „Weiter" und dem Verweis`, async ({ page }) => {
    const dialog = await openWindow(page, level);
    const text = await dialog.innerText();

    expect(text, 'die Ansage steht auf jeder Stufe').toContain(TEXT);
    await expect(dialog.getByRole('button', { name: 'Weiter', exact: true })).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Aregoland unterstützen' }),
      'keine Spenden-Schranke mehr (2948g): der Verweis steht auf jeder Stufe',
    ).toBeVisible();

    const klein = text.toLowerCase();
    for (const wort of ['ab 12', 'ab 16', 'ab 18', 'gesperrt', 'dein alter', 'zu jung']) {
      expect(klein, `„${wort}" wäre eine Alters-Begründung`).not.toContain(wort);
    }
    expect(text, 'keine Spenden-Daten im Fenster').not.toContain(DONATION_IBAN);
    expect(text, 'kein Empfänger im Fenster').not.toContain(DONATION_RECIPIENT);
    await expect(dialog.locator('[role="img"] svg'), 'kein QR im Fenster').toHaveCount(0);
  });
}

test('„Weiter" lässt die Sache weiterlaufen', async ({ page }) => {
  const dialog = await openWindow(page, 6);
  await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
  expect(await page.evaluate(() => window.__devWindow))
    .toEqual({ continued: 1, closed: 0, openMoney: 0, openSupport: 0 });
});

test('der Verweis schließt das Fenster und springt in den Geld-Bereich', async ({ page }) => {
  const dialog = await openWindow(page, 6);
  await dialog.getByRole('button', { name: 'Aregoland unterstützen' }).click();
  expect(await page.evaluate(() => window.__devWindow))
    .toEqual({ continued: 0, closed: 1, openMoney: 1, openSupport: 0 });
});

test('im Geld-Bereich öffnet der Verweis die Spenden-Karte, kein zweiter Sprung (3527)', async ({ page }) => {
  const dialog = await openWindow(page, 6, true);
  await dialog.getByRole('button', { name: 'Aregoland unterstützen' }).click();
  expect(await page.evaluate(() => window.__devWindow))
    .toEqual({ continued: 0, closed: 1, openMoney: 0, openSupport: 1 });
});
