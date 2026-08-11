import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * SignalingMux — eine WS multiplext mehrere Rooms (Aufgabe 740, Baustein 2/5).
 *
 * Harness wie tests/p2p-renegotiate.spec.ts: echte Browser-Kontexte, echter
 * Signaling-Server-Subprozess (aus dem aktuellen server.js-Code → testet die
 * 740-Multiplex-Server-Seite mit), WS-Shim lenkt `/ws-signal` auf den Testserver.
 *
 * Prüft: mehrere Rooms auf EINER Leitung joinen, Signale demuxen korrekt nach
 * `room`, leaveRoom meldet der Gegenseite peer_left, Reconnect re-joint ALLE
 * Rooms, und ein Legacy-Sender (ein Socket pro Room, offer OHNE room-Feld) wird
 * beim Mux-Empfänger korrekt zugeordnet (Server-Injektion, Übergangsphase).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768 — siehe Begruendung in call-2ctx-e2e.spec.ts.
const PORT = String(18000 + (process.pid % 3000));
const DB = `/tmp/aregoland-signaling-mux-${process.pid}.db`;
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

/** Ein Browser-Kontext mit einem SignalingMux; sammelt pro Room alle Events. */
async function createMux(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  // Card 0.31: eigener Kontext = eigener Speicher, und der ist leer — ohne
  // gemerkte Sprach-Wahl käme beim Start die Sprachwahl statt der App.
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    (window as any).__wsCount = 0; // 740: gegen 6-7 signaling open zählen
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) { url = `${wsBase}/ws-signal`; (window as any).__wsCount++; }
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/mux-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/mux-blank');
  await page.evaluate(async () => {
    const { SignalingMux } = await import('/src/app/lib/signaling-mux.ts');
    const w = window as any;
    w.__mux = new SignalingMux();
    w.__ev = {}; // roomId → { joined:[], peerJoined:[], peerLeft:[], signal:[], lineOpen:0, rejected:[] }
    w.__join = (roomId: string) => {
      const rec = (w.__ev[roomId] ??= { joined: [], peerJoined: [], peerLeft: [], signal: [], lineOpen: 0, rejected: [] });
      w.__mux.joinRoom(roomId, {
        onJoined: (p: number) => rec.joined.push(p),
        onPeerJoined: (p: number) => rec.peerJoined.push(p),
        onPeerLeft: (p: number) => rec.peerLeft.push(p),
        onSignal: (m: any) => rec.signal.push(m),
        onRejected: (r: string) => rec.rejected.push(r),
        onLineOpen: () => { rec.lineOpen++; },
      });
    };
  });
  return { ctx, page };
}

function join(page: Page, roomId: string) {
  return page.evaluate((r) => (window as any).__join(r), roomId);
}
function sendTo(page: Page, roomId: string, frame: any) {
  return page.evaluate(({ r, f }) => (window as any).__mux.sendToRoom(r, f), { r: roomId, f: frame });
}
function leave(page: Page, roomId: string) {
  return page.evaluate((r) => (window as any).__mux.leaveRoom(r), roomId);
}
async function ev(page: Page, roomId: string): Promise<any> {
  return page.evaluate((r) => (window as any).__ev[r] ?? null, roomId);
}
async function waitEv(page: Page, roomId: string, pred: (rec: any) => boolean, ms = 4000): Promise<any> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const rec = await ev(page, roomId);
    if (rec && pred(rec)) return rec;
    await sleep(60);
  }
  return null;
}

test.describe('SignalingMux — mehrere Rooms auf einer WebSocket (740)', () => {
  test('joinen, demuxen, leaveRoom, Reconnect re-joint alle Rooms', async ({ browser }) => {
    test.setTimeout(90_000);
    const RA = 'muxspec-a:ra';
    const RB = 'muxspec-b:rb';

    const a = await createMux(browser);
    const b = await createMux(browser);

    // A joint RA+RB auf EINER Leitung, B joint nur RA.
    await join(a.page, RA);
    await join(a.page, RB);
    await join(b.page, RA);

    // Beide sehen sich in RA; A's RB bleibt allein.
    const aRA = await waitEv(a.page, RA, (r) => r.peerJoined.length > 0);
    expect(aRA?.peerJoined.at(-1)).toBe(2); // RA peers=2
    const bRA = await waitEv(b.page, RA, (r) => r.joined.length > 0);
    expect(bRA?.joined.at(-1)).toBe(2);

    // Nur EINE WS pro Kontext, obwohl A zwei Rooms hält.
    const aSockets = await a.page.evaluate(() => (window as any).__mux.getRoomIds().length);
    expect(aSockets).toBe(2);
    expect(await a.page.evaluate(() => (window as any).__mux.isLineOpen())).toBe(true);

    // Demux: B→RA erreicht A's RA, NICHT A's RB.
    await sendTo(b.page, RA, { type: 'offer', sdp: 'from-b-ra' });
    const aGot = await waitEv(a.page, RA, (r) => r.signal.some((m: any) => m.sdp === 'from-b-ra'));
    expect(aGot).not.toBeNull();
    const aRBrec = await ev(a.page, RB);
    expect(aRBrec.signal.length).toBe(0); // RB unberührt

    // leaveRoom: B verlässt RA → A sieht peer_left (peers=1).
    await leave(b.page, RA);
    const aLeft = await waitEv(a.page, RA, (r) => r.peerLeft.length > 0);
    expect(aLeft?.peerLeft.at(-1)).toBe(1);
    // B hält keinen Room mehr → Leitung geschlossen.
    expect(await b.page.evaluate(() => (window as any).__mux.isLineOpen())).toBe(false);

    // Reconnect: A's Leitung hart killen → beide Rooms werden neu gejoint.
    const openBefore = (await ev(a.page, RA)).lineOpen;
    await a.page.evaluate(() => { (window as any).__mux.ws.close(); });
    const aReopened = await waitEv(a.page, RA, (r) => r.lineOpen > openBefore, 8000);
    expect(aReopened).not.toBeNull(); // onLineOpen erneut → Rooms re-gejoint
    expect(await a.page.evaluate(() => (window as any).__mux.isLineOpen())).toBe(true);

    // Nach dem Reconnect fließen Signale wieder: C joint RB, A sendet, C empfängt.
    const c = await createMux(browser);
    await join(c.page, RB);
    await waitEv(a.page, RB, (r) => r.peerJoined.length > 0);
    await sendTo(a.page, RB, { type: 'offer', sdp: 'a-rb-after-reco' });
    const cGot = await waitEv(c.page, RB, (r) => r.signal.some((m: any) => m.sdp === 'a-rb-after-reco'));
    expect(cGot).not.toBeNull();

    await a.ctx.close(); await b.ctx.close(); await c.ctx.close();
  });

  test('Legacy-Sender (ein Socket, offer ohne room) wird beim Mux-Empfänger zugeordnet', async ({ browser }) => {
    test.setTimeout(90_000);
    const RL = 'muxspec-legacy:rl';
    const ROTHER = 'muxspec-other:ro';

    // Mux-Empfänger hält ZWEI Rooms — der Ein-Room-Fallback darf nicht greifen,
    // die Zuordnung MUSS über das server-injizierte room-Feld laufen.
    const mux = await createMux(browser);
    await join(mux.page, RL);
    await join(mux.page, ROTHER);

    // Legacy-Sender: roher WebSocket, join OHNE mux, Frames OHNE room-Feld.
    const legacy = await browser.newContext({ ignoreHTTPSErrors: true });
    await legacy.addInitScript(() => localStorage.setItem('aregoland_language', 'de')); // Card 0.31
    await legacy.addInitScript((wsBase) => {
      const Orig = window.WebSocket;
      // @ts-expect-error — Shim
      window.WebSocket = class extends Orig {
        constructor(url: string | URL, protocols?: string | string[]) {
          if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
          super(url, protocols);
        }
      };
    }, WS_BASE);
    const legPage = await legacy.newPage();
    await legPage.route('**/leg-blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
    await legPage.goto('/leg-blank');
    await legPage.evaluate(({ url, room }) => {
      const w = window as any;
      const ws = new WebSocket(url);
      w.__ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'join', roomId: room })); // KEIN mux, KEIN selfId
    }, { url: `${WS_BASE}/ws-signal`, room: RL });

    // Warten bis beide im Room sind.
    await waitEv(mux.page, RL, (r) => r.peerJoined.length > 0);

    // Legacy sendet ein offer OHNE room-Feld.
    await legPage.evaluate(() => (window as any).__ws.send(JSON.stringify({ type: 'offer', sdp: 'legacy-no-room' })));

    // Der Mux-Empfänger ordnet es RL zu (Server hat room injiziert), NICHT ROTHER.
    const got = await waitEv(mux.page, RL, (r) => r.signal.some((m: any) => m.sdp === 'legacy-no-room'));
    expect(got).not.toBeNull();
    const other = await ev(mux.page, ROTHER);
    expect(other.signal.length).toBe(0);
    // Und das injizierte room-Feld ist RL.
    const sig = got.signal.find((m: any) => m.sdp === 'legacy-no-room');
    expect(sig.room).toBe(RL);

    await mux.ctx.close(); await legacy.close();
  });

  test('join während pendantem Reconnect erzeugt KEINEN Doppel-Socket', async ({ browser }) => {
    test.setTimeout(90_000);
    const RA = 'muxspec-dbl-a:ra';
    const RB = 'muxspec-dbl-b:rb';
    const a = await createMux(browser);

    // boot() instrumentieren, um Doppelaufbauten sichtbar zu machen.
    await a.page.evaluate(() => {
      const w = window as any; const m = w.__mux;
      const orig = m.boot.bind(m);
      w.__boots = 0;
      m.boot = () => { w.__boots++; return orig(); };
    });
    await join(a.page, RA);
    await waitEv(a.page, RA, (r) => r.joined.length > 0);

    // Leitung hart droppen → onclose armiert einen Backoff-Reconnect (~0.5-1 s).
    // SOFORT joinRoom(RB) rufen (bevor der Timer feuert): der join-getriggerte
    // boot muss den pendanten Timer canceln — sonst zwei parallele Sockets.
    await a.page.evaluate(() => { const w = window as any; w.__boots = 0; w.__mux.ws.close(); });
    await sleep(90); // onclose läuft, Backoff-Timer steht
    await join(a.page, RB);
    await sleep(1600); // ein nicht-gecancelter Backoff-Timer wäre längst gefeuert

    const boots = await a.page.evaluate(() => (window as any).__boots);
    expect(boots).toBe(1); // genau EIN boot (join-getriggert), NICHT zusätzlich der Timer
    expect(await a.page.evaluate(() => (window as any).__mux.isLineOpen())).toBe(true);
    // Beide Rooms sind auf der EINEN Leitung: eine Gegenseite in RB findet uns.
    const partner = await createMux(browser);
    await join(partner.page, RB);
    await sleep(400);
    await sendTo(partner.page, RB, { type: 'offer', sdp: 'dbl-check' });
    const got = await waitEv(a.page, RB, (r) => r.signal.some((m: any) => m.sdp === 'dbl-check'));
    expect(got).not.toBeNull();

    await a.ctx.close(); await partner.ctx.close();
  });

  test('Gegenprobe 739: mehrere Rooms → EIN Socket; App-Auftauen → EIN Reconnect (nicht N)', async ({ browser }) => {
    test.setTimeout(90_000);
    // Der Ausgangs-Befund (Support #75): beim App-Aufwachen jointen 6-7 WebSockets
    // gleichzeitig neu ("signaling open" ×6-7). Mit dem Mux ist es genau EINE.
    const a = await createMux(browser);
    for (const r of ['g739-a:1', 'g739-b:2', 'g739-c:3', 'g739-d:4', 'g739-e:5']) await join(a.page, r);
    await sleep(600);
    expect(await a.page.evaluate(() => (window as any).__mux.isLineOpen())).toBe(true);
    // FÜNF Rooms, aber nur EIN geöffneter WebSocket.
    expect(await a.page.evaluate(() => (window as any).__wsCount)).toBe(1);
    expect(await a.page.evaluate(() => (window as any).__mux.getRoomIds().length)).toBe(5);

    // App-Auftauen simulieren: die eine Leitung als Zombie killen → EIN Reconnect,
    // der ALLE fünf Rooms in einer Join-Welle auf demselben neuen Socket re-joint.
    await a.page.evaluate(() => (window as any).__mux.killAndReconnect());
    const reopened = await (async () => {
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        if (await a.page.evaluate(() => (window as any).__mux.isLineOpen() && (window as any).__wsCount === 2)) return true;
        await sleep(80);
      }
      return false;
    })();
    expect(reopened).toBe(true);
    // Genau EIN zusätzlicher Socket (nicht fünf) — der 739-Sturm ist strukturell weg.
    expect(await a.page.evaluate(() => (window as any).__wsCount)).toBe(2);
    expect(await a.page.evaluate(() => (window as any).__mux.getRoomIds().length)).toBe(5);

    await a.ctx.close();
  });

  test('killAndReconnect (Zombie-Erkennung) baut die Leitung neu auf und re-joint alle Rooms', async ({ browser }) => {
    test.setTimeout(90_000);
    const RA = 'muxspec-zomb-a:ra';
    const RB = 'muxspec-zomb-b:rb';
    const a = await createMux(browser);
    const partner = await createMux(browser);
    await join(a.page, RA);
    await join(a.page, RB);
    await join(partner.page, RB);
    await waitEv(a.page, RB, (r) => r.peerJoined.length > 0);

    const openBefore = (await ev(a.page, RA)).lineOpen;
    // Den internen Zombie-Pfad direkt auslösen (der Pong-Timeout-Watchdog ruft
    // dieselbe Methode; hier ohne 10-s-Wartezeit getestet).
    await a.page.evaluate(() => (window as any).__mux.killAndReconnect());
    const reopened = await waitEv(a.page, RA, (r) => r.lineOpen > openBefore, 8000);
    expect(reopened).not.toBeNull();
    expect(await a.page.evaluate(() => (window as any).__mux.isLineOpen())).toBe(true);

    // Nach dem Zombie-Reconnect fließen Signale in BEIDEN Rooms wieder.
    await sleep(400);
    await sendTo(partner.page, RB, { type: 'offer', sdp: 'after-zombie' });
    const got = await waitEv(a.page, RB, (r) => r.signal.some((m: any) => m.sdp === 'after-zombie'));
    expect(got).not.toBeNull();

    await a.ctx.close(); await partner.ctx.close();
  });
});
