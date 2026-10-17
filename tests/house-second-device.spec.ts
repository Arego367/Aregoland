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
