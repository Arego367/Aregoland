// Smoke-Test Aufgabe 876 — Verwalter holt den Konto-Anker seines Kindes.
//
// Hintergrund: Setzt ein Kind unter FSK 12 sein einziges Handy zurück, war sein
// Konto (AL-ID, FSK, Verwalter-Verknüpfung) bisher tot — der Konto-Anker lag nur
// auf diesem Gerät. POST /child-settings/account-anchor gibt ihn dem Verwalter
// heraus, damit er ein Ersatzgerät auf das BESTEHENDE Konto setzen kann.
//
// Geprüft:
//   1) Echter Verwalter bekommt den Anker des Kindes (200, Anker == Konto-Hash).
//   2) Fremder Anfragender → 403 not_guardian.
//   3) Kaputte Signatur → 403 invalid_signature.
//   4) Kind ab FSK 12 → 403 child_self_verified (läuft über eigene EUDI-Identifikation).
//   5) Alt-Bestand ohne Anker: ohne Vorschlag → 404 no_anchor; mit Vorschlag →
//      einmalig angelegt (minted), zweiter Abruf liefert denselben Anker (kein
//      zweiter). /eudi/recover findet das Konto darüber, und ein damit
//      angehängtes Ersatzgerät ERBT DIE AL-ID des Kindes (der Kern: die Kontakte
//      des Kindes sollen es wiedererkennen).
//   6) Fremd vergebener Anker-Vorschlag → 409 anchor_conflict (kein Unterschieben
//      eines fremden Kontos).
//
// Lauf: node signaling-server/child-account-anchor.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, signChildLink, signIdentityLink, online,
  signChildAccountAnchor, whoamiOwnerRequest,
} from './test-child-identity.mjs';
import { webcrypto } from 'crypto';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-account-anchor-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
// Anker haben die Bauart von generateEudiHashCandidate: 32 Zufalls-Bytes als Hex.
const EUDI_PARENT = 'a'.repeat(64);
const EUDI_CHILD = 'b'.repeat(64);
const PROPOSED_C2 = 'c'.repeat(64);
const PROPOSED_BAD = 'd'.repeat(64);
const EUDI_FREMD = 'e'.repeat(64);

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1056b: Identitäten VOR dem Server-Start erzeugen — C1 muss in die
// Hand-Freischalt-Liste, die der Server beim Start einliest (die frühere
// Selbstauskunft `/fsk/eudi-upgrade` gibt es nicht mehr). Die Stufe greift erst,
// wenn C1 sich per WS anmeldet — dadurch bleibt die Reihenfolge im Test erhalten:
// Schritte 1-3 laufen auf FSK 0, Schritt 4 auf FSK 12.
const A = await makeIdentity();        // Verwalter
const B = await makeIdentity();        // Fremder (kein Verwalter)
const C1 = await makeChildIdentity();  // Kind mit Anker (Normalfall)
const C2 = await makeChildIdentity();  // Kind aus Alt-Bestand, ohne Anker
const C2b = await makeChildIdentity(); // Ersatzgerät für C2
const C3 = await makeChildIdentity();  // Kind für die Konflikt-Gegenprobe

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    // 2912v: A is a CONFIRMED guardian (18) from his first WS login on — only
    // such a guardian gets the anchor (see step 0).
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [C1.id]: 12, [A.id]: 18 }),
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
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

// 1276: /whoami gibt die Stufe nur noch dem Eigentümer — der Helfer fragt signiert.
async function whoamiFsk(identity) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, await whoamiOwnerRequest(identity));
  return (await r.json().catch(() => null))?.fsk_stufe;
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  assertEq((await post('/identity/link', await signIdentityLink(A, EUDI_PARENT, { device_name: 'Verwalter' }))).status, 200, 'link A status');
  // B ist ein vollwertiges Fremd-Konto (eigene user_auth-Zeile) — sonst würde die
  // Gegenprobe schon an der Audit-Fremdschlüssel-Prüfung scheitern statt an der
  // Verwalter-Prüfung, die sie eigentlich testen soll.
  assertEq((await post('/identity/link', await signIdentityLink(B, EUDI_FREMD, { device_name: 'Fremder' }))).status, 200, 'link B status');
  assertEq((await post('/identity/link', await signIdentityLink(C1, EUDI_CHILD, { device_name: 'Kind Handy' }))).status, 200, 'link C1 status');
  assertEq((await post('/child-link', await signChildLink(C1, A))).status, 200, 'child-link C1 status');

  // ── 0) 2912v: ein UNBESTÄTIGTER Verwalter bekommt den Anker nicht ─────────
  // Der Anker öffnet das Konto des Kindes (Wiederherstellung, Gerät anhängen) —
  // wie jede öffnende Verwalter-Aktion (1346/1586) nur für einen bestätigten.
  // A ist hier noch nie angemeldet, seine Stufe steht noch auf 0.
  console.log('--- 0) unbestätigter Verwalter ---');
  const unconfirmed = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C1.id));
  assertEq(unconfirmed.status, 403, 'unbestätigter Verwalter status');
  assertEq(unconfirmed.json?.error, 'guardian_not_confirmed', 'unbestätigter Verwalter Fehler');
  // Erste Anmeldung: die Hand-Freischaltung (18) greift.
  sockets.push(await online(TEST_PORT, A));

  // ── 1) Echter Verwalter bekommt den Anker ────────────────────────────────
  console.log('--- 1) Verwalter holt den Konto-Anker ---');
  const ok1 = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C1.id));
  assertEq(ok1.status, 200, 'Verwalter-Abruf status');
  assertEq(ok1.json?.account_anchor, EUDI_CHILD, 'Anker ist der Konto-Hash des Kindes');
  assertEq(ok1.json?.minted, false, 'nichts neu angelegt (Anker war da)');
  assertEq(ok1.json?.fsk_level, 0, 'FSK-Stufe des Kindes mitgeliefert');
  assertTrue(typeof ok1.json?.al_id === 'string' && ok1.json.al_id.startsWith('AL-'), 'AL-ID des Kindes mitgeliefert');
  // 876d/e: Die Verwalter-IDs reisen mit ans Ersatzgerät — ohne sie bezeugt es
  // seinen Verwalter nicht (Anker-Satz 834) und bliebe lokal ein Nicht-Kind.
  assertEq(ok1.json?.guardian_1, A.id, 'Verwalter-ID fürs Bezeugen mitgeliefert');
  assertEq(ok1.json?.guardian_2, null, 'zweiter Verwalter-Platz leer');

  // ── 2) Fremder Anfragender ───────────────────────────────────────────────
  console.log('--- 2) Fremder (kein Verwalter) ---');
  const fremd = await post('/child-settings/account-anchor', await signChildAccountAnchor(B, C1.id));
  assertEq(fremd.status, 403, 'Fremder abgewiesen (Status)');
  assertEq(fremd.json?.error, 'not_guardian', 'Fremder abgewiesen (Code)');

  // ── 3) Kaputte Signatur ──────────────────────────────────────────────────
  console.log('--- 3) Kaputte Signatur ---');
  const kaputt = await signChildAccountAnchor(A, C1.id);
  kaputt.signature = Buffer.from('nicht die echte signatur').toString('base64');
  const badSig = await post('/child-settings/account-anchor', kaputt);
  assertEq(badSig.status, 403, 'kaputte Signatur abgewiesen (Status)');
  assertEq(badSig.json?.error, 'invalid_signature', 'kaputte Signatur abgewiesen (Code)');

  // ── 4) Ab FSK 12 kein Verwalter-Zugriff ──────────────────────────────────
  console.log('--- 4) Kind ab FSK 12 ---');
  // C1 steht mit 12 in der Freischalt-Liste; die Stufe greift beim WS-Login.
  sockets.push(await online(TEST_PORT, C1));
  assertEq((await whoamiFsk(C1)), 12, 'C1 auf FSK 12');
  const fsk12 = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C1.id));
  assertEq(fsk12.status, 403, 'FSK 12 abgewiesen (Status)');
  assertEq(fsk12.json?.error, 'child_self_verified', 'FSK 12 abgewiesen (Code)');

  // ── 5) Alt-Bestand ohne Anker ────────────────────────────────────────────
  console.log('--- 5) Kind ohne Anker (Alt-Bestand) ---');
  assertEq((await post('/child-link', await signChildLink(C2, A))).status, 200, 'child-link C2 status');
  const ohne = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C2.id));
  assertEq(ohne.status, 404, 'ohne Vorschlag kein Anker (Status)');
  assertEq(ohne.json?.error, 'no_anchor', 'ohne Vorschlag kein Anker (Code)');

  const gemuenzt = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C2.id, { proposedAnchor: PROPOSED_C2 }));
  assertEq(gemuenzt.status, 200, 'Anker angelegt (Status)');
  assertEq(gemuenzt.json?.account_anchor, PROPOSED_C2, 'Anker ist der Vorschlag des Verwalters');
  assertEq(gemuenzt.json?.minted, true, 'Anker als neu angelegt gemeldet');
  const alIdC2 = gemuenzt.json?.al_id;
  assertTrue(typeof alIdC2 === 'string' && alIdC2.startsWith('AL-'), 'AL-ID des Kindes vorhanden');

  // Zweiter Abruf: derselbe Anker, kein zweiter (first-wins).
  const nochmal = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C2.id, { proposedAnchor: PROPOSED_BAD }));
  assertEq(nochmal.status, 200, 'zweiter Abruf status');
  assertEq(nochmal.json?.account_anchor, PROPOSED_C2, 'zweiter Abruf liefert denselben Anker (kein zweiter)');
  assertEq(nochmal.json?.minted, false, 'zweiter Abruf legt nichts an');

  // Der Anker taugt zur Wiederherstellung: /eudi/recover findet das Kind-Konto.
  const rec = await post('/eudi/recover', { eudi_hash: PROPOSED_C2 });
  assertEq(rec.json?.found, true, '/eudi/recover findet das Kind-Konto');
  assertEq(rec.json?.device_id, C2.id, '/eudi/recover zeigt auf das alte Kind-Gerät');
  assertEq(rec.json?.is_child, true, 'Konto bleibt ein Kind-Konto');
  assertEq(rec.json?.guardian_1, A.id, 'Verwalter-Verknüpfung steht weiter');

  // Kern der Rettung: das Ersatzgerät erbt die AL-ID des Kindes.
  // 2912v: A ist ein BESTÄTIGTER Verwalter — damit entscheidet er auch über
  // neue Geräte seines Kindes (1951b). Das Ersatzgerät wartet beim ersten
  // Koppeln (403, die Frage steht), A sagt ja, dann koppelt es.
  const firstLink = await post('/identity/link', await signIdentityLink(C2b, PROPOSED_C2, { device_name: 'Neues Kind-Handy' }));
  assertEq(firstLink.status, 403, 'Ersatzgerät wartet auf den Verwalter');
  {
    const timestamp = new Date().toISOString();
    const data = A.id + 'child_device_hold_answer' + C2.id + C2b.id + 'yes' + timestamp;
    const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, A.priv, new TextEncoder().encode(data));
    const answer = await post('/child-settings/device-holds', {
      action: 'answer', guardian_id: A.id, child_id: C2.id, device_id: C2b.id, approve: true, timestamp,
      signature: Buffer.from(sig).toString('base64'), guardian_public_key_jwk: A.jwk,
    });
    assertEq(answer.status, 200, 'Verwalter gibt das Ersatzgerät frei');
  }
  const link2b = await post('/identity/link', await signIdentityLink(C2b, PROPOSED_C2, { device_name: 'Neues Kind-Handy' }));
  assertEq(link2b.status, 200, 'Ersatzgerät angehängt');
  assertEq(link2b.json?.al_id, alIdC2, 'Ersatzgerät behält die AL-ID des Kindes');

  // ── 6) Fremd vergebener Anker-Vorschlag ──────────────────────────────────
  console.log('--- 6) Vorschlag gehört schon einem anderen Konto ---');
  assertEq((await post('/child-link', await signChildLink(C3, A))).status, 200, 'child-link C3 status');
  const konflikt = await post('/child-settings/account-anchor', await signChildAccountAnchor(A, C3.id, { proposedAnchor: EUDI_CHILD }));
  assertEq(konflikt.status, 409, 'fremder Anker abgewiesen (Status)');
  assertEq(konflikt.json?.error, 'anchor_conflict', 'fremder Anker abgewiesen (Code)');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
