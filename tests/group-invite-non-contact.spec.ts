/**
 * 4113j — a Termin invitation from a group co-member who is NOT my contact,
 * over the real wire into the REAL receive handlers, and the answer back.
 *
 * The tester (4113i) saw it never arrive: A invited B in their group, A and B
 * are no contacts, B's Alltag diagnostics had no „calendar invite ←" line at
 * all and A stood at „Einladung in Zustellung". The frame filter in front of
 * the handlers (`p2p-manager.ts`, 301/2950e) let a co-member's GROUP traffic
 * through (`isGroupTraffic`) and dropped everything else without a receipt —
 * `calendar_invite` among it. This spec drives exactly that path: A's real
 * P2PManager sends through the real delivery door (`deliver("calendar")`) over
 * a real line to C; C runs the real `useP2PHandlers` with the mirror a
 * founder's invitation leaves (B owner and C's contact, A and C members) and
 * strangers blocked. Measured: the invitation reaches C as a „Mit dir
 * geteilt" question and is NOT in C's calendar before C says yes (4175, Aras
 * 4175b: consent at every age); after „Annehmen" it is filed, and C's answer
 * reaches A.
 *
 * Counter-check: the same invitation from A for a C that shares no group with
 * A stays dropped (a stranger is still a stranger).
 *
 * Harness from `group-ring-non-contact.spec.ts` (own server, WS shim, STUN only).
 * Runs as:  npx playwright test tests/group-invite-non-contact.spec.ts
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
const DB = `/tmp/aregoland-4113j-${process.pid}.db`;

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
  page.on('console', (m) => { if (/calendar|P2P|gate/i.test(m.text())) console.log(`[${name}] ${m.text()}`); });
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/blank-4113', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-4113');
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

/** A invites `target` the way the outbox hook does: through the door, row `calendar`. */
async function lade(a: Geraet, target: string, eventId: string): Promise<boolean> {
  return a.page.evaluate(async ({ me, target, eventId }) => {
    const w = window as any;
    const { deliver } = await import('/src/app/lib/delivery-pipeline.ts');
    const invite = {
      _t: 'calendar_invite' as const, eventId, title: 'Prüf-Gruppe', date: '2026-11-02', startTime: '18:00',
      duration: '1h', organizerDeviceId: me, organizerName: '',
    };
    for (let i = 0; i < 10; i++) {
      let sent = false;
      await deliver('calendar', { fromDeviceId: me, anchors: [target] }, {
        send: async (t: any, ack: any) => { sent = await w.__p2p.sendCalendarInvite(t.room, ack ? { ...invite, _ob: ack } : invite); return sent; },
        park: () => {},
        note: () => {},
        wake: () => {},
      });
      if (sent) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }, { me: a.deviceId, target, eventId });
}

async function fall(browser: Browser, gemeinsameGruppe: boolean) {
  const a = await createGeraet(browser, 'A-Organisator');
  const c = await createGeraet(browser, 'C-Eingeladen');
  const B = 'b'.repeat(8) + '-founder-contact-of-c';
  const raum = await a.page.evaluate(async ({ me, other }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(me, other);
  }, { me: a.deviceId, other: c.deviceId });

  // C: B is its contact, A is not. A: B is its contact, C is not. Strangers blocked on both.
  await starteLeitung(c, raum, [B]);
  await c.page.evaluate(() => localStorage.setItem('aregoland_unknown_policy', 'block'));
  await starteLeitung(a, raum, [B]);
  await a.page.evaluate(() => localStorage.setItem('aregoland_unknown_policy', 'block'));
  const gid = `group-invite-4113j-${Date.now().toString(16)}`;
  if (gemeinsameGruppe) {
    await spiegel(c, gid, B, [a.deviceId, c.deviceId], { by: B, byContact: true });
    await spiegel(a, gid, B, [a.deviceId, c.deviceId], { by: B, byContact: true });
  }

  // Both run the real handlers: C files the invitation, A files C's answer.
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

  const eventId = `testlauf-4113j-${Date.now().toString(16)}`;
  expect(await lade(a, c.deviceId, eventId), 'A sendet die Einladung').toBe(true);
  const abgelegt = () => c.page.evaluate(async (id) => {
    const { loadInvitations } = await import('/src/app/lib/calendar-invitations.ts');
    return loadInvitations().some((i) => i.eventId === id);
  }, eventId);
  const gefragt = () => c.page.evaluate(async (id) => {
    const { getPendingShare, shareIdOf } = await import('/src/app/lib/share-consent.ts');
    return !!getPendingShare(shareIdOf('calendar', id));
  }, eventId);

  if (!gemeinsameGruppe) {
    await sleep(5_000);
    expect(await abgelegt(), 'ohne gemeinsame Gruppe bleibt ein Fremder draußen').toBe(false);
    expect(await gefragt(), '…auch nicht als Frage').toBe(false);
    return;
  }

  await expect.poll(gefragt, { timeout: 15_000, message: 'C wird nach der Einladung des Mit-Mitglieds A gefragt' }).toBe(true);
  expect(await abgelegt(), 'vor dem Ja steht nichts in C\'s Kalender (4175)').toBe(false);
  expect(await c.page.evaluate(async (id) => {
    const { acceptPendingShare, shareIdOf } = await import('/src/app/lib/share-consent.ts');
    return acceptPendingShare(shareIdOf('calendar', id));
  }, eventId), 'C nimmt an').toBe(true);
  expect(await abgelegt(), 'nach dem Ja ist die Einladung abgelegt').toBe(true);

  // C answers „Zusagen": the answer must get back to A, who knows C only from the group.
  await a.page.evaluate(async ({ eventId, invitee }) => {
    const { saveCalendarEvents, loadCalendarEvents } = await import('/src/app/lib/calendar-events-store.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId;
    saveCalendarEvents([...loadCalendarEvents(), {
      id: eventId, title: 'Prüf-Gruppe', date: '2026-11-02', startTime: '18:00', duration: '1h', reminder: 'none',
      reminders: [], color: 'blue', organizerDeviceId: me,
      invitees: [{ deviceId: invitee, displayName: '', status: 'pending' }], updatedAt: new Date().toISOString(),
    } as any]);
  }, { eventId, invitee: c.deviceId });
  const zugesagt = await c.page.evaluate(async ({ eventId, organizer }) => {
    const w = window as any;
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId;
    const { updateRsvp } = await import('/src/app/lib/calendar-invitations.ts');
    updateRsvp(eventId, 'accepted');
    const rsvp = { _t: 'calendar_rsvp' as const, eventId, responderDeviceId: me, responderName: '', status: 'accepted' as const };
    for (let i = 0; i < 10; i++) {
      if (await w.__p2p.sendCalendarRsvp(deriveRoomId(me, organizer), rsvp)) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }, { eventId, organizer: a.deviceId });
  expect(zugesagt, 'C sendet die Zusage').toBe(true);
  await expect.poll(() => a.page.evaluate(async (id) => {
    const { loadCalendarEvents } = await import('/src/app/lib/calendar-events-store.ts');
    return loadCalendarEvents().find((e) => e.id === id)?.invitees?.[0]?.status ?? null;
  }, eventId), { timeout: 15_000, message: 'A liest C als „Zugesagt"' }).toBe('accepted');
}

test("a non-contact co-member's Termin invitation arrives as a question, and the answer gets back", async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, true);
});

test('…a stranger without a shared group stays out', async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, false);
});
