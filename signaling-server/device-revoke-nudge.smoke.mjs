// Smoke-Test 685 — Geräte-Widerruf: Live-Anstoß + Briefkasten.
//
// Ein entferntes Gerät soll den Säuberungs-Befehl SOFORT bekommen, wenn es
// online ist (WS-Push `device_revoked`, reiner inhaltsloser Weckruf), und ihn
// sonst beim nächsten Start über /identity/revocation-check abholen. Der Server
// speichert nur das signierte Bann-Flag (eiserne Regel) — die Löschung selbst
// entscheidet und verifiziert ausschließlich das Ziel-Gerät (lokales Roster).
//
// Aufbau: Gründer A (primär, bestätigt) + Gerät B unter demselben EUDI-Hash.
// Geprüft:
//   1. A hinterlegt Widerruf für B (signiert) → 200.
//   2. B ist online → B empfängt den WS-Push `device_revoked` (Weckruf).
//   3. B holt /identity/revocation-check → Flag mit Aussteller A, Aktion revoke.
//   4. Widerruf mit kaputter Signatur → 403 invalid_signature.
//   5. Widerruf durch ein FREMDES Konto (anderer Hash) → 403 not_same_account.
//   6. 2941e: Den Briefkasten liest nur B selbst — ohne Nachweis oder mit
//      fremder Signatur 401 (die Aussteller-ID gruppierte sonst Geräte zu
//      einem Konto, für jeden, der Bs Kennung kennt).
//   7. 2941e: B räumt sein Flag weg (/identity/revocation-clear); ein fremdes
//      Gerät kann das nicht.
//   8. 2941e: A entfernt B → (2949as) das Flag danach nimmt der Server noch an,
//      von A, nicht von einem Fremden → B hängt sich mit Anker + eigenem Schlüssel NICHT
//      wieder an (409 device_removed_from_account) — auch nicht über
//      /eudi/register, wenn sonst niemand mehr darunter hängt; ein neues Gerät
//      schon.
//
// Lauf: node signaling-server/device-revoke-nudge.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink, signIdentityUnlink,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('device-revoke-nudge-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// Spiegelbild von reportDeviceRevoked: Signatur über `<target>device-revoke<issuer><issuedAt>`.
async function signRevoke(issuer, targetId, { breakSig = false } = {}) {
  const issuedAt = new Date().toISOString();
  const sigBuf = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, issuer.priv,
    new TextEncoder().encode(targetId + 'device-revoke' + issuer.id + issuedAt),
  );
  const signature = Buffer.from(sigBuf).toString('base64');
  return {
    target_device_id: targetId,
    issuer_device_id: issuer.id,
    action: 'revoke',
    issued_at: issuedAt,
    signature: breakSig ? 'AAAA' + signature.slice(4) : signature,
    public_key_jwk: issuer.jwk,
  };
}

async function sign(key, data) {
  const buf = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  return Buffer.from(buf).toString('base64');
}
// 2941e: Nachweis „ich bin das Gerät selbst" — Signatur über `<id><domain><ts>`.
async function signSelf(self, domain) {
  const timestamp = new Date().toISOString();
  return { device_id: self.id, timestamp, signature: await sign(self.priv, self.id + domain + timestamp), public_key_jwk: self.jwk };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-685-revoke-nudge';

  const A = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert');
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Handy A' }))).status, 200, 'setup: A verknüpft');
  const B = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'PC B' }))).status, 200, 'setup: B verknüpft');

  // B geht online und lauscht auf den Live-Anstoß.
  let tokenB = null;
  const wsB = await online(TEST_PORT, B, { onAuthOk: (m) => { tokenB = m.session_token ?? null; } });
  const nudgePromise = new Promise((resolveNudge) => {
    const timer = setTimeout(() => resolveNudge(null), 4000);
    wsB.on('message', (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'device_revoked') { clearTimeout(timer); resolveNudge(msg); }
      } catch {}
    });
  });

  console.log('--- 1) A hinterlegt Widerruf für B ---');
  const r1 = await post('/identity/revoke', await signRevoke(A, B.id));
  assertEq(r1.status, 200, '1 revoke Status');

  console.log('--- 2) B (online) bekommt den Live-Anstoß device_revoked ---');
  const nudge = await nudgePromise;
  assertEq(nudge?.type ?? null, 'device_revoked', '2 Push-Typ');
  assertEq(nudge?.device_id ?? null, B.id, '2 Push-Ziel');

  console.log('--- 3) Briefkasten: revocation-check liefert das Flag ---');
  const r3 = await post('/identity/revocation-check', await signSelf(B, 'device-revocation-check'));
  assertEq(r3.status, 200, '3 check Status');
  assertEq(r3.json?.revocation?.issuer_device_id ?? null, A.id, '3 Aussteller');
  assertEq(r3.json?.revocation?.action ?? null, 'revoke', '3 Aktion');
  // Der Aussteller-Pubkey darf NICHT mitkommen — das Ziel verifiziert nur gegen
  // sein lokales Roster.
  assertEq('public_key_jwk' in (r3.json?.revocation ?? {}), false, '3 kein Server-Pubkey');

  // 2941e: der Weg der App — Session-Token aus dem signierten Handshake.
  const r3t = await fetch(`${BASE}/identity/revocation-check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': String(tokenB) },
    body: JSON.stringify({ device_id: B.id }),
  });
  assertEq(r3t.status, 200, '3 mit Session-Token');
  assertEq((await r3t.json())?.revocation?.issuer_device_id ?? null, A.id, '3 Token: Aussteller');

  console.log('--- 4) kaputte Signatur wird abgewiesen ---');
  const r4 = await post('/identity/revoke', await signRevoke(A, B.id, { breakSig: true }));
  assertEq(r4.status, 403, '4 Status');
  assertEq(r4.json?.error, 'invalid_signature', '4 Fehler');

  console.log('--- 5) fremdes Konto kann kein Flag setzen ---');
  const STRANGER_HASH = 'eudi-hash-685-stranger';
  const S = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(S, STRANGER_HASH))).status, 200, 'setup: Fremder registriert');
  assertEq((await post('/identity/link', await signIdentityLink(S, STRANGER_HASH, { device_name: 'Fremd' }))).status, 200, 'setup: Fremder verknüpft');
  const r5 = await post('/identity/revoke', await signRevoke(S, B.id));
  assertEq(r5.status, 403, '5 Status');
  assertEq(r5.json?.error, 'not_same_account', '5 Fehler');

  // 2941bx: only an EUDI-verified, non-storage device of the account may lock
  // another one from afar. B was linked after the founder and is unconfirmed.
  console.log('--- 5b) ein unbestätigtes Gerät kann nicht widerrufen ---');
  const r5b = await post('/identity/revoke', await signRevoke(B, A.id));
  assertEq(r5b.status, 403, '5b Status');
  assertEq(r5b.json?.error, 'device_not_verified', '5b Fehler');
  console.log('--- 5c) ein Nest kann nicht widerrufen ---');
  const N = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(N, HASH, { device_name: 'Nest', role: 'storage' }))).status, 200, 'setup: Nest verknüpft');
  const r5c = await post('/identity/revoke', await signRevoke(N, B.id));
  assertEq(r5c.status, 403, '5c Status');
  assertEq(r5c.json?.error, 'issuer_is_storage_device', '5c Fehler');

  console.log('--- 6) 2941e: nur B selbst liest den Briefkasten ---');
  // 3004d: the bare old query (device_id only, what the live app sends) is
  // answered again until live carries 0eb48888 — a removed device must lock.
  const r6 = await post('/identity/revocation-check', { device_id: B.id });
  assertEq(r6.status, 200, '6 alte Form (3004d)');
  assertEq(r6.json?.revocation?.action ?? null, 'revoke', '6 alte Form: Flag');
  const r6t = await post('/identity/revocation-check', { device_id: B.id, timestamp: Date.now(), signature: 'AAAA' });
  assertEq(r6t.status, 401, '6 kaputter Nachweis bleibt 401');
  const forgedCheck = await signSelf(S, 'device-revocation-check');
  forgedCheck.device_id = B.id;
  assertEq((await post('/identity/revocation-check', forgedCheck)).status, 401, '6 fremde Signatur');

  console.log('--- 7) 2941e: B räumt sein Flag weg, ein Fremder nicht ---');
  const forgedClear = await signSelf(A, 'device-revoke-clear');
  forgedClear.device_id = B.id;
  assertEq((await post('/identity/revocation-clear', forgedClear)).status, 401, '7 fremd: Status');
  assertEq((await post('/identity/revocation-check', await signSelf(B, 'device-revocation-check'))).json?.revocation?.action ?? null, 'revoke', '7 fremd: Flag steht noch');
  assertEq((await post('/identity/revocation-clear', await signSelf(B, 'device-revoke-clear'))).status, 200, '7 selbst: Status');
  const r7 = await post('/identity/revocation-check', await signSelf(B, 'device-revocation-check'));
  assertEq(r7.status === 200 && r7.json ? r7.json.revocation : 'keine Antwort', null, '7 Briefkasten leer');

  console.log('--- 8) 2941e: entferntes Gerät hängt sich nicht wieder an ---');
  assertEq((await post('/identity/unlink', await signIdentityUnlink(A, HASH, B.id))).status, 200, '8 A entfernt B');
  // 2949as: the app's order — unlink FIRST, then the flag (2943bp). The target
  // has no link row any more; the flag must still be taken, from A only.
  const r8f = await post('/identity/revoke', await signRevoke(A, B.id));
  assertEq(r8f.status, 200, '8 Flag nach dem Entlinken: Status');
  assertEq((await post('/identity/revocation-check', await signSelf(B, 'device-revocation-check'))).json?.revocation?.issuer_device_id ?? null, A.id, '8 Flag nach dem Entlinken: B liest es');
  const r8s = await post('/identity/revoke', await signRevoke(S, B.id));
  assertEq(r8s.json?.error, 'not_same_account', '8 Fremder nach dem Entlinken: weiter abgewiesen');
  const r8 = await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'PC B' }));
  assertEq(r8.status, 409, '8 B mit Anker allein: Status');
  assertEq(r8.json?.error, 'device_removed_from_account', '8 B mit Anker allein: Fehler');
  // Ein echtes Wieder-Koppeln bringt eine neue Geräte-ID mit — das geht weiter.
  const B2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(B2, HASH, { device_name: 'PC B neu' }))).status, 200, '8 neu gekoppelt');
  // Selbst entlinken ist freiwillig gehen — dorthin darf ein Gerät zurück.
  assertEq((await post('/identity/unlink', await signIdentityUnlink(A, HASH, B2.id))).status, 200, '8 A entfernt B2');
  assertEq((await post('/identity/unlink', await signIdentityUnlink(A, HASH, A.id))).status, 200, '8 A geht selbst');
  // Jetzt hängt niemand mehr unter dem Anker — B gründet ihn trotzdem nicht neu.
  const r8r = await post('/eudi/register', await signEudiRegister(B, HASH));
  assertEq(r8r.status, 409, '8 B über /eudi/register: Status');
  assertEq(r8r.json?.error, 'device_removed_from_account', '8 B über /eudi/register: Fehler');
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Handy A' }))).status, 200, '8 A darf zurück');

  try { wsB.close(); } catch {}
  console.log('\nALLE PRÜFUNGEN BESTANDEN');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.message ?? String(err)));
  for (const [kind, line] of childOutput.slice(-20)) console.error(`[server ${kind}] ${line.trimEnd()}`);
} finally {
  child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
