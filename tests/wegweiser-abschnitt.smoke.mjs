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
    // DERSELBE SCHIRM GEHT DANEBEN DEN ANDEREN WEG: der `HelpLink` am Fuss von
    // `FskTab` fuehrt den Ort als `section`-PROP, nicht als Satz — den haelt
    // `tests/help-link.smoke.mjs` gegen die echten Ueberschriften. Das ist 0.1.62
    // in beiden Auspraegungen an einem Bildschirm: Weg 1 (den Namen gar nicht
    // aussprechen) traegt dort, Weg 2 (eine Pruefung haelt die zwei zusammen)
    // fehlt genau da, wo der Name in Prosa steht.
    //
    // WAS DIESES PAAR SCHWAECHER MISST ALS DIE ZWEI DARUEBER: "FSK-Stufe" ist
    // kurz, und `includes` fragt nur nach Anwesenheit. Eine Umbenennung auf ein
    // ECHTES TEILSTUECK ("FSK") bliebe damit gruen, obwohl der Wegweiser dann
    // falsch waere. Gefangen wird jede Umbenennung, die nicht Teilstueck ist —
    // das ist der Normalfall und der gemessene Bruch dieses Deckblatts, aber es
    // ist kein dichter Riegel.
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
