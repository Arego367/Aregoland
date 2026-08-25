/**
 * Das Zuweisungs-Blatt im Kreis zeigt MENSCHEN, nicht Geräte (11.30, 1326b).
 *
 * Der Befund kam mit einem Bild: neben „Ich selbst" stand nochmal „Aras
 * Wilkat", eine Person stand zweimal da, und eine Zeile trug statt eines
 * Namens eine nackte Kennung („AL-64…"). Alle drei kamen aus derselben Stelle
 * — die Liste wurde roh aus `loadGroupMembers()` gebaut, also ein Eintrag pro
 * GERÄT und der Name so, wie er beim Beitritt festgehalten wurde.
 *
 * Der Aufbau steckt alle vier Fallen in EINE Gruppe (`.mount.ts`), damit ein
 * Lauf jeden Weg durch dieselbe Liste misst. Die vierte ist eine Gegenprobe
 * nach unten: ein Mensch, den ich AUSSCHLIESSLICH aus dieser Gruppe kenne,
 * muss seinen Gruppen-Namen behalten. Die app-weite Namens-Kaskade kennt ihn
 * nicht (sie kennt Kontakte, verknüpfte Kinder, geteilte Steckbriefe und
 * 1:1-Chats), und ohne diesen Rückfall hätte das Aufräumen aus einem gut
 * lesbaren Namen ein „Unbekannt" gemacht — eine Verschlimmbesserung, die
 * niemand gemeldet hätte.
 *
 * Läuft als:  npx playwright test tests/kreis-zuweisen-personen.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test';

const HOST = '#zuweisen-host';

/** Was in KEINER Zeile stehen darf — die rohen Kennungen aus dem Aufbau. */
const MEIN_ZWEIT_NAME = 'Aras Wilkat';
const ANNA_ZWEIT = 'AL-64-ANNA-ZWEIT';
const NAMENLOS_ALS_NAME = 'AC-DE-AD-BE-EF';

async function oeffneZuweisung(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/kreis-zuweisen-personen.mount.ts');
    await (m as unknown as { mountKreisMitGruppe: () => Promise<void> }).mountKreisMitGruppe();
  });
  // Die Karte steht schon offen (11.29) — „+ Termin" öffnet das Blatt.
  await page.locator(HOST).locator('button[aria-label*="Termin in"]').first().click();
  const blatt = page.getByRole('dialog').first();
  await expect(blatt).toBeVisible();
  return blatt;
}

/** Die Beschriftungen der Ankreuz-Zeilen, in ihrer Reihenfolge. */
async function zeilen(blatt: Locator): Promise<string[]> {
  return (await blatt.getByRole('checkbox').allInnerTexts()).map((s) => s.trim());
}

test('Eine Zeile je Mensch — mein Zweitgerät ist keine zweite Person', async ({ page }) => {
  const blatt = await oeffneZuweisung(page);

  // „Ich selbst" (5.66) plus GENAU drei Menschen — obwohl sechs Geräte in der
  // Gruppe stehen. Die Zahl allein ist die schärfste Zusicherung hier.
  await expect(blatt.getByRole('checkbox')).toHaveCount(4);
  expect(await zeilen(blatt)).toEqual([
    'Ich selbst',
    'Anna Bergmann',
    'Nur aus der Gruppe',
    'Unbekannt',
  ]);
});

test('Mein eigenes Zweitgerät steht nicht als fremde Person in der Liste', async ({ page }) => {
  const blatt = await oeffneZuweisung(page);

  // Der Name, unter dem mein Zweitgerät der Gruppe beigetreten ist. Er steht
  // weiter in der Mitglieder-Liste — nur eben nicht mehr in dieser Auswahl.
  expect(await zeilen(blatt)).not.toContain(MEIN_ZWEIT_NAME);
  await expect(blatt.getByText(MEIN_ZWEIT_NAME, { exact: false })).toHaveCount(0);
});

test('Zwei Geräte eines Menschen fallen auf eine Zeile zusammen', async ({ page }) => {
  const blatt = await oeffneZuweisung(page);

  // Anna steht mit zwei Geräten in der Gruppe — als Mensch aber genau einmal.
  expect((await zeilen(blatt)).filter((z) => z === 'Anna Bergmann')).toHaveLength(1);
  // Und ihr Zweitgerät taucht nirgends als eigene Kennung auf.
  await expect(blatt.getByText(ANNA_ZWEIT, { exact: false })).toHaveCount(0);
});

test('Eine Geräte-Kennung wird nie als Name gezeigt', async ({ page }) => {
  const blatt = await oeffneZuweisung(page);

  // Sein Eintrag in der Mitglieder-Liste trägt eine Kennung als „Name" (439k/711).
  // Angezeigt wird der Platzhalter — nicht die Kennung.
  await expect(blatt.getByText(NAMENLOS_ALS_NAME, { exact: false })).toHaveCount(0);
  expect(await zeilen(blatt)).toContain('Unbekannt');
});

test('Gegenprobe: wer nur aus der Gruppe bekannt ist, behält seinen Namen', async ({ page }) => {
  const blatt = await oeffneZuweisung(page);

  // Für ihn gibt es weder Kontakt noch Chat noch geteilten Steckbrief — die
  // Mitglieder-Liste ist die einzige Quelle. Fiele sie als Rückfall weg,
  // stünde hier „Unbekannt", und das Aufräumen hätte etwas kaputt gemacht,
  // was vorher ging.
  expect(await zeilen(blatt)).toContain('Nur aus der Gruppe');
});
