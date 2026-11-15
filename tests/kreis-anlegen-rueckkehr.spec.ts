/**
 * Kreis → „+ Termin/Aufgabe/Liste" → Alltag → ZURÜCK in den Kreis (11.29).
 *
 * Der Befund (1326a): „Wenn ich das in der Kreis mache, nach dem erstellen,
 * lande ich im Alltag. Das sollte so nicht sein — ich soll wieder das gleiche
 * sehen wo ich war." Der Alltag ist auf diesem Weg nur die Durchreise: er hält
 * die Anlege-Maske, die im Kreis angestoßen wurde. Fällt sie zu, gehört der
 * Nutzer zurück auf die Gruppen-Karte, von der er kam.
 *
 * Geprüft wird die Verdrahtung an den ECHTEN Schirmen, jeder für sich — genau
 * da, wo die Zusicherung hängt. Zwei Hälften, denn App.tsx knüpft sie:
 *
 *   1. `CalendarScreen` meldet das Zufallen über `onCircleCreateDone` — und nur
 *      dann, wenn die Maske aus dem Kreis kam und wirklich offen war.
 *   2. `KreisScreen` baut sich mit `initialOpenGroupId` so wieder auf, wie der
 *      Nutzer ihn verlassen hat: diese Gruppen-Karte steht offen.
 *
 * Die beiden Gegenproben tragen den Test: ein Alltag, der ohne Kreis-Auftrag
 * betreten wurde, darf den Nutzer NICHT in den Kreis werfen — und ein normal
 * betretener Kreis darf keine Karte von selbst aufklappen. Ohne sie wäre
 * „meldet immer" die einfachste Art, grün zu werden.
 *
 * Läuft als:  npx playwright test tests/kreis-anlegen-rueckkehr.spec.ts
 */

import { test, expect, type Page, type Locator } from '@playwright/test';

const HOST = '#rueckkehr-host';

/**
 * Die Zeile der Gruppe in der Kreis-Liste (3110: sie öffnet ein eigenes
 * Fenster, statt aufzuklappen).
 */
function gruppenKarte(page: Page): Locator {
  return page.locator(HOST).getByRole('button').filter({ hasText: 'Wandergruppe' });
}

/**
 * Das Fenster der Gruppe: ihr Name als Seiten-Titel im Kopf. Über die
 * Überschrift gegriffen, nicht über einen Knopf mit dem Namen — im Fenster
 * trägt auch „Gruppe … verwalten" den Gruppen-Namen.
 */
function gruppenFenster(page: Page, name = 'Wandergruppe'): Locator {
  return page.getByRole('heading', { name });
}

/** Was die Aufbauten nach außen melden (siehe `.mount.ts`). */
interface RueckkehrFenster {
  __rueckkehrGemeldet: number;
  __rueckkehrVerbraucht: string | null;
  /**
   * Die Kennung der Testgruppe dieses Laufs — gewuerfelt und GEBUNDEN, siehe
   * `.mount.ts`. Sie steht hier, weil der Lauf sie nicht mehr hinschreiben
   * kann: eine feste Kennung zoege die daneben laufende App beim Start um.
   */
  __rueckkehrGruppe: string | null;
}

type Aufbau = 'mountAlltagAusKreis' | 'mountAlltagDirekt' | 'mountKreisRueckkehr' | 'mountKreisNormal';

async function mount(page: Page, aufbau: Aufbau, art?: 'event' | 'task' | 'list'): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([n, a]) => {
    const m = (await import('/tests/kreis-anlegen-rueckkehr.mount.ts')) as unknown as
      Record<string, (x?: string) => Promise<void>>;
    await m[n!]!(a);
  }, [aufbau, art]);
}

/** Wie oft der Alltag „Maske zu → zurück in den Kreis" gemeldet hat. */
function gemeldet(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as RueckkehrFenster).__rueckkehrGemeldet);
}

/**
 * Alle drei Masken sind eigene Seiten (0.1.113) über dem Alltag und werden
 * an ihrem Kopf erkannt — gesucht wird auf der ganzen Seite, nicht nur im
 * gemessenen Host (sie können in einem Portal an `document.body` liegen).
 */
function maske(page: Page, art: 'event' | 'task' | 'list' = 'event'): Locator {
  // 4220r: the task and list editors are pages too now (inset-visible with
  // their header), no dialogs — the old `getByRole('dialog')` found nothing.
  const head = art === 'event' ? 'Neuer Termin' : art === 'task' ? 'Neue Aufgabe' : 'Neue Liste';
  // 4873 (0.1.120): on a wide window they stand as a column of Alltag (the
  // frame's slot), not over the screen.
  return page.locator('.inset-visible, [data-column-page]').filter({ has: page.getByRole('heading', { name: head }) });
}

/** Titel-Feld je Maske — alle tragen das Etikett „Titel". */
function titelFeld(page: Page, art: 'event' | 'task' | 'list'): Locator {
  return maske(page, art).getByLabel('Titel', { exact: true });
}

/** Die Maske schließen, ohne anzulegen: beim Termin „Zurück" im Kopf. */
async function abbrechen(page: Page): Promise<void> {
  await maske(page).getByRole('button', { name: 'Zurück', exact: true }).click();
}

const ANLEGEN: Record<'event' | 'task' | 'list', string> = {
  event: 'Termin erstellen',
  task: 'Aufgabe erstellen',
  list: 'Speichern',
};

// ── 1. Angelegt → zurück in den Kreis ──────────────────────────────────────
// Der Fall aus dem Befund, für alle drei Sachen, die der Kreis anlegen lässt.
for (const art of ['event', 'task', 'list'] as const) {
  test(`Aus dem Kreis angelegt (${art}) → Rückkehr wird gemeldet`, async ({ page }) => {
    await mount(page, 'mountAlltagAusKreis', art);

    // Die Maske geht von selbst auf — der Alltag hat sie im Auftrag des Kreises.
    await expect(maske(page, art)).toBeVisible();
    // Und solange sie offen steht, wird NICHT zurückgeschickt. Fiele die
    // `opened`-Sperre im Wächter weg, meldete er schon hier: beim Aufbau steht
    // das Öffnen noch als Zustands-Änderung an, die Maske ist in diesem
    // Durchgang also noch zu und läse sich als „fertig".
    expect(await gemeldet(page)).toBe(0);

    await titelFeld(page, art).fill(`Rückkehr ${art}`);
    await maske(page, art).getByRole('button', { name: ANLEGEN[art], exact: true }).click();

    // Angelegt, Maske zu — jetzt gehört der Nutzer zurück in den Kreis.
    await expect(maske(page, art)).toHaveCount(0);
    await expect.poll(() => gemeldet(page)).toBe(1);
  });
}

// ── 2. Abgebrochen → auch zurück ───────────────────────────────────────────
test('Aus dem Kreis abgebrochen → Rückkehr wird gemeldet', async ({ page }) => {
  await mount(page, 'mountAlltagAusKreis', 'event');
  await expect(maske(page)).toBeVisible();

  // Wer abbricht, wollte genauso wenig in den Alltag wie der, der anlegt —
  // ihn dort stehen zu lassen wäre derselbe Fehlwurf.
  await abbrechen(page);

  await expect(maske(page)).toHaveCount(0);
  await expect.poll(() => gemeldet(page)).toBe(1);
});

// ── 3. Gegenprobe: der Alltag als Ziel, nicht als Durchreise ───────────────
test('Alltag direkt betreten → eine Maske dort wirft NICHT in den Kreis', async ({ page }) => {
  await mount(page, 'mountAlltagDirekt');
  // Ohne Auftrag aus dem Kreis geht hier von selbst gar nichts auf.
  await expect(maske(page)).toHaveCount(0);

  // Von Hand geöffnet und wieder geschlossen: ein ganz normaler Vorgang im
  // Alltag. Er darf den Nutzer nirgendwohin schicken.
  await page.locator(HOST).getByRole('button', { name: 'Neuer Termin' }).first().click();
  await expect(maske(page)).toBeVisible();
  await abbrechen(page);
  await expect(maske(page)).toHaveCount(0);

  expect(await gemeldet(page)).toBe(0);
});

// ── 4. Der Kreis nach der Rückkehr ─────────────────────────────────────────
test('Kreis nach der Rückkehr → das Gruppen-Fenster steht wieder offen', async ({ page }) => {
  await mount(page, 'mountKreisRueckkehr');

  await expect(gruppenFenster(page)).toBeVisible();
  // Der Inhalt des Fensters hängt an derselben Bedingung — steht er da, ist es
  // wirklich offen und nicht nur so betitelt.
  await expect(page.locator(HOST).getByRole('button', { name: 'Chat öffnen' })).toBeVisible();

  // Die Vorbelegung gilt für genau diese eine Rückkehr und wird verbraucht;
  // bliebe sie stehen, öffnete das Fenster bei jedem Gang in den Kreis.
  // Verglichen wird gegen die Kennung, die der Aufbau WIRKLICH benutzt hat: sie
  // ist gebunden und darum pro Lauf verschieden (siehe `.mount.ts`). Ein fest
  // hingeschriebenes 'group-1' wäre hier seit dem Gruppen-Umzug (1414) falsch.
  const gruppe = await page.evaluate(() => (window as unknown as RueckkehrFenster).__rueckkehrGruppe);
  expect(gruppe, 'der Aufbau meldet seine Gruppen-Kennung').toBeTruthy();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as RueckkehrFenster).__rueckkehrVerbraucht))
    .toBe(gruppe);
});

// ── 5. Gegenprobe: der Kreis im Regelfall ──────────────────────────────────
test('Kreis normal betreten → die Liste steht, kein Gruppen-Fenster', async ({ page }) => {
  await mount(page, 'mountKreisNormal');

  await expect(gruppenKarte(page)).toBeVisible();
  await expect(gruppenFenster(page)).toHaveCount(0);
  await expect(page.locator(HOST).getByRole('button', { name: 'Chat öffnen' })).toHaveCount(0);
});

// ── 6. Der ganze Weg in der laufenden App ──────────────────────────────────
// Die fünf Fälle oben messen die beiden Schirme EINZELN. Geknüpft werden sie in
// `App.tsx` — und genau dort lag der Befund: eine vergessene Kennung wäre ein
// stiller Fehlwurf, bei dem beide Hälften für sich grün blieben. Darum hier
// derselbe Weg noch einmal, aber getippt wie ein Nutzer: Kreis → „+ Termin" →
// Zuweisung → Alltag → anlegen → wieder Kreis.
const E2E_GRUPPE = 'Wandergruppe E2E';
const E2E_ID = 'group-e2e-rueckkehr';

test('Ganzer Weg: aus der Gruppe angelegt → wieder in der Gruppe', async ({ page }) => {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server (1159: wer
  // eine dieser Attrappen braucht, braucht alle drei).
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));

  await page.goto('/');
  await page.evaluate(async ([gid, gname]) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Rückkehr Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });

    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    saveGroupMeta({ id: gid!, name: gname!, createdAt: new Date().toISOString() });
    saveGroupMembers(gid!, [{ deviceId: 'AC-FREMD-1', displayName: 'Mitglied', role: 'member' }]);
    savePersistedChat({
      id: gid!, name: gname!, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid!, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    // Ohne eingeschalteten Bereich zeigt die Karte gar kein „+ Termin" — der
    // Bereich erscheint sonst erst, wenn schon ein Termin darin liegt.
    const { setGroupAreasEnabled } = await import('/src/app/lib/group-areas.ts');
    setGroupAreasEnabled(gid!, ['events'], 'AL-SELBST');
  }, [E2E_ID, E2E_GRUPPE]);

  await page.goto('/');
  await page.click('[data-testid="dashboard-tile-kreis"]');

  // 1. Gruppen-Fenster öffnen.
  const karte = page.getByRole('button').filter({ hasText: E2E_GRUPPE });
  await expect(karte).toBeVisible();
  await karte.click();
  await expect(gruppenFenster(page, E2E_GRUPPE)).toBeVisible();

  // 2. „+ Termin" in DIESER Gruppe → die Zuweisung geht auf.
  await page.locator(`button[aria-label="Termin in ${E2E_GRUPPE} anlegen"]`).click();
  const zuweisung = page.getByRole('dialog').first();
  await expect(zuweisung).toBeVisible();
  await zuweisung.getByRole('button', { name: 'Anlegen', exact: true }).click();

  // 3. Jetzt hält der Alltag die Termin-Maske, vorbelegt aus der Gruppe.
  const maskeE2E = maske(page);
  await expect(maskeE2E).toBeVisible();
  await maskeE2E.getByLabel('Titel', { exact: true }).fill('Wanderung');
  await maskeE2E.getByRole('button', { name: 'Termin erstellen', exact: true }).click();

  // 4. Und der Nutzer steht wieder da, wo er losgegangen ist: im Kreis, auf
  //    seiner Gruppe — nicht im Alltag (1326a).
  await expect(maskeE2E).toHaveCount(0);
  await expect(gruppenFenster(page, E2E_GRUPPE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chat öffnen' })).toBeVisible();
  // Der angelegte Termin steht in ihr — der Weg hat wirklich etwas angelegt und
  // nicht bloß eine Maske auf- und zugemacht.
  await expect(page.getByRole('button', { name: /Wanderung/ }).first()).toBeVisible();
});
