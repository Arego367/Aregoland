// Smoke-Test für Aufgabe 524c — FSK-Fälschungsschutz Haus.
//
// Aras-Hinweis in 521: Ein Haus darf seine Altersfreigabe (FSK) nicht einfach per
// Manipulation runtersetzen (z.B. um Kinder an strengere Inhalte zu lassen). Der
// Server hält die Haus-FSK als Schutz-Anker; eine Absenkung unter 18 ist nur mit
// legitimer Hand-Verifikation möglich (MANUAL_FSK_APPROVALS / AREGOLAND_FSK_APPROVALS,
// git-auditierbar) UND nur, solange ein frisches Lebenszeichen vorliegt.
//
// Hier abgesichert (der Boden greift bei POST /spaces UND GET /spaces):
//   1. Nicht-freigegebenes Haus, das fsk=6 meldet → hart auf 18 angehoben,
//      Kindern unsichtbar. (Der Kern-Angriff schlägt fehl.)
//   2. Hand-freigegebenes Haus (Boden 6) → fsk=6 bleibt 6, Kindern sichtbar.
//   3. Hand-freigegebenes Haus darf STRENGER gehen (fsk=18 trotz Boden 6).
//   4. GET /fsk/status spiegelt denselben Boden (approved/fsk_stufe).
//
// 1057c: Die Sicht auf das Verzeichnis hängt nicht mehr am Query-Parameter
// `max_fsk`, sondern an der Stufe des ANFRAGENDEN KONTOS (Session-Token). Darum
// haben die Gründer hier jetzt FSK 18 (unter 16 darf niemand mehr veröffentlichen)
// und die Sicht-Prüfungen laufen über zwei echte Konten: ein Kind (FSK 6) und
// einen Erwachsenen (FSK 18). Das prüft denselben Boden wie vorher, nur an der
// Stelle, an der er jetzt wirklich sitzt.
//
// Lauf: `node signaling-server/fsk-space-floor.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-fsk-space-floor-smoke.db';
const TEST_PORT = '30902';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

const APPROVED_SPACE = 'space-floor-approved-524c';
const UNAPPROVED_SPACE = 'space-floor-unapproved-524c';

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

const JSON_H = { 'Content-Type': 'application/json' };

async function registerSpace(founder, spaceId, fsk, name = 'Floor Raum') {
  const ts = Date.now();
  const canonical = `register-space|${spaceId}|${founder.deviceId}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name, beschreibung: 'Test', sprache: 'de',
      tags: ['test'], mitgliederzahl: 1, gruender_id: founder.deviceId,
      fsk, timestamp: ts, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

// 1057c: Die Obergrenze kommt aus dem Konto des Anfragenden (Session-Token), nicht
// aus `max_fsk`. `token` ist der Ausweis, `maxFsk` nur noch der optionale
// Filter-Wunsch der Oberfläche (kann verschärfen, nie lockern).
async function listSpaces(token, maxFsk) {
  const url = maxFsk === undefined ? `${BASE}/spaces` : `${BASE}/spaces?max_fsk=${maxFsk}`;
  const res = await fetch(url, { headers: token ? { 'x-session-token': token } : {} });
  return (await res.json()).spaces ?? [];
}

// 1057c: Identitäten entstehen VOR dem Server-Start — ihre IDs sind Fingerabdrücke
// frisch erzeugter Schlüssel und müssen in die Hand-Freischalt-Liste, die der
// Server beim Start einliest (wie in fsk-multidevice.smoke.mjs).
const approvedFounder = await generateIdentity();
const unapprovedFounder = await generateIdentity();
const childViewer = await generateIdentity();
const adultViewer = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // Hand-Freigabe (legitime Verifikation): genau dieses Haus darf auf FSK 6.
      AREGOLAND_FSK_APPROVALS: JSON.stringify({ [APPROVED_SPACE]: 6 }),
      // 1057c: Gründer brauchen mindestens 16 zum Veröffentlichen; die beiden
      // Betrachter stehen für die zwei Sichten aufs Verzeichnis.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [approvedFounder.deviceId]: 18,
        [unapprovedFounder.deviceId]: 18,
        [childViewer.deviceId]: 6,
        [adultViewer.deviceId]: 18,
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

    // 374: signierte Schreib-Anfragen prüft der Server gegen den live im WS-Login
    // bewiesenen Schlüssel → Gründer online bringen, Socket offen halten.
    // 1057c: dabei gleich den Session-Token aus `auth_ok` abgreifen — er ist der
    // Ausweis für GET /spaces.
    const tokens = {};
    async function bringOnline(who, label) {
      sockets.push(await online(
        TEST_PORT,
        { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey },
        { onAuthOk: (msg) => { tokens[label] = msg.session_token; } },
      ));
    }
    await bringOnline(approvedFounder, 'approvedFounder');
    await bringOnline(unapprovedFounder, 'unapprovedFounder');
    await bringOnline(childViewer, 'child');
    await bringOnline(adultViewer, 'adult');
    assertTrue(!!tokens.child && !!tokens.adult, 'Session-Tokens ausgestellt');

    // ── 1) Kern-Angriff: nicht-freigegebenes Haus meldet fsk=6 ────────────────
    await check('Angriff: nicht-freigegebenes Haus mit fsk=6 wird auf 18 angehoben', async () => {
      const { status, json } = await registerSpace(unapprovedFounder, UNAPPROVED_SPACE, 6, 'Erwachsenen-Haus tarnt sich');
      assertEq(status, 200, 'status');
      assertEq(json.fsk, 18, 'effektive FSK = Schutz-Boden 18');
    });

    await check('Angriff: getarntes Haus ist einem FSK-6-Konto NICHT sichtbar', async () => {
      const spaces = await listSpaces(tokens.child);
      assertTrue(!spaces.some((s) => s.space_id === UNAPPROVED_SPACE), 'getarntes Haus ausgeblendet');
    });

    // 1057c: Der Kern des Umbaus — das Kind kann sich die Grenze nicht selbst
    // hochsetzen. Vorher hätte ein `max_fsk=18` (oder gar kein Parameter) das
    // ganze Verzeichnis geöffnet; jetzt entscheidet allein das Konto.
    await check('1057c: FSK-6-Konto sieht auch mit max_fsk=18 kein 18er-Haus', async () => {
      const spaces = await listSpaces(tokens.child, 18);
      assertTrue(!spaces.some((s) => s.space_id === UNAPPROVED_SPACE), 'Wunsch lockert nicht');
    });

    await check('1057c: ohne Ausweis gilt FSK 0 — kein 18er-Haus', async () => {
      const spaces = await listSpaces(null);
      assertTrue(!spaces.some((s) => s.space_id === UNAPPROVED_SPACE), 'ohne Token nichts über 0');
    });

    await check('Angriff: Verzeichnis liefert für das getarnte Haus FSK 18', async () => {
      const spaces = await listSpaces(tokens.adult);
      const entry = spaces.find((s) => s.space_id === UNAPPROVED_SPACE);
      assertTrue(!!entry, 'Haus für einen Erwachsenen sichtbar');
      assertEq(entry.fsk, 18, 'gespeicherte/gelieferte FSK = 18');
    });

    // ── 2) Legitime Verifikation: hand-freigegebenes Haus darf auf FSK 6 ──────
    await check('Freigabe: hand-freigegebenes Haus mit fsk=6 bleibt 6', async () => {
      const { status, json } = await registerSpace(approvedFounder, APPROVED_SPACE, 6, 'Echter Kinder-Raum');
      assertEq(status, 200, 'status');
      assertEq(json.fsk, 6, 'effektive FSK = 6 (Boden erlaubt es)');
    });

    await check('Freigabe: hand-freigegebenes fsk=6-Haus ist einem FSK-6-Konto sichtbar', async () => {
      const spaces = await listSpaces(tokens.child);
      const entry = spaces.find((s) => s.space_id === APPROVED_SPACE);
      assertTrue(!!entry, 'freigegebenes Haus sichtbar');
      assertEq(entry.fsk, 6, 'Verzeichnis liefert FSK 6');
    });

    // ── 3) Strenger als der Boden ist immer erlaubt ───────────────────────────
    await check('Freigabe: freigegebenes Haus darf strenger gehen (fsk=18 bleibt 18)', async () => {
      const { status, json } = await registerSpace(approvedFounder, APPROVED_SPACE, 18, 'Echter Kinder-Raum');
      assertEq(status, 200, 'status');
      assertEq(json.fsk, 18, 'Gründer darf über den Boden hinaus strenger sein');
      // Danach wieder auf 6 zurück für die /fsk/status-Prüfung.
      await registerSpace(approvedFounder, APPROVED_SPACE, 6, 'Echter Kinder-Raum');
    });

    // ── 4) GET /fsk/status spiegelt denselben Boden ───────────────────────────
    await check('status: freigegebenes Haus → approved=true, fsk_stufe=6', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(APPROVED_SPACE)}`);
      const json = await res.json();
      assertEq(json.approved, true, 'approved');
      assertEq(json.fsk_stufe, 6, 'fsk_stufe');
    });

    await check('status: nicht-freigegebenes Haus → approved=false, fsk_stufe=18', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(UNAPPROVED_SPACE)}`);
      const json = await res.json();
      assertEq(json.approved, false, 'approved');
      assertEq(json.fsk_stufe, 18, 'fsk_stufe');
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
