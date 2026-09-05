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
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/dsmesh-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/dsmesh-blank');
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
    w.__mesh = new DeviceSyncMesh({
      onFrame: (raw: string, from: string) => w.__frames.push({ raw, from }),
      onPeerReachable: (pid: string) => w.__reachable.push(pid),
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
    test.setTimeout(90_000);
    // Deterministische Initiator-Wahl: kleinere deviceId offeriert.
    //
    // Die Kennungen sind seit 1378 ECHT (Fingerabdrücke echter Schlüssel) statt
    // erfunden — nur so kommt der Paar-Raum überhaupt zustande. Damit ist aber
    // eine Zusage weggefallen, die die alten Namen nebenbei mitbrachten: mit
    // `AC-DEV-AAAA` < `AC-DEV-BBBB` war IMMER der erste Kontext der Initiator.
    // Echte Fingerabdrücke sind zufällig, also war es danach ein Münzwurf —
    // und der Reconnect-Teil unten hängt daran. Darum wird die Rolle hier
    // ausdrücklich zugeteilt statt dem Zufall überlassen: `A` ist die kleinere
    // Kennung und damit der Initiator, wie vorher.
    //
    // WAS DAMIT NICHT GEMESSEN IST, und das gehört dazu (**S7**): die andere
    // Richtung — der Reconnect trifft den NICHT-Initiator. Gemessen (05.09.2026,
    // gegen `3a031315`, je ein Lauf pro Zeile): Reconnector = Initiator 9 von 9
    // grün; Reconnector = Nicht-Initiator 4 von 7 ROT. Das ist kein Rückfall aus
    // 1378 — der Beitritt gelingt in beiden Richtungen (`__reachable` wächst
    // auch im roten Lauf), es hakt danach am WebRTC-Wiederaufbau. Die alten
    // festen Namen konnten diese Richtung nie treffen, sie war also noch nie
    // abgedeckt. Eigenes Deckblatt, nicht hier heimlich mitrepariert (**P5**).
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

    // Reconnect-Selbstheilung: A's gemeinsame Leitung hart killen → der Mux baut
    // sie neu auf, re-joint den Paar-Room, das folgende joined/peer_joined stößt
    // den WebRTC-Aufbau erneut an (onLineDown riss den Kanal ab). Danach fließen
    // Frames wieder. Deckt den Blast-Radius-Selbstheil-Pfad ab (740, Concern A).
    const reachBefore = await A.page.evaluate(() => (window as any).__reachable.length);
    await A.page.evaluate(() => { (window as any).__mesh.mux.ws.close(); });
    expect(await waitFor(A.page, `(window).__reachable.length > ${reachBefore}`, 20_000)).toBe(true);
    await B.page.evaluate(() => (window as any).__mesh.broadcast('after-reconnect-740'));
    expect(await waitFor(A.page, "(window).__frames.some(f => f.raw === 'after-reconnect-740')", 15_000)).toBe(true);

    await A.ctx.close(); await B.ctx.close();
  });
});
