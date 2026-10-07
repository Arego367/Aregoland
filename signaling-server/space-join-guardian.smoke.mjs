// Smoke-Test Deckblatt 1129 Schritt A — unter FSK 12 kommt niemand allein in ein Haus.
//
// Aras (1104t): „Generell sollte jeder ein Haus finden der gleich oder kleiner
// als seine FSK ist. FSK 0/6 dürfen nur nicht eigenständig beitreten, das muss
// dann Verwalter/Elternteil entscheiden. […] Ab FSK 12 nicht mehr, der kann
// alles selber." Der Katalog (former catalogue text, removed in 2608bz, Abschnitt Haus)
// trägt die Regel; bis 1129a stand sie nirgends im Code — `POST /join-request`
// prüfte nur die Stufe gegen die des Hauses (1057c), ein FSK-6-Kind konnte also
// an einem FSK-6-Haus eigenständig anklopfen, und der Verwalter erfuhr nichts.
//
// Geprüft wird, dass der SERVER die Regel durchsetzt (**S12** — Ausblenden ist
// Höflichkeit, kein Schutz):
//   1. Erwachsener (FSK 18)                    → /join-request 200 (Gegenprobe).
//   2. Konto unter 12 OHNE Verwalter           → 403 join_no_guardian.
//   3. Kind unter 12 MIT Verwalter             → 403 join_needs_guardian.
//   4. Fremde `user_id` im Body vorschieben    → 403 (Sitzungs-Identität zählt mit).
//   5. Verwalter stimmt zu (signiert)          → 200, Anfrage steht beim Gründer.
//   6. Fremd signierte Zustimmung              → 403 invalid_signature.
//   7. Nicht-Verwalter stimmt zu               → 403 not_guardian.
//   8. Haus ÜBER der Stufe des Kindes          → 200 — 2945ak (Aras 2943af):
//      der Verwalter kann sein Kind in ein höheres Haus bringen. Der ganze
//      Weg (Code, Gründer-Zusage, ab 12, Kinder-Haus nach oben zu) steht in
//      `space-guardian-way-in.smoke.mjs`.
//   9. Veralteter Zeitstempel                  → 400 timestamp_expired.
//  10. Ab FSK 12: /join-request 200, und der Verwalter-Weg ist zu
//      (403 child_self_verified) — das Kind entscheidet selbst.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): `spaceJoinGuardianDenial` in
// server.js auf `return null` setzen → 2, 3 und 4 werden rot.
//
// Lauf: node signaling-server/space-join-guardian.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, signChildLink, signGuardianSettingUpdate,
  signApproveSpaceJoin, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-join-guardian-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Identitäten VOR dem Server-Start — ihre IDs müssen in die
// Hand-Freischalt-Liste passen, die der Server beim Start einliest.
const founder = await makeIdentity();     // Gründer beider Test-Häuser (FSK 18)
const adult = await makeIdentity();       // Erwachsener (FSK 18) — Gegenprobe
const guardian = await makeIdentity();    // Verwalter des Kindes
const stranger = await makeIdentity();    // kein Verwalter dieses Kindes
const childIdent = await makeChildIdentity();
const childId = childIdent.id;
const lonely = await makeChildIdentity();  // Konto unter 12 ohne Verwalter
// Ein PRIVATES Haus (nicht im Verzeichnis): der Server kennt dazu keine Stufe,
// der Alters-Riegel aus 1057c greift also nicht — geprüft wird hier allein die
// Verwalter-Grenze. Genau der Regelfall für ein Kind (Familien-/Freundes-Haus).
const SPACE_OPEN = gebundeneHausKennung(founder.id, '1129-privat');
// Ein gelistetes Haus. Ohne Hand-Freigabe zählt jedes gelistete Haus als FSK 18
// (Schutz-Boden, 366ad/524c) — für ein Kind auf 6 also zu.
const SPACE_ADULT = gebundeneHausKennung(founder.id, '1129-gelistet');

const childOutput = [];
let child = null;
let childExit = null;

function startServer(accountFsk = null) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      ...(accountFsk ? { AREGOLAND_ACCOUNT_FSK: JSON.stringify(accountFsk) } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}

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

async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function signCanonical(priv, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

/** Haus öffentlich listen — nur so kennt der Server überhaupt eine Haus-Stufe. */
async function registerSpace(spaceId, fsk, name) {
  const ts = Date.now();
  const signature = await signCanonical(founder.priv, `register-space|${spaceId}|${founder.id}|${ts}`);
  return post('/spaces', {
    space_id: spaceId, name, beschreibung: 'Smoke 1129', sprache: 'de',
    tags: ['test'], mitgliederzahl: 1, gruender_id: founder.id,
    fsk, timestamp: ts, signature, gruender_public_key_jwk: founder.jwk,
  });
}

/**
 * Beitrittsanfrage im Namen von `userId`, optional mit Sitzungs-Ausweis.
 *
 * 1157: Die Anfrage trägt einen Eigentümer-Nachweis über `user_id` — signiert
 * wird mit dem Schlüssel, der zur genannten Kennung gehört. Ohne ihn weist der
 * Server mit 401 ab (sonst legte jeder im Namen eines Fremden Anfragen an und
 * durfte sie als selbst eingetragener „Gründer" gleich beantworten).
 */
async function joinRequest(userId, spaceId, token) {
  const ident = [founder, adult, guardian, stranger, childIdent, lonely].find((i) => i.id === userId);
  if (!ident) throw new Error(`keine Identität zu ${userId}`);
  const timestamp = Date.now();
  const signature = await signCanonical(ident.priv, `join-request|${userId}|${spaceId}|${founder.id}|${timestamp}`);
  return post('/join-request',
    {
      user_id: userId, user_name: '', space_id: spaceId, gruender_id: founder.id,
      signature, timestamp, user_public_key_jwk: ident.jwk,
    },
    token ? { 'x-session-token': token } : {});
}

/** Offene Beitrittsanfragen des Gründers — der Nachweis läuft über seine Signatur (185e). */
async function listJoinRequests() {
  const ts = Date.now();
  const sig = await signCanonical(founder.priv, `join-requests|${founder.id}|${ts}`);
  // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
  const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(founder.jwk) };
  const r = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.id)}`, { headers: proof });
  return (await r.json().catch(() => ({})))?.requests ?? [];
}

let failed = false;
let sockets = [];
// 1056b: Die Stufen kommen aus der geprüften Hand-Liste, nie vom Gerät. Gründer
// und Erwachsener stehen auf 18; das Kind bleibt darunter (Verwalter setzt 6).
const BASE_FSK = { [founder.id]: 18, [adult.id]: 18, [guardian.id]: 18, [stranger.id]: 18 };
startServer(BASE_FSK);
try {
  await waitForReady();
  console.log('server ready');

  // 374: Wer signiert, muss online sein und bleiben.
  let childToken = null;
  sockets = [
    await online(TEST_PORT, founder),
    await online(TEST_PORT, adult),
    await online(TEST_PORT, guardian),
    await online(TEST_PORT, stranger),
    await online(TEST_PORT, childIdent, { onAuthOk: (m) => { childToken = m.session_token ?? null; } }),
    await online(TEST_PORT, lonely),
  ];

  // SPACE_OPEN wird bewusst NICHT gelistet — privat, also ohne Server-Stufe.
  assertEq((await registerSpace(SPACE_ADULT, 18, 'Erwachsenen-Haus')).status, 200, '0b Haus auf FSK 18 gelistet');
  assertEq((await post('/child-link', await signChildLink(childIdent, guardian))).status, 200, '0c Verwalter verknüpft');
  assertEq((await post('/child-settings/update',
    await signGuardianSettingUpdate(guardian, childId, 'fsk', { fsk_level: 6 }))).status, 200, '0d Verwalter setzt FSK 6');

  // ── 1) Gegenprobe: ein Erwachsener tritt weiter selbst bei ────────────────
  assertEq((await joinRequest(adult.id, SPACE_OPEN)).status, 200, '1 Erwachsener (FSK 18) → 200');

  // ── 2) Unter 12 OHNE Verwalter: gar kein Beitritt ─────────────────────────
  const noGuardian = await joinRequest(lonely.id, SPACE_OPEN);
  assertEq(noGuardian.status, 403, '2a Konto unter 12 ohne Verwalter → 403');
  assertEq(noGuardian.json?.error, 'join_no_guardian', '2b → join_no_guardian');

  // ── 3) Unter 12 MIT Verwalter: nur über den Verwalter ─────────────────────
  const needsGuardian = await joinRequest(childId, SPACE_OPEN);
  assertEq(needsGuardian.status, 403, '3a Kind unter 12 mit Verwalter → 403');
  assertEq(needsGuardian.json?.error, 'join_needs_guardian', '3b → join_needs_guardian');

  // ── 4) Fremde ID vorschieben hilft nicht: die Sitzung zählt mit ───────────
  // 1157: Seitdem scheitert das Kind schon am Eigentümer-Nachweis — es hat den
  // Schlüssel des Erwachsenen nicht. Hier wird trotzdem MIT gültigem Nachweis
  // des Erwachsenen angeklopft, damit der zweite Riegel (Sitzungs-Identität)
  // eigenständig geprüft bleibt und nicht unbemerkt hinter dem ersten verschwindet.
  if (!childToken) throw new Error('kein Sitzungs-Token des Kindes');
  assertEq((await joinRequest(adult.id, SPACE_OPEN, childToken)).status, 403,
    '4 Kind schiebt fremde user_id vor → 403');

  // ── 5) Der Verwalter stimmt zu — ERST DANN entsteht die Anfrage ───────────
  assertEq((await listJoinRequests()).some(r => r.user_id === childId), false,
    '5a vorher: keine Anfrage des Kindes beim Gründer');
  const approved = await post('/child-settings/approve-space-join',
    await signApproveSpaceJoin(guardian, childId, SPACE_OPEN, founder.id, 'enc:pw1:SMOKE'));
  assertEq(approved.status, 200, '5b Verwalter stimmt zu → 200');
  const list = await listJoinRequests();
  assertEq(list.some(r => r.user_id === childId && r.space_id === SPACE_OPEN), true,
    '5c Anfrage des Kindes steht beim Gründer');
  assertEq(list.find(r => r.user_id === childId)?.sealed, 'enc:pw1:SMOKE',
    '5d der Namens-Blob des Kindes reist unverändert durch');

  // ── 6) Fremd signierte Zustimmung ─────────────────────────────────────────
  const forged = await signApproveSpaceJoin(stranger, childId, SPACE_OPEN, founder.id);
  forged.parent_id = guardian.id;                 // gibt sich als Verwalter aus …
  forged.parent_public_key_jwk = guardian.jwk;    // … mit dessen Schlüssel
  const forgedRes = await post('/child-settings/approve-space-join', forged);
  assertEq(forgedRes.status, 403, '6a fremd signiert → 403');
  assertEq(forgedRes.json?.error, 'invalid_signature', '6b → invalid_signature');

  // ── 7) Echt signiert, aber kein Verwalter dieses Kindes ───────────────────
  const notGuardian = await post('/child-settings/approve-space-join',
    await signApproveSpaceJoin(stranger, childId, SPACE_OPEN, founder.id));
  assertEq(notGuardian.status, 403, '7a Nicht-Verwalter → 403');
  assertEq(notGuardian.json?.error, 'not_guardian', '7b → not_guardian');

  // ── 8) 2945ak: Der Verwalter bringt sein Kind in ein höheres Haus ─────────
  const above = await post('/child-settings/approve-space-join',
    await signApproveSpaceJoin(guardian, childId, SPACE_ADULT, founder.id));
  assertEq(above.status, 200, '8a Haus über der Stufe des Kindes → 200 über den Verwalter');
  assertEq((await listJoinRequests()).some(r => r.user_id === childId && r.space_id === SPACE_ADULT), true,
    '8b die Anfrage steht beim Gründer');

  // ── 9) Veralteter Zeitstempel ─────────────────────────────────────────────
  const stale = await signApproveSpaceJoin(guardian, childId, SPACE_OPEN, founder.id);
  stale.timestamp = new Date(Date.now() - 6 * 60 * 1000).toISOString();
  const staleRes = await post('/child-settings/approve-space-join', stale);
  assertEq(staleRes.status, 400, '9a veralteter Zeitstempel → 400');
  assertEq(staleRes.json?.error, 'timestamp_expired', '9b → timestamp_expired');

  // ── 10) Ab FSK 12 entscheidet das Kind selbst ─────────────────────────────
  // 1056b: der echte Weg dorthin ist die geprüfte Liste + Neustart + Login.
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  startServer({ ...BASE_FSK, [childId]: 12 });
  await waitForReady();
  sockets = [
    await online(TEST_PORT, founder),
    await online(TEST_PORT, guardian),
    await online(TEST_PORT, childIdent),
  ];
  assertEq((await joinRequest(childId, SPACE_OPEN)).status, 200, '10a ab FSK 12: eigener Beitritt → 200');
  const selfDetermined = await post('/child-settings/approve-space-join',
    await signApproveSpaceJoin(guardian, childId, SPACE_OPEN, founder.id));
  assertEq(selfDetermined.status, 403, '10b ab FSK 12: Verwalter-Weg zu → 403');
  assertEq(selfDetermined.json?.error, 'child_self_verified', '10c → child_self_verified');

  console.log('\nAlle Prüfungen bestanden.');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.message || err));
  for (const [s, l] of childOutput.slice(-25)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  try { child?.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
}
process.exit(failed ? 1 : 0);
