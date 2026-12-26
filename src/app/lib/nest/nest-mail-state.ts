/**
 * 6590 (designer order 6590g, Aras Q1809–Q1812): does my own Nest take mail
 * for me — as THIS device knows it from its mail rounds (`nest-sync-bridge.ts`
 * `takeMailAll`, `takeNestMail`). Before, Aras' re-paired Nest stood „online"
 * under Geräte while no round ever asked it for mail and his contacts knew no
 * Nest card of his; nothing told him.
 *
 * Per own Nest (by its device id) this device keeps: when a mail round last
 * reached it (`okAt`), since when rounds fail (`failSince`), whether the Nest
 * refuses this device (401), and whether this device has no Nest card to give
 * its contacts (`card`). The Nest page shows it as the row „Post"; a
 * disturbance is a reason of the box „Braucht deine Aufmerksamkeit" (first,
 * own key per state), so it rides the notice, the Wolke card line and the
 * Geräte row like the box's other reasons. „Not reached" counts only after
 * {@link NEST_MAIL_OFF_AFTER_MS}; refused and card missing at once. Why the
 * card is missing stays in the diag report („nest card not signed reason=…").
 *
 * Device-only (it says what THIS device does), never a guest place.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

/** 30 minutes: a short restart of the Nest does not show (Aras Q1812). */
export const NEST_MAIL_OFF_AFTER_MS = 30 * 60_000;
/** A round that reached the Nest is written down at most this often (the rounds run every minute). */
const OK_WRITE_EVERY_MS = 5 * 60_000;

export const NEST_MAIL_STATE_EVENT = "aregoland-nest-mail-state";

const STATE_KEY = localKey("aregoland_nest_mail_state", {
  stays: "device",
  why: "Ob dieses Gerät bei seinem eigenen Nest Post abholt (letzte Runde, seit wann gestört, abgewiesen, keine Nest-Karte) — sagt nur, was DIESES Gerät tut.",
});

/** What this device knows of one Nest's mail. */
export interface NestMailRecord {
  okAt: number | null;
  failSince: number | null;
  refused: boolean;
  card: boolean;
  /** 6632: since when every round reached it (absent while rounds fail, and in a record from before). */
  okSince?: number;
}

/** The row's and the box's view. */
export type NestMailView =
  | { kind: "taking"; okAt: number }
  | { kind: "off"; since: number }
  | { kind: "refused" }
  | { kind: "nocard" };

const hex = (id: string) => id.replace(/^AC-/i, "").replace(/-/g, "").toUpperCase();

function readAll(): Record<string, NestMailRecord> {
  try {
    const v = JSON.parse(readLocal(STATE_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, NestMailRecord> : {};
  } catch {
    return {};
  }
}

function put(id: string, next: NestMailRecord, prev: NestMailRecord | undefined): void {
  const all = readAll();
  all[hex(id)] = next;
  writeLocal(STATE_KEY, JSON.stringify(all));
  const changed = !prev || prev.refused !== next.refused || prev.card !== next.card
    || (prev.failSince === null) !== (next.failSince === null) || (prev.okAt === null) !== (next.okAt === null);
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new CustomEvent(NEST_MAIL_STATE_EVENT, { detail: { nestId: id, changed } })); } catch { /* SSR/tests */ }
  }
}

/** This Nest's record, or null when no round of this device ever ended at it. */
export function readNestMail(nestId: string | null | undefined): NestMailRecord | null {
  if (!nestId) return null;
  return readAll()[hex(nestId)] ?? null;
}

/**
 * A mail round at this Nest ended: `ok` = the Nest answered the mail list,
 * `off` = it was not reached (or answered with an error), `refused` = 401.
 */
export function noteNestMailRound(nestId: string | null | undefined, outcome: "ok" | "off" | "refused", now = Date.now()): void {
  if (!nestId) return;
  const prev = readNestMail(nestId) ?? undefined;
  const base: NestMailRecord = prev ?? { okAt: null, failSince: null, refused: false, card: false };
  let next: NestMailRecord;
  if (outcome === "ok") {
    if (prev && !prev.refused && prev.failSince === null && prev.okAt !== null && now - prev.okAt < OK_WRITE_EVERY_MS) return;
    const steady = base.failSince === null && !base.refused ? base.okSince : undefined;
    next = { ...base, okAt: now, failSince: null, refused: false, okSince: steady ?? now };
  } else {
    const { okSince: _ended, ...kept } = base;
    void _ended;
    next = { ...kept, failSince: base.failSince ?? now, refused: outcome === "refused" };
    if (prev && prev.failSince === next.failSince && prev.refused === next.refused) return;
  }
  put(nestId, next, prev);
}

/** After a round that reached the Nest: does this device have no Nest card to give its contacts? */
export function noteNestMailCard(nestId: string | null | undefined, missing: boolean): void {
  if (!nestId) return;
  const prev = readNestMail(nestId) ?? undefined;
  if (prev && prev.card === missing) return;
  put(nestId, { ...(prev ?? { okAt: null, failSince: null, refused: false }), card: missing }, prev);
}

/**
 * 6632: which of my Nests may keep my Nest card while `answering` answers a
 * mail round — `ids` without those whose rounds have failed for
 * {@link NEST_MAIL_OFF_AFTER_MS}. A dead Nest that still stands in the account
 * (wiped, broken, replaced by a new one) kept the card for good: contacts went
 * on handing their mail to it while the new Nest stood ready. Only when
 * `answering` itself has been reached without a break for as long: after this
 * device was off the net every Nest looks failed, and the card must not move
 * to whichever is asked first.
 */
export function nestsKeepingCard(
  ids: readonly string[], answering: string, now = Date.now(),
  read: (id: string) => NestMailRecord | null = readNestMail,
): string[] {
  const okSince = read(answering)?.okSince;
  if (okSince === undefined || now - okSince < NEST_MAIL_OFF_AFTER_MS) return [...ids];
  return ids.filter((id) => {
    const failSince = hex(id) === hex(answering) ? null : read(id)?.failSince ?? null;
    return failSince === null || now - failSince < NEST_MAIL_OFF_AFTER_MS;
  });
}

/** The view of one record: refused, then not reached (after 30 min), then card missing, else taking. */
export function nestMailView(rec: NestMailRecord | null, now = Date.now()): NestMailView | null {
  if (!rec) return null;
  if (rec.refused) return { kind: "refused" };
  if (rec.failSince !== null && now - rec.failSince >= NEST_MAIL_OFF_AFTER_MS) return { kind: "off", since: rec.failSince };
  if (rec.card) return { kind: "nocard" };
  if (rec.okAt !== null) return { kind: "taking", okAt: rec.okAt };
  return null;
}

type TFn = (key: string, opts?: Record<string, unknown>) => string;

/** „30 Minuten" / „2 Stunden" / „einem Tag" — how long a disturbance stands. */
export function nestMailSinceText(since: number, t: TFn, now = Date.now()): string {
  const min = Math.max(1, Math.floor((now - since) / 60_000));
  if (min < 60) return t("cloud.nestPage.mailForMinutes", { count: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t("cloud.nestPage.mailForHours", { count: h });
  return t("cloud.nestPage.mailForDays", { count: Math.floor(h / 24) });
}

/**
 * The box's mail reason (first in the box), own key per state so a new state
 * comes back after „Ausblenden": `mail:off`, `mail:refused`, `mail:nocard`.
 */
export function nestMailReasons(view: NestMailView | null, t: TFn, now = Date.now()): { key: string; text: string }[] {
  if (!view) return [];
  if (view.kind === "refused") return [{ key: "mail:refused", text: t("cloud.nestPage.mailReasonRefused") }];
  if (view.kind === "off") return [{ key: "mail:off", text: t("cloud.nestPage.mailReasonOff", { since: nestMailSinceText(view.since, t, now) }) }];
  if (view.kind === "nocard") return [{ key: "mail:nocard", text: t("cloud.nestPage.mailReasonNoCard") }];
  return [];
}
