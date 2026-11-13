/**
 * The asking loop of card 2's part `parentInbox` (cover 4456, pieces 4456i
 * and 4456aa): one question or action, answering what the core asks of the
 * web while it runs — `Date.parse` of a text the core does not read, the id a
 * new card draws — and turning the core's TypeError back into one.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

interface Need { key: string; fn: string; args: (string | null)[] }

/** One call of the core's `parentInbox` part, answering what it asks. */
export function askInbox<T>(act: boolean, body: Record<string, unknown>): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    let out: T | { need: Need[] };
    try {
      const call = { parentInbox: { ...body, answers } };
      out = (act ? actCard(CoreCard.Account, call) : queryCard(CoreCard.Account, call)) as T | { need: Need[] };
    } catch (err) {
      if (err instanceof CoreRefused && err.rule === "cooking-type-error") throw new TypeError("a parent inbox card is none");
      throw err;
    }
    if (!out || typeof out !== "object" || !("need" in out)) return out as T;
    for (const n of out.need) {
      const a = n.args.map((x) => (x === null ? undefined : JSON.parse(x)));
      if (n.fn === "dateParse") {
        const ms = Date.parse(a[0] as string);
        answers[n.key] = Number.isNaN(ms) ? null : ms;
      } else if (n.fn === "rid") {
        // The id a new card drew in the web's code.
        answers[n.key] = `${a[0] as string}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      } else {
        throw new Error(`parent inbox: the core asked ${n.fn}`);
      }
    }
  }
}
