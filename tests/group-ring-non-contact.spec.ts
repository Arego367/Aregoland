/**
 * 3509ao — a group ring from a co-member who is NOT my contact, over the real
 * wire into the REAL receive handlers.
 *
 * The device run (3509ae, 3509ao) found it silent twice: A rings the group,
 * C — whose contact is the founder B, not A — shows nothing. Two smokes were
 * green each time (the gate as a function, the frame filter's list), because
 * neither drove the path between them. This spec does: A's real P2PManager
 * rings through the real direct fan-out (`openDirectFanout('group-call')`,
 * the door's pass) over a real line to C; C runs the real `useP2PHandlers`
 * (`kreis-echte-handler.mount.ts`) with the mirror a founder's invitation
 * leaves — B owner (C's contact), A and C members — and no contact with A.
 * Measured is what the handler would put on screen (`setIncomingCall`).
 *
 * Counter-checks at the instrument: the same ring for a group C does not have
 * must stay silent, and the same person's DIRECT call scope is not touched
 * here (the smoke `call-stranger-gate` section 6 holds it).
 *
 * Harness from `kreis-echte-handler-wire.spec.ts` (own server, WS shim, STUN only).
 * Runs as:  npx playwright test tests/group-ring-non-contact.spec.ts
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
const DB = `/tmp/aregoland-3509ao-${process.pid}.db`;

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
  page.on('console', (m) => { if (/group-ring|P2P|gate/i.test(m.text())) console.log(`[${name}] ${m.text()}`); });
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/blank-3509', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/blank-3509');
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
    saveGroupMeta({ id: gid, name: 'Ringtest', createdAt: new Date().toISOString(),
      ...(arrival ? { arrival: { ...arrival, at: new Date().toISOString() } } : {}) });
    saveGroupMembers(gid, [
      { deviceId: owner, displayName: 'B', role: 'owner' as const },
      ...members.map((deviceId) => ({ deviceId, displayName: deviceId.slice(0, 6), role: 'member' as const })),
    ]);
  }, { gid, owner, members, arrival });
}

/** A rings `gid` the way `startGroupCall` does: the door's pass, then `sendGroupCallRing`. */
async function klingle(a: Geraet, c: Geraet, gid: string): Promise<boolean> {
  return a.page.evaluate(async ({ me, target, gid }) => {
    const w = window as any;
    const { openDirectFanout } = await import('/src/app/lib/delivery-pipeline.ts');
    const fan = openDirectFanout('group-call', { fromDeviceId: me, anchors: [target] });
    const ziel = fan.targets.find((t: any) => t.deviceId === target);
    if (!ziel) return false;
    const callSpaceId = `group:${crypto.randomUUID()}`;
    for (let i = 0; i < 10; i++) {
      const sent = await w.__p2p.sendGroupCallRing(ziel.room, {
        _t: 'group_call_ring', callSpaceId, callType: 'audio', senderDeviceId: me, senderName: '',
        contextName: 'Ringtest', memberDeviceIds: [target, me], ts: new Date().toISOString(), groupId: gid,
      });
      if (sent) { w.__lastCallSpace = callSpaceId; return true; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }, { me: a.deviceId, target: c.deviceId, gid });
}

async function fall(browser: Browser, policy: 'allow' | 'block', mitAnkunft = true) {
  const a = await createGeraet(browser, 'A-Anrufer');
  const c = await createGeraet(browser, 'C-Empfaenger');
  const B = 'b'.repeat(8) + '-founder-contact-of-c';
  const raum = await a.page.evaluate(async ({ me, other }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(me, other);
  }, { me: a.deviceId, other: c.deviceId });

  // C: B is its contact, A is not. A: B is its contact, C is not.
  await starteLeitung(c, raum, [B]);
  // The stranger policy decides whether the frame filter in front of the handlers runs (3509ae).
  await c.page.evaluate((p) => localStorage.setItem('aregoland_unknown_policy', p), policy);
  await starteLeitung(a, raum, [B]);
  const gid = `group-ring-3509ao-${Date.now().toString(16)}`;
  // Without the arrival record (a group from before 3509s) the founder check decides.
  await spiegel(c, gid, B, [a.deviceId, c.deviceId], mitAnkunft ? { by: B, byContact: true } : undefined);
  await spiegel(a, gid, B, [a.deviceId, c.deviceId], { by: B, byContact: true });

  // C runs the real handlers; the spy keeps what would stand on screen.
  const montiert = await c.page.evaluate(async () => {
    const w = window as any;
    w.__incoming = null;
    const spy = (v: unknown) => { w.__incoming = typeof v === 'function' ? (v as (x: unknown) => unknown)(w.__incoming) : v; };
    const M = await import('/tests/kreis-echte-handler.mount.ts');
    return M.mountRealHandlers(w.__p2p, spy);
  });
  expect(montiert, 'die echten Empfangs-Handler stehen').toBe(true);

  for (const g of [c, a]) await g.page.evaluate(() => (window as any).__p2p.connect((window as any).__raum));
  expect(await warteSignal(a.page, 90_000), 'die Leitung A–C steht geprüft').toBe(true);
  expect(await warteSignal(c.page, 30_000), '…auch auf C').toBe(true);

  // Counter-check first: a group C does not have stays silent.
  expect(await klingle(a, c, `group-ring-3509ao-fremd`), 'A sendet das Klingeln (fremde Gruppe)').toBe(true);
  await sleep(3_000);
  expect(await c.page.evaluate(() => (window as any).__incoming), 'eine Gruppe, die C nicht hat, klingelt nicht').toBeNull();

  // The case of the device run.
  expect(await klingle(a, c, gid), 'A sendet das Klingeln').toBe(true);
  await expect.poll(
    () => c.page.evaluate(() => (window as any).__incoming?.groupCall?.callSpaceId ?? null),
    { timeout: 10_000, message: 'C klingelt für das Mit-Mitglied A' },
  ).toBe(await a.page.evaluate(() => (window as any).__lastCallSpace));
}

test('a non-contact co-member rings me for a group a contact founded (strangers allowed)', async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, 'allow');
});

test('…and with strangers blocked (the frame filter in front of the handlers)', async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, 'block');
});

test('…a group from before the arrival record: the founder check decides', async ({ browser }) => {
  test.setTimeout(240_000);
  await fall(browser, 'block', false);
});
