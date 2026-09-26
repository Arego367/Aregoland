/**
 * Ein als VOLL abgelehnter Paar-Raum kommt von selbst wieder hoch (Deckblatt 1902).
 *
 * **Der Befund.** Nach einem `join_rejected` blieb der Raum registriert, aber
 * nicht beigetreten, und niemand meldete ihn je neu an — gemessen 228 s, genau
 * ein `join`. 1847 hatte das für die AUSBLEIBENDE Antwort geheilt, nicht für
 * das AUSGESPROCHENE Nein.
 *
 * **Aufbau.** Echter Signaling-Server, echte Identitäten, der echte Mux. Solange
 * der Raum „voll" ist, beantwortet der WS-Shim Bens `join` selbst mit
 * `join_rejected`/`full`, statt ihn zum Server zu lassen. Einen echt vollen
 * Paar-Raum gibt es seit 1902d kaum noch: zwei Leitungen DESSELBEN Geräts —
 * der gemessene Fall aus 1902e — verdrängen einander jetzt
 * (`tests/paar-raum-platz.spec.ts`), und den Zombie der Gegenseite räumt der
 * Server erst nach bis zu 60 s. Die Stufen des Nachfassens sind für den Lauf
 * verkürzt; ihre echte Länge begründet `FULL_RETRY_DELAYS_MS`.
 *
 *  1. Der Platz wird frei → Bens Nachfassen trägt ihn in den Raum.
 *  2. Der Platz bleibt belegt → nach der letzten Stufe Schluss; der Zustand
 *     steht ehrlich (nicht beigetreten, Grund `full` lesbar). Ein Anlass von
 *     außen gibt genau EINEN weiteren `join`.
 *  3. Ein dauerhaftes Nein (`not_a_member`) wird nicht nachgefasst.
 *
 * Läuft als:  npx playwright test tests/join-voll-nachfassen.spec.ts
 */
import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-1902voll-${process.pid}.db`;
const STUFEN = [300, 600, 1_200];

let server: ChildProcess;
let WS_BASE = '';

test.beforeAll(async () => {
  const PORT = String(await smokePort(__filename));
  WS_BASE = `ws://127.0.0.1:${PORT}`;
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
type Geraet = { ctx: BrowserContext; page: Page; deviceId: string };

/** Gerät mit WS-Shim; zählt die hinausgehenden `join` je Raum. */
async function createGeraet(browser: Browser, name: string): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const w = window as any;
    w.__joins = {} as Record<string, number>;
    w.__voll = null as string | null;
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
      send(data: any) {
        try {
          const m = JSON.parse(String(data));
          if (m.type === 'join') {
            w.__joins[m.roomId] = (w.__joins[m.roomId] ?? 0) + 1;
            // Der Raum ist „voll": der Server hätte `full` gesagt.
            if (w.__voll === m.roomId) {
              const antwort = JSON.stringify({ type: 'join_rejected', room: m.roomId, reason: 'full' });
              setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: antwort })), 20);
              return;
            }
          }
        } catch { /* kein JSON */ }
        super.send(data);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/join-1902-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/join-1902-blank');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** Einen Mux unter `name` anlegen und `room` joinen; Ereignisse werden mitgeschrieben. */
function muxJoin(g: Geraet, name: string, room: string): Promise<void> {
  return g.page.evaluate(async ({ name, room, stufen }) => {
    const { SignalingMux } = await import('/src/app/lib/signaling-mux.ts');
    const w = window as any;
    w.__mux ??= {};
    w.__ev ??= {};
    const ev: string[] = (w.__ev[name] = []);
    const mux = new SignalingMux({ fullRetryDelaysMs: stufen });
    w.__mux[name] = mux;
    mux.joinRoom(room, {
      onJoined: () => ev.push('joined'),
      onRejected: (r: string) => ev.push(`rejected:${r}`),
      onSignal: () => {},
    });
  }, { name, room, stufen: STUFEN });
}

function zustand(g: Geraet, name: string, room: string) {
  return g.page.evaluate(({ name, room }) => {
    const w = window as any;
    const mux = w.__mux[name];
    return {
      joined: mux.isRoomJoined(room) as boolean,
      grund: mux.joinRejection(room) as string | undefined,
      joins: (w.__joins[room] ?? 0) as number,
      ev: [...w.__ev[name]] as string[],
    };
  }, { name, room });
}

async function roomOf(g: Geraet, x: string, y: string): Promise<string> {
  return g.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x, y });
}

/** Anna im Raum, Bens `join` wird mit `full` abgelehnt. */
async function vollerRaum(browser: Browser) {
  const anna = await createGeraet(browser, 'Anna');
  const ben = await createGeraet(browser, 'Ben');
  const room = await roomOf(anna, anna.deviceId, ben.deviceId);
  await muxJoin(anna, 'anna', room);
  await expect.poll(async () => (await zustand(anna, 'anna', room)).joined).toBe(true);
  await ben.page.evaluate((r) => { (window as any).__voll = r; }, room);
  await muxJoin(ben, 'ben', room);
  await expect.poll(async () => (await zustand(ben, 'ben', room)).ev).toContain('rejected:full');
  const z = await zustand(ben, 'ben', room);
  expect(z.joined, 'Ben: abgelehnt ist nicht beigetreten').toBe(false);
  expect(z.grund, 'Ben: der Grund ist lesbar').toBe('full');
  return { anna, ben, room };
}

test.describe('1902: Nachfassen nach voll', () => {
  test('ein frei werdender Platz trägt den abgelehnten Raum von selbst hinein', async ({ browser }) => {
    test.setTimeout(60_000);
    const { anna, ben, room } = await vollerRaum(browser);

    await ben.page.evaluate(() => { (window as any).__voll = null; });
    await expect.poll(async () => (await zustand(ben, 'ben', room)).joined,
      { timeout: 10_000 }).toBe(true);
    const z = await zustand(ben, 'ben', room);
    expect(z.grund, 'Ben: beigetreten, kein Grund mehr').toBeUndefined();
    expect(z.ev.at(-1)).toBe('joined');

    await anna.ctx.close(); await ben.ctx.close();
  });

  test('bleibt der Platz belegt, hört das Nachfassen auf und der Zustand steht ehrlich', async ({ browser }) => {
    test.setTimeout(60_000);
    const { anna, ben, room } = await vollerRaum(browser);

    // Ein erster `join` + eine je Stufe, dann nichts mehr.
    await expect.poll(async () => (await zustand(ben, 'ben', room)).joins,
      { timeout: 10_000 }).toBe(1 + STUFEN.length);
    await sleep(3 * STUFEN.at(-1)!);
    let z = await zustand(ben, 'ben', room);
    expect(z.joins, 'Ben: kein weiterer join nach der letzten Stufe').toBe(1 + STUFEN.length);
    expect(z.joined).toBe(false);
    expect(z.grund, 'Ben: der Grund bleibt lesbar').toBe('full');

    // Ein Anlass von außen: genau EIN weiterer join, keine neue Reihe.
    await ben.page.evaluate((r) => (window as any).__mux.ben.retryRejected(r), room);
    await expect.poll(async () => (await zustand(ben, 'ben', room)).joins,
      { timeout: 5_000 }).toBe(2 + STUFEN.length);
    await sleep(3 * STUFEN.at(-1)!);
    z = await zustand(ben, 'ben', room);
    expect(z.joins, 'Ben: der Anlass gibt genau einen join').toBe(2 + STUFEN.length);
    expect(z.grund).toBe('full');

    // Wird der Platz danach frei, trägt der nächste Anlass hinein.
    await ben.page.evaluate(() => { (window as any).__voll = null; });
    await sleep(300);
    await ben.page.evaluate((r) => (window as any).__mux.ben.retryRejected(r), room);
    await expect.poll(async () => (await zustand(ben, 'ben', room)).joined,
      { timeout: 5_000 }).toBe(true);

    await anna.ctx.close(); await ben.ctx.close();
  });

  test('ein dauerhaftes Nein wird nicht nachgefasst', async ({ browser }) => {
    test.setTimeout(60_000);
    const anna = await createGeraet(browser, 'Anna');
    const ben = await createGeraet(browser, 'Ben');
    const carl = await createGeraet(browser, 'Carl');
    const room = await roomOf(anna, anna.deviceId, ben.deviceId);

    await muxJoin(carl, 'carl', room);
    await expect.poll(async () => (await zustand(carl, 'carl', room)).ev)
      .toContain('rejected:not_a_member');
    await sleep(3 * STUFEN.at(-1)!);
    let z = await zustand(carl, 'carl', room);
    expect(z.joins, 'Carl: genau ein join').toBe(1);
    expect(z.grund).toBe('not_a_member');

    await carl.page.evaluate((r) => (window as any).__mux.carl.retryRejected(r), room);
    await sleep(1_000);
    z = await zustand(carl, 'carl', room);
    expect(z.joins, 'Carl: auch ein Anlass wiederholt kein dauerhaftes Nein').toBe(1);

    await anna.ctx.close(); await ben.ctx.close(); await carl.ctx.close();
  });
});
