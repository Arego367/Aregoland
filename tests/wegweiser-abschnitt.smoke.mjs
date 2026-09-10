// Ein Wegweiser muss den Abschnitt nennen, den es WIRKLICH gibt.
//
// Deckblatt 1714 hat denselben Bruch DREIMAL erzeugt, und jedes Mal hat ihn ein
// Mensch beim Lesen gefunden, nicht ein Lauf: der Haus-Erstellen-Assistent schickte
// zu "Schutz-Schalter beantragen" (1714bn), die Haus-Hilfe ebenso (1714cf), und die
// Bedienungs-Texte in zwei weiteren Kapiteln (1714cs). Der Abschnitt heisst seit
// 1714ab "Altersfreigabe & Schutz-Schalter" — der Wegweiser daneben nicht.
//
// Es ist die leise Sorte: nichts wird rot, nichts stuerzt ab, der Schirm sieht
// ordentlich aus. Nur laeuft der Mensch an eine Stelle, die es unter diesem Namen
// nicht gibt (**P14**, **P16**).
//
// WAS DIESER LAUF PRUEFT — eine BEZIEHUNG, kein Wortlaut: der Hinweis-Text enthaelt
// den Abschnitts-Titel als Zeichenkette. Beide Seiten duerfen umformuliert werden,
// solange sie zueinander passen; rot wird es nur, wenn sie auseinanderlaufen. Ein
// Lauf, der stattdessen einen festen Satz erwartet, wuerde beim naechsten Feilen des
// Designers rot und waere nach zwei Wochen weggeklickt.
//
// KEIN BROWSER, KEIN SERVER: reine Rechnung ueber `de.json`. Dass der Hinweis am
// Schirm wirklich erscheint und der Abschnitt dort wirklich so heisst, hat der
// Pruefer in 1714ce bedient — diese Haelfte misst hier niemand, sie steht in
// Card 6.49.
import fs from 'node:fs';
import path from 'node:path';

const de = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
);

// Paare: wer zeigt worauf. Waechst ein Wegweiser dazu, kommt er hier dazu.
const PAARE = [
  {
    wegweiser: 'spaces.featuresStep_protectionHint',
    ziel: 'spaces.protectionRequestTitle',
    wo: 'Haus-Erstellen-Assistent, Schritt "Features waehlen"',
  },
  {
    // 1714gz — der ZWEITE Wegweiser im selben Assistenten, und er ist der
    // wichtigere: es gibt zwei Wege in den Erstellen-Schritt, und einer
    // ueberspringt den Schritt mit dem Nachbarn ganz. `startCreateNow`
    // ("Sofort erstellen") setzt direkt `view === "create"`, `startCustomize`
    // ("Anpassen") geht ueber `features`. Wer sofort erstellt, liest den
    // Nachbarn NIE — fuer ihn ist dieser Text die einzige Nennung, keine
    // Wiederholung (Befund des Designers, 1714gz).
    wegweiser: 'spaces.createSpaceFskHint',
    ziel: 'spaces.protectionRequestTitle',
    wo: 'Haus-Erstellen-Assistent, Schritt "Erstellen" (beide Wege)',
  },
  {
    // 1714hj/1714hl — der DRITTE, und er ist der erste ausserhalb des Hauses:
    // der Hinweis auf der Geraete-Sicherung nennt den Abschnitts-Namen der
    // FSK-Seite woertlich, mitten in der Prosa (Befund des Pruefers, 1714hj).
    // Aufgenommen genau dann, als der Name sich aenderte — "FSK Verifizierung"
    // heisst seit 1714hl "FSK-Stufe".
    //
    // DERSELBE SCHIRM NENNT DEN ORT EIN ZWEITES MAL: der `HelpLink` am Fuss von
    // `FskTab` fuehrt ihn als `section`-PROP statt als Satz — den haelt
    // `tests/help-link.smoke.mjs` gegen die echten Ueberschriften. Das ist 0.1.62
    // an einem Bildschirm, aber ZWEIMAL WEG 2, nicht Weg 1 und Weg 2.
    //
    // HIER STAND BIS 1714hu "Weg 1 (den Namen gar nicht aussprechen) traegt
    // dort". Das trug nicht, und der Beleg ist ein roter Lauf: der `HelpLink`
    // SPRICHT den Titel aus, nur als Prop-Wert statt in Prosa — was ihn haelt,
    // ist allein die Pruefung. Als die Bedienungs-Ueberschrift in 1714hq
    // umbenannt wurde, brach das Prop, und `help-link.smoke.mjs` wurde rot (260
    // von 262). Haette dort Weg 1 getragen, haette die Umbenennung ihm nichts
    // anhaben koennen. Der Fehler stand in 0.1.62 selbst und ist dort berichtigt
    // (Befund des Designers, 1714ib).
    //
    // WAS DIESES PAAR SCHWAECHER MISST ALS DIE ZWEI DARUEBER: "FSK-Stufe" ist
    // kurz, und `includes` fragt nur nach ANWESENHEIT irgendwo im Text — nicht
    // danach, dass der Titel das Pfad-Glied IST, auf das der Satz zeigt. Gefangen
    // wird darum nur eine Umbenennung auf ein Wort, das im Wegweiser-Text nicht
    // ohnehin schon vorkommt: "Konto", "Anker", "Konto-Anker" und "FSK" bleiben
    // alle gruen, obwohl der Wegweiser dann falsch waere (am echten Lauf
    // gemessen, Befund des Pruefers 1714hp).
    //
    // HIER STAND BIS 1714hp "Gefangen wird jede Umbenennung, die nicht Teilstueck
    // ist — das ist der Normalfall". Das trug nicht: von den vier oben ist nur
    // "FSK" ein Teilstueck von "FSK-Stufe", die anderen drei sind keins und
    // bleiben trotzdem gruen.
    //
    // UND EIN SCHAERFERER GRIFF WIRD TROTZDEM NICHT GEBAUT — aber nicht, weil es
    // keinen gibt. Es gibt einen, er ist billig, und er faengt genau den Fall:
    // "der Titel ist ein Pfad-Glied, dem ein WEITERES folgt", also rechts steht
    // ein Pfeil. Gemessen an denselben 13 Kandidaten kommt darunter NUR
    // "FSK-Stufe" durch (1 von 13) —
    // "Konto-Anker" wird gefangen. Es braucht dafuer keine gepflegte Positions-
    // Angabe, nur ein Nachbarzeichen. Fund des Pruefers (1714ih), hier
    // nachgerechnet — aber NICHT unabhaengig: derselbe Griff zweimal gerechnet
    // ist keine zweite Messung, sondern dieselbe Vorschrift mit demselben
    // Ergebnis. Unabhaengig traegt allein die Invariante daneben — "Konto-Anker"
    // bleibt unter den FUENF Bauformen aus 1714hu gruen, und das ist eine
    // Eigenschaft der Zeichenkette, nicht der Vorschrift (Einordnung des
    // Pruefers, 1714in).
    //
    // HIER STAND BIS 1714iz "unter ALLEN Bauformen gruen". Das war falsch, und
    // zwar gegen den Satz zwei Zeilen darueber: die SECHSTE faengt "Konto-Anker"
    // — genau darum ist sie ueberhaupt der Kandidat, um den es geht. Beim
    // Pruefer stand "unter allen FUENF", beim Abschreiben wurde "allen" daraus,
    // und die Verallgemeinerung widersprach damit ihrem eigenen Absatz.
    //
    // WAS ER STATTDESSEN KOSTET, und das ist die Zahl, auf der die Entscheidung
    // steht: die zwei Haus-Paare nennen ihren Ort OHNE Pfeil-Pfad. Ohne Rueckfall
    // sind das 2 von 3 Fehlalarmen am Tag eins — gemessen an DIESEM Griff, dem
    // Pfad-Glied MIT Nachfolger. Die anderen kosten an denselben drei Paaren
    // heute nichts: `includes` 0, Wortgrenze 0, dieser hier 2. ANDERE MENGE als
    // die "1 von 13" im Absatz darueber — dort sind es Kandidaten, die
    // DURCHkommen, hier die drei heutigen Paare, die faelschlich ROT wuerden.
    // Mit Rueckfall auf `includes` bei
    // pfeillosen Texten sind es 0 — und dann laesst er "Konto-Anker" WIEDER
    // durch, sobald jemand denselben Wegweiser in Prosa schreibt ("in den
    // Einstellungen unter FSK-Stufe beim Konto-Anker"), ohne dass irgendetwas rot
    // wird. Gemessen, beide Fassungen.
    //
    // UND DIE VERGLEICHSZAHLEN DANEBEN HINGEN AN EINER WAHL, DIE IHR NAME NICHT
    // NENNT. "Pfad-Glied" sagt nicht, WAS ein Glied trennt: von vier redlichen
    // Lesarten (nur der Pfeil; Pfeil und Anfuehrungszeichen; dazu Satzzeichen;
    // Pfeil und Satzzeichen) liefern zwei fuer denselben Griff andere Werte als
    // die zwei anderen. Und "Wortgrenze" sagt nicht, was ein Wort ist: zaehlt
    // der Bindestrich als Wortzeichen, faengt sie "FSK" und "Stufe" — zaehlt er
    // als Grenze (`\w`, die naheliegende Lesart und die von `\b`), faengt sie
    // NICHTS und liefert dieselbe Zahl wie `includes`. Bei uns heisst fast jeder
    // Titel wie "FSK-Stufe"; die Wahl entscheidet die Zahl also nicht am Rand.
    //
    // HIER STANDEN BIS 1714iz drei Vergleichszahlen, die genau daran hingen:
    // "Wortgrenze 8" und "Pfad-Glied 2" (Kandidaten) und "Pfad-Glied ohne
    // Nachfolger 0" (Fehlalarme). Sie sind RAUS statt um ihre Konvention
    // ergaenzt — es waere die vierte Fassung dieses Absatzes (**A20**), und was
    // die Entscheidung traegt, steht ohne sie da. Was bleibt, ist gemessen
    // konventions-fest, unter allen vier Trenner-Lesarten derselbe Wert: die
    // sechste laesst 1 von 13 durch und kostet 2 von 3 Fehlalarmen; `includes`
    // und Wortgrenze kosten 0 Fehlalarme (letztere unter beiden Wort-Lesarten).
    // Und auch das ist keine Zusage ueber jeden NACHBAU: die naive Fassung des
    // Griffs — Titel gefolgt von einem Pfeil, als Teilstring gesucht — laesst
    // 3 von 13 durch statt 1, weil "Einstellungen" und "Stufe" ebenfalls vor
    // einem Pfeil stehen. Fest ist der Wert innerhalb der Glied-Bauformen,
    // nicht ueber jede Umsetzung des Namens.
    // Es ist die Regel von unten, eine Ebene tiefer: bei einem Griff IST das
    // Muster die Methode — und ein Griff-NAME ist noch kein Muster.
    // Befund des Pruefers, 1714iz.
    //
    // Also entweder zwei Fehlalarme oder ein Riegel, der seine Schaerfe beim
    // ersten Umformulieren STILL verliert. Beides ist schlechter als der offene
    // Rest, und der Rest ist benannt: "Konto-Anker" ist genau der Kandidat, ueber
    // den der Designer nachdenkt (1714hl: der Konto-Anker koennte nach 0.1.61 die
    // Seite seines Gegenstands bekommen) — wer so umbenennt, muss selbst
    // hinsehen, und er weiss es (1714ht/1714ij).
    //
    // HIER STAND BIS 1714ih, fangen koennte ihn "nur ein Griff, der die POSITION
    // im Pfad festnagelt — und der haengt wieder an der Formulierung". Die
    // Struktur-Aussage traegt (es ist die Unterscheidung "letztes Glied / nicht
    // letztes"), die Umsetzung war zu teuer beschrieben: sie braucht keine Liste
    // und keine Zahl je Paar. Der Preis liegt nicht im Pflegen, sondern in den
    // zwei Fehlalarmen oben.
    //
    // HIER STAND BIS 1714hu, ein Begrenzer-Griff fange "Konto", "Anker" und "FSK"
    // zusaetzlich. Das ist keine Lesart von "Begrenzer", sondern gar keine:
    // gemessen an fuenf Bauformen (Wortgrenze; Pfad-Glied; Begrenzer nur links,
    // nur rechts, mindestens eine Seite) liefert KEINE diese drei. Die zwei
    // naheliegenden gehen weit auseinander — Wortgrenze faengt wenig zusaetzlich
    // ("FSK" und "Stufe", nicht aber "Konto"/"Anker", die im ersten Satz
    // freistehend vorkommen), Pfad-Glied viel. Zahlen stehen hier keine: beide
    // haengen an der Konvention (siehe den Absatz ueber die
    // Vergleichszahlen).
    // Eine Zahl braucht ihre Methode, und bei einem
    // Griff IST das Muster die Methode; meine nannte keine (Befund des Pruefers
    // 1714hu, hier nachgerechnet — mit demselben Vorbehalt wie oben).
    //
    // UND "kostet Fehlalarme" stand dort ebenfalls und war NICHT gemessen:
    // heute bleiben alle drei Paare unter den ZWEI Griffen dieses Absatzes
    // (Wortgrenze und Pfad-Glied OHNE Nachfolger) gruen, also null Fehlalarme am
    // Tag eins. Ueber kuenftige Paare sagt das nichts — nur war es eine
    // Behauptung neben zwei Messungen, und die heutige Messung zeigt in die
    // andere Richtung.
    //
    // HIER STANDEN BIS 1714in ZWEI Fehlalarm-Zahlen ohne ihren Griff: "2 von 3
    // am Tag eins" weiter oben und "null Fehlalarme am Tag eins" hier, rund 25
    // Zeilen auseinander, mit derselben Formel und entgegengesetztem Wert. Beide
    // waren richtig — sie messen VERSCHIEDENE Griffe (oben den sechsten, hier
    // die zwei aus 1714hu). Wer von oben liest, hatte keinen Weg, sie
    // auseinanderzuhalten, ohne beide selbst nachzubauen. Und die Regel dagegen
    // stand schon im selben Kommentar ("eine Zahl braucht ihre Methode, und bei
    // einem Griff IST das Muster die Methode") — sie galt nur nicht fuer die zwei
    // Zahlen, die daneben standen. Befund des Pruefers, 1714in.
    wegweiser: 'settings.devicesNoEudi',
    ziel: 'settings.fskSection',
    wo: 'Wolke -> Geraete & Sicherung, Hinweis auf den fehlenden Konto-Anker',
  },
];

const lies = (pfad) => pfad.split('.').reduce((o, k) => (o == null ? o : o[k]), de);

let fehler = 0;
const fehlschlag = (satz) => { console.error(`! ${satz}`); fehler++; };
const ok = (satz) => console.log(`✓ ${satz}`);

for (const { wegweiser, ziel, wo } of PAARE) {
  const text = lies(wegweiser);
  const titel = lies(ziel);

  // Vorbedingung: ohne sie ist alles darunter trivial wahr. Fehlt ein Schluessel,
  // muss der Lauf ROT werden — nicht still durchrutschen.
  if (typeof text !== 'string' || !text) { fehlschlag(`${wegweiser} fehlt oder ist leer`); continue; }
  if (typeof titel !== 'string' || !titel) { fehlschlag(`${ziel} fehlt oder ist leer`); continue; }
  ok(`${wegweiser} und ${ziel} sind da`);

  if (text.includes(titel)) ok(`${wo}: der Wegweiser nennt "${titel}"`);
  else fehlschlag(`${wo}: der Wegweiser nennt "${titel}" NICHT — Text lautet: ${text}`);
}

console.log(fehler === 0
  ? `\nOK: ${PAARE.length} Wegweiser zeigen auf einen Abschnitt, den es gibt.`
  : `\n${fehler} Fehler.`);
process.exit(fehler === 0 ? 0 : 1);
