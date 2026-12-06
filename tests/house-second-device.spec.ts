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
      void pairing.decodeReceivedAccountAnchorWithProof(detail.sealed).then((dec) => { w.__anker = { ...dec, from: detail.from }; });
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
    const a = (window as unknown as { __anker: { eudiHash: string; accountSecret: string | null; ackNonce: string | null; linkProof?: never; from: string } }).__anker;
    const id = await import('/src/app/auth/identity.ts');
    const ackDeviceId = id.loadIdentity()!.deviceId;
    const rec = await id.recoverByEudiHash(a.eudiHash);
    if (!rec.found) throw new Error('Konto nicht gefunden');
    // 5713: the voucher the anchor brought, as OnboardingScreen passes it — without it the server refuses the link.
    await id.addThisDeviceToEudi(a.eudiHash, rec.existing, name, { linkProof: a.linkProof ?? null });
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
 * 3278e: as 3510ae, but the way the tester went — the second device B issues
 * the invite code (so C asks B, not A) and accepts. Before the fix C's copy
 * named B the founder and kept an entry for B, which later syncs turned into a
 * second „Prüf-A" as „Gast"; and B's own anchor read the server's answer
 * (founder A) as „belongs to someone else".
 */
test('3278e: the second device invites and admits — one founder entry, the founder\'s, and B anchors as founder', async ({ browser }) => {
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
  const anchored = await a.page.evaluate(async (id) => {
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    return JSON.stringify(await initSpaceSubscription(id, me.deviceId, tryOwnerAuth(me)!, 'P43 Haus'));
  }, spaceId);
  expect(JSON.parse(anchored).ok, 'house anchored by A').toBe(true);
  await hausKommtAn(b, spaceId);
  await expect.poll(() => b.page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    const me = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId;
    return !!sp?.members?.find((m: any) => m.deviceId === sp.founderId)?.memberDevices?.devices?.some((d: any) => d.deviceId === me);
  }, spaceId), { message: 'B in the founder entry on B', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);
  const aId = await idOf(a);
  const bId = await idOf(b);
  await a.ctx.close();

  // B's anchor: the server takes B as the founder's account and names A.
  const bAnchor = await b.page.evaluate(async ({ id, aId }) => {
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    const plain = await initSpaceSubscription(id, me.deviceId, tryOwnerAuth(me)!, 'P43 Haus', { anchoredBefore: true });
    const asSibling = await initSpaceSubscription(id, me.deviceId, tryOwnerAuth(me)!, 'P43 Haus', { anchoredBefore: true, founderOf: aId });
    return { plain: plain.ok ? 'ok' : plain.reason, asSibling: asSibling.ok ? 'ok' : asSibling.reason };
  }, { id: spaceId, aId });
  expect(bAnchor.plain, 'without knowing it is the founder\'s, the answer names someone else').toBe('fremd');
  expect(bAnchor.asSibling, 'B anchors as the founder\'s device').toBe('ok');

  const code = await b.page.evaluate(async (id) => {
    const { issueHouseInvite } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    const r = await issueHouseInvite(loadIdentity()!, sp, 'guest', null);
    return r.ok ? r.code : `error ${r.error}`;
  }, spaceId);
  expect(code, 'B issues a code').toMatch(/^[A-Z2-9]{6}$/);

  await c.page.reload();
  await c.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
  await expect.poll(() => c.page.evaluate(async () => !!(await import('/src/app/auth/session-token.ts')).getSessionToken()),
    { timeout: 30_000 }).toBe(true);
  const cId = await idOf(c);
  const asked = await c.page.evaluate(async (code) => {
    const { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const found = await lookupHouseInvite(code);
    if (!found.ok) return { r: `lookup ${found.reason}`, founderId: '' };
    const me = loadIdentity()!;
    const inv = found.invite;
    const r = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: inv.spaceId, spaceName: inv.spaceName ?? 'P43 Haus', founderId: inv.founderId ?? '', user_name: 'C', name_kind: 'displayName', inviteCode: inv.inviteCode });
    return { r: r.ok ? 'ok' : r.reason, founderId: inv.founderId ?? '' };
  }, code);
  expect(asked.r, 'C asks with B\'s code').toBe('ok');
  expect(asked.founderId, 'the code names B (its issuer)').toBe(bId);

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
  expect(approved, 'B approves').toBe('approved');

  await hausKommtAn(c, spaceId);
  const cView = () => c.page.evaluate(({ id }) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return { founderId: sp?.founderId ?? '', members: (sp?.members ?? []).map((m: any) => `${m.deviceId}:${m.role}`).sort() };
  }, { id: spaceId });
  // The full sync from B carries A's signed device list naming B.
  await expect.poll(async () => (await cView()).founderId, { message: 'C\'s founder is A', timeout: ARRIVAL_MS, intervals: [500] }).toBe(aId);
  const view = await cView();
  expect(view.members, 'one founder entry (A), C as guest, no entry for B').toEqual([`${aId}:founder`, `${cId}:guest`].sort());
});

/**
 * 3510bh/3510cg: a run brings its own approval key pair for founder seat
 * moves (see `testApproval`), and drops it afterwards.
 */
async function withTestApproval(run: () => Promise<void>): Promise<void> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  testApproval = {
    pkcs8: Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64'),
    x: String(pub.x), y: String(pub.y),
  };
  try {
    await run();
  } finally {
    testApproval = null;
  }
}

type MitMitglied = { a: Geraet; b: Geraet; c: Geraet; aId: string; bId: string; cId: string; spaceId: string };

/**
 * 3510bh/3510cg: A founds on an account with B linked, C joins through A; B
 * knows C and C holds B's bundle — the state before the phone is removed.
 */
async function gruenderMitMitglied(browser: Browser): Promise<MitMitglied> {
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
  return { a, b, c, aId, bId, cId, spaceId };
}

/**
 * On B, as its device screen does before it removes A: the seat moves
 * (`moveFounderSeatsFrom`), A is unlinked and the account key turns over.
 */
async function telefonEntfernen(b: Geraet, aId: string): Promise<void> {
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
}

const founderOn = (g: Geraet, spaceId: string) => g.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.founderId as string | undefined, spaceId);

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
  await withTestApproval(async () => {
    const { a, b, c, aId, bId, cId, spaceId } = await gruenderMitMitglied(browser);
    await telefonEntfernen(b, aId);
    await a.ctx.close();

    expect(await founderOn(b, spaceId), 'B is the founder in its own house').toBe(bId);
    const published = await b.page.evaluate(async (id) => {
      const { publishFounderAcls } = await import('/src/app/lib/space-acl.ts');
      const { loadIdentity } = await import('/src/app/auth/identity.ts');
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return publishFounderAcls(sp, loadIdentity()!);
    }, spaceId);
    expect(published, 'B publishes the lists as the founder').toBe(true);
    await expect.poll(() => founderOn(c, spaceId), { message: 'C follows the hand-over', timeout: ARRIVAL_MS * 2, intervals: [1000] }).toBe(bId);
    const cStillMember = await c.page.evaluate(({ id, cId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return !!sp?.members?.some((m: any) => m.deviceId === cId);
    }, { id: spaceId, cId });
    expect(cStillMember, 'C is still a member — nothing to do for C').toBe(true);
  });
});

/**
 * 3510cg — after the phone is removed and the account key turned over
 * (Aras 3510bf: „die Schlüssel rotieren, damit kein alter mehr funktioniert"):
 *
 *   * B, now the founder, signs the house's FSK grant with the NEW key on its
 *     house screen (the founder duty, 3510cd), and C takes it;
 *   * the phone still holds the OLD key K1 — and B's old certificate for it
 *     stood in the founder's device list, so it can sign „as B". Such a grant
 *     (the house opened to every age) checks out cryptographically, and C's
 *     receive gate refuses it all the same (3510ce);
 *   * B's and C's channel keys were held by the phone; both rotate, and the
 *     phone — still online — gets neither new key (3510cf).
 *
 * COUNTER-CHECKS (measured 21.10): the retired-key gate in
 * `resolveIncomingSpaceFskGrant` off → „C's gate refuses it" red; the
 * holder-left rule in `sender-key-distribution.ts` off (mutant of
 * `tests/sender-key-reader-left.smoke.mjs`) → „C's channel key rotates away
 * from the phone" red — B rotates through the seat move anyway, C did not.
 */
test('3510cg: the phone removed — members take the new key, refuse the old one, and the phone reads nothing new', async ({ browser }) => {
  test.setTimeout(700_000);
  await withTestApproval(async () => {
    const { a, b, c, aId, bId, cId, spaceId } = await gruenderMitMitglied(browser);
    const channelId = `${spaceId}-global`;

    // B and C send their channel keys as opening the channel does; the phone gets both.
    for (const g of [b, c]) {
      await g.page.evaluate(async ({ id, ch }) => {
        const { reconcileSpaceSenderKeys } = await import('/src/app/lib/sender-key-distribution.ts');
        const { loadIdentity } = await import('/src/app/auth/identity.ts');
        const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
        await reconcileSpaceSenderKeys({
          myDeviceId: loadIdentity()!.deviceId, spaceId: id,
          channels: sp.channels.filter((x: any) => x.id === ch), members: sp.members,
        });
      }, { id: spaceId, ch: channelId });
    }
    const ownKey = (g: Geraet) => g.page.evaluate(async (ch) => {
      const { loadOwnSenderKey } = await import('/src/app/lib/sender-keys.ts');
      return loadOwnSenderKey(ch);
    }, channelId);
    const heldByA = (from: string) => a.page.evaluate(async ({ from, ch }) => {
      const { loadReceivedSenderKey } = await import('/src/app/lib/sender-keys.ts');
      return loadReceivedSenderKey(from, ch)?.keyBase64 ?? null;
    }, { from, ch: channelId });
    const keyB0 = (await ownKey(b))!.keyBase64;
    const keyC0 = (await ownKey(c))!.keyBase64;
    await expect.poll(() => heldByA(bId), { message: "the phone holds B's channel key", timeout: ARRIVAL_MS, intervals: [500] }).toBe(keyB0);
    await expect.poll(() => heldByA(cId), { message: "the phone holds C's channel key", timeout: ARRIVAL_MS, intervals: [500] }).toBe(keyC0);

    // What the phone keeps for later: the old account key K1, and B's old
    // certificate for K1 out of the founder's device list (public to every member).
    const k1 = await a.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_account_key') ?? 'null'));
    const bOld = await c.page.evaluate(({ id, aId, bId }) => {
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      return sp?.members?.find((m: any) => m.deviceId === aId)?.memberDevices?.devices?.find((d: any) => d.deviceId === bId) ?? null;
    }, { id: spaceId, aId, bId });
    expect(k1?.privateKeyJwk && bOld?.publicKeyJwk && bOld?.accountKeyCert, "K1 and B's old certificate").toBeTruthy();

    await telefonEntfernen(b, aId);
    await expect.poll(() => founderOn(c, spaceId), { message: 'C follows the hand-over', timeout: ARRIVAL_MS * 2, intervals: [1000] }).toBe(bId);
    await expect.poll(() => c.page.evaluate(async (jwk) => (await import('/src/app/lib/account-key-lineage.ts')).isAccountKeyRetired(jwk), k1.publicKeyJwk),
      { message: 'C knows K1 is retired', timeout: ARRIVAL_MS * 2, intervals: [1000] }).toBe(true);

    // 1. B's house screen signs the FSK grant with the new key; C takes it.
    await b.page.reload();
    await b.page.getByText('Haus', { exact: true }).click();
    const grantOn = (g: Geraet) => g.page.evaluate((id) => (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id)?.fskGrant ?? null, spaceId);
    // The seat move signed one already — still with K1, before the key turned
    // over; the duty signs it anew with the new key.
    await expect.poll(async () => {
      const g = await grantOn(b);
      return g?.founder_id === bId && g.founder_account_key_jwk?.x !== k1.publicKeyJwk.x;
    }, { message: 'B signs the FSK grant as the founder with the new key', timeout: ARRIVAL_MS, intervals: [500] }).toBe(true);
    const bGrant = await grantOn(b);
    await b.page.evaluate(async ({ id, cId }) => {
      const { sendSpaceSyncTo } = await import('/src/app/lib/space-sync-send.ts');
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      await sendSpaceSyncTo(cId, sp);
    }, { id: spaceId, cId });
    await expect.poll(async () => (await grantOn(c))?.issued_at, { message: "C takes B's grant", timeout: ARRIVAL_MS, intervals: [500] }).toBe(bGrant.issued_at);

    // 2. The phone signs „as B" with K1: the house opened to every age.
    const verdict = await c.page.evaluate(async ({ id, bId, k1, bOld }) => {
      const { signData } = await import('/src/app/auth/crypto.ts');
      const fsk = await import('/src/app/lib/space-fsk-grant.ts');
      const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
      const base = { space_id: id, founder_id: bId, issued_at: Date.now(), levels: [0, 6, 12, 16, 18] };
      const forged = {
        v: 1, ...base,
        founder_identity_public_key_jwk: bOld.publicKeyJwk,
        founder_account_key_jwk: k1.publicKeyJwk,
        founder_account_key_cert: bOld.accountKeyCert,
        account_signature: await signData({ keyType: 'jwk', privateKeyJwk: k1.privateKeyJwk } as any, fsk.spaceFskCanonical(base)),
      };
      const chainHolds = await fsk.verifySpaceFskGrant(forged as any, { spaceId: id, founderId: bId });
      const res = await fsk.resolveIncomingSpaceFskGrant({ spaceId: id, founderId: bId, localGrant: sp.fskGrant, incomingGrant: forged as any });
      return { chainHolds, via: res.via, kept: res.fskGrant?.issued_at === sp.fskGrant?.issued_at };
    }, { id: spaceId, bId, k1, bOld });
    expect(verdict.chainHolds, 'the forgery checks out cryptographically').toBe(true);
    expect(verdict.via, "C's gate refuses it").toBe('local');
    expect(verdict.kept, "C keeps B's grant").toBe(true);

    // 3. The channel keys the phone held rotate on B and C; the phone, still
    //    online, gets neither new key.
    for (const [g, k0] of [[b, keyB0], [c, keyC0]] as const) {
      await expect.poll(async () => {
        const k = await ownKey(g);
        return !!k && k.keyBase64 !== k0 && !(k.sharedWith ?? []).includes(aId);
      }, { message: `${g.name}'s channel key rotates away from the phone`, timeout: ARRIVAL_MS * 2, intervals: [1000] }).toBe(true);
    }
    await a.page.waitForTimeout(5_000);
    expect(await heldByA(bId), "the phone still holds only B's old key").toBe(keyB0);
    expect(await heldByA(cId), "the phone still holds only C's old key").toBe(keyC0);
    await a.ctx.close();
  });
});

/**
 * 3505: the tester's way (3505h). A MEMBER (not the founder) joins on his first
 * device M1, then links a second device M2 to his account. The house must come
 * to M2, a change made on M1 must reach M2 while the founder is off, and
 * leaving on M1 must clear the house on M2 — no founder online for either.
 */
for (const asProfile of [false, true]) test(`3505: a member's house reaches his linked device, follows a change and a leave with the founder off (house profile: ${asProfile})`, async ({ browser }) => {
  test.setTimeout(600_000);
  const f = await neuesGeraet(browser, 'F');
  const m1 = await neuesGeraet(browser, 'M1');
  const m2 = await neuesGeraet(browser, 'M2');
  await kontoAnlegen(f);
  await kontoAnlegen(m1);
  const idOf = (g: Geraet) => g.page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}').deviceId as string);
  const fId = await idOf(f);
  const m1Id = await idOf(m1);
  await serverMitStufen([fId, m1Id]);
  for (const g of [f, m1]) await adultAtServer(g);
  for (const g of [f, m1]) {
    await g.page.reload();
    await g.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
    await expect.poll(() => g.page.evaluate(async () => !!(await import('/src/app/auth/session-token.ts')).getSessionToken()),
      { timeout: 30_000 }).toBe(true);
  }
  const spaceId = await hausAnlegen(f);
  const anchored = await f.page.evaluate(async (id) => {
    const { initSpaceSubscription } = await import('/src/app/lib/spaces-api.ts');
    const { tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    return JSON.stringify(await initSpaceSubscription(id, me.deviceId, tryOwnerAuth(me)!, 'P43 Haus'));
  }, spaceId);
  expect(JSON.parse(anchored).ok, 'house anchored by F').toBe(true);

  // The join dialog's default is a house profile of its own („Hauptprofil
  // verwenden" off); with it the house knows M under that profile's id.
  const asked = await m1.page.evaluate(async ({ id, fId, asProfile }) => {
    const { sendHouseJoin, tryOwnerAuth } = await import('/src/app/lib/house-actions.ts');
    const jp = await import('/src/app/lib/identities/join-profile.ts');
    const hi = await import('/src/app/lib/identities/haus-identity.ts');
    const bound = await jp.bindJoinProfile(id, { useMain: !asProfile, pick: 'neu', nick: 'Mo' }, true);
    if (bound.status === 'failed') return { r: 'bind failed', memberId: '' };
    const me = hi.hausIdentity(id)!;
    const r = await sendHouseJoin(me, tryOwnerAuth(me)!, { spaceId: id, spaceName: 'P43 Haus', founderId: fId, user_name: 'M', name_kind: 'displayName' });
    return { r: r.ok ? 'ok' : `${r.reason} ${'code' in r ? r.code : ''}`, memberId: me.deviceId };
  }, { id: spaceId, fId, asProfile });
  expect(asked.r, 'M1 asks to join').toBe('ok');
  const memberId = asked.memberId;
  const approved = await f.page.evaluate(async ({ id, mId }) => {
    const { fetchJoinRequests } = await import('/src/app/lib/spaces-api.ts');
    const { approveJoinRequestFromStore } = await import('/src/app/lib/space-join-approve.ts');
    const { loadIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const { getOpeningKey } = await import('/src/app/lib/device-seal-key.ts');
    const me = loadIdentity()!;
    for (let i = 0; i < 40; i++) {
      const rows = await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined);
      const row = rows?.find((r: any) => r.user_id === mId && r.space_id === id && r.status === 'pending');
      if (row) return (await approveJoinRequestFromStore(me, row)) ? 'approved' : 'refused';
      await new Promise((r) => setTimeout(r, 500));
    }
    return 'not seen';
  }, { id: spaceId, mId: memberId });
  expect(approved, 'F admits M').toBe('approved');
  await hausKommtAn(m1, spaceId);

  // The second device is linked after M joined — as the tester did.
  await koppeln(m1, m2);
  await hausKommtAn(m2, spaceId);

  // The founder goes; a change on M1 reaches M2 on its own.
  await f.ctx.close();
  await m1.page.evaluate(async (id) => {
    const { loadSpaces, saveSpaces } = await import('/src/app/lib/spaces-domain.ts');
    const { SpaceVersionStore } = await import('/src/app/lib/gossip.ts');
    const { hausIdentity } = await import('/src/app/lib/identities/haus-identity.ts');
    saveSpaces(loadSpaces().map((s) => (s.id === id ? { ...s, description: 'neu 3505' } : s)));
    SpaceVersionStore.increment(id, hausIdentity(id)!.deviceId, 'member');
  }, spaceId);
  await expect.poll(() => m2.page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return sp?.description ?? null;
  }, spaceId), { message: 'the change on M2', timeout: ARRIVAL_MS, intervals: [500] }).toBe('neu 3505');

  // M leaves on M1; M2 clears the house without the founder.
  const left = await m1.page.evaluate(async (id) => {
    const { startSpaceLeave } = await import('/src/app/lib/space-leave-sync.ts');
    const { purgeSpaceData } = await import('/src/app/lib/space-purge.ts');
    const r = await startSpaceLeave(id, { allowTouch: false });
    if (r === 'parked') await purgeSpaceData(id);
    return r;
  }, spaceId);
  expect(left, 'M1 leaves').toBe('parked');
  await expect.poll(() => hatHaus(m2, spaceId), { message: 'house gone on M2', timeout: ARRIVAL_MS, intervals: [500] }).toBe(false);
});

/**
 * 4008q — card 6.140 P153 on the founder's own house: a description change
 * reaches the other own device live, BOTH ways — from the founding device to
 * the linked one, and from the linked one back to the founding device. The
 * tester saw the second way arrive only after a restart. The change is made
 * as the settings screen makes it (save + the house version moved on by the
 * editing device); the other device only listens.
 */
test('P153: a description change reaches the other own device live, both ways', async ({ browser }) => {
  test.setTimeout(400_000);
  const { a, b } = await kontoMitHaus(browser);
  await koppeln(a, b);
  const spaceId = await hausAnlegen(a);
  await a.page.evaluate(async (id) => {
    const m = await import('/src/app/lib/space-member-devices-sync.ts');
    await m.reconcileOwnMemberDevicesForSpace(id);
  }, spaceId);
  await hausKommtAn(b, spaceId);
  const edit = (g: Geraet, text: string) => g.page.evaluate(async ({ id, text }) => {
    const { loadSpaces, saveSpaces, memberHasDevice } = await import('/src/app/lib/spaces-domain.ts');
    const { SpaceVersionStore } = await import('/src/app/lib/gossip.ts');
    const { hausIdentity } = await import('/src/app/lib/identities/haus-identity.ts');
    const { notifySpacesChanged } = await import('/src/app/lib/spaces-events.ts');
    const me = hausIdentity(id)!.deviceId;
    const sp = loadSpaces().find((s) => s.id === id)!;
    saveSpaces(loadSpaces().map((s) => (s.id === id ? { ...s, description: text } : s)));
    SpaceVersionStore.increment(id, me, sp.members.find((m) => memberHasDevice(m, me))?.role ?? 'guest');
    notifySpacesChanged();
  }, { id: spaceId, text });
  const description = (g: Geraet) => g.page.evaluate((id) => {
    const sp = (JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as any[]).find((s) => s.id === id);
    return sp?.description ?? null;
  }, spaceId);
  await edit(a, 'von A');
  await expect.poll(() => description(b), { message: 'A → B live', timeout: ARRIVAL_MS, intervals: [500] }).toBe('von A');
  await edit(b, 'von B');
  await expect.poll(() => description(a), { message: 'B → A live', timeout: ARRIVAL_MS, intervals: [500] }).toBe('von B');

  // Through A's screen: A has the house settings open (the field took
  // „von B"); B changes it again — the field shows the new text, not the one
  // it was filled with when the house was opened (the tester saw the old one
  // after going back to the list and reopening the same house).
  const field = () => a.page.getByLabel('Beschreibung', { exact: true });
  const openSettings = async () => {
    await a.page.getByText('Haus', { exact: true }).first().click();
    await a.page.getByText('P43 Haus').first().click();
    await a.page.getByText('Einstellungen', { exact: true }).first().click();
    const appearance = a.page.getByRole('button', { name: 'Erscheinungsbild' }).first();
    if (!(await field().isVisible().catch(() => false))) await appearance.click();
  };
  await a.page.reload();
  await openSettings();
  await expect(field()).toHaveValue('von B');
  await edit(b, 'nochmal von B');
  await expect.poll(() => description(a), { message: 'B → A again', timeout: ARRIVAL_MS, intervals: [500] }).toBe('nochmal von B');
  await expect(field(), 'the settings field follows the stored description').toHaveValue('nochmal von B', { timeout: 10_000 });
});
