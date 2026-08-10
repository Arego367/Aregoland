/**
 * Aregoland Signaling — AL-ID-Politik (Aufgabe 1001a)
 *
 * Zwei Dinge, die bei JEDER AL-ID-Vergabe greifen — beim Zähler wie beim Wunsch:
 *
 *  1. Die VEREINHEITLICHTE FORM (canonAlId). Ohne sie sind beide Listen unten
 *     wertlos: `Areg0` rutschte an `AREGO` vorbei und `Fuck` an `FUCK`.
 *  2. Zwei getrennte SPERRLISTEN — verboten (Schimpfwörter) und reserviert
 *     (unsere eigenen Namen).
 *
 * Warum eine eigene Datei und nicht in server.js: die Wortlisten sind Inhalt,
 * kein Ablauf — sie werden gepflegt, nicht gelesen. Achtung, das kostet einen
 * Eintrag in der COPY-Liste des Dockerfiles (sonst ERR_MODULE_NOT_FOUND erst
 * im Deploy).
 */

// ── Die vereinheitlichte Form ───────────────────────────────────────────────
//
// Alles auf Großbuchstaben, `O` zählt wie `0`, `I` und `L` wie `1`.
//
// Das ist NICHT frei erfunden, sondern genau die Lese-Regel von Crockford-Base32
// (dem Alphabet, aus dem der Zähler die AL-IDs baut): beim Entziffern werden i/l
// als 1 und o als 0 gelesen, damit eine ID fehlerfrei vorlesbar ist. Die Sperre
// benutzt dieselbe Regel — wer `AL-AREG0` liest, sagt „AL-AREGO".
//
// Bewusst NICHT weiter gefaltet (kein 3→E, 5→S, 4→A): dieselbe Form entscheidet
// auch, ob eine AL-ID noch FREI ist (isAlIdTaken). Jede zusätzliche Faltung
// verschmilzt zwei bis dahin verschiedene AL-IDs zu einer und verkleinert den
// Vorrat. Leetspeak-Umgehungen fängt stattdessen der Melde-Weg (2.1.13).
//
// `U` bleibt ebenfalls ungefaltet: Crockford lässt es im Alphabet weg (der Zähler
// gibt nie ein U aus), kennt aber keine Lese-Regel dafür — und bei einem Wunsch
// ist U ein ganz normaler Buchstabe.
export function canonAlId(alId) {
  return String(alId ?? '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
}

// Dieselbe Faltung als SQL-Ausdruck — für die Frage „ist diese AL-ID belegt?",
// die gegen die gespeicherte Schreibweise laufen muss (`AL-LOL` und `AL-101` sind
// dieselbe ID, nur eine kann existieren). Beide Formen stehen HIER beieinander,
// damit sie nicht auseinanderlaufen; ein Unterschied zwischen JS und SQL würde
// als doppelt vergebene AL-ID enden. Die Reihenfolge muss zu canonAlId passen:
// erst UPPER, dann O→0, dann I/L→1.
export const alIdCanonSql = (col) =>
  `REPLACE(REPLACE(REPLACE(UPPER(${col}),'O','0'),'I','1'),'L','1')`;

// Der Kern einer AL-ID ohne Präfix: "AL-10000" → "10000", "AL-H-42" → "42".
// Gegen die Listen wird nur der Kern geprüft, nie das Präfix — sonst träfe ein
// Muster quer über die Präfix-Grenze (das "AL-" wird zu "A1-") und ein Eintrag
// wie `AL` legte die ganze Vergabe lahm.
export function alIdCore(alId) {
  const s = String(alId ?? '').trim().toUpperCase();
  if (s.startsWith('AL-H-')) return s.slice(5);
  if (s.startsWith('AL-')) return s.slice(3);
  return s;
}

// ── Liste 1: verboten ───────────────────────────────────────────────────────
//
// Schimpfwörter und Beleidigungen. Wird NIE vergeben — an niemanden, auch nicht
// von Hand, auch nicht gegen Geld (Aras: „Schimpfwörter haben auf unsere App
// nichts zu suchen").
//
// Deutsch und Englisch, dazu die größten weiteren Sprachen unserer Nutzerbasis
// (Türkisch, Russisch, Polnisch, Arabisch, Rumänisch, Italienisch, Spanisch,
// Französisch) — jeweils lateinisch umgeschrieben, denn eine AL-ID kennt nur
// A–Z und 0–9.
//
// Die Liste ist mit Absicht ÜBERSCHAUBAR. Vollständig über 27 Sprachen ist sie
// nicht baubar; sie fängt das Offensichtliche ab, den Rest fängt der Melde-Weg
// (2.1.13) als zweite Stufe.
//
// Grenze der Liste: Schimpfwörter und Beleidigungen. Keine Zahlen-Codes, keine
// Anspielungen, keine Themen-Wörter — das wäre endlos und träfe zu viel
// Harmloses. Auch dafür ist der Melde-Weg da.
export const AL_ID_BLOCKED_WORDS = [
  // Deutsch
  'ARSCH', 'FICK', 'FOTZE', 'HURE', 'NUTTE', 'WICHSER', 'SCHEISS',
  'SCHWANZ', 'MUSCHI', 'TITTE', 'PISS', 'NAZI', 'HITLER',
  // Englisch
  'FUCK', 'SHIT', 'BITCH', 'CUNT', 'WHORE', 'SLUT', 'DICK', 'COCK',
  'ASSHOLE', 'PUSSY', 'TWAT', 'WANKER', 'BASTARD', 'RETARD', 'RAPIST',
  'NIGGA', 'NIGGER', 'FAGGOT',
  // Türkisch
  'SIKTIR', 'OROSPU', 'YARRAK', 'AMCIK',
  // Russisch (umgeschrieben)
  'SUKA', 'BLYAT', 'PIZDA',
  // Polnisch — 'KURW' fängt kurwa UND skurwysyn
  'KURW', 'CHUJ', 'PIERDOL',
  // Arabisch (umgeschrieben)
  'KAHBA', 'SHARMUTA',
  // Rumänisch
  'PULA', 'MUIE',
  // Italienisch
  'CAZZO', 'STRONZO', 'VAFFAN',
  // Spanisch
  'PUTA', 'MIERDA', 'COJONES', 'PENDEJO', 'CABRON',
  // Französisch
  'MERDE', 'CONNARD', 'ENCULE', 'SALOPE',
];

// ── Liste 2: reserviert ─────────────────────────────────────────────────────
//
// Nicht frei wählbar, aber von uns vergebbar — unsere eigenen Namen und alles,
// womit sich jemand als Aregoland oder als Notdienst ausgeben könnte. Der
// Unterschied zu Liste 1: diese Wörter sind nicht schlimm, sie gehören nur uns.
export const AL_ID_RESERVED_WORDS = [
  'AREGO',      // Aras' Spitzname — fängt auch AREGOLAND
  'AREGOLAND',  // steht ausdrücklich da, obwohl AREGO es schon deckt
  'SUPPORT', 'TEAM', 'ADMIN', 'SYSTEM', 'OFFIZIELL',
  // Ein Kind muss sich darauf verlassen können, dass hinter diesen Namen keine
  // beliebige Person steckt (R3).
  'HILFE', 'HELP', 'NOTRUF', 'NOTFALL', 'POLIZEI',
];

// Kürzestes zulässiges Muster. Muster wirken als Teilstück (siehe unten), und
// alles unter vier Zeichen trifft zu viel Harmloses: „HUY" läge sonst in jedem
// vietnamesischen Namen (HUYEN, HUYNH). Kürzeres gehört nicht in die Liste,
// sondern in den Melde-Weg.
const AL_ID_PATTERN_MIN_LEN = 4;

function prepare(words, listName) {
  return words.map((w) => {
    const p = canonAlId(w);
    if (!/^[A-Z0-9]+$/.test(p)) {
      throw new Error(`al-id-policy: „${w}" (${listName}) enthält Zeichen, die in keiner AL-ID vorkommen können`);
    }
    if (p.length < AL_ID_PATTERN_MIN_LEN) {
      throw new Error(`al-id-policy: „${w}" (${listName}) ist kürzer als ${AL_ID_PATTERN_MIN_LEN} Zeichen und würde zu viel sperren`);
    }
    return p;
  });
}

// Beim Laden geprüft und in die vereinheitlichte Form gebracht: die Listen oben
// stehen lesbar da (FOTZE, nicht F0TZE), verglichen wird gefaltet. Ein
// fehlerhafter Eintrag lässt den Server gar nicht erst starten — das fällt im
// Gate auf (al-id-policy.smoke.mjs), nicht erst im Betrieb.
const BLOCKED = prepare(AL_ID_BLOCKED_WORDS, 'verboten');
const RESERVED = prepare(AL_ID_RESERVED_WORDS, 'reserviert');

/**
 * Steht dieser AL-ID eine der beiden Listen im Weg?
 *
 * Liefert `null` (frei), `'blocked'` (Liste 1, nie vergeben) oder `'reserved'`
 * (Liste 2, nur von uns vergebbar).
 *
 * Einträge sind MUSTER, keine exakten Wörter: `AREGO` sperrt auch `AREGOO`,
 * `XAREGO` und `MEINAREGO` — alles, was das Muster enthält. Dass dabei auch mal
 * ein harmloses Wort mitgesperrt wird (`PEACOCK` enthält `COCK`), ist gewollt:
 * die App ist für Kinder, und ein abgelehnter Wunsch ist ein kleiner Ärger, eine
 * durchgerutschte Beleidigung nicht.
 *
 * Verboten schlägt reserviert — ein Wort, das in beiden Listen stünde, ist
 * verboten, nicht bloß reserviert (es soll auch von Hand nicht vergeben werden).
 */
export function alIdWordBlock(alId) {
  const core = canonAlId(alIdCore(alId));
  if (!core) return null;
  for (const p of BLOCKED) if (core.includes(p)) return 'blocked';
  for (const p of RESERVED) if (core.includes(p)) return 'reserved';
  return null;
}

// ── Wunsch-AL-ID: was überhaupt eine sein kann (Aufgabe 1001b) ──────────────

// Mindestens FÜNF Zeichen. Alles darunter ist Vorrat, den nur wir vergeben —
// dieselbe Grenze, ab der auch der Zähler zieht (AL_ID_PERSON_SEQ_START).
export const AL_ID_WISH_MIN_LEN = 5;
// Obergrenze, damit eine AL-ID vorlesbar und anzeigbar bleibt: der Zähler baut
// auf absehbare Zeit fünf- bis siebenstellige Nummern, zwölf ist reichlich Platz
// für einen Namen und passt noch in jede Zeile.
export const AL_ID_WISH_MAX_LEN = 12;

/**
 * Bringt eine getippte Wunsch-AL-ID auf die Form, in der sie gespeichert wird.
 *
 * Liefert `{ core }` (ohne Präfix, in Großbuchstaben) oder `{ error }` mit
 * `'invalid'` (Zeichen, die keine AL-ID haben kann), `'too_short'` oder
 * `'too_long'`.
 *
 * Ein mitgetipptes `AL-` wird abgeschnitten — die meisten schreiben ihre ID so,
 * wie sie sie sehen. Genau EINMAL: aus `AL-AL-X` wird `AL-X`, und das fällt
 * wegen des Bindestrichs durch. Groß-/Kleinschreibung wird vereinheitlicht (die
 * App zeigt AL-IDs überall groß); die Wahl zwischen `O` und `0` bleibt dagegen
 * stehen — das ist die Schreibweise, die sich der Mensch ausgesucht hat.
 * Nicht gesäubert, sondern abgelehnt: wer `AL-MEIN-ID` tippt, soll erfahren,
 * dass der Bindestrich nicht geht, statt stillschweigend `AL-MEINID` zu bekommen.
 */
export function normalizeWishAlId(raw) {
  let s = String(raw ?? '').trim().toUpperCase();
  if (s.startsWith('AL-')) s = s.slice(3);
  if (!s) return { error: 'invalid' };
  if (!/^[A-Z0-9]+$/.test(s)) return { error: 'invalid' };
  if (s.length < AL_ID_WISH_MIN_LEN) return { error: 'too_short' };
  if (s.length > AL_ID_WISH_MAX_LEN) return { error: 'too_long' };
  return { core: s };
}

// ── Gutschein: Code und mitgeführte AL-ID (Aufgabe 1042a) ───────────────────
//
// Ein Gutschein ist der einzige Weg, auf dem eine AL-ID aus dem Vorrat unter fünf
// Zeichen (1000) oder aus der reservierten Liste zu einem Menschen kommt. Er
// sticht die Fünf-Zeichen-Grenze, die reservierte Liste, die FSK-18-Grenze und
// die 24-h-Sperrfrist — die Schimpfwort-Liste sticht er NIE.

// Das Alphabet, aus dem ein Code besteht: Crockford-Base32, also ohne I, L, O und
// U. Dasselbe wie beim AL-ID-Zähler, und aus demselben Grund — ein Code steht auf
// Papier und wird abgetippt oder vorgelesen.
export const VOUCHER_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// Zeichen je Code, ohne die Trennstriche der Druckform. Zwölf aus 32 sind 60 Bit:
// Durchprobieren ist damit kein Weg, auch nicht mit Millionen Versuchen. Kürzer
// wäre bequemer und falsch — wer einen Code errät, erbeutet eine AL-ID aus dem
// Vorrat, und dagegen hilft keine nachträgliche Sperre.
export const VOUCHER_CODE_LEN = 12;

// Obergrenze für das, was der Server überhaupt als Code-Eingabe annimmt. Nur eine
// Unfug-Schranke (kein Format-Zwang): welche Länge ein Code hat, entscheidet der
// Nachschlag in der Gutschein-Tabelle, damit ein später anders gedruckter Code
// nicht an dieser Prüfung stirbt.
export const VOUCHER_CODE_MAX_LEN = 64;

/**
 * Bringt einen getippten Gutschein-Code auf die Form, in der er gespeichert und
 * verglichen wird — oder `null`, wenn daraus kein Code werden kann.
 *
 * Zwei Schritte: erst fällt alles weg, was kein Buchstabe und keine Ziffer ist
 * (die Trennstriche der Druckform `XXXX-XXXX-XXXX`, Leerzeichen, ein
 * mitkopierter Zeilenumbruch), dann greift dieselbe vereinheitlichte Form wie bei
 * einer AL-ID: Großbuchstaben, `O` wie `0`, `I`/`L` wie `1`. Das ist keine
 * Bequemlichkeit, sondern die Crockford-Lese-Regel — der Code wird aus einem
 * Alphabet OHNE `O`, `I`, `L` gezogen, ein getipptes `O` kann also nur ein
 * verlesenes `0` sein. Zwei verschiedene Codes können dabei nie zusammenfallen.
 */
export function canonVoucherCode(raw) {
  const bare = String(raw ?? '').replace(/[^0-9A-Za-z]/g, '');
  if (!bare || bare.length > VOUCHER_CODE_MAX_LEN) return null;
  return canonAlId(bare);
}

/**
 * Prüft die AL-ID, die ein Gutschein tragen soll, und liefert sie in der Form, in
 * der sie gespeichert wird: `{ alId }` — oder `{ error }` mit `'invalid'`,
 * `'too_long'` oder `'blocked'`.
 *
 * Anders als beim Wunsch (normalizeWishAlId) bleibt die Groß-/Kleinschreibung des
 * Kerns STEHEN: der Gutschein trägt die Schreibweise mit, in der die ID angezeigt
 * werden soll (`AL-Arego`, nicht `AL-AREGO`). Für „belegt?" und für die
 * Sperrlisten gilt weiter die vereinheitlichte Form — die kümmert die
 * Schreibweise nicht.
 *
 * Was hier bewusst NICHT geprüft wird, weil der Gutschein genau dafür da ist:
 * keine Mindestlänge (der Vorrat unter fünf Zeichen ist sein Zweck) und keine
 * reservierte Liste (`AREGO` kommt so zu Aras). Die Schimpfwort-Liste dagegen
 * gilt auch hier — nie, an niemanden, auch nicht per Gutschein.
 */
export function normalizeVoucherAlId(raw) {
  let s = String(raw ?? '').trim();
  if (/^AL-/i.test(s)) s = s.slice(3);
  if (!s) return { error: 'invalid' };
  if (!/^[A-Za-z0-9]+$/.test(s)) return { error: 'invalid' };
  if (s.length > AL_ID_WISH_MAX_LEN) return { error: 'too_long' };
  const alId = 'AL-' + s;
  if (alIdWordBlock(alId) === 'blocked') return { error: 'blocked' };
  return { alId };
}
