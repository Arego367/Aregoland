/**
 * 577n Debug — schlägt die Failure-Ursachen der Tests 5-7 auf.
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, 'signaling-server/server.js');
const PORT = String(31801);
const DB = `/tmp/aregoland-577n-debug.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;
const APP_URL = 'http://127.0.0.1:5173';
const SHARED_EUDI = 'test-eudi-577n-debug-xyz789';

let serverProc: ChildProcess;

async function startServer(): Promise<void> {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  serverProc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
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
  await page.route('**/e2e-blank-debug', r =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto(`${APP_URL}/e2e-blank-debug`);
  const deviceId = await page.evaluate(async (eudiHash: string) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity('DebugDevice');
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

async function waitDirectChannel(page: Page, ms = 8000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ok = await page.evaluate(() => (window as any).__dsm?.mesh?.connectedPeerCount() > 0);
    if (ok) return true;
    await sleep(200);
  }
  return false;
}

async function waitEvent(page: Page, type: string, ms = 8000): Promise<any> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const ev = await page.evaluate((t: string) => ((window as any).__syncEvents ?? []).find((e: any) => e.type === t) ?? null, type);
    if (ev) return ev;
    await sleep(200);
  }
  return null;
}

async function run() {
  await startServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const devA = await createDevice(browser);
    const devB = await createDevice(browser);
    console.log('A:', devA.deviceId, '  B:', devB.deviceId);

    await startSync(devA.page, [devB.deviceId]);
    await startSync(devB.page, [devA.deviceId]);
    const aOk = await waitDirectChannel(devA.page, 10_000);
    const bOk = await waitDirectChannel(devB.page, 10_000);
    console.log('Direkt verbunden A/B:', aOk, bOk);
    if (!aOk || !bOk) { console.log('Kein direkter Kanal — abbruch.'); return; }

    // ── Debug Test 5: Offline-Outbox ──────────────────────────────────────────
    console.log('\n== DEBUG Test 5: Offline-Outbox ==');

    // B stoppen
    await devB.page.evaluate(async () => {
      const { stopDeviceSync } = await import('/src/app/lib/device-sync.ts');
      stopDeviceSync();
    });
    console.log('B gestoppt.');

    // A sendet Kalender-Termin
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await getDeviceSync().broadcast({
        type: 'calendar_event_add',
        event: { id: 'cal-debug-1', title: 'Debug-Termin', start: '2026-07-01T10:00:00Z', end: '2026-07-01T11:00:00Z', allDay: false, updatedAt: new Date().toISOString() } as any,
        ts: new Date().toISOString(),
      });
    });

    // A's Outbox-Inhalt prüfen
    const outboxA = await devA.page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('aregoland_device_sync_outbox') ?? '[]'); }
      catch { return []; }
    });
    console.log('A Outbox nach Broadcast (B offline):', outboxA.length, 'Einträge');
    if (outboxA.length > 0) {
      console.log('  Erster Eintrag Typ:', outboxA[0].event?.type);
    }

    await sleep(500);

    // B wieder starten
    await devB.page.evaluate(async (peers: string[]) => {
      localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(peers));
      const { startDeviceSync, getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await startDeviceSync();
      const dsm = getDeviceSync();
      (window as any).__dsm = dsm;
      (window as any).__syncEvents = [];
      dsm.onEvent((ev: any) => { (window as any).__syncEvents.push(ev); });
    }, [devA.deviceId]);

    // Warten bis B wieder direkt verbunden ist
    const bReconnected = await waitDirectChannel(devB.page, 12_000);
    console.log('B wieder direkt verbunden:', bReconnected);

    // A's Mesh-Zustand zu B prüfen
    const aMeshState = await devA.page.evaluate(() => {
      const links = (window as any).__dsm?.mesh?.links;
      if (!links) return 'keine mesh-links';
      const result: any[] = [];
      for (const [id, link] of links) {
        result.push({ id: id.slice(0,8), state: link.state, peerPresent: link.peerPresent, hasChannel: !!link.channel });
      }
      return result;
    });
    console.log('A Mesh-Zustand zu B nach Wiederkehr:', JSON.stringify(aMeshState));

    // Outbox nach Wiederkehr
    const outboxA2 = await devA.page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('aregoland_device_sync_outbox') ?? '[]'); }
      catch { return []; }
    });
    console.log('A Outbox nach B-Wiederkehr:', outboxA2.length, 'Einträge');

    // B's empfangene Events prüfen
    await sleep(3000); // Extra-Wartezeit
    const bEvents = await devB.page.evaluate(() => (window as any).__syncEvents ?? []);
    console.log('B empfangene Events nach Wiederkehr:', bEvents.map((e: any) => e.type));

    // Diagnose-Einträge von A auf Outbox-Drain prüfen
    const diagA = await devA.page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('aregoland_diag_sync') ?? '[]'); }
      catch { return []; }
    });
    const drainLogs = diagA.filter((e: any) => e.ev?.includes('outbox'));
    console.log('A Diagnose Outbox-Drain Einträge:', drainLogs.length);
    drainLogs.slice(0,3).forEach((e: any) => console.log(' ', e.ev, e.detail ?? ''));

    // ── Debug Test 6: Snapshot-Backfill ──────────────────────────────────────
    console.log('\n== DEBUG Test 6: Snapshot-Backfill ==');

    // Gerät C erzeugen
    const devC = await createDevice(browser);
    console.log('C:', devC.deviceId);

    // A über C informieren (vorher!)
    await devA.page.evaluate(async (cId: string) => {
      const stored = JSON.parse(localStorage.getItem('aregoland_device_sync_known_devices') ?? '[]');
      stored.push(cId);
      localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(stored));
      // Mesh-Peers aktualisieren
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const dsm = getDeviceSync() as any;
      dsm.syncMeshPeers();
    }, devC.deviceId);
    console.log('A über C informiert, Mesh-Peers aktualisiert.');

    // A: request_snapshot beantworten
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      ds.onEvent(async (ev: any) => {
        if (ev.type === 'request_snapshot') {
          console.log('[A] request_snapshot empfangen — sende Snapshot...');
          await ds.broadcast({
            type: 'snapshot',
            contacts: [
              { deviceId: 'SNAP-CONTACT-01', displayName: 'Snap Anna', publicKeyJwk: {} as JsonWebKey, addedAt: new Date().toISOString() },
            ],
            blocked: [],
            ts: new Date().toISOString(),
          });
        }
      });
    });

    await startSync(devC.page, [devA.deviceId, devB.deviceId]);
    const cConnected = await waitDirectChannel(devC.page, 12_000);
    console.log('C direkt verbunden:', cConnected);

    // C Mesh-Zustand prüfen
    const cMeshState = await devC.page.evaluate(() => {
      const links = (window as any).__dsm?.mesh?.links;
      if (!links) return 'keine mesh-links';
      const result: any[] = [];
      for (const [id, link] of links) {
        result.push({ id: id.slice(0,8), state: link.state, peerPresent: link.peerPresent });
      }
      return result;
    });
    console.log('C Mesh-Zustand:', JSON.stringify(cMeshState));

    await sleep(3000);
    const cEvents = await devC.page.evaluate(() => (window as any).__syncEvents ?? []);
    console.log('C Events nach 3s:', cEvents.map((e: any) => e.type));

    // ── Debug Test 7: Chunking ────────────────────────────────────────────────
    console.log('\n== DEBUG Test 7: Chunking (100KB Avatar) ==');

    // Frische Events auf B löschen
    await devB.page.evaluate(() => { (window as any).__syncEvents = []; });

    // B direkt verbunden?
    const bConnected2 = await waitDirectChannel(devB.page, 5_000);
    console.log('B aktuell direkt verbunden:', bConnected2);

    const bigAvatar = 'A'.repeat(100_000);
    await devA.page.evaluate(async (avatar: string) => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await getDeviceSync().broadcast({
        type: 'own_profile_upsert',
        profile: {
          firstName: 'Groß', lastName: 'Avatar', nickname: '', status: '',
          socialLinks: [], addresses: [], contactEntries: [],
          avatarBase64: avatar, displayName: 'Groß Avatar',
        },
        updatedAt: new Date().toISOString(),
        ts: new Date().toISOString(),
      });
    }, bigAvatar);

    console.log('100KB-Profil von A gesendet.');

    await sleep(5000);
    const bEventsAfterChunk = await devB.page.evaluate(() => (window as any).__syncEvents ?? []);
    console.log('B Events nach 5s:', bEventsAfterChunk.map((e: any) => e.type));
    const profileEv = bEventsAfterChunk.find((e: any) => e.type === 'own_profile_upsert');
    if (profileEv) {
      console.log('B Profil erhalten, Avatar-Länge:', profileEv.profile?.avatarBase64?.length ?? 'FEHLT');
    } else {
      console.log('B Profil NICHT erhalten.');
    }

    // Diagnose-Sonde auf Chunking prüfen
    const diagB = await devB.page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('aregoland_diag_sync') ?? '[]'); }
      catch { return []; }
    });
    console.log('B Diagnose-Einträge:', diagB.slice(0,5).map((e: any) => `${e.ev} ${e.detail ?? ''}`));

  } finally {
    await browser.close();
    stopServer();
  }
}

run().catch(err => { console.error('FEHLER:', err); stopServer(); process.exit(1); });
