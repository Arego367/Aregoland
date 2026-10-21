import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * A founder's house reaches a device linked to the same account AFTER the
 * house exists, and that device can close it (3305f; card 6.100, 6.87, P43).
 *
 * THE FINDING. Everything a house sends is sealed over a 1:1 libsignal
 * session, and a session needs the other side's pre-key bundle. Own devices
 * learned each other's nowhere: the device sync runs its own line, and the
 * house ways (meta line, join, roster) all need the house already. The phone
 * built the device proof with the PC in it and pushed the house, but
 * `encryptSpaceSync` found no bundle and the push was dropped without a trace;
 * nothing tried again. Measured here before the fix: the house never arrived
 * in 120 s, `encryptSpaceSync` A→B answered null.
 *
 * THE FIX. The own device entry (`account-devices.ts`) carries the device's
 * bundle, every own device learns it through `learnPeerBundleOffer`, and a
 * newly learned bundle pushes the houses that list that device to it
 * (`pushOwnSpacesToDevice` in `space-member-devices-sync.ts`).
 *
 * Rig as in `device-sync-first-pairing.spec.ts`: real signaling server as a
 * subprocess, real pairing envelope and acknowledgement. The house is written
 * into A's store the way the house screen writes it; the close runs through
 * B's real screen.
 *
 * COUNTER-CHECK: the `OWN_DEVICE_BUNDLE_LEARNED_EVENT` listener disabled →
 * „house made after the pairing" red (the bundle arrives after the push).
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-house-second-device-${process.pid}.db`;
/** Measured: a few seconds; without the fix never. */
const ARRIVAL_MS = 45_000;

let server: ChildProcess;
let HTTP_BASE = '';
let SERVER_PORT = '';
/**
 * 3510bh: a founder seat move carries OUR approval, checked in the app against
 * keys pinned in `founder-transfer-approval.ts`. A run brings its own pair: the
 * server signs with its private part (`FOUNDER_TRANSFER_SIGNING_KEY`), and the
 * app module is served with its public part in place of the pinned one.
 */
let testApproval: { pkcs8: string; x: string; y: string } | null = null;
const PINNED_APPROVAL_X = '92AchYQqLyIXaSFIpgqPc6p3SJf5V8mjD3b5w9MQh6w';
const PINNED_APPROVAL_Y = 'r5VZi1G3135ZDKKdfTApaRGHuL1woBnkz-ATfHyY-dw';
let WS_BASE = '';

test.beforeAll(async () => {
  const PORT = String(await smokePort(__filename));
  SERVER_PORT = PORT;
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

/** Pfade, die Vite beantwortet — alles andere aus `fetch` geht an den Test-Server. */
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
      }
    };
  }, WS_BASE);
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const art = req.resourceType();
    if (testApproval && url.pathname.endsWith('/src/app/lib/founder-transfer-approval.ts')) {
      const res = await route.fetch();
      const body = (await res.text()).replace(PINNED_APPROVAL_X, testApproval.x).replace(PINNED_APPROVAL_Y, testApproval.y);
      return route.fulfill({ response: res, body });
    }
    if ((art !== 'fetch' && art !== 'xhr') || VITE_PATH.test(url.pathname)) return route.continue();
    // STUN-only: auf dem Loopback verbinden die Host-Kandidaten direkt.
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
  return { ctx, page, name };
}

/** Frischer App-Start bis zur still angelegten Identität, Datenschutz zugestimmt. */
async function starte(g: Geraet): Promise<void> {
  await g.page.goto('/');
  await g.page.waitForFunction(
    () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
    undefined,
    { timeout: 30_000 },
  );
  await g.page.evaluate(async () => {
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
  });
}

/** Tür „Neues Konto anlegen" — derselbe Aufruf wie `OnboardingScreen.createAccount`. */
async function kontoAnlegen(g: Geraet): Promise<void> {
  await starte(g);
  await g.page.evaluate(async () => {
    const { createOwnAccount } = await import('/src/app/lib/fsk-actions.ts');
    await createOwnAccount();
    const { markOnboardingDone } = await import('/src/app/auth/fsk.ts');
    markOnboardingDone();
  });
}

/**
 * `neu` koppelt sich über `alt` an dessen Konto: echter Umschlag, echte
 * Bestätigung, danach Neustart wie in `OnboardingScreen.joinWithDeviceCode` und
 * die Wahl „alles zurückholen" wie in `RestoreChoiceDialog`.
 */
async function koppeln(alt: Geraet, neu: Geraet): Promise<void> {
  await starte(neu);
  const code = await neu.page.evaluate(async () => {
    const pairing = await import('/src/app/lib/device-pairing.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const w = window as unknown as { __anker: unknown };
    w.__anker = null;
    window.addEventListener(pairing.DEVICE_ADD_ANCHOR_EVENT, (e: Event) => {
      const detail = (e as CustomEvent).detail;
      void pairing.decodeReceivedAccountAnchor(detail.sealed).then((dec) => { w.__anker = { ...dec, from: detail.from }; });
    });
    return pairing.buildDeviceAddQrPayload(loadIdentity()!);
  });
  // Der Umschlag reist live über den Inbox-Relay — erst senden, wenn das neue
  // Gerät angemeldet ist (sein `auth_ok` stellt den Sitzungs-Token aus).
  await expect.poll(() => neu.page.evaluate(async () => !!(await import('/src/app/auth/session-token.ts')).getSessionToken()),
    { timeout: 30_000 }).toBe(true);
  const bestaetigt = alt.page.evaluate(async (code) => {
    const pairing = await import('/src/app/lib/device-pairing.ts');
    const target = await pairing.parseDeviceAddQrPayload(code);
    if (!target) throw new Error('Code nicht lesbar');
    const ack = pairing.waitForAccountAnchorAck(target.deviceId, 60_000);
    await pairing.sendAccountAnchorToNewDevice(target);
    return ack;
  }, code);
  await neu.page.waitForFunction(() => !!(window as unknown as { __anker: unknown }).__anker, undefined, { timeout: 30_000 });
  await neu.page.evaluate(async (name) => {
    const a = (window as unknown as { __anker: { eudiHash: string; accountSecret: string | null; ackNonce: string | null; from: string } }).__anker;
    const id = await import('/src/app/auth/identity.ts');
    const ackDeviceId = id.loadIdentity()!.deviceId;
    const rec = await id.recoverByEudiHash(a.eudiHash);
    if (!rec.found) throw new Error('Konto nicht gefunden');
    await id.addThisDeviceToEudi(a.eudiHash, rec.existing, name);
    const { setAccountSecret } = await import('/src/app/auth/account-secret.ts');
    if (a.accountSecret) setAccountSecret(a.accountSecret);
    const { markDeviceNeedsInitialSnapshot } = await import('/src/app/lib/device-sync.ts');
    markDeviceNeedsInitialSnapshot();
    const { markOnboardingDone } = await import('/src/app/auth/fsk.ts');
    markOnboardingDone();
    const pairing = await import('/src/app/lib/device-pairing.ts');
    // Wie die App: Neustart erst nach dem echten Versand der Bestätigung (+1,5 s),
    // mit 8 s als Rückfall.
    await new Promise<void>((res) => {
      pairing.sendAccountAnchorAck(a.from, ackDeviceId, () => setTimeout(res, 1500), a.ackNonce);
      setTimeout(res, 8000);
    });
  }, neu.name);
  expect(await bestaetigt, 'Kopplung bestätigt').toBe(true);
  await neu.page.reload();
  await neu.page.waitForFunction(() => localStorage.getItem('aregoland_restore_phase') === 'pending', undefined, { timeout: 30_000 });
  await neu.page.evaluate(async () => {
    const rc = await import('/src/app/lib/restore-choice.ts');
    rc.saveRestoreChoice(rc.selectableGroupIds(), null);
    const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
    getDeviceSync().resumeAfterRestoreChoice();
  });
}



/**
 * 3510ae: founding and joining need an adult level at the server, and a test
 * run gives it only by the env list (`AREGOLAND_ACCOUNT_FSK`), keyed by device
 * id — which exists only once the apps made their identities. So: the same
 * server again on the same database and port, with those ids at 18; the apps
 * reconnect and get the level at their next login.
 */
async function serverMitStufen(ids: string[]): Promise<void> {
  const old = server;
  const gone = new Promise<void>((r) => old.once('exit', () => r()));
  old.kill('SIGTERM');
  await gone;
  server = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env, DB_PATH: DB, PORT: SERVER_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(ids.map((id) => [id, 18]))),
      ...(testApproval ? { FOUNDER_TRANSFER_SIGNING_KEY: testApproval.pkcs8 } : {}),
    },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`${HTTP_BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Signaling-Server nach Neustart nicht bereit');
}

const adultAtServer = (g: Geraet) => expect.poll(() => g.page.evaluate(() => {
  const raw = localStorage.getItem('aregoland_fsk');
  try { return Number(JSON.parse(raw ?? 'null')?.level) >= 18; } catch { return false; }
}), { message: `${g.name} FSK 18 from the server`, timeout: 60_000, intervals: [500] }).toBe(true);

async function hausAnlegen(g: Geraet): Promise<string> {
  return g.page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const { createSpaceId } = await import('/src/app/lib/space-id.ts');
    const me = loadIdentity()!;
    const id = await createSpaceId(me.deviceId);
    const now = new Date().toISOString();
    const space = {
      id, name: 'P43 Haus', description: '', template: 'club', color: 'blue', founderId: me.deviceId,
      members: [{ deviceId: me.deviceId, displayName: 'A', role: 'founder', joinedAt: now }],
      posts: [], channels: [{ id: id + '-global', spaceId: id, name: 'Allgemein', isGlobal: true, readRoles: [], writeRoles: [], createdAt: now }],
      rooms: [], customRoles: [], tags: [], createdAt: now, visibility: 'private', fsk: 18,
    };
    const list = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]');
    localStorage.setItem('aregoland_spaces', JSON.stringify([...list, space]));
    return id;
  });
}

const hatHaus = (g: Geraet, id: string) =>
  g.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as { id: string }[]).some((s) => s.id === id), id);

const istTot = (g: Geraet, id: string) =>
  g.page.evaluate(async (id) => (await import('/src/app/lib/space-death.ts')).isSpaceDead(id), id);

async function hausKommtAn(g: Geraet, id: string): Promise<void> {
  await expect.poll(() => hatHaus(g, id), { message: `Haus auf ${g.name}`, timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);
}

async function kontoMitHaus(browser: Browser): Promise<{ a: Geraet; b: Geraet }> {
  const a = await neuesGeraet(browser, 'A');
  const b = await neuesGeraet(browser, 'B');
  await kontoAnlegen(a);
  await a.page.reload();
  await a.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
  return { a, b };
}

test('house made before the pairing reaches the linked device, and it closes the house there', async ({ browser }) => {
  test.setTimeout(400_000);
  const { a, b } = await kontoMitHaus(browser);
  const spaceId = await hausAnlegen(a);
  await a.page.reload();
  await koppeln(a, b);
  await hausKommtAn(b, spaceId);

  // P43 through the screen of the linked device.
  await b.page.reload();
  await b.page.getByText('Haus', { exact: true }).click();
  await b.page.getByText('P43 Haus').first().click();
  await b.page.getByText('Einstellungen', { exact: true }).first().click();
  await b.page.getByRole('button', { name: 'Haus löschen', exact: true }).click();
  const d = b.page.getByRole('alertdialog');
  await d.getByRole('button', { name: 'Haus löschen', exact: true }).click();
  await d.getByRole('button', { name: 'Ja, Haus löschen', exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(b.page.getByText('Haus geschlossen')).toBeVisible();
  // The founder's own (first) device learns the close too.
  await expect.poll(() => istTot(a, spaceId), { message: 'Haus auf A geschlossen', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);
});

test('house made after the pairing reaches the linked device', async ({ browser }) => {
  test.setTimeout(400_000);
  const { a, b } = await kontoMitHaus(browser);
  await koppeln(a, b);
  const spaceId = await hausAnlegen(a);
  // What opening the new house does (card 6.100: „plus on opening a house").
  await a.page.evaluate(async (id) => {
    const m = await import('/src/app/lib/space-member-devices-sync.ts');
    await m.reconcileOwnMemberDevicesForSpace(id);
  }, spaceId);
  await hausKommtAn(b, spaceId);
});

/**
 * 3510ae — the founder's first device OFF, the second does the founder's work
 * (Aras 3510p: „mein Haus soll über alle meine Geräte gleich sein").
 *
 * A (the founder's first, main device) and B (linked) share the house; A is
 * switched off. A third account C asks A to join. B — through the real code:
 *   * acts for the founder now (`actsForFounder`), and did not while A was on;
 *   * publishes the house's lists (the server takes them from the founder's
 *     account, 3510aa);
 *   * sees the request asked of A and approves it (`approveJoinRequestFromStore`),
 *     which puts C on the roster and sends the first house state from B;
 *   * C takes that state — B stands in the founder's signed device list — and
 *     has the house, with itself as a member.
 * MLS is not switched on here (a small house stays on sender keys); the MLS
 * gates for the second device are measured in `tests/mls-founder-devices.smoke.mjs`.
 */
test('3510ae: the founder\'s first device off — the second admits a member, who gets the house', async ({ browser }) => {
  test.setTimeout(500_000);
  const { a, b } = await kontoMitHaus(browser);
  await koppeln(a, b);
  const c = await neuesGeraet(browser, 'C');
  await kontoAnlegen(c);
  const idOf = (g: Geraet) => g.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
  await serverMitStufen([await idOf(a), await idOf(b), await idOf(c)]);
  for (const g of [a, b, c]) await adultAtServer(g);
  const spaceId = await hausAnlegen(a);
  await a.page.evaluate(async (id) => {
    const m = await import('/src/app/lib/space-member-devices-sync.ts');
    await m.reconcileOwnMemberDevicesForSpace(id);
  }, spaceId);
  // The anchor at the server, as the founder's app sets it when the house is made.
  const anchored = await a.page.evaluate(async (id) => {
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const r = await initSpaceSubscription(id, me.deviceId, tryOwnerAuth(me)!, 'P43 Haus');
    return JSON.stringify(r);
  }, spaceId);
  expect(JSON.parse(anchored).ok, 'house anchored by A').toBe(true);
  await hausKommtAn(b, spaceId);
  // B knows itself in the founder's entry before A goes.
  await expect.poll(() => b.page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    const me = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId;
    return !!sp?.members?.find((m: any) => m.deviceId === sp.founderId)?.memberDevices?.devices?.some((d: any) => d.deviceId === me);
  }, spaceId), { message: 'B in the founder entry on B', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);

  const actsOnB = () => b.page.evaluate(async (id) => {
    const { actsForFounder } = await import('/src/app/lib/founder-acting.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return actsForFounder(sp, loadIdentity());
  }, spaceId);
  await expect.poll(actsOnB, { message: 'B does not act while A is on', timeout: ARRIVAL_MS, intervals: [500] }).toBe(false);
  const founderId = await a.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);

  await a.ctx.close();
  await expect.poll(actsOnB, { message: 'B acts once A is off', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);

  const published = await b.page.evaluate(async (id) => {
    const { publishFounderAcls } = await import('/src/app/lib/space-acl.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return publishFounderAcls(sp, loadIdentity()!);
  }, spaceId);
  expect(published, 'B publishes the house lists').toBe(true);

  await c.page.reload();
  await c.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
  await expect.poll(() => c.page.evaluate(async () => !!(await import('/src/app/auth/session-token.ts')).getSessionToken()),
    { timeout: 30_000 }).toBe(true);
  const cId = await c.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
  const asked = await c.page.evaluate(async ({ id, founderId }) => {
    const { sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const r = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: id, spaceName: 'P43 Haus', founderId, user_name: 'C', name_kind: 'displayName' });
    return r.ok ? 'ok' : `${r.reason} ${'code' in r ? r.code : ''}`;
  }, { id: spaceId, founderId });
  expect(asked, 'C asks the founder (A, which is off)').toBe('ok');

  const approved = await b.page.evaluate(async ({ id, cId }) => {
    const { fetchJoinRequests } = await import('/src/app/lib/spaces-api.ts');
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    for (let i = 0; i < 40; i++) {
      const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((r: any) => r.user_id === cId && r.space_id === id && r.status === 'pending');
      if (row) return (await approveJoinRequestFromStore(me, row)) ? 'approved' : 'refused';
      await new Promise((r) => setTimeout(r, 500));
    }
    return 'not seen';
  }, { id: spaceId, cId });
  expect(approved, 'B sees the request asked of A and approves it').toBe('approved');

  await hausKommtAn(c, spaceId);
  const cIsMember = await c.page.evaluate(({ id, cId }) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return !!sp?.members?.some((m: any) => m.deviceId === cId);
  }, { id: spaceId, cId });
  expect(cIsMember, 'C has the house with itself as a member').toBe(true);
});

/**
 * 3510bh — the founding phone is removed from the account; the house moves to
 * the second device and every member follows (Aras 3510bf: „Haus soll an
 * Konto gebunden sein, nicht an einem Gerät").
 *
 * A founds, C joins through A. Then on B, as its device screen does before it
 * removes A: the seat moves (`moveFounderSeatsFrom`), A is unlinked and the
 * account key turns over. B is the founder now (house, server anchor), and C —
 * who did nothing — takes the hand-over: its house names B as founder, and the
 * lists B publishes are taken.
 */
test('3510bh: the founding phone removed — the house moves to the second device, the member follows', async ({ browser }) => {
  test.setTimeout(600_000);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  testApproval = {
    pkcs8: Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64'),
    x: String(pub.x), y: String(pub.y),
  };
  try {
    const { a, b } = await kontoMitHaus(browser);
    await koppeln(a, b);
    const c = await neuesGeraet(browser, 'C');
    await kontoAnlegen(c);
    const idOf = (g: Geraet) => g.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
    const [aId, bId, cId] = [await idOf(a), await idOf(b), await idOf(c)];
    await serverMitStufen([aId, bId, cId]);
    for (const g of [a, b, c]) await adultAtServer(g);
    const spaceId = await hausAnlegen(a);
    const anchored = await a.page.evaluate(async (id) => {
      const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
      const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const me = loadIdentity()!;
      return (await initSpaceSubscription(id, me.deviceId, tryOwnerAuth(me)!, 'P43 Haus')).ok;
    }, spaceId);
    expect(anchored, 'house anchored by A').toBe(true);
    await a.page.evaluate(async (id) => {
      const m = await import('/src/app/lib/space-member-devices-sync.ts');
      await m.reconcileOwnMemberDevicesForSpace(id);
    }, spaceId);
    await hausKommtAn(b, spaceId);
    await expect.poll(() => b.page.evaluate((id) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      const me = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId;
      return !!sp?.members?.find((m: any) => m.deviceId === sp.founderId)?.memberDevices?.devices?.some((d: any) => d.deviceId === me);
    }, spaceId), { message: 'B in the founder entry on B', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);

    // C joins through A.
    await c.page.reload();
    await c.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
    await expect.poll(() => c.page.evaluate(async () => !!(await import('/src/app/auth/session-token.ts')).getSessionToken()), { timeout: 30_000 }).toBe(true);
    const asked = await c.page.evaluate(async ({ id, founderId }) => {
      const { sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const me = loadIdentity()!;
      const r = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: id, spaceName: 'P43 Haus', founderId, user_name: 'C', name_kind: 'displayName' });
      return r.ok ? 'ok' : r.reason;
    }, { id: spaceId, founderId: aId });
    expect(asked).toBe('ok');
    const approvedByA = await a.page.evaluate(async ({ id, cId }) => {
      const { fetchJoinRequests } = await import('/src/app/lib/spaces-api.ts');
      const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
      const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
      const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
      const me = loadIdentity()!;
      for (let i = 0; i < 40; i++) {
        const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
        const row = rows?.find((r: any) => r.user_id === cId && r.space_id === id && r.status === 'pending');
        if (row) return approveJoinRequestFromStore(me, row);
        await new Promise((r) => setTimeout(r, 500));
      }
      return false;
    }, { id: spaceId, cId });
    expect(approvedByA, 'A admits C').toBe(true);
    await hausKommtAn(c, spaceId);

    // B holds the roster with C before A goes (the sibling sync, 1221).
    await expect.poll(() => b.page.evaluate(({ id, cId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return !!sp?.members?.some((m: any) => m.deviceId === cId);
    }, { id: spaceId, cId }), { message: 'B knows C', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);
    // C holds B's bundle out of the founder entry (3510bh), so B's first
    // message to C opens.
    await expect.poll(() => c.page.evaluate(({ id, aId, bId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return !!sp?.members?.find((m: any) => m.deviceId === aId)?.deviceBundles?.[bId];
    }, { id: spaceId, aId, bId }), { message: "C holds B's bundle", timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);
    // On B: the seat moves, then A is removed and the account key turns over.
    const moved = await b.page.evaluate(async (aId) => {
      const { moveFounderSeatsFrom } = await import('/src/app/lib/space-member-continue.ts');
      return moveFounderSeatsFrom(aId);
    }, aId);
    expect(moved, 'the seat moves to B').toEqual({ ok: true, failed: [], unreachable: [] });
    // Removing a device of the account takes a confirmed device (593a).
    const confirmed = await b.page.evaluate(async () => (await import('/src/app/auth/device-trust.ts')).confirmThisDeviceWithLocalProof());
    expect(confirmed, 'B confirmed with EUDI').toEqual({ ok: true });
    await b.page.evaluate(async (aId) => {
      const { unlinkDevice } = await import('/src/app/auth/identity.ts');
      const remaining = await unlinkDevice(aId);
      const { beginAccountSecretRotation } = await import('/src/app/auth/account-secret-rotation.ts');
      await beginAccountSecretRotation(remaining.filter((d: any) => !d.isSeparated && d.deviceId !== aId).map((d: any) => d.deviceId));
    }, aId);
    await a.ctx.close();

    const founderOn = (g: Geraet) => g.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.founderId as string | undefined, spaceId);
    expect(await founderOn(b), 'B is the founder in its own house').toBe(bId);
    const published = await b.page.evaluate(async (id) => {
      const { publishFounderAcls } = await import('/src/app/lib/space-acl.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return publishFounderAcls(sp, loadIdentity()!);
    }, spaceId);
    expect(published, 'B publishes the lists as the founder').toBe(true);
    await expect.poll(() => founderOn(c), { message: 'C follows the hand-over', timeout: ARRIVAL_MS * 2, intervals: [1000] }).toBe(bId);
    const cStillMember = await c.page.evaluate(({ id, cId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return !!sp?.members?.some((m: any) => m.deviceId === cId);
    }, { id: spaceId, cId });
    expect(cStillMember, 'C is still a member — nothing to do for C').toBe(true);
  } finally {
    testApproval = null;
  }
});
