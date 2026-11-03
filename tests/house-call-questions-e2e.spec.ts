import { test, expect, type Browser, type Page, type BrowserContext, type Locator } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 4295 — questions in a house call across real devices (card 6.25; checklist
 * 6:P71 and 6:P73). The multi-device part of both points runs here; the tester
 * only reads this spec's result (4007ax: three browsers in one call are beyond
 * the check seat).
 *
 * Rig as in `node-join-e2e.spec.ts`: the real signaling server as a
 * subprocess, four browser contexts with fake media (playwright.config.ts).
 * Prüf-A founds a house, issues an invite code; Prüf-B, Prüf-C and Prüf-D join
 * with it and A approves. A, B and C start the house call through the channel
 * header and drive the questions through the real sheet:
 *   - B asks „Prüf-Frage 1“ with its name, C asks „Prüf-Frage 2“ anonymously
 *     and votes for 1, A (founder = call moderator) takes 1 „Jetzt dran“ and
 *     marks it „Beantwortet“ (P71);
 *   - D joins the running call later and reads the questions asked before,
 *     every one with its text and its count (P73) — the question key reaches
 *     it from a holder, sealed under that holder's call sender key.
 *
 * What stands elsewhere: the sheet's rules mounted
 * (`call-questions-sheet.spec.ts`), the server's rules incl. a late view after
 * a key request (`signaling-server/call-questions.smoke.mjs`). This is the
 * real client path across devices.
 *
 * COUNTER-CHECK: `tests/mutants/tests/house-call-questions-e2e.spec.ts.patch`
 * — the late joiner never asks for the question key → its texts stay „…“, red.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-call-questions-${process.pid}.db`;
const HOUSE = 'Prüf-Haus';

let server: ChildProcess;
let HTTP_BASE = '';
let SERVER_PORT = '';
let WS_BASE = '';
const serverOut: string[] = [];

async function startServer(env: Record<string, string> = {}): Promise<void> {
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT: SERVER_PORT, NODE_ENV: 'test', S3_BUCKET: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr?.on('data', (b) => serverOut.push(String(b)));
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${HTTP_BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit\n${serverOut.join('')}`);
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

type Geraet = { ctx: BrowserContext; page: Page; name: string; id: string };

async function geraet(browser: Browser, name: string): Promise<Geraet> {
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
    // STUN only: on the loopback the host candidates connect directly.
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
  return { ctx, page: await ctx.newPage(), name, id: '' };
}

/** A fresh start up to the silently made identity, own account, the page's name = the device's name. */
async function konto(g: Geraet): Promise<void> {
  await g.page.goto('/');
  await g.page.waitForFunction(() => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'), undefined, { timeout: 30_000 });
  await g.page.evaluate(async (name) => {
    (await import('/src/app/lib/privacy-consent.ts')).recordPrivacyConsent();
    await (await import('/src/app/lib/fsk-actions.ts')).createOwnAccount();
    (await import('/src/app/auth/fsk.ts')).markOnboardingDone();
    const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...id, displayName: name }));
  }, g.name);
  g.id = await g.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
}

async function volljaehrig(page: Page): Promise<void> {
  await page.reload();
  await expect.poll(() => page.evaluate(() => {
    try { return Number(JSON.parse(localStorage.getItem('aregoland_fsk') ?? 'null')?.level) >= 18; } catch { return false; }
  }), { timeout: 60_000, intervals: [500] }).toBe(true);
}

/** A founds the house the way the house screen writes it and anchors it on the server. */
async function hausGruenden(A: Geraet): Promise<string> {
  return A.page.evaluate(async ({ house, name }) => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const meId = loadIdentity()!;
    const id = await createSpaceId(meId.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: house, description: 'Beschreibung', template: 'club', color: 'blue', founderId: meId.deviceId,
      members: [{ deviceId: meId.deviceId, displayName: name, role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Global', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const r = await initSpaceSubscription(id, meId.deviceId, tryOwnerAuth(meId)!, house);
    if (!r.ok) throw new Error('anchor refused');
    return id;
  }, { house: HOUSE, name: A.name });
}

/** A issues a member invite code; `X` looks it up and asks to join with it; A approves the request. */
async function beitretenMitCode(A: Geraet, X: Geraet, spaceId: string): Promise<void> {
  const code = await A.page.evaluate(async (id) => {
    const { issueHouseInvite } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    const r: any = await issueHouseInvite(loadIdentity()!, sp, 'guest', null);
    return r.ok ? r.code : `fail:${r.reason}`;
  }, spaceId);
  expect(code).toMatch(/^[A-Z0-9]{4,8}$/);
  const asked = await X.page.evaluate(async ({ code, name }) => {
    const { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const look: any = await lookupHouseInvite(code);
    if (!look.ok) return `lookup:${look.reason}`;
    const me = loadIdentity()!;
    const r: any = await sendHouseJoin(me, tryOwnerAuth(me)!, {
      spaceId: look.invite.spaceId, spaceName: look.invite.spaceName, founderId: look.invite.founderId,
      user_name: name, name_kind: 'displayName', inviteCode: look.invite.inviteCode,
    });
    return r.ok ? 'ok' : `join:${r.reason}`;
  }, { code, name: X.name });
  expect(asked).toBe('ok');
  const holds = () => X.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.description ?? null, spaceId);
  // A approves the waiting request — unless its device already took the founder's code in by itself.
  const approved = await A.page.evaluate(async ({ id, xId }) => {
    const { fetchJoinRequests } = await import('/src/app/lib/spaces-api.ts');
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    for (let i = 0; i < 40; i++) {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      if (sp?.members?.some((m: any) => m.deviceId === xId)) return 'already';
      const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((r: any) => r.user_id === xId && r.space_id === id && r.status === 'pending');
      if (row) return (await approveJoinRequestFromStore(me, row)) ? 'approved' : 'refused';
      await new Promise((r) => setTimeout(r, 500));
    }
    return 'none';
  }, { id: spaceId, xId: X.id });
  expect(['approved', 'already']).toContain(approved);
  await expect.poll(holds, { message: `${X.name} holds the house`, timeout: 60_000, intervals: [1000] }).toBe('Beschreibung');
}

/**
 * Everyone's store knows every member under its name — the call names and the
 * call keys' recipients come from there. Only the newcomer gets the house state
 * at its approval; the members before it learn of it on the house's meta line
 * (version probe → sync request → sealed sync) while the house is open.
 */
async function alleKennenAlle(devices: Geraet[], spaceId: string): Promise<void> {
  for (const g of devices) {
    await expect.poll(() => g.page.evaluate(({ id, want }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      const have = new Map<string, string>((sp?.members ?? []).map((m: any) => [m.deviceId, m.displayName]));
      return want.every(([did, name]) => have.get(did) === name);
    }, { id: spaceId, want: devices.map((d) => [d.id, d.name]) }), { message: `${g.name} knows every member by name`, timeout: 90_000, intervals: [1000] }).toBe(true);
  }
}

/** The house's Global channel, opened as a person does. */
async function hausOeffnen(g: Geraet): Promise<void> {
  const p = g.page;
  await p.goto('/');
  await p.getByText('Haus', { exact: true }).click();
  await p.getByText(HOUSE).first().click();
  await p.getByRole('button', { name: /^Chats \d+ Kan/ }).click();
  await p.getByText('Global', { exact: true }).first().click();
  await expect(p.getByRole('button', { name: 'Sprachanruf starten' })).toBeVisible({ timeout: 30_000 });
}

/** The call through the channel header's phone button; returns once the bar shows „Fragen“. */
async function anrufBeitreten(g: Geraet): Promise<void> {
  const p = g.page;
  await p.getByRole('button', { name: 'Sprachanruf starten' }).click();
  await expect(fragenKnopf(p)).toBeVisible({ timeout: 60_000 });
}

const fragenKnopf = (p: Page) => p.getByRole('button', { name: /^Fragen(, \d+ offen)?$/ });
/** The same button while the sheet is open — the dialog hides the call behind it from the accessibility tree. */
const fragenKnopfHinterBlatt = (p: Page) => p.getByRole('button', { name: /^Fragen(, \d+ offen)?$/, includeHidden: true });

/** Opens the questions sheet (if it is not open) and returns it. */
async function fragen(p: Page): Promise<Locator> {
  const sheet = p.getByRole('dialog', { name: 'Fragen' });
  if (!(await sheet.isVisible())) await fragenKnopf(p).click();
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The question card that carries this text. */
const karte = (sheet: Locator, text: string) => sheet.locator('div.rounded-xl').filter({ has: sheet.page().getByText(text, { exact: true }) });

/** The open cards' texts, top to bottom. */
const offeneTexte = (sheet: Locator) => sheet.locator('div.rounded-xl > p.text-sm').allTextContents();

async function fragen_stellen(sheet: Locator, text: string, anon: boolean): Promise<void> {
  const sw = sheet.getByRole('switch', { name: 'Anonym fragen' });
  if ((await sw.getAttribute('aria-checked')) !== String(anon)) await sw.click();
  if (anon) await expect(sheet.getByText('Niemand sieht deinen Namen, auch der Moderator nicht.')).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Deine Frage' }).fill(text);
  await sheet.getByRole('button', { name: 'Frage senden' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Deine Frage' })).toHaveValue('');
}

test('4295: ask, vote and take a question across three devices; a later joiner reads them all (P71, P73)', async ({ browser }) => {
  test.setTimeout(600_000);
  const A = await geraet(browser, 'Prüf-A');
  const B = await geraet(browser, 'Prüf-B');
  const C = await geraet(browser, 'Prüf-C');
  const D = await geraet(browser, 'Prüf-D');
  const all = [A, B, C, D];
  for (const g of all) await konto(g);
  await serverMitStufe(all.map((g) => g.id));
  for (const g of all) await volljaehrig(g.page);

  const spaceId = await hausGruenden(A);
  for (const g of [B, C, D]) await beitretenMitCode(A, g, spaceId);
  for (const g of all) await hausOeffnen(g);
  await alleKennenAlle(all, spaceId);

  // A, B and C in the call.
  await anrufBeitreten(A);
  await anrufBeitreten(B);
  await anrufBeitreten(C);
  const sA = await fragen(A.page);
  const sB = await fragen(B.page);
  const sC = await fragen(C.page);

  // B asks with its name.
  await fragen_stellen(sB, 'Prüf-Frage 1', false);
  for (const s of [sA, sB, sC]) await expect(karte(s, 'Prüf-Frage 1')).toBeVisible({ timeout: 30_000 });
  await expect(karte(sA, 'Prüf-Frage 1').getByText('Prüf-B', { exact: true })).toBeVisible();
  await expect(karte(sC, 'Prüf-Frage 1').getByText('Prüf-B', { exact: true })).toBeVisible();
  await expect(karte(sB, 'Prüf-Frage 1').getByText('Du', { exact: true })).toBeVisible();

  // C asks anonymously — „Anonym“ at the moderator too.
  await fragen_stellen(sC, 'Prüf-Frage 2', true);
  for (const s of [sA, sB, sC]) await expect(karte(s, 'Prüf-Frage 2')).toBeVisible({ timeout: 30_000 });
  await expect(karte(sA, 'Prüf-Frage 2').getByText('Anonym', { exact: true })).toBeVisible();
  await expect(karte(sB, 'Prüf-Frage 2').getByText('Anonym', { exact: true })).toBeVisible();
  await expect(karte(sC, 'Prüf-Frage 2').getByText('Du · anonym', { exact: true })).toBeVisible();
  for (const s of [sA, sB]) await expect(karte(s, 'Prüf-Frage 2').getByText('Prüf-C')).toHaveCount(0);

  // C votes for question 1: count 1, first everywhere.
  await karte(sC, 'Prüf-Frage 1').getByRole('button', { name: 'Gefällt mir' }).click();
  for (const s of [sA, sB, sC]) {
    await expect(karte(s, 'Prüf-Frage 1').getByRole('button', { name: 'Gefällt mir' })).toHaveText(/1/, { timeout: 30_000 });
    await expect.poll(() => offeneTexte(s)).toEqual(['Prüf-Frage 1', 'Prüf-Frage 2']);
  }
  for (const p of [A.page, B.page, C.page]) await expect(fragenKnopfHinterBlatt(p)).toHaveAttribute('aria-label', 'Fragen, 2 offen');

  // B and C have no moderator controls and no gear.
  for (const s of [sB, sC]) {
    await expect(s.getByRole('button', { name: 'Jetzt dran' })).toHaveCount(0);
    await expect(s.getByRole('button', { name: 'Ausblenden' })).toHaveCount(0);
    await expect(s.getByRole('button', { name: 'Einstellungen' })).toHaveCount(0);
  }

  // A takes question 1 „Jetzt dran“ — the label on all three.
  await karte(sA, 'Prüf-Frage 1').getByRole('button', { name: 'Jetzt dran' }).click();
  for (const s of [sA, sB, sC]) {
    await expect(karte(s, 'Prüf-Frage 1').locator('p', { hasText: /^Jetzt dran$/ })).toBeVisible({ timeout: 30_000 });
    await expect(karte(s, 'Prüf-Frage 1')).toHaveClass(/border-accent/);
  }

  // A marks it „Beantwortet“ — under „Beantwortet · 1“ everywhere.
  await karte(sA, 'Prüf-Frage 1').getByRole('button', { name: 'Beantwortet', exact: true }).click();
  for (const s of [sA, sB, sC]) {
    await expect(s.getByRole('button', { name: 'Beantwortet · 1' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => offeneTexte(s)).toEqual(['Prüf-Frage 2']);
  }

  // B votes for question 2 too, so the late joiner has a count to read.
  await karte(sB, 'Prüf-Frage 2').getByRole('button', { name: 'Gefällt mir' }).click();
  for (const s of [sA, sB, sC]) {
    await expect(karte(s, 'Prüf-Frage 2').getByRole('button', { name: 'Gefällt mir' })).toHaveText(/1/, { timeout: 30_000 });
  }

  // A later joiner: D comes into the running call and reads what was asked before.
  await anrufBeitreten(D);
  const sD = await fragen(D.page);
  await expect(karte(sD, 'Prüf-Frage 2')).toBeVisible({ timeout: 30_000 });
  await expect(karte(sD, 'Prüf-Frage 2').getByText('Anonym', { exact: true })).toBeVisible();
  await expect(karte(sD, 'Prüf-Frage 2').getByRole('button', { name: 'Gefällt mir' })).toHaveText(/1/);
  await expect.poll(() => offeneTexte(sD)).toEqual(['Prüf-Frage 2']);
  await expect(fragenKnopfHinterBlatt(D.page)).toHaveAttribute('aria-label', 'Fragen, 1 offen');
  await sD.getByRole('button', { name: 'Beantwortet · 1' }).click();
  await expect(karte(sD, 'Prüf-Frage 1')).toBeVisible();
  await expect(karte(sD, 'Prüf-Frage 1').getByText('Prüf-B', { exact: true })).toBeVisible();
  // No question without its text („…“ while the key is missing).
  await expect(sD.locator('div.rounded-xl > p.text-sm', { hasText: /^…$/ })).toHaveCount(0);

  for (const g of all) await g.ctx.close();
});
