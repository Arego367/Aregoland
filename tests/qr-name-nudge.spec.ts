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
 *   1. OHNE Namen steht dort die AL-ID — kein leerer Platz, keine Ermahnung.
 *   2. Sie ist antippbar und führt ins Profil (der Weg, mehr braucht es nicht).
 *   3. Sie trägt einen vorlesbaren Namen und ein Antipp-Ziel ab 44 px (R5).
 *   4. MIT Namen ist alles wie vorher: Name als Überschrift, Nummer darunter,
 *      und kein Stift — wer einen Namen hat, braucht keinen Anstoß.
 *
 * 1101a: Die Geräte-ID stand hier als Rückfall, solange der Server noch keine
 * AL-ID vergeben hatte. Sie ist jetzt intern und steht nirgends mehr in der
 * Oberfläche — dieser Zustand zeigt darum den Hinweis, dass die Kennung noch
 * kommt. Deshalb prüft der Lauf beide Stände getrennt (mit und ohne AL-ID) und
 * hält in beiden fest, dass die Geräte-ID nirgends auf dem Schirm steht.
 *
 * Gegenprobe (rot gesehen): den `displayName ? … : …`-Zweig wieder auf das alte
 * `{displayName && <h2/>}` zurückgedreht → 1/2/3 rot. Die Geräte-ID als Rückfall
 * wieder eingesetzt → die Sicht-Prüfungen rot.
 */

/**
 * Konto mit Stufe (die Mauer soll hier nicht dazwischenfunken) und ohne Namen.
 *
 * `alId` setzt den Stand der Kennung. `/whoami` wird dabei IMMER abgeklemmt:
 * der QR-Bildschirm fragt dort beim Öffnen nach und der Server vergibt die
 * AL-ID beim ersten Kontakt („lazy") — ohne die Sperre entschiede das Rennen
 * zwischen Antwort und Messung, welchen Zustand der Lauf sieht.
 */
async function openQrWithoutName(page: Page, alId?: string): Promise<void> {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    null,
    { timeout: 20_000 },
  );
  await page.evaluate((seedAlId) => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(),
      method: 'eudi', eudiHash: 'qr-name-test',
    }));
    // Namenlos — genau der Zustand, den 1056m möglich macht.
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = '';
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
    localStorage.removeItem('aregoland_profile');
    if (seedAlId) localStorage.setItem('aregoland_al_id', seedAlId);
    else localStorage.removeItem('aregoland_al_id');
  }, alId);
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { timeout: 25_000 });
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'QR-Code' }).click();
}

/** Die Geräte-ID des laufenden Kontos — sie darf nirgends auf dem Schirm stehen. */
async function ownDeviceId(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId ?? '');
}

test('Ohne Namen zeigt der QR-Bildschirm, was das Gegenüber sieht — und führt ins Profil', async ({ page }) => {
  const AL_ID = 'AL-4T8HVZ';
  await openQrWithoutName(page, AL_ID);

  // 1) Der Platz des Namens ist nicht leer: dort steht die Kennung, die das
  //    Gegenüber wirklich sieht — die AL-ID.
  const anstoss = page.getByRole('button', { name: /noch keinen Namen|keine.*Nummer/i });
  await expect(anstoss).toBeVisible({ timeout: 15_000 });
  await expect(anstoss).toContainText(AL_ID);

  // 3) R5: vorlesbarer Name + Antipp-Ziel.
  const box = await stableBoundingBox(anstoss);
  expect(box!.height, 'Antipp-Ziel unter 44 px').toBeGreaterThanOrEqual(44);

  // Und KEINE Ermahnung als sichtbarer Satz — der Zustand trägt sich selbst.
  const rumpf = await page.locator('body').innerText();
  expect(rumpf).not.toContain('trag einen Namen ein');

  // 1101a: die interne Geräte-ID steht nirgends auf diesem Bildschirm.
  expect(rumpf).not.toContain(await ownDeviceId(page));

  // 2) Antippen führt ins Profil, wo der Name hingehört.
  await anstoss.click();
  await expect(page.getByLabel('Vorname')).toBeVisible({ timeout: 15_000 });
});

test('Noch keine AL-ID: der Anstoß bleibt, aber die Geräte-ID springt nicht ein', async ({ page }) => {
  // Konto, das noch nie online war — der Server hat noch keine AL-ID vergeben.
  await openQrWithoutName(page);

  const anstoss = page.getByRole('button', { name: /noch keinen Namen|keine.*Nummer/i });
  await expect(anstoss).toBeVisible({ timeout: 15_000 });
  // Der Weg ins Profil bleibt derselbe — daran hängt der ganze Anstoß.
  const box = await stableBoundingBox(anstoss);
  expect(box!.height, 'Antipp-Ziel unter 44 px').toBeGreaterThanOrEqual(44);

  // Statt der Geräte-ID steht dort der Hinweis, dass die Kennung noch kommt
  // (`profile.idPending`). Geprüft wird die Abwesenheit der ID — der genaue
  // Wortlaut gehört dem CEO und soll diesen Lauf nicht rot machen.
  const geraeteId = await ownDeviceId(page);
  expect(geraeteId, 'Testaufbau ohne Geräte-ID').not.toBe('');
  await expect(anstoss).not.toContainText(geraeteId);
  const rumpf = await page.locator('body').innerText();
  expect(rumpf, 'Geräte-ID steht auf dem QR-Bildschirm').not.toContain(geraeteId);
});

test('Mit Namen bleibt alles wie vorher — kein Anstoß, wo keiner nötig ist', async ({ page }) => {
  const AL_ID = 'AL-6QN2RB';
  await openQrWithoutName(page, AL_ID);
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
  // Name als Überschrift, die AL-ID darunter — und auch hier keine Geräte-ID.
  await expect(page.getByText(AL_ID, { exact: false }).first()).toBeVisible();
  const rumpf = await page.locator('body').innerText();
  expect(rumpf).not.toContain(await ownDeviceId(page));
});
