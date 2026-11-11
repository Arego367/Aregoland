import { test, expect } from '@playwright/test';

/**
 * Was am vollen Speicher nicht abgelegt werden konnte, überlebt den Neustart
 * (0.48 / **P16**, Aufgabe 1445t).
 *
 * **Anlass, gemessen in der Gegenprobe 1445o.** Das Nachhol-Brett lag nur im
 * Arbeitsspeicher. Vorher: voller Speicher, Zustellung eingereiht, liegt auf
 * dem Brett, `hasGuardianDeliveries()` meldet `true`. Nach dem Neustart meldete
 * es `false` — die Sendung war weg. Kein einzelner Schritt darin behauptete
 * etwas Falsches (die Warteschlange meldete ehrlich „leer"), zusammen war es
 * trotzdem ein stiller Verlust: Verwalter widerruft eine Freigabe, Gerät voll,
 * App neu gestartet, Widerruf weg. Bei Kinderschutz reicht ein Hinweis nicht,
 * wenn der Verlust vermeidbar ist (**R1**, **R2**, **P1**; **G1**).
 *
 * **Warum dieser Lauf einen echten Browser braucht.** Gemessen wird über ein
 * echtes `page.reload()` — der Arbeitsspeicher ist danach wirklich weg, das
 * IndexedDB wirklich noch da, und das Kontingent ist das des Browsers, nicht
 * eins aus meinem Nachbau. Genau dazwischen liegt die Frage; in Node fände der
 * Neustart gar nicht statt.
 *
 * **Der Speicher wird WIRKLICH vollgemacht** (Blöcke schreiben, bis der Browser
 * ablehnt), nicht per Merker gestellt. Sonst prüfte der Lauf den Weg, auf dem
 * die Zusage ohnehin hält.
 *
 * Beide Richtungen, und die zweite ist die wichtigere:
 *   1. LIEGENGEBLIEBEN → nach dem Neustart ist die Sendung noch auffindbar, und
 *      sobald Platz da ist, landet sie WIRKLICH im Speicher.
 *   2. ZUGESTELLT BLEIBT WEG → was abgeräumt wurde, aufersteht nicht. Ohne
 *      diese Richtung wäre „schreib alles auf die Platte und lies es ewig
 *      zurück" grün — und die Sendung ginge ein zweites Mal raus.
 */

const MODUL = '/tests/shelf-restart.mount.ts';

interface Vorher {
  bloecke: number;
  abgelehnt: boolean;
  ueberBrettLesbar: boolean;
  echtAbgelegt: boolean;
}

interface Nachher {
  vorRestoreLeer: boolean;
  nachRestoreDa: boolean;
  stillAufDemBrett: boolean;
  nachAufraeumenEchtAbgelegt: boolean;
}

interface MountModule {
  einreihenAmVollenSpeicher: () => Promise<Vorher>;
  einreihenUndAbraeumen: () => Promise<void>;
  nachNeustart: () => Promise<Nachher>;
  nachNeustartWiederauferstanden: () => Promise<boolean>;
  abraeumen: () => Promise<void>;
  plattenWert: () => Promise<{ da: boolean; klartext: boolean }>;
}

test.describe('Nachhol-Brett über den Neustart', () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(async (modul) => {
      const m = (await import(modul)) as MountModule;
      await m.abraeumen();
    }, MODUL).catch(() => { /* Seite schon zu */ });
  });

  test('Voller Speicher: die Sendung überlebt den Neustart', async ({ page }) => {
    await page.goto('/');

    const vorher = await page.evaluate(async (modul) => {
      const m = (await import(modul)) as MountModule;
      return m.einreihenAmVollenSpeicher();
    }, MODUL);

    // Erst der Beweis, dass die Lage überhaupt hergestellt ist — sonst misst
    // der Rest nichts.
    expect(vorher.bloecke, 'der Speicher lief wirklich voll').toBeGreaterThan(0);
    expect(vorher.abgelehnt, 'das Einreihen meldet ehrlich `false`').toBe(true);
    expect(vorher.echtAbgelegt, 'und es liegt WIRKLICH nicht im Speicher').toBe(false);
    expect(vorher.ueberBrettLesbar, 'die Warteschlange findet es trotzdem (P16)').toBe(true);

    // Der Neustart.
    await page.reload();

    // 4617: auf der Platte liegt der Stand versiegelt, nicht im Klartext.
    const platte = await page.evaluate(async (modul) => {
      const m = (await import(modul)) as MountModule;
      return m.plattenWert();
    }, MODUL);
    expect(platte.da, 'das Brett liegt auf der Platte').toBe(true);
    expect(platte.klartext, 'und dort versiegelt, nicht lesbar').toBe(false);

    const nachher = await page.evaluate(async (modul) => {
      const m = (await import(modul)) as MountModule;
      return m.nachNeustart();
    }, MODUL);

    expect(nachher.vorRestoreLeer, 'frischer Arbeitsspeicher: das Brett ist erst leer').toBe(true);
    expect(nachher.nachRestoreDa, 'nach dem Einlesen ist die Sendung wieder da').toBe(true);
    expect(nachher.stillAufDemBrett, 'solange es voll ist, bleibt sie auf dem Brett').toBe(true);
    expect(
      nachher.nachAufraeumenEchtAbgelegt,
      'und sobald Platz da ist, liegt sie WIRKLICH im Speicher',
    ).toBe(true);
  });

  test('Gegenprobe: was zugestellt wurde, aufersteht nicht', async ({ page }) => {
    await page.goto('/');

    await page.evaluate(async (modul) => {
      const m = (await import(modul)) as MountModule;
      await m.einreihenUndAbraeumen();
    }, MODUL);

    await page.reload();

    const wiederDa = await page.evaluate(async (modul) => {
      const m = (await import(modul)) as MountModule;
      return m.nachNeustartWiederauferstanden();
    }, MODUL);

    expect(wiederDa, 'eine erledigte Sendung bleibt weg').toBe(false);
  });
});
