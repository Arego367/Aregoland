/**
 * The asking loop of card 11's pocket money parts (`credit`, `pocketMoney`;
 * cover 4456, pieces 4456h/r): one question or action, answering what the
 * core asks of the web while it runs — `Date.parse` of a text the core does
 * not read, `localeCompare` — and turning the core's TypeError back into one.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

interface CreditNeed { key: string; fn: string; args: (string | null)[] }

/**
 * A question or action of a pocket money part of card 11 (`credit`,
 * `pocketMoney`), answering what the core asks of the web.
 */
export function askCircle<T>(part: "credit" | "pocketMoney", act: boolean, body: Record<string, unknown>): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    let out: T | { need: CreditNeed[] };
    try {
      const call = { [part]: { ...body, answers } };
      out = (act ? actCard<T | { need: CreditNeed[] }>(CoreCard.Circle, call) : queryCard<T | { need: CreditNeed[] }>(CoreCard.Circle, call));
    } catch (err) {
      if (err instanceof CoreRefused && err.rule === "cooking-type-error") throw new TypeError("a credit rule read a value that is none");
      throw err;
    }
    if (!out || typeof out !== "object" || !("need" in out)) return out as T;
    for (const n of out.need) {
      const a = n.args.map((x) => (x === null ? undefined : JSON.parse(x)));
      if (n.fn === "dateParse") {
        const ms = Date.parse(a[0] as string);
        answers[n.key] = Number.isNaN(ms) ? null : ms;
      } else if (n.fn === "collate") {
        // The rank of each text in `[...texts].sort((a, b) => a.localeCompare(b))`.
        const list = a[0] as string[];
        const rank = new Map<string, number>();
        let r = -1;
        let prev: string | undefined;
        for (const t of [...list].sort((x, y) => x.localeCompare(y))) {
          if (prev === undefined || prev.localeCompare(t) !== 0) r++;
          rank.set(t, r);
          prev = t;
        }
        answers[n.key] = list.map((t) => rank.get(t));
      } else if (n.fn === "rid") {
        // An id the web draws where its code drew one (`randomId(prefix)` of `pocket-money.ts`).
        const bytes = crypto.getRandomValues(new Uint8Array(8));
        answers[n.key] = `${a[0] as string}-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
      } else {
        throw new Error(`credit: the core asked ${n.fn}`);
      }
    }
  }
}
