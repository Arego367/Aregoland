import { test, expect } from '@playwright/test';

/**
 * Die Speicher-Karte zeigt, was JETZT liegt — nicht, was beim Aufklappen lag
 * (Aufgabe 1483).
 *
 * Anlass (im echten Chromium gemessen, 1483): Ein Gerät voller alter Momente,
 * 5.141.497 Zeichen im Schlüssel-Speicher. Die Karte sagte beim Aufklappen
 * richtig „Kleindaten: 4.9 MB belegt". Dann lief im Hintergrund der
 * Momente-Umzug (1461) — danach lagen dort noch 22.753 Zeichen. Die Karte sagte
 * weiter „4.9 MB", auch nach Sekunden, auch nach weiteren Schreibvorgängen.
 * Erst Zuklappen und wieder Aufklappen zeigte die Wahrheit.
 *
 * Die Ursache war kein Rechenfehler, sondern ein falsches Ereignis: die Karte
 * hing an `subscribeLocalWrite`, und das meldet nur, ob der Speicher gerade
 * ABLEHNT oder wieder annimmt — nicht, dass sich der Inhalt geändert hat. Wird
 * der Speicher bloss kleiner, ohne dass vorher etwas abgelehnt wurde, erfuhr
 * die Karte nichts. Der Mensch, der diese Karte aufmacht, ist der mit dem
 * vollen Gerät; ihm weiter „4.9 MB" zu zeigen, während der Platz längst frei
 * ist, ist plausibel danebenliegen (**A17**).
 *
 * Warum das ins Netz gehört und warum im Browser: Der ganze Fehler lebt in der
 * Kopplung zwischen Speicher-Schicht und Anzeige — Ereignis, Abo, Neuzeichnen.
 * In Node fände davon nichts statt. Gemessen wird darum an der ECHTEN Karte im
 * ECHTEN Schlüssel-Speicher, und die Karte wird dabei NIE zugeklappt: Zuklappen
 * und wieder Aufklappen zählt seit jeher richtig ab, ein Lauf, der das nutzt,
 * wäre auch gegen den kaputten Stand grün.
 *
 * Drei Richtungen, alle drei nötig:
 *   1. KLEINER → der gemeldete Fall. Räumt jemand im Hintergrund auf, geht die
 *      Zahl mit, und die alte steht NICHT mehr da.
 *   2. GRÖSSER, im Schub → fünf Ablagen in einem Durchgang. Die Meldung wird
 *      auf eine zusammengefasst (sonst liefe die volle Zählung Dutzende Male,
 *      **P10**) — sie muss trotzdem den Stand nach der LETZTEN tragen. Ohne
 *      diese Richtung wäre ein Zusammenfassen, das die letzte Änderung
 *      verschluckt, grün.
 *   3. NICHTS ABGELEHNT → der Wächter. Wäre unterwegs ein Schreibvorgang
 *      gescheitert, hätte das alte Ablehnungs-Ereignis gefeuert und die Karte
 *      wäre auch ohne die Reparatur mitgegangen. Der Lauf hätte dann nichts
 *      gemessen und es nicht gemerkt.
 */

const MODUL = '/tests/speicher-karte-frisch.mount.ts';

interface Befund {
  textAmAnfang: string;
  stimmtAmAnfang: boolean;
  wahrheitNachAufraeumen: string;
  stimmtNachAufraeumen: boolean;
  zeigtNochDieAlteZahl: boolean;
  wahrheitNachSchub: string;
  stimmtNachSchub: boolean;
  abgelehnt: boolean;
  zugeklappt: boolean;
  teilGefunden: boolean;
}

interface MountModule {
  messen: () => Promise<Befund>;
  abraeumen: () => Promise<void>;
}

test.use({ viewport: { width: 390, height: 844 } });

test('Speicher-Karte: die Zahl geht mit, ohne Zuklappen', async ({ page }) => {
  await page.goto('/');
  const b = await page.evaluate(async (modul) => {
    const m = (await import(modul)) as MountModule;
    const out = await m.messen();
    await m.abraeumen();
    return out;
  }, MODUL);

  // Der Wächter zuerst: ohne ihn sagt der Rest nichts.
  expect(b.teilGefunden, 'der Kleindaten-Teil der Karte steht da').toBe(true);
  expect(b.abgelehnt, 'unterwegs wurde NICHTS abgelehnt — sonst misst der Lauf den alten Weg').toBe(false);
  expect(b.zugeklappt, 'die Karte blieb die ganze Zeit offen').toBe(false);

  // Ausgangslage: beim Aufklappen stimmte die Zahl schon immer.
  expect(b.stimmtAmAnfang, `beim Aufklappen stimmt die Zahl (${b.textAmAnfang})`).toBe(true);

  // 1. Der gemeldete Fall: im Hintergrund wird aufgeraeumt.
  expect(b.stimmtNachAufraeumen, `nach dem Aufräumen zeigt die Karte ${b.wahrheitNachAufraeumen}`).toBe(true);
  expect(b.zeigtNochDieAlteZahl, 'die Zahl von vorhin steht nicht mehr da (A17)').toBe(false);

  // 2. Gegenrichtung, im Schub: das Zusammenfassen verschluckt die letzte nicht.
  expect(b.stimmtNachSchub, `nach fünf Ablagen in einem Zug zeigt die Karte ${b.wahrheitNachSchub}`).toBe(true);
});
