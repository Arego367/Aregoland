import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 3511: the device half of the test mode's house scenario (`house.family`) on
 * two real app pages against a real server — what the founder device and the
 * adult partner device run, through the same functions:
 *   founder  newHouseRecord + anchor (`initSpaceSubscription`), `issueHouseInvite`,
 *            the approval the request toast runs (`approveJoinRequestFromStore`),
 *            `closeHouse`;
 *   partner  `joinOnInvite` (house-partner.ts: lookup, join request, own mark),
 *            the house arriving with it in the roster (the receipt's condition),
 *            `leaveTestHouses` — and the founder's roster loses it.
 * After the close the code opens nothing. The scenario accounts' server half
 * runs in tests/testmode-virtual-accounts.smoke.mjs (check 6).
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-family-scenario-${process.pid}.db`;
const ARRIVAL_MS = 60_000;

let server: ChildProcess;
let HTTP_BASE = '';
let WS_BASE = '';

test.beforeAll(async () => {
  const PORT = String(await smokePort(__filename));
  HTTP_BASE = `http://127.0.0.1:${PORT}`;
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
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${HTTP_BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit\n${errOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

type Geraet = { ctx: BrowserContext; page: Page; name: string };

const VITE_PATH = /^\/(src|node_modules|@|tests)\//;

async function neuesGeraet(browser: Browser, name: string): Promise<Geraet> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript((wsBase) => {
    localStorage.setItem('aregoland_language', 'de');
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim, ersetzt den Konstruktor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
        (this as any).__hmr = protocols === 'vite-hmr' || (Array.isArray(protocols) && protocols.includes('vite-hmr'));
      }
      // The dev server's hot reload must not reset a device mid-test (other
      // work in the same folder saves files): its reload/update frames are
      // dropped. Only the Vite socket (protocol `vite-hmr`) is filtered.
      addEventListener(type: string, listener: any, options?: any): void {
        if (type === 'message' && (this as any).__hmr) {
          const inner = listener;
          listener = (ev: MessageEvent) => {
            if (typeof ev.data === 'string' && /"type":"(full-reload|update|prune)"/.test(ev.data)) return;
            return typeof inner === 'function' ? inner.call(this, ev) : inner.handleEvent(ev);
          };
        }
        super.addEventListener(type, listener, options);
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
  const page = await ctx.newPage();
  page.on('response', async (r) => { if (process.env.DBG_ALL ? !/\/(src|node_modules|@)/.test(new URL(r.url()).pathname) && r.request().resourceType()==='fetch' : (r.url().includes('/identity/') || r.url().includes('join-request'))) { let t = ''; try { t = await r.text(); } catch {} console.log(`[${name}] ${r.status()} ${new URL(r.url()).pathname} ${t.slice(0, 200)}`); } });
  page.on('console', (m) => { if (process.env.DBG_ALL || /space|identit|3382|Signal/i.test(m.text())) console.log(`[${name}] ${m.text()}`); });
  page.on('websocket', (ws) => {
    ws.on('framesent', (f) => { const t = String(f.payload); if (!/"ping"|"pong"/.test(t)) console.log(`[${name}] WS> ${t.slice(0, 220)}`); });
    ws.on('framereceived', (f) => { const t = String(f.payload); if (!/"ping"|"pong"/.test(t)) console.log(`[${name}] WS< ${t.slice(0, 220)}`); });
  });
  return { ctx, page, name };
}

async function kontoAnlegen(g: Geraet): Promise<void> {
  await g.page.goto('/');
  await g.page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    undefined,
    { timeout: 30_000 },
  );
  await g.page.evaluate(async () => {
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { createOwnAccount } = await import('/src/app/lib/fsk-actions.ts');
    await createOwnAccount();
    const { markOnboardingDone } = await import('/src/app/auth/fsk.ts');
    markOnboardingDone();
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const fsk = await (await import('/src/app/lib/fsk-actions.ts')).setOwnFskLevel(loadIdentity()!, 18);
    if (!fsk.ok) throw new Error('fsk ' + fsk.errorCode);
  });
  await g.page.reload();
  await g.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
  // The page's own bundle is up (the key manager at app start) — as on any
  // device that has been running for a moment.
  await expect.poll(() => g.page.evaluate(async () => !!(await import('/src/app/lib/signal/local-bundle-mirror.ts')).loadLocalSignalBundle()),
    { timeout: 30_000 }).toBe(true);
}


test('3511: founder device and partner device go through the test house', async ({ browser }) => {
  test.setTimeout(300_000);
  const a = await neuesGeraet(browser, 'A');
  const b = await neuesGeraet(browser, 'B');
  await kontoAnlegen(a);
  await kontoAnlegen(b);
  const founderId = await a.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId as string);
  const partnerId = await b.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId as string);

  // Founder: found, anchor, code — the scenario's `found` and `invite`.
  const house = await a.page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const ha = await import('/src/app/lib/house-actions.ts');
    const dom = await import('/src/app/lib/spaces-domain.ts');
    const api = await import('/src/app/lib/spaces-api.ts');
    const tt = await import('/src/app/lib/testmode/test-text.ts');
    // 3642bl: the test texts run in the core's test module, which the test mode's start loads.
    await (await import('/src/app/lib/testmode/testmode-core.ts')).loadTestCore();
    const me = loadIdentity()!;
    const tmpl = dom.getTemplate('community');
    const sp = await ha.newHouseRecord({
      founderId: me.deviceId, name: tt.testHouseName('famtest1'), description: '', template: 'community',
      color: tmpl.gradient, tags: [], features: { ...tmpl.defaultFeatures, publicVisibility: false },
    });
    if (!dom.saveSpaces([...dom.loadSpaces(), sp])) return { err: 'not saved' };
    const anchored = await api.initSpaceSubscription(sp.id, me.deviceId, ha.tryOwnerAuth(me)!, sp.name, { anchoredBefore: false });
    if (!anchored.ok) return { err: 'anchor ' + JSON.stringify(anchored) };
    const inv = await ha.issueHouseInvite(me, sp, 'guest', new Date(Date.now() + 3_600_000).toISOString());
    if (!inv.ok) return { err: 'invite ' + inv.error };
    return { spaceId: sp.id, code: inv.code, qrOnly: inv.qrOnly, fsk: sp.fsk, members: sp.members.length };
  });
  expect(house.err, 'founded, anchored, code issued').toBeUndefined();
  expect(house.qrOnly, 'an 18 house gets the short code').toBe(false);
  expect(house.fsk).toBe(18);
  const spaceId = house.spaceId!;

  // Partner: the invitation's answer — lookup and knock, the own mark set.
  const knocked = await b.page.evaluate(async ({ founderId, code, spaceId }) => {
    const hp = await import('/src/app/lib/testmode/house-partner.ts');
    const api = await import('/src/app/lib/spaces-api.ts');
    await (await import('/src/app/lib/testmode/testmode-core.ts')).loadTestCore();
    let err: string | null = null;
    await hp.joinOnInvite(founderId, 'famjoin1', code).catch((e) => { err = String(e); });
    return { err, marked: api.loadPendingRequests().some((r) => r.space_id === spaceId) };
  }, { founderId, code: house.code!, spaceId });
  expect(knocked.err, 'the partner half knocked without a refusal').toBeNull();
  expect(knocked.marked, 'the own „I asked" mark stands').toBe(true);

  // Founder: the request is there, the founder's approval takes the partner in.
  const approved = await a.page.evaluate(async ({ spaceId, partnerId }) => {
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const api = await import('/src/app/lib/spaces-api.ts');
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    for (let i = 0; i < 30; i++) {
      const rows = await api.fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((r) => r.user_id === partnerId && r.space_id === spaceId && r.status === 'pending');
      if (row) return { ok: await approveJoinRequestFromStore(me, row), viaGuardian: 'via_guardian' in row || row.guardian_path === true };
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { ok: false, viaGuardian: false };
  }, { spaceId, partnerId });
  expect(approved.ok, 'the founder took the partner in').toBe(true);
  expect(approved.viaGuardian).toBe(false);

  // Partner: the house stands there with it in the roster — the receipt's condition.
  await expect.poll(() => b.page.evaluate(async ({ spaceId, partnerId }) => {
    const dom = await import('/src/app/lib/spaces-domain.ts');
    const sp = dom.loadSpaces().find((s) => s.id === spaceId);
    return !!sp && sp.members.some((m) => dom.memberHasDevice(m, partnerId)) && sp.members.some((m) => m.role === 'founder');
  }, { spaceId, partnerId }), { timeout: ARRIVAL_MS, message: 'the house arrived on the partner with it in the roster' }).toBe(true);

  // Partner leaves (its receipt to a non-contact may fail here — the effects count).
  await b.page.evaluate(async ({ founderId }) => {
    const hp = await import('/src/app/lib/testmode/house-partner.ts');
    await hp.leaveTestHouses(founderId, 'famleave1').catch(() => {});
  }, { founderId });
  expect(await b.page.evaluate(async (spaceId) => (await import('/src/app/lib/spaces-domain.ts')).loadSpaces().some((s) => s.id === spaceId), spaceId),
    'the house is cleared on the partner').toBe(false);
  await expect.poll(() => a.page.evaluate(async ({ spaceId, partnerId }) => {
    const dom = await import('/src/app/lib/spaces-domain.ts');
    return !!dom.loadSpaces().find((s) => s.id === spaceId)?.members.some((m) => m.deviceId === partnerId);
  }, { spaceId, partnerId }), { timeout: ARRIVAL_MS, message: 'the founder\'s roster lost the partner' }).toBe(false);

  // Founder closes; the code opens nothing any more.
  const closed = await a.page.evaluate(async (spaceId) => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const ha = await import('/src/app/lib/house-actions.ts');
    const dom = await import('/src/app/lib/spaces-domain.ts');
    const death = await import('/src/app/lib/space-death.ts');
    const sp = dom.loadSpaces().find((s) => s.id === spaceId)!;
    const r = await ha.closeHouse(loadIdentity()!, sp);
    return { r, dead: death.isSpaceDead(spaceId) };
  }, spaceId);
  expect(closed).toEqual({ r: 'closed', dead: true });
  await expect.poll(() => b.page.evaluate(async (code) => {
    const r = await (await import('/src/app/lib/house-actions.ts')).lookupHouseInvite(code);
    return r.ok ? 'open' : r.reason;
  }, house.code!), { timeout: 30_000, message: 'the closed house\'s code opens nothing' }).toBe('unknown');

  await a.ctx.close();
  await b.ctx.close();
});

/**
 * 3278k: the test mode's house call scenario (`house.call`, card 6.25) as it
 * runs on the founding test device — the catalog's own object, on a real app
 * page against a real server: found, join through `SpaceCallManager` with the
 * line proof, the server seats it (mesh, info counts 1), hang up (info 0),
 * close.
 */
test('3278k: the house call scenario runs green on a founding device', async ({ browser }) => {
  test.setTimeout(240_000);
  const a = await neuesGeraet(browser, 'A');
  await kontoAnlegen(a);
  const r = await a.page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { setTestBridge } = await import('/src/app/lib/testmode/app-bridge.ts');
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const { isSpaceDead } = await import('/src/app/lib/space-death.ts');
    const { loadSpaces } = await import('/src/app/lib/spaces-domain.ts');
    const idle = () => false;
    setTestBridge({
      manager: null as never, identity: loadIdentity()!,
      calls: { start: () => false, accept: () => {}, reject: () => {}, hangup: () => {}, inCall: idle, talking: idle, leave: () => {}, openChat: () => null },
    });
    const sc = SCENARIO_CATALOG.find((s) => s.id === 'house.call')!;
    const done: string[] = [];
    let failed: string | null = null;
    const ctl = new AbortController();
    try {
      await sc.run({
        role: 'elternteil', signal: ctl.signal,
        async step(name, fn) {
          try { const v = await fn(); done.push(name); return v; } catch (e) { failed = `${name}: ${(e as Error).message}`; throw e; }
        },
      });
    } catch { /* failed holds it */ }
    const open = loadSpaces().filter((s) => !isSpaceDead(s.id)).length;
    return { done, failed, steps: [...sc.steps], open };
  });
  expect(r.failed, 'no step failed').toBeNull();
  expect(r.done, 'every step ran').toEqual(r.steps);
  expect(r.open, 'the test house is closed again').toBe(0);
});
