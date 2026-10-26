/**
 * The border to card 5's rules in the core (N2, 3642 card 5 part 1): the
 * occurrence model — recurrence (`rrule.ts`), series editing
 * (`rrule-split.ts`) and day spans (`event-span.ts`) — runs in the cards
 * module (`core/src/cards/day/`). This file is the one way the three adapters
 * ask it.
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
import { CoreCard, queryCard } from '@/app/lib/core/app-core';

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
const SPAN_FIELDS = ['date', 'startTime', 'duration', 'endDate', 'customDurationMinutes', 'spanMode', 'rrule', 'exdates', 'skipDays'] as const;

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

/** One question to a part of card 5 in the core; its answer. */
export function askDay<T>(part: 'rrule' | 'series' | 'span', q: string, args: Record<string, unknown>): T {
  let text: string;
  try {
    text = queryCard<string>(CoreCard.Day, { [part]: { q, args: dayText(args) } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf('TypeError: ');
    if (at >= 0) throw new TypeError(msg.slice(at + 'TypeError: '.length));
    throw err;
  }
  return (dayValue(JSON.parse(text)) as { v?: T }).v as T;
}
