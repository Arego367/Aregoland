/**
 * The circle receipt over the real wire (Card 0.56/0.57, 1758i — P16).
 *
 * Two rows stand on the receipt since 1758e: `group-message` and `group-file`.
 * Until this run the promise hung on a source-text hold that read both sides
 * out of the same file. Here it is driven: real browser contexts, a real
 * signaling server, a verified Signal line, and the capability
 * `groupAckCapable` CARRIED by the real handshake — never set by the run.
 *
 * What it measures, per path:
 *
 *  1. Circle text, the member acknowledges → the sender's entry is gone.
 *  2. Counter-check: the member's echo switched off → the entry stays. Without
 *     it, „gone" above could mean the entry never stayed in the first place.
 *  3. Circle file, STREAM receive path (sender announces `size`), both ways.
 *  4. Circle file, BUFFERED receive path (a sender without `size`), both ways.
 *     Which path the receiver took is measured, not assumed: its
 *     `beginStreamingFile` is counted.
 *  5. The end form of 1758h over the wire: a member on an app version before
 *     1758 (its handshake does not announce `groupAckCapable`, it echoes
 *     nothing). The sender reads „does not acknowledge" from the line, parks
 *     upfront, and the door clears the entry once the line took the bytes —
 *     queue empty, text and file arrived exactly once.
 *  6. Circle areas and moments (1758l): a pinboard entry and a moment (without
 *     and with media, the second reaches the chunk path) — the receipt `pkt_ack`
 *     on the door's id clears the entry; with the member's packet echo off it
 *     stays; towards a member before 1758l (handshake without
 *     `groupAreaAckCapable`, no echo) the door clears after sending.
 *  7. The circle timeline (1758m): a `meta_updated` through the door as
 *     `dispatchGroupEvent` sends it — `pkt_ack` clears; packet echo off: stays;
 *     member before 1758m (handshake without `groupTimelineAckCapable`, no
 *     echo): the door clears after sending.
 *
 * Not driven, copied: the send wiring from `App.tsx` (`sendP2PMessage` and
 * `sendP2PFile`, circle branches) and the two lines of `onDeliveryAck` from
 * `use-p2p-handlers.ts` that clear the queues. The run sends without the full
 * app. If those change, change them here too — `kreis-haltbarkeit.smoke.mjs`
 * holds that the callers pass `acknowledges` and `unpark`.
 *
 * Also stubbed: the receiver's handlers. The circle-text stand-in files into
 * the real history (since 2013 only the history's `yes` carries a receipt);
 * the area, moment and timeline stand-ins answer „filed". Whether the REAL
 * handlers file (member check, history write, full storage) is measured by
 * `kreis-echte-handler-wire.spec.ts`; what is measured here is that a filed
 * circle packet makes its way back and clears the sender's entry.
 *
 * Harness from `tests/kreis-abschuss-wire.spec.ts` (own DB, WS shim, STUN
 * only); the port is ALLOCATED (`signaling-server/test-port.mjs`).
 *
 * ON DEMAND, not in the gate.
 *
 * Runs as:  npm run test:kreis-quittung-wire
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
const DB = `/tmp/aregoland-1758-${process.pid}.db`;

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

/** How the member behaves — every variant is a real app build, not a flag the sender reads. */
type Gegenseite =
  /** Today's app: announces `groupAckCapable`, echoes circle receipts. */
  | 'heute'
  /** Today's app with only the echo frame switched off — the counter-check. */
  | 'echo-aus'
  /** An app before 1758: does not announce the capability, echoes nothing. */
  | 'vor-1758'
  /** Today's app with only the packet echo (`pkt_ack`) switched off — the 1758l counter-check. */
  | 'pkt-echo-aus'
  /** An app between 1758 and 1758l: acknowledges circle text and file, echoes nothing for areas and moments. */
  | 'vor-1758l'
  /** An app between 1758l and 1758m: acknowledges areas and moments, echoes nothing for the timeline. */
  | 'vor-1758m';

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
  await page.route('**/blank-1758', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-1758');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/**
 * Bring up a P2PManager in one pair room. `gegenseite` shapes the RECEIVER; the
 * sender is always today's app. `ohneGroesse` makes the sender announce a
 * circle file without `size` — a sender before 879, the only way to reach the
 * receiver's buffered path.
 */
async function verdrahte(
  g: Geraet,
  peer: { deviceId: string; room: string },
  opts: { gegenseite?: Gegenseite; ohneGroesse?: boolean } = {},
): Promise<void> {
  await g.page.evaluate(async ({ peer, gegenseite, ohneGroesse }) => {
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
    w.__empfangen = [];
    w.__acks = [];
    w.__echos = 0;
    w.__strom = 0;
    w.__pktEchos = 0;
    w.__pktAcks = [];

    // THE RECEIVER'S VARIANT — at the bytes, not at a flag the sender could read.
    if (gegenseite === 'echo-aus' || gegenseite === 'vor-1758') {
      // The one frame that carries a receipt back (`msg_ack`). Everything
      // before it — filing, the receipt memory — stays as it is.
      p2p.sendDeliveryAck = async () => { w.__echos++; };
    }
    if (gegenseite === 'vor-1758m') {
      // Echoes areas and moments, but not timeline events: the timeline handler
      // gives no verdict a receipt could go out on, as in a version before 1758m.
      const origCb = p2p.onGroupEvent.bind(p2p);
      p2p.onGroupEvent = (cb: any) => origCb((rid: string, evt: any) => { cb(rid, evt); return { filed: 'not-yet', why: 'vor 1758m' }; });
      const orig = p2p.encryptForRelay.bind(p2p);
      p2p.encryptForRelay = (c: any, plaintext: string, appType?: string) => {
        if (appType === 'id') {
          const o = JSON.parse(plaintext);
          delete o.groupTimelineAckCapable;
          plaintext = JSON.stringify(o);
        }
        return orig(c, plaintext, appType);
      };
    }
    if (gegenseite === 'pkt-echo-aus' || gegenseite === 'vor-1758l') {
      p2p.sendPacketAck = async () => { w.__pktEchos++; };
    }
    if (gegenseite === 'vor-1758l') {
      const orig = p2p.encryptForRelay.bind(p2p);
      p2p.encryptForRelay = (c: any, plaintext: string, appType?: string) => {
        if (appType === 'id') {
          const o = JSON.parse(plaintext);
          delete o.groupAreaAckCapable;
          plaintext = JSON.stringify(o);
        }
        return orig(c, plaintext, appType);
      };
    }
    if (gegenseite === 'vor-1758') {
      // The handshake of a version before 1758 has no `groupAckCapable`. Taken
      // out of the plaintext before it is encrypted, so the sender reads the
      // capability off the line exactly as it would from that version.
      const orig = p2p.encryptForRelay.bind(p2p);
      p2p.encryptForRelay = (c: any, plaintext: string, appType?: string) => {
        if (appType === 'id') {
          const o = JSON.parse(plaintext);
          delete o.groupAckCapable;
          plaintext = JSON.stringify(o);
        }
        return orig(c, plaintext, appType);
      };
    }
    if (ohneGroesse) {
      const orig = p2p.encryptForConn.bind(p2p);
      p2p.encryptForConn = (c: any, plaintext: string, appType?: string) => {
        if (plaintext.includes('"_t":"group_file_start"')) {
          const o = JSON.parse(plaintext);
          delete o.size;
          plaintext = JSON.stringify(o);
        }
        return orig(c, plaintext, appType);
      };
    }
    // Which receive path a circle file took — counted, not assumed.
    const origStrom = p2p.beginStreamingFile.bind(p2p);
    p2p.beginStreamingFile = (c: any, parsed: any) => { w.__strom++; return origStrom(c, parsed); };

    // The receiver's circle handler: filed. (Stubbed — see the head of the run.)
    // 1758l: the area and moment handlers — stubbed as „filed" like the circle one.
    p2p.onPinboardPost((rid: string, msg: any) => { w.__empfangen.push({ rid, id: msg.entry?.id }); return { filed: 'yes' }; });
    p2p.onMomentPost((rid: string, m: any) => { w.__empfangen.push({ rid, id: m.id, medien: !!m.photo }); return { filed: 'yes' }; });
    // 1758m: the timeline handler — stubbed as „filed" like the others.
    p2p.onGroupEvent((rid: string, evt: any) => { w.__empfangen.push({ rid, id: `evt:${evt.groupMeta?.name ?? evt.action}` }); return { filed: 'yes' }; });
    // The line from `use-p2p-handlers.ts` (`manager.onPacketAck`) that clears the circle queues.
    p2p.onPacketAck(async (rid: string, ids: string[]) => {
      w.__pktAcks.push({ rid, ids });
      const { removeCirclePendingByAckIds } = await import('/src/app/lib/circle-receipt-queues.ts');
      removeCirclePendingByAckIds(rid, ids);
    });
    // 2013: filed through the real history store — only the store's yes carries a receipt.
    p2p.onGroupMessage(async (rid: string, msg: any) => {
      w.__empfangen.push({ rid, id: msg.senderMsgId, datei: !!(msg.fileBlob || msg.fileData) });
      { const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts'); const id = msg.senderMsgId ?? `t-${Date.now()}-${Math.random()}`; return receiptFromWrite(saveHistory(msg.groupId, [...loadHistory(msg.groupId), { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id); }
    });
    // Exactly the two lines from `use-p2p-handlers.ts` (`manager.onDeliveryAck`)
    // that clear the queues — copied, because this run sends without the app.
    p2p.onDeliveryAck(async (rid: string, ids: string[]) => {
      w.__acks.push({ rid, ids });
      const { removePendingMessages, removePendingFiles } = await import('/src/app/lib/chats.ts');
      removePendingMessages(rid, ids);
      return await removePendingFiles(rid, ids);
    });
    w.__p2p = p2p;
    w.__raum = peer.room;
    p2p.connect(peer.room);
  }, { peer, gegenseite: opts.gegenseite ?? 'heute', ohneGroesse: opts.ohneGroesse ?? false });
}

async function warteSignal(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__raum) === 'signal');
    if (ok) return true;
    await sleep(200);
  }
  return false;
}

/** Sender + one member, a verified line, a circle with that member. */
async function baueAufbau(browser: Browser, tag: string, opts: { gegenseite?: Gegenseite; ohneGroesse?: boolean } = {}) {
  const a = await createGeraet(browser, `Absender-${tag}`);
  const b = await createGeraet(browser, `Mitglied-${tag}`);
  const raum = await a.page.evaluate(async ({ me, other }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(me, other);
  }, { me: a.deviceId, other: b.deviceId });
  await verdrahte(b, { deviceId: a.deviceId, room: raum }, { gegenseite: opts.gegenseite });
  await verdrahte(a, { deviceId: b.deviceId, room: raum }, { ohneGroesse: opts.ohneGroesse });
  expect(await warteSignal(a.page, 60_000), 'die Leitung steht geprueft (Signal)').toBe(true);
  const gid = `group-kreis-1758-${tag}`; // 2013: a storable circle id — the receipt now hangs on the real store
  await a.page.evaluate(async ({ gid, member }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    saveGroupMeta({ id: gid, name: 'Quittungs-Kreis', createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: member, displayName: 'Mitglied', role: 'member' as const }]);
  }, { gid, member: b.deviceId });
  // The capability is read off the line once the handshake is through — wait
  // for the introduction rather than race it.
  await expect.poll(() => a.page.evaluate(() => (window as any).__p2p.peerSupportsDelivery((window as any).__raum)),
    { timeout: 30_000, message: 'die Vorstellung der Gegenseite ist angekommen' }).toBe(true);
  return { a, b, raum, gid };
}

/** The circle text, line for line from `App.tsx` `sendP2PMessage` (circle branch). */
async function sendeKreisText(page: Page, gid: string, msgId: string) {
  return page.evaluate(async ({ gid, msgId }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { buildGroupRecipients } = await import('/src/app/lib/app-helpers.ts');
    const { savePendingMessage, removePendingMessages } = await import('/src/app/lib/chats.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const members = loadGroupMembers(gid);
    const recipients = buildGroupRecipients(me.deviceId, members);
    const text = 'Hallo Kreis';
    const gruppe = { groupId: gid, msgId, text, senderDeviceId: me.deviceId, senderName: me.displayName, members };
    const out = await deliver('group-message',
      { fromDeviceId: me.deviceId, anchors: recipients.map((r: any) => r.deviceId), receiptId: msgId },
      {
        acknowledges: (t: any) => w.__p2p.peerSupportsGroupAck(t.roomId),
        send: async (t: any) => {
          const r = await w.__p2p.sendGroupText({ ...gruppe, perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
          return r[0]?.delivered === true;
        },
        park: (t: any) => savePendingMessage(t.roomId, msgId, text, gid),
        unpark: (t: any) => { removePendingMessages(t.roomId, [msgId]); },
        wake: () => { /* Weck-Ruf: hier ohne Server */ },
      });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length, pending: out.pendingDeviceIds.length };
  }, { gid, msgId });
}

/** The circle file, line for line from `App.tsx` `sendP2PFile` (circle branch). */
async function sendeKreisDatei(page: Page, gid: string, msgId: string) {
  return page.evaluate(async ({ gid, msgId }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { buildGroupRecipients } = await import('/src/app/lib/app-helpers.ts');
    const { savePendingFile, removePendingFiles } = await import('/src/app/lib/chats.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const members = loadGroupMembers(gid);
    const recipients = buildGroupRecipients(me.deviceId, members);
    // Several chunks, so both paths really assemble.
    const blob = new Blob([new Uint8Array(200 * 1024).map((_, i) => i % 251)], { type: 'image/jpeg' });
    const gruppe = {
      groupId: gid, msgId, fileData: blob, fileName: 'foto.jpg', fileMime: 'image/jpeg',
      senderDeviceId: me.deviceId, senderName: me.displayName, members,
    };
    const geparkt = { mediaId: `media-${msgId}`, fileName: 'foto.jpg', fileMime: 'image/jpeg', groupId: gid };
    const out = await deliver('group-file',
      { fromDeviceId: me.deviceId, anchors: recipients.map((r: any) => r.deviceId), receiptId: msgId },
      {
        acknowledges: (t: any) => !!geparkt && w.__p2p.peerSupportsGroupAck(t.roomId),
        send: async (t: any) => {
          const r = await w.__p2p.sendGroupFile({ ...gruppe, perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
          return r[0]?.delivered === true;
        },
        park: async (t: any) => { await savePendingFile(t.roomId, { msgId, ...geparkt }); return true; },
        unpark: async (t: any) => { await removePendingFiles(t.roomId, [msgId]); },
        wake: () => { /* Weck-Ruf: hier ohne Server */ },
      });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length, pending: out.pendingDeviceIds.length };
  }, { gid, msgId });
}

async function liegtText(page: Page, raum: string, msgId: string): Promise<boolean> {
  return page.evaluate(async ({ raum, msgId }) => {
    const { loadPendingMessages } = await import('/src/app/lib/chats.ts');
    return loadPendingMessages(raum).some((m: any) => m.msgId === msgId);
  }, { raum, msgId });
}

async function liegtDatei(page: Page, raum: string, msgId: string): Promise<boolean> {
  return page.evaluate(async ({ raum, msgId }) => {
    const { loadPendingFiles } = await import('/src/app/lib/chats.ts');
    return (await loadPendingFiles(raum)).some((f: any) => f.msgId === msgId);
  }, { raum, msgId });
}

const angekommen = (g: Geraet, msgId: string) =>
  g.page.evaluate((id) => (window as any).__empfangen.filter((e: any) => e.id === id).length, msgId);
const quittungenFuer = (g: Geraet, msgId: string) =>
  g.page.evaluate((id) => (window as any).__acks.filter((x: any) => x.ids.includes(id)).length, msgId);
const faehigkeit = (g: Geraet) =>
  g.page.evaluate(() => (window as any).__p2p.peerSupportsGroupAck((window as any).__raum));

async function schliesse(...gs: Geraet[]) { for (const g of gs) await g.ctx.close(); }

// ── 1 + 2: circle text ──────────────────────────────────────────────────────

test('1758i Kreis-Text: die Quittung kommt ueber die Leitung zurueck und raeumt den Eintrag', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'text');
  expect(await faehigkeit(a), 'groupAckCapable kam mit dem echten Handshake').toBe(true);

  const msgId = 'msg-1758-text';
  const out = await sendeKreisText(a.page, gid, msgId);
  expect(out.delivered, 'die Leitung hat den Kreis-Text genommen').toBe(true);
  expect(out.parked, 'vorgemerkt und NICHT von der Tuer ausgetragen — die Quittung soll raeumen').toBe(1);

  await expect.poll(() => angekommen(b, msgId), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => liegtText(a.page, raum, msgId),
    { timeout: 15_000, message: 'die Quittung raeumt den Eintrag' }).toBe(false);
  const acks = await quittungenFuer(a, msgId);
  // eslint-disable-next-line no-console
  console.log(`1758i | Kreis-Text: angekommen=1 Quittungen=${acks} Warteschlange=0`);
  expect(acks, 'geraeumt hat eine msg_ack auf genau diese msgId').toBeGreaterThanOrEqual(1);
  await schliesse(a, b);
});

test('1758i Kreis-Text GEGENPROBE: Echo aus — der Eintrag liegt weiter', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'text-aus', { gegenseite: 'echo-aus' });
  expect(await faehigkeit(a), 'die Gegenseite sagt weiter, sie quittiere — nur das Echo fehlt').toBe(true);

  const msgId = 'msg-1758-text-aus';
  const out = await sendeKreisText(a.page, gid, msgId);
  expect(out.delivered && out.parked === 1).toBe(true);
  await expect.poll(() => angekommen(b, msgId), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => b.page.evaluate(() => (window as any).__echos), { timeout: 15_000,
    message: 'die Gegenseite HAETTE quittiert — der Rahmen ist nur ausgeknipst' }).toBeGreaterThanOrEqual(1);
  // Laenger als die Quittungs-Frist fuer Text (6 s).
  await sleep(8_000);
  const liegt = await liegtText(a.page, raum, msgId);
  // eslint-disable-next-line no-console
  console.log(`1758i | Kreis-Text, Echo aus: angekommen=1 Quittungen=${await quittungenFuer(a, msgId)} liegt=${liegt}`);
  expect(await quittungenFuer(a, msgId)).toBe(0);
  expect(liegt, 'ohne Echo verschwindet nichts').toBe(true);
  await schliesse(a, b);
});

// ── 3 + 4: circle file, both receive paths ──────────────────────────────────

for (const weg of ['strom', 'gepuffert'] as const) {
  test(`1758i Kreis-Datei (${weg}): die Quittung kommt zurueck und raeumt den Eintrag`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { a, b, raum, gid } = await baueAufbau(browser, `datei-${weg}`, { ohneGroesse: weg === 'gepuffert' });
    expect(await faehigkeit(a)).toBe(true);

    const msgId = `msg-1758-datei-${weg}`;
    const out = await sendeKreisDatei(a.page, gid, msgId);
    expect(out.delivered && out.parked === 1, 'genommen und vorgemerkt, nicht ausgetragen').toBe(true);
    await expect.poll(() => angekommen(b, msgId), { timeout: 30_000 }).toBe(1);
    const strom = await b.page.evaluate(() => (window as any).__strom);
    expect(strom, `der Empfaenger nahm den ${weg === 'strom' ? 'Strom' : 'gepufferten'}-Weg`).toBe(weg === 'strom' ? 1 : 0);
    await expect.poll(() => liegtDatei(a.page, raum, msgId),
      { timeout: 30_000, message: 'die Datei-Quittung raeumt den Eintrag' }).toBe(false);
    const acks = await quittungenFuer(a, msgId);
    // eslint-disable-next-line no-console
    console.log(`1758i | Kreis-Datei ${weg}: Strom-Aufrufe=${strom} Quittungen=${acks} Warteschlange=0`);
    expect(acks).toBeGreaterThanOrEqual(1);
    await schliesse(a, b);
  });

  test(`1758i Kreis-Datei (${weg}) GEGENPROBE: Echo aus — der Eintrag liegt weiter`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { a, b, raum, gid } = await baueAufbau(browser, `datei-${weg}-aus`,
      { gegenseite: 'echo-aus', ohneGroesse: weg === 'gepuffert' });
    const msgId = `msg-1758-datei-${weg}-aus`;
    const out = await sendeKreisDatei(a.page, gid, msgId);
    expect(out.delivered && out.parked === 1).toBe(true);
    await expect.poll(() => angekommen(b, msgId), { timeout: 30_000 }).toBe(1);
    expect(await b.page.evaluate(() => (window as any).__strom)).toBe(weg === 'strom' ? 1 : 0);
    await expect.poll(() => b.page.evaluate(() => (window as any).__echos), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await sleep(6_000);
    const liegt = await liegtDatei(a.page, raum, msgId);
    // eslint-disable-next-line no-console
    console.log(`1758i | Kreis-Datei ${weg}, Echo aus: Quittungen=${await quittungenFuer(a, msgId)} liegt=${liegt}`);
    expect(await quittungenFuer(a, msgId)).toBe(0);
    expect(liegt, 'ohne Echo verschwindet das Foto nicht aus der Warteschlange').toBe(true);
    await schliesse(a, b);
  });
}

// ── 5: the end form of 1758h against a member before 1758 ───────────────────

test('1758h Gegenseite vor 1758: Merkmal fehlt am Draht, die Tuer traegt nach dem Senden aus', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'alt', { gegenseite: 'vor-1758' });
  expect(await faehigkeit(a), 'die alte Gegenseite sagt am Draht: keine Kreis-Quittung').toBe(false);

  const textId = 'msg-1758-alt-text';
  const t = await sendeKreisText(a.page, gid, textId);
  expect(t.delivered, 'genommen').toBe(true);
  expect(t.parked, 'nach gelungenem Senden von der Tuer ausgetragen').toBe(0);
  expect(await liegtText(a.page, raum, textId), 'die Warteschlange ist leer — kein Nachsenden bei jedem Verbinden').toBe(false);
  await expect.poll(() => angekommen(b, textId), { timeout: 15_000 }).toBe(1);

  const dateiId = 'msg-1758-alt-datei';
  const d = await sendeKreisDatei(a.page, gid, dateiId);
  expect(d.delivered && d.parked === 0).toBe(true);
  expect(await liegtDatei(a.page, raum, dateiId)).toBe(false);
  await expect.poll(() => angekommen(b, dateiId), { timeout: 30_000 }).toBe(1);

  await sleep(3_000);
  // eslint-disable-next-line no-console
  console.log(`1758h | vor 1758: Text angekommen=${await angekommen(b, textId)} Datei angekommen=${await angekommen(b, dateiId)} Warteschlange=0 Quittungen=${await quittungenFuer(a, textId) + await quittungenFuer(a, dateiId)}`);
  expect(await angekommen(b, textId), 'genau einmal').toBe(1);
  expect(await angekommen(b, dateiId), 'genau einmal').toBe(1);
  await schliesse(a, b);
});

// ── 6: circle areas and moments (1758l) ─────────────────────────────────────

/** A pinboard entry, line for line from `use-calendar-sync-outbox.ts` `onSendPinboard`. */
async function sendePinnwand(page: Page, gid: string, member: string, id: string) {
  return page.evaluate(async ({ gid, member, id }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { addPinboardPending, removePinboardPending } = await import('/src/app/lib/pinboard.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const at = new Date().toISOString();
    const entry = { id, groupId: gid, authorDeviceId: me.deviceId, authorName: me.displayName, text: 'Hallo Pinnwand', createdAt: at, updatedAt: at };
    const msg = { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry };
    const out = await deliver('group-area', { fromDeviceId: me.deviceId, anchors: [member] }, {
      acknowledges: (t: any) => w.__p2p.peerSupportsGroupAreaAck(t.roomId),
      send: (t: any, ack: string | null) => w.__p2p.sendPinboard(t.room, ack ? { ...msg, _ob: ack } : msg),
      park: (t: any, ack: string | null) => { addPinboardPending(t.roomId, entry, ack); },
      unpark: (t: any) => { removePinboardPending(t.roomId, entry.id, entry.updatedAt); },
      wake: () => { /* Weck-Ruf: hier ohne Server */ },
    });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length };
  }, { gid, member, id });
}

/** A moment, line for line from `onSendMoment` — `mitMedien` sends a photo, i.e. the chunk path. */
async function sendeMoment(page: Page, gid: string, member: string, id: string, mitMedien: boolean) {
  return page.evaluate(async ({ gid, member, id, mitMedien }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { addMomentPending, removeMomentPending } = await import('/src/app/lib/moments.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const at = new Date().toISOString();
    const moment: any = { id, groupId: gid, authorDeviceId: me.deviceId, authorName: me.displayName, text: 'Moment', recipients: [member], createdAt: at, updatedAt: at };
    const wire = mitMedien ? { ...moment, photo: 'data:image/jpeg;base64,' + 'A'.repeat(40_000) } : moment;
    const out = await deliver('group-moment', { fromDeviceId: me.deviceId, anchors: [member] }, {
      acknowledges: (t: any) => w.__p2p.peerSupportsGroupAreaAck(t.roomId),
      send: (t: any, ack: string | null) => w.__p2p.sendMoment(t.room, wire, ack),
      park: (t: any, ack: string | null) => { addMomentPending(t.roomId, { kind: 'post', momentId: id, moment }, ack); },
      unpark: (t: any) => { removeMomentPending(t.roomId, { kind: 'post', momentId: id, moment }); },
      wake: () => { /* Weck-Ruf: hier ohne Server */ },
    });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length };
  }, { gid, member, id, mitMedien });
}

async function liegtBereich(page: Page, raum: string, id: string): Promise<boolean> {
  return page.evaluate(async ({ raum, id }) => {
    const { loadPinboardPending } = await import('/src/app/lib/pinboard.ts');
    const { loadMomentPending } = await import('/src/app/lib/moments.ts');
    return loadPinboardPending(raum).some((e: any) => e.id === id) || loadMomentPending(raum).some((m: any) => m.momentId === id);
  }, { raum, id });
}

const bereichsFaehigkeit = (g: Geraet) =>
  g.page.evaluate(() => (window as any).__p2p.peerSupportsGroupAreaAck((window as any).__raum));
const pktQuittungen = (g: Geraet) => g.page.evaluate(() => (window as any).__pktAcks.length);

test('1758l Pinnwand und Moment: pkt_ack kommt ueber die Leitung zurueck und raeumt', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'bereich');
  expect(await bereichsFaehigkeit(a), 'groupAreaAckCapable kam mit dem echten Handshake').toBe(true);
  const faelle: Array<[string, () => Promise<{ delivered: boolean; parked: number }>]> = [
    ['pin-1758l', () => sendePinnwand(a.page, gid, b.deviceId, 'pin-1758l')],
    ['mom-1758l', () => sendeMoment(a.page, gid, b.deviceId, 'mom-1758l', false)],
    ['mom-1758l-foto', () => sendeMoment(a.page, gid, b.deviceId, 'mom-1758l-foto', true)],
  ];
  for (const [id, sende] of faelle) {
    const out = await sende();
    expect(out.delivered && out.parked === 1, `${id}: genommen, vorgemerkt, nicht ausgetragen`).toBe(true);
    await expect.poll(() => angekommen(b, id), { timeout: 15_000 }).toBe(1);
    await expect.poll(() => liegtBereich(a.page, raum, id), { timeout: 15_000, message: `${id}: die Quittung raeumt` }).toBe(false);
  }
  const acks = await pktQuittungen(a);
  // eslint-disable-next-line no-console
  console.log(`1758l | Pinnwand + Moment + Moment mit Foto: angekommen=3 pkt_ack=${acks} Warteschlange=0`);
  expect(acks).toBeGreaterThanOrEqual(3);
  await schliesse(a, b);
});

test('1758l GEGENPROBE: Paket-Echo aus — Pinnwand und Moment liegen weiter', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'bereich-aus', { gegenseite: 'pkt-echo-aus' });
  expect(await bereichsFaehigkeit(a)).toBe(true);
  expect((await sendePinnwand(a.page, gid, b.deviceId, 'pin-aus')).parked).toBe(1);
  expect((await sendeMoment(a.page, gid, b.deviceId, 'mom-aus', true)).parked).toBe(1);
  await expect.poll(() => angekommen(b, 'pin-aus'), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => angekommen(b, 'mom-aus'), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => b.page.evaluate(() => (window as any).__pktEchos), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await sleep(6_000);
  const pin = await liegtBereich(a.page, raum, 'pin-aus');
  const mom = await liegtBereich(a.page, raum, 'mom-aus');
  // eslint-disable-next-line no-console
  console.log(`1758l | Echo aus: pkt_ack=${await pktQuittungen(a)} Pinnwand liegt=${pin} Moment liegt=${mom}`);
  expect(await pktQuittungen(a)).toBe(0);
  expect(pin && mom, 'ohne Echo verschwindet nichts').toBe(true);
  await schliesse(a, b);
});

test('1758l Gegenseite vor 1758l: Merkmal fehlt am Draht, die Tuer traegt nach dem Senden aus', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'bereich-alt', { gegenseite: 'vor-1758l' });
  expect(await bereichsFaehigkeit(a), 'die Gegenseite sagt am Draht: keine Bereichs-Quittung').toBe(false);
  expect(await faehigkeit(a), 'Gegenprobe: die Kreis-Quittung (Text/Datei) meldet sie weiter').toBe(true);
  const p = await sendePinnwand(a.page, gid, b.deviceId, 'pin-alt');
  const m = await sendeMoment(a.page, gid, b.deviceId, 'mom-alt', true);
  expect(p.delivered && p.parked === 0 && m.delivered && m.parked === 0, 'genommen und von der Tuer ausgetragen').toBe(true);
  expect(await liegtBereich(a.page, raum, 'pin-alt') || await liegtBereich(a.page, raum, 'mom-alt')).toBe(false);
  await expect.poll(() => angekommen(b, 'pin-alt'), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => angekommen(b, 'mom-alt'), { timeout: 15_000 }).toBe(1);
  // eslint-disable-next-line no-console
  console.log(`1758l | vor 1758l: Pinnwand angekommen=1 Moment angekommen=1 Warteschlange=0 pkt_ack=${await pktQuittungen(a)}`);
  await schliesse(a, b);
});

// ── 7: the circle timeline (1758m) ──────────────────────────────────────────

/** A timeline event, line for line from `App.tsx` `dispatchGroupEvent`. */
async function sendeLebenslauf(page: Page, gid: string, member: string, name: string) {
  return page.evaluate(async ({ gid, member, name }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { addGroupEventPending, removeGroupEventPending, groupEventKey } = await import('/src/app/lib/group-event-pending.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const evt = { _t: 'group_event', groupId: gid, action: 'meta_updated', groupMeta: { name },
                  senderDeviceId: me.deviceId, senderName: me.displayName, ts: new Date().toISOString() };
    const out = await deliver('group-timeline', { fromDeviceId: me.deviceId, anchors: [member] }, {
      acknowledges: (t: any) => w.__p2p.peerSupportsGroupTimelineAck(t.roomId),
      ensure: (t: any) => w.__p2p.connect(t.roomId),
      park: (t: any, ack: string | null) => addGroupEventPending(t.roomId, t.deviceId, evt as any, ack),
      unpark: (t: any) => removeGroupEventPending(t.roomId, groupEventKey(evt as any)),
      send: async (t: any, ack: string | null) => {
        const r = await w.__p2p.sendGroupEvent({ evt: ack ? { ...evt, _ob: ack } : evt, perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
        return r[0]?.delivered === true;
      },
      wake: () => { /* Weck-Ruf: hier ohne Server */ },
    });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length };
  }, { gid, member, name });
}

async function liegtLebenslauf(page: Page, raum: string, gid: string): Promise<boolean> {
  return page.evaluate(async ({ raum, gid }) => {
    const { loadGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
    return loadGroupEventPending(raum).some((q: any) => q.evt.groupId === gid && q.evt.action === 'meta_updated');
  }, { raum, gid });
}

const lebenslaufFaehigkeit = (g: Geraet) =>
  g.page.evaluate(() => (window as any).__p2p.peerSupportsGroupTimelineAck((window as any).__raum));

test('1758m Kreis-Lebenslauf: pkt_ack kommt ueber die Leitung zurueck und raeumt', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'lebenslauf');
  expect(await lebenslaufFaehigkeit(a), 'groupTimelineAckCapable kam mit dem echten Handshake').toBe(true);
  const out = await sendeLebenslauf(a.page, gid, b.deviceId, 'Neuer Name');
  expect(out.delivered && out.parked === 1, 'genommen, vorgemerkt, nicht ausgetragen').toBe(true);
  await expect.poll(() => angekommen(b, 'evt:Neuer Name'), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => liegtLebenslauf(a.page, raum, gid), { timeout: 15_000, message: 'die Quittung raeumt' }).toBe(false);
  // eslint-disable-next-line no-console
  console.log(`1758m | Lebenslauf: angekommen=1 pkt_ack=${await pktQuittungen(a)} Warteschlange=0`);
  expect(await pktQuittungen(a)).toBeGreaterThanOrEqual(1);
  await schliesse(a, b);
});

test('1758m GEGENPROBE: Paket-Echo aus — das Ereignis liegt weiter', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'lebenslauf-aus', { gegenseite: 'pkt-echo-aus' });
  expect(await lebenslaufFaehigkeit(a)).toBe(true);
  expect((await sendeLebenslauf(a.page, gid, b.deviceId, 'Aus')).parked).toBe(1);
  await expect.poll(() => angekommen(b, 'evt:Aus'), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => b.page.evaluate(() => (window as any).__pktEchos), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await sleep(6_000);
  const liegt = await liegtLebenslauf(a.page, raum, gid);
  // eslint-disable-next-line no-console
  console.log(`1758m | Echo aus: pkt_ack=${await pktQuittungen(a)} liegt=${liegt}`);
  expect(await pktQuittungen(a)).toBe(0);
  expect(liegt, 'ohne Echo verschwindet das Ereignis nicht').toBe(true);
  await schliesse(a, b);
});

test('1758m Gegenseite vor 1758m: Merkmal fehlt am Draht, die Tuer traegt nach dem Senden aus', async ({ browser }) => {
  test.setTimeout(120_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'lebenslauf-alt', { gegenseite: 'vor-1758m' });
  expect(await lebenslaufFaehigkeit(a), 'die Gegenseite sagt am Draht: keine Lebenslauf-Quittung').toBe(false);
  expect(await bereichsFaehigkeit(a), 'Gegenprobe: die Bereichs-Quittung meldet sie weiter').toBe(true);
  const out = await sendeLebenslauf(a.page, gid, b.deviceId, 'Alt');
  expect(out.delivered && out.parked === 0, 'genommen und von der Tuer ausgetragen').toBe(true);
  expect(await liegtLebenslauf(a.page, raum, gid)).toBe(false);
  await expect.poll(() => angekommen(b, 'evt:Alt'), { timeout: 15_000 }).toBe(1);
  // eslint-disable-next-line no-console
  console.log(`1758m | vor 1758m: angekommen=1 Warteschlange=0 pkt_ack=${await pktQuittungen(a)}`);
  await schliesse(a, b);
});
