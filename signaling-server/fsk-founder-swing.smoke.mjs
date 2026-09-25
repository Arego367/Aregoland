// Smoke-Test: Die FSK-Freigabe folgt dem Gründer NICHT (1134a).
//
// Aras (in 1104): „wenn der gründer sich ändert, FSK sofort auf FSK 18".
// Eine Freigabe ist das Ergebnis einer Prüfung an einer PERSON. Wechselt das
// Haus den Gründer, ist diese Person weg — die Freigabe endet in derselben
// Sekunde, nicht erst 30 Tage später über das ausbleibende Lebenszeichen.
//
// Geprüft wird hier:
//   1. Vor dem Wechsel gilt die Hand-Freigabe (FSK 12) — Status, Verzeichnis-
//      Eintrag und die Sicht eines FSK-12-Kontos.
//   2. Der Anker-Schwenk (`POST /spaces/:id/founder-anchor`, Abgabe-Form) setzt
//      den Widerruf: Status sofort FSK 18, `revoked: true`, das Haus fällt aus
//      der Sicht des FSK-12-Kontos, und ein erneutes `POST /spaces` mit `fsk: 12`
//      wird auf 18 angehoben.
//   3. Das Lebenszeichen ist für BEIDE tot (410 approval_revoked) — der neue
//      Gründer bekommt den echten Grund, nicht „du bist nicht der Gründer".
//   4. Was in der Meldung an uns steht (1179): KEINE Geräte-ID — weder die des
//      alten noch die des neuen Gründers —, dafür die AL-H-ID des Hauses und
//      weiter die Haus-ID (`MANUAL_FSK_APPROVALS` nimmt sie). Dafür läuft ein
//      GEFÄLSCHTES Forgejo mit: der Server legt sein Issue wirklich an, und wir
//      lesen mit, was er sendet. Ohne diesen Punkt könnten die Gründer-Zeilen
//      still zurückkommen, und auffallen würde es erst an einem angelegten
//      Issue.
//   5. DIE FALLE: `MANUAL_FSK_APPROVALS` ist die Quelle, die DB-Zeile nur der
//      Abgleich. Ein Neustart mit unveränderter Hand-Liste darf die Freigabe
//      NICHT wiederbeleben (`reconcileFskApprovals` fasst bestehende Zeilen
//      nicht an) — und erst das Herausnehmen aus der Liste räumt sie ganz weg.
//
// Lauf: `node signaling-server/fsk-founder-swing.smoke.mjs`.

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import Database from 'better-sqlite3';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-founder-swing-smoke.db');
const TEST_PORT = await smokePort();
// Eigener, mit keinem anderen Smoke geteilter Port für das gefälschte Forgejo —
// geteilte Ports fallen mit EADDRINUSE um, wenn der Vorgänger seinen noch hält.
const FORGEJO_PORT = await smokePort();
const ADMIN_TOKEN = 'fsk-swing-admin-1617';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// ── Gefälschtes Forgejo (1179) ───────────────────────────────────────────────
// Nimmt Issues an und legt sie ab. `/labels` antwortet 404 — `resolveLabelIds`
// fängt das ab und legt das Issue ohne Label an; genau dieser Pfad soll hier
// laufen, sonst bräuchte der Test eine Label-Verwaltung, die nichts beweist.
const gesendeteIssues = [];
const forgejo = createServer((req, res) => {
  let roh = '';
  req.on('data', (c) => { roh += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.endsWith('/issues')) {
      let geparst = {};
      try { geparst = JSON.parse(roh || '{}'); } catch {}
      gesendeteIssues.push(geparst);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ number: gesendeteIssues.length }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
});
await new Promise((r) => forgejo.listen(Number(FORGEJO_PORT), '127.0.0.1', r));

/** Die Meldung geht fire-and-forget raus (der Widerruf wartet nicht auf sie). */
async function warteAufIssue(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (gesendeteIssues.length) return gesendeteIssues.at(-1);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('kein Issue beim gefälschten Forgejo angekommen');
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

const JSON_H = { 'Content-Type': 'application/json' };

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

/** Verzeichnis-Eintrag anlegen/auffrischen. Antwort trägt die effektive FSK. */
async function registerSpace(who, fsk, spaceId = SPACE_ID) {
  const timestamp = Date.now();
  const canonical = `register-space|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name: 'Widerruf-Testhaus', beschreibung: 'Test', sprache: 'de',
      tags: ['test'], mitgliederzahl: 1, gruender_id: who.deviceId, fsk,
      timestamp, signature, gruender_public_key_jwk: who.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function fskHeartbeat(who) {
  const timestamp = Date.now();
  const canonical = `fsk-heartbeat|${SPACE_ID}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  const res = await fetch(`${BASE}/fsk/heartbeat`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: SPACE_ID, gruender_id: who.deviceId, signature, timestamp,
      gruender_public_key_jwk: who.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/**
 * Der Gründer-Wechsel, wie es ihn seit 1617 gibt: der Gründer BEANTRAGT, ein
 * Mensch bei uns gibt frei, der Benannte nimmt SELBST an ([[6.117]]).
 *
 * Drei Aufrufe statt einem — und das ist kein Umstand, sondern die Sache: die
 * frühere Abgabe (`founder-anchor`, Form `give`) lief ohne uns, und genau die
 * hat 1617 zugemacht. Ein Test, der den Wechsel weiter über den alten Weg
 * auslöste, prüfte einen Weg, den es nicht mehr gibt.
 */
async function uebertragungDurchfuehren(alt, neu) {
  const ts = Date.now();
  const canonical = `space-founder-transfer-request|${SPACE_ID}|${alt.deviceId}|${neu.deviceId}|${ts}`;
  const antrag = await fetch(`${BASE}/space-founder-transfer-request`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: SPACE_ID, gruender_id: alt.deviceId, neuer_gruender_id: neu.deviceId,
      uebergabe: {
        v: 1, space_id: SPACE_ID, old_founder_id: alt.deviceId, new_founder_id: neu.deviceId,
        transferred_at: ts,
        old_founder_identity_public_key_jwk: alt.publicKeyJwk,
        old_founder_account_key_jwk: alt.publicKeyJwk,
        old_founder_account_key_cert: 'cert', account_signature: 'sig',
      },
      empfaenger_name: 'Nachfolger', institution: 'Beispiel-Träger e.V.',
      email: 'kontakt@beispiel.de', begruendung: 'Wechsel im Vorstand.',
      signature: await signCanonical(alt.privateKey, canonical), timestamp: ts,
      gruender_public_key_jwk: alt.publicKeyJwk,
    }),
  });
  const antragJson = await antrag.json().catch(() => ({}));
  if (!antrag.ok) return { schritt: 'antrag', status: antrag.status, json: antragJson };

  const frei = await fetch(`${BASE}/admin/space-founder-transfer`, {
    method: 'POST',
    headers: { ...JSON_H, Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ request_id: antragJson.request_id, aktion: 'freigeben', notiz: 'Nachweis lag vor, geprueft' }),
  });
  if (!frei.ok) return { schritt: 'freigabe', status: frei.status, json: await frei.json().catch(() => ({})) };

  const ts2 = Date.now();
  const canonical2 = `space-founder-transfer-accept|${SPACE_ID}|${antragJson.request_id}|${neu.deviceId}|${ts2}`;
  const res = await fetch(`${BASE}/space-founder-transfer-accept`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: SPACE_ID, request_id: antragJson.request_id, device_id: neu.deviceId,
      signature: await signCanonical(neu.privateKey, canonical2), timestamp: ts2,
      public_key_jwk: neu.publicKeyJwk,
    }),
  });
  return { schritt: 'annahme', status: res.status, json: await res.json().catch(() => ({})) };
}

/** Gründer-Anker: der eine Aufruf, den jedes eigene Haus geht. */
async function anchorSpace(who, spaceId) {
  const timestamp = Date.now();
  const canonical = `space-sub-init|${spaceId}|${who.deviceId}|${timestamp}`;
  const signature = await signCanonical(who.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: who.deviceId, signature, timestamp,
      gruender_public_key_jwk: who.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/**
 * 1266: `GET /fsk/status/:id` ist gründer-signiert — er antwortete bis dahin
 * jedem, und eine Gründungs-Stufe entsteht nur für Minderjährige (**R4**). Ein
 * GET trägt keinen Body, die vier Teile reisen darum als Query-Parameter.
 * `wer` ist der jeweils AKTUELLE Gründer: nach dem Anker-Schwenk ist das der
 * Erbe, nicht mehr der ursprüngliche Gründer.
 */
async function fskStatus(spaceId = SPACE_ID, wer = founder) {
  const ts = Date.now();
  const sig = await signCanonical(wer.privateKey, `fsk-status|${spaceId}|${wer.deviceId}|${ts}`);
  const params = new URLSearchParams({
    gruender_id: wer.deviceId, sig, ts: String(ts),
    pubkey: JSON.stringify(wer.publicKeyJwk),
  });
  const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(spaceId)}?${params}`);
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

async function listSpaces(token) {
  const res = await fetch(`${BASE}/spaces`, { headers: token ? { 'x-session-token': token } : {} });
  return (await res.json().catch(() => ({}))).spaces ?? [];
}

// Identitäten VOR dem Server-Start: ihre IDs sind Schlüssel-Fingerabdrücke und
// müssen in die Hand-Listen, die der Server beim Hochfahren einliest.
const founder = await generateIdentity();
const heir = await generateIdentity();
const viewer12 = await generateIdentity();

// 1525 Schritt C: Die Kennung eines dem Server noch UNBEKANNTEN Hauses muss an
// seinen Gruender gebunden sein. Sie steht darum hier, NACH den Identitaeten —
// vorher gab es den Gruender noch nicht, aus dem sie sich rechnet.
const SPACE_ID = gebundeneHausKennung(founder.deviceId, 'smoke-1134a');

let child = null;
const childOutput = [];
let childExit = null;

// 1525 Schritt C: Die drei Prototyp-Namen unten sind als Haus-Kennung nicht mehr
// ANLEGBAR — eine Kennung, die der Server noch nicht kennt, muss an ihren Gruender
// gebunden sein, und `constructor` ist das nicht. Der Riegel steht genau richtig;
// die Frage dieses Laufs ist aber eine andere und bleibt gueltig: faellt ein
// GEERBTER Wert aus der Freigabe-Liste als Freigabe durch?
//
// Erreichbar bleibt sie ueber ein BESTANDS-Haus. Genau das saet diese Funktion:
// drei Anker-Zeilen, die der Server beim Start schon vorfindet. Damit laeuft der
// Rest des Falls woertlich wie vorher (der Anker-Aufruf bekommt sein 200 ueber
// den `bekannterGruender`-Zweig) — und nebenbei haelt der Lauf die Zusage aus
// Schritt C fest: ein Haus, das der Server schon kennt, laeuft in der alten
// Kennungs-Form unveraendert weiter.
const PROTOTYP_NAMEN = ['constructor', '__proto__', 'toString'];
function saeProtoypHaeuser() {
  const seed = new Database(TEST_DB);
  // Ohne diese Zeile verwirft der Server beim Start alle Tabellen (server.js,
  // 376m) und die Saat waere sofort wieder weg.
  seed.pragma('user_version = 2');
  seed.exec(`
    CREATE TABLE IF NOT EXISTS space_subscriptions (
      space_id TEXT PRIMARY KEY, gruender_id TEXT NOT NULL, paid_until TEXT DEFAULT NULL,
      auto_renew INTEGER NOT NULL DEFAULT 1, pay_status TEXT NOT NULL DEFAULT 'trial',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  const jetzt = new Date().toISOString();
  const stmt = seed.prepare(`INSERT OR IGNORE INTO space_subscriptions
    (space_id, gruender_id, pay_status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)`);
  for (const name of PROTOTYP_NAMEN) stmt.run(name, founder.deviceId, jetzt, jetzt);
  seed.close();
}

const FREIGABE_SCHLUESSEL = Buffer.from(
  await webcrypto.subtle.exportKey(
    'pkcs8',
    (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey,
  ),
).toString('base64');

/** Server starten. `approvals` ist die Hand-Freigabe-Liste dieses Laufs. */
async function startServer(approvals) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_FSK_APPROVALS: JSON.stringify(approvals),
      // 1179: Die Widerruf-Meldung fährt nur mit Token los; ohne beides bliebe
      // Punkt 4 blind.
      FORGEJO_BASE: `http://127.0.0.1:${FORGEJO_PORT}`,
      FORGEJO_SUPPORT_BOT_TOKEN: 'smoke-token',
      // 1617 Schritt E: Der Gründer-Wechsel läuft seither über den
      // Übertragungs-Antrag, und dessen Freigabe hängt am Admin-Token.
      AREGOLAND_ADMIN_TOKEN: ADMIN_TOKEN,
      // Veröffentlichen setzt FSK 16 voraus; der Betrachter steht für ein Konto,
      // das das Haus nur sehen darf, solange die Freigabe gilt.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.deviceId]: 18, [heir.deviceId]: 18, [viewer12.deviceId]: 12,
      }),
      // 1617 Schritt S: Der Server unterschreibt jede Freigabe und gibt OHNE
      // Schlüssel gar nicht frei (503 `approval_key_missing`, fail-closed).
      // `uebertragungDurchfuehren` bliebe sonst bei `schritt: 'freigabe'`
      // stehen, der Gründer wechselte nie — und ZWÖLF Halte dieses Laufs wären
      // rot, ohne dass an der geprüften Sache etwas fehlt. Das Paar entsteht
      // hier und hat mit dem echten nichts zu tun.
      FOUNDER_TRANSFER_SIGNING_KEY: FREIGABE_SCHLUESSEL,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function stopServer() {
  if (!child) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !childExit) await new Promise((r) => setTimeout(r, 50));
  child = null;
  // Der Port muss frei sein, bevor der nächste Lauf ihn nimmt.
  await new Promise((r) => setTimeout(r, 300));
}

async function run() {
  const sockets = [];
  const tokens = {};
  let hausAlId = null;
  /** Anmelden: erst der WS-Login schreibt die hand-geprüfte Konto-Stufe. */
  async function bringOnline(who, label) {
    const ws = await online(
      TEST_PORT,
      { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey },
      { onAuthOk: (msg) => { tokens[label] = msg.session_token; } },
    );
    sockets.push(ws);
    return ws;
  }

  try {
    saeProtoypHaeuser();
    await startServer({ [SPACE_ID]: 12 });
    await bringOnline(founder, 'founder');
    await bringOnline(heir, 'heir');
    await bringOnline(viewer12, 'viewer12');
    assertTrue(!!tokens.viewer12, 'Session-Token für den Betrachter');

    // ── 1) Vor dem Wechsel: Freigabe gilt ─────────────────────────────────────

    await check('vorher: Haus meldet FSK 12 und darf das (Hand-Freigabe)', async () => {
      const { status, json } = await registerSpace(founder, 12);
      assertEq(status, 200, 'status');
      assertEq(json.fsk, 12, 'effektive FSK');
      // Der Verzeichnis-Eintrag vergibt die AL-H-ID des Hauses mit (1101c) —
      // sie ist es, die unten in der Meldung stehen muss.
      hausAlId = json.al_id ?? null;
      assertTrue(!!hausAlId, 'Haus hat seine AL-H-ID');
    });

    await check('vorher: Lebenszeichen des Gründers → 200 (bindet ihn)', async () => {
      const { status } = await fskHeartbeat(founder);
      assertEq(status, 200, 'status');
    });

    await check('vorher: Status → freigegeben, FSK 12, nicht widerrufen', async () => {
      const { json } = await fskStatus();
      assertEq(json.approved, true, 'approved');
      assertEq(json.fsk_stufe, 12, 'fsk_stufe');
      assertEq(json.revoked, false, 'revoked');
    });

    await check('vorher: FSK-12-Konto sieht das Haus im Verzeichnis', async () => {
      const spaces = await listSpaces(tokens.viewer12);
      assertTrue(spaces.some(s => s.space_id === SPACE_ID), 'Haus im Ergebnis');
    });

    // Die Freigabe-Liste wird mit einer vom Client gewählten Haus-ID BEFRAGT.
    // Ein geerbter Wert (`constructor`, `__proto__`) darf dabei nie als Freigabe
    // durchgehen — sonst rechnete der Schutz-Boden mit einer Funktion statt mit
    // einer Stufe weiter (`Math.max(6, Funktion)` = NaN). Diese Prüfungen waren
    // schon vor der Prototyp-Härtung grün, aber nur über die Bande: zu so einem
    // Namen gibt es keine Zeile in `fsk_approved_spaces`, also greift die
    // Lebenszeichen-Frist und liefert 18. Sie stehen hier, damit das kein Zufall
    // bleibt, den eine spätere Umstellung still kippt.
    for (const gemein of PROTOTYP_NAMEN) {
      await check(`Prototyp-Name „${gemein}" ist keine Freigabe`, async () => {
        // 1266: Der Status-Endpunkt antwortet nur dem Gründer — also bekommt
        // dieses „Haus" erst einen. Die Frage bleibt danach wortgleich dieselbe:
        // fällt `FSK_APPROVALS['constructor']` als Freigabe durch, oder rechnet
        // der Schutz-Boden mit einer geerbten Funktion statt mit einer Stufe
        // weiter? Ohne den Anker liefe die Prüfung ins 403 und wäre blind.
        assertEq((await anchorSpace(founder, gemein)).status, 200, 'Anker steht');
        const { status, json } = await fskStatus(gemein);
        assertEq(status, 200, 'status');
        assertEq(json.approved, false, 'approved');
        assertEq(json.fsk_stufe, 18, 'fsk_stufe');
      });
    }

    // 1426: The directory takes only a house id in the app's form, so a
    // prototype name no longer gets that far — the lookup it probed cannot be
    // reached from here any more. The status route above still asks it.
    await check('Prototyp-Name als Haus-ID: kommt nicht ins Verzeichnis', async () => {
      const { status, json } = await registerSpace(founder, 6, 'constructor');
      assertEq(status, 400, 'status');
      assertEq(json.error, 'space_id_form', 'Fehlergrund');
    });

    // ── 2) Gründer-Wechsel → Freigabe erlischt SOFORT ─────────────────────────

    await check('Übertragung an den neuen Gründer (Antrag → Freigabe → Annahme) → 200', async () => {
      const { schritt, status, json } = await uebertragungDurchfuehren(founder, heir);
      assertEq(schritt, 'annahme', `bis zur Annahme gekommen (blieb bei ${schritt}, status ${status})`);
      assertEq(status, 200, 'status');
      assertEq(json.anchor, heir.deviceId, 'neuer Anker');
    });

    await check('nachher: Status → nicht freigegeben, FSK 18, widerrufen', async () => {
      // Seit 1266 liest den Stand der GRÜNDER — und der ist nach dem Schwenk
      // der Erbe. Der alte Gründer bekäme hier `403 not_space_founder`, was für
      // sich schon eine Zusicherung ist: der Anker-Schwenk trägt auch hier.
      const { json } = await fskStatus(SPACE_ID, heir);
      assertEq(json.approved, false, 'approved');
      assertEq(json.fsk_stufe, 18, 'fsk_stufe');
      assertEq(json.revoked, true, 'revoked');
    });

    await check('nachher: FSK-12-Konto sieht das Haus nicht mehr', async () => {
      const spaces = await listSpaces(tokens.viewer12);
      assertTrue(!spaces.some(s => s.space_id === SPACE_ID), 'Haus aus dem Ergebnis gefallen');
    });

    await check('nachher: neuer Gründer meldet FSK 12 → auf 18 angehoben', async () => {
      const { status, json } = await registerSpace(heir, 12);
      assertEq(status, 200, 'status');
      assertEq(json.fsk, 18, 'effektive FSK');
    });

    // ── 3) Lebenszeichen ist für beide tot, mit ehrlichem Grund ───────────────

    await check('nachher: neuer Gründer sendet Lebenszeichen → 410 approval_revoked', async () => {
      const { status, json } = await fskHeartbeat(heir);
      assertEq(status, 410, 'status');
      assertEq(json.error, 'approval_revoked', 'error');
    });

    await check('nachher: alter Gründer sendet Lebenszeichen → 410 approval_revoked', async () => {
      const { status, json } = await fskHeartbeat(founder);
      assertEq(status, 410, 'status');
      assertEq(json.error, 'approval_revoked', 'error');
    });

    // ── 4) Die Meldung an uns: Kennung statt Geräte-ID (1179) ─────────────────
    //
    // Aras 1136f: „Es reicht AL-H-ID und das im Hintergrund AL-ID vorerst."
    // Die Meldung bittet um eine Arbeit am HAUS (Eintrag aus der Hand-Liste
    // nehmen) — wer die beiden Menschen sind, sagen zwei Geräte-IDs ohnehin
    // nicht, und dass gewechselt wurde, steht im ersten Satz.

    const meldung = await warteAufIssue().catch(() => null);
    const meldungText = meldung ? `${meldung.title || ''}\n${meldung.body || ''}` : '';

    await check('Meldung: sie geht überhaupt raus', async () => {
      assertTrue(!!meldung, 'Issue beim gefälschten Forgejo angekommen');
      assertTrue(meldungText.includes('FSK-Freigabe erloschen'), 'Betreff der Meldung');
    });

    await check('Meldung: keine Geräte-ID des alten Gründers', async () => {
      assertTrue(!meldungText.includes(founder.deviceId), `${founder.deviceId} steht nirgends`);
    });

    await check('Meldung: keine Geräte-ID des neuen Gründers', async () => {
      assertTrue(!meldungText.includes(heir.deviceId), `${heir.deviceId} steht nirgends`);
    });

    await check('Meldung: AL-H-ID des Hauses steht als eigene Tabellenzeile drin', async () => {
      assertTrue(meldungText.includes(`| **AL-H-ID des Hauses** | \`${hausAlId}\` |`),
        `Zeile mit ${hausAlId} fehlt`);
    });

    await check('Meldung: Haus-ID bleibt sichtbar (die Hand-Liste nimmt sie)', async () => {
      assertTrue(meldungText.includes(`| **Haus-ID** | \`${SPACE_ID}\` |`), 'Haus-ID-Zeile');
      assertTrue(meldungText.includes(`'${SPACE_ID}'`), 'Eintrag-Zeile für MANUAL_FSK_APPROVALS');
    });

    // 1140: Die Freigabe ist eine MENGE. Die Hand-Liste bekam hier die blanke
    // `12` — das heißt „12 und alles darüber", also {12,16,18}, und genau so
    // muss es dastehen: wer den Eintrag später wieder setzt, schreibt von hier
    // ab.
    await check('Meldung: die widerrufene Stufen-Menge steht ganz drin', async () => {
      assertTrue(meldungText.includes('| **Freigegeben war** | FSK 12, 16, 18 |'),
        `Stufen-Zeile fehlt — gesendet wurde:\n${meldungText}`);
    });

    // Kein AL-ID-Marker: die Meldung läuft in der KZ zur Sichtung bei Aras ein,
    // sie gehört keinem Nutzer-Profil. Ein Marker wäre eine eigene Entscheidung.
    await check('Meldung: kein AL-ID-Marker im Footer (Routing unverändert)', async () => {
      assertTrue(!meldungText.includes('al-id:'), 'kein <!-- al-id:… -->');
    });

    // ── 5) Die Falle: Neustart darf die Freigabe nicht wiederbeleben ──────────

    for (const s of sockets.splice(0)) { try { s.close(); } catch {} }
    await stopServer();
    await startServer({ [SPACE_ID]: 12 });

    await check('Neustart mit unveränderter Hand-Liste: Widerruf hält', async () => {
      const { json } = await fskStatus(SPACE_ID, heir);
      assertEq(json.approved, false, 'approved');
      assertEq(json.fsk_stufe, 18, 'fsk_stufe');
      assertEq(json.revoked, true, 'revoked');
    });

    await bringOnline(heir, 'heir');
    await check('Neustart: Lebenszeichen bleibt tot → 410 approval_revoked', async () => {
      const { status, json } = await fskHeartbeat(heir);
      assertEq(status, 410, 'status');
      assertEq(json.error, 'approval_revoked', 'error');
    });

    // Erst das Herausnehmen aus der Hand-Liste räumt die Zeile weg — danach ist
    // das Haus ein ganz gewöhnliches, nicht freigegebenes Haus (und eine neue
    // Freigabe nach frischem Schutz-Antrag wäre wieder möglich).
    for (const s of sockets.splice(0)) { try { s.close(); } catch {} }
    await stopServer();
    await startServer({});

    await check('Eintrag aus der Hand-Liste: Zeile weg, kein Widerruf-Rest', async () => {
      const { json } = await fskStatus(SPACE_ID, heir);
      assertEq(json.approved, false, 'approved');
      assertEq(json.fsk_stufe, 18, 'fsk_stufe');
      assertEq(json.revoked, false, 'revoked');
      assertEq(json.letzter_heartbeat, null, 'letzter_heartbeat');
    });

    await bringOnline(heir, 'heir');
    await check('Eintrag aus der Hand-Liste: Lebenszeichen → 404 not_approved', async () => {
      const { status, json } = await fskHeartbeat(heir);
      assertEq(status, 404, 'status');
      assertEq(json.error, 'not_approved', 'error');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    await stopServer();
    try { forgejo.close(); } catch {}
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
