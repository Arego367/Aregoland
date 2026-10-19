// Smoke-Test 1057c — FSK-Stufen an Funktionen, server-seitig durchgesetzt.
//
// Der Katalog (FSK_REQUIRED in server.js) ordnet jeder Funktion eine Stufe zu.
// Dieser Test prüft die Stellen, an denen der SERVER sie durchsetzt — also dort,
// wo er ohnehin vermittelt. Bei E2E/P2P (Chat, Kalender, Kreis, Tagebuch) gibt es
// keinen Aufruf zu verweigern; dort sitzt der Riegel beim Empfänger und wird hier
// bewusst nicht geprüft.
//
// Geprüft wird je Funktion beides: zu niedrige Stufe → abgewiesen, ausreichende
// Stufe → durchgelassen. Ein Test, der nur das Abweisen prüft, wäre auch mit einem
// generell kaputten Endpunkt grün.
//
//   0. Haus gründen (POST /spaces/:id/subscription,
//      POST /invite, POST /invite/heartbeat)        — 16; die Erneuerung des
//      EIGENEN Hauses auch darunter (2942bb)
//   1. Haus veröffentlichen (POST /spaces)          — 16
//   2. Beitrittsanfrage (POST /join-request)        — Stufe des Hauses,
//      und ab 1129a zusätzlich: unter FSK 12 gar nicht allein
//   3. Haus-Verkehr / Bestand (POST /space-sync)    — Stufe des Hauses
//   4. (Verzeichnis-Suche — mit dem Personen-Verzeichnis entfallen, 2952jl)
//   5. Anfragen von Nicht-Kontakten annehmen        — 12 (nur EINschalten, 2952jn)
//   6. Kontakt-Code registrieren (POST /code)       — 0 (QR zeigen),
//      und derselbe Code durchsagbar/teilbar        — 12
//   7. Kontakt-Code einlösen (GET /code/:c)         — 0 mit Anwesenheits-
//      Nachweis (vor Ort gescannt), sonst           — 16
//   8. Nest-Code (derselbe Endpunkt)                — ungegated (Stufe 0)
//   9. AL-ID wechseln (POST /identity/change-al-id) — 12
//  10. Zweitgerät koppeln (POST /identity/link)     — bewusst OFFEN, siehe dort
//
// 1349e — Gegenproben vor dem Eintragen, gemessen (jeder Mutant vorher im Baum
// nachgewiesen, sonst waere „gruen" nur ein nicht angekommener Mutant):
//   Nachweis wird nie geprueft (immer wahr)            -> 7 von 53 rot
//   `qr_only` wird nie gesetzt                         -> 4 rot
//   Scan traegt wieder 16 (DER Rueckfall aus 1349d)    -> 3 rot
//   Abgewiesener Versuch verbrennt den Code            -> 2 rot
//   Registrieren wieder erst ab 12                     -> 5 rot
//   Nachweis wird gegen sich selbst geprueft           -> 7 rot
// Gegen den heilen Stand 6 Laeufe hintereinander: 318 von 318 gruen, kein Flaky.
// ~12 s je Lauf. Deterministisch: eigener Server-Subprozess, eigene DB, eigener
// Port, kein WebRTC.
//
// NICHT hier gemessen und darum anderswo abgesichert: der NACHLADE-Weg aus der
// DB. Faellt `presence`/`qr_only` dort aus dem SELECT, bleibt dieser Lauf
// vollstaendig gruen (gemessen: 53 von 53) — er startet den Server nie neu. Der
// Fall steht in `pairing-code-persistence.smoke.mjs` und faellt dort um.
//
// Lauf: `node signaling-server/fsk-feature-gates.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, online, signIdentityLink, signAlIdChange,
  signInviteCreate, signInviteHeartbeat,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-feature-gates-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// 1133h: Ein Haus mit LÜCKE ({0,6,12}) — das Kinder-Haus, das ein Erwachsener
// nicht findet. Nur an so einem trennen sich die beiden Türen; bei jeder nach
// oben geschlossenen Menge liefern Fenster und Untergrenze dasselbe Ergebnis.

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

const JSON_H = { 'Content-Type': 'application/json' };

async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function signCanonical(identity, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

/**
 * 1157: Beitrittsanfrage mit Eigentümer-Nachweis über `user_id`. Ohne ihn weist
 * der Server mit 401 ab — vorher konnte jeder im Namen eines Fremden eine
 * Anfrage anlegen und sich selbst als Gründer eintragen.
 */
async function joinRequest(ident, spaceId, gruenderId, headers = {}) {
  const timestamp = Date.now();
  const signature = await signCanonical(ident, `join-request|${ident.id}|${spaceId}|${gruenderId}|${timestamp}`);
  return post('/join-request', {
    user_id: ident.id, space_id: spaceId, gruender_id: gruenderId,
    signature, timestamp, user_public_key_jwk: ident.jwk,
  }, headers);
}

async function registerSpace(founder, spaceId, fsk) {
  const timestamp = Date.now();
  const signature = await signCanonical(founder, `register-space|${spaceId}|${founder.id}|${timestamp}`);
  return post('/spaces', {
    space_id: spaceId, name: 'Gate-Haus', beschreibung: 'Test', sprache: 'de',
    tags: ['test'], mitgliederzahl: 1, gruender_id: founder.id,
    fsk, timestamp, signature, gruender_public_key_jwk: founder.jwk,
  });
}

// Der Kontakt-Kurzcode trägt `v: 1`, der Nest-Code `v: "nest1"` — daran hält der
// Server die beiden auseinander (isNestRendezvousPayload).
function contactPayload(identity) {
  return Buffer.from(JSON.stringify({
    v: 1, deviceId: identity.id, displayName: '', publicKeyJwk: identity.jwk,
    exp: Date.now() + 300_000, n: 'abc',
  })).toString('base64');
}
function nestPayload(identity) {
  return Buffer.from(JSON.stringify({
    v: 'nest1', deviceId: identity.id, publicKeyJwk: identity.jwk,
  })).toString('base64');
}

// Identitäten VOR dem Server-Start: ihre IDs müssen in die Hand-Freischalt-Liste,
// die der Server beim Start einliest.
const adult = await makeChildIdentity();       // FSK 18 — darf alles
const teen = await makeChildIdentity();        // FSK 12 — Kurzcode zeigen, AL-ID wechseln
const kid = await makeChildIdentity();         // FSK 6  — fast nichts
// 1714et: `space:create` steht auf 16. `teen` (12) darf seitdem NICHT mehr
// gründen; dieser hier ist der, der es darf, ohne 18 zu sein — und sein Haus
// beginnt trotzdem auf {18}, weil ein Haus die Stufe seines Gründers nicht erbt.
const sechzehn = await makeChildIdentity();    // FSK 16 — darf gründen
// 1133h: ein zweiter Erwachsener, der NICHT Gründer ist — er steht für den
// Verwalter, der im Kinder-Haus seines Kindes mit drin sitzt.
const guardian = await makeChildIdentity();    // FSK 18 — Mitglied im Kinder-Haus
const kidSecondDevice = await makeChildIdentity();

// 1525 Schritt C: Diese drei Haeuser entstehen ueber den Anker, sind fuer den
// Server also neu — ihre Kennung muss an den jeweiligen Gruender gebunden sein.
// Je EINE Konstante, weil jede an zwei Stellen gebraucht wird und ein zweiter
// Aufruf eine andere Zufalls-Kennung ergaebe.
const KID_GEGRUENDET = gebundeneHausKennung(kid.id, 'kid-gegruendet');
const TEEN_GEGRUENDET = gebundeneHausKennung(teen.id, 'teen-gegruendet');
const ADULT_GEGRUENDET = gebundeneHausKennung(adult.id, 'adult-gegruendet');
const SECHZEHN_GEGRUENDET = gebundeneHausKennung(sechzehn.id, 'sechzehn-gegruendet');
// 2942bb: not in AREGOLAND_ACCOUNT_FSK — its level comes from /fsk/self-set, so it can drop.
const ehemals16 = await makeChildIdentity();
const EHEMALS16_HAUS = gebundeneHausKennung(ehemals16.id, 'ehemals16-haus');
const EHEMALS16_NEU = gebundeneHausKennung(ehemals16.id, 'ehemals16-neu');

// 1525 Schritt C: Die Kennung eines dem Server noch UNBEKANNTEN Hauses muss an
// seinen Gruender gebunden sein. Sie steht darum hier, NACH den Identitaeten —
// vorher gab es den Gruender noch nicht, aus dem sie sich rechnet.
const ADULT_SPACE = gebundeneHausKennung(adult.id, 'fsk-gates-adult');
const KID_SPACE = gebundeneHausKennung(adult.id, 'fsk-gates-kid');
const GAP_SPACE = gebundeneHausKennung(adult.id, 'fsk-gates-gap');
const nestDevice = await makeChildIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({
      [adult.id]: 18,
      [teen.id]: 12,
      [kid.id]: 6,
      [sechzehn.id]: 16,
      [guardian.id]: 18,
    }),
    // Das Kinder-Haus darf legitim auf FSK 6 (sonst hebt der Schutz-Boden es auf 18).
    // 1133h: GAP_SPACE bekommt die Lücken-Form — genau die Menge, die ein
    // Erwachsener nicht mehr sehen darf.
    AREGOLAND_FSK_APPROVALS: JSON.stringify({ [KID_SPACE]: 6, [GAP_SPACE]: [0, 6, 12] }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

const sockets = [];
const tokens = {};

async function bringOnline(identity, label) {
  sockets.push(await online(TEST_PORT, identity, {
    onAuthOk: (msg) => { tokens[label] = msg.session_token; },
  }));
}

async function run() {
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    await bringOnline(adult, 'adult');
    await bringOnline(teen, 'teen');
    await bringOnline(kid, 'kid');
    await bringOnline(sechzehn, 'sechzehn');
    await bringOnline(ehemals16, 'ehemals16');
    await bringOnline(guardian, 'guardian');
    assertTrue(!!tokens.adult && !!tokens.teen && !!tokens.kid, 'Session-Tokens ausgestellt');

    // ── 0) Haus gründen — 16 (1130a, Zahl seit 1714et) ───────────────────────
    // Der Anker ist der eine Aufruf, den JEDES eigene Haus geht — auch eins,
    // das nie in der Suche steht. Vor 1130a stand die Stufe allein in der
    // Oberfläche, ein veränderter Client kam also durch.
    //
    // Die Zahl hat sich zweimal bewegt: 18 → 12 (1133j, weil es den frei
    // weiterreichbaren Kurzcode für ein Haus unter FSK 16 seit 1133i nicht mehr
    // gibt), dann 12 → 16 (1714et). Die zweite Bewegung kommt NICHT aus einer
    // Risiko-Abwägung, sondern aus dem Gegenstand — Aras: „daraus wurde Kreis und
    // das hier geblieben, was mit Unternehmen usw. mehr zu tun hat. … lassen wir
    // es für FSK 16."
    //
    // Geprüft wird an der heutigen Schwelle, und zwar von BEIDEN Seiten: 16 kommt
    // durch, 12 nicht mehr. Der 12er-Fall ist wichtiger als er aussieht — er war
    // bis 1714et der „kommt durch"-Fall, und wer die Schwelle wieder senkt, ohne
    // ihn anzufassen, bekommt hier ein grünes Ergebnis für den alten Zustand.
    async function initSubscription(founder, spaceId) {
      const timestamp = Date.now();
      const signature = await signCanonical(founder, `space-sub-init|${spaceId}|${founder.id}|${timestamp}`);
      return post(`/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        gruender_id: founder.id, signature, timestamp, gruender_public_key_jwk: founder.jwk,
      });
    }

    await check('Haus gründen: FSK 6 bekommt keinen Anker', async () => {
      const { status, json } = await initSubscription(kid, KID_GEGRUENDET);
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
      assertEq(json?.required, 16, 'geforderte Stufe');
    });

    // 1714et: Die Tür, die 1133j aufgemacht hat, ist wieder zu. Bis dahin stand
    // hier „FSK 12 bekommt den Anker" — genau die Erwartung, die heute grün wäre,
    // wenn jemand die Schwelle zurückdreht.
    await check('Haus gründen: FSK 12 bekommt KEINEN Anker mehr (1714et)', async () => {
      const { status, json } = await initSubscription(teen, TEEN_GEGRUENDET);
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
      assertEq(json?.required, 16, 'geforderte Stufe');
    });

    // Und die andere Seite der Schwelle. Hier greift auch die zweite Hälfte von
    // 1714et: der Anker schreibt die Stufe des Gründers NICHT mehr ins Haus
    // (1133g ist ausgebaut). Ein Sechzehnjähriger bekommt darum ein 18er-Haus —
    // Aras: „wir geben keine kleinere Stufe nur weil er selber kleiner ist."
    await check('Haus gründen: FSK 16 bekommt den Anker, das Haus beginnt auf {18}', async () => {
      const { status, json } = await initSubscription(sechzehn, SECHZEHN_GEGRUENDET);
      assertEq(status, 200, 'status');
      assertTrue(!!json?.al_id, 'AL-H-ID vergeben');
      assertEq(JSON.stringify(json?.fsk_levels ?? null), '[18]', 'Haus erbt die Stufe des Gründers NICHT');
    });

    // Kein Nebeneffekt: der abgewiesene Versuch darf weder eine Abo-Zeile noch
    // eine AL-H-ID hinterlassen haben — sonst stünde das Haus trotzdem beim
    // Server, nur ohne Antwort.
    await check('Haus gründen: der abgewiesene Versuch hinterlässt nichts', async () => {
      // 1273 Schritt D: Der Lese-Weg verlangt einen Sitzungs-Nachweis. Gefragt
      // wird mit dem Nachweis DES KINDES — es wäre der Gründer, wenn der Versuch
      // etwas hinterlassen hätte. Sein 404 heißt darum weiterhin „es gibt hier
      // keine Zeile", nicht „du darfst nicht fragen".
      const r = await fetch(`${BASE}/spaces/space-kid-gegruendet/subscription`,
        { headers: { 'x-session-token': tokens.kid ?? '' } });
      assertEq(r.status, 404, 'status');
    });

    await check('Haus gründen: FSK 18 bekommt den Anker', async () => {
      const { status, json } = await initSubscription(adult, ADULT_GEGRUENDET);
      assertEq(status, 200, 'status');
      assertTrue(!!json?.al_id, 'AL-H-ID vergeben');
    });

    // 2942bb: „kein Bestandsschutz" guards FOUNDING, not the founder's own
    // house. Founded at 16, then the level drops to 12 („Deine Stufe"): the
    // renewal of HIS house still goes through (same AL-H id), a NEW house is
    // refused as before.
    await check('Haus gründen: Gründer unter 16 erneuert SEIN Haus, gründet kein neues (2942bb)', async () => {
      const setLevel = async (level) => {
        const timestamp = Date.now();
        const signature = await signCanonical(ehemals16, ehemals16.id + 'fsk_self_set' + level + timestamp);
        return post('/fsk/self-set', { device_id: ehemals16.id, fsk_level: level, signature, timestamp, public_key_jwk: ehemals16.jwk });
      };
      assertEq((await setLevel(16)).status, 200, 'Stufe 16 gesetzt');
      const first = await initSubscription(ehemals16, EHEMALS16_HAUS);
      assertEq(first.status, 200, 'gegründet bei 16');
      assertEq((await setLevel(12)).status, 200, 'Stufe auf 12 gesenkt');
      const renewal = await initSubscription(ehemals16, EHEMALS16_HAUS);
      assertEq(renewal.status, 200, 'Erneuerung des eigenen Hauses bei 12');
      assertEq(renewal.json?.al_id, first.json?.al_id, 'dieselbe AL-H-ID');
      const fresh = await initSubscription(ehemals16, EHEMALS16_NEU);
      assertEq(fresh.status, 403, 'neues Haus bei 12 abgewiesen');
      assertEq(fresh.json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
    });

    // Die Einladungscodes waren der GRUND für die frühere 18 (Katalog, Abschnitt
    // Haus): ein frei weiterreichbarer Code ist ein offener Kontakt-Weg zu
    // Fremden. 1137: Der Eigentümer-Nachweis sitzt VOR dem Alters-Riegel — diese
    // Aufrufe sind darum gültig signiert, sonst käme 401 statt des geprüften 403.
    await check('Einladungscode: FSK 6 abgewiesen', async () => {
      const { status, json } = await post('/invite',
        await signInviteCreate(kid, KID_GEGRUENDET, { role: 'guest', code: 'KKK222' }));
      assertEq(status, 403, 'status');
      assertEq(json?.required, 16, 'geforderte Stufe');
    });

    // 1714et: **Die Zusicherung ist dieselbe, der Riegel dahinter ein anderer.**
    // Bis dahin stand hier „FSK 12 bekommt nur den Vor-Ort-QR (1133i)" — der
    // Zwölfjährige durfte einladen und wurde erst von der zweiten Bedingung im
    // Endpunkt gestoppt (`getAccountFsk(founderId) < 16`, Antwort `400 qr_only`).
    // Seit `space:create` auf 16 steht, kommt er gar nicht mehr so weit: der
    // Alters-Riegel eine Zeile höher weist ihn ab, und zwar strenger — nicht „nur
    // der QR", sondern nichts.
    //
    // Die alte Erwartung (400) wäre heute genau dann grün, wenn jemand die
    // Schwelle senkt und dabei den unteren Riegel mit ausbaut. Die zweite
    // Bedingung bleibt trotzdem stehen und ist von außen nicht mehr messbar —
    // Begründung im Endpunkt (**S12**).
    await check('Einladungscode: FSK 12 kommt gar nicht mehr bis zum QR-Riegel (1714et)', async () => {
      const { status, json } = await post('/invite',
        await signInviteCreate(teen, TEEN_GEGRUENDET, { role: 'guest', code: 'TTT222' }));
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Grund');
      assertEq(json?.feature, 'space:create', 'am Merkmal space:create');
    });

    await check('Einladungscode: abgewiesener Code ist nicht einlösbar', async () => {
      // 2945t: the lookup needs a proven session; an anonymous one gets 401.
      const r = await fetch(`${BASE}/invite/TTT222`, { headers: { 'x-session-token': tokens.adult } });
      assertEq(r.status, 404, 'status');
    });

    await check('Einladungscode: FSK 18 erlaubt', async () => {
      const { status } = await post('/invite',
        await signInviteCreate(adult, ADULT_GEGRUENDET, { role: 'guest', code: 'AAA777' }));
      assertEq(status, 200, 'status');
    });

    // Bestand: ein Code, der vor dem Riegel entstanden ist, hält sich nicht per
    // Heartbeat am Leben — er fällt nach 3 Tagen aus der Nachschlage-Abfrage.
    await check('Code-Heartbeat: FSK 6 abgewiesen', async () => {
      const { status, json } = await post('/invite/heartbeat', await signInviteHeartbeat(kid));
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
    });

    await check('Code-Heartbeat: FSK 18 erlaubt', async () => {
      const { status } = await post('/invite/heartbeat', await signInviteHeartbeat(adult));
      assertEq(status, 200, 'status');
    });

    // ── 1) Haus veröffentlichen — 16 ─────────────────────────────────────────
    await check('Haus veröffentlichen: FSK 12 abgewiesen', async () => {
      const { status, json } = await registerSpace(teen, 'space-teenversuch', 18);
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
      assertEq(json?.required, 16, 'geforderte Stufe');
    });

    await check('Haus veröffentlichen: FSK 18 durchgelassen', async () => {
      const { status } = await registerSpace(adult, ADULT_SPACE, 18);
      assertEq(status, 200, 'status');
    });

    await check('Kinder-Haus (FSK 6) vom Erwachsenen angelegt', async () => {
      const { status, json } = await registerSpace(adult, KID_SPACE, 6);
      assertEq(status, 200, 'status');
      assertEq(json?.fsk, 6, 'effektive Haus-Stufe');
    });

    // ── 2) Beitrittsanfrage — Stufe des Hauses ───────────────────────────────
    await check('Beitritt: FSK-6-Konto klopft NICHT an einem 18er-Haus an', async () => {
      const { status, json } = await joinRequest(kid, ADULT_SPACE, adult.id, { 'x-session-token': tokens.kid });
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
    });

    // 1129a: Die Stufe reicht — der eigene Weg ist trotzdem zu. Unter FSK 12
    // entscheidet der Verwalter über den Beitritt (Aras 1104t); ohne Verwalter
    // gibt es niemanden, der zustimmen könnte. Der Beitritt eines Kindes
    // entsteht nur noch über `/child-settings/approve-space-join` — geprüft in
    // `space-join-guardian.smoke.mjs`.
    await check('Beitritt: FSK-6-Konto kommt auch ans 6er-Haus nicht allein', async () => {
      const { status, json } = await joinRequest(kid, KID_SPACE, adult.id, { 'x-session-token': tokens.kid });
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'join_no_guardian', 'Fehlergrund');
    });

    // Positiv-Fall, damit der Endpunkt nicht einfach generell kaputt sein kann:
    // ab FSK 12 tritt jeder selbst bei (hier der Erwachsene am eigenen Haus).
    await check('Beitritt: FSK-18-Konto tritt selbst bei', async () => {
      const { status } = await joinRequest(adult, KID_SPACE, adult.id, { 'x-session-token': tokens.adult });
      assertEq(status, 200, 'status');
    });

    // Der Riegel hängt an der Stufe, nicht am Sitzungs-Ausweis: auch ohne Token
    // wird die Stufe der genannten ID geprüft (mit ihr käme das Konto ja ins
    // Haus). 1157: Der Eigentümer-Nachweis über `user_id` muss trotzdem dabei
    // sein — „ohne Ausweis" heißt hier ohne Sitzungs-Token, nicht ohne Nachweis.
    await check('Beitritt: auch ohne Sitzungs-Token greift die Stufe der genannten ID', async () => {
      const { status, json } = await joinRequest(kid, ADULT_SPACE, adult.id);
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
    });

    // ── 3) Haus-Verkehr / Bestand — Stufe des Hauses ─────────────────────────
    // 2945ai (Aras 2943af): wer im Haus ist, bleibt drin — auch unter dessen
    // Stufe (das Kind, das sein Verwalter hineingebracht hat). Die Stufe sperrt
    // nur das Finden und das Hineinkommen, nicht den Haus-Verkehr.
    await check('2945ai: FSK-6-Konto synct im 18er-Haus weiter', async () => {
      const { status } = await post('/space-sync', {
        target_user_id: adult.id, space_id: ADULT_SPACE, enc: 'opaker-envelope',
      }, { 'x-session-token': tokens.kid });
      assertEq(status, 200, 'status');
    });

    await check('Bestand: dasselbe Konto synct im 6er-Haus weiter', async () => {
      const { status } = await post('/space-sync', {
        target_user_id: adult.id, space_id: KID_SPACE, enc: 'opaker-envelope',
      }, { 'x-session-token': tokens.kid });
      assertEq(status, 200, 'status');
    });

    await check('Bestand: Erwachsener synct im 18er-Haus', async () => {
      const { status } = await post('/space-sync', {
        target_user_id: kid.id, space_id: ADULT_SPACE, enc: 'opaker-envelope',
      }, { 'x-session-token': tokens.adult });
      assertEq(status, 200, 'status');
    });

    // ── 3b) 1133h: Sperre nach oben — Eintritt vs. Verkehr ───────────────────
    // Am Haus mit LÜCKE trennen sich die beiden Türen. Erst muss das Haus stehen:
    // veröffentlichen darf nur der Erwachsene (space:publish = 16).
    await check('1133h: Kinder-Haus mit Lücke steht', async () => {
      const { status, json } = await registerSpace(adult, GAP_SPACE, 6);
      assertEq(status, 200, 'status');
      assertEq(JSON.stringify(json?.fsk_levels), JSON.stringify([0, 6, 12]), 'fsk_levels');
    });

    // Die Sperre nach oben: wer über der Menge steht, klopft gar nicht erst an.
    await check('1133h: Eintritt — Erwachsener wird am Kinder-Haus abgewiesen', async () => {
      const { status, json } = await joinRequest(guardian, GAP_SPACE, adult.id, { 'x-session-token': tokens.guardian });
      assertEq(status, 403, 'status');
      assertEq(json?.error, 'fsk_zu_niedrig', 'Fehlergrund');
    });

    // Gegenprobe, damit die Tür nicht einfach generell zu ist: FSK 12 steht in
    // der Menge und kommt durch.
    await check('1133h: Eintritt — FSK 12 kommt am Kinder-Haus durch', async () => {
      const { status } = await joinRequest(teen, GAP_SPACE, adult.id, { 'x-session-token': tokens.teen });
      assertEq(status, 200, 'status');
    });

    // DIE Mitglieds-Falle aus 1133 Schritt H: derselbe Erwachsene, der eben
    // abgewiesen wurde, ist als Verwalter im Haus seines Kindes drin. Nähme die
    // Sperre nach oben ihm hier den Sync, wäre das Haus für ihn tot — und mit dem
    // Sync ginge auch das Melden (`reports` reist im Sync-Payload).
    await check('1133h: Verkehr — derselbe Erwachsene behält den Sync', async () => {
      const { status } = await post('/space-sync', {
        target_user_id: adult.id, space_id: GAP_SPACE, enc: 'opaker-envelope',
      }, { 'x-session-token': tokens.guardian });
      assertEq(status, 200, 'status');
    });

    // Ein privates Haus kennt der Server nicht — dort gibt es keine Stufe zu
    // prüfen (S2). Es darf NICHT vorsorglich gesperrt werden.
    await check('Privates Haus: kein erfundener Riegel', async () => {
      const { status } = await post('/space-sync', {
        target_user_id: adult.id, space_id: 'space-privat-unbekannt', enc: 'opaker-envelope',
      }, { 'x-session-token': tokens.kid });
      assertEq(status, 200, 'status');
    });

    // ── 5) Anfragen von Nicht-Kontakten — 12, nur EINschalten (2952jn) ──────
    // „Anfragen erlauben“ gehört jedem, der seine Kontakte selbst bestimmt
    // (ab 12, ohne EUDI-Riegel). Unter 12 gehen die Anfragen an den Verwalter.
    async function setPolicy(identity, accept) {
      const timestamp = Date.now();
      const signature = await signCanonical(
        identity, `contact-request-policy|${identity.id}|${accept ? 1 : 0}|${timestamp}`,
      );
      return post('/contact-request-policy', {
        deviceId: identity.id, accept, signature, timestamp, publicKeyJwk: identity.jwk,
      });
    }
    async function getPolicy(identity) {
      const ts = String(Date.now());
      const sig = await signCanonical(identity, `contact-request-policy|${identity.id}|${ts}`);
      // 2955br: the proof travels in headers only (2955cq).
      const r = await fetch(`${BASE}/contact-request-policy/${encodeURIComponent(identity.id)}`, {
        headers: { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': ts, 'x-aregoland-pubkey': JSON.stringify(identity.jwk) },
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    }

    // 2943bv (Aras): from 12 strangers are off until the person switches on;
    // below 12 the default stays on (the guardian way starts at the intake).
    await check('Anfragen: ohne eigene Wahl steht der Schalter ab 12 auf AUS (Vorgabe, 2943bv)', async () => {
      const { status, json } = await getPolicy(teen);
      assertEq(status, 200, 'status');
      assertEq(json?.accept, false, 'accept');
    });
    await check('Anfragen: ohne eigene Wahl unter 12 AN (Verwalter-Weg, 2943bv)', async () => {
      const { status, json } = await getPolicy(kid);
      assertEq(status, 200, 'status');
      assertEq(json?.accept, true, 'accept');
    });

    await check('Anfragen: EINschalten bei FSK 6 abgewiesen', async () => {
      const { status, json } = await setPolicy(kid, true);
      assertEq(status, 403, 'status');
      assertEq(json?.required, 12, 'geforderte Stufe');
    });

    // Ausschalten muss auf JEDER Stufe gehen — sonst säße ein herabgestuftes
    // Konto für immer offen fest.
    await check('Anfragen: AUSschalten bei FSK 6 erlaubt', async () => {
      const { status } = await setPolicy(kid, false);
      assertEq(status, 200, 'status');
    });

    await check('Anfragen: AUS und wieder EIN bei FSK 12 erlaubt, GET zeigt den Stand', async () => {
      assertEq((await setPolicy(teen, false)).status, 200, 'aus');
      assertEq((await getPolicy(teen)).json?.accept, false, 'GET nach aus');
      assertEq((await setPolicy(teen, true)).status, 200, 'ein');
      assertEq((await getPolicy(teen)).json?.accept, true, 'GET nach ein');
    });

    await check('Anfragen: EINschalten bei FSK 18 erlaubt', async () => {
      const { status } = await setPolicy(adult, true);
      assertEq(status, 200, 'status');
    });

    // ── 6/7/8) Kontakt-Code — zeigen 0/12, einlösen 0/16, Nest ungegated ─────
    //
    // 1349e: Hier hängt der ganze Vor-Ort-Weg. Bis dahin lag auf ZEIGEN 12 und
    // auf EINLÖSEN 16, und beide Wege riefen denselben Endpunkt gleich auf —
    // ein Konto zwischen 6 und 16 kam damit an gar keinen Kontakt (1349d).
    // Jetzt trennt der Anwesenheits-Nachweis aus dem QR die beiden.
    let kidPresence = '';
    await check('QR zeigen: FSK 6 erlaubt (nur das Bild)', async () => {
      const { status, json } = await post('/code',
        { code: 'AAA222', payload: contactPayload(kid) },
        { 'x-session-token': tokens.kid });
      assertEq(status, 200, 'status');
      assertEq(typeof json?.presence, 'string', 'Nachweis-Typ');
      assertEq(/^[A-Z2-9]{28}$/.test(json.presence), true, 'Nachweis-Form');
      kidPresence = json.presence;
    });

    await check('Code registrieren: ohne Ausweis abgewiesen', async () => {
      const { status, json } = await post('/code', { code: 'AAA333', payload: contactPayload(kid) });
      assertEq(status, 401, 'status');
      assertEq(json?.error, 'session_token_required', 'Fehlergrund');
    });

    // Der Kern der Trennung: derselbe Code, zwei Wege, zwei Antworten. Ohne
    // diesen Fall wäre „QR zeigen ab 0" wortgleich mit „Kurzcode ab 0" — und
    // damit für ein Kind der offene Weg zu Fremden (R1/R4).
    await check('Kind-Code: getippt gibt es ihn nicht (404, keine Alters-Auskunft)', async () => {
      const r = await fetch(`${BASE}/code/AAA222`, { headers: { 'x-session-token': tokens.adult } });
      assertEq(r.status, 404, 'status');
    });

    await check('Kind-Code: der Fehlversuch hat ihn nicht verbraucht', async () => {
      const r = await fetch(`${BASE}/code/AAA222`, {
        headers: { 'x-session-token': tokens.adult, 'x-arego-presence': kidPresence },
      });
      assertEq(r.status, 200, 'status');
    });

    await check('Kind-Code: mit Nachweis nur EINMAL', async () => {
      const r = await fetch(`${BASE}/code/AAA222`, {
        headers: { 'x-session-token': tokens.adult, 'x-arego-presence': kidPresence },
      });
      assertEq(r.status, 404, 'status');
    });

    await check('Kind-Code: falscher Nachweis zählt wie keiner', async () => {
      const reg = await post('/code',
        { code: 'AAA444', payload: contactPayload(kid) },
        { 'x-session-token': tokens.kid });
      assertEq(reg.status, 200, 'Registrierung');
      const r = await fetch(`${BASE}/code/AAA444`, {
        headers: { 'x-session-token': tokens.adult, 'x-arego-presence': 'Z'.repeat(28) },
      });
      assertEq(r.status, 404, 'status');
    });

    let teenPresence = '';
    await check('Code registrieren: FSK 12 erlaubt', async () => {
      const { status, json } = await post('/code',
        { code: 'BBB222', payload: contactPayload(teen) },
        { 'x-session-token': tokens.teen });
      assertEq(status, 200, 'status');
      teenPresence = json?.presence ?? '';
    });

    await check('Kurzcode einlösen: FSK 12 abgewiesen', async () => {
      const r = await fetch(`${BASE}/code/BBB222`, { headers: { 'x-session-token': tokens.teen } });
      assertEq(r.status, 403, 'status');
      assertEq((await r.json())?.required, 16, 'geforderte Stufe');
    });

    // Der abgewiesene Versuch darf den Einmal-Code NICHT verbraucht haben —
    // sonst wäre eine zu niedrige Stufe ein Weg, fremde Codes zu verbrennen.
    await check('Kurzcode einlösen: abgewiesener Versuch verbraucht den Code nicht', async () => {
      const r = await fetch(`${BASE}/code/BBB222`, { headers: { 'x-session-token': tokens.adult } });
      assertEq(r.status, 200, 'status');
    });

    // Die Gegenrichtung, und der eigentliche Auftrag von 1349e: derselbe
    // Zwölfjährige, der eben abgewiesen wurde, kommt MIT Nachweis durch.
    // Ohne diesen Fall wäre die Trennung nur die halbe Wahrheit — sie muss
    // nicht nur den Tipp-Weg sperren, sondern den Scan-Weg öffnen.
    await check('Vor Ort scannen: FSK 12 kommt mit Nachweis durch', async () => {
      const reg = await post('/code',
        { code: 'CCC222', payload: contactPayload(adult) },
        { 'x-session-token': tokens.adult });
      assertEq(reg.status, 200, 'Registrierung');
      const r = await fetch(`${BASE}/code/CCC222`, {
        headers: { 'x-session-token': tokens.teen, 'x-arego-presence': reg.json.presence },
      });
      assertEq(r.status, 200, 'status');
    });

    await check('Vor Ort scannen: FSK 6 kommt mit Nachweis durch', async () => {
      const reg = await post('/code',
        { code: 'CCC333', payload: contactPayload(adult) },
        { 'x-session-token': tokens.adult });
      assertEq(reg.status, 200, 'Registrierung');
      const r = await fetch(`${BASE}/code/CCC333`, {
        headers: { 'x-session-token': tokens.kid, 'x-arego-presence': reg.json.presence },
      });
      assertEq(r.status, 200, 'status');
    });

    // Ein Nachweis gehoert GENAU einem Code. Ohne diesen Fall wuerde ein
    // Server, der den Nachweis nur auf Form statt auf Gleichheit prueft,
    // gruen bleiben — und dann oeffnete ein einziger eigener QR jeden fremden
    // Kind-Code, den man kennt.
    await check('Nachweis gilt nur fuer seinen eigenen Code', async () => {
      const fremd = await post('/code',
        { code: 'DDD222', payload: contactPayload(kid) },
        { 'x-session-token': tokens.kid });
      assertEq(fremd.status, 200, 'Registrierung');
      const r = await fetch(`${BASE}/code/DDD222`, {
        headers: { 'x-session-token': tokens.adult, 'x-arego-presence': kidPresence },
      });
      assertEq(r.status, 404, 'fremder Nachweis oeffnet nicht');
      // Und der richtige oeffnet ihn sehr wohl — sonst waere oben auch ein
      // Server gruen, der JEDEN Nachweis ablehnt.
      const ok = await fetch(`${BASE}/code/DDD222`, {
        headers: { 'x-session-token': tokens.adult, 'x-arego-presence': fremd.json.presence },
      });
      assertEq(ok.status, 200, 'eigener Nachweis oeffnet');
    });

    // Zwei frische Konten muessen sich finden koennen (1354) — sonst nuetzt
    // „scannen ab 0" niemandem: einer der beiden muss zeigen duerfen. Hier
    // zeigt das Kind und der Zwoelfjaehrige scannt, also beide unter 16.
    await check('Zwei Konten unter 16: eines zeigt, das andere scannt', async () => {
      const reg = await post('/code',
        { code: 'DDD333', payload: contactPayload(kid) },
        { 'x-session-token': tokens.kid });
      assertEq(reg.status, 200, 'Kind registriert');
      const r = await fetch(`${BASE}/code/DDD333`, {
        headers: { 'x-session-token': tokens.teen, 'x-arego-presence': reg.json.presence },
      });
      assertEq(r.status, 200, 'status');
    });

    // Der Tipp-Weg bleibt fuer den Zwoelfjaehrigen zu — an einem FRISCHEN
    // Code, damit nicht ein verbrauchter Code das Ergebnis erklaert.
    await check('Ein durchgesagter Kurzcode bleibt bei 16', async () => {
      assertEq(/^[A-Z2-9]{28}$/.test(teenPresence), true, 'Teen-Nachweis-Form');
      const reg = await post('/code',
        { code: 'EEE222', payload: contactPayload(adult) },
        { 'x-session-token': tokens.adult });
      assertEq(reg.status, 200, 'Registrierung');
      const r = await fetch(`${BASE}/code/EEE222`, { headers: { 'x-session-token': tokens.teen } });
      assertEq(r.status, 403, 'status');
      assertEq((await r.json())?.required, 16, 'geforderte Stufe');
    });

    await check('Nest-Code: ohne Ausweis registrierbar (Stufe 0)', async () => {
      const { status } = await post('/code', { code: 'NNN222', payload: nestPayload(nestDevice) });
      assertEq(status, 200, 'status');
    });

    await check('Nest-Code: von einem FSK-6-Konto einlösbar (Stufe 0)', async () => {
      const r = await fetch(`${BASE}/code/NNN222`, { headers: { 'x-session-token': tokens.kid } });
      assertEq(r.status, 200, 'status');
    });

    // 2941i: Nest ist, was der Server nachrechnet — nicht, was der Payload sagt.
    await check('Nest-Code: fremde Kennung im Nest-Payload braucht den Ausweis', async () => {
      const forged = Buffer.from(JSON.stringify({
        v: 'nest1', deviceId: adult.id, publicKeyJwk: nestDevice.jwk,
      })).toString('base64');
      const { status } = await post('/code', { code: 'NNN333', payload: forged });
      assertEq(status, 401, 'status');
    });

    await check('Nest-Code: ausgeliefert wird nur die nachgerechnete Gestalt', async () => {
      const padded = Buffer.from(JSON.stringify({
        v: 'nest1', deviceId: nestDevice.id, publicKeyJwk: nestDevice.jwk,
        displayName: 'Fremd', exp: Date.now() + 300_000, n: 'abc',
      })).toString('base64');
      const reg = await post('/code', { code: 'NNN444', payload: padded });
      assertEq(reg.status, 200, 'Registrierung');
      const r = await fetch(`${BASE}/code/NNN444`, { headers: { 'x-session-token': tokens.kid } });
      assertEq(r.status, 200, 'status');
      const obj = JSON.parse(Buffer.from((await r.json()).payload, 'base64').toString('utf8'));
      assertEq(Object.keys(obj).sort().join(','), 'deviceId,publicKeyJwk,v', 'Felder');
      assertEq(Object.keys(obj.publicKeyJwk).sort().join(','), 'crv,kty,x,y', 'Schlüssel-Felder');
      assertEq(obj.deviceId, nestDevice.id, 'Kennung');
    });

    // ── 9) AL-ID wechseln — 12 ───────────────────────────────────────────────
    await check('AL-ID wechseln: FSK 6 abgewiesen', async () => {
      const { status, json } = await post('/identity/change-al-id', await signAlIdChange(kid));
      assertEq(status, 403, 'status');
      assertEq(json?.required, 12, 'geforderte Stufe');
    });

    await check('AL-ID wechseln: FSK 12 erlaubt', async () => {
      const { status } = await post('/identity/change-al-id', await signAlIdChange(teen));
      assertEq(status, 200, 'status');
    });

    // ── 10) Zweitgerät koppeln — BEWUSST OHNE Riegel ────────────────────────
    // Der Katalog nennt 12, server-seitig wäre das aber falsch: es träfe die
    // Konto-Rettung nach Geräteverlust (P4) und „Gerät ersetzen" fürs Kind (876,
    // nur unter FSK 12 sichtbar). Begründung steht bei FSK_REQUIRED in server.js,
    // Entscheidung liegt beim CEO. Dieser Test hält fest, dass beide Wege OFFEN
    // sind — wer den Riegel doch einbaut, wird hier rot und liest die Begründung.
    await check('Koppeln: Gründungsgerät auf FSK 0 erlaubt', async () => {
      const { status } = await post('/identity/link', await signIdentityLink(kid, 'eudi-gate-kid'));
      assertEq(status, 200, 'status');
    });

    await check('Koppeln: Zweitgerät bei FSK 6 offen (Konto-Rettung, P4)', async () => {
      const { status } = await post('/identity/link',
        await signIdentityLink(kidSecondDevice, 'eudi-gate-kid'));
      assertEq(status, 200, 'status');
    });

    await check('Koppeln: Nest am FSK-6-Konto erlaubt (Stufe 0)', async () => {
      const { status } = await post('/identity/link',
        await signIdentityLink(nestDevice, 'eudi-gate-kid', { role: 'storage' }));
      assertEq(status, 200, 'status');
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
