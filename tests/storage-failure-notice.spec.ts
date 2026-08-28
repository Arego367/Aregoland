import { test, expect } from '@playwright/test';

/**
 * Wenn der Gerätespeicher voll ist, SIEHT der Mensch es — an der Stelle, die es
 * betrifft (0.48 / **P14**, Aufgabe 1445).
 *
 * Anlass (gemessen in 1445b): Ein voller `localStorage` war an genau drei
 * Stellen sichtbar (1:1-Chat, Haus-Chat, Momente-Feed). Überall sonst schluckte
 * die App den abgelehnten Schreibvorgang still — nicht einmal eine Zeile in der
 * Entwickler-Konsole. Seit 1445 sagt jeder Schreibvorgang ehrlich, ob er
 * geklappt hat; ein ehrlicher Schreibweg, den NIEMAND SIEHT, ändert für den
 * Menschen aber nichts.
 *
 * Warum das hier hängt und nicht am einzelnen Schirm: Die Karte steht seit 1445
 * an zwoelf Stellen (Speicher-Seite, Familie — beim Kind mit eigenen
 * Schluesseln —, Menschen, Alltag, Haus, Tagebuch, Kreis, Welt, Wolke,
 * Erscheinungsbild, Startseite) aus EINEM Baustein. „Daran denken" wäre ein Schalter und kein Schutz
 * (**S12**) — der Baustein muss die Zusage selbst halten.
 *
 * Drei Richtungen, alle drei nötig:
 *   1. BETROFFEN → die Karte steht sichtbar da, nennt was nicht geht UND was
 *      hilft, und bietet den Weg dorthin als tippbaren Knopf (44×44, R5).
 *   2. NICHT BETROFFEN → scheitert ein Schlüssel, der diese Stelle nichts
 *      angeht, steht hier NICHTS. Ohne diese Richtung wäre „zeig sie immer"
 *      grün, und ein Hinweis, der überall steht, sagt nichts mehr.
 *   3. HÖFLICH → angekündigt wird sie als `role="status"`, nie als `alert`.
 *      Sie taucht mitten in der Sitzung auf, weil im Hintergrund etwas
 *      scheiterte; eine Sprachausgabe soll das erfahren, aber nicht mitten im
 *      Wort unterbrochen werden (**R5**), und drängen darf sie nicht (**P13**).
 *
 * **Kein Erscheinungsbild-Wechsel, mit Grund:** Die Karte bringt keine eigenen
 * Farben mit — sie rendert `StatusCard` mit `tone="danger"` und den kanonischen
 * Knopf. Das Farb-Paar gehört dem Baustein (0.1.13) und wird dort geprüft.
 */

const MODUL = '/tests/storage-failure-notice.mount.ts';

interface Befund {
  sichtbar: boolean;
  titelDa: boolean;
  textDa: boolean;
  knopfDa: boolean;
  knopfGross: boolean;
  hoeflichAngekuendigt: boolean;
  draengt: boolean;
  iconVersteckt: boolean;
}

interface MountModule {
  messen: (betroffen: boolean) => Promise<Befund>;
  abraeumen: () => Promise<void>;
}

test.use({ viewport: { width: 390, height: 844 } });

test('Voller Speicher: die Absage steht sichtbar da', async ({ page }) => {
  await page.goto('/');
  const b = await page.evaluate(async (modul) => {
    const m = (await import(modul)) as MountModule;
    const out = await m.messen(true);
    await m.abraeumen();
    return out;
  }, MODUL);

  expect(b.sichtbar, 'die Karte hat eine Fläche').toBe(true);
  expect(b.titelDa, 'sie sagt, was gerade nicht ankommt').toBe(true);
  expect(b.textDa, 'sie sagt den Grund UND den Ausweg (P14)').toBe(true);
  expect(b.knopfDa, 'der Weg in die Speicher-Einstellung steht dabei').toBe(true);
  expect(b.knopfGross, 'und ist mit dem Finger zu treffen (44×44, R5)').toBe(true);
  expect(b.hoeflichAngekuendigt, 'eine Sprachausgabe erfährt davon (role=status)').toBe(true);
  expect(b.draengt, 'aber wird nicht unterbrochen (kein role=alert, P13)').toBe(false);
  expect(b.iconVersteckt, 'das Icon wird nicht vorgelesen (R5)').toBe(true);
});

test('Gegenprobe: ein fremder Schlüssel bringt hier keine Karte', async ({ page }) => {
  await page.goto('/');
  const b = await page.evaluate(async (modul) => {
    const m = (await import(modul)) as MountModule;
    const out = await m.messen(false);
    await m.abraeumen();
    return out;
  }, MODUL);

  expect(b.sichtbar, 'ohne eigenen Befund steht hier nichts').toBe(false);
  expect(b.titelDa).toBe(false);
  expect(b.knopfDa).toBe(false);
});
