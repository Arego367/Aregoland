import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 4009bc — a member's post never reached the founder (dev, 28.11.2026, 6:P51:
 * house PrüfHaus, founder Prüf-A, Prüf-B Admin; „Post-B2" stood at B only,
 * the founder's own posts reached B within seconds).
 *
 * Two accounts on the real signaling server: A founds, B joins through A as
 * a house profile and is no contact of A. The house version is one counter,
 * and the founder changes the house most — here A is two changes ahead when
 * B writes her post. B's probe loses, A never asks her; the state she pushes
 * to A herself (2957dd) comes as a NOT-NEWER sync, and that path took
 * channels, rooms and reports, never posts.
 *
 * SEE: A's store holds B's post — as a guest and as an Admin (the founder's
 * „Rolle zuweisen" with its signed grant, as `applyRoleChange` writes it).
 *
 * MUTANT (tests/mutants/tests/house-member-post-2ctx.spec.ts.patch): the
 * not-newer sync takes no posts again → red.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-member-post-${process.pid}.db`;
const HOUSE = 'Prüfhaus Termine';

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
  throw new Error('signaling server not ready');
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

async function serverMitStufe(ids: string[]): Promise<void> {
  const gone = new Promise<void>((r) => server.once('exit', () => r()));
  server.kill('SIGTERM');
  await gone;
  await startServer({ AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(ids.map((id) => [id, 18]))) });
}

const VITE_PATH = /^\/(src|node_modules|@|tests)\//;

/** A device whose network can be cut: `offline.on` drops every server call and the sockets. */
type Geraet = { ctx: BrowserContext; page: Page; net: { off: boolean; dropSyncTo?: string; dropped?: number; holdSyncTo?: string; held?: Array<() => void> } };

async function geraet(browser: Browser): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const net: Geraet['net'] = { off: false };
  await ctx.addInitScript((wsBase) => {
    localStorage.setItem('aregoland_language', 'de');
    const Orig = window.WebSocket;
    const w = window as unknown as { __offline: boolean; __sockets: WebSocket[] };
    w.__offline = false;
    w.__sockets = [];
    // @ts-expect-error — test shim, replaces the constructor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        // Offline: a line that never opens (port 9 discards).
        if (w.__offline) url = 'ws://127.0.0.1:9/offline';
        super(url, protocols);
        w.__sockets.push(this);
      }
    };
  }, WS_BASE);
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const art = req.resourceType();
    if ((art !== 'fetch' && art !== 'xhr') || VITE_PATH.test(url.pathname)) return route.continue();
    if (net.off) return route.abort('internetdisconnected');
    if (net.dropSyncTo && url.pathname === '/space-sync' && req.method() === 'POST') {
      try {
        if (JSON.parse(req.postData() ?? '{}').target_user_id === net.dropSyncTo) { net.dropped = (net.dropped ?? 0) + 1; return route.abort('connectionreset'); }
      } catch { /* not ours */ }
    }
    // 4012ax: held syncs to one device — released later in an order the test picks.
    if (net.holdSyncTo && url.pathname === '/space-sync' && req.method() === 'POST') {
      let mine = false;
      try { mine = JSON.parse(req.postData() ?? '{}').target_user_id === net.holdSyncTo; } catch { /* not ours */ }
      if (mine) await new Promise<void>((res) => (net.held ??= []).push(res));
    }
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
  return { ctx, page: await ctx.newPage(), net };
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

async function haus(page: Page): Promise<string> {
  return page.evaluate(async (name) => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const meId = loadIdentity()!;
    const id = await createSpaceId(meId.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name, description: '', template: 'club', color: 'blue', founderId: meId.deviceId,
      members: [{ deviceId: meId.deviceId, displayName: 'A', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Global', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const r = await initSpaceSubscription(id, meId.deviceId, tryOwnerAuth(meId)!, name);
    if (!r.ok) throw new Error('anchor refused');
    return id;
  }, HOUSE);
}

/**
 * B joins through A. `alsProfil`: as the join dialog does by default
 * („Hauptprofil verwenden" off) — a new house profile with its own key; the
 * answer is the device id the house knows B by.
 */
async function mitglied(A: Page, B: Page, spaceId: string, aId: string, bMain: string, name: string, alsProfil = false): Promise<string> {
  const code = await A.evaluate(async (id) => {
    const { issueHouseInvite } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    const r: any = await issueHouseInvite(loadIdentity()!, sp, 'guest', null);
    return r.ok ? r.code : `fail:${r.reason}`;
  }, spaceId);
  expect(code).toMatch(/^[A-Z0-9]{4,8}$/);
  const joined = await B.evaluate(async ({ code, name, alsProfil }) => {
    const { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const look: any = await lookupHouseInvite(code);
    if (!look.ok) return { r: `lookup:${look.reason}`, id: '' };
    let me = loadIdentity()!;
    let user_name = name;
    if (alsProfil) {
      const { bindJoinProfile } = await import('/src/app/lib/identities/join-profile.ts');
      const bound: any = await bindJoinProfile(look.invite.spaceId, { useMain: false, pick: 'neu', nick: name }, true);
      if (bound.status !== 'bound') return { r: `profile:${bound.status}`, id: '' };
      const { hausIdentity } = await import('/src/app/lib/identities/haus-identity.ts');
      const { ownShareableNameAs } = await import('/src/app/lib/app-helpers.ts');
      me = hausIdentity(look.invite.spaceId)!;
      user_name = ownShareableNameAs(me.deviceId);
    }
    const r: any = await sendHouseJoin(me, tryOwnerAuth(me)!, {
      spaceId: look.invite.spaceId, spaceName: look.invite.spaceName, founderId: look.invite.founderId,
      user_name, name_kind: 'displayName', inviteCode: look.invite.inviteCode,
    });
    return { r: r.ok ? 'ok' : `join:${r.reason}`, id: me.deviceId };
  }, { code, name, alsProfil });
  expect(joined.r).toBe('ok');
  const bId = joined.id;
  if (alsProfil) expect(bId).not.toBe(bMain);
  const approved = await A.evaluate(async ({ id, bId }) => {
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
  await expect.poll(() => B.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).some((s) => s.id === id && (s.members ?? []).length >= 2), spaceId),
    { message: `${name} holds the house`, timeout: 60_000, intervals: [1000] }).toBe(true);
  return bId;
}

async function dump(page: Page, label: string): Promise<void> {
  const snap = await page.locator('body').ariaSnapshot().catch((e) => String(e));
  try { writeFileSync(`/tmp/hae-${label}.txt`, snap); } catch { /* only a dump */ }
  console.log(`DUMP ${label}: /tmp/hae-${label}.txt (${snap.length})`);
}

async function openHouse(page: Page): Promise<void> {
  // After a reload the app may stand on the dashboard, the house list or the house.
  const heading = page.getByRole('heading', { name: HOUSE, level: 1 });
  for (let i = 0; i < 30; i++) {
    if (await heading.isVisible().catch(() => false)) {
      // In the house: back to its start (a settings sub-screen has the same heading).
      return;
    }
    const row = page.getByText(HOUSE).first();
    if (await row.isVisible().catch(() => false)) { await row.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(500); continue; }
    const tile = page.getByText('Haus', { exact: true }).first();
    if (await tile.isVisible().catch(() => false)) { await tile.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(500); continue; }
    await page.waitForTimeout(500);
  }
  throw new Error('house not reachable');
}

/** The event titles this device's store holds for the house. */
function termine(page: Page, spaceId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return (sp?.posts ?? []).filter((p: any) => p.badge === 'event').map((p: any) => p.title);
  }, spaceId);
}

/**
 * Polls the member's Termine; every 20 s she reopens the app — on opening the
 * house she asks the founder for his state (`space-sync-request`), the way
 * that also runs on dev after a reload.
 */
async function memberTermine(B: Geraet, spaceId: string, want: string[], message: string): Promise<void> {
  const deadline = Date.now() + 150_000;
  let last: string[] = [];
  while (Date.now() < deadline) {
    for (let i = 0; i < 10; i++) {
      last = (await termine(B.page, spaceId)).sort();
      if (last.join('|') === [...want].sort().join('|')) return;
      await B.page.waitForTimeout(2000);
    }
    await B.page.reload();
    await openHouse(B.page);
  }
  expect(last, message).toEqual([...want].sort());
}

async function setup(browser: Browser) {
  const A = await geraet(browser);
  const B = await geraet(browser);
  const logs: Record<string, string[]> = { A: [], B: [] };
  for (const [k, d] of Object.entries({ A, B })) d.page.on('console', (m) => logs[k].push(`[${m.type()}] ${m.text()}`));
  const aId = await konto(A.page);
  const bMain = await konto(B.page);
  await serverMitStufe([aId, bMain]);
  await volljaehrig(A.page);
  await volljaehrig(B.page);
  const spaceId = await haus(A.page);
  // As the join dialog does by default: a house profile of its own.
  const bId = await mitglied(A.page, B.page, spaceId, aId, bMain, 'Lena', process.env.HAE_PROFILE !== '0');
  return { A, B, logs, spaceId, bId };
}

/** The post titles this device's store holds for the house. */
function posts(page: Page, spaceId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return (sp?.posts ?? []).map((p: any) => p.title);
  }, spaceId);
}

async function memberPost(browser: Browser, admin: boolean): Promise<void> {
  const { A, B, logs, spaceId, bId } = await setup(browser);
  try {
    if (admin) {
      // As the founder's „Rolle zuweisen" (`applyRoleChange`): the role list, a fresh stamp, the signed grant, the version up.
      await A.page.evaluate(async ({ id, bId }) => {
        const { setMemberRole, memberRoleList } = await import('/src/app/lib/spaces-domain.ts');
        const { createRoleGrant } = await import('/src/app/lib/space-role-signature.ts');
        const all = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
        const sp = all.find((x: { id: string }) => x.id === id);
        const i = sp.members.findIndex((m: any) => m.deviceId === bId);
        const m = { ...setMemberRole(sp.members[i], 'admin'), updatedAt: new Date().toISOString() };
        const grant = await createRoleGrant({ spaceId: id, targetDeviceId: bId, roles: memberRoleList(m), allowTouch: true });
        if (!grant) throw new Error('no role grant');
        sp.members[i] = { ...m, roleGrant: grant };
        localStorage.setItem('aregoland_spaces', JSON.stringify(all));
        const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId;
        const { SpaceVersionStore } = await import('/src/app/lib/gossip.ts');
        SpaceVersionStore.increment(id, me, 'founder');
      }, { id: spaceId, bId });
      const bRole = () => B.page.evaluate(({ id, bId }) => (JSON.parse(localStorage.getItem('aregoland_spaces') || '[]').find((s: any) => s.id === id)?.members ?? []).find((m: any) => m.deviceId === bId)?.role, { id: spaceId, bId });
      const deadline = Date.now() + 150_000;
      for (const d of [A, B]) { await d.page.reload(); await openHouse(d.page); }
      while (Date.now() < deadline && (await bRole()) !== 'admin') { await B.page.waitForTimeout(3000); if ((Date.now() / 1000 | 0) % 30 < 3) { await B.page.reload(); await openHouse(B.page); } }
      expect(await bRole(), 'B holds its Admin role').toBe('admin');
    }
    for (const d of [A, B]) { await d.page.reload(); await openHouse(d.page); }
    {
      // The founder changes the house twice more before the member's post (its version runs ahead).
      await A.page.evaluate(async ({ id }) => {
        const all = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
        const sp = all.find((x: { id: string }) => x.id === id);
        const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId;
        sp.description = 'geändert';
        localStorage.setItem('aregoland_spaces', JSON.stringify(all));
        const { SpaceVersionStore } = await import('/src/app/lib/gossip.ts');
        SpaceVersionStore.increment(id, me, 'founder');
        SpaceVersionStore.increment(id, me, 'founder');
      }, { id: spaceId });
    }
    // As `handleCreatePost` + `updateSpace` do: the post into the store, the version up, then the probe.
    await B.page.evaluate(async ({ id, bId }) => {
      const all = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
      const sp = all.find((x: { id: string }) => x.id === id);
      const role = (sp.members.find((m: any) => m.deviceId === bId)?.role) ?? 'guest';
      sp.posts = [{ id: `post-mp-${Date.now()}`, authorId: bId, authorName: 'Lena', authorRole: role, title: 'Post-B', text: 'x', badge: 'news',
        pinned: false, public: true, upvotes: [], comments: [], createdAt: new Date().toISOString() }, ...(sp.posts ?? [])];
      localStorage.setItem('aregoland_spaces', JSON.stringify(all));
      const { SpaceVersionStore } = await import('/src/app/lib/gossip.ts');
      SpaceVersionStore.increment(id, bId, role);
    }, { id: spaceId, bId });
    // On opening the house again B probes its newer version on the meta line.
    await B.page.reload();
    await openHouse(B.page);
    const role = await B.page.evaluate(({ id, bId }) => (JSON.parse(localStorage.getItem('aregoland_spaces') || '[]').find((s: any) => s.id === id)?.members ?? []).find((m: any) => m.deviceId === bId)?.role, { id: spaceId, bId });
    const v = async (pg: Page) => pg.evaluate(async (id) => (await import('/src/app/lib/gossip.ts')).SpaceVersionStore.get(id).version, spaceId);
    console.log(`member role at B: ${role}; versions A ${await v(A.page)} B ${await v(B.page)}`);
    // The founder keeps the house open, as in the dev report. The member opens
    // it again now and then: each opening probes again (a push lost while a
    // line was still logging in is taken up by the next exchange).
    const deadline = Date.now() + 180_000;
    let held: string[] = [];
    while (Date.now() < deadline) {
      for (let i = 0; i < 10 && !(held = await posts(A.page, spaceId)).includes('Post-B'); i++) await A.page.waitForTimeout(3000);
      if (held.includes('Post-B')) break;
      await B.page.reload();
      await openHouse(B.page);
    }
    expect(held, 'the founder holds the member\'s post').toContain('Post-B');
  } finally {
    writeFileSync(`/tmp/hmp-${admin ? 'admin' : 'guest'}-A.txt`, logs.A.join('\n'));
    writeFileSync(`/tmp/hmp-${admin ? 'admin' : 'guest'}-B.txt`, logs.B.join('\n'));
  }
}

test('6.88 — a guest\'s post reaches the founder whose house version runs ahead', async ({ browser }) => {
  test.setTimeout(600_000);
  await memberPost(browser, false);
});

test('6.88 — an Admin\'s post reaches the founder whose house version runs ahead (6:P51)', async ({ browser }) => {
  test.setTimeout(600_000);
  await memberPost(browser, true);
});
