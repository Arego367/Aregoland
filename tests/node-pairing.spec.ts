import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 3510al — a house node paired with proof both ways (card 6.73, P165).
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
const DB = `/tmp/aregoland-node-pairing-${process.pid}.db`;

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

/** The same server again with the founder at 18 — the level comes only from the env list (keyed by device id). */
async function serverMitStufe(id: string): Promise<void> {
  const gone = new Promise<void>((r) => server.once('exit', () => r()));
  server.kill('SIGTERM');
  await gone;
  await startServer({ AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [id]: 18 }) });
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

test('3510al: the founder pairs a node with a code each way, and it stands in the house', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page } = await geraet(browser);
  await page.goto('/');
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'), undefined, { timeout: 30_000 });
  await page.evaluate(async () => {
    (await import('/src/app/lib/privacy-consent.ts')).recordPrivacyConsent();
    await (await import('/src/app/lib/fsk-actions.ts')).createOwnAccount();
    (await import('/src/app/auth/fsk.ts')).markOnboardingDone();
  });
  const me = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
  await serverMitStufe(me);
  await page.reload();
  await expect.poll(() => page.evaluate(() => {
    try { return Number(JSON.parse(localStorage.getItem('aregoland_fsk') ?? 'null')?.level) >= 18; } catch { return false; }
  }), { timeout: 60_000, intervals: [500] }).toBe(true);

  const spaceId = await page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const meId = loadIdentity()!;
    const id = await createSpaceId(meId.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: 'Knoten-Haus', description: '', template: 'club', color: 'blue', founderId: meId.deviceId,
      members: [{ deviceId: meId.deviceId, displayName: 'A', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Allgemein', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const r = await initSpaceSubscription(id, meId.deviceId, tryOwnerAuth(meId)!, 'Knoten-Haus');
    if (!r.ok) throw new Error('anchor refused');
    return id;
  });

  // The daemon: no terminal, Code A through its file.
  const dataDir = mkdtempSync(join(tmpdir(), 'node-pairing-'));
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
    await expect(sheet.getByText('Haupt-Knoten')).toBeVisible();
    await expect(sheet.getByLabel('Name (optional)')).toHaveValue('Keller-Pi');

    await sheet.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
    const readout = sheet.getByText('Code für den Server');
    await expect(readout).toBeVisible({ timeout: 30_000 });
    await expect(sheet.getByText('Tippe diesen Code am Server ein. Erst dann gehört er zu „Knoten-Haus“.')).toBeVisible();
    const codeA = await page.evaluate(() => {
      const el = [...document.querySelectorAll('[role="dialog"] *')].find((n) => /^[A-Z2-9]{3}\s?[A-Z2-9]{3}$/.test((n.textContent ?? '').trim()) && n.children.length === 0);
      return (el?.textContent ?? '').replace(/\s/g, '');
    });
    expect(codeA).toMatch(/^[A-Z2-9]{6}$/);
    writeFileSync(codeAFile, codeA + '\n');

    await expect(sheet).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByText('Keller-Pi').first()).toBeVisible({ timeout: 30_000 });
    const nodes = await page.evaluate(async (id) => {
      const { readSpaceNodes } = await import('/src/app/lib/space-nodes.ts');
      const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
      const meId = loadIdentity()!;
      return readSpaceNodes(id, meId.deviceId, getSigningKey(meId), meId.publicKeyJwk);
    }, spaceId);
    expect(nodes?.map((n) => [n.label, n.space_id])).toEqual([['Keller-Pi', spaceId]]);
    await expect.poll(() => out.join('').includes('Knoten verbunden'), { timeout: 20_000 }).toBe(true);
  } finally {
    daemon.kill('SIGKILL');
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* egal */ }
  }
});

/** The device scenario `connection.node-pairing-code` (3510al), run against the rig server. */
test('3510al: the scenario plays a node — its code redeems, a foreign key is refused', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await geraet(browser);
  await page.goto('/');
  await page.waitForFunction(() => !!localStorage.getItem('aregoland_identity'), undefined, { timeout: 30_000 });
  const result = await page.evaluate(async () => {
    const { SCENARIO_CATALOG: SCENARIOS } = await import('/src/app/lib/testmode/catalog.ts');
    const s = (SCENARIOS as { id: string; run: (ctx: unknown) => Promise<void> }[]).find((x) => x.id === 'connection.node-pairing-code');
    if (!s) return 'missing';
    const steps: string[] = [];
    try {
      await s.run({ signal: new AbortController().signal, step: async (name: string, fn: () => Promise<unknown>) => { steps.push(name); return fn(); } });
      return steps.join(',');
    } catch (e) {
      return `failed after ${steps.join(',')}: ${(e as Error).message}`;
    }
  });
  expect(result).toBe('register,redeem,foreign-key');
});
