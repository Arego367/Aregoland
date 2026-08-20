import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";

// Die EINE Form für „das ging nicht" (`0 App Modul.md` 0.1.56). Eine Absage
// steht dort, wo sie entstanden ist — unter dem Knopf, den der Nutzer gedrückt
// hat, oder unter dem Feld, das nicht passt —, sie bleibt stehen, bis ihr Grund
// weg ist, und sie sieht überall gleich aus. Nie ein Toast: der blendet nach
// sechs Sekunden aus, und danach steht der Mensch vor einer Seite, die nichts
// mehr sagt.
//
// Kein `tone`-Prop: „das ging nicht" ist eine Aussage, nicht drei. Die
// Gefahr-Rolle ist nicht neu gewählt, sondern die, die die Fehlerzeile am
// Eingabefeld schon immer trug — `TextField` malt sie jetzt über genau diesen
// Baustein, damit „am Feld" und „am Knopf" nicht zweimal dasselbe sind.

interface InlineErrorProps {
  /** Der Satz. Sagt den Grund UND wer ihn auflösen kann (P14). */
  children: ReactNode;
  /** Für `aria-describedby` am auslösenden Knopf bzw. Feld. */
  id?: string;
  /** Nur Fluss und Breite des Blocks — keine Optik (wie bei jedem Baustein). */
  className?: string;
}

/**
 * Absage — die Meldung „das ging nicht", am Ort ihrer Entstehung.
 *
 * `role="alert"` sagt sie an, sobald sie erscheint, ohne dass der Fokus
 * wandert. Die Zeile bleibt danach stehen; wer später zum Knopf zurückkehrt,
 * findet über `aria-describedby` wieder her, warum es nicht ging — die Ansage
 * selbst ist einmalig.
 */
export default function InlineError({ children, id, className }: InlineErrorProps) {
  return (
    <p
      id={id}
      role="alert"
      className={`flex items-start gap-1.5 mt-1.5 text-xs text-danger ${className ?? ""}`}
    >
      <AlertCircle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
