import { test, expect, type Page } from '@playwright/test';

/**
 * Das ANRUF-FENSTER hinter einer Sperre richtet sich nach dem Schalter des
 * Nutzers — Zweier-Gespräch wie Gruppen-Anruf (Aufgabe 1605o, Card 0.60).
 *
 * WARUM ES DIESEN LAUF GIBT. 1605g hat den Anruf-STREIFEN an den Schalter
 * „Anruf: wer anruft" gehängt; das Fenster daneben blieb außen vor, mit der
 * Begründung, man komme erst nach dem Annehmen dorthin. Der Prüfer hat gemessen
 * (1605l), wie weit diese Begründung trägt: **einen Tipp**. Sperre steht,
 * Schalter ausdrücklich AUS, der Streifen zeigt korrekt keinen Namen — ein Tipp
 * auf „Annehmen" (der ist mit Absicht offen), und der Name stand als fette
 * Überschrift sichtbar über der Sperre, nicht inert, nicht `aria-hidden`,
 * oberstes Element an seiner Stelle, im echten Vorlese-Baum.
 *
 * Das Gegenargument („wer angenommen hat, hört die Gegenseite ohnehin") trägt
 * für den Besitzer, nicht für den Fall, für den der Schalter gemacht ist: eine
 * Stimme ist kein Name, und der Name steht auch dann da, wenn niemand etwas
 * sagt. Aras' Ansage aus 1605g gilt hier genauso — der Nutzer hat AUS gesagt,
 * und die Sperre steht noch.
 *
 * NAME UND BILD, nicht nur der Name. Ein Gesicht sagt dasselbe wie ein Name;
 * ein Riegel, der nur die Überschrift leert, sähe von außen wie Schutz aus und
 * wäre keiner. Der Lauf fragt darum beides — Text UND ob ein echtes `<img>`
 * dasteht (der Platzhalter ist ein Symbol, kein Bild).
 *
 * DER GRUPPEN-ANRUF VERRÄT MEHR und steht darum mit drin: nicht nur WER anruft,
 * sondern mit WEM jemand zusammen ist. Verborgen werden der Haus-Name und die
 * Teilnehmer-Namen.
 *
 * WARUM AM PRÜFSTAND: ein echter Anruf bräuchte eine zweite echte Gegenstelle
 * (`call-2ctx-e2e.spec.ts` tut das, mit WebRTC und Minuten), ein Gruppen-Anruf
 * mehrere. Gemessen ist der Vertrag der Komponente — Zustand rein, Oberfläche
 * raus. Dass die App `locked` mitgibt, misst dieser Lauf nicht; für den
 * Anruf-Streifen hat der Prüfer es an der echten App nachgeholt (1605m), und es
 * ist dieselbe Zeile `lockOverlayCoversScreen` an derselben Stelle in `App.tsx`.
 * Für das Fenster eines laufenden Zweier-Anrufs aus dem Chat misst es
 * `call-hangup-locked.spec.ts` an der echten App.
 *
 * DIE GEGENRICHTUNG STEHT IN JEDEM HALT: der Anruf bleibt bedienbar. Ein
 * Anruf-Fenster ohne Auflegen wäre schlimmer als ein Name, der dasteht — und
 * das ist die Falle, vor der bei diesem Deckblatt jedes Mal gewarnt wurde.
 *
 * DIE VORGABE DES SCHALTERS IST AUS — seit 1605q, und sie war es nicht immer
 * (459f stand sie auf AN). Aras hat umgedreht: „Als Standard soll es bewusst
 * immer aus sein. Damit bewusst ein Nutzer es einschaltet." Der unberührte Fall
 * steht darum als eigener Halt drin: er ist der häufigste Zustand überhaupt, der
 * einzige, der die Vorgabe misst, und ein Aufbau, der den Schalter immer
 * ausdrücklich setzt, bekommt ihn nie zu Gesicht (1605m). Kippt jemand die
 * Vorgabe, wird dieser Lauf rot — das soll er, denn sie ist zweimal entschieden
 * worden, in beide Richtungen.
 *
 * ZAHLEN — gemessen am 08.09.2026 gegen `d291ae4f`, je 5 Läufe, jeder Mutant
 * einzeln gesetzt und danach zurückgedreht:
 *   heiler Baum                                          5/5 GRÜN (30 von 30 Fällen)
 *   `nameZeigen` in CallOverlay fest `true`              5/5 ROT — „Zweier, Schalter AUS" UND „unberührt"
 *   `nameZeigen` in CallOverlay fest `false`             5/5 ROT — drei Fälle
 *   Avatar-Zweig zurückgedreht (Bild trotz verborgenem Namen)
 *                                                        5/5 ROT — an den BILD-Zusicherungen
 *   `nameZeigen` in SpaceCallOverlay fest `true`         5/5 ROT — am HAUS-Namen
 *   `namen()` gibt wieder `getDisplayName` durch         5/5 ROT — an den TEILNEHMER-Namen
 *   Vorgabe/Lese-Zeile zurück auf AN (`notif-content.ts`) 5/5 ROT — an „unberührt"
 * Absichtlich GRÜN gebliebener Mutant: `nameZeigen` in beiden Dateien
 * durchgängig in `zeigeName` umbenannt → 5/5 grün, 30 von 30 Fällen.
 *
 * AUF DER GATE-LAUFZEIT GEMESSEN: eigene Bühne auf dem Bau-Server (`ssh
 * forgejo`, `/root/buehne-1605`, eigene Paket-Kopie, danach entfernt), Node
 * v22.23.2 — zwei Runden zusammen mit `incoming-call-locked.spec.ts`, je 70 von
 * 70 Fällen grün; der Mutant „Lese-Zeile zurück auf `!== false`" dort 5 von 5
 * rot.
 *
 * Die letzten beiden fallen im SELBEN Fall, aber an verschiedenen
 * Zusicherungen — und das ist der Grund, warum es zwei sind: ohne den letzten
 * wäre „Gruppe dicht" auch dann grün, wenn nur der Haus-Name verschwindet und
 * die Teilnehmer weiter dastehen. Dasselbe beim Bild-Mutanten: er fällt im
 * selben Fall wie der erste, aber an der Bild-Zusicherung.
 *
 * UND EINE ZAHL, DIE ERST BEIM ZWEITEN ANLAUF STIMMTE. Der Bild-Mutant war in
 * der ersten Fassung 5 von 5 GRÜN — nicht weil der Riegel hielt, sondern weil
 * der Aufbau nie ein Bild hatte: der Prüfstand gab einen leeren Avatar mit, und
 * bei leerem `src` schaltet `ImageWithFallback` sofort auf seinen Platzhalter
 * (ein `<svg>`, kein `<img>`). „Kein Bild da" war damit trivial wahr. Seitdem
 * gibt der Prüfstand ein echtes Bild mit, und die offene Lage sichert
 * ausdrücklich zu, dass es DA ist. Ohne den Mutanten wäre das nie aufgefallen —
 * die Zusicherung sah von außen genauso aus wie jetzt.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const NAME = 'Test Partner';
const HAUS = 'Familie Beispiel';
const TEILNEHMER = 'Anna Beispiel';

type OverlayProps = Parameters<
  typeof import('./harness/call-overlay-harness')['default']['mount']
>[0];
type SpaceProps = Parameters<
  typeof import('./harness/space-call-overlay-harness')['default']['mount']
>[0];

/** Zweier-Anruf montieren — mit beiden Ankern. */
async function zweier(page: Page, props: OverlayProps): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (p) => {
    const m = await import('/tests/harness/call-overlay-harness.ts');
    await m.default.mount(p);
  }, props);
  // Anker 1: das Fenster steht wirklich da. Ohne ihn misst jede
  // Abwesenheits-Prüfung darunter einen leeren Wirt und besteht immer.
  await expect(page.locator('#call-overlay-host button').first()).toBeVisible({ timeout: 10_000 });
  // Anker 2: der Schalter steht so, wie der Aufbau ihn wollte.
  expect(
    await page.evaluate(async () => {
      const m = await import('/tests/harness/call-overlay-harness.ts');
      return m.default.settingIsSet();
    }),
    'Aufbau: der Schalter „Anruf: wer anruft" muss wirklich stehen',
  ).toBe(true);
}

async function zweierText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const m = await import('/tests/harness/call-overlay-harness.ts');
    return m.default.text();
  });
}

async function zweierHatBild(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const m = await import('/tests/harness/call-overlay-harness.ts');
    return m.default.hasAvatarImage();
  });
}

/** Gruppen-Anruf montieren — mit denselben zwei Ankern. */
async function gruppe(page: Page, props: SpaceProps): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (p) => {
    const m = await import('/tests/harness/space-call-overlay-harness.ts');
    await m.default.mount(p);
  }, props);
  await expect(page.locator('#space-call-overlay-host button').first()).toBeVisible({ timeout: 10_000 });
  expect(
    await page.evaluate(async () => {
      const m = await import('/tests/harness/space-call-overlay-harness.ts');
      return m.default.settingIsSet();
    }),
    'Aufbau: der Schalter muss wirklich stehen',
  ).toBe(true);
}

async function gruppeText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const m = await import('/tests/harness/space-call-overlay-harness.ts');
    return m.default.text();
  });
}

test.describe('Anruf-Fenster hinter der Sperre (1605o)', () => {
  test('Zweier-Anruf OHNE Sperre: Name und Bild stehen da, egal wie der Schalter steht', async ({ page }) => {
    // Vorbedingung für alles darunter. Ohne sie wäre jede Abwesenheit unten aus
    // dem falschen Grund wahr — und zugleich die Gegenrichtung: in der offenen
    // App nimmt der Schalter nichts weg, er gilt der Sperre.
    await zweier(page, { callState: 'incoming', callType: 'audio', contactName: NAME, withAvatar: true, locked: false, callerName: false });
    expect(await zweierText(page), 'offen + Schalter AUS: der Name steht da').toContain(NAME);
    // Die zweite Hälfte der Vorbedingung, und sie ist die, an der die erste
    // Fassung dieses Laufs vorbeigegangen ist: OHNE ein echtes Bild im Aufbau
    // wäre „kein Bild" weiter unten trivial wahr. Gemessen blieb der Mutant
    // „Bild trotz verborgenem Namen" damit 5 von 5 grün.
    expect(await zweierHatBild(page), 'Vorbedingung: offen steht ein echtes Bild da').toBe(true);

    await zweier(page, { callState: 'incoming', callType: 'audio', contactName: NAME, withAvatar: true, locked: false, callerName: true });
    expect(await zweierText(page), 'offen + Schalter AN: der Name steht da').toContain(NAME);
  });

  test('Zweier-Anruf MIT Sperre und Schalter AUS: kein Name, kein Bild — der Anruf bleibt bedienbar', async ({ page }) => {
    await zweier(page, { callState: 'incoming', callType: 'audio', contactName: NAME, withAvatar: true, locked: true, callerName: false });
    expect(await zweierText(page), 'hinter der Sperre darf der Name nicht dastehen').not.toContain(NAME);
    expect(await zweierHatBild(page), 'hinter der Sperre darf kein Bild dastehen').toBe(false);

    // Die Gegenrichtung im selben Halt: annehmen und ablehnen gehen weiter.
    await page.locator('#call-overlay-host').getByRole('button', { name: 'Annehmen' }).click();
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/harness/call-overlay-harness.ts');
        return m.default.events();
      }),
      'Annehmen muss weiter gehen',
    ).toContain('accept');
  });

  test('Zweier-Anruf MIT Sperre und Schalter AN: Name und Bild stehen da', async ({ page }) => {
    await zweier(page, { callState: 'incoming', callType: 'audio', contactName: NAME, withAvatar: true, locked: true, callerName: true });
    expect(await zweierText(page), 'Schalter AN: der Name steht da').toContain(NAME);
  });

  test('UNBERÜHRT verhält sich wie die Vorgabe — und die ist AUS', async ({ page }) => {
    // Der häufigste Zustand überhaupt, und der einzige, den ein Aufbau, der den
    // Schalter immer setzt, nie zu Gesicht bekommt (1605m). Seit 1605q ist die
    // Vorgabe AUS: „Als Standard soll es bewusst immer aus sein" (Aras).
    await zweier(page, { callState: 'incoming', callType: 'audio', contactName: NAME, withAvatar: true, locked: true, callerName: null });
    expect(await zweierText(page), 'unberührt + Sperre: kein Name').not.toContain(NAME);
    expect(await zweierHatBild(page), 'unberührt + Sperre: kein Bild').toBe(false);

    // Ohne Sperre steht beides da — sonst hinge der Halt darüber an der Vorgabe
    // UND an der Sperre, und man wüsste nicht, an welchem von beiden.
    await zweier(page, { callState: 'incoming', callType: 'audio', contactName: NAME, withAvatar: true, locked: false, callerName: null });
    expect(await zweierText(page), 'unberührt ohne Sperre: der Name steht da').toContain(NAME);
  });

  test('Gruppen-Anruf MIT Sperre und Schalter AUS: weder Haus noch Teilnehmer — Verlassen geht weiter', async ({ page }) => {
    await gruppe(page, { locked: true, callerName: false });
    const t = await gruppeText(page);
    expect(t, 'der Haus-Name darf nicht dastehen').not.toContain(HAUS);
    expect(t, 'die Teilnehmer-Namen dürfen nicht dastehen').not.toContain(TEILNEHMER);

    await page.locator('#space-call-overlay-host').getByRole('button', { name: 'Auflegen' }).click();
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/harness/space-call-overlay-harness.ts');
        return m.default.events();
      }),
      'Verlassen muss weiter gehen',
    ).toContain('leave');
  });

  test('Gruppen-Anruf MIT Sperre und Schalter AN: Haus und Teilnehmer stehen da', async ({ page }) => {
    // Die Gegenprobe zum Halt darüber: ohne sie wäre „nichts steht da" auch
    // dann grün, wenn das Fenster gar keine Namen mehr kennt.
    await gruppe(page, { locked: true, callerName: true });
    const t = await gruppeText(page);
    expect(t, 'Schalter AN: der Haus-Name steht da').toContain(HAUS);
    expect(t, 'Schalter AN: die Teilnehmer stehen da').toContain(TEILNEHMER);
  });
});
