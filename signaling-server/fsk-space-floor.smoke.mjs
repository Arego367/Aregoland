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

// 1266: `GET /fsk/status/:id` ist gründer-signiert. Ein GET trägt keinen Body:
// die Kennung reist als Query-Parameter, Unterschrift, Zeitstempel und
// Public-Key in den Headern (3642at; die Query-Form ist seit 3999a abgelehnt).
// `wer === null` heißt „ohne jeden Nachweis anklopfen" (der Zustand vor 1266).
// `ueberschreiben` erlaubt die Gegenproben: eine Unterschrift über einem anderen
// String, ein alter Zeitstempel, eine fremde Kennung.
async function fskStatus(spaceId, wer, ueberschreiben = {}) {
  const { sig, ts, gruenderId, canonical } = ueberschreiben;
  const stamp = ts ?? Date.now();
  const id = gruenderId ?? wer?.deviceId ?? '';
  const params = new URLSearchParams();
  if (wer || id) params.set('gruender_id', id);
  const headers = {};
  if (wer) {
    headers['x-aregoland-signature'] = sig ?? await signCanonical(
      wer.privateKey, canonical ?? `fsk-status|${spaceId}|${id}|${stamp}`,
    );
    headers['x-aregoland-timestamp'] = String(stamp);
    headers['x-aregoland-pubkey'] = JSON.stringify(wer.publicKeyJwk);
  }
  const qs = params.toString();
  const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(spaceId)}${qs ? `?${qs}` : ''}`, { headers });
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
// 1714et: `space:create` steht auf 16 — ein Zwölfjähriger gründet nicht mehr.
// Dieser Gründer ist 16: er darf gründen, sein Haus beginnt aber wie jedes andere
// auf {18}. Die Stufe unter 18, an der die Prüfungen unten hängen, kommt seitdem
// aus zwei Quellen, und beide werden hier gemessen: der EIGENEN Einstellung
// (`POST /fsk/space-set`) und dem BESTAND (`space_founder_fsk`, siehe
// `bestandsGruendungsStufe`).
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
// 1714: Zwei EIGENE Häuser fürs Einstellen. Die Abschnitte darunter lesen
// YOUNG_SPACE und YOUNG_APPROVED_SPACE weiter als unverändert — wer dort
// hineinschreibt, macht ihre Messung zu einer über seinen eigenen Aufbau.
const SET_SPACE = gebundeneHausKennung(youngFounder.deviceId, 'floor-set-1714');
const SET_APPROVED_SPACE = gebundeneHausKennung(youngFounder.deviceId, 'floor-set-approved-1714');
// 1714ao: Zwei EIGENE Häuser für die Verzeichnis-Prüfung. Der Gründer ist ein
// 18er, damit sie ohne Hand-Freigabe und ohne Gründungs-Stufe im Verzeichnis
// stehen — genau die Lage, in der der Vorfilter allein auf `ps.fsk` schaut.
const DIR_SPACE = gebundeneHausKennung(approvedFounder.deviceId, 'floor-dir-1714');
const DIR_KIND_SPACE = gebundeneHausKennung(approvedFounder.deviceId, 'floor-dir-kind-1714');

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
        // 1714: Hand-Freigabe, die von der eigenen Einstellung überstimmt wird.
        [SET_APPROVED_SPACE]: 0,
      }),
      // 1057c: Gründer brauchen mindestens 16 zum Veröffentlichen; die beiden
      // Betrachter stehen für die zwei Sichten aufs Verzeichnis.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [approvedFounder.deviceId]: 18,
        [unapprovedFounder.deviceId]: 18,
        [gapFounder.deviceId]: 18,
        [youngFounder.deviceId]: 16,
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

    // 2945ag: the directory exists only inside the app — without a proven
    // session both directory paths answer like an unknown path (bare 404).
    await check('2945ag: without a session the directory does not exist (404)', async () => {
      for (const path of ['/spaces', '/spaces?max_fsk=18', '/spaces/tags']) {
        const res = await fetch(`${BASE}${path}`);
        assertEq(res.status, 404, `${path} status`);
        assertEq(await res.text(), '', `${path} body`);
        const bogus = await fetch(`${BASE}${path}`, { headers: { 'x-session-token': 'not-a-token' } });
        assertEq(bogus.status, 404, `${path} with a forged token`);
      }
    });

    await check('2945ag: with a session the tag list answers', async () => {
      const res = await fetch(`${BASE}/spaces/tags`, { headers: { 'x-session-token': tokens.adult } });
      assertEq(res.status, 200, 'status');
      assertTrue(Array.isArray((await res.json()).tags), 'tags array');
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

    // ── 7) 1714: Die Stufe ist eine EINSTELLUNG, keine Obergrenze mehr ───────
    //
    // Verlässlichkeit der 1714-Halte, gemessen gegen 7fb15b56, je 5 Läufe:
    //   heiler Baum 0/5 rot (davor und danach, beide 0/5).
    //   Je Halt ein eigener Mutant, jeder stirbt an einem ANDEREN:
    //     `ownSpaceFskLevels` aus `spaceBaseFskLevels`   -> „sie gilt am Haus"
    //     Hand-Freigabe wieder VOR der Einstellung       -> „schlägt die Freigabe"
    //     Lücken-Prüfung entfernt                        -> „Lücke nicht darstellbar"
    //     `isSpaceFounderActor` entfernt                 -> „nur der Gründer", 5/5 rot
    //     Obergrenze zurück ([0,6,12])                   -> „keine Obergrenze mehr"
    //   Und einer, der GRÜN bleiben muss: die drei neuen Funktionen durchgängig
    //     umbenannt und der Lücken-Grundtext umformuliert -> 38/38 grün. Der Lauf
    //     hängt an Status, Fehlercode und tatsächlicher Menge, nicht an Namen.
    //
    // **Bis 1714 stand hier die Obergrenze aus 1156** („Maximale FSK nur nach
    // Gründer" — Aras damals). Sie ist weg, und zwar auf Aras' eigenen Wunsch:
    // „Nicht weg, nur umbauen, das der Haus selber entscheiden kann, OHNE DEN WEG
    // ZU MIR" (1714q). Mit der Obergrenze käme ein Zwölfer-Haus nie ohne ihn zum
    // Erwachsenen-Haus — genau der Weg, den er loswerden will.
    //
    // Der Abschnitt ist darum umgestellt, nicht gestrichen: gemessen wird jetzt,
    // dass die Grenze WIRKLICH weg ist (an beiden Enden, Anker und Endpunkt) und
    // dass an ihre Stelle eine Einstellung getreten ist, die trägt.
    async function setzeStufen(spaceId, levels, wer = youngFounder, signedLevels = levels) {
      const ts = Date.now();
      const menge = JSON.stringify(signedLevels);
      const signature = await signCanonical(
        wer.privateKey,
        `space-fsk-set|${spaceId}|${wer.deviceId}|${ts}|${menge}`,
      );
      const res = await fetch(`${BASE}/fsk/space-set`, {
        method: 'POST',
        headers: { ...JSON_H },
        body: JSON.stringify({
          space_id: spaceId, gruender_id: wer.deviceId, fsk_stufen: levels,
          signature, timestamp: ts, gruender_public_key_jwk: wer.publicKeyJwk,
        }),
      });
      return { status: res.status, json: await res.json().catch(() => ({})) };
    }

    // 1714et: Eine Gründungs-Stufe entsteht nicht mehr — sie WIRKT aber weiter.
    // Beides gehört zusammen gemessen, sonst belegt das eine das andere nicht:
    // „es entsteht keine" allein wäre auch bei einer Tabelle grün, die gar nicht
    // mehr gelesen wird, und dann hätten die Bestands-Häuser still ihre Stufe
    // verloren (**S15**).
    //
    // Der Bestand lässt sich über die Endpunkte nicht mehr herstellen — genau das
    // ist der Umbau. Er wird darum direkt in die Tabelle gelegt, dieselbe Bauform
    // wie das Senken von `user_auth.fsk_stufe` weiter unten: der Lauf stellt einen
    // ZUSTAND her, den es gibt, und misst, was der Server damit tut.
    function bestandsGruendungsStufe(spaceId, levels) {
      const rohDb = new Database(TEST_DB);
      try {
        rohDb.prepare('INSERT OR REPLACE INTO space_founder_fsk (space_id, fsk_stufen) VALUES (?, ?)')
          .run(spaceId, JSON.stringify(levels));
      } finally {
        rohDb.close();
      }
    }

    await check('1714et: ein NEU gegründetes Haus bekommt KEINE Gründungs-Stufe mehr', async () => {
      const { status, json } = await anchor(youngFounder, YOUNG_SPACE);
      assertEq(status, 200, 'status');
      // Der Gründer steht auf 16 und darf gründen. Sein Haus beginnt trotzdem
      // auf {18} — es erbt seine Stufe nicht (Aras: „wir geben keine kleinere
      // Stufe nur weil er selber kleiner ist").
      assertLevels(json.fsk_levels, [18], 'neues Haus beginnt auf {18}');
      assertLevels(json.fsk_requestable, [0, 6, 12, 16, 18], 'einstellbar sind trotzdem alle fünf');
      // Und die Tabelle ist wirklich leer — nicht bloß der abgeleitete Wert.
      const rohDb = new Database(TEST_DB);
      try {
        const zeile = rohDb.prepare('SELECT fsk_stufen FROM space_founder_fsk WHERE space_id = ?').get(YOUNG_SPACE);
        assertEq(zeile, undefined, 'keine Zeile in space_founder_fsk');
      } finally {
        rohDb.close();
      }
    });

    await check('1714et: eine Gründungs-Stufe aus dem BESTAND trägt unverändert weiter (S15)', async () => {
      // So sieht ein Haus aus, das vor 1714et von einem Zwölfjährigen angelegt
      // wurde. Es darf durch den Umbau nichts verlieren.
      bestandsGruendungsStufe(YOUNG_SPACE, [12]);
      const { status, json } = await anchor(youngFounder, YOUNG_SPACE);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_levels, [12], 'Gründungs-Stufe (einelementig, Sperre nach oben)');
      assertLevels(json.fsk_requestable, [0, 6, 12, 16, 18], 'keine Obergrenze mehr an der Gründungs-Stufe');
    });

    await check('1714: auch ein Haus ohne Gründungs-Stufe bekommt alle fünf', async () => {
      const { status, json } = await anchor(unapprovedFounder, UNAPPROVED_SPACE);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_requestable, [0, 6, 12, 16, 18], 'volle Menge');
    });

    await check('1714: der Status-Endpunkt trägt weiterhin KEINE Obergrenze', async () => {
      await anchor(youngFounder, YOUNG_APPROVED_SPACE);
      // Unverändert aus 1266: ein zweiter Weg für denselben Wert wäre eine
      // zweite Stelle, die auseinanderlaufen kann.
      const { json } = await fskStatus(YOUNG_APPROVED_SPACE, youngFounder);
      assertLevels(json.fsk_stufen, [0, 6, 12, 16, 18], 'Menge des Hauses');
      assertEq(json.fsk_requestable, undefined, 'keine Obergrenze am Status-Endpunkt');
    });

    // Der ANTRAG auf eine Stufe ist weg — sie wird eingestellt; seit 2648af gibt
    // es den Antrags-Weg überhaupt nicht mehr.
    let antragIp = 0;
    async function antrag(spaceId, targetValue, wer = youngFounder) {
      const ts = Date.now();
      const signature = await signCanonical(
        wer.privateKey,
        `space-protection-request|${spaceId}|${wer.deviceId}|${ts}`,
      );
      const res = await fetch(`${BASE}/space-protection-request`, {
        method: 'POST',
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

    await check('1714/2648af: der Antrags-Weg ist ganz weg → 410', async () => {
      for (const ziel of ['12', '16', '0,6,12']) {
        // YOUNG_SPACE, nicht SET_SPACE: ein abgewiesener Antrag ändert nichts,
        // und dieses Haus hat hier schon seinen Anker.
        const { status, json } = await antrag(YOUNG_SPACE, ziel);
        assertEq(status, 410, `status für "${ziel}"`);
        assertEq(json.error, 'protection_request_removed', `error für "${ziel}"`);
      }
    });

    await check('1714: der Gründer stellt seine Stufen selbst ein — auch über der Gründungs-Stufe', async () => {
      // Das ist der Kern des Umbaus: ein Zwölfer-Haus wird zum Erwachsenen-Haus,
      // ohne dass jemand zustimmt.
      await anchor(youngFounder, SET_SPACE);
      const { status, json } = await setzeStufen(SET_SPACE, [12, 16, 18]);
      assertEq(status, 200, 'status');
      assertLevels(json.fsk_stufen, [12, 16, 18], 'gesetzte Menge');
      const nach = await fskStatus(SET_SPACE, youngFounder);
      assertLevels(nach.json.fsk_stufen, [12, 16, 18], 'und sie gilt am Haus');
      assertEq(nach.json.self_set, true, 'der Schirm kann sie als EIGENE Einstellung erkennen');
      assertEq(nach.json.approved, false, 'ohne dass sie als Hand-Freigabe durchgeht');
    });

    await check('1714: die eigene Einstellung schlägt die Hand-Freigabe', async () => {
      // Die zwei bestehenden Freigaben behalten ihre Stufen (**S15**) — bis ihr
      // Gründer selbst etwas anderes einstellt. Stünde die Freigabe davor, hätte
      // die Einstellung für genau diese Häuser keine Wirkung, und der Schirm
      // zeigte etwas an, das nicht gilt (**P16**).
      await anchor(youngFounder, SET_APPROVED_SPACE);
      const vorher = await fskStatus(SET_APPROVED_SPACE, youngFounder);
      assertLevels(vorher.json.fsk_stufen, [0, 6, 12, 16, 18], 'Vorbedingung: die Freigabe gilt');
      assertEq(vorher.json.self_set, false, 'Vorbedingung: noch nichts selbst eingestellt');
      const { status } = await setzeStufen(SET_APPROVED_SPACE, [0, 6]);
      assertEq(status, 200, 'status');
      const nach = await fskStatus(SET_APPROVED_SPACE, youngFounder);
      assertLevels(nach.json.fsk_stufen, [0, 6], 'die eigene Einstellung gilt');
      assertEq(nach.json.approved, true, 'die Hand-Freigabe steht weiter da, sie wird nur überstimmt');
    });

    await check('3642at: unterschrieben ist die MENGE — gesendet in jeder Reihenfolge, auch doppelt', async () => {
      // Der Server liest `normalizeFskLevels(fsk_stufen)` und prüft die
      // Unterschrift über diese Menge. Wer die Menge unterschreibt, darf die
      // Stufen ungeordnet und doppelt schicken (beide Reihenfolgen).
      for (const gesendet of [[16, 12, 18, 12], [18, 16, 12]]) {
        const { status, json } = await setzeStufen(SET_SPACE, gesendet, youngFounder, [12, 16, 18]);
        assertEq(status, 200, `status für ${JSON.stringify(gesendet)}`);
        assertLevels(json.fsk_stufen, [12, 16, 18], `Menge für ${JSON.stringify(gesendet)}`);
      }
      // Gegenprobe (die Regel, wie sie steht): eine Unterschrift über das
      // ungeordnete Feld statt über die Menge hält nicht.
      const roh = await setzeStufen(SET_SPACE, [18, 16, 12]);
      assertEq(roh.status, 401, 'Unterschrift über das ungeordnete Feld');
      assertEq(roh.json.error, 'invalid_signature', 'error');
    });

    await check('1714: eine LÜCKE ist nicht darstellbar → 400', async () => {
      // **S12**: Schutz wird unmöglich gemacht, nicht verboten. Die Oberfläche
      // bietet zwei Enden an; ohne diese Prüfung wäre die Lückenlosigkeit bloß
      // eine Eigenschaft des Schirms, und ein direkter Aufruf ginge daran vorbei.
      for (const lueckig of [[0, 12], [0, 6, 18], [6, 16]]) {
        const { status, json } = await setzeStufen(SET_SPACE, lueckig);
        assertEq(status, 400, `status für ${JSON.stringify(lueckig)}`);
        assertEq(json.error, 'fsk_levels_invalid', `error für ${JSON.stringify(lueckig)}`);
      }
      // Gegenprobe: derselbe Aufruf mit einem zusammenhängenden Bereich geht.
      const gut = await setzeStufen(SET_SPACE, [0, 6, 12]);
      assertEq(gut.status, 200, 'ein zusammenhängender Bereich kommt durch');
    });

    await check('1714: nur der Gründer stellt ein (S17)', async () => {
      // `unapprovedFounder` hat einen echten, bewiesenen Schlüssel — er ist nur
      // nicht der Gründer. Wer setzen darf, liest der Server am Haus.
      const { status, json } = await setzeStufen(SET_SPACE, [18], unapprovedFounder);
      assertEq(status, 403, 'status');
      assertEq(json.error, 'not_space_founder', 'error');
      const nach = await fskStatus(SET_SPACE, youngFounder);
      assertLevels(nach.json.fsk_stufen, [0, 6, 12], 'die Stufen sind unverändert');
    });

    // ── 7c) 1714ao: Die Einstellung erreicht auch das VERZEICHNIS ───────────
    //
    // Das war der Ausfall. `GET /spaces` hat einen SQL-Vorfilter auf `ps.fsk` —
    // einen gespeicherten Wert, den der Verzeichnis-Heartbeat alle 3 Tage
    // schreibt. Stellte ein Gründer sein Haus tiefer, fiel es dort heraus, BEVOR
    // `clampFskLevelsToApproval` beim Ausliefern überhaupt gelesen wurde. Für die
    // Hand-Freigabe und die Gründungs-Stufe gab es je eine Ausweichklausel, für
    // die eigene Einstellung keine (Befund des Prüfers, 1714ao).
    //
    // Der Halt steht hier und nicht bei den Türen, weil das Verzeichnis die
    // EINZIGE Stelle mit einem Vorfilter ist: Beitritt, Verkehr und Anruf lesen
    // die Menge direkt und griffen darum von Anfang an.
    //
    // Verlässlichkeit, gemessen gegen 814bc5b7, je 5 Läufe: heiler Baum 0/5 rot
    // (davor und danach). Zwei Mutanten fangen beide Halte, 5/5 rot —
    // Ausweichklausel wieder entfernt (der Zustand vor 1714ao), und `fsk_floor`
    // beim Schreiben nicht gefüllt.
    //
    // **Ein dritter Mutant bleibt GRÜN, und das ist richtig, kein schwacher
    // Lauf:** die Ausweichklausel als Blanko-Fassung („alle Häuser mit eigener
    // Einstellung durchlassen") statt mit `fsk_floor <= ?`. Beide Fassungen
    // liefern dem Menschen dasselbe, denn hinter dem Vorfilter steht die
    // Zeilen-Prüfung `fskLevelAllowed(levels, accountFskCap)` und wirft alles
    // wieder heraus, was zu viel durchkam. Der Unterschied ist, wie viele Zeilen
    // die Abfrage anfasst — eine Eigenschaft ohne Verhalten, und was kein
    // Verhalten hat, kann kein Prüflauf messen. Wer sie festhalten will, misst
    // die Zeilenzahl, nicht das Ergebnis.
    await check('1714ao: ein tiefer gestelltes Haus steht sofort im Verzeichnis', async () => {
      await registerSpace(approvedFounder, DIR_SPACE, 18, 'Verzeichnis-Haus');
      await anchor(approvedFounder, DIR_SPACE);
      // Vorbedingung: OHNE Einstellung sieht das Kind es nicht. Ohne sie wäre
      // der Halt darunter auch dann grün, wenn der Vorfilter gar nicht greift.
      const vorher = await listSpaces(tokens.child);
      assertTrue(!vorher.some((sp) => sp.space_id === DIR_SPACE),
        'Vorbedingung: FSK 6 sieht das 18er-Haus nicht');

      const gesetzt = await setzeStufen(DIR_SPACE, [0, 6, 12, 16, 18], approvedFounder);
      assertEq(gesetzt.status, 200, 'Einstellung angenommen');

      const nachher = await listSpaces(tokens.child);
      assertTrue(nachher.some((sp) => sp.space_id === DIR_SPACE),
        'FSK 6 sieht es jetzt — ohne dass ein Heartbeat gelaufen wäre');
    });

    await check('1714ao: ein Kinder-Haus ist für die Kinder da — und nicht für Erwachsene', async () => {
      // Die zweite Gestalt des Ausfalls: ein Haus auf `[0,6]` war für NIEMANDEN
      // sichtbar — unten am Vorfilter, oben an der Sperre nach oben (1133h).
      await registerSpace(approvedFounder, DIR_KIND_SPACE, 18, 'Kinder-Haus');
      await anchor(approvedFounder, DIR_KIND_SPACE);
      const gesetzt = await setzeStufen(DIR_KIND_SPACE, [0, 6], approvedFounder);
      assertEq(gesetzt.status, 200, 'Einstellung angenommen');

      const kind = await listSpaces(tokens.child);
      assertTrue(kind.some((sp) => sp.space_id === DIR_KIND_SPACE), 'FSK 6 sieht es');
      // Die Gegenrichtung gehört dazu: sähe der Erwachsene es auch, hätte der
      // Vorfilter nur alles durchgelassen statt richtig zu filtern.
      const erwachsen = await listSpaces(tokens.adult);
      assertTrue(!erwachsen.some((sp) => sp.space_id === DIR_KIND_SPACE),
        'FSK 18 sieht es NICHT (die Sperre nach oben bleibt)');
    });

    // ── 8) 1206/1714: Nichts verrät mehr, wie alt der Gründer ist ────────────
    //
    // Zwei Häuser, nach außen ununterscheidbar: beide tragen die Hand-Freigabe
    // {0,6,12}. Der Unterschied steckt allein in der Gründungs-Stufe — 18 beim
    // einen, 12 beim anderen. Bis 1206 beantwortete der Antrags-Endpunkt genau
    // diesen Unterschied jedem, der die Haus-ID kannte: „18 geht" gegen „18 geht
    // nicht" heißt „der Gründer ist jünger als 18" (**R4**).
    //
    // **1206 hat den Kreis der Leser beschnitten, 1714 nimmt die Auskunft selbst
    // weg.** Ohne Obergrenze gibt es die beiden verschiedenen Antworten nicht
    // mehr — auch nicht für die echten Gründer. Das ist die stärkere Zusicherung,
    // und darum steht sie hier statt der alten.
    await check('1714: auch der ECHTE Gründer sieht den Unterschied nicht mehr', async () => {
      const { status, json } = await anchor(youngFounder, GAP_YOUNG_SPACE);
      assertEq(status, 200, 'Anker steht');
      assertLevels(json.fsk_levels, [0, 6, 12], 'Freigabe mit Lücke');
      assertLevels(json.fsk_requestable, [0, 6, 12, 16, 18], 'keine Obergrenze mehr');
      // Beim 18er-Gründer und beim Zwölfer dieselbe Antwort — das WAR die Auskunft.
      const beimAchtzehner = await anchor(gapFounder, GAP_SPACE);
      assertLevels(beimAchtzehner.json.fsk_requestable, [0, 6, 12, 16, 18],
        'GAP_SPACE (Gründer 18) sagt dasselbe');
    });

    await check('1206: ein Fremder bekommt an BEIDEN Häusern dieselbe Antwort', async () => {
      // Unverändert aus 1206, nur am neuen Endpunkt: die Haus-ID steht im
      // Einladungslink, die Menge am Status. Mehr braucht ein Angreifer nicht.
      const antworten = new Set();
      for (const haus of [GAP_SPACE, GAP_YOUNG_SPACE]) {
        for (const ziel of [[12], [16], [18], [0, 6, 12, 16, 18]]) {
          const { status, json } = await setzeStufen(haus, ziel, unapprovedFounder);
          antworten.add(`${status}/${json.error}`);
        }
      }
      assertEq(antworten.size, 1, `eine einzige Antwort (${[...antworten].join(' | ')})`);
      assertTrue(antworten.has('403/not_space_founder'), 'und zwar der Gründer-Riegel');
    });

    await check('1206: die beiden Häuser tragen weiterhin denselben Stand', async () => {
      // Die Gegenprobe zur Probe: wäre der Stand der beiden Häuser verschieden,
      // bewiese die Gleichheit oben nichts.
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
    // (16) für ein NEUES Haus und weist einen zu jungen Gründer dort ab; dann
    // trägt dieser hier. (Sein EIGENES, schon verankertes Haus erneuert der
    // Anker seit 2942bb auf jeder Stufe — Aras 2943af.) Ein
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
      // 2942bb: sein EIGENES Haus erneuert er auf jeder Stufe …
      const eigenes = await anchor(youngFounder, YOUNG_SPACE);
      assertEq(eigenes.status, 200, 'das eigene, schon verankerte Haus wird erneuert (2942bb)');
      // … ein NEUES gründet er nicht — dort steht space:create weiter.
      const ankerJetzt = await anchor(youngFounder, gebundeneHausKennung(youngFounder.deviceId, 'floor-young-neu-2942bb'));
      assertEq(ankerJetzt.status, 403, 'der Anker weist den Gründer für ein NEUES Haus ab');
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
