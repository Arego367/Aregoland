import { test, expect, type Page } from '@playwright/test';
import { waitForAppCss } from './stable-box';

/**
 * Der Ansage-Bereich hält, was Card 0.1.64 zusagt (Aufgabe 1745y).
 *
 * WORUM ES GEHT. `LiveRegion` ist der Rahmen, in dem eine Ansage mitten in der
 * Sitzung erscheint. Eine Sprachausgabe liest eine Live-Region nur vor, wenn
 * sich deren INHALT ändert, während sie schon im Baum steht (**R5**). Der
 * Rahmen muss darum beim Erscheinen DERSELBE Knoten bleiben und dabei Rolle und
 * `aria-live` behalten — auch dann, wenn die Aufrufstelle ihren Inhalt per `&&`
 * einhängt. Das ist die ganze Zusage, und sie gilt für alle Aufrufstellen, die
 * die sechs Bau-Schritte an 1745 auf ihn umstellen.
 *
 * WAS GEFAHREN WIRD, jede Form einmal von leer nach gefüllt, ohne Neu-Mounten:
 *  - `karte`     — `{zeigen && <StatusCard/>}` im Rahmen, der Regelfall.
 *  - `kasten`    — ein selbstgebauter Kasten, Layout-Klasse am Rahmen.
 *  - `innenNull` — ein Kind, das selbst `null` rendert und von allein umspringt.
 *                  Der Fall, den eine Prüfung auf `children` nicht sähe; darum
 *                  entscheidet der Rahmen „leer" über CSS `:empty`.
 *  - `dringend`  — `tone="assertive"` → `role="alert"`.
 *  - `anker`     — die echte Aufrufstelle `SpaceAnchorFailureNotice`, über
 *                  ihren echten Weg ausgelöst (das laufende Aufruf-Beispiel).
 *
 * EICHUNG IN BEIDE RICHTUNGEN. Ein Lauf, der nie anschlägt, ist von einem
 * grünen nicht zu unterscheiden. `ohneRahmen` ist Bauform A aus 1745f —
 * `{zeigen && <div role="status">…</div>}`, gemessen stumm — und MUSS hier als
 * „neuer Knoten" erkannt werden. Tut er das nicht, misst die Haupt-Zusicherung
 * nichts, und der Lauf wird rot.
 *
 * JEDER HALT HAT EINEN ANKER (dieselbe Bauform wie `cert-hint-live-region`,
 * 1562at): erst muss der leere Bereich WIRKLICH markiert sein, dann muss der
 * Text WIRKLICH dastehen — sonst prüften die Zeilen darunter gegen nichts.
 *
 * WAS ER NICHT MISST: was eine echte Sprachausgabe daraus macht. Gemessen ist
 * der DOM-Zustand, die Voraussetzung, an der der Griff hängt. Und er misst nur
 * den Rahmen, nicht ob eine Aufrufstelle ihn benutzt — das ist 1745d.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

type Form = 'karte' | 'kasten' | 'innenNull' | 'dringend' | 'ohneRahmen' | 'anker';
type Vorher = { regionen: number; rolle: string | null; live: string | null; text: string; ausDemFluss: boolean };
type Nachher = {
  textDa: boolean; bereichDa: boolean; derselbeKnoten: boolean;
  rolle: string | null; live: string | null; imFluss: boolean;
};

test.use({ viewport: { width: 390, height: 844 } });

async function helfer(page: Page) {
  return page.evaluateHandle(async () => {
    try {
      return await import('/tests/live-region.mount.ts');
    } catch {
      return await import('/tests/live-region.mount');
    }
  });
}

async function fahren(page: Page, form: Form): Promise<{ vorher: Vorher; nachher: Nachher }> {
  await page.goto('/');
  await waitForAppCss(page);
  const m = await helfer(page);
  const vorher = await page.evaluate(({ mod, f }) => mod.aufbauen(f), { mod: m, f: form }) as Vorher;
  await page.evaluate(({ mod, f }) => mod.ausloesen(f), { mod: m, f: form });
  const nachher = await page.evaluate((mod) => mod.messeNachher(), m) as Nachher;
  await page.evaluate((mod) => mod.abraeumen(), m);
  return { vorher, nachher };
}

const RAHMEN: { form: Form; rolle: string; live: string }[] = [
  { form: 'karte', rolle: 'status', live: 'polite' },
  { form: 'kasten', rolle: 'status', live: 'polite' },
  { form: 'innenNull', rolle: 'status', live: 'polite' },
  { form: 'dringend', rolle: 'alert', live: 'assertive' },
  { form: 'anker', rolle: 'status', live: 'polite' },
];

for (const { form, rolle, live } of RAHMEN) {
  test(`Ansage-Bereich (${form}): die Region bleibt beim Erscheinen derselbe Knoten`, async ({ page }) => {
    const { vorher, nachher } = await fahren(page, form);

    // ANKER 1: genau eine leere Region steht wirklich da.
    expect(vorher.regionen, 'Aufbau: genau eine Live-Region steht schon im Baum').toBe(1);
    expect(vorher.rolle, 'Aufbau: mit der Rolle aus dem Ton').toBe(rolle);
    expect(vorher.live, 'Aufbau: und dem passenden aria-live').toBe(live);
    expect(vorher.text, 'Aufbau: sie ist LEER — sonst stand die Ansage schon').toBe('');
    // Leer heißt `sr-only`, nicht weg und nicht als leere Fläche im Fluss —
    // auch nicht mit Abstands-Klasse am Rahmen (`kasten`).
    expect(vorher.ausDemFluss, 'leer liegt der Rahmen aus dem Fluss (sr-only)').toBe(true);

    // ANKER 2: die Ansage ist wirklich erschienen.
    expect(nachher.textDa, 'Anker: die Ansage ist mitten in der Sitzung erschienen').toBe(true);
    expect(nachher.bereichDa, 'Anker: sie steht in einer Live-Region').toBe(true);

    // DIE EIGENTLICHE ZUSAGE.
    expect(nachher.derselbeKnoten, 'die Region mit der Ansage ist der Knoten, der vorher leer dastand').toBe(true);
    expect(nachher.rolle, 'er trägt die Rolle weiterhin').toBe(rolle);
    expect(nachher.live, 'und aria-live weiterhin').toBe(live);
    expect(nachher.imFluss, 'gefüllt steht der Rahmen wieder im Fluss').toBe(true);
  });
}

test('Eichung: ohne Rahmen (Bauform A) schlägt der Lauf an', async ({ page }) => {
  const { vorher, nachher } = await fahren(page, 'ohneRahmen');

  // Vorher steht KEINE Region — das ist die Form.
  expect(vorher.regionen, 'Aufbau: ohne Rahmen steht vorher keine Region').toBe(0);
  expect(nachher.textDa, 'Anker: die Ansage ist erschienen').toBe(true);
  expect(nachher.bereichDa, 'Anker: und steht in einer Live-Region').toBe(true);
  // Die Gegenprobe: dieselbe Messung, die oben „derselbe Knoten" sagt, muss
  // hier „neu" sagen. Sonst beweist das Grün oben nichts.
  expect(nachher.derselbeKnoten, 'die Region kam mit ihrem Text herein — die Messung erkennt es').toBe(false);
});

test('Stapel: ein leerer Bereich am Ende einer space-y-Spalte reißt keine Lücke', async ({ page }) => {
  await page.goto('/');
  await waitForAppCss(page);
  const m = await helfer(page);
  const h = await page.evaluate((mod) => mod.stapel(), m) as {
    ohne: number; leerLetzt: number; eigenerRand: number; gefuellt: number; rand: number;
  };
  await page.evaluate((mod) => mod.abraeumen(), m);

  // ANKER: der Rand ist wirklich ein Rand, und der Text hat eine Höhe — sonst
  // wären alle Gleichheiten unten trivial wahr.
  expect(h.rand, 'Aufbau: mb-4 ergibt einen echten Rand').toBeGreaterThan(0);
  expect(h.ohne, 'Aufbau: die Bezugs-Spalte hat eine Höhe').toBeGreaterThan(0);
  expect(h.gefuellt, 'Anker: gefüllt steht der Stapel-Abstand da').toBeCloseTo(2 * h.ohne + h.rand, 0);

  // DIE ZUSAGE.
  expect(h.leerLetzt, 'leerer Bereich am Ende: keine Lücke unter dem Text').toBeCloseTo(h.ohne, 0);
  // Gegenrichtung: die Regel nimmt NUR den Stapel-Rand, keinen eigenen.
  expect(h.eigenerRand, 'ein eigener Rand am Kind davor bleibt').toBeCloseTo(h.ohne + h.rand, 0);
});
