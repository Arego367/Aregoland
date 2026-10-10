import { test, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';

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

/** Der Name des Kontos, sobald eines dasteht. */
async function warteAufKonto(page: Page): Promise<string | null> {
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
      { timeout: 25_000, message: 'die Demo richtet ihr Konto ein' },
    )
    .toBeTruthy();
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('aregoland_identity') || '{}').displayName ?? null;
    } catch {
      return null;
    }
  });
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

  /*
   * DIE ECHTE SEITE WIRD GESCHLOSSEN, und das ist der Kern dieses Aufbaus.
   *
   * Vorher stand hier `calls.length = 0` und danach die Demo IM SELBEN Fenster.
   * Das zählt fremden Verkehr mit: Die echte App pollt (`/version`,
   * `/identity/…`), und ein Aufruf, den sie noch vor dem Wechsel losgeschickt
   * hat, wird erst danach gemeldet — also nach dem Nullsetzen. Gemessen mit der
   * Gegenprobe, die es entscheidet: wechselt man statt zur Demo auf
   * `about:blank`, erscheinen dieselben drei Pfade
   * (`/identity/revocation-check`, `/whoami/<id>`, `/identity/suspension-check`),
   * und sie tragen die Geräte-Kennung des ECHTEN Kontos — eine Kennung, die die
   * Demo gar nicht kennt. Der Fall war damit nicht bloß flatterhaft, er hat die
   * falsche Menge gemessen; dass er lange grün blieb, lag an der Zeitlage.
   *
   * Ein eigenes Fenster für die Demo schneidet das ab: Was hier gezählt wird,
   * kann nur aus ihrem eigenen Dokument kommen. Der Speicher bleibt derselbe
   * (gleicher Kontext), das echte Konto liegt also weiter da.
   */
  await page.close();
  const demoSeite = await page.context().newPage();
  const demoCalls: string[] = [];
  demoSeite.on('request', (r) => {
    const pfad = new URL(r.url()).pathname;
    if (!MODULE.test(pfad) && API.test(pfad)) demoCalls.push(pfad);
  });

  await openDemo(demoSeite);
  // Der Demo dieselbe Zeit lassen, die die echte App oben gebraucht hat — sonst
  // misst der Fall nur, dass sie noch nicht so weit war.
  await demoSeite.waitForTimeout(8_000);

  expect(demoCalls, 'die Demo fragt keinen Server').toEqual([]);

  // ANKER FÜR DIESES FENSTER, und zwar NACH dem Ablesen: Der Zähler oben hing
  // an der geschlossenen Seite; dass der hier überhaupt etwas misst, ist damit
  // noch nicht gezeigt — und eine Null aus einem toten Zähler sieht aus wie
  // eine Null aus einer stillen Demo. Nachher statt vorher, weil Verkehr aus
  // diesem Schritt die Ablesung darüber sonst verunreinigte; rückwärts in der
  // Zeit kann er sie nicht mehr treffen.
  await demoSeite.goto('/');
  await expect
    .poll(() => demoCalls.length, {
      timeout: 20_000,
      message: 'der Zähler dieses Fensters misst überhaupt etwas',
    })
    .toBeGreaterThan(0);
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
/**
 * Ein Rahmen auf einem FREMDEN Ursprung, der die Demo einbettet und mitschreibt,
 * was sie ihm meldet.
 *
 * Der fremde Ursprung ist der Punkt und keine Bequemlichkeit: In AL läuft der
 * Rahmen unter `aregoland.de/al`, die App unter `app.aregoland.eu`. Ein Rahmen
 * auf DEMSELBEN Ursprung wäre der freundlichere Fall und bewiese über den
 * echten nichts — dort dürfte das Elterndokument sogar hineinsehen.
 *
 * ZWEI SACHEN AM AUFBAU, die beide gemessen und nicht geraten sind:
 *
 * 1. EIN ECHTER SERVER, keine abgefangene Adresse. Eine mit `page.route`
 *    erfundene Seite scheitert hier: Chrome ordnet ihr keinen Adressraum zu und
 *    verbietet ihr darum, etwas Örtliches einzubetten
 *    (`ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`, gemessen mit `al.test` UND
 *    mit `localhost`). Das ist eine Eigenheit des Prüfstands, kein Befund über
 *    die App.
 * 2. `localhost` GEGEN `127.0.0.1`. Beide sind örtlich, also greift die Sperre
 *    von oben nicht — und sie gelten als verschiedene Site, der Browser teilt
 *    dem eingebetteten Fenster also einen eigenen Speicher zu. Genau die Lage,
 *    die in AL herrscht. Der Port ist 0: das Betriebssystem sucht einen freien
 *    aus, damit dieser Fall keinem anderen Arbeitsordner in die Quere kommt.
 */
async function mitRahmen(
  page: Page,
  basis: string,
  mitDemo: boolean | string,
  pruefen: () => Promise<void>,
  referrer: 'normal' | 'ohne' = 'normal',
): Promise<void> {
  const sicht = typeof mitDemo === 'string' ? mitDemo : '1';
  const ziel = new URL(mitDemo ? `/?demo=${sicht}` : '/', basis).toString();
  const politik = referrer === 'ohne' ? ' referrerpolicy="no-referrer"' : '';
  const html =
    `<!doctype html><meta charset="utf-8"><title>Rahmen</title>` +
    `<script>window.__meldungen=[];addEventListener('message',e=>window.__meldungen.push(e.data))</script>` +
    `<iframe src="${ziel}"${politik} style="width:390px;height:780px;border:0"></iframe>`;
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((fertig) => server.listen(0, fertig));
  const port = (server.address() as AddressInfo).port;
  try {
    await page.goto(`http://localhost:${port}/rahmen`);
    await pruefen();
  } finally {
    await new Promise<void>((fertig) => server.close(() => fertig()));
  }
}

test('Die Demo meldet dem Rahmen ihre Stelle — und nur sie', async ({ page, baseURL }) => {
  await mitRahmen(page, baseURL!, true, async () => {
  const rahmen = () => page.frames().find((f) => f.url().includes('demo='));

  // ANKER 1: Die Demo läuft in dem eingebetteten Fenster wirklich. Ohne ihn
  // sagte ein Ausbleiben von Meldungen nichts über die Meldung aus.
  await expect
    .poll(
      async () =>
        (await rahmen()?.evaluate(() => {
          try {
            return JSON.parse(localStorage.getItem('aregoland_identity') || '{}').displayName ?? null;
          } catch {
            return null;
          }
        })) ?? null,
      { timeout: 25_000, message: 'die Demo richtet sich im Rahmen ein' },
    )
    .toBe(DEMO_NAME);

  // Die erste Meldung: der Startbildschirm.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle')
              .length,
        ),
      {
        timeout: 15_000,
        message: 'die Demo meldet sich überhaupt',
      },
    )
    .toBeGreaterThan(0);
  const erste = await page.evaluate(
    () => (window as any).__meldungen.find((m: any) => m.typ === 'aregoland-demo-stelle'),
  );
  expect(erste.typ, 'die Meldung ist als solche erkennbar').toBe('aregoland-demo-stelle');
  expect(erste.bildschirm, 'gemeldet wird der Startbildschirm').toBe('dashboard');
  expect(erste.text, 'der Text nennt die Fundstelle in App.tsx').toContain(
    'currentScreen === "dashboard"',
  );

  // ANKER 2 für den Wechsel: erst der Klick, dann die zweite Meldung. Ohne den
  // Klick prüfte alles darunter nur, dass die erste Meldung noch dasteht.
  await rahmen()!.getByRole('button', { name: /Menschen/i }).first().click();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle')
              .length,
        ),
      {
        timeout: 15_000,
        message: 'der Wechsel kommt als zweite Meldung an',
      },
    )
    .toBeGreaterThan(1);
  const zweite = await page.evaluate(() => {
    const m = (window as any).__meldungen.filter((x: any) => x.typ === 'aregoland-demo-stelle');
    return m[m.length - 1];
  });
  expect(zweite.bildschirm, 'der Wechsel wird gemeldet').not.toBe('dashboard');
  expect(zweite.text, 'der Text nennt auch hier die Fundstelle').toContain(
    `currentScreen === "${zweite.bildschirm}"`,
  );

  // ── Die Liste der Sichten (1703aq) ──────────────────────────────────────
  //
  // Sie geht hinaus, damit das einbettende Fenster sie nicht abschreiben muss.
  // Geprüft wird nicht gegen eine Namensliste hier — das wäre dieselbe zweite
  // Fassung, die der Auftrag vermeiden will —, sondern gegen die Adressen, die
  // die Demo selbst annimmt: JEDE gemeldete Kennung muss die Demo starten
  // können, und die Zahl muss zu den vier Sichten plus dem frischen Gerät
  // passen. Ein neuer Mensch im Datenblatt läuft damit mit, ein verschluckter
  // fällt auf.
  const sichtenNachricht = await page.evaluate(() =>
    (window as any).__meldungen.find((m: any) => m.typ === 'aregoland-demo-sichten') ?? null,
  );
  expect(sichtenNachricht, 'die Demo meldet ihre Sichten').not.toBeNull();
  expect(sichtenNachricht.fassung, 'mit eigener Fassung').toBe(1);
  const ids = (sichtenNachricht.sichten as { id: string; name: string | null }[]).map((x) => x.id);
  expect(new Set(ids).size, 'jede Kennung kommt einmal vor').toBe(ids.length);
  expect(ids.length, 'vier Menschen und das frische Gerät').toBeGreaterThanOrEqual(5);
  // Genau EINE Sicht ist kein Mensch — das frische Gerät. Seine Beschriftung
  // gehört dem Fenster, nicht der App.
  const ohneNamen = (sichtenNachricht.sichten as { name: string | null }[]).filter((x) => !x.name);
  expect(ohneNamen.length, 'genau eine Sicht ohne Menschen-Namen').toBe(1);

  // DER ORT, NIE DER INHALT. Die Demo trägt lauter Namen; keiner davon darf in
  // einer Meldung stehen. Geprüft wird der GANZE Nachrichtentext, nicht ein
  // einzelnes Feld — ein neues Feld fiele sonst durch das Netz.
  // Gezählt werden die STELLEN-Meldungen. Die Sichten-Nachricht trägt Namen mit
  // Absicht — sie ist die Liste, aus der die Auswahl gebaut wird, und ein Name
  // dort ist kein Inhalt eines Bildschirms.
  const alles = await page.evaluate(() =>
    JSON.stringify(
      (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle'),
    ),
  );
  for (const name of ['Wilkat', 'Karin', 'Emma', 'Mia', 'Grabowski', 'Harz', 'AL-10024']) {
    expect(alles, `kein Inhalt in der Meldung: ${name}`).not.toContain(name);
  }
  const felder = await page.evaluate(() =>
    Array.from(
      new Set(
        (window as any).__meldungen
          .filter((m: any) => m.typ === 'aregoland-demo-stelle')
          .flatMap((m: any) => Object.keys(m)),
      ),
    ).sort(),
  );
  expect(felder, 'die Meldung trägt genau vier Felder').toEqual([
    'bildschirm',
    'fassung',
    'text',
    'typ',
  ]);
  });
});

test('Die ECHTE App meldet dem Rahmen nichts', async ({ page, baseURL }) => {
  /**
   * Die Gegenrichtung, und sie ist die wichtigere: Eine echte App, die jedem
   * Einbetter ihren Ort meldet, wäre ein Weg aus dem Konto heraus.
   *
   * Der ANKER dafür steht im Nachbar-Fall: dort kommt in genau diesem Aufbau
   * eine Meldung an. Bliebe es auch dort still, sagte die Null hier nichts über
   * die echte App aus, sondern nur über den Rahmen.
   */
  await mitRahmen(page, baseURL!, false, async () => {
  const echte = () => page.frames().find((f) => f !== page.mainFrame());
  // ANKER: die echte App läuft im Rahmen wirklich — sie hat ihren Ort gesetzt.
  await expect
    .poll(
      async () => (await echte()?.evaluate(() => document.documentElement.dataset.screen)) ?? null,
      { timeout: 25_000, message: 'die echte App baut sich im Rahmen auf' },
    )
    .toBeTruthy();

  // Der echten App dieselbe Zeit lassen, die die Demo nebenan gebraucht hat.
  await page.waitForTimeout(5_000);
  const meldungen = await page.evaluate(() => (window as any).__meldungen);
  expect(meldungen, 'die echte App meldet nichts nach außen').toEqual([]);
  });
});

test('Ohne erkennbaren Einbetter meldet die Demo gar nichts', async ({ page, baseURL }) => {
  /**
   * Der Ursprung, an den gemeldet wird, kommt aus `document.referrer`. Sagt der
   * Rahmen ihn nicht (`referrerpolicy="no-referrer"`), weiß die Demo nicht, wem
   * sie antwortet — und schweigt (**P16**). Der Knopf in AL sagt dann, dass
   * keine Meldung vorliegt (**P14**).
   *
   * DIESER FALL IST DER EINZIGE, DER DIE EINSCHRÄNKUNG ÜBERHAUPT FESTNAGELT.
   * Dass die Nachricht an einen BESTIMMTEN Ursprung geht statt an `"*"`, kann
   * der Empfänger nicht sehen — `event.origin` nennt den Absender, nie das
   * Ziel. Ein Riegel, der auf `"*"` zurückfiele, wäre in den zwei Fällen oben
   * unsichtbar; hier wird er rot, weil dann auch dieser Rahmen etwas bekäme.
   */
  await mitRahmen(
    page,
    baseURL!,
    true,
    async () => {
      const rahmen = () => page.frames().find((f) => f.url().includes('demo='));
      // ANKER: Die Demo läuft. Ohne ihn wäre „keine Meldung" trivial wahr.
      await expect
        .poll(
          async () =>
            (await rahmen()?.evaluate(() => document.documentElement.dataset.screen)) ?? null,
          { timeout: 25_000, message: 'die Demo baut sich auch ohne Referrer auf' },
        )
        .toBeTruthy();
      await page.waitForTimeout(3_000);
      const meldungen = await page.evaluate(() => (window as any).__meldungen);
      expect(meldungen, 'an einen unbekannten Einbetter geht nichts').toEqual([]);
    },
    'ohne',
  );
});
/** Die vier Sichten des Datenblatts — als Adresswert, so wie Aras sie aufruft. */
const SICHTEN = ['aras', 'karin', 'emma', 'mia'] as const;

test('Jede Sicht startet als der Mensch, den sie nennt', async ({ page }) => {
  /**
   * Aras (1703ao): „wenn ich aus Oma sicht gehe, soll ich das aus Oma sehen."
   *
   * Geprüft wird nicht gegen eine Namensliste, sondern gegen den ANGEFORDERTEN
   * Wert: `?demo=karin` muss ein Konto zeigen, dessen Name mit `karin` beginnt.
   * Eine Liste hier wäre eine zweite Fassung des Datenblatts — sie liefe beim
   * nächsten Namen daneben, und eine vertauschte Zuordnung fiele ihr trotzdem
   * nicht auf. So fällt beides auf: eine Sicht, die gar nicht greift, und zwei,
   * die vertauscht sind.
   */
  for (const sicht of SICHTEN) {
    await page.goto(`/?demo=${sicht}`);
    const name = await warteAufKonto(page);
    expect(
      (name ?? '').toLowerCase().startsWith(sicht),
      `die Sicht „${sicht}" zeigt ${name}`,
    ).toBe(true);
  }
});

test('Die Leute auf dev starten als der Mensch, den sie nennen', async ({ context }) => {
  // Eine Sicht lädt in rund einer Sekunde; 32 davon passen nicht in die
  // üblichen 30 s eines Falls.
  test.setTimeout(5 * 60_000);
  /**
   * 2736an: 32 erfundene Menschen auf dev (`src/demo/demo-stadt.ts`), jeder
   * eine Sicht wie die Wilkats. Der Prüfstand läuft auf `http://127.0.0.1` —
   * dort gibt es diese Welt (`stadtFreigegeben`); dass es sie auf der echten
   * App NICHT gibt, hielt ein Smoke, den der Schnitt 2870a69d gelöscht hat.
   *
   * ALLE, nicht eine Stichprobe: jede Sicht legt ihre Welt anders an (ein Kind
   * mit Sperre, einer mit Taschengeld, einer, der fremde Leute in einem Termin
   * trifft), und eine Sicht, die beim Anlegen stolpert, zeigt den Abbruch statt
   * eines Kontos. Die Kennungen kommen aus der Quelle selbst, nicht aus einer
   * Liste hier — dieselbe Regel wie bei den vier Sichten darüber. Geprüft wird
   * wieder gegen den ANGEFORDERTEN Wert (der Name beginnt mit der Kennung)
   * und dass der Mensch in mindestens einem Kreis steht — keiner ist allein.
   *
   * JEDE SICHT IN EINEM EIGENEN TAB: im selben Tab brach Chromium nach rund 25
   * vollen Starts der App mit `net::ERR_INSUFFICIENT_RESOURCES` ab (gemessen
   * zweimal, bei `nina` und bei `amir` — einzeln starten beide sauber). Das ist
   * der Browser, nicht die Demo.
   */
  const quelle = readFileSync(new URL('../src/demo/demo-stadt.ts', import.meta.url), 'utf8');
  const leute = [...quelle.matchAll(/(?:erwachsen|kind)\("([a-z]+)"/g)].map((m) => m[1]);
  expect(leute.length, 'die Quelle nennt ihre Leute').toBeGreaterThanOrEqual(20);
  for (const id of leute) {
    const page = await context.newPage();
    await page.goto(`/?demo=${id}`);
    const name = await warteAufKonto(page);
    expect(
      (name ?? '').toLowerCase().replace(/[^a-z]/g, '').startsWith(id),
      `die Sicht „${id}" zeigt ${name}`,
    ).toBe(true);
    const kreise = await page.evaluate(() => {
      try {
        return (JSON.parse(localStorage.getItem('aregoland_chats') || '[]') as { isGroup?: boolean }[])
          .filter((c) => c.isGroup).length;
      } catch {
        return 0;
      }
    });
    expect(kreise, `„${id}" steht in keinem Kreis`).toBeGreaterThan(0);
    await page.close();
  }
});

test('Der frische Start legt sein Konto in der Demo an — nicht im echten', async ({ page }) => {
  /**
   * DIE SCHARFE VERFASSUNG, nicht die harmlose. Ohne `aregoland_identity` legt
   * `App.tsx` still ein NEUES Konto an — genau das soll `?demo=neu` vorführen
   * (Aras: „das Knopf sollte mich quasi auf eine Frische Konto leiten").
   * Passiert es im falschen Speicher, kostet es Aras sein echtes Konto, und
   * zwar lautlos: kein Bildschirm sähe anders aus.
   */
  const real = await seedRealAccount(page);

  await page.goto('/?demo=neu');
  // ANKER: Die Demo hat wirklich ein EIGENES Konto angelegt.
  //
  // „Es liegt eins da" genügt hier nicht, und das ist gemessen: In den ersten
  // Augenblicken nach dem Aufruf hat die Trennung noch nicht gegriffen — die
  // Seite liest dann den ECHTEN Speicher, und dort liegt das echte Konto.
  // Ein Anker auf „nicht leer" ist damit sofort erfüllt, und zwar vom falschen
  // Wert. Gewartet wird darum, bis etwas ANDERES dasteht als das echte Konto.
  //
  // Und „irgendetwas anderes" genügt genauso wenig: Sobald die Trennung steht,
  // ist der Speicher LEER, und leer ist auch schon etwas anderes als das echte
  // Konto. Der Anker fragt darum nach genau drei Zuständen und wartet auf den
  // einen, der etwas beweist.
  const lage = () =>
    page.evaluate((echt) => {
      const roh = localStorage.getItem('aregoland_identity');
      if (roh === null) return 'leer';
      return roh === echt ? 'echt' : 'eigen';
    }, real);
  await expect
    .poll(lage, { timeout: 25_000, message: 'die Demo legt ein eigenes, frisches Konto an' })
    .toBe('eigen');
  const sonde = await page.evaluate((key) => localStorage.getItem(key), PROBE_KEY);
  expect(sonde, 'die Demo sieht den echten Speicher nicht').toBeNull();

  // Und der Willkommen-Weg steht wirklich da — das ist der Grund für die Sicht.
  await expect(page.getByText(/Willkommen/i).first()).toBeVisible({ timeout: 15_000 });

  // Die Gegenrichtung: das echte Konto hat davon nichts abbekommen.
  await page.goto('/');
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), PROBE_KEY), { timeout: 10_000 })
    .toBe(PROBE_VALUE);
  const nachher = await page.evaluate(() => localStorage.getItem('aregoland_identity'));
  expect(nachher, 'das echte Konto steht unverändert da').toBe(real);
});
test('Über einem Vollbild-Zustand meldet die Demo IHN, nicht die Route darunter', async ({
  page,
  baseURL,
}) => {
  /**
   * Der Befund aus 1703aw: Im Willkommen-Weg stand auf dem Schirm etwas anderes
   * als in der Meldung — `currentScreen` beschreibt die Route, und mehrere
   * Vollbild-Zustände hängen nicht daran und legen sich trotzdem ganz darüber.
   * Der Verweis führte damit 94 Zeilen neben die Stelle, die zu sehen war.
   *
   * Das ist die teurere von zwei Sorten Fehler: Eine FEHLENDE Meldung sagt der
   * Knopf ehrlich an. Ein vollständiger, plausibler Verweis, der woandershin
   * zeigt, wird von niemandem nachgeprüft — er sieht ja richtig aus.
   *
   * DER HALT, AN DEM ES HÄNGT, ist nicht „im Text steht Vollbild", sondern:
   * der genannte Zeiger führt in `App.tsx` auf GENAU EINE Zeile. Ein Text, der
   * zu vielen Treffern führt, erfüllt die Bitte nicht, für die es den Knopf
   * gibt („nicht das er es selber suchen muss").
   */
  await mitRahmen(page, baseURL!, 'neu', async () => {
    const rahmen = () => page.frames().find((f) => f.url().includes('demo='));

    // ANKER 1: Die Demo läuft und ist wirklich in einem Vollbild-Zustand.
    // Ohne ihn prüfte alles darunter einen Fall, den es gar nicht gibt.
    await expect
      .poll(
        async () =>
          (await rahmen()?.evaluate(() => document.documentElement.dataset.vollbild)) ?? null,
        { timeout: 25_000, message: 'die Demo steht in einem Vollbild-Zustand' },
      )
      .toBeTruthy();

    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle')
                .length,
          ),
        { timeout: 15_000, message: 'und sie meldet sich' },
      )
      .toBeGreaterThan(0);

    const letzte = await page.evaluate(() => {
      const m = (window as any).__meldungen.filter((x: any) => x.typ === 'aregoland-demo-stelle');
      return m[m.length - 1];
    });
    expect(letzte.text, 'der Vollbild-Zustand steht ZUERST').toContain('Demo · Vollbild');
    expect(letzte.text, 'die Route darunter steht weiter da').toContain('Darunter: currentScreen');

    // DER TRAGENDE HALT: der genannte Zeiger führt auf genau eine Zeile.
    const zeiger = (letzte.text as string)
      .split('\n')
      .find((z: string) => z.startsWith('App.tsx: '))
      ?.slice('App.tsx: '.length);
    expect(zeiger, 'der Text nennt eine Fundstelle in App.tsx').toBeTruthy();
    const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
    const treffer = app.split('\n').filter((z) => z.includes(zeiger!)).length;
    expect(treffer, `„${zeiger}" führt auf genau eine Zeile in App.tsx`).toBe(1);

    // UND DER WECHSEL WIRD BEMERKT, auch wenn die Route dieselbe bleibt.
    //
    // Ein Vergleich, der nur den Bildschirm ansieht, hielte ein Vollbild, das
    // sich über DENSELBEN Bildschirm legt oder von ihm verschwindet, für
    // „nichts Neues" — die alte Meldung bliebe stehen und zeigte wieder auf die
    // Zeile darunter.
    //
    // EHRLICH DAZU: Dieser Halt ist NICHT einzeln festgenagelt. Wer den
    // Vergleich auf den Bildschirm zusammenstreicht, stirbt schon oben bei
    // „der Vollbild-Zustand steht ZUERST" — dieselbe Zeile trägt beide
    // Richtungen. Er steht trotzdem hier, weil er als einziger den Weg des
    // VERSCHWINDENS überhaupt einmal geht; ohne ihn wäre er nie gelaufen.
    const vorher = await page.evaluate(
      () => (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle').length,
    );
    await rahmen()!.evaluate(() => delete document.documentElement.dataset.vollbild);
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle')
                .length,
          ),
        { timeout: 10_000, message: 'das Verschwinden des Vollbilds wird gemeldet' },
      )
      .toBeGreaterThan(vorher);
    const danach = await page.evaluate(() => {
      const m = (window as any).__meldungen.filter((x: any) => x.typ === 'aregoland-demo-stelle');
      return m[m.length - 1];
    });
    expect(danach.text, 'und zwar ohne den Vollbild-Zustand').not.toContain('Vollbild');
  });
});

test('Ohne Vollbild-Zustand steht auch keiner im Text', async ({ page, baseURL }) => {
  /**
   * Die Gegenprobe zum Fall darüber: Sonst wäre „Vollbild" bloß ein Wort, das
   * immer dasteht, und der Halt oben trivial wahr.
   */
  await mitRahmen(page, baseURL!, true, async () => {
    const rahmen = () => page.frames().find((f) => f.url().includes('demo='));
    // ANKER: die Demo läuft, und sie steht in KEINEM Vollbild-Zustand.
    await expect
      .poll(
        async () =>
          (await rahmen()?.evaluate(
            () => document.documentElement.dataset.screen ?? null,
          )) ?? null,
        { timeout: 25_000, message: 'die Demo baut sich auf' },
      )
      .toBeTruthy();
    const vollbild = await rahmen()!.evaluate(
      () => document.documentElement.dataset.vollbild ?? null,
    );
    expect(vollbild, 'kein Vollbild-Zustand in dieser Sicht').toBeNull();

    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as any).__meldungen.filter((m: any) => m.typ === 'aregoland-demo-stelle')
                .length,
          ),
        { timeout: 15_000, message: 'die Demo meldet sich' },
      )
      .toBeGreaterThan(0);
    const erste = await page.evaluate(
      () => (window as any).__meldungen.find((m: any) => m.typ === 'aregoland-demo-stelle'),
    );
    expect(erste.text, 'kein Vollbild im Text').not.toContain('Vollbild');
    expect(erste.text, 'sondern die Route').toContain('currentScreen === "dashboard"');
  });
});

test('Die Demo hält keine Sperre der echten App', async ({ context }) => {
  /**
   * 3193 (audit P5-1): Web Locks reach every tab of the origin. The demo runs
   * the real signaling mux, which asks for and holds `aregoland-signaling-line`
   * although its socket never opens — and a real tab next to it then stood in
   * „in einem anderen Fenster", its messages and calls waiting until the demo
   * tab closed.
   *
   * Read from a SECOND same-origin page, as the real tab would see it. A
   * static page (`/impressum.html`) and not the real app: the app would take
   * locks of its own, and the reading would mix two tabs.
   *
   * ANCHOR first: the demo really asks for its line. Without it, „no real name
   * held" is trivially true on a demo that never got that far.
   */
  const demo = await context.newPage();
  await openDemo(demo);
  const nebenan = await context.newPage();
  await nebenan.goto('/impressum.html');
  const lineNames = () =>
    nebenan.evaluate(async () => {
      const snap = await navigator.locks.query();
      return [...(snap.held ?? []), ...(snap.pending ?? [])].map((l) => l.name ?? '');
    });
  await expect
    .poll(async () => (await lineNames()).some((n) => n.endsWith('aregoland-signaling-line')), {
      timeout: 20_000,
      message: 'die Demo fragt nach ihrer Leitung',
    })
    .toBe(true);

  const names = await lineNames();
  expect(
    names.filter((n) => !n.startsWith('aregoland-demo::')),
    'die Demo hält und erwartet keine Sperre unter einem Namen der echten App',
  ).toEqual([]);
});
