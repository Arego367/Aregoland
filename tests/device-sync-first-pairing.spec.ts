import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { smokePort } from '../signaling-server/test-port.mjs';

/**
 * Der Erst-Abgleich eines frisch gekoppelten Geräts kommt SOFORT, nicht erst nach
 * einem Neustart oder einer Minute (Deckblatt 1840, Card 2.7.2).
 *
 * Zwei Befunde des Testers, beide mit einem Gerät voller Daten offen daneben:
 *
 *  1. ERSTGERÄT OHNE NEUSTART. „Neues Konto anlegen" legt den Konto-Anker erst in
 *     der laufenden App an. Der Geräte-Abgleich startete aber nur beim App-Start
 *     und nur mit Anker — das Erstgerät blieb bis zum nächsten Neustart stumm, und
 *     ein gleich danach gekoppeltes Gerät bekam nichts (166 s beobachtet).
 *  2. DRITTGERÄT, ZWEITGERÄT ZU. Das neue Gerät fragte die Geräte-Liste des Kontos
 *     beim Start noch mit dem Sitzungs-Token seiner Kennung von VOR der Kopplung
 *     ab — der Server antwortet darauf 403, das Gerät kannte kein Geschwister und
 *     wählte niemanden an. Das bestehende Gerät lernte das neue seinerseits erst im
 *     60-s-Heiltakt. Ein Paar-Raum braucht beide Seiten; bis dahin blieb das neue
 *     Gerät leer (in diesem Aufbau 50–90 s, beim Tester bis 225 s ohne Treffer).
 *
 * Gemessen wird hier, dass ein echter Eintrag (ein Kontakt) des bestehenden
 * Geräts binnen {@link ARRIVAL_MS} auf dem neuen ankommt — heil kommt er nach rund
 * einer Sekunde. Die Kopplung selbst läuft über den echten Umschlag und die echte
 * Bestätigung (`sendAccountAnchorToNewDevice` → `sendAccountAnchorAck` →
 * `waitForAccountAnchorAck`); nur das Abtippen des Kurzcodes und die Wahl in der
 * Rückhol-Frage übernimmt der Test (dieselben Aufrufe wie `OnboardingScreen` und
 * `RestoreChoiceDialog`).
 *
 * Aufbau wie `wire-envelope.spec.ts`: echter Signaling-Server als Subprozess mit
 * eigener DB, WS-Shim, STUN-only. Die HTTP-Aufrufe der App gehen per Route an
 * denselben Server — hinter der Test-Adresse steht sonst nur Vite.
 *
 * GEGENPROBEN (je einzeln zurückgebaut, danach wieder hergestellt):
 *   • Hörer auf `ACCOUNT_ANCHOR_SET_EVENT` in `App.tsx` entfernt → nur
 *     „Erstgerät ohne Neustart" rot (Kontakt kommt nicht).
 *   • `refreshOwnDeviceList()` nach der Bestätigung (`device-pairing.ts`) entfernt
 *     → beide rot (das bestehende Gerät lernt das neue erst im Heiltakt).
 *   • Hörer auf `SESSION_TOKEN_CHANGED_EVENT` in `device-sync.ts` entfernt → beide
 *     rot (das neue Gerät kennt bis zum Heiltakt kein Geschwister).
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER = resolve(__dirname, '../signaling-server/server.js');
const DB = `/tmp/aregoland-first-pairing-${process.pid}.db`;
/** Heil ~1 s; ohne die Reparaturen 50 s und mehr. */
const ARRIVAL_MS = 25_000;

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

const KONTAKT_ID = 'c0ffee1840c0ffee1840c0ff';

async function kontaktEintragen(g: Geraet): Promise<void> {
  await g.page.evaluate(async (deviceId) => {
    const { saveContact } = await import('/src/app/auth/contacts.ts');
    saveContact({ deviceId, displayName: 'Kontakt 1840', publicKeyJwk: {}, addedAt: new Date().toISOString() } as never);
  }, KONTAKT_ID);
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

async function kontaktKommtAn(g: Geraet): Promise<void> {
  // 2339: no navigation can land during this poll — every reload in this file is the test's own,
  // awaited to 'load'; the app's own pairing reload is only armed in the device-code screen, which
  // this spec never opens.
  await expect.poll(
    () => g.page.evaluate((deviceId) => {
      try {
        const list = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]') as { deviceId: string }[];
        return list.some((c) => c.deviceId === deviceId);
      } catch { return false; }
    }, KONTAKT_ID),
    { message: `Kontakt auf ${g.name} binnen ${ARRIVAL_MS / 1000} s`, timeout: ARRIVAL_MS, intervals: [500] },
  ).toBe(true);
}

test('Erstgerät ohne Neustart: das gekoppelte Gerät bekommt den Bestand sofort', async ({ browser }) => {
  // Angemeldet: 30 s Start + 30 s Konto-Start des Zweitgeräts + 30 s Token +
  // 30 s Umschlag + 8 s Bestätigung + 60 s Bestätigung abwarten + 30 s Neustart
  // + 25 s Ankunft = 243 s.
  test.setTimeout(270_000);
  const a = await neuesGeraet(browser, 'A');
  const b = await neuesGeraet(browser, 'B');
  await kontoAnlegen(a); // bewusst OHNE Neuladen
  await kontaktEintragen(a);
  await koppeln(a, b);
  await kontaktKommtAn(b);
});

test('Drittgerät, Zweitgerät zu: das erste Gerät liefert allein', async ({ browser }) => {
  // Angemeldet: 30 s Start + 30 s Neustart + zweimal 213 s Koppeln und Ankunft
  // (siehe oben) = 486 s.
  test.setTimeout(520_000);
  const a = await neuesGeraet(browser, 'A');
  const b = await neuesGeraet(browser, 'B');
  const d = await neuesGeraet(browser, 'D');
  await kontoAnlegen(a);
  await a.page.reload();
  await a.page.waitForFunction(() => !!localStorage.getItem('aregoland_eudi_hash'), undefined, { timeout: 30_000 });
  await kontaktEintragen(a);
  await koppeln(a, b);
  await kontaktKommtAn(b);
  await b.page.goto('about:blank'); // Zweitgerät zu
  await koppeln(a, d);
  await kontaktKommtAn(d);
});
