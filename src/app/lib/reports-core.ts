/**
 * The reports part of card 0 in the core (3642bi, `core/src/cards/app/reports.rs`):
 * how the web's report and support files ask it. The files keep their
 * exports, the reasons, the events and every network call; the rules and the
 * stored records run in the core.
 *
 * A value that may carry a person's text crosses as JSON TEXT: the web's
 * strings are UTF-16 and may end in half a surrogate pair (a cut by `slice`),
 * which `JSON.stringify` writes as `\udxxx` and the core reads back as that
 * unit. Stored values come back as JSON text for the same reason.
 *
 * The part lives in the core's CARDS module (card 0.134.5, 3642bz), which
 * loads right after the first paint. Before it stands an action or a question
 * throws `CoreNotReady`; so every async way in (a send, a fetch, an incoming
 * frame) first awaits {@link reportsReady}, the Hilfe screen's chunk loader
 * awaits it too, and a read a screen does outside of those asks with
 * {@link reportsAskOr} — a closed answer, or nothing known yet.
 */
import { actCard, cardsReady, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";

/** What a reports action of the core answers; `event`: fire the file's event. */
export interface ReportsDone<T = unknown> {
  ret: T;
  event: boolean;
}

export function reportsAct<T = unknown>(action: Record<string, unknown>): ReportsDone<T> {
  return actCard<ReportsDone<T>>(CoreCard.App, { reports: action });
}

export function reportsAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { reports: question });
}

/** A question with the answer to give while the cards module still loads. */
export function reportsAskOr<T, W>(question: Record<string, unknown>, whileLoading: W): T | W {
  return queryCardOr<T, W>(CoreCard.App, { reports: question }, whileLoading);
}

/** Resolves once the reports part is there (the cards module, card 0.134.5). */
export function reportsReady(): Promise<void> {
  return whenCards();
}

/** Is the reports part there now? */
export function reportsLoaded(): boolean {
  return cardsReady();
}

/** A value as JSON text; `undefined` (and what JSON has no text for) is `null`. */
export function jsonArg(v: unknown): string | null {
  return JSON.stringify(v) ?? null;
}

/** JSON text the core answered, as the value; `null` stays `null`. */
export function fromJson<T>(text: string | null): T {
  return (text === null ? null : JSON.parse(text)) as T;
}
