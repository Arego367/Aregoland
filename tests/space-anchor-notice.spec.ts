import { test, expect } from '@playwright/test';

/**
 * Scheitert der Gründer-Anker, SIEHT der Mensch es — mit dem Grund, der zu
 * seinem Fall gehört (6.112 / **P14**, **P16**, Deckblatt 1525).
 *
 * Anlass (Befund des Testers, 1525r): Der Anker lief bis 1525 in
 * `initSpaceSubscription(...).catch(() => {})` — jeder Fehlschlag geschluckt,
 * das Haus stand fertig auf dem Schirm, während es auf dem Server keinem oder
 * jemand anderem gehörte. Das ist gebaut und gemessen, aber nur auf der
 * MODUL-Ebene: `tests/haus-anker-gescheitert.smoke.mjs` prüft Grund-Einordnung,
 * Speicher und Melden. **Die Karte selbst rendert dort nie.** Fällt sie aus,
 * bleibt jener Lauf grün, das Deploy-Gate bleibt grün — und der Gründer erfährt
 * wieder nichts.
 *
 * Vier Richtungen, alle vier nötig:
 *   1. JEDER GRUND zeigt eine Karte mit echtem deutschem Text. Ein roher
 *      Sprach-Schlüssel (`spaces.anchorForeignBody`) stünde sonst wörtlich auf
 *      dem Schirm und würde einer blinden Nutzerin vorgelesen (**R5**) — genau
 *      der Fehler, gegen den `tests/i18n-missing-keys.smoke.mjs` gebaut ist,
 *      hier am gerenderten Bild statt am Quelltext.
 *   2. `fremd` hat KEINEN Knopf, die vier anderen haben einen. Bei `fremd`
 *      führt kein erneuter Versuch zum Ziel: nur wir können den Anker
 *      freigeben. Ein Knopf, der sicher wieder scheitert, ist kein Ausweg,
 *      sondern eine Sackgasse (**P14**). (Bis 1617 stand hier eine zweite Lage
 *      — der Erbe, der die Stille-Frist abwarten musste. Die Erbfolge ist
 *      ausgebaut; ein Gerät kann dem Server nicht mehr voraus sein.)
 *   3. OHNE Fehlschlag steht nichts da. Ohne diese Richtung wäre „zeig sie
 *      immer" grün, und ein Hinweis, der immer steht, sagt nichts mehr.
 *   4. HÖFLICH: angekündigt als `role="status"` mit `aria-live="polite"`, nie
 *      als `alert`. Die Karte taucht mitten in der Sitzung auf, weil im
 *      Hintergrund etwas scheiterte; eine Sprachausgabe soll das erfahren, aber
 *      nicht mitten im Wort unterbrochen werden (**R5**), und drängen darf sie
 *      nicht (**P13**).
 *
 * **Was dieser Lauf NICHT erreicht — damit niemand mehr hineinliest:** die
 * Gründer-Schranke. Sie steht nicht in der Karte, sondern im `SpacesScreen`
 * (`!spaceDead && selectedSpace.founderId === identity?.deviceId`). Wer sie
 * herausnimmt, bleibt hier grün. Ebenso nicht gemessen: das Zeichen in der
 * Listen-Zeile und die fünf Wiederhol-Anlässe. Beides braucht den
 * `SpacesScreen` selbst und ist ein eigener Schnitt.
 */

const MODUL = '/tests/space-anchor-notice.mount.ts';

type Grund = 'fremd' | 'zu_jung' | 'uhr_falsch' | 'abgelehnt' | 'nicht_erreichbar';

interface Befund {
  sichtbar: boolean;
  text: string;
  roherSchluessel: boolean;
  knopfDa: boolean;
  knopfGross: boolean;
  hoeflichAngekuendigt: boolean;
  draengt: boolean;
  iconVersteckt: boolean;
  titelPasst: boolean;
  bodyPasst: boolean;
}

interface MountModule {
  messen: (grund: Grund | null) => Promise<Befund>;
  alleTexte: () => Promise<Record<string, string>>;
  abraeumen: () => Promise<void>;
}

test.use({ viewport: { width: 390, height: 844 } });

async function messen(page: import('@playwright/test').Page, grund: Grund | null): Promise<Befund> {
  await page.goto('/');
  // Erst messen, wenn die App gerendert hat: ihre Stile kommen mit dem App-Modul,
  // und das laedt erst nach dem Geraete-Tresor (Card 0.88). Direkt nach `goto`
  // gemessen, lag das Ergebnis vor den Stilen — mit 30-40 ms mehr Startzeit rot.
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 60_000 });
  return page.evaluate(async ({ modul, g }) => {
    const m = (await import(modul)) as MountModule;
    const out = await m.messen(g);
    await m.abraeumen();
    return out;
  }, { modul: MODUL, g: grund });
}

// Der Knopf hängt am Grund, nicht am Zufall: `RETRY_HELPS` in der Karte.
const MIT_KNOPF: Grund[] = ['zu_jung', 'uhr_falsch', 'abgelehnt', 'nicht_erreichbar'];

for (const grund of [...MIT_KNOPF, 'fremd' as Grund]) {
  test(`Anker gescheitert (${grund}): die Karte steht da und nennt den Grund`, async ({ page }) => {
    const b = await messen(page, grund);

    expect(b.sichtbar, 'die Karte hat eine Fläche').toBe(true);
    expect(b.roherSchluessel, 'es steht echter Text da, kein roher Sprach-Schlüssel (R5)').toBe(false);
    // Der Kern von P14: nicht „ein Grund", sondern DIESER Grund. Ohne die
    // beiden Zeilen bleibt der Lauf grün, wenn alle fünf denselben Satz zeigen
    // — gemessen vom Tester (1525ad).
    expect(b.titelPasst, 'der Titel gehört zu genau diesem Grund').toBe(true);
    expect(b.bodyPasst, 'und der Text auch (P14: DER Grund, nicht irgendeiner)').toBe(true);
    expect(b.hoeflichAngekuendigt, 'eine Sprachausgabe erfährt davon (role=status, aria-live=polite)').toBe(true);
    expect(b.draengt, 'aber wird nicht unterbrochen (kein role=alert, P13)').toBe(false);
    expect(b.iconVersteckt, 'das Icon wird nicht vorgelesen (R5)').toBe(true);
  });
}

for (const grund of MIT_KNOPF) {
  test(`Anker gescheitert (${grund}): der Weg zurück steht dabei`, async ({ page }) => {
    const b = await messen(page, grund);
    expect(b.knopfDa, 'ein erneuter Versuch kann hier helfen, also steht der Knopf da').toBe(true);
    expect(b.knopfGross, 'und ist mit dem Finger zu treffen (44×44, R5)').toBe(true);
  });
}

test('Anker gescheitert (fremd): KEIN Knopf — er führte in eine Sackgasse', async ({ page }) => {
  const b = await messen(page, 'fremd');
  // Die Gegenrichtung zu den vier oben. Ohne sie wäre „gib immer einen Knopf"
  // grün — und der Bestohlene drückte auf etwas, das nie tragen kann.
  expect(b.knopfDa, 'bei `fremd` hilft kein erneuter Versuch (P14)').toBe(false);
  expect(b.sichtbar, 'die Karte steht trotzdem da').toBe(true);
});

test('Gegenprobe: ohne Fehlschlag steht hier nichts', async ({ page }) => {
  const b = await messen(page, null);
  expect(b.sichtbar, 'kein Fehlschlag, keine Karte').toBe(false);
  expect(b.knopfDa).toBe(false);
});

test('Die fünf Gründe sagen fünf verschiedene Sachen', async ({ page }) => {
  // Zweite Richtung zur Erwartungs-Tabelle: sie prüft die Zuordnung, das hier
  // prüft eine BEZIEHUNG zwischen den Werten und hängt an keinem Wortlaut.
  // Wer Tabelle und `switch` gemeinsam verflacht, wird hier rot.
  await page.goto('/');
  // Erst messen, wenn die App gerendert hat: ihre Stile kommen mit dem App-Modul,
  // und das laedt erst nach dem Geraete-Tresor (Card 0.88). Direkt nach `goto`
  // gemessen, lag das Ergebnis vor den Stilen — mit 30-40 ms mehr Startzeit rot.
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 60_000 });
  const texte = await page.evaluate(async (modul) => {
    const m = (await import(modul)) as MountModule;
    return m.alleTexte();
  }, MODUL);

  const werte = Object.values(texte);
  expect(werte.length, 'alle fünf Gründe gemessen').toBe(5);
  expect(new Set(werte).size, 'jeder Grund sagt etwas anderes').toBe(5);
});
