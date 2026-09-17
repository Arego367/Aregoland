import { test, expect, type Page } from '@playwright/test';

/**
 * Der Anruf-Streifen hinter einer Sperre richtet sich nach dem Schalter des
 * Nutzers (Aufgabe 1605, Card 0.60 in `0 App Module.md`).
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
 * Benachrichtigungen, `notif-content.ts`).
 *
 * DIE VORGABE IST AUS — seit 1605q, und sie war es nicht immer. Sie stand auf AN
 * (459f, Aras: „zuverlässig, zumindest anonym"), und solange sie das tat, änderte
 * dieser Riegel für den, der nie etwas eingestellt hat — also für fast jeden —
 * gar nichts. Der Prüfer hat das gemessen und gemeldet (1605m/1605l), Aras hat
 * daraufhin umgedreht: „Als Standard soll es bewusst immer aus sein. Damit
 * bewusst ein Nutzer es einschaltet. Diese Entscheidung obliegt allein einem
 * Nutzer ob er es haben will oder nicht."
 *
 * DER UNBERÜHRTE FALL STEHT DARUM ALS EIGENER HALT UNTEN — und er ist der
 * einzige, der die Vorgabe überhaupt misst: ein Aufbau, der den Schalter in
 * jedem Fall ausdrücklich setzt, bekommt den häufigsten Zustand nie zu Gesicht.
 * Genau daran ist die erste Fassung dieses Laufs vorbeigegangen, und darum stand
 * hier zweimal eine falsche Behauptung über die Vorgabe (erst „AUS", als sie AN
 * war; das war nur zufällig der Wortlaut, der heute stimmt).
 *
 * DIE VORGABE HÄNGT AN ZWEI STELLEN, und sie tragen VERSCHIEDENE Fälle — keine
 * der beiden ist Buchführung:
 *   die Lese-Zeile (`raw.caller_name === true`, bis 1605q `!== false`) trägt den
 *     UNBERÜHRTEN Nutzer, also den Normalfall;
 *   `NOTIF_CONTENT_DEFAULTS` trägt den UNLESBAREN Speicher — dann fällt
 *     `loadNotifContentSettings` in seinen `catch` und gibt die Konstante
 *     zurück. Dieser Weg ist im Browser erreichbar, anders als der
 *     `typeof localStorage === "undefined"`-Weg darüber.
 * Beide haben darum einen eigenen Halt UND einen eigenen Mutanten, und die zwei
 * Mutanten fallen an verschiedenen Stellen (Zahlen unten). Die erste Fassung
 * dieses Kopfes schrieb, die Konstante werde nur über den Anker rot — das
 * stimmte, las sich aber, als hätte sie keine sichtbare Wirkung. Sie hat eine
 * (Befund des Prüfers, 1605t).
 *
 * DIE LÜCKE, DIE ER SCHLIESST — gemessen am Quelltext vor dem Bau (`44dff464^`,
 * `git grep` über `src`): `showCallerName()` hatte VIER Aufrufe, alle vier in
 * `use-p2p-handlers.ts` und alle vier für die Meldung des BETRIEBSSYSTEMS
 * (`nativeSetIncomingCallerName` zweimal, `nativeNotifyMissedCallCaller`, dazu
 * eine Abfrage in einem `if`). Der eigene Streifen der App fragte den Schalter
 * nirgends — die Einstellung galt also überall außer dort, wo die App selbst
 * über der eigenen Sperre steht. (Die erste Fassung sagte „drei"; der Schluss
 * blieb derselbe, die Zahl nicht.)
 *
 * WAS DIESER LAUF NICHT IST: eine Quelltext-Prüfung. Er lädt die ECHTE
 * Komponente über den Prüfstand und liest, was auf dem Schirm steht.
 *
 * WAS SICH AM SICHTBAREN TEXT GEÄNDERT HAT, damit es niemand für nichts hält:
 * die zwei Zeilen standen vorher als deutscher Festtext im Bauteil
 * („Eingehender Anruf …") und stehen jetzt als `call.incomingAudio` /
 * `call.incomingVideo`. Kein NEUER Schlüssel — beide gibt es in allen 27
 * Sprachen (nachgezählt), und `CallOverlay` benutzt genau dieselben. Zwei
 * Folgen, beide gemessen: der Streifen ist ab jetzt übersetzt statt deutsch,
 * und die drei Punkte am Ende fallen weg (sie standen im Festtext, nicht im
 * Schlüssel). Die erste Fassung schrieb „es entsteht kein neuer Text" — richtig
 * war daran nur der Teil über die Schlüssel.
 *
 * WARUM AM PRÜFSTAND UND NICHT AN DER ECHTEN APP: ein eingehender Anruf entsteht
 * aus einem P2P-Signal; ihn herzustellen hieße, eine zweite echte Gegenstelle
 * aufzubauen (`call-2ctx-e2e.spec.ts` tut das, mit WebRTC und Minuten). Gemessen
 * ist hier der Vertrag der Komponente — Zustand rein, Oberfläche raus.
 *
 * DASS DER AUFRUFER `locked` WIRKLICH MITGIBT, misst dieser Lauf nicht. Er ist
 * deshalb aber keine offene Frage mehr: der Prüfer hat es an der ECHTEN App
 * nachgeholt (1605m) — echter Sperr-Schirm, echter Streifen, nur der Zustand
 * eingespeist, die Verdrahtung unangetastet; alle sechs Verfassungen wie hier,
 * und sein Instrument wird mit einem Mutanten rot. Steht hier, damit der
 * Nächste den Rest nicht für ungemessen hält.
 *
 * DER AUFBAU-MODUS IST EIN RANDFALL, KEIN NORMALFALL — auch das aus 1605m: bei
 * nur EINEM Anruf gibt `App.tsx` dem Streifen `null` (`incomingCall.roomId !==
 * connectingCall?.roomId`), es steht dann das Anruf-Fenster da. Der Streifen
 * erreicht diesen Zustand nur, wenn daneben ein anderer Anruf im Aufbau ist.
 * Erreichbar ist er, also wird er hier gemessen; wer ihn an der echten App
 * sucht, braucht zwei Anrufe.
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
 * ZWEI RIEGEL, ZWEI GRÜNDE. Der eine hängt am Schalter (der Name), der andere
 * NICHT: die eigenen Ablehn-Vorlagen sind hinter der Sperre gar nicht zu
 * erreichen. Das sind Sätze, die der BESITZER geschrieben hat („Bin beim Arzt,
 * melde mich nachher") — sie standen hinter der Sperre offen da, und ein Tipp
 * schickte sie in seinem Namen los (gemessen, 1605l). „Anruf: wer anruft" deckt
 * das nicht ab: der Schalter handelt vom Anrufer, nicht vom Besitzer. Darum
 * wird dieser Halt mit Schalter AN gemessen — hinge der Riegel doch am
 * Schalter, wäre er rot.
 *
 * ZAHLEN — gemessen am 08.09.2026 gegen `d291ae4f`, je 5 Läufe, jeder Mutant
 * einzeln gesetzt und danach zurückgedreht:
 *   heiler Baum                                         5/5 GRÜN (45 von 45 Fällen)
 *   `nameZeigen` fest auf `true` (der Stand VOR 1605g)  5/5 ROT — vier Fälle
 *   `nameZeigen` fest auf `false`                       5/5 ROT — drei Fälle
 *   `nameZeigen = !locked` (Schalter gar nicht gelesen) 5/5 ROT — nur „Schalter AN"
 *   `!locked` am Vorlagen-KNOPF zurückgedreht           5/5 ROT — nur „Vorlagen nicht zu erreichen"
 *   `!locked` an der offenen LISTE zurückgedreht        5/5 ROT — nur „Sperre geht zu, Liste offen"
 *   nur die VORGABE zurück auf `true`                   5/5 ROT — an „kaputter Speicher" UND „unberührt"
 *   nur die LESE-Zeile zurück auf `!== false`           5/5 ROT — NUR an „unberührt"
 *   beide zurück (der Stand VOR 1605q)                  5/5 ROT — an „unberührt"
 * Zusammen sterben sie an allen neun Fällen; jeder Fall wird von mindestens
 * einem Mutanten getroffen, es bleibt also keiner unbelegt.
 *
 * DASS DIE ZWEI VORGABE-MUTANTEN VERSCHIEDEN FALLEN, ist der eigentliche Beleg:
 * „nur die Lese-Zeile" lässt den kaputten Speicher grün (der geht durch den
 * `catch`, nicht durch die Zeile), „nur die Konstante" macht beide rot. Zwei
 * Halte, zwei Wege — und keiner von beiden ist doppelt gemoppelt.
 *
 * EIN MUTANT IST SCHWÄCHER GEWORDEN, und das gehört gesagt: „Schalter gar nicht
 * gelesen" fiel früher an ZWEI Halten, jetzt nur noch am ausdrücklichen AN. Der
 * Grund ist die neue Vorgabe — wer den Schalter ignoriert und wer ihn liest,
 * kommen im unberührten Fall zum selben Ergebnis. Der Fall „ausdrücklich AN"
 * trägt damit ZWEI Zusagen allein: dass der Schalter überhaupt gelesen wird, und
 * dass eine gespeicherte Wahl nicht überstimmt wird. Wer dort kürzt, nimmt beide
 * mit (Befund des Prüfers, 1605t).
 * Die letzten zwei sind zwei Mutanten für EINE Sache, und das ist Absicht: der
 * Knopf ist der Weg hinein, die Liste der Zustand danach. Wer nur den Knopf
 * zuhält, lässt eine Liste offen stehen, die beim Zugehen der Sperre schon
 * aufgeklappt war — ein zugeklappter Knopf ist keine geschlossene Tür.
 * Der dritte ist der, der sonst gefehlt hätte: ohne ihn wäre „hinter der Sperre
 * kein Name" auch dann grün, wenn der Schalter überhaupt nicht gelesen wird —
 * und dann stünde dort eine Regel von uns statt der Wahl des Nutzers.
 * Absichtlich GRÜN gebliebener Mutant: `nameZeigen` durchgängig in `zeigeName`
 * umbenannt → 5/5 grün, 35 von 35 Fällen (gemessen vor dem Vorgabe-Wechsel, mit
 * sieben Fällen; der Lauf hängt am Ergebnis, nicht am Namen).
 *
 * AUF DER GATE-LAUFZEIT GEMESSEN: eigene Bühne auf dem Bau-Server (`ssh
 * forgejo`, `/root/buehne-1605`, eigene Paket-Kopie, danach entfernt), Node
 * v22.23.2 statt v22.22.1. In der Fassung mit fünf Fällen elf Runden à 25; nach
 * dem Vorgabe-Wechsel zwei Runden à 70 zusammen mit dem Anruf-Fenster-Lauf; mit
 * dem kaputten Speicher noch einmal vier Runden à 75, alle grün. Der Mutant
 * „Lese-Zeile zurück" dort 5 von 5 rot, der Mutant „Konstante zurück" 3 Runden à
 * 10 von 45 rot, jedes Mal an denselben zwei Halten wie hier.
 *
 * EINE MUTANTEN-RUNDE DORT FIEL AUS DER REIHE, und das steht hier, damit ein
 * abweichendes Ergebnis nicht als neu gilt: der ERSTE Lauf des Mutanten
 * „Konstante zurück" meldete **19 von 45** rot statt 10 — die neun zusätzlichen
 * in Fällen, die den Schalter ausdrücklich setzen und von der Konstante gar
 * nicht abhängen. Danach dreimal wieder genau 10, mit identischem Fehlertext,
 * und dieselbe Mutation lokal mit 1 und mit 4 Arbeitern ebenfalls 10. Erklären
 * kann ich die 19 nicht; ich habe beim ersten Lauf nur die Zusammenfassung
 * mitgeschrieben und den Fehlertext nicht. Es ist das zweite Mal, dass dieser
 * Lauf auf jener Maschine einmalig mehr meldet als danach reproduzierbar ist
 * (siehe die Notiz weiter unten) — wer dort ein drittes Mal etwas Abweichendes
 * sieht, sucht die Ursache, statt zu wiederholen.
 *
 * EINMAL GESEHEN, NICHT REPRODUZIERBAR, und das steht hier, damit ein Rot an
 * dieser Stelle nicht als neu gilt: die ERSTE Runde dort war 20 grün / 5 rot —
 * also EIN Fall in allen fünf Wiederholungen, mithin nicht zufällig, sondern
 * für diesen Moment fest. WELCHER Fall, weiß ich nicht: die Ausgabe war auf die
 * Zusammenfassung gefiltert, und die Artefakte hat der nächste Lauf
 * weggeräumt — das ist mein Fehler und der Grund, warum hier eine Lücke steht
 * statt einer Ursache. Danach 10 Runden = 250 Fälle grün, darunter: mit
 * gelöschtem Vite-Zwischenspeicher, mit frisch kopiertem `node_modules`, und
 * einmal die Startfolge Zeichen für Zeichen nachgestellt (Bühne gelöscht, neu
 * übertragen, Pakete neu kopiert, sofort gefahren). Macht 275 von 280 Fällen
 * grün, alle fünf roten in EINER Runde. Wer hier ein Rot sieht: es wäre das
 * zweite Mal — dann ist die Ursache zu suchen, nicht der Lauf zu wiederholen.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const NAME = 'Anna Beispiel';
/** Die Zeile, die IMMER dasteht — der Anker für jede Abwesenheits-Prüfung. */
const ANRUF_ZEILE = 'Eingehender Anruf';
const VIDEO_ZEILE = 'Eingehender Videoanruf';
/** Der eingebaute Wortlaut der Ablehn-Vorlage (`call.rejectMsgDefault`). */
const VORLAGE = 'Ich kann jetzt nicht reden';
/** Der Knopf, der die Vorlagen-Liste aufklappt. */
const VORLAGEN_KNOPF = 'Mit Nachricht ablehnen';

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
  await expect(page.locator('#incoming-call-host [role="alert"]:not(:empty)')).toBeVisible({ timeout: 10_000 });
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

  test('UNBERÜHRT verhält sich wie die Vorgabe — und die ist AUS', async ({ page }) => {
    // Der häufigste Zustand überhaupt: der Schalter wurde nie angefasst. Ein
    // Aufbau, der ihn in jedem Fall setzt, bekommt ihn nie zu Gesicht — und
    // genau daran ist die erste Fassung dieses Laufs vorbeigegangen (1605m).
    //
    // Der Halt misst NUR die Vorgabe, nicht ob sie richtig ist. Kippt jemand
    // sie, wird er rot — und das ist der Punkt: das wäre eine
    // Produkt-Entscheidung und keine, die still passieren darf. Sie ist zweimal
    // entschieden worden, in beide Richtungen: 459f AN, 1605q AUS („Als Standard
    // soll es bewusst immer aus sein" — Aras). Genau deshalb steht sie in einem
    // Halt und nicht in einem Kommentar.
    await mount(page, { locked: true, callerName: null });
    expect(
      await text(page),
      'unberührt + Sperre: kein Name, weil die Vorgabe AUS ist',
    ).not.toContain(NAME);
    // Der Anruf selbst bleibt sichtbar — sonst wäre der Halt auch dann grün,
    // wenn der Streifen gar nichts mehr zeigte.
    expect(await text(page), 'die Anruf-Zeile muss stehenbleiben').toContain(ANRUF_ZEILE);

    // OHNE Sperre steht er trotzdem da: die Vorgabe gilt dem gesperrten Gerät,
    // nicht der offenen App. Ohne diese Zeile hinge der Halt darüber an der
    // Vorgabe UND an der Sperre, und man wüsste nicht, an welchem von beiden.
    await mount(page, { locked: false, callerName: null });
    expect(await text(page), 'unberührt ohne Sperre: der Name steht da').toContain(NAME);
  });

  test('ausdrücklich AUS ist dasselbe wie unberührt — die Wahl wird nicht überstimmt', async ({ page }) => {
    // Die Gegenprobe zur Vorgabe: ein gespeichertes `false` und gar nichts
    // Gespeichertes führen zum selben Bild. Das ist die eine Hälfte von Aras'
    // Satz („diese Entscheidung obliegt allein einem Nutzer"); die andere — ein
    // gespeichertes AN bleibt AN — steht im Halt „Schalter AN" darunter.
    await mount(page, { locked: true, callerName: false });
    expect(await text(page), 'ausdrücklich AUS + Sperre: kein Name').not.toContain(NAME);
  });

  test('KAPUTTER Speicher fällt auf die Vorgabe — der Weg, auf dem die Konstante wirkt', async ({ page }) => {
    // Der einzige Fall, in dem `NOTIF_CONTENT_DEFAULTS` im Browser wirklich
    // gelesen wird: `loadNotifContentSettings` fällt bei unlesbarem Speicher in
    // den `catch` und gibt die Konstante zurück. Ohne diesen Halt sähe die
    // Konstante wie Buchführung aus — und der Nächste räumte sie weg, weil sie
    // „nur bei fehlendem localStorage" greift. Sie trägt Verhalten, nur auf
    // einem anderen Weg als die Lese-Zeile (Befund des Prüfers, 1605t).
    await mount(page, { locked: true, callerName: 'kaputt' });
    expect(await text(page), 'kaputter Speicher + Sperre: kein Name').not.toContain(NAME);
    expect(await text(page), 'die Anruf-Zeile muss stehenbleiben').toContain(ANRUF_ZEILE);
  });

  test('MIT Sperre und Schalter AN steht der Name da', async ({ page }) => {
    // ZWEI Zusagen an einem Halt, und wer hier kürzt, nimmt beide mit:
    // (1) der Schalter wird überhaupt gelesen — seit der Vorgabe AUS ist das
    //     der einzige Fall, der das noch belegt (im unberührten Fall kommen
    //     „gelesen" und „ignoriert" zum selben Ergebnis);
    // (2) eine gespeicherte Wahl wird nicht überstimmt — die zweite Hälfte von
    //     Aras' Satz aus 1605q (Befund des Prüfers, 1605t).
    // Der Schalter ist eine Wahl des Nutzers, keine Empfehlung: schaltet er ihn
    // ein, steht der Name auch hinter der Sperre.
    await mount(page, { locked: true, callerName: true });
    expect(await text(page), 'Schalter AN: der Name steht da').toContain(NAME);
  });

  test('die eigenen Ablehn-Vorlagen sind hinter der Sperre nicht zu erreichen', async ({ page }) => {
    // EIGENER Riegel mit eigenem Grund, unabhängig vom Schalter: die Vorlagen
    // sind Sätze, die der BESITZER geschrieben hat („Bin beim Arzt …"). Hinter
    // der Sperre standen sie offen da, und ein Tipp schickte sie in seinem Namen
    // los (gemessen, 1605l). „Anruf: wer anruft" deckt das nicht ab — der
    // Schalter handelt vom Anrufer, nicht vom Besitzer. Darum wird hier mit
    // Schalter AN gemessen: hinge der Riegel doch am Schalter, wäre dieser Halt
    // rot.
    await mount(page, { locked: false, callerName: true });
    await page.getByRole('button', { name: VORLAGEN_KNOPF }).click();
    await expect(
      page.getByText(VORLAGE),
      'Vorbedingung: ohne Sperre geht die Vorlagen-Liste auf',
    ).toBeVisible();

    await mount(page, { locked: true, callerName: true });
    await expect(
      page.getByRole('button', { name: VORLAGEN_KNOPF }),
      'hinter der Sperre gibt es den Knopf nicht',
    ).toHaveCount(0);
    expect(await text(page), 'hinter der Sperre steht keine Vorlage da').not.toContain(VORLAGE);

    // Ablehnen und Annehmen bleiben — die Gegenrichtung im selben Halt.
    await page.getByRole('button', { name: 'Ablehnen', exact: true }).click();
    await page.getByRole('button', { name: 'Annehmen', exact: true }).click();
    const gemeldet = await page.evaluate(async () => {
      const m = await import('/tests/harness/incoming-call-banner-harness.ts');
      return m.default.events();
    });
    expect(gemeldet, 'Ablehnen muss weiter gehen').toContain('reject');
    expect(gemeldet, 'Annehmen muss weiter gehen').toContain('accept');
  });

  test('geht die Sperre zu, während die Liste OFFEN steht, verschwindet sie', async ({ page }) => {
    // Der Fall, den ein frisches Mounten nicht stellen kann: die App legt sich
    // von selbst schlafen (`useAutoLock`), während die Liste aufgeklappt ist.
    // Verschwände dann nur der Knopf, stünden die eigenen Sätze weiter offen da
    // — ein zugeklappter Knopf ist keine geschlossene Tür.
    await mount(page, { locked: false, callerName: true });
    await page.getByRole('button', { name: VORLAGEN_KNOPF }).click();
    await expect(page.getByText(VORLAGE), 'Vorbedingung: die Liste steht offen').toBeVisible();

    await page.evaluate(async () => {
      const m = await import('/tests/harness/incoming-call-banner-harness.ts');
      await m.default.setLocked(true);
    });
    await expect(
      page.getByText(VORLAGE),
      'die offene Liste muss beim Zugehen der Sperre verschwinden',
    ).toHaveCount(0);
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
