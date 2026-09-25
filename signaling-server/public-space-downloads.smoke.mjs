// Smoke-Test: Dateien auf der öffentlichen Seite eines Hauses (Card 6.94).
//
// Der Download-Bereich lebt P2P — die öffentliche Seite kann ihn nicht lesen.
// Der GRÜNDER pusht darum den Ausschnitt, den er selbst freigegeben hat
// (`POST /spaces/:id/downloads-broadcast`), und `GET /public-space/<slug>`
// liefert ihn aus. Das ist die einzige Stelle, an der etwas aus dem
// Download-Bereich das Haus verlässt — sie wird hier abgesichert:
//
//   1. Ohne Unterschrift geht nichts (401), und ein FREMDER wird abgewiesen
//      (403 not_founder) — „Gründer entscheidet was auf öffentliche Seite für
//      alle offen und was nicht" (Aras) ist hier keine Oberflächen-Regel mehr,
//      sondern die Bedingung, ohne die nichts in die Tabelle kommt.
//   2. Ein zurückdatierter/vorausdatierter Push fällt weg (401 timestamp_skew).
//   3. Der echte Push des Gründers landet und kommt unter dem Kürzel heraus —
//      mit Prüfsumme und Siegel, damit ein Herunterladender nachrechnen kann.
//   4. VOLL-ERSATZ: was der Gründer nicht mehr schickt, ist von der Seite
//      genommen. Ein Nachzieh-Verfahren liesse eine zurückgenommene Datei
//      stehen — das ist die Sorte Fehler, die niemand sieht.
//   5. Müll fällt raus statt durchzurutschen: ohne 64-Hex-Prüfsumme, ohne Titel
//      oder ohne Datei-Namen wird die Zeile verworfen. Eine unbrauchbare
//      Prüfsumme wäre schlimmer als keine — sie ist das, woran draußen geprüft
//      wird.
//   6. Nur `https` als Adresse. Ein `http`- oder `javascript:`-Link auf einer
//      Seite im offenen Web ist nichts, was wir weiterreichen.
//   7. Verschwindet das Haus aus dem Verzeichnis, ist auch die Datei-Liste weg
//      (404 statt einer verwaisten Auslieferung).
//
// Lauf: `node signaling-server/public-space-downloads.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('public-space-downloads-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
// 1525 Schritt C: Die Kennung bindet an ihren Gruender — den gibt es erst in
// `run()`. Darum `let` und die Zuweisung dort; alle Nutzungen liegen ohnehin
// in Funktionen, die erst danach laufen.
let SPACE_ID;
const SLUG = 'smoke-haus-694';

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}

const JSON_H = { 'Content-Type': 'application/json' };
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId: await deriveDeviceId(publicKeyJwk) };
}

async function registerSpace(who, spaceId = SPACE_ID) {
  const timestamp = Date.now();
  const canonical = `register-space|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name: 'Download-Testhaus', beschreibung: 'Test', sprache: 'de',
      tags: ['test'], mitgliederzahl: 1, gruender_id: who.deviceId, fsk: 18,
      timestamp, signature, gruender_public_key_jwk: who.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/** Push wie der Client (`broadcastPublicDownloads`). `skew` verschiebt die Zeit. */
async function pushDownloads(who, downloads, { skew = 0, unsigned = false } = {}) {
  const downloadsJson = JSON.stringify(downloads);
  const timestamp = Date.now() + skew;
  const canonical = `downloads-broadcast|${SPACE_ID}|${who.deviceId}|${timestamp}|${downloadsJson}`;
  const body = {
    downloads_json: downloadsJson,
    sender_id: who.deviceId,
    timestamp,
    public_key_jwk: who.publicKeyJwk,
  };
  if (!unsigned) body.signature = await signCanonical(who.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE_ID)}/downloads-broadcast`, {
    method: 'POST', headers: JSON_H, body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function publicSpace(slug = SLUG) {
  const res = await fetch(`${BASE}/public-space/${encodeURIComponent(slug)}`);
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

const eintrag = (over = {}) => ({
  entry_id: 'scdl-00000000-0000-4000-8000-000000000001',
  title: 'Aregoland für Windows',
  description: 'Das Programm zum Installieren.',
  version: '1.4.2',
  file_name: 'aregoland-setup.exe',
  size_bytes: 48312704,
  content_hash: HASH_A,
  public_url: 'https://speicher.example.org/eimer/space-downloads/x/scdl-1',
  seal_json: JSON.stringify({ v: 1, founder_id: 'AC-XX', content_hash: HASH_A }),
  ...over,
});

let child = null;
let childExit = null;
const childOutput = [];

async function startServer(adminToken, accountFsk) {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ADMIN_TOKEN: adminToken,
      // Ein Haus veröffentlichen setzt eine Alters-Stufe voraus (6.15) — ohne
      // sie lehnt schon der Verzeichnis-Eintrag ab.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(accountFsk) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch { /* noch nicht oben */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function stopServer() {
  if (!child || childExit) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && !childExit) await new Promise((r) => setTimeout(r, 50));
  if (!childExit) child.kill('SIGKILL');
}

async function run() {
  const ADMIN = 'smoke-admin-token-694';
  const founder = await generateIdentity();
  const stranger = await generateIdentity();
  SPACE_ID = gebundeneHausKennung(founder.deviceId, 'smoke-6-94');
  await startServer(ADMIN, { [founder.deviceId]: 18, [stranger.deviceId]: 18 });
  const { openDb } = await import('./db.js');
  const sideDb = openDb(TEST_DB);

  // Erst der WS-Login schreibt die hand-geprüfte Konto-Stufe (`applyManualAccountFsk`);
  // ohne sie lehnt schon der Verzeichnis-Eintrag ab (`space:publish` ab 16).
  const sockets = [];
  async function bringOnline(who) {
    const ws = await online(TEST_PORT, { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey });
    // Ein WS ohne Fehler-Horcher hinterlässt beim Abräumen eine Waise.
    ws.on('error', () => {});
    sockets.push(ws);
    return ws;
  }

  try {
    await bringOnline(founder);
    await bringOnline(stranger);
    // Haus ins Verzeichnis + Adresse freischalten (Weg aus 6.66/6.67).
    await check('Vorbereitung: Haus im Verzeichnis, Adresse aktiv', async () => {
      const reg = await registerSpace(founder);
      assertEq(reg.status, 200, `register status (${JSON.stringify(reg.json)})`);
      // Die Adresse wird sonst von Hand freigeschaltet (6.66/6.67) — der Antrag
      // läuft über Forgejo, das hier nicht erreichbar ist. Der Zustand
      // „Adresse aktiv" ist für diesen Test nur die Bühne, nicht der Gegenstand:
      // darum die Zeile direkt setzen, wie es `retention-deadlines.smoke.mjs`
      // für dieselbe Tabelle tut. Der Server liest sie live (better-sqlite3 auf
      // derselben Datei, WAL).
      const nowIso = new Date().toISOString();
      sideDb.run(
        `INSERT OR REPLACE INTO public_space_urls
           (slug, space_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
         VALUES (?, ?, ?, ?, 'Test Verein', 'Teststr. 1, 12345 Testort, DE', 'test@example.org')`,
        [SLUG, SPACE_ID, nowIso, founder.deviceId],
      );
      const { status } = await publicSpace();
      assertEq(status, 200, 'public-space status');
    });

    // Ohne die Vorbereitung ist der Rest sinnlos — dann früh und klar abbrechen.
    if (checksFail > 0) throw new Error('Vorbereitung fehlgeschlagen — die folgenden Prüfungen wären wertlos');

    await check('Ohne Unterschrift: 401', async () => {
      const { status, json } = await pushDownloads(founder, [eintrag()], { unsigned: true });
      assertEq(status, 401, 'status');
      assertEq(json.error, 'signature_required', 'error');
    });

    await check('Ein Fremder darf nichts öffentlich stellen: 403 not_founder', async () => {
      const { status, json } = await pushDownloads(stranger, [eintrag()]);
      assertEq(status, 403, 'status');
      assertEq(json.error, 'not_founder', 'error');
      const { json: page } = await publicSpace();
      assertEq((page.downloads ?? []).length, 0, 'nichts durchgekommen');
    });

    await check('Vorausdatierter Push: 401 timestamp_skew', async () => {
      const { status, json } = await pushDownloads(founder, [eintrag()], { skew: 10 * 60 * 1000 });
      assertEq(status, 401, 'status');
      assertEq(json.error, 'timestamp_skew', 'error');
    });

    await check('Der Gründer stellt frei — mit Prüfsumme und Siegel', async () => {
      const { status } = await pushDownloads(founder, [eintrag()]);
      assertEq(status, 200, 'status');
      const { json } = await publicSpace();
      const list = json.downloads ?? [];
      assertEq(list.length, 1, 'Anzahl');
      assertEq(list[0].entry_id, 'scdl-00000000-0000-4000-8000-000000000001', 'entry_id');
      assertEq(list[0].content_hash, HASH_A, 'Prüfsumme');
      assertEq(list[0].version, '1.4.2', 'Fassung');
      assertEq(list[0].size_bytes, 48312704, 'Größe');
      assertTrue(typeof list[0].seal_json === 'string' && list[0].seal_json.includes('founder_id'), 'Siegel dabei');
      assertTrue(String(list[0].public_url).startsWith('https://'), 'Adresse dabei');
    });

    await check('Voll-Ersatz: zurückgenommen heißt weg von der Seite', async () => {
      const { status } = await pushDownloads(founder, [eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000002', title: 'Zweite', content_hash: HASH_B })]);
      assertEq(status, 200, 'status');
      const { json } = await publicSpace();
      const ids = (json.downloads ?? []).map((d) => d.entry_id);
      assertEq(JSON.stringify(ids), JSON.stringify(['scdl-00000000-0000-4000-8000-000000000002']), 'nur der neue Eintrag');
      const { status: leerStatus } = await pushDownloads(founder, []);
      assertEq(leerStatus, 200, 'leerer Push');
      const { json: leer } = await publicSpace();
      assertEq((leer.downloads ?? []).length, 0, 'Liste leer');
    });

    await check('Müll fällt raus statt durchzurutschen', async () => {
      const { status } = await pushDownloads(founder, [
        eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000003', content_hash: 'zu-kurz' }),
        eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000004', title: '' }),
        eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000005', file_name: '' }),
        eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000006' }),
      ]);
      assertEq(status, 200, 'status');
      const { json } = await publicSpace();
      const ids = (json.downloads ?? []).map((d) => d.entry_id);
      assertEq(JSON.stringify(ids), JSON.stringify(['scdl-00000000-0000-4000-8000-000000000006']), 'nur die heile Zeile');
    });

    await check('Nur https als Adresse — sonst gar keine', async () => {
      const { status } = await pushDownloads(founder, [
        eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000007', public_url: 'http://speicher.example.org/x' }),
        eintrag({ entry_id: 'scdl-00000000-0000-4000-8000-000000000008', public_url: 'javascript:alert(1)' }),
      ]);
      assertEq(status, 200, 'status');
      const { json } = await publicSpace();
      const byId = Object.fromEntries((json.downloads ?? []).map((d) => [d.entry_id, d]));
      assertEq(byId['scdl-00000000-0000-4000-8000-000000000007']?.public_url ?? null, null, 'http verworfen');
      assertEq(byId['scdl-00000000-0000-4000-8000-000000000008']?.public_url ?? null, null, 'javascript verworfen');
      assertTrue(byId['scdl-00000000-0000-4000-8000-000000000007'] != null, 'der Eintrag selbst bleibt (nur ohne Adresse)');
    });

    await check('Haus weg aus dem Verzeichnis → 404 statt verwaister Liste', async () => {
      await pushDownloads(founder, [eintrag()]);
      const timestamp = Date.now();
      const canonical = `delete-space|${SPACE_ID}|${founder.deviceId}|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const del = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE_ID)}`, {
        method: 'DELETE', headers: JSON_H,
        body: JSON.stringify({
          gruender_id: founder.deviceId, timestamp, signature,
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertTrue(del.ok, `delete status ${del.status}`);
      const { status } = await publicSpace();
      assertEq(status, 404, 'public-space status');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    checksFail++;
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch { /* schon zu */ } }
    try { sideDb.close?.(); } catch { /* schon zu */ }
    await stopServer();
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
