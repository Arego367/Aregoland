/**
 * 3642bh: the notification rules run in the core (card 0, part `notif`,
 * `core/src/cards/app/notif.rs`): the switches (`notif-settings.ts`), what a
 * notification shows (`notif-content.ts`), the quiet hours (`quiet-hours.ts`)
 * and the foreground gate (`notif-gate.ts`). Those files are adapters; this
 * is their one way into the core.
 *
 * Readers answer the TEXT `JSON.stringify` gave of the old reader's object,
 * parsed here — member order included, because callers spread a loaded
 * record and save it back.
 */
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

/** One question to the core's notification rules. */
export function notifAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { notif: question });
}

/** One notification action in the core (each writes one record). */
export function notifAct(action: Record<string, unknown>): void {
  actCard(CoreCard.App, { notif: action });
}

/**
 * The local wall clock a quiet-hours question is asked at — the platform's
 * reading (the core has no time-zone rules): `getDay()` (0 = Sunday) and the
 * minute of the day. An invalid date sends `null` (NaN), as JSON writes it.
 */
export function localAt(now: Date): { day: number; minute: number } {
  return { day: now.getDay(), minute: now.getHours() * 60 + now.getMinutes() };
}

interface NotifDefaults {
  settings: string;
  content: string;
  quiet: string;
}

let defaults: NotifDefaults | null = null;

/** The core's default records as text (asked once, on first use). */
export function notifDefaults(): NotifDefaults {
  return (defaults ??= notifAsk<NotifDefaults>({ q: "defaults" }));
}

/**
 * A default record read lazily from the core: nothing may call the core while
 * modules load (boot starts it before the app's code, card 0.134). Reads,
 * spreads and `JSON.stringify` see the record as it was a plain constant.
 */
export function lazyRecord<T extends object>(load: () => T): T {
  let value: T | null = null;
  const the = (): T => (value ??= load());
  return new Proxy({} as T, {
    get: (_t, k) => Reflect.get(the(), k),
    has: (_t, k) => Reflect.has(the(), k),
    ownKeys: () => Reflect.ownKeys(the()),
    getOwnPropertyDescriptor: (_t, k) => {
      const d = Reflect.getOwnPropertyDescriptor(the(), k);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}
