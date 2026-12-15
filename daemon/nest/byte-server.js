// Nest-Byte-Empfang — der eigene HTTP-Endpunkt des Nest-Speicher-Geräts (577h, Weg B).
//
// Variante A / Weg B: das immer-an Speicher-Gerät kann WebRTC von sich aus nicht
// initiieren; darum öffnet es eine EIGENE erreichbare Adresse, zu der die Geräte des
// Besitzers ihre verschlüsselten Nest-Bytes DIREKT hochladen — kein Server im Pfad,
// kein Fremd-Baustein (reines Node-`http`). Der Server hilft anderswo nur beim
// Sich-Finden; hier fließen die Bytes Gerät→Gerät.
//
// Auth: Bearer-Token, das BEIDE Seiten aus dem Konto-Geheimnis ableiten (662,
// verteilt über den E2E-Kopplungs-Anker) — nur Konto-Geräte kennen es, der Server
// kann es nicht nachrechnen. Der Body ist E2E mit dem ebenfalls abgeleiteten
// AES-GCM-Schlüssel verschlüsselt; das Gerät entschlüsselt mit demselben Material
// (es ist der Besitzer-Knoten, kein fremder Server), prüft den Klartext-
// Fingerabdruck gegen den angekündigten und legt die Bytes via `nestStorage.accept`
// ab (dopplungsfrei, inhalts-adressiert, Limit-geprüft).
//
//   PUT /nest/object
//     Authorization: Bearer <authToken>
//     X-Nest-Area:  photos | videos | documents
//     X-Nest-Hash:  <sha256-hex der Klartext-Bytes>
//     X-Nest-Name:  <url-encoded Anzeigename>     (optional)
//     X-Nest-Mime:  <mime>                         (optional)
//     Body: iv(12) || ciphertext || authTag(16)
//   → 200 { ok, hash, deduped? }   | 401 Auth | 400 Format | 409 Hash | 413 zu groß
//     (NEST_BYTE_MAX_BYTES) | 507 Limit
//   Jede angemeldete Route: 429 + Retry-After, wenn diese IP zu oft 401 bekam.
//
//   Dieser Ein-Stück-Weg bleibt für kleine Dateien und ältere Apps, gedeckelt
//   durch NEST_BYTE_MAX_BYTES (er hält den Body ganz im RAM). Alles Größere geht
//   in Stücken (2916b, nest-uploads.js) — dort gibt es keine Größen-Decke,
//   nur den Platz:
//
//   POST   /nest/upload           Body iv‖ct+tag über JSON
//     { hash, area, name?, mime?, totalBytes, pieceBytes? }
//     → 200 { ok, id, state:'open', pieceBytes, pieces, held, have }  (have =
//       Bitkarte base64; läuft derselbe Inhalt schon, kommt DER Upload zurück)
//     → 200 { ok, state:'done', hash, deduped:true }  (liegt schon hier)
//     → 507 { error:'quota_exceeded'|'disk_full', neededBytes, usedBytes,
//             limitBytes, freeBytes }  — VOR dem ersten Byte
//   PUT    /nest/upload/<id>/<n>  Body iv‖ct+tag über Stück n (0-basiert;
//     jedes Stück pieceBytes lang, das letzte der Rest)
//     → 200 { ok, held, complete } | 507 disk_full (Upload beendet) | 404 | 409
//   GET    /nest/upload/<id>      → 200 { ok, state, held, have, … } | 404
//   POST   /nest/upload/<id>/finish → 200 { ok, hash, deduped, state:'done' }
//     | 202 { state:'verifying' } (dann über GET weiter) | 409 hash_mismatch
//     oder incomplete | 507
//   DELETE /nest/upload/<id>      → 200 (Upload verworfen)
//
//   GET  /nest/health  → 200 { ok: true, sig: 1 }   (Erreichbarkeits-Prüfung;
//     `sig: 1` = versteht `Nest-Sig`-Anmeldung, 2916j — ohne Anmeldung lesbar)
//
//   Rückholweg (843) — gleiche Auth, Antwort verschlüsselt (`iv‖ct+tag`):
//   GET  /nest/objects[?area=photos|videos|documents]
//     Authorization: Bearer — Antwort: iv‖ct+tag über JSON
//       { ok, objects: [{ hash, area, name, mime, sizeBytes, storedAt }] }
//   GET  /nest/object/<sha256-hex>
//     Authorization: Bearer — Antwort: iv‖ct+tag über die KLARTEXT-Bytes
//       (der Client entschlüsselt mit demselben Konto-Material und prüft den
//        Fingerabdruck) | 404, wenn der Fingerabdruck hier nicht gehalten wird
//       | 413 { error:'use_ranges', sizeBytes }, wenn der Inhalt größer als
//        NEST_BYTE_MAX_BYTES ist — dann in Stücken holen:
//   GET  /nest/object/<sha256-hex>?offset=<o>&length=<l>
//     Antwort: iv‖ct+tag über die Klartext-Bytes [o, o+l) (l ≤ 16 MiB),
//       Kopfzeile X-Nest-Size = Gesamtgröße | 416, wenn o hinter dem Ende liegt
//
// 4307h — SEALED AT REST (core/src/formats/nest_rest.rs; card 10 „Nest —
// content sealed at rest"). The account's devices seal every object, its meta
// and its folder entry with keys from the account secret, which this Nest
// never holds. What comes here is ciphertext under an address (HMAC of the
// plain hash under a key of the account); name, type, area, plain hash and
// folder paths never reach this Nest. The wire:
//   POST /nest/upload  { addr, sealedSize, pieceBytes?, pin?, ctHash?, meta? }
//     pieces = slices of the SEALED object (each in the transport seal);
//     POST /nest/upload/<id>/finish  body { ctHash, meta? } (transport seal) —
//     the bytes received must hash to ctHash. Without `addr`: 426 rest_required.
//   PUT  /nest/object  X-Nest-Addr, X-Nest-CtHash, X-Nest-Meta?, X-Nest-Pin?
//     (one piece, the body the transport-sealed sealed object). Without
//     X-Nest-Addr: 426 rest_required — no new plaintext lands.
//   GET  /nest/object/<addr>[?offset=&length=] — the SEALED bytes (ranges in
//     sealed offsets, X-Nest-Size = sealed size); the device opens them.
//   GET  /nest/held/<addr>?n=<nonce>&v=3 → { held, proof } with proof =
//     ECDSA-P256(identity, "nest-held\nv3\n" deviceId "\n" addr "\n" ctHash "\n" nonce),
//     r‖s base64url (6116al — no account secret)
//   GET  /nest/held/<addr>?n=<nonce>&v=2 → { held, proof } with
//     proof = HMAC(authToken, "nest-held\nv2\n" addr "\n" ctHash "\n" nonce).
//   GET  /nest/objects → sealed rows { addr, sizeBytes (sealed), storedAt, meta }
//     beside the plain rows from before, those marked `legacy: 1`.
//   Folders: see the folder block below.
//   GET  /nest/health → … rest: 1.
// The plain rows from before (objects, folders, folder_entries) stay
// readable and deletable as legacy; step 4307i moves them.
//
// Abgleich-Speicher (717 Welle D — das Nest als Daten-Drehscheibe):
//   POST /nest/sync/push   Authorization: Bearer — Body: iv||ct||tag über
//     JSON { changes: NestChangeEntry[] } → 200 { ok, applied, maxSeq }
//   GET  /nest/sync/pull?since=<seq>  Authorization: Bearer — Antwort: iv||ct||tag
//     über JSON { maxSeq, full, changes } (Nutzer-DATEN verlassen das Nest nie
//     im Klartext, auch nicht auf dem direkten Konto-eigenen Weg)
//
// Postfach (4220ba — was Kontakte abgaben, während meine Geräte weg waren):
//   GET  /nest/mail?since=<seq>[&v=2]  — Antwort iv||ct||tag über JSON
//     { ok, nest:{id,jwk}, items:[{seq,id,from,jwk,inner,sig,to,kind,at}], more, mailKey, plainLeft, unreadable }
//     5145: mit v=2 nur die versiegelten Zeilen [{seq,id,sealed}] (PWv1 an den Postschlüssel)
//   POST /nest/mail/key          — Body iv||ct||tag über JSON { jwk, wrapped } → { ok, state } | 409 exists
//   POST /nest/mail/taken        — Body iv||ct||tag über JSON { ids } → { ok, taken }
//
// Konto-Rettung (867 — der Weg zurück OHNE Bestandsgerät):
//   PUT    /nest/recovery  Authorization: Bearer (Konto) — Body iv||ct||tag über
//     JSON { recoveryId, sealed, replace? } → 200 { ok, storedAt } | 409, wenn hier
//     schon ein Tresor mit ANDERER Marke liegt und `replace` nicht gesetzt ist.
//     Der Tresor ist mit einem aus dem EUDI-Nachweis abgeleiteten Schlüssel
//     verschlossen; DIESES GERÄT KANN IHN NICHT ÖFFNEN, es hält nur den Umschlag.
//   GET    /nest/recovery  Authorization: Bearer <recoveryId> — NICHT der
//     Konto-Bearer: das wiederherstellende Gerät hat das Konto-Geheimnis ja
//     gerade nicht. → 200 { ok, sealed, storedAt } | 401 falsche Marke |
//     404 kein Tresor hinterlegt
//     5671: every place (owner and guests) keeps its own vault; GET finds it
//     by the recoveryId across all places, with or without `X-Nest-Place`.
//     PUT/DELETE/state touch only the signed-in place's own vault, so the
//     owner can neither read nor reset a guest's.
//   DELETE /nest/recovery  Authorization: Bearer (Konto) → 200 { ok }
//   GET    /nest/recovery/state  Authorization: Bearer (Konto) →
//     200 { ok, hasVault, recoveryId, storedAt } — damit die App ihre Anzeige am
//     echten Stand prüfen kann statt am eigenen Merker.

// CORS (2098br): die Oberfläche ist ein BROWSER (WebView der Hülle bzw. echter
// Browser). Sie schickt vor jedem `fetch` mit eigenen Kopfzeilen — und das sind
// hier alle, schon wegen `Authorization` — eine Vorabfrage (`OPTIONS`), und zwar
// laut Spezifikation OHNE Anmeldung. Die darf deshalb NICHT durch die
// Bearer-Prüfung laufen; tut sie es, kommt die eigentliche Anfrage nie los. Und
// jede Antwort braucht die `Access-Control-Allow-Origin`-Zeile, sonst wirft der
// Browser sie weg, nachdem sie angekommen ist. Beides sieht von außen wie
// „Gerät nicht erreichbar" aus, obwohl das Gerät sauber antwortet — `curl` und
// PowerShell schicken keine Vorabfrage und halten sich an keine CORS-Regel, also
// meldet jeder Weg NEBEN dem Browser „gesund".
//
//   OPTIONS <jeder Pfad>  (Vorabfrage, ohne Anmeldung)
//     → 204 + Allow-Origin/-Methods/-Headers  | 403, wenn der Origin fremd ist
//
// Welcher Origin erlaubt ist, steht in `APP_ORIGINS` + `isAllowedOrigin` — eine
// LISTE, kein `*`. Ein Gerät, das im eigenen Netz ohne TLS lauscht, mit `*` zu
// öffnen hieße: jede Seite, die der Besitzer irgendwo im Browser offen hat, darf
// dieses Nest anreden. Dass hier hinter allem ein Bearer-Token steht, das eine
// fremde Seite nicht kennt, macht den Unterschied klein — aber „klein" ist kein
// Grund, die Tür aufzulassen. Eigene Adressen trägt der Besitzer über
// `NEST_ALLOWED_ORIGINS` nach.

import { createServer } from 'http';
import { createHash, createHmac } from 'crypto';
import { join } from 'path';
import { createUploadManager, PIECE_MAX_BYTES } from './nest-uploads.js';
import { emergencyRecord, writeEmergencyRecord } from './nest-emergency.js';
import { deriveNestByteMaterial, tokenMatches, signatureMatches, signatureV2Matches, nestVerifierFromToken, decryptUploadBody, encryptResponseBody, SIGNATURE_WINDOW_MS, sealedKey, sealEnvelope, openEnvelope, isSealV2, openEnvelopeV2, signHeldV3 } from './nest-byte-crypto.js';
import { runHandler } from './nest-line-http.js';
import { contactLineKey, lineBoot, lineKeysFor, dropLineRefs, lineRegistered, lineVaultState, unlockLineVault, LINE_REFS_PER_CALL, LINE_REFS_VERSION } from './nest-contact-line.js';
import { checkMailKey } from './nest-mail-seal.js';
import { parseStorageLimit } from './storage-quota.js';
import { createRotationDoor, HANDOVER_MAX_BYTES } from './nest-rotation.js';
import { readFileSync as readFileSyncFs, openSync, readSync, closeSync } from 'fs';
import { createFolderStore, folderIdOk } from './folder-store.js';
import { restMetaOk } from './nest-uploads.js';

const HEX64 = /^[0-9a-f]{64}$/;
import { mergePolicyPatch, normalizePolicy, readStatusFile, updateRequested, updateStateForApp, hostStateForApp, writePolicyFile, writePowerRequest, writeUpdateRequest } from './nest-update.js';
import { RELAY_REACH_STORE_KEY, mergeRelayPatch, nestTurnCredentials, normalizeRelay, readTurnSecret, relayStateForApp, writeRelayFile } from './nest-relay.js';
import { GUESTS_CEILING } from './places.js';

/**
 * 4225v: this program's version (`version.json` next to it, from the bundle;
 * scripts/nest-version.mjs keeps it). null when the file is missing.
 */
export function readNestVersion() {
  try {
    const v = JSON.parse(readFileSyncFs(new URL('./version.json', import.meta.url), 'utf8')).version;
    return typeof v === 'string' && v ? v.slice(0, 32) : null;
  } catch {
    return null;
  }
}

// 4225z/A: `folders` — the content of a device's synced folders (folder-store.js).
const AREAS = new Set(['photos', 'videos', 'documents', 'folders']);
/** Höchstgröße eines Einstellungs-Body (verschlüsseltes kleines JSON). */
const SETTINGS_MAX_BYTES = 64 * 1024;
/** Höchstgröße eines Abgleich-Push (verschlüsseltes JSON; Voll-Stand inklusive). */
const SYNC_PUSH_MAX_BYTES = 32 * 1024 * 1024;
/** 4220ba: mail items per page of GET /nest/mail (one item is at most 8 MiB sealed, opened smaller). */
const MAIL_PAGE = 20;
const MAIL_PAGE_BYTES = 16 * 1024 * 1024;
/** 4353e: the largest range of a mail body one GET /nest/mail/body answers. */
const MAIL_BODY_RANGE_MAX = 4 * 1024 * 1024;
/** Höchstgröße des Konto-Rettungs-Tresors (867 — Marke + kleiner Umschlag). */
const RECOVERY_MAX_BYTES = 16 * 1024;

/**
 * Die Ursprünge, die die Aregoland-Oberfläche wirklich hat. Entweder liegt sie
 * lokal in der Hülle (Tauri: eigenes Schema bzw. `tauri.localhost`; die
 * Apple-Hülle für Mac, iPhone und iPad: `aregoland://app.localhost`) oder sie
 * kommt von einer der Backend-Adressen (Web/PWA). Mehr gibt es nicht — alles
 * andere ist eine fremde Seite im selben Browser.
 */
const APP_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  // 4238n: die Apple-Hülle (native/ios, ShellOrigin). Ohne sie wies jedes Nest
  // die Mac-App ab („Antwortet, lässt die App nicht herein", gemessen 03.11.2026).
  'aregoland://app.localhost',
  'https://app.aregoland.eu',
  'https://app.aregoland.de',
  'https://app.aregoland.com',
  // Die Spielwiese: nginx liefert dasselbe Test-Bundle unter beiden Namen aus,
  // `dev.aregoland.de` ist der kanonische (dev.aregoland.com leitet dorthin um).
  'https://dev.aregoland.de',
  'https://dev.aregoland.eu',
]);

/** Methoden, die dieser Server wirklich bedient (Vorabfrage-Antwort). */
const CORS_METHODS = 'GET, PUT, POST, DELETE, OPTIONS';

/**
 * Kopfzeilen, die die App mitschickt. `authorization` + `content-type` auf allen
 * Pfaden, die vier `x-nest-*` beim Upload (`PUT /nest/object`). Fehlt eine davon
 * hier, lehnt der BROWSER die Anfrage ab — dieser Server sähe sie nie und hätte
 * nichts zu melden. Wer dem Upload eine Kopfzeile hinzufügt, trägt sie hier ein;
 * `tests/nest-cors.smoke.mjs` fährt genau den Satz, den der Upload schickt.
 */
const CORS_HEADERS = 'authorization, content-type, x-nest-place, x-nest-area, x-nest-hash, x-nest-name, x-nest-mime, x-nest-addr, x-nest-cthash, x-nest-meta, x-nest-pin';

/** Kopfzeilen der Antwort, die die App lesen darf (Gesamtgröße beim Stück-Holen). */
const CORS_EXPOSE = 'x-nest-size, x-nest-time';

/** Höchstgröße des Kopfes, der einen Stück-Upload eröffnet (verschlüsseltes JSON). */
const UPLOAD_OPEN_MAX_BYTES = 64 * 1024;

/** Wie lange der Browser eine Vorabfrage aufheben darf. Ohne das käme vor JEDEM
 *  hochgeladenen Objekt eine zweite Anfrage über die Leitung. */
const CORS_MAX_AGE = '600';

/** Zusätzliche Ursprünge aus der Umgebung (`NEST_ALLOWED_ORIGINS`, kommagetrennt). */
function parseExtraOrigins(raw) {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
}

/**
 * Darf diese Seite dieses Nest anreden? Die feste Liste, die Nachträge des
 * Besitzers — und `localhost`/`127.0.0.1` auf JEDEM Port: das ist der
 * Entwicklungs-Server und die App, die jemand selbst auf seinem Rechner
 * ausliefert. Alles andere: nein.
 */
function isAllowedOrigin(origin, extra) {
  if (!origin) return false;
  if (APP_ORIGINS.has(origin)) return true;
  if (extra.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

/** Für das Log: ein fremder Origin ist Text von außen — Steuerzeichen raus,
 *  Länge deckeln, damit er keine Log-Zeile fälschen kann. */
function safeOrigin(origin) {
  // eslint-disable-next-line no-control-regex
  return String(origin).replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, 120);
}

/** Fehler-Markierung von `readBody`, wenn der Body über dem Limit liegt. */
const TOO_LARGE = 'too_large';

/**
 * Liest den Body in den Speicher — höchstens `maxBytes`. Kündigt `Content-Length`
 * schon mehr an, wird gar nicht erst gelesen. Läuft der Body beim Lesen über,
 * hören wir auf zu puffern und zu lesen (`pause`), statt den Socket hart zu
 * schließen — sonst sähe der Client einen Verbindungs-Abbruch statt der 413.
 * Die Antwort samt Schließen macht danach `sendTooLarge`.
 */
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(new Error(TOO_LARGE));
      return;
    }
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > maxBytes) {
        over = true;
        chunks.length = 0;
        req.pause();
        reject(new Error(TOO_LARGE));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

/**
 * 413 sauber beantworten, obwohl der Body (noch) nicht gelesen ist: Antwort mit
 * `Connection: close` schreiben und erst NACH dem Senden die Verbindung
 * schließen — der Rest des Bodys wird nicht mehr gelesen.
 */
function sendTooLarge(req, res) {
  res.setHeader('Connection', 'close');
  res.on('finish', () => { try { req.destroy(); } catch { /* schon zu */ } });
  sendJson(res, 413, { ok: false, error: TOO_LARGE });
}

/**
 * Bremse für falsche Anmeldungen (je Absender-IP, nur im Speicher). Wer in
 * `AUTH_FAIL_WINDOW_MS` mehr als `AUTH_FAIL_MAX` mal mit 401 abgewiesen wurde,
 * bekommt für `AUTH_BLOCK_MS` auf jede angemeldete Route 429, OHNE dass sein
 * Token noch verglichen wird — Raten wird so langsam. Hinter einem Proxy teilen
 * sich alle Clients die Proxy-IP; das nehmen wir in Kauf (das Gerät hört
 * normalerweise direkt). Abgelaufene Einträge fliegen beim Zugriff raus, die
 * Tabelle ist nach oben gedeckelt.
 */
const AUTH_FAIL_MAX = 10;
const AUTH_FAIL_WINDOW_MS = 60 * 1000;
const AUTH_BLOCK_MS = 5 * 60 * 1000;
const AUTH_TABLE_MAX = 4096;

export function createAuthThrottle({ now = () => Date.now() } = {}) {
  /** ip → { count, windowStart, blockedUntil } */
  const table = new Map();

  function prune(t) {
    for (const [ip, e] of table) {
      if (e.blockedUntil <= t && t - e.windowStart > AUTH_FAIL_WINDOW_MS) table.delete(ip);
    }
    // Immer noch zu voll (Flut aus vielen Adressen): die ältesten zuerst raus.
    while (table.size > AUTH_TABLE_MAX) table.delete(table.keys().next().value);
  }

  return {
    /** Gesperrt? → Sekunden bis zum Ende der Sperre, sonst 0. */
    blockedFor(ip) {
      const e = table.get(ip);
      if (!e) return 0;
      const t = now();
      return e.blockedUntil > t ? Math.ceil((e.blockedUntil - t) / 1000) : 0;
    },
    fail(ip) {
      const t = now();
      let e = table.get(ip);
      if (!e || t - e.windowStart > AUTH_FAIL_WINDOW_MS) {
        e = { count: 0, windowStart: t, blockedUntil: e?.blockedUntil ?? 0 };
      }
      e.count += 1;
      if (e.count > AUTH_FAIL_MAX) e.blockedUntil = t + AUTH_BLOCK_MS;
      table.delete(ip);
      table.set(ip, e);
      if (table.size > AUTH_TABLE_MAX / 2) prune(t);
    },
    succeed(ip) { table.delete(ip); },
    get size() { return table.size; },
  };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/**
 * Startet den Byte-Empfangs-Server. `nestStorage` ist die Speicher-Schicht
 * (nest-storage.js), `material` Byte-Schlüssel + Konto-Token aus der Kopplung
 * (662; seit 4307g nie das Konto-Geheimnis selbst), `store` der lokale Konto-Store (Name + Limit
 * persistieren), `account` die Konto-Bindung (Geräte-ID + Default-Name). Gibt
 * einen `{ server, close() }`-Handle zurück. Bei bytePort=0 oder fehlendem
 * Konto-Geheimnis (Bestands-Kopplung vor 662 — neu koppeln) läuft nichts (aus).
 *
 * Neben dem Byte-Empfang (`PUT /nest/object`) bietet der Server die
 * App-Einstellungen des Nests (588b): `GET/PUT /nest/settings` setzen Geräte-Name
 * und Speicher-Limit aus der App über DENSELBEN gekoppelten Kanal (Bearer-Token
 * aus dem Konto-Geheimnis, verschlüsselter Body) — nicht mehr beim Install.
 */
export function startByteServer(opts) {
  const { cfg, log = () => {} } = opts;
  const throttle = opts.throttle ?? createAuthThrottle();
  const place = createPlaceHandler({ ...opts, throttle, owner: true, tag: null });
  if (!place.handle) return { server: null, close() {} };
  const door = startByteListener({ cfg, places: singlePlace(place), throttle, log });
  return {
    server: door.server,
    handle: place.handle,
    close() { place.close(); door.close(); },
  };
}

/** 5668: a registry of just one place (the owner) — what startByteServer runs. */
function singlePlace(place) {
  return { owner: () => place, byTag: () => null, all: () => [place] };
}

/** 5668: what a place tag looks like in `X-Nest-Place` (the owner has none). */
export const PLACE_TAG = /^[A-Za-z0-9_-]{8,64}$/;
/** 5668: at most this many places share one Nest — the owner and the guests' ceiling (5593c; 5669 places.js). */
export const PLACES_MAX = GUESTS_CEILING + 1;

/** 4308: the largest sealed envelope either way (one-piece object, sync push), with room for the head. */
function sealedMaxFor(cfg) {
  return Math.max(cfg.byteMaxBytes || 0, PIECE_MAX_BYTES, SYNC_PUSH_MAX_BYTES) + 1024 * 1024;
}

/**
 * 5668: the sealed door (4308) — opens the envelope with the key of each
 * candidate place in turn (≤ PLACES_MAX; the own first) and runs the inner
 * request through the handler of the place whose key opened it. The tag
 * never travels in clear for it: on a plain-http line nobody reads which
 * place a sealed request is for. None opens it = one failed sign-in.
 */
async function sealedDoor(req, res, { candidates, throttle, origin, sealedMax }) {
  if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
  const ip = req.socket.remoteAddress || '';
  const waitS = throttle.blockedFor(ip);
  if (waitS > 0) {
    res.setHeader('Retry-After', String(waitS));
    sendJson(res, 429, { ok: false, error: 'too_many_auth_failures' });
    return;
  }
  let sealed;
  try { sealed = await readBody(req, sealedMax); }
  catch { sendTooLarge(req, res); return; }
  let k = null;
  let opened = null;
  let target = null;
  // 6116e: v2 is sealed to an identity key of this Nest — no account key
  // opens it. The owner's key first: `place` in its head names a guest place,
  // else it is the owner's. 6116ap: else each guest place's OWN key (the guest
  // seals to the place its account lists) — the place whose key opens it.
  if (isSealV2(sealed)) {
    const all = candidates.slice(0, PLACES_MAX);
    const own = all[0]?.openV2 ? all[0].openV2(sealed) : null;
    if (own) {
      const place = own.head.place;
      const c = place == null ? all[0] : all.find((x) => x?.handle && x.tag === place);
      if (c?.handle) { k = own.answerKey; opened = own; target = c.handle; }
    } else {
      for (const c of all.slice(1)) {
        const o = c?.handle && c.openV2 ? c.openV2(sealed) : null;
        if (o) { k = o.answerKey; opened = o; target = c.handle; break; }
      }
    }
  }
  for (const c of (opened ? [] : candidates.slice(0, PLACES_MAX))) {
    const ck = c?.handle ? c.sealedKey() : null;
    if (!ck) continue;
    const o = openEnvelope(ck, sealed);
    if (o) { k = ck; opened = o; target = c.handle; c.noteUse?.(); break; }
  }
  const inner = opened?.head;
  const innerOk = !!inner && typeof inner.id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(inner.id)
    && typeof inner.method === 'string' && /^[A-Z]{3,7}$/.test(inner.method)
    && typeof inner.path === 'string' && inner.path.startsWith('/nest/') && !inner.path.startsWith('/nest/sealed')
    && inner.path.length <= 2048;
  if (!opened) {
    throttle.fail(ip);
    sendJson(res, 401, { ok: false, error: 'unauthorized' });
    return;
  }
  if (!innerOk) { sendJson(res, 400, { ok: false, error: 'bad_envelope' }); return; }
  const headers = {};
  if (inner.headers && typeof inner.headers === 'object') {
    for (const [hk, hv] of Object.entries(inner.headers)) {
      if (typeof hv === 'string' && hk.toLowerCase() !== 'content-length') headers[hk.toLowerCase()] = hv;
    }
  }
  if (origin) headers.origin = origin;
  // 6116ak: only a v2 envelope may say its bodies go plain inside.
  const plainBodies = inner.v === 2 && inner.plain === 1;
  const r = await runHandler(target, { method: inner.method, path: inner.path, headers, body: opened.body }, { remoteAddress: ip, maxBody: sealedMax, plainBodies });
  // The CORS lines are the envelope's own; inside they say nothing.
  const outHeaders = {};
  for (const [hk, hv] of Object.entries(r.headers)) if (!hk.startsWith('access-control-') && hk !== 'vary') outHeaders[hk] = hv;
  const answer = sealEnvelope(k, { v: inner.v, id: inner.id, status: r.status, headers: outHeaders }, r.body);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': answer.length, 'Cache-Control': 'no-store' });
  res.end(answer);
}

/**
 * 5668: ONE listener for all places of this Nest (5593c). A request names its
 * place in `X-Nest-Place: <tag>`; without it it is the owner's — every app out
 * there keeps working unchanged. The sealed door needs no tag: it tries the
 * keys of all places. A tag no place carries is a failed sign-in (the brake
 * counts it), so tags cannot be probed; the preflight and the health probe
 * stay the owner's (they touch no place).
 * `places`: { owner() → place, byTag(tag) → place|null, all() → [place] }.
 */
export function startByteListener({ cfg, places, throttle = createAuthThrottle(), log = () => {} }) {
  if (!cfg.bytePort) {
    log('[nest-byte] Keine eigene Adresse (NEST_BYTE_PORT=0) — erreichbar nur über die direkte Leitung.');
    return { server: null, close() {} };
  }
  const route = (req, res) => {
    const raw = req.headers['x-nest-place'];
    const tag = typeof raw === 'string' ? raw.trim() : '';
    const owner = places.owner();
    if (!tag) return owner.handle(req, res);
    if (req.method === 'OPTIONS' || (req.method === 'GET' && req.url === '/nest/health')) return owner.handle(req, res);
    // 5670: the guest's claim of an invitation (place-claim.js) — the place does not run yet.
    const invited = req.url === '/nest/place/claim' && PLACE_TAG.test(tag) ? places.claims?.pendingByTag(tag) ?? null : null;
    if (invited) return claimDoor(req, res, { entry: invited, claims: places.claims, cfg, throttle });
    const place = PLACE_TAG.test(tag) ? places.byTag(tag) : null;
    if (place?.handle) return place.handle(req, res);
    // An unknown place answers like a wrong sign-in (CORS from the owner's handler).
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    res.setHeader('Vary', 'Origin');
    if (isAllowedOrigin(origin, parseExtraOrigins(cfg.allowedOrigins))) res.setHeader('Access-Control-Allow-Origin', origin);
    const ip = req.socket.remoteAddress || '';
    const waitS = throttle.blockedFor(ip);
    if (waitS > 0) {
      res.setHeader('Retry-After', String(waitS));
      sendJson(res, 429, { ok: false, error: 'too_many_auth_failures' });
      return;
    }
    throttle.fail(ip);
    req.resume();
    sendJson(res, 401, { ok: false, error: 'unauthorized' });
  };
  const server = createServer(route);
  server.on('error', (err) => {
    log(`[nest-byte] HTTP-Server-Fehler: ${err.message}`);
  });
  server.listen(cfg.bytePort, cfg.byteHost, () => {
    log(`[nest-byte] Byte-Empfang bereit auf ${cfg.byteHost}:${cfg.bytePort} (PUT/GET /nest/object(s), /nest/upload in Stücken, GET/PUT /nest/settings, POST/GET /nest/sync).`);
    log('[nest-byte] Diese Adresse trägt der Besitzer in der App als Nest-Speicher-Gerät ein — dort stellt er auch Name + Limit ein.');
  });
  return {
    server,
    close() {
      try { server.close(); } catch {}
      // Offene Keep-Alive-Leitungen gleich mit zu — sonst schickt ein Client
      // nach einem Neustart seine nächste Anfrage noch über eine tote Leitung.
      try { server.closeAllConnections(); } catch {}
    },
  };
}

/**
 * 5670: POST /nest/place/claim with `X-Nest-Place: <tag>` of an invitation.
 * The body is sealed with the key derived from the claim (the claim itself
 * never travels): { nest_key, nest_auth, eudi_hash, storage_proof }. What does
 * not open is a failed sign-in (the brake counts it). The answer is sealed
 * with the same key: 200 { ok, deviceId } | 400 | 409 | 410.
 */
async function claimDoor(req, res, { entry, claims, cfg, throttle }) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  res.setHeader('Vary', 'Origin');
  if (isAllowedOrigin(origin, parseExtraOrigins(cfg.allowedOrigins))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSE);
  }
  if (req.method !== 'POST') { req.resume(); sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
  const ip = req.socket.remoteAddress || '';
  const waitS = throttle.blockedFor(ip);
  if (waitS > 0) {
    req.resume();
    res.setHeader('Retry-After', String(waitS));
    sendJson(res, 429, { ok: false, error: 'too_many_auth_failures' });
    return;
  }
  let body;
  try { body = await readBody(req, SETTINGS_MAX_BYTES); }
  catch { sendTooLarge(req, res); return; }
  const r = await runClaim(entry, claims, body, { throttle, who: ip });
  if (!r.sealed) { sendJson(res, r.status, r.body); return; }
  res.writeHead(r.status, { 'Content-Type': 'application/octet-stream', 'Content-Length': r.sealed.length, 'Cache-Control': 'no-store' });
  res.end(r.sealed);
}

/** 6267: the largest sealed claim body, at the address and over the line. */
export const CLAIM_MAX_BYTES = SETTINGS_MAX_BYTES;

/**
 * 5670/6267: one claim, its body still sealed — THE claim, whichever way it
 * came (the address's `claimDoor`, or a contact's line, `claimOverLine`).
 * `who` = the brake's key (the sender's address, or `line:<device>`).
 * → `{ status, sealed }` (the answer sealed with the claim's key) or
 * `{ status, body }` (plain: the body did not open, or the brake holds).
 */
async function runClaim(entry, claims, body, { throttle, who }) {
  const waitS = throttle.blockedFor(who);
  if (waitS > 0) return { status: 429, body: { ok: false, error: 'too_many_auth_failures' } };
  const plain = decryptUploadBody(entry.key, body);
  if (!plain) { throttle.fail(who); return { status: 401, body: { ok: false, error: 'unauthorized' } }; }
  throttle.succeed(who);
  let payload = null;
  try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
  const r = payload && typeof payload === 'object'
    ? await claims.take(entry, payload)
    : { status: 400, body: { ok: false, error: 'bad_request' } };
  return { status: r.status, sealed: encryptResponseBody(entry.key, Buffer.from(JSON.stringify(r.body), 'utf8')) };
}

/**
 * 6267: a guest's claim over the owner's contact line (`nest-contact-line.js`):
 * a guest whose app reaches this Nest only over its line (no address it can
 * reach — a hosted Nest, a home Nest seen from another network) hands the
 * claim as one transfer, head `{ k: 'place-claim', v: 1, id, tag, b }`
 * (b = the sealed body, base64). Runs the same claim as the address's door,
 * same brake (keyed by the line peer). → the line receipt's `extra`:
 * `{ k: 'place-claim', status, b }` (b = the answer, sealed with the claim's
 * key; plain JSON when it did not open). An unknown tag answers like a wrong
 * sign-in, so tags cannot be probed over the line either.
 */
export async function claimOverLine({ claims, throttle, peerId, tag, sealedB64 }) {
  const who = `line:${peerId}`;
  const plainAnswer = (status, obj) => ({ k: 'place-claim', status, b: Buffer.from(JSON.stringify(obj), 'utf8').toString('base64') });
  if (typeof sealedB64 !== 'string' || !sealedB64 || sealedB64.length > Math.ceil(CLAIM_MAX_BYTES / 3) * 4) return plainAnswer(400, { ok: false, error: 'bad_request' });
  const entry = typeof tag === 'string' && PLACE_TAG.test(tag) ? claims?.pendingByTag(tag) ?? null : null;
  if (!entry) {
    if (throttle.blockedFor(who) > 0) return plainAnswer(429, { ok: false, error: 'too_many_auth_failures' });
    throttle.fail(who);
    return plainAnswer(401, { ok: false, error: 'unauthorized' });
  }
  const r = await runClaim(entry, claims, Buffer.from(sealedB64, 'base64'), { throttle, who });
  return r.sealed ? { k: 'place-claim', status: r.status, b: r.sealed.toString('base64') } : plainAnswer(r.status, r.body);
}

/**
 * 5668: one place's handler — everything the byte server answered before,
 * for one account's data (own store, storage, sync, mail, key). `owner` marks
 * the Nest owner's place: only it lays the update and relay choice for the
 * root updater. `sealedPlaces` (optional) lists the places the sealed door
 * tries; without it only this one. `throttle` is shared by the listener and
 * all places (one brake per address). Returns `{ handle, sealedKey(), close() }`;
 * `handle` is null when the place cannot answer (no storage or no material).
 */
/**
 * 5675: does this request lay something NEW on a place? A leaving place
 * refuses it. Reads (GET/HEAD) and deletions pass, and the few POSTs that
 * only take away: a mail taken out, a contact key dropped, plain rows done.
 */
const LEAVING_ALLOWED_POSTS = new Set(['/nest/mail/taken', '/nest/line/drop', '/nest/sync/plain-done']);
export function takesNew(method, url) {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'DELETE') return false;
  // The envelope and the hand-over are no content: the request inside the envelope meets this check itself.
  if (url === '/nest/sealed' || url === '/nest/rotate') return false;
  return !(method === 'POST' && LEAVING_ALLOWED_POSTS.has(url));
}

/** 6116bn: how often the material gate is looked at. */
export const MATERIAL_CHECK_MS = 60 * 60 * 1000;

export function createPlaceHandler({ cfg, nestStorage, material = null, accountSecret = null, store, account, identity = null, syncStore = null, mailStore = null, onLineChange = null, owner = true, tag = null, sealedPlaces = null, throttle = createAuthThrottle(), guests = null, onAuthed = null, leaving = null, diag = null, log = () => {} }) {
  // 4307g: the Nest holds only `material` (byte key + token). `accountSecret`
  // is for callers from before 4307g (tests): turned into the material here,
  // never kept.
  if (!material && accountSecret) material = deriveNestByteMaterial(accountSecret);
  // 4220ax: without a port the Nest still answers — over its direct line to the
  // own devices (`handle` below, run by `nest-line-http.js`); it only opens no
  // address of its own.
  if (!nestStorage) {
    log('[nest-byte] Speicher-Backend nicht bereit — Byte-Empfang nicht gestartet.');
    return { handle: null, tag, owner, sealedKey: () => null, close() {} };
  }
  // 6116bn: without material the Nest runs on its verifier alone (v2 only);
  // with neither (a pairing from before 662) it cannot check anyone.
  const heldVerifier = typeof store?.loadVerifier === 'function' ? store.loadVerifier() : null;
  if (!material && !heldVerifier) {
    log('[nest-byte] Kein Konto-Material (Kopplung vor 662) — Byte-Empfang aus. Bitte einmal neu koppeln: aregoland-nest-pair');
    return { handle: null, tag, owner, sealedKey: () => null, close() {} };
  }

  // 2949f: `let` — a rotation hand-over (POST /nest/rotate) replaces both while
  // the server runs. Every route reads them at request time. 6116bn: both null
  // once the material went (or after a v3 hand-over).
  let key = material?.key ?? null;
  let authToken = material?.authToken ?? null;
  // 6116d: what checks `X-Nest-Sig2` — the stored verifier, else derived from the token.
  let verifier = heldVerifier ?? (authToken ? nestVerifierFromToken(authToken) : null);
  // 6116bn: what the material gate sees — a request that needed the key or the
  // token, and the first envelope v2 (account-store.js materialGate).
  const noteUse = () => { try { store?.noteMaterialUse?.(); } catch { /* a mark, no more */ } };
  const noteV2 = () => { try { store?.noteV2?.(); } catch { /* a mark, no more */ } };
  let secretRotatedAt = account?.secretRotatedAt ?? null;
  const rotationDoor = identity && account?.eudiHash
    ? createRotationDoor({
      cfg,
      identity,
      account,
      held: () => ({ rotatedAt: secretRotatedAt }),
      // 6116bm: a v3 hand-over brings only the new verifier — the old key and
      // token go (the removed device knew them); only v2 requests pass then.
      adopt: (next, rotatedAt, nextVerifier = null) => {
        // 6116bn: once the material went it does not come back — a hand-over
        // v2 from an app before 1.84 leaves only its verifier here.
        if (next && store?.get?.('material_dropped_at')) {
          nextVerifier = nestVerifierFromToken(next.authToken);
          next = null;
        }
        if (store?.saveRotatedMaterial) store.saveRotatedMaterial(next, rotatedAt, nextVerifier);
        if (next) {
          ({ key, authToken } = next);
          verifier = nestVerifierFromToken(authToken);
        } else {
          key = null;
          authToken = null;
          verifier = nextVerifier;
        }
        secretRotatedAt = rotatedAt;
      },
      log,
    })
    : null;

  // 4225z/A: the folder lists (folder-store.js) — in the same nest.db.
  const folderStore = store?.db ? createFolderStore(store.db) : null;
  /**
   * 4307i/4307s: once every plain content moved, the plain routes close for
   * good — but first the plain rows without a content hash go too (their
   * bytes are plaintext, and no device can move them), and a count that
   * cannot be read keeps them open.
   */
  const closeLegacyWhenDone = async () => {
    if (!store?.legacyCounts || store.legacyClosed()) return !!store?.legacyClosed?.();
    const c = store.legacyCounts();
    if (c.contents === 0 && c.files === 0 && c.folders === 0 && c.hashless > 0 && c.rows === c.hashless) {
      const n = await nestStorage.dropHashless();
      if (n > 0) log(`[nest-byte] ${n} alte Klartext-Reste ohne Fingerabdruck überschrieben und gelöscht.`);
    }
    return store.closeLegacyIfEmpty();
  };

  // ── Updates (4225v) ─────────────────────────────────────────────────────────
  const version = readNestVersion();
  const updatePolicy = () => {
    try { return normalizePolicy(JSON.parse(store?.get('update_policy') || 'null')); }
    catch { return normalizePolicy(null); }
  };
  // The updater reads the policy from the Nest's folder — lay it at every
  // start, so a reinstall (which clears nothing in DATADIR, but may be the
  // first with an updater) finds the owner's choice at once.
  // 5668: the owner's place only — a guest place's data dir is no updater's.
  if (owner && cfg.dataDir) {
    try { writePolicyFile(cfg.dataDir, updatePolicy()); }
    catch (err) { log(`[nest-byte] Update-Einstellung nicht ablegbar: ${err?.message ?? err}`); }
  }
  // 5584: the call relay — the person's choice of ports, kept here and laid
  // as relay.json for the root updater (at every start too, like the policy).
  const relayReach = () => {
    try { return JSON.parse(store?.get(RELAY_REACH_STORE_KEY) || 'null'); } catch { return null; }
  };
  const relayChoice = () => {
    try { return normalizeRelay(JSON.parse(store?.get('relay_choice') || 'null')); }
    catch { return normalizeRelay(null); }
  };
  if (owner && cfg.dataDir) {
    try { writeRelayFile(cfg.dataDir, relayChoice()); }
    catch (err) { log(`[nest-byte] Relais-Wahl nicht ablegbar: ${err?.message ?? err}`); }
  }
  const updateState = () => updateStateForApp({
    policy: updatePolicy(),
    status: cfg.updateStatusDir ? readStatusFile(cfg.updateStatusDir) : null,
    requested: cfg.dataDir ? updateRequested(cfg.dataDir) : false,
  });

  /** Aktueller Einstellungs-Stand für die App (GET + Antwort auf PUT). */
  async function settingsState() {
    let diskFreeBytes = null;
    try { diskFreeBytes = await nestStorage.diskFreeBytes(); } catch { /* egal */ }
    let diskTotalBytes = null;
    try { diskTotalBytes = typeof nestStorage.diskTotalBytes === 'function' ? await nestStorage.diskTotalBytes() : null; } catch { /* egal */ }
    // 4225w: what lies here — „Was im Nest liegt" in the app. Per byte area
    // count + bytes, the account's sync pots (Profil, Menschen, Alltag) as one
    // size, and whether a sealed rescue vault is held. No names, no content.
    let areas = {};
    try { areas = typeof nestStorage.usageByArea === 'function' ? nestStorage.usageByArea() : {}; } catch { areas = {}; }
    let accountBytes = null;
    try { accountBytes = syncStore && typeof syncStore.bytesUsed === 'function' ? Number(syncStore.bytesUsed()) : null; } catch { accountBytes = null; }
    return {
      version,
      diskTotalBytes,
      // 5670: the machine is the owner's — a guest place sees none of its
      // updates, host state or call relay (only the Nest's version).
      update: owner ? updateState() : null,
      // 5352: what the machine under the Nest says of itself (root updater's status.json).
      host: owner ? hostStateForApp(cfg.updateStatusDir ? readStatusFile(cfg.updateStatusDir) : null) : null,
      // 5584: „Anrufe laufen über dein Nest" — the choice and what really runs.
      // 5679: with the outside check the Nest service keeps (createRelayReach, index.js).
      relay: owner ? relayStateForApp({ choice: relayChoice(), status: cfg.updateStatusDir ? readStatusFile(cfg.updateStatusDir) : null, reach: relayReach() }) : null,
      areas,
      // 4307h: the sealed objects — count and sealed bytes only; per area the
      // app counts itself from the sealed metas it opens.
      sealed: typeof nestStorage.restUsage === 'function' ? nestStorage.restUsage() : { count: 0, bytes: 0 },
      rest: 1,
      // 4307i: what still lies here in plain from before 4307h — the devices
      // reseal it (`legacyLeft`), the Nest card shows how much is left.
      // 4307j: sync rows still in plain from before.
      syncPlain: syncStore && typeof syncStore.plainCount === 'function' ? syncStore.plainCount() : 0,
      legacyLeft: store && typeof store.legacyCounts === 'function' && !store.legacyClosed() ? store.legacyCounts() : { objects: 0, files: 0, folders: 0, contents: 0 },
      accountBytes,
      hasRecoveryVault: !!store?.get('recovery_blob'),
      ok: true,
      deviceId: account?.deviceId ?? null,
      deviceName: (store?.get('device_name') || account?.deviceName || '').toString(),
      storageLimitRaw: (store?.get('storage_limit_raw') || '').toString(),
      limitBytes: nestStorage.limitBytes,
      // 5669: what this place may fill — the owner's room (limit − guests' shares) or a guest's share.
      ceilingBytes: nestStorage.ceilingBytes ?? nestStorage.limitBytes,
      // 5675: a guest place the owner removed — read-only until `until` (ms), then wiped.
      leaving: leavingNow() != null ? { until: leavingNow() } : null,
      usedBytes: nestStorage.usage(),
      diskFreeBytes,
    };
  }

  const extraOrigins = parseExtraOrigins(cfg.allowedOrigins);
  /** Schon gemeldete fremde Ursprünge — einer pro Zeile, nicht pro Anfrage. */
  const loggedOrigins = new Set();
  // 4307au: the hand-over door's own brake (see POST /nest/rotate).
  const rotateThrottle = createAuthThrottle();
  // 2949an: signatures already used on a changing request (PUT/POST/DELETE),
  // until their window has passed. A signature binds method, path and time —
  // within its ten minutes someone who read it off a plain-http line could
  // send the same request again (e.g. PUT /nest/recovery with an old vault).
  // GET stays repeatable: two identical reads in the same millisecond are
  // legitimate and harmless.
  const usedSignatures = new Map();
  function signatureReused(header, method) {
    if (method === 'GET' || method === 'HEAD') return false;
    const now = Date.now();
    if (usedSignatures.size > 10_000) {
      for (const [k, until] of usedSignatures) if (until <= now) usedSignatures.delete(k);
    }
    const until = usedSignatures.get(header);
    if (until && until > now) return true;
    usedSignatures.set(header, now + 2 * SIGNATURE_WINDOW_MS);
    return false;
  }

  // Stückweiser Upload (2916b). Die Temp-Dateien liegen unter dem
  // Daten-Verzeichnis — beim fs-Backend auf derselben Platte wie der Speicher,
  // damit das Übernehmen ein Umbenennen ist.
  const uploads = cfg.dataDir
    ? createUploadManager({
      dir: join(cfg.dataDir, 'uploads'),
      nestStorage,
      decrypt: (body, plain = false) => (plain ? body : (noteUse(), key ? decryptUploadBody(key, body) : null)),
      log,
    })
    : null;

  // 4308: the largest envelope either way — the one-piece object (its body
  // whole in RAM, as on the plain route), with room for the head.
  const sealedMax = sealedMaxFor(cfg);
  // 5671: this place's own recovery vault (each place keeps one; 5593c).
  const recoveryVault = () => (store && store.loadRecoveryVault ? store.loadRecoveryVault() : null);
  // 6116ap: this place opens the envelope v2 sealed to its OWN identity — a
  // guest's place answers the guest's v2 with the place's key, never the owner's.
  const openV2Own = (sealed) => {
    const o = identity?.privateKeyJwk && account?.deviceId
      ? openEnvelopeV2(identity.privateKeyJwk, account.deviceId, sealed)
      : null;
    if (o) noteV2();
    return o;
  };
  const self = { handle: null, sealedKey: () => (authToken ? sealedKey(authToken) : null), openV2: openV2Own, noteUse, recoveryVault };
  // 5675: ms of the wipe while this (guest) place leaves, else null.
  const leavingNow = () => {
    if (owner || typeof leaving !== 'function') return null;
    try { return leaving() ?? null; } catch { return null; }
  };

  // 6116ak: a request the sealed door opened from a v2 envelope whose head
  // says `plain: 1` carries its body plain inside, and gets its answer plain
  // inside the v2 answer — no byte-key layer on top. The mark lives on the
  // request object only (runHandler sets it); nothing from the network sets it.
  // Every other request keeps the byte-key layer as before (until 6116f).
  const plainBodies = (req) => req.nestPlainBodies === true;
  // 6116bn: the byte-key layer marks a use. 6116cb: once the material is gone
  // (`needsKey`), a request that still wants the layer is marked and its
  // answer becomes 426 app_update_required (`holdForKey`) — only such a
  // request: routes that never had the layer (settings, guests, power,
  // recovery, …) answer as before.
  const needsKey = (req) => !key && !plainBodies(req);
  const bodyIn = (req, body) => {
    if (plainBodies(req)) return Buffer.isBuffer(body) ? body : null;
    if (!key) { req.nestNoKey = true; return null; }
    noteUse();
    return decryptUploadBody(key, body);
  };
  const bodyOut = (req, buf) => {
    if (plainBodies(req)) return buf;
    if (!key) { req.nestNoKey = true; return Buffer.alloc(0); }
    noteUse();
    return encryptResponseBody(key, buf);
  };
  const APP_UPDATE = { ok: false, error: 'app_update_required' };
  // Whatever the route answers after it met the missing layer, the app gets
  // the 426 instead (no route streams: each answers with one writeHead + end).
  const holdForKey = (req, res) => {
    const writeHead = res.writeHead.bind(res);
    const end = res.end.bind(res);
    let done = false;
    res.writeHead = (...a) => (req.nestNoKey ? res : writeHead(...a));
    res.end = (...a) => {
      if (!req.nestNoKey) return end(...a);
      if (done) return res;
      done = true;
      const body = JSON.stringify(APP_UPDATE);
      writeHead(426, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
      return end(body);
    };
  };

  const handle = async (req, res) => {
    // ── CORS (2098br) ────────────────────────────────────────────────────────
    // Die Antwort hängt vom Origin ab — darum IMMER `Vary`, auch wenn keiner
    // mitkam (sonst legt ein Zwischenspeicher die Antwort ohne Allow-Zeile über
    // die mit).
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const originOk = isAllowedOrigin(origin, extraOrigins);
    res.setHeader('Vary', 'Origin');
    if (originOk) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSE);
    }
    // KEIN `Access-Control-Allow-Credentials`: hier gibt es keine Cookies, die
    // Anmeldung ist der Bearer aus dem Konto-Geheimnis, den die App selbst setzt.

    // Die Vorabfrage kommt ohne Anmeldung — sie MUSS vor der Bearer-Prüfung
    // beantwortet werden. Sie steht auch vor dem try/catch-Rumpf: sie berührt
    // weder Speicher noch Store.
    if (req.method === 'OPTIONS') {
      if (origin && !originOk) {
        // P14: ein „geht nicht" ohne Grund ist keine Antwort. Der Browser zeigt
        // dem Menschen nur einen Netzwerk-Fehler — hier steht, woran es lag.
        const shown = safeOrigin(origin);
        if (!loggedOrigins.has(shown)) {
          if (loggedOrigins.size < 50) loggedOrigins.add(shown);
          log(`[nest-byte] CORS-Vorabfrage abgelehnt — fremder Origin: ${shown}. Eigene Adresse? Dann in NEST_ALLOWED_ORIGINS eintragen.`);
        }
        sendJson(res, 403, { ok: false, error: 'origin_not_allowed' });
        return;
      }
      res.writeHead(204, {
        'Access-Control-Allow-Methods': CORS_METHODS,
        'Access-Control-Allow-Headers': CORS_HEADERS,
        'Access-Control-Max-Age': CORS_MAX_AGE,
        'Content-Length': '0',
      });
      res.end();
      return;
    }

    try {
      if (req.method === 'GET' && req.url === '/nest/health') {
        // `sig: 1` (2916j): dieses Nest versteht unterschriebene Anfragen. Die
        // App fragt das, bevor sie unterschreibt — ein Nest von vorher kennt
        // nur das Bearer-Token und bekäme sonst nur noch 401.
        // `rot: 1` (2949f): this Nest takes a new account secret after a
        // rotation (POST /nest/rotate).
        // `version` (4225v): what this Nest runs — the app shows it.
        // `seal: 1` (4308): this Nest opens the sealed envelope below.
        // `rest: 1` (4307h): this Nest takes only content sealed at rest — the
        // app uploads to no Nest without it. `rw: 1` (4307p): it keeps the
        // wrapped rest secret (`/nest/rest-wraps`).
        // `seal2` (6116e): this Nest opens the envelope v2, sealed to this
        // identity key — the app takes it only when the device id certifies
        // it and its own account lists that id as its Nest. `plain: 1`
        // (6116ak): a v2 head with `plain: 1` carries its bodies plain.
        // `material: 0` (6116bn): the byte key and token are gone from this
        // Nest — only the envelope v2 with plain bodies is answered.
        const seal2 = identity?.privateKeyJwk && account?.deviceId
          ? { deviceId: account.deviceId, x: identity.publicKeyJwk.x, y: identity.publicKeyJwk.y, plain: 1 }
          : undefined;
        sendJson(res, 200, { ok: true, sig: 1, seal: 1, rest: 1, rw: 1, reseal: 1, sync: 2, rot: rotationDoor ? 1 : 0, version, seal2, material: key ? 1 : 0 });
        return;
      }

      // ── The sealed envelope (4308, nest-byte-crypto.js) ─────────────────────
      // The whole request in one sealed body, the whole answer in one: on a
      // plain-http home network nobody reads the path, the hashes in it, the
      // signature line or any answer. Only the account's devices can seal
      // for the key (it comes from the account token); what does not open is
      // a failed sign-in (the brake counts it) and gets the clear 401 the app
      // answers with the secret hand-over. The request inside runs through
      // THIS handler with its own sign-in — the same routes, the same rules.
      if (req.url === '/nest/sealed') {
        // 5668: the door tries the keys of all places (sealedDoor above).
        const candidates = [self, ...((sealedPlaces?.() ?? []).filter((p) => p && p.handle !== handle))];
        await sealedDoor(req, res, { candidates, throttle, origin, sealedMax });
        return;
      }

      // ── Secret hand-over after a rotation (2949f, nest-rotation.js) ─────────
      // Before the bearer check: the sender holds the NEW secret, this Nest may
      // still hold the old one. The door checks the device signature, the
      // envelope and the server's registry itself.
      if (req.url === '/nest/rotate' && rotationDoor) {
        if (req.method === 'GET') {
          // What the app needs to seal the hand-over: this Nest's identity key
          // (self-certifying — the app checks it against the device id and its
          // own account's device list) and the stand held here.
          sendJson(res, 200, {
            ok: true, v: 1, deviceId: account.deviceId,
            publicKeyJwk: { kty: identity.publicKeyJwk.kty, crv: identity.publicKeyJwk.crv, x: identity.publicKeyJwk.x, y: identity.publicKeyJwk.y },
            rotatedAt: secretRotatedAt,
            // 4307g: this Nest takes the hand-over v2 (byte key + token, never
            // the account secret); without it the app still sends v1.
            mat: 1,
            // 6116bn: and the hand-over v3 — only the new verifier, no material.
            vfy: 1,
          });
          return;
        }
        if (req.method === 'POST') {
          const ip = req.socket.remoteAddress || '';
          // 4307au: the hand-over has its own brake. After a device is removed
          // the other devices still sign with the old key; their 401s fill the
          // sign-in brake of the address they share (one router, one relay),
          // and that must not lock out the owner's hand-over — the one request
          // that ends those 401s. The door checks a device signature, its
          // envelope and the server's account list, so a wrong one counts
          // here, apart.
          const waitS = rotateThrottle.blockedFor(ip);
          if (waitS > 0) {
            res.setHeader('Retry-After', String(waitS));
            sendJson(res, 429, { ok: false, error: 'too_many_auth_failures' });
            return;
          }
          let body;
          try { body = await readBody(req, HANDOVER_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          const out = await rotationDoor(body);
          if (out.status === 403 || out.status === 400) rotateThrottle.fail(ip);
          // Taken: the devices of this address sign with the new key from now
          // on — the sign-in brake their old-key 401s set goes too.
          if (out.status === 200) { rotateThrottle.succeed(ip); throttle.succeed(ip); }
          sendJson(res, out.status, out.body);
          return;
        }
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      // Auth: Bearer-Token aus dem Konto-Geheimnis (nur Konto-Geräte) — für alle
      // Routen außer dem reinen Health-Probe.
      // Vorher die Bremse (siehe createAuthThrottle): eine gesperrte Adresse
      // bekommt 429, ohne dass ihr Token verglichen wird.
      const ip = req.socket.remoteAddress || '';
      const waitS = throttle.blockedFor(ip);
      if (waitS > 0) {
        res.setHeader('Retry-After', String(waitS));
        sendJson(res, 429, { ok: false, error: 'too_many_auth_failures' });
        return;
      }
      const auth = req.headers['authorization'] || '';
      const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      // Zwei Wege hinein: die Unterschrift je Anfrage (2916f, das Token bleibt
      // zu Hause) oder — für Apps von vorher — das feste Bearer-Token.
      // 6116bm: after a v3 hand-over no token is held — only v2 passes.
      const signed = authToken && auth.startsWith('Nest-Sig ')
        ? signatureMatches(authToken, auth, req.method || '', req.url || '')
        : false;
      const replayed = signed === true && signatureReused(auth, req.method || '');
      // 6116d: the v2 line (`X-Nest-Sig2`) — checked with the verifier alone.
      const sig2 = String(req.headers['x-nest-sig2'] || '');
      const signed2 = sig2 ? signatureV2Matches(verifier, sig2, req.method || '', req.url || '') : false;
      const replayed2 = signed2 === true && signatureReused(sig2, req.method || '');
      const authed = (signed2 === true && !replayed2) || (signed === true && !replayed) || (!!authToken && tokenMatches(authToken, given));
      if (authed) throttle.succeed(ip);
      // 6116bn: in by the v1 sign-in or the Bearer token — the material was needed.
      if (authed && !(signed2 === true && !replayed2)) noteUse();
      // 5669: „online" in the owner's guest list — the last signed-in request, memory only.
      if (authed && onAuthed) { try { onAuthed(); } catch { /* egal */ } }
      const deny = () => {
        // Eine richtige Unterschrift mit falscher Uhr ist kein Rate-Versuch: die
        // App bekommt die Zeit des Nests und unterschreibt neu.
        if (signed === 'stale' || signed2 === 'stale') {
          res.setHeader('X-Nest-Time', String(Date.now()));
          sendJson(res, 401, { ok: false, error: 'clock_skew' });
          return;
        }
        if (replayed) {
          sendJson(res, 401, { ok: false, error: 'replayed' });
          return;
        }
        throttle.fail(ip);
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
      };

      // ── 6116bn/6116cb: the material is gone ─────────────────────────────────
      // A request without plain bodies runs on; only where it meets the
      // byte-key layer (bodyIn/bodyOut, uploads) does it get 426
      // app_update_required — nothing here can open or seal those bodies.
      if (authed && needsKey(req)) holdForKey(req, res);

      // ── 5675: a leaving place is read-only (Aras 5593f) ─────────────────────
      // Its guest still fetches everything (GET), may delete and take mail
      // out; nothing new is taken: every other write answers 409
      // `place_leaving` with the end. Only after the sign-in — a stranger
      // learns nothing of the place's state.
      if (authed && leavingNow() != null && takesNew(req.method || '', req.url || '')) {
        sendJson(res, 409, { ok: false, error: 'place_leaving', until: leavingNow() });
        return;
      }

      // ── The guest places (5669, places.js) — the owner's door only ─────────
      //   GET /nest/guests → { guestsMax, ceiling, limit, shares, ownRoom,
      //       guests: [{ id, name, child, state, space: { share, used? }, online }] }
      //       (5148p §E: name, space, online — a child's place: share only)
      //   PUT /nest/guests enc { guestsMax: 0..ceiling } → the same
      if (req.url === '/nest/guests') {
        if (!authed) { deny(); return; }
        if (!owner || !guests) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
        if (req.method === 'PUT') {
          let body;
          try { body = await readBody(req, SETTINGS_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          const plain = bodyIn(req, body);
          if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
          let patch;
          try { patch = JSON.parse(plain.toString('utf8')); } catch { patch = null; }
          if (!patch || typeof patch !== 'object' || !guests.registry.setGuestsMax(patch.guestsMax)) {
            sendJson(res, 400, { ok: false, error: 'bad_guests_max' });
            return;
          }
          log(`[nest-byte] Gast-Plätze aus der App: höchstens ${patch.guestsMax}.`);
          // 5354p (Aras Q1345): below the places there nobody goes — the number only stops new invitations.
        } else if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
          return;
        }
        const limit = await guests.splitLimit();
        sendJson(res, 200, { ok: true, ...guests.registry.ownerView({ usedOf: guests.usedOf, limit }) });
        return;
      }

      // ── The Nest's diagnostics (5355, nest-diag.js, card 10 10.85) — the owner's door only ─
      //   GET /nest/diag → { ok, v: 1, version, start, host, line, mail, found, errors }
      //   Labels, counts, sizes and times only (5148p §E). It stays with the
      //   owner's device; that device sends it on only at the owner's tap.
      if (req.url === '/nest/diag') {
        if (!authed) { deny(); return; }
        if (!owner || !diag) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        sendJson(res, 200, diag());
        return;
      }

      // ── The call relay's credentials (5585, nest-relay.js, card 10 10.74) — the owner's door only ─
      //   GET /nest/turn-credentials → enc { ok, username, credential, ttl, urls, stunUrls, publicIp }
      //          or enc { ok: false, error } (relay_off | not_running | closed | no_address | no_secret)
      //   Sealed with the account key like every answer that carries a secret:
      //   over the line the frame is sealed anyway, over the Nest's own address
      //   the credential must not travel readable. Only the machine owner's
      //   devices — the relay is the owner's (5670); a guest place gets 403.
      if (req.url === '/nest/turn-credentials') {
        if (!authed) { deny(); return; }
        if (!owner) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
        if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        const state = relayStateForApp({ choice: relayChoice(), status: cfg.updateStatusDir ? readStatusFile(cfg.updateStatusDir) : null, reach: relayReach() });
        const answer = nestTurnCredentials({ state, secret: readTurnSecret(cfg.turnSecretFile || undefined) });
        const enc = bodyOut(req, Buffer.from(JSON.stringify(answer), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': enc.length, 'Cache-Control': 'no-store' });
        res.end(enc);
        return;
      }

      // ── Opening a guest place (5670, place-claim.js) — the owner's door only ─
      //   POST   /nest/places      enc { name, child?, share? } → enc { ok, place:
      //          { id, tag, claim, deviceId, publicKeyJwk, keyHalf, share, until } }
      //          (the claim goes to the guest sealed end to end, never in clear)
      //   PUT    /nest/places/<id> enc { share } → { ok, place }
      //   DELETE /nest/places/<id> → { ok } — an invitation not yet claimed is
      //          withdrawn; 5675: an active place starts leaving → { ok, until }
      //          (read-only 30 days, then wiped)
      if (req.url === '/nest/places' || req.url.startsWith('/nest/places/')) {
        if (!authed) { deny(); return; }
        if (!owner || !guests?.doors) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
        const id = req.url === '/nest/places' ? null : decodeURIComponent(req.url.slice('/nest/places/'.length));
        const readPatch = async () => {
          const plain = bodyIn(req, await readBody(req, SETTINGS_MAX_BYTES));
          if (!plain) return null;
          try { const v = JSON.parse(plain.toString('utf8')); return v && typeof v === 'object' ? v : null; } catch { return null; }
        };
        const STATUS = { not_found: 404, active: 409, claiming: 409, full: 409, over_limit: 409, no_limit: 409, no_own_disk: 409, open_failed: 500 };
        const answer = (r) => sendJson(res, r.ok ? 200 : (STATUS[r.error] ?? 400), r);
        if (id == null && req.method === 'POST') {
          let patch;
          try { patch = await readPatch(); } catch { sendTooLarge(req, res); return; }
          if (!patch) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
          const r = await guests.doors.open({ name: patch.name, child: patch.child === true, share: patch.share ?? null });
          if (!r.ok) { answer(r); return; }
          const enc = bodyOut(req, Buffer.from(JSON.stringify(r), 'utf8'));
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': enc.length, 'Cache-Control': 'no-store' });
          res.end(enc);
          return;
        }
        if (id != null && req.method === 'DELETE') { answer(guests.doors.remove(id)); return; }
        if (id != null && req.method === 'PUT') {
          let patch;
          try { patch = await readPatch(); } catch { sendTooLarge(req, res); return; }
          if (!patch) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
          answer(guests.registry.setShare(id, patch.share, await guests.splitLimit()));
          return;
        }
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      // ── App-Einstellungen (588b): Name + Speicher-Limit über den Kanal ──────
      if (req.url === '/nest/settings') {
        if (!authed) { deny(); return; }
        if (req.method === 'GET') {
          sendJson(res, 200, await settingsState());
          return;
        }
        if (req.method === 'PUT') {
          let body;
          try { body = await readBody(req, SETTINGS_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          const plain = bodyIn(req, body);
          if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
          let patch;
          try { patch = JSON.parse(plain.toString('utf8')); } catch { patch = null; }
          if (!patch || typeof patch !== 'object') { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }

          // Geräte-Name (optional): leeren String erlaubt (= zurück zum Default).
          if (typeof patch.deviceName === 'string' && store) {
            const name = patch.deviceName.slice(0, 80);
            store.set('device_name', name);
            log(`[nest-byte] Geräte-Name aus der App gesetzt: „${name || '(leer → Default)'}".`);
          }
          // Speicher-Limit (optional): roher String, leer = kein Limit (freie Platte).
          if (typeof patch.storageLimitRaw === 'string') {
            const raw = patch.storageLimitRaw.trim().slice(0, 32);
            const bytes = parseStorageLimit(raw);
            // 2949f (LOW): a typo or a 0 used to come out as „no limit" —
            // the opposite of what was typed. Only an EMPTY field means that.
            if (raw && bytes == null) { sendJson(res, 400, { ok: false, error: 'bad_limit' }); return; }
            // 5669: a guest place's limit is its share — set by the owner, never by the guest.
            if (!owner) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
            // 5669: the shares together stay ≤ the limit — no limit under what the guests hold.
            if (bytes != null && guests && bytes < guests.registry.sharesSum()) {
              sendJson(res, 409, { ok: false, error: 'below_shares', sharesBytes: guests.registry.sharesSum() });
              return;
            }
            if (store) store.set('storage_limit_raw', raw);
            nestStorage.setLimit(bytes);
            log(bytes == null
              ? '[nest-byte] Speicher-Limit aus der App entfernt — nutzt jetzt den freien Platz der Platte.'
              : `[nest-byte] Speicher-Limit aus der App gesetzt: ${raw}.`);
          }
          // Updates (4225v, optional): { mode, every, day, time } — strict,
          // an unknown value is refused, not turned into the default.
          // 5670: updates and the call relay are the machine owner's.
          if (!owner && (patch.update !== undefined || patch.relay !== undefined)) {
            sendJson(res, 403, { ok: false, error: 'owner_only' });
            return;
          }
          if (patch.update !== undefined) {
            const next = mergePolicyPatch(updatePolicy(), patch.update);
            if (!next) { sendJson(res, 400, { ok: false, error: 'bad_update' }); return; }
            if (store) store.set('update_policy', JSON.stringify(next));
            if (cfg.dataDir) writePolicyFile(cfg.dataDir, next);
            log(`[nest-byte] Updates aus der App: ${next.mode}${next.mode === 'geplant' ? ` (${next.every === 'day' ? 'jeden Tag' : `Tag ${next.day}`} ${next.time})` : ''}.`);
          }
          // Call relay (5584, optional): { choice, port, tlsPort, minPort, maxPort, defaults }
          // — strict like the update policy; the person's choice, never ours.
          if (patch.relay !== undefined) {
            const next = mergeRelayPatch(relayChoice(), patch.relay);
            if (!next) { sendJson(res, 400, { ok: false, error: 'bad_relay' }); return; }
            if (store) store.set('relay_choice', JSON.stringify(next));
            if (cfg.dataDir) writeRelayFile(cfg.dataDir, next);
            log(`[nest-byte] Anruf-Relais aus der App: ${next.choice} (${next.port}, ${next.tlsPort}, ${next.minPort}-${next.maxPort}).`);
          }
          sendJson(res, 200, await settingsState());
          return;
        }
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      // ── Resealing what lies here in plain from before 4307h (4307i) ─────────
      //   POST   /nest/legacy/lease  enc { device, ttlMs } → { ok, holder, until }
      //          409 { holder, until } while another device holds it; ttlMs 0 lets go
      //   DELETE /nest/legacy/<sha256> → { ok, result: 'gone' }; 409 { error: 'named' }
      //          while a plain folder entry still names it
      // The device moves each plain object itself (old read, seal, sealed
      // upload, held proof v2, folder entries over) before it deletes the
      // plain one; this Nest overwrites its bytes before unlinking them. Once
      // no plain row is left, every plain route answers 410 `legacy_closed`
      // for good (`store.closeLegacyIfEmpty`).
      if (req.url === '/nest/legacy/lease' || (req.url || '').startsWith('/nest/legacy/')) {
        if (!authed) { deny(); return; }
        if (!store || typeof store.takeLegacyLease !== 'function') { sendJson(res, 503, { ok: false, error: 'store_unavailable' }); return; }
        // 4307s: what is left may be only rows without a hash — they go here.
        if (await closeLegacyWhenDone()) { sendJson(res, 410, { ok: false, error: 'legacy_closed' }); return; }
        if (req.url === '/nest/legacy/lease') {
          if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
          let body;
          try { body = await readBody(req, 4096); }
          catch { sendTooLarge(req, res); return; }
          const plain = bodyIn(req, body);
          if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
          let q;
          try { q = JSON.parse(plain.toString('utf8')); } catch { q = null; }
          const ttl = Number(q?.ttlMs);
          if (!q || typeof q.device !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(q.device) || !Number.isFinite(ttl) || ttl < 0 || ttl > 30 * 60_000) {
            sendJson(res, 400, { ok: false, error: 'bad_request' });
            return;
          }
          const out = store.takeLegacyLease(q.device, ttl);
          sendJson(res, out.ok ? 200 : 409, out);
          return;
        }
        const hash = (req.url || '').slice('/nest/legacy/'.length);
        if (req.method !== 'DELETE' || !HEX64.test(hash)) { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        const result = await nestStorage.removeLegacyHash(hash, (h) => !!folderStore?.namesHash(h));
        if (result === 'named') { sendJson(res, 409, { ok: false, error: 'named' }); return; }
        const closed = await closeLegacyWhenDone();
        if (closed) log('[nest-byte] Nichts liegt mehr offen hier — die alten Klartext-Wege sind zu.');
        sendJson(res, 200, { ok: true, result, closed });
        return;
      }

      // ── The wrapped rest secret (4307p, core/src/formats/nest_rest.rs) ─────
      //   GET  /nest/rest-wraps → enc { wraps: [{kid, wrapped}] }
      //   POST /nest/rest-wrap  enc { kid, wrapped, create? } → { ok, result }
      //        409 { error: 'exists' } when `create` meets a wrap already here
      //        (the device reads them and opens the R lying here), 409
      //        { error: 'none' } for a further wrap on a Nest that holds none.
      // The sealed objects' keys come from R; R lies here only wrapped under
      // keys from the account secret, which this Nest never holds. No route
      // deletes a wrap.
      if (req.url === '/nest/rest-wraps' || req.url === '/nest/rest-wrap') {
        if (!authed) { deny(); return; }
        if (!store || typeof store.listRestWraps !== 'function') { sendJson(res, 503, { ok: false, error: 'store_unavailable' }); return; }
        if (req.url === '/nest/rest-wraps') {
          if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
          const enc = bodyOut(req, Buffer.from(JSON.stringify({ ok: true, wraps: store.listRestWraps() }), 'utf8'));
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': enc.length });
          res.end(enc);
          return;
        }
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        let body;
        try { body = await readBody(req, 4096); }
        catch { sendTooLarge(req, res); return; }
        const plain = bodyIn(req, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let w;
        try { w = JSON.parse(plain.toString('utf8')); } catch { w = null; }
        // kid: 32 hex; wrapped: base64 of iv (12) ‖ R (32) ‖ tag (16) = 80 characters.
        if (!w || typeof w.kid !== 'string' || !/^[0-9a-f]{32}$/.test(w.kid)
          || typeof w.wrapped !== 'string' || !/^[A-Za-z0-9+/]{80}$/.test(w.wrapped)) {
          sendJson(res, 400, { ok: false, error: 'bad_request' });
          return;
        }
        const result = store.addRestWrap({ kid: w.kid, wrapped: w.wrapped, create: w.create === true });
        if (result === 'exists' || result === 'none') { sendJson(res, 409, { ok: false, error: result }); return; }
        if (result === 'full') { sendJson(res, 507, { ok: false, error: 'full' }); return; }
        if (result === 'added') log(`[nest-byte] Ruheschlüssel-Hülle ${w.create === true ? 'angelegt' : 'ergänzt'}.`);
        sendJson(res, 200, { ok: true, result });
        return;
      }

      // ── Synced folders (4225z/A, folder-store.js) ──────────────────────────
      //   GET    /nest/folders          → enc { folders: [sealed {id, meta, count, bytes, updatedAt}
      //                                         | legacy {id, name, device, count, bytes, updatedAt, legacy: 1}] }
      //   GET    /nest/folder/<id>      → enc { sealed: [{id, addr, meta}], entries: [legacy {path, hash, size, mtime}] }
      //   PUT    /nest/folder/<id>      enc { v: 2, meta?, put: [{id, addr, meta}], remove: [id] }  (4307h)
      //                                 → { ok, put, removed, missing: [id], refused: [id] }
      //                                 legacy form { remove: [path] } only; a legacy `put` → 426 rest_required
      //   DELETE /nest/folder/<id>      → { ok } — the list goes, unreferenced bytes too
      // Every answer with content is encrypted like the object list (843).
      if (req.url === '/nest/folders' || (req.url || '').startsWith('/nest/folder/')) {
        if (!authed) { deny(); return; }
        if (!folderStore) { sendJson(res, 503, { ok: false, error: 'store_unavailable' }); return; }
        const sendEnc = (obj) => {
          const enc = bodyOut(req, Buffer.from(JSON.stringify(obj), 'utf8'));
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': enc.length });
          res.end(enc);
        };
        if (req.url === '/nest/folders') {
          if (req.method !== 'GET') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
          sendEnc({ ok: true, folders: [...folderStore.restList(), ...folderStore.list().map((f) => ({ ...f, legacy: 1 }))] });
          return;
        }
        const id = decodeURIComponent((req.url || '').slice('/nest/folder/'.length));
        if (!folderIdOk(id)) { sendJson(res, 400, { ok: false, error: 'bad_folder' }); return; }
        const free = async (keys) => { for (const k of keys) { try { await nestStorage.remove(k); } catch { /* next round */ } } };
        const freeRest = async (addrs) => { for (const a of addrs) { try { await nestStorage.removeRest(a); } catch { /* next round */ } } };
        if (req.method === 'GET') { sendEnc({ ok: true, sealed: folderStore.restEntries(id), entries: folderStore.entries(id) }); return; }
        if (req.method === 'DELETE') {
          const { freed } = folderStore.drop(id);
          await free(freed);
          const rest = folderStore.restDrop(id);
          await freeRest(rest.freed);
          log(`[nest-byte] Ordner aus dem Abgleich genommen (${freed.length + rest.freed.length} Dateien freigegeben).`);
          await closeLegacyWhenDone();
          sendJson(res, 200, { ok: true });
          return;
        }
        if (req.method === 'PUT') {
          let body;
          try { body = await readBody(req, SYNC_PUSH_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          const plain = bodyIn(req, body);
          if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
          let patch;
          try { patch = JSON.parse(plain.toString('utf8')); } catch { patch = null; }
          if (!patch || typeof patch !== 'object') { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
          // At most 5000 entries per change — a whole folder goes in rounds.
          if ((Array.isArray(patch.put) ? patch.put.length : 0) + (Array.isArray(patch.remove) ? patch.remove.length : 0) > 5000) {
            sendJson(res, 413, { ok: false, error: 'too_many_entries' });
            return;
          }
          // 4307h: the sealed form — ids, addresses and sealed metas only.
          if (patch.v === 2) {
            const held = new Set();
            for (const e of Array.isArray(patch.put) ? patch.put : []) {
              const a = e?.addr;
              if (typeof a === 'string' && HEX64.test(a) && !held.has(a) && await nestStorage.restHeldIntact(a)) held.add(a);
            }
            const out = folderStore.restChange(id, patch, (a) => held.has(a));
            await freeRest(out.freed);
            sendJson(res, 200, { ok: true, put: out.put, removed: out.removed, missing: out.missing, refused: out.refused });
            return;
          }
          // Legacy form (an app from before 4307h): it may still take plain
          // entries out, but no new plain entry lands — and nothing at all
          // once nothing plain is left (4307i).
          if (store?.legacyClosed?.()) { sendJson(res, 410, { ok: false, error: 'legacy_closed' }); return; }
          if (Array.isArray(patch.put) && patch.put.length > 0) {
            sendJson(res, 426, { ok: false, error: 'rest_required' });
            return;
          }
          // Only content whose bytes are really here (2949an: indexed AND on
          // the disk, what GET /nest/held vouches for) may be named.
          const intact = new Set();
          for (const e of Array.isArray(patch.put) ? patch.put : []) {
            const h = e?.hash;
            if (typeof h === 'string' && /^[0-9a-f]{64}$/.test(h) && !intact.has(h) && await nestStorage.heldIntact(h)) intact.add(h);
          }
          const out = folderStore.change(id, patch, (h) => intact.has(h));
          await free(out.freed);
          await closeLegacyWhenDone();
          sendJson(res, 200, { ok: true, put: out.put, removed: out.removed, missing: out.missing, refused: out.refused });
          return;
        }
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      // ── „Jetzt aktualisieren" (4225v) ─────────────────────────────────────
      // Lays the request file; the root updater's path unit starts at once.
      // 409 no_updater: this Nest was set up before 4225v — only the installer
      // brings the updater (the app names it).
      if (req.url === '/nest/update/now') {
        if (!authed) { deny(); return; }
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        if (!cfg.dataDir || !cfg.updateStatusDir || !readStatusFile(cfg.updateStatusDir)) {
          sendJson(res, 409, { ok: false, error: 'no_updater' });
          return;
        }
        writeUpdateRequest(cfg.dataDir);
        log('[nest-byte] „Jetzt aktualisieren" aus der App.');
        sendJson(res, 200, { ok: true, update: updateState() });
        return;
      }

      // ── 6116h: restart / shut down from the app (the owner's door) ─────────
      //   POST /nest/power/restart | /nest/power/shutdown → 202 { ok, action }
      // Lays the request; the root updater's path unit takes it at once and
      // reboots or powers off the machine (nest-update.js `writePowerRequest`).
      // 409 no_updater: a Nest without the root updater (set up before 4225v).
      if (req.url === '/nest/power/restart' || req.url === '/nest/power/shutdown') {
        if (!authed) { deny(); return; }
        if (!owner) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        if (!cfg.dataDir || !cfg.updateStatusDir || !readStatusFile(cfg.updateStatusDir)) {
          sendJson(res, 409, { ok: false, error: 'no_updater' });
          return;
        }
        const action = req.url.endsWith('/restart') ? 'restart' : 'shutdown';
        writePowerRequest(cfg.dataDir, action);
        log(`[nest-byte] ${action === 'restart' ? 'Neu starten' : 'Ausschalten'} aus der App.`);
        sendJson(res, 202, { ok: true, action });
        return;
      }

      // ── 6116i: the emergency code (the owner's door) ───────────────────────
      //   POST /nest/emergency-code { salt, hash, iterations } → 200 { ok, until }
      // The app makes the code and sends only its salted PBKDF2 hash; the Nest
      // keeps it one hour (update/emergency.json, nest-emergency.js), a new one
      // replaces the old. The console getty runs (root) takes it once.
      // 409 no_updater: without the root updater there is no such console.
      if (req.url === '/nest/emergency-code') {
        if (!authed) { deny(); return; }
        if (!owner) { sendJson(res, 403, { ok: false, error: 'owner_only' }); return; }
        if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        if (!cfg.dataDir || !cfg.updateStatusDir || !readStatusFile(cfg.updateStatusDir)) {
          sendJson(res, 409, { ok: false, error: 'no_updater' });
          return;
        }
        let record = null;
        try {
          const plain = bodyIn(req, await readBody(req, SETTINGS_MAX_BYTES));
          record = plain ? emergencyRecord(JSON.parse(plain.toString('utf8'))) : null;
        } catch { record = null; }
        if (!record) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
        writeEmergencyRecord(cfg.dataDir, record);
        log('[nest-byte] Notfall-Code aus der App (gilt eine Stunde, einmal).');
        sendJson(res, 200, { ok: true, until: record.until });
        return;
      }

      // ── Konto-Rettung (867): der E2E-verschlossene Tresor ──────────────────
      // Das EINZIGE, was ein Gerät OHNE Konto-Geheimnis hier bekommen kann — und
      // genau dafür ist es da: wer sein einziges Gerät verloren hat, HAT das
      // Konto-Geheimnis ja nicht mehr. Deshalb ist die Auth beim Abholen eine
      // andere: die Marke aus dem EUDI-Nachweis (`recovery_id`), nicht der
      // Konto-Bearer. Hinterlegen und Wegwerfen bleiben beim Konto-Bearer.
      //
      // Dieses Gerät kann den Tresor NICHT öffnen (der Schlüssel dazu wird auf
      // dem Gerät des Besitzers aus demselben Nachweis abgeleitet und kommt nie
      // hierher). Wir reichen einen Umschlag durch, den wir nicht lesen können.
      // Stand-Auskunft für ein Konto-Gerät: liegt hier ein Tresor, und unter
      // WELCHER Marke? Ohne das wäre die Anzeige „der Weg zurück steht" ein
      // reiner Merker vom letzten Hinterlegen — und würde weiter grün leuchten,
      // nachdem das Nest neu aufgesetzt wurde oder ein anderes Gerät die Rettung
      // ersetzt/gelöscht hat. Der Mensch erführe es erst, wenn er sie braucht.
      // Die Marke an ein Konto-Gerät zu geben ist kein Leck: sie öffnet nichts
      // (dafür braucht es den Nachweis), und ein Konto-Gerät kommt an den
      // Umschlag ohnehin heran.
      if (req.url === '/nest/recovery/state' && req.method === 'GET') {
        if (!authed) { deny(); return; }
        const vault = store && store.loadRecoveryVault ? store.loadRecoveryVault() : null;
        sendJson(res, 200, {
          ok: true,
          hasVault: !!vault,
          recoveryId: vault ? vault.recoveryId : null,
          storedAt: vault ? vault.storedAt : null,
        });
        return;
      }

      if (req.url === '/nest/recovery') {
        if (req.method === 'GET') {
          // 5671: every place keeps its own vault; the recovering device may
          // not know its place's tag any more, so the vault is found by its
          // recoveryId across all places of this Nest. Each one is compared
          // in constant time and the loop never stops early, so the answer
          // time says nothing about which place (or whether a guest) holds it.
          // Only the bearer's own vault comes back — the owner's mark opens
          // no guest's vault and the other way round (5148p §F2).
          const vaults = [];
          for (const p of [self, ...((sealedPlaces?.() ?? []).filter((q) => q && q.handle !== handle))].slice(0, PLACES_MAX)) {
            let v = null;
            try { v = p.recoveryVault ? p.recoveryVault() : null; } catch { v = null; }
            if (v) vaults.push(v);
          }
          if (vaults.length === 0) { sendJson(res, 404, { ok: false, error: 'no_vault' }); return; }
          let found = null;
          for (const v of vaults) {
            // Konstantzeit-Vergleich wie beim Konto-Bearer (kein Timing-Leck).
            if (tokenMatches(v.recoveryId, given) && !found) found = v;
          }
          if (!found) {
            deny();
            return;
          }
          sendJson(res, 200, { ok: true, sealed: found.sealed, storedAt: found.storedAt });
          return;
        }
        if (!authed) { deny(); return; }
        if (req.method === 'PUT') {
          if (!store) { sendJson(res, 503, { ok: false, error: 'store_unavailable' }); return; }
          let body;
          try { body = await readBody(req, RECOVERY_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          const plain = bodyIn(req, body);
          if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
          let payload;
          try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
          const recoveryId = payload && typeof payload.recoveryId === 'string' ? payload.recoveryId.trim() : '';
          const sealed = payload && typeof payload.sealed === 'string' ? payload.sealed.trim() : '';
          // Form prüfen, nicht Inhalt: die Marke ist base64url, der Tresor base64.
          // Was DRIN steht, geht uns nichts an — wir können es nicht lesen.
          if (!/^[A-Za-z0-9_-]{22,86}$/.test(recoveryId) || !/^[A-Za-z0-9+/=]{40,}$/.test(sealed)) {
            sendJson(res, 400, { ok: false, error: 'bad_request' });
            return;
          }
          // Ein Tresor je Nest. Kommt einer mit einer ANDEREN Marke, gehört er zu
          // einem anderen Nachweis — z.B. ein zweites Gerät des Besitzers, das
          // seinen eigenen Nachweis erzeugt hat. Blind überschreiben wäre der
          // schlimmste Fall überhaupt: der aufgeschriebene Nachweis würde still
          // wertlos, und auffallen würde es erst nach einem echten Geräte-Verlust.
          // Also nachfragen lassen — ersetzt wird nur auf ausdrückliche Ansage.
          const held = store.loadRecoveryVault();
          if (held && held.recoveryId !== recoveryId && payload.replace !== true) {
            sendJson(res, 409, { ok: false, error: 'other_proof' });
            return;
          }
          store.saveRecoveryVault({ recoveryId, sealed });
          log('[nest-byte] Konto-Rettung hinterlegt (verschlossen — dieses Gerät kann sie nicht öffnen).');
          sendJson(res, 200, { ok: true, storedAt: store.get('recovery_at') || '' });
          return;
        }
        if (req.method === 'DELETE') {
          if (!store) { sendJson(res, 503, { ok: false, error: 'store_unavailable' }); return; }
          store.clearRecoveryVault();
          log('[nest-byte] Konto-Rettung entfernt.');
          sendJson(res, 200, { ok: true });
          return;
        }
        sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
        return;
      }

      // ── Abgleich-Speicher (717 Welle D): Push + Pull der Verteiler-Töpfe ────
      if (req.url === '/nest/sync/push' && req.method === 'POST') {
        if (!authed) { deny(); return; }
        if (!syncStore) { sendJson(res, 503, { ok: false, error: 'sync_store_unavailable' }); return; }
        let body;
        try { body = await readBody(req, SYNC_PUSH_MAX_BYTES); }
        catch { sendTooLarge(req, res); return; }
        const plain = bodyIn(req, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let payload;
        try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
        if (!payload || !Array.isArray(payload.changes)) {
          sendJson(res, 400, { ok: false, error: 'bad_request' });
          return;
        }
        // 4307j: only sealed entries land — an app from before gets 426 when
        // its batch holds nothing sealed, and nothing of it is taken.
        const result = syncStore.applyChanges(payload.changes, { sealedOnly: true });
        // 5706: a child's place — rows of the owner's form are refused; the device seals them again.
        if (result.applied === 0 && result.wrongForm > 0) { sendJson(res, 409, { ok: false, error: 'child_place', child: true }); return; }
        if (result.applied === 0 && result.refused > 0) { sendJson(res, 426, { ok: false, error: 'rest_required' }); return; }
        sendJson(res, 200, { ok: true, applied: result.applied, refused: result.refused, maxSeq: result.maxSeq, ...(syncStore.child ? { child: true, fill: result.fill } : {}) });
        return;
      }
      // 4307j: a device resealed the plain rows up to `upTo` — they go.
      if (req.url === '/nest/sync/plain-done' && req.method === 'POST') {
        if (!authed) { deny(); return; }
        if (!syncStore) { sendJson(res, 503, { ok: false, error: 'sync_store_unavailable' }); return; }
        let body;
        try { body = await readBody(req, 4096); }
        catch { sendTooLarge(req, res); return; }
        const plain = bodyIn(req, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let q;
        try { q = JSON.parse(plain.toString('utf8')); } catch { q = null; }
        if (!q || !Number.isSafeInteger(q.upTo) || q.upTo <= 0) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
        const gone = syncStore.dropPlain(q.upTo);
        if (gone) log(`[nest-byte] ${gone} offene Abgleich-Einträge von früher gelöscht (verschlossen neu da).`);
        sendJson(res, 200, { ok: true, gone, left: syncStore.plainCount() });
        return;
      }
      if (req.url && req.url.startsWith('/nest/sync/pull') && req.method === 'GET') {
        if (!authed) { deny(); return; }
        if (!syncStore) { sendJson(res, 503, { ok: false, error: 'sync_store_unavailable' }); return; }
        let since = 0;
        let v2 = false;
        try {
          const q = new URL(req.url, 'http://x').searchParams;
          since = Number(q.get('since') || 0);
          v2 = q.get('v') === '2';
        } catch { since = 0; }
        // 4307j: `v=2` — an app that opens sealed entries; without it only the rows from before.
        const result = syncStore.changesSince(since, undefined, { sealed: v2 });
        const encrypted = bodyOut(req, Buffer.from(JSON.stringify(result), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }

      // ── 4220ba: the mailbox — what contacts handed in while my devices were away ─
      // Only account devices (the same sign-in). Both answers sealed like the
      // sync pull: the contacts' packets never leave the Nest in plain text. The
      // list names the Nest itself (id + public key) — my device signs the Nest
      // card from it (`nest-card.ts`). An item stays until a device says it
      // took it; the contact's own signature travels with it, so the taker
      // checks it itself and never has to believe the Nest. 4353b: `nest.line`
      // = the contact-line key (`nest-contact-line.js`).
      if (req.url && req.url.startsWith('/nest/mail') && !req.url.startsWith('/nest/mail/') && req.method === 'GET') {
        if (!authed) { deny(); return; }
        if (!mailStore) { sendJson(res, 503, { ok: false, error: 'mail_unavailable' }); return; }
        let since = 0;
        let v2 = false;
        try {
          const q = new URL(req.url, 'http://x').searchParams;
          since = Number(q.get('since') || 0) || 0;
          v2 = q.get('v') === '2';
        } catch { since = 0; }
        // 5145: `v=2` — an app that opens the sealed rows gets only those; an
        // app from before only the plain rows from before the mail key.
        const opts = { sealed: v2 };
        // A page stays well under what the line carries (LINE_HTTP_MAX_BODY): at
        // least one item, then only while the page is below MAIL_PAGE_BYTES.
        const items = [];
        let bytes = 0;
        for (const it of mailStore.list(since, MAIL_PAGE, opts)) {
          const size = (it.inner?.length ?? it.sealed?.length ?? 0) + 2048;
          if (items.length && bytes + size > MAIL_PAGE_BYTES) break;
          items.push(it);
          bytes += size;
        }
        const own = identity?.publicKeyJwk;
        // 4353b: and its contact-line key — sealed like the rest of this answer,
        // so only my own devices learn it; they put it on my Nest card.
        const line = own ? contactLineKey(store) : null;
        const answer = {
          ok: true,
          nest: own ? { id: account?.deviceId ?? '', jwk: { kty: own.kty, crv: own.crv, x: own.x, y: own.y }, ...(line ? { line } : {}) } : null,
          // 5293: this Nest keeps the contacts' device ids in memory only — a new
          // `lineBoot` (after a start) has my device hand them again this round.
          ...(line ? { lineBoot: lineBoot(store), lineRefs: LINE_REFS_VERSION } : {}),
          // 5673: a child's place — 'locked' = hand the vault key with the next keys call.
          ...(line && lineVaultState(store) ? { lineVault: lineVaultState(store) } : {}),
          items,
          more: mailStore.list(items.length ? items[items.length - 1].seq : since, 1, opts).length > 0,
          // 5145: the account's mail key (public half + the wrapped private
          // half the Nest cannot open), null while no device laid one.
          mailKey: mailStore.mailKey?.() ?? null,
          plainLeft: mailStore.plainCount?.() ?? 0,
          // 5148q: plain rows kept but not readable (skipped above, never dropped).
          unreadable: mailStore.unreadableCount?.() ?? 0,
        };
        const encrypted = bodyOut(req, Buffer.from(JSON.stringify(answer), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }
      // 4353e: a range of a mail's body (a contact's file of any size, 4353d) —
      // only account devices, sealed like the list. `from`/`len` in bytes.
      if (req.url && req.url.startsWith('/nest/mail/body') && req.method === 'GET') {
        if (!authed) { deny(); return; }
        if (!mailStore?.bodyFile) { sendJson(res, 503, { ok: false, error: 'mail_unavailable' }); return; }
        let id = '';
        let from = -1;
        let len = 0;
        try {
          const q = new URL(req.url, 'http://x').searchParams;
          id = String(q.get('id') || '');
          from = Number(q.get('from'));
          len = Number(q.get('len'));
        } catch { id = ''; }
        const file = /^[A-Za-z0-9_-]{8,80}$/.test(id) ? mailStore.bodyFile(id) : null;
        if (!file) { sendJson(res, 404, { ok: false, error: 'not_found' }); return; }
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(len) || from < 0 || len <= 0 || len > MAIL_BODY_RANGE_MAX || from >= file.size) {
          sendJson(res, 400, { ok: false, error: 'bad_range' });
          return;
        }
        const n = Math.min(len, file.size - from);
        const buf = Buffer.alloc(n);
        let fd = null;
        try {
          fd = openSync(file.path, 'r');
          let got = 0;
          while (got < n) { const r = readSync(fd, buf, got, n - got, from + got); if (!r) break; got += r; }
          if (got !== n) throw new Error('short read');
        } catch {
          sendJson(res, 500, { ok: false, error: 'read_failed' });
          return;
        } finally { if (fd !== null) { try { closeSync(fd); } catch { /* closed */ } } }
        const encrypted = bodyOut(req, buf);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }
      // 5145: the account's mail key — set once by the first device; the Nest
      // seals every kept mail to it and then its plain rows from before.
      // 200 {ok, state: set|same}, 409 {error: exists, mailKey} (another key lies here).
      if (req.url === '/nest/mail/key' && req.method === 'POST') {
        if (!authed) { deny(); return; }
        if (!mailStore?.setMailKey) { sendJson(res, 503, { ok: false, error: 'mail_unavailable' }); return; }
        let body;
        try { body = await readBody(req, SETTINGS_MAX_BYTES); }
        catch { sendTooLarge(req, res); return; }
        const plain = bodyIn(req, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let payload;
        try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
        const mk = await checkMailKey(payload);
        if (!mk) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
        const state = mailStore.setMailKey(mk);
        if (state === 'exists') { sendJson(res, 409, { ok: false, error: 'exists' }); return; }
        log(`[nest-mail] Postschlüssel ${state === 'set' ? 'gelegt' : 'bestätigt'}.`);
        sendJson(res, 200, { ok: true, state });
        return;
      }
      if (req.url === '/nest/mail/taken' && req.method === 'POST') {
        if (!authed) { deny(); return; }
        if (!mailStore) { sendJson(res, 503, { ok: false, error: 'mail_unavailable' }); return; }
        let body;
        try { body = await readBody(req, SETTINGS_MAX_BYTES); }
        catch { sendTooLarge(req, res); return; }
        const plain = bodyIn(req, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let payload;
        try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
        if (!payload || !Array.isArray(payload.ids)) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
        sendJson(res, 200, { ok: true, taken: mailStore.take(payload.ids.slice(0, MAIL_PAGE)) });
        return;
      }

      // ── 5146: one line key per contact (`nest-contact-line.js`) ─────────────
      // Only account devices. `keys`: my device names the refs of its contacts
      // and gets each one's own key (a fresh one for a ref not known yet) —
      // sealed, so only my devices learn them; with `end: true` the shared key
      // opens no line from then on. `drop`: a removed or blocked contact's ref goes,
      // its key with it, and its line is closed.
      if ((req.url === '/nest/line/keys' || req.url === '/nest/line/drop') && req.method === 'POST') {
        if (!authed) { deny(); return; }
        if (!store?.get || !store?.set) { sendJson(res, 503, { ok: false, error: 'store_unavailable' }); return; }
        let body;
        try { body = await readBody(req, SETTINGS_MAX_BYTES); }
        catch { sendTooLarge(req, res); return; }
        const plain = bodyIn(req, body);
        if (!plain) { sendJson(res, 400, { ok: false, error: 'decrypt_failed' }); return; }
        let payload;
        try { payload = JSON.parse(plain.toString('utf8')); } catch { payload = null; }
        if (!payload || !Array.isArray(payload.refs) || payload.refs.length > LINE_REFS_PER_CALL) { sendJson(res, 400, { ok: false, error: 'bad_request' }); return; }
        // 5673: a child's place opens its register only with the vault key
        // its devices hand (memory only); another key is refused, never laid.
        if (lineVaultState(store)) {
          const v = payload.vault == null ? (lineVaultState(store) === 'open' ? 'open' : 'missing') : unlockLineVault(store, payload.vault);
          if (v !== 'open') { sendJson(res, v === 'bad' ? 400 : 409, { ok: false, error: v === 'missing' ? 'vault_required' : v === 'mismatch' ? 'vault_mismatch' : 'bad_request' }); return; }
        }
        const quiet = !!lineVaultState(store);
        if (req.url === '/nest/line/drop') {
          const dropped = dropLineRefs(store, payload.refs);
          if (dropped && !quiet) log(`[nest-line] ${dropped} Kontakt-Schlüssel entfernt.`);
          onLineChange?.();
          sendJson(res, 200, { ok: true, dropped });
          return;
        }
        const first = !lineRegistered(store);
        // 6116bp: `v: 2` refs (keyed by the devices' ref key, not the shared key on this disk), `moves` {v2: v1}.
        const v2 = payload.v === 2;
        const moves = v2 && payload.moves && typeof payload.moves === 'object' && !Array.isArray(payload.moves) ? payload.moves : null;
        const r = lineKeysFor(store, payload.refs, Date.now(), { end: payload.end === true, devices: payload.devices ?? null, v2, moves });
        if (r.made && !quiet) log(`[nest-line] ${r.made} Kontakt-Schlüssel neu.`);
        if ((first && lineRegistered(store)) || quiet) onLineChange?.();
        const encrypted = bodyOut(req, Buffer.from(JSON.stringify({ ok: true, keys: r.keys, full: r.full }), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }

      // ── Rückholweg (843): Liste + einzelnes Objekt zurückholen ─────────────
      // Nur Konto-Geräte (derselbe Bearer aus dem Konto-Geheimnis), kein neuer
      // Vertrauens-Kreis. Beide Antworten verschlüsselt wie die Sync-Pull-Antwort
      // (`iv‖ct+tag`) — Nutzer-Daten (auch Anzeige-Namen) verlassen das Nest nie
      // im Klartext, auch nicht auf dem direkten Konto-eigenen Weg.
      if (req.url && req.url.startsWith('/nest/objects') && req.method === 'GET') {
        if (!authed) { deny(); return; }
        let area = null;
        try { area = new URL(req.url, 'http://x').searchParams.get('area'); } catch { area = null; }
        // Ein GESETZTER, aber ungültiger Bereich → leere Liste (klarere Semantik als
        // „alles"). null (kein area-Parameter) = alle Bereiche.
        // 4307h: the sealed rows come whatever the area (this Nest does not
        // know it — the device opens the meta and filters); the plain rows
        // from before as legacy, filtered as ever.
        const legacy = (area != null && !AREAS.has(area)) ? [] : nestStorage.list(area).map((o) => ({ ...o, legacy: 1 }));
        const objects = [...(typeof nestStorage.listRest === 'function' ? nestStorage.listRest() : []), ...legacy];
        const encrypted = bodyOut(req, Buffer.from(JSON.stringify({ ok: true, objects }), 'utf8'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }
      // ── Stückweiser Upload (2916b) ─────────────────────────────────────────
      const uploadMatch = /^\/nest\/upload(?:\/([0-9a-f]{32})(?:\/(finish|\d{1,7}))?)?$/.exec(req.url || '');
      if (uploadMatch) {
        if (!authed) { deny(); return; }
        if (!uploads) { sendJson(res, 503, { ok: false, error: 'uploads_unavailable' }); return; }
        const [, id, tail] = uploadMatch;
        let out = null;
        if (!id && req.method === 'POST') {
          let body;
          try { body = await readBody(req, UPLOAD_OPEN_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          if (needsKey(req)) { sendJson(res, 426, APP_UPDATE); return; }
          out = await uploads.open(body, plainBodies(req));
        } else if (id && !tail && req.method === 'GET') {
          out = uploads.status(id);
        } else if (id && !tail && req.method === 'DELETE') {
          out = await uploads.abort(id);
        } else if (id && tail === 'finish' && req.method === 'POST') {
          let body;
          try { body = await readBody(req, UPLOAD_OPEN_MAX_BYTES); }
          catch { sendTooLarge(req, res); return; }
          if (needsKey(req)) { sendJson(res, 426, APP_UPDATE); return; }
          out = await uploads.finish(id, body, plainBodies(req));
        } else if (id && tail && tail !== 'finish' && req.method === 'PUT') {
          const max = uploads.pieceBodyMax(id);
          if (max == null) { sendJson(res, 404, { ok: false, error: 'unknown_upload' }); return; }
          let body;
          try { body = await readBody(req, max); }
          catch { sendTooLarge(req, res); return; }
          if (needsKey(req)) { sendJson(res, 426, APP_UPDATE); return; }
          out = await uploads.putPiece(id, Number(tail), body, plainBodies(req));
        }
        if (!out) { sendJson(res, 405, { ok: false, error: 'method_not_allowed' }); return; }
        sendJson(res, out.status, out.body);
        return;
      }

      // ── Proof of holding (2949f, M2) ───────────────────────────────────────
      // What lets the app drop its local original is THIS answer, not the plain
      // `{hash}` of a finished upload: on an `http://` address anyone in between
      // could send that. The proof is an HMAC under the account token over the
      // hash and the app's fresh number — only a Nest holding the secret can
      // make it, and only for this question.
      // 4307h: v2 for a sealed object — over its address and the hash of the
      // sealed bytes held here (the device checks it against the ctHash it
      // sealed, or the one in the sealed meta an account device wrote).
      // 6116al: v3 — the same statement signed with this Nest's (or place's)
      // identity key (ECDSA P-256, SHA-256, r‖s base64url), the key the app
      // seals v2 to and checks against the device id and its own device list.
      // No account secret is needed to make it.
      const heldV3 = req.method === 'GET' && /^\/nest\/held\/([0-9a-f]{64})\?n=([A-Za-z0-9_-]{16,64})&v=3$/.exec(req.url || '');
      if (heldV3) {
        if (!authed) { deny(); return; }
        if (!identity?.privateKeyJwk || !account?.deviceId) { sendJson(res, 404, { ok: false, error: 'no_identity' }); return; }
        const [, addr, nonce] = heldV3;
        let intact = false;
        try { intact = await nestStorage.restHeldIntact(addr); } catch { intact = false; }
        const row = intact ? nestStorage.restObject(addr) : null;
        if (!row) { sendJson(res, 200, { ok: true, held: false }); return; }
        const proof = signHeldV3(identity.privateKeyJwk, account.deviceId, addr, row.ctHash, nonce);
        sendJson(res, 200, { ok: true, held: true, proof });
        return;
      }
      const heldV2 = req.method === 'GET' && /^\/nest\/held\/([0-9a-f]{64})\?n=([A-Za-z0-9_-]{16,64})&v=2$/.exec(req.url || '');
      if (heldV2) {
        if (!authed) { deny(); return; }
        // 6116bn: the HMAC proof needs the token — gone, only v3 proves.
        if (!authToken) { sendJson(res, 410, { ok: false, error: 'held_v3_only' }); return; }
        noteUse();
        const [, addr, nonce] = heldV2;
        let intact = false;
        try { intact = await nestStorage.restHeldIntact(addr); } catch { intact = false; }
        const row = intact ? nestStorage.restObject(addr) : null;
        if (!row) { sendJson(res, 200, { ok: true, held: false }); return; }
        const proof = createHmac('sha256', authToken).update(`nest-held\nv2\n${addr}\n${row.ctHash}\n${nonce}`).digest('hex');
        sendJson(res, 200, { ok: true, held: true, proof });
        return;
      }
      const heldMatch = req.method === 'GET' && /^\/nest\/held\/([0-9a-f]{64})\?n=([A-Za-z0-9_-]{16,64})$/.exec(req.url || '');
      // 4307i: nothing plain is left — the plain proof is gone for good.
      if (heldMatch && store?.legacyClosed?.()) { if (!authed) { deny(); return; } sendJson(res, 410, { ok: false, error: 'legacy_closed' }); return; }
      if (heldMatch) {
        if (!authed) { deny(); return; }
        if (!authToken) { sendJson(res, 410, { ok: false, error: 'held_v3_only' }); return; }
        noteUse();
        let intact = false;
        try { intact = await nestStorage.heldIntact(heldMatch[1]); } catch { intact = false; }
        if (!intact) { sendJson(res, 200, { ok: true, held: false }); return; }
        const proof = createHmac('sha256', authToken).update(`nest-held\n${heldMatch[1]}\n${heldMatch[2]}`).digest('hex');
        sendJson(res, 200, { ok: true, held: true, proof });
        return;
      }

      const objectMatch = req.method === 'GET' && /^\/nest\/object\/([0-9a-f]{64})(\?.*)?$/.exec(req.url || '');
      if (objectMatch) {
        if (!authed) { deny(); return; }
        const hash = objectMatch[1];
        // 4307h: an address of a sealed object first (its sealed bytes), else
        // a plain hash from before (legacy, read as ever).
        const sealed = typeof nestStorage.restObject === 'function' && !!nestStorage.restObject(hash);
        // 4307i: no plain read once nothing plain is left.
        if (!sealed && store?.legacyClosed?.()) { sendJson(res, 410, { ok: false, error: 'legacy_closed' }); return; }
        const sizeOf = (h) => (sealed ? nestStorage.sizeByAddr(h) : nestStorage.sizeByHash(h));
        const rangeOf = (h, o, l) => (sealed ? nestStorage.readRangeByAddr(h, o, l) : nestStorage.readRangeByHash(h, o, l));
        const wholeOf = (h) => (sealed ? nestStorage.getByAddr(h) : nestStorage.getByHash(h));
        let size;
        try {
          size = await sizeOf(hash);
        } catch {
          sendJson(res, 404, { ok: false, error: 'not_found' });
          return;
        }
        const params = new URL(req.url, 'http://x').searchParams;
        if (params.has('offset') || params.has('length')) {
          // Ein Stück (2916b): nie mehr als PIECE_MAX_BYTES im RAM.
          const offset = Number(params.get('offset') || 0);
          const length = Number(params.get('length') || PIECE_MAX_BYTES);
          if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > PIECE_MAX_BYTES) {
            sendJson(res, 400, { ok: false, error: 'bad_range' });
            return;
          }
          if (offset >= size && !(offset === 0 && size === 0)) {
            res.setHeader('X-Nest-Size', String(size));
            sendJson(res, 416, { ok: false, error: 'range_not_satisfiable', sizeBytes: size });
            return;
          }
          const piece = await rangeOf(hash, offset, Math.min(length, size - offset));
          const encrypted = bodyOut(req, piece);
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length, 'X-Nest-Size': String(size),
          });
          res.end(encrypted);
          return;
        }
        // Am Stück nur, was der RAM sicher trägt; Größeres in Stücken holen.
        if (size > cfg.byteMaxBytes) {
          res.setHeader('X-Nest-Size', String(size));
          sendJson(res, 413, { ok: false, error: 'use_ranges', sizeBytes: size });
          return;
        }
        let bytes;
        try {
          bytes = await wholeOf(hash);
        } catch {
          sendJson(res, 404, { ok: false, error: 'not_found' });
          return;
        }
        const encrypted = bodyOut(req, bytes);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': encrypted.length });
        res.end(encrypted);
        return;
      }

      if (req.method !== 'PUT' || req.url !== '/nest/object') {
        sendJson(res, 404, { ok: false, error: 'not_found' });
        return;
      }
      if (!authed) { deny(); return; }

      // 4307h: only a sealed object (the device's address + the hash of the
      // sealed bytes). The plain form from before (X-Nest-Hash/-Area/-Name)
      // lands no more.
      if (req.headers['x-nest-addr'] === undefined) {
        sendJson(res, 426, { ok: false, error: 'rest_required' });
        return;
      }
      const addr = String(req.headers['x-nest-addr'] || '');
      const ctHash = String(req.headers['x-nest-cthash'] || '');
      const restMeta = req.headers['x-nest-meta'] === undefined ? null : String(req.headers['x-nest-meta']);
      const pinned = String(req.headers['x-nest-pin'] || '') === '1';
      if (!HEX64.test(addr) || !HEX64.test(ctHash) || (restMeta !== null && !restMetaOk(restMeta))) {
        sendJson(res, 400, { ok: false, error: 'bad_request' });
        return;
      }

      let body;
      try {
        body = await readBody(req, cfg.byteMaxBytes);
      } catch {
        sendTooLarge(req, res);
        return;
      }

      const plain = bodyIn(req, body);
      if (!plain) {
        sendJson(res, 400, { ok: false, error: 'decrypt_failed' });
        return;
      }

      // The sealed bytes MUST hash to what the device announced (sicheres
      // Löschen auf der Gegenseite hängt daran). `plain` is the transport
      // layer opened — still the sealed object this Nest cannot open.
      const actualHash = createHash('sha256').update(plain).digest('hex');
      if (actualHash !== ctHash) {
        sendJson(res, 409, { ok: false, error: 'hash_mismatch' });
        return;
      }

      // Under its address (dedupe: the same content seals to the same bytes).
      const result = await nestStorage.acceptRest(addr, plain, { ctHash, meta: restMeta, pinned });
      if (!result.ok) {
        const status = result.reason === 'quota_exceeded' ? 507 : 500;
        sendJson(res, status, { ok: false, error: result.reason || 'store_failed' });
        return;
      }
      sendJson(res, 200, { ok: true, addr, ctHash, deduped: !!result.deduped });
    } catch (err) {
      try { sendJson(res, 500, { ok: false, error: 'server_error' }); } catch {}
      log(`[nest-byte] Fehler: ${err.message}`);
    }
  };

  self.handle = handle;
  // ── 6116bn: the material gate — at start and every hour ─────────────────
  // Quiet long enough after the first v2 (or the last day of the 30): the
  // byte key, the token and any account secret leave the disk, and with them
  // the plain sync rows from before (no device that still read them is left).
  const checkMaterialGate = () => {
    try {
      if (!key || typeof store?.materialGate !== 'function') return;
      if (store.materialGate().state !== 'due') return;
      if (!store.dropMaterial()) return;
      key = null;
      authToken = null;
      let rows = 0;
      try { rows = syncStore?.dropPlain ? syncStore.dropPlain(Number.MAX_SAFE_INTEGER) : 0; } catch { rows = 0; }
      log(`[nest-byte] Byte-Schlüssel und Konto-Token gelöscht (überschrieben)${rows ? `, ${rows} alte Klartext-Zeilen mit` : ''} — nur noch Umschlag v2.`);
    } catch (err) {
      log(`[nest-byte] Material-Abwurf: ${err?.message ?? err}`);
    }
  };
  checkMaterialGate();
  const materialTimer = setInterval(checkMaterialGate, MATERIAL_CHECK_MS);
  materialTimer.unref?.();

  return { handle, tag, owner, sealedKey: self.sealedKey, openV2: openV2Own, noteUse, recoveryVault, close() { clearInterval(materialTimer); uploads?.close(); } };
}
