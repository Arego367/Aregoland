import { test, expect, type Page } from '@playwright/test';

/**
 * Der Demo-Modus lässt das echte Konto in Ruhe und schickt nichts hinaus
 * (Deckblatt 1703).
 *
 * WAS HIER ZUGESICHERT WIRD — und warum ausgerechnet das:
 * Der Demo-Modus (`/?demo=1`) startet die ECHTE App mit erfundenen Daten, auf
 * demselben Gerät, auf dem Aras sein echtes Konto hat. Läuft die Trennung nicht,
 * ist der Schaden nicht „ein Bildschirm sieht falsch aus", sondern: die App
 * schreibt die erfundene Identität über seine eigene, und ohne Identität legt
 * `App.tsx` still ein NEUES Konto an. Der Server speichert nichts — verloren ist
 * verloren.
 *
 * Und dieser Fehler wäre STILL. Nichts würde rot, kein Bildschirm sähe anders
 * aus; man sähe es erst beim nächsten echten Start. Genau dafür stehen die zwei
 * Fälle hier.
 *
 * DIE ANKER sind hier keine Förmlichkeit. Beide Fälle prüfen eine ABWESENHEIT
 * („die Demo sieht den echten Schlüssel nicht", „es geht nichts hinaus"), und
 * eine Abwesenheit ist auf einer leeren Seite trivial wahr. Vor jedem solchen
 * Ablesen steht darum eine Zusicherung, dass der Zustand überhaupt hergestellt
 * ist: dass das echte Konto wirklich liegt, dass die Demo wirklich läuft, und
 * — im zweiten Fall — dass die Messung an der ECHTEN App auch wirklich etwas
 * misst. Ohne den letzten Anker wäre „0 Aufrufe" auch dann grün, wenn der
 * Zähler gar nichts zählt.
 *
 * NICHT zugesichert wird, wie die Trennung gebaut ist. Der Fall kennt weder die
 * Namen der Fassungen noch die Datei — er stellt die Lage her und liest ab, was
 * herauskommt. Ein Umbenennen darf ihn nicht rot machen; nur ein echtes Loch.
 */

/** Ein Schlüssel, den nur der echte Speicher trägt — die Sonde beider Fälle. */
const PROBE_KEY = 'aregoland_demo_probe';
const PROBE_VALUE = 'echtes-konto-unberuehrt';

/** Der Name, unter dem die Demo startet (aus `Doku/Designer/Familie-Wilkat.md`). */
const DEMO_NAME = 'Aras Wilkat';

/**
 * Ein echtes Konto herstellen — von Hand geschrieben statt von der App anlegen
 * lassen.
 *
 * `createIdentity()` fragt beim Anlegen den Server, ob die Kennung frei ist, und
 * versucht es bis zu fünfmal. Das ist im Prüflauf eine Wartezeit ohne Erkenntnis:
 * gemessen wird hier die TRENNUNG, nicht das Anlegen. Der Aufbau schreibt darum
 * direkt — derselbe Weg wie in `tests/seed-account.ts`.
 */
async function seedRealAccount(page: Page): Promise<string> {
  await page.goto('/');
  await page.evaluate(
    ([probeKey, probeValue]) => {
      localStorage.setItem(
        'aregoland_identity',
        JSON.stringify({
          deviceId: 'a1b2c3d4e5f6a7b8c9d0e1f2',
          displayName: 'Echtes Konto',
          publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
          createdAt: '2026-01-01T00:00:00.000Z',
          keyType: 'jwk',
        }),
      );
      localStorage.setItem(probeKey, probeValue);
    },
    [PROBE_KEY, PROBE_VALUE],
  );
  const stored = await page.evaluate(() => localStorage.getItem('aregoland_identity'));
  // ANKER: ohne liegendes echtes Konto misst der ganze Fall nichts.
  expect(stored, 'echtes Konto liegt im Speicher').toContain('Echtes Konto');
  return stored!;
}

/** Wartet, bis die Demo ihr Konto eingerichtet hat, und gibt dessen Namen zurück. */
async function openDemo(page: Page): Promise<void> {
  await page.goto('/?demo=1');
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          try {
            return JSON.parse(localStorage.getItem('aregoland_identity') || '{}').displayName ?? null;
          } catch {
            return null;
          }
        }),
      { timeout: 20_000, message: 'Demo richtet ihr Konto ein' },
    )
    .toBe(DEMO_NAME);
}

test('Der Demo-Modus sieht das echte Konto nicht und fasst es nicht an', async ({ page }) => {
  const real = await seedRealAccount(page);

  await openDemo(page);

  // ANKER steht in `openDemo`: die Demo läuft wirklich. Erst danach zählt, was
  // sie NICHT sieht.
  const seenByDemo = await page.evaluate((key) => localStorage.getItem(key), PROBE_KEY);
  expect(seenByDemo, 'die Demo liest den echten Speicher nicht').toBeNull();

  // In der Demo etwas ablegen, das es im echten Konto nie geben darf. Ohne
  // diesen Schreibvorgang prüfte die Rückrichtung unten nur, dass die Demo
  // NICHTS tut — und das tut auch eine Demo, die gar nicht gestartet ist.
  await page.evaluate(() => localStorage.setItem('aregoland_demo_spur', 'aus-der-demo'));

  // Zurück in die echte App.
  await page.goto('/');
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), PROBE_KEY), { timeout: 10_000 })
    .toBe(PROBE_VALUE);
  const afterIdentity = await page.evaluate(() => localStorage.getItem('aregoland_identity'));
  expect(afterIdentity, 'das echte Konto steht unverändert da').toBe(real);
  const trace = await page.evaluate(() => localStorage.getItem('aregoland_demo_spur'));
  expect(trace, 'aus der Demo ist nichts im echten Speicher gelandet').toBeNull();
  const demoContacts = await page.evaluate(() => localStorage.getItem('aregoland_contacts'));
  expect(demoContacts, 'die erfundenen Menschen sind nicht im echten Konto').toBeNull();
});

test('Der Demo-Modus fragt keinen Server', async ({ page }) => {
  /**
   * Was als „hinaus" zählt: die Aufrufe an unseren eigenen Server. Die
   * Modul-Anfragen des Dev-Servers (`/src/…`, `/@vite/…`) sind kein
   * Server-Gespräch, sondern das Laden der App selbst — im gebauten Bündel gibt
   * es sie gar nicht. Ohne diese Ausnahme zählte jede Datei mit `space` im
   * Namen als Server-Aufruf (erst gemessen, dann die Zeile).
   */
  const API = /^\/(whoami|version|turn-credentials|identity\/|push\/|invite)/;
  const MODULE = /^\/(src|@|node_modules)\//;
  const calls: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (!MODULE.test(path) && API.test(path)) calls.push(path);
  });

  /*
   * DIE SIGNALING-LEITUNG WIRD HIER NICHT ZUGESICHERT — und das ist eine
   * Messung, keine Nachlässigkeit. Gemessen am 06.09.2026 in genau diesem
   * Aufbau: die ECHTE App öffnet keine einzige Signaling-Leitung (die zwei
   * Sockets, die auftauchen, sind der Nachlade-Kanal des Dev-Servers,
   * `ws://…/?token=…`). Der Grund ist das von Hand geschriebene Konto oben — es
   * trägt keinen brauchbaren Schlüssel, also kommt der Posteingang gar nicht
   * so weit. Eine Zusicherung „die Demo öffnet keine Leitung" wäre in diesem
   * Aufbau trivial wahr und bliebe auch dann grün, wenn der Riegel ganz fehlt.
   * Wer sie will, braucht ein Konto mit echten Schlüsseln; gemessen wird sie
   * bis dahin von Hand (Deckblatt 1703, Schritt F).
   */

  // ANKER auf der Ebene, auf der die Behauptung steht: An der ECHTEN App muss
  // dieselbe Messung Verkehr zeigen. Bliebe sie auch dort bei null, sagte die
  // Null unten nichts über die Demo aus, sondern nur über den Zähler.
  await seedRealAccount(page);
  await page.goto('/');
  await expect
    .poll(() => calls.length, { timeout: 20_000, message: 'die echte App fragt den Server' })
    .toBeGreaterThan(0);

  calls.length = 0;
  await openDemo(page);
  // Der Demo dieselbe Zeit lassen, die die echte App oben gebraucht hat — sonst
  // misst der Fall nur, dass sie noch nicht so weit war.
  await page.waitForTimeout(8_000);

  expect(calls, 'die Demo fragt keinen Server').toEqual([]);
});
test('Eine Zurück-Geste verlässt die Demo nicht', async ({ page }) => {
  /**
   * Der gemessene Fall aus 1703r: Das echte Konto stand vorher im selben Tab,
   * die Demo wird danach aufgerufen — und EIN Schritt zurück landete ohne
   * Zwischenhalt in Aras' echtem Konto. Am Schutz ist dabei nichts kaputt (das
   * echte Konto bleibt unberührt); kaputt ist der Zweck, denn die Bilder aus
   * dieser Fassung gehen als Video nach außen.
   *
   * WARUM DREIMAL ZURÜCK und nicht einmal: Ein einzelner zusätzlicher
   * Verlaufs-Eintrag schluckt die erste Geste ganz von allein — ein Fall mit nur
   * einem Zurück bliebe darum auch dann grün, wenn der Empfänger fehlt, der den
   * Eintrag jedes Mal neu anlegt. Gemessen: ohne Empfänger geht der ZWEITE
   * Schritt hinaus, mit einem Empfänger, der nur einmal anspricht, der DRITTE.
   * Nach jeder einzelnen Geste wird darum abgelesen, nicht erst am Ende.
   *
   * Abgelesen wird der NAME des Kontos, nicht die Adresse: er unterscheidet die
   * beiden Welten von sich aus (`Aras Wilkat` gegen `Echtes Konto`) und wäre
   * auch dann falsch, wenn die Adresse noch stimmte.
   *
   * HIER STAND EIN HALT AUF DIE ADRESSE, und er ist wieder raus, weil er nichts
   * gemessen hat: `keepDemoMarkerInUrl` (in `demo-isolation.ts`) hängt `demo=1`
   * bei jedem `pushState` von selbst wieder an. Gemessen — ein Riegel, der die
   * Kennung ausdrücklich streicht, kam trotzdem mit `?demo=1` heraus, der Halt
   * blieb grün. Er hätte über die Zurück-Geste also nie etwas sagen können.
   */
  await seedRealAccount(page);

  // ANKER 1 — Zurück tut in diesem Aufbau überhaupt etwas. Ohne ihn wäre alles
  // darunter auch dann grün, wenn die Geste ins Leere ginge.
  await page.goto('/');
  await page.goto('/?anker=1');
  await page.goBack();
  expect(new URL(page.url()).search, 'Zurück wechselt hier wirklich die Seite').toBe('');

  // Die gemessene Verfassung: erst die echte App im selben Tab, dann die Demo.
  await page.goto('/');
  await openDemo(page); // ANKER 2: die Demo läuft wirklich.

  for (const versuch of [1, 2, 3]) {
    await page.goBack();
    // Ein Atemzug: `goBack()` wartet zwar auf die Bewegung, aber der Fall soll
    // auch eine VERZÖGERTE Umleitung noch sehen statt vorher abzulesen.
    await page.waitForTimeout(500);
    const name = await page.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('aregoland_identity') || '{}').displayName ?? null;
      } catch {
        return null;
      }
    });
    expect(name, `nach Zurück Nr. ${versuch} steht immer noch die Demo da`).toBe(DEMO_NAME);
  }

});
