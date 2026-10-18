import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * 3382ag: joining a house as a NEW profile (the join dialog's default:
 * „Hauptprofil verwenden" off, a nickname typed) syncs like a join with the
 * main profile.
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-join-new-profile-${process.pid}.db`;
const ARRIVAL_MS = 45_000;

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

async function hausAnlegen(g: Geraet): Promise<string> {
  return g.page.evaluate(async () => {
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const api = await import('/src/app/lib/spaces-api.ts');
    const me = loadIdentity()!;
    const id = await createSpaceId(me.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: '3382ag Haus', description: '', template: 'club', color: 'blue', founderId: me.deviceId,
      members: [{ deviceId: me.deviceId, displayName: 'Fritz', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: 'ch-global-' + id, spaceId: id, name: 'Allgemein', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    const list = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]');
    localStorage.setItem('aregoland_spaces', JSON.stringify([...list, space]));
    const r = await api.initSpaceSubscription(id, me.deviceId, { signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk }, space.name);
    if (!r) throw new Error('anchor failed');
    return id;
  });
}

for (const useMain of [true, false]) test(`3382ag: house state arrives (useMain=${useMain})`, async ({ browser }) => {
  test.setTimeout(300_000);
  const a = await neuesGeraet(browser, 'A');
  const b = await neuesGeraet(browser, 'B');
  await kontoAnlegen(a);
  await kontoAnlegen(b);
  const spaceId = await hausAnlegen(a);
  const founderId = await a.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId as string);
  // B: what `submitPendingJoin` does with the dialog's default choice.
  const joined = await b.page.evaluate(async ({ spaceId, founderId, useMain }) => {
    const jp = await import('/src/app/lib/identities/join-profile.ts');
    const hi = await import('/src/app/lib/identities/haus-identity.ts');
    const api = await import('/src/app/lib/spaces-api.ts');
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const bound = await jp.bindJoinProfile(spaceId, { useMain, pick: 'neu', nick: 'Pia' }, true);
    if (bound.status === 'failed') {
      const id = await import('/src/app/auth/identity.ts');
      let e = '';
      try { await (await import('/src/app/lib/profiles.ts')).createSeparatedProfile('Pia', id.getEudiHash()!, id.loadIdentity()!); } catch (x) { e = String(x); }
      return { err: 'bind ' + bound.status + ' eudi=' + id.getEudiHash() + ' page=' + !!id.loadIdentity() + ' ' + e };
    }
    const me = hi.hausIdentity(spaceId)!;
    const lb = await import('/src/app/lib/signal/local-bundle-mirror.ts');
    console.log('3382dbg bundle before send: ' + !!lb.loadLocalSignalBundle(me.deviceId) + ' main=' + !!lb.loadLocalSignalBundle());
    const res = await api.sendJoinRequest({
      user_id: me.deviceId, user_name: 'Pia', space_id: spaceId, gruender_id: founderId,
      name_kind: 'displayName', name_verification: 'self',
    }, { signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk });
    if (!res.ok) return { err: 'join ' + JSON.stringify(res) };
    api.savePendingRequest({ space_id: spaceId, space_name: '3382ag Haus', gruender_id: founderId, sent_at: new Date().toISOString() });
    return { profileId: me.deviceId };
  }, { spaceId, founderId, useMain });
  expect(joined.err, 'join request went out').toBeUndefined();
  const profileId = joined.profileId!;

  const rowBundle = await a.page.evaluate(async ({ spaceId, profileId }) => {
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const api = await import('/src/app/lib/spaces-api.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    const rows = await api.fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
    const row = (rows ?? []).find((r: any) => r.space_id === spaceId && r.user_id === profileId);
    if (!row) return 'no row';
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const ok = await approveJoinRequestFromStore(me, row);
    return { ok, bundle: !!row.user_bundle, keys: Object.keys(row) };
  }, { spaceId, profileId });
  console.log('founder approve', JSON.stringify(rowBundle));

  await expect.poll(() => b.page.evaluate((id) => {
    const s = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((x) => x.id === id);
    return s ? `${s.members?.length}/${s.channels?.length}` : 'none';
  }, spaceId), { message: 'house state on B', timeout: ARRIVAL_MS, intervals: [1000] }).toBe('2/1');
});
