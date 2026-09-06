import { test, expect, type Page } from '@playwright/test';

/**
 * „Moment teilen" in einer Gruppe, in der ich schon Mitglied bin (1587).
 *
 * Der Befund (Aras, 1587): „Warum Mia kann nicht in der Gruppe ein Moment
 * teilen?" — und auf die Rückfrage, wie es aussieht: „Fehlt der Knopf".
 *
 * Der Katalog stuft die Momente NICHT (`Doku/Agenten/FSK-Stufen.md` → „Alltag,
 * Kreis, Tagebuch": „Was der Kreis SELBST mitbringt — Kinder-Bereich,
 * Taschengeld, Familien-Belohnung, Momente —, bleibt ohne Stufe."). Gestuft ist
 * allein „Gruppe anlegen" (12, `contact:group-create`); das sagt auch
 * `mayTakePartInGroups` über sich selbst: „Gestuft ist das ENTSTEHEN einer
 * Gruppe, nicht das Reden in einer, die schon da ist."
 *
 * Der Code fragte trotzdem die Stufe: `canShare={canCreateGroup}` mit
 * `canCreateGroup = identity !== null && snapshot.mayGroup` (KreisScreen). Bis
 * 1358 war `canCreateGroup = !isChildLocked()` und traf für ein normales Konto
 * immer zu; 1358a hat die Frage auf FSK 12 umgestellt — richtig für den
 * Menü-Eintrag, für den es gebaut war, und im selben Zug für sieben Knöpfe
 * INNERHALB bestehender Gruppen mit umgestellt, die niemand messen wollte.
 *
 * Gemessen wird strukturell, nicht am Einzelfall Mia: derselbe Aufbau zweimal,
 * einmal unter 12 und einmal darüber, beide Male dieselbe Gruppe, in der ich
 * schon Mitglied bin. Steht der Knopf beim einen und beim anderen nicht, hängt
 * er an der Stufe.
 *
 * Vier Zusicherungen:
 *
 *  1. Ab 12 steht der Knopf da. Ohne diese Hälfte wäre „immer weg" grün.
 *  2. Unter 12 steht er GENAUSO da — die Gruppe ist schon da, gestuft ist ihr
 *     Entstehen. Das ist die Zeile, die den Befund festhält.
 *  3. Der Momente-Bereich rendert in Fall 2 überhaupt (Anker vor jedem
 *     Ablesen). Ohne ihn wäre „Knopf da" auch dann falsch zu lesen, wenn die
 *     Karte gar nicht aufgeklappt hätte — und „Knopf weg" trivial wahr.
 *  4. „Gruppe erstellen" bleibt unter 12 weg. Der Gegen-Anker: wer den Befund
 *     dadurch behebt, dass er die Stufe ganz aus dem Kreis nimmt, macht 1358
 *     wieder auf und wird hier rot.
 *
 * Die Geschwister des Knopfes (Pinnwand, Wer-bringt-was, Abstimmung, Kosten,
 * Stundenplan) hängen an derselben Frage und werden mitgemessen — sie sind
 * dieselbe Sache, nicht eine zweite.
 *
 * Läuft als:  npx playwright test tests/kreis-moment-teilen.spec.ts
 */

/**
 * GEDULD, NICHT NACHSICHT. Im Gate laufen rund hundert Spec-Dateien auf
 * mehreren Arbeitern, und `KreisScreen.tsx` ist mit rund 4000 Zeilen eine der
 * teuersten Umwandlungen, die Vite unterwegs macht. Ein Halt, der auf ein
 * VORHANDENES Element wartet, wird durch Warten nicht schwächer — er löst
 * sofort auf, sobald es da ist, und ein Mutant, der es entfernt, wartet die
 * Frist voll ab und fällt trotzdem. Der eine verneinende Halt (Test 4) hängt
 * ohnehin nicht an einer Frist, sondern an seinem Anker davor.
 *
 * Anlass: ein einzelner roter Lauf auf dem Bau-Server, Sekunden nachdem dort
 * ein volles Gate die Maschine freigegeben hatte — in 21 weiteren Läufen
 * (drei davon mit absichtlich kaltem Vite) nicht wieder herstellbar. Ohne
 * gefundene Ursache ist die Frist die einzige ehrliche Antwort: sie macht
 * nichts grün, was nicht grün wäre, sie nimmt nur der Maschine die Eile.
 */
test.describe.configure({ timeout: 60_000 });

const GROUP_ID = 'group-1587-mia';
const GROUP_NAME = 'Wandergruppe';

/** Der Knopf, um den es geht (`kreis.familyMomentsShare`). */
const TEILEN = 'Moment teilen';
/** Anker: die Überschrift des Momente-Bereichs (`kreis.groupMoments`). */
const BEREICH = 'Momente';
/** Gegen-Anker: bleibt unter 12 weg (1358). */
const ANLEGEN = 'Gruppe erstellen';

/**
 * App mit Identität hochfahren und die Stufe setzen — wie sie vom Anker käme
 * (`saveFsk`), nie von der App selbst (1056b). Aufbau wie
 * `group-remove-kreis.spec.ts`.
 */
async function bootApp(page: Page, level: number): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async (lvl) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Mia');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk, markOnboardingDone } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: lvl, verified: lvl >= 12, verifiedAt: new Date().toISOString(), method: 'eudi' });
    // Ohne Stufe legt sich sonst der Einrichtungs-Bildschirm über alles
    // (`showOnboarding` haengt an `!fsk.verified`, App.tsx) — den klickt ein
    // Mensch einmal weg, und Mia laengst. Sonst maesse der Lauf ihn statt des
    // Kreises.
    markOnboardingDone();
  }, level);
}

/**
 * Eine Gruppe, in der ICH einfaches Mitglied bin und jemand anders die
 * Gründerin — genau Mias Lage. Der Momente-Bereich wird eingeschaltet
 * (Standard ist ALLE AUS, 11.17); Aras hat für Mia bestätigt: „Ja, der ist zu
 * sehen und eingeschaltet."
 */
async function seedGroup(page: Page): Promise<void> {
  await page.evaluate(async ({ gid, gname }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    const { setGroupAreasEnabled } = await import('/src/app/lib/group-areas.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity();
    saveGroupMeta({ id: gid, name: gname, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [
      { deviceId: 'AC-GRUENDERIN', displayName: 'Mama', role: 'owner' },
      { deviceId: me?.deviceId ?? '', displayName: 'Mia', role: 'member' },
    ]);
    savePersistedChat({
      id: gid, name: gname, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    setGroupAreasEnabled(gid, ['moments', 'pinboard', 'bring', 'polls', 'costs'], 'AC-GRUENDERIN');
  }, { gid: GROUP_ID, gname: GROUP_NAME });
}

/** Kreis öffnen und die Gruppen-Karte aufklappen. */
async function openGroupCard(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button', { name: new RegExp(GROUP_NAME) }).first().click();
  // Anker vor jedem Ablesen: die Karte ist wirklich offen und der Bereich
  // rendert. Ohne ihn ist „Knopf nicht da" an einer zugeklappten Karte
  // trivial wahr — und „Knopf da" wäre nie an einem hergestellten Zustand
  // gemessen.
  await expect(
    page.getByRole('heading', { name: BEREICH, exact: true }),
    'Momente-Bereich rendert nicht — Fall verfehlt, der Aufbau trägt nicht',
  ).toBeVisible({ timeout: 30_000 });
}

/** Der Stand, gegen den gemessen wird — steht etwas anderes da, ist es ein anderer Fall. */
async function stand(page: Page): Promise<{ level: number; rolle: string | undefined }> {
  return page.evaluate(async (gid) => {
    const { loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity();
    return {
      level: JSON.parse(localStorage.getItem('aregoland_fsk') || '{}').level ?? 0,
      rolle: loadGroupMembers(gid).find((m) => m.deviceId === me?.deviceId)?.role,
    };
  }, GROUP_ID);
}

test.describe('Moment teilen in einer Gruppe, die es schon gibt', () => {
  test('Ab Stufe 12: der Knopf steht da', async ({ page }) => {
    await bootApp(page, 18);
    await seedGroup(page);
    expect(await stand(page), 'Aufbau nicht wie gemeint').toEqual({ level: 18, rolle: 'member' });

    await openGroupCard(page);
    await expect(page.getByRole('button', { name: TEILEN })).toBeVisible({ timeout: 20_000 });
  });

  test('Unter 12: derselbe Aufbau — der Knopf muss GENAUSO dastehen', async ({ page }) => {
    await bootApp(page, 0);
    await seedGroup(page);
    expect(await stand(page), 'Aufbau nicht wie gemeint').toEqual({ level: 0, rolle: 'member' });

    await openGroupCard(page);
    // Die Momente tragen keine Stufe — gestuft ist das ENTSTEHEN einer Gruppe.
    await expect(
      page.getByRole('button', { name: TEILEN }),
      'Momente sind ohne Stufe (FSK-Katalog) — der Knopf darf unter 12 nicht fehlen',
    ).toBeVisible({ timeout: 20_000 });
  });

  test('Unter 12: die Geschwister-Knöpfe derselben Frage stehen ebenfalls da', async ({ page }) => {
    await bootApp(page, 0);
    await seedGroup(page);
    await openGroupCard(page);

    // Alle fünf hängen im Quelltext an DERSELBEN Frage wie „Moment teilen".
    // Sie sind dieselbe Sache, nicht eine zweite — darum hier und nicht auf
    // einem eigenen Deckblatt.
    for (const label of ['An die Pinnwand', 'Wer bringt was', 'Neue Abstimmung', 'Neue Ausgabe']) {
      await expect(
        page.getByRole('button', { name: label, exact: true }),
        `Kreis-eigener Bereich unter 12 gesperrt: „${label}"`,
      ).toBeVisible({ timeout: 20_000 });
    }
  });

  test('Gegen-Anker: „Gruppe erstellen" bleibt unter 12 weg (1358)', async ({ page }) => {
    await bootApp(page, 0);
    await seedGroup(page);
    await openGroupCard(page);

    await page.getByRole('button', { name: 'Menü' }).click();
    // Anker: das Menü ist wirklich offen — sonst ist „Eintrag nicht da"
    // trivial wahr.
    await expect(page.getByRole('menuitem', { name: 'Kind hinzufügen' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('menuitem', { name: ANLEGEN })).toHaveCount(0);
  });
});
