import { test, expect, type Page } from '@playwright/test';

/**
 * Der Anruf-Streifen hinter einer Sperre richtet sich nach dem Schalter des
 * Nutzers (Aufgabe 1605, Card 0.60 in `0 App Modul.md`).
 *
 * WARUM ES DIESEN LAUF GIBT. 1605 hat alles hinter einer Vollbild-Sperre
 * stillgelegt — bis auf die Ebenen, die ÜBER ihr liegen. Der Anruf-Streifen ist
 * eine davon (`z-[200]`): er bleibt bedienbar, sonst stünde ein klingelnder
 * Anruf da, den niemand annehmen kann. Er nennt dabei aber den NAMEN des
 * Anrufers, und das ist etwas über einen Menschen — auf einem Gerät, das
 * niemand entsperrt hat.
 *
 * Aras hat entschieden (1605g): „Wir haben dafür die Einstellung gemacht, das
 * der Nutzer selber entscheidet was und wo er sehen will." Der Anruf kommt also
 * durch; WAS dabei dasteht, entscheidet „Anruf: wer anruft" (Einstellungen →
 * Benachrichtigungen, `notif-content.ts`, Vorgabe AUS).
 *
 * DIE LÜCKE, DIE ER SCHLIESST — gemessen am Quelltext vor dem Bau: `showCallerName()`
 * hatte drei Fundstellen, alle drei in `use-p2p-handlers.ts` und alle drei für
 * die Meldung des BETRIEBSSYSTEMS (`nativeSetIncomingCallerName`,
 * `nativeNotifyMissedCallCaller`). Der eigene Streifen der App fragte den
 * Schalter nirgends — die Einstellung galt also überall außer dort, wo die App
 * selbst über der eigenen Sperre steht.
 *
 * WAS DIESER LAUF NICHT IST: eine Quelltext-Prüfung. Er lädt die ECHTE
 * Komponente über den Prüfstand und liest, was auf dem Schirm steht.
 *
 * WARUM AM PRÜFSTAND UND NICHT AN DER ECHTEN APP: ein eingehender Anruf entsteht
 * aus einem P2P-Signal; ihn herzustellen hieße, eine zweite echte Gegenstelle
 * aufzubauen (`call-2ctx-e2e.spec.ts` tut das, mit WebRTC und Minuten). Gemessen
 * ist hier der Vertrag der Komponente — Zustand rein, Oberfläche raus. Dass der
 * Aufrufer `locked` wirklich mitgibt, misst dieser Lauf NICHT; das ist der
 * benannte Rest, und `App.tsx` trägt den Grund an der Stelle.
 *
 * JEDER HALT HAT EINEN ANKER. Der Lauf prüft an drei Stellen ABWESENHEIT (der
 * Name steht NICHT da) — und die ist an einem leeren Wirt trivial wahr. Vor
 * jedem Ablesen steht darum ein positiver Anker: die Anruf-Zeile selbst muss
 * dastehen, und der Schalter muss wirklich so stehen, wie der Aufbau ihn wollte
 * (`settingIsSet`). Fehlt eines, wird der Lauf ROT statt still grün. Der zweite
 * Anker ist nicht Kosmetik: der Schalter wird über den echten Speicher-Weg
 * gesetzt, und ein Aufbau, bei dem das stillschweigend misslingt, bestünde jede
 * Abwesenheits-Prüfung.
 *
 * ZAHLEN — gemessen am 07.09.2026 gegen `c11bf6ff`, je 5 Läufe, jeder Mutant
 * einzeln gesetzt und danach zurückgedreht:
 *   heiler Baum                                         5/5 GRÜN (20 von 20 Fällen)
 *   `nameZeigen` fest auf `true` (der Stand VOR 1605g)  5/5 ROT — „Sperre + Schalter AUS" UND „Video/Aufbau"
 *   `nameZeigen` fest auf `false`                       5/5 ROT — „ohne Sperre" UND „Schalter AN"
 *   `nameZeigen = !locked` (Schalter gar nicht gelesen) 5/5 ROT — NUR „Schalter AN"
 * Zusammen sterben sie an allen VIER Fällen; jeder Fall wird von mindestens
 * einem Mutanten getroffen, es bleibt also keiner unbelegt.
 * Der dritte ist der, der sonst gefehlt hätte: ohne ihn wäre „hinter der Sperre
 * kein Name" auch dann grün, wenn der Schalter überhaupt nicht gelesen wird —
 * und dann stünde dort eine Regel von uns statt der Wahl des Nutzers.
 * Absichtlich GRÜN gebliebener Mutant: `nameZeigen` durchgängig in `zeigeName`
 * umbenannt → 5/5 grün (der Lauf hängt am Ergebnis, nicht am Namen).
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const NAME = 'Anna Beispiel';
/** Die Zeile, die IMMER dasteht — der Anker für jede Abwesenheits-Prüfung. */
const ANRUF_ZEILE = 'Eingehender Anruf';
const VIDEO_ZEILE = 'Eingehender Videoanruf';

type MountProps = Parameters<
  typeof import('./harness/incoming-call-banner-harness')['default']['mount']
>[0];

async function mount(page: Page, props: MountProps): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (p) => {
    const m = await import('/tests/harness/incoming-call-banner-harness.ts');
    await m.default.mount(p);
  }, props);
  // Anker 1: der Streifen steht wirklich da. Ohne ihn misst alles darunter
  // einen leeren Wirt — und eine Abwesenheits-Prüfung besteht dort immer.
  await expect(page.locator('#incoming-call-host [role="alert"]')).toBeVisible({ timeout: 10_000 });
  // Anker 2: der Schalter steht so, wie der Aufbau ihn wollte.
  expect(
    await page.evaluate(async () => {
      const m = await import('/tests/harness/incoming-call-banner-harness.ts');
      return m.default.settingIsSet();
    }),
    'Aufbau: der Schalter „Anruf: wer anruft" muss wirklich gesetzt sein',
  ).toBe(true);
}

async function text(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const m = await import('/tests/harness/incoming-call-banner-harness.ts');
    return m.default.text();
  });
}

test.describe('Anruf-Streifen hinter der Sperre (1605g)', () => {
  test('OHNE Sperre steht der Name da — egal wie der Schalter steht', async ({ page }) => {
    // Die Vorbedingung für alles darunter: wäre der Name auch offen weg, würde
    // jede Abwesenheits-Prüfung unten aus dem falschen Grund bestehen. Und es
    // ist zugleich die Gegenrichtung: in der offenen App nimmt der Schalter
    // nichts weg — er gilt der Sperre, nicht der App.
    await mount(page, { locked: false, callerName: false });
    expect(await text(page), 'offen und Schalter AUS: der Name steht da').toContain(NAME);

    await mount(page, { locked: false, callerName: true });
    expect(await text(page), 'offen und Schalter AN: der Name steht da').toContain(NAME);
  });

  test('MIT Sperre und Schalter AUS steht kein Name — der Anruf aber schon', async ({ page }) => {
    await mount(page, { locked: true, callerName: false });
    const t = await text(page);
    expect(t, 'hinter der Sperre darf der Name nicht dastehen').not.toContain(NAME);
    // Die Gegenrichtung im selben Halt: der Anruf ist weiter zu sehen und
    // anzunehmen. Ein Streifen, der gar nichts mehr sagt, wäre kein Schutz,
    // sondern ein verlorener Anruf.
    expect(t, 'die Anruf-Zeile muss stehenbleiben').toContain(ANRUF_ZEILE);
    await page.getByRole('button', { name: 'Annehmen' }).click();
    expect(
      await page.evaluate(async () => {
        const m = await import('/tests/harness/incoming-call-banner-harness.ts');
        return m.default.events();
      }),
      'Annehmen muss weiter gehen',
    ).toContain('accept');
  });

  test('MIT Sperre und Schalter AN steht der Name da', async ({ page }) => {
    // Der Schalter ist eine Wahl des Nutzers, keine Empfehlung: schaltet er ihn
    // ein, steht der Name auch hinter der Sperre.
    await mount(page, { locked: true, callerName: true });
    expect(await text(page), 'Schalter AN: der Name steht da').toContain(NAME);
  });

  test('auch beim Video-Anruf und im Aufbau-Modus', async ({ page }) => {
    // Zwei weitere Wege, auf denen derselbe Streifen entsteht. Sie sind hier,
    // weil eine Funktion, die auf mehreren Wegen Ja sagt, als GANZE angefasst
    // gehört: der Video-Fall tauscht die Zeile aus, der Aufbau-Modus (739) tauscht
    // sie gegen „Verbindung wird hergestellt …" — beide gingen an einer Fassung
    // vorbei, die nur den Audio-Fall abdeckt.
    await mount(page, { locked: true, callerName: false, callType: 'video' });
    const v = await text(page);
    expect(v, 'Video, Schalter AUS: kein Name').not.toContain(NAME);
    expect(v, 'Video: die Anruf-Zeile muss stehenbleiben').toContain(VIDEO_ZEILE);

    await mount(page, { locked: true, callerName: false, connecting: true });
    expect(await text(page), 'Aufbau-Modus, Schalter AUS: kein Name').not.toContain(NAME);
  });
});
