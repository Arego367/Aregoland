/**
 * Ein `join` ohne Antwort kommt von selbst wieder hoch (Deckblatt 1847).
 *
 * **Der Befund.** Der Mux hielt einen Paar-Raum für angemeldet, sobald sein
 * `join` hinausging. Kam weder `joined` noch `join_rejected` zurück — gemessen
 * am Server-Rennen aus 1821, bei dem gleichzeitig angestoßene Räume nie
 * eingetragen wurden —, stand der Raum für immer da: kein Neuanmelden, jedes
 * Offer vom Server verworfen, das Gegenüber online und nichts live. Keiner von
 * sechs alltäglichen Wegen heilte es (1847e).
 *
 * **Was hier gemessen wird, unabhängig vom Server-Rennen.** Zwei echte Geräte
 * mit echten Identitäten, echter Signaling-Server, echter `P2PManager`. Ben
 * wartet schon im Paar-Raum. Bei Anna geht genau EIN `join` verloren:
 *
 *  1. **Der Rahmen kommt nie beim Server an** — derselbe Zustand wie im
 *     Rennen: nicht eingetragen, keine Antwort. Das ist der Fall, der vorher
 *     für immer hing (Gegenprobe gegen den Stand vor 1847: nach 40 s weder
 *     verbunden noch Signal-geprüft).
 *  2. **Der Server trägt ein, aber die Antwort geht verloren.** Hier hing
 *     vorher nichts — Bens Offer fand Anna auch ohne `joined`. Gemessen wird,
 *     dass das Neuanmelden eine stehende Leitung nicht umwirft: kein `full`,
 *     kein zweiter Aufbau bei Ben.
 *
 * „Bereit" heißt wie im Deckblatt: verbunden UND Signal-geprüft.
 *
 * Harness aus `tests/group-leave-fanout-wire.spec.ts` übernommen (**A13**).
 * Eigenes Port-Band 6000-7999, keins der belegten.
 *
 * Läuft als:  npx playwright test tests/join-ohne-antwort.spec.ts
 */
import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const PORT = String(6000 + (process.pid % 2000));
const DB = `/tmp/aregoland-1847join-${process.pid}.db`;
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
type Geraet = { ctx: BrowserContext; page: Page; deviceId: string };

/**
 * Gerät mit WS-Shim. `window.__schlucke = { art, room }` lässt genau EINEN
 * Rahmen verschwinden: `art: 'join'` den ausgehenden `join` für `room`,
 * `art: 'joined'` die eingehende Antwort darauf. Danach ist der Schalter leer.
 * Gezählt wird mit, damit der Lauf beweisen kann, dass wirklich geschluckt
 * wurde — und wie viele `join` für den Raum hinausgingen.
 */
async function createGeraet(browser: Browser, name: string): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const w = window as any;
    w.__schlucke = null;
    w.__geschluckt = 0;
    w.__joins = {} as Record<string, number>;
    w.__peerJoined = {} as Record<string, number>;
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        const signal = typeof url === 'string' && url.includes('/ws-signal');
        if (signal) url = `${wsBase}/ws-signal`;
        super(url, protocols);
        if (!signal) return;
        // Vor dem `onmessage` des Mux registriert → läuft zuerst und kann ihn
        // für genau diesen Rahmen anhalten.
        this.addEventListener('message', (e: MessageEvent) => {
          let m: any; try { m = JSON.parse(String(e.data)); } catch { return; }
          if (m.type === 'peer_joined' && typeof m.room === 'string') w.__peerJoined[m.room] = (w.__peerJoined[m.room] ?? 0) + 1;
          const s = w.__schlucke;
          if (s && s.art === 'joined' && m.type === 'joined' && m.room === s.room) {
            w.__schlucke = null; w.__geschluckt++;
            e.stopImmediatePropagation();
          }
        });
      }
      send(data: any) {
        try {
          const m = JSON.parse(String(data));
          if (m.type === 'join') {
            w.__joins[m.roomId] = (w.__joins[m.roomId] ?? 0) + 1;
            const s = w.__schlucke;
            if (s && s.art === 'join' && m.roomId === s.room) { w.__schlucke = null; w.__geschluckt++; return; }
          }
        } catch { /* kein JSON */ }
        super.send(data);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/join-1847-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/join-1847-blank');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** P2PManager mit Signal-Speicher hochziehen; `connect` erst auf Zuruf. */
async function verdrahte(g: Geraet, peerId: string, room: string): Promise<void> {
  await g.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peerId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
    const p2p = new P2PManager();
    p2p.setIdentityPayload(JSON.stringify({
      deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
    }));
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const result = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
    p2p.setSignalStore(result.store);
    if (result.bundle) p2p.setSignalBundle(result.bundle);
    const w = window as any;
    w.__p2p = p2p;
    w.__room = room;
  }, { peerId, room });
}

function connect(g: Geraet): Promise<void> {
  return g.page.evaluate(() => { const w = window as any; w.__p2p.connect(w.__room); });
}

/** Bereit = verbunden UND Signal-geprüft. */
function bereit(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const w = window as any;
    return w.__p2p.isConnected(w.__room) && w.__p2p.getCallChannelSecurity(w.__room) === 'signal';
  });
}

async function warteBereit(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await bereit(page)) return true;
    await sleep(200);
  }
  return false;
}

async function paar(browser: Browser, a: string, b: string) {
  const anna = await createGeraet(browser, a);
  const ben = await createGeraet(browser, b);
  const room = await anna.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: anna.deviceId, y: ben.deviceId });
  await verdrahte(anna, ben.deviceId, room);
  await verdrahte(ben, anna.deviceId, room);
  // Ben wartet schon im Raum — wie im Deckblatt.
  await connect(ben);
  await expect.poll(() => ben.page.evaluate((r) => (window as any).__joins[r] ?? 0, room), { timeout: 10_000 }).toBeGreaterThan(0);
  await sleep(500);
  return { anna, ben, room };
}

test.describe('1847: join ohne Antwort', () => {
  test('der join kommt nie beim Server an → der Raum meldet sich neu an und wird bereit', async ({ browser }) => {
    // Geduld: 40 s bereit + Aufbau ~15 s; Budget darüber.
    test.setTimeout(90_000);
    const { anna, ben, room } = await paar(browser, 'Anna', 'Ben');

    await anna.page.evaluate((r) => { (window as any).__schlucke = { art: 'join', room: r }; }, room);
    await connect(anna);
    await expect.poll(() => anna.page.evaluate(() => (window as any).__geschluckt), { timeout: 10_000 }).toBe(1);

    // Solange der Server nichts bestätigt hat, gilt der Raum nicht als beigetreten.
    expect(await anna.page.evaluate((r) => (window as any).__p2p.mux.isRoomJoined(r), room),
      'Anna: ohne Bestätigung nicht beigetreten').toBe(false);

    expect(await warteBereit(anna.page, 40_000), 'Anna: bereit nach verlorenem join').toBe(true);
    expect(await warteBereit(ben.page, 10_000), 'Ben: bereit').toBe(true);
    expect(await anna.page.evaluate((r) => (window as any).__joins[r], room),
      'Anna: genau ein zweiter join (kein Sturm)').toBe(2);
    expect(await anna.page.evaluate((r) => (window as any).__p2p.mux.isRoomJoined(r), room)).toBe(true);

    await anna.ctx.close(); await ben.ctx.close();
  });

  test('die Antwort geht verloren → Neuanmelden wirft die stehende Leitung nicht um', async ({ browser }) => {
    // 30 s bereit + 15 s nach dem Nachfassen + Aufbau; Budget darüber.
    test.setTimeout(90_000);
    const { anna, ben, room } = await paar(browser, 'Anna', 'Ben');

    await anna.page.evaluate((r) => { (window as any).__schlucke = { art: 'joined', room: r }; }, room);
    await connect(anna);
    await expect.poll(() => anna.page.evaluate(() => (window as any).__geschluckt), { timeout: 10_000 }).toBe(1);

    expect(await warteBereit(anna.page, 30_000), 'Anna: bereit').toBe(true);
    // Das Nachfassen kommt spätestens nach 10 s; danach muss die Bestätigung stehen.
    await expect.poll(() => anna.page.evaluate((r) => (window as any).__joins[r], room),
      { timeout: 15_000 }).toBe(2);
    await expect.poll(() => anna.page.evaluate((r) => (window as any).__p2p.mux.isRoomJoined(r), room),
      { timeout: 5_000 }).toBe(true);
    await sleep(1_500);
    expect(await bereit(anna.page), 'Anna: nach dem Nachfassen weiter bereit').toBe(true);
    expect(await bereit(ben.page), 'Ben: nach dem Nachfassen weiter bereit').toBe(true);
    expect(await ben.page.evaluate((r) => (window as any).__peerJoined[r] ?? 0, room),
      'Ben: Annas Beitritt genau einmal gemeldet').toBe(1);

    await anna.ctx.close(); await ben.ctx.close();
  });
});
