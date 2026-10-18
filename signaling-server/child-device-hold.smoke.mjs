// Regression 1951b — ein weiteres Gerät eines Kindes unter 12 gehört erst nach
// dem Ja eines Verwalters zum Konto (`2 Account Module.md` 2.7.10,
// former catalogue text, removed in 2608bz „An additional device is held").
//
// Der Server sieht den Konto-Anker nie — dass er das wartende Gerät vor dem Ja
// nicht erreicht, hält das sendende Kind-Gerät (`requestDeviceHold`). Hier
// gemessen wird, was der Server hält: die Frage, wer Ja sagen darf, und dass
// ohne Ja nichts ins Konto kommt.
//
// Aufbau: Verwalter G (FSK 18, bestätigtes Gründungsgerät), Kind K (Gründungs-
// gerät unter eigenem Anker, dann mit G verknüpft). Ein neues Gerät zeigt seinen
// Code unter der Kennung N0 und koppelt — wie `addThisDeviceToEudi` — mit einer
// NEUEN Kennung N1, die N0 per Unterschrift nachweist (`hold_claim`).
//
// Geprüft:
//   1. K fragt für N0 → `pending`; G sieht N0 in seiner Liste.
//   2. Ohne Ja: N1 koppelt mit Nachweis von N0 → 403 `device_held_for_guardian`,
//      N1 steht NICHT im Konto.                                    [Gegenprobe]
//   3. N0 fragt nach sich selbst und meldet seinen Namen → `pending`, G sieht den Namen.
//   4. Ein Nicht-Verwalter X (bestätigt, eigenes Kind-loses Konto) sagt Ja → 403
//      `not_guardian`; N1 koppelt weiter nicht.                  [Gegenprobe]
//   5. Kaputte Unterschrift von G → 403 `invalid_signature`.
//   6. G sagt Ja → `approved`; N1 koppelt mit Nachweis → 200, eudi_verified=true,
//      die Frage ist eingelöst.
//   7. Ein gefälschter Nachweis (N0 behauptet, von fremdem Schlüssel
//      unterschrieben) → 403 `invalid_hold_claim`.
//   8. G sagt Nein zu M0 → die Frage ist weg (`none`); M1 koppelt nicht und
//      steht nicht im Konto.                                       [Gegenprobe]
//   9. Bestand: ein vor der Regel gekoppeltes, nie freigegebenes Gerät L steht als
//      `unconfirmed` in der Liste; Nein nimmt es aus dem Konto, Ja schaltet ein
//      zweites (L2) frei.
//  10. Der eigene Weg des Verwalters („Kind-Gerät ersetzen"): Ja ohne vorherige
//      Frage legt die Freigabe an, R1 koppelt mit Nachweis von R0 → 200.
//  11. Ab FSK 12 und ohne Verwalter: `free`, Koppeln geht direkt.  [Gegenprobe]
//  12. Keine Antwort ist ein Nein: eine abgelaufene Frage zählt als `none`.
//  13. Die Löschkette: löscht das Kind sein Konto, fällt seine wartende Frage in
//      derselben Sekunde (über den Konto-Anker); löscht ein Verwalter sein Konto,
//      fällt die Freigabe, die ER angelegt hat (über `requested_by`), und die,
//      zu der er nur Ja gesagt hat (über `approved_by`). Die Frage eines anderen
//      Kontos bleibt stehen.                                       [Gegenprobe]
//
// MUTANTEN (gegen purgeSingleDeviceId):
//   M1  `OR eudi_hash = ?` gestrichen    -> 13a rot
//   M2  `OR requested_by = ?` gestrichen -> 13c rot
//   M3  `OR approved_by = ?` gestrichen  -> 13d rot
//
// Lauf: node signaling-server/child-device-hold.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import {
  makeIdentity, online, signEudiRegister, signIdentityLink, signIdentityList, signChildLink, signAccountDelete,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-device-hold-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Die Stufen stehen VOR dem Start in der Hand-Freischalt-Liste (beim WS-Login gesetzt).
const G = await makeIdentity();   // Verwalter
const X = await makeIdentity();   // bestätigter Erwachsener, aber nicht Verwalter
const T2 = await makeIdentity();  // Zweitgerät eines Kindes auf FSK 12
const G2 = await makeIdentity();  // zweiter Verwalter, der sein Konto löscht (13)

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [G.id]: 18, [X.id]: 18, [T2.id]: 12, [G2.id]: 18 }),
  },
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
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

// Kind-Seite: `<caller>device_hold_<action><new><ts>`.
async function deviceHold(caller, action, newId, extra = {}) {
  const timestamp = new Date().toISOString();
  return post('/identity/device-hold', {
    action, device_id: caller.id, new_device_id: newId, timestamp,
    signature: await sign(caller, caller.id + 'device_hold_' + action + newId + timestamp),
    public_key_jwk: caller.jwk, ...extra,
  });
}
// Verwalter-Seite.
async function holdsList(guardian) {
  const timestamp = new Date().toISOString();
  return post('/child-settings/device-holds', {
    action: 'list', guardian_id: guardian.id, timestamp,
    signature: await sign(guardian, guardian.id + 'child_device_holds' + timestamp),
    guardian_public_key_jwk: guardian.jwk,
  });
}
async function holdAnswer(guardian, childId, deviceId, approve, { badSignature = false } = {}) {
  const timestamp = new Date().toISOString();
  const data = guardian.id + 'child_device_hold_answer' + childId + deviceId + (approve ? 'yes' : 'no') + timestamp;
  return post('/child-settings/device-holds', {
    action: 'answer', guardian_id: guardian.id, child_id: childId, device_id: deviceId, approve, timestamp,
    signature: await sign(guardian, badSignature ? data + 'x' : data),
    guardian_public_key_jwk: guardian.jwk,
  });
}
// Koppeln wie `addThisDeviceToEudi`: die neue Kennung unterschreibt den Link,
// die alte weist sich über `hold_claim` nach.
async function linkWithClaim(newIdentity, claimIdentity, hash, { signer = claimIdentity } = {}) {
  const timestamp = new Date().toISOString();
  return post('/identity/link', {
    eudi_hash: hash, device_id: newIdentity.id, device_name: 'Neues Gerät', key_material: 'software',
    public_key_jwk: newIdentity.jwk, timestamp,
    signature: await sign(newIdentity, newIdentity.id + 'identity_link' + hash + timestamp),
    hold_claim: {
      device_id: claimIdentity.id,
      signature: await sign(signer, claimIdentity.id + 'device_hold_claim' + newIdentity.id + hash + timestamp),
      public_key_jwk: signer === claimIdentity ? claimIdentity.jwk : signer.jwk,
    },
  });
}
async function verifiedMap(member, hash) {
  const l = await post('/identity/list', await signIdentityList(member, hash));
  return Object.fromEntries((l.json?.linked_identities || []).map((d) => [d.device_id, d.eudi_verified]));
}
const holdOf = (list, id) => (list.json?.holds || []).find((h) => h.device_id === id);

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // Verwalter G: eigenes, bestätigtes Konto.
  const HG = 'eudi-hash-1951b-verwalter';
  assertEq((await post('/eudi/register', await signEudiRegister(G, HG))).status, 200, 'setup: G Anker');
  assertEq((await post('/identity/link', await signIdentityLink(G, HG, { device_name: 'G' }))).status, 200, 'setup: G verknüpft');
  sockets.push(await online(TEST_PORT, G));
  const HX = 'eudi-hash-1951b-fremd';
  assertEq((await post('/eudi/register', await signEudiRegister(X, HX))).status, 200, 'setup: X Anker');
  assertEq((await post('/identity/link', await signIdentityLink(X, HX, { device_name: 'X' }))).status, 200, 'setup: X verknüpft');
  sockets.push(await online(TEST_PORT, X));

  // Kind K unter 12 mit G.
  const K = await makeIdentity();
  const HK = 'eudi-hash-1951b-kind';
  assertEq((await post('/eudi/register', await signEudiRegister(K, HK))).status, 200, 'setup: K Anker');
  assertEq((await post('/identity/link', await signIdentityLink(K, HK, { device_name: 'Mias Handy' }))).status, 200, 'setup: K verknüpft');
  // Bestand für 9: vor der Verknüpfung gekoppelt, nie freigegeben.
  const L = await makeIdentity();
  const L2 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(L, HK, { device_name: 'Altes Tablet' }))).status, 200, 'setup: L (Bestand) verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(L2, HK, { device_name: 'Alter Laptop' }))).status, 200, 'setup: L2 (Bestand) verknüpft');
  assertEq((await post('/child-link', await signChildLink(K, G))).status, 200, 'setup: K mit G verknüpft');

  console.log('--- 1) K fragt für N0 ---');
  const N0 = await makeIdentity();
  const N1 = await makeIdentity();
  const r1 = await deviceHold(K, 'request', N0.id);
  assertEq(r1.status, 200, '1 request Status');
  assertEq(r1.json?.status, 'pending', '1 request wartet');
  const list1 = await holdsList(G);
  assertEq(list1.status, 200, '1 Liste Status');
  assertEq(holdOf(list1, N0.id)?.state, 'pending', '1 G sieht N0 wartend');
  assertEq(holdOf(list1, N0.id)?.child_id, K.id, '1 Eintrag steht beim Kind K');

  console.log('--- 2) ohne Ja kommt nichts ins Konto ---');
  const r2 = await linkWithClaim(N1, N0, HK);
  assertEq(r2.status, 403, '2 Koppeln ohne Ja Status');
  assertEq(r2.json?.error, 'device_held_for_guardian', '2 Fehlercode');
  assertEq((await verifiedMap(K, HK))[N1.id], undefined, '2 N1 steht nicht im Konto');

  console.log('--- 3) N0 fragt nach sich und meldet seinen Namen ---');
  const r3 = await deviceHold(N0, 'status', N0.id, { device_name: 'Windows-PC' });
  assertEq(r3.json?.status, 'pending', '3 N0 wartet');
  assertEq(holdOf(await holdsList(G), N0.id)?.device_name, 'Windows-PC', '3 G sieht den Namen');

  console.log('--- 4) ein Nicht-Verwalter sagt Ja ---');
  const r4 = await holdAnswer(X, K.id, N0.id, true);
  assertEq(r4.status, 403, '4 Ja von X Status');
  assertEq(r4.json?.error, 'not_guardian', '4 Fehlercode');
  assertEq((await deviceHold(K, 'status', N0.id)).json?.status, 'pending', '4 N0 wartet weiter');
  assertEq((await linkWithClaim(N1, N0, HK)).status, 403, '4 N1 koppelt weiter nicht');
  assertEq((await holdsList(X)).json?.holds?.length, 0, '4 X sieht keine fremden Geräte');

  console.log('--- 5) kaputte Unterschrift ---');
  const r5 = await holdAnswer(G, K.id, N0.id, true, { badSignature: true });
  assertEq(r5.status, 403, '5 Status');
  assertEq(r5.json?.error, 'invalid_signature', '5 Fehlercode');

  console.log('--- 6) G sagt Ja ---');
  const r6 = await holdAnswer(G, K.id, N0.id, true);
  assertEq(r6.status, 200, '6 Ja Status');
  assertEq(r6.json?.state, 'approved', '6 freigegeben');
  assertEq((await deviceHold(K, 'status', N0.id)).json?.status, 'approved', '6 K sieht die Freigabe');
  assertEq((await deviceHold(N0, 'status', N0.id)).json?.status, 'approved', '6 N0 sieht die Freigabe');
  assertEq(holdOf(await holdsList(G), N0.id), undefined, '6 Eintrag ist aus der Liste');

  console.log('--- 7) gefälschter Nachweis ---');
  const Faker = await makeIdentity();
  const Fake1 = await makeIdentity();
  const r7 = await linkWithClaim(Fake1, N0, HK, { signer: Faker });
  assertEq(r7.status, 403, '7 Status');
  assertEq(r7.json?.error, 'invalid_hold_claim', '7 Fehlercode');

  console.log('--- 6b) N1 koppelt mit Nachweis ---');
  const r6b = await linkWithClaim(N1, N0, HK);
  assertEq(r6b.status, 200, '6b Koppeln nach Ja Status');
  assertEq((await verifiedMap(K, HK))[N1.id], true, '6b N1 ist ein normales, freigegebenes Kind-Gerät');
  assertEq((await deviceHold(N0, 'status', N0.id)).json?.status, 'none', '6b die Freigabe ist eingelöst');

  console.log('--- 8) G sagt Nein ---');
  const M0 = await makeIdentity();
  const M1 = await makeIdentity();
  assertEq((await deviceHold(K, 'request', M0.id)).json?.status, 'pending', '8 K fragt für M0');
  const r8 = await holdAnswer(G, K.id, M0.id, false);
  assertEq(r8.json?.state, 'declined', '8 Nein');
  assertEq((await deviceHold(M0, 'status', M0.id)).json?.status, 'none', '8 M0 wartet nicht mehr');
  assertEq((await deviceHold(K, 'status', M0.id)).json?.status, 'none', '8 K sieht: nicht freigegeben');
  assertEq((await linkWithClaim(M1, M0, HK)).status, 403, '8 M1 koppelt nicht');
  assertEq((await verifiedMap(K, HK))[M1.id], undefined, '8 M1 steht nicht im Konto');

  console.log('--- 9) Bestand: gekoppelt, nie freigegeben ---');
  const list9 = await holdsList(G);
  assertEq(holdOf(list9, L.id)?.state, 'unconfirmed', '9 L steht als unconfirmed da');
  // 3409: the server keeps no name for a linked device — the guardian sees „Neues Gerät".
  assertEq(holdOf(list9, L.id)?.device_name, null, '9 ohne Namen (der Server hält keinen)');
  assertEq((await holdAnswer(X, K.id, L.id, false)).status, 403, '9 X kann L nicht entfernen');
  const r9 = await holdAnswer(G, K.id, L.id, false);
  assertEq(r9.json?.state, 'removed', '9 Nein nimmt L heraus');
  assertEq((await verifiedMap(K, HK))[L.id], undefined, '9 L ist nicht mehr im Konto');
  const r9b = await holdAnswer(G, K.id, L2.id, true);
  assertEq(r9b.json?.state, 'confirmed', '9 Ja schaltet L2 frei');
  assertEq((await verifiedMap(K, HK))[L2.id], true, '9 L2 eudi_verified=true');
  assertEq((await holdAnswer(G, K.id, K.id, false)).status, 409, '9 das bestätigte Gründungsgerät ist keine Frage');

  console.log('--- 10) „Kind-Gerät ersetzen": der Verwalter verbindet selbst ---');
  const R0 = await makeIdentity();
  const R1 = await makeIdentity();
  assertEq((await holdAnswer(G, K.id, R0.id, true)).json?.state, 'approved', '10 Ja ohne vorherige Frage');
  assertEq((await linkWithClaim(R1, R0, HK)).status, 200, '10 R1 koppelt');

  console.log('--- 11) ab 12 und ohne Verwalter: nichts wird gehalten ---');
  const T = await makeIdentity();
  const HT = 'eudi-hash-1951b-zwoelf';
  assertEq((await post('/eudi/register', await signEudiRegister(T, HT))).status, 200, '11 setup T Anker');
  assertEq((await post('/identity/link', await signIdentityLink(T, HT, { device_name: 'T' }))).status, 200, '11 setup T verknüpft');
  assertEq((await post('/identity/link', await signIdentityLink(T2, HT, { device_name: 'T2' }))).status, 200, '11 setup T2 verknüpft');
  assertEq((await post('/child-link', await signChildLink(T, G))).status, 200, '11 setup T mit G');
  sockets.push(await online(TEST_PORT, T2, { fsk: 12 }));
  const T3 = await makeIdentity();
  assertEq((await deviceHold(T, 'request', T3.id)).json?.status, 'free', '11 FSK 12: free');
  assertEq((await post('/identity/link', await signIdentityLink(T3, HT, { device_name: 'T3' }))).status, 200, '11 FSK 12: koppelt direkt');
  const U = await makeIdentity();
  const HU = 'eudi-hash-1951b-ohne';
  assertEq((await post('/eudi/register', await signEudiRegister(U, HU))).status, 200, '11 setup U Anker');
  assertEq((await post('/identity/link', await signIdentityLink(U, HU, { device_name: 'U' }))).status, 200, '11 setup U verknüpft');
  const U2 = await makeIdentity();
  assertEq((await deviceHold(U, 'request', U2.id)).json?.status, 'free', '11 ohne Verwalter: free');
  assertEq((await post('/identity/link', await signIdentityLink(U2, HU, { device_name: 'U2' }))).status, 200, '11 ohne Verwalter: koppelt direkt');

  console.log('--- 12) keine Antwort ist ein Nein ---');
  const E0 = await makeIdentity();
  assertEq((await deviceHold(K, 'request', E0.id)).json?.status, 'pending', '12 K fragt für E0');
  const db = new Database(TEST_DB);
  db.prepare(`UPDATE child_device_holds SET requested_at = ? WHERE device_id = ?`)
    .run(new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(), E0.id);
  db.close();
  assertEq((await deviceHold(E0, 'status', E0.id)).json?.status, 'none', '12 nach der Frist: none');
  assertEq(holdOf(await holdsList(G), E0.id), undefined, '12 und aus der Liste');

  console.log('--- 13) die Löschkette ---');
  const holdRows = (sql, ...args) => {
    const d = new Database(TEST_DB, { readonly: true });
    try { return d.prepare(sql).get(...args).n; } finally { d.close(); }
  };
  // Kind C mit G, fragt für W0; K fragt für Z0 (bleibt stehen).
  const C = await makeIdentity();
  const HC = 'eudi-hash-1951r-kind';
  assertEq((await post('/eudi/register', await signEudiRegister(C, HC))).status, 200, '13 setup C Anker');
  assertEq((await post('/identity/link', await signIdentityLink(C, HC, { device_name: 'C' }))).status, 200, '13 setup C verknüpft');
  assertEq((await post('/child-link', await signChildLink(C, G))).status, 200, '13 setup C mit G');
  const W0 = await makeIdentity();
  const Z0 = await makeIdentity();
  assertEq((await deviceHold(C, 'request', W0.id)).json?.status, 'pending', '13 C fragt für W0');
  assertEq((await deviceHold(K, 'request', Z0.id)).json?.status, 'pending', '13 K fragt für Z0');
  // Eine Frage, die NUR über den Anker an C hängt: ein Gerät, das den Anker
  // selbst mitbrachte (Konto-Rettung), fragt beim Koppeln für sich selbst.
  const V = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(V, HC, { device_name: 'Rettung' }))).status, 403, '13 setup V wartet (Konto-Rettung)');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE device_id = ? AND requested_by = ? AND eudi_hash = ?`, V.id, V.id, HC), 1, '13 setup V hängt nur über den Anker an C');
  const wsC = await online(TEST_PORT, C);
  sockets.push(wsC);
  const del = await post('/account/delete', await signAccountDelete(C));
  assertEq(del.status, 200, '13 C löscht sein Konto');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE eudi_hash = ?`, HC), 0, '13a keine Zeile mit dem Anker von C');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE device_id = ? OR requested_by = ?`, W0.id, C.id), 0, '13b weder W0 noch C stehen noch da');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE device_id = ?`, Z0.id), 1, '13 Gegenprobe: die Frage von K steht');

  // Verwalter G2 von Kind D legt selbst eine Freigabe an und löscht dann sein Konto.
  const HG2 = 'eudi-hash-1951r-verwalter2';
  assertEq((await post('/eudi/register', await signEudiRegister(G2, HG2))).status, 200, '13 setup G2 Anker');
  assertEq((await post('/identity/link', await signIdentityLink(G2, HG2, { device_name: 'G2' }))).status, 200, '13 setup G2 verknüpft');
  sockets.push(await online(TEST_PORT, G2));
  const Dk = await makeIdentity();
  const HD = 'eudi-hash-1951r-kind2';
  assertEq((await post('/eudi/register', await signEudiRegister(Dk, HD))).status, 200, '13 setup D Anker');
  assertEq((await post('/identity/link', await signIdentityLink(Dk, HD, { device_name: 'D' }))).status, 200, '13 setup D verknüpft');
  assertEq((await post('/child-link', await signChildLink(Dk, G2))).status, 200, '13 setup D mit G2');
  const Q0 = await makeIdentity();
  assertEq((await holdAnswer(G2, Dk.id, Q0.id, true)).json?.state, 'approved', '13 G2 gibt Q0 selbst frei');
  // Und eine Frage, die das Kind D gestellt hat und zu der G2 nur Ja sagt.
  const P0 = await makeIdentity();
  assertEq((await deviceHold(Dk, 'request', P0.id)).json?.status, 'pending', '13 D fragt für P0');
  assertEq((await holdAnswer(G2, Dk.id, P0.id, true)).json?.state, 'approved', '13 G2 sagt Ja zu P0');
  // Damit P0 NUR über `approved_by` an G2 hängt, fällt die Frage nicht über den Anker:
  // D bleibt, das Konto von D wird nicht gelöscht.
  // Die Frage liegt am Konto von D — nur `requested_by` soll sie mit G2 verbinden.
  // Das Ja trägt G2 ebenfalls; hier auf eine andere Kennung gesetzt, sonst mäße
  // 13c nicht `requested_by`, sondern `approved_by` (das misst 13d an P0).
  {
    const d = new Database(TEST_DB);
    d.prepare(`UPDATE child_device_holds SET approved_by = ? WHERE device_id = ?`).run('AC-ANDERER-VERWALTER', Q0.id);
    d.close();
  }
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE device_id = ? AND requested_by = ? AND eudi_hash = ?`, Q0.id, G2.id, HD), 1, '13 setup Zeile trägt G2 als Fragenden');
  assertEq((await post('/account/delete', await signAccountDelete(G2))).status, 200, '13 G2 löscht sein Konto');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE requested_by = ?`, G2.id), 0, '13c keine Zeile mit G2 als Fragendem');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE approved_by = ?`, G2.id), 0, '13d kein Ja von G2 steht noch da');
  assertEq(holdRows(`SELECT COUNT(*) AS n FROM child_device_holds WHERE device_id = ?`, Z0.id), 1, '13 Gegenprobe: die Frage von K steht weiter');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
