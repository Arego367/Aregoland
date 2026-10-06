/**
 * Ein Platz je GERÄT im Paar-Raum — und kein Tab-gegen-Tab-Krieg (Deckblatt 1902d).
 *
 * **Der Befund (1902e).** Ben hat die App in zwei Fenstern desselben
 * Browser-Profils offen: eine Identität, zwei Leitungen. Der Server verdrängte
 * nach `selfId`, einer BEHAUPTETEN Kennung je Fenster — also verdrängte keines
 * das andere, beide saßen im Paar-Raum, und Anna bekam `full`. Bens Fenster
 * bauten die Verbindung miteinander auf.
 *
 * **Was hier gemessen wird**, echter Server, echte Identitäten, der echte Mux:
 *
 *  1. **Server, ohne Fenster-Sperre** (zwei Leitungen desselben Geräts, wie ein
 *     Browser ohne Web Locks oder ein toter Rest): die zweite übernimmt den
 *     Platz, die erste hört `replaced` und wiederholt nicht; Anna kommt hinein.
 *     Die Rahmen bleiben über die Zeit gleich viele — kein Hin und Her.
 *  2. **Zwei echte Geräte** einer Seite haben weiter je ihren eigenen Raum mit
 *     Anna, beide beigetreten.
 *  3. **Die Fenster-Sperre** (zwei Seiten in EINEM Browser-Kontext = zwei Tabs):
 *     nur eines öffnet eine Leitung; das andere öffnet keine, sagt es
 *     (`isLineElsewhere`), und „Hier verwenden" holt sie herüber. Das
 *     abgebende Fenster stiehlt nicht zurück, und geht das haltende zu, kommt
 *     sie von selbst zum wartenden.
 *  4. **Kein Platz ohne Nachweis**: eine fremde Leitung, die sich als Ben
 *     ausgibt, ohne Bens Schlüssel, verdrängt niemanden.
 *
 * Läuft als:  npx playwright test tests/paar-raum-platz.spec.ts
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
const DB = `/tmp/aregoland-1902platz-${process.pid}.db`;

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

/** WS-Shim je Seite: lenkt auf den Testserver, zählt Sockets und Rahmen. */
async function shim(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const w = window as any;
    w.__sockets = 0;
    w.__rahmen = { join: 0, joined: 0, join_rejected: 0, peer_left: 0, peer_joined: 0 } as Record<string, number>;
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        const signal = typeof url === 'string' && url.includes('/ws-signal');
        if (signal) { url = `${wsBase}/ws-signal`; w.__sockets++; }
        super(url, protocols);
        if (!signal) return;
        this.addEventListener('message', (e: MessageEvent) => {
          try {
            const m = JSON.parse(String(e.data));
            if (m.type in w.__rahmen) w.__rahmen[m.type]++;
          } catch { /* kein JSON */ }
        });
      }
      send(data: any) {
        try { if (JSON.parse(String(data)).type === 'join') w.__rahmen.join++; } catch { /* kein JSON */ }
        super.send(data);
      }
    };
  }, WS_BASE);
}

async function blank(page: Page): Promise<void> {
  await page.route('**/platz-1902-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/platz-1902-blank');
}

type Geraet = { ctx: BrowserContext; page: Page; deviceId: string };

async function createGeraet(browser: Browser, name: string): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await shim(ctx);
  const page = await ctx.newPage();
  await blank(page);
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** Einen Mux unter `name` anlegen und `room` joinen. `lock` = Name der Fenster-Sperre. */
function muxJoin(page: Page, name: string, room: string, lock: string | null = null): Promise<void> {
  return page.evaluate(async ({ name, room, lock }) => {
    const { SignalingMux } = await import('/src/app/lib/signaling-mux.ts');
    const w = window as any;
    w.__mux ??= {};
    w.__ev ??= {};
    const ev: string[] = (w.__ev[name] = []);
    const mux = new SignalingMux({ lineLock: lock });
    w.__mux[name] = mux;
    mux.joinRoom(room, {
      onJoined: () => ev.push('joined'),
      onRejected: (r: string) => ev.push(`rejected:${r}`),
      onLineDown: () => ev.push('linedown'),
      onSignal: () => {},
    });
  }, { name, room, lock });
}

function zustand(page: Page, name: string, room: string) {
  return page.evaluate(({ name, room }) => {
    const w = window as any;
    const mux = w.__mux[name];
    return {
      joined: mux.isRoomJoined(room) as boolean,
      open: mux.isLineOpen() as boolean,
      elsewhere: mux.isLineElsewhere() as boolean,
      grund: mux.joinRejection(room) as string | undefined,
      ev: [...w.__ev[name]] as string[],
    };
  }, { name, room });
}

const rahmen = (page: Page) => page.evaluate(() => ({ ...(window as any).__rahmen }) as Record<string, number>);

async function roomOf(page: Page, x: string, y: string): Promise<string> {
  return page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x, y });
}

test.describe('1902d: Platz im Paar-Raum', () => {
  test('zwei Leitungen desselben Geräts: die zweite übernimmt, Anna kommt hinein, kein Hin und Her', async ({ browser }) => {
    test.setTimeout(60_000);
    const anna = await createGeraet(browser, 'Anna');
    const ben = await createGeraet(browser, 'Ben');
    const room = await roomOf(anna.page, anna.deviceId, ben.deviceId);

    // Ohne Fenster-Sperre: wie ein Browser ohne Web Locks oder ein toter Rest.
    await muxJoin(ben.page, 'tab1', room);
    await expect.poll(async () => (await zustand(ben.page, 'tab1', room)).joined).toBe(true);
    await muxJoin(ben.page, 'tab2', room);
    await expect.poll(async () => (await zustand(ben.page, 'tab2', room)).joined).toBe(true);
    await expect.poll(async () => (await zustand(ben.page, 'tab1', room)).grund).toBe('replaced');
    expect((await zustand(ben.page, 'tab1', room)).joined, 'tab1: Platz abgegeben').toBe(false);

    await muxJoin(anna.page, 'anna', room);
    await expect.poll(async () => (await zustand(anna.page, 'anna', room)).joined,
      { timeout: 10_000 }).toBe(true);
    expect((await zustand(anna.page, 'anna', room)).ev, 'Anna: kein full').not.toContain('rejected:full');

    // Kein Krieg: über die Zeit kommen keine neuen Rahmen dazu.
    await sleep(1_000);
    const vorher = { ben: await rahmen(ben.page), anna: await rahmen(anna.page) };
    await sleep(15_000);
    const nachher = { ben: await rahmen(ben.page), anna: await rahmen(anna.page) };
    expect(nachher, 'keine wachsende Zahl von join/joined/join_rejected/peer_left').toEqual(vorher);
    expect((await zustand(ben.page, 'tab2', room)).joined).toBe(true);
    expect((await zustand(anna.page, 'anna', room)).joined).toBe(true);

    await anna.ctx.close(); await ben.ctx.close();
  });

  test('zwei echte Geräte einer Seite behalten je ihren eigenen Raum', async ({ browser }) => {
    test.setTimeout(60_000);
    const anna = await createGeraet(browser, 'Anna');
    const handy = await createGeraet(browser, 'Ben-Handy');
    const rechner = await createGeraet(browser, 'Ben-Rechner');
    const r1 = await roomOf(anna.page, anna.deviceId, handy.deviceId);
    const r2 = await roomOf(anna.page, anna.deviceId, rechner.deviceId);
    await muxJoin(handy.page, 'm', r1);
    await muxJoin(rechner.page, 'm', r2);
    await anna.page.evaluate(async ({ r1, r2 }) => {
      const { SignalingMux } = await import('/src/app/lib/signaling-mux.ts');
      const w = window as any;
      const mux = new SignalingMux();
      w.__anna = mux;
      w.__annaEv = [] as string[];
      for (const r of [r1, r2]) mux.joinRoom(r, { onJoined: () => w.__annaEv.push(`joined:${r}`), onRejected: (x: string) => w.__annaEv.push(`rejected:${x}`), onSignal: () => {} });
    }, { r1, r2 });
    await expect.poll(() => anna.page.evaluate(({ r1, r2 }) =>
      (window as any).__anna.isRoomJoined(r1) && (window as any).__anna.isRoomJoined(r2), { r1, r2 })).toBe(true);
    expect((await zustand(handy.page, 'm', r1)).joined).toBe(true);
    expect((await zustand(rechner.page, 'm', r2)).joined).toBe(true);
    expect(await anna.page.evaluate(() => (window as any).__annaEv.filter((e: string) => e.startsWith('rejected'))),
      'Anna: nichts abgelehnt').toEqual([]);
    await anna.ctx.close(); await handy.ctx.close(); await rechner.ctx.close();
  });

  test('Fenster-Sperre: nur ein Fenster hält die Leitung, „Hier verwenden" holt sie, kein Zurückstehlen', async ({ browser }) => {
    test.setTimeout(60_000);
    const anna = await createGeraet(browser, 'Anna');
    // Zwei Tabs: zwei Seiten in EINEM Kontext — eine Identität, ein Speicher, eine Sperre.
    const ben = await createGeraet(browser, 'Ben');
    const tab2 = await ben.ctx.newPage();
    await blank(tab2);
    const room = await roomOf(anna.page, anna.deviceId, ben.deviceId);
    const LOCK = 'aregoland-signaling-line-test';

    await muxJoin(ben.page, 'm', room, LOCK);
    await expect.poll(async () => (await zustand(ben.page, 'm', room)).joined).toBe(true);
    await muxJoin(tab2, 'm', room, LOCK);
    await expect.poll(async () => (await zustand(tab2, 'm', room)).elsewhere).toBe(true);
    await sleep(1_000);
    expect(await tab2.evaluate(() => (window as any).__sockets), 'Tab 2: keine Leitung').toBe(0);
    expect((await zustand(tab2, 'm', room)).joined).toBe(false);
    // Der Hinweis hat seinen Zustand.
    expect(await tab2.evaluate(async () => (await import('/src/app/lib/signaling-line-state.ts')).isLineElsewhere())).toBe(true);

    await muxJoin(anna.page, 'anna', room);
    await expect.poll(async () => (await zustand(anna.page, 'anna', room)).joined, { timeout: 10_000 }).toBe(true);

    // „Hier verwenden" in Tab 2 — über den Weg des Knopfs.
    await tab2.evaluate(async () => (await import('/src/app/lib/signaling-line-state.ts')).requestLineHere());
    await expect.poll(async () => (await zustand(tab2, 'm', room)).joined, { timeout: 10_000 }).toBe(true);
    await expect.poll(async () => (await zustand(ben.page, 'm', room)).elsewhere).toBe(true);
    let z1 = await zustand(ben.page, 'm', room);
    expect(z1.open, 'Tab 1: Leitung zu').toBe(false);
    expect(z1.ev, 'Tab 1: den Räumen gesagt').toContain('linedown');
    expect(await tab2.evaluate(async () => (await import('/src/app/lib/signaling-line-state.ts')).isLineElsewhere())).toBe(false);

    // Tab 1 stiehlt nicht zurück.
    const vorher = await rahmen(ben.page);
    await sleep(8_000);
    z1 = await zustand(ben.page, 'm', room);
    expect(z1.elsewhere).toBe(true);
    expect(await rahmen(ben.page), 'Tab 1: kein join mehr').toEqual(vorher);
    expect((await zustand(tab2, 'm', room)).joined).toBe(true);
    expect((await zustand(anna.page, 'anna', room)).joined, 'Anna bleibt drin').toBe(true);

    // Geht Tab 2 zu, kommt die Leitung von selbst zu Tab 1.
    await tab2.close();
    await expect.poll(async () => (await zustand(ben.page, 'm', room)).joined, { timeout: 15_000 }).toBe(true);
    expect((await zustand(ben.page, 'm', room)).elsewhere).toBe(false);

    await anna.ctx.close(); await ben.ctx.close();
  });

  test('ohne Nachweis kein Platz: wer sich als Ben ausgibt, verdrängt Ben nicht', async ({ browser }) => {
    test.setTimeout(60_000);
    const anna = await createGeraet(browser, 'Anna');
    const ben = await createGeraet(browser, 'Ben');
    const mallory = await createGeraet(browser, 'Mallory');
    const room = await roomOf(anna.page, anna.deviceId, ben.deviceId);
    await muxJoin(ben.page, 'm', room);
    await expect.poll(async () => (await zustand(ben.page, 'm', room)).joined).toBe(true);

    // Mallory behauptet Bens Kennung — mit ihrem eigenen Schlüssel.
    const antwort = await mallory.page.evaluate(async ({ wsBase, room, benId }) => {
      // 2955bs: Mallory's real, line-bound proof — under her own key, claiming Ben.
      const { getLineProof } = await import('/src/app/auth/ownership-proof.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      return await new Promise<any>((resolve) => {
        const ws = new WebSocket(`${wsBase}/ws-signal`);
        ws.onopen = async () => {
          const proof: any = await getLineProof(ws, loadIdentity(), 'join');
          ws.send(JSON.stringify({
            type: 'join', roomId: room, mux: true, selfId: 'x',
            ...proof, deviceId: benId,
          }));
        };
        // The answer to THIS join — and a bound that waits for it under gate
        // load instead of a fixed 5 s (1902az: red once with 4 workers).
        ws.onmessage = (e) => {
          const m = JSON.parse(String(e.data));
          if ((m.type === 'join_rejected' || m.type === 'joined') && m.room === room) resolve(m);
        };
        setTimeout(() => resolve(null), 30_000);
      });
    }, { wsBase: WS_BASE, room, benId: ben.deviceId });
    expect(antwort?.type, 'Mallory: abgewiesen').toBe('join_rejected');
    await sleep(500);
    const z = await zustand(ben.page, 'm', room);
    expect(z.joined, 'Ben: sitzt weiter').toBe(true);
    expect(z.grund).toBeUndefined();

    await anna.ctx.close(); await ben.ctx.close(); await mallory.ctx.close();
  });
});
