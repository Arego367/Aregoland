import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 6:P27 (4012u/4012ad) — a chat a member makes while the founder is offline
 * reaches the founder after the founder's own offline change.
 *
 * Three accounts on the real signaling server, all in the real house screen:
 * A founds, B (house profile, custom role „Helfer“ with „Chats verwalten“)
 * and C join through A. A goes offline (sockets closed and refused, server
 * calls aborted); B creates „Prüf-Neu“ for Gründer, Helfer and Gast and keeps
 * the house open. A, still offline, changes the description, then comes
 * online. SEE: B takes the description and keeps the chat; A lists the chat.
 *
 * WHAT WAS BROKEN (dev 3a7c8726c, 4012t): B showed the chat to the founder
 * ONCE (4007ap). The server buffers no house frame, so one lost POST — the
 * founder's inbox still reconnecting, a token the restarted server forgot, a
 * dropped line — and the founder never got it. Here B's syncs to A are
 * dropped for the first 30 s after A comes online (`P27_DROP_MS`, 0 = off):
 * before the fix A lists only „Global“ minutes later; with it the ladder of
 * `space-list-show.ts` gets through.
 *
 * MUTANT (tests/mutants/tests/house-chat-founder-offline.spec.ts.patch): the
 * showing goes once again → red.
 *
 * Knobs for a look at the history of the dev check (all green without the
 * drop): `P27_PROFILE=0` (main identities), `P27_HISTORY=1` („Helfer“ first
 * with „Sperren und bannen“), `P27_RESTART=1` (server restart before),
 * `P27_OFFLINE_MS` (how long B waits while A is offline).
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-chat-founder-offline-${process.pid}.db`;
const HOUSE = 'Prüfhaus P27';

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

async function offline(d: Geraet, off: boolean): Promise<void> {
  d.net.off = off;
  await d.ctx.setOffline(off);
  await d.page.evaluate((off) => {
    const w = window as unknown as { __offline: boolean; __sockets: WebSocket[] };
    w.__offline = off;
    if (off) for (const ws of w.__sockets) { try { ws.close(); } catch { /* gone */ } }
  }, off);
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

/** The chat names this device's store holds for the house. */
function chats(page: Page, spaceId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return (sp?.channels ?? []).map((c: any) => c.name);
  }, spaceId);
}
function description(page: Page, spaceId: string): Promise<string | null> {
  return page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.description ?? null, spaceId);
}
function roleOf(page: Page, spaceId: string, deviceId: string): Promise<string | null> {
  return page.evaluate(({ id, d }) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return sp?.members?.find((m: any) => m.deviceId === d)?.role ?? null;
  }, { id: spaceId, d: deviceId });
}

async function dump(page: Page, label: string): Promise<void> {
  const snap = await page.locator('body').ariaSnapshot().catch((e) => String(e));
  try { writeFileSync(`/tmp/p27-${label}.txt`, snap); } catch { /* only a dump */ }
  console.log(`DUMP ${label}: /tmp/v/p27-${label}.txt (${snap.length})`);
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

async function settings(page: Page, section: string): Promise<void> {
  const inSettings = await page.getByRole('button', { name: section, exact: true }).first().isVisible().catch(() => false);
  if (!inSettings) await page.getByText('Einstellungen', { exact: true }).first().click({ timeout: 15_000 });
  await page.getByText(section, { exact: true }).first().click({ timeout: 15_000 });
}

test('6:P27 — a chat made while the founder was offline reaches the founder after his own offline change', async ({ browser }) => {
  test.setTimeout(900_000);
  const A = await geraet(browser);
  const B = await geraet(browser);
  const C = await geraet(browser);
  const logs: Record<string, string[]> = { A: [], B: [], C: [] };
  const t0 = Date.now();
  const stage = (s: string) => console.log(`STAGE ${s} +${Math.round((Date.now() - t0) / 1000)}s`);
  for (const [k, d] of Object.entries({ A, B, C })) d.page.on('console', (m) => logs[k].push(`[${m.type()}] ${m.text()}`));
  const aId = await konto(A.page);
  const bMain = await konto(B.page);
  const cMain = await konto(C.page);
  await serverMitStufe([aId, bMain, cMain]);
  await volljaehrig(A.page);
  await volljaehrig(B.page);
  await volljaehrig(C.page);
  const spaceId = await haus(A.page);
  const PROFILE = process.env.P27_PROFILE !== '0';
  const bId = await mitglied(A.page, B.page, spaceId, aId, bMain, 'Berta', PROFILE);
  const cId = await mitglied(A.page, C.page, spaceId, aId, cMain, 'Carl', PROFILE);
  stage(`joined (profiles: ${PROFILE})`);
  // 4012ax: the `sync` probe at B and C says what each sync did with a held chat it lacks.
  for (const d of [A, B, C]) await d.page.evaluate(async () => (await import('/src/app/lib/diagnostics.ts')).setProbeEnabled('sync', true));
  try {
    // A makes the role „Helfer“ with „Chats verwalten“ and gives it to B.
    await A.page.reload();
    await openHouse(A.page);
    await settings(A.page, 'Rollen & Rechte');
    // The section can still be opening when the first click lands — click until the form stands.
    const roleName = A.page.getByPlaceholder('Rollenname eingeben');
    for (let i = 0; i < 5 && !(await roleName.isVisible().catch(() => false)); i++) {
      await A.page.getByRole('button', { name: 'Rolle erstellen' }).first().click({ timeout: 15_000 });
      await roleName.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    }
    await roleName.fill('Helfer', { timeout: 15_000 });
    // As in the check: „Helfer" first only with „Sperren und bannen" (P1) …
    const HISTORY = process.env.P27_HISTORY === '1';
    await A.page.getByRole('switch', { name: HISTORY ? 'Sperren und bannen' : 'Chats verwalten', exact: true }).click({ timeout: 15_000 });
    await A.page.getByRole('button', { name: 'Rolle erstellen', exact: true }).last().click({ timeout: 15_000 });
    await dump(A.page, 'after-role');
    await A.page.getByRole('button', { name: /^Mitglieder verwalten/ }).last().click({ timeout: 15_000 });
    await A.page.getByRole('button', { name: /der Rolle „Helfer“ hinzufügen$/ }).nth(1).click({ timeout: 15_000 });
    await expect.poll(() => roleOf(A.page, spaceId, bId), { timeout: 15_000 }).toBe('Helfer');
    await A.page.keyboard.press('Escape');
    if (HISTORY) {
      // … then edited: „Sperren und bannen" off, „Chats verwalten" on (P27).
      await A.page.waitForTimeout(3000);
      await A.page.getByRole('button', { name: 'Bearbeiten', exact: true }).last().click({ timeout: 15_000 });
      await A.page.getByRole('switch', { name: 'Sperren und bannen', exact: true }).click({ timeout: 15_000 });
      await A.page.getByRole('switch', { name: 'Chats verwalten', exact: true }).click({ timeout: 15_000 });
      await A.page.getByRole('button', { name: 'Rolle bearbeiten', exact: true }).last().click({ timeout: 15_000 });
      await expect.poll(() => A.page.evaluate((id) => {
        const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
        const r = sp?.customRoles?.find((x: any) => x.name === 'Helfer');
        return r ? `${r.permissions.manageChats}/${r.permissions.moderateBlocks}` : null;
      }, spaceId), { timeout: 15_000 }).toBe('true/false');
      stage('role edited');
    }
    // B's own copy takes the role (the screen's probe and A's sync).
    stage('role given');
    await B.page.reload();
    await openHouse(B.page);
    await C.page.reload();
    await openHouse(C.page);
    await expect.poll(() => roleOf(B.page, spaceId, bId), { message: 'B holds the role', timeout: 60_000, intervals: [1000] }).toBe('Helfer');
    await B.page.reload();
    await openHouse(B.page);
    stage('B has the role');
    if (process.env.P27_RESTART === '1') {
      // The dev server restarts on every landing — it forgets every session token.
      await serverMitStufe([aId, bMain, cMain]);
      stage('server restarted');
      await B.page.waitForTimeout(5000);
    }
    await settings(B.page, 'Chats verwalten');
    // A on the house screen, then offline.
    await openHouse(A.page);
    await expect.poll(() => chats(A.page, spaceId)).toEqual(['Global']);
    await offline(A, true);
    stage('A offline');
    // B creates „Prüf-Neu“ for Gründer, Helfer and Gast and keeps the house open.
    await B.page.getByRole('button', { name: 'Chat erstellen' }).click({ timeout: 15_000 });
    await B.page.getByPlaceholder('Chat-Name eingeben').fill('Prüf-Neu');
    const form = B.page.locator('h4', { hasText: 'Chat erstellen' }).locator('xpath=ancestor::*[.//textarea or .//input][1]');
    // „Gast“ stands preselected in the form — a click would take it off again.
    for (const r of ['Gründer', 'Helfer']) await form.getByRole('button', { name: r, exact: true }).first().click({ timeout: 15_000 });
    await B.page.getByRole('button', { name: 'Chat erstellen', exact: true }).last().click({ timeout: 15_000 });
    await expect.poll(() => chats(B.page, spaceId), { timeout: 15_000 }).toContain('Prüf-Neu');
    expect(await B.page.evaluate((id) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return [...(sp?.channels?.find((c: any) => c.name === 'Prüf-Neu')?.readRoles ?? [])].sort().join(',');
    }, spaceId), 'the chat is for founder, Helfer and guest').toBe('Helfer,founder,guest');
    stage('B created the chat');
    // B keeps the house open; a pause like the check's.
    await B.page.waitForTimeout(Number(process.env.P27_OFFLINE_MS ?? 20_000));
    // A, still offline, changes the description.
    await settings(A.page, 'Erscheinungsbild');
    await dump(A.page, 'a-appearance');
    const desc = A.page.getByLabel('Beschreibung', { exact: true }).first();
    await desc.fill('Beschreibung 2', { timeout: 15_000 });
    await desc.blur();
    await expect.poll(() => description(A.page, spaceId), { timeout: 15_000 }).toBe('Beschreibung 2');
    stage('A changed the description offline');
    await A.page.waitForTimeout(10_000);
    const DROP_MS = Number(process.env.P27_DROP_MS ?? 30_000);
    if (DROP_MS) B.net.dropSyncTo = aId;
    // 4012an: A's showing of what it gained goes out once — lost on the way
    // to C (A's inbox reconnecting, a dropped POST), C never took A as the one
    // who showed the chat, and A's deletion stayed there for good.
    // `reorder`: A's syncs to C are held from A coming online and arrive only
    // after the deletion, newest first (dev 4012aw: the founder deleted the chat
    // within a second of taking it in — his showing and his deletion raced).
    const REORDER = process.env.P27_DROP_RESHOW === 'reorder';
    const RESHOW_DROP = process.env.P27_DROP_RESHOW !== '0' && !REORDER;
    if (RESHOW_DROP) A.net.dropSyncTo = cId;
    if (REORDER) A.net.holdSyncTo = cId;
    await offline(A, false);
    stage('A online');
    if (DROP_MS) {
      await A.page.waitForTimeout(DROP_MS);
      B.net.dropSyncTo = undefined;
      stage(`B's syncs to A dropped for ${DROP_MS} ms: ${B.net.dropped ?? 0}`);
    }
    await expect.poll(() => description(B.page, spaceId), { message: 'B takes the description', timeout: 90_000, intervals: [1000] }).toBe('Beschreibung 2');
    stage('B has the description');
    expect(await chats(B.page, spaceId)).toContain('Prüf-Neu');
    await expect.poll(() => chats(A.page, spaceId), { message: 'the founder lists the chat', timeout: Number(process.env.P27_WAIT_MS ?? 150_000), intervals: [2000] }).toContain('Prüf-Neu');
    stage('A has the chat');
    // `through`: A's syncs to C stay lost until after the deletion (dev 4012aw:
    // the founder took the chat in late and deleted it seconds later).
    const THROUGH = process.env.P27_DROP_RESHOW === 'through';
    if (RESHOW_DROP && !THROUGH) {
      await A.page.waitForTimeout(3000);
      A.net.dropSyncTo = undefined;
      stage(`A's syncs to C dropped until A had the chat: ${A.net.dropped ?? 0}`);
    }
    if (process.env.P27_DELETE !== '0') {
      // P27's last part: the founder deletes the chat — it goes at B and C.
      await expect.poll(() => chats(C.page, spaceId), { message: 'C has the chat', timeout: 90_000, intervals: [2000] }).toContain('Prüf-Neu');
      // C hears the house only from the founder from here (dev 4012aw: C kept
      // the chat through reloads after B had lost it) — B's syncs to C are lost.
      if (REORDER || THROUGH) B.net.dropSyncTo = cId;
      if (REORDER) {
        // Deleted at once: the showing to C is still held.
      } else
      // 3004: C takes A's deletion only if A showed C the chat before. A's
      // showing comes again on the ladder (15 s first, `showGainedList`) — in
      // the old code it went once and was lost above.
      if (!THROUGH) await expect.poll(() => C.page.evaluate(({ id, founder }) => {
        const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
        const chat = sp?.channels?.find((c: any) => c.name === 'Prüf-Neu')?.id;
        return !!chat && (sp?.listKnownBy?.[founder] ?? []).includes(chat);
      }, { id: spaceId, founder: aId }), { message: 'C took A as one who showed the chat', timeout: 60_000, intervals: [2000] }).toBe(true);
      stage('C knows A showed the chat');
      await A.page.reload();
      await openHouse(A.page);
      await settings(A.page, 'Chats verwalten');
      // The chat's row: its name, „Bearbeiten“ and the delete button („Entfernen“).
      const row = A.page.locator('div', { has: A.page.getByText('Prüf-Neu', { exact: true }) }).filter({ has: A.page.getByRole('button', { name: 'Bearbeiten', exact: true }) }).last();
      await row.getByRole('button', { name: 'Entfernen', exact: true }).first().click({ timeout: 15_000 });
      for (let i = 0; i < 3; i++) {
        const dialog = A.page.getByRole('alertdialog').last();
        const yes = dialog.getByRole('button', { name: /^(Ja, |Löschen$|Entfernen$)/ }).last();
        if (!(await yes.isVisible().catch(() => false))) break;
        await yes.click({ timeout: 5_000 }).catch(() => {});
        await A.page.waitForTimeout(500);
      }
      await expect.poll(() => chats(A.page, spaceId), { message: 'A deleted the chat', timeout: 15_000 }).not.toContain('Prüf-Neu');
      stage('A deleted the chat');
      await expect.poll(() => chats(B.page, spaceId), { message: 'the deletion reaches B', timeout: 90_000, intervals: [2000] }).not.toContain('Prüf-Neu');
      stage('B lost the chat');
      if (REORDER) {
        const held = (A.net.held ?? []).splice(0).reverse();
        A.net.holdSyncTo = undefined;
        for (const release of held) { release(); await A.page.waitForTimeout(400); }
        stage(`A's syncs to C released newest first: ${held.length}`);
        // As the tester did: C reloads and asks the founder for his state. That
        // state lacks the chat, and A's showing of it never counted at C — only
        // the deletion A names (4012ax, `listDeletedIds`) takes it away.
        await C.page.reload();
        await openHouse(C.page);
      }
      if (THROUGH) {
        A.net.dropSyncTo = undefined;
        stage(`A's syncs to C dropped through the deletion: ${A.net.dropped ?? 0}`);
        // As the tester did: C reloads — it asks the founder for his state.
        await C.page.reload();
        await openHouse(C.page);
      }
      await expect.poll(() => chats(C.page, spaceId), { message: 'the deletion reaches C', timeout: 90_000, intervals: [2000] }).not.toContain('Prüf-Neu');
      stage('C lost the chat');
    }
  } finally {
    for (const [k, d] of Object.entries({ A, B, C })) {
      const probe = await d.page.evaluate(async () => (await import('/src/app/lib/diagnostics.ts')).getProbeText('sync', 'sync')).catch(() => '');
      console.log(`PROBE-${k}`, String(probe).split('\n').filter((x) => /house (list|sync)/.test(x)).join(' | '));
    }
    for (const [k, l] of Object.entries(logs)) console.log(`LOG-${k}`, l.filter((x) => /space|sync|haus|house|2957|3004/i.test(x)).slice(-20).join(' | '));
  }
});
