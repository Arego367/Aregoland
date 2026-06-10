// Smoke-Test für Aufgabe 1222d — Haus-Wolke (Card 6.74 / 10.7, Phase 1).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft die /space-cloud-folder- und /space-cloud-file-Endpoints
// inklusive ECDSA-Signatur-Auth (Pattern wie /user-cloud-* aus 1222b).
//
//   1) Top-Ordner anlegen, listen, umbenennen
//   2) Unterordner anlegen, geerbter Haus-Storage-Provider
//   3) Datei-Upload-URL holen → mock-upload → /commit → Datei in Liste
//   4) /download-url-Auth-Pfad
//   5) Datei löschen → Liste leer
//   6) Subtree-Löschung (kaskadierend)
//   7) 266j Sofort-Riegel: Nicht-Gründer kann die Datei-Liste NICHT lesen
//      (Lese-Pfad verlangt jetzt eine Gründer-Signatur) → 403
//   8) Auth-Negativ-Pfade: kein Header, Actor-Mismatch, falsche Signatur,
//      Skew, Space-Key-Mismatch im Commit
//   9) Content-Type-Check auf jeder Antwort
//
// Lauf: `node signaling-server/space-cloud.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-cloud-smoke.db';
const TEST_PORT = '33743';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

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

// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet.
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: Server zertifiziert nur die volle 96-Bit-ID (12 Byte, 2-Byte-Gruppen).
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

// 266j: Die lesenden space-cloud-file-Endpunkte verlangen jetzt eine Gründer-
// Signatur als Query-Parameter (`signature` + `timestamp`); der Aktor ist der
// x-aregoland-id-Header. `canonicalParts` ist der Präfix ohne Aktor/Timestamp.
async function signedFileGet(ident, path, baseParams, canonicalParts) {
  const ts = Date.now();
  const canonical = [...canonicalParts, ident.deviceId, ts].join('|');
  const signature = await signCanonical(ident.privateKey, canonical);
  const params = new URLSearchParams({ ...baseParams, timestamp: String(ts), signature });
  return fetch(`${BASE}${path}?${params.toString()}`, {
    headers: { 'x-aregoland-id': ident.deviceId },
  });
}

// 374: Bringt eine Identität per WS-Login ONLINE und hält die Verbindung offen.
// Der Server prüft jede signierte HTTP-Anfrage gegen den LIVE im WS-Login
// bewiesenen, nur im Arbeitsspeicher an die offene Verbindung gebundenen
// Schlüssel — der Socket muss bis zum Test-Ende offen bleiben.
const sockets = [];
async function registerUserPubkey(id) {
  sockets.push(await online(TEST_PORT, { id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey }));
}

// 266b Notriegel: Die destruktiven Verwalter-Aktionen (Ordner kaskadierend
// löschen, Provider-Kette setzen) sind auf den Haus-Gründer beschränkt. Quelle
// ist public_spaces.gruender_id — hier per register-space gesetzt.
async function registerSpaceFounder(spaceId, founder) {
  const ts = Date.now();
  const sig = await signCanonical(founder.privateKey, `register-space|${spaceId}|${founder.deviceId}|${ts}`);
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: spaceId, name: 'Smoke Cloud Haus', gruender_id: founder.deviceId,
      signature: sig, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
  if (res.status !== 200) throw new Error(`registerSpaceFounder failed: ${res.status} ${await res.text()}`);
}

// 418x: Baut einen vom Gründer signierten Delegations-Nachweis (manage). Spiegelt
// grantCanonical (src/app/lib/space-cloud-delegation.ts) bzw. delegationGrantCanonical
// (server.js). capsCsv = Capabilities sortiert, komma-getrennt.
async function makeManageGrant(founder, spaceId, granteeId, opts = {}) {
  const now = opts.now ?? Date.now();
  const issued_at = opts.issued_at ?? now;
  const expires_at = opts.expires_at ?? now + 30 * 86400000;
  const capabilities = opts.capabilities ?? ['manage'];
  const capsCsv = [...capabilities].map(String).sort().join(',');
  const canonical = `space-cloud-delegation|${spaceId}|${granteeId}|${capsCsv}|${issued_at}|${expires_at}`;
  const signature = await signCanonical((opts.signer ?? founder).privateKey, canonical);
  return {
    v: 1, space_id: spaceId, grantee_device_id: granteeId,
    capabilities, issued_at, expires_at,
    founder_id: founder.deviceId, founder_public_key_jwk: founder.publicKeyJwk,
    signature,
  };
}

async function run() {
  await waitForReady();

  const SPACE_ID = 'space-cloud-smoke-1';
  const founderIdent = await generateIdentity();
  const memberIdent = await generateIdentity();
  const FOUNDER = founderIdent.deviceId;
  const MEMBER = memberIdent.deviceId;
  await registerUserPubkey(founderIdent);
  await registerUserPubkey(memberIdent);
  await registerSpaceFounder(SPACE_ID, founderIdent);

  // ── 1) Top-Ordner anlegen ───────────────────────────────────────────────
  let ts = Date.now();
  let canonical = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|Stundenplan||${ts}`;
  let sig = await signCanonical(founderIdent.privateKey, canonical);
  let res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'Stundenplan',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST folder');
  assertEq(res.status, 200, 'POST folder status');
  const top = (await res.json()).folder;
  assertTrue(top && top.id.startsWith('scfolder-'), 'folder.id format');
  assertEq(top.owner_space_id, SPACE_ID, 'folder owner_space_id');
  assertEq(top.parent_folder_id, null, 'top folder parent null');
  assertEq(top.created_by_device_id, FOUNDER, 'folder created_by');
  console.log('  ✓ Top-Ordner anlegen');

  // ── 1b) GET listet Top-Ebene ────────────────────────────────────────────
  res = await fetch(`${BASE}/space-cloud-folder?space_id=${encodeURIComponent(SPACE_ID)}`, {
    headers: { 'x-aregoland-id': FOUNDER },
  });
  assertJsonContentType(res, 'GET top folders');
  assertEq(res.status, 200, 'GET top folders status');
  let data = await res.json();
  assertEq(data.folders.length, 1, 'one top folder');
  assertEq(data.folders[0].name, 'Stundenplan', 'top folder name');
  console.log('  ✓ Top-Ebene listen');

  // ── 1c) Umbenennen via PATCH ────────────────────────────────────────────
  ts = Date.now();
  canonical = `space-cloud-folder-update|${SPACE_ID}|${top.id}|${FOUNDER}|Schul-Pläne||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder/${top.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, updated_by: FOUNDER, name: 'Schul-Pläne',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'PATCH folder');
  assertEq(res.status, 200, 'PATCH folder status');
  assertEq((await res.json()).folder.name, 'Schul-Pläne', 'folder renamed');
  console.log('  ✓ Umbenennen');

  // ── 2) Unterordner ──────────────────────────────────────────────────────
  ts = Date.now();
  canonical = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|2026|${top.id}|${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: '2026',
      parent_folder_id: top.id, signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'POST subfolder status');
  const sub = (await res.json()).folder;
  assertEq(sub.parent_folder_id, top.id, 'subfolder parent');
  console.log('  ✓ Unterordner anlegen');

  // GET pro Eltern-Ordner
  res = await fetch(
    `${BASE}/space-cloud-folder?space_id=${encodeURIComponent(SPACE_ID)}&parent=${encodeURIComponent(top.id)}`,
    { headers: { 'x-aregoland-id': FOUNDER } },
  );
  data = await res.json();
  assertEq(data.folders.length, 1, 'one child');
  assertEq(data.folders[0].id, sub.id, 'child id');
  console.log('  ✓ Liste pro Eltern-Ordner');

  // ── 3) Datei: upload-url + commit ───────────────────────────────────────
  ts = Date.now();
  canonical = `space-cloud-file-upload-url|${SPACE_ID}|${sub.id}|${FOUNDER}|${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, folder_id: sub.id, requested_by: FOUNDER,
      mime_type: 'application/pdf',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST upload-url');
  // Null-Adapter (S3_BUCKET leer) → 500 upload_url_failed. Auth-Pfad ok.
  const uploadResp = await res.json();
  if (res.status === 500) {
    assertEq(uploadResp.error, 'upload_url_failed', 'upload-url null-adapter path');
    console.log('  ✓ Upload-URL (Null-Adapter — Auth-Pfad ok)');
  } else {
    assertEq(res.status, 200, 'upload-url status');
    assertTrue(typeof uploadResp.upload_url === 'string', 'upload_url string');
  }

  // commit (Klartext-Pfad, mls_epoch = null): kanonischer String trägt
  // den leeren Epoch-Slot. Simuliert den Pre-MLS- / Sub-Schwelle-Pfad.
  // 1224b: zusätzlicher leerer Provider-Slot — Server fällt auf Chain-Default.
  const fileId = uploadResp.file_id || `scfile-manual-${Date.now()}`;
  const storageKey = uploadResp.storage_key || `space-cloud/${SPACE_ID}/${fileId}`;
  ts = Date.now();
  canonical = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${fileId}|${sub.id}|${storageKey}|||||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: fileId,
      folder_id: sub.id, name: 'stundenplan.pdf',
      mime_type: 'application/pdf', size_bytes: 4096, storage_key: storageKey,
      storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST commit');
  assertEq(res.status, 200, 'commit status');
  const committed = (await res.json()).file;
  assertEq(committed.id, fileId, 'commit file_id');
  assertEq(committed.size_bytes, 4096, 'commit size');
  assertEq(committed.created_by_device_id, FOUNDER, 'commit created_by');
  assertEq(committed.mls_epoch, null, 'commit mls_epoch null (Klartext-Pfad)');
  console.log('  ✓ Datei-Commit (Klartext-Pfad, mls_epoch=null)');

  // GET Datei-Liste (Founder) — 266j: jetzt signatur-gebunden.
  res = await signedFileGet(founderIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: sub.id },
    ['space-cloud-file-list', SPACE_ID, sub.id]);
  assertJsonContentType(res, 'GET files');
  assertEq(res.status, 200, 'GET files status');
  data = await res.json();
  assertEq(data.files.length, 1, 'one file');
  assertEq(data.files[0].name, 'stundenplan.pdf', 'file name');
  console.log('  ✓ Datei-Liste (Founder)');

  // ── 4) download-url-Auth-Pfad ───────────────────────────────────────────
  res = await signedFileGet(founderIdent, '/space-cloud-file/download-url',
    { space_id: SPACE_ID, file_id: fileId },
    ['space-cloud-file-download-url', SPACE_ID, fileId]);
  assertJsonContentType(res, 'GET download-url');
  const dlResp = await res.json();
  if (res.status === 200) {
    assertTrue(typeof dlResp.download_url === 'string', 'download_url string');
  } else {
    assertEq(res.status, 500, 'download-url null-adapter status');
    assertEq(dlResp.error, 'download_url_failed', 'download-url null-adapter error');
  }
  console.log('  ✓ Download-URL (Auth-Pfad ok)');

  // ── 5) 418i Riegel-Abbau: Lesen wird blind (Signatur + EUDI-Bann) ────────
  // Bis 266j verlangte der Lese-Pfad eine GRÜNDER-Signatur — ein Mitglied bekam
  // 403 not_space_founder. Mit der Wolke-Krypto (418e–418n) liegt jede Datei
  // verschlüsselt; wer lesen kann, hängt am Schlüsselbesitz, nicht an einer
  // Server-Liste. Darum darf jetzt JEDES Mitglied mit gültiger Eigen-Signatur
  // die Datei-Liste lesen (200) — die Bytes bleiben ohne Ordner-/MLS-Schlüssel
  // unbrauchbar. Einzige Server-Durchsetzung bleibt der EUDI-Bann.
  res = await signedFileGet(memberIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: sub.id },
    ['space-cloud-file-list', SPACE_ID, sub.id]);
  assertJsonContentType(res, 'GET files (member)');
  assertEq(res.status, 200, 'GET files (member) now allowed (418i)');
  assertEq((await res.json()).files.length, 1, 'GET files (member) sees the file');
  console.log('  ✓ 418i: Mitglied darf die Datei-Liste lesen (200)');

  // 5a) EUDI-Bann bleibt die einzige Server-Durchsetzung: Gründer bannt das
  // Mitglied → dessen Lese-Zugriff fällt auf 403 space_banned. Danach Bann
  // widerrufen, damit die folgenden Founder-Gate-Checks unverändert greifen.
  {
    let bts = Date.now();
    let bsig = await signCanonical(founderIdent.privateKey, `space-ban-set|${FOUNDER}|${SPACE_ID}|${MEMBER}|${bts}`);
    res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, device_id: MEMBER, set_by: FOUNDER, reason: 'smoke',
        signature: bsig, timestamp: bts, set_by_public_key_jwk: founderIdent.publicKeyJwk,
      }),
    });
    assertEq(res.status, 200, '418i: space-ban set status');
    const banId = (await res.json()).ban.id;

    res = await signedFileGet(memberIdent, '/space-cloud-file',
      { space_id: SPACE_ID, folder_id: sub.id },
      ['space-cloud-file-list', SPACE_ID, sub.id]);
    assertEq(res.status, 403, '418i: gebanntes Mitglied → 403');
    assertEq((await res.json()).error, 'space_banned', '418i: error space_banned');
    console.log('  ✓ 418i: EUDI-Bann sperrt das Lesen (403 space_banned)');

    bts = Date.now();
    bsig = await signCanonical(founderIdent.privateKey, `space-ban-revoke|${FOUNDER}|${banId}|${bts}`);
    res = await fetch(`${BASE}/space-ban/${banId}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        revoked_by: FOUNDER, signature: bsig, timestamp: bts,
        revoked_by_public_key_jwk: founderIdent.publicKeyJwk,
      }),
    });
    assertEq(res.status, 200, '418i: space-ban revoke status');

    res = await signedFileGet(memberIdent, '/space-cloud-file',
      { space_id: SPACE_ID, folder_id: sub.id },
      ['space-cloud-file-list', SPACE_ID, sub.id]);
    assertEq(res.status, 200, '418i: nach Bann-Widerruf wieder lesbar');
    console.log('  ✓ 418i: Nach Bann-Widerruf wieder lesbar (200)');
  }

  // 5b) 418i Catch-up: Ordner-Schlüssel-Blobs des ganzen Raums in EINEM Abruf
  // (GET /space-cloud-folder-key OHNE folder_id). Der Gründer legt für das
  // Mitglied zwei Blobs ab (ein Inhalts-Ordner + Namens-Sentinel); das Mitglied
  // zieht beide auf einmal, jeder Eintrag trägt sein folder_id-Label.
  {
    for (const [fid, kid] of [[sub.id, 'k-content-1'], ['__space-names__', 'k-names-1']]) {
      const sts = Date.now();
      const scanon = `space-cloud-folder-key-set|${SPACE_ID}|${fid}|${kid}|${FOUNDER}|${sts}`;
      const ssig = await signCanonical(founderIdent.privateKey, scanon);
      res = await fetch(`${BASE}/space-cloud-folder-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
        body: JSON.stringify({
          space_id: SPACE_ID, folder_id: fid, key_id: kid, set_by: FOUNDER,
          entries: [{ recipient_device_id: MEMBER, wrapped_blob: `opaque-${kid}` }],
          signature: ssig, timestamp: sts,
        }),
      });
      assertEq(res.status, 200, `418i: folder-key store ${kid}`);
    }
    const gts = Date.now();
    const gcanon = `space-cloud-folder-key-get-all|${SPACE_ID}|${MEMBER}|${gts}`;
    const gsig = await signCanonical(memberIdent.privateKey, gcanon);
    const gparams = new URLSearchParams({
      space_id: SPACE_ID, recipient_device_id: MEMBER,
      timestamp: String(gts), signature: gsig,
    });
    res = await fetch(`${BASE}/space-cloud-folder-key?${gparams.toString()}`, {
      headers: { 'x-aregoland-id': MEMBER },
    });
    assertJsonContentType(res, '418i: get-all folder-keys');
    assertEq(res.status, 200, '418i: get-all status');
    const keysBody = await res.json();
    assertEq(keysBody.folder_id, null, '418i: get-all folder_id null (Raum-weit)');
    assertEq(keysBody.keys.length, 2, '418i: beide Blobs in einem Abruf');
    assertTrue(keysBody.keys.every((k) => typeof k.folder_id === 'string' && k.folder_id),
      '418i: jeder Blob trägt folder_id-Label');
    assertTrue(keysBody.keys.some((k) => k.folder_id === '__space-names__'),
      '418i: Namens-Sentinel im Catch-up enthalten');
    console.log('  ✓ 418i: Catch-up zieht alle Ordner-/Namens-Schlüssel in einem Abruf');
  }

  // ── 6) Datei löschen + Subtree ──────────────────────────────────────────
  // 418x: Nicht-Gründer OHNE Delegations-Nachweis (gültige Eigen-Signatur) darf
  // eine Haus-Datei NICHT in den Papierkorb legen → 403 not_authorized_delegation;
  // die Datei bleibt unangetastet. (Mit gültigem Grant → erlaubt, eigener Block weiter unten.)
  {
    ts = Date.now();
    const mCanon = `space-cloud-file-delete|${SPACE_ID}|${fileId}|${MEMBER}|${ts}`;
    const mSig = await signCanonical(memberIdent.privateKey, mCanon);
    res = await fetch(`${BASE}/space-cloud-file/${fileId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, deleted_by: MEMBER, signature: mSig, timestamp: ts }),
    });
    assertEq(res.status, 403, 'DELETE file non-founder status');
    assertEq((await res.json()).error, 'not_authorized_delegation', 'DELETE file non-founder error');
  }
  console.log('  ✓ 418x: Nicht-Gründer ohne Nachweis kann Datei nicht löschen (403)');

  ts = Date.now();
  canonical = `space-cloud-file-delete|${SPACE_ID}|${fileId}|${FOUNDER}|${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/${fileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, deleted_by: FOUNDER,
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'DELETE file');
  assertEq(res.status, 200, 'DELETE file status');
  console.log('  ✓ Datei löschen');

  // ── 5b) Commit mit mls_epoch — E2E-Pfad (1224a) ─────────────────────────
  // Top-Ordner anlegen für den Crypto-Pfad (Top-Ebene erlaubt kein Upload).
  ts = Date.now();
  canonical = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|MLS-Akten||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'MLS-Akten',
      signature: sig, timestamp: ts,
    }),
  });
  const mlsTop = (await res.json()).folder;

  const fileIdMls = `scfile-mls-${Date.now()}`;
  const storageKeyMls = `space-cloud/${SPACE_ID}/${fileIdMls}`;
  const epochValue = 7;
  ts = Date.now();
  // 1224b: zusätzlicher leerer Provider-Slot zwischen epoch und ts.
  canonical = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${fileIdMls}|${mlsTop.id}|${storageKeyMls}|${epochValue}||||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: fileIdMls,
      folder_id: mlsTop.id, name: 'akten.enc',
      mime_type: 'application/pdf', size_bytes: 1234,
      storage_key: storageKeyMls, mls_epoch: epochValue,
      storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST commit with mls_epoch');
  assertEq(res.status, 200, 'commit mls_epoch status');
  const committedMls = (await res.json()).file;
  assertEq(committedMls.mls_epoch, epochValue, 'commit mls_epoch round-trip');
  console.log('  ✓ Datei-Commit (E2E-Pfad, mls_epoch=7)');

  // GET liefert mls_epoch zurück
  res = await signedFileGet(founderIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: mlsTop.id },
    ['space-cloud-file-list', SPACE_ID, mlsTop.id]);
  const mlsList = await res.json();
  assertEq(mlsList.files.length, 1, 'one mls file');
  assertEq(mlsList.files[0].mls_epoch, epochValue, 'GET mls_epoch persisted');
  console.log('  ✓ GET Datei-Liste liefert mls_epoch');

  // ── 5c) Commit mit ungültigem mls_epoch im Canonical → 401 ──────────────
  // Wenn der Client epoch=5 signiert, aber im Body epoch=7 schickt, lehnt
  // der Server die Signatur ab — Manipulations-Schutz.
  const fileIdSpoof = `scfile-spoof-${Date.now()}`;
  const storageKeySpoof = `space-cloud/${SPACE_ID}/${fileIdSpoof}`;
  ts = Date.now();
  canonical = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${fileIdSpoof}|${mlsTop.id}|${storageKeySpoof}|5||||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: fileIdSpoof,
      folder_id: mlsTop.id, name: 'spoof.enc',
      mime_type: 'application/octet-stream', size_bytes: 100,
      storage_key: storageKeySpoof, mls_epoch: 7, // anderer Wert im Body
      storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST commit epoch-spoof');
  assertEq(res.status, 401, 'epoch-spoof commit status');
  assertEq((await res.json()).error, 'invalid_signature', 'epoch-spoof invalid_signature');
  console.log('  ✓ Negativ: mls_epoch-Spoof im Canonical → 401');

  // Subtree: weitere Datei + zwei Ordner-Ebenen löschen
  ts = Date.now();
  const fileId2 = `scfile-tree-${Date.now()}`;
  const storageKey2 = `space-cloud/${SPACE_ID}/${fileId2}`;
  canonical = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${fileId2}|${sub.id}|${storageKey2}|||||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: fileId2,
      folder_id: sub.id, name: 'tree.bin',
      mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: storageKey2, storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'second commit status');

  // 266b Notriegel: Nicht-Gründer (gültige Eigen-Signatur) darf den Ordner
  // NICHT kaskadierend löschen → 403; der Subtree bleibt unangetastet.
  {
    ts = Date.now();
    const mCanon = `space-cloud-folder-delete|${SPACE_ID}|${top.id}|${MEMBER}|${ts}`;
    const mSig = await signCanonical(memberIdent.privateKey, mCanon);
    res = await fetch(`${BASE}/space-cloud-folder/${top.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, deleted_by: MEMBER, signature: mSig, timestamp: ts }),
    });
    assertEq(res.status, 403, 'DELETE folder non-founder status');
    assertEq((await res.json()).error, 'not_authorized_delegation', 'DELETE folder non-founder error');
  }
  console.log('  ✓ 418x: Nicht-Gründer ohne Nachweis kann Ordner nicht löschen (403)');

  ts = Date.now();
  canonical = `space-cloud-folder-delete|${SPACE_ID}|${top.id}|${FOUNDER}|${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder/${top.id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, deleted_by: FOUNDER,
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'DELETE folder cascade');
  assertEq(res.status, 200, 'DELETE folder cascade status');
  data = await res.json();
  assertEq(data.deleted_folders, 2, 'cascade deletes 2 folders');
  // 1242: Folder-Delete kaskadiert über alle Files (aktiv + im Trash).
  // Der vorige Block hat zuerst eine Datei via Soft-Delete in den Papierkorb
  // gelegt und dann eine zweite reincommitted — also 2 Files im Subtree.
  assertEq(data.deleted_files, 2, 'cascade deletes 2 files');
  console.log('  ✓ Kaskadierende Löschung (2 Ordner + 2 Dateien inkl. Trash-Reste)');

  // MLS-Top-Ordner mit 1 Datei (mls_epoch=7) ebenfalls cascadieren.
  ts = Date.now();
  canonical = `space-cloud-folder-delete|${SPACE_ID}|${mlsTop.id}|${FOUNDER}|${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder/${mlsTop.id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, deleted_by: FOUNDER,
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'DELETE mls-top cascade status');
  const mlsCasc = await res.json();
  assertEq(mlsCasc.deleted_files, 1, 'mls-top cascade deletes 1 file');

  res = await fetch(`${BASE}/space-cloud-folder?space_id=${encodeURIComponent(SPACE_ID)}`, {
    headers: { 'x-aregoland-id': FOUNDER },
  });
  data = await res.json();
  assertEq(data.folders.length, 0, 'all top folders gone');
  console.log('  ✓ Wolke leer nach Subtree-Löschung');

  // ── 7) Auth-Negativ-Pfade ───────────────────────────────────────────────

  // 7a) kein Header → 401
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'x',
      signature: 'AA==', timestamp: Date.now(),
    }),
  });
  assertJsonContentType(res, 'POST no header');
  assertEq(res.status, 401, 'POST no header status');
  assertEq((await res.json()).error, 'device_id_header_required', 'no header error');
  console.log('  ✓ Negativ: kein Header → 401');

  // 7b) created_by ≠ Header → 401
  ts = Date.now();
  canonical = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|x||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'x',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST mismatched');
  assertEq(res.status, 401, 'POST actor mismatch status');
  assertEq((await res.json()).error, 'created_by_mismatch', 'created_by_mismatch error');
  console.log('  ✓ Negativ: created_by-Mismatch → 401');

  // 7c) falsche Signatur → 401
  ts = Date.now();
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'x',
      signature: await signCanonical(founderIdent.privateKey, 'wrong-data'),
      timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST bad sig');
  assertEq(res.status, 401, 'bad sig status');
  assertEq((await res.json()).error, 'invalid_signature', 'invalid_signature error');
  console.log('  ✓ Negativ: falsche Signatur → 401');

  // 7d) Skew → 401
  ts = Date.now() - 120_000;
  canonical = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|skew||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'skew',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'POST skew');
  assertEq(res.status, 401, 'skew status');
  assertEq((await res.json()).error, 'timestamp_skew', 'timestamp_skew error');
  console.log('  ✓ Negativ: Timestamp-Skew → 401');

  // 7e) Storage-Key-Space-Mismatch im Commit → 400
  let tsX = Date.now();
  let canonX = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|tmp||${tsX}`;
  let sigX = await signCanonical(founderIdent.privateKey, canonX);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'tmp',
      signature: sigX, timestamp: tsX,
    }),
  });
  const tmp = (await res.json()).folder;

  ts = Date.now();
  const badKey = `space-cloud/evil-space/scfile-evil`;
  canonical = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|scfile-evil|${tmp.id}|${badKey}|||||${ts}`;
  sig = await signCanonical(founderIdent.privateKey, canonical);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: 'scfile-evil',
      folder_id: tmp.id, name: 'evil.bin',
      mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: badKey, storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertJsonContentType(res, 'commit bad key');
  assertEq(res.status, 400, 'commit bad key status');
  assertEq((await res.json()).error, 'storage_key_space_mismatch', 'storage_key_space_mismatch error');
  console.log('  ✓ Negativ: Storage-Key-Space-Mismatch → 400');

  // ── 8) Provider-Chain pro Haus-Top-Ordner (1224b) ───────────────────────
  //
  // Top-Ordner anlegen → Chain-GET liefert Migration-Default (1 Eintrag).
  // PUT setzt 2-Eintrag-Chain → upload-url liefert 2 Kandidaten.

  let cts = Date.now();
  let ccanon = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|ChainTop||${cts}`;
  let csig = await signCanonical(founderIdent.privateKey, ccanon);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'ChainTop',
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, 'chain top folder create');
  const chainTop = (await res.json()).folder;

  // 8a) GET liefert Default-Chain (Server-Default, da kein space_storage_providers-Eintrag).
  res = await fetch(
    `${BASE}/space-cloud-folder/${chainTop.id}/providers?space_id=${encodeURIComponent(SPACE_ID)}`,
    { headers: { 'x-aregoland-id': FOUNDER } },
  );
  assertJsonContentType(res, 'GET chain initial');
  assertEq(res.status, 200, 'GET chain initial status');
  let chainBody = await res.json();
  assertEq(chainBody.providers.length, 1, 'initial chain has one entry');
  assertEq(chainBody.providers[0].provider, 'aregoland-hetzner', 'initial chain provider');
  console.log('  ✓ Space-Chain: Default sichtbar');

  // 8a2) PUT mit aregoland-hetzner → seit 1227b 400 (Endkunden-Auswahl gesperrt).
  cts = Date.now();
  {
    const badCsv = 'aregoland-hetzner';
    const badCanon = `space-cloud-folder-providers|${SPACE_ID}|${chainTop.id}|${FOUNDER}|${badCsv}|${cts}`;
    const badSig = await signCanonical(founderIdent.privateKey, badCanon);
    res = await fetch(`${BASE}/space-cloud-folder/${chainTop.id}/providers`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID,
        updated_by: FOUNDER,
        providers: [{ provider: 'aregoland-hetzner', config: {} }],
        signature: badSig, timestamp: cts,
      }),
    });
    assertEq(res.status, 400, 'PUT space chain hetzner-rejected status');
    assertEq((await res.json()).error, 'provider_not_accepted', 'PUT space chain hetzner-rejected error');
  }
  console.log('  ✓ 1227b: Space-PUT mit aregoland-hetzner → 400');

  // 8b) PUT setzt 2-Eintrag-Chain (custom-s3 mit leerer Config = Null-Adapter).
  cts = Date.now();
  const providerCsv = 'custom-s3,custom-s3';
  ccanon = `space-cloud-folder-providers|${SPACE_ID}|${chainTop.id}|${FOUNDER}|${providerCsv}|${cts}`;
  csig = await signCanonical(founderIdent.privateKey, ccanon);
  res = await fetch(`${BASE}/space-cloud-folder/${chainTop.id}/providers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID,
      updated_by: FOUNDER,
      providers: [
        { provider: 'custom-s3', config: {} },
        { provider: 'custom-s3', config: {} },
      ],
      signature: csig, timestamp: cts,
    }),
  });
  assertJsonContentType(res, 'PUT space chain');
  assertEq(res.status, 200, 'PUT space chain status');
  chainBody = await res.json();
  assertEq(chainBody.providers.length, 2, 'space chain has 2 entries after PUT');
  console.log('  ✓ Space-Chain: PUT setzt 2-Eintrag-Chain (custom-s3)');

  // 8b2) 266b Notriegel: Nicht-Gründer (gültige Eigen-Signatur) darf die
  //      Provider-Kette NICHT setzen → 403 not_space_founder.
  {
    cts = Date.now();
    const mCsv = 'custom-s3';
    const mCanon = `space-cloud-folder-providers|${SPACE_ID}|${chainTop.id}|${MEMBER}|${mCsv}|${cts}`;
    const mSig = await signCanonical(memberIdent.privateKey, mCanon);
    res = await fetch(`${BASE}/space-cloud-folder/${chainTop.id}/providers`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({
        space_id: SPACE_ID, updated_by: MEMBER,
        providers: [{ provider: 'custom-s3', config: {} }],
        signature: mSig, timestamp: cts,
      }),
    });
    assertEq(res.status, 403, 'PUT space chain non-founder status');
    assertEq((await res.json()).error, 'not_authorized_delegation', 'PUT space chain non-founder error');
  }
  console.log('  ✓ 418x: Nicht-Gründer ohne Nachweis kann Provider-Kette nicht setzen (403)');

  // 8c) upload-url liefert `candidates`.
  cts = Date.now();
  ccanon = `space-cloud-file-upload-url|${SPACE_ID}|${chainTop.id}|${FOUNDER}|${cts}`;
  csig = await signCanonical(founderIdent.privateKey, ccanon);
  res = await fetch(`${BASE}/space-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, folder_id: chainTop.id, requested_by: FOUNDER,
      mime_type: 'application/octet-stream',
      signature: csig, timestamp: cts,
    }),
  });
  const chainUpload = await res.json();
  if (res.status === 200) {
    assertTrue(Array.isArray(chainUpload.candidates), 'space candidates is array');
    assertEq(chainUpload.candidates.length, 2, 'space candidates count matches chain');
    console.log('  ✓ Space-Chain: upload-url liefert 2 Kandidaten');
  } else {
    assertEq(res.status, 500, 'space chain upload-url null-adapter status');
    console.log('  ✓ Space-Chain: upload-url Null-Adapter (Auth-Pfad ok)');
  }

  // 8d) Commit mit storage_provider akzeptiert + persistiert ihn.
  const fileChainId = `scfile-chain-${Date.now()}`;
  const storageKeyChain = `space-cloud/${SPACE_ID}/${fileChainId}`;
  cts = Date.now();
  ccanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${fileChainId}|${chainTop.id}|${storageKeyChain}||custom-s3|||${cts}`;
  csig = await signCanonical(founderIdent.privateKey, ccanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: fileChainId,
      folder_id: chainTop.id, name: 'chain.bin',
      mime_type: 'application/octet-stream', size_bytes: 8,
      storage_key: storageKeyChain, storage_provider: 'custom-s3',
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, 'space chain commit status');
  const committedChain = (await res.json()).file;
  assertEq(committedChain.storage_provider, 'custom-s3', 'space chain stored provider');
  console.log('  ✓ Space-Chain: Commit mit explizitem storage_provider');

  // 8e) Provider-Spoof: signiert mit leerem Slot, sendet aber konkreten Wert
  // → invalid_signature.
  const fileSpoofId = `scfile-spoof-prov-${Date.now()}`;
  const storageKeySpoof2 = `space-cloud/${SPACE_ID}/${fileSpoofId}`;
  cts = Date.now();
  ccanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${fileSpoofId}|${chainTop.id}|${storageKeySpoof2}|||||${cts}`;
  csig = await signCanonical(founderIdent.privateKey, ccanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: fileSpoofId,
      folder_id: chainTop.id, name: 'spoof2.bin',
      mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: storageKeySpoof2, storage_provider: 'custom-s3',
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 401, 'space commit provider-spoof status');
  assertEq((await res.json()).error, 'invalid_signature', 'space commit provider-spoof error');
  console.log('  ✓ Space-Chain: Provider-Spoof bei alter Signatur scheitert');

  // ── Block 9 — Aufgabe 1242: Papierkorb für Haus-Wolke ───────────────────
  console.log('\n[Block 9] 1242: Haus-Wolke Papierkorb');

  let tts = Date.now();
  let tcanon = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|Trash-Test||${tts}`;
  let tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'Trash-Test',
      parent_folder_id: null, signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242 space: top folder create status');
  const tTop = (await res.json()).folder;

  // Datei committen (Klartext-Pfad, mls_epoch = null).
  tts = Date.now();
  const tFileId = `scfile-trash-${tts}`;
  const tStorageKey = `space-cloud/${SPACE_ID}/${tFileId}`;
  tcanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${tFileId}|${tTop.id}|${tStorageKey}|||||${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: tFileId,
      folder_id: tTop.id, name: 'haus-trash.txt',
      mime_type: 'text/plain', size_bytes: 9,
      storage_key: tStorageKey, storage_provider: '',
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242 space: commit status');

  // Trash leer.
  res = await signedFileGet(founderIdent, '/space-cloud-file/trash',
    { space_id: SPACE_ID }, ['space-cloud-file-trash-list', SPACE_ID]);
  assertJsonContentType(res, '1242 space: trash empty');
  assertEq(res.status, 200, '1242 space: trash empty status');
  let tData = await res.json();
  assertEq(tData.files.length, 0, '1242 space: trash empty before delete');
  console.log('  ✓ 1242 space: Papierkorb leer vor Soft-Delete');

  // DELETE = Soft-Delete.
  tts = Date.now();
  tcanon = `space-cloud-file-delete|${SPACE_ID}|${tFileId}|${FOUNDER}|${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/${tFileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, deleted_by: FOUNDER,
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242 space: soft-delete status');
  const softBody = await res.json();
  assertTrue(typeof softBody.deleted_at === 'string', '1242 space: deleted_at in response');
  console.log('  ✓ 1242 space: Soft-Delete via DELETE');

  // Normale Liste leer.
  res = await signedFileGet(founderIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: tTop.id },
    ['space-cloud-file-list', SPACE_ID, tTop.id]);
  tData = await res.json();
  assertEq(tData.files.length, 0, '1242 space: file gone from normal list');
  console.log('  ✓ 1242 space: Normale Liste filtert');

  // Trash hat den Eintrag.
  res = await signedFileGet(founderIdent, '/space-cloud-file/trash',
    { space_id: SPACE_ID }, ['space-cloud-file-trash-list', SPACE_ID]);
  tData = await res.json();
  assertEq(tData.files.length, 1, '1242 space: file in trash');
  assertEq(tData.files[0].id, tFileId, '1242 space: trash file id matches');
  console.log('  ✓ 1242 space: Papierkorb zeigt Eintrag');

  // Restore.
  tts = Date.now();
  tcanon = `space-cloud-file-restore|${SPACE_ID}|${tFileId}|${FOUNDER}|${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/${tFileId}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, restored_by: FOUNDER,
      signature: tsig, timestamp: tts,
    }),
  });
  assertJsonContentType(res, '1242 space: restore');
  assertEq(res.status, 200, '1242 space: restore status');
  console.log('  ✓ 1242 space: Restore');

  res = await signedFileGet(founderIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: tTop.id },
    ['space-cloud-file-list', SPACE_ID, tTop.id]);
  tData = await res.json();
  assertEq(tData.files.length, 1, '1242 space: file back in normal list after restore');
  console.log('  ✓ 1242 space: Restore stellt in normaler Liste wieder her');

  // Wieder soft-deleten, dann Purge.
  tts = Date.now();
  tcanon = `space-cloud-file-delete|${SPACE_ID}|${tFileId}|${FOUNDER}|${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/${tFileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, deleted_by: FOUNDER,
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242 space: re-soft-delete');

  tts = Date.now();
  tcanon = `space-cloud-file-purge|${SPACE_ID}|${tFileId}|${FOUNDER}|${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/${tFileId}/purge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, purged_by: FOUNDER,
      signature: tsig, timestamp: tts,
    }),
  });
  assertJsonContentType(res, '1242 space: purge');
  assertEq(res.status, 200, '1242 space: purge status');
  console.log('  ✓ 1242 space: Purge');

  res = await signedFileGet(founderIdent, '/space-cloud-file/trash',
    { space_id: SPACE_ID }, ['space-cloud-file-trash-list', SPACE_ID]);
  tData = await res.json();
  assertEq(tData.files.length, 0, '1242 space: trash empty after purge');
  console.log('  ✓ 1242 space: Papierkorb leer nach Purge');

  // empty-trash mit weiterem Eintrag.
  tts = Date.now();
  const tFileId2 = `scfile-trash-${tts}-b`;
  const tStorageKey2 = `space-cloud/${SPACE_ID}/${tFileId2}`;
  tcanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${tFileId2}|${tTop.id}|${tStorageKey2}|||||${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: tFileId2,
      folder_id: tTop.id, name: 'haus-mass.txt',
      mime_type: 'text/plain', size_bytes: 3,
      storage_key: tStorageKey2, storage_provider: '',
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242 space: second commit');
  tts = Date.now();
  tcanon = `space-cloud-file-delete|${SPACE_ID}|${tFileId2}|${FOUNDER}|${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/${tFileId2}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, deleted_by: FOUNDER,
      signature: tsig, timestamp: tts,
    }),
  });
  assertEq(res.status, 200, '1242 space: second soft-delete');

  tts = Date.now();
  tcanon = `space-cloud-file-trash-empty|${SPACE_ID}|${FOUNDER}|${tts}`;
  tsig = await signCanonical(founderIdent.privateKey, tcanon);
  res = await fetch(`${BASE}/space-cloud-file/trash/empty`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, purged_by: FOUNDER,
      signature: tsig, timestamp: tts,
    }),
  });
  assertJsonContentType(res, '1242 space: trash/empty');
  assertEq(res.status, 200, '1242 space: trash/empty status');
  const sEmpty = await res.json();
  assertTrue(typeof sEmpty.purged === 'number' && sEmpty.purged >= 1, '1242 space: purged count');
  console.log('  ✓ 1242 space: trash/empty');

  // ── Block 10 — Aufgabe 1243: Versionierung Haus-Wolke (Card 10.17) ───────
  console.log('\n[Block 10] 1243: Haus-Wolke Versionierung');

  // Settings: GET initial 'all'.
  res = await fetch(`${BASE}/space-cloud-settings?space_id=${encodeURIComponent(SPACE_ID)}`, {
    headers: { 'x-aregoland-id': FOUNDER },
  });
  assertJsonContentType(res, '1243 space: settings GET');
  assertEq(res.status, 200, '1243 space: settings GET status');
  let sBody = await res.json();
  assertEq(sBody.default_retention_mode, 'all', '1243 space: default mode = all');
  console.log('  ✓ 1243 space: Default-Retention = all');

  // PUT count=2.
  let vts = Date.now();
  let vcanon = `space-cloud-settings|${SPACE_ID}|${FOUNDER}|count|2|${vts}`;
  let vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(`${BASE}/space-cloud-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, updated_by: FOUNDER,
      default_retention_mode: 'count', default_retention_value: 2,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 200, '1243 space: settings PUT count=2');
  console.log('  ✓ 1243 space: Default-Retention auf count=2');

  // Top-Ordner + Datei für Versions-Tests anlegen.
  vts = Date.now();
  vcanon = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|Ver-Top||${vts}`;
  vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'Ver-Top',
      parent_folder_id: null, signature: vsig, timestamp: vts,
    }),
  });
  const verTop = (await res.json()).folder;

  vts = Date.now();
  const verFileId = `cfile-ver-space-${vts}`;
  const verKey = `space-cloud/${SPACE_ID}/${verFileId}`;
  vcanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${verFileId}|${verTop.id}|${verKey}|||||${vts}`;
  vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, committed_by: FOUNDER, file_id: verFileId,
      folder_id: verTop.id, name: 'plan.txt', mime_type: 'text/plain',
      size_bytes: 100, storage_key: verKey, storage_provider: '',
      mls_epoch: null, signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 200, '1243 space: initial commit');

  // GET versions — leer.
  res = await signedFileGet(founderIdent, `/space-cloud-file/${verFileId}/versions`,
    { space_id: SPACE_ID },
    ['space-cloud-file-versions-list', SPACE_ID, verFileId]);
  assertJsonContentType(res, '1243 space: GET versions');
  assertEq(res.status, 200, '1243 space: GET versions status');
  let verBody = await res.json();
  assertEq(verBody.versions.length, 0, '1243 space: keine Versionen initial');
  assertEq(verBody.retention.source, 'default', '1243 space: retention default');
  assertEq(verBody.retention.mode, 'count', '1243 space: retention mode count');
  assertEq(verBody.retention.value, 2, '1243 space: retention value 2');
  console.log('  ✓ 1243 space: Versions-Liste leer + Default count=2');

  // 3 neue Versionen committen (count=2 lässt 2 alte stehen).
  let spaceVerCounter = 0;
  async function commitSpaceVersion(label) {
    spaceVerCounter += 1;
    const versionId = `cfilever-spc-smoke-${Date.now()}-${spaceVerCounter}`;
    const storageKey = `space-cloud/${SPACE_ID}/${verFileId}/v-${versionId}`;
    const ts = Date.now();
    const canon = `space-cloud-file-version-commit|${SPACE_ID}|${FOUNDER}|${verFileId}|${versionId}|${storageKey}||||${ts}`;
    const sig = await signCanonical(founderIdent.privateKey, canon);
    const r = await fetch(`${BASE}/space-cloud-file/${verFileId}/versions/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, committed_by: FOUNDER, version_id: versionId,
        storage_key: storageKey, mime_type: 'text/plain', size_bytes: 200,
        storage_provider: '', mls_epoch: null,
        signature: sig, timestamp: ts,
      }),
    });
    assertEq(r.status, 200, `1243 space: ${label} version-commit`);
    return { versionId, storageKey };
  }

  await commitSpaceVersion('v2');
  await new Promise((r) => setTimeout(r, 25));
  await commitSpaceVersion('v3');
  await new Promise((r) => setTimeout(r, 25));
  await commitSpaceVersion('v4');

  res = await signedFileGet(founderIdent, `/space-cloud-file/${verFileId}/versions`,
    { space_id: SPACE_ID },
    ['space-cloud-file-versions-list', SPACE_ID, verFileId]);
  verBody = await res.json();
  assertEq(verBody.versions.length, 2, '1243 space: count=2 hält 2 alte');
  console.log('  ✓ 1243 space: Retention-Cleanup auf 2 Versionen');

  // Restore der letzten (ältesten verbleibenden) Version.
  const oldestVid = verBody.versions[verBody.versions.length - 1].id;
  vts = Date.now();
  vcanon = `space-cloud-file-version-restore|${SPACE_ID}|${verFileId}|${oldestVid}|${FOUNDER}|${vts}`;
  vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(
    `${BASE}/space-cloud-file/${verFileId}/versions/${oldestVid}/restore`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, restored_by: FOUNDER,
        signature: vsig, timestamp: vts,
      }),
    },
  );
  assertEq(res.status, 200, '1243 space: restore status');
  console.log('  ✓ 1243 space: Version-Restore');

  // Versions-Liste nach Restore: 2 Versionen (count-Retention räumt).
  res = await signedFileGet(founderIdent, `/space-cloud-file/${verFileId}/versions`,
    { space_id: SPACE_ID },
    ['space-cloud-file-versions-list', SPACE_ID, verFileId]);
  verBody = await res.json();
  assertEq(verBody.versions.length, 2, '1243 space: nach restore 2 alte');
  assertTrue(!verBody.versions.some((v) => v.id === oldestVid), '1243 space: restored weg aus Versions');

  // Einzelne Version DELETE.
  const someVid = verBody.versions[0].id;
  vts = Date.now();
  vcanon = `space-cloud-file-version-delete|${SPACE_ID}|${verFileId}|${someVid}|${FOUNDER}|${vts}`;
  vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(
    `${BASE}/space-cloud-file/${verFileId}/versions/${someVid}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, deleted_by: FOUNDER,
        signature: vsig, timestamp: vts,
      }),
    },
  );
  assertEq(res.status, 200, '1243 space: version-delete');
  console.log('  ✓ 1243 space: Einzelne Version gelöscht');

  // Per-Datei-Retention setzen.
  vts = Date.now();
  vcanon = `space-cloud-file-retention|${SPACE_ID}|${verFileId}|${FOUNDER}|days|7|${vts}`;
  vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(
    `${BASE}/space-cloud-file/${verFileId}/retention`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, updated_by: FOUNDER,
        retention_mode: 'days', retention_value: 7,
        signature: vsig, timestamp: vts,
      }),
    },
  );
  assertEq(res.status, 200, '1243 space: retention days=7 status');
  res = await signedFileGet(founderIdent, `/space-cloud-file/${verFileId}/versions`,
    { space_id: SPACE_ID },
    ['space-cloud-file-versions-list', SPACE_ID, verFileId]);
  verBody = await res.json();
  assertEq(verBody.retention.source, 'file', '1243 space: retention source = file');
  assertEq(verBody.retention.mode, 'days', '1243 space: retention mode = days');
  assertEq(verBody.retention.value, 7, '1243 space: retention value = 7');
  console.log('  ✓ 1243 space: Per-Datei-Retention');

  // Negativ — restore mit falscher Signatur.
  vts = Date.now();
  vcanon = `space-cloud-file-version-restore|${SPACE_ID}|nope|${oldestVid}|${FOUNDER}|${vts}`;
  vsig = await signCanonical(founderIdent.privateKey, vcanon);
  res = await fetch(
    `${BASE}/space-cloud-file/${verFileId}/versions/${oldestVid}/restore`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, restored_by: FOUNDER,
        signature: vsig, timestamp: vts,
      }),
    },
  );
  assertEq(res.status, 401, '1243 space: restore wrong-signature → 401');
  console.log('  ✓ 1243 space: Negativ-Pfad invalid_signature');

  // ── Block 11 — Aufgabe 1253a: Tags pro Haus-Wolke-Datei ─────────────────────
  console.log('\n[Block 11] 1253a: Tags pro Haus-Wolke-Datei');

  // Top-Ordner anlegen.
  let ttts = Date.now();
  let ttcanon = `space-cloud-folder-create|${SPACE_ID}|${FOUNDER}|Tags-Haus||${ttts}`;
  let ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, created_by: FOUNDER, name: 'Tags-Haus',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a space: folder create');
  const stagFolder = (await res.json()).folder;

  // Datei A
  const sfileA = `sctag-a-${Date.now()}`;
  const skeyA = `space-cloud/${SPACE_ID}/${sfileA}`;
  ttts = Date.now();
  ttcanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${sfileA}|${stagFolder.id}|${skeyA}|||||${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, file_id: sfileA, folder_id: stagFolder.id,
      name: 'mathe-aufgabe.pdf', mime_type: 'application/pdf', size_bytes: 4096,
      storage_key: skeyA, storage_provider: '', committed_by: FOUNDER,
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a space: file A commit');

  // Datei B
  const sfileB = `sctag-b-${Date.now()}`;
  const skeyB = `space-cloud/${SPACE_ID}/${sfileB}`;
  ttts = Date.now();
  ttcanon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${sfileB}|${stagFolder.id}|${skeyB}|||||${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, file_id: sfileB, folder_id: stagFolder.id,
      name: 'projekt.zip', mime_type: 'application/zip', size_bytes: 8192,
      storage_key: skeyB, storage_provider: '', committed_by: FOUNDER,
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a space: file B commit');
  console.log('  ✓ Zwei Haus-Wolke-Dateien zum Taggen vorbereitet');

  // 418x: Tag setzen ist eine Verwalter-Aktion — ein Mitglied OHNE Delegations-
  // Nachweis (gültige Eigen-Signatur) wird mit 403 not_authorized_delegation abgewiesen.
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${MEMBER}|schule|${ttts}`;
  ttsig = await signCanonical(memberIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: MEMBER, tag: 'schule',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 403, '1253a space: tag-add (member) blocked');
  assertEq((await res.json()).error, 'not_authorized_delegation', '1253a space: tag-add (member) error');
  console.log('  ✓ 418x: Mitglied ohne Nachweis kann keinen Tag setzen (403)');

  // Tag 'schule' durch den Gründer setzen (Basis für den Rest des Tests).
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${FOUNDER}|schule|${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: FOUNDER, tag: 'schule',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertJsonContentType(res, '1253a space: POST tag');
  assertEq(res.status, 200, '1253a space: tag-add status');
  let tagBody = await res.json();
  assertEq(tagBody.tags.length, 1, '1253a space: ein Tag');
  console.log('  ✓ Tag durch Gründer gesetzt');

  // Zweiter Tag von Gründer.
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${FOUNDER}|wichtig|${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: FOUNDER, tag: 'wichtig',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a space: zweiter Tag');
  tagBody = await res.json();
  assertEq(tagBody.tags.length, 2, '1253a space: zwei Tags');
  console.log('  ✓ Zweiter Tag durch Gründer gesetzt');

  // GET listet beide Dateien mit Tag-Array (266j: gründer-signiert).
  res = await signedFileGet(founderIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: stagFolder.id },
    ['space-cloud-file-list', SPACE_ID, stagFolder.id]);
  assertEq(res.status, 200, '1253a space: GET list status');
  let listBody = await res.json();
  assertEq(listBody.files.length, 2, '1253a space: zwei Dateien');
  const slistA = listBody.files.find((f) => f.id === sfileA);
  const slistB = listBody.files.find((f) => f.id === sfileB);
  assertTrue(Array.isArray(slistA.tags) && slistA.tags.includes('schule') && slistA.tags.includes('wichtig'),
    '1253a space: Datei A hat beide Tags');
  assertEq(slistB.tags.length, 0, '1253a space: Datei B ohne Tags');
  console.log('  ✓ GET listet Tags pro Haus-Datei');

  // Filter ?tag=schule liefert nur Datei A (266j: gründer-signiert; der Tag
  // ist reiner Filter und nicht Teil des signierten Canonical).
  res = await signedFileGet(founderIdent, '/space-cloud-file',
    { space_id: SPACE_ID, folder_id: stagFolder.id, tag: 'schule' },
    ['space-cloud-file-list', SPACE_ID, stagFolder.id]);
  assertEq(res.status, 200, '1253a space: tag-filter status');
  listBody = await res.json();
  assertEq(listBody.files.length, 1, '1253a space: Filter liefert nur eine Datei');
  assertEq(listBody.files[0].id, sfileA, '1253a space: Filter-Datei ist A');
  console.log('  ✓ Filter ?tag=… in Haus-Wolke');

  // DELETE Tag — 266j: Gründer-Aktion (Mitglied wäre 403, siehe oben).
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-remove|${SPACE_ID}|${sfileA}|${FOUNDER}|schule|${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag/${encodeURIComponent('schule')}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: FOUNDER,
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertJsonContentType(res, '1253a space: DELETE tag');
  assertEq(res.status, 200, '1253a space: DELETE tag status');
  tagBody = await res.json();
  assertEq(tagBody.tags.length, 1, '1253a space: ein Tag nach DELETE');
  assertEq(tagBody.tags[0], 'wichtig', '1253a space: Rest-Tag');
  console.log('  ✓ DELETE Tag in Haus-Wolke');

  // Negativ — leerer Tag → 400.
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${FOUNDER}||${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: FOUNDER, tag: '   ',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 400, '1253a space: leerer Tag → 400');
  console.log('  ✓ Leerer Tag → 400');

  // Negativ — falsche Signatur → 401.
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${FOUNDER}|abc|${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: FOUNDER, tag: 'andererwert',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 401, '1253a space: falsche Signatur → 401');
  console.log('  ✓ Falsche Signatur → 401');

  // Negativ — Caller ungleich tagged_by → 401.
  ttts = Date.now();
  ttcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${FOUNDER}|abc|${ttts}`;
  ttsig = await signCanonical(founderIdent.privateKey, ttcanon);
  res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
    body: JSON.stringify({
      space_id: SPACE_ID, tagged_by: FOUNDER, tag: 'abc',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 401, '1253a space: Caller-Mismatch → 401');
  console.log('  ✓ Caller-Mismatch → 401');

  // ── Block 12: 418x Delegation der Verwalter-Aktionen ─────────────────────
  // Ein Mitglied mit gültigem, gründer-signiertem manage-Nachweis darf die
  // zerstörerischen Aktionen ausführen; ohne / abgelaufen / falsches Haus /
  // falsche Aktor-Signatur / EUDI-Bann wird abgewiesen. Stellvertretend über
  // tag-add (manage-Superset deckt es). Reihenfolge fail-closed: Aktor-Signatur
  // → Bann → Gründer-ODER-Delegation.
  console.log('\n[Block 12] 418x: Delegation der Verwalter-Aktionen');

  // 12a) Gültiger Grant → Mitglied darf taggen (200).
  {
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    const dts = Date.now();
    const dcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${MEMBER}|deleg|${dts}`;
    const dsig = await signCanonical(memberIdent.privateKey, dcanon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, tagged_by: MEMBER, tag: 'deleg', signature: dsig, timestamp: dts, delegation: grant }),
    });
    assertEq(res.status, 200, '418x: delegierter tag-add status');
    console.log('  ✓ 418x: Delegierter mit gültigem Nachweis darf taggen (200)');
  }

  // 12b) Abgelaufener Grant → 403 not_authorized_delegation.
  {
    const past = Date.now() - 10 * 86400000;
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER, { issued_at: past - 86400000, expires_at: past });
    const dts = Date.now();
    const dcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${MEMBER}|deleg2|${dts}`;
    const dsig = await signCanonical(memberIdent.privateKey, dcanon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, tagged_by: MEMBER, tag: 'deleg2', signature: dsig, timestamp: dts, delegation: grant }),
    });
    assertEq(res.status, 403, '418x: abgelaufener Grant status');
    assertEq((await res.json()).error, 'not_authorized_delegation', '418x: abgelaufener Grant error');
    console.log('  ✓ 418x: Abgelaufener Nachweis abgewiesen (403)');
  }

  // 12c) Grant für ein ANDERES Haus → 403 (grant.space_id passt nicht).
  {
    const grant = await makeManageGrant(founderIdent, 'space-cloud-smoke-OTHER', MEMBER);
    const dts = Date.now();
    const dcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${MEMBER}|deleg3|${dts}`;
    const dsig = await signCanonical(memberIdent.privateKey, dcanon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, tagged_by: MEMBER, tag: 'deleg3', signature: dsig, timestamp: dts, delegation: grant }),
    });
    assertEq(res.status, 403, '418x: Fremd-Haus-Grant status');
    assertEq((await res.json()).error, 'not_authorized_delegation', '418x: Fremd-Haus-Grant error');
    console.log('  ✓ 418x: Grant für anderes Haus abgewiesen (403)');
  }

  // 12d) Gültiger Grant, aber falsche Aktor-Signatur → 401 (Signatur VOR Delegation).
  // Signatur über einen anderen Tag-Wert ('WRONG') als der Body trägt ('deleg4').
  {
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    const dts = Date.now();
    const wrongCanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${MEMBER}|WRONG|${dts}`;
    const dsig = await signCanonical(memberIdent.privateKey, wrongCanon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, tagged_by: MEMBER, tag: 'deleg4', signature: dsig, timestamp: dts, delegation: grant }),
    });
    assertEq(res.status, 401, '418x: gültiger Grant + falsche Aktor-Signatur status');
    console.log('  ✓ 418x: Gültiger Grant rettet falsche Aktor-Signatur nicht (401)');
  }

  // 12e) Delegierter aber EUDI-gebannt → 403 space_banned (Bann sticht den Nachweis).
  {
    let bts = Date.now();
    let bsig = await signCanonical(founderIdent.privateKey, `space-ban-set|${FOUNDER}|${SPACE_ID}|${MEMBER}|${bts}`);
    res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({ space_id: SPACE_ID, device_id: MEMBER, set_by: FOUNDER, reason: 'smoke-deleg', signature: bsig, timestamp: bts, set_by_public_key_jwk: founderIdent.publicKeyJwk }),
    });
    assertEq(res.status, 200, '418x: ban set status');
    const banId = (await res.json()).ban.id;

    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    const dts = Date.now();
    const dcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${MEMBER}|deleg5|${dts}`;
    const dsig = await signCanonical(memberIdent.privateKey, dcanon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, tagged_by: MEMBER, tag: 'deleg5', signature: dsig, timestamp: dts, delegation: grant }),
    });
    assertEq(res.status, 403, '418x: delegiert aber gebannt status');
    assertEq((await res.json()).error, 'space_banned', '418x: delegiert aber gebannt error');
    console.log('  ✓ 418x: EUDI-Bann sticht den Nachweis (403 space_banned)');

    bts = Date.now();
    bsig = await signCanonical(founderIdent.privateKey, `space-ban-revoke|${FOUNDER}|${banId}|${bts}`);
    res = await fetch(`${BASE}/space-ban/${banId}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({ revoked_by: FOUNDER, signature: bsig, timestamp: bts, revoked_by_public_key_jwk: founderIdent.publicKeyJwk }),
    });
    assertEq(res.status, 200, '418x: ban revoke status');
  }

  // 12f) Gründer selbst braucht keinen Grant — darf weiter ohne delegation taggen (200).
  {
    const dts = Date.now();
    const dcanon = `space-cloud-file-tag-add|${SPACE_ID}|${sfileA}|${FOUNDER}|founderok|${dts}`;
    const dsig = await signCanonical(founderIdent.privateKey, dcanon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({ space_id: SPACE_ID, tagged_by: FOUNDER, tag: 'founderok', signature: dsig, timestamp: dts }),
    });
    assertEq(res.status, 200, '418x: Gründer ohne Grant status');
    console.log('  ✓ 418x: Gründer darf weiterhin ohne Nachweis (200)');
  }

  // ── Block 13: 418ac Delegation der vier nachgezogenen Verwalter-Aktionen ──
  // purge, deletable-after (PATCH), version-restore, delete-request-decide
  // wurden von nur-Gründer auf denselben authorizeSpaceManageAction-Helfer
  // gehoben. Hier der Wiring-Beweis pro Endpunkt: Mitglied OHNE Nachweis → 403
  // not_authorized_delegation (Riegel läuft über den manage-Helfer); Mitglied
  // MIT gültigem Nachweis → die Aktion (oder, bei Dummy-Ziel, 404 statt 403 →
  // Auth ist durch). Die Quer-Fälle (abgelaufen/Fremd-Haus/Bann/Signatur-
  // Reihenfolge) deckt Block 12 über den gemeinsamen Helfer ab.
  console.log('\n[Block 13] 418ac: Delegation purge/deletable-after/version-restore/decide');

  // 13a) deletable-after auf der echten Datei A.
  {
    // Mitglied OHNE Nachweis → 403.
    let ts = Date.now();
    let canon = `space-cloud-file-deletable-after|${SPACE_ID}|${sfileA}|${MEMBER}||${ts}`;
    let sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/deletable-after`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, updated_by: MEMBER, deletable_after: null, signature: sig, timestamp: ts }),
    });
    assertEq(res.status, 403, '418ac: deletable-after ohne Nachweis status');
    assertEq((await res.json()).error, 'not_authorized_delegation', '418ac: deletable-after ohne Nachweis error');

    // Mitglied MIT Nachweis → 200.
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    ts = Date.now();
    canon = `space-cloud-file-deletable-after|${SPACE_ID}|${sfileA}|${MEMBER}||${ts}`;
    sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileA}/deletable-after`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, updated_by: MEMBER, deletable_after: null, signature: sig, timestamp: ts, delegation: grant }),
    });
    assertEq(res.status, 200, '418ac: deletable-after mit Nachweis status');
    console.log('  ✓ 418ac: deletable-after — ohne Nachweis 403, mit Nachweis 200');
  }

  // 13b) purge auf einer frisch in den Papierkorb gelegten Datei.
  {
    const sfileC = `scdeleg-c-${Date.now()}`;
    const skeyC = `space-cloud/${SPACE_ID}/${sfileC}`;
    let ts = Date.now();
    let canon = `space-cloud-file-commit|${SPACE_ID}|${FOUNDER}|${sfileC}|${stagFolder.id}|${skeyC}|||||${ts}`;
    let sig = await signCanonical(founderIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, file_id: sfileC, folder_id: stagFolder.id,
        name: 'weg.pdf', mime_type: 'application/pdf', size_bytes: 1024,
        storage_key: skeyC, storage_provider: '', committed_by: FOUNDER,
        signature: sig, timestamp: ts,
      }),
    });
    assertEq(res.status, 200, '418ac: purge-Setup commit');
    // Founder soft-delete → Papierkorb.
    ts = Date.now();
    canon = `space-cloud-file-delete|${SPACE_ID}|${sfileC}|${FOUNDER}|${ts}`;
    sig = await signCanonical(founderIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileC}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({ space_id: SPACE_ID, deleted_by: FOUNDER, signature: sig, timestamp: ts }),
    });
    assertEq(res.status, 200, '418ac: purge-Setup soft-delete');

    // Mitglied OHNE Nachweis → 403 (Datei bleibt im Papierkorb).
    ts = Date.now();
    canon = `space-cloud-file-purge|${SPACE_ID}|${sfileC}|${MEMBER}|${ts}`;
    sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileC}/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, purged_by: MEMBER, signature: sig, timestamp: ts }),
    });
    assertEq(res.status, 403, '418ac: purge ohne Nachweis status');
    assertEq((await res.json()).error, 'not_authorized_delegation', '418ac: purge ohne Nachweis error');

    // Mitglied MIT Nachweis → 200.
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    ts = Date.now();
    canon = `space-cloud-file-purge|${SPACE_ID}|${sfileC}|${MEMBER}|${ts}`;
    sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${sfileC}/purge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, purged_by: MEMBER, signature: sig, timestamp: ts, delegation: grant }),
    });
    assertEq(res.status, 200, '418ac: purge mit Nachweis status');
    console.log('  ✓ 418ac: purge — ohne Nachweis 403, mit Nachweis 200');
  }

  // 13c) version-restore — Auth-Wiring über ein Dummy-Ziel (Auth läuft VOR dem
  // Datei-/Versions-Lookup): ohne Nachweis 403, mit Nachweis 404 (Auth durch).
  {
    const dummyFile = `scdeleg-nofile-${Date.now()}`;
    const dummyVer = `scdeleg-nover-${Date.now()}`;
    // Ohne Nachweis → 403.
    let ts = Date.now();
    let canon = `space-cloud-file-version-restore|${SPACE_ID}|${dummyFile}|${dummyVer}|${MEMBER}|${ts}`;
    let sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${dummyFile}/versions/${dummyVer}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, restored_by: MEMBER, signature: sig, timestamp: ts }),
    });
    assertEq(res.status, 403, '418ac: version-restore ohne Nachweis status');
    assertEq((await res.json()).error, 'not_authorized_delegation', '418ac: version-restore ohne Nachweis error');
    // Mit Nachweis → 404 file_not_found (Auth ist durch, nur das Ziel fehlt).
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    ts = Date.now();
    canon = `space-cloud-file-version-restore|${SPACE_ID}|${dummyFile}|${dummyVer}|${MEMBER}|${ts}`;
    sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/${dummyFile}/versions/${dummyVer}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, restored_by: MEMBER, signature: sig, timestamp: ts, delegation: grant }),
    });
    assertEq(res.status, 404, '418ac: version-restore mit Nachweis → 404 (Auth durch)');
    console.log('  ✓ 418ac: version-restore — ohne Nachweis 403, mit Nachweis Auth durch (404)');
  }

  // 13d) delete-request-decide — Auth-Wiring über eine Dummy-Anfrage-ID (Auth
  // läuft VOR dem Anfrage-Lookup): ohne Nachweis 403, mit Nachweis 404.
  {
    const dummyReq = `dreq-nope-${Date.now()}`;
    // Ohne Nachweis → 403.
    let ts = Date.now();
    let canon = `space-cloud-file-delete-request-decide|${dummyReq}|${MEMBER}|reject||${ts}`;
    let sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/delete-request/${dummyReq}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, decided_by: MEMBER, decision: 'reject', reason: '', signature: sig, timestamp: ts }),
    });
    assertEq(res.status, 403, '418ac: decide ohne Nachweis status');
    assertEq((await res.json()).error, 'not_authorized_delegation', '418ac: decide ohne Nachweis error');
    // Mit Nachweis → 404 request_not_found (Auth ist durch).
    const grant = await makeManageGrant(founderIdent, SPACE_ID, MEMBER);
    ts = Date.now();
    canon = `space-cloud-file-delete-request-decide|${dummyReq}|${MEMBER}|reject||${ts}`;
    sig = await signCanonical(memberIdent.privateKey, canon);
    res = await fetch(`${BASE}/space-cloud-file/delete-request/${dummyReq}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER },
      body: JSON.stringify({ space_id: SPACE_ID, decided_by: MEMBER, decision: 'reject', reason: '', signature: sig, timestamp: ts, delegation: grant }),
    });
    assertEq(res.status, 404, '418ac: decide mit Nachweis → 404 (Auth durch)');
    assertEq((await res.json()).error, 'request_not_found', '418ac: decide mit Nachweis error');
    console.log('  ✓ 418ac: decide — ohne Nachweis 403, mit Nachweis Auth durch (404)');
  }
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
