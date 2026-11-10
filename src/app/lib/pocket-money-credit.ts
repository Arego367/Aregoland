/**
 * The credit half of pocket money (11.14) — the rules of a credit schedule,
 * shared with the budget (11.23) — as card 11's part `credit` in the core
 * (`core/src/cards/circle/credit_face.rs` over `credit.rs`, cards module;
 * cover 4456, piece 4456h). An adapter: it hands the values over as JSON
 * text, answers what the core asks of the web (`Date.parse` of a day the core
 * does not read, `localeCompare`) and puts the caller's ids where the core
 * marks them. `pocket-money.ts` re-exports it.
 */
import { queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import type { PocketMoneyRhythm } from "@/app/lib/pocket-money";

export interface CreditRule {
  rhythm: PocketMoneyRhythm;
  /** 0-6, nur bei `weekly`. */
  weekday?: number;
  /** 1-28, nur bei `monthly`. */
  dayOfMonth?: number;
}

/** Eine abgelöste Einstellung: ihre Termine von `from` bis `until` (beide einschließlich). */
export interface ClosedCreditPeriod extends CreditRule {
  from: string;
  /** Der Tag, an dem sie abgelöst wurde. */
  until: string;
  amountCents: number;
}

/** Eine Gutschrift aus der Zeit, bevor die Einstellung ihre Vorgeschichte trug. */
export interface CarriedCredit {
  id: string;
  date: string;
  amountCents: number;
}

/**
 * Gutschrift-Plan — der strukturelle Kern, den die Rechnung braucht. Bewusst
 * OHNE Kind-Bezug: dieselbe Termin-Logik trägt das Taschengeld (je KIND) und den
 * Budget-Modus (je MITGLIED, `group-budget.ts`). Die Termine hängen nur am
 * Rhythmus, der Zäsur und der Vorgeschichte, nicht daran, WESSEN Kassenbuch es
 * ist. `PocketMoneyConfig` und `BudgetConfig` erfüllen den Typ strukturell.
 */
export interface CreditSchedule extends CreditRule {
  active: boolean;
  /** YYYY-MM-DD — die Zäsur; jede Einstellungs-Änderung setzt sie auf heute. */
  startDate: string;
  amountCents: number;
  history?: ClosedCreditPeriod[];
  carried?: CarriedCredit[];
}

export interface ScheduledCredit {
  id: string;
  date: string;
  amountCents: number;
}

// 4456h: the credit rules (the dates of a rule, the credits a schedule carries,
// closing it, its root, lifting and uniting `carried`, the merge of a received
// schedule, the shape of a history, the credit id) are card 11's part `credit`
// in the core (`core/src/cards/circle/credit_face.rs` over `credit.rs`, cards
// module). The web answers `Date.parse` of a day the core does not read and
// `localeCompare`; the caller's ids are put where the core marks them.
interface CreditNeed { key: string; fn: string; args: (string | null)[] }
const CREDIT_ID_FOR = "\u0000idFor";
function creditAsk<T>(q: string, args: Record<string, unknown>): T {
  const texts: Record<string, string> = {};
  for (const [k, v] of Object.entries(args)) if (v !== undefined) texts[k] = JSON.stringify(v);
  const answers: Record<string, unknown> = {};
  for (;;) {
    let out: T | { need: CreditNeed[] };
    try {
      out = queryCard<T | { need: CreditNeed[] }>(CoreCard.Circle, { credit: { q, ...texts, answers } });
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
      } else {
        throw new Error(`credit: the core asked ${n.fn}`);
      }
    }
  }
}

export function isCalendarDate(v: unknown): v is string {
  return creditAsk<boolean>("calendarDate", { v });
}


export function creditDatesBetween(rule: CreditRule, from: string, until: string): string[] {
  return JSON.parse(creditAsk<string>("datesBetween", { rule, from, until })) as string[];
}

export function computeDueCreditDates(config: CreditSchedule, today: string): string[] {
  return JSON.parse(creditAsk<string>("dueDates", { config, today })) as string[];
}

export function scheduledCredits(
  schedule: CreditSchedule,
  idFor: (date: string) => string,
  today: string,
): ScheduledCredit[] {
  const list = JSON.parse(creditAsk<string>("scheduled", { schedule, today })) as ScheduledCredit[];
  return list.map((c) => (c.id === CREDIT_ID_FOR ? { id: idFor(c.date), date: c.date, amountCents: c.amountCents } : c));
}

export function closeCreditSchedule(
  prev: CreditSchedule,
  today: string,
  legacy: CarriedCredit[],
): { history: ClosedCreditPeriod[]; carried: CarriedCredit[] } {
  const out = creditAsk<{ history: string; carried: string }>("close", { prev, today, legacy });
  return { history: JSON.parse(out.history) as ClosedCreditPeriod[], carried: JSON.parse(out.carried) as CarriedCredit[] };
}

export function creditHistoryRoot(schedule: CreditSchedule): string {
  const root = creditAsk<string | null>("historyRoot", { schedule });
  return (root === null ? undefined : JSON.parse(root)) as string;
}

export function startAfterHistory(history: ClosedCreditPeriod[], today: string): string {
  return JSON.parse(creditAsk<string>("startAfter", { history, today })) as string;
}

export function legacyCarriedCredits(
  stored: { id: string; kind: string; date: string; amountCents: number }[],
  root: string,
): CarriedCredit[] {
  return JSON.parse(creditAsk<string>("legacyCarried", { stored, root })) as CarriedCredit[];
}

export function mergeCarriedCredits(a: CarriedCredit[], b: CarriedCredit[]): CarriedCredit[] {
  return JSON.parse(creditAsk<string>("mergeCarried", { a, b })) as CarriedCredit[];
}

export function mergeIncomingSchedule<T extends CreditSchedule & { updatedAt: string }>(local: T | undefined, remote: T): T | null {
  const out = creditAsk<string | null>("mergeIncoming", { local, remote, now: Date.now() });
  return out === null ? null : (JSON.parse(out) as T);
}

export function isValidCreditHistory(
  c: { history?: unknown; carried?: unknown; startDate?: unknown },
  carriedPrefix: string,
): boolean {
  return creditAsk<boolean>("validHistory", { c, prefix: carriedPrefix });
}

export function creditIdFor(childId: string, date: string): string {
  return creditAsk<string>("creditId", { child: childId, date });
}
