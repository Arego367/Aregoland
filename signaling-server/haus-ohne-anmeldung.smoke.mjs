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
//     Gründer-Kennung heraus.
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
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { online } from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-haus-ohne-anmeldung-smoke.db';
const TEST_PORT = await smokePort();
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

const SPACE     = 'space-1273-haus';
const SPACE_WEG = 'space-1273-gibt-es-nicht';
const UEBERGABE = 'space-1273-uebergabe';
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
    CREATE TABLE IF NOT EXISTS space_founder_deleted (
      space_id TEXT PRIMARY KEY, old_founder_id TEXT NOT NULL, founder_deleted_at TEXT NOT NULL,
      grace_ends_at TEXT NOT NULL, current_heir_index INTEGER NOT NULL DEFAULT 0,
      current_heir_window_ends_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'awaiting_heir',
      resolved_at TEXT DEFAULT NULL, resolved_by TEXT DEFAULT NULL, reason TEXT NOT NULL DEFAULT 'unpaid'
    );
    CREATE TABLE IF NOT EXISTS space_subscriptions (
      space_id TEXT PRIMARY KEY, gruender_id TEXT NOT NULL, paid_until TEXT DEFAULT NULL,
      auto_renew INTEGER NOT NULL DEFAULT 1, pay_status TEXT NOT NULL DEFAULT 'trial',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  const now = new Date().toISOString();
  const spaeter = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  seed.prepare(`INSERT INTO public_space_urls (slug, space_id, granted_at, granted_by, impressum_name, impressum_address, impressum_contact)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('smoke-1273', SPACE, now, 'hand', 'Test', 'Teststrasse 1', 'test@example.org');
  // Das Haus in Übergabe braucht eine Anker-Zeile, sonst kennt der Server
  // seinen Gründer nicht und die Zugehörigkeits-Frage fiele schon daran.
  seed.prepare(`INSERT INTO space_subscriptions (space_id, gruender_id, pay_status, created_at, updated_at)
                VALUES (?, ?, 'active', ?, ?)`).run(UEBERGABE, founder.deviceId, now, now);
  seed.prepare(`INSERT INTO space_founder_deleted (space_id, old_founder_id, founder_deleted_at, grace_ends_at, current_heir_index, current_heir_window_ends_at, status, reason)
                VALUES (?, ?, ?, ?, 0, ?, 'awaiting_heir', 'unpaid')`)
    .run(UEBERGABE, founder.deviceId, now, spaeter, spaeter);
  seed.close();
}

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
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18, [fremd.deviceId]: 18 }),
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
        if (authFrame) ws.send(JSON.stringify(authFrame));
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
    const signierterAuth = async (who) => {
      const ts = Date.now().toString();
      return {
        type: 'auth', deviceId: who.deviceId, publicKeyJwk: who.publicKeyJwk,
        signature: await sign(who.privateKey, who.deviceId + 'auth' + ts), timestamp: ts,
      };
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
      const r = await versuchBeitritt(`space-chat:${SPACE}:${KANAL}`, await signierterAuth(member));
      assertEq(r.joined, true, 'beigetreten');
    });

    await check('A5 die Kanal-Erlaubnisliste greift jetzt wirklich — Nicht-Leser wird abgewiesen', async () => {
      // Vorher war das der eigentliche Schaden: dieselbe Person kam anonym HINEIN
      // (A1) und nachgewiesen nicht. Der Riegel bestrafte also den Ehrlichen.
      const r = await versuchBeitritt(`space-chat:${SPACE}:${KANAL}`, await signierterAuth(fremd));
      assertEq(r.joined, false, 'nicht beigetreten');
      assertEq(r.denied, true, 'channel_access_denied');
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
      abgewiesen.send(JSON.stringify(await signierterAuth(fremd)));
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
      gut.send(JSON.stringify(await signierterAuth(member)));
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
      const { node } = await claim.json();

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

    await check('D4 Übergabe: die alte Gründer-Kennung bekommt nur, wer zum Haus gehört', async () => {
      const q = `?space_ids=${encodeURIComponent(UEBERGABE)}`;
      const hole = async (h) => {
        const r = await fetch(`${BASE}/spaces/founder-deletion-status${q}`, h ? { headers: h } : undefined);
        assertEq(r.status, 200, 'status');
        const j = await r.json();
        // `?? {}` würde eine geänderte Antwort-Form (Fehler statt Ergebnis) in
        // ein bestandenes „nichts gefunden" verwandeln.
        assertTrue(j && typeof j.deletions === 'object' && j.deletions !== null, 'Feld `deletions` vorhanden');
        return j;
      };
      const ohne = await hole(null);
      const fremdSicht = await hole(hdr(fremd));
      const gut = await hole(hdr(founder));
      assertEq(Object.keys(ohne.deletions ?? {}).length, 0, 'ohne Nachweis');
      assertEq(Object.keys(fremdSicht.deletions ?? {}).length, 0, 'Fremder');
      assertEq(Object.keys(gut.deletions ?? {}).length, 1, 'Gründer sieht seine Übergabe');
      assertEq(gut.deletions[UEBERGABE].old_founder_id, founder.deviceId, 'old_founder_id');
    });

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
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(SPACE)}/subscribe`, { method: 'POST', headers: JSON_H, body: '{}' });
      assertEq(res.status, 200, 'status');
      assertTrue(typeof (await res.json()).sub_token === 'string', 'Abo-Marke vergeben');
    });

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
