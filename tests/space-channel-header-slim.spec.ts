/**
 * Kanal-Kopf im Haus (SpacesScreen) — seit 819 der geteilte `AppHeader` (EIN
 * Kopf, kein selbstgebauter zweiter Kopf mehr, 0.1.1 Ausnahme 4). Bleibt auf
 * Handy-Breite eine Zeile, und der Kanalname endet mit „…".
 *
 * Vorgeschichte: Der offene Kanal trug einen eigenen zweiten Kopf unter dem
 * App-Kopf. Darin standen zwei Hinweistexte („Nur Admins/Moderatoren können
 * schreiben", „Nachrichten sind verschlüsselt …"), die im schmalen Mittelteil
 * umbrachen und den Kopf auf bis zu 453 px trieben; der Kanalname wiederum trug
 * `truncate` auf dem Flex-Container, wo `text-overflow` nicht greift, und brach
 * ohne Auslassungszeichen ab. Beides ist geheilt: der Kanal-Kopf ist jetzt der
 * feste `AppHeader` (`<header>`, `h-16`), der Kanalname hängt an einem eigenen
 * `<span className="truncate">` im `<h1>`, und beide Hinweise sitzen dort, wo sie
 * wirken.
 *
 * Der Test prüft beide Hälften: „nicht mehr im Kopf" UND „am neuen Platz
 * wirklich da" — sonst wäre „aus dem Kopf entfernt" auch durch schlichtes
 * Löschen erfüllt. Für die Schreibrecht-Regel des globalen Kanals hängt der
 * Nachweis am Gast-Fall unten. Schlüssel-Hinweis (NoticeBox über der Liste) UND
 * Schloss (im Kopf) hängen zusätzlich daran, dass es überhaupt ANDERE Mitglieder
 * gibt — im 1-Mitglied-Haus fährt der Kanal Klartext (`others.length === 0` in
 * `isChannelEncryptedReady`), da stünden beide dauerhaft falsch.
 *
 * Seed-Vorlage und Öffnen-Kette: `space-call-buttons.spec.ts` (derselbe Kopf).
 *
 * Gegenprobe (jeder Punkt einzeln zurückgebaut, Rest heil, jedes Mal rot,
 * zurückgebaut jedes Mal wieder grün):
 *  - `truncate` vom Namens-`<span>` nehmen (Name als direktes Flex-Kind, der alte
 *    Fehler): „Kanalname hat keinen eigenen truncate-Knoten im Kopf".
 *  - Schlüssel-Hinweis als `<span>` zurück in den Kopf: „Schlüssel-Hinweis steht
 *    wieder im Kopf".
 *  - NoticeBox über der Liste ersatzlos entfernt: „Schlüssel-Hinweis ist nirgends
 *    zu sehen" — der Punkt, an dem die Prüfung auf den neuen Platz hängt.
 *  - Am Schreibfeld `globalChatHint` → `readOnlyChat`: „Grund für die Sperre
 *    fehlt am Schreibfeld".
 *  - `hasOtherMembers` aus der Schloss-/Box-Bedingung entfernt bzw. beides
 *    unbedingt versteckt: nagelt jede Richtung fest (zu viel UND zu wenig fällt
 *    auf).
 */

import { test, expect, type Page } from '@playwright/test';

const SPACE_ID = `test-space-slimhead-${Date.now()}`;
const SPACE_NAME = 'Kanal-Kopf Test';
/** Lang genug, dass er auf jeder Handy-Breite gekürzt werden MUSS. */
const CHANNEL_NAME = 'Ankuendigungen fuer alle Klassen und Eltern des Schuljahres';
const KEYS_PENDING_TEXT = 'Nachrichten sind verschlüsselt';
const GLOBAL_HINT_TEXT = 'Nur Admins/Moderatoren können schreiben';
/** Beschriftung des amber offenen Schlosses (`spaces.channelKeysPending`). */
const LOCK_PENDING_LABEL = 'Schlüssel-Austausch läuft';
/** Beschriftung des grünen Schlosses (`spaces.channelEncrypted`). */
const LOCK_READY_LABEL = 'Ende-zu-Ende-verschlüsselt';
/** AppHeader (`h-16` = 64 px) + etwas Luft — eine Zeile, nicht mehr. */
const MAX_HEAD_PX = 80;

function buildSpace(ownerId: string, myRole: 'founder' | 'guest', withOtherMember = true) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: SPACE_NAME,
    description: 'Test',
    template: 'school',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    identityRule: 'real_name',
    // Als Gast darf der Nutzer im globalen Kanal lesen, aber nicht schreiben —
    // dort steht der Grund an der Stelle des Schreibfelds.
    founderId: myRole === 'founder' ? ownerId : 'someone-else',
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: myRole, roles: [myRole], joinedAt: now },
      // Zweites Mitglied, damit „Schlüssel-Austausch läuft noch" wirklich aus
      // den fehlenden Sender-Keys kommt. Mit nur einem Mitglied greift schon
      // `others.length === 0` in `isChannelEncryptedReady` — der Test wäre dann
      // aus einem anderen Grund grün als dem, den er zu messen vorgibt. Ohne das
      // zweite Mitglied ist es das frisch angelegte Haus (nur der Gründer).
      ...(withOtherMember
        ? [{ deviceId: 'other-member-798', displayName: 'Mara', role: 'guest', roles: ['guest'], joinedAt: now }]
        : []),
    ],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: CHANNEL_NAME, isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

async function setFskVerified(page: Page) {
  await page.evaluate(() => {
    const fsk = { level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' };
    localStorage.setItem('aregoland_fsk', JSON.stringify(fsk));
    window.dispatchEvent(new CustomEvent('aregoland-fsk-updated', { detail: fsk }));
  });
}

/**
 * Haus seeden, öffnen, Reiter „Chats", Kanal aufmachen. Zwei Mitglieder, keine
 * geseedeten Sender-Keys → `isChannelEncryptedReady` steht auf `false`: genau
 * der Zustand beim ersten Öffnen, in dem der Kopf am höchsten war.
 * `withOtherMember: false` seedet stattdessen das frisch angelegte Haus, in dem
 * nur der Gründer drin ist.
 */
async function openChannel(page: Page, myRole: 'founder' | 'guest', withOtherMember = true) {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Auf die still erzeugte Identität WARTEN, nicht schlafen: der Boot läuft
  // seit dem Speicher-Umbau asynchron (Rückholung vor dynamischem App-Chunk,
  // src/main.tsx), unter Gate-Last/kaltem Vite dauert er länger als jeder
  // feste Schlaf. Wer VOR der Identität seedet und neu lädt, dem überschreibt
  // der zweite Boot per createIdentity→initFsk das geseedete FSK — und das
  // Onboarding fängt dann jeden Klick ab.
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 20_000 });
  await page.waitForTimeout(1500);
  const verstanden = page.locator('text=Verstanden').first();
  if (await verstanden.isVisible({ timeout: 3000 }).catch(() => false)) await verstanden.click();
  await page.waitForTimeout(500);

  const ownerId = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId);
  const space = buildSpace(ownerId, myRole, withOtherMember);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await page.waitForTimeout(1500);
  const verstanden2 = page.locator('text=Verstanden').first();
  if (await verstanden2.isVisible({ timeout: 2000 }).catch(() => false)) await verstanden2.click();
  await setFskVerified(page);
  await page.waitForTimeout(500);

  await page.locator('text=Haus').first().click();
  await page.waitForTimeout(800);
  await page.getByText(SPACE_NAME).first().click();
  await page.waitForTimeout(800);
  await page.getByText('Chats', { exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByText(CHANNEL_NAME, { exact: true }).first().click();
  await page.waitForTimeout(800);

  // Kontrolle vor jeder Messung: der Kanal ist offen, wenn der App-Kopf den
  // Kanal-Namen trägt (819). Genau EIN <header> montiert.
  await expect(page.locator('header'), 'mehr als ein Kopf montiert — Messung nicht eindeutig')
    .toHaveCount(1);
  await expect(page.locator('header').getByText(CHANNEL_NAME, { exact: false }), 'Kanal-Kopf kam nicht hoch')
    .toBeVisible({ timeout: 10_000 });
}

for (const width of [390, 320]) {
  test(`Kanal-Kopf bei ${width} px: eine Zeile, Name mit „…"`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 844 });
    await openChannel(page, 'founder');

    const head = page.locator('header');

    // 1. Die beiden Hinweistexte sitzen nicht im Kopf.
    await expect(head.getByText(KEYS_PENDING_TEXT, { exact: false }), 'Schlüssel-Hinweis steht wieder im Kopf')
      .toHaveCount(0);
    await expect(head.getByText(GLOBAL_HINT_TEXT, { exact: false }), 'Global-Hinweis steht wieder im Kopf')
      .toHaveCount(0);

    // 2. Kein Informationsverlust: der Schlüssel-Hinweis ist als NoticeBox über
    //    der Nachrichtenliste da. Ohne diese Prüfung wäre Punkt 1 auch durch
    //    schlichtes Löschen erfüllt.
    await expect(page.getByText(KEYS_PENDING_TEXT, { exact: false }), 'Schlüssel-Hinweis ist nirgends zu sehen')
      .toBeVisible();

    // 3. Gegenstück zum 1-Mitglied-Fall unten: MIT anderen Mitgliedern gehört
    //    das Schloss in den Kopf. Ohne diese Prüfung wäre „kein Schloss im
    //    1-Mitglied-Haus" auch durch dauerhaftes Ausblenden erfüllt.
    await expect(head.getByLabel(LOCK_PENDING_LABEL, { exact: false }),
      'Schloss fehlt im Kopf, wo es hingehört (andere Mitglieder da)').toBeVisible();

    const m = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('header')!;
      // Der Name hängt an einem eigenen Text-Knoten im <h1> — sonst greift
      // `ellipsis` nicht (das war der Fehler: `truncate` sass auf dem Flex-Container).
      const name = el.querySelector<HTMLElement>('h1 span.truncate');
      if (!name) return null;
      return {
        headH: Math.round(el.getBoundingClientRect().height),
        // `scrollWidth > clientWidth` = der Name passt nicht und WIRD gekürzt.
        clipped: name.scrollWidth > name.clientWidth,
        textOverflow: getComputedStyle(name).textOverflow,
      };
    });

    // 4. Der Name hängt an einem eigenen Text-Knoten mit `truncate`.
    expect(m, 'Kanalname hat keinen eigenen truncate-Knoten im Kopf').not.toBeNull();
    // Kontrolle: passt der Name ganz rein, sagt `text-overflow` nichts aus —
    // dann misst der Test die „…"-Frage gar nicht.
    expect(m!.clipped, 'Name wird nicht gekürzt — Messung sagt nichts über „…"').toBe(true);
    expect(m!.textOverflow, 'Kanalname endet nicht mit „…"').toBe('ellipsis');

    // 5. Der Kopf bleibt eine Zeile (fester AppHeader, `h-16`). Vorher: bis
    //    453 px, je schmaler der Schirm, desto höher.
    expect(m!.headH, `Kopf wächst auf schmalem Schirm (${width} px)`).toBeLessThanOrEqual(MAX_HEAD_PX);
  });
}

test('Globaler Kanal ohne Schreibrecht: der Grund steht an der Stelle des Schreibfelds', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openChannel(page, 'guest');

  // Nicht im Kopf, sondern dort, wo der Nutzer schreiben würde und es gesperrt
  // ist. Der Text ersetzt dort den allgemeinen „Nur Lesen"-Satz und nennt den
  // Grund — er kostet also keine zusätzliche Zeile.
  await expect(page.locator('header').getByText(GLOBAL_HINT_TEXT, { exact: false }),
    'Global-Hinweis steht wieder im Kopf').toHaveCount(0);
  await expect(page.getByText(GLOBAL_HINT_TEXT), 'Grund für die Sperre fehlt am Schreibfeld')
    .toBeVisible();

  // Kontrolle, dass wirklich der gesperrte Zustand gemessen wurde: gäbe es hier
  // ein Schreibfeld, liefe die Prüfung oben am eigentlichen Fall vorbei.
  await expect(page.getByPlaceholder('Nachricht schreiben...'), 'Gast hat unerwartet ein Schreibfeld')
    .toHaveCount(0);
});

test('Frisch angelegtes Haus (nur ich): kein Schlüssel-Hinweis und kein Schloss', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openChannel(page, 'founder', false);

  // Beides sagt etwas über andere Mitglieder — den Hinweis, dass sie erst nach
  // dem Austausch mitlesen können, und das Schloss, das den Weg zu ihnen
  // beschreibt. Hier gibt es sie nicht, und `isChannelEncryptedReady` kippt nie
  // auf ready (`others.length === 0` → Plaintext). Beides stünde also dauerhaft
  // und dauerhaft falsch da; das Schloss behauptete sogar „Verschlüsselt", wo
  // der Code Klartext fährt. Darum hängen beide zusätzlich an „gibt es
  // überhaupt andere?" — ohne Ersatztext an der Schloss-Stelle.
  await expect(page.getByText(KEYS_PENDING_TEXT, { exact: false }),
    'Schlüssel-Hinweis steht im 1-Mitglied-Haus, wo er nicht stimmt').toHaveCount(0);
  await expect(page.locator('header').getByLabel(LOCK_PENDING_LABEL, { exact: false }),
    'Offenes Schloss steht im 1-Mitglied-Haus, wo es Klartext behauptet-zu-verschlüsseln').toHaveCount(0);
  await expect(page.locator('header').getByLabel(LOCK_READY_LABEL, { exact: false }),
    'Grünes Schloss steht im 1-Mitglied-Haus').toHaveCount(0);

  // Kontrolle, dass wirklich der richtige Kanal offen ist — sonst wären die drei
  // Abwesenheits-Prüfungen oben trivial erfüllt (leere Seite ist auch „kein
  // Schloss").
  await expect(page.locator('header').getByText(CHANNEL_NAME, { exact: false }),
    'Falscher oder kein Kanal offen — Abwesenheit sagt dann nichts').toBeVisible();
});
