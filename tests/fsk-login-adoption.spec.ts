import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { waitForOwnAccount } from './seed-account';

/**
 * Die freigeschaltete Stufe kommt beim ERSTEN Start an (Aufgabe 1079).
 *
 * Vorgeschichte: Support-Ticket #102 — ein Mensch bittet um FSK 12, wir tragen ihn
 * von Hand ein (`MANUAL_ACCOUNT_FSK`, Card 2.4.13b). Der Server war danach richtig,
 * beim Menschen stand die Stufe trotzdem noch auf der alten: er musste die App
 * einmal öffnen UND danach neu starten. Grund ist die Reihenfolge — der Server
 * wendet die Freischaltung erst IM WS-Handshake an (`applyManualAccountFsk`), der
 * Boot-`/whoami` der App läuft aber VOR dem Handshake. Die Stufe reiste im
 * `auth_ok` mit, gelesen hat sie niemand.
 *
 * Was dieser Test festhält:
 *
 * 1. EIN START REICHT. Nach dem Eintrag kommt die Stufe beim nächsten Start an,
 *    ohne zweiten Start und ohne Zutun des Menschen.
 * 2. SIE BLEIBT AUCH DANN, WENN DER BOOT-ABGLEICH SICH ZEIT LÄSST. Die
 *    `/whoami`-Antwort ist ein Schnappschuss von VOR der Anmeldung und trägt die
 *    alte Stufe; trifft sie erst nach dem `auth_ok` ein, darf sie die frisch
 *    übernommene Stufe nicht wieder herunterziehen. Ohne diese Prüfung hinge der
 *    Fix an einem Rennen zweier Antworten.
 * 3. KEIN FREIFAHRTSCHEIN. Ohne Eintrag in der Liste bleibt das Konto auf 0 —
 *    sonst wäre der Test auch mit einer App grün, die jede gemeldete Zahl nimmt.
 * 4. DIE ANDERE RICHTUNG BLEIBT OFFEN. Eine gesunkene Server-Stufe kommt weiter
 *    beim ersten Start an, auch wenn ihre `/whoami`-Antwort erst nach dem
 *    `auth_ok` eintrifft. Das ist die Gegenprobe zu Punkt 2: der Schutz gegen
 *    überholte Antworten greift ausschließlich gegen ANHEBUNGEN. Griffe er auch
 *    gegen Senkungen, bliebe ein herabgestuftes Konto auf seiner alten Stufe —
 *    genau die Richtung, die R1 verbietet („strenger ja, weicher nie").
 * 5. SIE GREIFT AUF DEM SCHIRM, nicht nur im Speicher. Eine App, die die Zahl
 *    ablegt und die Oberfläche bis zum nächsten Start auf der alten Stufe stehen
 *    lässt, hätte das Problem nur von „zweiter Start" auf „irgendwann später"
 *    verschoben. Geprüft im 18er-Fall an der Entdecken-Kachel, ohne Neuladen.
 *    Bis 1354 stand hier eine zweite Zeile auf die Geld-Kachel; die Kachel liegt
 *    seitdem bei 0 und ist auf JEDER Stufe da, die Zeile konnte also nicht mehr
 *    rot werden — gemessen (siehe unten). Sie ist raus statt mitgezählt zu
 *    werden: eine Zusicherung, die nie fällt, sieht aus wie ein zweiter Beleg
 *    und ist keiner.
 *
 * Aufbau wie `p2p-renegotiate.spec.ts`: echter Signaling-Server als Subprozess,
 * echte App über den Dev-Server dieses Arbeitsordners. Die Freischaltung kommt
 * über `AREGOLAND_ACCOUNT_FSK` herein — der Operator-Override, der auf derselben
 * Vertrauensebene liegt wie die Code-Liste (Card 2.4.13b) und dieselbe Funktion
 * ruft (`applyManualAccountFsk` → `setVerifiedAccountFsk`). Der Server-Neustart
 * mit gefüllter Liste bildet den Deploy nach; die DB bleibt dabei stehen, das
 * Konto ist also dasselbe wie vorher.
 *
 * Gegenproben — jede Stelle einzeln gebrochen, danach wieder zurückgebaut. Jedes
 * Mal wurde genau der zuständige Fall rot, die übrigen blieben grün:
 *   • `applyAccountFsk(msg.fsk_stufe)` im `auth_ok`-Zweig (`use-inbox-listener.ts`)
 *     entfernt → „ein Start reicht", „späte Antwort" und „18 überlebt" rot (die
 *     Herabstufung fällt mit, weil sie sich zum Senken erst hochstufen lässt);
 *     „ohne Eintrag" grün.
 *   • Der Schutz gegen überholte Antworten in `App.tsx` ausgehängt (Stufe immer
 *     angewendet) → nur „späte Antwort" rot.
 *   • Derselbe Schutz richtungsblind gemacht (`lastAccountFskRaise` auch ohne
 *     echte Anhebung gesetzt) → nur „Herabstufung" rot. Das ist der naheliegende
 *     Baufehler, und er trifft ausgerechnet die Richtung, die R1 schützt.
 *   • Die Übernahme VOR den `is_child`-Block verschoben → nur „18 überlebt" rot
 *     (0 statt 18), weil `relockAfterGuardianLoss()` sie im selben Paket abräumt.
 *     ACHTUNG, DIESER MUTANT BEISST SEIT 1714gs NICHT MEHR: die Rück-Sperre lässt
 *     seitdem stehen, was der Verwalter gar nicht mehr hält (ab FSK 12,
 *     `isGuardianFskLocked` — dieselbe Grenze wie im Server). Stünde die Übernahme
 *     vorn, wäre die Stufe zum Zeitpunkt der Rück-Sperre schon 18 und bliebe
 *     verschont; der Test wäre grün und der Baufehler unsichtbar. Abgeleitet, nicht
 *     gefahren — gemessen ist der Baustein darunter (`guardian-fsk-stale.smoke.mjs`:
 *     eine Stufe ab 12 mit `method: "parent"` wird verschont).
 *
 *     Die REIHENFOLGE ist trotzdem weiter nötig, nur nicht mehr für diesen Fall:
 *     bei einer server-verbürgten Stufe UNTER 12 (Hand-Freischaltung auf 6, während
 *     derselbe `auth_ok` den Verwalter fallen lässt) räumt die Rück-Sperre sie
 *     weiterhin ab, wenn sie danach läuft. **Diesen Fall misst heute nichts** — er
 *     steht hier als benannte Lücke, nicht als erledigt (1714gs).
 *   • Der `fskTick`-Draht im `DashboardScreen` gekappt → nur die Kachel-Prüfung in
 *     „18 überlebt" rot: die Stufe steht dann richtig im Speicher, die Oberfläche
 *     bleibt aber auf der alten. Genau der Fall, den Punkt 5 abfängt.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768 — siehe Begründung in call-2ctx-e2e.spec.ts. Vergeben
// sind 12000 (call-2ctx-e2e), 15000 (p2p-renegotiate), 18000 (signaling-mux),
// 21000 (device-sync-mesh-2ctx), 24000 (group-call-seal); im Gate laufen zwei
// Worker parallel, ein geteiltes Band wäre ein Zufalls-Zusammenstoß.
//
// 2000 breit statt 3000, und das ist kein Schönheitsfehler: mit 3000 reichte das
// Band bis 29999 und lag damit zu einem Drittel IM Vergabe-Fenster der Smokes
// (29000-29999, signaling-server/test-port.mjs). Ein fester Port und ein
// vergebener können sich sonst treffen — und zwar einseitig zu Lasten dieser
// Spec: der Smoke prüft vor dem Binden, ob sein Port frei ist, und weicht aus;
// diese Spec kann das nicht, sie stirbt an EADDRINUSE. Seit 1269 zieht der
// GANZE Smoke-Bestand aus dem Fenster (vorher 20 Dateien, jetzt 122), also ist
// aus dem theoretischen Treffer ein wahrscheinlicher geworden. Die 2000 hält
// `signaling-server/test-port.smoke.mjs` (Fall 1) fest.
const PORT = String(27000 + (process.pid % 2000));
const DB = `/tmp/aregoland-fsk-login-${process.pid}.db`;
const HTTP_BASE = `http://127.0.0.1:${PORT}`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

let server: ChildProcess | null = null;

function wipeDb(): void {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
}

/** Signaling-Server hochfahren; `grants` füllt die Hand-Freischaltungs-Liste. */
async function startServer(grants?: Record<string, number>): Promise<void> {
  const proc = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      DB_PATH: DB,
      PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      ...(grants ? { AREGOLAND_ACCOUNT_FSK: JSON.stringify(grants) } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server = proc;
  const errOut: string[] = [];
  proc.stderr?.on('data', (b) => errOut.push(String(b)));
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${HTTP_BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}\n${errOut.join('')}`);
}

async function stopServer(): Promise<void> {
  if (!server) return;
  const proc = server;
  server = null;
  proc.kill('SIGKILL');
  // Auf den freien Port warten, sonst kollidiert der Neustart mit dem alten Prozess.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try { await fetch(`${HTTP_BASE}/api/health`); } catch { return; }
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Die Seite auf den Test-Server zeigen lassen: WebSocket per Shim (wie in den
 * anderen Signaling-Tests) und die HTTP-Aufrufe der Boot-Kette per Route —
 * hinter der Test-Adresse steht sonst nur Vite, und der Boot-`/whoami` liefe ins
 * Leere. Genau er ist hier aber die zweite Hälfte des Rennens.
 *
 * `staleWhoami` baut das Rennen gegen das `auth_ok` deterministisch nach: die
 * Anfrage geht sofort raus (echter Zeitpunkt), ihre Antwort trägt die Stufe von
 * VOR der Anmeldung und wird verzögert ausgeliefert. Ohne das Fälschen wäre der
 * Test wertlos — die verzögerte Anfrage träfe erst NACH dem Handshake beim Server
 * ein und brächte die bereits gehobene Stufe zurück, also nie den alten Wert.
 */
async function wireToTestServer(
  page: Page,
  staleWhoami?: { delayMs: number; fsk?: number },
): Promise<void> {
  await page.addInitScript((wsBase) => {
    localStorage.setItem('aregoland_language', 'de');
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim, ersetzt den Konstruktor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);

  // 1301b: „Veraltet" ist der BOOT-`/whoami` — der, den `App.tsx` losschickt,
  // BEVOR sich das Gerät anmeldet. Nur seine Antwort ist ein Schnappschuss von
  // vorher, und genau darum geht es in den zwei Tests, die diese Option nutzen.
  //
  // Bis 1301b schrieb dieser Shim `fsk_stufe` auf JEDE `/whoami`-Antwort um und
  // verzögerte jede. Solange der Handshake die einzige zweite Quelle war, fiel
  // das nicht auf. Seit 1301b fragt der `auth_ok`-Zweig den Server NACH der
  // Anmeldung noch einmal (die Stufe aus dem Rahmen ist nicht nachweisbar, S17)
  // — und dieser Aufruf sieht in Wirklichkeit die FRISCHE Zeile, der Shim gab
  // ihm aber dieselbe alte Zahl. Er hätte damit einen Fehler gezeigt, den es in
  // der App nicht gibt, und die echte Zusicherung darunter nicht mehr gemessen.
  //
  // Gezählt wird je SEITENAUFRUF, nicht je Test: beide Tests laden mehrmals, und
  // die entscheidende Messung steht immer nach dem letzten Laden.
  let whoamiSeitLaden = 0;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) whoamiSeitLaden = 0; });

  await page.route(
    (url) => url.pathname.startsWith('/whoami/') || url.pathname.startsWith('/identity/'),
    async (route) => {
      const url = new URL(route.request().url());
      const istBootWhoami = url.pathname.startsWith('/whoami/') && ++whoamiSeitLaden === 1;
      try {
        const upstream = await fetch(`${HTTP_BASE}${url.pathname}${url.search}`, {
          method: route.request().method(),
          body: route.request().postData() ?? undefined,
          headers: { 'Content-Type': 'application/json' },
        });
        let body = await upstream.text();
        if (staleWhoami && istBootWhoami && upstream.ok) {
          if (staleWhoami.fsk !== undefined) {
            try {
              body = JSON.stringify({ ...JSON.parse(body), fsk_stufe: staleWhoami.fsk });
            } catch { /* keine JSON-Antwort → unverändert durchreichen */ }
          }
          await new Promise((r) => setTimeout(r, staleWhoami.delayMs));
        }
        await route.fulfill({
          status: upstream.status,
          contentType: 'application/json',
          body,
        });
      } catch {
        await route.abort();
      }
    },
  );
}

/**
 * Frisches FSK-0-Konto und seine Aregoland-ID.
 *
 * Das Konto legt die APP an, nicht der Test: `waitForOwnAccount` (seed-account.ts)
 * wartet dafür auf den echten Zustand statt auf die Uhr. Ein selbst geschriebenes
 * Konto würde der App-Start eine Zehntelsekunde später mit `initFsk()`
 * überschreiben — im Sammellauf rot, allein grün.
 */
async function createAccount(page: Page): Promise<string> {
  await page.goto('/');
  const deviceId = await waitForOwnAccount(page);
  await page.evaluate(async () => {
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Der Merker ist der echte Weg aus dem Onboarding (jede Tür setzt ihn) — ohne
    // ihn läge die Tür-Auswahl über der App. Die Stufe bleibt dabei 0.
    const { markOnboardingDone } = await import('/src/app/auth/fsk.ts');
    markOnboardingDone();
  });
  return deviceId;
}

/**
 * Die Stufe in der Server-Zeile setzen (nur bei gestopptem Server aufrufen).
 *
 * Für die Senk-Richtung. Im Betrieb schreibt sie der Verwalter über
 * `POST /child-settings/update` (kategorie 'fsk') — geprüft wird hier aber die
 * APP-Seite: was passiert, wenn die Server-Stufe zwischen zwei Starts niedriger
 * geworden ist. Der Weg, auf dem sie niedriger wurde, ist dafür gleichgültig, und
 * ein echter Verwalter-Aufruf bräuchte einen zweiten signierenden Teilnehmer.
 */
function setServerFsk(deviceId: string, level: number): void {
  const require = createRequire(import.meta.url);
  const Database = require(resolve(__dirname, '../signaling-server/node_modules/better-sqlite3'));
  const db = new Database(DB);
  try {
    const info = db.prepare('UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?').run(level, deviceId);
    if (info.changes !== 1) throw new Error(`Konto ${deviceId} nicht in user_auth (changes=${info.changes})`);
  } finally {
    db.close();
  }
}

/** Verwalter in die Server-Zeile eintragen (nur bei gestopptem Server aufrufen). */
function setServerGuardian(deviceId: string, guardianId: string): void {
  const require = createRequire(import.meta.url);
  const Database = require(resolve(__dirname, '../signaling-server/node_modules/better-sqlite3'));
  const db = new Database(DB);
  try {
    const info = db.prepare('UPDATE user_auth SET guardian_1 = ? WHERE device_id = ?').run(guardianId, deviceId);
    if (info.changes !== 1) throw new Error(`Konto ${deviceId} nicht in user_auth (changes=${info.changes})`);
  } finally {
    db.close();
  }
}

/** Stufe aus dem lokalen Spiegel — roh gelesen, ohne Modul-Import. */
async function localFsk(page: Page): Promise<number> {
  return page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('aregoland_fsk') ?? '{}').level ?? -1; }
    catch { return -1; }
  });
}

/** Wartet, bis die App gestartet ist (Startseite steht). */
async function waitForApp(page: Page): Promise<void> {
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible', timeout: 20_000 });
}

test.beforeEach(async () => {
  wipeDb();
  await startServer();
});

test.afterEach(async () => {
  await stopServer();
  wipeDb();
});

test('Hand-Freischaltung ist beim ersten Start nach dem Eintrag da', async ({ page }) => {
  await wireToTestServer(page);
  const deviceId = await createAccount(page);

  // Erster Lauf OHNE Eintrag: das Konto meldet sich an, der Server legt seine
  // Zeile auf dem sichersten Wert an (FSK 0). Erst wenn diese Zeile steht, ist
  // der zweite Lauf wirklich „dasselbe Konto, jetzt freigeschaltet".
  await page.goto('/');
  await waitForApp(page);
  await expect
    .poll(async () => (await fetch(`${HTTP_BASE}/whoami/${encodeURIComponent(deviceId)}`)).status, { timeout: 15_000 })
    .toBe(200);
  expect(await localFsk(page)).toBe(0);

  // Der Eintrag + Deploy: Server neu hoch, gleiche DB, jetzt mit Freischaltung.
  await stopServer();
  await startServer({ [deviceId]: 12 });

  // EIN Start — mehr darf es nicht brauchen.
  await page.goto('/');
  await waitForApp(page);
  await expect.poll(() => localFsk(page), { timeout: 15_000 }).toBe(12);

  // Und sie hält: kein späterer Abgleich zieht sie wieder herunter.
  // feste-wartezeit-ok: belegt, dass die Stufe NICHT wieder zurückfällt
  await page.waitForTimeout(2_000);
  expect(await localFsk(page)).toBe(12);
});

test('Späte /whoami-Antwort zieht die übernommene Stufe nicht zurück', async ({ page }) => {
  // Der Boot-`/whoami` startet VOR der Anmeldung und trägt darum die ALTE Stufe.
  // Hier antwortet er absichtlich erst nach dem `auth_ok` — käme die alte Zahl
  // danach zum Zug, stünde der Mensch wieder auf seiner alten Stufe.
  await wireToTestServer(page, { delayMs: 4_000, fsk: 0 });
  const deviceId = await createAccount(page);

  await page.goto('/');
  await waitForApp(page);
  await expect
    .poll(async () => (await fetch(`${HTTP_BASE}/whoami/${encodeURIComponent(deviceId)}`)).status, { timeout: 15_000 })
    .toBe(200);

  await stopServer();
  await startServer({ [deviceId]: 12 });

  await page.goto('/');
  await waitForApp(page);
  await expect.poll(() => localFsk(page), { timeout: 15_000 }).toBe(12);
  // Über die künstliche Verzögerung hinaus warten: jetzt ist die alte Antwort da.
  // feste-wartezeit-ok: belegt, dass die späte Antwort NICHT mehr greift
  await page.waitForTimeout(6_000);
  expect(await localFsk(page)).toBe(12);
});

test('Herabstufung kommt beim ersten Start an — auch als späte Antwort', async ({ page }) => {
  // Die Gegenrichtung. Sie läuft NICHT über den Handshake (der kann nur heben),
  // sondern steht schon vor dem App-Start in der Server-Zeile — der Boot-`/whoami`
  // holt sie ab. Hier antwortet er absichtlich erst nach dem `auth_ok`: der Schutz
  // gegen überholte Antworten darf ausgerechnet diese Richtung nicht schlucken.
  await wireToTestServer(page, { delayMs: 3_000 });
  const deviceId = await createAccount(page);

  // Erst hoch (Freischaltung), damit es überhaupt etwas zu senken gibt.
  await page.goto('/');
  await waitForApp(page);
  await expect
    .poll(async () => (await fetch(`${HTTP_BASE}/whoami/${encodeURIComponent(deviceId)}`)).status, { timeout: 15_000 })
    .toBe(200);
  await stopServer();
  await startServer({ [deviceId]: 12 });
  await page.goto('/');
  await waitForApp(page);
  await expect.poll(() => localFsk(page), { timeout: 15_000 }).toBe(12);

  // Jetzt senken: die Server-Zeile geht auf 0 zurück (im Betrieb der Weg des
  // Verwalters, `POST /child-settings/update` mit kategorie 'fsk'). Der Eintrag in
  // der Freischalt-Liste muss dabei weg sein — er würde beim nächsten Handshake
  // sofort wieder heben, und dann prüfte der Test die Senkung gar nicht.
  await stopServer();
  setServerFsk(deviceId, 0);
  await startServer();

  // EIN Start — die niedrigere Stufe muss ankommen, obwohl sie spät eintrifft.
  await page.goto('/');
  await waitForApp(page);
  await expect.poll(() => localFsk(page), { timeout: 20_000 }).toBe(0);
});

test('Freischaltung auf 18 überlebt die Loslösung vom Verwalter im selben auth_ok', async ({ page }) => {
  // Der heikelste Fall, und der Grund für die Stelle, an der die Übernahme steht.
  // Eine Freischaltung auf 18 löst das Konto server-seitig vom Verwalter (555c).
  // Dasselbe `auth_ok` meldet darum BEIDES: is_child=false und die neue Stufe. Auf
  // is_child=false antwortet der Client mit `relockAfterGuardianLoss()`.
  //
  // 1714gx — HIER STAND BIS DAHIN das Gegenteil dessen, was der Datei-Kopf sagt:
  // „zurück auf FSK 0" und „Gegenprobe: die Zeile vor den is_child-Block
  // verschoben → dieser Test rot (0 statt 18)". Beide Hälften sind seit 1714gu
  // überholt — die Rück-Sperre lässt ab FSK 12 stehen, was der Verwalter gar
  // nicht mehr hält (`isGuardianFskLocked`), eine 18 fällt also nicht mehr. Der
  // Prüfer hat den Mutanten gefahren: 5 von 5 grün, er beisst wirklich nicht mehr.
  //
  // Das ist die teurere Sorte veralteter Kommentar: der Datei-Kopf kennzeichnet
  // den Mutanten als überholt, dieser hier stand 320 Zeilen weiter unten und
  // unmittelbar über dem Fall — also genau dort, wo ihn liest, wer den Test
  // ändert. Und er sagte eine GEGENPROBE zu; wer sich darauf verlässt, setzt den
  // Mutanten, sieht Grün und schließt daraus, sein Umbau sei gefangen worden.
  //
  // Was der Fall UNVERÄNDERT misst: dass die frisch erreichte 18 nach dem
  // `auth_ok` dasteht. Nur die Reihenfolge, die das früher allein trug, wird
  // heute von der Rück-Sperre selbst mitgetragen — die volle Einordnung samt der
  // Lücke, die dadurch ungemessen bleibt, steht im Datei-Kopf.
  await wireToTestServer(page);
  const deviceId = await createAccount(page);

  await page.goto('/');
  await waitForApp(page);
  await expect
    .poll(async () => (await fetch(`${HTTP_BASE}/whoami/${encodeURIComponent(deviceId)}`)).status, { timeout: 15_000 })
    .toBe(200);

  // Zwischenstand: ein betreutes Kind auf FSK 6. Ohne eine bestätigte Stufe liefe
  // `relockAfterGuardianLoss` gleich am Anfang ins Leere („schon stumm") und der
  // Test prüfte nichts.
  await stopServer();
  await startServer({ [deviceId]: 6 });
  await page.goto('/');
  await waitForApp(page);
  await expect.poll(() => localFsk(page), { timeout: 15_000 }).toBe(6);

  await stopServer();
  const guardianId = 'a1b2c3d4e5f60718293a4b5c';
  setServerGuardian(deviceId, guardianId);
  await page.evaluate(async (gid) => {
    const { loadFsk, saveFsk } = await import('/src/app/auth/fsk.ts');
    const cur = loadFsk()!;
    // So sieht der Stand eines Kindes aus, dessen Verwalter die Stufe gesetzt hat.
    // Mit `method: 'eudi'` griffe die Ausnahme in `relockAfterGuardianLoss` und der
    // Rücksetzer bliebe aus — dann wäre der Test wieder zahnlos.
    saveFsk({ ...cur, method: 'parent' });
    const id = JSON.parse(localStorage.getItem('aregoland_identity')!);
    id.is_child = true;
    id.guardians = [gid];
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
  }, guardianId);

  await startServer({ [deviceId]: 18 });
  await page.goto('/');
  await waitForApp(page);
  await expect.poll(() => localFsk(page), { timeout: 15_000 }).toBe(18);
  // Nicht nur kurz aufblitzen: der Rücksetzer läuft im selben Paket.
  // feste-wartezeit-ok: belegt, dass der Rücksetzer die Stufe NICHT doch noch holt
  await page.waitForTimeout(2_000);
  expect(await localFsk(page)).toBe(18);

  // UND SIE GREIFT AUF DEM SCHIRM, nicht nur im Speicher. Ohne diese Prüfung wäre
  // der Test auch mit einer App grün, die die Zahl brav ablegt und die Oberfläche
  // bis zum nächsten Start auf der alten Stufe stehen lässt — das Problem wäre
  // dann nur von „zweiter Start" auf „irgendwann später" verschoben.
  //
  // Beim `goto` oben stand der lokale Spiegel noch auf 6, die Startseite rendert
  // also OHNE die Entdecken-Kachel (18); sichtbar wird sie erst, wenn die
  // übernommene Stufe wirkt. Hier wird seither NICHT neu geladen — was jetzt
  // steht, steht im selben Start.
  //
  // 1354ao: Die Geld-Zeile ist RAUS. `tile:money` ist von 18 auf 0 gewandert, die
  // Kachel steht damit schon vor der Freischaltung auf dem Schirm — die Zeile war
  // ab da trivial wahr. Gemessen an dem Mutanten, der diesen Fall überhaupt rot
  // macht (beide Drähte unten gekappt, 5 Läufe): rot wurde 5 von 5 die
  // Entdecken-Zeile, die Geld-Zeile in keinem einzigen Lauf. Sie hätte nur noch
  // wie ein zweiter Beleg ausgesehen.
  //
  // Und der Draht, der es trägt, ist ein ANDERER als hier stand. Bis 1354ao stand
  // hier: „Gegenprobe: `fskTick`-Listener gekappt → genau diese beiden Zeilen
  // rot." Das hält nicht mehr, gemessen je 5 Läufe:
  //
  //   nur `fskTick` gekappt                → 0 von 5 rot
  //   `fskTick` UND `spacesHidden` gekappt → 5 von 5 rot (an der Entdecken-Zeile)
  //
  // Beide Effekte im `DashboardScreen` hören auf `aregoland-fsk-updated`, und
  // `spacesHidden` (`isSpacesTileHidden()`) ändert sich in genau diesem Fall mit
  // — das Konto verliert im selben `auth_ok` seinen Verwalter. Sein `useState`
  // ist eine eigene Abhängigkeit derselben `useMemo`, die Kachel-Liste rechnet
  // also auch ohne `fskTick` neu. Wer den Zähler ausbaut, weil „der Test hält ja",
  // nimmt den Draht weg, der die Kachel-Liste in ALLEN anderen Fällen nachzieht;
  // dass er hier nicht rot wird, ist eine Eigenheit dieses Falls und kein Urteil
  // über ihn. Der App.tsx-Listener auszuhängen reicht ohnehin nicht — das war der
  // erste, zu schwache Versuch.
  //
  // Welche Stufe welche Kachel zeigt, prüft `fsk-tiles.spec.ts`; hier zählt nur,
  // dass die frisch übernommene Stufe die Oberfläche wirklich aufschließt.
  await expect(page.getByTestId('dashboard-tile-discover')).toBeVisible();
});

test('Ohne Eintrag bleibt das Konto auf 0', async ({ page }) => {
  await wireToTestServer(page);
  const deviceId = await createAccount(page);

  await page.goto('/');
  await waitForApp(page);
  await expect
    .poll(async () => (await fetch(`${HTTP_BASE}/whoami/${encodeURIComponent(deviceId)}`)).status, { timeout: 15_000 })
    .toBe(200);

  // Neustart wie oben, nur ohne Freischaltung — die Stufe darf sich nicht bewegen.
  await stopServer();
  await startServer();

  await page.goto('/');
  await waitForApp(page);
  // feste-wartezeit-ok: belegt, dass sich die Stufe OHNE Eintrag nicht bewegt
  await page.waitForTimeout(3_000);
  expect(await localFsk(page)).toBe(0);
});
