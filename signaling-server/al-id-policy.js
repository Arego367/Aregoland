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
// Grenze der Liste: Schimpfwörter und Beleidigungen. Keine Zahlen-Codes, keine
// Anspielungen, keine Themen-Wörter — das wäre endlos und träfe zu viel
// Harmloses. Dafür ist der Melde-Weg da (2.1.13).
//
// ── Jeder Eintrag trägt SPRACHE und BEDEUTUNG (1094b) ───────────────────────
//
// Nicht Zierde, sondern Pflichtangabe: Landet eine schon vergebene AL-ID auf
// dieser Liste, wird sie getauscht (Zwangstausch, 2.1.19) — und der Mensch
// bekommt dazu die Nachricht „dein Wort X ist in Sprache Y ein Schimpfwort und
// heißt dort Z". Ohne die beiden Felder wäre diese Nachricht nicht schreibbar,
// und der Träger stünde vor einer stillen Umstellung, für die er nichts kann.
// `prepare` erzwingt sie darum beim Laden, genau wie Länge und Zeichenvorrat.
//
//   w    — das Muster, lesbar geschrieben (FOTZE, nicht F0TZE; gefaltet wird
//          beim Laden).
//   lang — Sprachkürzel nach ISO 639-1. Die App macht daraus den Sprachnamen in
//          der Sprache des Nutzers (Intl.DisplayNames) — darum ein Kürzel und
//          kein ausgeschriebener Name. Das Kürzel muss KEINE unserer 27
//          UI-Sprachen sein (Türkisch, Russisch und Arabisch sind keine).
//   mean — was das Wort dort heißt, in einem knappen deutschen Halbsatz. Sachlich
//          und ohne Wertung über den Träger (S11): die Sperre gilt dem Wort.
export const AL_ID_BLOCKED_ENTRIES = [
  // Deutsch
  { w: 'ARSCH',    lang: 'de', mean: 'Hintern (derb)' },
  { w: 'FICK',     lang: 'de', mean: 'derbes Wort für Geschlechtsverkehr' },
  { w: 'FOTZE',    lang: 'de', mean: 'derbes Schimpfwort für das weibliche Geschlechtsteil' },
  { w: 'HURE',     lang: 'de', mean: 'Beschimpfung: Prostituierte' },
  { w: 'NUTTE',    lang: 'de', mean: 'Beschimpfung: Prostituierte' },
  { w: 'WICHSER',  lang: 'de', mean: 'derbe Beschimpfung' },
  { w: 'SCHEISS',  lang: 'de', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: 'SCHWANZ',  lang: 'de', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'MUSCHI',   lang: 'de', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: 'TITTE',    lang: 'de', mean: 'derbes Wort für die weibliche Brust' },
  { w: 'PISS',     lang: 'de', mean: 'Urin (derb)' },
  { w: 'NAZI',     lang: 'de', mean: 'Nationalsozialist, als Beschimpfung gebraucht' },
  { w: 'HITLER',   lang: 'de', mean: 'Name des nationalsozialistischen Diktators' },
  // Englisch
  { w: 'FUCK',     lang: 'en', mean: 'derbes Wort für Geschlechtsverkehr' },
  { w: 'SHIT',     lang: 'en', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: 'BITCH',    lang: 'en', mean: 'Hündin, als Beschimpfung für Frauen' },
  { w: 'CUNT',     lang: 'en', mean: 'sehr derbes Schimpfwort für das weibliche Geschlechtsteil' },
  { w: 'WHORE',    lang: 'en', mean: 'Beschimpfung: Prostituierte' },
  { w: 'SLUT',     lang: 'en', mean: 'abwertend für eine sexuell freizügige Frau' },
  { w: 'DICK',     lang: 'en', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'COCK',     lang: 'en', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'ASSHOLE',  lang: 'en', mean: 'Beschimpfung: Arschloch' },
  { w: 'PUSSY',    lang: 'en', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: 'TWAT',     lang: 'en', mean: 'derbes Schimpfwort' },
  { w: 'WANKER',   lang: 'en', mean: 'Beschimpfung: Wichser' },
  { w: 'BASTARD',  lang: 'en', mean: 'Beschimpfung: uneheliches Kind' },
  { w: 'RETARD',   lang: 'en', mean: 'Beschimpfung über eine geistige Behinderung' },
  { w: 'RAPIST',   lang: 'en', mean: 'Vergewaltiger' },
  { w: 'NIGGA',    lang: 'en', mean: 'rassistisches Schimpfwort' },
  { w: 'NIGGER',   lang: 'en', mean: 'rassistisches Schimpfwort' },
  { w: 'FAGGOT',   lang: 'en', mean: 'homofeindliches Schimpfwort' },
  // Türkisch
  { w: 'SIKTIR',   lang: 'tr', mean: 'Verwünschung, etwa „verpiss dich"' },
  { w: 'OROSPU',   lang: 'tr', mean: 'Beschimpfung: Hure' },
  { w: 'YARRAK',   lang: 'tr', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'AMCIK',    lang: 'tr', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  // Russisch (umgeschrieben)
  { w: 'SUKA',     lang: 'ru', mean: 'Hündin, als Beschimpfung' },
  { w: 'BLYAT',    lang: 'ru', mean: 'derber Fluch' },
  { w: 'PIZDA',    lang: 'ru', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  // Polnisch — 'KURW' fängt kurwa UND skurwysyn
  { w: 'KURW',     lang: 'pl', mean: 'Beschimpfung: Hure (kurwa)' },
  { w: 'CHUJ',     lang: 'pl', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'PIERDOL',  lang: 'pl', mean: 'derbe Verwünschung' },
  // Arabisch (umgeschrieben)
  { w: 'KAHBA',    lang: 'ar', mean: 'Beschimpfung: Hure' },
  { w: 'SHARMUTA', lang: 'ar', mean: 'Beschimpfung: Hure' },
  // Rumänisch
  { w: 'PULA',     lang: 'ro', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'MUIE',     lang: 'ro', mean: 'derbe Beleidigung (Oralverkehr)' },
  // Italienisch
  { w: 'CAZZO',    lang: 'it', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: 'STRONZO',  lang: 'it', mean: 'Beschimpfung: Arschloch' },
  { w: 'VAFFAN',   lang: 'it', mean: 'Anfang von „vaffanculo", einer derben Verwünschung' },
  // Spanisch
  { w: 'PUTA',     lang: 'es', mean: 'Beschimpfung: Hure' },
  { w: 'MIERDA',   lang: 'es', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: 'COJONES',  lang: 'es', mean: 'derbes Wort für Hoden' },
  { w: 'PENDEJO',  lang: 'es', mean: 'Beschimpfung: Dummkopf' },
  { w: 'CABRON',   lang: 'es', mean: 'Beschimpfung: Mistkerl' },
  // Französisch
  { w: 'MERDE',    lang: 'fr', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: 'CONNARD',  lang: 'fr', mean: 'Beschimpfung: Blödmann' },
  { w: 'ENCULE',   lang: 'fr', mean: 'derbe Beschimpfung' },
  { w: 'SALOPE',   lang: 'fr', mean: 'Beschimpfung für eine Frau' },
];

// Nur die Muster — für alles, was die Liste als reine Wortliste braucht (die
// Prüfung selbst, der Smoke). Abgeleitet und nicht zweitgeführt: eine zweite
// Liste liefe irgendwann von der ersten weg.
export const AL_ID_BLOCKED_WORDS = AL_ID_BLOCKED_ENTRIES.map((e) => e.w);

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

// Dieselbe Prüfung für die verbotene Liste, plus die beiden Pflichtangaben, ohne
// die ein Zwangstausch (2.1.19) sprachlos wäre. Fehlt eine, startet der Server
// nicht — dieselbe Härte wie bei Länge und Zeichenvorrat, und aus demselben
// Grund: ein stiller Eintrag ohne Bedeutung fiele erst dem Menschen auf, dem wir
// seine AL-ID wegnehmen.
function prepareBlockedEntries(entries) {
  const patterns = prepare(entries.map((e) => e.w), 'verboten');
  return entries.map((e, i) => {
    if (!e.lang || !/^[a-z]{2,3}$/.test(e.lang)) {
      throw new Error(`al-id-policy: „${e.w}" (verboten) hat kein Sprachkürzel (ISO 639-1, z.B. 'tr')`);
    }
    if (!e.mean || !String(e.mean).trim()) {
      throw new Error(`al-id-policy: „${e.w}" (verboten) sagt nicht, was das Wort dort heißt`);
    }
    return { p: patterns[i], w: e.w, lang: e.lang, mean: String(e.mean).trim() };
  });
}

// Beim Laden geprüft und in die vereinheitlichte Form gebracht: die Listen oben
// stehen lesbar da (FOTZE, nicht F0TZE), verglichen wird gefaltet. Ein
// fehlerhafter Eintrag lässt den Server gar nicht erst starten — das fällt im
// Gate auf (al-id-policy.smoke.mjs), nicht erst im Betrieb.
const BLOCKED_ENTRIES = prepareBlockedEntries(AL_ID_BLOCKED_ENTRIES);
const BLOCKED = BLOCKED_ENTRIES.map((e) => e.p);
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

/**
 * Wie {@link alIdWordBlock}, aber mit dem GRUND statt nur dem Urteil: welches
 * Wort getroffen hat, aus welcher Sprache, und was es dort heißt —
 * `{ word, lang, mean }` oder `null`.
 *
 * Nur Liste 1 (verboten). Ein reserviertes Wort ist kein Grund für einen
 * Zwangstausch: reservierte AL-IDs vergeben WIR (per Gutschein), wer eine trägt,
 * hat sie von uns.
 *
 * Trifft mehr als ein Muster, gewinnt das erste der Liste — es gibt keine
 * Rangfolge unter Schimpfwörtern, und die Nachricht braucht genau einen Grund.
 * Dieselbe Reihenfolge wie in `alIdWordBlock`, damit „ist gesperrt?" und „warum
 * gesperrt?" nie auseinandergehen.
 */
export function alIdBlockedEntry(alId) {
  const core = canonAlId(alIdCore(alId));
  if (!core) return null;
  for (const e of BLOCKED_ENTRIES) {
    if (core.includes(e.p)) return { word: e.w, lang: e.lang, mean: e.mean };
  }
  return null;
}

/**
 * Der Eintrag zu einem schon bekannten Wort — `{ word, lang, mean }` oder `null`.
 *
 * Der Zwangstausch merkt sich nur das getroffene WORT (2.1.19); Sprache und
 * Bedeutung holt er beim Ausliefern hier nach, statt sie mitzuspeichern. Grund:
 * je weniger von einer getauschten AL-ID liegen bleibt, desto besser — und ein
 * nachträglich verbesserter Bedeutungstext erreicht so auch eine schon
 * abgelegte Meldung.
 *
 * Verglichen wird in der vereinheitlichten Form, damit ein Wort, das seit dem
 * Tausch anders geschrieben in der Liste steht, trotzdem gefunden wird. Fällt es
 * ganz aus der Liste, kommt `null` — die Nachricht nennt dann nur das Wort.
 */
export function alIdBlockedWordInfo(word) {
  const p = canonAlId(word);
  if (!p) return null;
  for (const e of BLOCKED_ENTRIES) {
    if (e.p === p) return { word: e.w, lang: e.lang, mean: e.mean };
  }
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
