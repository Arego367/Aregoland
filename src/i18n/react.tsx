/**
 * React-Bindung des Übersetzungs-Nachschlagewerks — Eigenbau (Aufgabe 991a).
 * Ersetzt `react-i18next`.
 *
 * Zwei Namen, beide unverändert gegenüber vorher:
 *   * `useTranslation()` → `{ t, i18n, ready }` — die 125 Seiten der App holen
 *     sich ihre Texte hier.
 *   * `Trans` — für den EINEN Satz, in dem ein Wort ausgezeichnet ist
 *     (`profile.privacyNote`: „werden <u>nicht</u> auf dem Server gespeichert").
 *
 * Warum `t` gemerkt wird statt bei jedem Zeichnen neu zu entstehen: mehrere
 * Stellen führen `t` in ihrer Abhängigkeits-Liste (`useEffect`/`useMemo`). Käme
 * bei jedem Zeichnen eine neue Funktion heraus, liefen diese Effekte endlos.
 * `t` wechselt darum genau dann seine Kennung, wenn sich am Bestand etwas
 * ändert — Sprachwechsel oder still nachgezogene Texte.
 */

import * as React from "react";

import appLookup from "./i18n";
import type { Lookup, TFunction, TOptions } from "./lookup";

export type { TOptions };

/**
 * Normalerweise das Nachschlagewerk der App. Die Node-Prüfläufe, die einzelne
 * Bausteine rendern (`help-link`/`formatted-text`), setzen hier ihr eigenes
 * ein — sie brauchen drei Texte, nicht eine der 27 Sprachdateien.
 */
let i18n: Lookup = appLookup;

/** NUR für Prüfläufe: das Nachschlagewerk austauschen. */
export function setLookupForTests(lookup: Lookup): void {
  i18n = lookup;
}

/** Auf jede Änderung am Bestand hören — Sprachwechsel wie Nachzug. */
function subscribe(onChange: () => void): () => void {
  i18n.on("languageChanged", onChange);
  i18n.on("added", onChange);
  i18n.on("initialized", onChange);
  return () => {
    i18n.off("languageChanged", onChange);
    i18n.off("added", onChange);
    i18n.off("initialized", onChange);
  };
}

function version(): number {
  return i18n.version;
}

export interface UseTranslationResult {
  t: TFunction;
  i18n: typeof i18n;
  /** Immer `true`: der Start wartet auf `i18nReady`, bevor überhaupt gezeichnet wird. */
  ready: boolean;
}

export function useTranslation(): UseTranslationResult {
  const stand = React.useSyncExternalStore(subscribe, version, version);
  const t = React.useMemo<TFunction>(
    () => {
      void stand; // die Kennung wechselt bewusst mit dem Stand
      return ((key: string | string[], second?: unknown, third?: unknown) =>
        (i18n.t as (...args: unknown[]) => unknown)(key, second, third)) as TFunction;
    },
    [stand],
  );
  return { t, i18n, ready: true };
}

/**
 * Ein Satz mit Auszeichnung: `<u>nicht</u>` im Text wird zum übergebenen
 * Element. Bewusst schlicht — ein Tag ohne Eigenschaften, keine Verschachtelung.
 * Genau das ist der einzige Fall in der App; wer mehr braucht, erweitert hier
 * und sieht dabei, was der Baustein kann.
 *
 * Unbekannte Tags bleiben als Text stehen, statt zu verschwinden — ein
 * verschluckter Satzteil fiele niemandem auf, ein sichtbares `<b>` schon.
 */
export function Trans({
  i18nKey,
  components,
  values,
}: {
  i18nKey: string;
  components?: Record<string, React.ReactElement>;
  values?: TOptions;
}): React.ReactElement {
  const { t } = useTranslation();
  const text = t(i18nKey, values);
  if (!components) return <>{text}</>;

  const parts: React.ReactNode[] = [];
  const pattern = /<([a-zA-Z][\w-]*)>([\s\S]*?)<\/\1>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const element = components[match[1]];
    if (!element) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(React.cloneElement(element, { key: parts.length }, match[2]));
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
