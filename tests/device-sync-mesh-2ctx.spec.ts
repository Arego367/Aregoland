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

/** Ein Browser-Kontext = ein eigenes Gerät mit einem DeviceSyncMesh. */
async function createDevice(browser: Browser, ownId: string, peerId: string): Promise<{ ctx: BrowserContext; page: Page }> {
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
  await page.route('**/dsmesh-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/dsmesh-blank');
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
  return { ctx, page };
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
    const A = await createDevice(browser, 'AC-DEV-AAAA', 'AC-DEV-BBBB');
    const B = await createDevice(browser, 'AC-DEV-BBBB', 'AC-DEV-AAAA');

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
    expect(got.from).toBe('AC-DEV-AAAA');

    // Gegenrichtung: B → A (gezielt via sendTo).
    await B.page.evaluate(() => (window as any).__mesh.sendTo('AC-DEV-AAAA', 'pong-from-B-740'));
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
