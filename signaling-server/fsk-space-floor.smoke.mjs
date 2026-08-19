// Smoke-Test für Aufgabe 524c — FSK-Fälschungsschutz Haus.
//
// Aras-Hinweis in 521: Ein Haus darf seine Altersfreigabe (FSK) nicht einfach per
// Manipulation runtersetzen (z.B. um Kinder an strengere Inhalte zu lassen). Der
// Server hält die Haus-FSK als Schutz-Anker; eine Absenkung unter 18 ist nur mit
// legitimer Hand-Verifikation möglich (MANUAL_FSK_APPROVALS / AREGOLAND_FSK_APPROVALS,
// git-auditierbar) UND nur, solange ein frisches Lebenszeichen vorliegt.
//
// Hier abgesichert (die Freigabe greift bei POST /spaces UND GET /spaces):
//   1. Nicht-freigegebenes Haus, das fsk=6 meldet → hart auf 18 angehoben,
//      Kindern unsichtbar. (Der Kern-Angriff schlägt fehl.)
//   2. Hand-freigegebenes Haus (Freigabe ab 6) → fsk=6 bleibt 6, Kindern sichtbar.
//   3. Hand-freigegebenes Haus darf STRENGER gehen (`fsk_levels: [18]`).
//   4. GET /fsk/status spiegelt dieselbe Freigabe (approved/fsk_stufe/fsk_stufen).
//
// 1140: Die Haus-Stufe ist eine MENGE, und die Freigabe SETZT sie, statt nur ein
// Absenken zu erlauben. Der alte `Math.max(gemeldete FSK, Boden)` konnte nie
// greifen — jeder Client meldete seinen fest eingebauten Vorgabewert 18 dagegen,
// also blieb ein freigegebenes Haus auf 18 stehen. Dazu geprüft:
//   5. Ein Alt-Client (nur `fsk`, kein `fsk_levels`) knipst die Freigabe NICHT aus.
//   6. Ein Wunsch kann nur eine Teilmenge sein — nie etwas hinzufügen.
//   7. Der Gründer-Anker (`POST /spaces/:id/subscription`) trägt die Menge zurück
//      ans Haus; das ist der einzige Weg zu einem Haus ohne Verzeichnis-Eintrag.
//   8. Eine Menge MIT LÜCKE ({0,6,12}) wirkt wirklich als Menge: für FSK 6
//      sichtbar, für FSK 18 nicht.
//
// 1156: Was ein Gründer BEANTRAGEN darf, ist nach oben gedeckelt — „maximale FSK
// nur nach Gründer" (Aras). Die Obergrenze kommt aus der Gründungs-Stufe des
// HAUSES (`space_founder_fsk`, server-verbürgt geschrieben), nie aus einer
// Kennung im Antrag. Dazu geprüft:
//   9. Der Anker sagt dem Gründer seine Obergrenze (`fsk_requestable`) — und nur
//      ihm: `GET /fsk/status/:id` steht ohne Nachweis offen und trägt sie nicht.
//  10. Ein Zwölfer-Haus bekommt {0,6,12}, ein Haus ohne Gründungs-Stufe alle fünf.
//  11. Eine Hand-Freigabe ÜBER der Gründungs-Stufe kommt dazu — sonst böte die
//      Oberfläche weniger an, als das Haus heute trägt.
//  12. Der Antrags-Endpunkt rechnet dieselbe Grenze nach: über der Obergrenze →
//      400 invalid_target, darunter → durch bis zum Token-Check.
//
// 1206: Diese Grenze war zugleich eine Alters-Auskunft — der Antrags-Endpunkt
// hatte keinen Gründer-Nachweis, also konnte jeder, der eine Haus-ID kannte,
// Zielwerte anklopfen und aus der Absage lesen, dass der Gründer jünger ist als
// diese Stufe (**R4**). Dazu geprüft:
//  13. Zwei Häuser mit derselben Hand-Freigabe {0,6,12} — eines unter einem
//      18er-Gründer, eines unter einem Zwölfer. Von außen (`GET /fsk/status`)
//      sind sie ununterscheidbar, für ihre echten Gründer unterscheiden sich
//      die Antworten weiterhin (16 geht / 16 geht nicht).
//  14. Ein Fremder mit eigenem, echtem Schlüssel bekommt an BEIDEN Häusern für
//      jeden Zielwert dieselbe Antwort (403 not_space_founder) — der Nachweis
//      steht vor der Obergrenze, sonst stünde die Auskunft unverändert da.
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
// 1140: Freigabe als MENGE MIT LÜCKE — ein Kinder-Haus, das ein Erwachsener nicht findet.
const GAP_SPACE = 'space-floor-gap-1140';
// 1156: Häuser eines ZWÖLFJÄHRIGEN Gründers. Ihre Gründungs-Stufe entsteht beim
// allerersten Anker-Aufruf ({12}) und deckelt, was beantragbar ist. Das zweite
// trägt zusätzlich eine Hand-Freigabe ÜBER dieser Grenze — der Fall, in dem die
// Vereinigung mit dem, was das Haus schon hat, den Unterschied macht.
const YOUNG_SPACE = 'space-floor-young-1156';
const YOUNG_APPROVED_SPACE = 'space-floor-young-approved-1156';
// 1206: Der eine Fall, in dem die Obergrenze wirklich etwas verrät — eine
// Hand-Freigabe MIT LÜCKE über einem minderjährigen Gründer. Nach außen sieht
// dieses Haus aus wie GAP_SPACE ({0,6,12}, Gründer 18); nur die Antwort des
// Antrags-Endpunkts kannte den Unterschied.
const GAP_YOUNG_SPACE = 'space-floor-gap-young-1206';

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

// 1140: `fskLevels` ist die ausdrückliche Wunsch-MENGE. Wer sie weglässt (jeder
// Alt-Client), meldet keinen Wunsch — dann gilt die Freigabe.
async function registerSpace(founder, spaceId, fsk, name = 'Floor Raum', fskLevels) {
  const ts = Date.now();
  const canonical = `register-space|${spaceId}|${founder.deviceId}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, name, beschreibung: 'Test', sprache: 'de',
      tags: ['test'], mitgliederzahl: 1, gruender_id: founder.deviceId,
      fsk, timestamp: ts, signature, gruender_public_key_jwk: founder.publicKeyJwk,
      ...(fskLevels ? { fsk_levels: fskLevels } : {}),
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

// 1140: Der Gründer-Anker ist der Rückkanal der Freigabe — der eine Aufruf, den
// auch ein Haus geht, das nie im Verzeichnis steht.
async function anchor(founder, spaceId) {
  const ts = Date.now();
  const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: founder.deviceId, signature, timestamp: ts,
      gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

function assertLevels(actual, expected, label) {
  assertEq(JSON.stringify(actual), JSON.stringify(expected), label);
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
const gapFounder = await generateIdentity();
// 1156: Ein Zwölfjähriger darf gründen (space:create steht seit 1133j auf 12).
const youngFounder = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // Hand-Freigabe (legitime Verifikation): genau dieses Haus darf auf FSK 6.
      // 1140: Kurzform (Zahl = Stufe UND alles darüber) neben der genauen Menge.
      AREGOLAND_FSK_APPROVALS: JSON.stringify({
        [APPROVED_SPACE]: 6, [GAP_SPACE]: [0, 6, 12],
        // 1156: Freigabe ÜBER der Gründungs-Stufe des Zwölfjährigen (0 = alle fünf).
        [YOUNG_APPROVED_SPACE]: 0,
        // 1206: dieselbe Menge mit Lücke wie GAP_SPACE — aber unter einem
        // minderjährigen Gründer. Die beiden Häuser sehen von außen gleich aus.
        [GAP_YOUNG_SPACE]: [0, 6, 12],
      }),
      // 1156: Der Antrags-Endpunkt läuft hier mit — der Server darf dabei NIE ein
      // echtes Issue anlegen, auch nicht, wenn die Bau-Umgebung ein Token gesetzt
      // hat. Ein gültiger Antrag kommt so genau bis zum Token-Check (503).
      FORGEJO_SUPPORT_BOT_TOKEN: '',
      // 1057c: Gründer brauchen mindestens 16 zum Veröffentlichen; die beiden
      // Betrachter stehen für die zwei Sichten aufs Verzeichnis.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [approvedFounder.deviceId]: 18,
        [unapprovedFounder.deviceId]: 18,
        [gapFounder.deviceId]: 18,
        [youngFounder.deviceId]: 12,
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
    await bringOnline(gapFounder, 'gapFounder');
    await bringOnline(youngFounder, 'youngFounder');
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

    // ── 3) Strenger als die Freigabe ist weiter erlaubt ───────────────────────
    //
    // 1140: Das steht jetzt im ausdrücklichen Feld `fsk_levels`. Vorher genügte
    // ein `fsk: 18` — und genau daran ist die Freigabe gestorben: die 18 war der
    // fest eingebaute Vorgabewert JEDES Clients, also hat sie jede Freigabe
    // wieder weggeschnitten, ohne dass ein Gründer je etwas entschieden hätte.
    await check('1140: freigegebenes Haus darf strenger gehen (fsk_levels=[18])', async () => {
      const { status, json } = await registerSpace(approvedFounder, APPROVED_SPACE, 6, 'Echter Kinder-Raum', [18]);
      assertEq(status, 200, 'status');
      assertEq(json.fsk, 18, 'Gründer darf über die Freigabe hinaus strenger sein');
      assertLevels(json.fsk_levels, [18], 'Schnittmenge mit der Freigabe');
    });

    await check('1140: strenger gemeldetes Haus ist einem FSK-6-Konto NICHT mehr sichtbar', async () => {
      const spaces = await listSpaces(tokens.child);
      assertTrue(!spaces.some((s) => s.space_id === APPROVED_SPACE), 'Teilmenge wirkt im Verzeichnis');
    });

    await check('1140: Wunsch kann nichts HINZUfügen (fsk_levels=[0] bei Freigabe ab 6)', async () => {
      const { json } = await registerSpace(approvedFounder, APPROVED_SPACE, 6, 'Echter Kinder-Raum', [0]);
      // Leere Schnittmenge ({0} ∩ {6,12,16,18}) → es gilt die Freigabe, nie der Wunsch.
      assertEq(json.fsk, 6, 'FSK 0 lässt sich nicht dazuerfinden');
      assertLevels(json.fsk_levels, [6, 12, 16, 18], 'Freigabe unverändert');
    });

    // Der Kern von 1140: OHNE ausdrücklichen Wunsch gilt die Freigabe. Genau so
    // meldet sich jeder heutige Client (er schickt nur `fsk`), und genau darum
    // blieb ein freigegebenes Haus bisher auf 18 stehen.
    await check('1140: Alt-Client (nur fsk=18) knipst die Freigabe NICHT aus', async () => {
      const { json } = await registerSpace(approvedFounder, APPROVED_SPACE, 18, 'Echter Kinder-Raum');
      assertEq(json.fsk, 6, 'Freigabe gilt, nicht der Vorgabewert des Clients');
      assertLevels(json.fsk_levels, [6, 12, 16, 18], 'ganze Freigabe');
    });

    await check('1140: Haus ist einem FSK-6-Konto wieder sichtbar', async () => {
      const spaces = await listSpaces(tokens.child);
      const entry = spaces.find((s) => s.space_id === APPROVED_SPACE);
      assertTrue(!!entry, 'freigegebenes Haus sichtbar');
      assertLevels(entry.fsk_levels, [6, 12, 16, 18], 'Menge im Verzeichnis');
    });

    // ── 4) Der Anker trägt die Freigabe ans Haus ──────────────────────────────
    await check('1140: Anker liefert die freigegebene Menge (auch ohne Verzeichnis-Eintrag)', async () => {
      const { status, json } = await anchor(approvedFounder, APPROVED_SPACE);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_levels, [6, 12, 16, 18], 'fsk_levels');
      assertEq(json.fsk, 6, 'Untergrenze');
    });

    await check('1140: Anker eines nicht-freigegebenen Hauses liefert [18]', async () => {
      const { status, json } = await anchor(unapprovedFounder, UNAPPROVED_SPACE);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_levels, [18], 'fsk_levels');
    });

    // 1133g: Seit die Gründungs-Stufe die zweite Quelle der Haus-Stufe ist, heißt
    // „unter 18" nicht mehr „hand-freigegeben". Der Menge sieht man nicht an,
    // woher sie kommt — fürs LEBENSZEICHEN ist der Unterschied aber wesentlich:
    // es hält eine Freigabe am Leben, und nur eine Freigabe hat eine Zeile, die
    // altern kann. Darum sagt der Anker es ausdrücklich. Ohne dieses Feld schickt
    // ein Haus mit Gründungs-Stufe bei JEDEM Mount ein Lebenszeichen gegen ein
    // 404 (ein Fehlversuch merkt sich nichts, also wiederholt er sich ewig).
    await check('1133g: Anker sagt, WOHER die Menge kommt (freigegebenes Haus)', async () => {
      const { status, json } = await anchor(approvedFounder, APPROVED_SPACE);
      assertEq(status, 200, 'status');
      assertEq(json.fsk_approved, true, 'fsk_approved');
    });

    await check('1133g: Anker eines nicht-freigegebenen Hauses → fsk_approved=false', async () => {
      const { status, json } = await anchor(unapprovedFounder, UNAPPROVED_SPACE);
      assertEq(status, 200, 'status');
      assertEq(json.fsk_approved, false, 'fsk_approved');
    });

    // ── 5) GET /fsk/status spiegelt dieselbe Freigabe ─────────────────────────
    await check('status: freigegebenes Haus → approved=true, fsk_stufe=6, fsk_stufen=[6,12,16,18]', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(APPROVED_SPACE)}`);
      const json = await res.json();
      assertEq(json.approved, true, 'approved');
      assertEq(json.fsk_stufe, 6, 'fsk_stufe');
      assertLevels(json.fsk_stufen, [6, 12, 16, 18], 'fsk_stufen');
    });

    await check('status: nicht-freigegebenes Haus → approved=false, fsk_stufe=18', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(UNAPPROVED_SPACE)}`);
      const json = await res.json();
      assertEq(json.approved, false, 'approved');
      assertEq(json.fsk_stufe, 18, 'fsk_stufe');
      assertLevels(json.fsk_stufen, [18], 'fsk_stufen');
    });

    // ── 6) Eine Menge mit LÜCKE — der Fall, den ein Einzelwert nicht kann ─────
    //
    // Ein Kinder-Haus, das ein Erwachsener gar nicht findet (Deckblatt 1156).
    // Hier wird geprüft, dass die Menge wirklich als Menge wirkt und nicht doch
    // irgendwo auf ihre Untergrenze zusammenfällt.
    await check('1140: Haus mit Lücke {0,6,12} — FSK-6-Konto sieht es', async () => {
      const { status, json } = await registerSpace(gapFounder, GAP_SPACE, 6, 'Kita-Haus');
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_levels, [0, 6, 12], 'Menge mit Lücke');
      assertEq(json.fsk, 0, 'Untergrenze der Menge');
      const spaces = await listSpaces(tokens.child);
      assertTrue(spaces.some((s) => s.space_id === GAP_SPACE), 'für FSK 6 sichtbar');
    });

    await check('1140: Haus mit Lücke {0,6,12} — FSK-18-Konto sieht es NICHT', async () => {
      const spaces = await listSpaces(tokens.adult);
      assertTrue(!spaces.some((s) => s.space_id === GAP_SPACE), 'für FSK 18 unsichtbar');
    });

    // ── 7) 1156: Die Obergrenze fürs BEANTRAGEN ──────────────────────────────
    //
    // „Maximale FSK nur nach Gründer, wenn der FSK 12 ist, darf er nur FSK 12."
    // Sie ist keine Sicherheits-Schranke (ein Antrag ist keine Freischaltung),
    // sondern die Regel, nach der die Oberfläche anbietet und der Endpunkt
    // annimmt — deshalb muss sie an BEIDEN Enden dieselbe sein. Der Client
    // erfährt sie am Anker, der Server rechnet sie am Antrag nach.
    await check('1156: erster Anker eines Zwölfjährigen → Gründungs-Stufe {12}, beantragbar {0,6,12}', async () => {
      const { status, json } = await anchor(youngFounder, YOUNG_SPACE);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_levels, [12], 'Gründungs-Stufe (einelementig, Sperre nach oben)');
      assertLevels(json.fsk_requestable, [0, 6, 12], 'beantragbar bis zur Stufe des Gründers');
    });

    await check('1156: Haus ohne Gründungs-Stufe → alle fünf beantragbar', async () => {
      const { status, json } = await anchor(unapprovedFounder, UNAPPROVED_SPACE);
      assertEq(status, 200, 'status');
      // „Keine Zeile" heißt 18 — das ist die vereinbarte Kodierung (ein
      // FSK-18-Gründer bekommt absichtlich keine), kein Fail-open.
      assertLevels(json.fsk_requestable, [0, 6, 12, 16, 18], 'volle Menge');
    });

    await check('1156: Hand-Freigabe über der Gründungs-Stufe kommt dazu', async () => {
      const { status, json } = await anchor(youngFounder, YOUNG_APPROVED_SPACE);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_levels, [0, 6, 12, 16, 18], 'die Freigabe schlägt die Gründungs-Stufe');
      // Ohne die Vereinigung böte die Oberfläche hier {0,6,12} an, obwohl das
      // Haus schon alle fünf trägt — das läse sich als Herabstufungs-Angebot.
      assertLevels(json.fsk_requestable, [0, 6, 12, 16, 18], 'was das Haus schon hat, bleibt beantragbar');
    });

    await check('1156: der offene Status-Endpunkt trägt die Obergrenze NICHT', async () => {
      // `GET /fsk/status/:id` steht ohne jeden Nachweis offen. Bei einem Haus mit
      // Freigabe verdeckt die Freigabe die Gründungs-Stufe — eine Obergrenze
      // daneben stellte sie wieder frei („der Gründer war zwölf"), an jeden, der
      // die Haus-ID kennt (R4).
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(YOUNG_APPROVED_SPACE)}`);
      const json = await res.json();
      assertLevels(json.fsk_stufen, [0, 6, 12, 16, 18], 'Menge des Hauses');
      assertEq(json.fsk_requestable, undefined, 'keine Obergrenze am offenen Endpunkt');
    });

    // Derselbe Deckel am Antrags-Endpunkt. Ohne ihn böte die Oberfläche zwar
    // nichts über der Grenze an, der Endpunkt nähme es aber trotzdem an — und
    // „ausblenden" ist kein Riegel (S12).
    //
    // 1206: Der Antrag ist gründer-signiert. `wer` unterschreibt und stellt sich
    // dabei als sich selbst vor — für die Obergrenze ist das der echte Gründer,
    // für die Orakel-Probe weiter unten ein Fremder mit eigenem, echtem
    // Schlüssel.
    let antragIp = 0;
    async function antrag(spaceId, targetValue, wer = youngFounder) {
      const ts = Date.now();
      const signature = await signCanonical(
        wer.privateKey,
        `space-protection-request|${spaceId}|${wer.deviceId}|${ts}`,
      );
      const res = await fetch(`${BASE}/space-protection-request`, {
        method: 'POST',
        // Jeder Antrag mit eigener Absender-IP: die Pro-IP-Bremse (20/Minute)
        // gehört nicht zu dem, was hier gemessen wird — sonst hinge die Zahl der
        // Prüfungen an ihr, und die nächste zusätzliche Probe fiele um.
        headers: { ...JSON_H, 'x-forwarded-for': `198.51.100.${(antragIp++) % 250}` },
        body: JSON.stringify({
          space_id: spaceId, gruender_id: wer.deviceId,
          field: 'fsk', target_value: targetValue,
          institution: 'Kita Beispiel', email: 'kontakt@beispiel.de',
          justification: 'Betreute Gruppe.',
          signature, timestamp: ts, gruender_public_key_jwk: wer.publicKeyJwk,
        }),
      });
      return { status: res.status, json: await res.json().catch(() => ({})) };
    }

    await check('1156: Antrag über der Obergrenze → 400 invalid_target', async () => {
      for (const ziel of ['16', '18', '0,6,12,16,18']) {
        const { status, json } = await antrag(YOUNG_SPACE, ziel);
        assertEq(status, 400, `status für "${ziel}"`);
        assertEq(json.error, 'invalid_target', `error für "${ziel}"`);
        assertEq(json.field, 'target_value', `field für "${ziel}"`);
      }
    });

    await check('1156: Antrag bis zur Obergrenze kommt durch', async () => {
      for (const ziel of ['0', '0,6,12', '12']) {
        const { status, json } = await antrag(YOUNG_SPACE, ziel);
        // Ohne Forgejo-Token endet ein gültiger Antrag genau hier — das beweist,
        // dass alle Prüfungen davor ihn durchgelassen haben.
        assertEq(status, 503, `status für "${ziel}"`);
        assertEq(json.error, 'forgejo_token_missing', `error für "${ziel}"`);
      }
    });

    await check('1156: am freigegebenen Haus desselben Gründers geht auch 18', async () => {
      const { status, json } = await antrag(YOUNG_APPROVED_SPACE, '0,6,12,16,18');
      assertEq(status, 503, 'status');
      assertEq(json.error, 'forgejo_token_missing', 'error');
    });

    // ── 8) 1206: Die Obergrenze darf niemandem sagen, wie alt der Gründer ist ─
    //
    // Zwei Häuser, nach außen ununterscheidbar: beide tragen die Hand-Freigabe
    // {0,6,12}, beide sagen das am offenen `GET /fsk/status/:id`. Der Unterschied
    // steckt allein in der Gründungs-Stufe — 18 beim einen, 12 beim anderen. Bis
    // 1206 beantwortete der Antrags-Endpunkt genau diesen Unterschied jedem, der
    // die Haus-ID kannte: „18 geht" gegen „18 geht nicht" heißt „der Gründer ist
    // jünger als 18" (**R4**).
    await check('1206: der ECHTE Gründer sieht den Unterschied weiterhin', async () => {
      const { status, json } = await anchor(youngFounder, GAP_YOUNG_SPACE);
      assertEq(status, 200, 'Anker steht');
      assertLevels(json.fsk_levels, [0, 6, 12], 'Freigabe mit Lücke');
      assertLevels(json.fsk_requestable, [0, 6, 12], 'Obergrenze aus der Gründungs-Stufe');
      // Beim 18er-Gründer desselben Aussehens ist 16 beantragbar …
      const beimAchtzehner = await antrag(GAP_SPACE, '16', gapFounder);
      assertEq(beimAchtzehner.status, 503, 'GAP_SPACE (Gründer 18) nimmt 16 an');
      // … beim Zwölfer nicht. Genau diese zwei Antworten waren die Auskunft.
      const beimZwoelfer = await antrag(GAP_YOUNG_SPACE, '16');
      assertEq(beimZwoelfer.status, 400, 'GAP_YOUNG_SPACE (Gründer 12) weist 16 ab');
      assertEq(beimZwoelfer.json.error, 'invalid_target', 'und zwar als Zielwert-Absage');
    });

    await check('1206: ein Fremder bekommt an BEIDEN Häusern dieselbe Antwort', async () => {
      // `unapprovedFounder` hat einen echten, bewiesenen Schlüssel — er ist nur
      // nicht der Gründer dieser beiden Häuser. Mehr braucht ein Angreifer nicht:
      // die Haus-ID steht im Einladungslink, die Menge am offenen Status.
      const antworten = new Set();
      for (const haus of [GAP_SPACE, GAP_YOUNG_SPACE]) {
        for (const ziel of ['12', '16', '18', '0,6,12,16,18']) {
          const { status, json } = await antrag(haus, ziel, unapprovedFounder);
          antworten.add(`${status}/${json.error}`);
        }
      }
      assertEq(antworten.size, 1, `eine einzige Antwort (${[...antworten].join(' | ')})`);
      assertTrue(antworten.has('403/not_space_founder'), 'und zwar der Gründer-Riegel');
    });

    await check('1206: von außen sehen die beiden Häuser weiterhin gleich aus', async () => {
      // Die Gegenprobe zur Probe: wäre schon der offene Status verschieden,
      // bewiese die Gleichheit oben nichts.
      const lies = async (id) => (await (await fetch(`${BASE}/fsk/status/${encodeURIComponent(id)}`)).json());
      const a = await lies(GAP_SPACE);
      const b = await lies(GAP_YOUNG_SPACE);
      assertLevels(a.fsk_stufen, [0, 6, 12], 'GAP_SPACE');
      assertLevels(b.fsk_stufen, [0, 6, 12], 'GAP_YOUNG_SPACE');
      assertEq(a.fsk_requestable, undefined, 'keine Obergrenze am offenen Endpunkt (GAP_SPACE)');
      assertEq(b.fsk_requestable, undefined, 'keine Obergrenze am offenen Endpunkt (GAP_YOUNG_SPACE)');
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
