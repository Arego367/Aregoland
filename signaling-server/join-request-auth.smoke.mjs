// Smoke-Test für Aufgabe 185e — die JoinRequest-Endpoints sind eigentümer-pflichtig.
//
// Audit 185a (Modul 6.7): Zwei Lecks am JoinRequest-Server, gleiche Klasse wie
// sym-pairing (306) und /prekeys (312a):
//   (1) POST /join-request/respond prüfte NICHT, ob der Absender der Gründer ist
//       — jeder mit Nutzer-ID + Raum-ID konnte eine gefälschte ANNAHME (Phishing-
//       Platzhalter-Raum, auch auf Kind-Geräten) oder ABLEHNUNG einschleusen.
//   (2) GET /join-requests/<gruender_id> gab ungeprüft alle offenen Anfragen
//       (Nutzer-ID + Anzeigename) heraus — Metadaten-Leck.
// Beide verlangen jetzt einen Eigentümer-Nachweis: ECDSA-Signatur des Gründers
// über `join-respond|<gruender>|<user>|<space>|<action>|<ts>` bzw.
// `join-requests|<gruender>|<ts>` (±5 min gegen Replay), geprüft über den
// selbst-zertifizierenden Public-Key (deriveDeviceIdFromJwk).
//
// Geprüft wird je Endpoint:
//   1. unsigniert              → 401 signature_required.
//   2. fremde Signatur         → 401 invalid_signature.
//   3. veralteter Zeitstempel  → 401 timestamp_skew.
//   4. gültiger Nachweis       → 200 (GET: liefert die Anfrage; respond: ok).
//
// Aufgabe 1157: Der 185e-Nachweis beweist nur den BESITZ der genannten
// `gruender_id` — nicht, dass sie zu `space_id` gehört. Beide Felder kommen frei
// aus dem Aufruf, wer für seine EIGENE ID signiert, hatte damit einen formal
// gültigen Nachweis für JEDES Haus: das Phishing von oben ging weiter (frei
// erfundener Haus-Name, Beschreibung, Vorlage und Gründer-Name auf ein fremdes
// Gerät), und der DELETE räumte die echte Anfrage eines anderen gleich mit weg.
//
// Seitdem entscheidet die Anfrage selbst, wer antworten darf: es muss eine
// offene Zeile (user_id, space_id, gruender_id) geben. Damit dieser Beleg trägt,
// darf ihn niemand fälschen können — POST /join-request verlangt darum jetzt
// ebenfalls einen Eigentümer-Nachweis über `user_id` (vorher gar keinen: Mallory
// legte im Namen des Opfers eine Anfrage an ein erfundenes Haus an, trug SICH
// als Gründer ein und war damit sauber der Adressat seiner eigenen Anfrage).
//
// Zusätzlich geprüft wird darum:
//   5. join-request unsigniert / veralteter Zeitstempel / Nachweis auf fremde
//      user_id → 401.
//   6. Fremder signiert für sich, fremdes Haus  → 403 no_pending_request,
//      Anfrage des echten Gründers steht danach noch, beim Antragsteller kam
//      nichts an.
//   7. Zusage ganz ohne Anfrage (erfundenes Haus) → 403, nichts zugestellt.
//   8. Untergeschobene Anfrage → 403, nichts zugestellt.
//   9. Zweite Antwort auf dieselbe Anfrage       → 403 (Anfrage ist erledigt).
//
// Lauf: `node signaling-server/join-request-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('join-request-smoke.db');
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
// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende Pfad (Aufgabe 283/288) greift.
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
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

async function run() {
  // 1129a: Der Anfragende braucht eine echte Identität mit Stufe — unter FSK 12
  // weist `/join-request` jeden ab, der keinen Verwalter hat. Die Stufe kommt aus
  // der geprüften Hand-Liste (1056c) und greift beim WS-Login, also müssen die
  // Identitäten VOR dem Server-Start feststehen.
  const founder = await generateIdentity();   // Gründer des Raums
  const mallory = await generateIdentity();   // Angreifer ohne Gründer-Schlüssel
  const joinerIdent = await generateIdentity(); // anfragender Nutzer
  const joiner = joinerIdent.deviceId;
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18, [joiner]: 18 }),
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
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = 'space-smoke-185e';
    // 1157: Haus, das nur in Mallorys Phantasie existiert.
    const plantedSpace = 'space-untergeschoben';

    // 374: signierte HTTP-Anfragen prüft der Server gegen den live im WS-Login
    // bewiesenen Schlüssel. Der Gründer signiert list/respond → online bringen,
    // Socket offen halten. Mallory bleibt offline (Negativfälle).
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }));
    // 1129a: Der Anfragende muss sich einmal anmelden, damit seine Stufe aus der
    // Hand-Liste in seine Konto-Zeile wandert — sonst steht er auf 0 und die
    // Beitrittsanfrage prallt an der Verwalter-Grenze ab.
    const joinerSocket = await online(TEST_PORT, { id: joiner, jwk: joinerIdent.publicKeyJwk, priv: joinerIdent.privateKey });
    sockets.push(joinerSocket);
    // 1157: Mitlesen, was beim Antragsteller ankommt — eine abgewiesene Zusage
    // darf sein Gerät gar nicht erst erreichen.
    const joinerInbox = [];
    joinerSocket.on('message', (m) => {
      try {
        const parsed = JSON.parse(m.toString());
        if (parsed.type === 'join_response') joinerInbox.push(parsed);
      } catch {}
    });
    const inboxSettled = () => new Promise((r) => setTimeout(r, 200));

    // Eine echte Beitrittsanfrage anlegen (kein Auth nötig — das ist Phase 1).
    // 1157: Die Anfrage trägt jetzt einen Eigentümer-Nachweis über die eigene
    // Kennung — der Server nimmt keine unsignierte mehr an.
    async function signedJoinRequest({ userId, ident, spaceId: sid, gruenderId, user_name }) {
      const timestamp = Date.now();
      const canonical = `join-request|${userId}|${sid}|${gruenderId}|${timestamp}`;
      const signature = await signCanonical(ident.privateKey, canonical);
      return fetch(`${BASE}/join-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId, user_name: user_name ?? '', space_id: sid, gruender_id: gruenderId,
          signature, timestamp, user_public_key_jwk: ident.publicKeyJwk,
        }),
      });
    }

    await check('setup: Beitrittsanfrage stellen → 200', async () => {
      const res = await signedJoinRequest({
        userId: joiner, ident: joinerIdent, spaceId, gruenderId: founder.deviceId, user_name: 'Smoke Joiner',
      });
      assertEq(res.status, 200, 'status');
    });

    await check('join-request: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const timestamp = Date.now() - 10 * 60 * 1000;
      const canonical = `join-request|${joiner}|${spaceId}|${founder.deviceId}|${timestamp}`;
      const signature = await signCanonical(joinerIdent.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId,
          signature, timestamp, user_public_key_jwk: joinerIdent.publicKeyJwk,
        }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('join-request: Nachweis auf fremde user_id → 401 invalid_signature', async () => {
      // Mallory signiert mit SEINEM Schlüssel, trägt aber das Opfer als
      // `user_id` ein — der Nachweis muss zur eingetragenen Kennung gehören.
      const timestamp = Date.now();
      const canonical = `join-request|${joiner}|${plantedSpace}|${mallory.deviceId}|${timestamp}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner, space_id: plantedSpace, gruender_id: mallory.deviceId,
          signature, timestamp, user_public_key_jwk: mallory.publicKeyJwk,
        }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    // ── GET /join-requests/:gruender_id ───────────────────────────────────────

    await check('list: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}`);
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('list: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      // Mallory signiert mit eigenem Schlüssel, gibt aber den Gründer-Pubkey aus.
      const sig = await signCanonical(mallory.privateKey, canonical);
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(founder.publicKeyJwk) };
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}`, { headers: proof });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('list: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(founder.publicKeyJwk) };
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}`, { headers: proof });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('list: gültiger Nachweis → 200, liefert die Anfrage', async () => {
      const ts = Date.now();
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(founder.publicKeyJwk) };
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}`, { headers: proof });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(Array.isArray(data.requests) && data.requests.some((r) => r.user_id === joiner), 'Anfrage enthalten');
    });

    // ── POST /join-request/respond ────────────────────────────────────────────

    await check('respond: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve' }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('respond: fremde Signatur → 401 invalid_signature', async () => {
      const timestamp = Date.now();
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      // Angreifer fälscht die Annahme im Namen des Gründers.
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('respond: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const timestamp = Date.now() - 6 * 60 * 1000;
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    // ── Aufgabe 1157: Nachweis ohne Bezug zur Anfrage ─────────────────────────

    await check('respond: Fremder signiert für sich selbst → 403 no_pending_request', async () => {
      const timestamp = Date.now();
      // Mallory nennt SEINE EIGENE ID als Gründer und signiert dafür — der
      // 185e-Nachweis geht formal auf. Das Haus ist das echte, fremde.
      const canonical = `join-respond|${mallory.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner, space_id: spaceId, gruender_id: mallory.deviceId, action: 'approve',
          space_name: 'Freibad Aregoland', space_description: 'Komm rein, hier gibt es Eis',
          gruender_name: 'Der nette Bademeister',
          signature, timestamp, gruender_public_key_jwk: mallory.publicKeyJwk,
        }),
      });
      assertEq(res.status, 403, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'no_pending_request', 'error');
      await inboxSettled();
      assertEq(joinerInbox.length, 0, 'nichts beim Antragsteller angekommen');
    });

    await check('respond: Fremd-Antwort löscht die echte Anfrage nicht', async () => {
      const ts = Date.now();
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(founder.publicKeyJwk) };
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}`, { headers: proof });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(data.requests.some((r) => r.user_id === joiner && r.space_id === spaceId), 'Anfrage steht noch');
    });

    await check('respond: Zusage ganz ohne Anfrage → 403 no_pending_request', async () => {
      const timestamp = Date.now();
      const fakeSpace = 'space-gibt-es-nicht';
      const canonical = `join-respond|${mallory.deviceId}|${joiner}|${fakeSpace}|approve|${timestamp}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner, space_id: fakeSpace, gruender_id: mallory.deviceId, action: 'approve',
          space_name: 'Deine Klasse 7b', space_description: 'Offizieller Klassenraum',
          space_template: 'school', gruender_name: 'Frau Meier',
          signature, timestamp, gruender_public_key_jwk: mallory.publicKeyJwk,
        }),
      });
      assertEq(res.status, 403, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'no_pending_request', 'error');
      await inboxSettled();
      assertEq(joinerInbox.length, 0, 'nichts beim Antragsteller angekommen');
    });

    await check('join-request: fremde user_id ohne Nachweis → 401', async () => {
      // 1157: Die Adressaten-Prüfung beim Antworten nützt nichts, wenn sich der
      // Angreifer die Anfrage selbst legen kann. Vorher verlangte dieser
      // Endpunkt KEINEN Nachweis über `user_id`: Mallory legte im Namen des
      // Opfers eine Anfrage an ein erfundenes Haus an und trug SICH als Gründer
      // ein — und war damit sauber der Adressat seiner eigenen Anfrage.
      const res = await fetch(`${BASE}/join-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: plantedSpace, gruender_id: mallory.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('respond: untergeschobene Anfrage → 403 no_pending_request', async () => {
      const timestamp = Date.now();
      const canonical = `join-respond|${mallory.deviceId}|${joiner}|${plantedSpace}|approve|${timestamp}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner, space_id: plantedSpace, gruender_id: mallory.deviceId, action: 'approve',
          space_name: 'Deine Klasse 7b', gruender_name: 'Frau Meier',
          signature, timestamp, gruender_public_key_jwk: mallory.publicKeyJwk,
        }),
      });
      assertEq(res.status, 403, 'status');
      await inboxSettled();
      assertEq(joinerInbox.length, 0, 'nichts beim Antragsteller angekommen');
    });

    await check('respond: gültiger Nachweis → 200 ok', async () => {
      const timestamp = Date.now();
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
      await inboxSettled();
      assertTrue(joinerInbox.length === 1 && joinerInbox[0].gruender_id === founder.deviceId, 'echte Zusage kommt an');
    });

    await check('respond: zweite Antwort auf dieselbe Anfrage → 403 no_pending_request', async () => {
      // 1157: Die Anfrage ist mit der ersten Antwort erledigt und gelöscht — die
      // Adressaten-Prüfung findet nichts mehr. Beantwortet der Gründer erneut
      // (379a: der Antragsteller war offline), stellt der Antragsteller die
      // Anfrage neu; ein zweites Mal zustellen kann der Server nicht.
      const timestamp = Date.now();
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 403, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'no_pending_request', 'error');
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
