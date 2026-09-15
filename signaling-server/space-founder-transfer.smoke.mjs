// Gründer-Übertragung beantragen (Deckblatt 1617 Schritt D, Card 6.117).
//
// Aras (1617c): „nieder damit komplett und ein Button Gründer Übertragung
// beantragen. Das wars dann. Keine Automatisierung, keine Erbfolge, nichts der
// gleichen. Damit schließen wir diese Tür zu, damit kann keiner manipulieren
// oder hacken oder sonst noch was machen." Und: „Es geht um die Sicherheit z.b.
// eines Gemeindes, wir sollten es bestätigen und nicht bestätigung von App
// kommen."
//
// WAS DIESER LAUF ZUSICHERT — über UNSEREN Code, nicht über die Laufzeit:
//
//   A. Der Antrag verlangt den Gründer-Nachweis, und zwar VOR allem, was über
//      das Haus entscheidet: ohne Unterschrift 401 und KEINE Zeile, fremde
//      Unterschrift auf echte Kennungen 401, gültig unterschriebener
//      Nicht-Gründer 403 und keine Zeile.
//   B. Aus dem Antrag geht KEINE Geräte-Kennung hinaus — weder die des
//      Abgebenden noch die des künftigen Gründers, weder im Titel noch im Body
//      (1146a). Sichtbar steht die AL-H-ID des Hauses da, unsichtbar im Fuß die
//      AL-ID des Antragstellers (daran erkennt AL das Profil).
//   C. Die Freigabe ÜBERTRÄGT NICHTS. Nach ihr steht der Anker unverändert; erst
//      die Annahme durch den künftigen Gründer schwenkt ihn. Das ist der Kern
//      der ganzen Mechanik: eine gespeicherte Kennung bei der Eintragung
//      AUFZULÖSEN wäre keine Prüfung — sie beantwortet nur, wer ein Etikett
//      gerade hält (1521ag). Angenommen wird mit einer LIVE-Unterschrift.
//   D. Annehmen kann nur der BENANNTE, und nur nach der Freigabe: ein Antrag im
//      Zustand `pending` wird abgewiesen (sonst ließe sich unsere Bestätigung
//      überspringen), ein Fremder ebenso — der Anker bleibt in beiden Fällen
//      stehen.
//   E. Der Anker wandert über `swingFounderAnchor` und damit an EINER Stelle
//      (`space_subscriptions` + `public_spaces`) — keine zweite Antwort auf
//      „wer ist Gründer" (das ist der Defekt, den 1569 meldet).
//   F. Hat das Haus zwischen Freigabe und Annahme den Gründer gewechselt, geht
//      die Annahme nicht mehr durch (`not_anchor`) — dieselbe Sperre, die der
//      Adress-Weg als `urlAntragSchreibsperre` trägt.
//   G. **P14**: eine Ablehnung trägt ihren Grund, und zwar dort, wo der
//      Antragsteller ihn sieht — der künftige Gründer bekommt ihn NICHT.
//   H. **S11**: der Antragsteller kann zurückziehen, auch nach der Freigabe.
//      Ein zurückgezogener Antrag lässt sich nicht mehr freigeben.
//   I. Höchstens ein offener Antrag je Haus.
//   J. **R6**: die Zeile stirbt mit dem Haus (`purgeSpaceBoundRows`) und mit dem
//      Konto — auf BEIDEN Kennungs-Spalten.
//   K. Der Weg von Hand hängt am Admin-Token, und der Prüf-Satz ist Pflicht.
//
// WAS ER NICHT ZUSICHERT, ausdrücklich: Ob die Übergabe-Urkunde kryptografisch
// aufgeht. Das kann der Server nicht prüfen — er kennt keine Konto-Schlüssel und
// soll keine kennen (**S2**). Er prüft nur, dass sie von DIESEM Antrag handelt
// (gleiches Haus, gleicher Abgebender, gleicher Empfänger); das fängt den
// Vertipper, nicht den Angreifer. Der Angreifer scheitert eine Ebene tiefer, an
// den Empfänger-Geräten, die die Kette wirklich rechnen — dort gemessen wird in
// den App-Läufen, nicht hier.
//
// GEMESSEN (nicht geschätzt), gegen `7201678` (origin/main, 06.09.2026), Node
// v22.22.1:
//
//   Heiler Stand: 5 von 5 Läufen grün, jedes Mal alle 91 Zusicherungen. Kein
//   Flackern beobachtet. (82 waren es bis 1617 Schritt E; dazu kamen der
//   Modus-Riegel am Anker (M1/M2), das Erlöschen der 60-Tage-Frist bei der
//   Annahme samt seiner Vorbedingung (E0/E2c) und die AL-H-ID über den
//   Gründer-Wechsel (E2d).)
//
//   24 Mutanten, jeder EINZELN gesetzt und abgelesen — und dahinter der Halt, an
//   dem er STIRBT. Der steht dabei, weil ein Mutant nur die Zusicherungen bis
//   dorthin belegt: stürben zwei auf demselben Halt, wäre der Rest unbelegt.
//   Hier stirbt jeder an einem anderen.
//
//     1  Antrags-Signatur nicht geprüft ................ 20 rot, stirbt an A2
//     2  Gründerschaft am Antrag nicht geprüft .......... 6 rot, stirbt an A4
//     3  Urkunden-Formprüfung weg ...................... 18 rot, stirbt an A6
//     4  Übertragung an sich selbst erlaubt ............ 20 rot, stirbt an A5
//     5  Geräte-Kennung wieder ins Issue ................ 1 rot, stirbt an B2
//     6  GET ohne Beteiligungs-Filter ................... 1 rot, stirbt an C3
//     7  Urkunde schon bei `pending` herausgeben ........ 1 rot, stirbt an C2b
//     8  Empfänger bekommt den Vorgang des anderen ...... 2 rot, stirbt an C2c
//     9  Annehmen ohne unsere Freigabe erlaubt ......... 13 rot, stirbt an D1
//     10 Annehmen ohne Empfänger-Vergleich .............. 4 rot, stirbt an D2
//     11 Annahme schwenkt den Anker nicht ............... 4 rot, stirbt an E2
//     12 Weg von Hand ohne Token ........................ 3 rot, stirbt an K1
//     13 Prüf-Satz nicht mehr Pflicht ................... 2 rot, stirbt an K3
//     14 Entschiedenen Antrag noch einmal freigeben ..... 1 rot, stirbt an H5
//     15 Ablehnung ohne Grund gespeichert ............... 1 rot, stirbt an G2
//     16 Zurückziehen ohne Eigentümer-Vergleich ......... 4 rot, stirbt an H1
//     17 Lösch-Kette am Haus weg ........................ 1 rot, stirbt an J1
//     18 Konto-Löschung fragt nur die Antragsteller-Spalte 1 rot, stirbt an J3
//     19 Tote Anträge bleiben stehen .................... 2 rot, stirbt an F3
//     20 Nachweis-Riegel am Antrag ganz weg ............ 22 rot, stirbt an A1
//     21 LIVE-Unterschrift der Annahme nicht geprüft .... 5 rot, stirbt an D4
//     22 Annahme verlangt gar keine Unterschrift ........ 1 rot, stirbt an D3
//     23 Unterschrift beim Zurückziehen nicht geprüft ... 4 rot, stirbt an H1b
//     24 Klar-Angaben doch in der Zeile abgelegt ........ 5 rot, stirbt an B6
//
//   EINER muss GRÜN BLEIBEN und tut es: alle zehn neu eingeführten Bezeichner
//   durchgängig umbenannt (41 Vorkommen — `notifyFounderTransfer`,
//   `retireDeadFounderTransfers`, `offenerFounderTransfer`, `FOUNDER_TRANSFER_COLS`
//   und Geschwister) → 3 von 3 Läufen grün, 82 von 82. Der Lauf hängt damit an
//   der Zusicherung und nicht an Namen; ein fremder Umbau, der nichts kaputt
//   macht, hält ihn nicht auf.
//
//   Die Mutanten 21 und 22 sind die wichtigsten: sie messen die Zusicherung, auf
//   der die ganze Bauform steht — dass die Annahme eine LIVE-Unterschrift
//   verlangt und nicht bloß die passende Kennung im Rumpf. Die Prüfläufe D3/D4
//   und H1b/H1c gab es in der ERSTEN Fassung dieses Laufs nicht; bis dahin war
//   der Kern der Mechanik unbelegt, und beide Mutanten wären grün geblieben.
//   Dasselbe gilt für 24: die B6-Halte kamen erst dazu, als die Zeile abgespeckt
//   wurde — ohne sie ließe sich ein Rückfall auf gespeicherte Klar-Angaben nicht
//   sehen.
//
//   NACHGETRAGEN IN 1617 SCHRITT E, drei Mutanten am ausgebauten Erbfolge-Weg:
//     * Modus-Riegel in `moveFounderAnchor` weg (`give` geht wieder) → stirbt an M1
//     * die 60-Tage-Frist erlischt bei der Annahme nicht ............ stirbt an E2c
//     * (E0 ist die Vorbedingung dazu: ohne sie prüft E2c einen Wert, der
//       ohnehin NULL ist. Genau so war die erste Fassung — der Mutant blieb
//       grün, obwohl der Halt dastand.)
//
//   Was diese Zahlen NICHT sind: eine Aussage über die Laufzeit. Sie handeln von
//   unserem Code — nicht davon, ob Node oder undici den Schaden überhaupt noch
//   herstellen.
//
//   NACHGETRAGEN IN 1617 SCHRITT AJ, F2h-F2l: die Standzeit muss ABFRAGBAR
//   sein, nicht nur gerufen. `space_founder_gone` erreicht nur den, der in dem
//   Augenblick angemeldet ist — ein Rundruf ist eine Benachrichtigung, kein
//   Zustand. Wer offline war, erführe sonst nie, dass sein Haus einen Endpunkt
//   hat (Befund 1617n).
//
//   ZAHLEN (gemessen 09.09.2026 gegen 69ca73aa, je 5 Läufe):
//     heil: 5/5 grün. Sechs Mutanten, jeder Halt hat einen eigenen:
//       N7 der Abruf ist für Zugehörige zu ......... 5/5 rot, zuerst an F2h
//       N1 die Frist wird gar nicht ausgeliefert ... 5/5 rot, zuerst an F2i
//       N2 nur die Frist, kein Endtag .............. 5/5 rot, zuerst an F2j
//       N8 falsche Frist gerechnet (30 statt 60) ... 5/5 rot, NUR an F2k
//       N4 jedes Haus bekommt eine Frist gemeldet .. 5/5 rot, an F2k+F2l
//       N6 durchgängige Umbenennung + eigene Zeile . 0/5 rot — MUSS grün bleiben
//     N8 ist der schmalste und darum der wichtigste nach N6: er verletzt genau
//     EINE Bedingung und belegt, dass F2k wirklich die Frist-LÄNGE prüft und
//     nicht bloß „irgendein Endtag liegt hinter dem Anfang" (das misst F2j).
//     N4 ist die Gegenrichtung, die still falsch würde: ohne F2l wäre der Lauf
//     auch dann grün, wenn der Server JEDEM Haus eine Frist meldete — und der
//     Hinweis stünde für immer an jedem Haus.
//     N6 baut dieselbe Wirkung anders (andere Variablennamen, Endtag in einer
//     eigenen Zeile). Wäre er rot, zeigte der Lauf auf eine Bauform statt auf
//     eine Zusicherung, und der nächste harmlose Umbau hielte den Deploy auf.
//
//   Zwei Mutanten (N3 „Endtag = Anfang", N5 „Spalte gar nicht gelesen") sind
//   hier nicht aufgeführt: sie sterben an denselben Halten wie N1/N2 und
//   belegen darum nichts, was die oben nicht schon belegen.
//
//   NACHGETRAGEN IN 1617 SCHRITT T/X, F4a-F4e: was nach einer ECHTEN
//   Konto-Löschung antwortet. Der CEO hatte es ausdrücklich VOR dem Riegel
//   verlangt („bevor du einen Riegel baust, der nichts riegelt"); bis hier war
//   die Löschung nur nachgebildet, und F2 oben seedet die Frist von Hand.
//
//   Gemessen ist das Gegenteil dessen, was der Riegel nahelegt: der Antrag
//   fällt auf **403 `not_space_founder`**, die Annahme auf **404
//   `unknown_request`** — der `founder_gone`-Riegel kommt gar nicht zum Zug.
//   Zwei frühere Wirkungen greifen vorher (Leerung der Kennung, Aufräumen der
//   Antrags-Zeile). Dass er trotzdem nicht tot ist, belegt P1: nimmt man die
//   Leerung weg, fällt derselbe Antrag auf **409 `founder_gone`** — abgelesen,
//   nicht geschlossen. Die Riegel stapeln.
//
//   ZAHLEN (gemessen 15.09.2026 gegen 0a4a9e3f, je 5 Läufe):
//     heil: 5/5 grün (115 Halte). Vier Mutanten:
//       P1 die Anker-Leerung ist ausgebaut ......... 5/5 rot, an F4b+F4d
//       P2 die Antrags-Aufräumung ist ausgebaut .... 5/5 rot, an F4c+F4e (+J3)
//       P3 die Frist wird gar nicht gesetzt ........ 5/5 rot, an F4b
//       P4 ein DELETE mit OR wird zu zwei getrennten 0/5 rot — MUSS grün bleiben
//     **F4a hat keinen eigenen Mutanten und braucht keinen** — es ist die
//     Vorbedingung (steht ein FREIGEGEBENER Antrag?). Ohne sie misst F4e nur,
//     dass ein nie freigegebener nicht angenommen wird. Beim ersten Anlauf fiel
//     die Freigabe unbemerkt auf 400, weil die Notiz zu kurz war — genau der
//     Fall, den F4a seitdem laut macht.
//     P4 ist der wichtige: er baut dieselbe Wirkung anders (ein `OR` wird zu
//     zwei Anweisungen) und darf den Lauf nicht umwerfen. Wäre er rot, zeigten
//     F4c/F4e auf eine SQL-Zeile statt auf eine Zusicherung.
//
// Lauf: `node signaling-server/space-founder-transfer.smoke.mjs`
// Im Deploy-Gate: ja — Phase 1b sammelt `signaling-server/*.smoke.mjs` per GLOB,
// dieser Punkt läuft also ohne eigenen Eintrag mit. Ein eigener Eintrag in
// `SMOKE_TESTS` wäre eine zweite Fassung derselben Angabe.

import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('founder-transfer-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const ADMIN_TOKEN = 'smoke-admin-1617';

// ── Gefälschtes Forgejo ──────────────────────────────────────────────────────
// Ohne es entsteht gar keine Antrags-Zeile (die Zeile wird bei einem
// Forgejo-Fehler wieder gelöscht) — und ohne Zeile ließe sich nichts freigeben,
// annehmen oder zurückziehen. `/labels` antwortet 404; `resolveLabelIds` fängt
// das ab und legt das Issue ohne Etikett an.
const gesendet = [];
const forgejo = createServer((req, res) => {
  let roh = '';
  req.on('data', (c) => { roh += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.endsWith('/issues')) {
      let geparst = {};
      try { geparst = JSON.parse(roh || '{}'); } catch {}
      gesendet.push({ url: req.url, ...geparst });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        number: gesendet.length,
        html_url: `http://127.0.0.1:${FORGEJO_PORT}/issues/${gesendet.length}`,
      }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
});
await new Promise((r) => forgejo.listen(Number(FORGEJO_PORT), '127.0.0.1', r));

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.FORGEJO_BASE = `http://127.0.0.1:${FORGEJO_PORT}`;
process.env.FORGEJO_SUPPORT_BOT_TOKEN = 'smoke-token';
process.env.AREGOLAND_ADMIN_TOKEN = ADMIN_TOKEN;

// 1617s: Der Server unterschreibt seit diesem Schritt jede Freigabe. Ohne
// Schlüssel gibt er GAR NICHT frei (503) — der Lauf braucht darum ein eigenes
// Paar. Es entsteht hier und hat mit dem echten nichts zu tun; der öffentliche
// Teil wird unten gegen die Unterschrift gerechnet.
const freigabePaar = await webcrypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
);
process.env.FOUNDER_TRANSFER_SIGNING_KEY = Buffer.from(
  await webcrypto.subtle.exportKey('pkcs8', freigabePaar.privateKey),
).toString('base64');

const serverMod = await import('./server.js');
const freigabeMod = await import('./transfer-approval.js');
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let ok = 0;
let bad = 0;
function check(cond, msg) {
  if (cond) { ok++; console.log(`✓ ${msg}`); }
  else { bad++; console.error(`✗ ${msg}`); }
}

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

// Jede Anfrage mit eigener Absender-IP: die Pro-IP-Bremse (20/Minute) darf der
// Messung nicht in die Quere kommen — sonst schlüge sie zuerst zu und die
// Punkte dahinter wären blind.
let ipZaehler = 0;
async function ruf(methode, pfad, body, kopf = {}) {
  ipZaehler++;
  const r = await fetch(`${BASE}${pfad}`, {
    method: methode,
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `203.0.113.${ipZaehler % 250}`,
      ...kopf,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const post = (pfad, body, kopf) => ruf('POST', pfad, body, kopf);
const get = (pfad, kopf) => ruf('GET', pfad, undefined, kopf);

async function signiere(identity, canonical) {
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(canonical),
  );
  return Buffer.from(sig).toString('base64');
}

// Der Server erfährt erst über den Gründer-Anker, wem ein Haus gehört. Im
// Betrieb legt ihn der Gründer bei jedem Mount an; hier wird die Zeile geseedet
// — der Anker selbst ist anderswo end-to-end geprüft, und ein direkter Seed hält
// diesen Lauf bei seiner Frage.
function seedeAnker(spaceId, gruenderId) {
  const jetzt = new Date().toISOString();
  db.run(
    `INSERT OR REPLACE INTO space_subscriptions
       (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
     VALUES (?, ?, NULL, 0, 'active', ?, ?)`,
    [spaceId, gruenderId, jetzt, jetzt],
  );
}
function ankerVon(spaceId) {
  const r = db.exec(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [spaceId]);
  return r.length && r[0].values.length ? r[0].values[0][0] : null;
}
function zeilenFuer(spaceId) {
  const r = db.exec(`SELECT id, status, founder_verified_at FROM space_founder_transfer_requests WHERE space_id = ?`, [spaceId]);
  return r.length ? r[0].values : [];
}
// Welche Spalten die Zeile überhaupt hat. Gemessen wird damit die andere
// Richtung von **R6**: dass Name, Institution, Rückfrage-Adresse und Begründung
// NICHT abgelegt werden — sie stehen im Forgejo-Issue und nur dort.
function spaltenDerZeile() {
  const r = db.exec(`SELECT * FROM space_founder_transfer_requests LIMIT 1`);
  return r.length ? r[0].columns : [];
}

// Die Urkunde, die der abgebende Gründer normalerweise mit seinem KONTO-Schlüssel
// unterschreibt (`createFounderTransfer`). Hier steht eine formgleiche Attrappe:
// der Server prüft die Kette bewusst nicht (er kennt keine Konto-Schlüssel), er
// prüft nur, dass sie von diesem Antrag handelt. Genau das wird unten gemessen.
function urkunde(spaceId, alt, neu, extra = {}) {
  return {
    v: 1,
    space_id: spaceId,
    old_founder_id: alt,
    new_founder_id: neu,
    transferred_at: Date.now(),
    old_founder_identity_public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    old_founder_account_key_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    old_founder_account_key_cert: 'cert',
    account_signature: 'sig',
    ...extra,
  };
}

const sockets = [];
async function anmelden(identity) {
  let token = null;
  const ws = await online(TEST_PORT, identity, { onAuthOk: (m) => { token = m.session_token ?? null; } });
  sockets.push(ws);
  return token ? { 'x-session-token': token } : {};
}

let failed = false;
try {
  await waitForReady();

  const gruender = await makeIdentity();   // abgebender Gründer
  const nachfolger = await makeIdentity(); // künftiger Gründer
  const fremd = await makeIdentity();      // gültiger Schlüssel, kein Haus
  const dritter = await makeIdentity();    // Mitglied ohne Beteiligung

  const HAUS = 'space-1617-haupt';
  const HAUS_ALHID = 'AL-H-1617HAUPT';
  const HAUS_ABLEHN = 'space-1617-ablehnung';
  const HAUS_RUECK = 'space-1617-ruecknahme';
  const HAUS_WECHSEL = 'space-1617-wechsel';
  const ANTRAGSTELLER_ALID = 'AL-1617ANTRAG';

  db.run(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'space', 16170, ?)`,
    [HAUS, HAUS_ALHID, new Date().toISOString()],
  );
  for (const h of [HAUS, HAUS_ABLEHN, HAUS_RUECK, HAUS_WECHSEL]) seedeAnker(h, gruender.id);

  const antragCanonical = (spaceId, alt, neu, ts) =>
    `space-founder-transfer-request|${spaceId}|${alt}|${neu}|${ts}`;

  async function antrag(spaceId, absender, altId, neuId, extra = {}) {
    const timestamp = Date.now();
    const koerper = {
      space_id: spaceId,
      gruender_id: altId,
      neuer_gruender_id: neuId,
      uebergabe: urkunde(spaceId, altId, neuId),
      empfaenger_name: 'Maria Muster',
      institution: 'Gemeinde Musterstadt',
      email: 'kontakt@musterstadt.de',
      begruendung: 'Wechsel im Vorstand, Uebergabe an die Nachfolge.',
      al_id: ANTRAGSTELLER_ALID,
      ...extra,
    };
    const signature = extra.signature !== undefined ? extra.signature
      : await signiere(absender, antragCanonical(spaceId, altId, neuId, timestamp));
    if (signature === null) {
      delete koerper.signature; delete koerper.timestamp;
      return post('/space-founder-transfer-request', koerper);
    }
    return post('/space-founder-transfer-request', {
      ...koerper, signature, timestamp: extra.timestamp ?? timestamp,
      gruender_public_key_jwk: absender.jwk,
    });
  }

  // ══ A. Der Nachweis steht vor allem, was über das Haus entscheidet ═════════
  const ohneSig = await antrag(HAUS, gruender, gruender.id, nachfolger.id, { signature: null });
  check(ohneSig.status === 401 && ohneSig.json?.error === 'signature_required',
    `A1 ohne Unterschrift 401 signature_required (${ohneSig.status}/${ohneSig.json?.error})`);
  check(zeilenFuer(HAUS).length === 0, 'A1b ohne Unterschrift entsteht KEINE Zeile');

  // Der Angriff aus dem Befund: alle Kennungen echt, fremd unterschrieben.
  const fremdSig = await antrag(HAUS, fremd, gruender.id, nachfolger.id);
  check(fremdSig.status === 401 && fremdSig.json?.error === 'invalid_signature',
    `A2 fremde Unterschrift auf echte Kennungen 401 (${fremdSig.status}/${fremdSig.json?.error})`);
  check(zeilenFuer(HAUS).length === 0, 'A2b und es entsteht KEINE Zeile');

  const alteSig = (async () => {
    const timestamp = Date.now() - 10 * 60 * 1000;
    const signature = await signiere(gruender, antragCanonical(HAUS, gruender.id, nachfolger.id, timestamp));
    return post('/space-founder-transfer-request', {
      space_id: HAUS, gruender_id: gruender.id, neuer_gruender_id: nachfolger.id,
      uebergabe: urkunde(HAUS, gruender.id, nachfolger.id),
      empfaenger_name: 'Maria Muster', institution: 'Gemeinde Musterstadt',
      email: 'kontakt@musterstadt.de', begruendung: 'Alt unterschrieben.',
      signature, timestamp, gruender_public_key_jwk: gruender.jwk,
    });
  });
  const alt = await alteSig();
  check(alt.status === 401 && alt.json?.error === 'timestamp_skew',
    `A3 alte Unterschrift 401 timestamp_skew (${alt.status}/${alt.json?.error})`);

  // Gültig unterschrieben, aber nicht der Gründer DIESES Hauses.
  const nichtGruender = await antrag(HAUS, fremd, fremd.id, nachfolger.id);
  check(nichtGruender.status === 403 && nichtGruender.json?.error === 'not_space_founder',
    `A4 Nicht-Gründer 403 not_space_founder (${nichtGruender.status}/${nichtGruender.json?.error})`);
  check(zeilenFuer(HAUS).length === 0, 'A4b und es entsteht KEINE Zeile');

  // An sich selbst geht nicht.
  const anSichSelbst = await antrag(HAUS, gruender, gruender.id, gruender.id);
  check(anSichSelbst.status === 400 && anSichSelbst.json?.error === 'same_founder',
    `A5 Übertragung an sich selbst 400 same_founder (${anSichSelbst.status}/${anSichSelbst.json?.error})`);

  // Urkunde, die von einem ANDEREN Empfänger handelt.
  const falscheUrkunde = await antrag(HAUS, gruender, gruender.id, nachfolger.id, {
    uebergabe: urkunde(HAUS, gruender.id, fremd.id),
  });
  check(falscheUrkunde.status === 400 && falscheUrkunde.json?.error === 'invalid_handover',
    `A6 Urkunde auf fremden Empfänger 400 invalid_handover (${falscheUrkunde.status}/${falscheUrkunde.json?.error})`);
  check(zeilenFuer(HAUS).length === 0, 'A6b und es entsteht KEINE Zeile');

  // ══ B. Der Antrag geht durch — und was hinausgeht ═════════════════════════
  const gut = await antrag(HAUS, gruender, gruender.id, nachfolger.id);
  check(gut.status === 200 && gut.json?.ok === true, `B1 Antrag des Gründers angenommen (${gut.status})`);
  const antragId = gut.json?.request_id;
  check(Number.isInteger(antragId), `B1b Antrag hat eine Nummer (${antragId})`);
  const zeile = zeilenFuer(HAUS);
  check(zeile.length === 1 && zeile[0][1] === 'pending', 'B1c genau eine Zeile, Zustand pending');
  check(!!zeile[0][2], 'B1d die Zeile hält fest, DASS der Nachweis geführt wurde');

  const issue = gesendet.at(-1) || {};
  const text = `${issue.title || ''}\n${issue.body || ''}`;
  check(!text.includes(gruender.id), 'B2 die Geräte-Kennung des Abgebenden steht nirgends im Issue');
  check(!text.includes(nachfolger.id), 'B2b die Geräte-Kennung des künftigen Gründers steht nirgends im Issue');
  check(text.includes(`| **AL-H-ID des Hauses** | \`${HAUS_ALHID}\` |`),
    'B3 die AL-H-ID des Hauses steht sichtbar in der Tabelle');
  check(text.includes(`| **Haus-ID** | \`${HAUS}\` |`), 'B3b die Haus-ID bleibt sichtbar');
  check(text.includes(`<!-- al-id:${ANTRAGSTELLER_ALID} -->`),
    'B4 die AL-ID des Antragstellers läuft unsichtbar im Fuß mit (daran erkennt AL das Profil)');
  check(text.includes('Maria Muster') && text.includes('Gemeinde Musterstadt'),
    'B5 woran ein Mensch prüft, steht wirklich drin');
  check(text.includes('kontakt@musterstadt.de') && text.includes('Wechsel im Vorstand'),
    'B5b Rückfrage-Adresse und Begründung ebenso');

  // ── R6: was NICHT abgelegt wird ──────────────────────────────────────────
  // Die Angaben über Menschen gehen ins Issue und nur dorthin. Sie zusätzlich in
  // der Zeile zu halten hieße, Klar-Angaben zu speichern, die der Server nie
  // wieder liest — und die dann sechs Monate lang irgendwo liegen.
  const spalten = spaltenDerZeile();
  check(spalten.length > 0, 'B6 die Zeile ist lesbar (Anker der Messung)');
  for (const verboten of ['empfaenger_name', 'institution', 'email', 'begruendung']) {
    check(!spalten.includes(verboten), `B6 die Zeile hat KEINE Spalte \`${verboten}\` (R6)`);
  }
  const roh = JSON.stringify(db.exec(`SELECT * FROM space_founder_transfer_requests`));
  check(!roh.includes('Maria Muster') && !roh.includes('kontakt@musterstadt.de') && !roh.includes('Wechsel im Vorstand'),
    'B6b und in keiner Zeile steht der Name, die Adresse oder die Begründung');

  // ══ I. Höchstens ein offener Antrag je Haus ═══════════════════════════════
  const zweiter = await antrag(HAUS, gruender, gruender.id, fremd.id);
  check(zweiter.status === 409 && zweiter.json?.error === 'request_open',
    `I1 zweiter Antrag am selben Haus 409 request_open (${zweiter.status}/${zweiter.json?.error})`);

  // ══ Wer den Stand sehen darf ══════════════════════════════════════════════
  const kopfGruender = await anmelden(gruender);
  const kopfNachfolger = await anmelden(nachfolger);
  const kopfDritter = await anmelden(dritter);

  const sichtGruender = await get(`/space-founder-transfer?space_id=${HAUS}`, kopfGruender);
  check(sichtGruender.json?.request?.rolle === 'abgebend' && sichtGruender.json?.request?.status === 'pending',
    'C1 der Antragsteller sieht seinen Antrag');
  check(sichtGruender.json?.request?.neuer_gruender_id === nachfolger.id,
    'C1b und wem er ihn gestellt hat — daraus rechnet seine App den Namen aus seiner eigenen Liste aus');
  check(sichtGruender.json?.request?.begruendung === undefined && sichtGruender.json?.request?.email === undefined,
    'C1c der Server gibt keine Klar-Angaben zurück, weil er sie gar nicht hat (R6)');

  const sichtNachfolger = await get(`/space-founder-transfer?space_id=${HAUS}`, kopfNachfolger);
  check(sichtNachfolger.json?.request?.rolle === 'empfangend',
    'C2 der künftige Gründer sieht, dass ihm das Haus angeboten werden soll');
  check(sichtNachfolger.json?.request?.uebergabe === undefined,
    'C2b bekommt die Urkunde aber NICHT, solange nicht freigegeben ist');
  check(sichtNachfolger.json?.request?.neuer_gruender_id === undefined
      && sichtNachfolger.json?.request?.forgejo_issue_number === undefined,
    'C2c und nichts, was den Vorgang des anderen betrifft (P9)');

  const sichtDritter = await get(`/space-founder-transfer?space_id=${HAUS}`, kopfDritter);
  check(sichtDritter.json?.request === null,
    'C3 ein Unbeteiligter erfährt nicht einmal, DASS es einen Antrag gibt');

  const sichtOhneSitzung = await get(`/space-founder-transfer?space_id=${HAUS}`);
  check(sichtOhneSitzung.json?.request === null, 'C3b ohne Sitzung erst recht nichts');

  // ══ D. Annehmen vor der Freigabe geht nicht ═══════════════════════════════
  // `unterschreiber` trennt, WER unterschreibt, von der Kennung, die BEHAUPTET
  // wird. Ohne diese Trennung ließe sich der Kern der Mechanik gar nicht messen:
  // dass die Annahme eine LIVE-Unterschrift mit genau diesem Schlüssel verlangt
  // und nicht bloß die passende Kennung im Rumpf (**S17**).
  async function annehmen(spaceId, id, identity, { unterschreiber = null, ohneSignatur = false } = {}) {
    const timestamp = Date.now();
    const koerper = { space_id: spaceId, request_id: id, device_id: identity.id };
    if (ohneSignatur) return post('/space-founder-transfer-accept', koerper);
    const wer = unterschreiber ?? identity;
    const signature = await signiere(wer,
      `space-founder-transfer-accept|${spaceId}|${id}|${identity.id}|${timestamp}`);
    return post('/space-founder-transfer-accept', {
      ...koerper, signature, timestamp, public_key_jwk: wer.jwk,
    });
  }
  const zuFrueh = await annehmen(HAUS, antragId, nachfolger);
  check(zuFrueh.status === 409 && zuFrueh.json?.error === 'not_approved',
    `D1 Annehmen ohne unsere Freigabe 409 not_approved (${zuFrueh.status}/${zuFrueh.json?.error})`);
  check(ankerVon(HAUS) === gruender.id, 'D1b und der Anker steht unverändert');

  // ══ K. Der Weg von Hand hängt am Token, der Prüf-Satz ist Pflicht ═════════
  const ohneToken = await post('/admin/space-founder-transfer', { request_id: antragId, aktion: 'freigeben', notiz: 'geprueft und in Ordnung' });
  check(ohneToken.status === 401, `K1 Freigabe ohne Token 401 (${ohneToken.status})`);
  const falschesToken = await post('/admin/space-founder-transfer',
    { request_id: antragId, aktion: 'freigeben', notiz: 'geprueft und in Ordnung' },
    { Authorization: 'Bearer falsch' });
  check(falschesToken.status === 403, `K2 falsches Token 403 (${falschesToken.status})`);
  const kurzerSatz = await post('/admin/space-founder-transfer',
    { request_id: antragId, aktion: 'freigeben', notiz: 'ok' },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(kurzerSatz.status === 400 && kurzerSatz.json?.error === 'notiz_zu_kurz',
    `K3 zu kurzer Prüf-Satz 400 notiz_zu_kurz (${kurzerSatz.status}/${kurzerSatz.json?.error})`);
  check(ankerVon(HAUS) === gruender.id, 'K3b nach keinem dieser Versuche hat sich der Anker bewegt');

  // ══ C. Die Freigabe überträgt NICHTS ══════════════════════════════════════
  const freigabe = await post('/admin/space-founder-transfer',
    { request_id: antragId, aktion: 'freigeben', notiz: 'Registerauszug lag vor, Rueckruf bestaetigt' },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(freigabe.status === 200 && freigabe.json?.status === 'approved', `C4 Freigabe angenommen (${freigabe.status})`);
  check(ankerVon(HAUS) === gruender.id,
    'C5 NACH der Freigabe steht der Anker immer noch beim alten Gründer — sie überträgt nichts');

  const jetztSichtbar = await get(`/space-founder-transfer?space_id=${HAUS}`, kopfNachfolger);
  check(jetztSichtbar.json?.request?.status === 'approved', 'C6 der künftige Gründer sieht die Freigabe');
  check(jetztSichtbar.json?.request?.uebergabe?.new_founder_id === nachfolger.id,
    'C6b und bekommt jetzt die Urkunde, die er in sein Haus einträgt');

  // ══ S. UNSERE Freigabe hängt prüfbar an der Urkunde (1617s) ══════════════
  //
  // Der Befund (1617p): Die Urkunde trug nur die Unterschrift des ABGEBENDEN
  // Gründers. Der konnte sie jederzeit selbst herstellen — auch nach unserer
  // ABLEHNUNG — und den Wechsel damit auf allen Mitglieder-Geräten durchsetzen.
  // Was den Weg zuhielt, war die fehlende Schaltfläche; ein Schalter ist kein
  // Schutz (**S12**). Seither trägt die Urkunde unsere Unterschrift mit, und
  // die kann der Abgebende nicht herstellen.
  {
    const zeile = db.exec(
      `SELECT approval_signature, approved_at FROM space_founder_transfer_requests WHERE id = ?`, [antragId]);
    const sig = zeile.length && zeile[0].values.length ? zeile[0].values[0][0] : null;
    const stempel = zeile.length && zeile[0].values.length ? zeile[0].values[0][1] : null;
    check(typeof sig === 'string' && sig.length > 0, 'S1 die Freigabe legt eine Unterschrift ab');

    // S2 rechnet sie NACH — gegen den öffentlichen Teil des Test-Paars und über
    // denselben kanonischen String, den das Modul bildet. Ohne diese Zeile
    // beliefe S1 sich auf „irgendein Text steht in der Spalte".
    const kanon = freigabeMod.freigabeCanonical({
      request_id: antragId, space_id: HAUS,
      old_founder_id: gruender.id, new_founder_id: nachfolger.id, approved_at: stempel,
    });
    const gilt = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, freigabePaar.publicKey,
      Uint8Array.from(Buffer.from(String(sig), 'base64')), new TextEncoder().encode(kanon),
    );
    check(gilt === true, 'S2 und sie geht gegen unseren Schlüssel auf (kanonischer String stimmt)');

    // Gegenprobe auf derselben Ebene: dieselbe Unterschrift über einen VERDREHTEN
    // String geht NICHT auf. Ohne sie wäre S2 auch dann grün, wenn `verify` hier
    // aus einem anderen Grund immer true sagte.
    const falsch = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, freigabePaar.publicKey,
      Uint8Array.from(Buffer.from(String(sig), 'base64')),
      new TextEncoder().encode(kanon.replace(nachfolger.id, fremd.id)),
    );
    check(falsch === false, 'S2b dieselbe Unterschrift über einen verdrehten String geht NICHT auf');

    const a = jetztSichtbar.json?.request?.uebergabe?.approval;
    check(!!a && a.signature === sig, 'S3 der künftige Gründer bekommt die Freigabe MIT der Urkunde');
    check(a?.space_id === HAUS && a?.old_founder_id === gruender.id && a?.new_founder_id === nachfolger.id,
      'S3b und sie nennt genau den Wechsel, um den es geht');
  }

  // S4: OHNE Schlüssel wird gar nicht freigegeben. Das ist fail-closed mit Grund
  // (**P14**) statt einer Freigabe ohne Beleg — die stünde auf `approved`, die
  // Annahme liefe durch, und die Mitglieder verwürfen den Wechsel, ohne dass
  // jemandem etwas gesagt wird (**P16**).
  {
    const HAUS_OS = 'space-1617-ohne-schluessel';
    const osG = await makeIdentity();
    const osN = await makeIdentity();
    seedeAnker(HAUS_OS, osG.id);
    await anmelden(osG);
    const a = await antrag(HAUS_OS, osG, osG.id, osN.id);
    check(a.status === 200, 'S4 Anker der Messung: der Antrag steht (ohne ihn misst S4b nichts)');
    const id = zeilenFuer(HAUS_OS)[0]?.[0];

    const gemerkt = process.env.FOUNDER_TRANSFER_SIGNING_KEY;
    delete process.env.FOUNDER_TRANSFER_SIGNING_KEY;
    freigabeMod.schluesselVergessen();
    const ohne = await post('/admin/space-founder-transfer',
      { request_id: id, aktion: 'freigeben', notiz: 'Registerauszug lag vor, geprueft' },
      { Authorization: `Bearer ${ADMIN_TOKEN}` });
    check(ohne.status === 503 && ohne.json?.error === 'approval_key_missing',
      `S4b ohne Schlüssel wird NICHT freigegeben, 503 mit Grund (${ohne.status}/${ohne.json?.error})`);
    check(zeilenFuer(HAUS_OS)[0]?.[1] === 'pending',
      'S4c und der Antrag bleibt `pending` — kein halb freigegebener Zustand');

    process.env.FOUNDER_TRANSFER_SIGNING_KEY = gemerkt;
    freigabeMod.schluesselVergessen();
    const wieder = await post('/admin/space-founder-transfer',
      { request_id: id, aktion: 'freigeben', notiz: 'Registerauszug lag vor, geprueft' },
      { Authorization: `Bearer ${ADMIN_TOKEN}` });
    check(wieder.status === 200 && zeilenFuer(HAUS_OS)[0]?.[1] === 'approved',
      'S4d mit Schlüssel geht dieselbe Freigabe durch — die Sperre hängt am Schlüssel, nicht am Antrag');
  }

  // ══ D. Annehmen kann nur der Benannte — und nur er SELBST ════════════════
  //
  // Das ist der Kern der ganzen Mechanik (1521ag): Eine gespeicherte Kennung
  // NACHZUSCHLAGEN wäre keine Prüfung. Wer die Kennung des Benannten in den
  // Rumpf schreibt, hat noch gar nichts bewiesen — erst die Unterschrift mit
  // genau dessen Schlüssel stellt den Menschen fest.
  const ohneUnterschrift = await annehmen(HAUS, antragId, nachfolger, { ohneSignatur: true });
  check(ohneUnterschrift.status === 401 && ohneUnterschrift.json?.error === 'signature_required',
    `D3 Annehmen ohne Unterschrift 401 (${ohneUnterschrift.status}/${ohneUnterschrift.json?.error})`);
  check(ankerVon(HAUS) === gruender.id, 'D3b und der Anker steht unverändert');
  const gefaelscht = await annehmen(HAUS, antragId, nachfolger, { unterschreiber: fremd });
  check(gefaelscht.status === 401 && gefaelscht.json?.error === 'invalid_signature',
    `D4 die Kennung des Benannten behaupten reicht nicht — fremd unterschrieben 401 (${gefaelscht.status}/${gefaelscht.json?.error})`);
  check(ankerVon(HAUS) === gruender.id, 'D4b und der Anker steht unverändert');

  const falscherAnnehmer = await annehmen(HAUS, antragId, fremd);
  check(falscherAnnehmer.status === 404 && falscherAnnehmer.json?.error === 'unknown_request',
    `D2 ein Fremder kann nicht annehmen (${falscherAnnehmer.status}/${falscherAnnehmer.json?.error})`);
  check(ankerVon(HAUS) === gruender.id, 'D2b und der Anker steht weiter beim alten Gründer');

  // ══ F2. In der STANDZEIT geht nichts mehr hinein (1617af, Weg B) ═════════
  //
  // Die Frist nach dem Wegfall des Gründers ist eine reine Standzeit: 60 Tage
  // läuft das Haus normal weiter, dann fällt es. Kein Antrag, keine Annahme.
  //
  // HIER STAND BIS 1617af DAS GEGENTEIL — die Annahme galt als der EINE Weg,
  // der in der Frist noch offensteht, und E2c maß, dass sie die Frist löscht.
  // Über den ECHTEN Lösch-Weg gemessen (1617ab) trägt das nicht: die
  // Konto-Löschung nimmt den Antrag über beide Kennungs-Spalten mit, es ist also
  // gar keiner mehr da, den man annehmen könnte. Der alte Halt hing an einer
  // GESEEDETEN Frist, in der der Antrag noch lebte — eine Verfassung, die der
  // echte Weg nie herstellt.
  //
  // Gemessen wird deshalb an einem EIGENEN Haus, und zwar mit gesetzter Frist
  // UND lebendem Antrag: genau die Lage, in der die Sperre etwas tut. Ohne
  // Antrag wäre jede Zeile hier auch dann grün, wenn es die Sperre gar nicht
  // gäbe (dann käme `unknown_request` statt `founder_gone`).
  {
    const HAUS_SZ = 'space-1617-standzeit';
    const szG = await makeIdentity();
    const szN = await makeIdentity();
    seedeAnker(HAUS_SZ, szG.id);
    await anmelden(szG);
    const gestellt = await antrag(HAUS_SZ, szG, szG.id, szN.id);
    check(gestellt.status === 200, 'F2a Anker der Messung: ohne Frist geht der Antrag (sonst misst F2c nichts)');
    const szId = zeilenFuer(HAUS_SZ)[0]?.[0];
    const fg = await post('/admin/space-founder-transfer',
      { request_id: szId, aktion: 'freigeben', notiz: 'geprueft, Registerauszug lag vor' },
      { Authorization: `Bearer ${ADMIN_TOKEN}` });
    check(fg.status === 200 && zeilenFuer(HAUS_SZ)[0]?.[1] === 'approved',
      'F2b und er ist freigegeben — es gäbe also wirklich etwas anzunehmen');

    db.run(`UPDATE space_subscriptions SET founder_gone_at = ? WHERE space_id = ?`,
      [new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(), HAUS_SZ]);
    const frist = db.exec(`SELECT founder_gone_at FROM space_subscriptions WHERE space_id = ?`, [HAUS_SZ]);
    check(frist.length > 0 && !!frist[0].values[0][0], 'F2c Anker: die Frist steht wirklich');

    const neuerAntrag = await antrag(HAUS_SZ, szG, szG.id, szN.id);
    check(neuerAntrag.status === 409 && neuerAntrag.json?.error === 'founder_gone',
      `F2d in der Standzeit wird NICHT mehr beantragt (${neuerAntrag.status}/${neuerAntrag.json?.error})`);

    const spaeteAnnahme = await annehmen(HAUS_SZ, szId, szN);
    check(spaeteAnnahme.status === 409 && spaeteAnnahme.json?.error === 'founder_gone',
      `F2e und auch nicht mehr angenommen (${spaeteAnnahme.status}/${spaeteAnnahme.json?.error})`);
    check(ankerVon(HAUS_SZ) === szG.id,
      'F2f der Anker steht unverändert — er MUSS es, sonst wäre das Haus herrenlos');

    // ── 1617 Schritt AJ: die Frist muss ABFRAGBAR sein ────────────────────
    //
    // Der Server ruft die Standzeit einmal aus (`space_founder_gone`,
    // `broadcastToSpaceInsiders`) — an die, die in dem Augenblick angemeldet
    // sind. Wer offline war, erführe nie, dass sein Haus einen Endpunkt hat,
    // und stünde nach 60 Tagen vor dem Nichts. **Ein Rundruf ist eine
    // Benachrichtigung, kein Zustand** (Befund 1617n).
    //
    // Gemessen wird darum am Abruf, den jedes geöffnete Haus ohnehin macht.
    // `grace_ends_at` rechnet der SERVER: auf dem Gerät gerechnet käme bei
    // falsch gestellter Uhr ein anderer Tag heraus als der, an dem wirklich
    // abgebaut wird (**P16**).
    const szAbruf = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS_SZ)}/subscription`,
      { headers: await anmelden(szG) });
    const szStand = await szAbruf.json().catch(() => ({}));
    check(szAbruf.status === 200, `F2h Anker: der Abruf antwortet überhaupt (${szAbruf.status})`);
    check(!!szStand.founder_gone_at,
      'F2i der Abruf nennt die Standzeit — sonst erfährt sie nur, wer zufällig online war');
    // Kein Vergleich auf einen festen Tag: die Zusicherung ist „das Ende liegt
    // die volle Frist NACH dem Anfang", und die hält auch, wenn die 60 Tage
    // einmal andere werden. Ein fest eingetipptes Datum wäre ein Halt auf einen
    // Wert statt auf die Rechnung.
    const szAbstand = szStand.grace_ends_at && szStand.founder_gone_at
      ? new Date(szStand.grace_ends_at).getTime() - new Date(szStand.founder_gone_at).getTime()
      : null;
    check(szAbstand !== null && szAbstand > 0,
      'F2j und den Tag, an dem das Haus fällt — vom Server gerechnet, nicht vom Gerät');
    check(szAbstand === 60 * 24 * 3600 * 1000,
      `F2k das Ende liegt genau die zugesagte Frist nach dem Anfang (${szAbstand} ms)`);

    // Und die Gegenrichtung: ohne Frist trägt derselbe Antrag. Ohne diese Zeile
    // wären F2d/F2e auch dann grün, wenn der Weg aus einem anderen Grund
    // scheiterte (abgelaufene Freigabe, Tages-Bremse, kaputter Aufbau).
    db.run(`UPDATE space_subscriptions SET founder_gone_at = NULL WHERE space_id = ?`, [HAUS_SZ]);
    const dochAnnahme = await annehmen(HAUS_SZ, szId, szN);
    check(dochAnnahme.status === 200 && ankerVon(HAUS_SZ) === szN.id,
      `F2g ohne Frist geht dieselbe Annahme durch — die Sperre hängt an der Frist, nicht am Antrag (${dochAnnahme.status})`);

    // Die Gegenrichtung zu F2i/F2j: ohne Frist sagt der Abruf ausdrücklich
    // NICHTS. Ohne diesen Halt wären die beiden auch dann grün, wenn der Server
    // jedem Haus eine Frist meldete — und der Hinweis stünde für immer an jedem
    // Haus (**P16**). Das ist die Hälfte, die still falsch wird.
    const ohneFrist = await (await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS_SZ)}/subscription`,
      { headers: await anmelden(szN) })).json().catch(() => ({}));
    check(!ohneFrist.founder_gone_at && !ohneFrist.grace_ends_at,
      'F2l ohne Frist meldet derselbe Abruf keine — sonst stünde der Hinweis an jedem Haus');
  }

  // ══ F4. Nach einer ECHTEN Konto-Löschung — welcher Riegel greift wirklich ═══
  //
  // 1617t/1617x: Der CEO hat ausdrücklich verlangt, das VOR dem Riegel zu
  // messen — „bevor du einen Riegel baust, der nichts riegelt". Der Prüfer hatte
  // die Löschung damals nur NACHGEBILDET (vier am Code abgelesene Wirkungen);
  // F2 oben seedet `founder_gone_at` von Hand. Hier läuft `purgeSingleDeviceId`
  // wirklich.
  //
  // DAS ERGEBNIS IST NICHT, WAS DER RIEGEL NAHELEGT, und darum steht es hier:
  // nach einer echten Löschung antwortet der Antrag mit **403
  // `not_space_founder`** und die Annahme mit **404 `unknown_request`** — der
  // `founder_gone`-Riegel aus 1617af kommt gar nicht zum Zug. Zwei frühere
  // Wirkungen greifen vorher:
  //   * Schritt AF Punkt 5 leert `gruender_id` → es gibt keinen Gründer mehr,
  //     an dem sich ein Antragsteller messen könnte.
  //   * Schritt D räumt die Antrags-Zeile über BEIDE Kennungs-Spalten → es gibt
  //     nichts mehr anzunehmen.
  //
  // Der Riegel ist deshalb NICHT tot, sondern die zweite Linie: er trägt für
  // Bestands-Zeilen, deren Frist vor Schritt AF Punkt 5 gesetzt wurde (Kennung
  // steht dort noch), und er ist das, was übrig bleibt, wenn jemand später die
  // Leerung oder die Aufräum-Zeile ausbaut. Genau das messen die Mutanten im
  // Kopf: nimmt man eine der beiden früheren Wirkungen weg, fällt der Weg auf
  // `founder_gone` statt durchzugehen.
  {
    const HAUS_E = 'space-1617-echt';
    const eG = await makeIdentity();
    const eN = await makeIdentity();
    seedeAnker(HAUS_E, eG.id);
    await anmelden(eG);
    const eAntrag = await antrag(HAUS_E, eG, eG.id, eN.id);
    const eId = zeilenFuer(HAUS_E)[0]?.[0];
    const eFrei = await post('/admin/space-founder-transfer',
      { request_id: eId, aktion: 'freigeben', notiz: 'geprueft, Registerauszug lag vor' },
      { Authorization: `Bearer ${ADMIN_TOKEN}` });
    // F4a ist die VORBEDINGUNG und steht deshalb zuerst: ohne freigegebenen
    // Antrag misst F4d nur, dass ein nie freigegebener nicht angenommen wird —
    // grün aus dem falschen Grund. (Beim ersten Anlauf fiel die Freigabe auf
    // 400, weil die Notiz zu kurz war; das Ergebnis war damit wertlos.)
    check(eAntrag.status === 200 && eFrei.status === 200 && zeilenFuer(HAUS_E)[0]?.[1] === 'approved',
      `F4a Anker: ein FREIGEGEBENER Antrag steht (${eAntrag.status}/${eFrei.status})`);

    await serverMod.purgeSingleDeviceId(eG.id, { reason: 'smoke-1617t' });

    check(ankerVon(HAUS_E) === '',
      'F4b nach echter Löschung trägt der Anker keinen Gründer mehr (Schritt AF Punkt 5)');
    check(zeilenFuer(HAUS_E).length === 0,
      'F4c und die Antrags-Zeile ist weg (Schritt D, beide Kennungs-Spalten)');

    const eAntrag2 = await antrag(HAUS_E, eG, eG.id, eN.id);
    check(eAntrag2.status === 403 && eAntrag2.json?.error === 'not_space_founder',
      `F4d ein Antrag danach wird abgewiesen — am leeren Anker, nicht an der Frist (${eAntrag2.status}/${eAntrag2.json?.error})`);

    const eAnnahme = await annehmen(HAUS_E, eId, eN);
    check(eAnnahme.status === 404 && eAnnahme.json?.error === 'unknown_request',
      `F4e und die Annahme ebenso — es gibt die Zeile nicht mehr (${eAnnahme.status}/${eAnnahme.json?.error})`);
  }

  // ══ E. Die Annahme schwenkt den Anker — an EINER Stelle ═══════════════════
  const angenommen = await annehmen(HAUS, antragId, nachfolger);
  check(angenommen.status === 200 && angenommen.json?.status === 'completed',
    `E1 der Benannte nimmt an (${angenommen.status})`);
  check(ankerVon(HAUS) === nachfolger.id, 'E2 jetzt erst wandert der Anker');
  check(angenommen.json?.uebergabe?.new_founder_id === nachfolger.id,
    'E2b die Urkunde kommt in derselben Antwort zurück — ohne sie kennt sein Haus den Wechsel nicht');
  const nachher = zeilenFuer(HAUS);
  check(nachher.length === 1 && nachher[0][1] === 'completed', 'E3 die Zeile steht auf completed');

  // 1617af: HIER STAND E2c — „die 60-Tage-Frist erlischt mit der Annahme".
  // Der Halt ist ersatzlos weg, weil seine Verfassung nicht mehr vorkommt: in
  // der Frist wird gar nicht mehr angenommen (F2e oben). Das Löschen der Frist
  // in `moveFounderAnchor` bleibt als doppelter Boden stehen; es ist heute
  // unerreichbar, und ein Halt, der eine unerreichbare Zeile misst, müsste sich
  // seine Verfassung selbst bauen — genau die Sorte Messung, die dann etwas
  // anderes belegt als sie behauptet.

  // Die AL-H-ID gehört dem HAUS, nicht dem Menschen. Sie stand bis 1617 in
  // `founder-anchor.smoke.mjs`; dort gibt es keinen Gründer-Wechsel mehr, hier
  // schon.
  const alIdNachher = db.exec(
    `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'space'`, [HAUS]);
  check(alIdNachher.length > 0 && alIdNachher[0].values[0][0] === HAUS_ALHID,
    'E2d die AL-H-ID des Hauses überlebt den Gründer-Wechsel unverändert');

  const nochmal = await annehmen(HAUS, antragId, nachfolger);
  check(nochmal.status === 409 && nochmal.json?.error === 'not_approved',
    `E4 ein zweites Mal annehmen geht nicht (${nochmal.status}/${nochmal.json?.error})`);

  const sichtDanach = await get(`/space-founder-transfer?space_id=${HAUS}`, kopfGruender);
  check(sichtDanach.json?.request?.status === 'completed',
    'E5 der alte Gründer liest den Ausgang, obwohl er nicht mehr Gründer ist (S11)');

  // ══ G. Eine Ablehnung trägt ihren Grund — für den Antragsteller ═══════════
  const zurAblehnung = await antrag(HAUS_ABLEHN, gruender, gruender.id, nachfolger.id);
  check(zurAblehnung.status === 200, `G0 Antrag am Ablehn-Haus gestellt (${zurAblehnung.status})`);
  const ablehnung = await post('/admin/space-founder-transfer',
    { request_id: zurAblehnung.json.request_id, aktion: 'ablehnen', notiz: 'Die Einrichtung war unter der Nummer nicht erreichbar.' },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(ablehnung.status === 200 && ablehnung.json?.status === 'rejected', `G1 Ablehnung angenommen (${ablehnung.status})`);
  const grundBeimGruender = await get(`/space-founder-transfer?space_id=${HAUS_ABLEHN}`, kopfGruender);
  check(grundBeimGruender.json?.request?.rejection_reason === 'Die Einrichtung war unter der Nummer nicht erreichbar.',
    'G2 der Antragsteller liest den Grund (P14)');
  const grundBeimNachfolger = await get(`/space-founder-transfer?space_id=${HAUS_ABLEHN}`, kopfNachfolger);
  check(grundBeimNachfolger.json?.request?.status === 'rejected',
    'G3 der künftige Gründer erfährt, dass das Angebot weg ist (P16)');
  check(ankerVon(HAUS_ABLEHN) === gruender.id, 'G4 abgelehnt heißt: nichts hat sich bewegt');
  const nachAblehnung = await antrag(HAUS_ABLEHN, gruender, gruender.id, nachfolger.id);
  check(nachAblehnung.status === 200, `G5 nach einer Ablehnung ist ein neuer Antrag möglich (${nachAblehnung.status})`);

  // ══ H. Zurückziehen — auch nach der Freigabe ══════════════════════════════
  const zurRuecknahme = await antrag(HAUS_RUECK, gruender, gruender.id, nachfolger.id);
  const rueckId = zurRuecknahme.json?.request_id;
  async function zurueckziehen(spaceId, id, identity, { unterschreiber = null } = {}) {
    const timestamp = Date.now();
    const wer = unterschreiber ?? identity;
    const signature = await signiere(wer,
      `space-founder-transfer-withdraw|${spaceId}|${id}|${identity.id}|${timestamp}`);
    return post('/space-founder-transfer-withdraw', {
      space_id: spaceId, request_id: id, gruender_id: identity.id,
      signature, timestamp, gruender_public_key_jwk: wer.jwk,
    });
  }
  const fremdZurueck = await zurueckziehen(HAUS_RUECK, rueckId, fremd);
  check(fremdZurueck.status === 404 && fremdZurueck.json?.error === 'unknown_request',
    `H1 ein Fremder kann den Antrag nicht zurückziehen (${fremdZurueck.status}/${fremdZurueck.json?.error})`);
  // Die Kennung des Gründers zu behaupten reicht nicht — auch hier wird
  // unterschrieben (**S17**).
  const gefaelschtZurueck = await zurueckziehen(HAUS_RUECK, rueckId, gruender, { unterschreiber: fremd });
  check(gefaelschtZurueck.status === 401 && gefaelschtZurueck.json?.error === 'invalid_signature',
    `H1b die Kennung des Gründers behaupten reicht nicht (${gefaelschtZurueck.status}/${gefaelschtZurueck.json?.error})`);
  const zeileNochOffen = zeilenFuer(HAUS_RUECK);
  check(zeileNochOffen.length === 1 && zeileNochOffen[0][1] === 'pending',
    'H1c und der Antrag steht danach noch offen');
  const freigegeben = await post('/admin/space-founder-transfer',
    { request_id: rueckId, aktion: 'freigeben', notiz: 'Nachweis lag vor, alles in Ordnung' },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(freigegeben.status === 200, `H2 der Antrag ist freigegeben (${freigegeben.status})`);
  const zurueck = await zurueckziehen(HAUS_RUECK, rueckId, gruender);
  check(zurueck.status === 200 && zurueck.json?.status === 'withdrawn',
    `H3 der Gründer zieht ihn auch nach der Freigabe zurück (${zurueck.status})`);
  const spaeteAnnahme = await annehmen(HAUS_RUECK, rueckId, nachfolger);
  check(spaeteAnnahme.status === 409 && spaeteAnnahme.json?.error === 'not_approved',
    `H4 danach kann der Benannte nicht mehr annehmen (${spaeteAnnahme.status}/${spaeteAnnahme.json?.error})`);
  check(ankerVon(HAUS_RUECK) === gruender.id, 'H4b und der Anker steht unverändert');
  const nachRuecknahmeFreigabe = await post('/admin/space-founder-transfer',
    { request_id: rueckId, aktion: 'freigeben', notiz: 'zweiter Anlauf trotz Ruecknahme' },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  check(nachRuecknahmeFreigabe.status === 409 && nachRuecknahmeFreigabe.json?.error === 'not_pending',
    `H5 ein zurückgezogener Antrag lässt sich nicht mehr freigeben (${nachRuecknahmeFreigabe.status}/${nachRuecknahmeFreigabe.json?.error})`);

  // ══ F. Gründer-Wechsel zwischen Freigabe und Annahme ══════════════════════
  const zumWechsel = await antrag(HAUS_WECHSEL, gruender, gruender.id, nachfolger.id);
  const wechselId = zumWechsel.json?.request_id;
  await post('/admin/space-founder-transfer',
    { request_id: wechselId, aktion: 'freigeben', notiz: 'geprueft, Freigabe erteilt' },
    { Authorization: `Bearer ${ADMIN_TOKEN}` });
  // Das Haus wechselt inzwischen den Gründer (im Betrieb: ein anderer Weg hat
  // den Anker geschwenkt). Der freigegebene Antrag darf jetzt nicht mehr ziehen
  // — das Haus gehört dem, der es HEUTE hat.
  seedeAnker(HAUS_WECHSEL, dritter.id);
  const nachWechsel = await annehmen(HAUS_WECHSEL, wechselId, nachfolger);
  check(nachWechsel.status === 409 && nachWechsel.json?.error === 'not_anchor',
    `F1 nach einem Gründer-Wechsel geht die Annahme nicht mehr durch (${nachWechsel.status}/${nachWechsel.json?.error})`);
  check(ankerVon(HAUS_WECHSEL) === dritter.id, 'F1b der neue Anker bleibt stehen');
  // Und der tote Antrag darf das Haus nicht dauerhaft sperren: er ist nie mehr
  // vollziehbar, und zurückziehen könnte ihn nur der, der weg ist. Der heutige
  // Gründer stellt einen neuen — der alte wird dabei stillgelegt.
  //
  // Ohne diesen Riegel stand das Haus in einer Sackgasse: die Annahme fiel auf
  // `not_anchor`, jeder neue Antrag auf `request_open` (gemessen 1617d).
  const totVorher = zeilenFuer(HAUS_WECHSEL);
  check(totVorher.length === 1 && totVorher[0][1] === 'approved',
    'F2 der tote Antrag steht noch als freigegeben da (Anker der Messung)');
  const freigabeNachWechsel = await antrag(HAUS_WECHSEL, dritter, dritter.id, nachfolger.id);
  check(freigabeNachWechsel.status === 200,
    `F3 der HEUTIGE Gründer kommt trotzdem an seinen Weg heran (${freigabeNachWechsel.status}/${freigabeNachWechsel.json?.error})`);
  const totNachher = zeilenFuer(HAUS_WECHSEL)
    .filter(([id]) => id !== freigabeNachWechsel.json?.request_id);
  check(totNachher.length === 1 && totNachher[0][1] === 'withdrawn',
    'F3b und der tote Antrag ist dabei stillgelegt, nicht bloß übergangen');

  // ══ Der Modus-Riegel am Anker selbst ══════════════════════════════════════
  //
  // `moveFounderAnchor` nimmt seit 1617 nur noch `grant`. Über HTTP ist das
  // heute nicht erreichbar — die Endpunkte, die `give` und `claim` schickten,
  // sind ausgebaut, und `founder-anchor.smoke.mjs` misst genau das an der
  // Wirkung. Der Riegel IN der Funktion bliebe damit aber unbelegt: ein Mutant,
  // der ihn herausnimmt, machte dort keinen einzigen Halt rot.
  //
  // Er ist die letzte Linie, wenn jemand je wieder einen Aufrufer daneben baut.
  // Also wird er hier direkt gefragt, an derselben Funktion, die der
  // Antrags-Weg benutzt.
  const ANKER_HAUS = 'space-1617-modus';
  seedeAnker(ANKER_HAUS, gruender.id);
  for (const modus of ['give', 'claim', undefined, 'GRANT']) {
    const r = serverMod.moveFounderAnchor(ANKER_HAUS, {
      mode: modus, actorId: gruender.id, newFounderId: nachfolger.id,
    });
    check(r.ok === false && r.error === 'bad_mode',
      `M1 Modus ${JSON.stringify(modus)} wird abgewiesen (bekam ${JSON.stringify(r)})`);
  }
  check(ankerVon(ANKER_HAUS) === gruender.id, 'M1b und der Anker hat sich dabei nicht bewegt');
  const echt = serverMod.moveFounderAnchor(ANKER_HAUS, {
    mode: 'grant', actorId: gruender.id, newFounderId: nachfolger.id,
  });
  check(echt.ok === true && ankerVon(ANKER_HAUS) === nachfolger.id,
    'M2 der eine erlaubte Modus schwenkt — sonst prüfte M1 nur einen toten Weg');

  // ══ J. R6 — die Zeile stirbt mit dem Haus und mit dem Konto ═══════════════
  //
  // Gemessen an der EINEN Funktion, die beide Abbau-Pfade rufen. Eine
  // haus-gebundene Tabelle, die dort nicht eingetragen ist, überlebt jedes
  // abgebaute Haus — genau so ist es `space_channel_acl` (1018c) und der
  // Erben-Übergabe-Zeile (1183) ergangen.
  check(zeilenFuer(HAUS_WECHSEL).length > 0, 'J0 vor dem Abbau steht die Zeile da (Anker der Messung)');
  serverMod.purgeSpaceBoundRows(HAUS_WECHSEL);
  check(zeilenFuer(HAUS_WECHSEL).length === 0, 'J1 der Abbau des Hauses nimmt den Antrag mit (R6)');
  check(zeilenFuer(HAUS).length === 1, 'J1b und rührt die Anträge anderer Häuser nicht an');

  // Die Konto-Löschung fragt BEIDE Kennungs-Spalten. Gemessen am künftigen
  // Gründer — also an der Spalte, die eine Zeile mit nur `gruender_id` liegen
  // ließe.
  //
  // EIGENER Gründer für dieses Haus: die Tages-Bremse hängt am Antragsteller
  // (5 pro Tag), und `gruender` hat seine fünf oben aufgebraucht. Mit ihm
  // gemessen fiele J2 an der Bremse und J3 wäre blind — grün, weil gar keine
  // Zeile da war, die hätte überleben können.
  const kontoGruender = await makeIdentity();
  const HAUS_KONTO = 'space-1617-konto';
  seedeAnker(HAUS_KONTO, kontoGruender.id);
  const kontoAntrag = await antrag(HAUS_KONTO, kontoGruender, kontoGruender.id, nachfolger.id);
  check(kontoAntrag.status === 200 && zeilenFuer(HAUS_KONTO).length === 1,
    'J2 Antrag für die Konto-Messung steht (Anker der Messung)');
  await serverMod.purgeSingleDeviceId(nachfolger.id, { reason: "smoke-1617" });
  check(zeilenFuer(HAUS_KONTO).length === 0,
    'J3 das gelöschte Konto des KÜNFTIGEN Gründers nimmt den Antrag mit — nicht nur die Antragsteller-Spalte');

} catch (e) {
  failed = true;
  console.error('FEHLER:', e?.stack || e?.message || e);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  try { forgejo.close(); } catch {}
  console.log(`\n${ok} ok, ${bad} gefallen`);
  setTimeout(() => process.exit(bad > 0 || failed ? 1 : 0), 200).unref?.();
  if (bad > 0 || failed) process.exitCode = 1;
  process.exit(bad > 0 || failed ? 1 : 0);
}
