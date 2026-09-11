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
    // UND EIN SCHAERFERER GRIFF WIRD NICHT GEBAUT — obwohl es einen gibt, der
    // genau diesen Fall faengt: "der Titel ist ein Pfad-Glied, dem ein weiteres
    // folgt" (Fund des Pruefers, 1714ih). Er faengt "Konto-Anker", weil diesem
    // Glied im Pfad nichts mehr folgt — das folgt aus seiner Definition, nicht
    // aus einer Messung. Und aus derselben Definition folgt, warum er nicht
    // gebaut wird: er verlangt eine FORM. Schreibt jemand denselben Wegweiser in
    // Prosa ("... in den Einstellungen unter FSK-Stufe beim Konto-Anker an"), ist
    // der Titel gar kein Glied mehr, und der Griff wird bei einer legitimen
    // Aenderung rot — unter jeder Lesart von "Glied", weil Prosa keins hat. Mit
    // Rueckfall auf `includes` fuer pfeillose Texte waere er dort gruen, liesse
    // dann aber "Konto-Anker" wieder durch, ohne dass etwas rot wird. Also
    // entweder ein Riegel, der an der Formulierung haengt, oder einer, der seine
    // Schaerfe beim ersten Umformulieren STILL verliert. Der offene Rest ist
    // benannt: "Konto-Anker" ist genau der Name, ueber den der Designer
    // nachdenkt (1714hl) — wer so umbenennt, muss selbst hinsehen, und er weiss
    // es (1714ht/1714ij).
    //
    // ZAHLEN UEBER DIESEN ODER EINEN ANDEREN SCHAERFEREN GRIFF STEHEN HIER
    // BEWUSST KEINE. Sein Muster steht nicht im Repo, also fehlt jeder solchen
    // Zahl ihre Methode: "Pfad-Glied mit Nachfolger" sagt nicht, was ein Glied
    // trennt und was als Nachfolger zaehlt, und dieselbe benannte Lesart lieferte
    // in drei Nachbauten drei verschiedene Fehlalarm-Zahlen; "Wortgrenze" sagt
    // nicht, ob der Bindestrich ein Wortzeichen ist. Dieser Absatz wurde um
    // solche Zahlen, ihre Konventionen und eine Invariante darueber immer wieder
    // nachgebessert (1714ih bis 1714kl), und zuletzt fiel auch die, die als
    // "konventions-fest" dastand. Nach **A20** ist die Antwort nicht die naechste
    // Fassung, sondern keine Zahl: nachpruefbar ist nur, was der Lauf UNTEN
    // wirklich tut, und das misst jeder Mutant. Die einzelnen alten Fassungen
    // stehen in den Schritten, nicht hier (Befund des Pruefers, 1714kl).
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
