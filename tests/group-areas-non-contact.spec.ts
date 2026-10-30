/**
 * 4136 — the group areas' own packets from a co-member who is NOT my contact,
 * over the real wire into the REAL receive handlers, and the receipt back.
 *
 * Noticed at 4113 (CEO 4113l): the frame filter in front of the handlers
 * (`coMemberFramePasses`, card 4.12) let a co-member who is no contact through
 * only for group chat/files/timeline/call frames, their receipts and the Termin
 * frames. A Pinnwand entry, a poll, a cost line … of the group were on no list:
 * under `block` (the default from 12) they were dropped without a receipt, and
 * the sender stood at „in Zustellung" for good.
 *
 * This spec drives that path: A's real P2PManager sends a Pinnwand entry
 * (11.18) and a poll (11.21) — made by the real libs — through the real
 * delivery door (`deliver("group-area")`, with receipt) over a real line to C.
 * C runs the real `useP2PHandlers` with the mirror a founder's invitation
 * leaves (B owner and contact of both, A and C members, A and C no contacts)
 * and strangers blocked on both sides. Measured: both are FILED on C (no
 * „Mit dir geteilt" question, 3212j), and C's receipt clears A's queue.
 *
 * Counter-check: the same packets from A for a C that shares no group with A
 * stay out (a stranger is still a stranger). Mutant: the area frames dropped
 * from the filter again — the first case goes red.
 *
 * Harness from `group-invite-non-contact.spec.ts` (own server, WS shim, STUN only).
 * Runs as:  npx playwright test tests/group-areas-non-contact.spec.ts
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
const DB = `/tmp/aregoland-4136-${process.pid}.db`;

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
  page.on('console', (m) => { if (/pinboard|poll|P2P|gate|Pinnwand|Abstimm/i.test(m.text())) console.log(`[${name}] ${m.text()}`); });
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/blank-4136', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-4136');
  const deviceId = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    return (await createIdentity(n)).deviceId as string;
  }, name);
  return { ctx, page, deviceId };
}

/** A P2PManager for one pair room — with `contacts` as THIS device's contact list. */
async function starteLeitung(g: Geraet, room: string, contacts: string[]): Promise<void> {
  await g.page.evaluate(async ({ room, contacts }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    localStorage.setItem('aregoland_contacts', JSON.stringify(contacts.map((deviceId) => (
      { deviceId, displayName: 'Kontakt', publicKeyJwk: {}, addedAt: new Date().toISOString() }))));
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
    w.__raum = room;
  }, { room, contacts });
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

/** The mirror a founder's invitation leaves on a member's device. */
async function spiegel(g: Geraet, gid: string, owner: string, members: string[], arrival?: { by: string; byContact: boolean }) {
  await g.page.evaluate(async ({ gid, owner, members, arrival }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    saveGroupMeta({ id: gid, name: 'Prüf-Kreis', createdAt: new Date().toISOString(),
      ...(arrival ? { arrival: { ...arrival, at: new Date().toISOString() } } : {}) });
    saveGroupMembers(gid, [
      { deviceId: owner, displayName: 'B', role: 'owner' as const },
      ...members.map((deviceId) => ({ deviceId, displayName: deviceId.slice(0, 6), role: 'member' as const })),
    ]);
  }, { gid, owner, members, arrival });
}

/** A sends `kind` to `target` the way the outbox hook does: through the door, row `group-area`, with receipt. */
async function sende(a: Geraet, kind: 'pinboard' | 'poll', gid: string, target: string): Promise<{ id: string; delivered: boolean }> {
  return a.page.evaluate(async ({ kind, gid, target }) => {
    const w = window as any;
    await (await import('/src/app/lib/core/app-core.ts')).whenCards();
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const pin = await import('/src/app/lib/pinboard.ts');
    const pol = await import('/src/app/lib/poll.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!);
    let id = '';
    let way: any;
    if (kind === 'pinboard') {
      const entry = pin.addOwnPinboardEntry(gid, { text: 'Hallo Pinnwand' }, { deviceId: me.deviceId, name: '' });
      if (!entry) return { id, delivered: false };
      id = entry.id;
      const msg = { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry };
      way = {
        send: (t: any, ack: string | null) => w.__p2p.sendPinboard(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t: any, ack: string | null) => { pin.addPinboardPending(t.roomId, entry, ack); },
        unpark: (t: any) => { pin.removePinboardPending(t.roomId, entry.id, entry.updatedAt); },
      };
    } else {
      const poll = pol.createPoll(gid, { question: 'Wann treffen wir uns?', options: ['Freitag', 'Samstag'], multi: false }, { deviceId: me.deviceId });
      if (!poll) return { id, delivered: false };
      id = poll.id;
      const msg = { _t: 'poll_post', senderDeviceId: me.deviceId, poll };
      way = {
        send: (t: any, ack: string | null) => w.__p2p.sendPoll(t.room, ack ? { ...msg, _ob: ack } : msg),
        park: (t: any, ack: string | null) => { pol.addPollPending(t.roomId, poll, ack); },
        unpark: (t: any) => { pol.removePollPending(t.roomId, poll.id); },
      };
    }
    for (let i = 0; i < 10; i++) {
      const out = await deliver('group-area', { fromDeviceId: me.deviceId, anchors: [target] }, {
        acknowledges: (t: any) => w.__p2p.peerSupportsGroupAreaAck(t.roomId),
        ...way,
        wake: () => { /* no server wake-up here */ },
      });
      if (out.delivered) return { id, delivered: true };
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { id, delivered: false };
  }, { kind, gid, target });
}

/** What C holds of the area object — the store itself, card 11's in the core's cards module. */
const abgelegt = (c: Geraet, kind: 'pinboard' | 'poll', gid: string, id: string) => c.page.evaluate(async ({ kind, gid, id }) => {
  await (await import('/src/app/lib/core/app-core.ts')).whenCards();
  if (kind === 'pinboard') return (await import('/src/app/lib/pinboard.ts')).loadPinboardEntries(gid).some((e: any) => e.id === id);
  return (await import('/src/app/lib/poll.ts')).loadPolls(gid).some((p: any) => p.id === id);
}, { kind, gid, id });

/** Whether A still holds it as „in Zustellung" for the line — only C's receipt clears it. */
const liegtBeiA = (a: Geraet, kind: 'pinboard' | 'poll', raum: string, id: string) => a.page.evaluate(async ({ kind, raum, id }) => {
  if (kind === 'pinboard') return (await import('/src/app/lib/pinboard.ts')).loadPinboardPending(raum).some((e: any) => e.id === id);
  return (await import('/src/app/lib/poll.ts')).loadPollPending(raum).some((p: any) => p.id === id);
}, { kind, raum, id });

const gefragt = (c: Geraet) => c.page.evaluate(async () => {
  const { loadPendingShares } = await import('/src/app/lib/share-consent.ts');
  return loadPendingShares().length;
});

async function fall(browser: Browser, gemeinsameGruppe: boolean) {
  const a = await createGeraet(browser, 'A-Mitglied');
  const c = await createGeraet(browser, 'C-Mitglied');
  const B = 'b'.repeat(8) + '-founder-contact-of-both';
  const raum = await a.page.evaluate(async ({ me, other }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(me, other);
  }, { me: a.deviceId, other: c.deviceId });

  // C: B is its contact, A is not. A: B is its contact, C is not. Strangers blocked on both.
  await starteLeitung(c, raum, [B]);
  await c.page.evaluate(() => localStorage.setItem('aregoland_unknown_policy', 'block'));
  await starteLeitung(a, raum, [B]);
  await a.page.evaluate(() => localStorage.setItem('aregoland_unknown_policy', 'block'));
  // A storable circle id (`group-…`) — the 2013b cheat sheet's first trap.
  const gid = `group-areas-4136-${Date.now().toString(16)}`;
  // A always keeps the group (it is A's own Pinnwand it writes to); C only in the shared case.
  await spiegel(a, gid, B, [a.deviceId, c.deviceId], { by: B, byContact: true });
  if (gemeinsameGruppe) await spiegel(c, gid, B, [a.deviceId, c.deviceId], { by: B, byContact: true });

  // Both run the real handlers: C files the area packets, A takes C's receipt.
  for (const g of [c, a]) {
    const montiert = await g.page.evaluate(async () => {
      const w = window as any;
      const M = await import('/tests/kreis-echte-handler.mount.ts');
      return M.mountRealHandlers(w.__p2p, () => {});
    });
    expect(montiert, 'die echten Empfangs-Handler stehen').toBe(true);
  }

  for (const g of [c, a]) await g.page.evaluate(() => (window as any).__p2p.connect((window as any).__raum));
  expect(await warteSignal(a.page, 90_000), 'die Leitung A–C steht geprüft').toBe(true);
  expect(await warteSignal(c.page, 30_000), '…auch auf C').toBe(true);
  await expect.poll(() => a.page.evaluate(() => (window as any).__p2p.peerSupportsGroupAreaAck((window as any).__raum)),
    { timeout: 30_000, message: 'die Vorstellung von C ist bei A angekommen (Quittung angesagt)' }).toBe(true);

  for (const kind of ['pinboard', 'poll'] as const) {
    const sent = await sende(a, kind, gid, c.deviceId);
    expect(sent.delivered, `A sendet ${kind}`).toBe(true);
    if (!gemeinsameGruppe) {
      await sleep(5_000);
      expect(await abgelegt(c, kind, gid, sent.id), `${kind}: ohne gemeinsame Gruppe bleibt ein Fremder draußen`).toBe(false);
      expect(await gefragt(c), `${kind}: …auch nicht als Frage`).toBe(0);
      continue;
    }
    await expect.poll(() => abgelegt(c, kind, gid, sent.id),
      { timeout: 15_000, message: `C hat ${kind} des Mit-Mitglieds A abgelegt` }).toBe(true);
    expect(await gefragt(c), `${kind}: ohne „Mit dir geteilt"-Frage (3212j)`).toBe(0);
    await expect.poll(() => liegtBeiA(a, kind, raum, sent.id),
      { timeout: 15_000, message: `${kind}: die Quittung von C räumt A's „in Zustellung"` }).toBe(false);
  }
  for (const g of [a, c]) await g.ctx.close();
}

test("a non-contact co-member's Pinnwand entry and poll are filed, and the receipt gets back", async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, true);
});

test('…a stranger without a shared group stays out', async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, false);
});
