// Smoke-Test für Aufgabe 182k (Weg C, Teil 1) — Server-seitige Kanal-Zustell-
// Trennung. Audit 6.4 (Kanal-Rollen-Matrix): die Lese-Trennung war nur Anzeige-
// + Schlüssel-Ebene; der Server leitete Kanal-Verkehr blind weiter. Jetzt
// veröffentlicht der Gründer pro beschränktem Kanal die Lese-Allowlist
// (POST /space-channel-acl, gründer-signiert), und der Server gated damit das
// Sender-Key-Relay (POST /space-sender-key-share) gegen die Allowlist:
// keine Rolle → keine Daten. Globale/öffentliche bzw. nicht publizierte Kanäle
// bleiben offen (fail-open — die kryptografische Garantie liefert Weg A/182i).
//
// Lauf: `node signaling-server/space-channel-acl.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-channel-acl-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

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

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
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
  // 374: Voll-Breite 96-Bit-ID (12 Bytes, 2-Byte-Gruppen) — Spiegel von
  // deriveDeviceIdFromJwk im Server; nur diese zertifiziert sich selbst.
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
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

// MUSS bit-identisch zu canonicalAclsHash (server.js) und canonicalAclsHashHex
// (spaces-api.ts) sein.
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// `token` (optional): x-session-token des Aufrufers — schaltet server-seitig
// das große Body-Limit frei (1 MiB statt 8 KiB, CHANNEL_ACL_MAX_BODY_BYTES).
async function publishAcl(spaceId, founder, acls, version, { signer, claimId, token } = {}) {
  const ts = Date.now();
  const gruenderId = claimId ?? founder.deviceId;
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${gruenderId}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical((signer ?? founder).privateKey, canonical);
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['x-session-token'] = token;
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruenderId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
}

// 1273 Schritt C: Der Umschlag NENNT seinen Absender — und wer einen Absender
// nennt, muss ihn seit 1273 belegen (S17). Vorher stand hier eine frei erfundene
// Kennung (`AC-FFFF-FFFFFFFF`); genau die weist der Server jetzt ab. Der Test
// signiert darum als der Gründer, der ohnehin online ist. Die Gegenprobe mit
// einem erfundenen Absender steht NICHT in dieser Datei, sondern in
// `haus-ohne-anmeldung.smoke.mjs` (Fall „C3 sender-key: erfundener Absender") —
// dort gehört sie hin, hier geht es um die Kanal-Erlaubnisliste.
async function senderKeyShare(targetId, spaceId, channelId, sender = founder) {
  const timestamp = Date.now();
  const canonical = `space-sender-key-share|${spaceId}|${sender.deviceId}|${targetId}|${timestamp}`;
  const signature = await signCanonical(sender.privateKey, canonical);
  return fetch(`${BASE}/space-sender-key-share`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      target_user_id: targetId,
      payload: { sender_device_id: sender.deviceId, channel_id: channelId, space_id: spaceId, signal_message: { type: 3, body: 'x' } },
      signature, timestamp, sender_public_key_jwk: sender.publicKeyJwk,
    }),
  });
}

// 1130a: Identitäten VOR dem Server-Start — ein Haus gründet nur, wer FSK 18
// hat, und die Hand-Freischalt-Liste liest der Server beim Hochfahren ein.
// Mallory bleibt bewusst draußen: sie meldet sich nie an, ihre gefälschte
// Signatur soll weiter an der Signatur scheitern.
const founder = await generateIdentity();
const mallory = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
      // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
      // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
      // wird weder die Gesamtfrist noch childExit je wieder geprueft.
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    // 374: Der Gründer signiert HTTP-Anfragen (subscription + ACL-Publish). Der
    // Server prüft sie gegen den live im WS-Login bewiesenen Schlüssel — Gründer
    // online bringen. Mallory (Angreifer) bleibt OFFLINE, damit seine gefälschte
    // Signatur weiter scheitert (invalid_signature).
    // Session-Token abgreifen (auth_ok): schaltet das 1-MiB-Body-Limit des
    // Publish-Endpoints frei — anonym gelten 8 KiB (Größen-Checks unten).
    let founderToken = null;
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18, onAuthOk: (m) => { founderToken = m.session_token ?? null; } }));
    const reader = 'AC-1111-11111111';   // darf den Kanal lesen
    const guest = 'AC-2222-22222222';    // darf NICHT lesen
    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-182k');
    const restrictedCh = 'ch-mod-board';
    const JSON_H = { 'Content-Type': 'application/json' };

    // Founder-Anker anlegen (Trial-Abo) — sonst kennt der Server den Gründer nicht.
    await check('setup: subscription init (Founder-Anker) → 200', async () => {
      const ts = Date.now();
      const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    const acls = [{ channel_id: restrictedCh, reader_ids: [founder.deviceId, reader] }];

    // ── Publish-Auth ──────────────────────────────────────────────────────────

    await check('publish: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.deviceId, acls, version: 1 }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('publish: Nicht-Gründer (Mallory signiert sich selbst) → 403', async () => {
      // Mallory behauptet, der Gründer zu sein — Signatur über founder-id mit
      // Mallorys Key. Founder-Anker greift VOR der Signatur: 403 nicht der Gründer.
      const res = await publishAcl(spaceId, mallory, acls, 5, { signer: mallory, claimId: mallory.deviceId });
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'nicht der Gründer', 'error');
    });

    await check('publish: fremde Signatur über Gründer-ID → 401 invalid_signature', async () => {
      const res = await publishAcl(spaceId, founder, acls, 5, { signer: mallory });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('publish: manipulierte acls (Hash bricht) → 401 invalid_signature', async () => {
      // Über die Original-acls signieren, dann den Body mit fremder Allowlist
      // austauschen — der Hash in der kanonischen Zeichenkette passt nicht mehr.
      const ts = Date.now();
      const aclsHash = await canonicalAclsHashHex(acls);
      const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|6|${aclsHash}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const tampered = [{ channel_id: restrictedCh, reader_ids: [founder.deviceId, reader, guest] }];
      const res = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.deviceId, version: 6, timestamp: ts, acls: tampered, signature, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('publish: gültiger Gründer-Nachweis → 200', async () => {
      const res = await publishAcl(spaceId, founder, acls, 10);
      assertEq(res.status, 200, 'status');
      assertEq(res.headers.get('content-type')?.includes('application/json'), true, 'content-type json');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
      assertEq(data.channels, 1, 'channels');
    });

    await check('publish: veraltete Version → 409 stale_version', async () => {
      const res = await publishAcl(spaceId, founder, acls, 9);
      assertEq(res.status, 409, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'stale_version', 'error');
    });

    // ── Sender-Key-Relay-Gate gegen die publizierte Allowlist ──────────────────

    await check('relay: Key an Lese-berechtigten Empfänger → 200', async () => {
      const res = await senderKeyShare(reader, spaceId, restrictedCh);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('relay: Key an NICHT-berechtigten Gast → 403 channel_access_denied', async () => {
      const res = await senderKeyShare(guest, spaceId, restrictedCh);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'channel_access_denied', 'error');
    });

    await check('relay: Kanal ohne Allowlist (global/unpubliziert) → offen (200)', async () => {
      const res = await senderKeyShare(guest, spaceId, 'ch-global-news');
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('relay: anderer Space (kein Eintrag) → offen (200)', async () => {
      const res = await senderKeyShare(guest, 'space-other', restrictedCh);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    // ── Rechte-Entzug: Gast war drin, fällt raus → wird gesperrt ───────────────

    await check('publish: Allowlist verengt (reader raus) → 200', async () => {
      const narrowed = [{ channel_id: restrictedCh, reader_ids: [founder.deviceId] }];
      const res = await publishAcl(spaceId, founder, narrowed, 20);
      assertEq(res.status, 200, 'status');
    });

    await check('relay: vormaliger Leser jetzt gesperrt → 403', async () => {
      const res = await senderKeyShare(reader, spaceId, restrictedCh);
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'channel_access_denied', 'error');
    });

    // ── Kanal aus ACL entfernt → fällt offen (fail-open) ───────────────────────

    await check('publish: leere ACL (Kanal entfernt) → 200', async () => {
      const res = await publishAcl(spaceId, founder, [], 30);
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).channels, 0, 'channels');
    });

    await check('relay: entfernter Kanal jetzt offen → 200', async () => {
      const res = await senderKeyShare(guest, spaceId, restrictedCh);
      assertEq(res.status, 200, 'status');
    });

    // ── Body-Größe (816): Kanäle × Mitglieder muss durch das Rohr passen ──────
    // Die alte pauschale 8-KiB-Grenze von readBody hat jeden Rechte-Push eines
    // realistischen Hauses als mehrdeutigen 400 abgewiesen (im Server-Log nur
    // ein größenloses „too large", vom Feld-/JSON-Fehler nicht unterscheidbar,
    // client-seitig komplett geschluckt) — der Server bekam nie eine Allowlist,
    // das Gate stand dauerhaft fail-open, und kein Test maß je die Größe.
    // Diese Checks halten das Rohr offen (Alltagsgröße → 200 und die Liste
    // WIRKT) und die Ablehnung laut (413 + Größen-Log statt mehrdeutigem 400).

    // 200 Mitglieder × 6 beschränkte Kanäle + Call-Liste ≈ 50 KB — riss die
    // alte 8-KiB-Grenze um das Sechsfache, liegt klar unter dem 1-MiB-Limit.
    // Voll-Breite-IDs (32 Zeichen wie echte `AC-…`-Geräte-IDs), damit die
    // Größenrechnung der Realität entspricht (~35 B pro Leser-Eintrag im JSON).
    const bigReaders = [reader, ...Array.from({ length: 199 }, (_, i) => {
      const hex = i.toString(16).padStart(4, '0').toUpperCase();
      return `AC-${hex}-${hex}-${hex}-${hex}-${hex}-${hex}`;
    })];
    const bigAcls = [
      ...Array.from({ length: 6 }, (_, i) => ({ channel_id: `ch-big-${i}`, reader_ids: bigReaders })),
      { channel_id: '__call__', reader_ids: bigReaders },
    ];

    await check('publish: Alltagsgröße OHNE Session-Token → 413 (anonym bleibt das 8-KiB-Limit)', async () => {
      // DoS-Riegel: die Gründer-Signatur steckt IM Body — vor dem Lesen ist der
      // Aufrufer anonym, und anonym darf niemand den Server MiB-weise puffern
      // lassen. Das große Limit öffnet nur der beim WS-Auth bewiesene Token.
      const res = await publishAcl(spaceId, founder, bigAcls, 40);
      assertEq(res.status, 413, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'body_too_large', 'error');
      assertEq(data.max_bytes, 8192, 'anonym gilt das 8-KiB-Limit');
    });

    await check('publish: Alltagsgröße (200 Mitglieder × 6 Kanäle, ~50 KB) MIT Token → 200', async () => {
      if (!founderToken) throw new Error('kein session_token aus auth_ok — Testaufbau kaputt');
      const bodyBytes = Buffer.byteLength(JSON.stringify({ acls: bigAcls }));
      if (bodyBytes <= 8192) throw new Error(`Testaufbau zu klein (${bodyBytes} B) — muss die alte 8-KiB-Grenze reißen`);
      const res = await publishAcl(spaceId, founder, bigAcls, 40, { token: founderToken });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).channels, 7, 'channels');
    });

    await check('relay: Groß-Allowlist wirkt — gelisteter Leser → 200', async () => {
      const res = await senderKeyShare(reader, spaceId, 'ch-big-0');
      assertEq(res.status, 200, 'status');
    });

    await check('relay: Groß-Allowlist wirkt — Gast → 403', async () => {
      const res = await senderKeyShare(guest, spaceId, 'ch-big-0');
      assertEq(res.status, 403, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'channel_access_denied', 'error');
    });

    // BEWUSST 413 statt 400 prüfen: 400 liefert der Endpoint schon für kaputte
    // Bodies — mit 400 wäre nicht unterscheidbar, ob die Größengrenze griff
    // oder der Feld-/JSON-Check (genau der stumme Alt-Zustand). ~1,17 MB liegt
    // über dem 1-MiB-Limit (CHANNEL_ACL_MAX_BODY_BYTES, server.js), das der
    // Token hier freischaltet — auch ausgewiesene Aufrufer haben eine Kappe.
    await check('publish: Body über 1 MiB MIT Token → 413 body_too_large + Server-Log', async () => {
      const overReaders = Array.from({ length: 30000 }, (_, i) => `AC-${String(i).padStart(32, '0')}`);
      const res = await publishAcl(spaceId, founder, [{ channel_id: 'ch-monster', reader_ids: overReaders }], 50, { token: founderToken });
      assertEq(res.status, 413, 'body über 1 MiB → 413 (nicht der mehrdeutige 400)');
      const data = await res.json();
      assertEq(data.error, 'body_too_large', 'error');
      assertEq(data.max_bytes, 1_048_576, '413 nennt das freigeschaltete Limit (max_bytes)');
      // Kern von 816: die Ablehnung steht MIT Größen im Server-Log (vorher nur
      // ein größenloses „too large"). Match auf das 1-MiB-Limit, damit nicht
      // die Log-Zeile des Anonym-Checks oben (Limit 8192 B) den Check erfüllt.
      await new Promise((r) => setTimeout(r, 100));
      assertEq(
        childOutput.some(([, text]) => text.includes('[Channel-ACL-182k] Rechte-Push abgewiesen') && text.includes('Limit 1048576 B')),
        true, 'Server loggt die Ablehnung mit Grund und Größe',
      );
    });

    await check('relay: abgewiesener Monster-Push hat NICHTS überschrieben (Groß-Allowlist gilt weiter)', async () => {
      const res = await senderKeyShare(guest, spaceId, 'ch-big-0');
      assertEq(res.status, 403, 'status');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
