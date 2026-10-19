// Smoke-Test für Aufgabe 343c — Schutzschalter „Kontakt-Anfragen von Unbekannten".
//
// Pro Nutzer ein server-seitiges Flag (user_auth.accept_unknown_requests):
//   - GET  /contact-request-policy/:id   liest es (eigentümer-signiert).
//   - POST /contact-request-policy        setzt es (eigentümer-signiert).
// Steht es auf aus, nimmt /contact-request die Anfrage an wie eine zugestellte (202) und verwirft sie (3404o; bis dahin 403 `requests_disabled`) —
// der Absender bekommt das offen angezeigt (kein Versteckspiel). Server-seitig,
// weil die Durchsetzung beim Senden passieren muss (Ziel evtl. offline).
//
// Geprüft wird:
//   1. Default ohne eigene Wahl  → ab 12 GET accept=false und /contact-request
//      → 403 (2943bv, Aras: Fremde standardmäßig aus); unter 12 accept=true —
//      dort geht die Anfrage an den Verwalter und darf hier nicht abprallen.
//   2. POST unsigniert           → 401 signature_required.
//   3. POST fremde Signatur      → 401 invalid_signature.
//   4. POST accept=false (gültig)→ 200, GET spiegelt accept=false.
//   5. /contact-request ans Ziel → 202 wie zugestellt, kommt aber nicht an (3404o).
//   6. POST accept=true (gültig) → 200, /contact-request → 202 (buffered).
//   7. POST für eine gelöschte Kennung → 410 account_deleted, keine neue Zeile
//      (2943 MED 9).
//
// Lauf: `node signaling-server/contact-request-policy.smoke.mjs`.

import { spawn } from 'child_process';
import Database from 'better-sqlite3';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('contact-request-policy-smoke.db');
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
function assertTrue(cond, label) {
  if (!cond) throw new Error(`${label}`);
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
  // 374: Server zertifiziert nur noch die volle 96-Bit-ID (12 Byte, 24 Hex).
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
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
function encodeSharePayload(id) {
  const share = {
    v: 1, deviceId: id.deviceId, displayName: 'Smoke',
    publicKeyJwk: id.publicKeyJwk, exp: Date.now() + 86_400_000, n: 'smoke-nonce',
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}

// Signierter GET — liest das eigene Flag. Der Nachweis reist in den
// x-aregoland-*-Headern (2955cq); die Query-Form ist seit 2955br keine mehr.
async function getPolicy(id) {
  const ts = Date.now();
  const sig = await signCanonical(id.privateKey, `contact-request-policy|${id.deviceId}|${ts}`);
  const res = await fetch(`${BASE}/contact-request-policy/${encodeURIComponent(id.deviceId)}`, {
    headers: { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(id.publicKeyJwk) },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
// Signierter POST — setzt das eigene Flag (optional mit fremdem Signierer).
async function postPolicy(id, accept, { signer = id, signed = true, ts = Date.now() } = {}) {
  const body = { deviceId: id.deviceId, accept, timestamp: ts, publicKeyJwk: id.publicKeyJwk };
  if (signed) {
    body.signature = await signCanonical(signer.privateKey, `contact-request-policy|${id.deviceId}|${accept ? 1 : 0}|${ts}`);
  }
  const res = await fetch(`${BASE}/contact-request-policy`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
async function sendContactRequest(sender, targetId) {
  const ts = Date.now();
  const sig = await signCanonical(sender.privateKey, `contact-request|${sender.deviceId}|${targetId}|${ts}`);
  const res = await fetch(`${BASE}/contact-request/${encodeURIComponent(targetId)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: encodeSharePayload(sender), signature: sig, timestamp: ts }),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// 1057c: Identitäten VOR dem Server-Start — ihre IDs müssen in die
// Hand-Freischalt-Liste, die der Server beim Hochfahren einliest.
const victim = await generateIdentity();  // Ziel, das das Flag setzt
const alice = await generateIdentity();    // der Anfragende
const mallory = await generateIdentity();  // fremder Signierer
const kid = await generateIdentity();      // Kind-Konto unter 12 (2943bv)

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // 1057c: „Anfragen erlauben" EINschalten braucht FSK 12 (2952jn).
      // Victim ist ein Erwachsener; Mallory bleibt bewusst ohne Stufe.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [victim.deviceId]: 18, [alice.deviceId]: 18 }),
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

    // 374: signierte HTTP-Anfragen werden gegen den live im WS-Login bewiesenen
    // Schlüssel geprüft. Alice signiert /contact-request → sie muss online sein
    // (Erwachsene, fsk 18). Victim signiert nur seine eigene Policy (GET/POST mit
    // mitgeliefertem, selbst-zertifizierendem 96-Bit-Schlüssel) und MUSS offline
    // bleiben: der letzte Check erwartet, dass die Anfrage ans offline-Ziel NICHT
    // zugestellt wird (delivered=false). Mallory ist der fremde Signierer (offline).
    sockets.push(await online(TEST_PORT, { id: alice.deviceId, jwk: alice.publicKeyJwk, priv: alice.privateKey }, { fsk: 18 }));

    // 1057c: Die hand-geprüfte Stufe wird beim WS-Login in die Konto-Zeile
    // geschrieben (applyManualAccountFsk) — ein Gerät, das sich nie anmeldet,
    // bleibt auf 0. Victim meldet sich darum EINMAL kurz an und geht sofort
    // wieder offline; für den letzten Check (Zustellung ans offline-Ziel) zählt
    // nur, dass es beim /contact-request nicht mehr verbunden ist. So läuft es
    // auch in echt: Stufe holen, dann Gerät weglegen.
    const victimSocket = await online(TEST_PORT, { id: victim.deviceId, jwk: victim.publicKeyJwk, priv: victim.privateKey });
    victimSocket.close();
    await new Promise((r) => setTimeout(r, 250));

    // 2943bv: the child at 6 logs in once too, so its level is on its row.
    const kidSocket = await online(TEST_PORT, { id: kid.deviceId, jwk: kid.publicKeyJwk, priv: kid.privateKey }, { fsk: 6 });
    kidSocket.close();
    await new Promise((r) => setTimeout(r, 250));

    await check('Default ohne eigene Wahl ab 12 → GET accept=false (2943bv)', async () => {
      const { status, data } = await getPolicy(victim);
      assertEq(status, 200, 'status');
      assertEq(data.accept, false, 'accept default');
    });

    // 3404o (Aras 3404f): a refused request answers like a delivered one — no
    // 403, no error word. Before, 202 vs 403 told a stranger whether a target
    // that never chose was under 12.
    await check('Default ab 12 → /contact-request 202 wie zugestellt, ohne Absage-Wort (3404o)', async () => {
      const { status, data } = await sendContactRequest(alice, victim.deviceId);
      assertEq(status, 202, 'status');
      assertEq(data.error, undefined, 'no error word');
      assertEq(data.buffered, false, 'buffered');
    });

    await check('Default unter 12 → GET accept=true, die Anfrage kommt an der Annahme vorbei zum Verwalter-Weg (2943bv)', async () => {
      const { data } = await getPolicy(kid);
      assertEq(data.accept, true, 'accept default below 12');
      const req = await sendContactRequest(alice, kid.deviceId);
      assertEq(req.status, 202, 'request status below 12');
    });

    await check('POST unsigniert → 401 signature_required', async () => {
      const { status, data } = await postPolicy(victim, false, { signed: false });
      assertEq(status, 401, 'status');
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('POST fremde Signatur → 401 invalid_signature', async () => {
      const { status, data } = await postPolicy(victim, false, { signer: mallory });
      assertEq(status, 401, 'status');
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('POST accept=false → 200, GET spiegelt accept=false', async () => {
      const post = await postPolicy(victim, false);
      assertEq(post.status, 200, 'post status');
      assertEq(post.data.accept, false, 'post accept');
      const get = await getPolicy(victim);
      assertEq(get.data.accept, false, 'get accept');
    });

    await check('/contact-request bei aus → 202, kommt aber beim live verbundenen Ziel nicht an (3404o)', async () => {
      const live = await online(TEST_PORT, { id: victim.deviceId, jwk: victim.publicKeyJwk, priv: victim.privateKey });
      let reached = 0;
      live.on('message', (m) => { try { if (JSON.parse(m.toString()).type === 'contact_request') reached++; } catch { /* other frame */ } });
      const { status, data } = await sendContactRequest(alice, victim.deviceId);
      assertEq(status, 202, 'status');
      assertEq(data.error, undefined, 'no error word');
      await new Promise((r) => setTimeout(r, 300));
      assertEq(reached, 0, 'frames at the target');
      live.close();
      await new Promise((r) => setTimeout(r, 250));
    });

    await check('POST accept=true → 200, /contact-request → 202 (live-only, Ziel offline → nicht zugestellt)', async () => {
      // 371d: Live-only — Ziel offline → 202 ohne Zustellung, ohne Puffern.
      const post = await postPolicy(victim, true);
      assertEq(post.status, 200, 'post status');
      assertEq(post.data.accept, true, 'post accept');
      const req = await sendContactRequest(alice, victim.deviceId);
      assertEq(req.status, 202, 'request status');
      // 1377f: ohne Grund für das Paar (hier: nur ein Schlüssel, keine Beziehung)
      // sagt der Server nicht, ob zugestellt wurde — `null` statt `false`.
      assertEq(req.data.delivered, null, 'delivered (ohne Grund: keine Auskunft)');
      assertEq(req.data.buffered, false, 'buffered (live-only)');
    });

    // 2943 (MED 9, 3041l): a deleted account's id gets no fresh `user_auth`
    // row back through this door — the upsert would revive it. Same answer as
    // at /directory: 410 account_deleted.
    await check('POST für eine gelöschte Kennung → 410 account_deleted, keine neue Zeile', async () => {
      const gone = await generateIdentity();
      const sdb = new Database(TEST_DB);
      try {
        sdb.prepare('INSERT INTO deleted_device_ids (device_id, deleted_at) VALUES (?, ?)').run(gone.deviceId, new Date().toISOString());
      } finally { sdb.close(); }
      const post = await postPolicy(gone, false);
      assertEq(post.status, 410, 'status');
      assertEq(post.data.error, 'account_deleted', 'error');
      const rdb = new Database(TEST_DB, { readonly: true });
      const row = rdb.prepare('SELECT 1 FROM user_auth WHERE device_id = ?').get(gone.deviceId);
      rdb.close();
      assertEq(row, undefined, 'keine user_auth-Zeile entstanden');
      const alive = await generateIdentity();
      assertEq((await postPolicy(alive, false)).status, 200, 'Gegenprobe: dieselbe Bitte einer lebenden Kennung → 200');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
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
