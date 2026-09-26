/**
 * The circle receipt over the real wire, with the REAL receive handlers
 * (2013b — P16, S12).
 *
 * `kreis-quittung-wire.spec.ts` measures the transport: its receiver registers
 * stand-in handlers, so it cannot see whether a receipt matches what the
 * receiver really did. That blindness is how 1976b slipped through (storage
 * full, nothing stored, receipt sent, sender dropped the message). Here the
 * receiver renders the real `useP2PHandlers` in a React tree
 * (`kreis-echte-handler.mount.ts`) — the path the app registers on.
 *
 * Three paths, one per class: circle text (`group-message`), a pinboard entry
 * (`group-area`), a timeline event (`group-timeline`, `meta_updated`). Three
 * layers each, driven by the receiver's own mirror:
 *
 *  1. FILED — the sender is a member (owner for the timeline): verdict `yes`,
 *     one receipt, the sender's queue empties, the thing lies on the receiver.
 *  2. DUPLICATE — the same packet again: verdict `yes`, a receipt, nothing
 *     stored twice.
 *  3. NOT FILED — the sender is missing from the receiver's member list (for the
 *     timeline: only a plain member): verdict `not-yet`, NO receipt, the
 *     sender's queue keeps its entry, nothing lies on the receiver.
 *
 * Measured at the hard points, on both sides: the outgoing receipt counted at
 * its source (`sendDeliveryAck`/`sendPacketAck` wrapped as pass-through
 * counters), the handler's verdict (so „no receipt" is told apart from
 * „nothing arrived"), the sender's QUEUE, and the receiver's storage.
 *
 * THE COUNTER-CHECK AT THE INSTRUMENT. Layer 3 green is worth nothing unless
 * the same rig turns red when a handler claims „filed" there. So every path
 * ends with the builder's stand-in handler registered in layer 3 — for the
 * circle text one that files into the real history without the member check,
 * for pinboard and timeline one that answers `FILED`. It MUST produce a
 * receipt and empty the sender's queue; that is what would have turned layer 3
 * red. If it does not, the rig is blind and the run fails.
 *
 * Plus the regression for 2013a: the receiver's storage filled with the real
 * API to less than 64 bytes of headroom, one 20 KB circle text — no receipt,
 * the entry stays; storage freed, the resend files it and the receipt clears.
 *
 * Harness from `kreis-quittung-wire.spec.ts` (own DB, WS shim, STUN only). The
 * sender side is not the app: its send wiring is copied from `App.tsx` /
 * `use-calendar-sync-outbox.ts`, and the lines of `onDeliveryAck`/`onPacketAck`
 * that clear its queues are copied from `use-p2p-handlers.ts`.
 *
 * Measured 2026-09-26: 4/4 green. Mutant `historyWrite('unsaved', capped)` in `chats.ts`
 * (the store claiming the unsaved write): the storage-full test goes red with
 * the 1976b picture — unsaved, yes, 1 receipt, queue empty, history 0.
 *
 * ON DEMAND, not in the gate.  Runs as:  npm run test:kreis-echte-handler-wire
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
const DB = `/tmp/aregoland-2013b-${process.pid}.db`;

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
/** Longer than the sender's receipt window for text (6 s) — a receipt that comes, came. */
const QUITTUNGS_FENSTER = 8_000;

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
  await page.route('**/blank-2013', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-2013');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** A P2PManager in one pair room, with a verified Signal line. */
async function starteLeitung(g: Geraet, peer: { deviceId: string; room: string }): Promise<void> {
  await g.page.evaluate(async ({ peer }) => {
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
  }, { peer });
}

/** The RECEIVER: the real handlers, then the pass-through counters around them. */
async function empfaengerMitEchtenHandlern(g: Geraet): Promise<void> {
  const ok = await g.page.evaluate(async () => {
    const w = window as any;
    const p2p = w.__p2p;
    const M = await import('/tests/kreis-echte-handler.mount.ts');
    if (!(await M.mountRealHandlers(p2p))) return false;
    w.__urteile = [] as Array<{ pfad: string; id: string; filed: string; why?: string }>;
    w.__quittungen = [] as Array<{ via: string; ids: string[] }>;
    // The outgoing receipt at its source — wrapped, NOT replaced: the frame still goes out.
    const origMsg = p2p.sendDeliveryAck.bind(p2p);
    p2p.sendDeliveryAck = (rid: string, ids: string[]) => { w.__quittungen.push({ via: 'msg', ids }); return origMsg(rid, ids); };
    const origPkt = p2p.sendPacketAck.bind(p2p);
    p2p.sendPacketAck = (rid: string, ids: string[]) => { w.__quittungen.push({ via: 'pkt', ids }); return origPkt(rid, ids); };
    w.__zeichneUrteileAuf = () => {
      const idOf: Record<string, (x: any) => string> = {
        groupMessageCb: (x) => x?.senderMsgId,
        pinboardCb: (x) => x?.entry?.id,
        groupEventCb: (x) => `evt:${x?.groupMeta?.name ?? x?.action}`,
      };
      for (const k of Object.keys(idOf)) {
        const echt = p2p[k];
        p2p[k] = (rid: string, x: any) => {
          const r = echt(rid, x);
          Promise.resolve(r).then(
            (v: any) => w.__urteile.push({ pfad: k, id: idOf[k](x), filed: v?.filed ?? 'none', why: v?.why }),
            () => w.__urteile.push({ pfad: k, id: idOf[k](x), filed: 'threw' }),
          );
          return r;
        };
      }
    };
    w.__zeichneUrteileAuf();
    return true;
  });
  expect(ok, 'die echten Empfangs-Handler stehen (useP2PHandlers gerendert)').toBe(true);
}

/** The SENDER: queue-clearing lines copied from `use-p2p-handlers.ts`. */
async function absender(g: Geraet): Promise<void> {
  await g.page.evaluate(() => {
    const w = window as any;
    const p2p = w.__p2p;
    p2p.onDeliveryAck(async (rid: string, ids: string[]) => {
      const { removePendingMessages, removePendingFiles } = await import('/src/app/lib/chats.ts');
      removePendingMessages(rid, ids);
      return await removePendingFiles(rid, ids);
    });
    p2p.onPacketAck(async (rid: string, ids: string[]) => {
      const { removeCirclePendingByAckIds } = await import('/src/app/lib/circle-receipt-queues.ts');
      removeCirclePendingByAckIds(rid, ids);
    });
  });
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

type Rolle = 'owner' | 'member';
/** The receiver's own mirror of the circle — the lever between the layers. */
async function spiegel(g: Geraet, gid: string, mitglieder: Array<[string, Rolle]>) {
  await g.page.evaluate(async ({ gid, mitglieder }) => {
    const { saveGroupMeta, saveGroupMembers, loadGroupMeta } = await import('/src/app/lib/menschen-group-members.ts');
    if (!loadGroupMeta(gid)) saveGroupMeta({ id: gid, name: 'Echter Kreis', createdAt: new Date().toISOString() });
    saveGroupMembers(gid, mitglieder.map(([deviceId, role]) => ({ deviceId, displayName: deviceId.slice(0, 6), role })));
  }, { gid, mitglieder });
}

async function baueAufbau(browser: Browser, tag: string) {
  const a = await createGeraet(browser, `Absender-${tag}`);
  const b = await createGeraet(browser, `Empfaenger-${tag}`);
  const raum = await a.page.evaluate(async ({ me, other }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(me, other);
  }, { me: a.deviceId, other: b.deviceId });
  await starteLeitung(b, { deviceId: a.deviceId, room: raum });
  await empfaengerMitEchtenHandlern(b);
  await starteLeitung(a, { deviceId: b.deviceId, room: raum });
  await absender(a);
  for (const g of [b, a]) await g.page.evaluate(() => (window as any).__p2p.connect((window as any).__raum));
  expect(await warteSignal(a.page, 60_000), 'die Leitung steht geprueft (Signal)').toBe(true);
  // A storable circle id (`group-…`, not `group-g…`) — the cheat sheet's first trap.
  const gid = `group-echt-2013-${tag}`;
  await a.page.evaluate(async ({ gid, member }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    saveGroupMeta({ id: gid, name: 'Echter Kreis', createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: member, displayName: 'Empfaenger', role: 'member' as const }]);
  }, { gid, member: b.deviceId });
  await expect.poll(() => a.page.evaluate(() => (window as any).__p2p.peerSupportsDelivery((window as any).__raum)),
    { timeout: 30_000, message: 'die Vorstellung der Gegenseite ist angekommen' }).toBe(true);
  return { a, b, raum, gid };
}

// ── The sender's three paths, copied from the app ───────────────────────────

/** Circle text, line for line from `App.tsx` `sendP2PMessage` (circle branch). */
async function sendeKreisText(page: Page, gid: string, msgId: string, text = 'Hallo Kreis') {
  return page.evaluate(async ({ gid, msgId, text }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { buildGroupRecipients } = await import('/src/app/lib/app-helpers.ts');
    const { savePendingMessage, removePendingMessages } = await import('/src/app/lib/chats.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const members = loadGroupMembers(gid);
    const recipients = buildGroupRecipients(me.deviceId, members);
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
        wake: () => { /* no server wake-up here */ },
      });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length };
  }, { gid, msgId, text });
}

/** A pinboard entry, line for line from `use-calendar-sync-outbox.ts` `onSendPinboard`. */
async function sendePinnwand(page: Page, gid: string, member: string, id: string, at: string) {
  return page.evaluate(async ({ gid, member, id, at }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const { addPinboardPending, removePinboardPending } = await import('/src/app/lib/pinboard.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const entry = { id, groupId: gid, authorDeviceId: me.deviceId, authorName: me.displayName, text: 'Hallo Pinnwand', createdAt: at, updatedAt: at };
    const msg = { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry };
    const out = await deliver('group-area', { fromDeviceId: me.deviceId, anchors: [member] }, {
      acknowledges: (t: any) => w.__p2p.peerSupportsGroupAreaAck(t.roomId),
      send: (t: any, ack: string | null) => w.__p2p.sendPinboard(t.room, ack ? { ...msg, _ob: ack } : msg),
      park: (t: any, ack: string | null) => { addPinboardPending(t.roomId, entry, ack); },
      unpark: (t: any) => { removePinboardPending(t.roomId, entry.id, entry.updatedAt); },
      wake: () => { /* no server wake-up here */ },
    });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length };
  }, { gid, member, id, at });
}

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
      wake: () => { /* no server wake-up here */ },
    });
    return { delivered: out.delivered, parked: out.parkedDeviceIds.length };
  }, { gid, member, name });
}

// ── What the two sides hold ─────────────────────────────────────────────────

const liegtText = (a: Geraet, raum: string, id: string) => a.page.evaluate(async ({ raum, id }) => {
  const { loadPendingMessages } = await import('/src/app/lib/chats.ts');
  return loadPendingMessages(raum).some((m: any) => m.msgId === id);
}, { raum, id });
const liegtPinnwand = (a: Geraet, raum: string, id: string) => a.page.evaluate(async ({ raum, id }) => {
  const { loadPinboardPending } = await import('/src/app/lib/pinboard.ts');
  return loadPinboardPending(raum).some((e: any) => e.id === id);
}, { raum, id });
const liegtLebenslauf = (a: Geraet, raum: string, name: string) => a.page.evaluate(async ({ raum, name }) => {
  const { loadGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
  return loadGroupEventPending(raum).some((q: any) => q.evt.groupMeta?.name === name);
}, { raum, name });

const imVerlauf = (b: Geraet, gid: string, id: string) => b.page.evaluate(async ({ gid, id }) => {
  const { loadHistory } = await import('/src/app/lib/chats.ts');
  return loadHistory(gid).filter((m: any) => m.id === id).length;
}, { gid, id });
const aufDerPinnwand = (b: Geraet, gid: string, id: string) => b.page.evaluate(async ({ gid, id }) => {
  const { loadPinboardEntries } = await import('/src/app/lib/pinboard.ts');
  return loadPinboardEntries(gid).filter((e: any) => e.id === id).length;
}, { gid, id });
const kreisName = (b: Geraet, gid: string) => b.page.evaluate(async (gid) => {
  const { loadGroupMeta } = await import('/src/app/lib/menschen-group-members.ts');
  return loadGroupMeta(gid)?.name ?? null;
}, gid);

const urteile = (b: Geraet, id: string) =>
  b.page.evaluate((id) => (window as any).__urteile.filter((u: any) => u.id === id), id) as Promise<Array<{ filed: string; why?: string }>>;
const quittungen = (b: Geraet, via: 'msg' | 'pkt') =>
  b.page.evaluate((via) => (window as any).__quittungen.filter((q: any) => q.via === via).length, via) as Promise<number>;

/**
 * One layer: send, wait for the handler's verdict (so an absent receipt is
 * not an absent packet), then wait out the receipt window and read both sides.
 */
async function lage(opts: {
  b: Geraet; via: 'msg' | 'pkt'; id: string; urteilNr: number;
  sende: () => Promise<{ delivered: boolean; parked: number }>;
  liegtBeimAbsender: () => Promise<boolean>;
}) {
  const vorher = await quittungen(opts.b, opts.via);
  const out = await opts.sende();
  expect(out.delivered, `${opts.id}: die Leitung hat es genommen`).toBe(true);
  expect(out.parked, `${opts.id}: vorgemerkt — nur eine Quittung darf raeumen`).toBe(1);
  await expect.poll(async () => (await urteile(opts.b, opts.id)).length,
    { timeout: 15_000, message: `${opts.id}: der Empfangs-Handler hat geurteilt (es kam an)` }).toBeGreaterThanOrEqual(opts.urteilNr);
  const urteil = (await urteile(opts.b, opts.id))[opts.urteilNr - 1];
  await sleep(QUITTUNGS_FENSTER);
  return { urteil, quittungen: (await quittungen(opts.b, opts.via)) - vorher, liegt: await opts.liegtBeimAbsender() };
}

async function schliesse(...gs: Geraet[]) { for (const g of gs) await g.ctx.close(); }
const log = (s: string) => console.log(`2013b | ${s}`); // eslint-disable-line no-console

// ── Circle text ─────────────────────────────────────────────────────────────

test('2013b Kreis-Text, echter Handler: abgelegt / Doppel / nicht abgelegt — und die Attrappe macht Lage 3 rot', async ({ browser }) => {
  test.setTimeout(240_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'text');
  await spiegel(b, gid, [[a.deviceId, 'owner'], [b.deviceId, 'member']]);

  // 1. filed
  const l1 = await lage({ b, via: 'msg', id: 'txt-1', urteilNr: 1,
    sende: () => sendeKreisText(a.page, gid, 'txt-1'), liegtBeimAbsender: () => liegtText(a, raum, 'txt-1') });
  log(`Text Lage 1: Urteil=${l1.urteil.filed} Quittungen=${l1.quittungen} liegt=${l1.liegt} Verlauf=${await imVerlauf(b, gid, 'txt-1')}`);
  expect(l1.urteil.filed).toBe('yes');
  expect(l1.quittungen).toBe(1);
  expect(l1.liegt, 'die Quittung hat den Eintrag geraeumt').toBe(false);
  expect(await imVerlauf(b, gid, 'txt-1')).toBe(1);

  // 2. duplicate — the same msgId again
  const l2 = await lage({ b, via: 'msg', id: 'txt-1', urteilNr: 2,
    sende: () => sendeKreisText(a.page, gid, 'txt-1'), liegtBeimAbsender: () => liegtText(a, raum, 'txt-1') });
  log(`Text Lage 2 (Doppel): Urteil=${l2.urteil.filed} Quittungen=${l2.quittungen} liegt=${l2.liegt} Verlauf=${await imVerlauf(b, gid, 'txt-1')}`);
  expect(l2.urteil.filed).toBe('yes');
  expect(l2.quittungen).toBe(1);
  expect(l2.liegt).toBe(false);
  expect(await imVerlauf(b, gid, 'txt-1'), 'nichts doppelt abgelegt').toBe(1);

  // 3. not filed — the sender is not in the receiver's member list
  const fremd = 'fremdes-geraet-0000000000';
  await spiegel(b, gid, [[fremd, 'owner'], [b.deviceId, 'member']]);
  const l3 = await lage({ b, via: 'msg', id: 'txt-3', urteilNr: 1,
    sende: () => sendeKreisText(a.page, gid, 'txt-3'), liegtBeimAbsender: () => liegtText(a, raum, 'txt-3') });
  log(`Text Lage 3: Urteil=${l3.urteil.filed} Quittungen=${l3.quittungen} liegt=${l3.liegt} Verlauf=${await imVerlauf(b, gid, 'txt-3')}`);
  expect(l3.urteil.filed).toBe('not-yet');
  expect(l3.quittungen, 'keine Quittung').toBe(0);
  expect(l3.liegt, 'der Eintrag bleibt beim Absender').toBe(true);
  expect(await imVerlauf(b, gid, 'txt-3')).toBe(0);

  // Counter-check at the instrument: the builder's stand-in in layer 3 — it
  // files into the real history without the member check. It MUST receipt.
  await b.page.evaluate(() => {
    const w = window as any;
    w.__p2p.onGroupMessage(async (_rid: string, msg: any) => {
      const { saveHistory, loadHistory, receiptFromWrite } = await import('/src/app/lib/chats.ts');
      const id = msg.senderMsgId;
      return receiptFromWrite(saveHistory(msg.groupId, [...loadHistory(msg.groupId),
        { id, text: msg.text ?? '', sender: 'them', timestamp: new Date().toISOString(), status: 'delivered', type: 'text' }]), id);
    });
    w.__zeichneUrteileAuf();
  });
  const g = await lage({ b, via: 'msg', id: 'txt-attrappe', urteilNr: 1,
    sende: () => sendeKreisText(a.page, gid, 'txt-attrappe'), liegtBeimAbsender: () => liegtText(a, raum, 'txt-attrappe') });
  log(`Text GEGENPROBE Attrappe in Lage 3: Urteil=${g.urteil.filed} Quittungen=${g.quittungen} liegt=${g.liegt}`);
  expect(g.quittungen, 'die Attrappe quittiert — genau das haette Lage 3 rot gemacht').toBe(1);
  expect(g.liegt, 'und raeumt die Warteschlange des Absenders').toBe(false);
  await schliesse(a, b);
});

// ── Pinboard (group-area) ───────────────────────────────────────────────────

test('2013b Pinnwand, echter Handler: abgelegt / Doppel / nicht abgelegt — und die Attrappe macht Lage 3 rot', async ({ browser }) => {
  test.setTimeout(240_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'pin');
  await spiegel(b, gid, [[a.deviceId, 'owner'], [b.deviceId, 'member']]);
  // The pinboard is known here already (one entry of the receiver's own), so
  // the consent gate applies instead of holding — holding is `yes` by right
  // and would measure the gate, not the member check (cheat sheet, third trap).
  const gesaet = await b.page.evaluate(async (gid) => {
    const { addOwnPinboardEntry } = await import('/src/app/lib/pinboard.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    return !!addOwnPinboardEntry(gid, { text: 'eigener Eintrag' }, { deviceId: me.deviceId, name: me.displayName });
  }, gid);
  expect(gesaet, 'die Pinnwand ist beim Empfaenger schon bekannt').toBe(true);
  const at = new Date().toISOString();

  const l1 = await lage({ b, via: 'pkt', id: 'pin-1', urteilNr: 1,
    sende: () => sendePinnwand(a.page, gid, b.deviceId, 'pin-1', at), liegtBeimAbsender: () => liegtPinnwand(a, raum, 'pin-1') });
  log(`Pinnwand Lage 1: Urteil=${l1.urteil.filed} Quittungen=${l1.quittungen} liegt=${l1.liegt} liegt-drueben=${await aufDerPinnwand(b, gid, 'pin-1')}`);
  expect(l1.urteil.filed).toBe('yes');
  expect(l1.quittungen).toBe(1);
  expect(l1.liegt).toBe(false);
  expect(await aufDerPinnwand(b, gid, 'pin-1')).toBe(1);

  const l2 = await lage({ b, via: 'pkt', id: 'pin-1', urteilNr: 2,
    sende: () => sendePinnwand(a.page, gid, b.deviceId, 'pin-1', at), liegtBeimAbsender: () => liegtPinnwand(a, raum, 'pin-1') });
  log(`Pinnwand Lage 2 (Doppel): Urteil=${l2.urteil.filed} Quittungen=${l2.quittungen} liegt=${l2.liegt}`);
  expect(l2.urteil.filed).toBe('yes');
  expect(l2.quittungen).toBe(1);
  expect(l2.liegt).toBe(false);
  expect(await aufDerPinnwand(b, gid, 'pin-1')).toBe(1);

  await spiegel(b, gid, [['fremdes-geraet-0000000000', 'owner'], [b.deviceId, 'member']]);
  const l3 = await lage({ b, via: 'pkt', id: 'pin-3', urteilNr: 1,
    sende: () => sendePinnwand(a.page, gid, b.deviceId, 'pin-3', at), liegtBeimAbsender: () => liegtPinnwand(a, raum, 'pin-3') });
  log(`Pinnwand Lage 3: Urteil=${l3.urteil.filed} Quittungen=${l3.quittungen} liegt=${l3.liegt} liegt-drueben=${await aufDerPinnwand(b, gid, 'pin-3')}`);
  expect(l3.urteil.filed).toBe('not-yet');
  expect(l3.quittungen).toBe(0);
  expect(l3.liegt).toBe(true);
  expect(await aufDerPinnwand(b, gid, 'pin-3')).toBe(0);

  // Counter-check: the builder's stand-in answers „filed" in layer 3.
  await b.page.evaluate(async () => {
    const w = window as any;
    const { FILED } = await import('/src/app/lib/receipt-verdict.ts');
    w.__p2p.onPinboardPost(() => FILED);
    w.__zeichneUrteileAuf();
  });
  const g = await lage({ b, via: 'pkt', id: 'pin-attrappe', urteilNr: 1,
    sende: () => sendePinnwand(a.page, gid, b.deviceId, 'pin-attrappe', at), liegtBeimAbsender: () => liegtPinnwand(a, raum, 'pin-attrappe') });
  log(`Pinnwand GEGENPROBE Attrappe in Lage 3: Urteil=${g.urteil.filed} Quittungen=${g.quittungen} liegt=${g.liegt}`);
  expect(g.quittungen, 'die Attrappe quittiert — genau das haette Lage 3 rot gemacht').toBe(1);
  expect(g.liegt).toBe(false);
  await schliesse(a, b);
});

// ── Timeline (group-timeline) ───────────────────────────────────────────────

test('2013b Kreis-Lebenslauf, echter Handler: abgelegt / Doppel / nicht abgelegt — und die Attrappe macht Lage 3 rot', async ({ browser }) => {
  test.setTimeout(240_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'lauf');
  await spiegel(b, gid, [[a.deviceId, 'owner'], [b.deviceId, 'member']]);

  const l1 = await lage({ b, via: 'pkt', id: 'evt:Name-1', urteilNr: 1,
    sende: () => sendeLebenslauf(a.page, gid, b.deviceId, 'Name-1'), liegtBeimAbsender: () => liegtLebenslauf(a, raum, 'Name-1') });
  log(`Lebenslauf Lage 1: Urteil=${l1.urteil.filed} Quittungen=${l1.quittungen} liegt=${l1.liegt} Name drueben=${await kreisName(b, gid)}`);
  expect(l1.urteil.filed).toBe('yes');
  expect(l1.quittungen).toBe(1);
  expect(l1.liegt).toBe(false);
  expect(await kreisName(b, gid)).toBe('Name-1');

  const l2 = await lage({ b, via: 'pkt', id: 'evt:Name-1', urteilNr: 2,
    sende: () => sendeLebenslauf(a.page, gid, b.deviceId, 'Name-1'), liegtBeimAbsender: () => liegtLebenslauf(a, raum, 'Name-1') });
  log(`Lebenslauf Lage 2 (Doppel): Urteil=${l2.urteil.filed} Quittungen=${l2.quittungen} liegt=${l2.liegt}`);
  expect(l2.urteil.filed).toBe('yes');
  expect(l2.quittungen).toBe(1);
  expect(l2.liegt).toBe(false);

  // 3. only a plain member may not rename the circle
  await spiegel(b, gid, [[a.deviceId, 'member'], [b.deviceId, 'owner']]);
  const l3 = await lage({ b, via: 'pkt', id: 'evt:Name-3', urteilNr: 1,
    sende: () => sendeLebenslauf(a.page, gid, b.deviceId, 'Name-3'), liegtBeimAbsender: () => liegtLebenslauf(a, raum, 'Name-3') });
  log(`Lebenslauf Lage 3: Urteil=${l3.urteil.filed} Quittungen=${l3.quittungen} liegt=${l3.liegt} Name drueben=${await kreisName(b, gid)}`);
  expect(l3.urteil.filed).toBe('not-yet');
  expect(l3.quittungen).toBe(0);
  expect(l3.liegt).toBe(true);
  expect(await kreisName(b, gid), 'der Name bleibt').toBe('Name-1');

  await b.page.evaluate(async () => {
    const w = window as any;
    const { FILED } = await import('/src/app/lib/receipt-verdict.ts');
    w.__p2p.onGroupEvent(() => FILED);
    w.__zeichneUrteileAuf();
  });
  const g = await lage({ b, via: 'pkt', id: 'evt:Attrappe', urteilNr: 1,
    sende: () => sendeLebenslauf(a.page, gid, b.deviceId, 'Attrappe'), liegtBeimAbsender: () => liegtLebenslauf(a, raum, 'Attrappe') });
  log(`Lebenslauf GEGENPROBE Attrappe in Lage 3: Urteil=${g.urteil.filed} Quittungen=${g.quittungen} liegt=${g.liegt}`);
  expect(g.quittungen, 'die Attrappe quittiert — genau das haette Lage 3 rot gemacht').toBe(1);
  expect(g.liegt).toBe(false);
  await schliesse(a, b);
});

// ── 2013a regression: storage full ──────────────────────────────────────────

test('2013b Speicher voll (1976b): kein Speichern, keine Quittung, der Eintrag bleibt — mit Platz raeumt das Nachsenden', async ({ browser }) => {
  test.setTimeout(240_000);
  const { a, b, raum, gid } = await baueAufbau(browser, 'voll');
  await spiegel(b, gid, [[a.deviceId, 'owner'], [b.deviceId, 'member']]);

  // Fill the receiver's storage with the real API until less than 64 bytes are left.
  const gefuellt = await b.page.evaluate(() => {
    let n = 0;
    for (let size = 1 << 20; size >= 64; size >>= 1) {
      const s = 'x'.repeat(size);
      for (;;) {
        try { localStorage.setItem(`__fuell_${n}`, s); n++; } catch { break; }
      }
    }
    let passt64 = true;
    try { localStorage.setItem('__probe', 'x'.repeat(64)); localStorage.removeItem('__probe'); } catch { passt64 = false; }
    return { schluessel: n, passt64 };
  });
  expect(gefuellt.passt64, 'weniger als 64 Bytes frei').toBe(false);

  const text = 'z'.repeat(20_000);
  const l = await lage({ b, via: 'msg', id: 'txt-voll', urteilNr: 1,
    sende: () => sendeKreisText(a.page, gid, 'txt-voll', text), liegtBeimAbsender: () => liegtText(a, raum, 'txt-voll') });
  const notiz = await b.page.evaluate(async (gid) => {
    const { loadChatStorageState } = await import('/src/app/lib/chat-storage-state.ts');
    return loadChatStorageState(gid);
  }, gid);
  log(`Speicher voll: Notiz=${notiz} Urteil=${l.urteil.filed} Quittungen=${l.quittungen} liegt=${l.liegt} Verlauf=${await imVerlauf(b, gid, 'txt-voll')}`);
  expect(notiz).toBe('unsaved');
  expect(l.urteil.filed, `nicht abgelegt (${l.urteil.why ?? ''})`).toBe('not-yet');
  expect(l.quittungen, 'keine Quittung fuer eine nicht gespeicherte Nachricht').toBe(0);
  expect(l.liegt, 'der Absender behaelt sie').toBe(true);
  expect(await imVerlauf(b, gid, 'txt-voll')).toBe(0);

  // Room again, and the resend (the same msgId through the door) files it.
  await b.page.evaluate((n) => { for (let i = 0; i < n; i++) localStorage.removeItem(`__fuell_${i}`); }, gefuellt.schluessel);
  const r = await lage({ b, via: 'msg', id: 'txt-voll', urteilNr: 2,
    sende: () => sendeKreisText(a.page, gid, 'txt-voll', text), liegtBeimAbsender: () => liegtText(a, raum, 'txt-voll') });
  log(`mit Platz, Nachsenden: Urteil=${r.urteil.filed} Quittungen=${r.quittungen} liegt=${r.liegt} Verlauf=${await imVerlauf(b, gid, 'txt-voll')}`);
  expect(r.urteil.filed).toBe('yes');
  expect(r.quittungen).toBe(1);
  expect(r.liegt).toBe(false);
  expect(await imVerlauf(b, gid, 'txt-voll')).toBe(1);
  await schliesse(a, b);
});
