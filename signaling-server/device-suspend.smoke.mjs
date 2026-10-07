// Smoke-Test 1159 — Fern-Stilllegung: Briefkasten, Live-Anstoß, Trennung vom Widerruf.
//
// Ein eigenes Gerät aus der Ferne stilllegen, ohne es aus dem Konto zu werfen.
// Der Server ist auch hier nur blinder Briefkasten: er hält Flag + Signatur +
// den Fingerabdruck des EUDI-Nachweises, sonst nichts. Ob wirklich gesperrt
// wird, entscheidet allein das Ziel-Gerät (Signatur gegen sein lokales Roster).
//
// Die WICHTIGSTE Prüfung ist Nr. 6: Stilllegung und Widerruf liegen in
// GETRENNTEN Töpfen. Die Flag-Ablage ist ein Ein-Weg-Schalter pro Ziel
// (`ON CONFLICT(target_device_id) DO UPDATE`) — teilten sie sich eine Zeile,
// überschriebe eine später abgesetzte Stilllegung den echten Widerruf, und ein
// aus dem Konto geworfenes Gerät käme mit einer Sperre davon, die sein Halter
// selbst wieder aufmacht.
//
// Aufbau: Gründer A + Gerät B unter demselben EUDI-Hash.
// Geprüft:
//   1. A legt B still (signiert) → 200.
//   2. B ist online → B empfängt den WS-Push `device_suspended` (Weckruf).
//   3. B holt /identity/suspension-check → Flag mit Aussteller A, Fingerabdruck,
//      und OHNE Server-Pubkey.
//   4. kaputte Signatur → 403 invalid_signature.
//   5. fremdes Konto → 403 not_same_account.
//   6. Widerruf und Stilllegung überschreiben sich NICHT gegenseitig.
//   7. Fingerabdruck fehlt / ist kein SHA-256 → 400 (kein Weg zurück = kein Flag).
//   8. B räumt sein eigenes Flag weg (signiert) → 200, Briefkasten leer.
//   9. Ein FREMDES Gerät kann Bs Flag nicht wegräumen → 403.
//
// Lauf: node signaling-server/device-suspend.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('device-suspend-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Ein plausibler Nachweis-Fingerabdruck: 64 Hex-Zeichen, so wie ihn
// `eudiProofFingerprint` (SHA-256) liefert.
const FP = 'a'.repeat(64);
const FP2 = 'b'.repeat(64);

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
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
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
async function sign(key, data) {
  const buf = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  return Buffer.from(buf).toString('base64');
}
// Spiegelbild von reportDeviceSuspended: Signatur über
// `<target>device-suspend<issuer><issuedAt><fingerprint>`.
async function signSuspend(issuer, targetId, { breakSig = false, fingerprint = FP } = {}) {
  const issuedAt = new Date().toISOString();
  const signature = await sign(issuer.priv, targetId + 'device-suspend' + issuer.id + issuedAt + String(fingerprint ?? ''));
  return {
    target_device_id: targetId,
    issuer_device_id: issuer.id,
    action: 'suspend',
    issued_at: issuedAt,
    proof_fingerprint: fingerprint,
    signature: breakSig ? 'AAAA' + signature.slice(4) : signature,
    public_key_jwk: issuer.jwk,
  };
}
// Spiegelbild von reportDeviceRevoked.
async function signRevoke(issuer, targetId) {
  const issuedAt = new Date().toISOString();
  return {
    target_device_id: targetId,
    issuer_device_id: issuer.id,
    action: 'revoke',
    issued_at: issuedAt,
    signature: await sign(issuer.priv, targetId + 'device-revoke' + issuer.id + issuedAt),
    public_key_jwk: issuer.jwk,
  };
}
// 2941e: Die Briefkästen antworten nur dem Gerät selbst — hier mit eigener
// Signatur über `<id>device-<kind>-check<ts>` (die App weist sich über den
// Session-Token aus, beide Wege gehen über `callerIsDevice`).
async function signCheck(self, kind) {
  const timestamp = new Date().toISOString();
  return {
    device_id: self.id,
    timestamp,
    signature: await sign(self.priv, self.id + `device-${kind}-check` + timestamp),
    public_key_jwk: self.jwk,
  };
}
// Spiegelbild von clearOwnSuspensionFlag.
async function signClear(self) {
  const issuedAt = new Date().toISOString();
  return {
    device_id: self.id,
    issued_at: issuedAt,
    signature: await sign(self.priv, self.id + 'device-suspend-clear' + issuedAt),
    public_key_jwk: self.jwk,
  };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-1159-suspend';

  const A = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(A, HASH))).status, 200, 'setup: A registriert');
  assertEq((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Handy A' }))).status, 200, 'setup: A verknüpft');
  const B = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'PC B' }))).status, 200, 'setup: B verknüpft');

  // B geht online und lauscht auf den Live-Anstoß.
  const wsB = await online(TEST_PORT, B);
  const nudgePromise = new Promise((resolveNudge) => {
    const timer = setTimeout(() => resolveNudge(null), 4000);
    wsB.on('message', (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'device_suspended') { clearTimeout(timer); resolveNudge(msg); }
      } catch {}
    });
  });

  console.log('--- 1) A legt B still ---');
  const r1 = await post('/identity/suspend', await signSuspend(A, B.id));
  assertEq(r1.status, 200, '1 suspend Status');

  console.log('--- 2) B (online) bekommt den Live-Anstoß device_suspended ---');
  const nudge = await nudgePromise;
  assertEq(nudge?.type ?? null, 'device_suspended', '2 Push-Typ');
  assertEq(nudge?.device_id ?? null, B.id, '2 Push-Ziel');

  console.log('--- 3) Briefkasten: suspension-check liefert das Flag ---');
  const r3 = await post('/identity/suspension-check', await signCheck(B, 'suspension'));
  assertEq(r3.status, 200, '3 check Status');
  assertEq(r3.json?.suspension?.issuer_device_id ?? null, A.id, '3 Aussteller');
  assertEq(r3.json?.suspension?.action ?? null, 'suspend', '3 Aktion');
  assertEq(r3.json?.suspension?.proof_fingerprint ?? null, FP, '3 Fingerabdruck kommt mit');
  // Der Aussteller-Pubkey darf NICHT mitkommen — das Ziel verifiziert nur gegen
  // sein lokales Roster. Sonst könnte ein übernommener Server einen eigenen
  // Schlüssel unterschieben und jede Stilllegung erzwingen.
  assertEq('public_key_jwk' in (r3.json?.suspension ?? {}), false, '3 kein Server-Pubkey');

  console.log('--- 3b) 2941e: kein Flag für Fremde (Konto-Gruppierung) ---');
  // Aussteller-ID und Fingerabdruck gruppieren Geräte zu einem Konto. Wer nur
  // Bs Kennung kennt, bekommt nichts — auch nicht mit eigener Signatur.
  // 3004d: the bare old query (device_id only, what the live app sends) is
  // answered again until live carries 0eb48888 — a suspended device must lock.
  const r3b = await post('/identity/suspension-check', { device_id: B.id });
  assertEq(r3b.status, 200, '3b alte Form (3004d)');
  assertEq(r3b.json?.suspension?.action ?? null, 'suspend', '3b alte Form: Flag');
  const r3t = await post('/identity/suspension-check', { device_id: B.id, timestamp: Date.now(), signature: 'AAAA' });
  assertEq(r3t.status, 401, '3b kaputter Nachweis bleibt 401');
  const forgedCheck = await signCheck(A, 'suspension');
  forgedCheck.device_id = B.id;
  assertEq((await post('/identity/suspension-check', forgedCheck)).status, 401, '3b fremde Signatur');

  console.log('--- 4) kaputte Signatur wird abgewiesen ---');
  const r4 = await post('/identity/suspend', await signSuspend(A, B.id, { breakSig: true }));
  assertEq(r4.status, 403, '4 Status');
  assertEq(r4.json?.error, 'invalid_signature', '4 Fehler');

  console.log('--- 4b) Fingerabdruck ist mitsigniert (Tausch fliegt auf) ---');
  // Der Server darf den Fingerabdruck nicht gegen einen eigenen tauschen können:
  // die Signatur deckt ihn mit ab. Hier signieren wir über FP und schicken FP2.
  const swapped = await signSuspend(A, B.id, { fingerprint: FP });
  swapped.proof_fingerprint = FP2;
  const r4b = await post('/identity/suspend', swapped);
  assertEq(r4b.status, 403, '4b Status');
  assertEq(r4b.json?.error, 'invalid_signature', '4b Fehler');

  console.log('--- 5) fremdes Konto kann nichts stilllegen ---');
  const STRANGER_HASH = 'eudi-hash-1159-stranger';
  const S = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(S, STRANGER_HASH))).status, 200, 'setup: Fremder registriert');
  assertEq((await post('/identity/link', await signIdentityLink(S, STRANGER_HASH, { device_name: 'Fremd' }))).status, 200, 'setup: Fremder verknüpft');
  const r5 = await post('/identity/suspend', await signSuspend(S, B.id));
  assertEq(r5.status, 403, '5 Status');
  assertEq(r5.json?.error, 'not_same_account', '5 Fehler');

  // 2941bx: only an EUDI-verified, non-storage device of the account may lock
  // another one from afar. B was linked after the founder and is unconfirmed.
  console.log('--- 5b) ein unbestätigtes Gerät kann nicht stilllegen ---');
  const r5b = await post('/identity/suspend', await signSuspend(B, A.id));
  assertEq(r5b.status, 403, '5b Status');
  assertEq(r5b.json?.error, 'device_not_verified', '5b Fehler');
  console.log('--- 5c) ein Nest kann nicht stilllegen ---');
  const N = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(N, HASH, { device_name: 'Nest', role: 'storage' }))).status, 200, 'setup: Nest verknüpft');
  const r5c = await post('/identity/suspend', await signSuspend(N, B.id));
  assertEq(r5c.status, 403, '5c Status');
  assertEq(r5c.json?.error, 'issuer_is_storage_device', '5c Fehler');

  console.log('--- 6) Widerruf und Stilllegung löschen sich NICHT gegenseitig ---');
  // Erst ein echter Widerruf für B …
  assertEq((await post('/identity/revoke', await signRevoke(A, B.id))).status, 200, '6 Widerruf gesetzt');
  // … dann eine Stilllegung obendrauf. Läge beides in derselben Zeile, wäre der
  // Widerruf jetzt weg — genau der Fall, den die zwei Tabellen ausschließen.
  assertEq((await post('/identity/suspend', await signSuspend(A, B.id, { fingerprint: FP2 }))).status, 200, '6 Stilllegung gesetzt');
  const rev6 = await post('/identity/revocation-check', await signCheck(B, 'revocation'));
  assertEq(rev6.json?.revocation?.action ?? null, 'revoke', '6 Widerruf steht noch');
  const sus6 = await post('/identity/suspension-check', await signCheck(B, 'suspension'));
  assertEq(sus6.json?.suspension?.action ?? null, 'suspend', '6 Stilllegung steht auch');
  assertEq(sus6.json?.suspension?.proof_fingerprint ?? null, FP2, '6 neuer Fingerabdruck');

  console.log('--- 7) ohne brauchbaren Fingerabdruck kein Flag ---');
  // Ein Flag ohne Weg zurück wäre ein Ziegelstein — der Server nimmt es gar
  // nicht erst an.
  const noFp = await signSuspend(A, B.id, { fingerprint: '' });
  delete noFp.proof_fingerprint;
  assertEq((await post('/identity/suspend', noFp)).status, 400, '7 fehlt ganz');
  const badFp = await signSuspend(A, B.id, { fingerprint: 'nicht-hex' });
  const r7b = await post('/identity/suspend', badFp);
  assertEq(r7b.status, 400, '7 kein SHA-256');
  assertEq(r7b.json?.error, 'bad_proof_fingerprint', '7 Fehler');

  console.log('--- 8) B räumt sein eigenes Flag weg ---');
  const r8 = await post('/identity/suspension-clear', await signClear(B));
  assertEq(r8.status, 200, '8 clear Status');
  assertEq((await post('/identity/suspension-check', await signCheck(B, 'suspension'))).json?.suspension ?? null, null, '8 Briefkasten leer');
  // Der Widerruf bleibt davon unberührt — er ist die schwerere Sache, und sein
  // eigener Räum-Weg (/identity/revocation-clear, 2941e) ist ein anderer.
  const rev8 = await post('/identity/revocation-check', await signCheck(B, 'revocation'));
  assertEq(rev8.json?.revocation?.action ?? null, 'revoke', '8 Widerruf unberührt');

  console.log('--- 9) ein fremdes Gerät kann Bs Flag nicht wegräumen ---');
  assertEq((await post('/identity/suspend', await signSuspend(A, B.id))).status, 200, '9 Flag neu gesetzt');
  // A signiert mit SEINEM Schlüssel, nennt aber B als device_id.
  const forged = await signClear(A);
  forged.device_id = B.id;
  const r9 = await post('/identity/suspension-clear', forged);
  assertEq(r9.status, 403, '9 Status');
  assertEq((await post('/identity/suspension-check', await signCheck(B, 'suspension'))).json?.suspension?.action ?? null, 'suspend', '9 Flag steht noch');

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
