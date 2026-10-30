import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * DeviceSyncMesh über die gemeinsame Leitung (Aufgabe 740, Baustein 4/5).
 *
 * Harness wie tests/signaling-mux.spec.ts: zwei echte Browser-Kontexte (= zwei
 * eigene Geräte), echter Signaling-Server-Subprozess, WS-Shim auf den Testserver.
 * Verifiziert, dass zwei DeviceSyncMesh-Instanzen sich über den SignalingMux
 * finden (Paar-Room join → peer_joined → WebRTC-Aufbau) und einen (Platzhalter-)
 * Frame direkt austauschen — der Kern des 740-Umbaus (device-sync-mesh nutzt keine
 * eigene WS pro Peer mehr, sondern dieselbe Mux-Leitung wie der Chat).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768 — siehe Begruendung in call-2ctx-e2e.spec.ts.
const PORT = String(21000 + (process.pid % 3000));
const DB = `/tmp/aregoland-dsmesh-${process.pid}.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

let server: ChildProcess;

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const errOut: string[] = [];
  server.stderr?.on('data', (b) => errOut.push(String(b)));
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}\n${errOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Anhaltbarer TURN-Abruf (1667) — der Griff, mit dem Runde 2 unten ihre
 * Reihenfolge herstellt statt sie zu erhoffen. Begründung an der Route in
 * `createDevice`; wie er benutzt wird, steht bei Runde 2.
 */
let turnHalt: { melde: () => void; gehalten: Promise<void>; freigeben: () => void } | null = null;

/**
 * Den nächsten TURN-Abruf anhalten. Das zurückgegebene Versprechen geht auf,
 * sobald der Abruf WIRKLICH eingetroffen ist — ab da steht der WebRTC-Aufbau der
 * Gegenseite nachweislich in seinen `await`s.
 */
function turnAnhalten(): Promise<void> {
  let melde!: () => void;
  let freigeben!: () => void;
  const angefragt = new Promise<void>((r) => { melde = r; });
  const gehalten = new Promise<void>((r) => { freigeben = r; });
  turnHalt = { melde, gehalten, freigeben };
  return angefragt;
}

function turnFreigeben(): void {
  const halt = turnHalt;
  turnHalt = null;
  halt?.freigeben();
}

/** Der eine Link einer Mesh-Instanz, als Ausdruck für `waitFor`/`evaluate`. */
const LINK = "[...(window).__mesh.links.values()][0]";

/**
 * Spiegelt `HANDSHAKE_STALL_MS` aus `device-sync-mesh.ts` (1667) — die Frist, nach
 * der ein hängender Aufbau durchfällt. Sie ist die ZWEITE Linie unter dem
 * Generations-Riegel: fällt der weg, heilt der Wiederaufbau immer noch, nur eben
 * erst nach dieser Frist. Ein Lauf, der nur „irgendwann" misst, sähe einen
 * Rückfall darum grün (gemessen: 1 von 3 Läufen gegen den Mutanten). Runde 2
 * misst darum auch, dass es ZÜGIG geht — gesund ist es rund eine Sekunde
 * (gemessen: 1022 ms und 866 ms), also ein Zwanzigstel dieser Frist.
 */
const HAENGER_FRIST_MS = 20_000;

/**
 * Der EUDI-Anker dieses Laufs. Beide Geräte hängen darunter — seit 1378 verlangt
 * der Server das: ein `dsrtc:`-Raum trägt einen Hash-Namen, den er nicht auflesen
 * kann, also prüft er statt der Namens-Mitgliedschaft die Zugehörigkeit zum
 * KONTO. Vorher kam dieser Lauf mit frei erfundenen Kennungen und ganz ohne
 * Konto durch — eine Verfassung, die es in der App nicht gibt.
 */
const EUDI = `eudi-dsmesh-${process.pid}`;

/** Ein Gerät unter den Konto-Anker hängen (der Server verlangt dafür dessen Unterschrift). */
async function linkDevice(page: Page): Promise<string> {
  const ident = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')!));
  const priv = await globalThis.crypto.subtle.importKey(
    'jwk', ident.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
  );
  const timestamp = new Date().toISOString();
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, priv,
    new TextEncoder().encode(ident.deviceId + 'identity_link' + EUDI + timestamp),
  );
  const r = await fetch(`http://127.0.0.1:${PORT}/identity/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI,
      device_id: ident.deviceId,
      public_key_jwk: ident.publicKeyJwk,
      signature: Buffer.from(sig).toString('base64'),
      timestamp,
    }),
  });
  if (!r.ok) throw new Error(`/identity/link fehlgeschlagen: ${r.status}`);
  return ident.deviceId as string;
}

/** Ein Browser-Kontext = ein eigenes Gerät, noch OHNE Mesh (Identität zuerst). */
async function createDevice(browser: Browser): Promise<{ ctx: BrowserContext; page: Page; deviceId: string }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  // Card 0.31: eigener Kontext = eigener Speicher, und der ist leer — ohne
  // gemerkte Sprach-Wahl käme beim Start die Sprachwahl statt der App.
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  // STUN-only (Loopback verbindet über Host-Kandidaten), kein TURN.
  //
  // Die Antwort ist ANHALTBAR (1667), und das ist kein Kunstgriff, sondern der
  // einzige Griff, der in diesem Lauf nicht würfelt: `buildIceServers()` fragt
  // diese Adresse vor JEDEM WebRTC-Aufbau, und die 404 ist ein SCHNELLER
  // Fehlschlag — den merkt sich p2p-manager bewusst nicht, jeder Aufbau fragt also
  // wirklich neu. Genau in diesem Abruf steht `startWebRTC` in seinen `await`s,
  // und genau dort lag der Befund aus 1667. Auf Loopback ist das Fenster ein bis
  // zwei Millisekunden breit; auf einem Mobilfunk-Gerät sind es hunderte.
  //
  // Es wird darum nicht breiter GESCHÄTZT, sondern aufgehalten: der Lauf erfährt,
  // wann der Abruf eingetroffen ist, und lässt ihn erst weiter, wenn er drumherum
  // hergestellt hat, was er messen will. Ein `waitAtMost` von 5 s in p2p-manager
  // ist die harte Obergrenze — so lange hält hier nie jemand.
  await page.route('**/turn-credentials', async (r) => {
    const halt = turnHalt;
    if (halt) { halt.melde(); await halt.gehalten; }
    await r.fulfill({ status: 404, body: '' });
  });
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/dsmesh-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/dsmesh-blank');
  // 2961e: den TURN-Abruf (Route oben) macht der Client nur mit Sitzung. Der
  // Mux legt den Token nicht ab; ohne ihn käme der Abruf nie, und Runde 2
  // wartete vergeblich auf ihn. Der Server dahinter ist ohnehin die Route.
  await page.evaluate(async () => (await import('/src/app/auth/session-token.ts')).setSessionToken('e2e-session'));
  // Echte Identität mit echtem Schlüssel: der Mux unterschreibt seit 1378 jeden
  // `join`, und der Paar-Raum kommt ohne diese Unterschrift nicht zustande.
  const deviceId = await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity('dsmesh')).deviceId as string;
  });
  return { ctx, page, deviceId };
}

/** Das Mesh aufsetzen — erst NACH Identität und Konto-Verknüpfung. */
async function startMesh(page: Page, ownId: string, peerId: string): Promise<void> {
  await page.evaluate(async ({ ownId, peerId }) => {
    const { DeviceSyncMesh } = await import('/src/app/lib/device-sync-mesh.ts');
    const w = window as any;
    w.__frames = []; // { raw, from }
    w.__reachable = [];
    w.__presence = 0;
    w.__mesh = new DeviceSyncMesh({
      onFrame: (raw: string, from: string) => w.__frames.push({ raw, from }),
      onPeerReachable: (pid: string) => w.__reachable.push(pid),
      onPresenceChange: () => { w.__presence++; },
    });
    w.__mesh.start('smoke-channel-740', ownId);
    await w.__mesh.setPeers([peerId]);
  }, { ownId, peerId });
}

async function waitFor(page: Page, expr: string, ms = 15_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate((e) => !!(new Function('return ' + e))(), expr)) return true;
    await sleep(150);
  }
  return false;
}

test.describe('DeviceSyncMesh über die gemeinsame Leitung (740)', () => {
  test('zwei Geräte finden sich über den Mux und tauschen einen Frame direkt', async ({ browser }) => {
    test.setTimeout(150_000);
    // Deterministische Initiator-Wahl: kleinere deviceId offeriert.
    //
    // Die Kennungen sind seit 1378 ECHT (Fingerabdrücke echter Schlüssel) statt
    // erfunden — nur so kommt der Paar-Raum überhaupt zustande. Damit ist aber
    // eine Zusage weggefallen, die die alten Namen nebenbei mitbrachten: mit
    // `AC-DEV-AAAA` < `AC-DEV-BBBB` war IMMER der erste Kontext der Initiator.
    // Echte Fingerabdrücke sind zufällig, also war es danach ein Münzwurf —
    // und der Reconnect-Teil unten hängt daran. Darum wird die Rolle hier
    // ausdrücklich zugeteilt statt dem Zufall überlassen: `A` ist die kleinere
    // Kennung und damit der Initiator.
    //
    // BEIDE RICHTUNGEN werden unten gemessen, seit 1667 — vorher nur die eine,
    // in der der Reconnector selbst der Initiator ist.
    let A = await createDevice(browser);
    let B = await createDevice(browser);
    if (A.deviceId > B.deviceId) { const tausch = A; A = B; B = tausch; }
    // Beide unter denselben Konto-Anker: der Server lässt in einen `dsrtc:`-Raum
    // nur Geräte DESSELBEN Kontos (1378 — bei einem Hash-Namen kann er die
    // Mitgliedschaft nicht aus dem Namen lesen).
    await linkDevice(A.page);
    await linkDevice(B.page);
    await startMesh(A.page, A.deviceId, B.deviceId);
    await startMesh(B.page, B.deviceId, A.deviceId);

    // Beide bauen über den Paar-Room (Mux) eine direkte WebRTC-Leitung auf →
    // onPeerReachable feuert, sobald der DataChannel offen ist. Dass das Signaling
    // (offer/answer/ice) ankam UND der Kanal öffnete, beweist implizit, dass es
    // über die gemeinsame Mux-Leitung lief (device-sync-mesh hat keine eigene WS
    // mehr — der Paar-Room läuft über getSignalingMux()).
    expect(await waitFor(A.page, '(window).__reachable.length > 0')).toBe(true);
    expect(await waitFor(B.page, '(window).__reachable.length > 0')).toBe(true);

    // A schickt einen (Platzhalter-)Frame → B empfängt ihn direkt über den Kanal.
    await A.page.evaluate(() => (window as any).__mesh.broadcast('ping-from-A-740'));
    expect(await waitFor(B.page, "(window).__frames.some(f => f.raw === 'ping-from-A-740')")).toBe(true);
    const got = await B.page.evaluate(() => (window as any).__frames.find((f: any) => f.raw === 'ping-from-A-740'));
    expect(got.from).toBe(A.deviceId);

    // Gegenrichtung: B → A (gezielt via sendTo).
    await B.page.evaluate((id) => (window as any).__mesh.sendTo(id, 'pong-from-B-740'), A.deviceId);
    expect(await waitFor(A.page, "(window).__frames.some(f => f.raw === 'pong-from-B-740')")).toBe(true);

    // 3996k: a frame over CHUNK_SIZE goes in pieces (cut by the core) and is
    // put back together on the other side (held by the core per pair room).
    await A.page.evaluate(() => (window as any).__mesh.broadcast('big-3996k:' + 'Jörg-Ünal-0123456789'.repeat(7_500)));
    expect(await waitFor(B.page, "(window).__frames.some(f => f.raw.startsWith('big-3996k:'))")).toBe(true);
    const big = await B.page.evaluate(() => {
      const f = (window as any).__frames.find((x: any) => x.raw.startsWith('big-3996k:'));
      return { len: f.raw.length, whole: f.raw === 'big-3996k:' + 'Jörg-Ünal-0123456789'.repeat(7_500), pieces: (window as any).__frames.filter((x: any) => x.raw.includes('"__dsc"')).length };
    });
    expect(big).toEqual({ len: 10 + 20 * 7_500, whole: true, pieces: 0 });

    /**
     * Reconnect-Selbstheilung: `weg` verliert die gemeinsame Leitung hart → der Mux
     * baut sie neu auf, re-joint den Paar-Room, das folgende joined/peer_joined
     * stößt den WebRTC-Aufbau erneut an (onLineDown riss den Kanal ab). Danach
     * müssen wieder Frames fließen. Deckt den Blast-Radius-Selbstheil-Pfad ab
     * (740, Concern A).
     *
     * Geprüft wird mit einem Frame der GEGENSEITE, und das ist der Kern: nur er
     * beweist, dass auch SIE ihren Kanal neu aufgebaut hat. Ein Kanal, dessen
     * Gegenstelle weg ist, meldet sich beim Absender nicht — `readyState` steht
     * weiter auf `open`, jedes `send()` verschwindet lautlos (1667).
     */
    const erreichbarkeit = (d: typeof A) =>
      d.page.evaluate(() => (window as any).__reachable.length as number);

    const erwarteHeilung = async (
      weg: typeof A, gegen: typeof A, marke: string, vorherWeg: number, vorherGegen: number,
    ): Promise<void> => {
      // Der Rückkehrer sieht seinen Peer wieder — der Beitritt hat geheilt.
      expect(await waitFor(weg.page, `(window).__reachable.length > ${vorherWeg}`, 20_000)).toBe(true);
      // UND die Gegenseite hat wieder einen Weg zu ihm. Die zweite Zusicherung ist
      // nicht die erste noch einmal: der Rückkehrer meldet sich auch dann
      // erreichbar, wenn er nur auf den Notweg gefallen ist — das sagt über die
      // Gegenseite nichts. Im Betrieb ist GENAU dieser Übergang der Auslöser, der
      // drüben die Outbox nachreicht; bleibt er aus, wartet ein Gerät auf einen
      // Abgleich, der nie kommt (1667).
      expect(await waitFor(gegen.page, `(window).__reachable.length > ${vorherGegen}`, 20_000)).toBe(true);
      await gegen.page.evaluate((m) => (window as any).__mesh.broadcast(m), marke);
      expect(await waitFor(weg.page, `(window).__frames.some(f => f.raw === '${marke}')`, 15_000)).toBe(true);
    };

    // Runde 1: der Reconnector ist der INITIATOR. Er offeriert nach dem Rejoin von
    // sich aus neu, die Gegenseite antwortet auf sein Offer — diese Richtung trug
    // schon immer.
    {
      const vorherWeg = await erreichbarkeit(A);
      const vorherGegen = await erreichbarkeit(B);
      await A.page.evaluate(() => { (window as any).__mesh.mux.ws.close(); });
      await erwarteHeilung(A, B, 'after-reconnect-740', vorherWeg, vorherGegen);
    }

    // Runde 2 (1667): der Reconnector ist der NICHT-INITIATOR. Jetzt muss die
    // GEGENSEITE den Wiederaufbau anstoßen, und genau daran hing es.
    //
    // Der Abriss wird hier in seine zwei Hälften zerlegt, statt nur die Leitung zu
    // kappen. Im Betrieb macht `onLineDown` beides in einem Zug — WebRTC abreißen
    // und die Leitung ist ohnehin schon weg —, und die Gegenseite erfährt davon auf
    // ZWEI Wegen: direkt (ihr DataChannel geht zu) und über den Server
    // (`peer_left`). Welcher zuerst ankommt, entscheidet im Betrieb das Netz; der
    // direkte Weg ist dabei der kürzere. Hier wird die Reihenfolge gesetzt, damit
    // der Lauf misst statt zu würfeln: erst die WebRTC-Schicht, dann die Leitung.
    //
    // WARUM DIESE REIHENFOLGE DIE INTERESSANTE IST: sie schickt die Gegenseite
    // SOFORT in einen neuen Aufbau (Kanal zu → `attemptDirect` → `startWebRTC`),
    // und `peer_left` trifft sie mitten in dessen `await`s. Ein Abbau in diesem
    // Fenster fand bis 1667 nichts vor, was er hätte schließen können — der Anlauf
    // legte seine PeerConnection erst danach an, und sie blieb als Waise stehen:
    // ein Aufbau, der nie eine Antwort bekommt, steht für immer in `new`, `failed`
    // kommt nie, und jeder weitere Versuch ließ ihm mit „es läuft schon einer" den
    // Vortritt. Die zwei eigenen Geräte glichen sich nie wieder ab.
    //
    // JEDER SCHRITT WIRD BEWIESEN, keiner geschätzt. Ein fester Vorsprung in
    // Millisekunden reichte nicht: wie schnell ein Browser das Ende der
    // Gegenstelle bemerkt, sagt niemand zu — gegen den Mutanten ohne
    // Generations-Riegel kamen so 2 von 3 Läufen rot, der dritte sah grün aus,
    // weil er in Wahrheit die andere, heile Reihenfolge gemessen hatte. Ein Lauf,
    // der bei jedem dritten Mal etwas anderes misst als er behauptet, ist als
    // Rückfall-Schutz nichts wert (im Gate liefe er als „flaky" grün durch).
    {
      const vorherWeg = await erreichbarkeit(B);
      const vorherGegen = await erreichbarkeit(A);
      const begonnen = Date.now();

      // 1. Der TURN-Abruf wird angehalten — der nächste WebRTC-Aufbau bleibt darin
      //    stehen, bis dieser Lauf ihn weiterlässt.
      const angefragt = turnAnhalten();

      // 2. Die WebRTC-Schicht des Rückkehrers fällt. Die Gegenseite sieht ihren
      //    Kanal zugehen und läuft sofort in einen neuen Aufbau.
      await B.page.evaluate(() => { [...(window as any).__mesh.links.values()][0]?.pc?.close(); });

      // 3. Warten, bis ihr Aufbau WIRKLICH im Fenster steht (ihr TURN-Abruf ist da).
      const imFenster = await Promise.race([
        angefragt.then(() => true),
        sleep(15_000).then(() => false),
      ]);
      expect(imFenster, 'die Gegenseite ist in einen neuen Aufbau gelaufen').toBe(true);

      // 4. Erst jetzt die Leitung kappen — und warten, bis das `peer_left` bei der
      //    Gegenseite ANGEKOMMEN ist. Damit steht fest, dass der Abbau mitten in
      //    ihrem Aufbau passiert ist: genau der Fall aus 1667.
      await B.page.evaluate(() => { (window as any).__mesh.mux.ws.close(); });
      expect(await waitFor(A.page, `!${LINK}.peerPresent`, 15_000)).toBe(true);

      // 4b. Gegenprobe, dass das Fenster dabei wirklich offen GEBLIEBEN ist: der
      //     TURN-Abruf gibt in p2p-manager nach 5 s von sich aus auf. Wäre das
      //     passiert, stünde hier schon eine PeerConnection — der Lauf hätte dann
      //     lautlos etwas anderes gemessen als er behauptet, und zwar die heile
      //     Reihenfolge. `null` heißt: der Anlauf steht noch in seinen `await`s.
      expect(await A.page.evaluate(`${LINK}.pc === null`)).toBe(true);

      // 5. Freigeben — ab hier läuft alles wieder wie im Betrieb.
      turnFreigeben();

      await erwarteHeilung(B, A, 'after-reconnect-1667', vorherWeg, vorherGegen);
      // Und zwar ohne Umweg über die Hänger-Frist — siehe {@link HAENGER_FRIST_MS}.
      expect(Date.now() - begonnen).toBeLessThan(HAENGER_FRIST_MS);
    }

    await A.ctx.close(); await B.ctx.close();
  });

  /**
   * 1667, zweite Hälfte: ein Offer, das niemanden erreicht, darf den Link nicht
   * für immer besetzen.
   *
   * Der Initiator baut auf, sein Offer geht verloren, keine Antwort kommt. Seine
   * PeerConnection bleibt damit in `new` stehen — ICE fängt ohne Gegenstelle gar
   * nicht erst an zu prüfen, also eskaliert der Browser auch nie auf `failed`.
   * Ohne Frist hieße das in `attemptDirect` für immer „es läuft schon einer": kein
   * neuer Versuch, kein Hochzählen, nicht einmal der Notweg — und kein Wort
   * darüber (**S6**, **P14**). Der Abgleich zweier eigener Geräte bliebe stehen,
   * bis jemand die App neu startet.
   *
   * Verloren geht das Offer hier, indem der Mux des Initiators es genau EINMAL
   * verschluckt. Das ist kein Kunstgriff: `sendToRoom` meldet auch im Betrieb
   * Erfolg, sobald der Rahmen die Leitung verlassen hat — ob die Gegenseite im
   * Raum stand, weiß es nicht, und ein Rahmen in einen Raum, in dem niemand steht,
   * verwirft der Server still.
   */
  // 3510z: which of the founder's devices acts for a house hangs on who of the
  // own devices is THERE — `presentPeerIds()` and the `onPresenceChange` call.
  // A sibling that goes away must leave the list, and say so, or the next
  // device would never take the duties over.
  test('3510z: presence of the own sibling — there, then gone, each time told', async ({ browser }) => {
    test.setTimeout(90_000);
    const A = await createDevice(browser);
    const B = await createDevice(browser);
    await linkDevice(A.page);
    await linkDevice(B.page);
    await startMesh(A.page, A.deviceId, B.deviceId);
    await startMesh(B.page, B.deviceId, A.deviceId);
    expect(await waitFor(B.page, `(window).__mesh.presentPeerIds().includes(${JSON.stringify(A.deviceId)})`)).toBe(true);
    const seen = await B.page.evaluate(() => (window as any).__presence as number);
    expect(seen).toBeGreaterThan(0);
    await A.ctx.close();
    expect(await waitFor(B.page, '(window).__mesh.presentPeerIds().length === 0', 30_000)).toBe(true);
    expect(await B.page.evaluate(() => (window as any).__presence as number)).toBeGreaterThan(seen);
    await B.ctx.close();
  });

  test('ein Offer ohne Antwort blockiert den Link nicht für immer', async ({ browser }) => {
    test.setTimeout(150_000);
    let A = await createDevice(browser);
    let B = await createDevice(browser);
    if (A.deviceId > B.deviceId) { const tausch = A; A = B; B = tausch; } // A = Initiator
    await linkDevice(A.page);
    await linkDevice(B.page);
    await startMesh(A.page, A.deviceId, B.deviceId);
    await startMesh(B.page, B.deviceId, A.deviceId);
    expect(await waitFor(A.page, '(window).__reachable.length > 0')).toBe(true);
    expect(await waitFor(B.page, '(window).__reachable.length > 0')).toBe(true);

    // Das nächste Offer des Initiators verschwindet spurlos.
    await A.page.evaluate(() => {
      const w = window as any;
      const mux = w.__mesh.mux;
      const weiter = mux.sendToRoom.bind(mux);
      w.__geschluckt = 0;
      mux.sendToRoom = (room: string, frame: any) => {
        if (frame?.type === 'offer' && w.__geschluckt === 0) { w.__geschluckt = 1; return true; }
        return weiter(room, frame);
      };
    });

    // Die Gegenseite reißt ihre WebRTC-Schicht ab — ihre Leitung bleibt stehen, es
    // kommt also kein `peer_left`/`peer_joined`, das den Aufbau von außen neu
    // anstoßen würde. Der Initiator merkt es am zugehenden Kanal und offeriert neu.
    const reachVorher = await A.page.evaluate(() => (window as any).__reachable.length);
    await B.page.evaluate(() => { [...(window as any).__mesh.links.values()][0]?.pc?.close(); });
    expect(await waitFor(A.page, '(window).__geschluckt === 1', 20_000)).toBe(true);

    // Nach der Frist fällt der hängende Aufbau durch, der nächste Versuch geht
    // hinaus, und die Leitung steht wieder. Die Frist sind zwei 10-s-Takte, dazu
    // ein Takt für den Versuch danach — 60 s sind reichlich Luft.
    expect(await waitFor(A.page, `(window).__reachable.length > ${reachVorher}`, 60_000)).toBe(true);
    await A.page.evaluate(() => (window as any).__mesh.broadcast('nach-haenger-1667'));
    expect(await waitFor(B.page, "(window).__frames.some(f => f.raw === 'nach-haenger-1667')", 15_000)).toBe(true);

    await A.ctx.close(); await B.ctx.close();
  });
});
