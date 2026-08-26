import { test, expect } from '@playwright/test';

/**
 * Ein gesperrter Knopf sagt SICHTBAR, warum (0.1.14 / **P14**).
 *
 * Anlass (1347b): `ActionRow` nahm den Sperr-Grund entgegen und legte ihn allein
 * ins `title`-Attribut des Knopfs — also hinter einen Mauszeiger, den es auf
 * einem Finger-Gerät gar nicht gibt. Damit war jede gesperrte Aktion in der App
 * ein wortloses „geht nicht". Aras stand genau davor: „Konto zurücksetzen" war
 * auf dem Gerät seines Kindes gesperrt (nicht EUDI-bestätigt), und nichts sagte
 * es ihm (1336b, „ging nicht").
 *
 * Warum das hier hängt und nicht am einzelnen Schirm: `disabledHint` steht an
 * über einem Dutzend Aufrufstellen (Konto zurücksetzen, Profil löschen, Nest,
 * Kind-Gerät entfernen …). „Daran denken" wäre ein Schalter und kein Schutz
 * (**S12**) — der Baustein muss es selbst halten.
 *
 * Zwei Richtungen, beide nötig:
 *   1. GESPERRT → der Grund steht als eigenes Element mit Fläche da, hängt per
 *      `aria-describedby` am Knopf (R5) und bleibt zusätzlich im `title`.
 *   2. OFFEN → derselbe Aufruf zeigt ihn NICHT. Ein Grund, der immer dasteht,
 *      wäre genauso falsch: er gehört an eine Sperre, nicht an eine offene
 *      Aktion. Ohne diese Richtung wäre „rendere ihn immer" grün.
 *
 * Beide Erscheinungsbilder, weil der Grund seine eigene Ton-Klasse trägt.
 */

const MODUL = '/tests/action-row-disabled-reason.mount.ts';

interface Befund {
  grundSichtbar: boolean;
  amKnopfBeschrieben: boolean;
  alsTitel: boolean;
  unterzeileDa: boolean;
  knopfGesperrt: boolean;
}

interface MountModule {
  messen: (gesperrt: boolean, dark: boolean) => Promise<Befund>;
  abraeumen: () => Promise<void>;
}

test.use({ viewport: { width: 390, height: 844 } });

for (const dark of [false, true]) {
  test(`Gesperrter Knopf trägt seinen Grund sichtbar — ${dark ? 'Dunkel' : 'Hell'}`, async ({ page }) => {
    await page.goto('/');
    const gesperrt = await page.evaluate(async ({ modul, isDark }) => {
      const m = (await import(modul)) as MountModule;
      const out = await m.messen(true, isDark);
      await m.abraeumen();
      return out;
    }, { modul: MODUL, isDark: dark });

    expect.soft(gesperrt.knopfGesperrt, 'der Knopf ist wirklich gesperrt').toBe(true);
    expect.soft(gesperrt.grundSichtbar, 'der Grund steht sichtbar in der Zeile').toBe(true);
    expect.soft(gesperrt.amKnopfBeschrieben, 'und hängt per aria-describedby am Knopf').toBe(true);
    expect.soft(gesperrt.alsTitel, 'der Mauszeiger-Hinweis bleibt zusätzlich').toBe(true);
    expect.soft(gesperrt.unterzeileDa, 'die Unterzeile bleibt unberührt').toBe(true);

    const offen = await page.evaluate(async ({ modul, isDark }) => {
      const m = (await import(modul)) as MountModule;
      const out = await m.messen(false, isDark);
      await m.abraeumen();
      return out;
    }, { modul: MODUL, isDark: dark });

    expect.soft(offen.knopfGesperrt, 'die Gegenrichtung ist wirklich offen').toBe(false);
    expect.soft(offen.grundSichtbar, 'ohne Sperre steht kein Grund da').toBe(false);
    expect.soft(offen.alsTitel, 'und auch kein Mauszeiger-Hinweis').toBe(false);
    expect.soft(offen.unterzeileDa, 'die Unterzeile steht auch dort').toBe(true);
  });
}
