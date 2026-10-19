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
 */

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

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day in `YYYY-MM-DD`. */
export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = ISO_DAY.exec(s);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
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

function cleanText(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().slice(0, ABSENCE_TEXT_MAX) : "";
}

function cleanIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const v of raw) if (typeof v === "string" && v && v.length <= 200) out.add(v);
  return [...out];
}

export function cleanAudience(raw: unknown): AbsenceAudience {
  if (!raw || typeof raw !== "object") return { ...AUDIENCE_ALL };
  const r = raw as Record<string, unknown>;
  const mode: AbsenceAudienceMode = r.mode === "only" || r.mode === "except" ? r.mode : "all";
  return { mode, lists: cleanIds(r.lists), contacts: cleanIds(r.contacts) };
}

/** My own entries out of the stored profile — garbage dropped, never thrown. */
export function readOwnAbsences(raw: unknown): OwnAbsence[] {
  if (!Array.isArray(raw)) return [];
  const out: OwnAbsence[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const x = e as Record<string, unknown>;
    if (typeof x.id !== "string" || !x.id || !isIsoDay(x.from) || !isIsoDay(x.until) || x.until < x.from) continue;
    out.push({ id: x.id, from: x.from, until: x.until, text: cleanText(x.text), audience: cleanAudience(x.audience) });
    if (out.length >= ABSENCE_MAX_ENTRIES) break;
  }
  return out;
}

/**
 * What a contact sent — checked before it is stored. Raw from the other
 * device: a broken date would otherwise run into a wrong day at display.
 * `undefined` when nothing usable is left (the field then falls away, which
 * is also how an absence is withdrawn: the next share without it).
 */
export function sanitizeSharedAbsences(raw: unknown): SharedAbsence[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SharedAbsence[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const x = e as Record<string, unknown>;
    if (typeof x.id !== "string" || !x.id || x.id.length > 200) continue;
    if (!isIsoDay(x.from) || !isIsoDay(x.until) || x.until < x.from) continue;
    const text = cleanText(x.text);
    out.push({ id: x.id, from: x.from, until: x.until, ...(text ? { text } : {}) });
    if (out.length >= ABSENCE_MAX_ENTRIES) break;
  }
  return out.length ? out : undefined;
}

/**
 * Does this audience include the contact? `categories` are the contact's lists
 * (Menschen Reiter). Blocked is decided by the caller — a blocked contact is
 * outside every audience.
 */
export function audienceIncludes(audience: AbsenceAudience, deviceId: string, categories: readonly string[]): boolean {
  if (audience.mode === "all") return true;
  const named = audience.contacts.includes(deviceId) || categories.some((c) => audience.lists.includes(c));
  return audience.mode === "only" ? named : !named;
}

/**
 * The entries this contact gets from me today: not ended, audience includes
 * him. The audience stays behind; only dates and text go.
 */
export function absencesForRecipient(
  own: readonly OwnAbsence[],
  deviceId: string,
  categories: readonly string[],
  today: string,
): SharedAbsence[] {
  return own
    .filter((a) => a.until >= today && audienceIncludes(a.audience, deviceId, categories))
    .map((a) => ({ id: a.id, from: a.from, until: a.until, ...(a.text ? { text: a.text } : {}) }));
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
  if (!list?.length) return null;
  const open = list.filter((a) => a.until >= today).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const running = open.find((a) => a.from <= today);
  if (running) return { absence: running, running: true };
  return open[0] ? { absence: open[0], running: false } : null;
}

/**
 * How long the absence holds a sending whose 7-day clock ends at `triesUntil`
 * (column `expiry.absence`, cover sheet 1827): to the end of the last day of an
 * absence that has begun by then and is not over yet. Absences that follow one
 * another without a gap chain. `null` = no hold, the clock stands.
 *
 * The rule from the draft: „Nachrichten an den Abwesenden bleiben liegen,
 * solange sie gilt" — and only at contacts who have it (**P9**: the others see
 * the same seven days as with anyone).
 */
export function absenceHoldUntil(list: readonly SharedAbsence[] | undefined, triesUntil: number): number | null {
  if (!list?.length) return null;
  let until = triesUntil;
  let held = false;
  // At most one pass per entry: each pass either extends or stops.
  for (let i = 0; i <= list.length; i++) {
    let next = until;
    for (const a of list) {
      const end = dayEndMs(a.until);
      if (dayStartMs(a.from) <= until && end > next) next = end;
    }
    if (next === until) break;
    until = next;
    held = true;
  }
  return held ? until : null;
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
