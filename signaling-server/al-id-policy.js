/**
 * Aregoland Signaling — AL-ID-Politik (Aufgabe 1001a)
 *
 * Zwei Dinge, die bei JEDER AL-ID-Vergabe greifen — beim Zähler wie beim Wunsch:
 *
 *  1. Die VEREINHEITLICHTE FORM (canonAlId). Ohne sie sind beide Listen unten
 *     wertlos: `Areg0` rutschte an `AREGO` vorbei und `Fuck` an `FUCK`.
 *  2. Zwei getrennte SPERRLISTEN — verboten (Schimpfwörter) und reserviert
 *     (unsere eigenen Namen). Jeder Eintrag ist ein MUSTER und sagt selbst, wie
 *     breit er trifft (1100e, siehe „Muster" weiter unten).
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

// ── Muster: jeder Eintrag sagt selbst, wie breit er trifft (1100e) ──────────
//
// Bis 1100 traf JEDER Eintrag als Teilstück: `TEAM` sperrte auch `TEAMWORK`,
// `HELP` auch `HELPER`. Bei zwölf reservierten Namen war das richtig — hinter
// `MEINSUPPORT` darf so wenig eine beliebige Person stecken wie hinter
// `SUPPORT`. Für die große Liste, die hier hineinwachsen soll, wäre es ein
// Flächenbrand: `MUSIK` nähme jedem `MUSIKER`, jeder `MUSIKSCHULE` und jeder
// `HAUSMUSIK` die AL-ID weg. Aras 1100b: „DAs mit Teilstück ist leider falsch.
// So können wir nicht vorgehen. Also wir machen das nur bei bestimmten Wörtern
// die wir wollen."
//
// Darum trägt jeder Eintrag seine Breite selbst, in der Schreibweise, die jeder
// von der Datei-Suche kennt (übernommen, nicht erfunden — A13):
//
//   `*`              beliebig viele Zeichen, auch keine
//   `?`              genau EIN Zeichen
//   ohne Platzhalter die AL-ID muss GENAU das sein
//
//   HILFE      nur AL-HILFE
//   *AREGO*    AREGO an jeder Stelle — auch AL-MEINAREGO, AL-AREGOLAND
//   *HILFE     alles, was auf HILFE endet — AL-KINDERHILFE trifft
//   NOTRUF*    alles, was mit NOTRUF anfängt
//   NOT*RUF    NOT…RUF, egal was dazwischen steht
//   ??HILFE    genau zwei Zeichen davor
//   BERLIN     nur AL-BERLIN — AL-BERLINER bleibt frei
//
// `?` ist GENAU ein Zeichen, nicht „bis zu einem": „bis zu zwei davor" sind zwei
// Zeilen (`?HILFE` und `??HILFE`). Ein zweites Zeichen für dasselbe wie `*` gibt
// es bewusst nicht (Aras hatte `%` erwogen) — zwei Schreibweisen für eine Sache
// stünden irgendwann beide in derselben Zeile.
//
// Ein Muster OHNE Platzhalter ist der Normalfall für alles, was wir nur
// FREIHALTEN. Genau das macht die riesige Liste erst möglich: `MUSIC` exakt
// gesperrt tut niemandem weh, `*MUSIC*` hätte jedem `MUSICIAN` die ID genommen.
// Breit (`*…*`) gehört, wofür der Schaden die Verwechslung ist — dort muss auch
// die Variante fallen.
//
// Was ein Muster NICHT entscheidet: ob eine schon vergebene AL-ID getauscht wird
// (Zwangstausch, 2.1.19) und ob ein Freibrief (1099c) greift. Das sind eigene
// Fragen an eigenen Stellen; hier steht nur, WAS ein Eintrag trifft.

// ── Tauscht ein Eintrag den BESTAND? (1100f) ────────────────────────────────
//
// Die zweite Frage neben der Breite, und eine ganz andere: „was trifft dieser
// Eintrag?" ist nicht dasselbe wie „nimmt er es jemandem weg, der es schon hat?".
//
//   * Liste 1 (verboten) tauscht IMMER. Für ein Schimpfwort gibt es kein
//     „freihalten" — es soll nirgends stehen, auch nicht bei jemandem, der es
//     schon trägt (1094b). Darum ist das dort keine Angabe, sondern eine
//     Eigenschaft der Liste; ein `swaps` an einem verbotenen Eintrag wird beim
//     Laden abgewiesen, damit niemand meint, er könne es abschalten.
//   * Liste 2 (reserviert) hat die Wahl, und ohne Angabe lautet sie NEIN:
//       - `swaps: true` — SCHUTZ. Hinter `SUPPORT` darf auch rückwirkend keine
//         beliebige Person stecken, also muss abgeben, wer es trägt.
//       - ohne Angabe — VORRAT. Wir halten nur frei, was noch niemand hat; wer
//         den Namen heute trägt, behält ihn. Das ist auch die alte Regel „im
//         Zweifel nimmt der Nachlauf niemandem sein Geschenk weg".
//
// Daran hängt die Begründungs-Pflicht: nur wer tauscht, braucht eine. Ein
// Vorrat-Eintrag nimmt niemandem etwas weg, also gibt es auch niemanden, dem
// etwas zu erklären wäre (Aras 1100d: „gar keine begründung … Gar keine.") — und
// bei ein paar tausend Vorrat-Wörtern wären es ebenso viele Pflicht-Halbsätze
// ins Leere.
//
// Und daran hängt der Nachlauf selbst: er läuft nur noch über Muster, die seit
// dem letzten Lauf NEU dazugekommen sind (2.1.19). Vorrat-Muster kommen dort
// gar nicht erst vor.

// Kürzestes zulässiges Muster MIT Platzhalter. So eines trifft mehr als sich
// selbst, und unter vier festen Zeichen trifft es zu viel Harmloses: „HUY" läge
// sonst in jedem vietnamesischen Namen (HUYEN, HUYNH). Gezählt werden die FESTEN
// Zeichen, nicht die Länge des Musters — `??HUY` wäre sonst „fünf Zeichen" und
// träfe trotzdem jedes HUY an dritter Stelle.
//
// Ein Muster OHNE Platzhalter darf kürzer sein (1100e): es trifft nur sich
// selbst, kann also nichts Harmloses mitnehmen. Vergeben wird so eine kurze
// Nummer ohnehin nur von Hand — der Zähler beginnt erst bei fünf Zeichen (1000).
const AL_ID_PATTERN_MIN_LEN = 4;

/**
 * Ein Muster in die Form bringen, in der verglichen wird — oder werfen, wenn es
 * keines sein kann. Liefert `{ pattern, word, wordCanon, exact, test }`:
 *
 *   pattern   — gefaltet, mit Platzhaltern (`*AREG0*`)
 *   word      — dasselbe OHNE Platzhalter, in der lesbaren Schreibweise
 *               (`AREGO`). Das ist, was ein Mensch beim Zwangstausch zu lesen
 *               bekommt.
 *   wordCanon — `word` gefaltet (`AREG0`). Damit wird verglichen, wo es um das
 *               Wort geht statt um das Muster: das Nachschlagen zu einer schon
 *               abgelegten Meldung und die Adresse eines Hauses.
 *   exact     — trägt das Muster keinen Platzhalter?
 *   test      — `(gefalteterKern) => boolean`
 *
 * Warum `test` schon hier gebaut wird und nicht bei jedem Vergleich: die Liste
 * soll auf ein paar tausend Einträge wachsen, und gefragt wird bei jeder
 * Vergabe, bei jedem Wunsch und bei jedem Tastendruck der Vorab-Auskunft.
 *
 * Die drei häufigen Formen bekommen den kurzen Weg (`===`, `includes`,
 * `startsWith`/`endsWith`); nur ein Muster mit Platzhalter MITTENDRIN wird ein
 * regulärer Ausdruck. Der ist dabei ungefährlich: nach der Prüfung oben besteht
 * das Muster nur noch aus A–Z, 0–9, `*` und `?` — es kann also gar kein Zeichen
 * mehr enthalten, das in einem regulären Ausdruck etwas anderes bedeutet.
 */
export function compileAlIdPattern(raw, listName = 'Liste') {
  const roh = String(raw ?? '').trim();
  const pattern = canonAlId(roh);
  if (!/^[A-Z0-9*?]+$/.test(pattern)) {
    throw new Error(`al-id-policy: „${roh}" (${listName}) enthält Zeichen, die weder in eine AL-ID noch in ein Muster gehören`);
  }
  const word = roh.replace(/[*?]/g, '');
  const feste = pattern.replace(/[*?]/g, '');
  const exact = feste.length === pattern.length;
  if (!feste.length) {
    throw new Error(`al-id-policy: „${roh}" (${listName}) besteht nur aus Platzhaltern und träfe jede AL-ID`);
  }
  if (!exact && feste.length < AL_ID_PATTERN_MIN_LEN) {
    throw new Error(`al-id-policy: „${roh}" (${listName}) hat weniger als ${AL_ID_PATTERN_MIN_LEN} feste Zeichen und würde zu viel sperren`);
  }
  let test;
  if (exact) {
    test = (core) => core === pattern;
  } else if (/^\*[A-Z0-9]+\*$/.test(pattern)) {
    const teil = pattern.slice(1, -1);
    test = (core) => core.includes(teil);
  } else if (/^[A-Z0-9]+\*$/.test(pattern)) {
    const anfang = pattern.slice(0, -1);
    test = (core) => core.startsWith(anfang);
  } else if (/^\*[A-Z0-9]+$/.test(pattern)) {
    const ende = pattern.slice(1);
    test = (core) => core.endsWith(ende);
  } else {
    const re = new RegExp('^' + pattern.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    test = (core) => re.test(core);
  }
  return { pattern, word, wordCanon: feste, exact, test };
}

// ── Liste 1: verboten ───────────────────────────────────────────────────────
//
// Schimpfwörter und Beleidigungen. Wird NIE vergeben — an niemanden, auch nicht
// von Hand, auch nicht gegen Geld (Aras: „Schimpfwörter haben auf unsere App
// nichts zu suchen").
//
// Seit 1094c deckt sie ALLE 27 UI-Sprachen ab, dazu Türkisch und Russisch als
// die größten weiteren Sprachen unserer Nutzerbasis — jeweils lateinisch
// umgeschrieben, denn eine AL-ID kennt nur A–Z und 0–9. Sie ist damit nicht
// „vollständig" (das ist eine Wortliste nie), aber sie hat keine blinde Sprache
// mehr. Was durchrutscht, fängt weiter der Melde-Weg (2.1.13).
//
// Gesammelt in EINEM Zug und dann liegen gelassen (Aras: „einfach jetzt stumpf
// dumm eintragen und liegen lassen") — es gibt keinen Pflege-, Prüf- oder
// Freigabe-Ablauf für neue Einträge. Wer einen hinzufügt, muss nur durch den
// Smoke kommen; der prüft härter als ein Mensch es täte (`al-id-policy.smoke.mjs`
// Punkte 8, 10 und 11: Länge/Zeichen, keine echte Zähler-Nummer, kein normales
// Wort einer unserer Sprachen).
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
// `prepareBlockedEntries` erzwingt sie darum beim Laden, genau wie Länge und
// Zeichenvorrat.
//
//   w    — das Muster, lesbar geschrieben (FOTZE, nicht F0TZE; gefaltet wird
//          beim Laden). Ein Schimpfwort ist auch als Wortteil eines, darum steht
//          hier durchweg die breite Form `*WORT*` (siehe „Muster" oben). Was der
//          Mensch beim Zwangstausch zu lesen bekommt, ist das Wort OHNE
//          Platzhalter — die sind Schreibweise der Liste, nicht Teil des Wortes.
//   lang — Sprachkürzel nach ISO 639-1. Die App macht daraus den Sprachnamen in
//          der Sprache des Nutzers (Intl.DisplayNames) — darum ein Kürzel und
//          kein ausgeschriebener Name. Das Kürzel muss KEINE unserer 27
//          UI-Sprachen sein: Türkisch (`tr`) ist keine und steht trotzdem drin.
//   mean — was das Wort dort heißt, in einem knappen deutschen Halbsatz. Sachlich
//          und ohne Wertung über den Träger (S11): die Sperre gilt dem Wort.
export const AL_ID_BLOCKED_ENTRIES = [
  // Deutsch
  { w: '*ARSCH*',    lang: 'de', mean: 'Hintern (derb)' },
  { w: '*FICK*',     lang: 'de', mean: 'derbes Wort für Geschlechtsverkehr' },
  { w: '*FOTZE*',    lang: 'de', mean: 'derbes Schimpfwort für das weibliche Geschlechtsteil' },
  { w: '*HURE*',     lang: 'de', mean: 'Beschimpfung: Prostituierte' },
  { w: '*NUTTE*',    lang: 'de', mean: 'Beschimpfung: Prostituierte' },
  { w: '*WICHSER*',  lang: 'de', mean: 'derbe Beschimpfung' },
  { w: '*SCHEISS*',  lang: 'de', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: '*SCHWANZ*',  lang: 'de', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*MUSCHI*',   lang: 'de', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*TITTE*',    lang: 'de', mean: 'derbes Wort für die weibliche Brust' },
  { w: '*PISS*',     lang: 'de', mean: 'Urin (derb)' },
  { w: '*NAZI*',     lang: 'de', mean: 'Nationalsozialist, als Beschimpfung gebraucht' },
  { w: '*HITLER*',   lang: 'de', mean: 'Name des nationalsozialistischen Diktators' },
  // Englisch
  { w: '*FUCK*',     lang: 'en', mean: 'derbes Wort für Geschlechtsverkehr' },
  { w: '*SHIT*',     lang: 'en', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: '*BITCH*',    lang: 'en', mean: 'Hündin, als Beschimpfung für Frauen' },
  { w: '*CUNT*',     lang: 'en', mean: 'sehr derbes Schimpfwort für das weibliche Geschlechtsteil' },
  { w: '*WHORE*',    lang: 'en', mean: 'Beschimpfung: Prostituierte' },
  { w: '*SLUT*',     lang: 'en', mean: 'abwertend für eine sexuell freizügige Frau' },
  { w: '*DICK*',     lang: 'en', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*COCK*',     lang: 'en', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*ASSHOLE*',  lang: 'en', mean: 'Beschimpfung: Arschloch' },
  { w: '*PUSSY*',    lang: 'en', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*TWAT*',     lang: 'en', mean: 'derbes Schimpfwort' },
  { w: '*WANKER*',   lang: 'en', mean: 'Beschimpfung: Wichser' },
  { w: '*BASTARD*',  lang: 'en', mean: 'Beschimpfung: uneheliches Kind' },
  { w: '*RETARD*',   lang: 'en', mean: 'Beschimpfung über eine geistige Behinderung' },
  { w: '*RAPIST*',   lang: 'en', mean: 'Vergewaltiger' },
  { w: '*NIGGA*',    lang: 'en', mean: 'rassistisches Schimpfwort' },
  { w: '*NIGGER*',   lang: 'en', mean: 'rassistisches Schimpfwort' },
  { w: '*FAGGOT*',   lang: 'en', mean: 'homofeindliches Schimpfwort' },
  // Türkisch
  { w: '*SIKTIR*',   lang: 'tr', mean: 'Verwünschung, etwa „verpiss dich"' },
  { w: '*OROSPU*',   lang: 'tr', mean: 'Beschimpfung: Hure' },
  { w: '*YARRAK*',   lang: 'tr', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*AMCIK*',    lang: 'tr', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  // Russisch (umgeschrieben)
  { w: '*SUKA*',     lang: 'ru', mean: 'Hündin, als Beschimpfung' },
  { w: '*BLYAT*',    lang: 'ru', mean: 'derber Fluch' },
  { w: '*PIZDA*',    lang: 'ru', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  // Polnisch — 'KURW' fängt kurwa UND skurwysyn
  { w: '*KURW*',     lang: 'pl', mean: 'Beschimpfung: Hure (kurwa)' },
  { w: '*CHUJ*',     lang: 'pl', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*PIERDOL*',  lang: 'pl', mean: 'derbe Verwünschung' },
  // Arabisch (umgeschrieben)
  { w: '*KAHBA*',    lang: 'ar', mean: 'Beschimpfung: Hure' },
  { w: '*SHARMUTA*', lang: 'ar', mean: 'Beschimpfung: Hure' },
  // Rumänisch
  { w: '*PULA*',     lang: 'ro', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*MUIE*',     lang: 'ro', mean: 'derbe Beleidigung (Oralverkehr)' },
  // Italienisch
  { w: '*CAZZO*',    lang: 'it', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*STRONZO*',  lang: 'it', mean: 'Beschimpfung: Arschloch' },
  { w: '*VAFFAN*',   lang: 'it', mean: 'Anfang von „vaffanculo", einer derben Verwünschung' },
  // Spanisch
  { w: '*PUTA*',     lang: 'es', mean: 'Beschimpfung: Hure' },
  { w: '*MIERDA*',   lang: 'es', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: '*COJONES*',  lang: 'es', mean: 'derbes Wort für Hoden' },
  { w: '*PENDEJO*',  lang: 'es', mean: 'Beschimpfung: Dummkopf' },
  { w: '*CABRON*',   lang: 'es', mean: 'Beschimpfung: Mistkerl' },
  // Französisch
  { w: '*MERDE*',    lang: 'fr', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: '*CONNARD*',  lang: 'fr', mean: 'Beschimpfung: Blödmann' },
  { w: '*ENCULE*',   lang: 'fr', mean: 'derbe Beschimpfung' },
  { w: '*SALOPE*',   lang: 'fr', mean: 'Beschimpfung für eine Frau' },
  // ── 1094c: die übrigen 18 UI-Sprachen (Tester-Lieferung aus 1094a) ────────
  // Bulgarisch
  { w: '*KURVA*',    lang: 'bg', mean: 'Beschimpfung: Hure (auch cs, sk, hr, sl, hu, uk)' },
  { w: '*PICHKA*',   lang: 'bg', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*KOPELE*',   lang: 'bg', mean: 'Beschimpfung: Bastard' },
  // Tschechisch
  { w: '*KOKOT*',    lang: 'cs', mean: 'derbes Wort für das männliche Geschlechtsteil (auch sk)' },
  { w: '*PRDEL*',    lang: 'cs', mean: 'Hintern (derb)' },
  { w: '*ZMRD*',     lang: 'cs', mean: 'derbe Beschimpfung: Arschloch' },
  { w: '*HOVNO*',    lang: 'cs', mean: 'Kot (derb), als Fluch gebraucht' },
  // Dänisch
  { w: '*PIKHOVED*', lang: 'da', mean: 'Beschimpfung, wörtlich „Schwanzkopf"' },
  { w: '*SKIDERIK*', lang: 'da', mean: 'Beschimpfung: Mistkerl' },
  // Griechisch
  { w: '*MALAKA*',   lang: 'el', mean: 'Beschimpfung: Wichser' },
  { w: '*POUTANA*',  lang: 'el', mean: 'Beschimpfung: Hure' },
  { w: '*MOUNI*',    lang: 'el', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*GAMOTO*',   lang: 'el', mean: 'derber Fluch, etwa „verdammt"' },
  // Estnisch
  { w: '*PERSSE*',   lang: 'et', mean: 'derber Fluch, wörtlich „in den Hintern"' },
  { w: '*MUNNI*',    lang: 'et', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  // Finnisch
  { w: '*VITTU*',    lang: 'fi', mean: 'derbes Wort für das weibliche Geschlechtsteil, als Fluch gebraucht' },
  { w: '*PERKELE*',  lang: 'fi', mean: 'Teufel, derbster Fluch' },
  { w: '*PASKA*',    lang: 'fi', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: '*MULKKU*',   lang: 'fi', mean: 'Beschimpfung: Arschloch' },
  { w: '*KYRPA*',    lang: 'fi', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*HUORA*',    lang: 'fi', mean: 'Beschimpfung: Hure' },
  // Kroatisch
  { w: '*JEBEM*',    lang: 'hr', mean: 'derbe Verwünschung, wörtlich „ich ficke"' },
  { w: '*PICKA*',    lang: 'hr', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*KURAC*',    lang: 'hr', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  // Ungarisch
  { w: '*BASZ*',     lang: 'hu', mean: 'derbes Wort für Geschlechtsverkehr' },
  { w: '*PICSA*',    lang: 'hu', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*FASZ*',     lang: 'hu', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*SEGGFEJ*',  lang: 'hu', mean: 'Beschimpfung: Arschloch' },
  // Litauisch
  { w: '*SUDAS*',    lang: 'lt', mean: 'Kot (derb), als Fluch gebraucht' },
  { w: '*BLIAT*',    lang: 'lt', mean: 'derber Fluch (aus dem Russischen entlehnt)' },
  // Lettisch
  { w: '*PIMPIS*',   lang: 'lv', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*MAUKA*',    lang: 'lv', mean: 'Beschimpfung: Hure' },
  { w: '*DIRSA*',    lang: 'lv', mean: 'Hintern (derb)' },
  // Maltesisch
  { w: '*QAHBA*',    lang: 'mt', mean: 'Beschimpfung: Hure' },
  { w: '*ZOBB*',     lang: 'mt', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  // Niederländisch
  { w: '*KANKER*',   lang: 'nl', mean: 'Krebs, als derbe Beschimpfung gebraucht' },
  { w: '*KLOOTZAK*', lang: 'nl', mean: 'Beschimpfung: Arschloch' },
  { w: '*KUTWIJF*',  lang: 'nl', mean: 'derbe Beschimpfung für eine Frau' },
  { w: '*GODVER*',   lang: 'nl', mean: 'Anfang von „godverdomme", einem derben Fluch' },
  // Norwegisch
  { w: '*FAEN*',     lang: 'no', mean: 'Teufel, häufigster derber Fluch' },
  { w: '*DRITSEKK*', lang: 'no', mean: 'Beschimpfung: Arschloch' },
  { w: '*JAEVLA*',   lang: 'no', mean: 'derbe Verstärkung, etwa „verdammt" (auch sv)' },
  // Portugiesisch
  { w: '*CARALHO*',  lang: 'pt', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  { w: '*BUCETA*',   lang: 'pt', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*PORRA*',    lang: 'pt', mean: 'Sperma (derb), als Fluch gebraucht' },
  { w: '*FODA*',     lang: 'pt', mean: 'derbes Wort für Geschlechtsverkehr' },
  // Slowakisch
  { w: '*JEBAT*',    lang: 'sk', mean: 'derbes Wort für Geschlechtsverkehr (auch cs)' },
  { w: '*MRDAT*',    lang: 'sk', mean: 'derbes Wort für Geschlechtsverkehr' },
  // Slowenisch
  { w: '*KURBA*',    lang: 'sl', mean: 'Beschimpfung: Hure' },
  // Schwedisch
  { w: '*FITTA*',    lang: 'sv', mean: 'derbes Wort für das weibliche Geschlechtsteil' },
  { w: '*KUKEN*',    lang: 'sv', mean: 'derbes Wort für das männliche Geschlechtsteil' },
  // Ukrainisch
  { w: '*HUYLO*',    lang: 'uk', mean: 'derbe Beschimpfung für eine Person' },
  { w: '*YOBANY*',   lang: 'uk', mean: 'derbe Verstärkung, etwa „verfluchter"' },
  { w: '*PIDOR*',    lang: 'uk', mean: 'homofeindliches Schimpfwort (auch ru)' },
];

// Nur die Muster — für alles, was die Liste als reine Musterliste braucht (der
// Smoke). Abgeleitet und nicht zweitgeführt: eine zweite Liste liefe irgendwann
// von der ersten weg. Heißt seit 1100e „PATTERNS" und nicht mehr „WORDS": darin
// stehen Muster mit Platzhaltern (`*FUCK*`), nicht die Wörter selbst.
export const AL_ID_BLOCKED_PATTERNS = AL_ID_BLOCKED_ENTRIES.map((e) => e.w);

// ── Liste 2: reserviert ─────────────────────────────────────────────────────
//
// Nicht frei wählbar, aber von uns vergebbar — unsere eigenen Namen und alles,
// womit sich jemand als Aregoland oder als Notdienst ausgeben könnte. Der
// Unterschied zu Liste 1: diese Wörter sind nicht schlimm, sie gehören nur uns.
// Auch diese Liste greift in den BESTAND (1094d): Kommt ein Name neu dazu — der
// Anlassfall ist ein Künstler, der seinen Namensschutz nachweist —, muss ihn
// abgeben, wer ihn gerade trägt; sonst brächte die Reservierung nichts. Darum
// trägt jeder Eintrag ein `note`: WARUM dieser Name geschützt ist. Genau das
// liest der Mensch, dem wir seine AL-ID tauschen (2.1.19), und es ist die einzige
// Angabe, die ihm den Tausch erklärt. Ein Satz, keine Bewertung des Trägers — er
// hat die Nummer aus dem Zähler bekommen und kann nichts dafür.
//
// Bekommt der Künstler den Namen dadurch? Nein. Aus Liste 2 vergeben wir von
// Hand, und der einzige Weg dorthin ist ein Gutschein (2.1.17).
//
// `r3: true` markiert die Einträge, die für die NOTFALL-HILFE stehen. Sie sind
// die einzigen, die auch ein Freibrief (1099c) nicht aufhebt — R3 („Die
// Notfall-Hilfe ist unantastbar") ist nicht unsere Regel, wir können sie also
// auch nicht im Einzelfall beugen. Ein eingetragener Firmenname, der genau eines
// dieser Muster enthält, bekommt eine andere AL-ID; sein Name bleibt seiner, nur
// diese eine Adresse in unserer App nicht.
//
// `impersonates: true` ist eine ZWEITE, unabhängige Marke (1099h) und gilt nur
// für die Wunsch-Adresse eines Hauses (`slugWordBlock`). Die Frage dort ist eine
// andere als bei einer AL-ID: liest sich die Adresse durch dieses Wort als WIR
// oder als NOTFALL-STELLE — oder trägt sie das Wort nur als Teil eines fremden
// Namens mit?
//
//   * `impersonates: true` → sperrt überall im Slug. `aregoland-nord` liest sich
//     immer als wir, `polizei-musterstadt` gibt sich als Behörde aus.
//   * ohne die Marke → sperrt nur, wenn der Slug aus nichts anderem besteht.
//     `team` und `support-team` stehen für uns; `sv-musterstadt-team` gehört dem
//     Verein, und `nachbarschaftshilfe` ist genau das Haus, für das es Aregoland
//     gibt.
//
// Warum die beiden Marken NICHT dieselbe sind: `HILFE` und `HELP` sind `r3`
// (unantastbar), aber kein Ausweis — ein deutscher Vereinsname trägt „hilfe"
// ganz gewöhnlich. `AREGO` ist umgekehrt kein R3-Name, aber unser eigener.
//
// Alle zwölf Bestandseinträge tragen seit 1100e ausdrücklich die BREITE Form
// `*…*`. Sie sind der Fall, für den sie gedacht ist: hinter `MEINSUPPORT` darf
// so wenig eine beliebige Person stecken wie hinter `SUPPORT`, und ein Kind, das
// `AL-KINDERPOLIZEI` liest, liest „Polizei". Was hier nur FREIGEHALTEN wird,
// kommt dagegen ohne Platzhalter hinein.
export const AL_ID_RESERVED_ENTRIES = [
  { w: '*AREGO*',     swaps: true, impersonates: true, note: 'Name von Aregoland (Aras’ Spitzname) — fängt auch AREGOLAND' },
  { w: '*AREGOLAND*', swaps: true, impersonates: true, note: 'unser eigener Name' },  // steht ausdrücklich da, obwohl AREGO es schon deckt
  { w: '*SUPPORT*',   swaps: true, note: 'steht für uns selbst — dahinter darf keine beliebige Person stecken' },
  { w: '*TEAM*',      swaps: true, note: 'steht für uns selbst — dahinter darf keine beliebige Person stecken' },
  { w: '*ADMIN*',     swaps: true, note: 'steht für uns selbst — dahinter darf keine beliebige Person stecken' },
  { w: '*SYSTEM*',    swaps: true, note: 'steht für uns selbst — dahinter darf keine beliebige Person stecken' },
  { w: '*OFFIZIELL*', swaps: true, note: 'steht für uns selbst — dahinter darf keine beliebige Person stecken' },
  // Ein Kind muss sich darauf verlassen können, dass hinter diesen Namen keine
  // beliebige Person steckt (R3).
  { w: '*HILFE*',     swaps: true, r3: true, note: 'steht für die Notfall-Hilfe — darauf muss sich ein Kind verlassen können' },
  { w: '*HELP*',      swaps: true, r3: true, note: 'steht für die Notfall-Hilfe — darauf muss sich ein Kind verlassen können' },
  { w: '*NOTRUF*',    swaps: true, r3: true, impersonates: true, note: 'steht für die Notfall-Hilfe — darauf muss sich ein Kind verlassen können' },
  { w: '*NOTFALL*',   swaps: true, r3: true, impersonates: true, note: 'steht für die Notfall-Hilfe — darauf muss sich ein Kind verlassen können' },
  { w: '*POLIZEI*',   swaps: true, r3: true, impersonates: true, note: 'steht für die Notfall-Hilfe — darauf muss sich ein Kind verlassen können' },
];

// Nur die Muster — wie bei Liste 1 abgeleitet, nicht zweitgeführt.
export const AL_ID_RESERVED_PATTERNS = AL_ID_RESERVED_ENTRIES.map((e) => e.w);

// Dieselbe Prüfung für die verbotene Liste, plus die beiden Pflichtangaben, ohne
// die ein Zwangstausch (2.1.19) sprachlos wäre. Fehlt eine, startet der Server
// nicht — dieselbe Härte wie bei Länge und Zeichenvorrat, und aus demselben
// Grund: ein stiller Eintrag ohne Bedeutung fiele erst dem Menschen auf, dem wir
// seine AL-ID wegnehmen.
function prepareBlockedEntries(entries) {
  return entries.map((e) => {
    const m = compileAlIdPattern(e.w, 'verboten');
    if (!e.lang || !/^[a-z]{2,3}$/.test(e.lang)) {
      throw new Error(`al-id-policy: „${e.w}" (verboten) hat kein Sprachkürzel (ISO 639-1, z.B. 'tr')`);
    }
    if (!e.mean || !String(e.mean).trim()) {
      throw new Error(`al-id-policy: „${e.w}" (verboten) sagt nicht, was das Wort dort heißt`);
    }
    // 1100f: Hier gibt es nichts zu wählen — ein Schimpfwort tauscht immer. Wer
    // `swaps` daranschreibt, meint etwas, das es nicht gibt; das soll er merken,
    // statt sich auf eine Angabe zu verlassen, die nichts tut.
    if ('swaps' in e) {
      throw new Error(`al-id-policy: „${e.w}" (verboten) trägt „swaps" — die Liste tauscht immer, die Angabe gibt es nur bei „reserviert"`);
    }
    return { ...m, swaps: true, lang: e.lang, mean: String(e.mean).trim() };
  });
}

// Dasselbe für die reservierte Liste: die Länge, der Zeichenvorrat — und die
// Begründung, aber nur bei einem Eintrag, der den Bestand tauscht (1100f).
//
// Warum die Pflicht daran hängt und nicht am Eintrag als solchem: sie existiert
// für den EINEN Menschen, dem wir seine AL-ID wegnehmen (2.1.19). Ein
// Vorrat-Eintrag nimmt niemandem etwas weg — dort gibt es niemanden, dem etwas
// zu erklären wäre. Umgekehrt startet der Server weiterhin nicht, wenn ein
// tauschender Eintrag ohne Begründung dasteht: das ist genau der Fall, in dem
// jemand mit „deine AL-ID ist weg, frag nicht warum" zurückbliebe.
function prepareReservedEntries(entries) {
  return entries.map((e) => {
    const m = compileAlIdPattern(e.w, 'reserviert');
    const swaps = e.swaps === true;
    if (swaps && !String(e.note ?? '').trim()) {
      throw new Error(`al-id-policy: „${e.w}" (reserviert) tauscht den Bestand, sagt aber nicht warum — genau diesen Satz liest der Mensch, dem wir seine AL-ID nehmen`);
    }
    // 1100l: `r3` und `impersonates` sagen beide „hinter diesem Namen darf keine
    // beliebige Person stecken" — das ist SCHUTZ und ohne `swaps` ein
    // Widerspruch: wir ließen den Namen dann bei dem stehen, der ihn gerade
    // trägt. Schlimmer noch, die Marke täte still nichts, denn ein Eintrag ohne
    // `swaps` fällt bei der Haus-Adresse in den Vorrat-Topf und kommt an Topf 1
    // gar nicht vorbei. Beides wird darum beim Laden abgewiesen.
    if (!swaps && (e.r3 === true || e.impersonates === true)) {
      throw new Error(`al-id-policy: „${e.w}" (reserviert) trägt „${e.r3 === true ? 'r3' : 'impersonates'}", tauscht aber den Bestand nicht — ein geschützter Name ohne „swaps" wäre ein Schutz, der niemanden schützt`);
    }
    return {
      ...m, swaps, note: String(e.note ?? '').trim(),
      r3: e.r3 === true, impersonates: e.impersonates === true,
    };
  });
}

/**
 * Zwei Einträge mit DEMSELBEN Wort — dagegen, und zwar beim Laden.
 *
 * Vor 1100e war das nur eine Schlamperei (zweimal `FUCK`). Seit jeder Eintrag
 * seine Breite trägt, sieht es sinnvoll aus, ein Wort zweimal zu schreiben —
 * `HILFE` exakt und `*HILFE*` breit. Ist es aber nicht, denn drei Stellen
 * schlüsseln auf das WORT und nicht auf das Muster:
 *
 *   * `alIdBlockedWordInfo` / `alIdReservedWordInfo` liefern den ERSTEN Eintrag
 *     mit diesem Wort. Der Zwangstausch legt nur das Wort ab (2.1.19) und holt
 *     die Begründung später hier nach — bei zwei Einträgen bekäme der Mensch
 *     womöglich die Begründung des anderen zu lesen. Getauscht wurde dann aus
 *     dem einen Grund und erklärt aus dem anderen.
 *   * `RESERVED_IMPERSONATING` und `RESERVED_ALONE` (Haus-Adresse) füllen sich
 *     aus demselben Wort; stünde es in beiden Töpfen, gewönne still der erste.
 *
 * Zu verlieren ist nichts: zwei Breiten desselben Wortes lassen sich immer zu
 * einer zusammenziehen (`NOT*RUF` trifft `NOTRUF` mit, `*X*` trifft `X` mit).
 * Wer beides braucht, braucht in Wahrheit das breitere.
 */
function assertKeineDoppeltenWoerter(entries, listName) {
  const gesehen = new Map();
  for (const e of entries) {
    const schon = gesehen.get(e.wordCanon);
    if (schon) {
      throw new Error(
        `al-id-policy: „${e.w ?? e.word}" und „${schon}" (${listName}) sind dasselbe Wort in zwei Breiten — `
        + 'zieh sie zu einem Eintrag zusammen, sonst hängt es an der Reihenfolge, welche Begründung ein Mensch zu lesen bekommt');
    }
    gesehen.set(e.wordCanon, e.word);
  }
  return entries;
}

/**
 * Aus einer vorbereiteten Liste die zwei Fragen, die wirklich gestellt werden:
 *
 *   any(kern)  — „steht überhaupt etwas im Weg?" Die HEISSE Frage: sie hängt an
 *                jeder Vergabe, jedem Wunsch und jedem Tastendruck der
 *                Vorab-Auskunft. Exakte Muster brauchen dafür keinen Durchlauf,
 *                ein Nachschlagen genügt — und exakt wird der Großteil der Liste
 *                sein. Damit bleibt der Aufwand an der Zahl der BREITEN Muster
 *                hängen, nicht an der Länge der Liste (Aras 1100b: „ja, die wird
 *                riesig, aber so oft wird nicht geprüft").
 *   find(kern) — „WELCHER Eintrag?" Die kalte Frage: nur beim Zwangstausch und
 *                beim Ausliefern seiner Nachricht. Sie geht die Liste der Reihe
 *                nach durch, denn hier zählt, WELCHER Eintrag zuerst kam.
 *
 * Beide dürfen nie uneins sein über das JA/NEIN — sie benutzen darum dasselbe
 * `test` je Eintrag; `any` prüft nur in anderer Reihenfolge, und ein Treffer
 * bleibt ein Treffer, egal wer ihn findet.
 */
function makeMatcher(entries) {
  const exakt = new Set(entries.filter((e) => e.exact).map((e) => e.pattern));
  const breit = entries.filter((e) => !e.exact);
  return {
    any: (core) => exakt.has(core) || breit.some((e) => e.test(core)),
    find: (core) => entries.find((e) => e.test(core)) || null,
  };
}

// Beim Laden geprüft und in die vereinheitlichte Form gebracht: die Listen oben
// stehen lesbar da (FOTZE, nicht F0TZE), verglichen wird gefaltet. Ein
// fehlerhafter Eintrag lässt den Server gar nicht erst starten — das fällt im
// Gate auf (al-id-policy.smoke.mjs), nicht erst im Betrieb.
const BLOCKED_ENTRIES = assertKeineDoppeltenWoerter(prepareBlockedEntries(AL_ID_BLOCKED_ENTRIES), 'verboten');
const BLOCKED = makeMatcher(BLOCKED_ENTRIES);
const RESERVED_ENTRIES = assertKeineDoppeltenWoerter(prepareReservedEntries(AL_ID_RESERVED_ENTRIES), 'reserviert');
const RESERVED = makeMatcher(RESERVED_ENTRIES);
// Nur die R3-Einträge (Notfall-Hilfe) — die eine Frage, die ein Freibrief stellt.
// Kein Matcher, weil hier immer der Eintrag selbst gebraucht wird und es nur
// eine Handvoll sind.
const RESERVED_R3 = RESERVED_ENTRIES.filter((e) => e.r3);
// 1099h: die beiden Töpfe für die Wunsch-Adresse eines Hauses (`slugWordBlock`),
// einmal beim Laden gebildet statt bei jedem Tastendruck der Vorab-Auskunft.
// Begründung der Teilung steht bei AL_ID_RESERVED_ENTRIES und bei slugWordBlock.
// Gearbeitet wird dort mit dem WORT (Platzhalter weg), nicht mit dem Muster —
// warum, steht bei slugWordBlock.
//
// 1100l: Die Teilung geht jetzt über DREI Töpfe. Der dritte trägt den Vorrat und
// ist der engste von allen — Begründung bei slugWordBlock. Maßgeblich ist dafür
// `swaps` (1100f): was den Bestand tauscht, steht für UNS und bleibt in Topf 1
// bzw. 2; was wir nur freihalten, ist kein Ausweis, sondern nur ein Name.
const RESERVED_SCHUTZ = RESERVED_ENTRIES.filter((e) => e.swaps);
const RESERVED_IMPERSONATING = RESERVED_SCHUTZ.filter((e) => e.impersonates).map((e) => e.wordCanon);
const RESERVED_ALONE = new Set(RESERVED_SCHUTZ.filter((e) => !e.impersonates).map((e) => e.wordCanon));
const RESERVED_VORRAT = new Set(RESERVED_ENTRIES.filter((e) => !e.swaps).map((e) => e.wordCanon));
const BLOCKED_WORDS_CANON = BLOCKED_ENTRIES.map((e) => e.wordCanon);

/**
 * Steht dieser AL-ID eine der beiden Listen im Weg?
 *
 * Liefert `null` (frei), `'blocked'` (Liste 1, nie vergeben) oder `'reserved'`
 * (Liste 2, nur von uns vergebbar).
 *
 * Wie breit ein Eintrag trifft, sagt sein MUSTER (1100e): `*AREGO*` sperrt auch
 * `AREGOO`, `XAREGO` und `MEINAREGO`, `BERLIN` dagegen nur `AL-BERLIN`. Dass ein
 * breites Muster auch mal ein harmloses Wort mitnimmt (`PEACOCK` enthält
 * `COCK`), ist gewollt: die App ist für Kinder, und ein abgelehnter Wunsch ist
 * ein kleiner Ärger, eine durchgerutschte Beleidigung nicht. Genau darum steht
 * breit nur, wo es sein muss.
 *
 * Verboten schlägt reserviert — ein Wort, das in beiden Listen stünde, ist
 * verboten, nicht bloß reserviert (es soll auch von Hand nicht vergeben werden).
 */
export function alIdWordBlock(alId) {
  const core = canonAlId(alIdCore(alId));
  if (!core) return null;
  if (BLOCKED.any(core)) return 'blocked';
  if (RESERVED.any(core)) return 'reserved';
  return null;
}

/**
 * Dieselben zwei Listen gegen die WUNSCH-ADRESSE eines Hauses (1099f,
 * `aregoland.eu/<slug>`). Sie ist die sichtbarste Haus-Adresse überhaupt,
 * sichtbarer als die AL-H-ID — es wäre schief, einer Zähler-Nummer ein
 * Schimpfwort auszutreiben, während `aregoland.eu/<schimpfwort>` durchgeht.
 *
 * ABER: die Muster sind für AL-IDs gemacht, und eine AL-ID ist eine kurze
 * Maschinen-Nummer. Ein Slug ist geschriebene SPRACHE (3–40 Zeichen, echte
 * Wörter), und dieselbe Teilstück-Regel richtet dort Schaden an: „nachbarschaft"
 * enthält `ARSCH`. Eine Nachbarschaft ist genau das, wofür diese App gebaut ist —
 * ihr die Adresse zu nehmen wäre kein „kleiner Ärger" mehr, sondern ein Fehler.
 *
 * Darum greift ein Muster hier nur an einer WORT-GRENZE: die Adresse wird an `-`
 * und `_` in Segmente geteilt, und ein Muster zählt, wenn ein Segment mit ihm
 * anfängt oder aufhört.
 *
 *   `fuck`, `arsch-haus`, `hurenhaus`, `heinzarsch`  → gesperrt
 *   `nachbarschaft-nord`, `nord-ickenhausen`          → frei
 *
 * Nur ganze Segmente zu vergleichen wäre zu wenig (`arschloch` käme durch), das
 * ganze Segment zu durchsuchen zu viel (siehe oben). Wer ein Schimpfwort mitten
 * in ein längeres Wort setzt, rutscht damit durch — dieselbe Grenze, die die
 * Muster-Liste ohnehin hat, und dafür ist der Melde-Weg da (2.1.13). Anders als
 * bei einer AL-ID steht hinter dieser Adresse ohnehin ein Antrag mit Impressum,
 * den ein Mensch von Hand freigibt.
 *
 * Trennzeichen werden dabei NICHT weggeworfen: ohne den Bindestrich stünde in
 * `nord-ickenhausen` das gefaltete `D1CK`.
 *
 * ── Liste 2 hat hier zwei Töpfe (1099h) ───────────────────────────────────
 *
 * Der Grund steht über der Regel, damit sie beim nächsten Anfassen nicht wieder
 * auf „wortweise" zurückgezogen wird: **Jede Wunsch-Adresse wird ohnehin von
 * Hand freigegeben**, mit dem Impressum vor Augen. Die Liste hält an der
 * Selbstbedienung nur das Offensichtliche aus der Warteschlange; entschieden
 * wird danach von einem Menschen, der mehr weiß als sie. Eine Liste in dieser
 * Rolle darf lieber einen zu wenig fangen als einen ehrlichen Namen abweisen —
 * abgewiesen heißt hier nämlich: nicht einmal beantragbar.
 *
 * Geteilt wird nach dem SCHADEN, nicht nach „generisch oder nicht":
 *
 *   * `impersonates: true` (`AREGO`, `AREGOLAND`, `NOTRUF`, `NOTFALL`,
 *     `POLIZEI`) — sperrt ÜBERALL im Slug. Wer das trägt, sieht aus wie wir oder
 *     wie eine Behörde, egal was drumherum steht. Trifft es doch einen ehrlichen
 *     Namen (Polizeisportverein), ist der Weg von Hand offen: ein Support-Umweg,
 *     kein Verlust.
 *   * alle übrigen (`SUPPORT`, `TEAM`, `ADMIN`, `SYSTEM`, `OFFIZIELL`, `HILFE`,
 *     `HELP`) — sperren nur, wenn der Slug aus NICHTS ANDEREM besteht. `team`
 *     und `support-team` stehen für uns, `sv-musterstadt-team` gehört dem
 *     Verein. Der Fall, an dem diese Grenze wirklich hängt, ist `HILFE`:
 *     `nachbarschaftshilfe` und `lebenshilfe-nord` sind genau die Häuser, für
 *     die es Aregoland gibt — ein Wort, das ein deutscher Vereinsname
 *     üblicherweise trägt, darf an der Selbstbedienung nicht scheitern.
 *
 *   * VORRAT — ein Eintrag ohne `swaps` (1100f/1100l), also ein Name, den wir
 *     nur FREIHALTEN. Er sperrt ausschließlich den Slug, der genau dieses eine
 *     Wort ist: `aregoland.eu/musik` ja, `musik-schule-berlin` nein.
 *
 * Warum der Vorrat einen EIGENEN, dritten Topf braucht und nicht einfach in den
 * zweiten fällt: Die Kombinationsregel dort („der Slug besteht aus nichts
 * anderem") ist eng und richtig, solange dort eine Handvoll Namen stehen, die
 * für UNS stehen — `support-team` liest sich als wir, egal wie zusammengesetzt.
 * Mit ein paar tausend Allerweltswörtern kippt sie: `sport-verein-muenchen`,
 * `musik-schule-berlin`, `kunst-kultur-wien` bestünden plötzlich aus lauter
 * Einträgen und wären gesperrt — und das sind genau die Häuser, für die es
 * Aregoland gibt. Ein Vorrat-Name ist eben kein Ausweis, sondern nur ein Name;
 * `musik-schule-berlin` liest sich als Musikschule, nicht als Aregoland.
 *
 * Dass ein Vorrat-Name überhaupt einen Slug sperrt, ist dabei gewollt (1100l):
 * was wir als AL-ID freihalten, halten wir auch als Adresse frei — der Slug ist
 * von beiden sogar der wertvollere. Nur eben genau er und nichts drumherum.
 *
 * Der Maßstab für ein neues Wort in Liste 2, ohne Rückfrage anwendbar: Liest
 * sich die Adresse dadurch als WIR oder als NOTFALL-STELLE → `impersonates`.
 * Trägt das Wort nur einen fremden Namen mit → ohne Marke. Halten wir den Namen
 * bloß frei (kein `swaps`) → Vorrat, und damit der engste Topf.
 *
 * Liste 1 kennt diese Teilung nicht: ein Schimpfwort ist an jeder Wort-Grenze
 * eines, und dort gibt es nichts abzuwägen.
 *
 * ── Womit hier verglichen wird: dem WORT, nicht dem Muster (1100e) ─────────
 *
 * Seit jeder Eintrag sein eigenes Muster trägt, muss hier eine Frage beantwortet
 * werden, die es vorher nicht gab: was bedeutet `??HILFE` oder `NOT*RUF` in
 * einer Adresse aus echten Wörtern? Antwort: nichts. Ein Muster beschreibt eine
 * Stelle in einer kurzen Maschinen-Nummer; ein Slug ist Sprache, und dort zählt
 * das Wort selbst. Genommen wird darum durchweg der Eintrag OHNE Platzhalter
 * (`*NOTRUF*` und `NOT*RUF` sind hier beide schlicht `NOTRUF`) — und wie breit
 * er trifft, entscheiden allein die drei Regeln oben.
 *
 * Das hat eine Folge, die man sehen muss: ein Eintrag, der als AL-ID nur EXAKT
 * sperrt, sperrt hier trotzdem an der Wort-Grenze (Liste 1). Für Liste 1 ist das
 * richtig — ein Schimpfwort bleibt eines. Für den Vorrat aus Liste 2 gilt sie
 * NICHT: der hat seinen eigenen, engsten Topf (siehe unten).
 *
 * ── Kurze Wörter treffen hier NUR als ganzes Segment ───────────────────────
 *
 * Genau an dieser Stelle hätte die Lockerung von 1100e Schaden angerichtet. Ein
 * Muster mit Platzhalter braucht vier feste Zeichen; ein EXAKTES darf seither
 * kürzer sein, „weil es nur sich selbst trifft" — für eine AL-ID stimmt das,
 * hier nicht: die drei Regeln oben arbeiten mit dem Wort als Teilstück, und
 * `ASS` hätte damit `assmann-nord` gesperrt. Das ist derselbe Schaden, gegen den
 * `AL_ID_PATTERN_MIN_LEN` überhaupt existiert (HUY in HUYEN).
 *
 * Darum gilt die Vier-Zeichen-Grenze hier für JEDES Wort — nur eben nicht als
 * Verbot, sondern als Verengung: ein kürzeres trifft ausschließlich ein ganzes
 * Segment. `aregoland.eu/ass` bleibt gesperrt, `assmann-nord` wird frei.
 */
export function slugWordBlock(slug) {
  const segments = String(slug ?? '').split(/[-_]+/).map(canonAlId).filter(Boolean);
  if (!segments.length) return null;
  const alsGanzesSegment = (p) => segments.includes(p);
  const kurz = (p) => p.length < AL_ID_PATTERN_MIN_LEN;
  // Liste 1: an der Wort-Grenze, wie oben begründet.
  const anWortgrenze = (p) => segments.some((s) => s.startsWith(p) || s.endsWith(p));
  for (const p of BLOCKED_WORDS_CANON) {
    if (kurz(p) ? alsGanzesSegment(p) : anWortgrenze(p)) return 'blocked';
  }
  // Liste 2, Topf 1: überall.
  for (const p of RESERVED_IMPERSONATING) {
    if (kurz(p) ? alsGanzesSegment(p) : segments.some((s) => s.includes(p))) return 'reserved';
  }
  // Liste 2, Topf 2: nur, wenn der Slug aus nichts anderem besteht. `every` über
  // eine nie leere Segment-Liste heißt genau das — ein einziges fremdes Wort
  // (`sv`, `musterstadt`) macht die Adresse zu der eines anderen.
  if (segments.every((s) => RESERVED_ALONE.has(s))) return 'reserved';
  // Liste 2, Topf 3 (1100l): der VORRAT. Ein Wort, das wir nur freihalten, sperrt
  // ausschließlich den Slug, der GENAU DIESES EINE WORT ist. Ein Segment, und
  // dieses Segment ist die ganze Adresse.
  if (segments.length === 1 && RESERVED_VORRAT.has(segments[0])) return 'reserved';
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
 *
 * Verglichen wird gegen das WORT des Eintrags, nicht gegen sein Muster (1100e).
 * Gespeichert wurde ja das Wort; und so findet eine Meldung von gestern ihren
 * Eintrag auch dann noch, wenn heute ein Platzhalter mehr oder weniger daran
 * steht — die Breite eines Musters ändert nicht, welches Wort gemeint ist.
 */
export function alIdBlockedWordInfo(word) {
  const p = canonAlId(word);
  if (!p) return null;
  for (const e of BLOCKED_ENTRIES) {
    if (e.wordCanon === p) return { word: e.word, lang: e.lang, mean: e.mean };
  }
  return null;
}

/**
 * Trifft diese AL-ID einen der Namen, die für die NOTFALL-HILFE stehen —
 * `{ word, note }` oder `null`.
 *
 * Der Unterschied zu {@link alIdSwapHit}: gefragt wird nur nach den
 * `r3`-Einträgen von Liste 2, Liste 1 hat hier KEINEN Vorrang, und ob der
 * Eintrag den Bestand tauscht, spielt keine Rolle. Es geht nicht
 * darum, welchen Grund ein Mensch zu hören bekommt, sondern um die eine Frage,
 * die ein Freibrief (1099c) stellt: darf diese Nummer im Einzelfall freigegeben
 * werden? Bei `HILFE`, `NOTRUF` und Geschwistern lautet die Antwort nie ja — R3
 * ist von außen bindend, also auch für uns nicht abwägbar (G1). Steckt zusätzlich
 * ein Schimpfwort in der ID, ändert das an dieser Antwort nichts.
 */
export function alIdEmergencyReserved(alId) {
  const core = canonAlId(alIdCore(alId));
  if (!core) return null;
  for (const e of RESERVED_R3) {
    if (e.test(core)) return { word: e.word, note: e.note };
  }
  return null;
}

// ── Der Zwangstausch-Nachlauf fragt anders (1100f) ──────────────────────────

/**
 * Alle Muster, die den BESTAND tauschen — als gefaltete Zeichenketten.
 *
 * Das ist die Liste, gegen die der Nachlauf (2.1.19) seinen Merker führt: er
 * läuft nur noch über das, was seit dem letzten Lauf NEU dazugekommen ist. Ein
 * Vorrat-Muster steht hier gar nicht erst drin — es nimmt niemandem etwas weg,
 * es gibt also auch nichts nachzuschauen.
 *
 * Zurück kommen die MUSTER, nicht die Wörter: der Merker muss unterscheiden, ob
 * sich die Breite eines Eintrags geändert hat. Wird aus `HILFE` ein `*HILFE*`,
 * trifft es plötzlich mehr, und genau dann muss der Nachlauf noch einmal laufen.
 */
export function alIdSwappingPatterns() {
  return [...BLOCKED_ENTRIES, ...RESERVED_ENTRIES].filter((e) => e.swaps).map((e) => e.pattern);
}

/**
 * Trifft diese AL-ID eines der MITGEGEBENEN Muster — `{ word, kind }` oder `null`.
 *
 * Die Frage des Nachlaufs, und sie ist eine andere als `alIdWordBlock`: dort geht
 * es um „darf diese Nummer vergeben werden?" (immer die ganze Liste), hier um
 * „ist dieser Zeile durch einen NEUEN Eintrag etwas passiert?" (nur die neuen).
 *
 * `patterns` ist ein Set gefalteter Muster (aus {@link alIdSwappingPatterns});
 * `null` heißt „alle, die tauschen". Vorrat-Einträge sind nie dabei — auch dann
 * nicht, wenn ihr Muster im Set stünde.
 *
 * Verboten schlägt reserviert, wie überall: die Antwort auf „warum" muss
 * dieselbe Rangfolge haben wie die Antwort auf „ob".
 */
export function alIdSwapHit(alId, patterns = null) {
  const core = canonAlId(alIdCore(alId));
  if (!core) return null;
  const gefragt = (e) => e.swaps && (!patterns || patterns.has(e.pattern));
  for (const e of BLOCKED_ENTRIES) {
    if (gefragt(e) && e.test(core)) return { word: e.word, kind: 'blocked' };
  }
  for (const e of RESERVED_ENTRIES) {
    if (gefragt(e) && e.test(core)) return { word: e.word, kind: 'reserved' };
  }
  return null;
}

/** Wie {@link alIdBlockedWordInfo}, nur für Liste 2 — zu einem bekannten Wort. */
export function alIdReservedWordInfo(word) {
  const p = canonAlId(word);
  if (!p) return null;
  for (const e of RESERVED_ENTRIES) {
    if (e.wordCanon === p) return { word: e.word, note: e.note };
  }
  return null;
}

// ── Wunsch-AL-ID: was überhaupt eine sein kann (Aufgabe 1001b) ──────────────

// Mindestens FÜNF Zeichen. Alles darunter ist Vorrat, den nur wir vergeben —
// dieselbe Grenze, ab der auch der Zähler zieht (AL_ID_SEQ_FLOOR, seit 1099e für
// Personen und Häuser dieselbe).
export const AL_ID_WISH_MIN_LEN = 5;
// Obergrenze, damit eine AL-ID vorlesbar und anzeigbar bleibt.
//
// 1100e: von zwölf auf 32 gehoben. Zwölf war für einen Vornamen gedacht und ist
// für einen Firmen- oder Einrichtungsnamen zu kurz — `AL-KINDERSCHUTZBUND` hat
// siebzehn, `AL-MUSIKSCHULEBERLIN` neunzehn (Aras 1100b: „12 Zeichen kann es zu
// kurz für einige Firmen Sein"). 32 ist die Größe, die auch Discord und Mastodon
// für Namen nehmen (A13) — abtippbar bleibt sie gerade noch, und die Anzeige
// hält sie (Profil, Kontaktlisten, QR-Kachel wurden dafür nachgezogen).
export const AL_ID_WISH_MAX_LEN = 32;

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
 *
 * Die EINE Ausnahme davon ist der Freibrief (1099c): trägt genau diese Nummer
 * einen, darf sie auch dann per Gutschein vergeben werden, wenn ein Muster
 * trifft — das ist der Weg „von Hand", auf dem ein eingetragener Name zu seinem
 * Träger kommt. Gefragt wird über `exempt`, einen Prüfer, den der Aufrufer
 * mitgibt: der Freibrief steht in der Datenbank (`al_id_exemptions`), und diese
 * Datei bleibt frei von Datenbank-Zugriff — sie ist Inhalt, kein Ablauf. Ohne
 * `exempt` gilt die Liste ungebrochen.
 */
export function normalizeVoucherAlId(raw, { exempt = null } = {}) {
  let s = String(raw ?? '').trim();
  if (/^AL-/i.test(s)) s = s.slice(3);
  if (!s) return { error: 'invalid' };
  if (!/^[A-Za-z0-9]+$/.test(s)) return { error: 'invalid' };
  if (s.length > AL_ID_WISH_MAX_LEN) return { error: 'too_long' };
  const alId = 'AL-' + s;
  if (alIdWordBlock(alId) === 'blocked' && !(exempt && exempt(alId))) return { error: 'blocked' };
  return { alId };
}
