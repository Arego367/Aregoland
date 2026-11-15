import { test, expect, type Route } from '@playwright/test';

/**
 * TURN-Abruf im Anruf-Aufbau (769) — Regressions-Netz für `buildIceServers()`
 * / `initTurnPrefetch()` in `src/app/lib/p2p-manager.ts`.
 *
 * Vorgeschichte: Der Abruf der TURN-Zugangsdaten hing OHNE Zeitlimit im
 * Anruf-Aufbau. Antwortete der Server nicht (Funkloch, Netz-Wechsel, Server-
 * Hänger), wartete der Aufbau unbegrenzt — der Anruf starb an der 30-s-Klingel-
 * Frist, statt es einfach ohne TURN zu versuchen (im selben WLAN hätte er
 * problemlos geklappt). Fehlschläge wurden zudem nicht gemerkt: jeder weitere
 * Anruf-Versuch lief erneut in dieselbe Wartezeit.
 *
 * Geprüft wird das beobachtbare Verhalten, nicht die Zahlen im Quelltext:
 *   1. Hängt der Abruf, baut der Aufbau begrenzt später OHNE TURN weiter.
 *   2. Ein frischer Fehlschlag wird gemerkt — der nächste Aufbau wartet nicht
 *      nochmal und fragt auch nicht erneut.
 *   3. Der Vorabruf wärmt den Cache — der Aufbau findet die Daten fertig vor
 *      und macht gar keinen eigenen Abruf.
 *
 * Läuft bewusst OHNE echte WebRTC-Verbindung (nur das Beschaffen der ICE-Server)
 * — schnell und deterministisch, darum im Kern-Ablauf-Gate tragbar.
 */

// Antwort unseres Servers OHNE konfiguriertes TURN: 200, leere urls, ttl 0.
const NO_TURN_BODY = JSON.stringify({ urls: [], stunUrls: [], ttl: 0 });
// Vollständige Antwort MIT TURN (wie coturn-REST: username/credential, 1 h).
const FULL_TURN_BODY = JSON.stringify({
  username: '123:abc',
  credential: 'geheim',
  ttl: 3600,
  urls: ['turn:example.test:3478'],
  stunUrls: ['stun:example.test:3478'],
});

test.use({ serviceWorkers: 'block' });

test.describe('TURN-Abruf im Anruf-Aufbau', () => {
  test.describe.configure({ timeout: 60_000 });

  test.beforeEach(async ({ page }) => {
    // Blank-Seite auf dem Vite-Origin: die App soll NICHT booten (sie würde den
    // Vorabruf von sich aus anstoßen und die Abruf-Zählung verfälschen). Die
    // Modul-Importe (/src/...) gehen weiter an den echten Dev-Server.
    await page.route('**/e2e-turn-blank', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
    );
    await page.goto('/e2e-turn-blank');
    // 2961e: der Abruf läuft nur mit Sitzung (`x-session-token`) — ohne Token
    // fragt der Client gar nicht erst. Der Server ist hier ohnehin gemockt.
    await page.evaluate(async () => (await import('/src/app/auth/session-token.ts')).setSessionToken('e2e-session'));
  });

  test('Abruf hängt → Aufbau baut begrenzt später OHNE TURN weiter', async ({ page }) => {
    // Antwortet NIE — der schlimmste Fall (Funkloch/Server-Hänger).
    await page.route('**/turn-credentials', () => {});

    const r = await page.evaluate(async () => {
      const { buildIceServers } = await import('/src/app/lib/p2p-manager.ts');
      const t0 = Date.now();
      const servers = await buildIceServers();
      return { ms: Date.now() - t0, count: servers.length };
    });

    // Ohne TURN weitergebaut statt ewig gewartet.
    expect(r.count).toBe(0);
    // Untergrenze: das Limit darf nicht versehentlich auf ~0 rutschen — sonst
    // würfen wir TURN weg, bevor eine langsame Antwort überhaupt eine Chance hat
    // (das schadet genau den Nutzern in strengen Netzen, die TURN zwingend
    // brauchen). Obergrenze großzügig: sie muss nur „hängt unbegrenzt" fangen
    // (vorher lief der Aufbau hier ins Test-Timeout) und darf unter CPU-Stau im
    // Gate nicht falsch-rot werden.
    expect(r.ms).toBeGreaterThan(4_000);
    expect(r.ms).toBeLessThan(12_000);
  });

  test('Hängender Abruf → der ZWEITE Aufbau wartet nicht nochmal ins Limit', async ({ page }) => {
    // Der Kern-Zweck des Gedächtnisses: drei Anruf-Versuche hintereinander sollen
    // nicht dreimal die vollen 5 s kosten. Hier armt das Gedächtnis über das
    // Aufgeben in `waitAtMost` (der Abruf antwortet nie, kommt also selbst nie in
    // seinen Fehler-Zweig) — der Pfad, den der Test darunter NICHT trifft: dort
    // löst der Abruf nach ~2 s selbst auf und armt über `runTurnFetch`.
    let hits = 0;
    await page.route('**/turn-credentials', () => {
      hits++; // antwortet NIE
    });

    const r = await page.evaluate(async () => {
      const { buildIceServers } = await import('/src/app/lib/p2p-manager.ts');
      const t0 = Date.now();
      await buildIceServers(); // 1. Versuch: gibt am Warte-Limit auf
      const firstMs = Date.now() - t0;
      const t1 = Date.now();
      const servers = await buildIceServers(); // 2. Versuch: darf NICHT nochmal warten
      return { firstMs, secondMs: Date.now() - t1, count: servers.length };
    });

    expect(r.firstMs).toBeGreaterThan(4_000); // der erste hat wirklich gewartet
    expect(r.count).toBe(0);
    expect(r.secondMs).toBeLessThan(300); // der zweite kam sofort zurück
    expect(hits).toBe(1); // und fragte den hängenden Server gar nicht erst nochmal
  });

  test('LANGSAMER Fehlschlag wird gemerkt → nächster Aufbau wartet nicht nochmal', async ({ page }) => {
    let hits = 0;
    await page.route('**/turn-credentials', async (route: Route) => {
      hits++;
      // Langsam UND kaputt: ohne Gedächtnis liefe der 2. Aufbau in dieselbe Frist.
      // Deutlich über TURN_SLOW_FAILURE_MS (1 s), damit er als langsam zählt.
      await new Promise((res) => setTimeout(res, 2_000));
      await route.fulfill({ status: 500, contentType: 'text/plain', body: 'kaputt' });
    });

    const r = await page.evaluate(async () => {
      const { buildIceServers } = await import('/src/app/lib/p2p-manager.ts');
      await buildIceServers(); // 1. Versuch → langsamer Fehlschlag, wird gemerkt
      const t0 = Date.now();
      const servers = await buildIceServers(); // 2. Versuch → darf nicht nochmal warten
      return { ms: Date.now() - t0, count: servers.length };
    });

    expect(r.count).toBe(0);
    expect(r.ms).toBeLessThan(300); // kam sofort zurück, statt erneut zu bummeln
    expect(hits).toBe(1); // und fragte den Server gar nicht erst nochmal
  });

  test('SCHNELLER Fehlschlag wird NICHT gemerkt → nächster Aufbau fragt neu', async ({ page }) => {
    // Der Gegenpol zum Test darüber. Ein Server, der sofort mit einem Fehler
    // antwortet (falsches Geheimnis, halb hochgefahren — Signaling steht, nur die
    // TURN-Auskunft klemmt), kostet uns nichts. Ihn zu merken wäre teuer statt
    // billig: STUN kommt aus DERSELBEN Antwort und wäre 30 s lang mit weg,
    // obwohl es gerade dann noch nützlich ist. „Ging schief, sofort nochmal" ist
    // das übliche Nutzer-Verhalten — dieser zweite Versuch muss neu fragen dürfen.
    let hits = 0;
    await page.route('**/turn-credentials', async (route: Route) => {
      hits++;
      // Antwortet der Server ab dem 2. Abruf wieder, MUSS der Aufbau das sehen.
      if (hits >= 2) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: FULL_TURN_BODY });
        return;
      }
      await route.fulfill({ status: 500, contentType: 'text/plain', body: 'kurz gezuckt' });
    });

    const r = await page.evaluate(async () => {
      const { buildIceServers } = await import('/src/app/lib/p2p-manager.ts');
      const first = await buildIceServers(); // 1. Versuch → schneller Fehler
      const second = await buildIceServers(); // 2. Versuch → muss neu fragen
      return { first: first.length, second: second.length };
    });

    expect(r.first).toBe(0); // erster Versuch geht leer aus (Server zuckt)
    expect(hits).toBe(2); // ← der Kern: der 2. Aufbau hat WIRKLICH neu gefragt
    expect(r.second).toBe(2); // und kriegt STUN + TURN, statt 30 s blind zu bleiben
  });

  test('Vorabruf wärmt den Cache → Aufbau findet die Daten fertig vor', async ({ page }) => {
    let hits = 0;
    await page.route('**/turn-credentials', async (route: Route) => {
      hits++;
      await route.fulfill({ status: 200, contentType: 'application/json', body: FULL_TURN_BODY });
    });

    // 1) Der Vorabruf fragt VON SICH AUS — niemand ruft buildIceServers().
    //    `waitForResponse` statt fester Schlafzeit: unter CPU-Stau im Gate
    //    (2 Worker, echte WebRTC-Specs daneben) wäre jede feste Frist ein Flaky.
    //    Genau der Pfad: seit 3724a heißt das Modul selbst `turn-credentials.ts`,
    //    sein Laden beim Import wäre sonst schon „die Antwort".
    const prefetchLanded = page.waitForResponse((res) => new URL(res.url()).pathname === '/turn-credentials');
    await page.evaluate(async () => {
      const m = await import('/src/app/lib/p2p-manager.ts');
      m.initTurnPrefetch(); // wie main.tsx beim App-Start
    });
    await prefetchLanded;
    expect(hits).toBe(1); // der Vorabruf hat wirklich gefragt

    // 2) Warten, bis die Antwort auch verarbeitet ist (pollen statt schlafen).
    await page.evaluate(async () => {
      const m = await import('/src/app/lib/p2p-manager.ts');
      const t0 = Date.now();
      while (Date.now() - t0 < 15_000) {
        if ((await m.buildIceServers()).length === 2) return;
        await new Promise((res) => setTimeout(res, 25));
      }
      throw new Error('Vorabruf ist nie im Cache gelandet');
    });

    // 3) Ab jetzt darf der Anruf-Aufbau den Server NICHT mehr fragen.
    const hitsBeforeSetup = hits;
    const r = await page.evaluate(async () => {
      const m = await import('/src/app/lib/p2p-manager.ts');
      const t0 = Date.now();
      const servers = await m.buildIceServers();
      return { ms: Date.now() - t0, count: servers.length };
    });

    expect(hits).toBe(hitsBeforeSetup); // kein eigener Abruf im Anruf-Moment
    expect(r.count).toBe(2); // STUN + TURN standen bereit
    expect(r.ms).toBeLessThan(200); // sofort da, kein Netz im Anruf-Moment
  });

  test('Fehlgeschlagene Auffrischung reißt den Hintergrund-Faden nicht ab', async ({ page }) => {
    // Der Auffrisch-Timer plant sich nach JEDEM Abruf neu — auch nach einem
    // Fehlschlag. Plante er sich nur aus dem Erfolgsfall, wäre die Hintergrund-
    // Auffrischung nach dem ersten Server-Schluckauf für die ganze Sitzung tot
    // (still: der Cache trägt noch ~25 Min, erst danach hinge jeder Anruf wieder
    // am Live-Abruf). Hier über den Vorabruf geprüft: der erste Abruf scheitert
    // → es MUSS ein Auffrisch-Timer stehen.
    await page.route('**/turn-credentials', async (route: Route) => {
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'weg' });
    });

    const armed = await page.evaluate(async () => {
      // setTimeout mitschreiben, um den geplanten Auffrisch-Timer zu sehen: der
      // echte Abstand (Minuten) ist im Test nicht abwartbar.
      const delays: number[] = [];
      const orig = window.setTimeout;
      (window as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((
        fn: TimerHandler,
        ms?: number,
        ...rest: unknown[]
      ) => {
        if (typeof ms === 'number' && ms > 0) delays.push(ms);
        return orig(fn, ms, ...(rest as []));
      }) as typeof setTimeout;
      try {
        const m = await import('/src/app/lib/p2p-manager.ts');
        m.initTurnPrefetch(); // Vorabruf → scheitert am 503
        await new Promise((res) => orig(res, 500));
        return delays;
      } finally {
        (window as unknown as { setTimeout: typeof setTimeout }).setTimeout = orig;
      }
    });

    // Nach dem Fehlschlag steht ein Wiederholungs-Timer im Minuten-Bereich.
    // (Der Abbruch-Wächter des Abrufs selbst ist kürzer und zählt hier nicht.)
    expect(armed.some((ms) => ms >= 60_000)).toBe(true);
  });

  test('ttl 0 (Server ohne TURN) → kein Cache und kein sinnloser Auffrisch-Timer', async ({ page }) => {
    let hits = 0;
    await page.route('**/turn-credentials', async (route: Route) => {
      hits++;
      await route.fulfill({ status: 200, contentType: 'application/json', body: NO_TURN_BODY });
    });

    const r = await page.evaluate(async () => {
      const delays: number[] = [];
      const orig = window.setTimeout;
      (window as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((
        fn: TimerHandler,
        ms?: number,
        ...rest: unknown[]
      ) => {
        if (typeof ms === 'number' && ms > 0) delays.push(ms);
        return orig(fn, ms, ...(rest as []));
      }) as typeof setTimeout;
      try {
        const m = await import('/src/app/lib/p2p-manager.ts');
        m.initTurnPrefetch();
        await new Promise((res) => orig(res, 300));
        const servers = await m.buildIceServers();
        return { count: servers.length, delays };
      } finally {
        (window as unknown as { setTimeout: typeof setTimeout }).setTimeout = orig;
      }
    });

    // Ohne TURN-Konfiguration gibt es keine ICE-Server …
    expect(r.count).toBe(0);
    // … `ttl: 0` ist nicht cachebar, der Aufbau fragt also wirklich neu (Vorabruf
    // + dieser eine Aufbau) …
    expect(hits).toBe(2);
    // … und es wird KEIN Auffrisch-Timer gestellt: es gibt nichts frisch zu
    // halten. Ohne die `ttl <= 0`-Wache stünde hier der Minuten-Timer aus dem
    // `TURN_MIN_REFRESH_MS`-Boden und die App holte im Minutentakt ewig dieselbe
    // leere Antwort. (Der kurze Abbruch-Wächter des Abrufs zählt nicht mit.)
    expect(r.delays.some((ms) => ms >= 60_000)).toBe(false);
  });
});
