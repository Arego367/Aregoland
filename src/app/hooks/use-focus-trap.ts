import { useEffect, type RefObject } from "react";
import { focusableAbove } from "@/app/components/ui/overlay";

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
 *  • Tab/Shift+Tab laufen im Kreis — auch von einem Element aus, das selbst
 *    nicht in der Tab-Reihenfolge steht (Container oder angesprungene
 *    Überschrift). Gibt es nichts Fokussierbares, bleibt der Fokus auf dem
 *    Container.
 *  • 7134: a ringing call and a toast lie above the overlay and are pressed there
 *    with the finger; their buttons are part of the circle, after the overlay's own.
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
      // 6766: a call window lies over this one — the keyboard belongs to the call.
      if (node.closest("[inert]")) return;
      const above = focusableAbove();
      const focusable = [...focusableNow(), ...above];
      if (focusable.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      // Der Fokus steht gar nicht im Overlay (z.B. per Maus dahinter geklickt)
      // → beim nächsten Tab zurückholen.
      if (!node.contains(document.activeElement) && !above.includes(document.activeElement as HTMLElement)) {
        e.preventDefault();
        first.focus();
        return;
      }
      // Der Fokus steht im Overlay, aber auf etwas, das selbst NICHT in der
      // Tab-Reihenfolge liegt: dem Container (`tabIndex={-1}`) oder einer
      // Überschrift, die eine Ansicht beim Öffnen anspringt, damit die
      // Sprachausgabe sie vorliest (`LockEmergencyPanel`). Von dort tabbte der
      // Browser nach Dokument-Reihenfolge weiter — und weil vor so einer
      // Überschrift nichts Fokussierbares mehr im Overlay liegt, landete
      // Shift+Tab auf dem ersten Knopf DAHINTER. Gemessen (Aufgabe 1036):
      // Notfall-Hilfe öffnen, einmal Shift+Tab, und der Fokus stand auf der
      // gesperrten App. Die Ränder unten greifen dabei nicht, weil das
      // fokussierte Element weder `first` noch `last` ist.
      const active = document.activeElement as HTMLElement;
      if (!focusable.includes(active)) {
        e.preventDefault();
        const following = (el: HTMLElement) =>
          active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
        const preceding = (el: HTMLElement) =>
          active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING;
        const next = e.shiftKey
          ? [...focusable].reverse().find(preceding)
          : focusable.find(following);
        // Nichts davor/danach → im Kreis ans andere Ende.
        (next ?? (e.shiftKey ? last : first)).focus();
        return;
      }
      const step = e.shiftKey ? -1 : 1;
      const next = focusable[focusable.indexOf(active) + step];
      // Within the overlay the browser walks by itself; at its edges, and from
      // and to what stands above it, the circle is closed here.
      if (next && node.contains(active) && node.contains(next)) return;
      e.preventDefault();
      (next ?? (e.shiftKey ? last : first)).focus();
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      previouslyFocused?.focus?.();
    };
  }, [ref, active]);
}
