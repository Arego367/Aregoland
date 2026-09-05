/**
 * Die Eigentuemer-Frage im echten Schirm (1450, Card 11.41).
 *
 * WOZU EIN BROWSER-LAUF, wo `group-ownership.smoke.mjs` die Frage schon
 * festnagelt: Der Smoke prueft die ANTWORT, dieser hier prueft, dass der Schirm
 * sie liest. Beides ist noetig, weil die zwei Fehler entgegengesetzt aussehen:
 *
 *  • Der Hinweis aus **P14** ist tote Deko, wenn ihn niemand ausloest — und ein
 *    Grund, den keiner zu sehen bekommt, ist derselbe wortlos fehlende Knopf
 *    wie vorher. Das ist genau die Antwort, die der CEO die schlechteste der
 *    drei genannt hat.
 *  • Umgekehrt waere ein Hinweis, der IMMER steht, Laerm (**P13**) — er stuende
 *    dann bei jeder Gruppe eines Kontakts, wo gar nichts fehlt.
 * Ein Lauf, der nur eine der beiden Richtungen misst, kann beide nicht
 * unterscheiden. Darum stehen hier vier Lagen und nicht eine.
 *
 * Die Gruender-Rechte selbst haengen an EINEM Knopf stellvertretend
 * („Mitglied hinzufuegen"): Umbenennen, Entfernen und die Gruender-
 * Einstellungen lesen dieselbe Zeile (`iAmOwner`) — vier Abfragen desselben
 * Werts messen dreimal dasselbe.
 *
 * MUTANTEN — 4 gesetzt, jeder vor dem Ablesen im Baum belegt, jeder stirbt an
 * einem ANDEREN Halt (N1–N3: 05.09.2026 gegen 3a031315; N3 nachgemessen und N4
 * dazu: 05.09.2026 gegen 766626db):
 *   N1  Hinweis nie gerendert (`{false && (`)   → rot in Zeile 65 (p14: sichtbar)
 *   N2  Hinweis IMMER gerendert (Bedingung weg) → rot in Zeile 51 (ersatz-liste: keiner)
 *   N3  `iAmOwner` zurueck auf geraete-genau    → rot am Knopf-Halt (ersatz-liste)
 *   N4  der Aufbau haelt den Umzug nicht auf    → Abbruch im Aufbau, mit Grund
 * Heiler Baum: 1 bestanden (~28 s).
 *
 * N4 gehoert seit 1450 Schritt B dazu. Der Umzug (11.36) fragt seitdem
 * konto-weit — 'ersatz-liste' ist damit GENAU die Lage, in der er losliefe, und
 * er zog die Gruppe unter dem Schirm weg (gemessen: der Lauf wurde rot mit
 * „Gruppe nicht gefunden", also aus dem falschen Grund). Der Aufbau stellt
 * dafuer die echte Lage her, in der die Geraete-Liste allein antworten muss:
 * ein frisch verknuepftes Geraet OHNE Konto-Schluessel, das keine Ziel-Kennung
 * ableiten kann. Warum das keine Attrappe ist, steht im Kopf des Aufbaus. N4
 * nimmt genau diese Stuetze weg und belegt, dass der Riegel dann spricht statt
 * den Lauf woanders umfallen zu lassen; N3 belegt daneben, dass der Halt
 * trotzdem noch die konto-weite Antwort misst und nicht bloss leer besteht.
 *
 * N1 und N2 sind ausdruecklich ein PAAR und decken einander ab: faellt N1 weg,
 * bliebe ein Hinweis unbemerkt, der nie erscheint; faellt N2 weg, einer, der
 * immer steht. Wer eine der beiden Richtungen herausnimmt, hat den Rest nicht
 * mehr gemessen, sondern nur die halbe Frage gestellt.
 *
 * Laeuft als:  npx playwright test tests/group-ownership-notice.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

/** Ein Stueck des Hinweis-Textes — lang genug, dass es nichts anderes trifft. */
const HINWEIS = 'stehst du noch mit einem Gerät';

async function zeige(page: Page, lage: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (l) => {
    const m = await import('/tests/group-ownership-notice.mount.ts');
    await (m as never as { mount: (s: string) => Promise<void> }).mount(l);
  }, lage);
}

test('Gruender-Knopf und P14-Hinweis stehen je Lage richtig', async ({ page }) => {
  const knopf = () => page.getByRole('button', { name: 'Mitglied hinzufügen' });
  const hinweis = () => page.getByText(HINWEIS, { exact: false });

  // VORBEDINGUNG vor jedem Ablesen, nicht einmal oben: der Schirm muss WIRKLICH
  // stehen. Ohne sie waere „der Hinweis fehlt" an einer noch leeren Seite
  // trivial wahr — und ein leer bestandener Lauf sieht wie ein bestandener aus.
  const steht = async () => { await expect(page.getByText('Kegelclub')).toBeVisible(); };

  // (1) Ersatzgeraet, ALTE Kennung: die Geraete-Liste traegt. Das ist der Fall,
  // der vorher nein sagte — und der Grund fuer das ganze Deckblatt.
  await zeige(page, 'ersatz-liste');
  await steht();
  await expect(knopf()).toBeVisible();
  await expect(hinweis()).toHaveCount(0);

  // (2) Ersatzgeraet, GEBUNDENE Kennung, Geraete-Liste LEER: allein der Anker
  // traegt (**S17**). Haerter als (1) — hier gibt es keine zweite Quelle.
  await zeige(page, 'ersatz-anker');
  await steht();
  await expect(knopf()).toBeVisible();
  await expect(hinweis()).toHaveCount(0);

  // (3) Alte Kennung, Altgeraet abgemeldet: die gemessene Restflaeche. Kein
  // Knopf — aber der Grund steht da, wo er fehlt (**P14**).
  await zeige(page, 'p14');
  await steht();
  await expect(knopf()).toHaveCount(0);
  await expect(hinweis()).toBeVisible();

  // (4) Gegenprobe gegen Laerm: die Gruppe eines Kontakts. Kein Knopf — und
  // ausdruecklich KEIN Hinweis, denn hier fehlt nichts (**P13**). Ohne diese
  // Lage koennte der Hinweis immer stehen und (3) bliebe trotzdem gruen.
  await zeige(page, 'fremd');
  await steht();
  await expect(knopf()).toHaveCount(0);
  await expect(hinweis()).toHaveCount(0);
});
