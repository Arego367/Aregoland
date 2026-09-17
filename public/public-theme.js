/*
 * Hell/Dunkel der oeffentlichen Haus-Seite (Deckblatt 1436).
 *
 * WER ENTSCHEIDET: das Geraet des Besuchers. Diese Seite hat kein Konto und
 * keine Einstellung, also gibt es niemanden zu fragen — und das Haus darf es
 * nicht sein: der Hell-Modus ist Barrierefreiheit (R5), kein Geschmack (0 App
 * Module.md, Haus-Look). Ohne erkennbare Vorliebe gilt der Vorgabewert der App:
 * dunkel (2.4.2).
 *
 * WARUM EIN SKRIPT und keine Medienabfrage in der Stil-Datei: die Farb-Rollen
 * haengen an der KLASSE `.dark` am <html> (theme.css) — dieselbe, aus der auch
 * Tailwinds `dark:`-Variante liest. Eine Medienabfrage muesste die
 * Hintergrund-Kanaele ein zweites Mal hinschreiben; dann stuenden dieselben
 * Werte an zwei Orten und liefen beim naechsten Feilen auseinander.
 *
 * WARUM IM KOPF UND KLASSISCH (kein defer, kein module): so laeuft es synchron
 * vor dem ersten Zeichnen. Mit `defer` saehe der Besucher erst die helle und
 * dann die dunkle Fassung — schlimmer als das Weiss, das hier abgestellt wird.
 * WARUM EIGENE DATEI: eine strenge CSP (`script-src 'self'`) schaltet ein
 * Inline-Skript stillschweigend ab, und die Seite kaeme hell heraus, ohne dass
 * irgendwo ein Fehler stuende. Aus dem Grund wurde `boot-theme.js` in 799v
 * ausgelagert.
 *
 * HIER STEHT KEIN FARBWERT (P3). Den Grund fuer den Augenblick VOR dem
 * Stylesheet malt der Browser selbst, aus `<meta name="color-scheme">` in
 * `public.html` — der Standard fuer genau diese Luecke (A13).
 *
 * NICHT ZU VERWECHSELN mit `boot-theme.js`: das ist das Gegenstueck der APP und
 * liest die Wahl des Nutzers aus `localStorage`. Hier gibt es keine Wahl — und
 * die beiden liegen ohnehin auf verschiedenen Herkuenften (aregoland.de vs.
 * app.aregoland.de), teilen sich also gar keinen Speicher.
 *
 * Festgenagelt in `tests/public-space-farben.spec.ts`.
 */
(function () {
  var el = document.documentElement;

  /**
   * Will das Geraet ausdruecklich hell?
   *
   * Gefragt wird nach `light`, nicht nach `dark`, und das ist der ganze Trick:
   * einen dritten Wert „keine Angabe" gibt es nicht — `light` trifft laut Norm
   * auch dann zu, wenn der Besucher nie etwas eingestellt hat (gemessen:
   * Chromium antwortet genau so, und `color-scheme: dark light` loest dort
   * ebenfalls auf hell auf — die Seite folgt also dem Browser statt ihm zu
   * widersprechen). Andersherum gefragt heisst „dunkel, solange nicht
   * ausdruecklich hell gewuenscht ist": ein Browser, der die Frage gar nicht
   * kennt, faellt damit auf dunkel — dieselbe Reihenfolge, die `dark light`
   * dem Browser vorgibt.
   */
  function hellGewuenscht() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    } catch (e) {
      return false;
    }
  }

  function setzen() {
    var hell = hellGewuenscht();
    el.classList.toggle('dark', !hell);
    el.classList.toggle('light', hell);
  }

  setzen();

  // Stellt der Besucher sein Geraet um, waehrend die Seite offen ist, zieht sie
  // mit. Ohne das muesste er neu laden, um wieder lesen zu koennen — auf einer
  // Seite mit einem Impressum darauf ist das keine Kleinigkeit (R5).
  try {
    var frage = window.matchMedia('(prefers-color-scheme: light)');
    if (frage.addEventListener) frage.addEventListener('change', setzen);
    else if (frage.addListener) frage.addListener(setzen);
  } catch (e) { /* alter Browser: es bleibt bei der einmaligen Entscheidung */ }
})();
