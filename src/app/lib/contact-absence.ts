/**
 * The absence a person enters in Mein Profil and shows to chosen contacts
 * (cover sheet 1827, Aras' go 1827y; draft `Abwesenheit-1827.html`).
 *
 * WHAT TRAVELS AND HOW. An absence is part of the own profile (`aregoland_profile`,
 * field `absences`) and goes out with it: to my own devices over the profile pot,
 * to each contact inside the per-recipient `profile_share` (`buildMyProfileShare`).
 * There is no second way and no server copy (**S2**). A contact gets only the
 * entries whose audience includes him — the audience itself never leaves the
 * device, so nobody learns who else sees it (**P9**). A blocked contact gets
 * nothing, ever (**P16** card 0.1.110).
 *
 * WHAT IT DOES AT THE CONTACT. Shown before the first day, gone by itself after
 * the last; several → the running one, else the next ({@link pickShownAbsence}).
 * And it holds the 7-day expiry of what the contact sends me while it lasts —
 * that exception is a column of the delivery table (`expiry.absence`,
 * `delivery-pipeline.ts`), read through {@link absenceHoldUntil}.
 *
 * This file is pure: no storage, no imports from the big lib cycle. The
 * lookups that read storage stand in `contact-absence-store.ts`.
 *
 * 4458g: the rules run in the core (card 4, part `absence`,
 * `core/src/cards/people/absence.rs`, start module): which day exists, my
 * entries and what a contact sent read and checked, the audience, what a
 * contact gets and sees, the hold. This file keeps the device's zone (a day's
 * local midnights in ms, which the hold is handed), the formatting (`Intl`)
 * and a new entry's random id; values cross as JSON text.
 */
import { peopleAsk } from "@/app/lib/core/people-core";

function ask<T>(q: string, args: Record<string, unknown>): T {
  return peopleAsk<T>("absence", { q, ...args });
}

/** A value as it crosses: JSON text, `undefined` as `null`. */
function j(v: unknown): string {
  return JSON.stringify(v === undefined ? null : v) ?? "null";
}

/** The longest text an absence carries (draft: „bis 80 Zeichen"). */
export const ABSENCE_TEXT_MAX = 80;
/** More entries than this are not stored or accepted — a bound, not a design number. */
export const ABSENCE_MAX_ENTRIES = 20;

export type AbsenceAudienceMode = "all" | "only" | "except";

/**
 * Who among my contacts gets it (building block 0.1.110). With `only` a list
 * or contact named here sees it; with `except` it does not.
 */
export interface AbsenceAudience {
  mode: AbsenceAudienceMode;
  /** Contact categories — the Reiter of Menschen („Zu Liste hinzufügen"). */
  lists: string[];
  /** Device ids of single contacts. */
  contacts: string[];
}

/** One absence as I store it in my own profile. */
export interface OwnAbsence {
  id: string;
  /** First day, `YYYY-MM-DD` (local). */
  from: string;
  /** Last day, `YYYY-MM-DD` (local), inclusive. */
  until: string;
  text: string;
  audience: AbsenceAudience;
}

/** One absence as a contact receives it — without the audience (**P9**). */
export interface SharedAbsence {
  id: string;
  from: string;
  until: string;
  text?: string;
}

export const AUDIENCE_ALL: AbsenceAudience = { mode: "all", lists: [], contacts: [] };

/** A real calendar day in `YYYY-MM-DD` (a year below 100 is none: `Date` reads it as 19xx). */
export function isIsoDay(s: unknown): s is string {
  return ask<boolean>("isDay", { s: j(s) });
}

/** Local midnight at the start of the day, ms. */
export function dayStartMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Local midnight at the END of the day (start of the next one), ms. */
export function dayEndMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d + 1).getTime();
}

export function cleanAudience(raw: unknown): AbsenceAudience {
  return JSON.parse(ask<string>("cleanAudience", { raw: j(raw) })) as AbsenceAudience;
}

/** My own entries out of the stored profile — garbage dropped, never thrown. */
export function readOwnAbsences(raw: unknown): OwnAbsence[] {
  return JSON.parse(ask<string>("readOwn", { raw: j(raw) })) as OwnAbsence[];
}

/**
 * What a contact sent — checked before it is stored. `undefined` when
 * nothing usable is left (the field then falls away, which is also how an
 * absence is withdrawn: the next share without it).
 */
export function sanitizeSharedAbsences(raw: unknown): SharedAbsence[] | undefined {
  return (JSON.parse(ask<string>("sanitize", { raw: j(raw) })) as SharedAbsence[] | null) ?? undefined;
}

/**
 * Does this audience include the contact? `categories` are the contact's lists
 * (Menschen Reiter). Blocked is decided by the caller.
 */
export function audienceIncludes(audience: AbsenceAudience, deviceId: string, categories: readonly string[]): boolean {
  return ask<boolean>("includes", { audience: j(audience), deviceId, categories: j(categories) });
}

/** The entries this contact gets from me today: not ended, audience includes him; the audience stays behind. */
export function absencesForRecipient(
  own: readonly OwnAbsence[],
  deviceId: string,
  categories: readonly string[],
  today: string,
): SharedAbsence[] {
  return JSON.parse(ask<string>("forRecipient", { own: j(own), deviceId, categories: j(categories), today })) as SharedAbsence[];
}

export interface ShownAbsence {
  absence: SharedAbsence;
  /** `true` while it runs (first day reached), `false` before. */
  running: boolean;
}

/**
 * What the contact sees: the running one, else the next. Ended entries are
 * gone by themselves — at display, not by a clean-up.
 */
export function pickShownAbsence(list: readonly SharedAbsence[] | undefined, today: string): ShownAbsence | null {
  return JSON.parse(ask<string>("pick", { list: j(list), today })) as ShownAbsence | null;
}

/**
 * How long the absence holds a sending whose 7-day clock ends at `triesUntil`
 * (column `expiry.absence`, cover sheet 1827): to the end of the last day of an
 * absence that has begun by then and is not over yet, chained without a gap.
 * `null` = no hold. The core is handed each entry's local day bounds in ms.
 */
export function absenceHoldUntil(list: readonly SharedAbsence[] | undefined, triesUntil: number): number | null {
  const days = (list ?? []).map((a) => [dayStartMs(a.from), dayEndMs(a.until)]);
  return ask<number | null>("hold", { days, triesUntil });
}

/** „18.10." — day and month in the app language (the draft's short form). */
export function formatAbsenceDay(iso: string, lang: string | undefined): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang || undefined, { day: "numeric", month: "numeric" });
}

/** „31.10.2026" — with the year, for the entry in Mein Profil. */
export function formatAbsenceDate(iso: string, lang: string | undefined): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang || undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** A fresh entry id — random, never derived from the dates (two entries may share them). */
export function newAbsenceId(): string {
  return `abs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
