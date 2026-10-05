import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * Ein laufender Zweier-Anruf bleibt hinter der Sperre beendbar — und zeigt dort
 * keinen Namen (Card 0.60, S16).
 *
 * WARUM ES DIESEN LAUF GIBT. Das Anruf-Fenster liegt mit z-[100] über jedem
 * Sperr-Schirm, ist also SICHTBAR. Gezeichnet wird es aber von `ChatScreen`, und
 * der liegt INNERHALB von `LockShield` — anders als der Anruf-Streifen, das
 * Aufbau-Fenster und der Gruppen-Anruf, die `App.tsx` außerhalb zeichnet. Die
 * Stillstellung legte das Fenster damit mit still: sichtbar, und kein Auflegen.
 * Das ist die schlimmste Verfassung, die eine Oberfläche haben kann.
 *
 * WARUM DIE ECHTE APP MIT EINER ECHTEN GEGENSTELLE. Die Stillstellung hängt an
 * der Stelle im Dokument, nicht an der Komponente — ein Prüfstand, der das
 * Fenster allein montiert, kennt kein „darunter" und bliebe grün, egal wo die App
 * es zeichnet. Darum: die volle App auf der einen Seite, auf der anderen ein
 * echter P2P- und Anruf-Manager (Bauform aus `call-2ctx-e2e.spec.ts`), beide über
 * einen eigenen Signaling-Server und echtes WebRTC. Aufgelegt wird mit einem
 * echten Klick über die Rolle, und belegt wird es auf der GEGENSEITE: dort muss
 * der Anruf enden. Ein Fenster, das nur verschwindet, reichte nicht.
 *
 * WIE DIE SPERRE ZUGEHT. Über den Weg, den ein Telefon im Gespräch wirklich
 * nimmt: PIN steht, „Im Hintergrund sofort sperren" ist an, das Fenster wird
 * verborgen (`visibilitychange`). `useAutoLock` kennt keine Anruf-Ausnahme — die
 * App sperrt also mitten im Gespräch. Das ist nicht accepted, sondern hier
 * der erste Anker: ohne „App gesperrt" misst nichts darunter etwas.
 *
 * ZAHLEN — stehen in Card 0.60 (`0 App Module.md`), mit dem Stand, gegen den
 * sie gemessen sind.
 *
 * GRENZEN, benannt statt zugedeckt:
 *  - Kein Bild der Gegenseite: der Chat trägt keins. Dass hinter der Sperre mit
 *    dem Namen auch das Bild geht, sicherte eine Spec am Prüfstand zu (im
 *    Schnitt 2870a69d gelöscht) — dieselbe Komponente, derselbe Griff.
 *  - Kein echtes Telefon. Ob Android die WebView im Gespräch wirklich verbirgt,
 *    ist nicht gefahren; gefahren ist, was die App tut, WENN es geschieht.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigenes Band unter 32768, neben den übrigen Specs (Begründung in
// `call-2ctx-e2e.spec.ts`, Wächter in `signaling-server/test-port.smoke.mjs`).
const PORT = String(11000 + (process.pid % 1000));
const DB = `/tmp/aregoland-call-hangup-locked-${process.pid}.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

const NAME = 'Test Partner';
const ANCHOR_TIMEOUT = 30_000;

let server: ChildProcess;

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const errOut: string[] = [];
  server.stderr?.on('data', (b) => errOut.push(String(b)));
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}\n${errOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

interface Account {
  displayName: string;
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

/** Eigener Kontext, dessen WebSocket auf den Test-Server zeigt. */
async function newParty(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim, ersetzt den Konstruktor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/e2e-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  return { ctx, page };
}

/** Zwei Konten mit echt abgeleiteter Geräte-ID (verifyPeerBundle prüft sie). */
async function twoAccounts(page: Page): Promise<{ me: Account; peer: Account }> {
  await page.goto('/e2e-blank');
  return page.evaluate(async (name) => {
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const makeAccount = async (displayName: string) => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      return {
        displayName, publicKeyJwk, privateKeyJwk,
        deviceId: await deriveDeviceIdFromJwk(publicKeyJwk),
        createdAt: new Date().toISOString(),
      };
    };
    return { me: await makeAccount('Anrufer'), peer: await makeAccount(name) };
  }, NAME);
}

/** Die volle App mit dem Gegenüber als bestätigtem Kontakt und offenem Chat. */
async function appWithChat(page: Page, me: Account, peer: Account, room: string): Promise<void> {
  await page.addInitScript(({ me, peer, room }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(me));
    localStorage.setItem('aregoland_onboarding_done', '1');
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self',
    }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peer.deviceId, displayName: peer.displayName,
      publicKeyJwk: peer.publicKeyJwk, addedAt: new Date().toISOString(),
    }]));
    localStorage.setItem('aregoland_contact_status', JSON.stringify({ [peer.deviceId]: 'mutual' }));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: peer.deviceId, name: peer.displayName, avatarUrl: '', isGroup: false,
      lastMessage: 'Hi', roomId: room, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    }]));
  }, { me, peer, room });
  await page.goto('/');
  const understood = page.getByRole('button', { name: 'Verstanden' }).first();
  if (await understood.isVisible({ timeout: 3000 }).catch(() => false)) await understood.click();
  await page.getByTestId('dashboard-tile-menschen').click({ timeout: ANCHOR_TIMEOUT });
  const chatEntry = page.getByText(NAME).first();
  await expect(chatEntry, `Chat „${NAME}" kam nicht hoch`).toBeVisible({ timeout: ANCHOR_TIMEOUT });
  await chatEntry.click();
}

/** Die Gegenstelle: echter P2P- und Anruf-Manager auf leerer Seite, im Pair-Room. */
async function remoteParty(page: Page, peer: Account, me: Account, room: string): Promise<void> {
  await page.goto('/e2e-blank');
  await page.evaluate(async ({ self, peer, room }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(self));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peer.deviceId, displayName: peer.displayName, publicKeyJwk: peer.publicKeyJwk,
      addedAt: new Date().toISOString(),
    }]));
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const p2p = new P2PManager();
    p2p.setIdentityPayload(JSON.stringify({
      deviceId: self.deviceId, displayName: self.displayName, publicKeyJwk: self.publicKeyJwk,
    }));
    const result = await initializeKeyManager(self.deviceId, getSigningKey(self as never));
    p2p.setSignalStore(result.store);
    if (result.bundle) p2p.setSignalBundle(result.bundle);
    const cm = new CallManager();
    cm.setDeviceIds(self.deviceId, peer.deviceId);
    p2p.onCallSignal((rid: string, sig: unknown) => {
      void cm.handleSignal(sig as never, (s: unknown) => p2p.sendCallSignal(rid, s as never));
    });
    const w = window as unknown as Record<string, unknown>;
    w.__cm = cm;
    p2p.connect(room);
  }, { self: peer, peer: me, room });
}

async function callState(page: Page): Promise<string> {
  return page.evaluate(() => ((window as unknown as { __cm: { getState(): string } }).__cm).getState());
}

async function waitForState(page: Page, expected: string, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if ((await callState(page)) === expected) return true;
    await page.waitForTimeout(150);
  }
  return false;
}

/**
 * Das Anruf-Fenster, gefunden über seinen Auflegen-Knopf im DOKUMENT (nicht über
 * die Rolle): so ist es auch dann greifbar, wenn es aus dem Vorlese-Baum
 * genommen wäre — und der Namens-Halt misst nie ein leeres Ziel.
 */
function callWindow(page: Page) {
  return page.locator('div.inset-visible', { has: page.locator('button[aria-label="Auflegen"]') }).last();
}

test('Laufender Zweier-Anruf hinter der Sperre: beendbar, und ohne Namen', async ({ browser }) => {
  test.setTimeout(180_000);

  const app = await newParty(browser);
  const remote = await newParty(browser);
  try {
    const { me, peer } = await twoAccounts(app.page);
    const room = [me.deviceId, peer.deviceId].sort().join(':');

    await remoteParty(remote.page, peer, me, room);
    await appWithChat(app.page, me, peer, room);

    // ── Ein echter Anruf, bis er auf BEIDEN Seiten läuft ───────────────────
    await app.page.getByLabel('Sprachanruf starten').click({ timeout: ANCHOR_TIMEOUT });
    expect(await waitForState(remote.page, 'incoming', 45_000), 'Gegenstelle klingelt').toBe(true);
    const acceptDeadline = Date.now() + 15_000;
    let accepted = false;
    while (!accepted && Date.now() < acceptDeadline) {
      const st = await remote.page.evaluate(() => {
        const cm = (window as unknown as { __cm: { acceptCall(): void; getState(): string } }).__cm;
        cm.acceptCall();
        return cm.getState();
      });
      accepted = st === 'connecting' || st === 'active';
      if (!accepted) await remote.page.waitForTimeout(200);
    }
    expect(accepted, 'Gegenstelle nimmt an').toBe(true);
    expect(await waitForState(remote.page, 'active', 30_000), 'Gegenstelle: Anruf läuft').toBe(true);
    const callWin = callWindow(app.page);
    await expect(callWin, 'App: das Anruf-Fenster steht da').toBeVisible({ timeout: ANCHOR_TIMEOUT });

    // Vorbedingung: offen steht der Name im Fenster. Ohne sie wäre „kein Name"
    // hinter der Sperre trivial wahr.
    await expect(callWin, 'offen: der Name steht im Anruf-Fenster').toContainText(NAME);

    // ── Die Sperre geht zu, mitten im Gespräch ─────────────────────────────
    await app.page.evaluate(() => {
      localStorage.setItem('aregoland_app_lock',
        JSON.stringify({ pin: { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200000 } }));
      localStorage.setItem('aregoland_app_lock_auto',
        JSON.stringify({ idleEnabled: false, idleMs: 300000, lockOnBackground: true }));
      const setVisibility = (value: DocumentVisibilityState) => {
        Object.defineProperty(document, 'visibilityState', { get: () => value, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      setVisibility('hidden');
      setVisibility('visible');
    });
    await expect(
      app.page.getByText('App gesperrt').first(),
      'Anker: die Sperre steht — sonst misst nichts darunter etwas',
    ).toBeAttached({ timeout: ANCHOR_TIMEOUT });
    expect(await callState(remote.page), 'die Sperre allein beendet den Anruf nicht').toBe('active');

    // ── Kein Name hinter der Sperre (Schalter „Anruf: wer anruft" unberührt = AUS)
    await expect(callWin, 'hinter der Sperre: das Fenster steht weiter da').toBeVisible();
    await expect.soft(callWin, 'hinter der Sperre darf der Name nicht dastehen').not.toContainText(NAME);

    // ── Auflegen kommt an — per Rolle, also auch für eine Vorlese-Hilfe ─────
    await app.page.getByRole('button', { name: 'Auflegen' }).click({ timeout: 10_000 });
    expect(await waitForState(remote.page, 'idle', 15_000), 'Auflegen hinter der Sperre beendet den Anruf auf der Gegenseite').toBe(true);
    await expect(callWin, 'das Anruf-Fenster geht zu').toHaveCount(0, { timeout: 10_000 });

    // Und die Sperre bleibt: Auflegen ist kein Entsperren.
    await expect(app.page.getByText('App gesperrt').first()).toBeVisible();
  } finally {
    await app.ctx.close();
    await remote.ctx.close();
  }
});
