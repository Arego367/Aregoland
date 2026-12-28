/**
 * Aregoland — wie viel die Bildschirm-Tastatur unten verdeckt (Aufgabe 1043a).
 *
 * **Das Problem.** Die App-Schale ist fest an die *Layout*-Fläche genagelt
 * (`app-lock.css`: `body { position: fixed; inset: 0 }`), und jedes Blatt, jeder
 * Dialog und jedes Vollbild-Overlay ist `position: fixed` — also ebenfalls an der
 * Layout-Fläche. Die Bildschirm-Tastatur verkleinert diese Fläche aber NICHT: sie
 * legt sich darüber. Ergebnis auf dem Handy: das Blatt sitzt weiter am unteren
 * Rand — hinter der Tastatur. Wer tippt, sieht nicht, was er tippt (Aras' Befund
 * beim Momente-Teilen).
 *
 * `interactive-widget=resizes-content` im Viewport-Tag (`index.html`) wäre die
 * Lösung ohne JavaScript: der Browser verkleinert dann die Layout-Fläche selbst.
 * Nur greift das nicht überall — in der Android-Hülle (WebView) und auf iOS gibt
 * es diesen Schalter nicht; dort bleibt die Fläche stehen.
 *
 * **Die Lösung.** Die *sichtbare* Fläche kennt jeder Browser: `visualViewport`.
 * Dieses Modul misst laufend, wie viel unten fehlt, und schreibt den Wert als
 * CSS-Variable `--kb-inset` an `<html>`. Alles, was am unteren Rand klebt, rechnet
 * sie ein — die Schale (`app-lock.css`), die Blätter und Dialoge
 * (`ui/AppDialog.tsx`) und die von Hand gebauten Vollbild-Overlays.
 *
 * Der Wert ist **selbst-neutralisierend**: verkleinert der Browser die
 * Layout-Fläche schon selbst (Chrome mit `resizes-content`, Android-Fenster mit
 * `adjustResize`), dann schrumpfen beide Flächen gleich — die Lücke ist 0 und
 * nichts wird doppelt verschoben. Auf dem PC ist sie immer 0.
 *
 * Was NICHT als Tastatur zählt:
 *   - **Pinch-Zoom** verkleinert die sichtbare Fläche genauso. Zoomen bleibt
 *     erlaubt (EAA/WCAG 1.4.4), verdeckt aber nichts → bei `scale > 1` kein Wert.
 *   - **Die Adresszeile des Browsers**, die beim Rollen ein-/ausfährt (~56–100 px).
 *     Darum die Untergrenze {@link MIN_KEYBOARD_PX} und der Schreib-Fokus als Tor:
 *     ohne ein Feld, in das man tippen kann, gibt es keine Tastatur.
 */

/** Name der CSS-Variablen. Wer sie liest, findet sie hier — nicht raten. */
export const KEYBOARD_INSET_VAR = '--kb-inset';

/**
 * 6882k: how far the visible area has been pushed DOWN the page while the keyboard
 * is open. A swipe can move it by up to the keyboard's height (iOS: any swipe the
 * page cannot scroll itself; Android: past a list's end). What is fixed to the page
 * then slides out at the top, so every surface starts at this edge (`--visible-top`
 * in `tailwind.css`) as it ends at the keyboard. 0 without a keyboard.
 */
export const VISIBLE_AREA_TOP_VAR = '--vv-top';

/**
 * Unter dieser Höhe ist die Lücke keine Tastatur. Eine Bildschirm-Tastatur misst
 * auf dem Handy mindestens ~200 px; kleiner sind nur Browser-Leisten.
 */
const MIN_KEYBOARD_PX = 120;

/** Eingabe-Formen, die KEINE Bildschirm-Tastatur aufmachen. */
const NON_TYPING_INPUT = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image',
  'radio', 'range', 'reset', 'submit',
]);

/** Steht der Fokus in etwas, in das man tippt? */
export function isTyping(node: Element | null): boolean {
  if (!(node instanceof HTMLElement)) return false;
  if (node.isContentEditable) return true;
  if (node.tagName === 'TEXTAREA') return true;
  if (node.tagName !== 'INPUT') return false;
  return !NON_TYPING_INPUT.has((node as HTMLInputElement).type);
}

/**
 * Läuft gerade eine Tipp-Runde? Sie beginnt mit dem Fokus in einem Schreibfeld
 * und endet erst, wenn die Tastatur wirklich unten ist UND der Fokus in keinem
 * Schreibfeld mehr steht.
 *
 * Beide Bedingungen sind nötig, jede fängt einen eigenen Fall ab:
 *
 *  - **Nur am Fokus** wäre zu früh: Tippt man ein Feld an und dann einen Knopf im
 *    selben Blatt, verliert das Feld den Fokus, BEVOR der Knopf den Druck
 *    bekommt. Das Blatt spränge in diesem Moment nach unten unter die noch
 *    offene Tastatur — der Knopf wäre weggerutscht und der Tipp ginge ins Leere.
 *
 *  - **Nur an der Messung** wäre ebenfalls zu früh: Zwischen dem Antippen des
 *    Feldes und der aufgefahrenen Tastatur liegt eine Animation. In diesem
 *    Moment ist noch nichts verdeckt — die Runde wäre beendet, bevor die
 *    Tastatur überhaupt oben ist, und danach passierte gar nichts mehr.
 */
let typing = false;

/** Angeforderter, noch nicht ausgeführter Mess-Durchlauf. */
let scheduled = 0;
/** Zuletzt geschriebener Wert — spart das Anfassen des DOM bei jedem Ereignis. */
let applied = 0;
let appliedTop = 0;

/** Does the on-screen keyboard cover part of the page right now? */
export function keyboardOpen(): boolean {
  return applied + appliedTop > 0;
}

function commit(): void {
  scheduled = 0;

  const vv = window.visualViewport;
  let next = 0;
  let top = 0;
  if (vv && vv.scale <= 1.01) {
    // How much the keyboard takes, wherever the visible area stands on the page
    // (6882k). Judged without the offset: pushed all the way down nothing lies
    // BELOW it any more, and that used to read as „keyboard gone".
    const hidden = Math.round(document.documentElement.clientHeight - vv.height);
    if (hidden >= MIN_KEYBOARD_PX) {
      if (typing) {
        // The offset splits it: that much is cut off above, the rest is covered below.
        top = Math.min(hidden, Math.max(0, Math.round(vv.offsetTop)));
        next = hidden - top;
      }
    } else if (!isTyping(document.activeElement)) typing = false; // Tastatur weg.
  }

  if (next === applied && top === appliedTop) return;
  const grew = next + top > applied + appliedTop;
  applied = next;
  appliedTop = top;

  const root = document.documentElement;
  if (next > 0) root.style.setProperty(KEYBOARD_INSET_VAR, `${next}px`);
  else root.style.removeProperty(KEYBOARD_INSET_VAR);
  if (top > 0) root.style.setProperty(VISIBLE_AREA_TOP_VAR, `${top}px`);
  else root.style.removeProperty(VISIBLE_AREA_TOP_VAR);

  // Nach dem Verkleinern das Feld in Sicht holen: der Browser hat beim Fokus in
  // eine Rollfläche gescrollt, die es in dieser Höhe noch gar nicht gab.
  // `nearest` rollt nur so weit wie nötig und nur, was wirklich rollt — die
  // Seite selbst kann es nicht sein (Body ist festgenagelt).
  // Only while the keyboard comes, never when a finger pushes the area (6882k).
  if (grew) {
    requestAnimationFrame(() => {
      const el = document.activeElement;
      if (isTyping(el)) (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    });
  }
}

function schedule(): void {
  if (scheduled) return;
  scheduled = requestAnimationFrame(commit);
}

/**
 * Fokus-Wechsel. Erst im nächsten Rahmen steht fest, wo der Fokus gelandet ist —
 * `focusout` feuert, bevor der neue Halter ihn hat. Darum wird hier nur die
 * Tipp-Runde eröffnet; beendet wird sie in {@link commit} über die Messung.
 */
function onFocusIn(event: FocusEvent): void {
  if (isTyping(event.target as Element | null)) typing = true;
  schedule();
}

let installed = false;

/**
 * Einmal beim App-Start rufen. Ohne `visualViewport` (sehr alte Browser, Tests
 * ohne DOM) bleibt die Variable ungesetzt und alles rechnet mit 0 weiter.
 */
export function initKeyboardInset(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
  }
  // Auf dem Fangweg (`capture`), damit auch Felder in Portalen mitzählen.
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('focusout', schedule, true);
  window.addEventListener('orientationchange', schedule);

  schedule();
}
