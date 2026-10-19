// Smoke-Test für Aufgabe 193b — die gründer-seitigen Public-Space-Endpoints sind
// eigentümer-pflichtig und das Listing leakt kein Geheimnis mehr.
//
// Audit 6.15 (Modul Öffentliche Raum-Suche), drei Befunde am Signaling-Server:
//   (1) POST /spaces hatte KEINE Auth — anonymes Anlegen, frei wählbare
//       gruender_id (Spoofing) und Überschreiben fremder Einträge per UPSERT.
//   (2) DELETE /spaces/:id prüfte nur Gleichheit der gruender_id, die im Listing
//       im Klartext steht → jeder konnte jeden öffentlichen Raum löschen.
//   (3) GET /spaces machte SELECT * + {...row} und serialisierte so das geheime
//       caldav_token (einzige Absicherung des privaten Raum-Kalenders).
// Fix: POST/DELETE /spaces und POST/DELETE caldav-token verlangen jetzt einen
// Eigentümer-Nachweis (ECDSA-Signatur des Gründers, ±5 min, verifyIdentityOwnership);
// GET /spaces gibt nur noch die nötigen Spalten aus (kein caldav_token).
//
// Lauf: `node signaling-server/public-space-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('public-space-smoke.db');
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

// Deckblatt 1182: den Zustand des CalDAV-Feeds LESEN. Nachweis in den
// x-aregoland-*-Headern (2955cq; die Query-Form ist seit 2955br keine mehr),
// gruender_id bleibt in der Query — und mit eigenem Verb-Teil
// `caldav-status`, damit sie nicht als Enable/Disable durchgeht.
function proofHeaders(sig, ts, jwk) {
  return { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(jwk) };
}
// 2944c #14: Der Server nimmt je Haus nur einen jüngeren Feed-Zeitstempel als
// den zuletzt angenommenen — zwei Aufträge in derselben Millisekunde dürfen
// also nicht denselben tragen (die App zählt genauso hoch, spaces-api.ts).
const lastCaldavTs = new Map();
function nextCaldavTs(spaceId) {
  const ts = Math.max(Date.now(), (lastCaldavTs.get(spaceId) ?? 0) + 1);
  lastCaldavTs.set(spaceId, ts);
  return ts;
}

async function caldavStatus(spaceId, ident, base = BASE) {
  const ts = nextCaldavTs(spaceId);
  const canonical = `caldav-status|${spaceId}|${ident.deviceId}|${ts}`;
  const sig = await signCanonical(ident.privateKey, canonical);
  const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/caldav-token?gruender_id=${encodeURIComponent(ident.deviceId)}`,
    { headers: proofHeaders(sig, ts, ident.publicKeyJwk) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function registerBody(founder, spaceId, ts, name = 'Smoke Raum', fsk = 18) {
  return {
    space_id: spaceId, name, beschreibung: 'Test', sprache: 'de',
    tags: ['test'], mitgliederzahl: 1, gruender_id: founder.deviceId,
    fsk,
    timestamp: ts,
    gruender_public_key_jwk: founder.publicKeyJwk,
  };
}

// 1057c: Gründer-Identitäten VOR dem Server-Start — ihre IDs müssen in die
// Hand-Freischalt-Liste, die der Server beim Hochfahren einliest.
const founder = await generateIdentity();
const kidFounder = await generateIdentity();
const bogusFounder = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // 1057c: Ein öffentliches Haus veröffentlicht nur, wer FSK 16 hat.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.deviceId]: 18, [kidFounder.deviceId]: 18, [bogusFounder.deviceId]: 18,
      }),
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

    const mallory = await generateIdentity();
    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-193b');
    const JSON_H = { 'Content-Type': 'application/json' };

    // 374: signierte HTTP-Anfragen prüft der Server gegen den live im WS-Login
    // bewiesenen Schlüssel (kein Schlüssel-Vorrat mehr). Der Gründer signiert die
    // meisten Schreib-Endpoints → online bringen, Socket offen halten.
    // 1057c: Die hand-geprüfte Stufe schreibt der Server beim WS-Login in die
    // Konto-Zeile (applyManualAccountFsk) — wer sich nie anmeldet, bleibt auf 0.
    // Darum melden sich alle drei Gründer an; nebenbei fällt der Session-Token
    // ab, der Ausweis für GET /spaces.
    let listToken = null;
    sockets.push(await online(
      TEST_PORT,
      { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey },
      { onAuthOk: (msg) => { listToken = msg.session_token; } },
    ));
    sockets.push(await online(TEST_PORT, { id: kidFounder.deviceId, jwk: kidFounder.publicKeyJwk, priv: kidFounder.privateKey }));
    sockets.push(await online(TEST_PORT, { id: bogusFounder.deviceId, jwk: bogusFounder.publicKeyJwk, priv: bogusFounder.privateKey }));
    assertTrue(!!listToken, 'Session-Token aus auth_ok');

    // ── POST /spaces (Befund 1) ───────────────────────────────────────────────

    await check('register: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify(registerBody(founder, spaceId, Date.now())),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('register: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `register-space|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(founder, spaceId, ts), signature }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('register: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `register-space|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(founder, spaceId, ts), signature }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    let assignedAlId = null;
    await check('register: gültiger Nachweis → 200 ok + AL-H-ID (Aufgabe 359)', async () => {
      const ts = Date.now();
      const canonical = `register-space|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(founder, spaceId, ts), signature }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
      // Aufgabe 359 (Schritt P): Haus bekommt eine eigene AL-H-ID (Crockford-Base32,
      // ohne I/L/O/U).
      assertTrue(typeof data.al_id === 'string' && /^AL-H-[0-9A-HJKMNP-TV-Z]+$/.test(data.al_id), `al_id-Format: ${data.al_id}`);
      // Aufgabe 1099e (Aras 1099b: „AL-H-ID behandeln wir genauso wie AL-ID […]
      // Genau ab 10000 beginnt die zählung."): Der Vorrat-Schnitt aus 1000 gilt für
      // Häuser genauso. Erstes Haus dieser frischen DB → nicht mehr seq 1, sondern
      // die erste fünfstellige Nummer: "AL-H-10000". AL-H-1 … AL-H-ZZZZ bleiben
      // Vorrat für die Vergabe von Hand.
      assertEq(data.al_id, 'AL-H-10000', 'Häuser-Zähler beginnt bei der ersten fünfstelligen');
      assignedAlId = data.al_id;
    });

    await check('register: erneuter Heartbeat → SELBE AL-H-ID (first-wins)', async () => {
      const ts = Date.now();
      const canonical = `register-space|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(founder, spaceId, ts), signature }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).al_id, assignedAlId, 'AL-H-ID unveränderlich');
    });

    await check('register: fremder Gründer überschreibt Eintrag → 403', async () => {
      // Mallory signiert korrekt für SEINE eigene ID, will aber denselben space_id
      // (öffentlich bekannt) überschreiben. Server lehnt mit 403 ab.
      const ts = Date.now();
      const canonical = `register-space|${spaceId}|${mallory.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(mallory, spaceId, ts, 'Gekapert'), signature }),
      });
      assertEq(res.status, 403, 'status');
    });

    // ── GET /spaces (Befund 3) ────────────────────────────────────────────────

    await check('list: Eintrag sichtbar, KEIN caldav_token im Listing', async () => {
      const res = await fetch(`${BASE}/spaces`, { headers: { 'x-session-token': listToken } });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      const entry = (data.spaces ?? []).find((s) => s.space_id === spaceId);
      assertTrue(!!entry, 'Eintrag enthalten');
      assertTrue(!('caldav_token' in entry), 'caldav_token darf NICHT im Listing stehen');
      assertEq(entry.gruender_id, founder.deviceId, 'gruender_id bleibt fürs Join enthalten');
      // Aufgabe 359: AL-H-ID kommt im Listing mit (LEFT JOIN al_id_registry).
      assertEq(entry.al_id, assignedAlId, 'AL-H-ID im Listing');
      // Aufgabe 193d: FSK im Listing (registerBody-Default 18).
      assertEq(entry.fsk, 18, 'FSK im Listing');
    });

    // ── FSK-Alters-Schranke + Fälschungsschutz (Aufgabe 193d / 524c) ──────────
    //
    // 524c: Ein nicht hand-freigegebenes Haus kann seine FSK NICHT selbst unter 18
    // senken. Schickt der Gründer `fsk: 6` im Body (auch per direktem API-Aufruf am
    // UI vorbei), hebt der Server hart auf den Schutz-Boden 18 an — eine Senkung
    // ohne legitime Verifikation ist unmöglich. Die Freigabe-pflichtige Variante
    // (fsk < 18 bei hand-freigegebenem Haus) prüft fsk-space-floor.smoke.mjs.


    const kidSpaceId = gebundeneHausKennung(kidFounder.deviceId, 'smoke-193d-fsk6');

    await check('register: nicht-freigegebenes Haus mit fsk=6 → 200, aber auf 18 angehoben', async () => {
      const ts = Date.now();
      const canonical = `register-space|${kidSpaceId}|${kidFounder.deviceId}|${ts}`;
      const signature = await signCanonical(kidFounder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(kidFounder, kidSpaceId, ts, 'Kinder Raum', 6), signature }),
      });
      assertEq(res.status, 200, 'status');
      // 524c: Server meldet die effektiv gespeicherte (geklemmte) FSK zurück.
      assertEq((await res.json()).fsk, 18, 'gemeldete fsk=6 wird auf Schutz-Boden 18 angehoben');
    });

    await check('register: ungültige fsk=7 → restriktiv auf 18 gespeichert', async () => {
      // 1525 Schritt C: gebundene Kennung — es geht hier um die FSK-Rueckfallregel,
      // nicht um die Kennungsform; ohne Bindung entstuende der Eintrag gar nicht.
      const bogusId = gebundeneHausKennung(bogusFounder.deviceId, 'smoke-193d-bogus');
      const ts = Date.now();
      const canonical = `register-space|${bogusId}|${bogusFounder.deviceId}|${ts}`;
      const signature = await signCanonical(bogusFounder.privateKey, canonical);
      await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(bogusFounder, bogusId, ts, 'Bogus FSK', 7), signature }),
      });
      const res = await fetch(`${BASE}/spaces`, { headers: { 'x-session-token': listToken } });
      const entry = ((await res.json()).spaces ?? []).find((s) => s.space_id === bogusId);
      assertTrue(!!entry, 'Eintrag vorhanden');
      assertEq(entry.fsk, 18, 'unbekannte FSK fällt auf 18 zurück');
    });

    await check('list: nicht-freigegebenes fsk=6-Haus erscheint Kindern NICHT (524c)', async () => {
      // Der Kern-Angriff: ein Erwachsenen-Haus deklariert sich als fsk=6, damit
      // Kinder es per max_fsk=6 finden. Der Schutz-Boden blendet es aus.
      const res = await fetch(`${BASE}/spaces?max_fsk=6`, { headers: { 'x-session-token': listToken } });
      const spaces = (await res.json()).spaces ?? [];
      assertTrue(!spaces.some((s) => s.space_id === kidSpaceId), 'selbst-deklariertes fsk=6-Haus unsichtbar');
      assertTrue(!spaces.some((s) => s.fsk > 6), 'kein Raum über FSK 6 im Ergebnis');
      assertTrue(!spaces.some((s) => s.space_id === spaceId), 'FSK-18-Raum ausgeblendet');
    });

    await check('list: ohne Filter steht das geklemmte Haus mit fsk=18 im Verzeichnis', async () => {
      const res = await fetch(`${BASE}/spaces`, { headers: { 'x-session-token': listToken } });
      const entry = ((await res.json()).spaces ?? []).find((s) => s.space_id === kidSpaceId);
      assertTrue(!!entry, 'Haus sichtbar');
      assertEq(entry.fsk, 18, 'Verzeichnis liefert die geklemmte FSK 18');
    });

    // ── POST /spaces/:id/caldav-token (Befund 3) ──────────────────────────────

    await check('caldav-enable: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    let issuedToken = null;
    await check('caldav-enable: alte Signatur ohne Aktions-Teil → 401 invalid_signature', async () => {
      const ts = nextCaldavTs(spaceId);
      const signature = await signCanonical(founder.privateKey, `caldav-enable|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    let enableReplay = null;
    await check('caldav-enable: gültiger Nachweis → 200, gibt Token', async () => {
      const ts = nextCaldavTs(spaceId);
      const canonical = `caldav-enable|${spaceId}|${founder.deviceId}|${ts}|keep`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(typeof data.caldav_token === 'string' && data.caldav_token.length >= 16, 'Token vergeben');
      issuedToken = data.caldav_token;
      enableReplay = { signature, timestamp: ts };
    });

    // 2944c #14: abgefangener Auftrag — weder als Token-Tausch umbaubar noch
    // ein zweites Mal abspielbar.
    await check('caldav-enable: abgefangenes „keep" mit regenerate=true → 401, Token bleibt', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, regenerate: true, ...enableReplay, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('caldav-enable: derselbe Auftrag noch einmal → 409 stale_timestamp', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, ...enableReplay, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 409, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'stale_timestamp', 'error');
    });

    // 2944c #22: falscher Token sieht aus wie „kein Feed", und nichts darf in
    // einem geteilten Cache landen.
    await check('calendar.ics: falscher Token → 404 wie „aus", Cache-Control private', async () => {
      const wrong = 'ab'.repeat(32);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar.ics?token=${wrong}`);
      assertEq(res.status, 404, 'status');
      assertEq(res.headers.get('cache-control'), 'private, no-store', 'cache-control');
      const ok = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar.ics?token=${issuedToken}`);
      assertEq(ok.status, 200, 'richtiger Token');
      assertEq(ok.headers.get('cache-control'), 'private, no-store', 'cache-control 200');
    });

    await check('list: aktiver Feed leakt Token weiterhin NICHT', async () => {
      const res = await fetch(`${BASE}/spaces`, { headers: { 'x-session-token': listToken } });
      const data = await res.json();
      const entry = (data.spaces ?? []).find((s) => s.space_id === spaceId);
      assertTrue(!!entry, 'Eintrag enthalten');
      assertTrue(!('caldav_token' in entry), 'caldav_token bleibt verborgen, auch bei aktivem Feed');
    });

    await check('caldav-disable: fremde Signatur → 401 invalid_signature', async () => {
      const ts = nextCaldavTs(spaceId);
      const canonical = `caldav-disable|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'DELETE', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    // ── GET /spaces/:id/caldav-token (Deckblatt 1182) ─────────────────────────
    // Der Zustand des Feeds war nur im Sitzungs-Speicher des Browsers bekannt:
    // in jedem neuen Tab und auf jedem anderen Gerät stand er auf „aus", obwohl
    // er lief. Nachfragen ging nicht — die einzige Adresse war der POST oben,
    // und der LEGT bei fehlendem Token eins an. Der Lese-Endpoint schließt das:
    // gleicher Eigentümer-Nachweis, eigener Verb-Teil, und er schreibt nie.

    await check('caldav-status: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token?gruender_id=${encodeURIComponent(founder.deviceId)}`);
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('caldav-status: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `caldav-status|${spaceId}|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token?gruender_id=${encodeURIComponent(founder.deviceId)}`,
        { headers: proofHeaders(sig, ts, founder.publicKeyJwk) });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('caldav-status: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `caldav-status|${spaceId}|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token?gruender_id=${encodeURIComponent(founder.deviceId)}`,
        { headers: proofHeaders(sig, ts, founder.publicKeyJwk) });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    await check('caldav-status: fremder Gründer → 403, kein Token', async () => {
      // Mallory signiert einwandfrei — aber für SEINE ID. Der Token des fremden
      // Hauses ist die Adresse selbst; er darf hier unter keinen Umständen raus.
      const ts = Date.now();
      const canonical = `caldav-status|${spaceId}|${mallory.deviceId}|${ts}`;
      const sig = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token?gruender_id=${encodeURIComponent(mallory.deviceId)}`,
        { headers: proofHeaders(sig, ts, mallory.publicKeyJwk) });
      assertEq(res.status, 403, 'status');
      assertTrue(!('caldav_token' in (await res.json().catch(() => ({})))), 'kein Token in der Absage');
    });

    await check('caldav-status: laufender Feed wird als laufend gemeldet — mit Adresse', async () => {
      const st = await caldavStatus(spaceId, founder);
      assertEq(st.status, 200, 'status');
      assertEq(st.body.active, true, 'active');
      assertEq(st.body.caldav_token, issuedToken, 'derselbe Token wie beim Anschalten');
      assertEq(st.body.public, true, 'öffentlich');
    });

    await check('caldav-status: Status-URL ein zweites Mal (z. B. aus einem Log) → 409, kein Token', async () => {
      const ts = nextCaldavTs(spaceId);
      const sig = await signCanonical(founder.privateKey, `caldav-status|${spaceId}|${founder.deviceId}|${ts}`);
      const url = `${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token?gruender_id=${encodeURIComponent(founder.deviceId)}`;
      const headers = proofHeaders(sig, ts, founder.publicKeyJwk);
      assertEq((await fetch(url, { headers })).status, 200, 'erster Abruf');
      const again = await fetch(url, { headers });
      assertEq(again.status, 409, 'zweiter Abruf');
      assertTrue(!('caldav_token' in (await again.json().catch(() => ({})))), 'kein Token in der Absage');
    });

    await check('caldav-status: Status-Signatur taugt NICHT zum Anschalten', async () => {
      // Eigener Verb-Teil in der kanonischen Zeichenkette: eine abgefangene
      // Status-Signatur darf am POST nicht als Enable durchgehen.
      const ts = nextCaldavTs(spaceId);
      const canonical = `caldav-status|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    // Der Kern von 1182: NACHSEHEN darf nichts anschalten.
    const freshSpaceId = gebundeneHausKennung(founder.deviceId, 'smoke-1182');
    await check('caldav-status: Vorbereitung — zweites Haus ohne Feed', async () => {
      const ts = Date.now();
      const canonical = `register-space|${freshSpaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ ...registerBody(founder, freshSpaceId, ts, 'Haus ohne Feed'), signature }),
      });
      assertEq(res.status, 200, 'status');
    });

    await check('caldav-status: Nachsehen erzeugt keinen Feed (zweimal gelesen, bleibt aus)', async () => {
      const erst = await caldavStatus(freshSpaceId, founder);
      assertEq(erst.status, 200, 'status erster Abruf');
      assertEq(erst.body.active, false, 'erster Abruf: aus');
      assertEq(erst.body.caldav_token, null, 'erster Abruf: kein Token');
      // Hätte der erste Abruf einen Token angelegt, stünde er jetzt hier —
      // genau die Falle, die der Kommentar an der Oberfläche benennt.
      const zweit = await caldavStatus(freshSpaceId, founder);
      assertEq(zweit.body.active, false, 'zweiter Abruf: immer noch aus');
      assertEq(zweit.body.caldav_token, null, 'zweiter Abruf: immer noch kein Token');
    });

    await check('caldav-status: an → gemeldet, aus → gemeldet (voller Rundlauf)', async () => {
      const anTs = nextCaldavTs(freshSpaceId);
      const anSig = await signCanonical(founder.privateKey, `caldav-enable|${freshSpaceId}|${founder.deviceId}|${anTs}|keep`);
      const an = await fetch(`${BASE}/spaces/${encodeURIComponent(freshSpaceId)}/caldav-token`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature: anSig, timestamp: anTs, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(an.status, 200, 'anschalten');
      const neuerToken = (await an.json()).caldav_token;

      // Das ist der Fall aus dem Deckblatt: ein anderer Tab / ein anderes Gerät
      // hat nichts im Sitzungs-Speicher und muss den Zustand trotzdem sehen.
      const nachAn = await caldavStatus(freshSpaceId, founder);
      assertEq(nachAn.body.active, true, 'läuft');
      assertEq(nachAn.body.caldav_token, neuerToken, 'dieselbe Adresse wie beim Anschalten');

      const ausTs = nextCaldavTs(freshSpaceId);
      const ausSig = await signCanonical(founder.privateKey, `caldav-disable|${freshSpaceId}|${founder.deviceId}|${ausTs}`);
      const aus = await fetch(`${BASE}/spaces/${encodeURIComponent(freshSpaceId)}/caldav-token`, {
        method: 'DELETE', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature: ausSig, timestamp: ausTs, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(aus.status, 200, 'abschalten');

      const nachAus = await caldavStatus(freshSpaceId, founder);
      assertEq(nachAus.body.active, false, 'aus');
      assertEq(nachAus.body.caldav_token, null, 'keine Adresse mehr');
    });

    // ── DELETE /spaces/:id (Befund 2) ─────────────────────────────────────────

    await check('delete: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}`, {
        method: 'DELETE', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('delete: fremde Signatur (gruender_id aus Listing) → 401', async () => {
      // Der klassische Befund-2-Angriff: Mallory liest die gruender_id aus dem
      // Listing und spielt sie zurück — ohne gültige Gründer-Signatur scheitert er.
      const ts = Date.now();
      const canonical = `delete-space|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}`, {
        method: 'DELETE', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('delete: gültiger Nachweis → 200 ok', async () => {
      const ts = Date.now();
      const canonical = `delete-space|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}`, {
        method: 'DELETE', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('delete: Eintrag ist danach aus dem Listing verschwunden', async () => {
      const res = await fetch(`${BASE}/spaces`, { headers: { 'x-session-token': listToken } });
      const data = await res.json();
      assertTrue(!(data.spaces ?? []).some((s) => s.space_id === spaceId), 'Eintrag entfernt');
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
