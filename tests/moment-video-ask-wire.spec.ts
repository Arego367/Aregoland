/**
 * „Video laden" on a moment video, over the real wire with the REAL handlers on
 * both sides (3892b — a moment video never arrived after „laden").
 *
 * The author posts a video moment; the member's device gets the small version
 * (the still frame) and the original waits at the author (1490be). The member
 * says „Video laden" (`askMomentMedia` + the ask event, as the full view does);
 * the ask goes over the line, the author's handler answers with the original,
 * and the member's device files it — the moment then holds the video, nothing
 * waits any more.
 *
 * Harness from `kreis-echte-handler-wire.spec.ts` (own DB, WS shim, STUN only).
 * The author's post is sent as `use-calendar-sync-outbox.ts` `onSendMoment`
 * does (inline the bytes, the small version beside them, `sendMoment`).
 *
 * ON DEMAND, not in the gate.  Runs as:  npx playwright test tests/moment-video-ask-wire.spec.ts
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
const DB = `/tmp/aregoland-3892-${process.pid}.db`;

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
  page.on('console', (m) => { if (/moment|P2P/i.test(m.text())) console.log(`3892 ${name} | ${m.text().slice(0, 300)}`); }); // eslint-disable-line no-console
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/blank-3892', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-3892');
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
  const gid = 'group-momente-3892';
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

/** The author posts a video moment the way `onSendMoment` sends it. */
async function postVideo(a: Geraet, gid: string, member: string, videoChars: number): Promise<string> {
  return a.page.evaluate(async ({ gid, member, videoChars }) => {
    const w = window as any;
    const { addOwnMoment, inlineMomentMedia } = await import('/src/app/lib/moments.ts');
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const video = `data:video/mp4;base64,${'A'.repeat(videoChars)}`;
    const res: any = await addOwnMoment({
      authorDeviceId: me.deviceId, authorName: me.displayName, text: 'Video', video,
      recipients: [{ deviceId: member, name: 'Aras' }], groupId: gid,
    });
    if (!res.done) throw new Error(`addOwnMoment: ${res.blocked}`);
    const moment = res.done;
    const wire = await inlineMomentMedia(moment);
    // The still frame a real video gives (`makeMomentSmall`) — a JPEG, built by hand here.
    const small = { small: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==', originalBytes: Math.floor((videoChars * 3) / 4), kind: 'video' as const };
    const out = await deliver('group-moment', { fromDeviceId: me.deviceId, anchors: [member] }, {
      acknowledges: (t: any) => w.__p2p.peerSupportsGroupAreaAck(t.roomId),
      send: (t: any, ack: string | null) => w.__p2p.sendMoment(t.room, wire, ack, small),
      park: () => {},
      unpark: () => {},
      wake: () => {},
    });
    if (!out.delivered) throw new Error('post not delivered');
    return moment.id as string;
  }, { gid, member, videoChars });
}

const stand = (b: Geraet, id: string) => b.page.evaluate(async (id) => {
  const { loadMoments } = await import('/src/app/lib/moments.ts');
  const m: any = loadMoments().find((x: any) => x.id === id);
  return m ? { small: !!m.mediaSmall, waiting: m.mediaWaiting ?? null, kind: m.mediaKind ?? null, mediaId: m.mediaId ?? null } : null;
}, id);

for (const [label, chars] of [['2 MB', 2_800_000], ['30 MB', 40_000_000]] as const) {
  test(`3892: „Video laden" brings the original of a ${label} moment video`, async ({ browser }) => {
    test.setTimeout(300_000);
    const { a, b, gid } = await aufbau(browser);
    const id = await postVideo(a, gid, b.deviceId, chars);
    await expect.poll(async () => (await stand(b, id))?.waiting?.cause ?? null,
      { timeout: 30_000, message: 'die kleine Fassung liegt, das Original wartet' }).toBe('small');
    console.log('3892 | vor dem Laden', JSON.stringify(await stand(b, id))); // eslint-disable-line no-console
    await b.page.evaluate(async (id) => {
      const { askMomentMedia } = await import('/src/app/lib/moments.ts');
      const { MOMENT_MEDIA_ASK_EVENT } = await import('/src/app/lib/moment-media-receive.ts');
      if (!askMomentMedia(id)) throw new Error('ask not marked');
      window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_ASK_EVENT, { detail: { momentId: id } }));
    }, id);
    await expect.poll(async () => { const s = await stand(b, id); return s ? !s.small && !s.waiting : null; },
      { timeout: 240_000, intervals: [1000], message: 'das Original ist angekommen' }).toBe(true);
    await a.ctx.close();
    await b.ctx.close();
  });
}

test('3892: a transfer the line broke off is asked again when the line is back', async ({ browser }) => {
  test.setTimeout(300_000);
  const { a, b, gid } = await aufbau(browser);
  const id = await postVideo(a, gid, b.deviceId, 40_000_000);
  await expect.poll(async () => (await stand(b, id))?.waiting?.cause ?? null, { timeout: 30_000 }).toBe('small');
  await b.page.evaluate(async (id) => {
    const w = window as any;
    w.__fortschritt = 0;
    window.addEventListener('aregoland-moment-media-progress', (e: any) => { w.__fortschritt = e.detail.received; });
    const { askMomentMedia } = await import('/src/app/lib/moments.ts');
    const { MOMENT_MEDIA_ASK_EVENT } = await import('/src/app/lib/moment-media-receive.ts');
    askMomentMedia(id);
    window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_ASK_EVENT, { detail: { momentId: id } }));
  }, id);
  await expect.poll(() => b.page.evaluate(() => (window as any).__fortschritt), { timeout: 60_000 }).toBeGreaterThan(50);
  // The line breaks off in the middle — a phone locked, a network changed.
  for (const g of [a, b]) await g.page.evaluate(() => (window as any).__p2p.disconnect((window as any).__raum));
  await new Promise((r) => setTimeout(r, 2_000));
  for (const g of [b, a]) await g.page.evaluate(() => (window as any).__p2p.connect((window as any).__raum));
  expect(await warteSignal(a.page, 60_000), 'die Leitung steht wieder').toBe(true);
  await expect.poll(async () => { const s = await stand(b, id); return s ? !s.small && !s.waiting : null; },
    { timeout: 120_000, intervals: [1000], message: 'das Original kommt nach dem Abbruch doch an' }).toBe(true);
  await a.ctx.close();
  await b.ctx.close();
});

/**
 * 3892v: the receiver's JS heap while a ~50 MB original comes in — on the
 * Galaxy the WebView died of a V8 OOM (heap ~858 MB) before the first percent
 * showed. The receiver's CPU is slowed like a phone's (CDP throttling), so its
 * receive queue is as far behind the sender as there. Prints the peak; holds
 * that the heap stays under HEAP_BOUND_MB and the video arrives.
 */
const HEAP_BOUND_MB = Number(process.env.HEAP_BOUND_MB ?? '400');
test('3892v: a 50 MB original comes in without the receiver heap running away', async ({ browser }) => {
  test.setTimeout(600_000);
  const { a, b, gid } = await aufbau(browser);
  const id = await postVideo(a, gid, b.deviceId, 70_000_000);
  await expect.poll(async () => (await stand(b, id))?.waiting?.cause ?? null, { timeout: 60_000 }).toBe('small');
  const cdp = await b.page.context().newCDPSession(b.page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU_RATE ?? '6') });
  let peak = 0;
  let firstProgressAt = 0;
  const startedAt = Date.now();
  await b.page.evaluate(() => {
    const w = window as any;
    w.__fortschritt = 0;
    window.addEventListener('aregoland-moment-media-progress', (e: any) => { w.__fortschritt = e.detail.received; });
  });
  await b.page.evaluate(async (id) => {
    const { askMomentMedia } = await import('/src/app/lib/moments.ts');
    const { MOMENT_MEDIA_ASK_EVENT } = await import('/src/app/lib/moment-media-receive.ts');
    askMomentMedia(id);
    window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_ASK_EVENT, { detail: { momentId: id } }));
  }, id);
  let done = false;
  while (!done && Date.now() - startedAt < 540_000) {
    const { usedSize } = await cdp.send('Runtime.getHeapUsage') as { usedSize: number };
    peak = Math.max(peak, usedSize);
    if (!firstProgressAt && (await b.page.evaluate(() => (window as any).__fortschritt)) > 0) firstProgressAt = Date.now();
    const s = await stand(b, id);
    done = !!s && !s.small && !s.waiting;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log(`3892v | heap peak ${(peak / 1048576).toFixed(0)} MB, first chunk after ${firstProgressAt ? ((firstProgressAt - startedAt) / 1000).toFixed(0) : '-'} s, arrived ${done} after ${((Date.now() - startedAt) / 1000).toFixed(0)} s`); // eslint-disable-line no-console
  expect(done, 'das Original ist angekommen').toBe(true);
  expect(peak / 1048576, 'receiver heap peak in MB').toBeLessThan(HEAP_BOUND_MB);
  await a.ctx.close();
  await b.ctx.close();
});
