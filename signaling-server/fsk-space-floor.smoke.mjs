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
//      ihm: `GET /fsk/status/:id` trägt sie nicht (bis 1266 stand der ohne jeden
//      Nachweis offen; heute ist er gründer-signiert, die Obergrenze bleibt
//      trotzdem beim Anker).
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
//      18er-Gründer, eines unter einem Zwölfer. Ihr Stand am `GET /fsk/status`
//      ist derselbe, für ihre echten Gründer unterscheiden sich die Antworten
//      des Antrags-Endpunkts weiterhin (16 geht / 16 geht nicht).
//  14. Ein Fremder mit eigenem, echtem Schlüssel bekommt an BEIDEN Häusern für
//      jeden Zielwert dieselbe Antwort (403 not_space_founder) — der Nachweis
//      steht vor der Obergrenze, sonst stünde die Auskunft unverändert da.
//
// 1266: Derselbe Riss stand daneben noch offen — am QUELLWERT. `GET
// /fsk/status/:id` antwortete jedem: ohne Anmeldung, ohne Unterschrift, und auf
// eine frei erfundene Kennung mit 200. Geliefert wird `spaceBaseFskLevels`, und
// eine Gründungs-Stufe entsteht nur für MINDERJÄHRIGE — `approved` sagt daneben,
// welcher der beiden Wege es war. `{"approved":false,"fsk_stufen":[12]}` hieß
// damit: der Gründer war beim Gründen zwölf (**R4**). Dazu geprüft:
//  15. Ohne Nachweis ist die Antwort an allen vier Fällen — Gründungs-Stufe,
//      Hand-Freigabe, 18er-Gründer, erfundene Kennung — Zeichen für Zeichen
//      dieselbe (401 signature_required). Ein „eigenes" Haus ist dabei nicht
//      unterscheidbar: ohne Unterschrift gibt es keinen Aufrufer.
//  16. Ein Fremder mit eigenem, echtem Schlüssel bekommt an allen vieren
//      dieselbe Absage (403 not_space_founder) — auch „gibt es dieses Haus"
//      ist keine Auskunft mehr.
//  17. Der echte Gründer liest den Stand seines Hauses weiter.
//  18. Die Unterschrift trägt über GENAU dieser Haus-Kennung (sonst wäre eine
//      einzige Unterschrift der Generalschlüssel und 17 bewiese nichts); dazu
//      kaputte Unterschrift, alter Zeitstempel und geliehene Kennung.
//  19. **Der Nachweis fragt nicht nach der Konto-Stufe.** Gemessen als PAAR:
//      dem Gründer wird die Stufe unter `space:create` gedrückt — der Anker
//      weist ihn ab (403 fsk_zu_niedrig), dieser Endpunkt trägt weiter (200).
//      Genau dafür stand er offen; ein Alters-Gate hier nähme dem
//      minderjährigen Gründer seinen zweiten Weg.
//  20. Der Nachweis steht VOR jedem Nachschlagen (Quell-Prüfung: das ist der
//      Grund, warum die vier Absagen auch in der Zeit gleich aussehen), und im
//      Handler steht kein `denyIfFskTooLow`.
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
import { unlinkSync, existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
// 1266: Nur für die eine Gegenprobe „der Nachweis fragt nicht nach der
// Konto-Stufe" — sie senkt `user_auth.fsk_stufe` direkt. Derselbe Treiber, den
// der Server selbst benutzt (`signaling-server/db.js`), also keine zusätzliche
// Abhängigkeit; WAL erlaubt den zweiten Prozess auf derselben Datei.
import Database from 'better-sqlite3';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-space-floor-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// 1140: Freigabe als MENGE MIT LÜCKE — ein Kinder-Haus, das ein Erwachsener nicht findet.
// 1156: Häuser eines ZWÖLFJÄHRIGEN Gründers. Ihre Gründungs-Stufe entsteht beim
// allerersten Anker-Aufruf ({12}) und deckelt, was beantragbar ist. Das zweite
// trägt zusätzlich eine Hand-Freigabe ÜBER dieser Grenze — der Fall, in dem die
// Vereinigung mit dem, was das Haus schon hat, den Unterschied macht.
// 1206: Der eine Fall, in dem die Obergrenze wirklich etwas verrät — eine
// Hand-Freigabe MIT LÜCKE über einem minderjährigen Gründer. Nach außen sieht
// dieses Haus aus wie GAP_SPACE ({0,6,12}, Gründer 18); nur die Antwort des
// Antrags-Endpunkts kannte den Unterschied.
// 1266: Eine Kennung, die es nicht gibt. Sie bekam bis 1266 eine 200 wie jedes
// echte Haus — der Endpunkt sagte also auch, welche Häuser existieren.
const ERFUNDENES_HAUS = 'space-floor-gibt-es-nicht-1266';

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

// 1266: `GET /fsk/status/:id` ist gründer-signiert. Ein GET trägt keinen Body,
// darum reisen Kennung, Unterschrift, Zeitstempel und Public-Key als
// Query-Parameter — dieselbe Bauart wie `/spaces/:id/caldav-token`.
// `wer === null` heißt „ohne jeden Nachweis anklopfen" (der Zustand vor 1266).
// `ueberschreiben` erlaubt die Gegenproben: eine Unterschrift über einem anderen
// String, ein alter Zeitstempel, eine fremde Kennung.
async function fskStatus(spaceId, wer, ueberschreiben = {}) {
  const { sig, ts, gruenderId, canonical } = ueberschreiben;
  const stamp = ts ?? Date.now();
  const id = gruenderId ?? wer?.deviceId ?? '';
  const params = new URLSearchParams();
  if (wer || id) params.set('gruender_id', id);
  if (wer) {
    params.set('sig', sig ?? await signCanonical(
      wer.privateKey, canonical ?? `fsk-status|${spaceId}|${id}|${stamp}`,
    ));
    params.set('ts', String(stamp));
    params.set('pubkey', JSON.stringify(wer.publicKeyJwk));
  }
  const qs = params.toString();
  const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(spaceId)}${qs ? `?${qs}` : ''}`);
  const body = await res.text();
  let json = null;
  try { json = JSON.parse(body); } catch { /* kein JSON → bleibt null */ }
  return { status: res.status, body, typ: res.headers.get('content-type'), json };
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

// 1525 Schritt C: Die Kennung eines dem Server noch UNBEKANNTEN Hauses muss an
// seinen Gruender gebunden sein. Sie steht darum hier, NACH den Identitaeten —
// vorher gab es den Gruender noch nicht, aus dem sie sich rechnet.
const APPROVED_SPACE = gebundeneHausKennung(approvedFounder.deviceId, 'floor-approved-524c');
const UNAPPROVED_SPACE = gebundeneHausKennung(unapprovedFounder.deviceId, 'floor-unapproved-524c');
const GAP_SPACE = gebundeneHausKennung(gapFounder.deviceId, 'floor-gap-1140');
const YOUNG_SPACE = gebundeneHausKennung(youngFounder.deviceId, 'floor-young-1156');
const YOUNG_APPROVED_SPACE = gebundeneHausKennung(youngFounder.deviceId, 'floor-young-approved-1156');
const GAP_YOUNG_SPACE = gebundeneHausKennung(youngFounder.deviceId, 'floor-gap-young-1206');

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
      // 1266: gelesen vom GRÜNDER dieses Hauses — anders antwortet der Endpunkt
      // niemandem mehr.
      const { json } = await fskStatus(APPROVED_SPACE, approvedFounder);
      assertEq(json.approved, true, 'approved');
      assertEq(json.fsk_stufe, 6, 'fsk_stufe');
      assertLevels(json.fsk_stufen, [6, 12, 16, 18], 'fsk_stufen');
    });

    await check('status: nicht-freigegebenes Haus → approved=false, fsk_stufe=18', async () => {
      const { json } = await fskStatus(UNAPPROVED_SPACE, unapprovedFounder);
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

    await check('1156: der Status-Endpunkt trägt die Obergrenze NICHT', async () => {
      // Bis 1266 war das eine R4-Sache: `GET /fsk/status/:id` stand ohne jeden
      // Nachweis offen, und bei einem Haus mit Freigabe verdeckt die Freigabe die
      // Gründungs-Stufe — eine Obergrenze daneben stellte sie wieder frei („der
      // Gründer war zwölf"), an jeden, der die Haus-ID kennt. Seit 1266 kommt
      // ohnehin nur der Gründer herein; die Obergrenze bleibt trotzdem weg, weil
      // ein zweiter Weg für denselben Wert nur eine zweite Stelle wäre, die
      // auseinanderlaufen kann.
      const { json } = await fskStatus(YOUNG_APPROVED_SPACE, youngFounder);
      assertLevels(json.fsk_stufen, [0, 6, 12, 16, 18], 'Menge des Hauses');
      assertEq(json.fsk_requestable, undefined, 'keine Obergrenze am Status-Endpunkt');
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

    await check('1206: die beiden Häuser tragen weiterhin denselben Stand', async () => {
      // Die Gegenprobe zur Probe: wäre der Stand der beiden Häuser verschieden,
      // bewiese die Gleichheit oben nichts. Gelesen wird er seit 1266 von den
      // beiden ECHTEN Gründern — von außen sind die zwei Häuser inzwischen erst
      // recht nicht zu unterscheiden (die Prüfung dazu steht in Abschnitt 9).
      const a = (await fskStatus(GAP_SPACE, gapFounder)).json;
      const b = (await fskStatus(GAP_YOUNG_SPACE, youngFounder)).json;
      assertLevels(a.fsk_stufen, [0, 6, 12], 'GAP_SPACE');
      assertLevels(b.fsk_stufen, [0, 6, 12], 'GAP_YOUNG_SPACE');
      assertEq(a.fsk_requestable, undefined, 'keine Obergrenze am Status-Endpunkt (GAP_SPACE)');
      assertEq(b.fsk_requestable, undefined, 'keine Obergrenze am Status-Endpunkt (GAP_YOUNG_SPACE)');
    });

    // ── 9) 1266: Der Status-Endpunkt beantwortet nur dem Gründer ─────────────
    //
    // Bis 1266 antwortete `GET /fsk/status/:id` jedem: ohne Anmeldung, ohne
    // Unterschrift, und auch auf eine frei erfundene Haus-Kennung mit 200.
    // Geliefert wird `spaceBaseFskLevels` — Hand-Freigabe, sonst Gründungs-Stufe,
    // sonst {18}. Eine Gründungs-Stufe entsteht AUSSCHLIESSLICH für Minderjährige
    // (`rememberFounderFskLevels` legt ab 18 ausdrücklich keine Zeile an), und
    // `approved` sagt daneben, welcher der beiden Wege es war.
    // `{"approved":false,"fsk_stufen":[12]}` hieß damit eindeutig: der Gründer
    // war beim Gründen zwölf — an jeden, der die Haus-Kennung kennt (**R4**).
    await check('1266: ohne Nachweis ist die Antwort an ALLEN Häusern dieselbe', async () => {
      // Die vier Fälle aus dem Befund: ein Haus mit Gründungs-Stufe (YOUNG_SPACE,
      // {12} — der Fall, der das Alter verriet), eines mit Hand-Freigabe
      // (APPROVED_SPACE), eines unter einem 18er-Gründer (UNAPPROVED_SPACE, {18})
      // und eine Kennung, die es nicht gibt. Ein „eigenes" Haus ist hier NICHT
      // unterscheidbar und genau das ist der Punkt: ohne Unterschrift gibt es
      // keinen Aufrufer, dem etwas gehören könnte — YOUNG_SPACE steht hier als
      // eigenes Haus des gerade angemeldeten youngFounder mit in der Reihe.
      const antworten = [];
      for (const id of [YOUNG_SPACE, APPROVED_SPACE, UNAPPROVED_SPACE, ERFUNDENES_HAUS]) {
        antworten.push([id, await fskStatus(id, null)]);
      }
      for (const [id, a] of antworten) {
        assertEq(a.status, 401, `status für ${id}`);
        assertEq(a.json?.error, 'signature_required', `error für ${id}`);
      }
      const [, erste] = antworten[0];
      for (const [id, a] of antworten) {
        assertEq(`${a.status}|${a.typ}|${a.body}`, `${erste.status}|${erste.typ}|${erste.body}`,
          `Antwort für ${id} Zeichen für Zeichen gleich`);
      }
    });

    await check('1266: fremder Schlüssel → an allen Häusern dieselbe Absage', async () => {
      // Ein Fremder mit eigenem, ECHTEM Schlüssel: er kommt an der Unterschrift
      // vorbei und scheitert erst an der Gründerschaft. Ein Haus mit
      // Gründungs-Stufe, eines mit Freigabe, ein 18er-Haus und eine erfundene
      // Kennung müssen dabei ununterscheidbar sein — sonst wäre „gibt es dieses
      // Haus" die nächste Auskunft.
      const antworten = [];
      for (const id of [YOUNG_SPACE, APPROVED_SPACE, UNAPPROVED_SPACE, ERFUNDENES_HAUS]) {
        antworten.push([id, await fskStatus(id, adultViewer)]);
      }
      for (const [id, a] of antworten) {
        assertEq(a.status, 403, `status für ${id}`);
        assertEq(a.json?.error, 'not_space_founder', `error für ${id}`);
      }
      const [, erste] = antworten[0];
      for (const [id, a] of antworten) {
        assertEq(`${a.status}|${a.typ}|${a.body}`, `${erste.status}|${erste.typ}|${erste.body}`,
          `Antwort für ${id} Zeichen für Zeichen gleich`);
      }
    });

    await check('1266: der echte Gründer liest den Stand seines Hauses weiter', async () => {
      const jung = await fskStatus(YOUNG_SPACE, youngFounder);
      assertEq(jung.status, 200, 'YOUNG_SPACE status');
      assertLevels(jung.json.fsk_stufen, [12], 'Gründungs-Stufe');
      assertEq(jung.json.approved, false, 'keine Hand-Freigabe');
      const frei = await fskStatus(APPROVED_SPACE, approvedFounder);
      assertEq(frei.status, 200, 'APPROVED_SPACE status');
      assertEq(frei.json.approved, true, 'Hand-Freigabe');
      assertLevels(frei.json.fsk_stufen, [6, 12, 16, 18], 'freigegebene Menge');
    });

    await check('1266: die Unterschrift trägt über GENAU dieser Haus-Kennung', async () => {
      // Ohne die Haus-Kennung im unterschriebenen String wäre eine einzige
      // Unterschrift des Gründers der Generalschlüssel für jedes Haus — und die
      // Prüfung darüber, dass „der Gründer liest" oben, bewiese nichts.
      const fremd = await fskStatus(GAP_SPACE, youngFounder, {
        canonical: `fsk-status|${YOUNG_SPACE}|${youngFounder.deviceId}|${Date.now()}`,
      });
      assertEq(fremd.status, 401, 'status');
      assertEq(fremd.json?.error, 'invalid_signature', 'error');
      // Und die Gegenprobe zur Gegenprobe: über der RICHTIGEN Kennung trägt
      // dieselbe Mechanik (sonst wäre oben jede Unterschrift rot).
      const eigen = await fskStatus(YOUNG_SPACE, youngFounder);
      assertEq(eigen.status, 200, 'über der eigenen Kennung trägt sie');
    });

    await check('1266: verbogene Unterschrift und alter Zeitstempel fallen ab', async () => {
      const kaputt = await fskStatus(YOUNG_SPACE, youngFounder, { sig: 'AAAA' });
      assertEq(kaputt.status, 401, 'kaputte Unterschrift → status');
      assertEq(kaputt.json?.error, 'invalid_signature', 'kaputte Unterschrift → error');
      const alt = await fskStatus(YOUNG_SPACE, youngFounder, { ts: Date.now() - 10 * 60 * 1000 });
      assertEq(alt.status, 401, 'alter Stempel → status');
      assertEq(alt.json?.error, 'timestamp_skew', 'alter Stempel → error');
      // Fremde Kennung unter dem eigenen Schlüssel: die Unterschrift liegt über
      // der fremden Kennung, gehört aber nicht zu ihr.
      const geliehen = await fskStatus(YOUNG_SPACE, youngFounder, { gruenderId: gapFounder.deviceId });
      assertEq(geliehen.status, 401, 'fremde Kennung → status');
      assertEq(geliehen.json?.error, 'invalid_signature', 'fremde Kennung → error');
    });

    // ── Der Grund, warum der Endpunkt offen stand — und warum er trägt ───────
    //
    // Er ist der ZWEITE Weg zur Stufen-Menge des Hauses. Der erste, der
    // Gründer-Anker (`POST /spaces/:id/subscription`), verlangt `space:create`
    // (12) und weist einen zu jungen Gründer ab; dann trägt dieser hier. Ein
    // Nachweis, der eine Konto-Stufe verlangte, nähme genau der Gruppe den Weg,
    // für die der Endpunkt offen war. Darum prüft er Schlüsselbesitz und
    // Herkunft des Hauses, nie ein Alter.
    //
    // Gemessen wird das PAAR: der Anker muss abweisen UND dieser Endpunkt muss
    // antworten. Ein grünes Status-Ergebnis allein sagte nichts — es könnte
    // schlicht heißen, dass die Stufe gar nicht gesunken ist.
    //
    // Gesenkt wird direkt in `user_auth.fsk_stufe` — dieselbe Spalte, die
    // `POST /guardian-setting` schreibt. Den WEG dorthin prüft dieser Lauf
    // ausdrücklich nicht; er prüft, was der Server bei gesenkter Stufe TUT.
    // (Über die Endpunkte ist der Zustand nicht herstellbar: `space:create`
    // steht VOR dem Schreiben der Anker-Zeile, ein Haus unter einem zu jungen
    // Gründer entsteht also gar nicht erst.)
    await check('1266: der Nachweis fragt nicht nach der Konto-Stufe', async () => {
      const rohDb = new Database(TEST_DB);
      try {
        rohDb.prepare('UPDATE user_auth SET fsk_stufe = 0 WHERE device_id = ?').run(youngFounder.deviceId);
      } finally {
        rohDb.close();
      }
      const ankerJetzt = await anchor(youngFounder, YOUNG_SPACE);
      assertEq(ankerJetzt.status, 403, 'der Anker weist den Gründer jetzt ab');
      assertEq(ankerJetzt.json?.error, 'fsk_zu_niedrig', 'und zwar an der Konto-Stufe');
      assertEq(ankerJetzt.json?.feature, 'space:create', 'am Merkmal space:create');
      const statusJetzt = await fskStatus(YOUNG_SPACE, youngFounder);
      assertEq(statusJetzt.status, 200, 'der Status-Endpunkt trägt weiter');
      assertLevels(statusJetzt.json.fsk_stufen, [12], 'und liefert die Menge des Hauses');
    });

    await check('1266: der Nachweis steht VOR jedem Nachschlagen des Hauses', async () => {
      // Quell-Prüfung, weil die Ursache von außen nicht verlässlich messbar ist:
      // dass die vier Absagen oben auch in der ZEIT gleich aussehen, liegt daran,
      // dass vor dem Nachweis nichts nachgeschlagen wird. Eine Uhr auf einer
      // belegten Bau-Maschine misst das nicht (die Streuung ist größer als der
      // Unterschied, den sie zeigen soll) — die Reihenfolge im Quelltext schon.
      const quelle = readFileSync(resolve(__dirname, 'server.js'), 'utf8');
      const ab = quelle.indexOf('const fskStatusMatch =');
      assertTrue(ab > 0, 'Handler gefunden');
      const rest = quelle.slice(ab);
      const bis = rest.indexOf('\n  // ── ');
      const block = rest.slice(0, bis > 0 ? bis : rest.length);
      const sigPruefung = block.indexOf('verifyIdentityOwnership(');
      const gruenderPruefung = block.indexOf('isSpaceFounderActor(');
      const menge = block.indexOf('spaceBaseFskLevels(');
      const abfrage = block.indexOf('db.exec(');
      assertTrue(sigPruefung > 0, 'Unterschrift wird geprüft');
      assertTrue(gruenderPruefung > sigPruefung, 'Gründerschaft nach der Unterschrift');
      assertTrue(menge > gruenderPruefung, 'spaceBaseFskLevels erst nach dem Nachweis');
      assertTrue(abfrage > gruenderPruefung, 'kein db.exec vor dem Nachweis');
      // Und der Riegel gegen den Rückbau, vor dem das Deckblatt warnt: hängt
      // hier je ein Alters-Gate davor, verliert der minderjährige Gründer genau
      // den Weg, für den dieser Endpunkt gebaut ist.
      assertTrue(!block.includes('denyIfFskTooLow'), 'keine Konto-Stufe am Status-Endpunkt');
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
