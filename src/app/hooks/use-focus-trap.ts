import { useEffect, type RefObject } from "react";

/**
 * Tastatur-Fokus in einem Vollbild-Overlay festhalten (Aufgabe 574o, geteilt
 * seit 1011c).
 *
 * Warum das nötig ist: Ein `fixed inset-0`-Overlay deckt die App optisch zu —
 * die App darunter bleibt aber im DOM und damit per Tabulator erreichbar. Ohne
 * Trap wandert der Fokus hinter das Overlay, und wer mit der Tastatur arbeitet,
 * bedient blind eine Oberfläche, die er nicht sieht. Bei einem SPERR-Bildschirm
 * ist das nicht nur unschön: die Sperre wäre umgehbar, während sie behauptet,
 * die App sei zu.
 *
 * `aria-modal="true"` allein reicht nicht — es sagt der Sprachausgabe, was sie
 * ignorieren soll, hält aber den Tabulator nicht auf.
 *
 * Verhalten:
 *  • Beim Mounten wandert der Fokus in das Overlay — auf das erste fokussierbare
 *    Element, sonst auf den Container selbst (der braucht dafür `tabIndex={-1}`).
 *    Hat schon etwas darin den Fokus (z.B. ein Feld mit `autoFocus`), bleibt er
 *    dort — sonst risse der Trap den Nutzer aus dem Eingabefeld.
 *  • Tab/Shift+Tab laufen im Kreis. Gibt es nichts Fokussierbares, bleibt der
 *    Fokus auf dem Container.
 *  • Beim Unmounten geht der Fokus dorthin zurück, wo er herkam.
 *
 * Gefangen wird in der CAPTURE-Phase: so greift der Trap auch dann, wenn ein
 * Kind-Element die Taste selbst behandelt.
 */
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    if (!active) return;
    const node = ref.current;
    if (!node) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Sichtbar heißt hier „wird gerendert" — `offsetParent` ist bei einem
    // `display:none`-Elternteil null. Ein `position:fixed`-Element hat ebenfalls
    // keinen `offsetParent`, darum der Zusatz über die Rechteck-Größe.
    const focusableNow = () =>
      Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el.getBoundingClientRect().width > 0,
      );

    if (!node.contains(document.activeElement)) {
      const first = focusableNow()[0];
      if (first) first.focus();
      else node.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const focusable = focusableNow();
      if (focusable.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      // Der Fokus steht gar nicht im Overlay (z.B. per Maus dahinter geklickt)
      // → beim nächsten Tab zurückholen.
      if (!node.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
        return;
      }
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      previouslyFocused?.focus?.();
    };
  }, [ref, active]);
}
