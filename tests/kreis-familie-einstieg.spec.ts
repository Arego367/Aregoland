import { test, expect, type Page } from '@playwright/test';

/**
 * Der normale Einstieg in „Familie & Kinder" im Kreis (1596).
 *
 * Der Befund (Aras, Deckblatt 1596): „Drauf zu kommen muss ich erst im Kreis
 * unter Kind hinzufügen gehen dann sehe ich die Kinder Verwaltung." — ein
 * Verwalter erreichte die Seite nur über eine Aktion des Kopf-Menüs, die
 * eigentlich den Verknüpfungs-QR aufschlägt. Gemessen hatte `App.tsx` drei
 * Einstiege in den Bildschirm `family`: `onManageChildren` (Kind vorgewählt),
 * `onAddChild` (QR sofort auf) und `onLinkGuardian` (ohne Vorauswahl, aber nur
 * in der KIND-Sicht benutzt). Aus der Verwalter-Sicht öffnete also kein
 * Einstieg die Seite ohne Vorauswahl.
 *
 * WAS HIER FESTGENAGELT WIRD — nicht „es gibt eine Zeile", sondern der
 * Unterschied, an dem der Befund hing: **derselbe Bildschirm, zwei Zustände.**
 * Die neue Option muss die ÜBERSICHT zeigen (Knopf „Kind hinzufügen" steht zum
 * Drücken bereit), das Kopf-Menü weiterhin den QR (Überschrift „Kind
 * hinzufügen" über dem Code). Beides trägt denselben Wortlaut und
 * unterscheidet sich allein in der Rolle — genau darum wird die Rolle gefragt
 * und nicht der Text.
 *
 * WELCHER MUTANT AN WELCHEM HALT STIRBT — je Halt einer, sonst wäre der Rest
 * unbelegt (gemessen 06.09.2026 in dieser Arbeitskopie, Basis `origin/main`
 * 270651d7, je 1 Lauf über die ganze Datei):
 *  - M1  Option ausgebaut                  → Test 1, Halt „Der Einstieg fehlt".
 *        (Test 2 fällt mit, weil er nichts zum Antippen findet.)  2 rot, 2 grün
 *  - M2  Option ruft `onAddChild`          → Test 2, Halt „Übersicht auf den
 *        Schirm".                                                1 rot, 3 grün
 *  - M3  Option wählt das erste Kind vor   → Test 2, Halt „Nicht die Seite …
 *        ohne Vorauswahl".                                       1 rot, 3 grün
 *  - M4  Kopf-Menü ruft `onOpenFamily`     → Test 3. Der erste Tipp öffnet die
 *        Übersicht statt des QR, der Halt fällt, und beim zweiten Anlauf gibt
 *        es den Menü-Eintrag auf der Seite gar nicht mehr — der Lauf endet
 *        darum mit `locator.click: Timeout` auf dem Eintrag.       1 rot, 3 grün
 *  - M5  Option außerhalb des Kinder-Bereichs → Test 4, Halt „Kein
 *        Leer-Zustand".                                           1 rot, 3 grün
 *  - M6  (muss GRÜN bleiben) beide Namen durchgängig umbenannt — Prop
 *        `onOpenFamily` → `onOpenFamilyPage`, Schlüssel
 *        `kreis.familyManageHint` → `kreis.familyEntryHint`.      4 grün
 *        Der Lauf hängt an der Rolle und am sichtbaren Seitennamen, nicht an
 *        unseren Bezeichnern; eine Umbenennung, die niemandem etwas kaputt
 *        macht, darf ihn nicht rot färben.
 *
 * Was M6 dafür FESTLEGT, und das gehört danebengeschrieben: der sichtbare
 * Wortlaut „Familie & Kinder" (`settings.familyChildren`). Wird die Seite
 * umbenannt, wird dieser Lauf rot — richtig so, denn die Option trägt bewusst
 * den Namen der Seite, auf die sie führt; beides zusammen umzubenennen ist
 * dann ein Handgriff, kein Bruch.
 *
 * WARUM TEST 2 NUR ZWEI HALTE HAT. Der Bildschirm `family` trägt als Titel den
 * Namen des vorgewählten KINDES, sobald eines vorgewählt ist (`AppHeader
 * title={childDisplayName}`, FamilyTab) — steht dort der Seitenname, ist keines
 * vorgewählt. Eine eigene Zeile „kein Kind vorgewählt" wäre darum unbelegbar:
 * jede Vorauswahl tötet zuerst den Seiten-Halt (gemessen, M3). Dasselbe gilt
 * für „der QR steht nicht offen": Knopf und QR schließen einander aus
 * (`!showAddChild ? Knopf : QR`), der sichtbare Knopf sagt es schon (M2).
 *
 * WARUM DIE GEGENPROBE (Test 3) DAZUGEHÖRT: wer den Befund dadurch „behebt",
 * dass er das Kopf-Menü auf die Übersicht umbiegt, hat den QR-Einstieg
 * genommen statt einen dazugelegt. Ohne diese Hälfte wäre das grün.
 *
 * WARUM TEST 4: Card 11.10 hält Aras' Ansage 609cu — der Kinder-Bereich
 * erscheint erst beim ersten verknüpften Kind, es gibt keinen Leer-Zustand.
 * Der neue Einstieg sitzt in diesem Bereich und erbt das. Die Zeile prüft
 * ABWESENHEIT und hat darum einen Anker davor (die Kreis-Überschrift): ohne
 * ihn wäre sie an einer noch leeren Seite trivial wahr.
 *
 * Der Lauf hängt an keinem Bezeichner und an keiner JSX-Form — er fragt das
 * Ergebnis im Browser.
 *
 * WO ER LÄUFT — und warum (noch) NICHT im Deploy-Gate. Die Kreis-Geschwister
 * stehen dort (`kreis-moment-teilen`, `kreis-gruppe-fsk`, …), dieser hier
 * gehörte nach dem Hausbrauch also dazu. Er steht trotzdem draußen, aus einem
 * benannten Grund: „grün gesehen" heißt auf der Laufzeit, auf der das Gate
 * LÄUFT — dem Bau-Server —, und dorthin bekommt man diesen Stand nur über den
 * GETEILTEN Checkout `/root/Aregoland`, den der Deploy unter einem her
 * zurücksetzt. Diese Messung fehlt also, und genau ein Eintrag ohne sie hat
 * schon mehrfach den Deploy für alle angehalten. Dazu kommt: der Lauf hat in
 * dieser Arbeitskopie einen echten Flatterer gehabt (siehe `tippenBis`) — 1 von
 * 11 Läufen rot, bevor er behoben war. Nach der Behebung 10 von 10 grün
 * (06.09.2026, gegen `origin/main` 270651d7).
 *
 * Damit er nicht verrottet: er wird als Gate-Eintrag VORGESCHLAGEN, sobald ihn
 * jemand einmal dort laufen lassen kann, wo das Gate läuft. Bis dahin ist er
 * der Beleg für den Umbau aus 1596 und mit dem Aufruf unten von Hand zu fahren.
 *
 * Läuft als:  npx playwright test tests/kreis-familie-einstieg.spec.ts
 */

/**
 * Geduld statt Nachsicht — dieselbe Begründung wie in
 * `kreis-moment-teilen.spec.ts`: `KreisScreen.tsx` ist eine der teuersten
 * Umwandlungen, die Vite unterwegs macht, und `FamilyTab.tsx` mit rund 3500
 * Zeilen die zweite — dieser Lauf geht durch beide. Ein Halt auf ein
 * VORHANDENES Element löst sofort auf; ein Mutant, der es entfernt, wartet die
 * Frist voll ab und fällt trotzdem (gemessen, M1–M5 oben).
 *
 * Anlass, gemessen statt vermutet: die vier Fälle laufen örtlich auf mehreren
 * Arbeitern GLEICHZEITIG (`workers` ist nur im CI gedeckelt), der erste
 * Zugriff auf `FamilyTab` fällt damit bei allen zusammen. Mit 20 s fiel der
 * Anker von Fall 2 dabei vereinzelt um, während derselbe Fall einzeln (`-g`)
 * in 27 s durchlief. Ein Lauf, der den Deploy für ALLE anhält, weil die
 * Maschine gerade voll ist, ist wertlos; die Frist nimmt ihr die Eile, ohne
 * etwas grün zu machen, was nicht grün wäre.
 */
test.describe.configure({ timeout: 120_000 });

/** Die neue Option — trägt den Namen der Seite (`settings.familyChildren`). */
const EINSTIEG = 'Familie & Kinder';
/** Anker: die Überschrift des Kinder-Bereichs im Kreis (`kreis.childrenTitle`). */
const BEREICH = 'Kinder';
/** Derselbe Wortlaut in zwei Rollen (`settings.addChild`). */
const KIND_HINZU = 'Kind hinzufügen';
/** Anker auf dem Kreis selbst (`kreis.title`). */
const KREIS = 'Kreis';

const KIND_NAME = 'Test-Kind';

/**
 * App mit Identität hochfahren. Stufe 18, weil der Übersichts-Knopf „Kind
 * hinzufügen" darunter gar nicht erst gerendert wird (`isFsk18`, FamilyTab) —
 * gemessen würde sonst die Stufe statt des Einstiegs. Aufbau wie
 * `kreis-moment-teilen.spec.ts`.
 */
async function bootApp(page: Page): Promise<void> {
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
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Mama');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk, markOnboardingDone } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    markOnboardingDone();
  });
}

/** Ein verknüpftes Kind — die Bedingung, unter der der Kinder-Bereich rendert. */
async function seedChild(page: Page): Promise<void> {
  await page.evaluate((name) => {
    localStorage.setItem('aregoland_linked_children',
      JSON.stringify([{ childId: 'kind-1596', displayName: name }]));
  }, KIND_NAME);
}

/**
 * Kreis öffnen und den Kinder-Bereich aufklappen (er startet zugeklappt).
 * Anker: seine Überschrift steht da — sonst misst alles darunter nichts.
 */
async function openKinderBereich(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  const kopf = page.getByRole('button', { name: new RegExp(`^${BEREICH}`) }).first();
  await expect(
    kopf,
    'Kinder-Bereich rendert nicht — Aufbau trägt nicht (kein verknüpftes Kind?)',
  ).toBeVisible({ timeout: 45_000 });
  await kopf.click();
}

/** Der Stand, gegen den gemessen wird — steht etwas anderes da, ist es ein anderer Fall. */
async function stand(page: Page): Promise<{ level: number; kinder: number }> {
  return page.evaluate(() => ({
    level: JSON.parse(localStorage.getItem('aregoland_fsk') || '{}').level ?? 0,
    kinder: JSON.parse(localStorage.getItem('aregoland_linked_children') || '[]').length,
  }));
}

/**
 * Antippen, bis der Bildschirm wirklich steht.
 *
 * WARUM NICHT EINFACH `click()`. Gemessen (12×4 Läufe in dieser Arbeitskopie):
 * der erste Tipp auf eine Zeile, die gerade IN einem sich öffnenden Bereich
 * erscheint, geht vereinzelt verloren — `CollapsibleSection` fährt ihren Inhalt
 * in 0,18 s auf (`height: 0 → auto`, 0.1.5), und der Tipp fällt in die
 * Bewegung. Nachgewiesen und nicht vermutet: im roten Lauf stand die Option
 * danach unverändert da (Trefferzahl 1), die Seite war noch der Kreis, kein
 * Nachlade-Merker gesetzt — und ein ZWEITER Tipp an derselben Stelle hat sofort
 * navigiert.
 *
 * Das ist ein Mess-Artefakt, kein Befund: Playwright tippt in dem Augenblick,
 * in dem die Zeile sichtbar wird, ein Mensch 180 ms später. Darum wird hier
 * nicht die App langsamer gemacht, sondern der Lauf geduldig.
 *
 * KEINE NACHSICHT: die Wiederholung endet erst, wenn die ZUSICHERUNG erfüllt
 * ist — ein Tipp, der nichts öffnet, läuft die volle Frist ab und fällt
 * trotzdem (gemessen, M1–M5 oben). Und keine feste Wartezeit
 * (`tests/fixed-wait-guard.mjs`).
 */
async function tippenBis(klick: () => Promise<void>, steht: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await klick();
    await steht();
  }).toPass({ timeout: 45_000, intervals: [250, 500, 1000] });
}

test.describe('Familie & Kinder — normaler Einstieg im Kreis', () => {
  test('Die Option steht im Kinder-Bereich', async ({ page }) => {
    await bootApp(page);
    await seedChild(page);
    expect(await stand(page), 'Aufbau nicht wie gemeint').toEqual({ level: 18, kinder: 1 });

    await openKinderBereich(page);
    await expect(
      page.getByRole('button', { name: EINSTIEG, exact: true }),
      'Der Einstieg fehlt — ein Verwalter käme wieder nur über das Kopf-Menü hin',
    ).toBeVisible({ timeout: 45_000 });
  });

  test('Sie öffnet die Seite ohne Vorauswahl — Übersicht, nicht der QR', async ({ page }) => {
    await bootApp(page);
    await seedChild(page);
    await openKinderBereich(page);
    // Anker UND Zusicherung in einem, siehe unten — darum sitzt er IN der
    // Wiederholung: erst wenn die Seite steht, gilt der Tipp als angekommen.
    await tippenBis(
      () => page.getByRole('button', { name: EINSTIEG, exact: true }).click(),
      () => expect(
        page.getByRole('heading', { name: EINSTIEG, exact: true }),
        'Nicht die Seite „Familie & Kinder" ohne Vorauswahl — falscher Bildschirm oder ein Kind aufgeschlagen',
      ).toBeVisible({ timeout: 5_000 }),
    );

    // Übersicht: „Kind hinzufügen" liegt als KNOPF bereit …
    await expect(
      page.getByRole('button', { name: KIND_HINZU, exact: true }),
      'Ohne Vorauswahl gehört die Übersicht auf den Schirm',
    ).toBeVisible({ timeout: 45_000 });
    // Eine zweite Zeile „und der QR steht NICHT offen" hat hier bewusst
    // KEINEN Platz: die beiden Zustände schließen einander im Bildschirm aus
    // (`!showAddChild ? Knopf : QR`, FamilyTab) — sichtbarer Knopf heißt
    // geschlossener QR. Sie wäre nicht falsch, nur unbelegbar: kein Mutant
    // könnte sie allein rot machen, und ein Halt, den keiner töten kann, sieht
    // geprüft aus, ohne es zu sein. Gemessen (M2 unten): der Mutant, der die
    // Option in den QR springen lässt, stirbt an der Zeile darüber.
  });

  test('Was bleibt: „Kind hinzufügen" im Kopf-Menü schlägt weiter den QR auf', async ({ page }) => {
    await bootApp(page);
    await seedChild(page);
    await page.goto('/');
    await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
    await page.click('[data-testid="dashboard-tile-kreis"]');
    await expect(
      page.getByRole('heading', { name: KREIS, exact: true }),
      'Kreis ist nicht aufgegangen',
    ).toBeVisible({ timeout: 45_000 });

    // Der QR-Zweig: derselbe Wortlaut, aber als ÜBERSCHRIFT über dem Code.
    // Auch das Kopf-Menü fährt auf (0.1.33) — gleiche Bewegung, gleicher
    // Umgang wie oben.
    await tippenBis(
      async () => {
        await page.getByRole('button', { name: 'Menü', exact: true }).click();
        await page.getByRole('menuitem', { name: KIND_HINZU }).click({ timeout: 10_000 });
      },
      () => expect(
        page.getByRole('heading', { name: KIND_HINZU, exact: true }),
        'Der neue Einstieg darf den alten nicht ersetzen — der QR gehört weiter ins Kopf-Menü',
      ).toBeVisible({ timeout: 5_000 }),
    );
  });

  test('Ohne verknüpftes Kind gibt es den Einstieg nicht (11.10, Aras 609cu)', async ({ page }) => {
    await bootApp(page);
    expect(await stand(page), 'Aufbau nicht wie gemeint').toEqual({ level: 18, kinder: 0 });

    await page.goto('/');
    await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
    await page.click('[data-testid="dashboard-tile-kreis"]');
    // Anker vor dem Ablesen: der Kreis ist gezeichnet. Ohne ihn wäre die
    // Abwesenheit an einer leeren Seite trivial wahr.
    await expect(
      page.getByRole('heading', { name: KREIS, exact: true }),
      'Kreis ist nicht aufgegangen — die Abwesenheit darunter misst nichts',
    ).toBeVisible({ timeout: 45_000 });

    await expect(
      page.getByRole('button', { name: EINSTIEG, exact: true }),
      'Kein Leer-Zustand: ohne Kind erscheint der Kinder-Bereich nicht, also auch nicht sein Einstieg',
    ).toHaveCount(0);
  });
});
