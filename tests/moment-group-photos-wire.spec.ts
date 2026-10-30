/**
 * 4117: several photo moments posted one after another in a group reach the
 * other member — both directions. Harness from moment-video-ask-wire.spec.ts.
 * ON DEMAND: npx playwright test tests/moment-group-photos-wire.spec.ts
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
const DB = `/tmp/aregoland-4117-${process.pid}.db`;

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
  page.on('console', (m) => { if (/moment|P2P/i.test(m.text())) console.log(`4117 ${name} | ${m.text().slice(0, 300)}`); }); // eslint-disable-line no-console
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/blank-4117', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-4117');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** A P2PManager in one pair room with the real handlers, the other side a contact. */
async function starteMitHandlern(g: Geraet, peer: { deviceId: string; room: string }): Promise<void> {
  const ok = await g.page.evaluate(async ({ peer }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: peer.deviceId, displayName: 'Peer', publicKeyJwk: {}, addedAt: new Date().toISOString() }]));
    const p2p: any = new P2PManager();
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
    w.__raum = peer.room;
    const M = await import('/tests/kreis-echte-handler.mount.ts');
    return M.mountRealHandlers(p2p);
  }, { peer });
  expect(ok, 'die echten Handler stehen').toBe(true);
}

async function warteSignal(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__raum) === 'signal');
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function aufbau(browser: Browser) {
  const a = await createGeraet(browser, 'Wanesa');
  const b = await createGeraet(browser, 'Aras');
  const raum = await a.page.evaluate(async ({ me, other }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(me, other);
  }, { me: a.deviceId, other: b.deviceId });
  await starteMitHandlern(b, { deviceId: a.deviceId, room: raum });
  await starteMitHandlern(a, { deviceId: b.deviceId, room: raum });
  for (const g of [b, a]) await g.page.evaluate(() => (window as any).__p2p.connect((window as any).__raum));
  expect(await warteSignal(a.page, 60_000), 'die Leitung steht geprueft (Signal)').toBe(true);
  await expect.poll(() => a.page.evaluate(() => (window as any).__p2p.peerSupportsDelivery((window as any).__raum)),
    { timeout: 30_000, message: 'die Vorstellung der Gegenseite ist angekommen' }).toBe(true);
  const gid = 'group-momente-4117';
  for (const [g, owner, member] of [[a, a.deviceId, b.deviceId], [b, a.deviceId, b.deviceId]] as const) {
    await g.page.evaluate(async ({ gid, owner, member }) => {
      const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
      saveGroupMeta({ id: gid, name: 'Familie', createdAt: new Date().toISOString() });
      saveGroupMembers(gid, [
        { deviceId: owner, displayName: 'Wanesa', role: 'owner' as const },
        { deviceId: member, displayName: 'Aras', role: 'member' as const },
      ]);
    }, { gid, owner, member });
  }
  return { a, b, raum, gid };
}


/** Posts photo moments the way `onSendMoment` sends them; returns ids + delivered flags. */
async function postPhotos(a: Geraet, gid: string, member: string, n: number, parallel: boolean) {
  return a.page.evaluate(async ({ gid, member, n, parallel }) => {
    const w = window as any;
    const { addOwnMoment, inlineMomentMedia, momentSmallForWire, sendingGroupIdOfMoment, addMomentPending, removeMomentPending } = await import('/src/app/lib/moments.ts');
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const photo = (i: number) => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const x = c.getContext('2d')!; x.fillStyle = `hsl(${i * 60},80%,50%)`; x.fillRect(0, 0, 640, 480);
      x.fillStyle = '#fff'; x.font = '80px sans-serif'; x.fillText(String(i), 300, 260);
      return c.toDataURL('image/jpeg', 0.8);
    };
    const one = async (i: number) => {
      const res: any = await addOwnMoment({
        authorDeviceId: me.deviceId, authorName: me.displayName, text: `Foto ${i}`, photo: photo(i),
        recipients: [{ deviceId: member, name: 'X' }], groupId: gid,
      });
      if (!res.done) return { id: null, why: `blocked ${res.blocked}` };
      const moment = res.done;
      const group = sendingGroupIdOfMoment(moment.id);
      const wire = await inlineMomentMedia(moment);
      if (!wire) return { id: moment.id, why: 'no wire', group };
      const small = await momentSmallForWire(moment);
      const out = await deliver('group-moment', { fromDeviceId: me.deviceId, anchors: [member] }, {
        acknowledges: (t: any) => w.__p2p.peerSupportsGroupAreaAck(t.roomId),
        send: (t: any, ack: string | null) => w.__p2p.sendMoment(t.room, wire, ack, small),
        ensure: () => {},
        park: (t: any, ack: string | null) => addMomentPending(t.roomId, { kind: 'post', momentId: moment.id, moment }, ack),
        unpark: (t: any) => { removeMomentPending(t.roomId, { kind: 'post', momentId: moment.id, moment }); },
        wake: () => {},
      });
      return { id: moment.id as string, delivered: !!out.delivered, out: JSON.stringify(out).slice(0, 200), group, small: !!small };
    };
    const out: any[] = [];
    if (parallel) out.push(...await Promise.all(Array.from({ length: n }, (_, i) => one(i))));
    else for (let i = 0; i < n; i++) out.push(await one(i));
    return out;
  }, { gid, member, n, parallel });
}

const have = (g: Geraet) => g.page.evaluate(async () => {
  const { loadMoments } = await import('/src/app/lib/moments.ts');
  return loadMoments().map((m: any) => ({ id: m.id, text: m.text, mediaId: m.mediaId ?? null, small: !!m.mediaSmall, waiting: m.mediaWaiting ?? null }));
});

for (const parallel of [false, true]) {
  test(`4117: five photos from the owner reach the member (${parallel ? 'at once' : 'one by one'})`, async ({ browser }) => {
    test.setTimeout(180_000);
    const { a, b, gid } = await aufbau(browser);
    const sent = await postPhotos(a, gid, b.deviceId, 5, parallel);
    console.log('4117 | owner sent', JSON.stringify(sent)); // eslint-disable-line no-console
    await new Promise((r) => setTimeout(r, 8000));
    console.log('4117 | member has', JSON.stringify(await have(b))); // eslint-disable-line no-console
    const back = await postPhotos(b, gid, a.deviceId, 1, false);
    console.log('4117 | member sent', JSON.stringify(back)); // eslint-disable-line no-console
    await new Promise((r) => setTimeout(r, 5000));
    console.log('4117 | owner has', JSON.stringify(await have(a))); // eslint-disable-line no-console
    const ids = new Set((await have(b)).map((m) => m.id));
    expect(sent.filter((s) => !ids.has(s.id)), 'every photo arrived at the member').toEqual([]);
    await a.ctx.close();
    await b.ctx.close();
  });
}

test('4117: five photos posted while the member is away arrive when the line is back', async ({ browser }) => {
  test.setTimeout(240_000);
  const { a, b, gid } = await aufbau(browser);
  for (const g of [a, b]) await g.page.evaluate(() => (window as any).__p2p.disconnect((window as any).__raum));
  await new Promise((r) => setTimeout(r, 2_000));
  const sent = await postPhotos(a, gid, b.deviceId, 5, false);
  console.log('4117 | owner parked', JSON.stringify(sent)); // eslint-disable-line no-console
  console.log('4117 | queue', await a.page.evaluate(async () => { const { loadMomentPending } = await import('/src/app/lib/moments.ts'); return JSON.stringify(loadMomentPending((window as any).__raum).map((i: any) => i.momentId)); })); // eslint-disable-line no-console
  for (const g of [b, a]) await g.page.evaluate(() => (window as any).__p2p.connect((window as any).__raum));
  expect(await warteSignal(a.page, 60_000), 'die Leitung steht wieder').toBe(true);
  const want = sent.map((s) => s.id);
  await expect.poll(async () => { const ids = new Set((await have(b)).map((m) => m.id)); return want.filter((id) => !ids.has(id)).length; },
    { timeout: 60_000, intervals: [1000], message: 'every parked photo arrived' }).toBe(0);
  await a.ctx.close();
  await b.ctx.close();
});
