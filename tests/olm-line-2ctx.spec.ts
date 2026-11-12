/**
 * 3534e — the live 1:1 line moves to Olm without anyone noticing.
 *
 * Two real browser contexts, a real signaling server, real WebRTC (harness of
 * `tests/signal-store-late-wire.spec.ts`, **A13**), the app's own P2PManager
 * and key manager:
 *
 *  1. Both run the core: the line is an Olm line on both sides (still
 *     „signal" for every reader that asks for the checked line), chat goes
 *     both ways on Olm frames (0x10/0x11) — not one Signal frame on the
 *     channel — and the relay envelope (`encryptForRelay`, what a call signal
 *     and the introduction take over the server) is `{t:'olm'}` and opens on
 *     the other side. No legacy Signal envelope is counted.
 *  2. A peer that cannot load the core (no WebAssembly — an older device in
 *     effect: its bundle has no Olm part): the line stays on the Signal port,
 *     chat goes both ways, and the Signal sends are counted for 3534g.
 *  3. The same peer, updated (reloaded with WebAssembly): its new bundle
 *     carries Olm keys, and the other side's line moves from Signal to Olm —
 *     an older learned bundle does not pin it on Signal.
 *
 * Laeuft als:  npx playwright test tests/olm-line-2ctx.spec.ts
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
const DB = `/tmp/aregoland-3534e-${process.pid}.db`;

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

/** `ohneKern`: the context has no WebAssembly while localStorage says so (an older device in effect). */
async function createGeraet(browser: Browser, name: string, ohneKern = false): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  // Set once — an update (below) turns it off for the next load.
  if (ohneKern) await ctx.addInitScript(() => { if (localStorage.getItem('test_ohne_kern') === null) localStorage.setItem('test_ohne_kern', '1'); });
  await ctx.addInitScript(() => {
    if (localStorage.getItem('test_ohne_kern') === '1') delete (window as any).WebAssembly;
  });
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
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
  await page.route('**/olm-line-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/olm-line-blank');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** P2PManager in the pair room with store and bundle; records received ids and every frame sent on the channel. */
async function verdrahte(g: Geraet, peerId: string, room: string): Promise<void> {
  await g.page.evaluate(async ({ peerId, room }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const chats = await import('/src/app/lib/chats.ts');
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
    w.__bundleHasOlm = !!result.bundle?.olm;
    p2p.onDeliveryAck((r: string, ids: string[]) => {
      chats.removePendingMessages(r, ids);
      return chats.removePendingFiles(r, ids);
    });
    w.__nachrichten = [] as string[];
    p2p.onMessage(async (r: string, msg: any) => {
      if (msg.senderMsgId) w.__nachrichten.push(msg.senderMsgId);
      const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts');
      const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`;
      return receiptFromWrite(saveHistory(r, [...loadHistory(r), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id);
    });
    // Every frame this side puts on the data channel: binary → its type byte, text → its `t`.
    w.__rahmen = [] as Array<number | string>;
    const conns = (p2p as any).conns as Map<string, any>;
    const watch = setInterval(() => {
      const ch = conns.get(room)?.channel;
      if (!ch || ch.__spy) return;
      const orig = ch.send.bind(ch);
      ch.send = (data: any) => {
        try {
          if (typeof data === 'string') w.__rahmen.push(JSON.parse(data).t ?? 'ct');
          else w.__rahmen.push((data as Uint8Array)[1]);
        } catch { w.__rahmen.push('?'); }
        return orig(data);
      };
      ch.__spy = true;
    }, 20);
    w.__stopWatch = () => clearInterval(watch);
    w.__p2p = p2p;
    w.__room = room;
    p2p.connect(room);
  }, { peerId, room });
}

async function sende(page: Page, text: string, id: string): Promise<boolean> {
  return page.evaluate(async ({ text, id }) => {
    const w = window as any;
    const { resendFromQueue } = await import('/src/app/lib/delivery-resend.ts');
    return resendFromQueue({ kind: 'message', roomId: w.__room, receipt: id, unackedBefore: null, via: 'delta' } as any,
      (raum: any) => w.__p2p.send(raum, text, id));
  }, { text, id });
}

const linie = (page: Page) => page.evaluate(() => {
  const w = window as any;
  const s = w.__p2p.conns.get(w.__room)?.signalSession;
  return {
    sec: w.__p2p.getCallChannelSecurity(w.__room) as string | null,
    olm: !!s && s.olm === true,
  };
});

const legacy = (page: Page) => page.evaluate(async () => {
  const { flushLegacySignalSummary } = await import('/src/app/lib/olm/legacy-signal-count.ts');
  return flushLegacySignalSummary();
});

async function paar(browser: Browser, bOhneKern: boolean) {
  const a = await createGeraet(browser, 'Anna');
  const b = await createGeraet(browser, 'Ben', bOhneKern);
  const room = await a.page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x: a.deviceId, y: b.deviceId });
  await verdrahte(a, b.deviceId, room);
  await verdrahte(b, a.deviceId, room);
  return { a, b, room };
}

test('3534e: both on the core — the line runs on Olm, chat and relay envelope, no Signal frame', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b } = await paar(browser, false);
  expect(await a.page.evaluate(() => (window as any).__bundleHasOlm), 'Anna publishes Olm keys').toBe(true);
  await expect.poll(() => linie(a.page), { timeout: 30_000 }).toEqual({ sec: 'signal', olm: true });
  await expect.poll(() => linie(b.page), { timeout: 30_000 }).toEqual({ sec: 'signal', olm: true });

  expect(await sende(a.page, 'Hallo Ben', 'm-1')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-1');
  expect(await sende(b.page, 'Hallo Anna', 'm-2')).toBe(true);
  await expect.poll(() => a.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-2');

  // The relay envelope (call signal, introduction over the server): {t:'olm'} and it opens.
  const sealed = await a.page.evaluate(async () => {
    const w = window as any;
    const c = w.__p2p.conns.get(w.__room);
    return w.__p2p.encryptForRelay(c, JSON.stringify({ _t: 'call', action: 'ringing', nonce: 'n-1' }), 'call');
  });
  expect(JSON.parse(sealed).t, 'the relay envelope is Olm').toBe('olm');
  const opened = await b.page.evaluate(async (s) => {
    const w = window as any;
    const c = w.__p2p.conns.get(w.__room);
    const { text, innerMsg } = await w.__p2p.decryptForConn(c, s);
    return { text, t: innerMsg?.t };
  }, sealed);
  expect(opened.t).toBe('call');
  expect(JSON.parse(opened.text).nonce).toBe('n-1');

  for (const g of [a, b]) {
    const frames = await g.page.evaluate(() => (window as any).__rahmen as Array<number | string>);
    expect(frames.length, 'frames were watched').toBeGreaterThan(0);
    expect(frames.filter((f) => f === 1 || f === 3 || f === 'sig'), 'no Signal frame on the channel').toEqual([]);
    expect(frames.some((f) => f === 0x10 || f === 0x11 || f === 'olm'), 'Olm frames on the channel').toBe(true);
    expect(await legacy(g.page), 'no legacy Signal envelope counted').toBeNull();
  }
  await a.ctx.close(); await b.ctx.close();
});

test('3534e: a peer without the core stays on the Signal port, both ways, counted — and moves to Olm once updated', async ({ browser }) => {
  test.setTimeout(180_000);
  const { a, b, room } = await paar(browser, true);
  expect(await b.page.evaluate(() => (window as any).__bundleHasOlm), 'Ben (no WebAssembly) publishes no Olm part').toBe(false);
  await expect.poll(() => linie(a.page), { timeout: 30_000 }).toEqual({ sec: 'signal', olm: false });
  await expect.poll(() => linie(b.page), { timeout: 30_000 }).toEqual({ sec: 'signal', olm: false });

  expect(await sende(a.page, 'eins', 'm-1')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-1');
  expect(await sende(b.page, 'zwei', 'm-2')).toBe(true);
  await expect.poll(() => a.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-2');
  const counted = await legacy(a.page);
  expect(counted ?? '', 'Anna counts her Signal sends and reads').toMatch(/p2p sent=[1-9]\d* received=[1-9]/);

  // Ben updates: the same device, now with the core.
  await b.page.evaluate(() => localStorage.setItem('test_ohne_kern', '0'));
  await b.page.reload();
  await verdrahte(b, a.deviceId, room);
  expect(await b.page.evaluate(() => (window as any).__bundleHasOlm), 'updated Ben publishes Olm keys').toBe(true);
  await expect.poll(() => linie(a.page), { message: 'Anna moves to Olm on Ben\'s new bundle', timeout: 40_000 })
    .toEqual({ sec: 'signal', olm: true });
  await a.page.evaluate(() => { (window as any).__rahmen.length = 0; });
  expect(await sende(a.page, 'drei', 'm-3')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-3');
  const after = await a.page.evaluate(() => (window as any).__rahmen as Array<number | string>);
  expect(after.filter((f) => f === 1 || f === 3 || f === 'sig'), 'Anna sends no Signal frame any more').toEqual([]);
  await sleep(10);
  await a.ctx.close(); await b.ctx.close();
});

/**
 * 4703g — the wedge between Aras' phone and Emma's (11./12.11.2026): one side
 * sends Olm on a session the other no longer has, and the other has no Olm
 * keys of it, so it stays on the Signal port. Every Olm frame (call answer,
 * message, the introduction carrying the keys) was lost on the second side,
 * its own frames went through. Rebuilt here: Anna and Ben move from Signal to
 * Olm, then Ben loses his Olm sessions with Anna and her learned bundle and
 * starts again. The line must heal by itself: Anna, still on Olm, gets a
 * Signal frame from Ben and introduces herself once more over Signal (it is
 * named in the trail); Ben learns her keys, moves to Olm, and messages go both
 * ways again.
 */
test('4703g: a peer that lost its Olm session and our keys is brought back to Olm, both ways', async ({ browser }) => {
  test.setTimeout(240_000);
  const { a, b, room } = await paar(browser, false);
  await expect.poll(() => linie(a.page), { timeout: 30_000 }).toEqual({ sec: 'signal', olm: true });
  await expect.poll(() => linie(b.page), { timeout: 30_000 }).toEqual({ sec: 'signal', olm: true });
  expect(await sende(a.page, 'olm eins', 'm-1')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 15_000 }).toContain('m-1');

  // Ben's state as Emma's phone had it: Anna's bundle from before Olm (no Olm
  // part) and a Signal session to her from that time, but no Olm session with
  // her any more. Anna keeps hers and stays on Olm.
  await b.page.evaluate(async (annaId) => {
    const bundles = await import('/src/app/lib/signal/peer-bundle-store.ts');
    const learned = await bundles.getLearnedBundle(annaId);
    if (!learned?.olm) throw new Error('no Olm bundle of Anna learned');
    const { olm: _olm, ...beforeOlm } = learned;
    await bundles.storeLearnedBundle(annaId, beforeOlm as any);
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const { store } = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
    const { establishSessionFromBundle } = await import('/src/app/lib/signal/session-manager.ts');
    const signal = await establishSessionFromBundle(store, annaId, beforeOlm as any);
    if (!signal) throw new Error('no Signal session built');
    await store.flushSessions();
    const { dropOlmPeer } = await import('/src/app/lib/olm/sessions.ts');
    await dropOlmPeer(annaId);
  }, a.deviceId);
  await b.page.reload();
  await verdrahte(b, a.deviceId, room);

  // It heals by itself: Ben ends on Olm again, and messages go both ways.
  await expect.poll(() => linie(b.page), { message: 'Ben moves back to Olm', timeout: 60_000 })
    .toEqual({ sec: 'signal', olm: true });
  expect(await sende(a.page, 'olm zwei', 'm-2')).toBe(true);
  await expect.poll(() => b.page.evaluate(() => (window as any).__nachrichten), { timeout: 20_000 }).toContain('m-2');
  expect(await sende(b.page, 'olm drei', 'm-3')).toBe(true);
  await expect.poll(() => a.page.evaluate(() => (window as any).__nachrichten), { timeout: 20_000 }).toContain('m-3');
  const trail = await a.page.evaluate(async () => {
    const { getProbeText } = await import('/src/app/lib/diagnostics.ts');
    return getProbeText('connection', 'Verbindung');
  });
  expect(trail, 'Anna names the re-introduction in her trail').toContain('peer still on Signal');
  await a.ctx.close(); await b.ctx.close();
});
