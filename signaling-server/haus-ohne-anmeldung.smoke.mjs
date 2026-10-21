// Deckblatt 1273 — am Haus antwortet kein Weg mehr auf eine blanke Kennung.
//
// DER BEFUND (Tester, 1267/1273): Ein ganzer Strauß Haus-Wege verlangte nichts
// weiter als die Haus-Kennung. Die ist aber kein Geheimnis — zwei stehen im
// Klartext im offenen Quelltext, und ihre Form (`space-<Zeitstempel>`) ist
// ratbar. Ein Riegel, der sich darauf stützt, dass jemand sie nicht kennt, ist
// keiner (**S12**); und was ein Aufrufer über sich selbst behauptet, gilt nicht
// (**S17**).
//
// Gemessen wird hier gegen einen ECHTEN Server mit Wegwerf-Datenbank, nicht
// gegen Quelltext-Muster: jeder Fall geht über HTTP bzw. die echte Leitung.
//
// Schritt C — Anklopfen ohne Absender-Nachweis:
//   * `POST /space-sync-request` nahm eine frei erfundene `requester_id`
//     entgegen und stellte sie beim Gründer zu.
//   * `POST /space-sender-key-share` schob einem Gerät einen Schlüssel-Umschlag
//     unter beliebigem Absender-Namen zu.
//   * In der Haus-Meta-Leitung nannte `space-version-sync-request` seinen
//     Absender selbst — der Gründer schickte den Hausstand dorthin.
//   * Die beiden HTTP-Wege sagten über `delivered`, ob der Andere gerade
//     online ist (der Leitungs-Weg trug nie ein solches Feld).
//
// Schritt D — Auskunft ohne Nachweis:
//   * `GET /spaces/:id/subscription` gab Gründer-Kennung, Gründungszeitpunkt und
//     Zahl-Stand heraus, auch für nirgends gelistete Häuser; 200 gegen 404 war
//     obendrein der Existenz-Melder.
//   * `GET /space-call/:id/info` sagte, ob im Haus gerade ein Anruf läuft.
//   * `GET /space-url-active/:id` verband die interne Kennung mit der
//     öffentlichen Adresse.
//   * `GET /spaces/founder-deletion-status` gab bei Häusern in Übergabe die alte
//     Gründer-Kennung heraus. (Diesen Weg gibt es seit 1617 nicht mehr — die
//     Erbfolge ist ausgebaut. Der Fall dazu steht darum nicht mehr unten; dass
//     der Weg nicht zurückkommt, misst `founder-anchor.smoke.mjs`.)
//   * `POST /spaces/:id/subscribe` bleibt bewusst anonym (Kalender-Abo) — dort
//     gilt nur: privat und nicht existierend sehen gleich aus.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`. In die
// kuratierte Liste von Phase 1 gehört er NICHT: doppelt liefe er dadurch zwar
// nicht (Phase 1b überspringt, was oben schon steht), aber er liefe dann unter
// `npx tsx` statt unter `node` — und dieser Lauf braucht kein tsx, er lädt
// keinen App-Code. Der Lauf, der das braucht, ist `tests/space-socket-auth.smoke.mjs`.
//
// VERLÄSSLICHKEIT — gemessen, nicht geschätzt:
//   * Gegen den HEILEN Stand: 12 von 12 Läufen grün. Kein falsches Rot.
//   * Gegen den KAPUTTEN Stand: 15 von 15 Rückfällen rot. Je einer pro Riegel,
//     einzeln in `server.js` ausgebaut und vor dem Lauf im Baum nachgewiesen
//     (ein Mutant, der gar nicht greift, meldet sonst „alles grün"):
//       - Beitritts-Riegel an `space-chat:`/`space-meta:` ganz aus   → 4 rot
//       - derselbe, aber nur „Sitzung vorhanden" statt nachgewiesen  → 1
//       - Knoten-Ausnahme gestrichen                                → 1
//       - Senden ohne echte Raum-Mitgliedschaft (die alte Fassung)   → 1
//       - Absender-Bindung in der Haus-Meta-Leitung aus              → 2
//       - dort nur `requesterId` gebunden, `responderId` nicht       → 1
//       - Absender-Nachweis am `/space-sync-request` aus             → 2
//       - Absender-Nachweis am `/space-sender-key-share` aus         → 1
//       - Zugehörigkeit an `GET …/subscription` aus                  → 2
//       - Zugehörigkeit heißt nur noch „hat überhaupt ein Konto"     → 4
//       - Riegel am `GET /space-call/:id/info` aus                   → 1
//       - Riegel am `GET /space-url-active/:id` aus                  → 1
//       - Filter an `GET …/founder-deletion-status` aus              → 1
//       - Anleger-Zweig am `POST /spaces/:id/pay` zurück             → 1
//       - Verzeichnis-Riegel gegen die Anker-Zeile aus               → 1
//
// SPÄTER DAZUGEKOMMEN (Schritte Q, R und V desselben Deckblatts):
//
// Schritt Q — `POST /spaces/:id/site-renew`, der eine Weg, den Schritt D
//   übersehen hatte. Er schlug Adresse und Gründer nach, BEVOR er den Body las,
//   und antwortete dabei unterschiedlich: er sagte jedem, ob hinter einer
//   geratenen Haus-Kennung eine öffentliche Adresse liegt — auch eine RUHENDE,
//   über die man sonst nirgends etwas erfährt —, und bestätigte mit einer
//   Unsinns-Signatur eine geratene Gründer-Kennung.
//
// Schritt R — Knoten. Zwei getrennte Ursachen: `POST /space-node/claim` nahm die
//   Haus-Kennung auf Zuruf (ein Fremder band seinen Knoten an ein fremdes Haus),
//   und der Beitritt in die Haus-Räume prüfte für Knoten gar nichts — wer
//   beigetreten war, wurde von der Zustell-Schleife ohne Erlaubnisliste bedient.
//   Der Fan-Out gatete korrekt; der Beitritt umging ihn einfach.
//
// Schritt V — entfallen mit 1617. Er sicherte zu, dass
//   `GET /spaces/founder-deletion-status` mit `answered` sagt, WORÜBER seine
//   Antwort eine Aussage ist: „übersprungen" fiel sonst auf dasselbe Nichts wie
//   „nichts in Übergabe", und der Client räumte daraufhin einen bekannten
//   Übergabe-Stand weg. Weg ist der Endpunkt, weg ist der Übergabe-Stand, weg
//   ist die Erbfolge. Der GEDANKE bleibt richtig — eine Abwesenheit ist keine
//   Entwarnung — und trägt unverändert jeden anderen Fall dieses Laufs.
//
// 1617 Schritt E — dazugekommen: E1, der Bestands-Aufräumer. Dieser Lauf ist der
//   einzige hier, der mit einer VORGEFÜLLTEN Datenbank startet, und nur an so
//   einer lässt sich messen, dass der Server die alte Erben-Tabelle beim Start
//   wirklich wegwirft. Auf einer frischen wäre der Halt grün, ohne den
//   Aufräumer je berührt zu haben.
//
// VERLÄSSLICHKEIT VON E1 (1617 Schritt E) — gemessen gegen `4c7d142`, Node
// v22.22.1: 5 von 5 Läufen grün, je 39 Prüfungen. Ein Mutant: der `DROP TABLE`
// beim Serverstart weg → 1 rot, stirbt an E1. Er wäre auf einer FRISCHEN
// Datenbank nicht zu fangen — dort ist die Tabelle so oder so nicht da.
//
// VERLÄSSLICHKEIT DIESER DREI BLÖCKE — gemessen, nicht geschätzt:
//   * Gegen den HEILEN Stand: 8 von 8 Läufen grün, 0 falsch rot.
//   * Gegen den KAPUTTEN Stand: 8 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3 Läufe, jedes Mal dieselbe Zahl:
//       - Adresse nachgeschlagen VOR dem Body (alte Reihenfolge)     → 1 rot
//       - unterscheidbare Gründer-Absage (`403 not_founder`) zurück  → 1
//       - Zugehörigkeits-Prüfung beim Knoten-Binden raus             → 2
//       - Beitritts-Gate für Knoten raus                             → 2
//       - Zustell-Gate für Knoten im Relay raus                      → 1
//       - dasselbe Gate greift AUCH in Nicht-Haus-Räumen (zu breit)  → 1
//       - der Gründer darf einen fremden Knoten nicht mehr abbauen   → 1
//       - `answered` fällt aus der Antwort                           → 2
//
// EIN FALL WAR BEIM ERSTEN ANLAUF GRÜN, obwohl sein Riegel ausgebaut war, und
// die Warnung daraus gilt weit über ihn hinaus: R6 widerrief einen Knoten, den
// der Widerrufende SELBST gesetzt hatte — da greift schon der alte Setzer-Zweig,
// und der geprüfte Zweig wurde nie berührt. Der Aufbau konnte den Schaden gar
// nicht herstellen. Er baut ihn jetzt auf dem echten Weg: `fremd` setzt einen
// Knoten in sein eigenes Haus und gibt das Haus danach ab.
//
// UND EINEN RÜCKSCHRITT HAT DIESER LAUF NICHT GEFANGEN, sondern
// `daemon/smoke.mjs`: das neue Zustell-Gate griff zuerst auch in Räumen, die gar
// keine Haus-Räume sind — und warf den Daemon damit aus genau seinen eigenen
// Zuschnitt-Räumen, denn die trägt er mit ihrem BLOSSEN Kanal-Namen. Hier
// standen nur `space-chat:`- und `space-meta:`-Fälle, also blieb alles grün. Der
// Fall steht jetzt als R5b da, wo die Regel wohnt.
//
// Was dieser Lauf NICHT prüft: den KERN von Schritt B — dass sich eine
// Haus-Kennung besetzen lässt, BEVOR es das Haus gibt. Dagegen steht hier
// nichts, weil dem Server die Quelle fehlt, aus der er ablesen könnte, dass ein
// privates Haus wirklich existiert; die Kennung selbst trägt keine Bindung an
// ihren Gründer. Was hier steht, sind die zwei Wege DANEBEN, die ohne diese
// Frage zu schließen waren. Und die Client-Hälfte der Anmeldung hat einen
// eigenen Lauf: `tests/space-socket-auth.smoke.mjs`.
//
// Lauf:  node signaling-server/haus-ohne-anmeldung.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { online, lineProof } from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('haus-ohne-anmeldung-smoke.db');
const TEST_PORT = await smokePort();
const ADMIN_TOKEN = 'haus-ohne-anmeldung-admin-1617';

const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, bekommen ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

// ── Identitäten ─────────────────────────────────────────────────────────────
async function generateIdentity() {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const publicKeyJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  const key = await globalThis.crypto.subtle.importKey('jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const hex = (b) => Array.from(b).map(x => x.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(hex(hash.slice(i, i + 2)));
  return { privateKey: kp.privateKey, publicKeyJwk, deviceId: `AC-${groups.join('-')}` };
}
async function sign(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const founder = await generateIdentity();   // Gründer des Test-Hauses
const member  = await generateIdentity();   // Mitglied — steht in der Anwesenheits-Allowlist
const fremd   = await generateIdentity();   // echtes Konto, aber nicht in diesem Haus
// Liest EINEN Kanal des Hauses, steht aber NICHT auf der Anwesenheits-Liste.
// Damit hängt an ihm die Frage, ob `provenSpaceInsider` wirklich die
// Anwesenheits-Liste (`__call__`) liest — und nicht bloß irgendeine, in der die
// Kennung vorkommt.
const nurKanal = await generateIdentity();

// 1525 Schritt C: Dieses Haus wird über den Anker-Endpunkt angelegt, ist dem
// Server also zunächst UNBEKANNT — seine Kennung muss darum an den Gründer
// gebunden sein. Eine von Hand getippte (`space-1273-haus`) weist der Server
// jetzt ab.
const SPACE     = gebundeneHausKennung(founder.deviceId, '1273-haus');
// Bleibt bewusst in der BESTANDS-Form: dieses Haus gibt es nicht und soll es
// nicht geben — hier wird gemessen, dass eine unbekannte Kennung nichts verrät.
const SPACE_WEG = 'space-1273-gibt-es-nicht';
// Ebenfalls Bestands-Form, und das ist hier der Punkt: diese Zeile wird direkt
// in die Datenbank gesät, der Server KENNT das Haus also. Damit hält der Lauf
// nebenbei die Zusage aus Schritt C fest — ein Haus, das der Server schon
// kennt, läuft in der alten Kennungs-Form unverändert weiter.
const UEBERGABE = 'space-1273-uebergabe';
// 1617 Schritt E: die Kennung eines Gründers, dessen Konto weg ist — so trägt
// sie eine Bestands-Datenbank in der alten Erben-Tabelle.
const ALTER_GRUENDER_BESTAND = 'AC-BESTAND-ALTER-GRUENDER';
let bestandsZeilen = 0;
const CALL_ACL_CHANNEL = '__call__';
const KANAL = 'ch-1273-privat';

// Zwei Zeilen, die kein Endpunkt von außen anlegen kann, sind vor dem Start
// gesät: die freigeschaltete Adresse und ein Haus in Erben-Übergabe. Beide
// Tabellen legt der Server mit `CREATE TABLE IF NOT EXISTS` an — die hier
// vorgelegten Zeilen bleiben also stehen, spätere Spalten kommen per ALTER dazu.
function seedDb() {
  const seed = new Database(TEST_DB);
  // Der Server verwirft beim Start alle Tabellen, wenn `PRAGMA user_version`
  // unter seiner Schema-Generation liegt (server.js, 376m). Ohne diese Zeile
  // wären die gesäten Zeilen beim ersten Aufruf schon wieder weg — und der Lauf
  // wäre grün oder rot aus einem Grund, der mit dem Riegel nichts zu tun hat.
  seed.pragma('user_version = 2');
  seed.exec(`
    CREATE TABLE IF NOT EXISTS public_space_urls (
      slug TEXT PRIMARY KEY, space_id TEXT NOT NULL, request_id INTEGER DEFAULT NULL,
      granted_at TEXT NOT NULL, granted_by TEXT NOT NULL,
      impressum_name TEXT NOT NULL, impressum_address TEXT NOT NULL, impressum_contact TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS space_subscriptions (
      space_id TEXT PRIMARY KEY, gruender_id TEXT NOT NULL, paid_until TEXT DEFAULT NULL,
      auto_renew INTEGER NOT NULL DEFAULT 1, pay_status TEXT NOT NULL DEFAULT 'trial',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  const now = new Date().toISOString();
  seed.prepare(`INSERT INTO public_space_urls (slug, space_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('smoke-1273', SPACE, now, 'hand', 'Test', 'Teststrasse 1', 'test@example.org');
  // Die Anker-Zeile bleibt: `UEBERGABE` ist weiter das Haus ohne Adress-Zeile,
  // an dem der Verlängerungs-Weg unten misst.
  seed.prepare(`INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, created_at, updated_at)
                VALUES (?, ?, 'active', ?, ?)`).run(UEBERGABE, founder.deviceId, now, now);

  // ── 1617 Schritt E: die Erben-Tabelle eines BESTANDS-Servers ──────────────
  //
  // Sie wird hier bewusst angelegt und gefüllt — mit der Geräte-Kennung eines
  // Gründers, dessen Konto weg ist. Genau so sieht heute jede Datenbank aus, auf
  // der Aregoland schon lief.
  //
  // WARUM DAS HIERHER GEHÖRT UND NICHT IN EINEN LAUF AUF FRISCHER DATENBANK: Das
  // `CREATE TABLE` zu streichen räumt nichts. Auf einer frischen Datenbank ist
  // die Tabelle so oder so nicht da, und ein Lauf dort wäre grün, ohne den
  // Aufräumer je berührt zu haben. Der `DROP TABLE` beim Serverstart lässt sich
  // ÜBERHAUPT NUR an einer Datenbank messen, die sie schon hat — und dieser Lauf
  // ist der einzige hier, der mit einer vorgefüllten startet.
  seed.exec(`
    CREATE TABLE IF NOT EXISTS space_founder_deleted (
      space_id TEXT PRIMARY KEY, old_founder_id TEXT NOT NULL, founder_deleted_at TEXT NOT NULL,
      grace_ends_at TEXT NOT NULL, current_heir_index INTEGER NOT NULL DEFAULT 0,
      current_heir_window_ends_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'awaiting_heir',
      resolved_at TEXT DEFAULT NULL, resolved_by TEXT DEFAULT NULL, reason TEXT NOT NULL DEFAULT 'unpaid'
    );
  `);
  seed.prepare(`INSERT INTO space_founder_deleted (space_id, old_founder_id, founder_deleted_at, grace_ends_at, current_heir_index, current_heir_window_ends_at, status, reason)
                VALUES (?, ?, ?, ?, 0, ?, 'awaiting_heir', 'unpaid')`)
    .run(UEBERGABE, ALTER_GRUENDER_BESTAND, now, now, now);
  // Anker der Messung: sie steht wirklich da, BEVOR der Server startet. Ohne
  // diese Zeile wäre die Prüfung unten auch dann grün, wenn der Seed still
  // fehlgeschlagen wäre.
  bestandsZeilen = seed.prepare(`SELECT COUNT(*) AS n FROM space_founder_deleted`).get().n;
  seed.close();
}

const FREIGABE_SCHLUESSEL = Buffer.from(
  await webcrypto.subtle.exportKey(
    'pkcs8',
    (await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey,
  ),
).toString('base64');

async function run() {
  seedDb();
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // Ein Haus gründet nur, wer FSK 12 hat (1133j) — der Gründer bekommt sie
      // von Hand, alle anderen bleiben auf 0. Am Gegenstand dieses Laufs ändert
      // die Stufe nichts; sie ist nur die Eintrittskarte zum Anker.
      // `fremd` bekommt sie ebenfalls — sonst fiele sein Verzeichnis-Versuch
      // unten schon am Alters-Riegel (`space:publish`, FSK 16) und der Fall
      // wäre grün, ohne den geprüften Riegel je berührt zu haben.
      // 2945o: every anchored house is gated by its level ({18} here) — the
      // member and the channel reader need a level too, or the house rooms
      // would cut them for their age instead of for the rule measured here.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18, [fremd.deviceId]: 18, [member.deviceId]: 18, [nurKanal.deviceId]: 18 }),
      // 1617 Schritt E: Ein Haus wechselt den Gründer seither NUR über den
      // Übertragungs-Antrag ([[6.117]]), und der braucht eine Freigabe von
      // Hand. R6 unten fährt genau diesen Weg — dafür das Token.
      AREGOLAND_ADMIN_TOKEN: ADMIN_TOKEN,
      // 1617 Schritt S: Der Server unterschreibt seit dahin jede Freigabe und
      // gibt OHNE Schlüssel gar nicht frei (503 `approval_key_missing`,
      // fail-closed). R6 unten fährt den Freigabe-Weg, also braucht dieser Lauf
      // ein eigenes Paar. Es entsteht hier und hat mit dem echten nichts zu tun.
      FOUNDER_TRANSFER_SIGNING_KEY: FREIGABE_SCHLUESSEL,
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
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('Server nicht bereit');

    const token = {};
    const bring = async (who) => {
      const ws = await online(TEST_PORT, { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey },
        { onAuthOk: (m) => { token[who.deviceId] = m.session_token ?? null; } });
      sockets.push(ws);
      return ws;
    };
    const wsFounder = await bring(founder);
    const wsMember  = await bring(member);
    await bring(fremd);
    await bring(nurKanal);
    const hdr = (who) => ({ 'x-session-token': token[who.deviceId] ?? '' });

    // Haus anlegen (Gründer-Anker) und die Anwesenheits-Allowlist publizieren.
    {
      const ts = Date.now();
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          gruender_id: founder.deviceId, timestamp: ts,
          signature: await sign(founder.privateKey, `space-sub-init|${SPACE}|${founder.deviceId}|${ts}`),
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      if (res.status !== 200) throw new Error(`Anker konnte nicht angelegt werden: ${res.status}`);
      const acls = [
        { channel_id: CALL_ACL_CHANNEL, reader_ids: [founder.deviceId, member.deviceId] },
        { channel_id: KANAL, reader_ids: [founder.deviceId, member.deviceId, nurKanal.deviceId] },
      ];
      const version = Date.now();
      const ts2 = Date.now();
      const aclRes = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE, gruender_id: founder.deviceId, version, timestamp: ts2, acls,
          signature: await sign(founder.privateKey, `space-channel-acl|${SPACE}|${founder.deviceId}|${version}|${await aclsHashHex(acls)}|${ts2}`),
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      if (aclRes.status !== 200) throw new Error(`Allowlist nicht publiziert: ${aclRes.status}`);
    }

    // ══ Schritt A — Beitritt zur Haus-Leitung ══════════════════════════════
    //
    // Eine rohe Leitung, die tut, was die App bis 1273 tat: aufmachen und sofort
    // beitreten, ohne ein Wort über sich zu sagen.
    const versuchBeitritt = (roomId, authFrame) => new Promise((fertig) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      const ergebnis = { joined: false, closeCode: null, denied: false };
      const schluss = () => { try { ws.close(); } catch {} fertig(ergebnis); };
      const frist = setTimeout(schluss, 1200);
      const beitreten = () => { try { ws.send(JSON.stringify({ type: 'join', roomId })); } catch {} };
      ws.on('open', () => {
        // Ohne Anmeldung sofort. MIT Anmeldung erst nach `auth_ok` — die
        // Sitzungs-Anlage läuft server-seitig asynchron, und eine feste
        // Wartezeit wäre genau die Sorte Annahme, die unter Last umfällt und
        // dann wie ein kaputter Riegel aussieht. `auth_ok` kommt in BEIDEN
        // Fällen, auch für eine bloß behauptete Kennung (es sagt dann selbst,
        // dass sie unbewiesen ist) — der Fall A3 hängt also nicht.
        // 2955bs: ein Nachweis ist an DIESE Leitung gebunden — `authFrame`
        // darf darum eine Funktion sein, die ihn erst hier, auf `ws`, baut.
        if (typeof authFrame === 'function') {
          Promise.resolve(authFrame(ws)).then((f) => ws.send(JSON.stringify(f))).catch(() => {});
        } else if (authFrame) ws.send(JSON.stringify(authFrame));
        else beitreten();
      });
      ws.on('message', (m) => {
        try {
          const j = JSON.parse(m.toString());
          if (j.type === 'auth_ok') { beitreten(); return; }
          if (j.type === 'joined') { ergebnis.joined = true; clearTimeout(frist); schluss(); }
          if (j.type === 'channel_access_denied') { ergebnis.denied = true; clearTimeout(frist); schluss(); }
        } catch {}
      });
      ws.on('close', (code) => { ergebnis.closeCode = code; clearTimeout(frist); fertig(ergebnis); });
      ws.on('error', () => { clearTimeout(frist); fertig(ergebnis); });
    });
    // 2955bs: der leitungsgebundene Nachweis (auth_v 3) — nur auf der Leitung
    // gültig, auf der er gebaut wurde. Ohne `ws` liefert er die Bau-Funktion
    // für `versuchBeitritt`, die ihn nach `open` auf der eigenen Leitung baut.
    const signierterAuth = (who, ws = null) => {
      const bau = async (leitung) => ({
        type: 'auth',
        ...(await lineProof(leitung, { id: who.deviceId, jwk: who.publicKeyJwk, priv: who.privateKey }, 'auth')),
      });
      return ws ? bau(ws) : bau;
    };

    await check('A1 Kanal-Leitung: ohne jede Anmeldung kein Beitritt', async () => {
      const r = await versuchBeitritt(`space-chat:${SPACE}:${KANAL}`, null);
      assertEq(r.joined, false, 'nicht beigetreten');
      assertEq(r.closeCode, 4001, 'Leitung mit 4001 geschlossen');
    });

    await check('A2 Meta-Leitung: ohne jede Anmeldung kein Beitritt', async () => {
      const r = await versuchBeitritt(`space-meta:${SPACE}`, null);
      assertEq(r.joined, false, 'nicht beigetreten');
      assertEq(r.closeCode, 4001, 'Leitung mit 4001 geschlossen');
    });

    await check('A3 eine BEHAUPTETE Kennung reicht nicht — nur die nachgewiesene', async () => {
      // Genau der Weg, der beide Riegel sonst weiter aushebelte: sich unsigniert
      // als jemand anderes anmelden. Die Kennung ist die des Mitglieds, das den
      // Kanal lesen darf — ohne Nachweis kommt sie trotzdem nicht hinein.
      const r = await versuchBeitritt(`space-chat:${SPACE}:${KANAL}`,
        { type: 'auth', deviceId: member.deviceId });
      assertEq(r.joined, false, 'nicht beigetreten');
      assertEq(r.closeCode, 4001, 'Leitung mit 4001 geschlossen');
    });

    await check('A4 Gegenprobe: das nachgewiesene Mitglied kommt weiter hinein', async () => {
      const r = await versuchBeitritt(`space-chat:${SPACE}:${KANAL}`, signierterAuth(member));
      assertEq(r.joined, true, 'beigetreten');
    });

    await check('A5 die Kanal-Erlaubnisliste greift jetzt wirklich — Nicht-Leser wird abgewiesen', async () => {
      // Vorher war das der eigentliche Schaden: dieselbe Person kam anonym HINEIN
      // (A1) und nachgewiesen nicht. Der Riegel bestrafte also den Ehrlichen.
      //
      // 1670: Der Fremde gehört nicht zum Haus und wird darum schon VOR der
      // Kanal-Liste abgewiesen — mit demselben `4001`, den ein Haus bekommt, das
      // es nicht gibt. `channel_access_denied` erreicht nur noch Zugehörige.
      const r = await versuchBeitritt(`space-chat:${SPACE}:${KANAL}`, signierterAuth(fremd));
      assertEq(r.joined, false, 'nicht beigetreten');
      assertEq(r.closeCode, 4001, 'Leitung mit 4001 geschlossen (nicht zugehörig)');
      assertEq(r.denied, false, 'kein channel_access_denied — das nannte die Haus-Kennung zurück');
    });

    await check('A6 ein abgewiesener Beitritt kann auch nicht SENDEN', async () => {
      // Die zweite Hälfte des Befunds: „der Lauscher bekam jedes Paket live UND
      // konnte selbst senden." Ein Riegel, der nur das Lesen sperrt, lässt die
      // Hälfte offen — und `ws.close()` hilft dabei nicht: es setzt die Leitung
      // nur auf CLOSING, die Rahmen-Schleife läuft bis zur 30-Sekunden-Frist
      // weiter. Wer Beitritt und Paket in einem Zug schickt, kam damit trotzdem
      // in den Raum-Verkehr.
      const raum = `space-chat:${SPACE}:${KANAL}`;
      const empfangen = [];
      const horcher = (m) => { try { const j = JSON.parse(m.toString()); if (j.id) empfangen.push(j.id); } catch {} };
      wsFounder.on('message', horcher);
      wsFounder.send(JSON.stringify({ type: 'join', roomId: raum }));
      await new Promise((r) => setTimeout(r, 300));

      // (a) anonym: Beitritt und Paket ohne Pause hintereinander
      const anonym = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      await new Promise((r) => { anonym.on('open', r); anonym.on('error', r); });
      try {
        anonym.send(JSON.stringify({ type: 'join', roomId: raum }));
        anonym.send(JSON.stringify({ type: 'space_chat_msg', id: 'anonym-schreibt', roomId: raum }));
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
      try { anonym.close(); } catch {}
      assertTrue(!empfangen.includes('anonym-schreibt'), 'anonymes Paket kommt NICHT an');

      // (b) angemeldet, aber von der Kanal-Erlaubnisliste abgewiesen: derselbe
      //     Versuch. Diese Leitung wird gar nicht geschlossen, sie bekommt nur
      //     ein `channel_access_denied` — ohne Riegel am Senden bliebe sie also
      //     unbegrenzt offen und könnte weiter hineinschreiben.
      const abgewiesen = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      await new Promise((r) => { abgewiesen.on('open', r); abgewiesen.on('error', r); });
      abgewiesen.send(JSON.stringify(await signierterAuth(fremd, abgewiesen)));
      await new Promise((r) => setTimeout(r, 400));
      abgewiesen.send(JSON.stringify({ type: 'join', roomId: raum }));
      await new Promise((r) => setTimeout(r, 300));
      abgewiesen.send(JSON.stringify({ type: 'space_chat_msg', id: 'abgewiesen-schreibt', roomId: raum }));
      await new Promise((r) => setTimeout(r, 500));
      try { abgewiesen.close(); } catch {}
      assertTrue(!empfangen.includes('abgewiesen-schreibt'), 'Paket des Abgewiesenen kommt NICHT an');

      // (c) Gegenprobe: das zugelassene Mitglied kommt weiter durch — sonst
      //     wäre oben nur die Leitung kaputt und nicht der Riegel scharf.
      const gut = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      await new Promise((r) => { gut.on('open', r); gut.on('error', r); });
      gut.send(JSON.stringify(await signierterAuth(member, gut)));
      await new Promise((r) => setTimeout(r, 400));
      gut.send(JSON.stringify({ type: 'join', roomId: raum }));
      await new Promise((r) => setTimeout(r, 300));
      gut.send(JSON.stringify({ type: 'space_chat_msg', id: 'mitglied-schreibt', roomId: raum }));
      await new Promise((r) => setTimeout(r, 500));
      try { gut.close(); } catch {}
      wsFounder.off('message', horcher);
      assertTrue(empfangen.includes('mitglied-schreibt'), 'Paket des Mitglieds kommt an');
    });

    await check('A7 ein Knoten kommt weiter in den Haus-Raum', async () => {
      // Der Riegel lässt Knoten-Sitzungen ausdrücklich durch — sie haben gar
      // keine Geräte-Kennung, an der Bann oder Erlaubnisliste ansetzen könnten,
      // und ihr Verkehr ist an anderer Stelle gegated. Ohne diesen Fall ließe
      // sich diese Ausnahme ersatzlos streichen, ohne dass etwas rot würde —
      // und alle Knoten fielen still aus ihren Räumen.
      const knoten = await generateIdentity();
      const marke = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

      const annTs = Date.now();
      const ann = await fetch(`${BASE}/space-node/announce`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          token: marke, public_key: knoten.publicKeyJwk, label: 'pruef-knoten',
          signature: await sign(knoten.privateKey, `announce|${marke}|${annTs}`), timestamp: annTs,
        }),
      });
      assertEq(ann.status, 200, 'announce');

      const claimTs = Date.now();
      const claim = await fetch(`${BASE}/space-node/claim`, {
        method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': founder.deviceId },
        body: JSON.stringify({
          token: marke, space_id: SPACE, scoped_rooms: [], label: 'pruef-knoten', claimed_by: founder.deviceId,
          signature: await sign(founder.privateKey, `claim|${marke}|${SPACE}|${founder.deviceId}|${claimTs}`), timestamp: claimTs,
        }),
      });
      assertEq(claim.status, 200, 'claim');
      const { node } = await (await confirmNodeClaim(BASE, { token: marke, spaceId: SPACE, nodePrivateKey: knoten.privateKey })).json();

      const beigetreten = await new Promise((fertig) => {
        const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
        let ergebnis = false;
        const frist = setTimeout(() => { try { ws.close(); } catch {} fertig(ergebnis); }, 2000);
        ws.on('open', async () => {
          const ts = Date.now();
          ws.send(JSON.stringify({
            type: 'node_auth', node_id: node.id, timestamp: ts,
            signature: await sign(knoten.privateKey, `node-auth|${node.id}|${ts}`),
          }));
        });
        ws.on('message', (m) => {
          try {
            const j = JSON.parse(m.toString());
            if (j.type === 'node_auth_ok') { ws.send(JSON.stringify({ type: 'join', roomId: `space-chat:${SPACE}:${KANAL}` })); return; }
            if (j.type === 'joined') { ergebnis = true; clearTimeout(frist); try { ws.close(); } catch {} fertig(true); }
          } catch {}
        });
        ws.on('close', () => { clearTimeout(frist); fertig(ergebnis); });
        ws.on('error', () => { clearTimeout(frist); fertig(ergebnis); });
      });
      assertTrue(beigetreten, 'Knoten ist beigetreten');
    });

    // ══ Schritt C — Anklopfen ══════════════════════════════════════════════

    await check('C1 sync-request: erfundener Absender ohne Nachweis → 401', async () => {
      const res = await fetch(`${BASE}/space-sync-request`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ founder_id: founder.deviceId, requester_id: 'AC-FAKE-FAKE-FAKE-FAKE-FAKE-FAKE', space_id: SPACE }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'requester_proof_required', 'error');
    });

    await check('C1 sync-request: fremde Kennung MIT eigener Signatur → 401 (Signatur beweist nur den eigenen Schlüssel)', async () => {
      const ts = Date.now();
      const res = await fetch(`${BASE}/space-sync-request`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          founder_id: founder.deviceId, requester_id: member.deviceId, space_id: SPACE, timestamp: ts,
          // fremd unterschreibt, behauptet aber, das Mitglied zu sein
          signature: await sign(fremd.privateKey, `space-sync-request|${SPACE}|${member.deviceId}|${ts}`),
          requester_public_key_jwk: member.publicKeyJwk,
        }),
      });
      assertEq(res.status, 401, 'status');
    });

    await check('C1 sync-request: eigener Nachweis → 200, und die Antwort verrät die Anwesenheit nicht', async () => {
      const ts = Date.now();
      const res = await fetch(`${BASE}/space-sync-request`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          founder_id: founder.deviceId, requester_id: member.deviceId, space_id: SPACE, timestamp: ts,
          signature: await sign(member.privateKey, `space-sync-request|${SPACE}|${member.deviceId}|${ts}`),
          requester_public_key_jwk: member.publicKeyJwk,
        }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(!('delivered' in data), '`delivered` steht nicht mehr in der Antwort');
    });

    await check('C1 sync-request: der Sitzungs-Nachweis reicht auch ohne Signatur', async () => {
      const res = await fetch(`${BASE}/space-sync-request`, {
        method: 'POST', headers: { ...JSON_H, ...hdr(member) },
        body: JSON.stringify({ founder_id: founder.deviceId, requester_id: member.deviceId, space_id: SPACE }),
      });
      assertEq(res.status, 200, 'status');
    });

    await check('C3 sender-key: erfundener Absender → 401', async () => {
      const res = await fetch(`${BASE}/space-sender-key-share`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          target_user_id: founder.deviceId,
          payload: { sender_device_id: 'AC-FAKE-FAKE-FAKE-FAKE-FAKE-FAKE', space_id: SPACE, signal_message: { type: 3, body: 'x' } },
        }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'sender_proof_required', 'error');
    });

    await check('C3 sender-key: eigener Nachweis → 200, ohne `delivered`', async () => {
      const ts = Date.now();
      const res = await fetch(`${BASE}/space-sender-key-share`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          target_user_id: founder.deviceId,
          payload: { sender_device_id: member.deviceId, space_id: SPACE, signal_message: { type: 3, body: 'x' } },
          timestamp: ts,
          signature: await sign(member.privateKey, `space-sender-key-share|${SPACE}|${member.deviceId}|${founder.deviceId}|${ts}`),
          sender_public_key_jwk: member.publicKeyJwk,
        }),
      });
      assertEq(res.status, 200, 'status');
      assertTrue(!('delivered' in await res.json()), '`delivered` steht nicht mehr in der Antwort');
    });

    // ── C2: der Absender-Name in der Haus-Meta-Leitung ─────────────────────
    await check('C2 meta-Leitung: ein erfundener Absender-Name wird nicht weitergereicht, der eigene schon', async () => {
      const room = `space-meta:${SPACE}`;
      const empfangen = [];
      const horcher = (m) => {
        try { const j = JSON.parse(m.toString()); if (j.type === 'space-version-sync-request') empfangen.push(j); } catch {}
      };
      wsFounder.on('message', horcher);
      wsFounder.send(JSON.stringify({ type: 'join', roomId: room }));
      wsMember.send(JSON.stringify({ type: 'join', roomId: room }));
      await new Promise((r) => setTimeout(r, 300));

      // (a) gefälschter Absender — muss verschwinden
      wsMember.send(JSON.stringify({ type: 'space-version-sync-request', room, spaceId: SPACE, requesterId: fremd.deviceId, myVersion: 1 }));
      await new Promise((r) => setTimeout(r, 400));
      assertEq(empfangen.length, 0, 'gefälschter Absender kommt NICHT an');

      // (b) eigener Absender — muss ankommen (Gegenprobe: der Weg an sich lebt)
      wsMember.send(JSON.stringify({ type: 'space-version-sync-request', room, spaceId: SPACE, requesterId: member.deviceId, myVersion: 1 }));
      await new Promise((r) => setTimeout(r, 400));
      assertEq(empfangen.length, 1, 'eigener Absender kommt an');
      assertEq(empfangen[0].requesterId, member.deviceId, 'requesterId');
      wsFounder.off('message', horcher);
    });

    await check('C2 dasselbe für die Versions-Probe, die ihren Absender ebenfalls selbst nennt', async () => {
      // Der Riegel liest ZWEI Feldnamen: `requesterId` (Abgleich anfordern) und
      // `responderId` (Versions-Probe). Ohne diesen Fall ließe sich der zweite
      // Zweig ersatzlos streichen, ohne dass irgendetwas rot würde — und die
      // Probe ist das Feld, an dem die Gegenseite ihren Stand vergleicht.
      const room = `space-meta:${SPACE}`;
      const empfangen = [];
      const horcher = (m) => {
        try { const j = JSON.parse(m.toString()); if (j.type === 'space-version-probe') empfangen.push(j); } catch {}
      };
      wsFounder.on('message', horcher);
      await new Promise((r) => setTimeout(r, 200));

      wsMember.send(JSON.stringify({ type: 'space-version-probe', room, spaceId: SPACE, responderId: fremd.deviceId, version: 1 }));
      await new Promise((r) => setTimeout(r, 400));
      assertEq(empfangen.length, 0, 'gefälschter Absender kommt NICHT an');

      wsMember.send(JSON.stringify({ type: 'space-version-probe', room, spaceId: SPACE, responderId: member.deviceId, version: 1 }));
      await new Promise((r) => setTimeout(r, 400));
      assertEq(empfangen.length, 1, 'eigener Absender kommt an');
      wsFounder.off('message', horcher);
    });

    // ══ Schritt D — Auskunft ═══════════════════════════════════════════════

    await check('D0 der Fremde hat wirklich einen gültigen Sitzungs-Nachweis', () => {
      // Ohne diese Zeile prüfen die „Fremder"-Fälle unten nur noch einmal, was
      // „ohne Nachweis" schon prüft: drei der fünf Wege haben gar keinen
      // 401-Zweig, ein leerer und ein gültiger Fremd-Token sähen dort gleich aus.
      assertTrue(!!token[fremd.deviceId], 'Token des Fremden');
      assertTrue(!!token[nurKanal.deviceId], 'Token des Kanal-Lesers');
    });

    await check('D1 Abo-Zeile: ohne Nachweis → 401', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscription`);
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'session_token_required', 'error');
    });

    await check('D1 Abo-Zeile: Gründer → 200', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscription`, { headers: hdr(founder) });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).gruender_id, founder.deviceId, 'gruender_id');
    });

    await check('D1 Abo-Zeile: Mitglied aus der Anwesenheits-Allowlist → 200', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscription`, { headers: hdr(member) });
      assertEq(res.status, 200, 'status');
    });

    await check('D1 Abo-Zeile: wer nur einen Kanal liest, gehört noch nicht dazu', async () => {
      // `nurKanal` steht in der Leser-Liste EINES Kanals, aber nicht auf der
      // Anwesenheits-Liste des Hauses. Ohne diesen Fall wäre nicht belegt, dass
      // die Zugehörigkeits-Frage wirklich die Anwesenheits-Liste liest — sie
      // wäre auch grün, wenn sie „steht irgendwo in irgendeiner Liste" hieße.
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscription`, { headers: hdr(nurKanal) });
      assertEq(res.status, 404, 'status');
    });

    await check('D1 Abo-Zeile: Fremder sieht dasselbe wie bei einem Haus, das es nicht gibt', async () => {
      const a = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscription`, { headers: hdr(fremd) });
      const b = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE_WEG)}/subscription`, { headers: hdr(fremd) });
      assertEq(a.status, 404, 'fremdes Haus');
      assertEq(b.status, 404, 'nicht existierendes Haus');
      assertEq(JSON.stringify(await a.json()), JSON.stringify(await b.json()), 'gleicher Antwort-Text');
    });

    await check('D2 Anruf-Stand: Fremder → 404, Gründer → 200', async () => {
      const fremdRes = await fetch(`${BASE}/space-call/${encodeURIComponent(SPACE)}/info`, { headers: hdr(fremd) });
      assertEq(fremdRes.status, 404, 'Fremder');
      const ohne = await fetch(`${BASE}/space-call/${encodeURIComponent(SPACE)}/info`);
      assertEq(ohne.status, 404, 'ohne Nachweis');
      const gut = await fetch(`${BASE}/space-call/${encodeURIComponent(SPACE)}/info`, { headers: hdr(founder) });
      assertEq(gut.status, 200, 'Gründer');
      assertEq((await gut.json()).participantCount, 0, 'participantCount');
    });

    await check('D3 Adresse: nur der Gründer erfährt, dass dieses Haus jene Seite ist', async () => {
      const ohne = await fetch(`${BASE}/space-url-active/${encodeURIComponent(SPACE)}`).then(r => r.json());
      const fremdSicht = await fetch(`${BASE}/space-url-active/${encodeURIComponent(SPACE)}`, { headers: hdr(fremd) }).then(r => r.json());
      const gut = await fetch(`${BASE}/space-url-active/${encodeURIComponent(SPACE)}`, { headers: hdr(founder) }).then(r => r.json());
      assertEq(ohne.active, false, 'ohne Nachweis');
      assertEq(fremdSicht.active, false, 'Fremder');
      assertEq(gut.active, true, 'Gründer');
      assertEq(gut.slug, 'smoke-1273', 'slug');
    });

    // 1617 Schritt E: Hier stand D4 — `GET /spaces/founder-deletion-status` gab
    // die Kennung des weggefallenen Gründers nur an Zugehörige heraus. Den Weg
    // gibt es nicht mehr (die Erbfolge ist ausgebaut), also auch die Frage nach
    // seinem Filter nicht. Dass er nicht zurückkommt, misst
    // `founder-anchor.smoke.mjs` — und zwar an der Wirkung, nicht am Statuscode.

    // D5 steht VOR dem B-Block: dessen Gegenprobe trägt das Test-Haus ins
    // Verzeichnis ein, und ein öffentliches Haus MUSS dem Kalender-Abo antworten
    // (200 statt 404). Wer die beiden Blöcke tauscht, macht D5 rot, ohne dass am
    // Riegel etwas kaputt wäre.
    await check('D5 Kalender-Abo bleibt anonym — privat und nicht existierend sehen gleich aus', async () => {
      const privat = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscribe`, { method: 'POST', headers: JSON_H, body: '{}' });
      const weg = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE_WEG)}/subscribe`, { method: 'POST', headers: JSON_H, body: '{}' });
      assertEq(privat.status, 404, 'privates Haus');
      assertEq(weg.status, 404, 'nicht existierendes Haus');
      assertEq(JSON.stringify(await privat.json()), JSON.stringify(await weg.json()), 'gleicher Antwort-Text');
    });

    // ══ Schritt B — die Anker-Zeile ════════════════════════════════════════

    await check('B1 Aufladen legt für ein unbekanntes Haus keine Anker-Zeile mehr an', async () => {
      const ts = Date.now();
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE_WEG)}/pay`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          gruender_id: fremd.deviceId, timestamp: ts,
          signature: await sign(fremd.privateKey, `space-pay|${SPACE_WEG}|${fremd.deviceId}|${ts}`),
          gruender_public_key_jwk: fremd.publicKeyJwk,
        }),
      });
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'unknown_space', 'error');
      // Gegenprobe: es liegt danach auch wirklich nichts — sonst stünde das Haus
      // trotzdem beim Server, nur ohne Antwort.
      const nach = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE_WEG)}/subscription`, { headers: hdr(fremd) });
      assertEq(nach.status, 404, 'keine Zeile hinterlassen');
    });

    await check('B2 die beiden Gründer-Zeilen widersprechen sich nicht mehr', async () => {
      // Das Haus hat einen Anker (oben angelegt), aber keine Verzeichnis-Zeile.
      // Ein Fremder mit gültiger EIGENER Signatur — und ausreichender Stufe —
      // durfte sich damit bisher als Gründer ins Verzeichnis eintragen; danach
      // sagten die beiden Zeilen Verschiedenes.
      const ts = Date.now();
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE, name: 'Gekapert', gruender_id: fremd.deviceId, timestamp: ts,
          signature: await sign(fremd.privateKey, `register-space|${SPACE}|${fremd.deviceId}|${ts}`),
          gruender_public_key_jwk: fremd.publicKeyJwk,
        }),
      });
      assertEq(res.status, 403, 'status');
      // Und zwar MIT dieser Begründung: der Alters-Riegel (`space:publish`, FSK 16)
      // antwortet ebenfalls mit 403 und steht davor. Ohne diese Zeile wäre der
      // Fall auch dann grün, wenn die Stufe des Fremden wegfiele — und der
      // geprüfte Riegel nie berührt würde.
      assertEq((await res.json().catch(() => ({}))).error, 'nicht der Gründer dieses Raums', 'error');
      // Gegenprobe: der echte Gründer kommt weiter durch.
      const ts2 = Date.now();
      const gut = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE, name: 'Mein Haus', gruender_id: founder.deviceId, timestamp: ts2,
          signature: await sign(founder.privateKey, `register-space|${SPACE}|${founder.deviceId}|${ts2}`),
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertEq(gut.status, 200, 'echter Gründer');
    });

    await check('D5-Gegenprobe: ein ÖFFENTLICHES Haus antwortet dem Kalender-Abo sehr wohl', async () => {
      // Erst zusammen mit D5 trägt der Fall etwas: dort waren beide Antworten
      // 404, und ohne diese Gegenprobe wäre das auch grün, wenn der Weg
      // grundsätzlich nichts mehr herausgäbe. B2 hat das Haus gerade ins
      // Verzeichnis gehoben — jetzt MUSS es antworten (das Kalender-Abo ist
      // ausdrücklich anonym gedacht).
      // 2944r: abonnieren verlangt die belegte Sitzung (FSK-Untergrenze des
      // Hauses); anonym bleibt das Token — gespeichert wird nur die Stufe.
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscribe`, { method: 'POST', headers: { ...JSON_H, ...hdr(founder) }, body: '{}' });
      assertEq(res.status, 200, 'status');
      assertTrue(typeof (await res.json()).sub_token === 'string', 'Abo-Marke vergeben');
    });


    // ══ Schritt Q — POST /spaces/:id/site-renew ════════════════════════════
    //
    // Der eine Weg, der Schritt D entgangen war. Er schlug die Adress-Zeile und
    // den Gründer nach, BEVOR er den Body gelesen hatte, und antwortete dabei
    // unterschiedlich: `401` für ein Haus mit (ruhender) Adresse, `404` für eins
    // ohne und für eine Kennung, die es gar nicht gibt. Und mit einer
    // Unsinns-Signatur bestätigte er eine GERATENE Gründer-Kennung
    // (`401 invalid_signature` gegen `403 not_founder`).
    //
    // Steht hinter Block B: erst dort bekommt das Test-Haus seine
    // Verzeichnis-Zeile, und ohne die kennt der Server seinen Gründer nicht —
    // die Gegenprobe unten wäre sonst rot, ohne dass am Riegel etwas fehlt.

    const renew = async (spaceId, body) => {
      const r = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/site-renew`, {
        method: 'POST', headers: JSON_H, body: JSON.stringify(body),
      });
      return { status: r.status, text: await r.text() };
    };

    await check('Q1 ohne Nachweis: mit Adresse, ohne Adresse und gar nicht vorhanden sehen gleich aus', async () => {
      const mit = await renew(SPACE, { sender_id: fremd.deviceId });
      const ohne = await renew(UEBERGABE, { sender_id: fremd.deviceId });   // Haus ohne Adress-Zeile
      const weg = await renew(SPACE_WEG, { sender_id: fremd.deviceId });
      assertEq(mit.status, 401, 'Haus MIT Adresse');
      assertEq(ohne.status, 401, 'Haus OHNE Adresse');
      assertEq(weg.status, 401, 'Kennung gibt es nicht');
      assertEq(mit.text, ohne.text, 'gleicher Antwort-Text (mit/ohne Adresse)');
      assertEq(mit.text, weg.text, 'gleicher Antwort-Text (mit Adresse / gar nicht da)');
    });

    await check('Q2 eine Unsinns-Signatur bestätigt keine geratene Gründer-Kennung mehr', async () => {
      const ts = Date.now();
      const alsGruender = await renew(SPACE, { sender_id: founder.deviceId, signature: 'xx', timestamp: ts });
      const alsIrgendwer = await renew(SPACE, { sender_id: fremd.deviceId, signature: 'xx', timestamp: ts });
      assertEq(alsGruender.status, 401, 'geratene Kennung = echter Gründer');
      assertEq(alsIrgendwer.status, 401, 'geratene Kennung = irgendwer');
      assertEq(alsGruender.text, alsIrgendwer.text, 'gleicher Antwort-Text');
    });

    await check('Q3 nachgewiesener Fremder: fremdes Haus sieht aus wie ein nicht existierendes', async () => {
      const bauen = async (spaceId) => {
        const ts = Date.now();
        return renew(spaceId, {
          sender_id: fremd.deviceId, timestamp: ts, abgeben: false,
          signature: await sign(fremd.privateKey, `site-renew|${spaceId}|${fremd.deviceId}|${ts}|0`),
          public_key_jwk: fremd.publicKeyJwk,
        });
      };
      const fremdesHaus = await bauen(SPACE);
      const garNicht = await bauen(SPACE_WEG);
      assertEq(fremdesHaus.status, 404, 'fremdes Haus');
      assertEq(garNicht.status, 404, 'nicht existierendes Haus');
      assertEq(fremdesHaus.text, garNicht.text, 'gleicher Antwort-Text');
    });

    await check('Q4 Gegenprobe: der echte Gründer verlängert weiter', async () => {
      // Ohne diesen Fall wäre Q1–Q3 auch grün, wenn der Weg gar nichts mehr
      // täte — dann stünde die Verlängerung still und niemand merkte es.
      const ts = Date.now();
      const r = await renew(SPACE, {
        sender_id: founder.deviceId, timestamp: ts, abgeben: false,
        signature: await sign(founder.privateKey, `site-renew|${SPACE}|${founder.deviceId}|${ts}|0`),
        public_key_jwk: founder.publicKeyJwk,
      });
      assertEq(r.status, 200, 'status');
      const j = JSON.parse(r.text);
      assertEq(j.ok, true, 'ok');
      assertEq(j.slug, 'smoke-1273', 'slug');
      assertTrue(typeof j.laeuft_bis === 'string', 'neue Laufzeit gesetzt');
    });

    // ══ Schritt R — Knoten ═════════════════════════════════════════════════
    //
    // Zwei getrennte Ursachen, beide gemessen:
    //  (a) `POST /space-node/claim` nahm die Haus-Kennung auf Zuruf — ein
    //      Fremder band seinen Knoten an ein fremdes Haus (S17).
    //  (b) Der Beitritt prüfte gar nichts, und wer beigetreten war, wurde von
    //      der Zustell-Schleife ohne Erlaubnisliste bedient. Der Fan-Out gatete
    //      korrekt — der Beitritt umging ihn einfach (S12).

    // 3510al: a claim only proposes; the node's own confirm makes it. Its key per token.
    const knotenSchluessel = new Map();
    const knotenAnmelden = async () => {
      const ident = await generateIdentity();
      const marke = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
      const ts = Date.now();
      const r = await fetch(`${BASE}/space-node/announce`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          token: marke, public_key: ident.publicKeyJwk, label: 'r-knoten',
          signature: await sign(ident.privateKey, `announce|${marke}|${ts}`), timestamp: ts,
        }),
      });
      assertEq(r.status, 200, 'announce');
      knotenSchluessel.set(marke, ident.privateKey);
      return { ident, marke };
    };
    const knotenBinden = async (setzer, marke, spaceId, scopedRooms = []) => {
      const ts = Date.now();
      const r = await fetch(`${BASE}/space-node/claim`, {
        method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': setzer.deviceId },
        body: JSON.stringify({
          token: marke, space_id: spaceId, scoped_rooms: scopedRooms, label: 'r-knoten',
          claimed_by: setzer.deviceId, timestamp: ts,
          signature: await sign(setzer.privateKey, `claim|${marke}|${spaceId}|${setzer.deviceId}|${ts}`),
        }),
      });
      if (r.status !== 200) return { status: r.status, body: await r.json().catch(() => ({})) };
      const c = await confirmNodeClaim(BASE, { token: marke, spaceId, nodePrivateKey: knotenSchluessel.get(marke) });
      return { status: c.status, body: await c.json().catch(() => ({})) };
    };
    // Leitung eines Knotens: anmelden, in einen Raum beitreten, empfangen.
    const knotenLeitung = (ident, nodeId) => new Promise((fertig) => {
      const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      const zustand = { ws, joined: new Set(), denied: [], pakete: [] };
      ws.on('open', async () => {
        const ts = Date.now();
        ws.send(JSON.stringify({
          type: 'node_auth', node_id: nodeId, timestamp: ts,
          signature: await sign(ident.privateKey, `node-auth|${nodeId}|${ts}`),
        }));
      });
      ws.on('message', (m) => {
        try {
          const j = JSON.parse(m.toString());
          if (j.type === 'node_auth_ok') { fertig(zustand); return; }
          if (j.type === 'joined') zustand.joined.add(j.room);
          if (j.type === 'channel_access_denied') zustand.denied.push(`${j.space_id}:${j.channel_id}`);
          if (j.id) zustand.pakete.push(j.id);
        } catch {}
      });
      ws.on('error', () => fertig(zustand));
      setTimeout(() => fertig(zustand), 2500);
    });

    await check('R1 ein Fremder bindet keinen Knoten mehr an ein fremdes Haus', async () => {
      const { marke } = await knotenAnmelden();
      const r = await knotenBinden(fremd, marke, SPACE);
      assertEq(r.status, 403, 'status');
      // 3510s: founder and admins only — one code for every no.
      assertEq(r.body.error, 'not_space_admin', 'error');
      // Und der Knoten ist danach wirklich nicht da — sonst stünde er nur ohne
      // Antwort in der Tabelle und käme über `node_auth` doch noch herein.
      assertTrue(!r.body.node, 'kein Knoten angelegt');
    });

    await check('R2 unbekanntes Haus sieht dabei aus wie ein fremdes', async () => {
      const a = await knotenAnmelden();
      const b = await knotenAnmelden();
      const fremdesHaus = await knotenBinden(fremd, a.marke, SPACE);
      const garNicht = await knotenBinden(fremd, b.marke, SPACE_WEG);
      assertEq(fremdesHaus.status, garNicht.status, 'gleicher Status');
      assertEq(JSON.stringify(fremdesHaus.body), JSON.stringify(garNicht.body), 'gleicher Antwort-Text');
    });

    await check('R3 der Beitritts-Riegel: ein Knoten kommt nicht in ein FREMDES Haus', async () => {
      // Der Knoten gehört einem zweiten Haus, dessen Gründer `fremd` ist — auf
      // dem legitimen Weg gebaut, nicht in die Datenbank gelegt. Er darf die
      // Räume des ERSTEN Hauses nicht betreten.
      // 1525 Schritt C: über den Anker angelegt, also für den Server neu — die
      // Kennung muss an `fremd` gebunden sein.
      const SPACE2 = gebundeneHausKennung(fremd.deviceId, '1273-zweites-haus');
      const tsA = Date.now();
      const anker = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE2)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          gruender_id: fremd.deviceId, timestamp: tsA,
          signature: await sign(fremd.privateKey, `space-sub-init|${SPACE2}|${fremd.deviceId}|${tsA}`),
          gruender_public_key_jwk: fremd.publicKeyJwk,
        }),
      });
      assertEq(anker.status, 200, 'zweites Haus verankert');
      const { ident, marke } = await knotenAnmelden();
      const claim = await knotenBinden(fremd, marke, SPACE2);
      assertEq(claim.status, 200, 'Knoten am EIGENEN Haus — geht weiter');

      const leitung = await knotenLeitung(ident, claim.body.node.id);
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: `space-meta:${SPACE}` }));
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: `space-chat:${SPACE}:${KANAL}` }));
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: `space-meta:${SPACE2}` }));
      await new Promise((r) => setTimeout(r, 500));
      try { leitung.ws.close(); } catch {}
      assertTrue(!leitung.joined.has(`space-meta:${SPACE}`), 'fremde Meta-Leitung: nicht drin');
      assertTrue(!leitung.joined.has(`space-chat:${SPACE}:${KANAL}`), 'fremder Kanal: nicht drin');
      // Gegenprobe im selben Lauf: sein EIGENES Haus bekommt er weiter.
      assertTrue(leitung.joined.has(`space-meta:${SPACE2}`), 'eigene Meta-Leitung: drin');
    });

    await check('R4 der Riegel greift auch im EIGENEN Haus — Kanal-Erlaubnisliste beim Beitritt', async () => {
      // Kanal `NUR_MITGLIED` steht nur dem Mitglied offen. Ein Knoten, dessen
      // Setzer ihn nicht lesen darf, bekommt ihn im Fan-Out schon nicht — beim
      // BEITRITT bekam er ihn trotzdem, und danach lieferte ihn die
      // Zustell-Schleife aus. Genau das misst dieser Fall.
      const NUR_MITGLIED = 'ch-1273-nur-mitglied';
      const acls = [
        { channel_id: CALL_ACL_CHANNEL, reader_ids: [founder.deviceId, member.deviceId] },
        { channel_id: KANAL, reader_ids: [founder.deviceId, member.deviceId, nurKanal.deviceId] },
        { channel_id: NUR_MITGLIED, reader_ids: [member.deviceId] },
      ];
      const version = Date.now() + 1;
      const ts = Date.now();
      const r = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE, gruender_id: founder.deviceId, version, timestamp: ts, acls,
          signature: await sign(founder.privateKey, `space-channel-acl|${SPACE}|${founder.deviceId}|${version}|${await aclsHashHex(acls)}|${ts}`),
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertEq(r.status, 200, 'Allowlist publiziert');

      const { ident, marke } = await knotenAnmelden();
      const claim = await knotenBinden(founder, marke, SPACE);
      assertEq(claim.status, 200, 'Gründer bindet seinen Knoten');
      const leitung = await knotenLeitung(ident, claim.body.node.id);
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: `space-chat:${SPACE}:${NUR_MITGLIED}` }));
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: `space-chat:${SPACE}:${KANAL}` }));
      await new Promise((r) => setTimeout(r, 500));
      try { leitung.ws.close(); } catch {}
      assertTrue(!leitung.joined.has(`space-chat:${SPACE}:${NUR_MITGLIED}`), 'gesperrter Kanal: nicht drin');
      assertTrue(leitung.denied.includes(`${SPACE}:${NUR_MITGLIED}`), 'mit Begründung abgewiesen');
      // Gegenprobe: den Kanal, den sein Setzer lesen darf, bekommt er.
      assertTrue(leitung.joined.has(`space-chat:${SPACE}:${KANAL}`), 'erlaubter Kanal: drin');
    });

    await check('R5 die Erlaubnisliste zählt auch NACH dem Beitritt — beim Zustellen', async () => {
      // Der Beitritt ist eine Momentaufnahme; der Gründer publiziert die Liste
      // laufend neu. Ein Knoten, der beitritt, solange ein Kanal offen ist,
      // bliebe ohne Riegel an der Zustell-Schleife für immer drin.
      const SPAETER_ZU = 'ch-1273-spaeter-zu';
      const raum = `space-chat:${SPACE}:${SPAETER_ZU}`;
      const { ident, marke } = await knotenAnmelden();
      const claim = await knotenBinden(founder, marke, SPACE);
      assertEq(claim.status, 200, 'Knoten gebunden');
      const leitung = await knotenLeitung(ident, claim.body.node.id);
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: raum }));
      await new Promise((r) => setTimeout(r, 300));
      assertTrue(leitung.joined.has(raum), 'offener Kanal: Knoten ist drin');

      // (a) Solange der Kanal offen ist, bekommt er den Verkehr — sonst wäre
      //     (b) auch grün, wenn die Leitung gar nichts liefert.
      wsFounder.send(JSON.stringify({ type: 'join', roomId: raum }));
      await new Promise((r) => setTimeout(r, 200));
      wsFounder.send(JSON.stringify({ type: 'space_chat_msg', id: 'offen-noch', roomId: raum }));
      await new Promise((r) => setTimeout(r, 400));
      assertTrue(leitung.pakete.includes('offen-noch'), 'offener Kanal: Paket kommt an');

      // (b) Jetzt wird der Kanal beschränkt — auf jemanden, der NICHT der
      //     Setzer dieses Knotens ist. Der Knoten steckt weiter im Raum.
      const acls = [
        { channel_id: CALL_ACL_CHANNEL, reader_ids: [founder.deviceId, member.deviceId] },
        { channel_id: SPAETER_ZU, reader_ids: [member.deviceId] },
      ];
      const version = Date.now() + 2;
      const ts = Date.now();
      const r = await fetch(`${BASE}/space-channel-acl`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE, gruender_id: founder.deviceId, version, timestamp: ts, acls,
          signature: await sign(founder.privateKey, `space-channel-acl|${SPACE}|${founder.deviceId}|${version}|${await aclsHashHex(acls)}|${ts}`),
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertEq(r.status, 200, 'Kanal nachträglich beschränkt');
      wsFounder.send(JSON.stringify({ type: 'space_chat_msg', id: 'jetzt-zu', roomId: raum }));
      await new Promise((r) => setTimeout(r, 400));
      try { leitung.ws.close(); } catch {}
      assertTrue(!leitung.pakete.includes('jetzt-zu'), 'beschränkter Kanal: Paket kommt NICHT mehr an');
    });

    await check('R5b Gegenprobe: ein Raum, der KEIN Haus-Raum ist, fällt nicht unter diese Regel', async () => {
      // Der Daemon tritt seinen Zuschnitt-Räumen mit ihrem BLOSSEN Kanal-Namen
      // bei (`scoped_rooms` trägt Kanal-Kennungen, keine vollen WS-Raum-Namen).
      // Ein Riegel, der dort greift, wirft ihn aus genau seinen eigenen Räumen.
      // Genau das ist beim Bauen passiert und wurde erst vom Daemon-Prüflauf
      // gefangen — darum steht der Fall jetzt DA, wo die Regel wohnt.
      const BLANK = 'roh-kein-haus-raum';
      const { ident, marke } = await knotenAnmelden();
      const claim = await knotenBinden(founder, marke, SPACE, [BLANK]);
      assertEq(claim.status, 200, 'Knoten mit Zuschnitt gebunden');
      const leitung = await knotenLeitung(ident, claim.body.node.id);
      leitung.ws.send(JSON.stringify({ type: 'join', roomId: BLANK }));
      await new Promise((r) => setTimeout(r, 300));
      assertTrue(leitung.joined.has(BLANK), 'Knoten ist im Roh-Raum');

      const sender = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      await new Promise((r) => { sender.on('open', r); sender.on('error', r); });
      sender.send(JSON.stringify({ type: 'join', roomId: BLANK }));
      await new Promise((r) => setTimeout(r, 250));
      sender.send(JSON.stringify({ type: 'mls_application', id: 'roh-paket', room: BLANK }));
      await new Promise((r) => setTimeout(r, 400));
      try { sender.close(); } catch {}
      try { leitung.ws.close(); } catch {}
      assertTrue(leitung.pakete.includes('roh-paket'), 'und bekommt sein Paket');
    });

    await check('R6 der Gründer bekommt einen Knoten aus seinem Haus, den ein ANDERER gesetzt hat', async () => {
      // Das Binden ist zu — für die Knoten, die VORHER gesetzt wurden, ist das
      // hier der einzige Weg hinaus. Vorher durfte nur ihr Setzer widerrufen
      // (`403 not_node_claimer`), der Gründer sah sie nur.
      //
      // Der Knoten muss dafür einem ANDEREN gehören als dem, der widerruft —
      // sonst greift schon der alte Setzer-Zweig und der geprüfte Riegel wird
      // nie berührt. (Genau daran war dieser Fall beim ersten Anlauf grün,
      // obwohl der Zweig ausgebaut war.) Hergestellt wird das auf dem echten
      // Weg: `fremd` setzt einen Knoten in SEIN Haus und gibt das Haus danach
      // ab — der neue Gründer erbt einen Knoten, den er nicht gesetzt hat.
      // 1525 Schritt C: neu für den Server, also gebundene Kennung. Sie bindet an
      // `fremd` — den Gründer, der das Haus anlegt und danach abgibt. Die Bindung
      // gilt der ENTSTEHUNG; wer das Haus später führt, entscheidet der Anker.
      const SPACE3 = gebundeneHausKennung(fremd.deviceId, '1273-uebergebenes-haus');
      const tsA = Date.now();
      const anker = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE3)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          gruender_id: fremd.deviceId, timestamp: tsA,
          signature: await sign(fremd.privateKey, `space-sub-init|${SPACE3}|${fremd.deviceId}|${tsA}`),
          gruender_public_key_jwk: fremd.publicKeyJwk,
        }),
      });
      assertEq(anker.status, 200, 'Haus verankert');
      const { marke } = await knotenAnmelden();
      const claim = await knotenBinden(fremd, marke, SPACE3);
      assertEq(claim.status, 200, 'Knoten da');
      const nodeId = claim.body.node.id;

      // Haus übertragen — ab jetzt ist `founder` der Gründer, `fremd` der Setzer.
      //
      // 1617 Schritt E: über den ECHTEN Weg, den es seither gibt — Antrag,
      // Freigabe von Hand, Annahme durch den Benannten ([[6.117]]). Die frühere
      // Selbst-Abgabe (`founder-anchor`, Form `give`) ist ausgebaut; ein Test,
      // der sie weiter benutzte, führte den Wechsel gar nicht mehr herbei und
      // wäre an einer ganz anderen Stelle rot geworden.
      const tsU = Date.now();
      const antrag = await fetch(`${BASE}/space-founder-transfer-request`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE3, gruender_id: fremd.deviceId, neuer_gruender_id: founder.deviceId,
          uebergabe: {
            v: 1, space_id: SPACE3, old_founder_id: fremd.deviceId, new_founder_id: founder.deviceId,
            transferred_at: tsU,
            old_founder_identity_public_key_jwk: fremd.publicKeyJwk,
            old_founder_account_key_jwk: fremd.publicKeyJwk,
            old_founder_account_key_cert: 'cert', account_signature: 'sig',
          },
          empfaenger_name: 'Nachfolger', institution: 'Beispiel e.V.',
          email: 'kontakt@beispiel.de', begruendung: 'Uebergabe an die Nachfolge.',
          timestamp: tsU, gruender_public_key_jwk: fremd.publicKeyJwk,
          signature: await sign(fremd.privateKey,
            `space-founder-transfer-request|${SPACE3}|${fremd.deviceId}|${founder.deviceId}|${tsU}`),
        }),
      });
      assertEq(antrag.status, 200, 'Übertragung beantragt');
      const antragId = (await antrag.json()).request_id;
      const frei = await fetch(`${BASE}/admin/space-founder-transfer`, {
        method: 'POST',
        headers: { ...JSON_H, Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ request_id: antragId, aktion: 'freigeben', notiz: 'Nachweis lag vor, geprueft' }),
      });
      assertEq(frei.status, 200, 'Übertragung freigegeben');
      const tsAn = Date.now();
      const uebergabe = await fetch(`${BASE}/space-founder-transfer-accept`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: SPACE3, request_id: antragId, device_id: founder.deviceId, timestamp: tsAn,
          signature: await sign(founder.privateKey,
            `space-founder-transfer-accept|${SPACE3}|${antragId}|${founder.deviceId}|${tsAn}`),
          public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertEq(uebergabe.status, 200, 'Übertragung angenommen');
      // Ein Unbeteiligter darf weiterhin nicht — weder Setzer noch Gründer.
      const tsF = Date.now();
      const nein = await fetch(`${BASE}/space-node/${encodeURIComponent(nodeId)}`, {
        method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': member.deviceId },
        body: JSON.stringify({
          revoked_by: member.deviceId, timestamp: tsF,
          signature: await sign(member.privateKey, `revoke|${nodeId}|${member.deviceId}|${tsF}`),
        }),
      });
      assertEq(nein.status, 403, 'Unbeteiligter: 403');
      assertEq((await nein.json().catch(() => ({}))).error, 'not_node_claimer', 'error');
      // Der Gründer des Hauses darf.
      const tsG = Date.now();
      const ja = await fetch(`${BASE}/space-node/${encodeURIComponent(nodeId)}`, {
        method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': founder.deviceId },
        body: JSON.stringify({
          revoked_by: founder.deviceId, timestamp: tsG,
          signature: await sign(founder.privateKey, `revoke|${nodeId}|${founder.deviceId}|${tsG}`),
        }),
      });
      assertEq(ja.status, 200, 'Haus-Gründer: 200');
    });

    await check('E1 die alte Erben-Tabelle wird beim Start weggeworfen (Bestands-Server)', () => {
      // Der DROP ist der einzige Weg, auf dem der Rest einer Bestands-Datenbank
      // wirklich verschwindet. Ohne ihn stünde dort für immer die Geräte-Kennung
      // eines gelöschten Gründer-Kontos, ohne Leser und ohne Frist (**R6**).
      assertEq(bestandsZeilen, 1, 'Anker der Messung: die Zeile stand vor dem Start da');
      const lesen = new Database(TEST_DB, { readonly: true });
      try {
        const tab = lesen.prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='space_founder_deleted'`).all();
        assertEq(tab.length, 0, 'die Tabelle ist weg');
        // Gegenprobe: der Blick funktioniert überhaupt — eine Tabelle, die es
        // sicher gibt, wird gefunden. Sonst wäre die Null oben auch dann wahr,
        // wenn die Abfrage ins Leere liefe.
        const gegen = lesen.prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='space_subscriptions'`).all();
        assertEq(gegen.length, 1, 'Gegenprobe: eine bestehende Tabelle wird gefunden');
      } finally { lesen.close(); }
    });

    // 1617 Schritt E: Hier stand Schritt V — „übersprungen" ist nicht „nichts in
    // Übergabe". Die Unterscheidung hing an `GET /spaces/founder-deletion-status`
    // und daran, dass ein Client aus einer leeren Antwort seinen lokalen
    // Übergabe-Stand löschte. Beides gibt es nicht mehr: kein Endpunkt, kein
    // Übergabe-Stand, keine Erbfolge.
    //
    // Der GEDANKE dahinter bleibt richtig und steht anderswo weiter unter Beweis:
    // eine Abwesenheit ist keine Entwarnung. Wer ihn hier sucht, findet ihn in
    // den übrigen Fällen dieses Laufs, die alle nach demselben Muster gebaut
    // sind — Fremder, ohne Nachweis, Gründer, und jedes Mal die Gegenprobe am
    // Berechtigten.

  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    checksFail++;
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} Prüfungen bestanden, ${checksFail} fehlgeschlagen.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => { console.error('Lauf abgestürzt:', err); process.exit(2); });
