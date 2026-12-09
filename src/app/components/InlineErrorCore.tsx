import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import LiveRegion from "./LiveRegion";
import { KIND_WORD_DE } from "./notice-tone";

// Die EINE Form für „das ging nicht" (`0 App Module.md` 0.1.56). Eine Absage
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
//
// 6136: this line is the kind „Fehler" of the six fixed message kinds — it
// writes the kind word („Fehler:") in bold before the sentence.
//
// WHY A CORE WITHOUT WORDS (same split as TextFieldCore, 0.1.37): the kind
// word is a text, and fetching it from the app's vocabulary would pull that
// whole apparatus into the public Haus page's own bundle
// (`vite.public.config.ts` refuses that). The core takes the word from
// outside; `InlineError.tsx` is the app's shell (word translated),
// `InlineErrorPlain` below the public page's (German, like the rest of it).

export interface InlineErrorProps {
  /**
   * Der Satz. Sagt den Grund UND wer ihn auflösen kann (P14). Leer (`null`,
   * `false`, `""`), solange nichts abgelehnt ist — dann steht nur der Bereich.
   */
  children?: ReactNode;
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
 *
 * **Der Baustein wird IMMER gerendert, und ohne Satz ist er leer.** Die
 * Aufrufstelle schreibt `<InlineError>{fehler}</InlineError>` — nicht
 * `{fehler && <InlineError>…}`. Der Grund: eine Sprachausgabe liest eine
 * Live-Region nur verlässlich vor, wenn sie schon im Baum steht, BEVOR ihr Text
 * kommt (ARIA19: „The error container must be present in the DOM on page load
 * for the error message to be spoken by most screen readers"). Bis 1745i hing
 * diese Absage an 71 von 72 Stellen per `&&` und kam mitsamt ihrer Rolle
 * herein (1745g). Die Rolle sitzt darum am Ansage-Bereich (0.1.64) darüber, der
 * stehen bleibt, und nicht mehr an der Zeile. Wer wieder ein Tor vor den
 * Baustein setzt, nimmt ihm die Ansage — den Satz selbst also bedingt machen
 * (`{fehler ? t(grundKey) : null}`), nie den Baustein.
 */
export default function InlineErrorCore({ children, id, className, word }: InlineErrorProps & { word: string }) {
  // „Leer" heißt: kein Satz. `0` zählt NICHT als leer — es stünde als Text da,
  // und eine Absage „0" wäre ein Fehler an der Aufrufstelle, den man sehen soll.
  const hasText = children !== null && children !== undefined && children !== false && children !== true && children !== "";
  return (
    <LiveRegion tone="assertive">
      {hasText && (
        <p
          id={id}
          className={`flex items-start gap-1.5 mt-1.5 text-xs text-danger ${className ?? ""}`}
        >
          <AlertCircle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
          <span className="min-w-0"><span className="font-bold">{word}</span> {children}</span>
        </p>
      )}
    </LiveRegion>
  );
}

/** The shell for a bundle without the app's vocabulary — the public Haus page. */
export function InlineErrorPlain(props: InlineErrorProps) {
  return <InlineErrorCore {...props} word={KIND_WORD_DE.error} />;
}
