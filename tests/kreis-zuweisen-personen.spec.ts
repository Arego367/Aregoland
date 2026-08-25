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

type Variante = 'spitzname' | 'kontaktAmZweitgeraet';

async function oeffneZuweisung(page: Page, variante?: Variante): Promise<Locator> {
  await page.goto('/');
  await page.evaluate(async (v) => {
    const m = await import('/tests/kreis-zuweisen-personen.mount.ts');
    await (m as unknown as { mountKreisMitGruppe: (v?: string) => Promise<void> }).mountKreisMitGruppe(v);
  }, variante);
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

// ── Umbenennen gilt für mich, nicht für alle (1326d) ───────────────────────
// Aras' Regel: „in der Gruppe darf jeder den Anderen umbenennen, aber für sich
// selbst, nicht für alle … von Kontakt der bei einem liegt." Genau das leistet
// die Namens-Kaskade — hier wird belegt, dass sie in dieser Liste auch greift.

test('Mein eigener Spitzname schlägt den Namen, den die Gruppe kennt', async ({ page }) => {
  const blatt = await oeffneZuweisung(page, 'spitzname');

  // In meiner Kontakt-Liste heisst sie „Emi" — also steht das hier, obwohl die
  // Gruppe sie als „Anna Bergmann" führt. Rein lokal: gesendet wird der
  // Spitzname nie (732).
  expect(await zeilen(blatt)).toContain('Emi');
  expect(await zeilen(blatt)).not.toContain('Anna Bergmann');
  // Und sie bleibt EIN Mensch — das Umbenennen darf die Faltung nicht lösen.
  await expect(blatt.getByRole('checkbox')).toHaveCount(4);
});

test('Der Name wird am Menschen gesucht, nicht an einer einzelnen Kennung', async ({ page }) => {
  const blatt = await oeffneZuweisung(page, 'kontaktAmZweitgeraet');

  // Ich habe Anna über ihr ZWEITgerät aufgenommen; ihre kanonische Kennung
  // (das Hauptgerät) kennt bei mir niemand. Würde nur diese eine Kennung
  // gefragt, fiele die Zeile auf den Namen aus der Mitglieder-Liste zurück —
  // oder, wenn dort nichts Brauchbares steht, auf „Unbekannt".
  expect(await zeilen(blatt)).toContain('Anna Bergmann');
  await expect(blatt.getByRole('checkbox')).toHaveCount(4);
});
