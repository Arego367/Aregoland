import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 4713e — two Haus syncs that never left the device (dev, 12.11.2026:
 * Haus SV Birkensee, founder Jonas, member Lena).
 *
 * Two accounts on the real signaling server: A founds, B joins through A as
 * a house profile (the join dialog's default) and is no contact of A.
 *
 * 6.11 — B reports an absence (`reportAbsence`). SEE: A's store holds it.
 * WHAT WAS BROKEN: A's P2P frame filter dropped B's `absence_relay` as a
 * stranger's packet (strangers are off by default, 2943bv; only Kreis
 * co-members had an exception). Lena got „Abwesenheit wurde gemeldet", Jonas'
 * Status-Board stayed at „Keine Abwesenheiten".
 *
 * 6.10 — A holds two Termine for guests too (B has no role here; since 4699y
 * a new house appointment is for members only, so they are laid as older
 * guest-visible posts, which stay as they are — Q803), B holds both; A opens
 * one in the appointment window and deletes it („Löschen", both stages). SEE: B drops
 * it and keeps the other, also after a reload. WHAT WAS BROKEN: the posts
 * merge as a union by id, a deletion never travelled — B kept 3 where A
 * showed 2. B reopens the app every 20 s (`memberTermine`): in this harness
 * the founder's change probe does not reach B a second time, B's own ask on
 * opening the house (`space-sync-request`) does — the path the dev report's
 * reload took too.
 *
 * MUTANT (tests/mutants/tests/house-absence-events-2ctx.spec.ts.patch): the
 * Haus frames out of the co-member filter and the deleted posts kept → red.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-absence-events-${process.pid}.db`;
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

test('6.11 — an absence a member reports reaches the founder, who is no contact of hers', async ({ browser }) => {
  test.setTimeout(600_000);
  const { A, B, logs, spaceId, bId } = await setup(browser);
  try {
    // As a person does: the report some seconds after the join, not in the same instant.
    await B.page.waitForTimeout(3000);
    const rec = await B.page.evaluate(async ({ spaceId, bId }) => {
      const { reportAbsence } = await import('/src/app/lib/absence-sync.ts');
      // 5523o: „Krank" with its consent (4650), as the tester's red on dev sent it.
      const r = await reportAbsence({ memberId: bId, spaceId, type: 'sick', startDate: new Date().toISOString().slice(0, 10), reportedBy: bId, displayName: 'Lena', sickConsentAt: new Date().toISOString() } as any);
      return r.id;
    }, { spaceId, bId });
    // Before 4713e the founder's frame filter dropped the member's packet as a stranger's.
    await expect.poll(() => A.page.evaluate(async (id) => {
      const { loadAbsenceStatuses } = await import('/src/app/lib/member-absence.ts');
      try { return loadAbsenceStatuses().some((s: any) => s.id === id); } catch (e) { return String(e); }
    }, rec), { message: 'the founder holds the absence', timeout: 90_000, intervals: [2000] }).toBe(true);
    // 5523o: … with its consent stamp, so the board says „Krank" …
    expect(await A.page.evaluate(async (id) => {
      const { loadAbsenceStatuses, shownAbsenceType } = await import('/src/app/lib/member-absence.ts');
      const s = loadAbsenceStatuses().find((x: any) => x.id === id);
      return s ? shownAbsenceType(s) : 'missing';
    }, rec), 'the founder\'s board shows „Krank"').toBe('sick');
    // … and the member keeps her own report after a reload, when the founder's
    // state replaces hers (the tester saw it vanish on dev).
    await B.page.reload();
    await openHouse(B.page);
    await B.page.waitForTimeout(15_000);
    expect(await B.page.evaluate(async (id) => {
      const { loadAbsenceStatuses } = await import('/src/app/lib/member-absence.ts');
      return loadAbsenceStatuses().some((s: any) => s.id === id);
    }, rec), 'the member still holds her report after the founder\'s state came').toBe(true);
  } finally {
    writeFileSync('/tmp/hae-absence-A.txt', logs.A.join('\n'));
    writeFileSync('/tmp/hae-absence-B.txt', logs.B.join('\n'));
  }
});

test('6.10 — a Termin the founder deletes leaves the member', async ({ browser }) => {
  test.setTimeout(900_000);
  const { A, B, logs, spaceId } = await setup(browser);
  try {
    // Two older guest-visible Termine in A's house (written before 4699y).
    await A.page.evaluate(async ({ id }) => {
      const all = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
      const sp = all.find((x: { id: string }) => x.id === id);
      const me = JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId;
      const now = new Date().toISOString();
      sp.posts = ['Prüf-Bleibt', 'Prüf-Weg'].map((title, i) => ({
        id: `post-6-10-${i}`, authorId: me, authorName: 'A', authorRole: 'founder', title, text: '', badge: 'event',
        pinned: false, public: true, upvotes: [], comments: [], createdAt: now, eventDate: '2026-12-24', eventTime: '', rsvp: {},
      }));
      localStorage.setItem('aregoland_spaces', JSON.stringify(all));
      // As the app's own write (`updateSpace`): the house's version goes up, so B asks for it.
      const { SpaceVersionStore } = await import('/src/app/lib/gossip.ts');
      SpaceVersionStore.increment(id, me, 'founder');
    }, { id: spaceId });
    for (const d of [A, B]) { await d.page.reload(); await openHouse(d.page); }
    await A.page.getByText('Termine', { exact: true }).first().click({ timeout: 15_000 });
    await expect.poll(() => termine(A.page, spaceId), { timeout: 15_000 }).toEqual(['Prüf-Bleibt', 'Prüf-Weg']);
    await memberTermine(B, spaceId, ['Prüf-Bleibt', 'Prüf-Weg'], 'the member holds both Termine');
    // The founder opens one in the appointment window and deletes it (4699y).
    await A.page.getByRole('button', { name: 'Termin Prüf-Weg öffnen' }).first().click({ timeout: 15_000 });
    await expect(A.page.getByRole('heading', { name: 'Termin bearbeiten' })).toBeVisible({ timeout: 15_000 });
    await A.page.getByRole('button', { name: 'Löschen', exact: true }).last().click({ timeout: 15_000 });
    for (let i = 0; i < 4 && (await termine(A.page, spaceId)).includes('Prüf-Weg'); i++) {
      const dialog = A.page.getByRole('alertdialog').last();
      const yes = dialog.getByRole('button', { name: /^(Ja, |Löschen$|Entfernen$)/ }).last();
      if (await yes.isVisible().catch(() => false)) await yes.click({ timeout: 5000 }).catch(() => {});
      await A.page.waitForTimeout(700);
    }
    await expect.poll(() => termine(A.page, spaceId), { timeout: 15_000 }).toEqual(['Prüf-Bleibt']);
    // Before 4713e the posts merged as a union: the member kept the deleted Termin for good.
    await memberTermine(B, spaceId, ['Prüf-Bleibt'], 'the member drops the deleted Termin');
    // And it stays gone after a reload (no stale copy brings it back).
    await B.page.reload();
    await openHouse(B.page);
    await B.page.waitForTimeout(5000);
    expect(await termine(B.page, spaceId)).toEqual(['Prüf-Bleibt']);
  } finally {
    await dump(A.page, 'termin-A');
    writeFileSync('/tmp/hae-termin-A.txt', logs.A.join('\n'));
    writeFileSync('/tmp/hae-termin-B.txt', logs.B.join('\n'));
  }
});
