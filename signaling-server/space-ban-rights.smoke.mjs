// Wer einen Haus-Bann setzen, lesen und aufheben darf (Deckblatt 1286).
//
// DAS LOCH: `POST /space-ban`, `GET /space-bans` und `POST /space-ban/<id>/revoke`
// prüften nur, dass der Anrufer SEINE EIGENE ID besitzt (Signatur) — nie, dass
// er im Haus etwas darf. Drei Unbeteiligte ohne jeden Bezug zum Haus konnten
// einen Bann setzen, die ganze Liste lesen und ihn wieder aufheben; der Server
// setzte ihn dazwischen am Beitritt durch. Und `GET /space-bans-for-user` gab dem
// Gebannten die `id` seiner Zeile mit — genau das, was zum Aufheben reichte.
//
// Die Regel (S17, P11): Hausrecht hat der GRÜNDER, gelesen aus dem, was der
// Server über das Haus festhält (`public_spaces` / `space_subscriptions`), nie
// aus dem Aufruf. Andere Rollen kennt der Server nicht.
//
// Geprüft:
//   1. Ausgangslage: das Opfer kommt ins Haus.
//   2. Unbeteiligter A bannt → 403 `not_space_founder`, Opfer kommt weiter rein. [Kern]
//   3. Gründer bannt → 200, Opfer 403 `space_banned`.
//   4. Unbeteiligter B liest die Liste → 403 (keine leere Liste); Gründer → 1. [Kern]
//   5. Unbeteiligter B hebt mit der `id` auf → 403, Bann greift weiter.      [Kern]
//   6. Opfer sieht seinen Bann — ohne `id`, ohne `set_by`; mit der `id` aus dem
//      Gründer-Blick hebt es trotzdem nicht auf (403).                       [Kern]
//   7. Gründer-Wechsel: der ursprüngliche Setzer ist nicht mehr Gründer → 403;
//      der neue Gründer hebt auf → 200, Opfer kommt wieder rein.
//   8. Haus ohne bekannten Gründer: auch wer „Gründer" behauptet → 403.
//
// 2912am: Bannen ist ein Rollen-Recht, das der Gründer vergibt (Standard aus,
// auch für Admins). Der Gründer-Client publiziert die Geräte der Träger unter der
// reservierten Liste `__moderate__`; ohne Liste bleibt es beim Gründer (fail-closed).
//   9. Keine Liste: Träger und Admin bannen → 403.                          [Kern]
//  10. Liste = [Träger]: Träger bannt → 200, Opfer 403; Träger und Gründer
//      bannen sich nicht selbst (4012x, 403 `target_is_self`); Admin (nicht auf der
//      Liste) hebt auf → 403; Träger bannt den Gründer nicht.               [Kern]
//  11. Liste wieder weg: Träger hebt auf → 403; Gründer hebt auf → 200.     [Kern]
//
// Lauf: node signaling-server/space-ban-rights.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online, signEudiRegister } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-ban-rights-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try {
    await fn();
    checksOk++;
    console.log(`✓ ${name}`);
  } catch (err) {
    checksFail++;
    console.error(`✗ ${name} — ${err?.message || err}`);
  }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const childOutput = [];
let childExit = null;
let child = null;

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function json(r) { return { status: r.status, data: await r.json().catch(() => ({})) }; }

// 2945: `v2` signs the reason too (`space-ban-set:v2|…|<reason, URI-encoded>|ts`);
// without it the bare legacy canonical — refused since 2957g.
async function setBan(caller, spaceId, targetId, { v2 = true, reason = 'Smoke', signedReason = reason } = {}) {
  const ts = Date.now();
  const canonical = v2
    ? `space-ban-set:v2|${caller.id}|${spaceId}|${targetId}|${encodeURIComponent(signedReason)}|${ts}`
    : `space-ban-set|${caller.id}|${spaceId}|${targetId}|${ts}`;
  const signature = await signCanonical(caller.priv, canonical);
  return json(await fetch(`${BASE}/space-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({
      space_id: spaceId, device_id: targetId, set_by: caller.id, reason,
      timestamp: ts, signature, set_by_public_key_jwk: caller.jwk,
    }),
  }));
}
async function listBans(caller, spaceId) {
  const ts = Date.now();
  const sig = await signCanonical(caller.priv, `space-bans-list|${caller.id}|${spaceId}|${ts}`);
  // 2955br: the proof travels in headers only (2955cq).
  const q = new URLSearchParams({ space_id: spaceId });
  return json(await fetch(`${BASE}/space-bans?${q}`, { headers: {
    'x-aregoland-id': caller.id, 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(caller.jwk),
  } }));
}
async function bansForSelf(id) {
  const ts = Date.now();
  const sig = await signCanonical(id.priv, `space-bans-for-user|${id.id}|${id.id}|${ts}`);
  const q = new URLSearchParams({ device_id: id.id });
  return json(await fetch(`${BASE}/space-bans-for-user?${q}`, { headers: {
    'x-aregoland-id': id.id, 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(id.jwk),
  } }));
}
async function revokeBan(caller, banId) {
  const ts = Date.now();
  const signature = await signCanonical(caller.priv, `space-ban-revoke|${caller.id}|${banId}|${ts}`);
  return json(await fetch(`${BASE}/space-ban/${encodeURIComponent(banId)}/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({ revoked_by: caller.id, signature, timestamp: ts, revoked_by_public_key_jwk: caller.jwk }),
  }));
}
// Der echte Durchsetzungspunkt (`findActiveSpaceBan` in /join-request).
async function joinRequest(id, spaceId, gruenderId) {
  const ts = Date.now();
  const signature = await signCanonical(id.priv, `join-request|${id.id}|${spaceId}|${gruenderId}|${ts}`);
  return json(await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_id: id.id, space_id: spaceId, gruender_id: gruenderId,
      timestamp: ts, signature, user_public_key_jwk: id.jwk,
    }),
  }));
}

function withDb(fn) {
  const raw = new Database(TEST_DB);
  try {
    raw.pragma('journal_mode = WAL');
    raw.pragma('busy_timeout = 5000');
    return fn(raw);
  } finally {
    raw.close();
  }
}
// 2912am: die Gründer-Publikation der Leselisten (Hash wie `canonicalAclsHash`).
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return Buffer.from(digest).toString('hex');
}
let aclVersion = Date.now() - 10_000;
async function publishAcl(founder, spaceId, acls) {
  const ts = Date.now();
  const version = ++aclVersion;
  const hash = await canonicalAclsHashHex(acls);
  const signature = await signCanonical(founder.priv, `space-channel-acl|${spaceId}|${founder.id}|${version}|${hash}|${ts}`);
  return json(await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ space_id: spaceId, gruender_id: founder.id, version, timestamp: ts, acls, signature, gruender_public_key_jwk: founder.jwk }),
  }));
}

// Der Gründer, wie der Server ihn festhält (`getSpaceFounderId`) — der Anker,
// den die App bei der Gründung anlegt.
function recordFounder(spaceId, founderId) {
  const now = new Date().toISOString();
  withDb((raw) => raw.prepare(
    `INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(space_id) DO UPDATE SET gruender_id = excluded.gruender_id, updated_at = excluded.updated_at`,
  ).run(spaceId, founderId, now, now));
}

const sockets = [];

async function run() {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  await waitForReady();
  console.log('server ready\n');

  const founder = await makeIdentity();
  const victim = await makeIdentity();
  const strangerA = await makeIdentity();
  const strangerB = await makeIdentity();
  const spaceId = gebundeneHausKennung(founder.id, 'ban-rights-1286');
  recordFounder(spaceId, founder.id);
  for (const id of [founder, victim, strangerA, strangerB]) sockets.push(await online(TEST_PORT, id, { fsk: 18 }));
  const anchorHex = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex');
  const reg = await fetch(`${BASE}/eudi/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signEudiRegister(victim, anchorHex)),
  });
  if (!reg.ok) throw new Error(`Opfer-Anker: ${reg.status}`);
  // Stufe in der Datenbank, damit /join-request nicht vorher am FSK-Riegel endet.
  withDb((raw) => raw.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(victim.id));

  let banId = null;

  await check('1. Ausgangslage: Opfer kommt ins Haus', async () => {
    assertEq((await joinRequest(victim, spaceId, founder.id)).status, 200, 'Beitritt');
  });

  await check('2. Unbeteiligter A bannt → 403, Opfer kommt weiter rein [Kern]', async () => {
    const r = await setBan(strangerA, spaceId, victim.id);
    assertEq(r.status, 403, 'Bann durch A');
    assertEq(r.data.error, 'not_space_founder', 'Fehlercode');
    assertEq((await joinRequest(victim, spaceId, founder.id)).status, 200, 'Beitritt');
  });

  await check('3. Gründer bannt → 200, Opfer 403 space_banned', async () => {
    const r = await setBan(founder, spaceId, victim.id);
    assertEq(r.status, 200, 'Bann durch Gründer');
    banId = r.data.ban?.id;
    if (!banId) throw new Error('keine Bann-id in der Antwort an den Gründer');
    const j = await joinRequest(victim, spaceId, founder.id);
    assertEq(j.status, 403, 'Beitritt');
    assertEq(j.data.error, 'space_banned', 'Fehlercode');
  });

  await check('4. Unbeteiligter B liest die Liste → 403; Gründer liest 1 [Kern]', async () => {
    const r = await listBans(strangerB, spaceId);
    assertEq(r.status, 403, 'Liste für B');
    assertEq(r.data.error, 'not_space_founder', 'Fehlercode');
    if (r.data.bans) throw new Error('Liste an B ausgeliefert');
    const f = await listBans(founder, spaceId);
    assertEq(f.status, 200, 'Liste für Gründer');
    assertEq(f.data.bans?.length, 1, 'Einträge');
  });

  await check('5. Unbeteiligter B hebt auf → 403, Bann greift weiter [Kern]', async () => {
    const r = await revokeBan(strangerB, banId);
    assertEq(r.status, 403, 'Widerruf durch B');
    assertEq(r.data.error, 'not_space_founder', 'Fehlercode');
    assertEq((await joinRequest(victim, spaceId, founder.id)).status, 403, 'Beitritt');
  });

  await check('6. Opfer sieht den Bann ohne id/set_by und hebt nicht selbst auf [Kern]', async () => {
    const r = await bansForSelf(victim);
    assertEq(r.status, 200, 'eigene Liste');
    assertEq(r.data.bans?.length, 1, 'Einträge');
    const own = r.data.bans[0];
    assertEq(own.space_id, spaceId, 'Haus');
    for (const k of ['id', 'set_by', 'device_id', 'eudi_hash']) {
      if (k in own) throw new Error(`Feld „${k}" an den Betroffenen ausgeliefert`);
    }
    const rv = await revokeBan(victim, banId);
    assertEq(rv.status, 403, 'Widerruf durch das Opfer');
    assertEq((await joinRequest(victim, spaceId, founder.id)).status, 403, 'Beitritt');
  });

  await check('7. Gründer-Wechsel: alter Setzer 403, neuer Gründer hebt auf', async () => {
    const successor = await makeIdentity();
    sockets.push(await online(TEST_PORT, successor, { fsk: 18 }));
    recordFounder(spaceId, successor.id);
    assertEq((await revokeBan(founder, banId)).status, 403, 'Widerruf durch den ursprünglichen Setzer');
    const r = await revokeBan(successor, banId);
    assertEq(r.status, 200, 'Widerruf durch den neuen Gründer');
    assertEq((await joinRequest(victim, spaceId, successor.id)).status, 200, 'Beitritt');
  });

  await check('9. 2945: reason under the signature (v2); a changed reason fails', async () => {
    // A house of its own: the one above has a new founder since check 7.
    const haus = gebundeneHausKennung(founder.id, 'ban-rights-2945');
    recordFounder(haus, founder.id);
    const bad = await setBan(founder, haus, strangerB.id, { v2: true, reason: 'other | text', signedReason: 'Smoke' });
    assertEq(bad.status, 401, 'v2 with a reason other than the signed one');
    // 3299: the ban is set on the person's anchor — a profile without one
    // cannot be banned, and the house is told so.
    const noAnchor = await setBan(founder, haus, strangerB.id, { v2: true, reason: 'a | b ä' });
    assertEq(noAnchor.status, 409, 'v2 against a profile without an anchor');
    assertEq(noAnchor.data.error, 'target_no_anchor', 'Fehlercode');
    const reg = await fetch(`${BASE}/eudi/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await signEudiRegister(strangerB, Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex'))),
    });
    assertEq(reg.status, 200, 'anchor for B');
    const ok = await setBan(founder, haus, strangerB.id, { v2: true, reason: 'a | b ä' });
    assertEq(ok.status, 200, 'v2 with the signed reason');
    // 3299: an old client's reason is accepted under its signature but not kept.
    if ('reason' in ok.data.ban) throw new Error('reason in the answer');
    assertEq(ok.data.ban.banned_until, null, 'old client: open-ended');
  });

  await check('10. 2945: soft-block v2 signs reason and duration_days', async () => {
    // A house of its own (2912v: only its founder may soft-block; the house
    // above has a new founder since check 7).
    const haus = gebundeneHausKennung(founder.id, 'soft-block-2945');
    recordFounder(haus, founder.id);
    const soft = async ({ days = 3, signedDays = days, reason = 'r|x', signedReason = reason, v2 = true } = {}) => {
      const ts = Date.now();
      const canonical = v2
        ? `soft-block-set:v2|${founder.id}|${strangerA.id}|space-post|${haus}|${signedDays}|${encodeURIComponent(signedReason)}|${ts}`
        : `soft-block-set|${founder.id}|${strangerA.id}|space-post|${haus}|${ts}`;
      return json(await fetch(`${BASE}/soft-block`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': founder.id },
        body: JSON.stringify({
          device_id: strangerA.id, scope: 'space-post', scope_target: haus, reason, duration_days: days,
          set_by: founder.id, timestamp: ts, signature: await signCanonical(founder.priv, canonical),
          set_by_public_key_jwk: founder.jwk,
        }),
      }));
    };
    assertEq((await soft()).status, 200, 'v2 signed');
    assertEq((await soft({ days: 90, signedDays: 3 })).status, 401, 'v2 with changed duration_days');
    assertEq((await soft({ reason: 'changed', signedReason: 'r|x' })).status, 401, 'v2 with changed reason');
    assertEq((await soft({ v2: false })).status, 401, 'the bare legacy canonical is refused (2957g)');
    assertEq((await setBan(founder, haus, strangerA.id, { v2: false })).status, 401, 'the bare legacy ban canonical is refused (2957g)');
  });

  await check('8. Haus ohne bekannten Gründer: niemand bannt', async () => {
    const orphan = gebundeneHausKennung(strangerA.id, 'ban-rights-1286-orphan');
    const r = await setBan(strangerA, orphan, victim.id);
    assertEq(r.status, 403, 'Bann ohne Gründer-Zeile');
    assertEq(r.data.error, 'not_space_founder', 'Fehlercode');
  });

  // 2912am: das Rollen-Recht über die Gründer-Liste — eigenes Haus desselben Gründers.
  const house = gebundeneHausKennung(founder.id, 'ban-rights-2912am');
  recordFounder(house, founder.id);
  const holder = await makeIdentity();
  const admin = await makeIdentity();
  for (const id of [holder, admin]) sockets.push(await online(TEST_PORT, id, { fsk: 18 }));
  let holderBanId = null;

  await check('9. keine Liste: Träger und Admin bannen → 403 [Kern]', async () => {
    for (const who of [holder, admin]) {
      const r = await setBan(who, house, victim.id);
      assertEq(r.status, 403, 'Bann');
      assertEq(r.data.error, 'not_space_founder', 'Fehlercode');
    }
    assertEq((await joinRequest(victim, house, founder.id)).status, 200, 'Beitritt');
  });

  await check('10. Liste = [Träger]: Träger bannt, Admin hebt nicht auf, Gründer unbannbar [Kern]', async () => {
    const p = await publishAcl(founder, house, [{ channel_id: '__moderate__', reader_ids: [holder.id] }]);
    assertEq(p.status, 200, 'Publikation');
    assertEq((await setBan(admin, house, victim.id)).status, 403, 'Bann durch Admin');
    const r = await setBan(holder, house, victim.id);
    assertEq(r.status, 200, 'Bann durch Träger');
    holderBanId = r.data.ban?.id;
    if (!holderBanId) throw new Error('keine Bann-id');
    assertEq((await joinRequest(victim, house, founder.id)).status, 403, 'Beitritt');
    assertEq((await revokeBan(admin, holderBanId)).status, 403, 'Widerruf durch Admin');
    const f = await setBan(holder, house, founder.id);
    assertEq(f.status, 403, 'Bann des Gründers');
    assertEq(f.data.error, 'target_is_founder', 'Fehlercode');
    // 4012x: nobody bans himself — neither the holder nor the founder.
    for (const who of [holder, founder]) {
      const self = await setBan(who, house, who.id);
      assertEq(self.status, 403, 'Selbst-Bann');
      assertEq(self.data.error, 'target_is_self', 'Fehlercode Selbst-Bann');
    }
  });

  await check('11. Liste wieder weg: Träger 403, Gründer hebt auf [Kern]', async () => {
    const p = await publishAcl(founder, house, []);
    assertEq(p.status, 200, 'Publikation');
    assertEq((await revokeBan(holder, holderBanId)).status, 403, 'Widerruf durch Träger');
    assertEq((await joinRequest(victim, house, founder.id)).status, 403, 'Beitritt');
    assertEq((await revokeBan(founder, holderBanId)).status, 200, 'Widerruf durch Gründer');
    assertEq((await joinRequest(victim, house, founder.id)).status, 200, 'Beitritt');
  });
}

try {
  await run();
} catch (err) {
  checksFail++;
  console.error('\n' + (err?.message || err));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  if (child) child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
}

console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
process.exit(checksFail === 0 ? 0 : 1);
