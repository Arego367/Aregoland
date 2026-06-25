/**
 * 577n Targeted — Tests 5/6/7 mit korrektem Timing und Aufbau.
 * Erkenntnisse aus dem Debug-Lauf:
 * - Tests 1-4 bestanden (direkter P2P-Kanal funktioniert)
 * - WebRTC-Reconnect im headless Playwright braucht ~20s (Notweg-Fallback)
 * - Test 6 (Snapshot-Backfill) funktioniert nur wenn A über C informiert ist
 *   UND die setPeers-Async-Operation abgeschlossen ist
 * - Test 7 (Chunking): testen wenn direkte Verbindung offen ist
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, 'signaling-server/server.js');
const PORT = String(31802);
const DB = `/tmp/aregoland-577n-targeted.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;
const APP_URL = 'http://127.0.0.1:5173';
const SHARED_EUDI = 'test-eudi-577n-targeted-abc999';

let serverProc: ChildProcess;

async function startServer() {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  serverProc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const dl = Date.now() + 10_000;
  while (Date.now() < dl) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Server nicht bereit');
}
function stopServer() {
  try { serverProc?.kill('SIGKILL'); } catch {}
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function createDevice(browser: Browser): Promise<{ ctx: BrowserContext; page: Page; deviceId: string }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript((wsBase: string) => {
    const Orig = (window as any).WebSocket;
    (window as any).WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);
  const page = await ctx.newPage();
  await page.route('**/turn-credentials', r => r.fulfill({ status: 404, body: '' }));
  await page.route('**/push/sync-wakeup', r => r.fulfill({ status: 200, body: '{"ok":true}' }));
  await page.route('**/identity/list', r =>
    r.fulfill({ contentType: 'application/json', body: '{"linked_identities":[]}' }),
  );
  await page.route('**/e2e-blank-t577n', r =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto(`${APP_URL}/e2e-blank-t577n`);
  const deviceId = await page.evaluate(async (eudiHash: string) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity('Dev577n');
    localStorage.setItem('aregoland_eudi_hash', eudiHash);
    localStorage.setItem('aregoland_diag_sync_enabled', 'true');
    return id.deviceId as string;
  }, SHARED_EUDI);
  return { ctx, page, deviceId };
}

async function startSync(page: Page, peerIds: string[]): Promise<void> {
  await page.evaluate(async (peers: string[]) => {
    localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(peers));
    const { startDeviceSync, getDeviceSync } = await import('/src/app/lib/device-sync.ts');
    await startDeviceSync();
    const dsm = getDeviceSync();
    (window as any).__dsm = dsm;
    (window as any).__syncEvents = [];
    dsm.onEvent((ev: any) => { (window as any).__syncEvents.push(ev); });
  }, peerIds);
}

/** Wartet bis mindestens ein Peer direkt ODER über Notweg erreichbar ist. */
async function waitReachable(page: Page, ms = 25_000): Promise<{ direct: boolean; relay: boolean }> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await page.evaluate(() => ({
      direct: (window as any).__dsm?.mesh?.connectedPeerCount() > 0,
      relay: (window as any).__dsm?.mesh?.reachablePeerCount() > 0,
    }));
    if (r.direct || r.relay) return r;
    await sleep(300);
  }
  return { direct: false, relay: false };
}

async function waitEvent(page: Page, type: string, ms = 15_000): Promise<any> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ev = await page.evaluate((t: string) =>
      ((window as any).__syncEvents ?? []).find((e: any) => e.type === t) ?? null, type);
    if (ev) return ev;
    await sleep(200);
  }
  return null;
}

async function run() {
  console.log('=== 577n Targeted — Tests 5/6/7 ===\n');
  await startServer();
  const browser = await chromium.launch({ headless: true });
  const errors: string[] = [];

  try {
    const devA = await createDevice(browser);
    const devB = await createDevice(browser);
    console.log('A:', devA.deviceId, '  B:', devB.deviceId);

    await startSync(devA.page, [devB.deviceId]);
    await startSync(devB.page, [devA.deviceId]);

    const init = await waitReachable(devA.page, 10_000);
    console.log('Initiale Verbindung A↔B — direkt:', init.direct, ' relay:', init.relay);
    if (!init.direct && !init.relay) {
      console.log('ABBRUCH: Keine Verbindung herstellbar.');
      errors.push('Initiale Verbindung fehlgeschlagen');
      return;
    }

    // ── Test 5: Offline-Outbox ────────────────────────────────────────────────
    console.log('\n--- Test 5: Offline-Outbox ---');

    // B stoppen
    await devB.page.evaluate(async () => {
      const { stopDeviceSync } = await import('/src/app/lib/device-sync.ts');
      stopDeviceSync();
    });
    await sleep(1500); // Warten bis A peer_left verarbeitet

    // A sendet Kalender-Termin (geht in die Outbox weil B offline)
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await getDeviceSync().broadcast({
        type: 'calendar_event_add',
        event: {
          id: 'cal-offline-577n',
          title: 'Offline-Termin 577n',
          start: '2026-07-10T09:00:00Z',
          end: '2026-07-10T10:00:00Z',
          allDay: false,
          updatedAt: new Date().toISOString(),
        } as any,
        ts: new Date().toISOString(),
      });
    });

    const outboxCount = await devA.page.evaluate(() =>
      (JSON.parse(localStorage.getItem('aregoland_device_sync_outbox') ?? '[]') as any[]).length,
    );
    console.log('A Outbox-Einträge (B offline):', outboxCount);

    // B wieder online
    await devB.page.evaluate(async (peers: string[]) => {
      localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(peers));
      const { startDeviceSync, getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await startDeviceSync();
      const dsm = getDeviceSync();
      (window as any).__dsm = dsm;
      (window as any).__syncEvents = [];
      dsm.onEvent((ev: any) => { (window as any).__syncEvents.push(ev); });
    }, [devA.deviceId]);

    // Warten bis erreichbar (direkt ODER Notweg — bis 25 Sekunden)
    console.log('Warte auf B-Wiederkehr (max 25s — Notweg-Fallback nach 20s erwartet)...');
    const reconnected = await waitReachable(devB.page, 25_000);
    console.log('B nach Wiederkehr — direkt:', reconnected.direct, ' relay:', reconnected.relay);

    // Wartet auf Outbox-Drain auf B
    const evCal = await waitEvent(devB.page, 'calendar_event_add', 12_000);
    if (evCal?.event?.title === 'Offline-Termin 577n') {
      console.log('  ✓ Offline-Outbox: Kalender-Termin nach Wiederkehr auf B angekommen.');
    } else {
      console.log('  ✗ Offline-Outbox: Kalender-Termin NICHT angekommen!');
      errors.push('Test 5: calendar_event_add aus der Outbox kam nicht nach B-Wiederkehr an');

      // Diagnose-Details
      const aOutbox2 = await devA.page.evaluate(() =>
        (JSON.parse(localStorage.getItem('aregoland_device_sync_outbox') ?? '[]') as any[]).length,
      );
      const diagA = await devA.page.evaluate(() => {
        const e = JSON.parse(localStorage.getItem('aregoland_diag_sync') ?? '[]') as any[];
        return e.slice(-5).map((x: any) => x.ev + (x.detail ? ' ' + x.detail : ''));
      });
      const diagB = await devB.page.evaluate(() => {
        const e = JSON.parse(localStorage.getItem('aregoland_diag_sync') ?? '[]') as any[];
        return e.slice(-5).map((x: any) => x.ev + (x.detail ? ' ' + x.detail : ''));
      });
      console.log('  A Outbox noch:', aOutbox2, '| A Diag:', diagA);
      console.log('  B Diag:', diagB);
    }

    // ── Test 6: Snapshot-Backfill (neues Gerät C) ─────────────────────────────
    console.log('\n--- Test 6: Snapshot-Backfill ---');
    const devC = await createDevice(browser);
    console.log('C:', devC.deviceId);

    // A über C informieren UND await-en bis setPeers abgeschlossen ist.
    // Wichtig: dsm.knownDevices (privates Set) mit C ergänzen UND setPeers
    // mit der aktualisierten Liste aufrufen — nicht dsm.knownDevices lesen,
    // das enthält C noch nicht (private Field, nur per rememberDevice gepflegt).
    await devA.page.evaluate(async (cId: string) => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const dsm = getDeviceSync() as any;
      // rememberDevice ist private, aber runtime-zugänglich über as any.
      // Es fügt cId zum Set hinzu, speichert in localStorage und ruft syncMeshPeers().
      // Wir brauchen dennoch await auf setPeers wegen der async pairRoom-Berechnung.
      dsm.knownDevices.add(cId);
      await dsm.mesh?.setPeers([...dsm.knownDevices]);
    }, devC.deviceId);

    // A: request_snapshot Handler registrieren
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      (window as any).__snapHandled = false;
      ds.onEvent(async (ev: any) => {
        if (ev.type === 'request_snapshot' && !(window as any).__snapHandled) {
          (window as any).__snapHandled = true;
          await ds.broadcast({
            type: 'snapshot',
            contacts: [
              { deviceId: 'SNAP-C-01', displayName: 'Snap-Anna', publicKeyJwk: {} as JsonWebKey, addedAt: new Date().toISOString() },
            ],
            blocked: [],
            ts: new Date().toISOString(),
          });
        }
      });
    });

    await startSync(devC.page, [devA.deviceId, devB.deviceId]);

    const cReach = await waitReachable(devC.page, 12_000);
    console.log('C erreichbar — direkt:', cReach.direct, ' relay:', cReach.relay);

    const evSnap = await waitEvent(devC.page, 'snapshot', 10_000);
    if (evSnap?.contacts?.length > 0) {
      console.log('  ✓ Snapshot-Backfill: C hat', evSnap.contacts.length, 'Kontakt(e) erhalten.');
    } else {
      console.log('  ✗ Snapshot-Backfill: C hat keinen Snapshot!');
      errors.push('Test 6: Snapshot-Backfill fehlgeschlagen');
    }

    // ── Test 7: Chunking (100KB Avatar) ──────────────────────────────────────
    console.log('\n--- Test 7: Chunking (100KB Avatar) ---');

    // Teste auf A↔B (Verbindung aus Test 5) — warte auf erneute Erreichbarkeit
    const bReach2 = await waitReachable(devB.page, 5_000);
    console.log('B erreichbar vor Chunk-Test — direkt:', bReach2.direct, ' relay:', bReach2.relay);

    await devB.page.evaluate(() => { (window as any).__syncEvents = []; });

    const bigAvatar = 'Z'.repeat(100_000);
    await devA.page.evaluate(async (avatar: string) => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await getDeviceSync().broadcast({
        type: 'own_profile_upsert',
        profile: {
          firstName: 'Chunk', lastName: 'Test', nickname: '', status: '',
          socialLinks: [], addresses: [], contactEntries: [],
          avatarBase64: avatar, displayName: 'Chunk Test',
        },
        updatedAt: new Date().toISOString(),
        ts: new Date().toISOString(),
      });
    }, bigAvatar);
    console.log('100KB-Profil von A gesendet.');

    const evProfile = await waitEvent(devB.page, 'own_profile_upsert', 15_000);
    if (evProfile?.profile?.avatarBase64?.length === bigAvatar.length) {
      console.log('  ✓ Chunking: 100KB Profil vollständig auf B angekommen.');
    } else {
      const got = evProfile?.profile?.avatarBase64?.length ?? 'NICHTS';
      console.log('  ✗ Chunking: Profil fehlerhaft — Avatar-Länge:', got, '(erwartet:', bigAvatar.length, ')');
      errors.push('Test 7: Chunking — 100KB Avatar unvollständig oder nicht angekommen');
    }

  } finally {
    await browser.close();
    stopServer();
  }

  console.log('\n=== Ergebnis ===');
  if (errors.length === 0) {
    console.log('ALLE TESTS BESTANDEN ✓');
  } else {
    for (const e of errors) console.log('  ✗ ' + e);
    process.exit(1);
  }
}

run().catch(err => { console.error(err); stopServer(); process.exit(1); });
