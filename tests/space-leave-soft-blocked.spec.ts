import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 4015ah (P58/P61 red on dev, card 6.138): a member the house SOFT-BLOCKED may
 * no longer post there, but may still leave it. Before, `/space-sync` refused
 * the leave with 403 (`soft_blocked`) — the member was gone on their own
 * device and stayed in the founder's and every other member's members tab for
 * good, while their device sent the leave again for seven days. The leave now
 * rides the report mark (`report: true`, 2961ax) and the receiver takes a leave
 * out of a marked packet (`reportMarkCarries`).
 *
 * A real signaling server, three browsers: A founds a house, B joins under a
 * house profile (as the join dialog does), C joins, A soft-blocks B
 * („space-post", as the house screen does after a report), B leaves — B is
 * gone at A and at C within a minute.
 *
 * MUTANT (tests/mutants/tests/space-leave-soft-blocked.spec.ts.patch): the
 * leave goes out unmarked → B stays at A.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-leave-blocked-${process.pid}.db`;

let server: ChildProcess;
let HTTP_BASE = '';
let SERVER_PORT = '';
let WS_BASE = '';

async function startServer(env: Record<string, string> = {}): Promise<void> {
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT: SERVER_PORT, NODE_ENV: 'test', S3_BUCKET: '', ...env },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${HTTP_BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Signaling-Server nicht bereit');
}

test.beforeAll(async () => {
  SERVER_PORT = String(await smokePort(__filename));
  HTTP_BASE = `http://127.0.0.1:${SERVER_PORT}`;
  WS_BASE = `ws://127.0.0.1:${SERVER_PORT}`;
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  await startServer();
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

/** The same server again with these accounts at 18 — the level comes only from the env list (keyed by device id). */
async function serverMitStufe(ids: string[]): Promise<void> {
  const gone = new Promise<void>((r) => server.once('exit', () => r()));
  server.kill('SIGTERM');
  await gone;
  await startServer({ AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(ids.map((id) => [id, 18]))) });
}

/** Paths Vite answers — every other `fetch` goes to the test server. */
const VITE_PATH = /^\/(src|node_modules|@|tests)\//;

async function geraet(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript((wsBase) => {
    localStorage.setItem('aregoland_language', 'de');
    const Orig = window.WebSocket;
    // @ts-expect-error — test shim, replaces the constructor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const art = req.resourceType();
    if ((art !== 'fetch' && art !== 'xhr') || VITE_PATH.test(url.pathname)) return route.continue();
    if (url.pathname === '/turn-credentials') return route.fulfill({ status: 404, body: '' });
    try {
      const upstream = await fetch(`${HTTP_BASE}${url.pathname}${url.search}`, {
        method: req.method(),
        body: req.postDataBuffer() ?? undefined,
        headers: Object.fromEntries(
          Object.entries(req.headers()).filter(([k]) => !['host', 'origin', 'referer', 'content-length'].includes(k)),
        ),
      });
      await route.fulfill({
        status: upstream.status,
        headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' },
        body: Buffer.from(await upstream.arrayBuffer()),
      });
    } catch {
      await route.abort();
    }
  });
  return { ctx, page: await ctx.newPage() };
}


async function konto(page: Page): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'), undefined, { timeout: 30_000 });
  await page.evaluate(async () => {
    (await import('/src/app/lib/privacy-consent.ts')).recordPrivacyConsent();
    await (await import('/src/app/lib/fsk-actions.ts')).createOwnAccount();
    (await import('/src/app/auth/fsk.ts')).markOnboardingDone();
  });
  return page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
}
async function volljaehrig(page: Page): Promise<void> {
  await page.reload();
  await expect.poll(() => page.evaluate(() => {
    try { return Number(JSON.parse(localStorage.getItem('aregoland_fsk') ?? 'null')?.level) >= 18; } catch { return false; }
  }), { timeout: 60_000, intervals: [500] }).toBe(true);
}


async function founds(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const meId = loadIdentity()!;
    const id = await createSpaceId(meId.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: 'Seite', description: 'Beschreibung', template: 'club', color: 'blue', founderId: meId.deviceId,
      members: [{ deviceId: meId.deviceId, displayName: 'A', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Global', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const r = await initSpaceSubscription(id, meId.deviceId, tryOwnerAuth(meId)!, 'Seite');
    if (!r.ok) throw new Error('anchor refused');
    return id;
  });
}

async function joins(A: { page: Page }, B: { page: Page }, spaceId: string, aId: string, bId: string, name: string): Promise<void> {
  const asked = await B.page.evaluate(async ({ id, aId, name }) => {
    const { sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const r: any = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: id, spaceName: 'Seite', founderId: aId, user_name: name, name_kind: 'displayName' });
    return r.ok ? 'ok' : r.reason;
  }, { id: spaceId, aId, name });
  expect(asked).toBe('ok');
  const approved = await A.page.evaluate(async ({ id, bId }) => {
    const { fetchJoinRequests } = await import('/src/app/lib/spaces-api.ts');
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    for (let i = 0; i < 40; i++) {
      const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((r: any) => r.user_id === bId && r.space_id === id && r.status === 'pending');
      if (row) return approveJoinRequestFromStore(me, row);
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }, { id: spaceId, bId });
  expect(approved).toBe(true);
  await expect.poll(() => holds(B.page, spaceId, bId), { message: `${name} holds the house`, timeout: 60_000, intervals: [1000] }).toBe(true);
}

const holds = (page: Page, spaceId: string, who: string) => page.evaluate(({ id, who }) => {
  const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
  return !!sp?.members?.some((m: any) => m.deviceId === who);
}, { id: spaceId, who });
test('4015ah: a soft-blocked member still leaves the house', async ({ browser }) => {
  test.setTimeout(600_000);
  const A = await geraet(browser);
  const B = await geraet(browser);
  const C = await geraet(browser);
  const aId = await konto(A.page);
  const bId = await konto(B.page);
  const cId = await konto(C.page);
  await serverMitStufe([aId, bId, cId]);
  for (const d of [A, B, C]) await volljaehrig(d.page);
  const spaceId = await founds(A.page);
  // B joins under a NEW house profile, as the join dialog does by default.
  const bRow = await B.page.evaluate(async ({ id, aId }) => {
    const { sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { bindJoinProfile } = await import('/src/app/lib/identities/join-profile.ts');
    const { hausIdentity } = await import('/src/app/lib/identities/haus-identity.ts');
    const { ownShareableNameAs } = await import('/src/app/lib/app-helpers.ts');
    const bound: any = await bindJoinProfile(id, { useMain: false, pick: 'neu', nick: 'NickB' }, true);
    if (bound.status !== 'bound') return `profile:${bound.status}`;
    const me = hausIdentity(id)!;
    const r: any = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: id, spaceName: 'Seite', founderId: aId, user_name: ownShareableNameAs(me.deviceId), name_kind: 'displayName' });
    return r.ok ? me.deviceId : `join:${r.reason}`;
  }, { id: spaceId, aId });
  const okB = await A.page.evaluate(async ({ id, who }) => {
    const { fetchJoinRequests } = await import('/src/app/lib/spaces-api.ts');
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    for (let i = 0; i < 40; i++) {
      const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((r: any) => r.user_id === who && r.space_id === id && r.status === 'pending');
      if (row) return approveJoinRequestFromStore(me, row);
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }, { id: spaceId, who: bRow });
  expect(okB).toBe(true);
  await expect.poll(() => holds(B.page, spaceId, bRow), { timeout: 60_000, intervals: [1000] }).toBe(true);
  const bIdHouse = bRow;
  await joins(A, C, spaceId, aId, cId, 'NickC');
  await expect.poll(() => holds(C.page, spaceId, bIdHouse), { message: 'C sees B', timeout: 90_000, intervals: [1000] }).toBe(true);
  // As P64/P65 left it on dev: A soft-blocks B in the house before B leaves.
  const blocked = await A.page.evaluate(async ({ id, who }) => {
    const { setSoftBlock } = await import('/src/app/lib/soft-blocks.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const b = await setSoftBlock({ device_id: who, scope: 'space-post', scope_target: id, reason: 'Probe', duration_days: 1, set_by: me.deviceId }, { callerId: me.deviceId, ...tryOwnerAuth(me)! });
    return b ? b.scope : 'refused';
  }, { id: spaceId, who: bIdHouse });
  expect(blocked, 'A soft-blocked B').toBe('space-post');
  const t0 = Date.now();
  const sec = () => Math.round((Date.now() - t0) / 1000);
  const left = await B.page.evaluate(async (id) => {
    const { startSpaceLeave } = await import('/src/app/lib/space-leave-sync.ts');
    const { purgeSpaceData } = await import('/src/app/lib/space-purge.ts');
    const r = await startSpaceLeave(id);
    if (r === 'parked' || r === 'sent' || r === 'done') await purgeSpaceData(id);
    return r;
  }, spaceId);
  console.log('LEFT', left, 'at', sec());
  let aGone = -1, cGone = -1;
  for (let i = 0; i < 18 && (aGone < 0 || cGone < 0); i++) {
    await A.page.waitForTimeout(5_000);
    if (aGone < 0 && !(await holds(A.page, spaceId, bIdHouse))) aGone = sec();
    if (cGone < 0 && !(await holds(C.page, spaceId, bIdHouse))) cGone = sec();
  }
  console.log(`B gone at A: ${aGone}s, at C: ${cGone}s`);
  expect(aGone, 'B gone at the founder').toBeGreaterThan(0);
  expect(cGone, 'B gone at the other member').toBeGreaterThan(0);
  expect(aGone).toBeLessThanOrEqual(65);
});
