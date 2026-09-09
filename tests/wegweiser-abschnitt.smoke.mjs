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
