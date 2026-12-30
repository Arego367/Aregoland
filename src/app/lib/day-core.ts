/**
 * The border to card 5's rules in the core (N2, 3642 card 5 part 1): the
 * occurrence model — recurrence (`rrule.ts`), series editing
 * (`rrule-split.ts`) and day spans (`event-span.ts`) — runs in the cards
 * module (`core/src/cards/day/`). This file is the one way the three adapters
 * ask it. Since 3897a the event store and the day frame too: the own
 * appointments (`calendar-events-store.ts`), the labels, the counter-proposal
 * inbox and whether a proposal applies, Settings → Alltag (`day-layout.ts`),
 * the „Tage" view and the widget filter, the rolling days, the cancelled
 * appointment's entry and the probe's count lines — questions through
 * {@link askDay}, writes through {@link actDay}. Since 4021 the reminder
 * plan's rules (part `reminders`, questions only — the plan's database stays
 * on the web). Since 4022 the .ics reader, import and export (part `ics`).
 * Since 4023 the receive check of the day packets (part `wire`). Since 4024
 * a room task's entry in the own calendar, its colour and its ids (part
 * `rooms`). Since 4098 the received invitations, the calendar send queue's
 * rules and the shield (part `invitations`). Since 4026 a Haus's absence
 * state (part `absence`). Since 4099 the send queue of invited tasks and
 * lists, their rebuilt packets and the receivers' checks (part
 * `taskinvites`). Since 4100 card 5 between the own devices and the shared
 * appointments' resync (part `sync`, through {@link callSync}). Since 4027
 * the birthdays (part `birthdays`), the end of the in-app calendar
 * subscriptions (part `subs`) and the home screen widget's days (part
 * `widget`, asked in the tasks' session).
 *
 * **Values cross as JSON text, exactly.** The arguments go as ONE text
 * (`args`) and the answer comes back as one text `{"v": …}`. Two things
 * JSON alone would lose are marked: a member or value that is `undefined`
 * becomes `{"\u0000u":1}` — so a record keeps the place of a member that
 * holds `undefined` (a later `{...rec, exdates: […]}` fills that place, not
 * the end, and the stored bytes depend on it) — and a number JSON has no
 * word for (NaN, ±Infinity) becomes `{"\u0000n":"NaN"}`. Strings keep lone
 * surrogates (`JSON.stringify` escapes them, the core's reader keeps them).
 *
 * A `TypeError` the web code threw on a broken value (a date that is no
 * string, an rrule that is a number) is thrown as a `TypeError` here too.
 * Before the cards module stands a call throws `CoreNotReady` (card 0.134.5)
 * — the callers outside the Day screen wait for it (`whenCards()`).
 */
import { actCard, cardsReady, CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';

const UNDEF = '\u0000u';
const NUM = '\u0000n';

/** The text the core reads: `undefined` and non-finite numbers marked. */
export function dayText(value: unknown): string {
  return JSON.stringify(value, (_k, x: unknown) =>
    x === undefined ? { [UNDEF]: 1 } : typeof x === 'number' && !Number.isFinite(x) ? { [NUM]: String(x) } : x,
  );
}

/** A value read back from the core's text: the marks turned back. */
export function dayValue(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(dayValue);
  if (x === null || typeof x !== 'object') return x;
  const keys = Object.keys(x);
  if (keys.length === 1 && keys[0] === UNDEF) return undefined;
  if (keys.length === 1 && keys[0] === NUM) return Number((x as Record<string, unknown>)[NUM]);
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = dayValue((x as Record<string, unknown>)[k]);
    // An own `__proto__` member (JSON.parse makes one) stays a member.
    if (k === '__proto__') Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true });
    else out[k] = v;
  }
  return out;
}

/** The members of an appointment the span and recurrence rules read. */
const SPAN_FIELDS = ['date', 'startTime', 'duration', 'endDate', 'customDurationMinutes', 'spanMode', 'rrule', 'exdates', 'skipDays', 'pastCut'] as const;

/**
 * Only what the rules read of an appointment (the rest — invitees, notes —
 * need not cross for every day piece); members that are `undefined` stay
 * out. Used where nothing of the record is written back.
 */
export function spanFields(ev: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of SPAN_FIELDS) {
    const v = (ev as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** The parts of card 5 in the core. */
export type DayPart = 'rrule' | 'series' | 'span' | 'events' | 'labels' | 'alt' | 'layout' | 'days' | 'grid' | 'frame' | 'tasks' | 'reminders' | 'ics' | 'wire' | 'rooms' | 'bookings' | 'blocks' | 'invitations' | 'absence' | 'taskinvites' | 'sync' | 'birthdays' | 'subs' | 'widget' | 'choices' | 'triggers' | 'weekPlan';

function answered<T>(call: () => string): T {
  let text: string;
  try {
    text = call();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf('TypeError: ');
    if (at >= 0) throw new TypeError(msg.slice(at + 'TypeError: '.length));
    throw err;
  }
  return (dayValue(JSON.parse(text)) as { v?: T }).v as T;
}

/** One question to a part of card 5 in the core; its answer. */
export function askDay<T>(part: DayPart, q: string, args: Record<string, unknown>): T {
  return answered<T>(() => queryCard<string>(CoreCard.Day, { [part]: { q, args: dayText(args) } }));
}

/**
 * One write of a part of card 5 in the core (3897a); its answer. Before the
 * cards module stands it throws `CoreNotReady` — never an empty answer, so a
 * reader that writes back cannot write a list it did not read.
 */
export function actDay<T>(part: DayPart, q: string, args: Record<string, unknown>): T {
  return answered<T>(() => actCard<string>(CoreCard.Day, { [part]: { q, args: dayText(args) } }));
}

/** What part `sync` asks the platform (4100): `Date.parse` of a text, a device of a person's account. */
type SyncNeed = { parses: string[]; provens: Array<[string, string]> };

/** What the web does around part `sync`'s store writes, in order (4100). */
export type SyncEffect =
  | { e: 'changed'; pot: string }
  | { e: 'tombClear'; pot: string; id: string }
  | { e: 'upsert'; pot: string; rec: unknown }
  | { e: 'unreadable'; key: string; chars: number };

/**
 * One call of part `sync` (4100), the platform's answers given until it stops
 * asking: `Date.parse` of a text that is not the `toISOString` form, and —
 * through `prove` — whether a device belongs to a person's account (card 4;
 * without `prove`, no). The answers go as lists, never as an object a text
 * like `__proto__` could not be a member of. Returns the web answer and the
 * effects for the caller to replay.
 */
export function callSync<T>(act: boolean, q: string, args: Record<string, unknown>, prove?: (id: string, of: string) => boolean): { ret: T; fx: SyncEffect[] } {
  const parses: Array<[string, number | null]> = [];
  const provens: Array<[string, string, boolean]> = [];
  for (;;) {
    const done = (act ? actDay : askDay)<{ need: SyncNeed } | { ret: T; fx: SyncEffect[] }>('sync', q, { ...args, facts: { parses, provens } });
    if (!('need' in done)) return done;
    const before = parses.length + provens.length;
    for (const t of done.need.parses) {
      if (parses.some(([x]) => x === t)) continue;
      const ms = Date.parse(t);
      parses.push([t, Number.isNaN(ms) ? null : ms]);
    }
    for (const [id, of] of done.need.provens) {
      if (provens.some(([a, b]) => a === id && b === of)) continue;
      provens.push([id, of, prove ? prove(id, of) : false]);
    }
    // An ask that repeats an answered one would never end.
    if (parses.length + provens.length === before) throw new Error(`day sync ${q}: asked again what it was told`);
  }
}

/**
 * A pot's received upsert that runs on the core (4100): before the cards
 * module stands it waits for it — the sync engine takes a promise.
 */
export function afterCards<T>(apply: (item: T) => boolean): (item: T) => Promise<boolean> {
  return async (item) => {
    await whenCards();
    return apply(item);
  };
}

/**
 * A pot's received removal that runs on the core (4100). The engine asks
 * without waiting and has laid the deletion note already: before the cards
 * module stands the record goes once it does, and the removal counts as
 * done — the note keeps it out meanwhile.
 */
export function removeAfterCards(remove: (id: string) => boolean): (id: string) => boolean {
  return (id) => {
    if (cardsReady()) return remove(id);
    void whenCards().then(() => remove(id)).catch((err: unknown) => console.warn('[day] a received removal failed', err));
    return true;
  };
}
