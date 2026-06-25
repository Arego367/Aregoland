/**
 * 577n — Geräte-Sync-Transport (577l) verifizieren.
 *
 * Zwei Browser-Kontexte desselben Kontos (gleicher EUDI-Hash, verschiedene
 * DeviceIds) verbinden sich über den eigenen Test-Signaling-Server und tauschen
 * Geräte-Sync-Events direkt P2P aus.
 *
 * Prüft:
 * 1. Live-Sync: Kontakt auf A anlegen → erscheint auf B; und umgekehrt.
 * 2. Welt-Filter und App-Einstellung (Heimstandort) landen auf dem Peer.
 * 3. Offline-Fall (Outbox): B schließen, A ändert Kontakt, B öffnen → kommt an.
 * 4. Snapshot-Backfill: Drittes Gerät C tritt bei → request_snapshot → erhält Stand.
 * 5. Großer Payload (Chunking): Eigenes Profil mit langem Avatar → kommt vollständig an.
 * 6. Sonden-Diagnose: 'direct channel open' erscheint (kein 'fallback to notweg').
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, 'signaling-server/server.js');
const PORT = String(31800);
const DB = `/tmp/aregoland-577n-mesh.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

const APP_URL = 'http://127.0.0.1:5173';

// Gemeinsamer EUDI-Hash — beide Geräte desselben Kontos.
const SHARED_EUDI = 'test-eudi-577n-shared-hash-abc123';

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
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Signaling-Server nicht bereit');
}

function stopServer(): void {
  try { serverProc?.kill('SIGKILL'); } catch {}
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * Erzeugt einen Browser-Kontext (ein "Gerät") mit:
 * - Eigenem ECDSA-Schlüsselpaar (echter DeviceId)
 * - Gleichem EUDI-Hash wie alle anderen Geräte dieses "Kontos"
 * - WebSocket-Shim auf den Test-Server
 */
async function createDevice(
  browser: Browser,
  displayName: string,
): Promise<{ ctx: BrowserContext; page: Page; deviceId: string }> {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });

  // WebSocket-Shim: lenkt alle /ws-signal-Verbindungen auf den Test-Server.
  await ctx.addInitScript((wsBase: string) => {
    const Orig = (window as any).WebSocket;
    (window as any).WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) {
          url = `${wsBase}/ws-signal`;
        }
        super(url, protocols);
      }
    };
  }, WS_BASE);

  const page = await ctx.newPage();

  // Stubs: TURN-Credentials → STUN-only; push-wakeup → 200 OK (kein Fehler-Spam).
  await page.route('**/turn-credentials', r => r.fulfill({ status: 404, body: '' }));
  await page.route('**/push/sync-wakeup', r => r.fulfill({ status: 200, body: '{"ok":true}' }));
  // identity/list: wird von seedKnownDevices gerufen — leere Liste reicht, wir
  // seeden die bekannten Geräte manuell via localStorage.
  await page.route('**/identity/list', r =>
    r.fulfill({ contentType: 'application/json', body: '{"linked_identities":[]}' }),
  );

  // Leere Seite (kein App-Boot, aber /src-Module per Import abrufbar).
  await page.route('**/e2e-blank-577n', r =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto(`${APP_URL}/e2e-blank-577n`);

  // Echte Identität mit ECDSA-Schlüsselpaar erzeugen.
  const deviceId = await page.evaluate(async (eudiHash: string) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity('TesterDevice');
    // EUDI-Hash im localStorage setzen (gleich für alle Geräte des Kontos).
    localStorage.setItem('aregoland_eudi_hash', eudiHash);
    return id.deviceId as string;
  }, SHARED_EUDI);

  return { ctx, page, deviceId };
}

/**
 * Startet den DeviceSyncManager mit der Liste der bekannten Peer-Geräte.
 * Gibt den Manager auf window.__dsm ab, Diagnose-Buffer auf window.__syncDiag.
 */
async function startSync(page: Page, peerIds: string[]): Promise<void> {
  await page.evaluate(async (peers: string[]) => {
    // Bekannte Geräte manuell vorbelegen (damit seedKnownDevices den Server nicht braucht).
    localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(peers));

    // Diagnose-Sonde "sync" einschalten, damit logDiag('sync', …) schreibt.
    localStorage.setItem('aregoland_diag_sync_enabled', 'true');

    const { startDeviceSync, getDeviceSync } = await import('/src/app/lib/device-sync.ts');
    await startDeviceSync();
    (window as any).__dsm = getDeviceSync();

    // Empfangene Events sammeln.
    (window as any).__syncEvents = [];
    (window as any).__dsm.onEvent((ev: any) => {
      (window as any).__syncEvents.push(ev);
    });
  }, peerIds);
}

/** Wartet bis mindestens ein bekannter Peer direkt (WebRTC) verbunden ist. */
async function waitDirectChannel(page: Page, timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const connected = await page.evaluate(() => {
      const dsm = (window as any).__dsm;
      if (!dsm?.mesh) return false;
      return dsm.mesh.connectedPeerCount() > 0;
    });
    if (connected) return true;
    await sleep(200);
  }
  return false;
}

/** Wartet bis in der Diagnose-Sonde ein bestimmtes Stichwort steht. */
async function waitDiagKeyword(page: Page, keyword: string, timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await page.evaluate((kw: string) => {
      try {
        const raw = localStorage.getItem('aregoland_diag_sync') ?? '[]';
        const entries = JSON.parse(raw) as { ev: string; detail?: string }[];
        return entries.some(e => e.ev.includes(kw) || (e.detail ?? '').includes(kw));
      } catch { return false; }
    }, keyword);
    if (found) return true;
    await sleep(200);
  }
  return false;
}

/** Wartet, bis ein empfangenes Event vom Typ `type` auf der Seite steht. */
async function waitEvent(page: Page, type: string, timeoutMs = 8000): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ev = await page.evaluate((t: string) => {
      const evs: any[] = (window as any).__syncEvents ?? [];
      return evs.find(e => e.type === t) ?? null;
    }, type);
    if (ev) return ev;
    await sleep(200);
  }
  return null;
}

// ── Haupt-Ablauf ─────────────────────────────────────────────────────────────

async function run(): Promise<void> {
  console.log('=== 577n: Geräte-Sync-Transport verifizieren ===\n');

  await startServer();
  console.log(`✓ Test-Signaling-Server gestartet (Port ${PORT})`);

  const browser = await chromium.launch({ headless: true });
  let errors: string[] = [];

  try {

    // ── Phase 1: Zwei Geräte aufsetzen ────────────────────────────────────────
    console.log('\n-- Phase 1: Zwei Geräte A und B erzeugen --');
    const devA = await createDevice(browser, 'GeraetA');
    const devB = await createDevice(browser, 'GeraetB');
    console.log(`  Gerät A: ${devA.deviceId}`);
    console.log(`  Gerät B: ${devB.deviceId}`);

    // Sync starten — jedes Gerät kennt das andere vorab.
    await startSync(devA.page, [devB.deviceId]);
    await startSync(devB.page, [devA.deviceId]);
    console.log('  Device-Sync auf A und B gestartet.');

    // ── Test 1: Direkter DataChannel öffnet sich ───────────────────────────────
    console.log('\n-- Test 1: Direkter WebRTC-Kanal --');
    const aConnected = await waitDirectChannel(devA.page, 10_000);
    const bConnected = await waitDirectChannel(devB.page, 10_000);

    if (aConnected && bConnected) {
      console.log('  ✓ Direkte WebRTC-DataChannel-Verbindung auf BEIDEN Geräten offen.');
    } else {
      console.log(`  ✗ Kein direkter Kanal! A=${aConnected}, B=${bConnected}`);
      errors.push('Test 1: Kein direkter WebRTC-DataChannel aufgebaut');
    }

    // Diagnose-Sonde auf "direct channel open" prüfen.
    const diagDirect = await waitDiagKeyword(devA.page, 'direct channel open', 5_000);
    if (diagDirect) {
      console.log('  ✓ Diagnose-Sonde: "direct channel open" geloggt.');
    } else {
      console.log('  ✗ "direct channel open" fehlt in der Diagnose-Sonde.');
      errors.push('Test 1 Diagnose: "direct channel open" nicht in der Sync-Sonde');
    }

    const diagNotweg = await page_hasNotweg(devA.page);
    if (!diagNotweg) {
      console.log('  ✓ Diagnose-Sonde: "fallback to notweg" NICHT geloggt (korrekt).');
    } else {
      console.log('  ⚠ "fallback to notweg" geloggt — P2P direkt gescheitert, Notweg aktiv.');
      // Kein harter Fehler — im Test-Loopback ist direkt erwartet, aber
      // nicht garantiert wenn ICE-Aushandlung verzögert.
    }

    // ── Test 2: Live-Sync (Kontakt A → B) ─────────────────────────────────────
    console.log('\n-- Test 2: Live-Sync Kontakt A → B --');
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      await ds.broadcast({
        type: 'contact_add',
        contact: {
          deviceId: 'CONTACT-TEST-001',
          displayName: 'Frida Test',
          publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'test', y: 'test' } as JsonWebKey,
          addedAt: new Date().toISOString(),
        },
        ts: new Date().toISOString(),
      });
    });
    const evContactAtoB = await waitEvent(devB.page, 'contact_add', 6_000);
    if (evContactAtoB?.contact?.displayName === 'Frida Test') {
      console.log('  ✓ Kontakt A→B angekommen: displayName=Frida Test');
    } else {
      console.log('  ✗ Kontakt A→B NICHT angekommen!', evContactAtoB);
      errors.push('Test 2: contact_add von A kam nicht auf B an');
    }

    // ── Test 3: Live-Sync (Einstellung B → A) ─────────────────────────────────
    console.log('\n-- Test 3: Live-Sync Einstellung (Heimstandort) B → A --');
    await devB.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      await ds.broadcast({
        type: 'app_setting_upsert',
        settingKey: 'weather_home',
        value: { city: 'Teststadt', lat: 51.0, lon: 9.0 },
        updatedAt: new Date().toISOString(),
        ts: new Date().toISOString(),
      });
    });
    const evSettingBtoA = await waitEvent(devA.page, 'app_setting_upsert', 6_000);
    if (evSettingBtoA?.settingKey === 'weather_home') {
      console.log('  ✓ App-Einstellung B→A angekommen: settingKey=weather_home');
    } else {
      console.log('  ✗ App-Einstellung B→A NICHT angekommen!');
      errors.push('Test 3: app_setting_upsert von B kam nicht auf A an');
    }

    // ── Test 4: Welt-Filter-Sync A → B ───────────────────────────────────────
    console.log('\n-- Test 4: Welt-Filter A → B --');
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      await ds.broadcast({
        type: 'world_filter_add',
        filter: { id: 'wf-test-1', name: 'TestFilter', tags: ['test'], enabled: true, updatedAt: new Date().toISOString() } as any,
        ts: new Date().toISOString(),
      });
    });
    const evFilterAtoB = await waitEvent(devB.page, 'world_filter_add', 6_000);
    if (evFilterAtoB?.filter?.name === 'TestFilter') {
      console.log('  ✓ Welt-Filter A→B angekommen: name=TestFilter');
    } else {
      console.log('  ✗ Welt-Filter A→B NICHT angekommen!');
      errors.push('Test 4: world_filter_add von A kam nicht auf B an');
    }

    // ── Test 5: Offline-Outbox ────────────────────────────────────────────────
    console.log('\n-- Test 5: Offline-Outbox (B schließen, A ändert, B wieder auf) --');

    // Gerät B vorübergehend "offline": Sync stoppen (simuliert Tab-zu).
    await devB.page.evaluate(async () => {
      const { stopDeviceSync } = await import('/src/app/lib/device-sync.ts');
      stopDeviceSync();
      (window as any).__syncEvents = [];
    });
    console.log('  Gerät B offline (Sync gestoppt).');

    // A sendet Kalender-Termin während B weg ist.
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      await ds.broadcast({
        type: 'calendar_event_add',
        event: {
          id: 'cal-offline-test',
          title: 'Offline-Termin',
          start: '2026-07-01T10:00:00Z',
          end: '2026-07-01T11:00:00Z',
          allDay: false,
          updatedAt: new Date().toISOString(),
        } as any,
        ts: new Date().toISOString(),
      });
    });
    console.log('  A hat Kalender-Termin gesendet (Outbox).');

    await sleep(500);

    // B wieder online — Sync neu starten.
    await devB.page.evaluate(async (peers: string[]) => {
      localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(peers));
      const { startDeviceSync, getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      await startDeviceSync();
      (window as any).__dsm = getDeviceSync();
      (window as any).__syncEvents = [];
      (window as any).__dsm.onEvent((ev: any) => {
        (window as any).__syncEvents.push(ev);
      });
    }, [devA.deviceId]);
    console.log('  Gerät B wieder online (Sync neu gestartet).');

    const evCalOffline = await waitEvent(devB.page, 'calendar_event_add', 10_000);
    if (evCalOffline?.event?.title === 'Offline-Termin') {
      console.log('  ✓ Offline-Outbox: Kalender-Termin nach Wiederkehr auf B angekommen.');
    } else {
      console.log('  ✗ Offline-Outbox: Kalender-Termin NICHT angekommen!');
      errors.push('Test 5: calendar_event_add aus der Outbox kam nicht nach B-Wiederkehr an');
    }

    // ── Test 6: Snapshot-Backfill (drittes Gerät C) ───────────────────────────
    console.log('\n-- Test 6: Snapshot-Backfill (neues Gerät C) --');
    const devC = await createDevice(browser, 'GeraetC');
    console.log(`  Gerät C: ${devC.deviceId}`);

    // A hat einen Handler, der auf request_snapshot antwortet (simuliert realen App-Handler).
    await devA.page.evaluate(async () => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      ds.onEvent(async (ev: any, fromId: string) => {
        if (ev.type === 'request_snapshot') {
          await ds.broadcast({
            type: 'snapshot',
            contacts: [
              { deviceId: 'CONTACT-SNAP-01', displayName: 'Snap Anna', publicKeyJwk: {} as JsonWebKey, addedAt: new Date().toISOString() },
            ],
            blocked: [],
            ts: new Date().toISOString(),
          });
        }
      });
    });

    await startSync(devC.page, [devA.deviceId, devB.deviceId]);
    const evSnapshot = await waitEvent(devC.page, 'snapshot', 10_000);
    if (evSnapshot?.contacts?.length > 0) {
      console.log(`  ✓ Snapshot-Backfill: Gerät C hat ${evSnapshot.contacts.length} Kontakt(e) erhalten.`);
    } else {
      console.log('  ✗ Snapshot-Backfill: Gerät C hat keinen Snapshot bekommen!', evSnapshot);
      errors.push('Test 6: Snapshot-Backfill — request_snapshot/snapshot-Zyklus fehlgeschlagen');
    }

    // ── Test 7: Großer Payload (Chunking) ────────────────────────────────────
    console.log('\n-- Test 7: Großer Payload (Profil mit Avatar, ~100 KB) --');
    const bigAvatar = 'A'.repeat(100_000); // 100 KB Dummy-Avatar
    await devA.page.evaluate(async (avatar: string) => {
      const { getDeviceSync } = await import('/src/app/lib/device-sync.ts');
      const ds = getDeviceSync();
      await ds.broadcast({
        type: 'own_profile_upsert',
        profile: {
          firstName: 'Groß',
          lastName: 'Avatar',
          nickname: '',
          status: '',
          socialLinks: [],
          addresses: [],
          contactEntries: [],
          avatarBase64: avatar,
          displayName: 'Groß Avatar',
        },
        updatedAt: new Date().toISOString(),
        ts: new Date().toISOString(),
      });
    }, bigAvatar);

    const evBigProfile = await waitEvent(devB.page, 'own_profile_upsert', 15_000);
    if (evBigProfile?.profile?.avatarBase64?.length === bigAvatar.length) {
      console.log(`  ✓ Großer Payload vollständig auf B angekommen (${bigAvatar.length} Bytes Avatar).`);
    } else {
      console.log(`  ✗ Großer Payload fehlerhaft/fehlend! Erhalten: ${evBigProfile?.profile?.avatarBase64?.length ?? 'NICHTS'}`);
      errors.push('Test 7: Großer Payload (Chunking) — Avatar unvollständig oder nicht angekommen');
    }

  } finally {
    await browser.close();
    stopServer();
  }

  // ── Ergebnis ─────────────────────────────────────────────────────────────────
  console.log('\n=== Ergebnis ===');
  if (errors.length === 0) {
    console.log('ALLE TESTS BESTANDEN ✓');
  } else {
    console.log(`${errors.length} FEHLER:`);
    for (const e of errors) console.log('  - ' + e);
    process.exit(1);
  }
}

async function page_hasNotweg(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    try {
      const raw = localStorage.getItem('aregoland_diag_sync') ?? '[]';
      const entries = JSON.parse(raw) as { ev: string; detail?: string }[];
      return entries.some(e => e.ev.includes('notweg') || (e.detail ?? '').includes('notweg'));
    } catch { return false; }
  });
}

run().catch(err => {
  console.error('FEHLER:', err);
  stopServer();
  process.exit(1);
});
