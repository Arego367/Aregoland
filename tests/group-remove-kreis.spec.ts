/**
 * „Gruppe entfernen" im Kreis (11.26, Support #111).
 *
 * Der Befund: „Im Kreis kann ich meine alte Gruppe nicht löschen." Es GAB einen
 * Weg (Gruppen-Profil → „Gruppe verlassen"), aber vier Tipps tief — gefunden hat
 * ihn niemand. Jetzt sitzt er unten im Verwalten-Blatt der Gruppe.
 *
 * Geprüft wird der ECHTE Klickpfad in der laufenden App, nicht die Logik — die
 * steht in `tests/group-teardown.smoke.mjs`. Hier geht es um genau das, was ein
 * Smoke-Test nicht sieht: dass der Knopf da ist, wo er sein soll, dass die
 * Rückfrage über dem Blatt liegt (`layer="stacked"`) und dass die Verdrahtung
 * Knopf → Prop → App → Aufräum-Stelle wirklich hängt. Eine fehlende Prop wäre
 * hier ein stiller Klick ins Leere.
 *
 * Dazu (1325) der zweite Weg im selben Blatt: die Bereiche per Ziehen & Ablegen
 * sortieren. Die Zug-Mechanik selbst steht in `drag-drop.spec.ts` und die
 * Speicher-Logik in `group-areas.smoke.mjs` — hier hängt nur die Verdrahtung
 * dran: Griff im Blatt vorhanden, ein Zug landet wirklich in meiner
 * Reihenfolge, und die Gruppen-Karte zeigt die Bereiche danach in dieser
 * Reihenfolge. Genau das sieht kein Smoke-Test.
 *
 * Das steht ZWEIMAL da — einmal per Tastatur, einmal per Maus —, weil beide
 * Wege Verschiedenes prüfen: die Tastatur ruft die Sortier-Logik direkt, der
 * Zeiger muss erst durch Aktivierungs-Schwelle, Treffer-Erkennung und Ablegen.
 * Verstellt jemand nur die Schwelle, fällt allein der Maus-Test.
 *
 * Läuft als:  npx playwright test tests/group-remove-kreis.spec.ts
 */

import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * Wie viele Bereiche das Register kennt — GELESEN, nicht eingetragen.
 *
 * Hier stand zweimal eine harte `9`, und die ist beim ersten neuen Bereich
 * hochgegangen (Stundenplan, 11.31): zwei rote Prüfungen, die mit dem
 * Umsortieren nichts zu tun hatten. Die Zusicherung ist „JEDE Zeile hat einen
 * Griff", nicht „es sind neun Zeilen" — also wird gegen das Register gemessen.
 */
async function bereichsZahl(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const { GROUP_AREA_KEYS } = await import('/src/app/lib/group-areas.ts');
    return GROUP_AREA_KEYS.length;
  });
}

const GROUP_ID = 'group-e2e-weg';
const GROUP_NAME = 'Alte Wandergruppe';

/** App mit Identität hochfahren (Aufbau wie `fsk-tiles.spec.ts`). */
async function bootApp(page: Page): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  // 1159: Die Fern-Stilllegung fragt an denselben Kontakt-Momenten ihren eigenen
  // Briefkasten ab. Ohne Attrappe daneben laeuft sie in denselben 404 wie der
  // Widerruf darueber — den Endpunkt gibt es (POST /identity/suspension-check),
  // nur nicht vor dem Dev-Server. Wer hier eine Attrappe braucht, braucht immer
  // beide.
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Gruppen Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

/** Eine Gruppe mit Inhalt anlegen — über die echten Schreib-Wege, kein Handbau. */
async function seedGroup(page: Page, groupId: string, name: string): Promise<void> {
  await page.evaluate(async ({ groupId: gid, name: gname }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: gid, name: gname, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: 'AC-FREMD-1', displayName: 'Mitglied', role: 'member' }]);
    savePersistedChat({
      id: gid, name: gname, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    // Ein Inhalt, der beim Entfernen mitfallen MUSS (R6) — sonst prüft der
    // Test nur, dass die Karte verschwindet, und der Rest bliebe unbemerkt.
    const pins = [{
      id: 'pin-e2e', groupId: gid, authorDeviceId: 'AC-FREMD-1', authorName: 'Mitglied',
      text: 'Treffpunkt Bahnhof', order: 1,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }];
    localStorage.setItem('aregoland_pinboard', JSON.stringify(pins));
  }, { groupId, name });
}

/** Kreis öffnen, Gruppen-Karte aufklappen, Verwalten-Blatt öffnen. */
async function openManageSheet(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await oeffneBlatt(page, name);
}

/**
 * „Gruppe verwalten" antippen und warten, bis das Blatt WIRKLICH steht. Zwei
 * Dinge hängen daran, und beide haben unter Last echte Läufe rot gemacht:
 *
 *  • Der Klick fällt in die Aufklapp-Bewegung der Karte. Geht das Layout
 *    zwischen Maus-runter und Maus-hoch, lässt der Browser den `click` aus:
 *    der Knopf bekommt den Fokus (`[active]` im Schnappschuss), das Blatt
 *    öffnet nie. Darum wird geklickt, bis es steht — nicht einmal blind.
 *  • Und danach steht das Blatt noch nicht sofort im DOM. Ein blankes
 *    `sheetOrder` läse in die leere Liste: `evaluateAll` wartet auf nichts,
 *    es nimmt, was gerade da ist.
 *
 * Anker ist das Blatt selbst, nicht ein Griff — bricht das Sortieren weg, soll
 * der Lauf mit der richtigen Meldung fallen statt in einem Timeout.
 */
async function oeffneBlatt(page: Page, name: string): Promise<void> {
  const blatt = page.getByRole("dialog", { name: "Gruppe verwalten" });
  await expect(async () => {
    await page.locator(`button[aria-label="Gruppe ${name} verwalten"]`).click();
    await expect(blatt).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * Wartet, bis der Kasten eines Elements zweimal hintereinander gleich gemessen
 * wird, und gibt ihn zurück. Nötig überall dort, wo mit `page.mouse` auf feste
 * Koordinaten gezielt wird: `.click()` wartet selbst auf Ruhe, `page.mouse`
 * nicht — trifft eine noch laufende Bewegung dazwischen, drückt der Zug neben
 * das Ziel und es sieht aus wie ein kaputter Griff.
 */
async function ruhigerKasten(ziel: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let vorher = await ziel.boundingBox();
  for (let i = 0; i < 30; i++) {
    await ziel.page().waitForTimeout(50);
    const jetzt = await ziel.boundingBox();
    if (vorher && jetzt && jetzt.x === vorher.x && jetzt.y === vorher.y
        && jetzt.width === vorher.width && jetzt.height === vorher.height) return jetzt;
    vorher = jetzt;
  }
  throw new Error("Kasten kam nicht zur Ruhe");
}

/** Die Bereichs-Griffe des Blatts in DOM-Reihenfolge — „Termine verschieben" → „Termine". */
async function sheetOrder(page: Page): Promise<string[]> {
  const labels = await page.locator('[aria-roledescription="verschiebbar"]').evaluateAll(
    (nodes) => nodes.map((n) => n.getAttribute('aria-label') ?? ''),
  );
  return labels.map((l) => l.replace(/ verschieben$/, ''));
}

test('Kreis: Gruppe über das Verwalten-Blatt entfernen', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page, GROUP_ID, GROUP_NAME);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');

  // 1. Die Gruppe steht im Kreis.
  const karte = page.getByRole('button', { name: new RegExp(GROUP_NAME) }).first();
  await expect(karte).toBeVisible();
  await karte.click();

  // 2. Der Einstieg heißt jetzt „Gruppe verwalten" — das Blatt trägt mehr als
  //    Bereiche, also darf die Beschriftung nicht mehr nur von ihnen sprechen.
  //    Geklickt wird über `oeffneBlatt`: der Klick fällt sonst in die
  //    Aufklapp-Bewegung der Karte und wird verschluckt (siehe dort).
  const verwalten = page.locator(`button[aria-label="Gruppe ${GROUP_NAME} verwalten"]`);
  await expect(verwalten).toBeVisible();
  await oeffneBlatt(page, GROUP_NAME);

  // 3. Unten im Blatt steht „Gruppe entfernen".
  const entfernen = page.getByRole('button', { name: 'Gruppe entfernen' }).first();
  await expect(entfernen).toBeVisible();
  await entfernen.click();

  // 4. Rückfrage davor — sie liegt ÜBER dem Blatt und nennt die Gruppe.
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await expect(rueckfrage).toContainText(GROUP_NAME);
  await rueckfrage.getByRole('button', { name: 'Gruppe entfernen' }).click();

  // 5. Die Karte ist weg — ohne Neuladen (die Liste horcht auf das Chat-Ereignis).
  await expect(page.getByRole('button', { name: new RegExp(GROUP_NAME) })).toHaveCount(0);

  // 6. Und der Inhalt ist mitgegangen, nicht nur die Karte (R6).
  const rest = await page.evaluate(async (gid) => {
    const { loadGroupMeta, loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { loadPersistedChats } = await import('/src/app/lib/chats.ts');
    const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
    return {
      meta: loadGroupMeta(gid),
      members: loadGroupMembers(gid).length,
      chats: loadPersistedChats().filter((c) => c.id === gid).length,
      pins: loadPinboardEntries(gid).length,
    };
  }, GROUP_ID);
  expect(rest.meta).toBeNull();
  expect(rest.members).toBe(0);
  expect(rest.chats).toBe(0);
  expect(rest.pins).toBe(0);
});

test('Kreis: Bereiche im Verwalten-Blatt per Tastatur umsortieren', async ({ page }) => {
  await bootApp(page);
  await seedGroup(page, GROUP_ID, GROUP_NAME);
  await openManageSheet(page, GROUP_NAME);

  // 1. Ausgangslage: kanonische Reihenfolge, und JEDE Zeile hat einen Griff.
  //    Ein Griff ohne den anderen wäre eine halbe Liste — man könnte einen
  //    Bereich nicht überall hin schieben. Die Zahl wird mit einer wartenden
  //    Zusicherung genommen, nicht mit einem blanken Lesen — sonst haengt das
  //    Ergebnis daran, ob React seine Zeilen schon gestellt hat.
  await expect(page.locator('[aria-roledescription="verschiebbar"]')).toHaveCount(await bereichsZahl(page));
  const start = await sheetOrder(page);
  expect(start.slice(0, 3)).toEqual(['Termine', 'Aufgaben', 'Listen']);

  // 2. Tastatur-Weg (EAA / WCAG 2.1.1): greifen, eins runter, ablegen.
  //    Über die Tastatur, weil das der deterministische Weg ist — die
  //    Zeiger-Mechanik selbst hängt in `drag-drop.spec.ts`.
  await page.getByRole('button', { name: 'Termine verschieben' }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');

  // 3. Das Blatt zeigt die neue Reihenfolge sofort.
  await expect.poll(() => sheetOrder(page).then((o) => o.slice(0, 3)))
    .toEqual(['Aufgaben', 'Termine', 'Listen']);

  // 4. Und sie ist wirklich gespeichert — nicht nur im Bild verschoben.
  const stored = await page.evaluate(async (gid) => {
    const { groupAreaOrder } = await import('/src/app/lib/group-areas.ts');
    return groupAreaOrder(gid);
  }, GROUP_ID);
  expect(stored.slice(0, 3)).toEqual(['tasks', 'events', 'lists']);

  // 5. Der Zweck der Sache: die Gruppen-Karte zeigt die Bereiche in DIESER
  //    Reihenfolge. Ohne das wäre das Sortieren eine Einstellung ohne Wirkung.
  const visible = await page.evaluate(async (gid) => {
    const { visibleGroupAreas } = await import('/src/app/lib/group-areas.ts');
    return visibleGroupAreas(gid, { events: true, tasks: true, lists: true });
  }, GROUP_ID);
  expect(visible).toEqual(['tasks', 'events', 'lists']);

  // 6. Zurücksetzen taucht erst auf, wenn es etwas zurückzusetzen gibt — und
  //    stellt die kanonische Reihenfolge wieder her.
  const zurueck = page.getByRole('button', { name: 'Reihenfolge zurücksetzen' });
  await expect(zurueck).toBeVisible();
  await zurueck.click();
  await expect.poll(() => sheetOrder(page).then((o) => o.slice(0, 3)))
    .toEqual(['Termine', 'Aufgaben', 'Listen']);
  await expect(zurueck).toHaveCount(0);
});

test('Kreis: Bereiche im Verwalten-Blatt mit der Maus umsortieren', async ({ page }) => {
  // Derselbe Weg wie oben, nur mit dem ZEIGER statt der Tastatur — das ist,
  // was Aras erbeten hat („einfach per Drag and Drop verschieben"), und es ist
  // nicht dasselbe: die Tastatur ruft die Sortier-Logik direkt, der Zeiger muss
  // erst durch Schwelle, Treffer-Erkennung und Ablegen. Die generische Mechanik
  // hängt in `drag-drop.spec.ts`; hier zählt, dass sie IM BLATT greift — mit
  // seinem Scroll-Bereich, seinen 54-px-Zeilen und dem Schalter direkt neben
  // dem Griff.
  await bootApp(page);
  await seedGroup(page, GROUP_ID, GROUP_NAME);
  await openManageSheet(page, GROUP_NAME);
  await expect(page.locator('[aria-roledescription="verschiebbar"]')).toHaveCount(await bereichsZahl(page));

  // Zwei Bereiche einschalten, damit sie auf der Gruppen-Karte überhaupt
  // stehen — sonst ließe sich am Ende nicht sehen, ob der Zug dort ankommt.
  // Das geschieht VOR dem Zug: danach säßen die Zeilen schon in der neuen
  // Reihenfolge, und ein Schalter-Klick träfe unter Last die Nachbarzeile.
  await page.getByRole('switch', { name: 'Termine' }).click();
  await page.getByRole('switch', { name: 'Aufgaben' }).click();

  // Der Griff muss IM BLICK sein: `page.mouse` rechnet in Fenster-Koordinaten
  // und scrollt — anders als `.click()` — nichts heran. Ohne das drückt der Zug
  // neben das Fenster, nichts passiert, und es sieht aus wie ein kaputter Griff.
  //
  // Und der Kasten muss RUHIG sein, bevor gedrückt wird: eine noch laufende
  // Bewegung verschiebt ihn zwischen Messen und Maus-runter, der Zug beginnt
  // dann neben dem Griff. `.click()` prüft das von selbst, `page.mouse` nicht —
  // darum hier von Hand. (Unter Last war genau das der eine rote Lauf von 60.)
  //
  // Und dann kommt der Zug unter schwerer Last gelegentlich trotzdem nicht an:
  // der Browser liefert die synthetischen Bewegungen gar nicht erst aus, die
  // Liste steht danach unverändert da (gemessen: 2 von 20 Läufen bei sechs
  // Dauerlast-Prozessen neben den Workern). Darum wird der Zug wiederholt —
  // aber NUR, solange sich nichts gerührt hat. Ein gelungener Zug wird nie ein
  // zweites Mal gezogen, sonst wanderte „Termine" weiter nach unten; die
  // Schleife hört auf, sobald die Reihenfolge steht. Ein Griff, der gar nicht
  // ziehen KANN, läuft dagegen in den Zeitablauf und der Lauf ist rot — genau
  // so soll es sein.
  const griff = page.getByRole('button', { name: 'Termine verschieben' });
  const zeilenhoehe = await page.locator('[aria-roledescription="verschiebbar"]').first()
    .evaluate((n) => (n.parentElement as HTMLElement).getBoundingClientRect().height);

  await expect(async () => {
    if ((await sheetOrder(page))[0] === 'Termine') {
      await griff.scrollIntoViewIfNeeded();
      const kasten = await ruhigerKasten(griff);
      const x = kasten.x + kasten.width / 2;
      const y = kasten.y + kasten.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      // Erst über die 6-px-Schwelle (darunter ist es ein Klick, kein Zug),
      // dann eine ganze Zeile tiefer und ein Stück darüber hinaus.
      await page.mouse.move(x, y + 10, { steps: 3 });
      await page.mouse.move(x, y + zeilenhoehe + 20, { steps: 12 });
      await page.mouse.up();
    }
    // Der Zug ist angekommen — im Blatt.
    expect((await sheetOrder(page)).slice(0, 3)).toEqual(['Aufgaben', 'Termine', 'Listen']);
  }).toPass({ timeout: 20_000 });

  // Und im Speicher.
  const stored = await page.evaluate(async (gid) => {
    const { groupAreaOrder } = await import('/src/app/lib/group-areas.ts');
    return groupAreaOrder(gid);
  }, GROUP_ID);
  expect(stored.slice(0, 3)).toEqual(['tasks', 'events', 'lists']);

  // Und der Zweck der ganzen Sache: die GRUPPEN-KARTE steht danach so da —
  // nicht der Rückgabewert einer Funktion, sondern die Überschriften im echten
  // DOM, in der Reihenfolge, in der sie dort stehen. Gegengeprüft: hängt
  // `visibleGroupAreas` wieder an `GROUP_AREA_KEYS` statt an meiner
  // Reihenfolge, faellt genau diese Zusicherung.
  //
  // Was sie NICHT haelt (gemessen, nicht vermutet): das Live-Nachziehen der
  // Karte. Nimmt man den `GROUP_AREAS_EVENT`-Horcher aus `KreisScreen` heraus,
  // bleibt der Test gruen — das Schliessen des Blatts baut die Karte ohnehin
  // neu. Ein Loch ist das keins: der Nutzer sieht die Karte erst wieder, wenn
  // das Blatt zu ist.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Gruppe verwalten' })).toHaveCount(0);
  await expect.poll(() => page.locator('h4').evaluateAll((n) => n.map((e) => e.textContent?.trim() ?? '')))
    .toEqual(['Aufgaben', 'Termine', 'Pinnwand']);
});

/**
 * 1597: Der Weg vom Verwalten-Blatt zu den MITGLIEDERN.
 *
 * Aras: „Also ich habe Gruppe erstellt aber ich kann keine Mitglieder einfügen
 * oder entfernen" — und auf die Rückfrage, ob die Knöpfe fehlen oder nichts
 * tun: „Die gibt es gar nicht, nicht mal Liste von Mitgliedern oder so."
 *
 * Gemessen war die Lage danach eindeutig: die Mitglieder-Liste im Gruppen-Profil
 * ist UNBEDINGT — sie steht, sobald die Meta da ist, notfalls mit „Keine
 * Mitglieder". Wer keine Liste sieht, ist also nicht auf diesem Schirm. Und in
 * den Kreis, wo die Gruppe entsteht und lebt, führte kein Weg dorthin: der
 * einzige lebende Einstieg war ein unbeschrifteter Tipp auf den Chat-Kopf
 * (`4 Menschen Modul.md` 4.15), und das Verwalten-Blatt daneben trug
 * Bereichs-Schalter und „Gruppe entfernen", aber nichts über Mitglieder.
 *
 * Das ist derselbe Befund wie oben im Kopf dieser Datei, eine Tür weiter — und
 * darum steht der Lauf hier und nicht in einer eigenen Datei: es ist dasselbe
 * Blatt, derselbe Aufbau, dieselbe Sorte Fehler (ein Weg, den niemand findet,
 * ist keiner). Die Logik dahinter steht anderswo: die Eigentümer-Frage in
 * `group-ownership.smoke.mjs` und `group-ownership-notice.spec.ts`, der
 * Mitglieder-Speicher in `group-device-sync.smoke.mjs`. Hier hängt allein die
 * VERDRAHTUNG dran — Zeile im Blatt → Prop → App → Gruppen-Profil —, und genau
 * die sieht kein Smoke-Test.
 *
 * Der Rückweg gehört mit dazu und ist die zweite Hälfte des Befunds: „Zurück"
 * ging immer nach Menschen, und dort stehen seit 1039e keine Gruppen mehr. Wer
 * aus dem Kreis kam, landete auf einem Schirm ohne seine Gruppe.
 *
 * MUTANTEN — 3 gesetzt, jeder vor dem Ablesen im Baum belegt, jeder stirbt an
 * einem ANDEREN Halt (Zahlen im Schritt zu 1597a):
 *   M1  Mitglieder-Zeile aus dem Blatt genommen   → rot am Zeilen-Halt
 *   M2  `onOpenMembers` ruft nichts (leerer Rumpf) → rot am Profil-Halt
 *   M3  `onBack` fest auf "menschen"               → rot am Rückweg-Halt
 * Ein vierter, der GRÜN bleiben muss: `membersRow`/`membersRowOpen` samt
 * Sprach-Schlüsseln durchgängig umbenannt — der Lauf fragt nach der ZEILE und
 * ihrem Ziel, nicht nach einem Namen.
 */
test('Kreis: aus dem Verwalten-Blatt zu den Mitgliedern und zurück', async ({ page }) => {
  const NAME = 'Kegelclub';
  await bootApp(page);

  // Die Gruppe entsteht über den ECHTEN Weg (`createGroup`), nicht von Hand:
  // nur so trägt sie die an mein Konto gebundene Kennung, und nur dann
  // antwortet die Eigentümer-Frage über den Anker (11.41) statt über die
  // Geräte-Liste. Von Hand gesetzt wäre es eine alte Kennung — dann liefe der
  // Umzug (11.36) mitten im Lauf los und zöge die Gruppe unter dem Schirm weg.
  const groupId = await page.evaluate(async (gname) => {
    const { ensureAccountKey } = await import('/src/app/lib/account-key.ts');
    await ensureAccountKey();
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity();
    const { createGroup } = await import('/src/app/lib/menschen-group-members.ts');
    const meta = await createGroup({
      name: gname,
      owner: { deviceId: me!.deviceId, displayName: 'Ich', role: 'owner' },
      members: [{ deviceId: 'AC-BEA-1', displayName: 'Bea', role: 'member' }],
    });
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    savePersistedChat({
      id: meta.id, name: meta.name, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: meta.id, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    return meta.id;
  }, NAME);
  expect(groupId).toBeTruthy();

  await openManageSheet(page, NAME);
  const blatt = page.getByRole('dialog', { name: 'Gruppe verwalten' });
  await expect(blatt).toBeVisible();

  // 1. Die Zeile steht im Blatt — mit der Zahl, die im Speicher liegt. Die Zahl
  //    ist kein Zierat: sie belegt, dass die Zeile die ECHTE Liste dieser Gruppe
  //    meint und nicht bloß eine Beschriftung ist.
  await expect(blatt.getByText('Mitglieder', { exact: true })).toBeVisible();
  await expect(blatt.getByText('2 Mitglieder')).toBeVisible();

  // 2. Und sie führt wirklich ins Gruppen-Profil: dort steht die Liste, und
  //    dort stehen die Gründer-Knöpfe, die Aras gesucht hat.
  await blatt.getByRole('button', { name: `Mitglieder von ${NAME} ansehen und verwalten` }).click();
  await expect(blatt).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mitglied hinzufügen' })).toBeVisible();
  await expect(page.getByText('Bea', { exact: false }).first()).toBeVisible();

  // 3. Zurück führt dorthin, wo es losging — in den Kreis. Zwei Halte, weil
  //    einer allein nicht trennt: die Überschrift sagt, WELCHER Schirm es ist
  //    (in Menschen hieße sie „Menschen"), die Karte sagt, dass die Gruppe dort
  //    auch steht — und genau das tut sie in Menschen seit 1039e nicht mehr.
  //    Der Verwalten-Knopf taugt hier NICHT als Anker: die Karte kommt
  //    zugeklappt zurück, er steht dann gar nicht im DOM (gemessen).
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await expect(page.getByRole('heading', { name: 'Kreis', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(NAME) }).first()).toBeVisible();
});
