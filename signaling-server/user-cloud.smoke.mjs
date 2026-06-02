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
import { WebSocket } from 'ws';
import { makeIdentity, signIdentityLink } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-user-cloud-smoke.db';
const TEST_PORT = '33742';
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

// Selbst-zertifizierende Identität: die Aregoland-ID ist der SHA-256-
// Fingerabdruck des rohen Public-Key-Punkts (erste 6 Bytes, AC-XXXX-XXXXXXXX) —
// Spiegelbild von deriveAregolandIdFromJwk in server.js. Nötig, damit der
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
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const id = `AC-${toHex(hash.slice(0, 2))}-${toHex(hash.slice(2, 6))}`;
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

// Server-Side `verifyEcdsaSignature` liest aus `user_directory`. Wir tragen
// den Pubkey via WS-Auth ein (Pattern wie space-node smoke 1217b/1220b).
// Aufgabe 288: Der Verzeichnis-/Anker-Schlüssel wird NUR mit Eigentümer-Nachweis
// gesetzt — die `auth`-Nachricht muss eine ECDSA-Signatur über `<id>auth<ts>`
// mitschicken (287-Handshake, identisch zu signWsAuth in test-child-identity.mjs).
// Ohne sie bleibt authOwner=false und der Pubkey landet nie im Verzeichnis,
// womit jede spätere Signaturprüfung 401 liefert.
async function registerUserPubkey(identity) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const timestamp = Date.now();
  const signature = await signCanonical(identity.privateKey, `${identity.id}auth${timestamp}`);
  ws.send(JSON.stringify({
    type: 'auth',
    aregolandId: identity.id,
    publicKeyJwk: identity.publicKeyJwk,
    signature,
    timestamp,
  }));
  await new Promise((r) => setTimeout(r, 300));
  ws.close();
  await new Promise((r) => setTimeout(r, 100));
}

async function run() {
  await waitForReady();

  const ownerIdentity = await generateIdentity();
  const strangerIdentity = await generateIdentity();
  // Self-zertifizierende IDs (Fingerabdruck des jeweiligen Schlüssels), damit der
  // WS-auth-Handshake den Pubkey ins user_directory schreiben darf (288).
  const OWNER = ownerIdentity.id;
  const STRANGER = strangerIdentity.id;
  await registerUserPubkey(ownerIdentity);
  await registerUserPubkey(strangerIdentity);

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
  assertEq(top.storage_provider, 'aregoland-hetzner', 'top folder default provider');
  console.log('  ✓ Top-Ordner anlegen');

  // ── 1b) GET listet Top-Ebene ────────────────────────────────────────────
  res = await fetch(`${BASE}/user-cloud-folder`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET top folders');
  assertEq(res.status, 200, 'GET top folders status');
  let data = await res.json();
  assertEq(data.folders.length, 1, 'one top folder');
  assertEq(data.folders[0].name, 'Fotos', 'top folder name');
  console.log('  ✓ Top-Ebene listen');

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
  assertEq(sub.storage_provider, 'aregoland-hetzner', 'subfolder inherits provider');
  console.log('  ✓ Unterordner anlegen (Provider geerbt)');

  // GET pro Eltern-Ordner
  res = await fetch(`${BASE}/user-cloud-folder?parent=${encodeURIComponent(top.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  data = await res.json();
  assertEq(data.folders.length, 1, 'one child');
  assertEq(data.folders[0].id, sub.id, 'child id');
  console.log('  ✓ Liste pro Eltern-Ordner');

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
  // Null-Adapter (S3_BUCKET leer) → 500 mit `upload_url_failed`. Wir prüfen
  // den Pfad bis zum Adapter — Auth war erfolgreich.
  const uploadResp = await res.json();
  if (res.status === 500) {
    assertEq(uploadResp.error, 'upload_url_failed', 'upload-url null-adapter path');
    console.log('  ✓ Upload-URL (Null-Adapter — Auth-Pfad ok)');
    // Wir können dann nicht weiter testen mit echtem Upload. Wir simulieren
    // den Pfad mit einem direkten DB-Eintrag via einem 2. Endpoint? Nein —
    // wir testen commit + download-url separat mit einem manuellen storage_key.
  } else {
    assertEq(res.status, 200, 'upload-url status');
    assertTrue(typeof uploadResp.upload_url === 'string', 'upload_url string');
  }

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

  // GET Datei-Liste
  res = await fetch(`${BASE}/user-cloud-file?folder_id=${encodeURIComponent(sub.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET files');
  assertEq(res.status, 200, 'GET files status');
  data = await res.json();
  assertEq(data.files.length, 1, 'one file');
  assertEq(data.files[0].name, 'urlaub.jpg', 'file name');
  console.log('  ✓ Datei-Liste');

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

  // ── 4b) Aufgabe 1229a — Datei-Signaturen (Card 10.8) ────────────────────
  // Foundation der EUDI-QES-Schicht: Aregoland-ECDSA signiert über Datei-
  // Hash, Server berechnet Pseudo-EUDI-Hash und legt Eintrag ab.
  {
    // Liste vor dem Signieren — leer.
    let listRes = await fetch(
      `${BASE}/file-signature?owner_type=user&owner_id=${encodeURIComponent(OWNER)}&file_id=${encodeURIComponent(fileId)}`,
      { headers: { 'x-aregoland-id': OWNER } },
    );
    assertJsonContentType(listRes, 'GET file-signature (empty)');
    assertEq(listRes.status, 200, 'GET file-signature status');
    assertEq((await listRes.json()).signatures.length, 0, 'no signatures yet');

    // Datei-Hash (Klartext-Bytes, Client-seitig erzeugt).
    const fileBytes = new TextEncoder().encode('hallo signatur');
    const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', fileBytes);
    const fileHash = Buffer.from(hashBuf).toString('base64');
    const signatureFormat = 'detached';

    // POST /file-signature.
    let signTs = Date.now();
    let signCanon = `file-sign|user|${OWNER}|${fileId}|${OWNER}|${fileHash}|${signatureFormat}|${signTs}`;
    let signSig = await signCanonical(ownerIdentity.privateKey, signCanon);
    let signRes = await fetch(`${BASE}/file-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        owner_type: 'user', owner_id: OWNER, file_id: fileId,
        signer_aregoland_id: OWNER, signature_format: signatureFormat,
        file_hash: fileHash, signature: signSig, timestamp: signTs,
      }),
    });
    assertJsonContentType(signRes, 'POST file-signature');
    assertEq(signRes.status, 200, 'POST file-signature status');
    const signedBody = await signRes.json();
    assertTrue(signedBody.signature && signedBody.signature.id.startsWith('fsig-'),
      'signature.id format');
    assertEq(signedBody.signature.eudi_hash_status, 'aregoland_stub',
      'eudi_hash_status stub');
    assertTrue(typeof signedBody.signature.eudi_hash === 'string'
      && signedBody.signature.eudi_hash.length > 0, 'eudi_hash present');
    assertEq(signedBody.signature.signature_format, 'detached', 'format stored');
    console.log('  ✓ Datei signieren (EUDI-Hash-Stub)');

    // Auth-Negativ: falsche Signatur → 401.
    let badRes = await fetch(`${BASE}/file-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        owner_type: 'user', owner_id: OWNER, file_id: fileId,
        signer_aregoland_id: OWNER, signature_format: signatureFormat,
        file_hash: fileHash, signature: 'AAAA', timestamp: Date.now(),
      }),
    });
    assertEq(badRes.status, 401, 'invalid sig → 401');
    console.log('  ✓ Auth-Negativ: falsche Signatur → 401');

    // Auth-Negativ: signer != caller → 401.
    let signerMismatchTs = Date.now();
    let signerMismatchCanon = `file-sign|user|${OWNER}|${fileId}|${OWNER}|${fileHash}|${signatureFormat}|${signerMismatchTs}`;
    let signerMismatchSig = await signCanonical(ownerIdentity.privateKey, signerMismatchCanon);
    let mmRes = await fetch(`${BASE}/file-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
      body: JSON.stringify({
        owner_type: 'user', owner_id: OWNER, file_id: fileId,
        signer_aregoland_id: OWNER, signature_format: signatureFormat,
        file_hash: fileHash, signature: signerMismatchSig, timestamp: signerMismatchTs,
      }),
    });
    assertEq(mmRes.status, 401, 'signer_mismatch → 401');
    console.log('  ✓ Auth-Negativ: signer != caller → 401');

    // Auth-Negativ: User-Owner-Pfad muss vom Eigentümer signiert sein.
    let strangerSignTs = Date.now();
    let strangerSignCanon = `file-sign|user|${OWNER}|${fileId}|${STRANGER}|${fileHash}|${signatureFormat}|${strangerSignTs}`;
    let strangerSignSig = await signCanonical(strangerIdentity.privateKey, strangerSignCanon);
    let strangerRes = await fetch(`${BASE}/file-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
      body: JSON.stringify({
        owner_type: 'user', owner_id: OWNER, file_id: fileId,
        signer_aregoland_id: STRANGER, signature_format: signatureFormat,
        file_hash: fileHash, signature: strangerSignSig, timestamp: strangerSignTs,
      }),
    });
    assertEq(strangerRes.status, 401, 'user_owner_must_sign → 401');
    console.log('  ✓ Auth-Negativ: Fremder darf Nutzer-Wolke-Datei nicht signieren');

    // GET-Liste — jetzt ein Eintrag.
    listRes = await fetch(
      `${BASE}/file-signature?owner_type=user&owner_id=${encodeURIComponent(OWNER)}&file_id=${encodeURIComponent(fileId)}`,
      { headers: { 'x-aregoland-id': OWNER } },
    );
    assertJsonContentType(listRes, 'GET file-signature (after sign)');
    const listAfter = await listRes.json();
    assertEq(listAfter.signatures.length, 1, 'one signature listed');
    assertEq(listAfter.signatures[0].signer_aregoland_id, OWNER, 'signer in list');
    console.log('  ✓ Signaturen listen');

    // GET .sig-Blob.
    const sigId = signedBody.signature.id;
    let blobRes = await fetch(`${BASE}/file-signature/${encodeURIComponent(sigId)}/blob`, {
      headers: { 'x-aregoland-id': OWNER },
    });
    assertJsonContentType(blobRes, 'GET /file-signature/:id/blob');
    const blob = await blobRes.json();
    assertEq(blob.format, 'aregoland-detached-sig/v1', 'detached blob format marker');
    assertEq(blob.signature_id, sigId, 'blob signature_id matches');
    assertEq(blob.file_hash, fileHash, 'blob hash matches');
    // 1248b: Public-Key muss im Blob sein, damit die öffentliche Verifier-Seite
    // (aregoland.eu/signatur-pruefen) komplett ohne Aregoland-API-Zugriff prüfen kann.
    assertEq(typeof blob.signer_public_key_jwk, 'object', 'blob has signer_public_key_jwk object');
    assertEq(blob.signer_public_key_jwk?.kty, 'EC', 'signer_public_key_jwk is EC key');
    assertEq(blob.signer_public_key_jwk?.crv, 'P-256', 'signer_public_key_jwk is P-256');
    console.log('  ✓ Detached-.sig-Blob holen (inkl. Public-Key 1248b)');

    // DELETE /file-signature — Signierer entfernt seine Signatur.
    let delTs = Date.now();
    let delCanon = `file-signature-delete|${sigId}|${OWNER}|${delTs}`;
    let delSig = await signCanonical(ownerIdentity.privateKey, delCanon);
    let delRes = await fetch(`${BASE}/file-signature/${encodeURIComponent(sigId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        signer_aregoland_id: OWNER, signature: delSig, timestamp: delTs,
      }),
    });
    assertJsonContentType(delRes, 'DELETE file-signature');
    assertEq(delRes.status, 200, 'DELETE file-signature status');
    console.log('  ✓ Signatur löschen');

    // GET-Liste — wieder leer.
    listRes = await fetch(
      `${BASE}/file-signature?owner_type=user&owner_id=${encodeURIComponent(OWNER)}&file_id=${encodeURIComponent(fileId)}`,
      { headers: { 'x-aregoland-id': OWNER } },
    );
    assertEq((await listRes.json()).signatures.length, 0, 'list empty after delete');
    console.log('  ✓ Liste leer nach Löschen');

    // Cleanup-Hook: nochmal signieren, dann Datei löschen → Signatur muss
    // automatisch mit weg. Hängt am DELETE /user-cloud-file unten (Step 5).
    let cleanupTs = Date.now();
    let cleanupCanon = `file-sign|user|${OWNER}|${fileId}|${OWNER}|${fileHash}|${signatureFormat}|${cleanupTs}`;
    let cleanupSig = await signCanonical(ownerIdentity.privateKey, cleanupCanon);
    await fetch(`${BASE}/file-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
      body: JSON.stringify({
        owner_type: 'user', owner_id: OWNER, file_id: fileId,
        signer_aregoland_id: OWNER, signature_format: signatureFormat,
        file_hash: fileHash, signature: cleanupSig, timestamp: cleanupTs,
      }),
    });
  }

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

  res = await fetch(`${BASE}/user-cloud-file?folder_id=${encodeURIComponent(sub.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  data = await res.json();
  assertEq(data.files.length, 0, 'file list empty after delete');
  console.log('  ✓ Liste leer nach Löschen');

  // 1229a + 1242: Soft-Delete behält Signaturen — sie sollen beim Restore
  // wieder gelten. Erst Purge räumt sie weg.
  {
    const sigListRes = await fetch(
      `${BASE}/file-signature?owner_type=user&owner_id=${encodeURIComponent(OWNER)}&file_id=${encodeURIComponent(fileId)}`,
      { headers: { 'x-aregoland-id': OWNER } },
    );
    const sigList = await sigListRes.json();
    assertEq(sigList.signatures.length, 1, 'signatures kept across soft-delete (1242)');
    console.log('  ✓ Signaturen bleiben beim Soft-Delete erhalten');
  }
  // Purge → Signaturen sollten jetzt weg sein.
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
    const sigListRes = await fetch(
      `${BASE}/file-signature?owner_type=user&owner_id=${encodeURIComponent(OWNER)}&file_id=${encodeURIComponent(fileId)}`,
      { headers: { 'x-aregoland-id': OWNER } },
    );
    const sigList = await sigListRes.json();
    assertEq(sigList.signatures.length, 0, 'signatures cleaned up with file purge');
    console.log('  ✓ Signatur-Cleanup beim Purge');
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
  data = await res.json();
  assertEq(data.deleted_folders, 2, 'cascade deletes 2 folders');
  // 1242: urlaub.jpg wurde im Block 5 endgültig gepurged — nur tree.bin
  // bleibt für den Cascade-Test.
  assertEq(data.deleted_files, 1, 'cascade deletes 1 file');
  console.log('  ✓ Kaskadierende Löschung (2 Ordner + 1 Datei)');

  res = await fetch(`${BASE}/user-cloud-folder`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  data = await res.json();
  assertEq(data.folders.length, 0, 'all top folders gone');
  console.log('  ✓ Wolke leer nach Subtree-Löschung');

  // ── 7) Auth-Negativ-Pfade ───────────────────────────────────────────────

  // 7a) kein Header → 401
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: OWNER, name: 'x', signature: 'AA==', timestamp: Date.now() }),
  });
  assertJsonContentType(res, 'POST no header');
  assertEq(res.status, 401, 'POST no header status');
  assertEq((await res.json()).error, 'aregoland_id_header_required', 'no header error');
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

  // 7e) Foreign-Header — Fremder lesen die Liste eines Owners (gefiltert,
  //     nicht 401 — aber Liste enthält nichts vom Owner).
  res = await fetch(`${BASE}/user-cloud-folder`, {
    headers: { 'x-aregoland-id': STRANGER },
  });
  assertEq(res.status, 200, 'stranger GET status');
  data = await res.json();
  assertEq(data.folders.length, 0, 'stranger sees no foreign data');
  console.log('  ✓ Negativ: Fremder sieht nichts vom Owner');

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
  // Migrierter Top-Ordner hat genau einen Eintrag (`aregoland-hetzner`,
  // Position 0) — der Server-interne Default-Provider aus 1217e bleibt
  // Migration-Default. Wir setzen die Chain dann auf zwei `custom-s3`-
  // Einträge (1224d-Protokoll-Adapter; mit leerer Config = Null-Adapter)
  // und prüfen das Chain-Verhalten.
  //
  // 1227b: `aregoland-hetzner` ist nicht mehr in `ACCEPTED_STORAGE_PROVIDERS`,
  // bleibt aber als Migration-Default und in `KNOWN_STORAGE_PROVIDERS`
  // (server-interner Adapter). PUT mit `aregoland-hetzner` muss 400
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

  // 8a) GET liefert Migration-Default-Chain (1 Eintrag, aregoland-hetzner).
  res = await fetch(`${BASE}/user-cloud-folder/${chainTop.id}/providers`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET chain initial');
  assertEq(res.status, 200, 'GET chain initial status');
  let chainBody = await res.json();
  assertEq(chainBody.providers.length, 1, 'initial chain has one entry');
  assertEq(chainBody.providers[0].provider, 'aregoland-hetzner', 'initial chain provider (migration default)');
  assertEq(chainBody.providers[0].position, 0, 'initial chain position');
  // 1227b: aregoland-hetzner NICHT in accepted (Endkunden-Sicht), aber Bestand bleibt.
  assertTrue(!chainBody.accepted_providers.includes('aregoland-hetzner'), 'accepted excludes hetzner (1227b)');
  assertTrue(chainBody.accepted_providers.includes('custom-s3'), 'accepted includes custom-s3');
  console.log('  ✓ Chain: Migration-Default sichtbar (1227b: hetzner internal-only)');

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

  // ── 11) Aufgabe 1226a: Gerät-Speicher-Modus + Replica-Bookkeeping ─────────
  //
  // Owner und Stranger sind als EUDI-Gruppe verknüpft, damit /identity/cloud-
  // device-mode greift. Wir testen:
  //  - Default-Modus pro Gerät (Hauptgerät='storage', Rest='mirror')
  //  - POST /identity/cloud-device-mode setzt Wert + listLinkedIdentities spiegelt
  //  - Validierung: ungültiger Modus → 400, Caller nicht verknüpft → 403
  //  - /user-cloud-file/commit erzeugt Replica-Eintrag für Commit-Caller
  //  - GET /user-cloud-file/replicas listet die Geräte mit Online-Status
  //  - POST /user-cloud-file/replica setzt 'dropped'-Status
  //  - DELETE der Datei räumt Replicas mit weg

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
      eudi_hash: EUDI, aregoland_id: DEV_A, target_aregoland_id: DEV_A, device_pubkey: '',
    }),
  });
  assertEq(res.status, 200, 'set DEV_A as main device');
  let linked = (await res.json()).linked_identities;
  const devARow = linked.find((d) => d.aregoland_id === DEV_A);
  const devBRow = linked.find((d) => d.aregoland_id === DEV_B);
  assertEq(devARow.cloud_device_mode, 'storage', 'DEV_A default mode storage (main)');
  assertEq(devBRow.cloud_device_mode, 'mirror', 'DEV_B default mode mirror (non-main)');
  console.log('  ✓ 1226a: Default-Modus pro Gerät (Hauptgerät=storage, Rest=mirror)');

  // 11a) Modus explizit setzen
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, aregoland_id: DEV_A, target_aregoland_id: DEV_B, mode: 'storage',
    }),
  });
  assertJsonContentType(res, 'cloud-device-mode set');
  assertEq(res.status, 200, 'set cloud-device-mode status');
  linked = (await res.json()).linked_identities;
  const devBNow = linked.find((d) => d.aregoland_id === DEV_B);
  assertEq(devBNow.cloud_device_mode, 'storage', 'DEV_B now storage');
  console.log('  ✓ 1226a: Modus-Wechsel via POST persistiert + Antwort spiegelt');

  // 11b) Ungültiger Modus → 400
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, aregoland_id: DEV_A, target_aregoland_id: DEV_B, mode: 'beides',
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
      eudi_hash: EUDI, aregoland_id: 'aid-foreign', target_aregoland_id: DEV_B, mode: 'mirror',
    }),
  });
  assertEq(res.status, 403, 'caller not linked → 403');
  console.log('  ✓ 1226a: Negativ — Caller nicht verknüpft → 403');

  // 11d) Commit erzeugt Replica-Eintrag für Caller (Datei in chainTop anlegen)
  const repFileId = `cfile-replica-${Date.now()}`;
  const repKey = `user-cloud/${OWNER}/${repFileId}`;
  cts = Date.now();
  ccanon = `cloud-file-commit|${OWNER}|${repFileId}|${chainTop.id}|${repKey}|||${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: repFileId, folder_id: chainTop.id,
      name: 'replica.bin', mime_type: 'application/octet-stream', size_bytes: 64,
      storage_key: repKey, storage_provider: '',
      signature: csig, timestamp: cts,
    }),
  });
  assertEq(res.status, 200, 'replica-commit status');

  res = await fetch(`${BASE}/user-cloud-file/replicas?file_id=${encodeURIComponent(repFileId)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET replicas');
  assertEq(res.status, 200, 'GET replicas status');
  let repBody = await res.json();
  assertEq(repBody.replicas.length, 1, 'one replica after commit');
  assertEq(repBody.replicas[0].aregoland_id, OWNER, 'replica is commit-caller');
  assertEq(repBody.replicas[0].status, 'cached', 'replica status cached');
  console.log('  ✓ 1226a: Commit erzeugt Replica-Eintrag für Caller');

  // 11e) POST /user-cloud-file/replica setzt 'dropped'
  res = await fetch(`${BASE}/user-cloud-file/replica`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, file_id: repFileId, status: 'dropped' }),
  });
  assertJsonContentType(res, 'POST replica drop');
  assertEq(res.status, 200, 'POST replica drop status');
  res = await fetch(`${BASE}/user-cloud-file/replicas?file_id=${encodeURIComponent(repFileId)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  repBody = await res.json();
  assertEq(repBody.replicas[0].status, 'dropped', 'replica now dropped');
  console.log('  ✓ 1226a: POST /replica setzt dropped-Status');

  // 11f) Negativ: ungültiger Status → 400
  res = await fetch(`${BASE}/user-cloud-file/replica`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, file_id: repFileId, status: 'maybe' }),
  });
  assertEq(res.status, 400, 'invalid replica status → 400');
  assertEq((await res.json()).error, 'status_must_be_cached_or_dropped', 'invalid status error');
  console.log('  ✓ 1226a: Negativ — invalider Replica-Status → 400');

  // 11g) Fremd-Replica-Versuch → 401 (owner_mismatch)
  res = await fetch(`${BASE}/user-cloud-file/replica`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
    body: JSON.stringify({ owner: OWNER, file_id: repFileId, status: 'cached' }),
  });
  assertEq(res.status, 401, 'foreign replica → 401');
  assertEq((await res.json()).error, 'owner_mismatch', 'owner_mismatch error');
  console.log('  ✓ 1226a: Negativ — Fremd-Replica-Versuch → 401');

  // 11g2) Aufgabe 275b: Modus-Wechsel auf 'mirror' droppt die Replica-Einträge
  // des Ziel-Geräts serverseitig. Sonst nennt der Offline-Lesepfad ein Gerät als
  // Daten-Halter, das nach dem clearOwnCache() gar nichts mehr hält.
  // Aufbau: Replica von OWNER auf 'cached' zurücksetzen, OWNER unter den EUDI-
  // Hash verknüpfen (damit er gültiges cloud-device-mode-Ziel ist), Modus von
  // DEV_A aus auf 'mirror' setzen, Replica muss 'dropped' sein.
  res = await fetch(`${BASE}/user-cloud-file/replica`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, file_id: repFileId, status: 'cached' }),
  });
  assertEq(res.status, 200, '275b: replica back to cached');
  res = await fetch(`${BASE}/identity/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signIdentityLink(
      { id: OWNER, priv: ownerIdentity.privateKey, jwk: ownerIdentity.publicKeyJwk },
      EUDI, { device_name: 'OwnerDev' },
    )),
  });
  assertEq(res.status, 200, '275b: link OWNER under EUDI');
  res = await fetch(`${BASE}/identity/cloud-device-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eudi_hash: EUDI, aregoland_id: DEV_A, target_aregoland_id: OWNER, mode: 'mirror',
    }),
  });
  assertEq(res.status, 200, '275b: set OWNER mode mirror');
  res = await fetch(`${BASE}/user-cloud-file/replicas?file_id=${encodeURIComponent(repFileId)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  repBody = await res.json();
  const ownerReplica = repBody.replicas.find((r) => r.aregoland_id === OWNER);
  assertEq(ownerReplica && ownerReplica.status, 'dropped', '275b: replica dropped after mode→mirror');
  console.log('  ✓ 275b: Modus-Wechsel auf mirror droppt Replica-Einträge des Geräts');

  // 11h) DELETE = Soft-Delete (1242): Datei landet im Papierkorb, Replicas
  // bleiben bewusst stehen — sonst wären sie nach Restore weg. Erst Purge
  // räumt die Replica-Reihen mit aus.
  cts = Date.now();
  ccanon = `cloud-file-delete|${repFileId}|${OWNER}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/${repFileId}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: csig, timestamp: cts }),
  });
  assertEq(res.status, 200, 'DELETE replica-file status (soft-delete)');
  // Nach Soft-Delete: GET /replicas antwortet weiter — die Datei existiert
  // weiter in der DB, nur `deleted_at` ist gesetzt.
  res = await fetch(`${BASE}/user-cloud-file/replicas?file_id=${encodeURIComponent(repFileId)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertEq(res.status, 200, 'replicas GET after soft-delete → 200 (file still in trash)');

  // 11i) Purge räumt jetzt Replicas + DB-Eintrag.
  cts = Date.now();
  ccanon = `cloud-file-purge|${repFileId}|${OWNER}|${cts}`;
  csig = await signCanonical(ownerIdentity.privateKey, ccanon);
  res = await fetch(`${BASE}/user-cloud-file/${repFileId}/purge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: csig, timestamp: cts }),
  });
  assertEq(res.status, 200, 'purge replica-file status');
  res = await fetch(`${BASE}/user-cloud-file/replicas?file_id=${encodeURIComponent(repFileId)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertEq(res.status, 404, 'replicas GET after purge → 404 (file_not_found)');
  console.log('  ✓ 1226a/1242: Purge räumt Replicas mit weg (404 auf GET)');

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

  // Normale Listen-Endpoint sollte die Datei jetzt NICHT mehr zeigen.
  res = await fetch(`${BASE}/user-cloud-file?folder_id=${encodeURIComponent(trashTop.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  trashData = await res.json();
  assertEq(trashData.files.length, 0, '1242: file gone from normal list');
  console.log('  ✓ 1242: Normale Liste filtert Soft-Delete-Eintrag');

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
  res = await fetch(`${BASE}/user-cloud-file?folder_id=${encodeURIComponent(trashTop.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  trashData = await res.json();
  assertEq(trashData.files.length, 1, '1242: normal list has file after restore');
  console.log('  ✓ 1242: Restore stellt Datei in normaler Liste wieder her');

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

  // Settings: Default-Retention abrufen — initial 'all'.
  res = await fetch(`${BASE}/user-cloud-settings`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, '1243: settings GET');
  assertEq(res.status, 200, '1243: settings GET status');
  let settingsBody = await res.json();
  assertEq(settingsBody.default_retention_mode, 'all', '1243: default mode = all');
  console.log('  ✓ 1243: Default-Retention = all');

  // Settings: PUT mit invalid mode → 400.
  let vts = Date.now();
  let vcanon = `cloud-settings|${OWNER}|nonsense||${vts}`;
  let vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, default_retention_mode: 'nonsense', default_retention_value: null,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 400, '1243: settings PUT bad mode → 400');
  console.log('  ✓ 1243: Settings PUT mit unbekanntem Mode → 400');

  // Settings: PUT count=3.
  vts = Date.now();
  vcanon = `cloud-settings|${OWNER}|count|3|${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, default_retention_mode: 'count', default_retention_value: 3,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 200, '1243: settings PUT count=3 status');
  settingsBody = await res.json();
  assertEq(settingsBody.default_retention_mode, 'count', '1243: mode = count');
  assertEq(settingsBody.default_retention_value, 3, '1243: value = 3');
  console.log('  ✓ 1243: Default-Retention auf count=3 gesetzt');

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

  // Versions-Liste — zeigt aktuelle Datei, keine alten Versionen.
  res = await fetch(`${BASE}/user-cloud-file/${verFileId}/versions`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, '1243: GET versions');
  assertEq(res.status, 200, '1243: GET versions status');
  let verBody = await res.json();
  assertEq(verBody.versions.length, 0, '1243: keine alten Versionen initial');
  assertEq(verBody.current.id, verFileId, '1243: current.id matches');
  assertEq(verBody.retention.source, 'default', '1243: retention source = default');
  assertEq(verBody.retention.mode, 'count', '1243: retention mode = count (vom Default)');
  console.log('  ✓ 1243: Versions-Liste leer + Retention aus Default');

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

  // Negativ — settings PUT mit count ohne value → 400.
  vts = Date.now();
  vcanon = `cloud-settings|${OWNER}|count||${vts}`;
  vsig = await signCanonical(ownerIdentity.privateKey, vcanon);
  res = await fetch(`${BASE}/user-cloud-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, default_retention_mode: 'count', default_retention_value: null,
      signature: vsig, timestamp: vts,
    }),
  });
  assertEq(res.status, 400, '1243: settings count ohne value → 400');
  console.log('  ✓ 1243: count ohne value → 400');

  // ── Block 15 — Aufgabe 1253a: Tags pro Datei ───────────────────────────────
  console.log('\n[Block 15] 1253a: Tags pro Datei');

  // Top-Ordner anlegen, dann zwei Dateien committen.
  let ttts = Date.now();
  let ttcanon = `cloud-folder-create|${OWNER}|Tag-Test||${ttts}`;
  let ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, name: 'Tag-Test',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a: tag-folder create status');
  const tagFolder = (await res.json()).folder;

  // Datei A
  const fileA = `tagfile-a-${Date.now()}`;
  const keyA = `user-cloud/${OWNER}/${fileA}`;
  ttts = Date.now();
  ttcanon = `cloud-file-commit|${OWNER}|${fileA}|${tagFolder.id}|${keyA}|||${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: fileA, folder_id: tagFolder.id,
      name: 'foto-strand.jpg', mime_type: 'image/jpeg', size_bytes: 1024,
      storage_key: keyA, storage_provider: '',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a: file A commit');

  // Datei B
  const fileB = `tagfile-b-${Date.now()}`;
  const keyB = `user-cloud/${OWNER}/${fileB}`;
  ttts = Date.now();
  ttcanon = `cloud-file-commit|${OWNER}|${fileB}|${tagFolder.id}|${keyB}|||${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, file_id: fileB, folder_id: tagFolder.id,
      name: 'akte-2025.pdf', mime_type: 'application/pdf', size_bytes: 2048,
      storage_key: keyB, storage_provider: '',
      signature: ttsig, timestamp: ttts,
    }),
  });
  assertEq(res.status, 200, '1253a: file B commit');
  console.log('  ✓ Zwei Dateien zum Taggen vorbereitet');

  // Tag „urlaub" an Datei A setzen.
  ttts = Date.now();
  ttcanon = `cloud-file-tag-add|${fileA}|${OWNER}|urlaub|${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, tag: 'urlaub', signature: ttsig, timestamp: ttts }),
  });
  assertJsonContentType(res, '1253a: POST tag');
  assertEq(res.status, 200, '1253a: tag-add status');
  let tagBody = await res.json();
  assertEq(tagBody.tags.length, 1, '1253a: ein Tag nach add');
  assertEq(tagBody.tags[0], 'urlaub', '1253a: tag-Wert');
  console.log('  ✓ Tag „urlaub" gesetzt');

  // Zweiten Tag setzen.
  ttts = Date.now();
  ttcanon = `cloud-file-tag-add|${fileA}|${OWNER}|2025|${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, tag: '2025', signature: ttsig, timestamp: ttts }),
  });
  assertEq(res.status, 200, '1253a: zweiter Tag status');
  tagBody = await res.json();
  assertEq(tagBody.tags.length, 2, '1253a: zwei Tags');
  console.log('  ✓ Zweiter Tag gesetzt');

  // Doppelt setzen → idempotent (kein 409, bleibt 1 tag-mehr-nicht).
  ttts = Date.now();
  ttcanon = `cloud-file-tag-add|${fileA}|${OWNER}|urlaub|${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, tag: 'urlaub', signature: ttsig, timestamp: ttts }),
  });
  assertEq(res.status, 200, '1253a: doppelt-tag idempotent');
  tagBody = await res.json();
  assertEq(tagBody.tags.length, 2, '1253a: kein Duplikat');
  console.log('  ✓ Doppelt-Tag bleibt idempotent');

  // GET zeigt Tag in der Liste.
  res = await fetch(`${BASE}/user-cloud-file?folder_id=${encodeURIComponent(tagFolder.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertEq(res.status, 200, '1253a: GET list status');
  let listBody = await res.json();
  assertEq(listBody.files.length, 2, '1253a: GET zwei Dateien');
  const listA = listBody.files.find((f) => f.id === fileA);
  const listB = listBody.files.find((f) => f.id === fileB);
  assertTrue(Array.isArray(listA.tags) && listA.tags.includes('urlaub') && listA.tags.includes('2025'),
    '1253a: Datei A hat beide Tags');
  assertEq(listB.tags.length, 0, '1253a: Datei B ohne Tags');
  console.log('  ✓ GET listet Tags pro Datei');

  // Filter ?tag=urlaub liefert nur Datei A.
  res = await fetch(
    `${BASE}/user-cloud-file?folder_id=${encodeURIComponent(tagFolder.id)}&tag=urlaub`,
    { headers: { 'x-aregoland-id': OWNER } },
  );
  assertEq(res.status, 200, '1253a: GET tag-filter status');
  listBody = await res.json();
  assertEq(listBody.files.length, 1, '1253a: Filter liefert nur eine Datei');
  assertEq(listBody.files[0].id, fileA, '1253a: Filter-Datei ist A');
  console.log('  ✓ Filter ?tag=… liefert nur getaggte Dateien');

  // Filter mit unbekanntem Tag → leer.
  res = await fetch(
    `${BASE}/user-cloud-file?folder_id=${encodeURIComponent(tagFolder.id)}&tag=nichtvorhanden`,
    { headers: { 'x-aregoland-id': OWNER } },
  );
  assertEq(res.status, 200, '1253a: Filter unbekannter Tag status');
  listBody = await res.json();
  assertEq(listBody.files.length, 0, '1253a: Filter unbekannter Tag → leer');
  console.log('  ✓ Filter mit unbekanntem Tag → leer');

  // DELETE Tag.
  ttts = Date.now();
  ttcanon = `cloud-file-tag-remove|${fileA}|${OWNER}|urlaub|${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag/${encodeURIComponent('urlaub')}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: ttsig, timestamp: ttts }),
  });
  assertJsonContentType(res, '1253a: DELETE tag');
  assertEq(res.status, 200, '1253a: DELETE tag status');
  tagBody = await res.json();
  assertEq(tagBody.tags.length, 1, '1253a: ein Tag nach delete');
  assertEq(tagBody.tags[0], '2025', '1253a: Rest-Tag = 2025');
  console.log('  ✓ DELETE Tag entfernt nur den genannten');

  // GET ohne Tag-Filter nach Delete — Datei A hat nur noch „2025".
  res = await fetch(`${BASE}/user-cloud-file?folder_id=${encodeURIComponent(tagFolder.id)}`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  listBody = await res.json();
  const aAfter = listBody.files.find((f) => f.id === fileA);
  assertEq(aAfter.tags.length, 1, '1253a: Datei A nur noch 1 Tag');
  console.log('  ✓ Tag-Liste nach DELETE konsistent');

  // Negativ — ungültiger Tag (leer) → 400.
  ttts = Date.now();
  ttcanon = `cloud-file-tag-add|${fileA}|${OWNER}||${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, tag: '   ', signature: ttsig, timestamp: ttts }),
  });
  assertEq(res.status, 400, '1253a: leerer Tag → 400');
  console.log('  ✓ Leerer Tag → 400');

  // Negativ — Filter mit ungültigem Tag → 400.
  res = await fetch(
    `${BASE}/user-cloud-file?folder_id=${encodeURIComponent(tagFolder.id)}&tag=${encodeURIComponent('   ')}`,
    { headers: { 'x-aregoland-id': OWNER } },
  );
  assertEq(res.status, 400, '1253a: Filter mit leerem Tag → 400');
  console.log('  ✓ Filter mit leerem Tag → 400');

  // Negativ — Tag-Add für fremde Datei → 404 (Owner-Check).
  ttts = Date.now();
  ttcanon = `cloud-file-tag-add|nope-stranger-file|${STRANGER}|x|${ttts}`;
  ttsig = await signCanonical(strangerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
    body: JSON.stringify({ owner: STRANGER, tag: 'x', signature: ttsig, timestamp: ttts }),
  });
  // Owner != caller bzw. file_id passt nicht zu Owner → 404 file_not_found (kommt erst nach sig-check).
  assertTrue(res.status === 404 || res.status === 401, '1253a: fremde Datei → 401/404');
  console.log('  ✓ Fremde Datei → kein Tag-Zugriff');

  // Negativ — falsche Signatur → 401.
  ttts = Date.now();
  ttcanon = `cloud-file-tag-add|${fileA}|${OWNER}|wrong|${ttts}`;
  ttsig = await signCanonical(ownerIdentity.privateKey, ttcanon);
  res = await fetch(`${BASE}/user-cloud-file/${fileA}/tag`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, tag: 'andererwert', signature: ttsig, timestamp: ttts }),
  });
  assertEq(res.status, 401, '1253a: falsche Signatur → 401');
  console.log('  ✓ Falsche Signatur → 401');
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
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
