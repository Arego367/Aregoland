/**
 * 1714gz — Die Status-Karte sagt, WOHER die Stufe kommt, nicht dass sie geprüft
 * wäre.
 *
 * Der Fall (Befund des Designers): unter freier Wahl setzt `applySelfChosenFsk`
 * `verified: level > 0`. Wer 18 antippt, war ab da „verifiziert" — mit
 * Haken-Schild in Akzentfarbe, und zwei Zeilen darunter stand im selben Bild
 * „deine Stufe ist Selbstauskunft, keine Alters-Prüfung". Die Karte behauptete
 * eine Prüfung, die es nicht gab (**P16** , **S7** ).
 *
 * Was dieser Lauf festnagelt, ist nicht ein Wortlaut, sondern die BEZIEHUNG
 * zwischen `method` und dem, was der Mensch liest: jede Herkunft bekommt ihren
 * eigenen Satz, und der Haken auf dem Schild bleibt `eudi` vorbehalten. Die
 * Wortlaute liest der Lauf aus `de.json`, statt sie einzutippen — der Designer
 * darf umformulieren, ohne dass etwas rot wird; rot wird nur, wenn zwei
 * Herkünfte denselben Satz bekommen oder der Haken wandert.
 *
 * DER VIERTE FALL („unbekannt") ist kein Schmuck. Gemessen erreichbar über den
 * whoami-Zweig in `App.tsx`: der schreibt `verified: serverFsk > 0` und
 * `method: fsk?.method ?? null` — ein frisches Zweitgerät eines Kontos auf FSK
 * 18 steht damit auf `verified: true, method: null`. Ohne ihn stünde dort „Noch
 * nicht gewählt", also eine zweite Unwahrheit an derselben Stelle.
 *
 * WARUM NICHT IM DEPLOY-GATE: derselbe Grund wie beim Nachbarlauf
 * `fsk-guardian-ask.spec.ts` — ein Gate-Eintrag müsste erst dort grün gesehen
 * werden, wo das Gate läuft. Gefahren wird er einzeln mit
 * `npx playwright test tests/fsk-herkunft.spec.ts`.
 *
 * **Gemessen** (jeder Mutant ein eigener Lauf, danach byte-gleich zurückgebaut,
 * md5 verglichen). Zu JEDEM Halt steht dabei, an welchem der Mutant stirbt — ein
 * Mutant belegt nur die Zusicherungen BIS dorthin, danach läuft nichts mehr:
 *
 * | Mutant | stirbt an |
 * | --- | --- |
 * | Karte wieder an `verified` (der Stand vor 1714gz) | Halt 1 (Titel EUDI) — und zusätzlich am zweiten Test |
 * | Haken für JEDEN Fall | Halt 2 („kein Haken ohne Prüfung") |
 * | Haken für KEINEN Fall | Halt 1 („nur hier steht ein Haken auf dem Schild") |
 * | der vierte Fall fällt weg | Halt 4 („unbekannte Herkunft") |
 * | Ton immer `accent` | der Warn-Halt („nur hier warnt die Karte") |
 * | zwei Herkünfte teilen sich einen Satz | Halt 3 („Selbstauskunft") |
 * | **interne Namen umbenannt** | — **musste grün bleiben**, war es (2 von 2) |
 *
 * Der erste ist der Fall, um den es geht, und er stirbt am ERSTEN Halt: er allein
 * belegt die Halte darunter also nicht. Genau dafür stehen die fünf einzelnen
 * daneben. Der letzte ist die Gegenrichtung — benennt er nur Internes um und
 * würde der Lauf davon rot, hinge er an Namen statt an der Sache.
 */
import { test, expect, type Page } from '@playwright/test';

type Satz = { level: number; verified: boolean; method: 'eudi' | 'parent' | 'self' | null };

/** Die FSK-Seite mit einem gesetzten FSK-Satz aufbauen und die Karte auslesen. */
async function karte(page: Page, satz: Satz) {
  await page.goto('/');
  await page.evaluate(async (s) => {
    const m = await import('/tests/fsk-herkunft.mount.ts');
    await m.mountFskHerkunft(s);
  }, satz);
  const box = page.locator('div.rounded-2xl.border').first();
  await expect(box).toBeVisible();
  return {
    titel: (await box.locator('div.font-semibold').first().innerText()).trim(),
    klassen: (await box.getAttribute('class')) ?? '',
    // Der Haken auf dem Schild: lucide hängt den Icon-Namen als Klasse an.
    haken: await box.locator('svg.lucide-shield-check').count(),
    schild: await box.locator('svg.lucide-shield').count(),
  };
}

/** Die Wortlaute aus der Sprachdatei — nicht eingetippt (siehe Kopf). */
async function texte(page: Page) {
  return page.evaluate(async () => {
    const de = await (await fetch('/src/i18n/locales/de.json')).json();
    return de.settings as Record<string, string>;
  });
}

test('jede Herkunft bekommt ihren eigenen Satz, der Haken nur EUDI', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const s = await texte(page);

  // 1. EUDI — das einzige, wo wirklich geprüft wurde.
  const eudi = await karte(page, { level: 18, verified: true, method: 'eudi' });
  expect(eudi.titel, 'EUDI').toBe(`FSK 18 — ${s.fskMethodEudi}`);
  expect(eudi.haken, 'nur hier steht ein Haken auf dem Schild').toBe(1);

  // 2. Verwalter.
  const parent = await karte(page, { level: 6, verified: true, method: 'parent' });
  expect(parent.titel, 'Verwalter').toBe(`FSK 6 — ${s.fskMethodParent}`);
  expect(parent.haken, 'kein Haken ohne Prüfung').toBe(0);

  // 3. Selbst gewählt — der Fall, der vorher „Verifiziert" hieß.
  const selbst = await karte(page, { level: 18, verified: true, method: 'self' });
  expect(selbst.titel, 'Selbstauskunft').toBe(`FSK 18 — ${s.fskMethodSelf}`);
  expect(selbst.haken, 'eine Selbstauskunft trägt keinen Haken').toBe(0);

  // 4. Herkunft unbekannt (whoami-Zweig, frisches Zweitgerät).
  const unbekannt = await karte(page, { level: 18, verified: true, method: null });
  expect(unbekannt.titel, 'unbekannte Herkunft').toBe(`FSK 18 — ${s.fskMethodUnknown}`);
  expect(unbekannt.haken, 'unbekannt ist nicht geprüft').toBe(0);

  // 5. Nichts gesetzt — der einzige Fall mit Warn-Ton.
  const keine = await karte(page, { level: 0, verified: false, method: null });
  expect(keine.titel, 'nichts gewählt').toBe(`FSK 0 — ${s.fskMethodNone}`);
  expect(keine.klassen, 'nur hier warnt die Karte').toContain('bg-warning-soft');
  expect(selbst.klassen, 'eine gesetzte Stufe warnt nicht').toContain('bg-accent-soft');

  // GEGENPROBE — ohne sie wäre alles oben auch bei fünf gleichen Sätzen grün.
  const saetze = new Set([eudi.titel, parent.titel, selbst.titel, unbekannt.titel, keine.titel]);
  expect(saetze.size, 'fünf Herkünfte, fünf verschiedene Sätze').toBe(5);
  console.log('✓', [...saetze].join(' | '));
});

test('das Wort „verifiziert" steht nirgends mehr auf der Karte', async ({ page }) => {
  test.setTimeout(120_000);
  // Die Zusage in einem Satz: eine selbst gewählte 18 ist der Fall, in dem das
  // alte Wort am meisten log. Geprüft wird der ganze Schirm, nicht nur die
  // Karte — ein Wort, das nur eine Zeile tiefer wieder auftaucht, sagt dem
  // Menschen dasselbe.
  await karte(page, { level: 18, verified: true, method: 'self' });
  await expect(page.getByText(/[Vv]erifiziert/)).toHaveCount(0);
  // GEGENPROBE, damit die Null etwas misst: der Schirm zeigt überhaupt Text.
  await expect(page.getByText('FSK 18', { exact: false }).first()).toBeVisible();
  console.log('✓ kein „verifiziert" mehr, und der Schirm zeigt trotzdem Text');
});
