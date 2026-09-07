import { test, expect } from '@playwright/test';
import { nimmFskWahl } from './fsk-choice-step';

/**
 * Die FSK-0-Mauer muss einen Ausgang haben (Aufgabe 1056n).
 *
 * Seit 1056m kommt jeder in die App — aber auf FSK 0. Kontakte hinzufügen,
 * suchen und Häusern beitreten bleiben zu (P1). Ohne einen Hinweis, der sagt WAS
 * fehlt und WIE es kommt, wäre das nur die alte Sackgasse an späterer Stelle.
 * Aras' Wort zum abgeschafften Warte-Bildschirm: „warten auf NICHTS, weil keiner
 * bekommt Info das da einer online ist."
 *
 * Geprüft wird darum genau das, was dem Warte-Bildschirm gefehlt hat:
 *
 * 1. AN DER MAUER STEHT ETWAS. Wer auf FSK 0 „Kontakt hinzufügen" öffnet, liest
 *    einen Satz, was fehlt — nicht das alte „Bestätige zuerst dein Konto"
 *    (das kann seit 1056b niemand mehr selbst).
 *
 * 2. DIE KENNUNG STEHT DABEI. Ohne sie weiß niemand, wen er freischalten soll.
 *
 * 3. ES GIBT EINE GEGENSTELLE. Der Knopf führt in den Support-Chat — was dort
 *    geschrieben wird, landet als Ticket bei uns. Der Hilfe-Bereich darf für ein
 *    FSK-0-Konto also NICHT zu sein; genau das war die Frage im Auftrag.
 *
 * 4. DER HINWEIS VERSCHWINDET WIEDER, sobald das Konto eine Stufe hat — er darf
 *    nur dort stehen, wo gerade wirklich eine Mauer ist.
 *
 * Gegenproben (Quelltext gebrochen, jedes Mal rot, zurückgebaut grün):
 *   • `VerifyWallNotice` aus `AddContactScreen` entfernt → 1/2/3 rot.
 *   • Das `if (!isAccountUnverified()) return null` im Bauteil gestrichen → 4 rot.
 */

/** Frisches Konto anlegen und drin sein — der Weg aus 1056m. */
async function freshAccount(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await nimmFskWahl(page); // 1714: dritter Schritt des Eingangs
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });
}

async function openAddContact(page: import('@playwright/test').Page) {
  await page.getByTestId('dashboard-tile-menschen').click();
  // Die Seiten-Aktionen liegen im Kopf hinter „Menü" (AppHeader `actions`).
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Kontakt hinzufügen' }).click();
}

test.describe('FSK-0-Mauer', () => {
  test('zeigt den Weg nach draußen — Satz, Kennung, Knopf', async ({ page }) => {
    await freshAccount(page);
    await openAddContact(page);

    // 1) Der Satz sagt, was fehlt — und NICHT mehr „bestätige selbst".
    const hinweis = page.getByText('müssen wir einmal dein Alter prüfen');
    await expect(hinweis).toBeVisible({ timeout: 15_000 });
    const rumpf = await page.locator('body').innerText();
    expect(rumpf).not.toContain('Bestätige zuerst dein Konto');

    // 2) Die Kennung steht dabei — ohne sie weiß niemand, wen er freischalten soll.
    const kennung = await page.evaluate(() =>
      localStorage.getItem('aregoland_al_id')
      ?? JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId ?? null);
    expect(kennung, 'Konto ohne jede Kennung — dann ist der Hinweis wertlos').toBeTruthy();
    await expect(page.getByText(kennung as string, { exact: false }).first()).toBeVisible();

    // 3) Der Knopf ist da, groß genug (EAA) und führt in den Support-Chat.
    const knopf = page.getByRole('button', { name: 'Uns schreiben' });
    await expect(knopf).toBeVisible();
    const box = await knopf.boundingBox();
    expect(box!.height, 'Touch-Ziel unter 44 px (R5)').toBeGreaterThanOrEqual(44);

    await knopf.click();
    // Der Hilfe-Bereich ist für ein FSK-0-Konto offen — sonst wäre der Weg nach
    // draußen zu und der Mensch säße wirklich fest.
    await expect(page.getByText('Support-Chat').first()).toBeVisible({ timeout: 15_000 });
  });

  test('verschwindet, sobald das Konto eine Stufe hat', async ({ page }) => {
    await freshAccount(page);

    // Server-Wahrheit nachstellen: eine gesetzte Stufe (so, wie sie nach der
    // Hand-Freischaltung ankommt).
    await page.evaluate(() => {
      localStorage.setItem('aregoland_fsk', JSON.stringify({
        level: 18, verified: true, verifiedAt: new Date().toISOString(),
        method: 'eudi', eudiHash: 'wall-test',
      }));
    });
    await page.reload();
    await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });
    await openAddContact(page);

    await expect(page.getByText('müssen wir einmal dein Alter prüfen')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Uns schreiben' })).toHaveCount(0);
  });
});
