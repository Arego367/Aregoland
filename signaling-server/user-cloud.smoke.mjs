// Smoke-Test für Aufgabe 1222b — Nutzer-Wolke (Card 10.x, Phase 1).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft die /user-cloud-folder- und /user-cloud-file-Endpoints inklusive
// ECDSA-Signatur-Auth (Pattern wie /space-node/* aus 1220b):
//
//   1) Top-Ordner anlegen, listen, umbenennen
//   2) Unterordner anlegen — erbt Storage-Provider vom Top-Ordner
//   3) Datei-Upload-URL holen → mock-upload → /commit → Datei in Liste
//   4) /download-url liefert presigned URL
//   5) Datei löschen → Liste leer
//   6) Ordner-Subtree löschen (kaskadierend)
//   7) Auth-Negativ-Pfade: kein Header (401), falsche Signatur (401),
//      Skew (401), Owner-Mismatch (401)
//   8) Content-Type-Check auf jeder Antwort → application/json
//
// Storage-Adapter ist hier der Null-Adapter (S3_BUCKET leer), darum testen
// wir bei upload-url/download-url nur den Auth-Pfad und die Endpoint-Form;
// echte S3-Roundtrips deckt der Live-Smoke gegen dev ab.
//
// Lauf: `node signaling-server/user-cloud.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signIdentityLink, online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-user-cloud-smoke.db';
const TEST_PORT = '33742';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code) => {
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
}

// Selbst-zertifizierende Identität: die Aregoland-ID ist der SHA-256-
// Fingerabdruck des rohen Public-Key-Punkts (erste 6 Bytes, AC-XXXX-XXXXXXXX) —
// Spiegelbild von deriveDeviceIdFromJwk in server.js. Nötig, damit der
// WS-auth-Handshake (287/288) den Schlüssel mit Eigentümer-Nachweis ins
// user_directory schreibt: nur ein Schlüssel, dessen Fingerabdruck die ID
// ergibt, darf den Verzeichnis-/Anker-Eintrag setzen.
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', keyPair.publicKey));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  // 374: Server zertifiziert nur noch die VOLLE 96-Bit-ID (12 Byte, 24 Hex) —
  // Spiegelbild von deriveDeviceIdFromJwk in server.js. Kurze 48-Bit-IDs werden
  // beim WS-Login abgelehnt, damit könnte die Identität nicht online gehen.
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  const id = `AC-${groups.join('-')}`;
  return {
    id,
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

// 374: Der Server hält keinen Schlüssel-Vorrat mehr — er prüft jede signierte
// HTTP-Anfrage gegen den LIVE im WS-Login bewiesenen, nur im Arbeitsspeicher an
// die offene Verbindung gebundenen Identitäts-Schlüssel (onlineIdentityKeys).
// Eine Identität, die signierte Endpoints aufruft, muss daher per `online()`
// online gebracht werden und die WS-Verbindung bis zum Test-Ende offen halten.
// `online()` erwartet die {id,jwk,priv}-Form; unsere lokale Identität nutzt
// {id,publicKeyJwk,privateKey}.
const sockets = [];
async function bringOnline(identity) {
  sockets.push(await online(TEST_PORT, {
    id: identity.id, jwk: identity.publicKeyJwk, priv: identity.privateKey,
  }));
}

async function run() {
  await waitForReady();

  const ownerIdentity = await generateIdentity();
  const strangerIdentity = await generateIdentity();
  // Self-zertifizierende IDs (Fingerabdruck des jeweiligen Schlüssels), damit der
  // WS-auth-Handshake den Pubkey ins user_directory schreiben darf (288).
  const OWNER = ownerIdentity.id;
  const STRANGER = strangerIdentity.id;
  await bringOnline(ownerIdentity);
  await bringOnline(strangerIdentity);

  // ── 1) Top-Ordner anlegen ───────────────────────────────────────────────
  let ts = Date.now();
  let canonical = `cloud-folder-create|${OWNER}|Fotos||${ts}`;
  let sig = await signCanonical(ownerIdentity.privateKey, canonical);
  let res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'Fotos', signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'POST folder');
  assertEq(res.status, 200, 'POST folder status');
  const top = (await res.json()).folder;
  assertTrue(top && top.id.startsWith('cf-'), 'folder.id format');
  assertEq(top.parent_folder_id, null, 'top folder parent null');
  // 451y: kein Aregoland-eigener Default-Speicher mehr — ein frisch angelegter
  // Top-Ordner ohne explizite Wahl bleibt Speicher-los (leeres Feld).
  assertEq(top.storage_provider, '', 'top folder has no default provider (451y)');
  console.log('  ✓ Top-Ordner anlegen');

  // (A6a/524am: GET /user-cloud-folder LIST entfernt — der Client liest jetzt
  // index-first; die LIST-Verifikation entfällt, der POST liefert den Ordner
  // direkt zurück.)

  // ── 1c) Umbenennen via PATCH ────────────────────────────────────────────
  ts = Date.now();
  canonical = `cloud-folder-update|${top.id}|${OWNER}|Bilder||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-folder/${top.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'Bilder', signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'PATCH folder');
  assertEq(res.status, 200, 'PATCH folder status');
  assertEq((await res.json()).folder.name, 'Bilder', 'folder renamed');
  console.log('  ✓ Umbenennen');

  // ── 2) Unterordner ──────────────────────────────────────────────────────
  ts = Date.now();
  canonical = `cloud-folder-create|${OWNER}|2026|${top.id}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, name: '2026', parent_folder_id: top.id,
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'POST subfolder status');
  const sub = (await res.json()).folder;
  assertEq(sub.parent_folder_id, top.id, 'subfolder parent');
  assertEq(sub.storage_provider, '', 'subfolder inherits empty provider (451y)');
  console.log('  ✓ Unterordner anlegen (Provider geerbt — leer)');

  // (A6a/524am: GET /user-cloud-folder LIST pro Eltern-Ordner entfernt.)

  // ── 3) Datei: upload-url + commit ───────────────────────────────────────
  ts = Date.now();
  canonical = `cloud-file-upload-url|${OWNER}|${sub.id}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, folder_id: sub.id, mime_type: 'image/jpeg',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST upload-url');
  // 451y: Ein frisch angelegter Ordner hat KEINEN Default-Provider mehr
  // (Aregoland-Speicher abgeschafft) → upload-url meldet `adapter_unavailable`,
  // weil die Provider-Chain leer ist. Auth-Pfad war erfolgreich. Commit/
  // Download testen wir darunter mit einem manuellen storage_key weiter.
  const uploadResp = await res.json();
  assertEq(res.status, 500, 'upload-url no-provider status (451y)');
  assertEq(uploadResp.error, 'adapter_unavailable', 'upload-url no-provider error (451y)');
  console.log('  ✓ Upload-URL ohne Anbieter → adapter_unavailable (451y)');

  // commit: wir simulieren einen erfolgreichen Upload (Storage-Inhalt egal).
  // 1224b: kanonische Signatur enthält jetzt einen Provider-Slot (leer = Server-Default).
  const fileId = uploadResp.file_id || `cfile-manual-${Date.now()}`;
  const storageKey = uploadResp.storage_key || `user-cloud/${OWNER}/${fileId}`;
  ts = Date.now();
  canonical = `cloud-file-commit|${OWNER}|${fileId}|${sub.id}|${storageKey}|||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: fileId, folder_id: sub.id,
      name: 'urlaub.jpg', mime_type: 'image/jpeg', size_bytes: 2048,
      storage_key: storageKey, storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST commit');
  assertEq(res.status, 200, 'commit status');
  const committed = (await res.json()).file;
  assertEq(committed.id, fileId, 'commit file_id');
  assertEq(committed.size_bytes, 2048, 'commit size');
  console.log('  ✓ Datei-Commit (mit leerem Provider-Slot — Server-Default)');

  // (A6a/524am: GET /user-cloud-file LIST entfernt — commit liefert die Datei
  // direkt zurück, der Client liest Listen index-first.)

  // ── 4) download-url (Null-Adapter → 500, aber Auth-Pfad ok) ─────────────
  res = await fetch(`${BASE}/user-cloud-file/download-url?file_id=${encodeURIComponent(fileId)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET download-url');
  const dlResp = await res.json();
  if (res.status === 200) {
    assertTrue(typeof dlResp.download_url === 'string', 'download_url string');
  } else {
    assertEq(res.status, 500, 'download-url null-adapter status');
    assertEq(dlResp.error, 'download_url_failed', 'download-url null-adapter error');
  }
  console.log('  ✓ Download-URL (Auth-Pfad ok)');

  // ── 5) Datei löschen ────────────────────────────────────────────────────
  ts = Date.now();
  canonical = `cloud-file-delete|${fileId}|${OWNER}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/${fileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'DELETE file');
  assertEq(res.status, 200, 'DELETE file status');
  console.log('  ✓ Datei löschen');

  // (A6a/524am: Liste-leer-nach-Löschen-Check über GET /user-cloud-file LIST
  // entfernt; der Papierkorb-Pfad in Block 13 deckt Soft-Delete vollständig ab.)

  // 1242: Purge räumt die soft-gelöschte Datei endgültig weg.
  {
    ts = Date.now();
    canonical = `cloud-file-purge|${fileId}|${OWNER}|${ts}`;
    sig = await signCanonical(ownerIdentity.privateKey, canonical);
    const purgeRes = await fetch(`${BASE}/user-cloud-file/${fileId}/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({ owner: OWNER, signature: sig, timestamp: ts }),
    });
    assertEq(purgeRes.status, 200, 'purge after soft-delete status');
    console.log('  ✓ Purge nach Soft-Delete');
  }

  // ── 6) Subtree-Löschung — Datei + zwei Ordner-Ebenen ────────────────────
  // Wir legen Datei in Unterordner wieder an (commit-only, kein Adapter-Roundtrip)
  ts = Date.now();
  const fileId2 = `cfile-tree-${Date.now()}`;
  const storageKey2 = `user-cloud/${OWNER}/${fileId2}`;
  canonical = `cloud-file-commit|${OWNER}|${fileId2}|${sub.id}|${storageKey2}|||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: fileId2, folder_id: sub.id,
      name: 'tree.bin', mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: storageKey2, storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'second commit status');

  // Subtree löschen: Top-Ordner mit 1 Unterordner + 1 Datei.
  ts = Date.now();
  canonical = `cloud-folder-delete|${top.id}|${OWNER}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-folder/${top.id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'DELETE folder cascade');
  assertEq(res.status, 200, 'DELETE folder cascade status');
  const cascade = await res.json();
  assertEq(cascade.deleted_folders, 2, 'cascade deletes 2 folders');
  // 1242: urlaub.jpg wurde im Block 5 endgültig gepurged — nur tree.bin
  // bleibt für den Cascade-Test.
  assertEq(cascade.deleted_files, 1, 'cascade deletes 1 file');
  console.log('  ✓ Kaskadierende Löschung (2 Ordner + 1 Datei)');

  // (A6a/524am: Wolke-leer-Check über GET /user-cloud-folder LIST entfernt —
  // der DELETE-Endpoint bestätigt die kaskadierte Löschung über die Zähler.)

  // ── 7) Auth-Negativ-Pfade ───────────────────────────────────────────────

  // 7a) kein Header → 401
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: OWNER, name: 'x', signature: 'AA==', timestamp: Date.now() }),
  });
  assertJsonContentType(res, 'POST no header');
  assertEq(res.status, 401, 'POST no header status');
  assertEq((await res.json()).error, 'device_id_header_required', 'no header error');
  console.log('  ✓ Negativ: kein Header → 401');

  // 7b) Owner ≠ Header → 401
  ts = Date.now();
  canonical = `cloud-folder-create|${OWNER}|x||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
    body: JSON.stringify({ owner: OWNER, name: 'x', signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'POST mismatched');
  assertEq(res.status, 401, 'POST owner mismatch status');
  assertEq((await res.json()).error, 'owner_mismatch', 'owner_mismatch error');
  console.log('  ✓ Negativ: Owner-Mismatch → 401');

  // 7c) falsche Signatur → 401
  ts = Date.now();
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, name: 'x',
      // Signatur über einen anderen String → invalid
      signature: await signCanonical(ownerIdentity.privateKey, 'wrong-data'),
      timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST bad sig');
  assertEq(res.status, 401, 'bad sig status');
  assertEq((await res.json()).error, 'invalid_signature', 'invalid_signature error');
  console.log('  ✓ Negativ: falsche Signatur → 401');

  // 7d) Skew (timestamp zu alt) → 401
  ts = Date.now() - 120_000;
  canonical = `cloud-folder-create|${OWNER}|skew||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'skew', signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'POST skew');
  assertEq(res.status, 401, 'skew status');
  assertEq((await res.json()).error, 'timestamp_skew', 'timestamp_skew error');
  console.log('  ✓ Negativ: Timestamp-Skew → 401');

  // (A6a/524am: 7e Foreign-Header-LIST-Filter-Check entfernt — GET
  // /user-cloud-folder LIST existiert nicht mehr.)

  // 7f) Storage-Key-Owner-Mismatch im Commit → 400
  ts = Date.now();
  // Wir brauchen erst einen Ordner für den Commit-Versuch.
  let tsX = Date.now();
  let canonX = `cloud-folder-create|${OWNER}|tmp||${tsX}`;
  let sigX = await signCanonical(ownerIdentity.privateKey, canonX);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'tmp', signature: sigX, timestamp: tsX }),
  });
  const tmp = (await res.json()).folder;

  ts = Date.now();
  const badKey = `user-cloud/${STRANGER}/cfile-evil`; // Owner != Caller
  canonical = `cloud-file-commit|${OWNER}|cfile-evil|${tmp.id}|${badKey}|||${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: 'cfile-evil', folder_id: tmp.id,
      name: 'evil.bin', mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: badKey, storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'commit bad key');
  assertEq(res.status, 400, 'commit bad key status');
  assertEq((await res.json()).error, 'storage_key_owner_mismatch', 'storage_key_owner_mismatch error');
  console.log('  ✓ Negativ: Storage-Key-Owner-Mismatch → 400');

  // ── 8) Provider-Chain pro Top-Ordner (1224b) ────────────────────────────
  //
  // 451y: Ein frisch angelegter Top-Ordner hat KEINE Default-Chain mehr —
  // Aregoland stellt keinen Default-Speicher (kein `aregoland-hetzner`). Die
  // Chain ist leer, bis der Nutzer seinen eigenen Anbieter setzt. Wir setzen
  // die Chain dann auf zwei `custom-s3`-Einträge (1224d-Protokoll-Adapter; mit
  // leerer Config = Null-Adapter) und prüfen das Chain-Verhalten.
  //
  // 1227b: `aregoland-hetzner` ist nicht mehr in `ACCEPTED_STORAGE_PROVIDERS`,
  // bleibt aber in `KNOWN_STORAGE_PROVIDERS` (server-interner Adapter — Raum-
  // Anhänge/Backups). PUT mit `aregoland-hetzner` muss 400
  // `provider_not_accepted` zurückliefern.

  // Top-Ordner neu anlegen (alles vorher wurde gelöscht).
  let cts = Date.now();
  let ccanon = `cloud-folder-create|${OWNER}|ChainTop||${cts}`;
  let csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'ChainTop', signature: csig, timestamp: cts }),
  });
  assertEq(res.status, 200, 'chain top folder create');
  const chainTop = (await res.json()).folder;

  // 8a) GET liefert für einen frisch angelegten Ordner eine LEERE Chain (451y).
  res = await fetch(`${BASE}/user-cloud-folder/${chainTop.id}/providers`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET chain initial');
  assertEq(res.status, 200, 'GET chain initial status');
  let chainBody = await res.json();
  assertEq(chainBody.providers.length, 0, 'fresh folder has empty chain (451y — no Aregoland default)');
  // 1227b: aregoland-hetzner NICHT in accepted (Endkunden-Sicht).
  assertTrue(!chainBody.accepted_providers.includes('aregoland-hetzner'), 'accepted excludes hetzner (1227b)');
  assertTrue(chainBody.accepted_providers.includes('custom-s3'), 'accepted includes custom-s3');
  console.log('  ✓ Chain: frisch angelegter Ordner ohne Anbieter (451y)');

  // 8a2) PUT mit aregoland-hetzner → seit 1227b 400 (Endkunden-Auswahl gesperrt).
  cts = Date.now();
  {
    const badCsv = 'aregoland-hetzner';
    const badCanon = `cloud-folder-providers|${chainTop.id}|${OWNER}|${badCsv}|${cts}`;
    const badSig = await signCanonical(ownerIdentity.privateKey, badCanon);
    res = await fetch(`${BASE}/user-cloud-folder/${chainTop.id}/providers`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        owner: OWNER,
        providers: [{ provider: 'aregoland-hetzner', config: {} }],
        signature: badSig, timestamp: cts,
      }),
    });
    assertEq(res.status, 400, 'PUT chain hetzner-rejected status');
    assertEq((await res.json()).error, 'provider_not_accepted', 'PUT chain hetzner-rejected error');
  }
  console.log('  ✓ 1227b: PUT mit aregoland-hetzner → 400 provider_not_accepted');

  // 8b) PUT setzt eine 2-Eintrag-Chain (custom-s3,custom-s3 mit leerer Config).
  cts = Date.now();
  const providerCsv = 'custom-s3,custom-s3';
  ccanon = `cloud-folder-providers|${chainTop.id}|${OWNER}|${providerCsv}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-folder/${chainTop.id}/providers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER,
      providers: [
        { provider: 'custom-s3', config: {} },
        { provider: 'custom-s3', config: {} },
      ],
      signature: csig, timestamp: cts,
    }),
  });
  assertJsonContentType(res, 'PUT chain');
  assertEq(res.status, 200, 'PUT chain status');
  chainBody = await res.json();
  assertEq(chainBody.providers.length, 2, 'chain has 2 entries after PUT');
  console.log('  ✓ Chain: PUT setzt 2-Eintrag-Chain (custom-s3)');

  // 8c) upload-url liefert `candidates`.
  cts = Date.now();
  ccanon = `cloud-file-upload-url|${OWNER}|${chainTop.id}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, folder_id: chainTop.id,
      mime_type: 'application/octet-stream',
      signature: csig, timestamp: cts,
    }),
  });
  assertJsonContentType(res, 'POST upload-url chain');
  const chainUpload = await res.json();
  if (res.status === 200) {
    assertTrue(Array.isArray(chainUpload.candidates), 'candidates is array');
    assertEq(chainUpload.candidates.length, 2, 'candidates count matches chain');
    assertEq(chainUpload.candidates[0].provider, 'custom-s3', 'candidate 0 provider');
    console.log('  ✓ Chain: upload-url liefert 2 Kandidaten');
  } else {
    // Null-Adapter (custom-s3 ohne Config) → 500. Auth-Pfad ok.
    assertEq(res.status, 500, 'chain upload-url null-adapter status');
    console.log('  ✓ Chain: upload-url Null-Adapter (Auth-Pfad ok)');
  }

  // 8d) Commit mit storage_provider akzeptiert + persistiert ihn.
  const fileChainId = `cfile-chain-${Date.now()}`;
  const storageKeyChain = `user-cloud/${OWNER}/${fileChainId}`;
  cts = Date.now();
  ccanon = `cloud-file-commit|${OWNER}|${fileChainId}|${chainTop.id}|${storageKeyChain}|custom-s3||${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: fileChainId, folder_id: chainTop.id,
      name: 'chain.bin', mime_type: 'application/octet-stream', size_bytes: 4,
      storage_key: storageKeyChain, storage_provider: 'custom-s3',
      signature: csig, timestamp: cts,
    }),
  });
  assertJsonContentType(res, 'commit with provider');
  assertEq(res.status, 200, 'commit with provider status');
  const committedChain = (await res.json()).file;
  assertEq(committedChain.storage_provider, 'custom-s3', 'commit stored provider');
  console.log('  ✓ Chain: Commit mit explizitem storage_provider');

  // 8e) Provider-Spoof: signiert mit leerem Slot, sendet aber konkreten Wert
  // → invalid_signature.
  const fileSpoofId = `cfile-spoof-${Date.now()}`;
  const storageKeySpoof = `user-cloud/${OWNER}/${fileSpoofId}`;
  cts = Date.now();
  ccanon = `cloud-file-commit|${OWNER}|${fileSpoofId}|${chainTop.id}|${storageKeySpoof}|||${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: fileSpoofId, folder_id: chainTop.id,
      name: 'spoof.bin', mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: storageKeySpoof, storage_provider: 'custom-s3',
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 401, 'commit provider-spoof status');
  assertEq((await res.json()).error, 'invalid_signature', 'commit provider-spoof error');
  console.log('  ✓ Chain: Provider-Spoof bei alter Signatur scheitert');

  // 8f) PUT mit unbekanntem Provider → 400.
  cts = Date.now();
  const badCsv = 'frei-erfunden';
  ccanon = `cloud-folder-providers|${chainTop.id}|${OWNER}|${badCsv}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-folder/${chainTop.id}/providers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER,
      providers: [{ provider: 'frei-erfunden', config: {} }],
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 400, 'PUT chain bad provider status');
  assertEq((await res.json()).error, 'provider_not_accepted', 'PUT chain bad provider error');
  console.log('  ✓ Chain: unbekannter Provider → 400');

  // ── 9) Test-Connection-Endpoint (Aufgabe 1224d) ─────────────────────────
  // Endpoint nimmt { owner, provider, config, signature, timestamp } und
  // baut ad-hoc einen Adapter. Mit leerer Config (alle drei Provider) muss
  // das Ergebnis `{ ok: false }` sein (Null-Adapter testConnection→false),
  // und mit unbekanntem Provider 400.
  for (const prov of ['custom-s3', 'webdav', 'sftp']) {
    const tts = Date.now();
    const tcanon = `cloud-test-connection|${OWNER}|${prov}|${tts}`;
    const tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
    res = await fetch(`${BASE}/user-cloud-test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        owner: OWNER, provider: prov, config: {}, signature: tsig, timestamp: tts,
      }),
    });
    assertJsonContentType(res, `test-connection ${prov} content-type`);
    assertEq(res.status, 200, `test-connection ${prov} status`);
    const body = await res.json();
    assertEq(body.ok, false, `test-connection ${prov} ok=false (Null-Adapter)`);
    assertEq(body.provider, prov, `test-connection ${prov} echo provider`);
    console.log(`  ✓ Test-Connection ${prov}: Null-Adapter → ok=false`);
  }

  // Provider-Not-Accepted
  const tts2 = Date.now();
  const tcanon2 = `cloud-test-connection|${OWNER}|frei-erfunden|${tts2}`;
  const tsig2 = await signCanonical(ownerIdentity.privateKey, tcanon2);
  res = await fetch(`${BASE}/user-cloud-test-connection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, provider: 'frei-erfunden', config: {}, signature: tsig2, timestamp: tts2,
    }),
  });
  assertEq(res.status, 400, 'Test-Connection unbekannter Provider status');
  assertEq((await res.json()).error, 'provider_not_accepted', 'Test-Connection unbekannter Provider error');
  console.log('  ✓ Test-Connection: unbekannter Provider → 400');

  // Skew
  const tts3 = Date.now() - 120_000;
  const tcanon3 = `cloud-test-connection|${OWNER}|custom-s3|${tts3}`;
  const tsig3 = await signCanonical(ownerIdentity.privateKey, tcanon3);
  res = await fetch(`${BASE}/user-cloud-test-connection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, provider: 'custom-s3', config: {}, signature: tsig3, timestamp: tts3,
    }),
  });
  assertEq(res.status, 401, 'Test-Connection Skew → 401');
  console.log('  ✓ Test-Connection: Skew → 401');

  // ── 10) Chain mit webdav + Cred-Encryption (Aufgabe 1224d) ──────────────
  // PUT mit einem webdav-Eintrag (mit Credentials) — danach prüfen, dass
  // der Resolver die Config zurückbekommt (Roundtrip durch die at-rest-
  // Encryption). Adapter ist Null (Cred ist erfunden, kein Live-Server),
  // aber Provider-Resolution muss funktionieren.
  cts = Date.now();
  const mixedCsv = 'webdav,custom-s3';
  ccanon = `cloud-folder-providers|${chainTop.id}|${OWNER}|${mixedCsv}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-folder/${chainTop.id}/providers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER,
      providers: [
        { provider: 'webdav', config: { url: 'https://dav.example.com', username: 'alice', password: 'pw' } },
        { provider: 'custom-s3', config: {} },
      ],
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, 'Chain mit webdav status');
  const mixedBody = await res.json();
  assertEq(mixedBody.providers.length, 2, 'Chain mit webdav: 2 Einträge');
  assertEq(mixedBody.providers[0].provider, 'webdav', 'webdav an Position 0');
  // Non-Secret-Felder (username) kommen zurück; Secrets (password) sind in der
  // API-Antwort maskiert (266c / Card 10.2 Sicherheit): `publicConfig` via
  // `maskCredConfig` entfernt das Passwort. Das Passwort ist NICHT verloren —
  // der Decrypt-Roundtrip liefert es weiter an den Adapter (`cfg` in
  // resolveCloudFolderAdapterChain), nur nie an den Client.
  assertEq(mixedBody.providers[0].config.username, 'alice', 'webdav config username roundtrip');
  assertEq(mixedBody.providers[0].config.password, undefined, 'webdav config password maskiert (266c) — Secret nie in Response');
  console.log('  ✓ Chain: webdav-Cred verschlüsselt at-rest, Passwort in Response maskiert');

  // 10b) Upload-URL für die neue Chain → der webdav-Kandidat muss eine
  // Proxy-URL bekommen (`/user-cloud-proxy/upload?token=...`), nicht eine
  // direkte presigned URL.
  cts = Date.now();
  ccanon = `cloud-file-upload-url|${OWNER}|${chainTop.id}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER,
      folder_id: chainTop.id,
      mime_type: 'application/octet-stream',
      signature: csig, timestamp: cts,
    }),
  });
  const upBody = await res.json();
  assertEq(res.status, 200, 'Upload-URL mit webdav-Chain status');
  const webdavCand = upBody.candidates.find((c) => c.provider === 'webdav');
  assertTrue(webdavCand, 'webdav-Kandidat vorhanden');
  assertTrue(
    String(webdavCand.upload_url).startsWith('/user-cloud-proxy/upload?token='),
    'webdav-Kandidat = Proxy-URL',
  );
  console.log('  ✓ Upload-URL: webdav-Kandidat mintet Proxy-URL');

  // 10c) Proxy-Token-Verifikation: invalide Token → 401.
  res = await fetch(`${BASE}/user-cloud-proxy/upload?token=bad.token`, {
    method: 'PUT',
    body: 'hello',
  });
  assertEq(res.status, 401, 'Proxy-Upload invalid token → 401');
  assertEq((await res.json()).error, 'invalid_token', 'Proxy-Upload invalid token error');
  console.log('  ✓ Proxy: invalider Token → 401');

  // ── 11) Aufgabe 1226a: Gerät-Speicher-Modus ───────────────────────────────
  //
  // Owner und Stranger sind als EUDI-Gruppe verknüpft, damit /identity/cloud-
  // device-mode greift. Wir testen:
  //  - Default-Modus pro Gerät (Hauptgerät='storage', Rest='mirror')
  //  - POST /identity/cloud-device-mode setzt Wert + listLinkedIdentities spiegelt
  //  - Validierung: ungültiger Modus → 400, Caller nicht verknüpft → 403
  //
  // (A6a/524am: die Replica-Bookkeeping-Tests sind entfernt — die Tabelle
  // user_cloud_file_replicas und die Endpoints GET /user-cloud-file/replicas +
  // POST /user-cloud-file/replica wurden abgebaut. Soft-Delete/Purge deckt
  // Block 13 ab.)

  const EUDI = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  // Echte selbst-zertifizierende Geräte-IDs für den 1226a-Block. Aufgabe 289:
  // /identity/link verlangt beim Anhängen eines neuen Geräts eine Geräte-
  // Signatur — also muss die ID der Fingerabdruck eines echten Schlüssels sein.
  // Die AC-XXXX-XXXXXXXX-IDs sind kurz genug, dass sanitizeId() (kürzt auf 20)
  // sie unverändert lässt und isLinkedUnderEudi sie wiederfindet.
  const devAIdent = await makeIdentity();
  const devBIdent = await makeIdentity();
  const DEV_A = devAIdent.id;
  const DEV_B = devBIdent.id;
  // Beide Geräte zur EUDI-Gruppe verknüpfen — jedes signiert selbst.
  res = await fetch(`${BASE}/identity/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityLink(devAIdent, EUDI, { device_name: 'DevA' })),
  });
  assertEq(res.status, 200, 'EUDI link DEV_A');
  res = await fetch(`${BASE}/identity/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityLink(devBIdent, EUDI, { device_name: 'DevB' })),
  });
  assertEq(res.status, 200, 'EUDI link DEV_B');

  // DEV_A zum Hauptgerät machen — damit ist der Default-Resolver für DEV_A
  // 'storage', für DEV_B 'mirror'.
  res = await fetch(`${BASE}/identity/main-device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, device_id: DEV_A, target_device_id: DEV_A, device_pubkey: '',
    }),
  });
  assertEq(res.status, 200, 'set DEV_A as main device');
  let linked = (await res.json()).linked_identities;
  const devARow = linked.find((d) => d.device_id === DEV_A);
  const devBRow = linked.find((d) => d.device_id === DEV_B);
  assertEq(devARow.cloud_device_mode, 'storage', 'DEV_A default mode storage (main)');
  assertEq(devBRow.cloud_device_mode, 'mirror', 'DEV_B default mode mirror (non-main)');
  console.log('  ✓ 1226a: Default-Modus pro Gerät (Hauptgerät=storage, Rest=mirror)');

  // 11a) Modus explizit setzen
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, device_id: DEV_A, target_device_id: DEV_B, mode: 'storage',
    }),
  });
  assertJsonContentType(res, 'cloud-device-mode set');
  assertEq(res.status, 200, 'set cloud-device-mode status');
  linked = (await res.json()).linked_identities;
  const devBNow = linked.find((d) => d.device_id === DEV_B);
  assertEq(devBNow.cloud_device_mode, 'storage', 'DEV_B now storage');
  console.log('  ✓ 1226a: Modus-Wechsel via POST persistiert + Antwort spiegelt');

  // 11b) Ungültiger Modus → 400
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, device_id: DEV_A, target_device_id: DEV_B, mode: 'beides',
    }),
  });
  assertEq(res.status, 400, 'invalid mode → 400');
  assertEq((await res.json()).error, 'mode_must_be_storage_or_mirror', 'invalid mode error');
  console.log('  ✓ 1226a: Negativ — ungültiger Modus → 400');

  // 11c) Caller nicht verknüpft → 403
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, device_id: 'aid-foreign', target_device_id: DEV_B, mode: 'mirror',
    }),
  });
  assertEq(res.status, 403, 'caller not linked → 403');
  console.log('  ✓ 1226a: Negativ — Caller nicht verknüpft → 403');

  // (A6a/524am: 11d–11i und der 275b-Abschnitt — Replica-Commit-Bookkeeping,
  // GET/POST /user-cloud-file/replica(s), Mode→mirror-Replica-Drop und der
  // Soft-Delete/Purge-Replica-Roundtrip — entfernt; die Replica-Tabelle und
  // ihre Endpoints sind abgebaut. Soft-Delete/Purge prüft Block 13.)

  // ── 12) Aufgabe 1227a: Aregoland-Desktop-Adapter (PC-Wolke) ──────────────
  //
  // Chain mit `aregoland-desktop` an Position 0 — upload-url-Endpoint muss
  // einen `tauri-bridge:<storage_key>`-Marker liefern (keine presigned URL,
  // kein Proxy-Token). Test-Connection liefert ok=true (Adapter ist immer
  // verfügbar, ob ein Tauri-Webview offen ist, ist client-seitig).

  // Eigener Top-Ordner für den Desktop-Pfad (anders als chainTop, der mit
  // webdav an Position 0 endet).
  cts = Date.now();
  ccanon = `cloud-folder-create|${OWNER}|DesktopTop||${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, name: 'DesktopTop', signature: csig, timestamp: cts }),
  });
  assertEq(res.status, 200, '1227a: DesktopTop create');
  const desktopTop = (await res.json()).folder;

  // 12a) PUT Chain mit aregoland-desktop an Position 0
  cts = Date.now();
  const desktopCsv = 'aregoland-desktop';
  ccanon = `cloud-folder-providers|${desktopTop.id}|${OWNER}|${desktopCsv}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-folder/${desktopTop.id}/providers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER,
      providers: [{ provider: 'aregoland-desktop', config: {} }],
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, '1227a: PUT aregoland-desktop chain status');
  const desktopChainBody = await res.json();
  assertEq(desktopChainBody.providers.length, 1, '1227a: Chain hat 1 Eintrag');
  assertEq(desktopChainBody.providers[0].provider, 'aregoland-desktop', '1227a: Chain Provider');
  console.log('  ✓ 1227a: PUT mit aregoland-desktop akzeptiert');

  // 12a') GET zeigt aregoland-desktop in accepted_providers
  res = await fetch(`${BASE}/user-cloud-folder/${desktopTop.id}/providers`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertEq(res.status, 200, '1227a: GET desktop chain status');
  const desktopChainGet = await res.json();
  assertTrue(
    Array.isArray(desktopChainGet.accepted_providers) &&
      desktopChainGet.accepted_providers.includes('aregoland-desktop'),
    '1227a: GET → accepted_providers enthält aregoland-desktop',
  );
  console.log('  ✓ 1227a: GET listet aregoland-desktop in accepted_providers');

  // 12b) upload-url → tauri-bridge:<storage_key>
  cts = Date.now();
  ccanon = `cloud-file-upload-url|${OWNER}|${desktopTop.id}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, folder_id: desktopTop.id,
      mime_type: 'application/octet-stream',
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, '1227a: upload-url für desktop-chain status');
  const desktopUpload = await res.json();
  assertEq(desktopUpload.candidates.length, 1, '1227a: 1 Kandidat (Desktop)');
  const desktopCand = desktopUpload.candidates[0];
  assertEq(desktopCand.provider, 'aregoland-desktop', '1227a: Kandidat Provider');
  assertTrue(
    String(desktopCand.upload_url).startsWith('tauri-bridge:'),
    '1227a: Kandidat upload_url = tauri-bridge:-Marker',
  );
  assertEq(
    String(desktopCand.upload_url),
    `tauri-bridge:${desktopCand.storage_key}`,
    '1227a: tauri-bridge enthält Storage-Key',
  );
  console.log('  ✓ 1227a: upload-url für desktop-Chain liefert tauri-bridge:-Marker');

  // 12c) Test-Connection → ok=true
  cts = Date.now();
  ccanon = `cloud-test-connection|${OWNER}|aregoland-desktop|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-test-connection`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, provider: 'aregoland-desktop', config: {}, signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, '1227a: test-connection aregoland-desktop status');
  const desktopTestBody = await res.json();
  assertEq(desktopTestBody.ok, true, '1227a: aregoland-desktop test-connection ok=true');
  console.log('  ✓ 1227a: test-connection aregoland-desktop → ok=true');

  // ── Block 13 — Aufgabe 1242: Papierkorb (Soft-Delete + Restore + Purge) ──
  console.log('\n[Block 13] 1242: Papierkorb-Pfad');

  // Neuen Top-Ordner + Unterordner für isolierten Trash-Test.
  let tts = Date.now();
  const trashTopName = `Trash-Top-${tts}`;
  let tcanon = `cloud-folder-create|${OWNER}|${trashTopName}||${tts}`;
  let tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, name: trashTopName, parent_folder_id: null,
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242: top folder create status');
  const trashTop = (await res.json()).folder;

  // Datei in den Top-Ordner committen (commit-only — Null-Adapter).
  tts = Date.now();
  const trashFileId = `cfile-trash-${tts}`;
  const trashStorageKey = `user-cloud/${OWNER}/${trashFileId}`;
  tcanon = `cloud-file-commit|${OWNER}|${trashFileId}|${trashTop.id}|${trashStorageKey}|||${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: trashFileId, folder_id: trashTop.id,
      name: 'trash-mich.txt', mime_type: 'text/plain', size_bytes: 42,
      storage_key: trashStorageKey, storage_provider: '',
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242: commit status');
  console.log('  ✓ 1242: Test-Datei committed');

  // Trash-Liste sollte leer sein.
  res = await fetch(`${BASE}/user-cloud-file/trash`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, '1242: trash empty');
  assertEq(res.status, 200, '1242: trash empty status');
  let trashData = await res.json();
  assertEq(trashData.files.length, 0, '1242: trash empty before delete');
  console.log('  ✓ 1242: Papierkorb leer vor Soft-Delete');

  // DELETE = Soft-Delete in den Papierkorb.
  tts = Date.now();
  tcanon = `cloud-file-delete|${trashFileId}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 200, '1242: soft-delete status');
  const softDeleteBody = await res.json();
  assertTrue(typeof softDeleteBody.deleted_at === 'string', '1242: deleted_at in response');
  console.log('  ✓ 1242: Soft-Delete via DELETE-Endpoint');

  // (A6a/524am: Normale-Liste-filtert-Soft-Delete-Check über GET
  // /user-cloud-file LIST entfernt; die /trash-Liste unten genügt.)

  // Trash-Liste sollte die Datei zeigen.
  res = await fetch(`${BASE}/user-cloud-file/trash`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  trashData = await res.json();
  assertEq(trashData.files.length, 1, '1242: file in trash');
  assertEq(trashData.files[0].id, trashFileId, '1242: trash file id matches');
  assertTrue(typeof trashData.files[0].deleted_at === 'string', '1242: trash row has deleted_at');
  console.log('  ✓ 1242: Papierkorb-Liste zeigt Eintrag');

  // Erneutes DELETE auf den Trash-Eintrag → 409 already_in_trash.
  tts = Date.now();
  tcanon = `cloud-file-delete|${trashFileId}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 409, '1242: re-delete in trash → 409');
  console.log('  ✓ 1242: Doppel-Delete von Trash-Eintrag → 409');

  // Restore — Datei zurück.
  tts = Date.now();
  tcanon = `cloud-file-restore|${trashFileId}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertJsonContentType(res, '1242: restore');
  assertEq(res.status, 200, '1242: restore status');
  console.log('  ✓ 1242: Restore-Endpoint');

  // Trash leer, normale Liste hat die Datei wieder.
  res = await fetch(`${BASE}/user-cloud-file/trash`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  trashData = await res.json();
  assertEq(trashData.files.length, 0, '1242: trash empty after restore');
  // (A6a/524am: normale-Liste-hat-Datei-nach-Restore-Check über GET
  // /user-cloud-file LIST entfernt; die leere /trash-Liste belegt den Restore.)
  console.log('  ✓ 1242: Restore — Datei aus dem Papierkorb entfernt');

  // Restore auf nicht-im-Trash-Datei → 409 not_in_trash.
  tts = Date.now();
  tcanon = `cloud-file-restore|${trashFileId}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 409, '1242: restore active file → 409');
  console.log('  ✓ 1242: Restore auf aktive Datei → 409');

  // Erneut Soft-Delete + jetzt endgültig per Purge.
  tts = Date.now();
  tcanon = `cloud-file-delete|${trashFileId}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 200, '1242: re-soft-delete status');

  // Purge auf aktive Datei → wir testen erst Purge-Fail-Pfad mit anderer ID.
  tts = Date.now();
  tcanon = `cloud-file-purge|nope-fake-id|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/nope-fake-id/purge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 404, '1242: purge unknown file → 404');
  console.log('  ✓ 1242: Purge auf unbekannte file_id → 404');

  // Echter Purge.
  tts = Date.now();
  tcanon = `cloud-file-purge|${trashFileId}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}/purge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertJsonContentType(res, '1242: purge');
  assertEq(res.status, 200, '1242: purge status');
  console.log('  ✓ 1242: Purge endgültig');

  // Trash sollte leer sein, GET file_not_found.
  res = await fetch(`${BASE}/user-cloud-file/trash`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  trashData = await res.json();
  assertEq(trashData.files.length, 0, '1242: trash empty after purge');
  console.log('  ✓ 1242: Papierkorb leer nach Purge');

  // empty-trash: weitere Datei reinwerfen, dann mit /trash/empty wegmachen.
  tts = Date.now();
  const trashFileId2 = `cfile-trash-${tts}-b`;
  const trashStorageKey2 = `user-cloud/${OWNER}/${trashFileId2}`;
  tcanon = `cloud-file-commit|${OWNER}|${trashFileId2}|${trashTop.id}|${trashStorageKey2}|||${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: trashFileId2, folder_id: trashTop.id,
      name: 'mass-trash.txt', mime_type: 'text/plain', size_bytes: 7,
      storage_key: trashStorageKey2, storage_provider: '',
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242: second commit status');
  tts = Date.now();
  tcanon = `cloud-file-delete|${trashFileId2}|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId2}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 200, '1242: second soft-delete status');

  // empty-trash.
  tts = Date.now();
  tcanon = `cloud-file-trash-empty|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/trash/empty`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertJsonContentType(res, '1242: trash/empty');
  assertEq(res.status, 200, '1242: trash/empty status');
  const emptyBody = await res.json();
  assertTrue(typeof emptyBody.purged === 'number' && emptyBody.purged >= 1, '1242: purged count');
  console.log('  ✓ 1242: trash/empty');

  // Negativ — falsche Signatur auf restore.
  tts = Date.now();
  tcanon = `cloud-file-restore|nope|${OWNER}|${tts}`;
  tsig = await signCanonical(ownerIdentity.privateKey, tcanon);
  res = await fetch(`${BASE}/user-cloud-file/${trashFileId}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: tsig, timestamp: tts }),
  });
  assertEq(res.status, 401, '1242: restore wrong-signature → 401');
  console.log('  ✓ 1242: Restore wrong-signature → 401');

  // ── Block 14 — Aufgabe 1243: Versionierung pro Datei (Card 10.17) ────────
  console.log('\n[Block 14] 1243: Versionierung');

  // (A6a/524am: globale Wolke-Einstellungen — GET/PUT /user-cloud-settings —
  // sind abgebaut; der Default-Retention-Wert liegt jetzt client-seitig. Die
  // Versions-Retention wird hier über den Live-Endpoint /user-cloud-file/:id/
  // retention PRO DATEI gesteuert statt über die globale Default-Einstellung.)
  let vts;
  let vcanon;
  let vsig;

  // Datei anlegen — commit-only, Null-Adapter-Pfad.
  vts = Date.now();
  const verTopName = `Ver-Top-${vts}`;
  vcanon = `cloud-folder-create|${OWNER}|${verTopName}||${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, name: verTopName, parent_folder_id: null,
      signature: vsig, timestamp: vts,
    }),
  });
  const verTop = (await res.json()).folder;

  vts = Date.now();
  const verFileId = `cfile-ver-${vts}`;
  const verKeyV1 = `user-cloud/${OWNER}/${verFileId}`;
  vcanon = `cloud-file-commit|${OWNER}|${verFileId}|${verTop.id}|${verKeyV1}|||${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: verFileId, folder_id: verTop.id,
      name: 'doku.txt', mime_type: 'text/plain', size_bytes: 100,
      storage_key: verKeyV1, storage_provider: '',
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 200, '1243: initial commit status');

  // Per-Datei-Retention count=3 setzen (ersetzt den früheren globalen Settings-
  // Default; die globale Settings-Tabelle ist mit A6a abgebaut).
  vts = Date.now();
  vcanon = `cloud-file-retention|${OWNER}|${verFileId}|count|3|${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/retention`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, retention_mode: 'count', retention_value: 3,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 200, '1243: per-file retention count=3 status');
  console.log('  ✓ 1243: Per-Datei-Retention auf count=3 gesetzt');

  // Versions-Liste — zeigt aktuelle Datei, keine alten Versionen.
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, '1243: GET versions');
  assertEq(res.status, 200, '1243: GET versions status');
  let verBody = await res.json();
  assertEq(verBody.versions.length, 0, '1243: keine alten Versionen initial');
  assertEq(verBody.current.id, verFileId, '1243: current.id matches');
  assertEq(verBody.retention.source, 'file', '1243: retention source = file');
  assertEq(verBody.retention.mode, 'count', '1243: retention mode = count (pro Datei)');
  console.log('  ✓ 1243: Versions-Liste leer + Per-Datei-Retention count=3');

  // Neue Version committen — version-commit direkt (Null-Adapter im Smoke
   // wirft beim upload-url-Pfad; commit-only-Pfad wie im 1242-Block).
  let verCounter = 0;
  async function commitNewVersion(label) {
    verCounter += 1;
    const versionId = `cfilever-smoke-${Date.now()}-${verCounter}`;
    const storageKey = `user-cloud/${OWNER}/${verFileId}/v-${versionId}`;
    const ts = Date.now();
    const canon = `cloud-file-version-commit|${OWNER}|${verFileId}|${versionId}|${storageKey}||${ts}`;
    const sig = await signCanonical(ownerIdentity.privateKey, canon);
    const r = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        owner: OWNER, version_id: versionId, storage_key: storageKey,
        mime_type: 'text/plain', size_bytes: 200, storage_provider: '',
        signature: sig, timestamp: ts,
      }),
    });
    assertEq(r.status, 200, `1243: ${label} version-commit status`);
    return { versionId, storageKey };
  }

  await commitNewVersion('v2');
  // kleine Pause, damit archived_at-Timestamps reihenfolgestabil sind.
  await new Promise((r) => setTimeout(r, 25));
  await commitNewVersion('v3');
  await new Promise((r) => setTimeout(r, 25));
  await commitNewVersion('v4');
  console.log('  ✓ 1243: 3 neue Versionen committed');

  // Liste sollte 3 archivierte Versionen haben (Default count=3 lässt alle).
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  verBody = await res.json();
  assertEq(verBody.versions.length, 3, '1243: 3 archivierte Versionen vorhanden');
  console.log('  ✓ 1243: Versions-Liste enthält 3 alte Versionen');

  // Eine weitere Version → count=3 sollte die älteste rauswerfen.
  await new Promise((r) => setTimeout(r, 25));
  await commitNewVersion('v5');
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  verBody = await res.json();
  assertEq(verBody.versions.length, 3, '1243: Retention-Cleanup hält 3 alte');
  console.log('  ✓ 1243: count=3 räumt älteste Version weg');

  // Restore der ältesten verbleibenden Version.
  const oldestVid = verBody.versions[verBody.versions.length - 1].id;
  vts = Date.now();
  vcanon = `cloud-file-version-restore|${OWNER}|${verFileId}|${oldestVid}|${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions/${oldestVid}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: vsig, timestamp: vts }),
  });
  assertEq(res.status, 200, '1243: restore status');
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  verBody = await res.json();
  // restored ist jetzt current; die verdrängte v5-current wurde archiviert.
  // count=3 räumt — die Versions-Liste sollte weiter 3 Reihen haben.
  assertEq(verBody.versions.length, 3, '1243: nach restore wieder 3 alte');
  // Die restored-id darf NICHT mehr in der Versions-Liste auftauchen.
  assertTrue(!verBody.versions.some((v) => v.id === oldestVid), '1243: restored vid weg aus versions');
  console.log('  ✓ 1243: Restore + Cleanup einer Version');

  // Per-Datei-Retention setzen: 'all' (Override).
  vts = Date.now();
  vcanon = `cloud-file-retention|${OWNER}|${verFileId}|all||${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/retention`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, retention_mode: 'all', retention_value: null,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 200, '1243: retention=all status');
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  verBody = await res.json();
  assertEq(verBody.retention.source, 'file', '1243: retention source = file');
  assertEq(verBody.retention.mode, 'all', '1243: retention mode = all');
  console.log('  ✓ 1243: Per-Datei-Retention = all');

  // Eine weitere Version — bei 'all' sollte nichts entfernt werden.
  await new Promise((r) => setTimeout(r, 25));
  await commitNewVersion('v6 (all-mode)');
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  verBody = await res.json();
  assertEq(verBody.versions.length, 4, '1243: bei all wachsen Versionen');
  console.log('  ✓ 1243: all-Modus behält alle Versionen');

  // Einzelne Version DELETE.
  const someVid = verBody.versions[0].id;
  vts = Date.now();
  vcanon = `cloud-file-version-delete|${OWNER}|${verFileId}|${someVid}|${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions/${someVid}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: vsig, timestamp: vts }),
  });
  assertEq(res.status, 200, '1243: version-delete status');
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  verBody = await res.json();
  assertEq(verBody.versions.length, 3, '1243: nach delete 3 Versionen');
  console.log('  ✓ 1243: Einzelne Version endgültig gelöscht');

  // Negativ — falsche Signatur auf upload-url.
  vts = Date.now();
  vcanon = `cloud-file-version-upload-url|${OWNER}|nope|${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: vsig, timestamp: vts }),
  });
  assertEq(res.status, 401, '1243: version-upload-url wrong-signature → 401');
  console.log('  ✓ 1243: Negativ-Pfad invalid_signature');

  // Negativ — per-Datei-Retention count ohne value → 400 (normalizeRetention).
  vts = Date.now();
  vcanon = `cloud-file-retention|${OWNER}|${verFileId}|count||${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/retention`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, retention_mode: 'count', retention_value: null,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 400, '1243: per-file retention count ohne value → 400');
  console.log('  ✓ 1243: count ohne value → 400');

  // ── Block 15 — Aufgabe 1253a: Tags pro Datei ───────────────────────────────
  //
  // (A6a/524am: ENTFERNT — die Datei-Tags (Tabelle user_cloud_file_tags) und
  // ihre Endpoints (POST/DELETE /user-cloud-file/:id/tag sowie der ?tag=-Filter
  // auf GET /user-cloud-file LIST) sind abgebaut. Tags leben jetzt
  // client-seitig im lokalen Wolke-Index.)
}
let failed = false;
try {
  await run();
  console.log('\nAlle Checks erfolgreich.');
} catch (err) {
  failed = true;
  console.error('\nFAIL:', err.message);
  if (childOutput.length) {
    process.stderr.write('--- server output ---\n');
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
