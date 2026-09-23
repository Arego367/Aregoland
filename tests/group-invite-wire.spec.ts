import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * The group invitation over the real wire (11.46, cover sheet 1970).
 *
 * The smoke runs next to this one (`group-invite-delivery.smoke.mjs` and its
 * siblings) cut the real `onGroupEvent` out of the hook and feed it directly.
 * What they cannot reach is the piece between the sender's
 * `dispatchGroupEvent` and that handler: the actual connection, the outbox and
 * the flush that hands a parked invitation on. That is where 1950 sat.
 *
 * Here BOTH sides are the full app, nothing wired by hand: two browser
 * contexts (= two devices) with real identities, each other's contact, over a
 * real signaling server and real WebRTC. The owner creates the group through
 * the „Gruppe erstellen" sheet, so the invitation leaves through the app's own
 * `announceNewGroup` → `dispatchGroupEvent` → `deliver("group-timeline")`, and
 * arrives in the guest's own `use-p2p-handlers`.
 *
 * What it measures:
 *
 *  1. Guest online: the group appears on the guest's device — meta, member
 *     list with the owner as `owner`, the chat entry, and the card in the
 *     guest's Kreis. The owner's side reads `arrived` and says so; the outbox
 *     for that room holds nothing of the group.
 *  2. Guest offline (page gone, storage kept): the invitation parks. The owner
 *     reads `on-the-way` and the Kreis says so in the row above the groups —
 *     and the guest has nothing. Then the guest's app starts again; the
 *     owner's app hands the parked invitation on by itself (nothing in this
 *     run triggers a flush), the group appears on the guest's side, and the
 *     owner's row disappears because the state turned to `arrived` (11.46:
 *     read off the queue, not kept).
 *
 * NOT measured here: the contentless wakeup. It goes out as a push
 * (`/push/wakeup` → FCM / web push), and a browser context has no push
 * channel to receive it on. The guest's return is its own app start — which
 * is also what the wakeup leads to on a phone. The wakeup itself is held by
 * `group-invite-delivery.smoke.mjs` and the delivery rows (Card 0.57).
 *
 * Harness from `tests/call-2ctx-e2e.spec.ts` via
 * `tests/group-leave-fanout-wire.spec.ts` (own signaling server as a
 * subprocess, own DB, WS shim, STUN only) — taken over, not reinvented
 * (**A13**). The port is ALLOCATED (`signaling-server/test-port.mjs`).
 *
 * Runs as:  npm run test:group-invite-wire
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-1970-${process.pid}.db`;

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
  throw new Error(`Signaling server not ready on ${PORT}\n${errOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

type Device = { ctx: BrowserContext; page: Page; deviceId: string; publicKeyJwk: unknown };

/** Routes and shim every page of a device needs — also the page the guest comes back on. */
async function preparePage(page: Page): Promise<void> {
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.route('**/e2e-1970-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
}

/** A device with a real identity, consent and level — the app itself starts later, in `boot`. */
async function createDevice(browser: Browser, name: string): Promise<Device> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — test shim
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  // Test shim, read-only: remembers every peer connection the app opens, so the
  // run can see the line stand without reaching into the app's manager.
  await ctx.addInitScript(() => {
    const Orig = window.RTCPeerConnection;
    const all: RTCPeerConnection[] = [];
    (window as any).__pcs = all;
    // @ts-expect-error — test shim
    window.RTCPeerConnection = class extends Orig {
      constructor(cfg?: RTCConfiguration) { super(cfg); all.push(this); }
    };
  });
  const page = await ctx.newPage();
  await preparePage(page);
  await page.goto('/');
  const ident = await page.evaluate(async (n) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity(n);
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
    return { deviceId: id.deviceId as string, publicKeyJwk: id.publicKeyJwk };
  }, name);
  return { ctx, page, ...ident };
}

/**
 * Each other's contact, as a finished pairing leaves it: the contact with its
 * real key, status `mutual`, and the 1:1 chat — then the app starts on it.
 * Stored through the app's own functions, not written raw.
 */
async function boot(d: Device, peer: Device, peerName: string): Promise<void> {
  await d.page.evaluate(async ({ id, jwk, n }) => {
    const { saveContact } = await import('/src/app/auth/contacts.ts');
    const { setContactStatus } = await import('/src/app/lib/chats.ts');
    const { ensureContactChat } = await import('/src/app/lib/contact-link.ts');
    const me = JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId;
    saveContact({ deviceId: id, displayName: n, publicKeyJwk: jwk, addedAt: new Date().toISOString() } as any);
    setContactStatus(id, 'mutual');
    ensureContactChat(me, { deviceId: id, displayName: n });
  }, { id: peer.deviceId, jwk: peer.publicKeyJwk, n: peerName });
  await d.page.goto('/');
  await d.page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
}

async function roomOf(page: Page, x: string, y: string): Promise<string> {
  return page.evaluate(async ({ x, y }) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    return deriveRoomId(x, y);
  }, { x, y });
}

/** A direct line of this app stands — some peer connection it opened is `connected`. */
async function lineUp(page: Page): Promise<boolean> {
  return page.evaluate(() => ((window as any).__pcs as RTCPeerConnection[] ?? [])
    .some((pc) => pc.connectionState === 'connected'));
}

/** The four invitation toasts (`kreis.invite*Toast`), as the language file has them. */
const TOAST = {
  arrived: 'Einladung zugestellt.',
  onTheWay: 'Einladung ist unterwegs. Sie kommt an, sobald sie durchgeht.',
};

/**
 * Owner creates the group through the Kreis sheet, with the guest picked.
 * Returns its id and the toast the owner was shown for the invitation.
 */
async function createGroupViaSheet(owner: Device, name: string, guestName: string): Promise<{ gid: string; toast: string }> {
  const page = owner.page;
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await openCreateSheet(page);
  const sheet = page.getByRole('dialog', { name: 'Neue Gruppe' });
  await sheet.getByLabel('Gruppenname').fill(name);
  await sheet.getByText(guestName, { exact: true }).click();
  await expect(sheet.getByText('Mitglieder hinzufügen (1)')).toBeVisible();
  await sheet.getByRole('button', { name: 'Gruppe anlegen' }).click();
  // The toast is read while it stands — it goes away by itself.
  const toastLoc = page.getByText(TOAST.arrived, { exact: true }).or(page.getByText(TOAST.onTheWay, { exact: true }));
  await expect(toastLoc.first()).toBeVisible({ timeout: 15_000 });
  const toast = (await toastLoc.first().textContent())?.trim() ?? '';
  // Found through the owner's own store, by name — the id is the app's, not ours.
  let gid = '';
  await expect.poll(async () => {
    gid = await page.evaluate(async (n) => {
      const { loadPersistedChats } = await import('/src/app/lib/chats.ts');
      return loadPersistedChats().find((c: any) => c.isGroup && c.name === n)?.id ?? '';
    }, name);
    return gid;
  }, { timeout: 10_000 }).not.toBe('');
  return { gid, toast };
}

/** „Gruppe erstellen" sits in the header menu (the avatar, „Menü"). */
async function openCreateSheet(page: Page): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Neue Gruppe' });
  await expect(async () => {
    await page.getByRole('button', { name: 'Menü' }).first().click({ timeout: 2000 });
    await page.getByRole('menuitem', { name: 'Gruppe erstellen' }).click({ timeout: 2000 });
    await expect(sheet).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}

/** Back to the dashboard the way a person goes: the back arrow, until the tiles stand. */
async function toDashboard(page: Page): Promise<void> {
  const tile = page.locator('[data-testid="dashboard-tile-kreis"]');
  await expect(async () => {
    if (!(await tile.isVisible())) await page.getByRole('button', { name: 'Zurück' }).first().click({ timeout: 2000 });
    await expect(tile).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
}

async function inviteStatus(page: Page, gid: string): Promise<string | null> {
  return page.evaluate(async (g) => {
    const { groupInviteStatus } = await import('/src/app/lib/group-invite-status.ts');
    return groupInviteStatus(g);
  }, gid);
}

async function outboxKeys(page: Page, room: string): Promise<string[]> {
  return page.evaluate(async (r) => {
    const { loadGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
    return loadGroupEventPending(r).map((q: any) => q.key as string);
  }, room);
}

/** What the guest's device holds of this group. */
async function guestHolds(page: Page, gid: string) {
  return page.evaluate(async (g) => {
    const { loadGroupMeta, loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { loadPersistedChats } = await import('/src/app/lib/chats.ts');
    return {
      name: loadGroupMeta(g)?.name ?? null,
      members: loadGroupMembers(g).map((m: any) => ({ deviceId: m.deviceId, role: m.role })),
      chat: loadPersistedChats().some((c: any) => c.id === g && c.isGroup),
    };
  }, gid);
}

test('1970: the group invitation arrives over the wire — live, and parked while the guest is away', async ({ browser }) => {
  // Real WebRTC between two full apps, plus a restart of one of them. Healthy
  // it takes ~41 s. The budget lies above the DECLARED patience — otherwise
  // the longest wait could never run out (the rule in `core-flows-gate.sh` at
  // `group-leave-fanout-wire.spec.ts`: summed to the `});` and into the
  // helpers, nested limits not added):
  //   createGroupViaSheet 2 × (20 sheet + 5 member count + 15 toast + 10 id) = 100
  //   toDashboard         2 × 20                                            =  40
  //   case 1: 30 + 30 line, 20 arrival, 10 card, 15 state                   = 105
  //   case 2: 30 line down, 15 park, 15 state, 10 row, 60 arrival,
  //           15 state, 10 row gone                                         = 155
  //   declared 400 s → budget 480 s. Whoever raises a wait redoes the sum.
  test.setTimeout(480_000);

  const owner = await createDevice(browser, 'Anna');
  const guest = await createDevice(browser, 'Ben');
  await boot(owner, guest, 'Ben');
  await boot(guest, owner, 'Anna');
  const room = await roomOf(owner.page, owner.deviceId, guest.deviceId);

  // Build check: both apps opened the line to each other by themselves (the
  // 1:1 chat makes them join the pair room at start). Without it a later
  // „nothing arrived" would say nothing.
  await expect.poll(() => lineUp(owner.page), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => lineUp(guest.page), { timeout: 30_000 }).toBe(true);

  // ── 1. Guest online ──────────────────────────────────────────────────────
  const G1 = 'Leitungsgruppe';
  const { gid: gid1, toast: toast1 } = await createGroupViaSheet(owner, G1, 'Ben');

  // THE CORE: the group stands on the guest's device, built by its own handler.
  await expect.poll(() => guestHolds(guest.page, gid1), { timeout: 20_000 }).toEqual({
    name: G1,
    members: expect.arrayContaining([
      { deviceId: owner.deviceId, role: 'owner' },
      { deviceId: guest.deviceId, role: 'member' },
    ]),
    chat: true,
  });
  // … and the guest sees it where a person looks: the card in the Kreis.
  await guest.page.click('[data-testid="dashboard-tile-kreis"]');
  await expect(guest.page.getByRole('button', { name: new RegExp(G1) }).first()).toBeVisible({ timeout: 10_000 });

  // The owner's side reads true: arrived, told so, nothing waiting.
  await expect.poll(() => inviteStatus(owner.page, gid1), { timeout: 15_000 }).toBe('arrived');
  console.log(`[1970] toast, guest online: ${toast1}`);
  expect((await outboxKeys(owner.page, room)).filter((k) => k.includes(gid1))).toEqual([]);

  // ── 2. Guest away: the invitation parks and arrives after the return ────
  // Page gone, storage kept — the device is off, not wiped.
  await guest.page.close();
  // The owner's app notices the line is gone before it invites — otherwise
  // this would measure a send into a line that only looks alive.
  await expect.poll(() => lineUp(owner.page), { timeout: 30_000 }).toBe(false);
  await toDashboard(owner.page);
  const G2 = 'Wartegruppe';
  const { gid: gid2, toast: toast2 } = await createGroupViaSheet(owner, G2, 'Ben');

  // Parked, and the owner is told the truth: on the way — not arrived, not lost.
  await expect.poll(() => outboxKeys(owner.page, room), { timeout: 15_000 })
    .toContainEqual(expect.stringContaining(gid2));
  await expect.poll(() => inviteStatus(owner.page, gid2), { timeout: 15_000 }).toBe('on-the-way');
  expect(toast2).toBe(TOAST.onTheWay);
  // The row above the groups in the owner's Kreis names it.
  await toDashboard(owner.page);
  await owner.page.click('[data-testid="dashboard-tile-kreis"]');
  const row = owner.page.getByText('Die Einladung ist noch unterwegs. Dein Gerät schickt sie weiter, bis sie da ist.');
  await expect(row).toBeVisible({ timeout: 10_000 });

  // The guest comes back — same device, same storage, app started fresh.
  const back = await guest.ctx.newPage();
  await preparePage(back);
  // Counter-check before the app starts: nothing of the group reached the
  // guest while it was away. The arrival below is the flush, not a leftover.
  await back.goto('/e2e-1970-blank');
  expect(await guestHolds(back, gid2)).toEqual({ name: null, members: [], chat: false });
  // The app starts on whatever screen it was left on (here the Kreis) — nothing
  // is clicked: what follows has to happen by itself.
  await back.goto('/');

  // THE CORE of the second half: handed on by the owner's app, filed by the guest's.
  await expect.poll(() => guestHolds(back, gid2), { timeout: 60_000 }).toEqual({
    name: G2,
    members: expect.arrayContaining([
      { deviceId: owner.deviceId, role: 'owner' },
      { deviceId: guest.deviceId, role: 'member' },
    ]),
    chat: true,
  });

  // The owner's side follows by itself: arrived, the queue cleared, the row gone.
  await expect.poll(() => inviteStatus(owner.page, gid2), { timeout: 15_000 }).toBe('arrived');
  expect((await outboxKeys(owner.page, room)).filter((k) => k.includes(gid2))).toEqual([]);
  await expect(row).toHaveCount(0, { timeout: 10_000 });

  await owner.ctx.close(); await guest.ctx.close();
});
