import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 3510gm — joining a house with the founder's invite code while only the
 * house's node is there (card 6.73, P182; tester 3510gm). Built on the 3510al
 * pairing rig: a real daemon against the real signaling server, the founder
 * in the real house screen.
 *
 * A real daemon (`daemon/index.js`) against the real signaling server, the
 * founder in the real house screen: the daemon shows Code S, the founder types
 * it under „Knoten" → „Hinzufügen", sees what wants to connect, names it and
 * presses „Hinzufügen"; the screen shows Code A, which goes to the daemon (here
 * through its Code A file — a container has no terminal); the node confirms and
 * stands in the house's list. (A stranger's anchor that arrives first is not
 * taken — `daemon/smoke.mjs`.) The app's crypto meets the daemon's here: the key half of Code S, the
 * sealed info, the sealed anchor.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DAEMON = resolve(__dirname, '../daemon/index.js');
const DB = `/tmp/aregoland-node-join-${process.pid}.db`;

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

/** A founds „Knoten-Haus“, pairs a real node through the house screen and hands it its grant and the house. */
async function hausMitKnoten(page: Page): Promise<{ spaceId: string; out: string[]; stop: () => void }> {
  const spaceId = await page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const meId = loadIdentity()!;
    const id = await createSpaceId(meId.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: 'Knoten-Haus', description: 'Beschreibung', template: 'club', color: 'blue', founderId: meId.deviceId,
      members: [{ deviceId: meId.deviceId, displayName: 'A', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Global', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const r = await initSpaceSubscription(id, meId.deviceId, tryOwnerAuth(meId)!, 'Knoten-Haus');
    if (!r.ok) throw new Error('anchor refused');
    return id;
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'node-join-'));
  const codeAFile = join(dataDir, 'code-a');
  const out: string[] = [];
  const daemon = spawn(process.execPath, [DAEMON], {
    env: {
      ...process.env, AREGOLAND_SERVER_URL: HTTP_BASE, AREGOLAND_WS_URL: WS_BASE, DAEMON_DATA_DIR: dataDir,
      DAEMON_LABEL: 'Keller-Pi', DAEMON_PAIRING_POLL_MS: '300', DAEMON_PAIR_CODE_A_FILE: codeAFile, S3_BUCKET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  daemon.stdout?.on('data', (b) => out.push(String(b)));
  daemon.stderr?.on('data', (b) => out.push(String(b)));
  const stop = () => { daemon.kill('SIGKILL'); try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* egal */ } };
  await expect.poll(() => /((?:[A-Z2-9] ){5}[A-Z2-9]) – ((?:[A-Z2-9] ){5}[A-Z2-9])/.test(out.join('')), { timeout: 20_000 }).toBe(true);
  const m = out.join('').match(/((?:[A-Z2-9] ){5}[A-Z2-9]) – ((?:[A-Z2-9] ){5}[A-Z2-9])/)!;
  const codeS = (m[1] + m[2]).replace(/ /g, '');
  await page.getByText('Haus', { exact: true }).click();
  await page.getByText('Knoten-Haus').first().click();
  await page.getByText('Einstellungen', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Knoten', exact: true }).click();
  await page.getByRole('button', { name: 'Neuen Knoten hinzufügen' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Code vom Server').pressSequentially(codeS);
  await sheet.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(sheet.getByText('Dieser Server will sich mit dem Haus verbinden:')).toBeVisible({ timeout: 30_000 });
  await sheet.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(sheet.getByText('Code für den Server')).toBeVisible({ timeout: 30_000 });
  const codeA = await page.evaluate(() => {
    const el = [...document.querySelectorAll('[role="dialog"] *')].find((n) => /^[A-Z2-9]{3}\s?[A-Z2-9]{3}$/.test((n.textContent ?? '').trim()) && n.children.length === 0);
    return (el?.textContent ?? '').replace(/\s/g, '');
  });
  writeFileSync(codeAFile, codeA + '\n');
  await expect(sheet).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(() => out.join('').includes('Knoten verbunden'), { timeout: 30_000 }).toBe(true);
  await handHouse(page, spaceId, out, 'Haus-Stand übernommen');
  return { spaceId, out, stop };
}

/** The founder's device hands the node its grant and the current house; until `until` stands in the node's log. */
async function handHouse(page: Page, spaceId: string, out: string[], until: string): Promise<void> {
  const before = out.join('').split(until).length;
  await expect.poll(async () => {
    await page.evaluate(async (id) => {
      const { maintainNodeGrants } = await import('/src/app/lib/node-grant-duty.ts');
      const { sendHouseStateToNodes } = await import('/src/app/lib/node-house-state.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      await maintainNodeGrants(id, loadIdentity()!, { force: true }).catch(() => ({}));
      await sendHouseStateToNodes(id).catch(() => []);
    }, spaceId);
    return out.join('').split(until).length > before;
  }, { message: 'the node holds the house', timeout: 90_000, intervals: [3000] }).toBe(true);
}

/** B joins through A, who is there; returns when B holds the house. */
async function mitgliedUeberA(A: { page: Page }, B: { page: Page }, spaceId: string, aId: string, bId: string, name: string): Promise<void> {
    // B joins through A, who is there.
    const asked = await B.page.evaluate(async ({ id, aId, name }) => {
      const { sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const me = loadIdentity()!;
      const r: any = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: id, spaceName: 'Knoten-Haus', founderId: aId, user_name: name, name_kind: 'displayName' });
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
    const descOnB = () => B.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.description ?? null, spaceId);
    await expect.poll(descOnB, { message: 'B holds the house', timeout: 60_000, intervals: [1000] }).toBe('Beschreibung');
}

/**
 * E joins with the founder's code while only the node is there. `alsProfil`
 * (3510hb, P182/P184 on dev): as the join dialog's „Dein Spitzname in diesem
 * Haus" does it — a new house profile with its own key and nickname, the
 * page without a name of its own. The profile is proven on the line by token,
 * not by key; before 3510hb its node-list call came back 401, so the node got
 * neither a copy of the request nor the name.
 */
async function nurKnotenBeitritt(browser: Browser, alsProfil: boolean): Promise<void> {
  const A = await geraet(browser);
  const B = await geraet(browser);
  const E = await geraet(browser);
  const aId = await konto(A.page);
  const bId = await konto(B.page);
  const eId = await konto(E.page);
  await serverMitStufe([aId, bId, eId]);
  await volljaehrig(A.page);
  await volljaehrig(B.page);
  await volljaehrig(E.page);
  const page = A.page;

  const spaceId = await page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const meId = loadIdentity()!;
    const id = await createSpaceId(meId.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: 'Knoten-Haus', description: 'Beschreibung', template: 'club', color: 'blue', founderId: meId.deviceId,
      members: [{ deviceId: meId.deviceId, displayName: 'A', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Global', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const r = await initSpaceSubscription(id, meId.deviceId, tryOwnerAuth(meId)!, 'Knoten-Haus');
    if (!r.ok) throw new Error('anchor refused');
    return id;
  });

  const dataDir = mkdtempSync(join(tmpdir(), 'node-join-'));
  const codeAFile = join(dataDir, 'code-a');
  const out: string[] = [];
  const daemon = spawn(process.execPath, [DAEMON], {
    env: {
      ...process.env, AREGOLAND_SERVER_URL: HTTP_BASE, AREGOLAND_WS_URL: WS_BASE, DAEMON_DATA_DIR: dataDir,
      DAEMON_LABEL: 'Keller-Pi', DAEMON_PAIRING_POLL_MS: '300', DAEMON_PAIR_CODE_A_FILE: codeAFile, S3_BUCKET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  daemon.stdout?.on('data', (b) => out.push(String(b)));
  daemon.stderr?.on('data', (b) => out.push(String(b)));
  const eLog: string[] = [];
  E.page.on('console', (m) => eLog.push(`[${m.type()}] ${m.text()}`));
  const eFrames: string[] = [];
  E.page.on('websocket', (ws) => ws.on('framereceived', (f) => { const t = String(f.payload); if (/join_response|node_olm_from/.test(t)) eFrames.push(t.slice(0, 700)); }));
  try {
    await expect.poll(() => /((?:[A-Z2-9] ){5}[A-Z2-9]) – ((?:[A-Z2-9] ){5}[A-Z2-9])/.test(out.join('')), { timeout: 20_000 }).toBe(true);
    const m = out.join('').match(/((?:[A-Z2-9] ){5}[A-Z2-9]) – ((?:[A-Z2-9] ){5}[A-Z2-9])/)!;
    const codeS = (m[1] + m[2]).replace(/ /g, '');
    await page.getByText('Haus', { exact: true }).click();
    await page.getByText('Knoten-Haus').first().click();
    await page.getByText('Einstellungen', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Knoten', exact: true }).click();
    await page.getByRole('button', { name: 'Neuen Knoten hinzufügen' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Code vom Server').pressSequentially(codeS);
    await sheet.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(sheet.getByText('Dieser Server will sich mit dem Haus verbinden:')).toBeVisible({ timeout: 30_000 });
    await sheet.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    await expect(sheet.getByText('Code für den Server')).toBeVisible({ timeout: 30_000 });
    const codeA = await page.evaluate(() => {
      const el = [...document.querySelectorAll('[role="dialog"] *')].find((n) => /^[A-Z2-9]{3}\s?[A-Z2-9]{3}$/.test((n.textContent ?? '').trim()) && n.children.length === 0);
      return (el?.textContent ?? '').replace(/\s/g, '');
    });
    writeFileSync(codeAFile, codeA + '\n');
    await expect(sheet).toHaveCount(0, { timeout: 60_000 });
    await expect.poll(() => out.join('').includes('Knoten verbunden'), { timeout: 30_000 }).toBe(true);

    // The founder's device hands the node its grant and the house.
    await expect.poll(async () => {
      await page.evaluate(async (id) => {
        const { maintainNodeGrants } = await import('/src/app/lib/node-grant-duty.ts');
        const { sendHouseStateToNodes } = await import('/src/app/lib/node-house-state.ts');
        const { loadIdentity } = await import('/src/app/auth/identity.ts');
        await maintainNodeGrants(id, loadIdentity()!, { force: true }).catch(() => ({}));
        await sendHouseStateToNodes(id).catch(() => []);
      }, spaceId);
      return out.join('').includes('Haus-Stand übernommen');
    }, { message: 'the node holds the house', timeout: 90_000, intervals: [3000] }).toBe(true);

    await mitgliedUeberA(A, B, spaceId, aId, bId, 'Berta');
    await handHouse(page, spaceId, out, 'Haus-Stand übernommen: 2 Mitglieder');
    const code = await page.evaluate(async (id) => {
      const { issueHouseInvite } = await import('/src/app/lib/house-actions.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      const r: any = await issueHouseInvite(loadIdentity()!, sp, 'guest', null);
      return r.ok ? r.code : `fail:${r.reason}`;
    }, spaceId);
    expect(code).toMatch(/^[A-Z0-9]{4,8}$/);
    await A.ctx.close(); // the founder's only device goes

    const joined = await E.page.evaluate(async ({ code, alsProfil }) => {
      const { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const look: any = await lookupHouseInvite(code);
      if (!look.ok) return { r: `lookup:${look.reason}`, id: '' };
      let me = loadIdentity()!;
      let user_name = 'Erna';
      if (alsProfil) {
        localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, displayName: '' })); // the page has no name (Prüf-E on dev)
        const { bindJoinProfile } = await import('/src/app/lib/identities/join-profile.ts');
        const bound: any = await bindJoinProfile(look.invite.spaceId, { useMain: false, pick: 'neu', nick: 'Erna' }, true);
        if (bound.status !== 'bound') return { r: `profile:${bound.status}`, id: '' };
        const { hausIdentity } = await import('/src/app/lib/identities/haus-identity.ts');
        const { ownShareableNameAs } = await import('/src/app/lib/app-helpers.ts');
        me = hausIdentity(look.invite.spaceId)!;
        user_name = ownShareableNameAs(me.deviceId);
        // Sent at once, as the dialog does — the line proves the new profile
        // meanwhile (2702fo); its node list must not wait for that.
      }
      const r: any = await sendHouseJoin(me, tryOwnerAuth(me)!, {
        spaceId: look.invite.spaceId, spaceName: look.invite.spaceName, founderId: look.invite.founderId,
        user_name, name_kind: 'displayName', inviteCode: look.invite.inviteCode,
      });
      return { r: r.ok ? 'ok' : `join:${r.reason}`, id: me.deviceId };
    }, { code, alsProfil });
    expect(joined.r).toBe('ok');
    const joinerId = joined.id;
    if (alsProfil) expect(joinerId).not.toBe(eId);
    await expect.poll(() => out.join('').includes('aufgenommen (Einladung des Gründers'), { timeout: 30_000 }).toBe(true);

    const state = () => E.page.evaluate(({ id, aId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return { here: !!sp, founderIn: !!sp?.members?.some((m: any) => m.deviceId === aId), channels: sp?.channels?.length ?? 0, grants: sp?.nodeGrants?.length ?? 0, desc: sp?.description ?? '' };
    }, { id: spaceId, aId });
    try {
      await expect.poll(async () => (await state()).founderIn && (await state()).channels > 0,
        { message: 'the joiner holds the whole house', timeout: 60_000, intervals: [1000] }).toBe(true);
    } finally {
      console.log('E-STATE', JSON.stringify(await state()));
      console.log('NODE-LOG', out.join('').split('\n').filter((l) => /\[(sync|haus)\]/.test(l)).slice(-12).join(' | '));
      console.log('E-FRAMES', eFrames.join(' || '));
      console.log('E-MARK', await E.page.evaluate(() => localStorage.getItem('aregoland_pending_join_requests')));
      console.log('E-LOG', eLog.filter((l) => /space|node|Haus|house|sync/i.test(l)).slice(-25).join(' | '));
    }
    expect((await state()).desc).toBe('Beschreibung');
    // B, a member already, sees the newcomer under the name it gave.
    const nameOnB = () => B.page.evaluate(({ id, eId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return sp?.members?.find((m: any) => m.deviceId === eId)?.displayName ?? null;
    }, { id: spaceId, eId: joinerId });
    try {
      await expect.poll(nameOnB, { message: 'B sees the newcomer as „Erna“', timeout: 60_000, intervals: [1000] }).toBe('Erna');
    } finally {
      console.log('B-SEES-E', JSON.stringify(await B.page.evaluate(({ id, eId }) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.members?.find((m: any) => m.deviceId === eId) ?? null, { id: spaceId, eId: joinerId })));
      console.log('NODE-LOG2', out.join('').split('\n').filter((l) => /\[(sync|haus)\]/.test(l)).slice(-8).join(' | '));
    }
  } finally {
    daemon.kill('SIGKILL');
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* egal */ }
  }
}

test('3510gm: a code „als Gast" while only the node is there — the joiner gets the whole house', async ({ browser }) => {
  test.setTimeout(400_000);
  await nurKnotenBeitritt(browser, false);
});

test('3510hb: the same under a new house nickname — the node gets the copy and the profile\'s name (P182, P184)', async ({ browser }) => {
  test.setTimeout(400_000);
  await nurKnotenBeitritt(browser, true);
});


test('3510gm: a member opens the house after a change it missed — the node hands it the new state (P179)', async ({ browser }) => {
  test.setTimeout(400_000);
  const A = await geraet(browser);
  const B = await geraet(browser);
  const aId = await konto(A.page);
  const bId = await konto(B.page);
  await serverMitStufe([aId, bId]);
  await volljaehrig(A.page);
  await volljaehrig(B.page);
  const { spaceId, out, stop } = await hausMitKnoten(A.page);
  try {
    await mitgliedUeberA(A, B, spaceId, aId, bId, 'Berta');
    const descOnB = () => B.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.description ?? null, spaceId);
    await handHouse(A.page, spaceId, out, 'Haus-Stand übernommen: 2 Mitglieder');

    // B goes away; A changes the description in the house settings (as a person does), A goes.
    await B.page.goto('about:blank');
    const takenBefore = out.join('').split('Haus-Stand übernommen').length;
    // The app comes back where it was (the house settings) — or the way there.
    await A.page.goto('/');
    const look = A.page.getByRole('button', { name: 'Erscheinungsbild' });
    if (!(await look.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false))) {
      await A.page.getByText('Haus', { exact: true }).click();
      await A.page.getByText('Knoten-Haus').first().click();
      await A.page.getByText('Einstellungen', { exact: true }).first().click();
    }
    await look.click();
    const desc = A.page.getByLabel('Beschreibung', { exact: true });
    await desc.fill('Beschreibung neu');
    await desc.blur();
    await expect.poll(() => out.join('').split('Haus-Stand übernommen').length > takenBefore,
      { message: 'the node takes the change with nobody else online', timeout: 30_000, intervals: [500] }).toBe(true);
    await A.ctx.close();

    // B opens the app and the house: its probe on the meta line, the node's answer.
    await B.page.goto('/');
    await B.page.getByText('Haus', { exact: true }).click();
    await B.page.getByText('Knoten-Haus').first().click();
    await expect.poll(descOnB, { message: 'B shows the new description', timeout: 60_000, intervals: [1000] }).toBe('Beschreibung neu');
    expect(out.join('')).toContain('(beim Öffnen');
  } finally {
    stop();
  }
});
