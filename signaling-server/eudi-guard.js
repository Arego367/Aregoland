/**
 * Aregoland Signaling — EUDI-Riegel
 *
 * Der EUDI-Anker (`eudi_hash`) ist die stärkste Kennung, die der Server hält:
 * er verbindet ALLE Geräte und ALLE Profile einer Person, über Konto-Löschungen
 * und Profil-Abspaltungen hinweg. Genau deshalb darf er den Server nie
 * verlassen — nicht in ein Forgejo-Issue, nicht in eine API-Antwort, nicht in
 * eine WebSocket-Nachricht, nicht in ein Log (S13).
 *
 * Diese Datei ist der Riegel dazu. Nicht eine Prüfliste, die jemand beim
 * nächsten Endpunkt vergisst, sondern EIN Filter je Ausgangs-Kanal, durch den
 * alles muss (S12 — unmöglich machen, nicht verbieten):
 *
 *   1. `guardHttpResponse(res)`  → im einen `createServer`-Handler; deckt alle
 *                                  HTTP-Antworten ab, auch die von morgen.
 *   2. `scrubOutbound(data)`     → in `WebSocketConnection.send()`; deckt alle
 *                                  WS-Rahmen ab (dort geht jeder durch).
 *   3. `installOutboundGuard()`  → tauscht `globalThis.fetch` und die
 *                                  `console`-Methoden; deckt jeden ausgehenden
 *                                  HTTP-Aufruf (Forgejo, Push, S3) und jede
 *                                  Log-Zeile ab.
 *
 * Das Vorbild ist der Permanent-Bann (Card 6.71): der Server löst den Anker
 * auf, speichert ihn und filtert ihn trotzdem aus jeder Antwort — Haus und UI
 * sehen ihn nie. Hier gilt dieselbe Bauform überall, wo etwas hinausgeht.
 *
 * ── Wie erkannt wird ────────────────────────────────────────────────────────
 *
 * Zwei Lagen, weil eine allein je ein Loch hat:
 *
 *   A) Der Wert selbst (`known*`). Jeder Anker, den der Server aus seiner
 *      Datenbank liest, landet im Merk-Topf — eingesammelt in `db.js` an der
 *      einen Stelle, durch die jedes Lesen muss. Ein Wert aus dem Topf wird an
 *      JEDEM Ausgang entfernt, egal unter welchem Feldnamen er reist und egal
 *      welcher Endpunkt ihn baut. Keine Fehlalarme: der Wert IST ein Anker.
 *
 *   B) Die Form (`HEX_RUN_RE`). Ein Anker sind 64 Hex-Zeichen
 *      (`generateEudiHashCandidate` in `src/app/auth/identity.ts`: 32
 *      Zufalls-Bytes als Hex). Lage A greift nicht, wenn der Wert nie aus der
 *      Datenbank kam, sondern direkt aus dem Anfrage-Körper in einen
 *      Issue-Text wandert. Darum gilt auf den Forgejo-Kanälen `strict`: dort
 *      fällt JEDER 64-Hex-Lauf raus. Das ist gefahrlos, weil in einem
 *      Issue-Body nichts Rechtmäßiges diese Form hat — Geräte-IDs sind 24
 *      Zeichen, Haus-IDs `space-<base36>`, AL-IDs `AL-…`, Push-Kennungen
 *      base64url. Auf den anderen Kanälen wäre `strict` falsch: eine API-Antwort
 *      darf sehr wohl einen SHA-256 tragen (z.B. `bundleHash` in `/version`).
 *
 * Getroffenes wird ersetzt, nicht abgeschnitten, und der Treffer wird laut
 * gemeldet — ein Anker, der hinaus wollte, ist ein Befund und kein Rauschen.
 * Gemeldet wird nur Kanal und Anzahl, nie ein Stück des Wertes: ein Riegel, der
 * zum Loggen selbst ein Fragment ausspuckt, wäre keiner.
 */

import { format, inspect } from 'node:util';

/** Länge des Ankers in Hex-Zeichen (32 Byte). */
const ANCHOR_LEN = 64;

/** Reine Anker-Form, für die Prüfung eines einzelnen Wertes. */
const ANCHOR_RE = /^[0-9a-f]{64}$/;

/**
 * Hex-Ziffernwert eines Zeichens, sonst -1. Kleine und große Buchstaben, weil
 * ein Anker auch groß geschrieben ankommen kann.
 */
function hexVal(c) {
  if (c >= 48 && c <= 57) return c - 48;   // 0-9
  if (c >= 97 && c <= 102) return c - 87;  // a-f
  if (c >= 65 && c <= 70) return c - 55;   // A-F
  return -1;
}

/**
 * Wie viele Hex-Zeichen vom ENDE eines Ankers in den Schnell-Index gehen.
 * 8 Zeichen = 32 Bit, passen in eine ganze Zahl.
 *
 * Warum das Ende und nicht der Anfang: der Riegel läuft EINMAL über den Text
 * und weiß an jeder Stelle nur, was er schon gelesen hat. Steht an Stelle `i`
 * das letzte Zeichen eines 64er-Fensters, kennt er dessen letzte 8 Zeichen —
 * die ersten lägen 56 Zeichen zurück. Mit dem Ende als Schlüssel braucht es
 * darum keinen zweiten Durchlauf und kein Vorausschauen.
 */
const SUFFIX_CHARS = 8;
const knownSuffixes = new Set();

/**
 * Schnell-Sieb vor dem Nachschlagen: 1 Million Bits (128 KB), angesprochen über
 * die untersten 20 Bit des Schlüssels. Ein Bit-Test kostet ein paar
 * Nanosekunden, ein `Set.has` das Zehnfache — und bei einem Text aus lauter
 * Hex-Zeichen wird an JEDER Stelle nachgefragt. Das Sieb sagt „sicher nicht
 * dabei" oder „vielleicht"; beim Vielleicht entscheidet das Set. Falsche
 * Vielleichts kosten nur Zeit, ein falsches Nein gibt es nicht.
 */
const SIEVE_BITS = 1 << 20;
const sieve = new Uint32Array(SIEVE_BITS >>> 5);
/**
 * The index only says "maybe"; `knownHex` decides. It grows by one per new
 * anchor while `knownHex` evicts its oldest at MAX_TRACKED, so in a long
 * process it would fill (and the sieve saturate) with suffixes of anchors that
 * are no longer tracked. 2912ab: at the ceiling it is REBUILT from `knownHex`
 * instead of switching off — exact, because a suffix of an evicted anchor
 * could only ever lead to a `knownHex` lookup that says no anyway.
 */
const SUFFIX_CEILING = 200_000;

function indexSuffix(lower) {
  const key = suffixKey(lower);
  knownSuffixes.add(key);
  const bit = key & (SIEVE_BITS - 1);
  sieve[bit >>> 5] |= 1 << (bit & 31);
}

function rebuildSuffixIndex() {
  knownSuffixes.clear();
  sieve.fill(0);
  for (const lower of knownHex) indexSuffix(lower);
}

// Der Schlüssel bleibt bewusst VORZEICHENBEHAFTET (kein `>>> 0`). Ein
// unsigned 32-Bit-Wert über 2^31 ist in JavaScript keine kleine ganze Zahl
// mehr, sondern eine Fließkommazahl auf dem Haufen — bei einem Wert PRO
// ZEICHEN wäre das eine Speicher-Anforderung pro Zeichen.
function suffixKey(anchorLower) {
  let roll = 0;
  for (let i = ANCHOR_LEN - SUFFIX_CHARS; i < ANCHOR_LEN; i++) {
    roll = (roll << 4) | hexVal(anchorLower.charCodeAt(i));
  }
  return roll;
}

/**
 * Spaltennamen, die einen Anker tragen: `eudi_hash`, `blocker_eudi_hash`,
 * `target_eudi_hash`, und die camelCase-Form `eudiHash`. Absichtlich am Namen
 * und nicht an einer festen Tabellen-Liste — eine neue Tabelle mit einer
 * `eudi_hash`-Spalte ist damit von selbst mit drin.
 */
const ANCHOR_COLUMN_RE = /(^|_)eudi_?hash$/i;

/** Was statt des Ankers hinausgeht. Fällt auf, statt still zu verschwinden. */
export const REDACTION = '[EUDI-Anker entfernt]';

/**
 * Wie viele Anker gemerkt werden. Der Topf ist gedeckelt, damit ein langlebiger
 * Prozess nicht wächst; verdrängt wird der älteste Eintrag. Der Deckel ist so
 * hoch gesetzt, dass er im echten Betrieb nie greift.
 */
const MAX_TRACKED = 50_000;

/** Anker in Anker-Form (klein geschrieben) — der schnelle Weg. */
const knownHex = new Set();

/**
 * Anker, die NICHT die Anker-Form haben. Kommt im Betrieb nicht vor (die App
 * würfelt immer 64 Hex), in Tests und bei Alt-Daten schon. Die werden als
 * Teilstück gesucht statt über die Form — darum die Mindestlänge, sonst würde
 * ein kurzer Wert halbe Antworten zerschneiden.
 */
const knownOther = new Set();
const MIN_OTHER_LEN = 16;

/** Zähler je Kanal — für den Smoke-Test und die Betriebs-Sicht. */
const hitCounts = Object.create(null);

/** Steigt bei jedem neuen Anker; wirft den Merker in `scrubOutbound` weg. */
let anchorVersion = 0;

/**
 * Wie oft die benannte Ausnahme gezogen wurde. BEWUSST getrennt von
 * `hitCounts`: das eine ist „ein Anker wollte hinaus und wurde gestoppt" (ein
 * Befund), das andere „ein Verwalter hat den Anker seines Kindes geholt" (der
 * Normalfall dieses einen Endpunkts). In einen Topf geworfen würde jeder
 * Verwalter-Abruf am Gesundheits-Endpunkt wie ein Leck aussehen.
 */
let releaseCount = 0;

/** Die echten Log-Funktionen, vor dem Tausch weggelegt (sonst Endlos-Schleife). */
const rawConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console),
  dir: console.dir.bind(console),
};

/** One log line as the console will print it (strings as they are, the rest inspected). */
function formatLogLine(args) {
  return args.length === 1 && typeof args[0] === 'string' ? args[0] : format(...args);
}

/** Legt ab und sagt, ob der Wert neu war. */
function addBounded(set, value) {
  if (set.has(value)) return false;
  if (set.size >= MAX_TRACKED) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(value);
  anchorVersion++;   // wirft den Merker in `scrubOutbound` weg
  return true;
}

/**
 * Einen Anker in den Merk-Topf legen. Aufgerufen wird das von `db.js`, sobald
 * eine Abfrage eine Anker-Spalte zurückgibt — dort geht jedes Lesen durch.
 */
export function rememberAnchor(value) {
  if (typeof value !== 'string') return;
  const trimmed = value.trim();
  if (!trimmed) return;
  const lower = trimmed.toLowerCase();
  if (ANCHOR_RE.test(lower)) {
    // Nur beim ERSTEN Mal in den Index — derselbe Anker wird bei jedem Lesen
    // wieder gemerkt, und das ist der heißeste Weg im ganzen Riegel.
    if (addBounded(knownHex, lower)) {
      if (knownSuffixes.size >= SUFFIX_CEILING) rebuildSuffixIndex();
      else indexSuffix(lower);
    }
    return;
  }
  if (trimmed.length >= MIN_OTHER_LEN) addBounded(knownOther, trimmed);
}

/**
 * Heißt diese Spalte so, dass sie einen Anker trägt? Gemerkt, weil die Antwort
 * pro Name feststeht und die Frage bei jeder Abfrage für jede Spalte kommt.
 * Die Menge der Spaltennamen ist endlich und klein.
 */
const columnAnswers = new Map();
export function isAnchorColumn(name) {
  if (typeof name !== 'string') return false;
  let answer = columnAnswers.get(name);
  if (answer === undefined) {
    answer = ANCHOR_COLUMN_RE.test(name);
    columnAnswers.set(name, answer);
  }
  return answer;
}

/**
 * Ein Abfrage-Ergebnis nach Ankern absuchen und sie merken. `columns` sind die
 * Spaltennamen, `rows` die Zeilen als Werte-Arrays. Kostet im Normalfall nur
 * den Blick auf die Spaltennamen — die Zeilen werden erst angefasst, wenn eine
 * Anker-Spalte dabei ist.
 */
export function harvestAnchors(columns, rows) {
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows) || !rows.length) return;
  let indices = null;
  for (let i = 0; i < columns.length; i++) {
    if (!isAnchorColumn(columns[i])) continue;
    (indices ??= []).push(i);
  }
  if (!indices) return;
  for (const row of rows) {
    if (!row) continue;
    for (const i of indices) rememberAnchor(row[i]);
  }
}

/** Ist dieser Wert ein Anker, den der Server kennt? */
export function isKnownAnchor(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return knownHex.has(trimmed.toLowerCase()) || knownOther.has(trimmed);
}

/** Hat dieser Wert die Form eines Ankers? (unabhängig davon, ob wir ihn kennen) */
export function looksLikeAnchor(value) {
  return typeof value === 'string' && ANCHOR_RE.test(value.trim().toLowerCase());
}

/**
 * Kern des Riegels: Anker aus einem Text entfernen.
 *
 * `strict` heißt: jeder 64-Hex-Lauf fliegt raus, auch ein unbekannter. Das gilt
 * für die Forgejo-Kanäle (siehe Kopf) — dort ist die Form allein schon Grund
 * genug, weil nichts Rechtmäßiges so aussieht.
 *
 * Rückgabe `{ text, hits }` — `hits` ist die Zahl der ersetzten Läufe.
 */
export function scrubText(text, { strict = false, allow = null } = {}) {
  if (typeof text !== 'string' || text.length < ANCHOR_LEN) return { text, hits: 0 };
  const len = text.length;
  let hits = 0;

  // EIN Durchlauf über den Text, ohne regulären Ausdruck. Das ist kein
  // Feinschliff, sondern Notwendigkeit: eine WS-Nachricht darf 100 MB groß
  // sein, und der Riegel sitzt vor jeder. Eine Fenster-für-Fenster-Suche über
  // einen langen Hex-Block hat 116 ms pro Megabyte gekostet — ein Client hätte
  // den Server mit einer einzigen hex-kodierten Nutzlast lahmlegen können.
  // Hier läuft je Zeichen eine Ganzzahl-Rechnung; nachgesehen wird nur, wo die
  // letzten 8 Zeichen zu einem bekannten Anker passen.
  //
  // Gefunden wird der ganze zusammenhängende Hex-Lauf, nicht nur die 64
  // Zeichen: ein Anker mit ein paar Hex-Zeichen davor oder dahinter soll nicht
  // durchrutschen, und ein Lauf, der einen Anker enthält, ist ohnehin nichts,
  // das hinausgehen darf.
  let runStart = -1, runLen = 0, roll = 0, runHit = false;
  let ranges = null;
  for (let i = 0; i < len; i++) {
    const c = text.charCodeAt(i);
    // Ausgeschriebene Hex-Prüfung statt Funktionsaufruf: dieser Zweig läuft
    // einmal pro Zeichen, bei 100 MB also hundert Millionen Mal.
    const v = c >= 48 && c <= 57 ? c - 48
      : c >= 97 && c <= 102 ? c - 87
        : c >= 65 && c <= 70 ? c - 55 : -1;
    if (v < 0) {
      // Der häufigste Fall in normalem Text — hier möglichst wenig tun. Zwei
      // Zeichen ohne Hex hintereinander fassen gar nichts an.
      if (runStart >= 0) {
        if (runHit) (ranges ??= []).push(runStart, i);
        runStart = -1; runHit = false;
      }
      continue;
    }
    if (runStart < 0) { runStart = i; runLen = 0; roll = 0; runHit = false; }
    runLen++;
    roll = (roll << 4) | v;
    if (runHit || runLen < ANCHOR_LEN) continue;

    // Das Fenster, das hier endet.
    const fensterStart = i - ANCHOR_LEN + 1;
    if (strict) {
      // Auf diesem Kanal reicht die Form. Ein ausdrücklich freigegebener Wert
      // geht trotzdem durch (siehe `allowAnchorRelease`).
      if (allow && allow.has(text.slice(fensterStart, i + 1).toLowerCase())) continue;
      runHit = true;
      continue;
    }
    {
      const bit = roll & (SIEVE_BITS - 1);
      if ((sieve[bit >>> 5] & (1 << (bit & 31))) === 0) continue;   // sicher nicht dabei
      if (!knownSuffixes.has(roll)) continue;                       // Sieb-Fehlalarm
    }
    const kandidat = text.slice(fensterStart, i + 1).toLowerCase();
    if (allow && allow.has(kandidat)) continue;
    if (knownHex.has(kandidat)) runHit = true;
  }
  // Lauf, der bis ans Text-Ende reicht.
  if (runStart >= 0 && runHit) (ranges ??= []).push(runStart, len);

  let out = text;
  if (ranges) {
    const teile = [];
    let gelesen = 0;
    for (let k = 0; k < ranges.length; k += 2) {
      teile.push(text.slice(gelesen, ranges[k]), REDACTION);
      gelesen = ranges[k + 1];
      hits++;
    }
    teile.push(text.slice(gelesen));
    out = teile.join('');
  }

  // Anker ohne Anker-Form (Alt-Daten, Tests) — als Teilstück. Im Betrieb ist
  // dieser Topf leer, die Schleife kostet dann nichts.
  if (knownOther.size) {
    for (const value of knownOther) {
      if (allow && allow.has(value.toLowerCase())) continue;
      if (!out.includes(value)) continue;
      hits++;
      out = out.split(value).join(REDACTION);
    }
  }

  return { text: out, hits };
}

/**
 * Meldung, wenn der Riegel gegriffen hat. Ohne den Wert und ohne ein Stück
 * davon — was hier stünde, wäre selbst wieder ein Ausgang.
 */
function alarm(channel, hits, detail) {
  hitCounts[channel] = (hitCounts[channel] || 0) + hits;
  rawConsole.error(
    `[EUDI-Riegel] ${hits} Anker-Wert(e) auf dem Weg nach draußen entfernt` +
    ` — Kanal: ${channel}${detail ? ` (${detail})` : ''}.` +
    ' Das ist ein Befund: hier baut jemand den Anker in eine Ausgabe.'
  );
}

/**
 * Zähler seit Prozess-Start. `blockiert` ist die Summe der Treffer je Kanal —
 * jeder einzelne davon ist ein Befund. `freigegeben` steht daneben und zählt
 * nicht mit (siehe `releaseCount`).
 */
export function guardStats() {
  let blockiert = 0;
  for (const n of Object.values(hitCounts)) blockiert += n;
  return {
    ...hitCounts,
    blockiert,
    freigegeben: releaseCount,
    tracked: knownHex.size + knownOther.size,
  };
}

/**
 * Merker für den zuletzt geprüften Text.
 *
 * Der Grund ist die Verteilung: eine Haus-Nachricht wird als EIN String gebaut
 * und dann in einer Schleife an alle Mitglieder geschickt (`for (const ws of
 * sockets) ws.send(payload)`). Ohne Merker liefe der Riegel bei 50 Empfängern
 * 50 Mal über dieselben Bytes. Verglichen wird auf Gleichheit des Strings; die
 * Zählung `anchorVersion` wirft den Merker weg, sobald ein neuer Anker dazukam,
 * damit nie ein alter Freispruch weiterlebt.
 */
const MEMO_MIN_LEN = 4096;
let memoIn = null, memoOut = null, memoVersion = -1, memoStrict = false, memoAllow = null;

/**
 * Einen Ausgangs-Brocken säubern — String oder Buffer, alles andere geht
 * unverändert durch (z.B. der Callback in `res.end(cb)`).
 *
 * Buffer werden über `latin1` gelesen: das bildet Byte auf Zeichen ab, ist also
 * verlustfrei, und der Anker ist reines ASCII. Ohne Treffer geht der originale
 * Buffer zurück — kein Kopieren, kein Risiko für binäre Nutzlast.
 */
export function scrubOutbound(data, channel = 'unbekannt', { strict = false, allow = null } = {}) {
  if (typeof data === 'string') {
    if (data.length >= MEMO_MIN_LEN && memoIn === data
      && memoVersion === anchorVersion && memoStrict === strict && memoAllow === allow) {
      return memoOut;
    }
    const { text, hits } = scrubText(data, { strict, allow });
    if (hits) alarm(channel, hits);
    if (data.length >= MEMO_MIN_LEN) {
      memoIn = data; memoOut = text; memoVersion = anchorVersion;
      memoStrict = strict; memoAllow = allow;
    }
    return text;
  }
  if (data && (Buffer.isBuffer(data) || data instanceof Uint8Array)) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (buf.length < ANCHOR_LEN) return data;
    const { text, hits } = scrubText(buf.toString('latin1'), { strict, allow });
    if (!hits) return data;
    alarm(channel, hits);
    return Buffer.from(text, 'latin1');
  }
  return data;
}

/**
 * Die benannte Ausnahme — und die einzige Art, eine zu bekommen.
 *
 * Es gibt genau einen Fall, in dem ein Anker den Server rechtmäßig verlässt:
 * ein Verwalter holt den Konto-Anker SEINES Kindes unter FSK 12
 * (`POST /child-settings/account-anchor`). Ohne den ist das Kind-Konto nach
 * einem verlorenen Handy für immer weg — das Kind hat keine eigene
 * EUDI-Identifikation, der Verwalter IST bei ihm die Vertrauens-Instanz.
 * Begründung und Grenzen stehen ausführlich an diesem Endpunkt.
 *
 * Die Freigabe ist bewusst eng gebaut:
 *  * Sie gilt für GENAU DIESE Antwort, nicht für den Prozess.
 *  * Sie gilt für GENAU DIESEN Wert. Jeder andere Anker fällt in derselben
 *    Antwort weiterhin raus — auch der eines fremden Kontos.
 *  * Sie steht als ein Aufruf im Code und ist mit einer Suche nach
 *    `allowAnchorRelease` vollständig auffindbar. Wer eine zweite Ausnahme
 *    einbaut, hinterlässt damit eine Spur; ein stilles Loch gibt es nicht.
 *
 * `grund` wird nicht ausgewertet — er steht als Begründung im Aufruf.
 */
export function allowAnchorRelease(res, grund, wert) {
  if (!res || typeof wert !== 'string' || !wert.trim()) return;
  if (!res.__eudiRelease) res.__eudiRelease = { gruende: [], werte: new Set() };
  res.__eudiRelease.gruende.push(String(grund || 'ohne Begründung'));
  res.__eudiRelease.werte.add(wert.trim().toLowerCase());
  releaseCount++;
}

/**
 * Riegel vor eine HTTP-Antwort. Ein Aufruf ganz oben im `createServer`-Handler
 * genügt: `res.write` und `res.end` sind die einzigen Wege, auf denen ein
 * Antwort-Körper hinausgeht, und jeder Endpunkt benutzt dasselbe `res`-Objekt.
 */
export function guardHttpResponse(res) {
  if (!res || res.__eudiGuarded) return res;
  res.__eudiGuarded = true;
  const origWrite = res.write;
  const origEnd = res.end;

  // Ändert der Riegel die Länge, muss ein schon gesetztes Content-Length mit —
  // sonst hinge die Antwort. Greift nur im Treffer-Fall.
  const fixLength = (before, after) => {
    if (before === after || res.headersSent) return;
    try {
      if (res.getHeader && res.getHeader('Content-Length') !== undefined) {
        res.setHeader('Content-Length', String(Buffer.byteLength(
          typeof after === 'string' ? after : after ?? ''
        )));
      }
    } catch { /* Header schon raus — dann bleibt es beim Treffer-Fall */ }
  };

  res.write = function (chunk, ...rest) {
    const safe = scrubOutbound(chunk, 'http', { allow: this.__eudiRelease?.werte ?? null });
    fixLength(chunk, safe);
    return origWrite.call(this, safe, ...rest);
  };
  res.end = function (chunk, ...rest) {
    const safe = scrubOutbound(chunk, 'http', { allow: this.__eudiRelease?.werte ?? null });
    fixLength(chunk, safe);
    return origEnd.call(this, safe, ...rest);
  };
  return res;
}

/**
 * Anker-Spalten aus einem Zeilen-Objekt nehmen und stattdessen die Kategorie
 * benennen. Für den Eigen-Export (Art. 15 DSGVO): die Auskunft ist gedeckt,
 * wenn dasteht, DASS ein Anker existiert, wozu er da ist und wie lange —
 * der Wert selbst gehört nicht in eine Datei, die durch fremde Hände geht.
 */
export function describeAnchorColumns(row, note) {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = isAnchorColumn(key) && value != null ? (note ?? REDACTION) : value;
  }
  return out;
}

/**
 * Ein Fetch-Körper, gesäubert — oder `undefined`, wenn es nichts zu tun gab.
 * 2912ab: nicht nur Text. `URLSearchParams` und die Text-Felder einer
 * `FormData` tragen vom Server gebauten Text genauso; Bytes (Buffer,
 * TypedArray, ArrayBuffer) werden über `latin1` gelesen wie in
 * `scrubOutbound`, dort aber nur nach BEKANNTEN Ankern (Lage A) — die bloße
 * Form in einem Bild oder einem verschlüsselten Blob ist kein Befund, und ein
 * zerschnittener Anhang wäre ein Schaden. Blobs/Dateien und Streams bleiben
 * unangetastet: sie lassen sich nicht lesen, ohne sie zu verbrauchen, und der
 * Server baut keinen Text als Stream.
 */
function scrubFetchBody(body, strict) {
  if (typeof body === 'string') {
    const r = scrubText(body, { strict });
    return r.hits ? { body: r.text, hits: r.hits } : undefined;
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    const r = scrubText(body.toString(), { strict });
    return r.hits ? { body: new URLSearchParams(r.text), hits: r.hits } : undefined;
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    let hits = 0;
    const out = new FormData();
    for (const [key, value] of body.entries()) {
      if (typeof value === 'string') {
        const r = scrubText(value, { strict });
        hits += r.hits;
        out.append(key, r.text);
      } else {
        out.append(key, value, value.name);
      }
    }
    return hits ? { body: out, hits } : undefined;
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    const buf = body instanceof ArrayBuffer ? Buffer.from(body)
      : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    if (buf.length < ANCHOR_LEN) return undefined;
    const r = scrubText(buf.toString('latin1'));
    return r.hits ? { body: Buffer.from(r.text, 'latin1'), hits: r.hits } : undefined;
  }
  return undefined;
}

/**
 * Die beiden Kanäle ohne eigene Sammelstelle zumachen: ausgehendes HTTP und die
 * Logs. Beides läuft über je eine globale Funktion, die hier getauscht wird —
 * damit ist auch der Endpunkt abgedeckt, den morgen jemand dazuschreibt.
 *
 * `strictUrlPrefixes` sind die Ziele, bei denen schon die Form reicht (Forgejo).
 */
export function installOutboundGuard({ strictUrlPrefixes = [] } = {}) {
  if (installOutboundGuard.__installed) return;
  installOutboundGuard.__installed = true;

  // ── Ausgehendes HTTP ──────────────────────────────────────────────────────
  // 2912ab: the URL (path and query) and every body the server builds — a
  // string, URLSearchParams, the text fields of a FormData, bytes, and the
  // body of a `Request` handed over as `input`. The URL is checked for KNOWN
  // anchors only (layer A), also on the strict channel: a URL carries
  // identifiers the server built (an issue number, a commit hash), and the
  // form rule would cut a legitimate one.
  const origFetch = globalThis.fetch;
  if (typeof origFetch === 'function') {
    globalThis.fetch = async function guardedFetch(input, init) {
      try {
        const isRequest = typeof Request !== 'undefined' && input instanceof Request;
        let url = typeof input === 'string' ? input : (isRequest ? input.url : String(input ?? ''));
        const strict = strictUrlPrefixes.some((p) => p && url.startsWith(p));
        let host = '';
        try { host = new URL(url, 'http://x').host; } catch { /* kein gültiger URL — dann ohne Host */ }
        const u = scrubText(url);
        if (u.hits) {
          alarm('fetch', u.hits, host);
          url = u.text;
          input = isRequest ? new Request(url, input) : url;
        }
        if (init && init.body != null) {
          const b = scrubFetchBody(init.body, strict);
          if (b) {
            alarm('fetch', b.hits, host);
            init = { ...init, body: b.body };
          }
        } else if (isRequest && input.body) {
          const bytes = Buffer.from(await input.clone().arrayBuffer());
          const type = input.headers.get('content-type') || '';
          const text = /json|text|x-www-form-urlencoded/i.test(type);
          const r = scrubText(bytes.toString(text ? 'utf8' : 'latin1'), { strict: strict && text });
          if (r.hits) {
            alarm('fetch', r.hits, host);
            input = new Request(input, { body: Buffer.from(r.text, text ? 'utf8' : 'latin1') });
          }
        }
      } catch { /* der Riegel darf einen Aufruf nie kaputtmachen */ }
      return origFetch.call(this, input, init);
    };
  }

  // ── Logs ──────────────────────────────────────────────────────────────────
  // 2912ab: checked on the line AS IT WILL BE PRINTED (`util.format`, the same
  // formatting the console uses), not by walking the arguments — so a Map/Set
  // value, an extra property or the cause of an Error, a class instance or a
  // getter cannot carry an anchor past it, and a big Buffer costs what its
  // printed form costs (50 bytes), not one key per byte. Only a hit changes
  // what is printed: then the scrubbed line goes out instead of the arguments.
  // console.trace/table/assert/group/count/time* print through this.log/warn/
  // error and so through these wrappers; console.dir writes to the stream
  // directly and gets its own.
  const report = (hits) => {
    hitCounts.log = (hitCounts.log || 0) + hits;
    rawConsole.error(
      `[EUDI-Riegel] ${hits} Anker-Wert(e) aus einer Log-Zeile entfernt.` +
      ' Das ist ein Befund: hier loggt jemand den Anker.'
    );
  };
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const orig = rawConsole[level];
    if (typeof orig !== 'function') continue;
    console[level] = (...args) => {
      let r = null;
      try { r = scrubText(formatLogLine(args)); } catch { /* nie den Aufruf kaputtmachen */ }
      if (r && r.hits) {
        report(r.hits);
        orig(r.text);
        return;
      }
      orig(...args);
    };
  }
  const origDir = rawConsole.dir;
  if (typeof origDir === 'function') {
    console.dir = (obj, options) => {
      let r = null;
      try { r = scrubText(inspect(obj, { customInspect: false, ...options })); } catch { /* s.o. */ }
      if (r && r.hits) {
        report(r.hits);
        rawConsole.log(r.text);
        return;
      }
      origDir(obj, options);
    };
  }
}
