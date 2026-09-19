/**
 * Die Zeile über eine nicht bestätigte Umzugs-Ankündigung, im echten Schirm
 * (1705, Card 0.1.80; die Messung des Zustands steht in Card 11.36).
 *
 * WOZU EIN BROWSER-LAUF, wo Abschnitt 8o in `tests/group-move.smoke.mjs` die
 * Absage schon festnagelt: Der Smoke misst, WAS gemerkt wird und WELCHER Satz
 * daraus folgt. Hier geht es um das, was er nicht sehen kann — dass der Schirm
 * das auch liest. Die beiden Fehler dabei sehen entgegengesetzt aus, und ein
 * Lauf, der nur eine Richtung misst, kann sie nicht unterscheiden:
 *
 *  • Eine Zeile, die NIE erscheint, ist tote Deko — dann steht die Gruppe
 *    wieder einfach da und nichts sagt warum, also genau das „geht nicht" ohne
 *    Grund, gegen das die ganze Aufgabe steht (**P14**).
 *  • Eine Zeile, die IMMER steht, ist Lärm (**P13**) — sie stünde dann an jeder
 *    Gruppe, an der gar nichts ist.
 *
 * Darum zwei Gruppen nebeneinander: eine mit Absage, eine heile.
 *
 * DER SATZ WIRD NICHT EINGETIPPT, sondern zur Laufzeit aus dem Sprach-Schlüssel
 * gelesen. Gefragt ist „steht der Satz DIESES Schlüssels da", nicht „steht
 * dieser Wortlaut da": eine Umformulierung durch den Designer macht niemandem
 * etwas kaputt und darf diesen Lauf nicht rot machen (dieselbe Regel wie beim
 * Mutanten M-F in 11.36).
 *
 * SEIT 1705m misst er eine zweite Zusage mit, und die ist der eigentliche Grund
 * für Lauf 3 und 4: **eine Namens-Behauptung darf nur dastehen, wo dieses Gerät
 * verglichen hat.** Die Zeile sagte „mit demselben Namen", ohne je hingesehen zu
 * haben — sie bestand die einzige Prüfung der ersten Runde (kein Platzhalter im
 * Satz) und war trotzdem falsch, während die Karte darunter
 * „KLICK-HIER-GEWINNSPIEL" hieß (Befund des Testers, 1705k).
 *
 * MUTANTEN — 4 gesetzt, jeder vor dem Ablesen im Baum belegt, jeder stirbt an
 * einem ANDEREN Halt (19.09.2026, gegen 8303e6e9):
 *   R1  Zeile nie gerendert (`announced` fest leer)    → alle Läufe rot
 *   R2  Zeile immer gerendert (`if (!announced)` weg) → nur Lauf 1 rot, und
 *       zwar an der ZAHL — die übrigen bleiben grün, weil ihre Zeile ja steht
 *   R3  Satz-Wahl fest auf `groupMoveUnverified`      → Lauf 2 und 4 rot
 *   R4  der Namens-Vergleich fällt weg (`sameName` fest `true`) → Lauf 3 rot
 * Heiler Baum: 4 bestanden.
 * R1 und R2 sind ausdrücklich ein PAAR und decken einander ab: fällt R1 weg,
 * bliebe eine Zeile unbemerkt, die nie erscheint; fällt R2 weg, eine, die immer
 * steht. R3 belegt, dass der Schirm die Wahl wirklich aus `refusedGroupMoveLine`
 * nimmt und nicht bloß irgendeinen der Sätze zeigt. **Lauf 3 und 4 sind ebenso
 * ein Paar:** allein gemessen hieße „keine Namens-Behauptung" bloß, dass es die
 * Behauptung gar nicht mehr gibt — erst die Gegenrichtung zeigt, dass sie
 * dasteht, wo sie wahr ist.
 *
 * Läuft als:  npx playwright test tests/group-move-refused-row.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';

const ALT = 'group-1705aaaa11112222bbbb';
const ANGEKUENDIGT = 'group-g' + '5'.repeat(24) + '6'.repeat(24);
const HEIL = 'group-1705cccc11112222dddd';

/**
 * Ein Gerät mit zwei Gruppen — eine mit Absage, eine heile.
 *
 * `stufe` entscheidet, was mit einer WARTENDEN Einladung passiert, und das ist
 * kein Beiwerk: bei einem erwachsenen Konto nimmt der Start sie sofort an
 * (`groupAdmission() === "self"`), sie wartet also gar nicht. Wartend gibt es
 * sie nur dort, wo sie es im gemessenen Fall auch ist — bei einem Kind unter 12
 * (1705a). Gemessen statt angenommen: der erste Anlauf dieses Laufs stand auf
 * einem erwachsenen Konto und bekam den schlichten Satz, weil die Einladung
 * beim Öffnen des Kreises längst angenommen war.
 */
async function buehne(page: Page, stufe = 18): Promise<void> {
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.goto('/');
  await page.evaluate(async (lvl) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Umzugs Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: lvl, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    if (lvl < 12) {
      const roh = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
      localStorage.setItem('aregoland_identity', JSON.stringify({ ...roh, is_child: true }));
    }
  }, stufe);

  await page.evaluate(async ({ alt, heil, announced }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    for (const [id, name] of [[alt, 'Unsere Runde'], [heil, 'Nachbarn']] as const) {
      saveGroupMeta({ id, name, createdAt: new Date().toISOString() });
      saveGroupMembers(id, [{ deviceId: 'FREMD-1', displayName: 'Mitglied', role: 'owner' }]);
      savePersistedChat({
        id, name, avatarUrl: '', isGroup: true, lastMessage: '',
        roomId: id, time: '10:00', sortKey: Date.now(), unreadCount: 0,
      });
    }
    // Die Absage über den ECHTEN Schreib-Weg, nicht von Hand in den Speicher:
    // ein handgebauter Eintrag prüfte die Form, die der Schreibende im Kopf
    // hatte, nicht die, die der Empfangs-Weg wirklich ablegt.
    const { noteRefusedGroupMove } = await import('/src/app/lib/group-move-refused.ts');
    noteRefusedGroupMove(alt, announced);
  }, { alt: ALT, heil: HEIL, announced: ANGEKUENDIGT });
}

/** Den Satz eines Schlüssels so lesen, wie die App ihn zeigt. */
async function satz(page: Page, key: string): Promise<string> {
  return page.evaluate(async (k) => {
    const { default: i18n } = await import('/src/i18n/i18n.ts');
    return i18n.t(k);
  }, key);
}

async function oeffneKreis(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
}

test('Eine nicht bestätigte Umzugs-Ankündigung sagt es — an der eigenen Gruppe, und nur dort', async ({ page }) => {
  await buehne(page);
  await oeffneKreis(page);

  const schlicht = await satz(page, 'kreis.groupMoveUnverified');
  expect(schlicht.length).toBeGreaterThan(20);   // Gegenprobe: der Schlüssel löst wirklich auf

  // (1) DIE ZEILE STEHT — sonst ist der ganze Bau tote Deko (**P14**).
  const zeile = page.locator('div').filter({ hasText: schlicht }).last();
  await expect(zeile).toBeVisible();

  // (2) UND SIE TRÄGT DEN NAMEN AUS DEM EIGENEN SPIEGEL. Er ist das Einzige,
  // was die Zeile überhaupt an Text hat, der nicht aus dem Sprach-Schlüssel
  // kommt — käme er vom Draht, stünde hier eine frei gewählte Zeile eines
  // Fremden (**S17**).
  await expect(zeile).toContainText('Unsere Runde');

  // (3) KEINE ZEILE AN DER HEILEN GRUPPE. Ohne diesen Halt wäre eine Zeile, die
  // immer steht, nicht von einer richtigen zu unterscheiden (**P13**).
  const alleZeilen = page.locator(`text=${schlicht}`);
  await expect(alleZeilen).toHaveCount(1);
  await expect(page.getByText('Nachbarn')).toBeVisible();   // die heile Gruppe steht wirklich da
});

test('Wartet eine Einladung, sagt der Satz, was ein Ja bewirkt — auch unter 12', async ({ page }) => {
  // STUFE 6, und das misst zwei Dinge auf einmal. Erstens wartet die Einladung
  // nur hier wirklich (siehe Kopf der Bühne). Zweitens ist es genau der Fall aus
  // 1705a — und die Card sagt dazu ausdrücklich, dass ein Kind unter 12
  // DENSELBEN Satz liest wie alle anderen: die Fremd-Schirmung nebenan nimmt
  // den MITGEREISTEN Text aus einer Zeile (**R1**), und auf dieser ist keiner.
  await buehne(page, 6);
  // Dieselbe Absage, aber jetzt wartet die Einladung in die ANGEKÜNDIGTE Gruppe
  // hier — der Fall, den 1705 gemessen hat (unter 12 liegt sie beim Verwalter).
  await page.evaluate(async (announced) => {
    const { parkGroupInvitation } = await import('/src/app/lib/group-invitation-apply.ts');
    parkGroupInvitation({
      groupId: announced, name: 'Unsere Runde', members: [],
      senderDeviceId: 'FREMD-1', fromInvitation: true, heldAt: Date.now(),
    } as never, { me: 'ICH', inviterName: 'Mitglied' } as never);
  }, ANGEKUENDIGT);

  await oeffneKreis(page);

  // Die Einladung heisst wie die eigene Gruppe — also darf die Behauptung
  // dastehen, und der Schirm muss die MIT-NAMEN-Fassung waehlen.
  const gehalten = await satz(page, 'kreis.groupMoveUnverifiedHeldSameName');
  const schlicht = await satz(page, 'kreis.groupMoveUnverified');
  expect(gehalten).not.toBe(schlicht);   // Gegenprobe: die zwei Sätze sind wirklich zwei
  expect(gehalten).toContain('demselben Namen');

  await expect(page.locator('div').filter({ hasText: gehalten }).last()).toBeVisible();
});

test('Heisst die angekuendigte Gruppe anders, behauptet die Zeile KEINEN Namen', async ({ page }) => {
  // DER BEFUND DES TESTERS (1705k), im Schirm. Die Zeile sagte „mit demselben
  // Namen", waehrend die Karte darunter etwas ganz anderes hiess — sie bestand
  // die einzige Pruefung der ersten Runde (kein Platzhalter) und war trotzdem
  // falsch. Beide Namen liegen auf diesem Geraet; gefragt wurde nur nie.
  await buehne(page, 6);
  await page.evaluate(async (announced) => {
    const { parkGroupInvitation } = await import('/src/app/lib/group-invitation-apply.ts');
    parkGroupInvitation({
      groupId: announced, name: 'KLICK-HIER-GEWINNSPIEL', members: [],
      senderDeviceId: 'FREMD-1', fromInvitation: true, heldAt: Date.now(),
    } as never, { me: 'ICH', inviterName: 'Mitglied' } as never);
  }, ANGEKUENDIGT);

  await oeffneKreis(page);

  const ohneNamen = await satz(page, 'kreis.groupMoveUnverifiedHeld');
  const mitNamen = await satz(page, 'kreis.groupMoveUnverifiedHeldSameName');
  expect(ohneNamen).not.toContain('demselben Namen');   // Gegenprobe zum Halt darunter

  const zeile = page.locator('div').filter({ hasText: ohneNamen }).last();
  await expect(zeile).toBeVisible();
  await expect(zeile).toContainText('Unsere Runde');    // die Ueberschrift: der EIGENE Name

  // (1) Die Behauptung steht NICHT da.
  await expect(page.getByText(mitNamen)).toHaveCount(0);
  // (2) Und der Name aus dem Paket steht nirgends auf der Zeile. Er wird
  // VERGLICHEN, nicht gezeigt (**S17**, **R1**) — bei einem Kind unter 12 waere
  // er sonst eine frei gewaehlte Zeile eines Fremden auf dessen Schirm.
  await expect(zeile).not.toContainText('KLICK-HIER-GEWINNSPIEL');
});

test('Steht die zweite Gruppe daneben und heisst gleich, darf die Zeile es sagen', async ({ page }) => {
  // Die Gegenrichtung zu Lauf 3, und ohne sie hiesse „keine Namens-Behauptung"
  // bloss, dass es die Behauptung gar nicht mehr gibt. Erwachsen, denn die
  // Gestalt „zweite Gruppe" entsteht nur dort.
  await buehne(page, 18);
  await page.evaluate(async (announced) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: announced, name: 'Unsere Runde', createdAt: new Date().toISOString() });
    saveGroupMembers(announced, [{ deviceId: 'FREMD-1', displayName: 'Mitglied', role: 'owner' }]);
    savePersistedChat({
      id: announced, name: 'Unsere Runde', avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: announced, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
  }, ANGEKUENDIGT);

  await oeffneKreis(page);

  const mitNamen = await satz(page, 'kreis.groupMoveUnverifiedTwiceSameName');
  expect(mitNamen).toContain('demselben Namen');
  await expect(page.locator('div').filter({ hasText: mitNamen }).last()).toBeVisible();
});
