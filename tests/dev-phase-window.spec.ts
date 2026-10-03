/**
 * Das Entwicklungs-Fenster (Card 9.7) — für jede Stufe da, der Verweis darin
 * erst ab `money:donate`.
 *
 * Das FENSTER steht auf jeder Stufe: wer einen Bezahl-Knopf sieht, soll auch die
 * Ansage sehen. Der VERWEIS „Aregoland unterstützen" hängt an `money:donate`
 * (12), nicht an der Kachel (0): unter 12 ist der Geld-Bereich offen, der
 * Spenden-Teil darin nicht — der Verweis führte auf einen Schirm, auf dem man
 * nichts unterstützen kann. Unter 12 fehlt die Zeile darum ganz, und es steht
 * kein Alter und kein Grund an ihrer Stelle (Katalog-Regel 1, 0.1.34).
 *
 * Gegenprobe liegt auf 12, nicht auf 18 — sie nagelt die Grenze fest, wo sie
 * steht.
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

async function openWindow(page: Page, level: number) {
  await page.goto('/');
  await page.evaluate(async (lvl) => {
    const m = await import('/tests/dev-phase-window.mount.ts');
    await m.mountDevPhaseWindow(lvl);
  }, level);
  const dialog = page.getByRole('dialog', { name: 'Zurzeit kostet es nichts' });
  // Anker vor jedem „steht nicht da": ohne ihn wäre jede Abwesenheit an einem
  // noch leeren Schirm trivial wahr.
  await expect(dialog, 'das Fenster muss mit seinem Titel stehen').toBeVisible();
  return dialog;
}

test('FSK 6: Fenster mit Ansage und „Weiter", ohne den Verweis', async ({ page }) => {
  const dialog = await openWindow(page, 6);
  const text = await dialog.innerText();

  expect(text, 'die Ansage steht auf jeder Stufe').toContain(TEXT);
  await expect(dialog.getByRole('button', { name: 'Weiter', exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Aregoland unterstützen' }),
    'unter 12 führte der Verweis auf einen Schirm ohne Spende',
  ).toHaveCount(0);

  const klein = text.toLowerCase();
  for (const wort of ['ab 12', 'ab 16', 'ab 18', 'gesperrt', 'dein alter', 'zu jung']) {
    expect(klein, `„${wort}" wäre eine Alters-Begründung`).not.toContain(wort);
  }
  expect(text).not.toContain(DONATION_IBAN);
  expect(text).not.toContain(DONATION_RECIPIENT);

  await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
  expect(await page.evaluate(() => window.__devWindow), '„Weiter" lässt die Sache weiterlaufen')
    .toEqual({ continued: 1, closed: 0, openMoney: 0 });
});

test('FSK 12: der Verweis steht da und springt in den Geld-Bereich', async ({ page }) => {
  const dialog = await openWindow(page, 12);
  const link = dialog.getByRole('button', { name: 'Aregoland unterstützen' });
  await expect(link, 'ab 12 gehört der Verweis dazu').toBeVisible();

  const text = await dialog.innerText();
  expect(text, 'keine Spenden-Daten im Fenster').not.toContain(DONATION_IBAN);
  expect(text, 'kein Empfänger im Fenster').not.toContain(DONATION_RECIPIENT);
  await expect(dialog.locator('[role="img"] svg'), 'kein QR im Fenster').toHaveCount(0);

  await link.click();
  expect(await page.evaluate(() => window.__devWindow), 'der Verweis schließt das Fenster und springt')
    .toEqual({ continued: 0, closed: 1, openMoney: 1 });
});
