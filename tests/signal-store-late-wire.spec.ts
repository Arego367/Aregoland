/**
 * Die geprüfte Leitung nach einem Neuladen, wenn der Signal-Store später kommt
 * als die Leitung (Deckblatt 1852).
 *
 * Zwei echte Browser-Kontexte, echter Signaling-Server, echtes WebRTC. Erster
 * Start ganz normal: beide auf der geprüften Signal-Linie, eine Nachricht kommt
 * an. Dann lädt A neu und baut die Leitung SOFORT wieder auf — der Signal-Store
 * kommt erst Sekunden später, wie in der App, wenn ein Senden im ersten Moment
 * nach dem Start die Leitung hochzieht, bevor `initializeKeyManager` fertig ist.
 * B bleibt offen und hält seine Sitzung im Speicher.
 *
 * Vorher: Bs Vorstellung kam vor dem Store an, ging verloren, und B schickt sie
 * nicht noch einmal — A blieb auf ECDH, `send` gab `false`, bis B zufällig etwas
 * schrieb. Gemessen: 30 s ohne Heilung. Jetzt wartet der Signal-Rahmen auf den
 * Store, und A steht mit Bs Fähigkeiten wieder auf der geprüften Linie.
 *
 * Zweiter Fall: der Store kommt erst NACH der Wartezeit. Bs Vorstellung ist dann
 * wirklich verloren; beim Eintreffen des Stores baut A die Leitung neu auf,
 * und beide stellen sich neu vor — wieder ohne dass B von sich aus etwas schickt.
 *
 * Harness wörtlich aus `tests/delivery-ask-wire.spec.ts` (**A13**).
 *
 * Laeuft als:  npx playwright test tests/signal-store-late-wire.spec.ts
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
const DB = `/tmp/aregoland-1852late-${process.pid}.db`;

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

async function createGeraet(browser: Browser, name: string): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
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
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/signal-store-late-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/signal-store-late-blank');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/**
 * P2PManager in den Paar-Room — mit dem Quittungs-Räumweg wie im Hook und einem
 * Empfänger, der mitschreibt. `storeDelay` > 0: erst verbinden, den Signal-Store
 * erst so viele Millisekunden später setzen (wie `App.tsx` es tut, nur später).
 */
async function verdrahte(g: Geraet, peerId: string, room: string, storeDelay = 0, waitMs = 0): Promise<void> {
  await g.page.evaluate(async ({ peerId, room, storeDelay, waitMs }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const chats = await import('/src/app/lib/chats.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    localStorage.setItem('aregoland_contacts', JSON.stringify(
      [{ deviceId: peerId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
    const p2p = new P2PManager();
    // Die Wartezeit eines Signal-Rahmens auf den Store kürzen, damit der Ablauf
    // ohne 30 s Warten erreicht wird.
    if (waitMs) (p2p as any).signalStoreWaitMs = waitMs;
    p2p.setIdentityPayload(JSON.stringify({
      deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
    }));
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const setzeStore = async () => {
      const result = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
      p2p.setSignalStore(result.store);
      if (result.bundle) p2p.setSignalBundle(result.bundle);
    };
    if (!storeDelay) await setzeStore();
    const w = window as any;
    p2p.onDeliveryAck((r: string, ids: string[]) => {
      chats.removePendingMessages(r, ids);
      return chats.removePendingFiles(r, ids);
    });
    // Der Nachsende-Anstoß hängt am Status `connected` — dieselbe Stelle wie im
    // Hook (`onStatusChange` → `flushAllPendingTypes` → Text-Flush). Hier nur der
    // Text-Zweig: was in der Outbox liegt, geht über den Nachsende-Weg hinaus.
    w.__flushLaeufe = 0;
    // Und die Sperre daneben, ebenfalls wie im Hook: läuft schon einer, kommt der
    // zweite Anstoß nicht durch. Sie ist der Grund, warum ein Anstoß im falschen
    // Moment nicht bloß nutzlos ist, sondern den richtigen verdrängt.
    const laeuft = new Set<string>();
    // Jede `connected`-Meldung mitschreiben: trägt die Leitung in dem Moment
    // wirklich Bytes? Ein `connected` mit geschlossenem Kanal ist die Meldung, an
    // der der Nachsende-Lauf scheitert.
    w.__meldungen = [] as Array<{ kanal: string; sec: string | null }>;
    p2p.onStatusChange(async (r: string, status: string) => {
      if (status !== 'connected' || r !== room) return;
      w.__meldungen.push({
        kanal: (p2p as any).conns.get(r)?.channel?.readyState ?? 'keiner',
        sec: p2p.getCallChannelSecurity(r),
      });
      if (laeuft.has(r)) return;
      laeuft.add(r);
      try {
        w.__flushLaeufe++;
        const { askBeforeResend } = await import('/src/app/lib/delivery-ask.ts');
        const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
        await askBeforeResend(p2p as any, r);
        for (const item of chats.loadPendingMessages(r)) {
          await resendFromQueue(
            { kind: 'message', roomId: r, receipt: item.msgId, unackedBefore: null, via: 'queue' } as any,
            (raum: any) => p2p.send(raum, item.text, item.msgId),
          );
        }
        // Nach dem Text läuft der Lauf der App weiter (alle übrigen Sorten,
        // gekettet) — er hält die Sperre also über den Moment hinaus, in dem der
        // Kanal aufgeht. Gemessen: beim Öffnen des Kanals lief er noch. Dafür
        // steht hier eine feste Spanne.
        await new Promise((r) => setTimeout(r, 300));
      } finally {
        laeuft.delete(r);
      }
    });
    w.__nachrichten = [] as string[];
    // 1844: der Empfangs-Handler sagt, ob abgelegt ist — sonst keine Quittung.
    // 2013: filed through the real history store — only the store's yes carries a receipt.
    p2p.onMessage(async (_r: string, msg: any) => { if (msg.senderMsgId) w.__nachrichten.push(msg.senderMsgId); { const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts'); const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`; return receiptFromWrite(saveHistory(_r, [...loadHistory(_r), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id); } });
    // Die ECHTE Tür: sie merkt VOR dem Senden vor (Outbox-first). Genau das tut
    // ein Mensch, der nach dem Neuladen tippt und abschickt, während die Leitung
    // noch ungeprüft ist.
    w.__tuer = async (text: string, msgId: string) => {
      const { fanOutText } = await import('/src/app/lib/message-fanout.ts');
      const waker = { deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, signingKey: getSigningKey(identity) };
      const out = await fanOutText(p2p, identity.deviceId, peerId, text, msgId, waker as any);
      return out.delivered;
    };
    w.__p2p = p2p;
    w.__room = room;
    p2p.connect(room);
    if (storeDelay) setTimeout(() => void setzeStore(), storeDelay);
  }, { peerId, room, storeDelay, waitMs });
}

async function warteSignal(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__room) === 'signal')) return true;
    await sleep(150);
  }
  return false;
}

async function sende(page: Page, text: string, id: string): Promise<boolean> {
  return page.evaluate(async ({ text, id }) => {
    const w = window as any;
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    return resendFromQueue({ kind: 'message', roomId: w.__room, receipt: id, unackedBefore: null, via: 'delta' } as any,
      (raum: any) => w.__p2p.send(raum, text, id));
  }, { text, id });
}

const stand = (page: Page) => page.evaluate(() => {
  const w = window as any;
  return {
    sec: w.__p2p.getCallChannelSecurity(w.__room) as string | null,
    status: w.__p2p.getStatus(w.__room) as string,
    delivery: w.__p2p.conns.get(w.__room)?.peerDeliveryCapable === true,
    store: !!w.__p2p.signalStore,
  };
});

test('1852: A lädt neu und verbindet vor dem Signal-Store — die geprüfte Leitung kommt ohne Zutun von B zurück', async ({ browser }) => {
  // 2×30 s `warteSignal` + 15 s Poll auf m-1 + 20 s Poll nach dem Neuladen
  // + 15 s Poll auf m-2 = 110 s.
  test.setTimeout(120_000);
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  expect(await warteSignal(a.page, 30_000), 'Anna: geprüfte Leitung steht').toBe(true);
  expect(await warteSignal(b.page, 30_000), 'Ben: geprüfte Leitung steht').toBe(true);
  expect(await sende(a.page, 'eins', 'm-1'), 'erster Start: die Leitung nimmt die Nachricht').toBe(true);
  // 2339: no navigation can land during this poll — (all polls in this file) the page is a stub,
  // not the app, so no app path navigates it, and every a.page.reload() is awaited to 'load'.
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-1');

  await a.page.reload();
  // Der Store kommt 4 s nach der Leitung — länger, als Bs Vorstellung braucht.
  await verdrahte(a, b.deviceId, room, 4_000);
  // Aufbau-Gegenprobe: die Leitung steht wirklich, BEVOR der Store da ist — sonst
  // misst dieser Test den Normalfall.
  await expect.poll(async () => {
    const s = await stand(a.page);
    return s.status === 'connected' && !s.store;
  }, { message: 'Anna ist verbunden, der Store fehlt noch', timeout: 4_000, intervals: [50] }).toBe(true);
  expect((await stand(a.page)).sec, 'ohne Store keine geprüfte Linie').not.toBe('signal');

  // Ohne dass Ben etwas schickt: geprüfte Linie UND Bens Fähigkeiten (aus seiner
  // Vorstellung, die vor dem Store ankam).
  await expect.poll(() => stand(a.page), { timeout: 20_000 })
    .toMatchObject({ sec: 'signal', delivery: true, store: true });
  expect(await sende(a.page, 'zwei', 'm-2'), 'nach dem Neuladen: die Leitung nimmt die Nachricht').toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-2');

  await a.ctx.close(); await b.ctx.close();
});

test('1852: der Store kommt erst nach der Wartezeit — A baut die Leitung neu auf und bekommt Bens Vorstellung trotzdem', async ({ browser }) => {
  // 2×30 s `warteSignal` + 15 s Poll auf m-1 + 8 s Poll auf den Verlust + 30 s
  // Poll nach dem Store + 15 s Poll auf m-2 = 128 s.
  test.setTimeout(140_000);
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  expect(await warteSignal(a.page, 30_000), 'Anna: geprüfte Leitung steht').toBe(true);
  expect(await warteSignal(b.page, 30_000), 'Ben: geprüfte Leitung steht').toBe(true);
  expect(await sende(a.page, 'eins', 'm-1')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-1');

  await a.page.reload();
  // Wartezeit 1,5 s, Store nach 8 s: die Frist ist sicher vorbei, bevor er kommt.
  await verdrahte(a, b.deviceId, room, 8_000, 1_500);
  // Aufbau-Gegenprobe: ein Rahmen von Ben ist wirklich verloren gegangen, und der
  // Store fehlt da noch — sonst misst dieser Test den ersten Fall.
  await expect.poll(() => a.page.evaluate(() => {
    const w = window as any;
    return w.__p2p.conns.get(w.__room)?.signalFrameLostBeforeStore === true && !w.__p2p.signalStore;
  }), { message: 'ein Rahmen ging vor dem Store verloren', timeout: 8_000, intervals: [100] }).toBe(true);
  expect((await stand(a.page)).sec, 'ohne Store keine geprüfte Linie').not.toBe('signal');

  await expect.poll(() => stand(a.page), { timeout: 30_000 })
    .toMatchObject({ sec: 'signal', status: 'connected', delivery: true, store: true });
  expect(await sende(a.page, 'zwei', 'm-2'), 'nach dem Neuaufbau: die Leitung nimmt die Nachricht').toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-2');

  await a.ctx.close(); await b.ctx.close();
});

const outbox = (page: Page) => page.evaluate(async () => {
  const chats = await import('/src/app/lib/chats.ts');
  return chats.loadPendingMessages((window as any).__room).map((m: any) => m.msgId);
});

test('1852: was VOR der Konvergenz abgeschickt wurde, geht nach dem Neuaufbau von selbst hinaus', async ({ browser }) => {
  // 2×30 s `warteSignal` + 15 s Poll auf m-1 + 8 s Poll auf den Verlust + 30 s
  // Poll auf die Konvergenz + 30 s Poll auf die Ankunft = 143 s.
  test.setTimeout(160_000);
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben');
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  expect(await warteSignal(a.page, 30_000), 'Anna: geprüfte Leitung steht').toBe(true);
  expect(await warteSignal(b.page, 30_000), 'Ben: geprüfte Leitung steht').toBe(true);
  expect(await sende(a.page, 'eins', 'm-1')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-1');

  await a.page.reload();
  await verdrahte(a, b.deviceId, room, 8_000, 1_500);

  // Anna tippt und schickt ab, WÄHREND die Leitung noch ungeprüft ist — das ist
  // der Fall, den ein Mensch nach dem Neuladen auslöst. Die Tür merkt vor dem
  // Senden vor, die Leitung nimmt die Bytes nicht (fail-closed, richtig so).
  await expect.poll(async () => {
    const st = await stand(a.page);
    return st.status === 'connected' && st.sec !== 'signal' && !st.store;
  }, { message: 'Leitung steht ungeprüft, Store fehlt', timeout: 8_000, intervals: [50] }).toBe(true);
  expect(await a.page.evaluate(() => (window as any).__tuer('zwei', 'm-2')),
    'die ungeprüfte Leitung nimmt nichts an').toBe(false);
  expect(await outbox(a.page), 'die Nachricht liegt in der Warteschlange').toContain('m-2');

  // Und jetzt passiert NICHTS weiter: kein zweites Abschicken, keine Handlung.
  await expect.poll(() => a.page.evaluate(() => {
    const w = window as any;
    return w.__p2p.conns.get(w.__room)?.signalFrameLostBeforeStore === true && !w.__p2p.signalStore;
  }), { message: 'ein Rahmen ging vor dem Store verloren', timeout: 8_000, intervals: [100] }).toBe(true);
  await expect.poll(() => stand(a.page), { timeout: 30_000, intervals: [100] })
    .toMatchObject({ sec: 'signal', status: 'connected', delivery: true, store: true });
  // Der ganze Zustand, nicht nur die Ankunft: Linie, Fähigkeit — und die
  // Nachricht in Bens eigenem Verlauf.
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 30_000 }).toContain('m-2');
  await expect.poll(() => outbox(a.page), { message: 'Bens Quittung räumt die Warteschlange', timeout: 15_000 }).not.toContain('m-2');
  // Und die Wurzel selbst: JEDE `connected`-Meldung meinte eine Leitung, die
  // Bytes nimmt. Eine Meldung mit geschlossenem Kanal ist ein „Ja", das nicht
  // stimmt — der Nachsende-Lauf darin scheitert und verdrängt den richtigen.
  const meldungen = await a.page.evaluate(() => (window as any).__meldungen as Array<{ kanal: string }>);
  expect(meldungen.length, 'es gab überhaupt Meldungen').toBeGreaterThan(0);
  expect(meldungen.filter((m) => m.kanal !== 'open'), 'keine Meldung mit geschlossenem Kanal').toEqual([]);

  await a.ctx.close(); await b.ctx.close();
});
