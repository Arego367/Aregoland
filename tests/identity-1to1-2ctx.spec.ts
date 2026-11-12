import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
// @ts-expect-error — plain .mjs test helper of the signaling server
import * as T from '../signaling-server/test-child-identity.mjs';

/**
 * 3301 (H4) — 1:1 under a Haus identity, end to end: two real browser contexts,
 * their real P2PManagers, a real signaling server, real WebRTC.
 *
 * Context A is a person whose page identity is K and who carries a profile P
 * (a further identity, as a Haus would know it). Context B is a Haus member X,
 * who knows P as an ordinary contact. A talks to X in the PROFILE's pair room:
 *
 *   1. The connection runs as P: X meets P's id, P's nickname and P's bundle,
 *      and the verified Signal line converges on P's own Signal store.
 *   2. A text written in that conversation arrives at X — over the direct line.
 *   3. A call from P rings X and becomes active, with audio flowing both ways.
 *   4. Nothing of K reaches X: not its id, not its name, not its account.
 *
 * Direct connection only: /turn-credentials is stubbed to 404, the loopback
 * host candidates connect directly (TURN stays the emergency path in the app).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Own 3000-port band below 32768 (see call-2ctx-e2e.spec.ts for why).
const PORT = String(18000 + (process.pid % 3000));
const DB = `/tmp/aregoland-identity1to1-${process.pid}.db`;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

let server: ChildProcess;

async function post(path: string, body: unknown): Promise<number> {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.status;
}

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ } }
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ } }
});

type Ident = { id: string; jwk: JsonWebKey; priv: CryptoKey };
type Party = { ctx: BrowserContext; page: Page };

async function party(browser: Browser): Promise<Party> {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — test shim, replaces the constructor
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/e2e-identity-blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/e2e-identity-blank');
  return { ctx, page };
}

async function jwkOf(i: Ident): Promise<JsonWebKey> {
  return crypto.subtle.exportKey('jwk', i.priv);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(page: Page, fn: string, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(fn)) return true;
    await sleep(150);
  }
  return false;
}

test.describe('1:1 unter einer Haus-Identität (zwei Kontexte)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('profile ↔ member: connection, text and call run as the profile; nothing of the page arrives', async ({ browser }) => {
    const K: Ident = await T.makeIdentity();
    const P: Ident = await T.makeIdentity();
    const X: Ident = await T.makeIdentity();
    const HASH = 'eudi-hash-3301-h4-e2e';
    expect(await post('/eudi/register', await T.signEudiRegister(K, HASH))).toBe(200);
    expect(await post('/fsk/self-set', await T.signFskSelfSet(K, 18))).toBe(200);
    expect(await post('/identity/separate', await T.signIdentitySeparate(K, HASH, 'create', P))).toBe(200);
    expect(await post('/eudi/register', await T.signEudiRegister(X, 'eudi-hash-3301-h4-e2e-x'))).toBe(200);
    const room = [P.id, X.id].sort().join(':');

    const a = await party(browser);
    const b = await party(browser);
    try {
      // A: page K, further identity P (with its keys, nickname, Signal store, bundle).
      await a.page.evaluate(async ({ K, kPriv, P, pPriv, X, xJwk, hash, room }) => {
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: K.id, displayName: 'Anna', publicKeyJwk: K.jwk, privateKeyJwk: kPriv, createdAt: '2026-10-15T00:00:00Z', keyType: 'jwk' }));
        localStorage.setItem('aregoland_eudi_hash', hash);
        const keys = await import('/src/app/lib/identities/keys.ts');
        const registry = await import('/src/app/lib/identities/registry.ts');
        keys.writeIdentityKeys({ identityId: 'profile-P', deviceId: P.id, publicKeyJwk: P.jwk, privateKeyJwk: pPriv, eudiHash: hash, profileRoot: P.id, accountSecret: null });
        registry.putIdentity({ id: 'profile-P', deviceIds: [P.id], alId: null, nickname: 'Pia', avatar: null, createdAt: '2026-10-15T00:00:00Z', hidden: false });
        registry.bindIdentity('profile-P', 'haus', 'space-H');
        const contacts = await import('/src/app/lib/identities/identity-contacts.ts');
        contacts.saveIdentityContact({ identityId: 'profile-P', deviceId: X.id, displayName: 'Xaver', publicKeyJwk: xJwk, addedAt: new Date().toISOString() });
        const { prepareIdentitySignal } = await import('/src/app/lib/identities/identity-signal.ts');
        const prepared = await prepareIdentitySignal('profile-P');
        const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
        const { CallManager } = await import('/src/app/lib/call-manager.ts');
        const { getSigningKey, loadIdentity } = await import('/src/app/auth/identity.ts');
        const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
        const me = loadIdentity()!;
        const p2p = new P2PManager();
        p2p.setIdentityPayload(JSON.stringify({ deviceId: me.deviceId, displayName: me.displayName, publicKeyJwk: me.publicKeyJwk }));
        const main = await initializeKeyManager(me.deviceId, getSigningKey(me));
        p2p.setSignalStore(main.store);
        if (main.bundle) p2p.setSignalBundle(main.bundle);
        const w = window as any;
        w.__prepared = prepared;
        w.__got = [];
        p2p.onMessage((rid: string, msg: any) => { w.__got.push({ rid, msg }); return undefined as any; });
        const cm = new CallManager();
        cm.setDeviceIds(P.id, X.id);
        w.__states = [];
        cm.onStateChange((s: string) => w.__states.push(s));
        p2p.onCallSignal((rid: string, sig: any) => { void cm.handleSignal(sig, (s: any) => p2p.sendCallSignal(rid, s)); });
        w.__p2p = p2p; w.__cm = cm; w.__room = room;
        w.__send = (s: any) => p2p.sendCallSignal(room, s);
        p2p.connect(room);
      }, { K, kPriv: await jwkOf(K), P, pPriv: await jwkOf(P), X, xJwk: X.jwk, hash: HASH, room });

      // B: member X, who knows P as an ordinary contact.
      await b.page.evaluate(async ({ X, xPriv, P, room }) => {
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: X.id, displayName: 'Xaver', publicKeyJwk: X.jwk, privateKeyJwk: xPriv, createdAt: '2026-10-15T00:00:00Z', keyType: 'jwk' }));
        localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: P.id, displayName: 'Pia', publicKeyJwk: P.jwk, addedAt: new Date().toISOString() }]));
        const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
        const { CallManager } = await import('/src/app/lib/call-manager.ts');
        const { getSigningKey, loadIdentity } = await import('/src/app/auth/identity.ts');
        const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
        const me = loadIdentity()!;
        const p2p = new P2PManager();
        p2p.setIdentityPayload(JSON.stringify({ deviceId: me.deviceId, displayName: me.displayName, publicKeyJwk: me.publicKeyJwk }));
        const res = await initializeKeyManager(me.deviceId, getSigningKey(me));
        p2p.setSignalStore(res.store);
        if (res.bundle) p2p.setSignalBundle(res.bundle);
        const w = window as any;
        w.__met = [];
        w.__got = [];
        p2p.onContactDiscovered((info: any) => w.__met.push(info));
        p2p.onMessage((rid: string, msg: any) => { w.__got.push({ rid, msg }); return undefined as any; });
        const cm = new CallManager();
        cm.setDeviceIds(X.id, P.id);
        w.__states = [];
        cm.onStateChange((s: string) => w.__states.push(s));
        p2p.onCallSignal((rid: string, sig: any) => { void cm.handleSignal(sig, (s: any) => p2p.sendCallSignal(rid, s)); });
        w.__p2p = p2p; w.__cm = cm; w.__room = room;
        p2p.connect(room);
      }, { X, xPriv: await jwkOf(X), P, room });

      expect(await a.page.evaluate(() => (window as any).__prepared), 'setup: the profile has its own signed bundle').toBe(true);

      // 1.
      expect(await until(a.page, '(window).__p2p.isConnected((window).__room)', 30_000), 'A connects in the profile\'s room').toBe(true);
      expect(await until(b.page, '(window).__p2p.isConnected((window).__room)', 30_000), 'X connects').toBe(true);
      expect(await until(a.page, "(window).__p2p.getCallChannelSecurity((window).__room) === 'signal'", 30_000), 'A: verified Signal line').toBe(true);
      expect(await until(b.page, "(window).__p2p.getCallChannelSecurity((window).__room) === 'signal'", 30_000), 'X: verified Signal line').toBe(true);
      expect(await until(b.page, `(window).__met.some((i) => i.deviceId === '${P.id}' && i.displayName === 'Pia')`, 15_000),
        'X meets the profile: its id and nickname').toBe(true);
      const learned = await b.page.evaluate(async (pid) => {
        const { getLearnedBundle } = await import('/src/app/lib/signal/peer-bundle-store.ts');
        return getLearnedBundle(pid);
      }, P.id);
      expect(learned?.deviceId, 'X learnt the profile\'s own bundle').toBe(P.id);
      const pBundleKey = await a.page.evaluate(async (pid) => {
        const { loadLocalSignalBundle } = await import('/src/app/lib/signal/local-bundle-mirror.ts');
        return loadLocalSignalBundle(pid)?.olm?.identityKey ?? null;
      }, P.id);
      expect(learned?.olm?.identityKey, 'the line runs on the profile\'s own Olm identity').toBe(pBundleKey);

      // 2.
      // The app's own send path (as `App.sendP2PMessage` calls it for a profile's
      // conversation): the delivery door, from the profile's id, with its key.
      const sent = await a.page.evaluate(async ({ pid, xid }) => {
        const w = window as any;
        const { fanOutText } = await import('/src/app/lib/message-fanout.ts');
        const { ownIdentityForRoom } = await import('/src/app/lib/identities/haus-identity.ts');
        const { getSigningKey } = await import('/src/app/auth/identity.ts');
        const speaker = ownIdentityForRoom(w.__room)!;
        if (speaker.deviceId !== pid) return 'wrong speaker';
        const out = await fanOutText(w.__p2p, speaker.deviceId, xid, 'Hallo aus dem Haus', 'm-h4-1', {
          deviceId: speaker.deviceId, publicKeyJwk: speaker.publicKeyJwk, signingKey: getSigningKey(speaker),
        }, Date.now());
        return out.delivered;
      }, { pid: P.id, xid: X.id });
      expect(sent, 'A sends the text as the profile over its line').toBe(true);
      expect(await until(b.page, "(window).__got.some((g) => g.msg && g.msg.text === 'Hallo aus dem Haus')", 15_000), 'X receives it').toBe(true);

      // 3.
      await a.page.evaluate(() => (window as any).__cm.startCall('audio', (window as any).__send));
      expect(await until(b.page, "(window).__states.includes('incoming')", 20_000), 'X rings').toBe(true);
      const accepted = await (async () => {
        const end = Date.now() + 20_000;
        while (Date.now() < end) {
          const st = await b.page.evaluate(() => { (window as any).__cm.acceptCall(); return (window as any).__cm.getState(); });
          if (st === 'connecting' || st === 'active') return true;
          await sleep(200);
        }
        return false;
      })();
      expect(accepted, 'X answers').toBe(true);
      expect(await until(a.page, "(window).__states.includes('active')", 25_000), 'the call is active at A').toBe(true);
      expect(await until(b.page, "(window).__states.includes('active')", 25_000), 'the call is active at X').toBe(true);
      const inbound = async (page: Page) => page.evaluate(async () => {
        const pc = (window as any).__cm?.pc as RTCPeerConnection | undefined | null;
        if (!pc) return -1;
        let packets = 0;
        (await pc.getStats()).forEach((r: any) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') packets += r.packetsReceived || 0; });
        return packets;
      });
      const flowing = async (page: Page) => {
        const end = Date.now() + 15_000;
        while (Date.now() < end) { if ((await inbound(page)) >= 5) return true; await sleep(250); }
        return false;
      };
      expect(await flowing(a.page), 'audio arrives at A').toBe(true);
      expect(await flowing(b.page), 'audio arrives at X').toBe(true);
      await a.page.evaluate(() => (window as any).__cm.hangup?.((window as any).__send));

      // 4.
      const bStore = await b.page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]))));
      const bMet = await b.page.evaluate(() => JSON.stringify((window as any).__met));
      expect(bStore.includes(K.id) || bMet.includes(K.id), 'nothing of the page\'s id at X').toBe(false);
      expect(bStore.includes('Anna') || bMet.includes('Anna'), 'nothing of the page\'s name at X').toBe(false);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });
});
