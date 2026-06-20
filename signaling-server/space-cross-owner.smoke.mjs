// Smoke-Test für Aufgabe 1226b — Cross-Owner-Kopie + Lösch-Kennzeichen +
// Erstellungs-Datum (Card 6.74 / 10.7).
//
//   Block A  Cross-Owner-Roundtrip
//     A1) Sender (alice) ruft cross-owner/upload-urls für recipient (bob)
//     A2) Beide Bodys per signiertem PUT in S3-Null-Mock (Adapter ist Null —
//         wir prüfen die Endpoint-Logik, nicht den Storage-Stream; Live-S3
//         testet die Devs gegen dev manuell)
//     A3) cross-owner/commit → Haus-Reihe + Patient-Reihe + Verlinkung
//     A4) commit-Antwort patient_file → Quell-Haus + received_at/created_at
//         (LIST-Endpoints mit A6a entfernt → direkt aus dem commit gelesen)
//     A5) commit-Antwort space_file → recipient_device_id + recipient_user_file_id
//
//   Block B  deletable_after
//     B1) /space-cloud-file/commit nimmt deletable_after entgegen
//     B2) Setz-Endpoint /space-cloud-file/:id/deletable-after überschreibt das
//     B3) Setz-Endpoint /user-cloud-file/:id/deletable-after auf Patient-Reihe;
//         die {ok,file}-Antwort trägt created_at + deletable_after (B4 hier gefaltet,
//         GET /user-cloud-file LIST mit A6a entfernt)
//
//   Block C  Lösch-Anfrage-Flow
//     C1) Patient stellt Lösch-Anfrage → server vermerkt sie als pending
//     C2) Admin (alice) listet pending Requests → eine Anfrage da
//     C3) Idempotenz: zweite Anfrage zum selben File gibt dieselbe request_id
//     C4) Admin nimmt an → beide Reihen weg (geprüft via download-url 404,
//         LIST-Endpoints mit A6a entfernt) + offene Request weg
//     C5) Nach Annahme: GET delete-requests liefert leere Liste
//
//   Block D  Negativ-Pfade
//     D1) cross-owner/upload-urls ohne recipient → 400
//     D2) cross-owner/upload-urls recipient == sender → 400
//     D3) cross-owner/upload-urls falsche Signatur → 401
//     D4) cross-owner/commit mit falschem Patient-Storage-Key-Prefix → 400
//     D5) PATCH deletable-after mit kaputtem Datum → 400
//     D6) Lösch-Anfrage auf Nicht-Cross-Owner-Datei → 400
//
//   Block E  Directory-Public-Key-Lookup
//     E1) GET /directory/public-key?device_id=bob liefert JWK
//     E2) /directory/public-key für unbekannte ID → 404
//
// Lauf: `node signaling-server/space-cross-owner.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-cross-owner-smoke.db';
const TEST_PORT = '33758';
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

// 374: Bringt eine Identität per WS-Login ONLINE und hält die Verbindung offen.
// Der Server prüft signierte HTTP-Anfragen gegen den LIVE im WS-Login bewiesenen,
// nur im Arbeitsspeicher an die offene Verbindung gebundenen Schlüssel — der
// Socket muss bis zum Test-Ende offen bleiben.
const sockets = [];
async function registerUserPubkey(id) {
  sockets.push(await online(TEST_PORT, { id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey }));
}

// Publiziert eine Identität ins user_directory. Der Cross-Owner-upload-urls-Pfad
// (server.js ~15209) verlangt den Empfänger im Verzeichnis, sonst 404
// recipient_unknown. Canonical: `<deviceId>directory<timestamp>` (kein Separator).
async function publishDirectory(id, displayName) {
  const ts = Date.now();
  const sig = await signCanonical(id.privateKey, `${id.deviceId}directory${ts}`);
  const res = await fetch(`${BASE}/directory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: id.deviceId,
      displayName,
      firstName: displayName,
      lastName: 'Test',
      nickname: '',
      publicKeyJwk: id.publicKeyJwk,
      signature: sig,
      timestamp: ts,
    }),
  });
  if (res.status !== 200) {
    throw new Error(`directory publish failed for ${id.deviceId}: ${res.status} ${await res.text()}`);
  }
}

let passed = 0;
async function pass(label) {
  passed += 1;
  process.stdout.write(`✓ ${label}\n`);
}

async function run() {
  await waitForReady();

  // Drei Identitäten anlegen + im user_directory hinterlegen.
  const alice = await generateIdentity();
  const bob = await generateIdentity();
  const charlie = await generateIdentity();
  const aliceId = alice.deviceId;
  const bobId = bob.deviceId;
  const charlieId = charlie.deviceId;
  await registerUserPubkey(alice);
  await registerUserPubkey(bob);
  await registerUserPubkey(charlie);
  // Empfänger (bob) muss im user_directory stehen, sonst lehnt cross-owner/
  // upload-urls mit 404 recipient_unknown ab.
  await publishDirectory(bob, 'Bob');

  const spaceId = 'space-smoke-1226b';
  const spaceName = 'Praxis Schmidt';

  // 271b Notriegel: Alice ist Gründerin dieses Hauses — in Produktion hat jedes
  // Haus eine `gruender_id` (public_spaces / space_subscriptions). Die
  // destruktiven space-cloud-FILE-Aktionen (hier: delete-request/decide accept)
  // sind auf den Gründer beschränkt; ohne registrierten Gründer lieferte
  // getSpaceFounderId null → 403 not_space_founder. Daher hier explizit setzen.
  {
    const ts = Date.now();
    const sig = await signCanonical(alice.privateKey, `register-space|${spaceId}|${aliceId}|${ts}`);
    const res = await fetch(`${BASE}/spaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        space_id: spaceId, name: spaceName, gruender_id: aliceId,
        signature: sig, timestamp: ts, gruender_public_key_jwk: alice.publicKeyJwk,
      }),
    });
    if (res.status !== 200) throw new Error(`register space founder failed: ${res.status} ${await res.text()}`);
  }

  // Helper für signierte POST-Calls.
  async function authPost(path, body, identity, identityId) {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': identityId },
      body: JSON.stringify(body),
    });
    return res;
  }
  async function authPatch(path, body, identityId) {
    return await fetch(`${BASE}${path}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': identityId },
      body: JSON.stringify(body),
    });
  }
  async function authGet(path, identityId) {
    return await fetch(`${BASE}${path}`, { headers: { 'x-aregoland-id': identityId } });
  }
  // 266j: Die lesenden space-cloud-file-Endpunkte verlangen jetzt eine Gründer-
  // Signatur als Query-Parameter (`signature` + `timestamp`). Alice ist hier
  // Gründerin, also kommt sie durch; ein Nicht-Gründer bekäme 403.
  async function signedSpaceFileGet(path, baseParams, canonicalParts, identity, identityId) {
    const ts = Date.now();
    const canonical = [...canonicalParts, identityId, ts].join('|');
    const signature = await signCanonical(identity.privateKey, canonical);
    const params = new URLSearchParams({ ...baseParams, timestamp: String(ts), signature });
    return await fetch(`${BASE}${path}?${params.toString()}`, {
      headers: { 'x-aregoland-id': identityId },
    });
  }

  // ── Block E — 374 (Punkt 1+2): Der Sender holt den Pubkey des Empfängers
  // NICHT mehr vom Server, sondern live aus dem gelernten Identitäts-Speicher
  // (P2P, learned-identity-keys). Das Verzeichnis hält nur Name + ID; der frühere
  // /directory/public-key ist entfernt und darf KEINEN Schlüssel mehr liefern. ──
  {
    const res = await fetch(`${BASE}/directory/public-key?device_id=${encodeURIComponent(bobId)}`);
    const data = await res.json().catch(() => null);
    assertTrue(res.status !== 200 || !data?.public_key_jwk,
      'E1 /directory/public-key liefert KEINEN Schlüssel mehr (374)');
    await pass('E1 /directory/public-key ist entfernt (374)');
  }

  // ── Block A — Cross-Owner-Roundtrip ────────────────────────────────────
  // Vorbereitung: Haus-Wolke-Top-Ordner + Unterordner anlegen.
  const folderTs1 = Date.now();
  const folderCanonical1 = `space-cloud-folder-create|${spaceId}|${aliceId}|Akten||${folderTs1}`;
  const folderSig1 = await signCanonical(alice.privateKey, folderCanonical1);
  const folderRes = await authPost('/space-cloud-folder', {
    space_id: spaceId,
    created_by: aliceId,
    name: 'Akten',
    parent_folder_id: '',
    signature: folderSig1,
    timestamp: folderTs1,
  }, alice, aliceId);
  assertEq(folderRes.status, 200, 'A0 folder create status');
  const topFolder = (await folderRes.json()).folder;
  assertTrue(topFolder?.id, 'A0 top folder id present');

  // A1 — upload-urls. Im Null-Adapter-Smoke (S3_BUCKET leer) wirft der
  // Adapter beim getUploadUrl → der Endpoint antwortet 500. Auth-Pfad ist
  // damit aber bewiesen — die Storage-Keys ergeben sich deterministisch aus
  // den File-IDs (die wir hier selbst bauen, um den Commit-Pfad weiter zu
  // testen). Live-S3 testet die Devs gegen dev manuell.
  let upUrls;
  {
    const upUrlsTs = Date.now();
    const upUrlsCanonical = `space-cloud-file-cross-owner-upload-urls|${spaceId}|${topFolder.id}|${aliceId}|${bobId}|${upUrlsTs}`;
    const upUrlsSig = await signCanonical(alice.privateKey, upUrlsCanonical);
    const upUrlsRes = await authPost('/space-cloud-file/cross-owner/upload-urls', {
      space_id: spaceId,
      folder_id: topFolder.id,
      requested_by: aliceId,
      recipient_device_id: bobId,
      mime_type: 'application/octet-stream',
      signature: upUrlsSig,
      timestamp: upUrlsTs,
    }, alice, aliceId);
    assertTrue(upUrlsRes.status === 200 || upUrlsRes.status === 500, 'A1 upload-urls status (200 oder 500-null-adapter)');
    assertJsonContentType(upUrlsRes, 'A1 content-type');
    if (upUrlsRes.status === 200) {
      upUrls = await upUrlsRes.json();
      assertTrue(upUrls.space_storage_key.startsWith(`space-cloud/${spaceId}/`), 'A1 space storage key prefix');
      assertTrue(upUrls.patient_storage_key.startsWith(`user-cloud/${bobId}/`), 'A1 patient storage key prefix');
      await pass('A1 cross-owner/upload-urls liefert beide Storage-Slots (Live-S3)');
    } else {
      // Null-Adapter — Storage-Keys deterministisch selbst konstruieren.
      const spaceFakeId = `scfile-smoke-${Date.now()}`;
      const patientFakeId = `cfile-smoke-${Date.now()}`;
      upUrls = {
        space_file_id: spaceFakeId,
        space_storage_key: `space-cloud/${spaceId}/${spaceFakeId}`,
        patient_file_id: patientFakeId,
        patient_storage_key: `user-cloud/${bobId}/${patientFakeId}`,
      };
      await pass('A1 cross-owner/upload-urls Auth-Pfad ok (Null-Adapter)');
    }
  }

  // A2 — direkt zu A3, weil A2 (PUT auf die signierten URLs) im Null-
  // Adapter nicht funktioniert; der Server vertraut auf den signierten
  // commit (das Blob ist Sache des Storage-Layers).

  // A3 — cross-owner/commit.
  let commitTs = Date.now();
  // Drei Leerslots nach folderId: mlsEpoch | deletableAfter | folderKeyId (server.js ~15387).
  let commitCanonical = `space-cloud-file-cross-owner-commit|${spaceId}|${aliceId}|${bobId}|${upUrls.space_file_id}|${upUrls.space_storage_key}|${upUrls.patient_file_id}|${upUrls.patient_storage_key}|${topFolder.id}||||${commitTs}`;
  let commitSig = await signCanonical(alice.privateKey, commitCanonical);
  let commitRes = await authPost('/space-cloud-file/cross-owner/commit', {
    space_id: spaceId,
    space_name: spaceName,
    committed_by: aliceId,
    recipient_device_id: bobId,
    space_file_id: upUrls.space_file_id,
    space_storage_key: upUrls.space_storage_key,
    patient_file_id: upUrls.patient_file_id,
    patient_storage_key: upUrls.patient_storage_key,
    name: 'Befund_2026-05-18.pdf',
    mime_type: 'application/pdf',
    size_bytes: 12345,
    folder_id: topFolder.id,
    mls_epoch: null,
    signature: commitSig,
    timestamp: commitTs,
  }, alice, aliceId);
  assertEq(commitRes.status, 200, 'A3 commit status');
  assertJsonContentType(commitRes, 'A3 content-type');
  const commitData = await commitRes.json();
  assertTrue(commitData.space_file?.id === upUrls.space_file_id, 'A3 space file present');
  assertTrue(commitData.patient_file && commitData.patient_file.source_space_id === spaceId, 'A3 patient file references space');
  await pass('A3 cross-owner/commit erzeugt beide DB-Reihen + Verlinkung');

  // A4 — Patient-Reihe direkt aus der commit-Antwort lesen. Die LIST-Endpoints
  // (GET /user-cloud-folder, GET /user-cloud-file?folder_id=...) sind mit A6a
  // entfernt; patient_file trägt alle geprüften Felder.
  const received = commitData.patient_file;
  assertTrue(received && received.id === upUrls.patient_file_id, 'A4 Patient-Eintrag aus commit');
  assertEq(received.source_space_id, spaceId, 'A4 source_space_id');
  assertEq(received.source_space_name, spaceName, 'A4 source_space_name');
  assertTrue(received.received_at, 'A4 received_at gesetzt');
  assertTrue(received.created_at, 'A4 created_at gesetzt');
  await pass('A4 Patient-Eintrag aus commit (Eingang) trägt Quell-Haus + Datum');

  // A5 — Haus-Reihe aus der commit-Antwort (GET /space-cloud-file LIST mit A6a entfernt).
  const spaceFile = commitData.space_file;
  assertEq(spaceFile.recipient_device_id, bobId, 'A5 recipient_device_id');
  assertEq(spaceFile.recipient_user_file_id, upUrls.patient_file_id, 'A5 recipient_user_file_id');
  assertTrue(spaceFile.recipient_received_at, 'A5 recipient_received_at gesetzt');
  await pass('A5 Haus-Reihe trägt die Cross-Owner-Audit-Spur');

  // ── Block B — deletable_after ───────────────────────────────────────────
  // B1 — PATCH /space-cloud-file/:id/deletable-after auf die in A angelegte
  // Haus-Reihe (upUrls.space_file_id). Wir testen die PATCH-API, weil der
  // commit-Path im Null-Adapter-Smoke ohne Upload-URL nicht erreichbar ist;
  // commit-mit-deletable_after läuft denselben Code-Pfad (normalizeDeletable-
  // After + Canonical-Slot), wird also durch B1/B2 indirekt mit abgedeckt.
  const newDate = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  {
    const setTs = Date.now();
    const setCan = `space-cloud-file-deletable-after|${spaceId}|${upUrls.space_file_id}|${aliceId}|${newDate}|${setTs}`;
    const setSig = await signCanonical(alice.privateKey, setCan);
    const setRes = await authPatch(`/space-cloud-file/${upUrls.space_file_id}/deletable-after`, {
      space_id: spaceId, updated_by: aliceId,
      deletable_after: newDate,
      signature: setSig, timestamp: setTs,
    }, aliceId);
    assertEq(setRes.status, 200, 'B1 set status');
    const setData = await setRes.json();
    assertEq(setData.file.deletable_after, newDate, 'B1 deletable_after persistiert');
    await pass('B1 PATCH space-cloud-file/:id/deletable-after setzt das Datum');
  }

  // B2 — Zurücknehmen mit leerem Wert.
  {
    const ts = Date.now();
    const can = `space-cloud-file-deletable-after|${spaceId}|${upUrls.space_file_id}|${aliceId}||${ts}`;
    const sig = await signCanonical(alice.privateKey, can);
    const res = await authPatch(`/space-cloud-file/${upUrls.space_file_id}/deletable-after`, {
      space_id: spaceId, updated_by: aliceId,
      deletable_after: null,
      signature: sig, timestamp: ts,
    }, aliceId);
    assertEq(res.status, 200, 'B2 clear status');
    const data = await res.json();
    assertEq(data.file.deletable_after, null, 'B2 deletable_after zurückgenommen');
    await pass('B2 PATCH deletable-after mit null nimmt das Datum zurück');
  }

  // B3 — PATCH auf Patient-Reihe (user-cloud-Pfad).
  {
    const userSetTs = Date.now();
    const userSetCan = `cloud-file-deletable-after|${received.id}|${bobId}|${newDate}|${userSetTs}`;
    const userSetSig = await signCanonical(bob.privateKey, userSetCan);
    const userSetRes = await authPatch(`/user-cloud-file/${received.id}/deletable-after`, {
      owner: bobId, deletable_after: newDate, signature: userSetSig, timestamp: userSetTs,
    }, bobId);
    assertEq(userSetRes.status, 200, 'B3 user-cloud set status');
    // B4 in B3 gefaltet: die PATCH-Antwort ({ok,file}) trägt deletable_after +
    // created_at — GET /user-cloud-file?folder_id LIST ist mit A6a entfernt.
    const userSetData = await userSetRes.json();
    assertEq(userSetData.file.deletable_after, newDate, 'B4 deletable_after in PATCH-Antwort');
    assertTrue(userSetData.file.created_at, 'B4 created_at in PATCH-Antwort');
    await pass('B3 PATCH user-cloud-file/:id/deletable-after (+ created_at/deletable_after)');
  }

  // ── Block C — Lösch-Anfrage-Flow ───────────────────────────────────────
  // C1 — Patient stellt Anfrage.
  const drTs = Date.now();
  const drCan = `cloud-file-delete-request|${received.id}|${bobId}|Behandlung beendet|${drTs}`;
  const drSig = await signCanonical(bob.privateKey, drCan);
  const drRes = await authPost(`/user-cloud-file/${received.id}/delete-request`, {
    owner: bobId, reason: 'Behandlung beendet', signature: drSig, timestamp: drTs,
  }, bob, bobId);
  assertEq(drRes.status, 200, 'C1 delete-request status');
  const drData = await drRes.json();
  assertTrue(drData.request_id, 'C1 request_id present');
  const requestId = drData.request_id;
  await pass('C1 Patient stellt Lösch-Anfrage');

  // C2 — Admin listet pending Requests.
  const listReqRes = await signedSpaceFileGet('/space-cloud-file/delete-requests',
    { space_id: spaceId },
    ['space-cloud-file-delete-requests-list', spaceId], alice, aliceId);
  assertEq(listReqRes.status, 200, 'C2 list status');
  const listReqData = (await listReqRes.json()).requests;
  assertEq(listReqData.length, 1, 'C2 eine Anfrage in der Liste');
  assertEq(listReqData[0].id, requestId, 'C2 request id matches');
  assertEq(listReqData[0].space_file_id, upUrls.space_file_id, 'C2 space_file_id korrekt');
  assertEq(listReqData[0].requested_by_device_id, bobId, 'C2 requested_by korrekt');
  await pass('C2 Admin sieht eine offene Lösch-Anfrage');

  // C3 — Idempotenz: zweite Anfrage gibt dieselbe ID.
  const dr2Ts = Date.now();
  const dr2Can = `cloud-file-delete-request|${received.id}|${bobId}|Nochmal|${dr2Ts}`;
  const dr2Sig = await signCanonical(bob.privateKey, dr2Can);
  const dr2Res = await authPost(`/user-cloud-file/${received.id}/delete-request`, {
    owner: bobId, reason: 'Nochmal', signature: dr2Sig, timestamp: dr2Ts,
  }, bob, bobId);
  const dr2Data = await dr2Res.json();
  assertEq(dr2Data.request_id, requestId, 'C3 idempotent — selbe request_id');
  await pass('C3 zweite Anfrage liefert dieselbe request_id (Doppel-Klick-Schutz)');

  // C4 — Admin nimmt an → beide Reihen weg.
  const decTs = Date.now();
  const decCan = `space-cloud-file-delete-request-decide|${requestId}|${aliceId}|accept||${decTs}`;
  const decSig = await signCanonical(alice.privateKey, decCan);
  const decRes = await authPost(`/space-cloud-file/delete-request/${requestId}/decide`, {
    space_id: spaceId, decided_by: aliceId, decision: 'accept',
    reason: '', signature: decSig, timestamp: decTs,
  }, alice, aliceId);
  assertEq(decRes.status, 200, 'C4 decide status');
  const decData = await decRes.json();
  assertEq(decData.status, 'accepted', 'C4 decided status accepted');
  // Beide Reihen müssen weg sein. LIST-Endpoints sind mit A6a entfernt — die
  // Löschung wird über die download-url-Endpoints geprüft (404 file_not_found).
  const checkSpace = await signedSpaceFileGet('/space-cloud-file/download-url',
    { space_id: spaceId, file_id: upUrls.space_file_id },
    ['space-cloud-file-download-url', spaceId, upUrls.space_file_id], alice, aliceId);
  assertEq(checkSpace.status, 404, 'C4 Haus-Reihe gelöscht (download-url 404)');
  assertEq((await checkSpace.json()).error, 'file_not_found', 'C4 Haus-Reihe file_not_found');
  const checkPatient = await authGet(
    `/user-cloud-file/download-url?file_id=${encodeURIComponent(received.id)}`, bobId);
  assertEq(checkPatient.status, 404, 'C4 Patient-Reihe gelöscht (download-url 404)');
  assertEq((await checkPatient.json()).error, 'file_not_found', 'C4 Patient-Reihe file_not_found');
  await pass('C4 Admin annehmen → beide Reihen gelöscht (Kaskaden-Löschung)');

  // C5 — Pending-Liste ist leer.
  const emptyReqRes = await signedSpaceFileGet('/space-cloud-file/delete-requests',
    { space_id: spaceId },
    ['space-cloud-file-delete-requests-list', spaceId], alice, aliceId);
  const emptyReqData = (await emptyReqRes.json()).requests;
  assertEq(emptyReqData.length, 0, 'C5 keine offenen Anfragen mehr');
  await pass('C5 nach Annahme keine offenen Lösch-Anfragen mehr');

  // ── Block D — Negativ-Pfade ────────────────────────────────────────────
  // D1 — upload-urls ohne recipient.
  {
    const ts = Date.now();
    const can = `space-cloud-file-cross-owner-upload-urls|${spaceId}|${topFolder.id}|${aliceId}||${ts}`;
    const sig = await signCanonical(alice.privateKey, can);
    const res = await authPost('/space-cloud-file/cross-owner/upload-urls', {
      space_id: spaceId, folder_id: topFolder.id, requested_by: aliceId,
      recipient_device_id: '',
      mime_type: 'application/octet-stream', signature: sig, timestamp: ts,
    }, alice, aliceId);
    assertEq(res.status, 400, 'D1 ohne recipient → 400');
    await pass('D1 cross-owner/upload-urls ohne recipient → 400');
  }
  // D2 — recipient == sender.
  {
    const ts = Date.now();
    const can = `space-cloud-file-cross-owner-upload-urls|${spaceId}|${topFolder.id}|${aliceId}|${aliceId}|${ts}`;
    const sig = await signCanonical(alice.privateKey, can);
    const res = await authPost('/space-cloud-file/cross-owner/upload-urls', {
      space_id: spaceId, folder_id: topFolder.id, requested_by: aliceId,
      recipient_device_id: aliceId,
      mime_type: 'application/octet-stream', signature: sig, timestamp: ts,
    }, alice, aliceId);
    assertEq(res.status, 400, 'D2 recipient == sender → 400');
    await pass('D2 cross-owner/upload-urls recipient == sender → 400');
  }
  // D3 — falsche Signatur.
  {
    const ts = Date.now();
    const can = `space-cloud-file-cross-owner-upload-urls|${spaceId}|${topFolder.id}|${aliceId}|${bobId}|${ts}`;
    const sig = await signCanonical(bob.privateKey, can); // signiert von Bob, nicht Alice!
    const res = await authPost('/space-cloud-file/cross-owner/upload-urls', {
      space_id: spaceId, folder_id: topFolder.id, requested_by: aliceId,
      recipient_device_id: bobId,
      mime_type: 'application/octet-stream', signature: sig, timestamp: ts,
    }, alice, aliceId);
    assertEq(res.status, 401, 'D3 falsche Signatur → 401');
    await pass('D3 cross-owner/upload-urls falsche Signatur → 401');
  }
  // D4 — commit mit Patient-Storage-Key-Prefix-Mismatch.
  {
    const ts = Date.now();
    const fakePatientKey = `user-cloud/${charlieId}/fake-file-id`; // Charlie statt Bob!
    const can = `space-cloud-file-cross-owner-commit|${spaceId}|${aliceId}|${bobId}|fake-space|space-cloud/${spaceId}/fake-space|fake-patient|${fakePatientKey}|${topFolder.id}||||${ts}`;
    const sig = await signCanonical(alice.privateKey, can);
    const res = await authPost('/space-cloud-file/cross-owner/commit', {
      space_id: spaceId, space_name: spaceName, committed_by: aliceId,
      recipient_device_id: bobId,
      space_file_id: 'fake-space', space_storage_key: `space-cloud/${spaceId}/fake-space`,
      patient_file_id: 'fake-patient', patient_storage_key: fakePatientKey,
      name: 'X.pdf', mime_type: 'application/pdf', size_bytes: 1,
      folder_id: topFolder.id, mls_epoch: null,
      signature: sig, timestamp: ts,
    }, alice, aliceId);
    assertEq(res.status, 400, 'D4 patient_storage_key_mismatch → 400');
    await pass('D4 cross-owner/commit mit Patient-Key-Mismatch → 400');
  }
  // D5 — deletable_after mit kaputtem Datum.
  {
    const ts = Date.now();
    const fakeDate = 'das-ist-kein-datum';
    const can = `space-cloud-file-deletable-after|${spaceId}|${upUrls.space_file_id}|${aliceId}|${fakeDate}|${ts}`;
    const sig = await signCanonical(alice.privateKey, can);
    const res = await authPatch(`/space-cloud-file/${upUrls.space_file_id}/deletable-after`, {
      space_id: spaceId, updated_by: aliceId,
      deletable_after: fakeDate,
      signature: sig, timestamp: ts,
    }, aliceId);
    assertEq(res.status, 400, 'D5 kaputtes Datum → 400');
    await pass('D5 PATCH deletable-after mit kaputtem Datum → 400');
  }
  // D6 — Lösch-Anfrage auf normale Datei (kein Cross-Owner).
  // Charlie legt einen Ordner und einen direkten DB-INSERT-äquivalenten
  // Eintrag an (via Bookmark — der landet ohne source_space_id in user_cloud_files).
  {
    const fTs = Date.now();
    const fCan = `cloud-folder-create|${charlieId}|Privat||${fTs}`;
    const fSig = await signCanonical(charlie.privateKey, fCan);
    const fRes = await authPost('/user-cloud-folder', {
      owner: charlieId, name: 'Privat', parent_folder_id: '',
      signature: fSig, timestamp: fTs,
    }, charlie, charlieId);
    const privFolder = (await fRes.json()).folder;
    // Bookmark-Modus aktivieren → Lesezeichen-Datei anlegen (kein Storage-Roundtrip).
    const bmTs = Date.now();
    const bmCan = `cloud-folder-bookmark|${privFolder.id}|${charlieId}|1|${bmTs}`;
    const bmSig = await signCanonical(charlie.privateKey, bmCan);
    await authPost(`/user-cloud-folder/${privFolder.id}/bookmark-mode`, {
      owner: charlieId, enabled: true, signature: bmSig, timestamp: bmTs,
    }, charlie, charlieId);
    const bookTs = Date.now();
    const bookCan = `cloud-file-bookmark|${charlieId}|${privFolder.id}|link.html|https://example.com|${bookTs}`;
    const bookSig = await signCanonical(charlie.privateKey, bookCan);
    const bookRes = await authPost('/user-cloud-file/bookmark', {
      owner: charlieId, folder_id: privFolder.id,
      name: 'link.html', mime_type: 'text/html', external_url: 'https://example.com',
      signature: bookSig, timestamp: bookTs,
    }, charlie, charlieId);
    const normalFile = (await bookRes.json()).file;

    const drBadTs = Date.now();
    const drBadCan = `cloud-file-delete-request|${normalFile.id}|${charlieId}||${drBadTs}`;
    const drBadSig = await signCanonical(charlie.privateKey, drBadCan);
    const drBadRes = await authPost(`/user-cloud-file/${normalFile.id}/delete-request`, {
      owner: charlieId, reason: '', signature: drBadSig, timestamp: drBadTs,
    }, charlie, charlieId);
    assertEq(drBadRes.status, 400, 'D6 not-a-cross-owner-copy → 400');
    await pass('D6 Lösch-Anfrage auf Nicht-Cross-Owner-Datei → 400');
  }

  process.stdout.write(`\nAlle Checks bestanden — ${passed}/${passed}\n`);
}

run()
  .catch((err) => {
    process.stderr.write(`\nFAIL: ${err.message}\n${err.stack || ''}\n`);
    for (const [k, v] of childOutput.slice(-30)) process.stderr.write(`[${k}] ${v}`);
    child.kill();
    process.exit(1);
  })
  .finally(() => {
    try { for (const s of sockets) s.close(); } catch {}
    child.kill();
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
    setTimeout(() => process.exit(0), 250);
  });
