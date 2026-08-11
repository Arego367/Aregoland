/**
 * Aregoland — der Stand der App, in EINEM Wortlaut (Deckblatt 1003).
 *
 * WARUM ES DIESE DATEI GIBT. Bis Deckblatt 1003 stand in den Berichten eine
 * „App-Version" aus `package.json`. Die wurde von jedem Android-Release
 * mitgehoben — genau die Kopplung, die mit der getrennten Zählung je Fassung
 * aufgelöst wurde. Seitdem hebt sie niemand mehr an: eine Zahl, die nie wieder
 * steigt. Sie schadet sogar, denn wer zwei Berichte aus verschiedenen Wochen
 * vergleicht, hielte zwei Stände für denselben.
 *
 * Der Stand der App ist der kurze Commit plus das Bau-Datum. Das ist die
 * Angabe, die sich bei jedem Deploy wirklich ändert und für alle gleich ist —
 * die Oberfläche ist in allen Fassungen derselbe Code. Dieselbe Angabe steht
 * im Über-Bildschirm; sie soll überall gleich lauten, darum hier EINE Stelle.
 *
 * Die Zahl der Hülle (die Fassung, pro System gezählt) ist etwas anderes und
 * steht in `edition-version.ts`.
 *
 * Bewusst OHNE Importe: die Datei wird auch aus Bausteinen benutzt, die sonst
 * nichts von Hülle oder Fenster wissen (z.B. der Datenexport).
 */

declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;

/** Kurzer Commit des geladenen Bündels, oder '' außerhalb eines Vite-Baus. */
function buildCommit(): string {
  // `typeof` auf einer nicht ersetzten Konstante wirft nicht — im Vite-Bau
  // steht hier der eingesetzte Text, in Tests ohne Vite schlicht "undefined".
  return typeof __GIT_HASH__ === 'string' ? __GIT_HASH__ : '';
}

/** Bau-Datum des geladenen Bündels, oder '' außerhalb eines Vite-Baus. */
function buildDate(): string {
  return typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '';
}

/**
 * Der Stand der App als eine Zeile: „a1b2c3d · 2026-08-11".
 *
 * Fehlt eine der beiden Angaben (Test-Lauf ohne Vite), bleibt die andere
 * stehen; fehlen beide, kommt 'unbekannt' — nie ein leeres Feld, das im
 * Bericht aussieht, als wäre etwas verloren gegangen.
 */
export function appStateLabel(): string {
  const teile = [buildCommit(), buildDate()].filter(Boolean);
  return teile.length ? teile.join(' · ') : 'unbekannt';
}
