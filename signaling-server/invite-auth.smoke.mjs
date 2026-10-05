// Smoke-Test 1137 — Eigentümer-Nachweis der schreibenden Einladungs-Endpunkte.
//
// Hintergrund: `POST /invite`, `DELETE /invite/:code` und `POST /invite/heartbeat`
// prüften GAR NICHTS — der Absender behauptete im Body einfach, wer er ist. Wer
// eine Haus-Kennung kannte, legte für dieses Haus Codes mit SICH als `founderId`
// an (die Beitrittsanfrage des Einlösers ging dann an ihn statt an den echten
// Gründer); wer einen Code kannte, löschte ihn für alle anderen; und der
// Heartbeat frischte alle Codes zu einer beliebigen `founderId` auf — bei einem
// Code ohne Ablaufdatum ist die 3-Tage-Frist die einzige Bremse, ein Fremder
// konnte sie also unbegrenzt offenhalten.
//
// Jetzt gilt dasselbe Muster wie bei den Nachbarn (`POST /spaces`,
// `DELETE /spaces/:id`, `POST /fsk/heartbeat`): ECDSA-Signatur über eine
// kanonische Zeichenkette, ±5 min gegen Replay, geprüft via
// `verifyIdentityOwnership`.
//
// DIE ENTSCHEIDUNG, die dieser Test festnagelt (Card 6.14): Bewiesen wird die
// IDENTITÄT des Absenders, NICHT seine Zugehörigkeit zum Haus. Ein Abgleich
// gegen den eingetragenen Gründer wäre falsch — einladen darf auch ein Mitglied
// mit dem Recht `inviteMembers`, und das schickt seine EIGENE Geräte-ID als
// `founderId`. Prüfung C4 hält das fest, damit es niemand versehentlich
// „nachschärft" und dabei die Admin-Einladung erschlägt.
//
// Prüft:
//   C1. POST /invite ohne Signatur → 401 signature_required, und NICHTS geschrieben.
//   C2. POST /invite mit altem Zeitstempel → 401 timestamp_skew.
//   C3. POST /invite mit fremder `founderId` (eigene Signatur) → 401 invalid_signature.
//   C4. POST /invite auf ein fremdes Haus mit EIGENER ID → 200 (Admin-Einladung lebt).
//   C5. Signatur auf Haus A trägt nicht für Haus B → 401 (Kanonisch bindet spaceId).
//   C6. Eine Signatur deckt mehrere Codes desselben Aufrufs (Kollisions-Schleife).
//   H1. POST /invite/heartbeat ohne Signatur → 401.
//   H2. Heartbeat mit fremder `founderId` → 401 (der offene Punkt mit der klarsten Wirkung).
//   H3. Eigener Heartbeat → 200.
//   D1. DELETE /invite/:code ohne Signatur → 401, Code lebt weiter.
//   D2. DELETE durch einen Fremden (gültig für SICH signiert) → 403, Code lebt weiter.
//   D3. DELETE durch den Aussteller → 200, Code ist weg (GET → 404).
//   D4. DELETE eines unbekannten Codes → 404.
//   D5. DELETE ganz ohne Body → 400 statt hängender Verbindung.
//   R1-R5. Nachweis vor Stufe: über ALLE Stufen (18/16/12/6/unbekannt) hinweg
//          dieselbe Antwort auf einen unsignierten Aufruf — sonst wäre der
//          Endpunkt wieder ein Alters-Orakel über Dritte.
//   P1. Ein Code aus der Zeit VOR dem Umbau bleibt einlösbar (GET ohne Signatur).
//   P2. Bleibt der Heartbeat aus (alte Hülle), schläft der Code nach 3 Tagen ein.
//   P3+P4. Der erste gültige Heartbeat WECKT ihn wieder, solange die Zeile steht
//          (danach räumt `runMaintenanceTick` sie weg — siehe Block P).
//
// Lauf: node signaling-server/invite-auth.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { makeIdentity, online, signInviteCreate, signInviteDelete, signInviteHeartbeat } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('invite-auth.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1130a: Einladungscodes darf nur ausstellen, wer ein Haus gründen dürfte
// (FSK 18) — beide Identitäten brauchen die Stufe, sonst schlüge der Alters-
// Riegel zu, bevor der hier geprüfte Nachweis überhaupt sichtbar wird. Darum
// VOR dem Server-Start erzeugen (die Hand-Liste wird beim Start gelesen).
const founderIdent = await makeIdentity();
const strangerIdent = await makeIdentity();

// 1150: Konten UNTER der geforderten Stufe. Sie prüfen nichts an den Codes —
// sie sichern die REIHENFOLGE (Block R). Ohne sie bemerkt dieser Test nicht,
// wenn jemand `denyIfFskTooLow` vor den Nachweis-Block zieht: für ein Konto
// über der Schwelle lässt der Riegel an jeder Position durch, die Antwort
// bleibt 401, und alles hier wäre weiter grün — während der Endpunkt wieder
// jedem Fremden die Stufe eines Dritten verrät. Gemessen in 1150k.
//
// Mehrere Stufen, und die tiefen sind Absicht: die Schwelle für `space:create`
// hat sich zweimal bewegt (18 → 12 in 1133j, 12 → 16 in 1714et). Eine Identität
// ÜBER der jeweiligen Schwelle wäre still wirkungslos — die 16 liegt heute genau
// auf ihr, 6 und „gar keine Zeile" tragen in jeder dieser Welten. Wer die
// Schwelle wieder bewegt, sieht hier nach, ob noch etwas darunter liegt.
const gradedIdents = [];
for (const stufe of [16, 12, 6]) gradedIdents.push({ stufe, ident: await makeIdentity() });
const unknownIdent = await makeIdentity(); // nie angemeldet → gar keine Stufe

const SPACE_A = 'space-invite-auth-a';
const SPACE_B = 'space-invite-auth-b';

const childOutput = [];
let childExit = null;
function startServer() {
  childExit = null;
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founderIdent.id]: 18, [strangerIdent.id]: 18,
        ...Object.fromEntries(gradedIdents.map((g) => [g.ident.id, g.stufe])),
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  return child;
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

function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((res) => {
    child.once('exit', () => res());
    child.kill('SIGKILL');
  });
}

function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

const JSON_H = { 'Content-Type': 'application/json' };

async function postInvite(body) {
  const r = await fetch(`${BASE}/invite`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function postHeartbeat(body) {
  const r = await fetch(`${BASE}/invite/heartbeat`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function deleteInvite(code, body) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, { method: 'DELETE', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// 2945t: the lookup needs a proven session (the FSK gate must know who asks).
// The looker-up is the stranger — an FSK-18 account that is not the founder,
// i.e. the redeemer this endpoint is for.
let lookupToken = null;
async function getInviteStatus(code) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, {
    headers: lookupToken ? { 'x-session-token': lookupToken } : {},
  });
  return r.status;
}

let child = startServer();
let founderSocket = null;
let strangerSocket = null;
const gradedSockets = [];
let failed = false;
try {
  await waitForReady();
  console.log('server gestartet');

  // Anmelden, damit die Hand-Stufe in die Konto-Zeile wandert (1130a) — ohne das
  // läse der Alters-Riegel eine 0 und jede Antwort wäre 403 statt der geprüften.
  founderSocket = await online(TEST_PORT, founderIdent);
  strangerSocket = await online(TEST_PORT, strangerIdent, { onAuthOk: (m) => { lookupToken = m.session_token ?? null; } });
  if (!lookupToken) throw new Error('kein session_token aus auth_ok — Testaufbau kaputt');
  // Auch die gestuften Konten müssen sich einmal anmelden, sonst läse der
  // Riegel für sie eine 0 statt ihrer Stufe — die Vertauschung wäre dann für
  // alle gleich sichtbar und Block R träfe nicht mehr den echten Unterschied.
  for (const g of gradedIdents) gradedSockets.push(await online(TEST_PORT, g.ident));

  // ── (C) POST /invite ──────────────────────────────────────────────────────
  console.log('\nC — POST /invite');

  const c1 = await postInvite({ spaceId: SPACE_A, founderId: founderIdent.id, role: 'guest', code: 'AAAAAA' });
  assertEq(c1.status, 401, 'C1 ohne Signatur → 401');
  assertEq(c1.json?.error, 'signature_required', 'C1 Fehlergrund');
  assertEq(await getInviteStatus('AAAAAA'), 404, 'C1 nichts geschrieben (GET → 404)');

  const stale = await signInviteCreate(founderIdent, SPACE_A, { code: 'BBBBBB' });
  const c2 = await postInvite({ ...stale, timestamp: Date.now() - 6 * 60 * 1000 });
  assertEq(c2.status, 401, 'C2 alter Zeitstempel → 401');
  assertEq(c2.json?.error, 'timestamp_skew', 'C2 Fehlergrund');

  // Der Fremde signiert korrekt für SICH, trägt aber die ID des Gründers ein —
  // genau der Weg, auf dem er die Beitrittsanfragen zu sich umgeleitet hätte.
  const spoof = await signInviteCreate(strangerIdent, SPACE_A, { code: 'CCCCCC' });
  const c3 = await postInvite({ ...spoof, founderId: founderIdent.id });
  assertEq(c3.status, 401, 'C3 fremde founderId → 401');
  assertEq(c3.json?.error, 'invalid_signature', 'C3 Fehlergrund');
  assertEq(await getInviteStatus('CCCCCC'), 404, 'C3 nichts geschrieben (GET → 404)');

  // DIE ENTSCHEIDUNG: geprüft wird die Identität, nicht die Haus-Zugehörigkeit.
  // Ein Admin lädt mit seiner EIGENEN Kennung zu einem Haus ein, das ihm nicht
  // gehört — der Server kennt keine Rollen und darf ihm das nicht verbieten.
  const c4 = await postInvite(await signInviteCreate(strangerIdent, SPACE_A, { code: 'DDDDDD', role: 'guest' }));
  assertEq(c4.status, 200, 'C4 fremdes Haus mit EIGENER ID → 200 (Admin-Einladung lebt)');

  // Die kanonische Zeichenkette bindet das Haus: eine Signatur für A trägt nicht für B.
  const forA = await signInviteCreate(founderIdent, SPACE_A, { code: 'EEEEEE' });
  const c5 = await postInvite({ ...forA, spaceId: SPACE_B });
  assertEq(c5.status, 401, 'C5 Signatur für Haus A auf Haus B → 401');
  assertEq(c5.json?.error, 'invalid_signature', 'C5 Fehlergrund');

  // Der Code steht bewusst NICHT im Signier-String: der Client probiert bei einer
  // Kollision bis zu 5 Codes mit DERSELBEN Signatur durch (sonst wäre das bei
  // einem Touch-Konto ein Fingerabdruck pro Versuch).
  const shared = await signInviteCreate(founderIdent, SPACE_A, { sealed: 'enc:sc1:AA' });
  const c6a = await postInvite({ ...shared, code: 'FFFFFF' });
  assertEq(c6a.status, 200, 'C6 erster Code mit dieser Signatur → 200');
  const c6b = await postInvite({ ...shared, code: 'GGGGGG' });
  assertEq(c6b.status, 200, 'C6 zweiter Code mit DERSELBEN Signatur → 200');

  // ── (H) POST /invite/heartbeat ────────────────────────────────────────────
  console.log('\nH — POST /invite/heartbeat');

  const h1 = await postHeartbeat({ founderId: founderIdent.id });
  assertEq(h1.status, 401, 'H1 ohne Signatur → 401');
  assertEq(h1.json?.error, 'signature_required', 'H1 Fehlergrund');

  // Der Punkt mit der klarsten Wirkung: so hielt ein Fremder die unbefristeten
  // Codes eines fremden Hauses beliebig lange am Leben.
  const hSpoof = await signInviteHeartbeat(strangerIdent);
  const h2 = await postHeartbeat({ ...hSpoof, founderId: founderIdent.id });
  assertEq(h2.status, 401, 'H2 fremde founderId → 401');
  assertEq(h2.json?.error, 'invalid_signature', 'H2 Fehlergrund');

  const h3 = await postHeartbeat(await signInviteHeartbeat(founderIdent));
  assertEq(h3.status, 200, 'H3 eigener Heartbeat → 200');

  // ── (D) DELETE /invite/:code ──────────────────────────────────────────────
  console.log('\nD — DELETE /invite/:code');

  assertEq(await getInviteStatus('FFFFFF'), 200, 'D0 Testcode lebt');

  const d1 = await deleteInvite('FFFFFF', { founderId: founderIdent.id });
  assertEq(d1.status, 401, 'D1 ohne Signatur → 401');
  assertEq(await getInviteStatus('FFFFFF'), 200, 'D1 Code lebt weiter');

  // Ein Fremder, der den Code kennt (Teilen-Link) — mit tadelloser Signatur für
  // sich selbst. Nachgewiesen ja, Aussteller nein.
  const d2 = await deleteInvite('FFFFFF', await signInviteDelete(strangerIdent, 'FFFFFF'));
  assertEq(d2.status, 403, 'D2 fremder Aussteller → 403');
  assertEq(await getInviteStatus('FFFFFF'), 200, 'D2 Code lebt weiter');

  const d3 = await deleteInvite('FFFFFF', await signInviteDelete(founderIdent, 'FFFFFF'));
  assertEq(d3.status, 200, 'D3 Aussteller → 200');
  assertEq(await getInviteStatus('FFFFFF'), 404, 'D3 Code ist weg');

  const d4 = await deleteInvite('ZZZZZZ', await signInviteDelete(founderIdent, 'ZZZZZZ'));
  assertEq(d4.status, 404, 'D4 unbekannter Code → 404');

  // Ein DELETE ganz ohne Body (Prober): `readBody` löst am `end` sofort auf,
  // die Antwort ist ein sauberes 400 statt einer hängenden Verbindung.
  const d5 = await fetch(`${BASE}/invite/GGGGGG`, { method: 'DELETE', signal: AbortSignal.timeout(3000) });
  assertEq(d5.status, 400, 'D5 DELETE ohne Body → 400 (kein Hänger)');
  assertEq(await getInviteStatus('GGGGGG'), 200, 'D5 Code lebt weiter');

  // ── (R) Reihenfolge: Nachweis VOR Stufe — kein Alters-Orakel ──────────────
  //
  // `denyIfFskTooLow` steht in allen drei Endpunkten NACH dem Nachweis-Block.
  // Diese Reihenfolge ist kein Stil, sie ist der Riegel selbst: käme die Stufe
  // zuerst, unterschiede der Endpunkt seine Antwort wieder danach, ob das
  // GENANNTE (fremde) Konto die Stufe hat — 200/403 statt einheitlich 401. Das
  // war der schärfste der vier Funde aus 1150c: ein Alters-Orakel über beliebige
  // Dritte, ohne Anmeldung, ohne Nebenwirkung, beliebig oft abfragbar. Es hing
  // an nichts als der Position zweier Zeilen, und `denyIfFskTooLow(founderId,
  // 'space:create')` wird angefasst, sooft sich die Schwelle ändert.
  //
  // Geprüft wird darum die EIGENSCHAFT, nicht ein Einzelfall: über alle Stufen
  // hinweg muss die Antwort dieselbe sein — gleicher Status UND gleicher Grund.
  // Solange das gilt, ist aus der Antwort über einen Fremden nichts ablesbar,
  // egal wie die Fehlercodes später einmal heißen.
  console.log('\nR — Reihenfolge (Nachweis vor Stufe)');

  const stufenProben = [
    ['FSK 18 (über der Schwelle)', founderIdent.id],
    ...gradedIdents.map((g) => [`FSK ${g.stufe}`, g.ident.id]),
    ['unbekannt (keine Zeile)', unknownIdent.id],
  ];
  const antwortenCreate = new Set();
  const antwortenHeartbeat = new Set();
  for (const [label, id] of stufenProben) {
    const c = await postInvite({ spaceId: SPACE_A, founderId: id, role: 'guest', code: 'RRRRRR' });
    const cAntwort = `${c.status}/${c.json?.error}`;
    antwortenCreate.add(cAntwort);
    assertEq(cAntwort, '401/signature_required', `R1 POST /invite unsigniert, ${label}`);

    const h = await postHeartbeat({ founderId: id });
    const hAntwort = `${h.status}/${h.json?.error}`;
    antwortenHeartbeat.add(hAntwort);
    assertEq(hAntwort, '401/signature_required', `R2 heartbeat unsigniert, ${label}`);
  }
  // Der eigentliche Satz: EINE Antwort für alle Stufen. Zöge jemand den
  // Alters-Riegel nach vorn, stünden hier zwei verschiedene drin.
  assertEq(antwortenCreate.size, 1, 'R3 POST /invite: alle Stufen bekommen dieselbe Antwort');
  assertEq(antwortenHeartbeat.size, 1, 'R4 heartbeat: alle Stufen bekommen dieselbe Antwort');
  assertEq(await getInviteStatus('RRRRRR'), 404, 'R5 nichts geschrieben');

  // ── (P) Bestand — der Umbau lässt nichts zurück (P5) ──────────────────────
  //
  // Zwei Sorten Nutzer erben diesen Umbau, ohne etwas dafür getan zu haben:
  // Codes, die VOR ihm entstanden (ihre Zeile kennt keine Signatur), und
  // Gründer, deren App den signierten Heartbeat noch nicht schickt — die
  // eigene Hülle holt ihr Bundle erst beim nächsten Kaltstart. Der zweite Fall
  // schweigt also eine Weile, und nach 3 Tagen fällt sein Code aus der
  // Nachschlage-Abfrage.
  //
  // Diese Prüfungen nageln fest, dass das Einschlafen für sich genommen
  // UMKEHRBAR ist: die Zeile bleibt stehen, und weil der Heartbeat
  // `last_heartbeat` für alle Codes des Ausstellers auf einmal setzt, weckt der
  // erste gültige Aufruf sie wieder.
  //
  // ACHTUNG, die Umkehrbarkeit hat eine Grenze, die hier NICHT geprüft wird:
  // `runMaintenanceTick` (stündlich, server.js) löscht mit derselben 3-Tage-
  // Grenze `DELETE FROM invite_registry WHERE last_heartbeat < …`. Ist die Zeile
  // erst weg, holt kein Heartbeat sie zurück. Der Block unten misst also das
  // Fenster VOR dem Aufräumen — er ist kein Beleg dafür, dass der Bestand einen
  // längeren Ausfall der Hülle übersteht (Messung dazu in Card 6.14).
  console.log('\nP — Bestand (P5)');

  const bestandDb = new Database(TEST_DB);
  bestandDb.pragma('busy_timeout = 5000');
  try {
    // Eine Zeile, wie der heutige Bestand sie hinterlassen hat: ohne Ablaufdatum
    // (dann ist die 3-Tage-Frist die einzige Bremse) und nie signiert entstanden.
    const jetzt = new Date().toISOString();
    bestandDb.prepare(
      `INSERT INTO invite_registry (short_code, space_id, space_name, role, founder_id, founder_name, created_at, last_heartbeat, expires_at, single_use, sealed, join_identity)
       VALUES (?, ?, '', 'member', ?, '', ?, ?, NULL, 0, NULL, 'displayName')`
    ).run('HHHHHH', SPACE_A, founderIdent.id, jetzt, jetzt);

    // Der Einlöser hat keinen Schlüssel des Ausstellers — `GET /invite/:code`
    // braucht ihn nicht. Für ihn ändert sich durch den Umbau nichts. (2945t:
    // he needs his own proven session, though — see `getInviteStatus`.)
    assertEq(await getInviteStatus('HHHHHH'), 200, 'P1 Alt-Code (ohne Signatur entstanden) ist einlösbar');

    // Die alte Hülle schweigt: last_heartbeat rückt nicht nach, die Frist läuft ab.
    bestandDb.prepare(`UPDATE invite_registry SET last_heartbeat = ? WHERE short_code = ?`)
      .run(new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(), 'HHHHHH');
    assertEq(await getInviteStatus('HHHHHH'), 404, 'P2 ohne Heartbeat schläft der Code nach 3 Tagen ein');

    // Die Hülle startet neu, holt ihr Bundle, der Heartbeat ist ab jetzt signiert.
    const p3 = await postHeartbeat(await signInviteHeartbeat(founderIdent));
    assertEq(p3.status, 200, 'P3 erster signierter Heartbeat → 200');
    assertEq(await getInviteStatus('HHHHHH'), 200, 'P4 der Code ist WIEDER DA (solange die Zeile steht)');
  } finally {
    bestandDb.close();
  }

  console.log('\nPASS: Alle drei schreibenden Einladungs-Endpunkte verlangen den Eigentümer-Nachweis; die Admin-Einladung bleibt möglich, und ein eingeschlafener Code ist weckbar, solange seine Zeile steht.');
} catch (err) {
  failed = true;
  console.error('\n' + err.message);
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { founderSocket?.close(); } catch {}
  for (const s of gradedSockets) { try { s?.close(); } catch {} }
  try { strangerSocket?.close(); } catch {}
  await stopServer(child);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
