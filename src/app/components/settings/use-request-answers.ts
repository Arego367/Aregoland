import { useState } from "react";
import { useTranslation } from "@/i18n/react";

/**
 * 7135: what became of an answer to a waiting request, kept per card. One value
 * for the whole list put a refusal under every card, and a refusal that ends
 * the request took its own card away, so its sentence stood only at the others.
 */
interface RequestAnswer<T> {
  row: T;
  /** Where the card stood when it was answered. */
  at: number;
  busy: boolean;
  error: string | null;
  /** The request is no longer stored: the card stays for its sentence alone. */
  ended: boolean;
}

export interface RequestCardState<T> {
  key: string;
  row: T;
  busy: boolean;
  error: string | null;
  /** Nothing left to answer here: no buttons. */
  ended: boolean;
}

export function useRequestAnswers<T>(live: T[], opts: {
  /** One request. A later one from the same person has another key. */
  keyOf: (row: T) => string;
  /** Who asks: an ended card makes room for a new request from the same one. */
  askerOf: (row: T) => string;
  /** The requests as they are stored now. */
  load: () => T[];
}): { cards: RequestCardState<T>[]; answer: (row: T, work: () => Promise<string | null>) => Promise<void> } {
  const { t } = useTranslation();
  const { keyOf, askerOf, load } = opts;
  const [answers, setAnswers] = useState<Record<string, RequestAnswer<T>>>({});

  const cards: RequestCardState<T>[] = live.map((row) => {
    const a = answers[keyOf(row)];
    return { key: keyOf(row), row, busy: a?.busy ?? false, error: a?.error ?? null, ended: false };
  });
  const liveKeys = new Set(live.map(keyOf));
  const askers = new Set(live.map(askerOf));
  Object.entries(answers)
    .filter(([key, a]) => (a.busy || a.ended) && !liveKeys.has(key) && !askers.has(askerOf(a.row)))
    .sort(([, a], [, b]) => a.at - b.at)
    .forEach(([key, a]) => cards.splice(a.at, 0, { key, row: a.row, busy: a.busy, error: a.error, ended: !a.busy }));

  /** `work` gives the sentence of the refusal, or null when it went through. */
  const answer = async (row: T, work: () => Promise<string | null>) => {
    const key = keyOf(row);
    const at = Math.max(0, cards.findIndex((c) => c.key === key));
    setAnswers((all) => ({ ...all, [key]: { row, at, busy: true, error: null, ended: false } }));
    let error: string | null;
    try { error = await work(); } catch { error = t("common.error"); }
    const ended = error !== null && !load().some((r) => keyOf(r) === key);
    setAnswers((all) => {
      const { [key]: _done, ...rest } = all;
      return error === null ? rest : { ...rest, [key]: { row, at, busy: false, error, ended } };
    });
  };

  return { cards, answer };
}
