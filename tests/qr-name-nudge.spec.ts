import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Der Anstoß zum Namen sitzt am QR-Bildschirm (Aufgabe 1056u).
 *
 * Seit 1056m ist der Name keine Schranke mehr beim Erst-Start — er darf fehlen.
 * Ticket #89 sagt, warum das trotzdem zählt: „der Betroffene merkt es selbst nie
 * — bei IHM steht sein Name nirgends im Weg." Genau EINE Stelle widerlegt das:
 * der Bildschirm, den er einem anderen Menschen hinhält.
 *
 * Der CEO hat dabei die Form vorgegeben (1056u): **kein Hinweis-Satz.** „Ein Satz
 * ‚übrigens, trag mal einen Namen ein' ist wieder Text, den Aras gerade
 * rausgeworfen hat. Zeig ihm stattdessen was sein Gegenüber sieht … nur soll es
 * ein Zustand sein, den er abliest, keine Ermahnung, die er wegtippt."
 *
 * Geprüft wird darum:
 *   1. OHNE Namen steht dort die Nummer — kein leerer Platz, keine Ermahnung.
 *   2. Sie ist antippbar und führt ins Profil (der Weg, mehr braucht es nicht).
 *   3. Sie trägt einen vorlesbaren Namen und ein Antipp-Ziel ab 44 px (R5).
 *   4. MIT Namen ist alles wie vorher: Name als Überschrift, Nummer darunter,
 *      und kein Stift — wer einen Namen hat, braucht keinen Anstoß.
 *
 * Gegenprobe (rot gesehen): den `displayName ? … : …`-Zweig wieder auf das alte
 * `{displayName && <h2/>}` zurückgedreht → 1/2/3 rot.
 */

/** Konto mit Stufe (die Mauer soll hier nicht dazwischenfunken) und ohne Namen. */
async function openQrWithoutName(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    null,
    { timeout: 20_000 },
  );
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(),
      method: 'eudi', eudiHash: 'qr-name-test',
    }));
    // Namenlos — genau der Zustand, den 1056m möglich macht.
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = '';
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
    localStorage.removeItem('aregoland_profile');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { timeout: 25_000 });
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'QR-Code' }).click();
}

test('Ohne Namen zeigt der QR-Bildschirm, was das Gegenüber sieht — und führt ins Profil', async ({ page }) => {
  await openQrWithoutName(page);

  // 1) Der Platz des Namens ist nicht leer: dort steht die Kennung.
  const anstoss = page.getByRole('button', { name: /noch keinen Namen|keine.*Nummer/i });
  await expect(anstoss).toBeVisible({ timeout: 15_000 });

  // Es ist wirklich die eigene Kennung — kein erfundener Platzhalter.
  const kennung = await page.evaluate(() =>
    localStorage.getItem('aregoland_al_id')
    ?? JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId ?? '');
  if (kennung) await expect(anstoss).toContainText(kennung.slice(0, 6));

  // 3) R5: vorlesbarer Name + Antipp-Ziel.
  const box = await stableBoundingBox(anstoss);
  expect(box!.height, 'Antipp-Ziel unter 44 px').toBeGreaterThanOrEqual(44);

  // Und KEINE Ermahnung als sichtbarer Satz — der Zustand trägt sich selbst.
  const rumpf = await page.locator('body').innerText();
  expect(rumpf).not.toContain('trag einen Namen ein');

  // 2) Antippen führt ins Profil, wo der Name hingehört.
  await anstoss.click();
  await expect(page.getByLabel('Vorname')).toBeVisible({ timeout: 15_000 });
});

test('Mit Namen bleibt alles wie vorher — kein Anstoß, wo keiner nötig ist', async ({ page }) => {
  await openQrWithoutName(page);
  await page.evaluate(() => {
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = 'Fremder Tester';
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { timeout: 25_000 });
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'QR-Code' }).click();

  await expect(page.getByRole('heading', { name: 'Fremder Tester' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: /noch keinen Namen/i })).toHaveCount(0);
});
