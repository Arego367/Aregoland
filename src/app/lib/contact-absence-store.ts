/**
 * Where the absences live on this device (cover sheet 1827) — the reading side
 * of `contact-absence.ts`.
 *
 *  - **Mine** stand in my own profile (`aregoland_profile`, field `absences`),
 *    which travels to my own devices over the profile pot.
 *  - **A contact's** stand in what he shared with me (`profile_share`, stored
 *    per device in the shared-profile store). A person with several devices
 *    shares from each; the newest snapshot that carries the field wins.
 *  - **„Hinweis ausblenden"** at the top of a chat is one day on this device
 *    ({@link ABSENCE_LINE_HIDDEN_KEY}).
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { todayLocal } from "@/app/lib/calendar-grid";
import { PROFILE_KEY } from "@/app/lib/own-profile-sync";
import { loadSharedContactProfiles, saveSharedContactProfile, getSharedContactProfile } from "@/app/lib/shared-contact-profiles";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import {
  pickShownAbsence,
  readOwnAbsences,
  sanitizeSharedAbsences,
  type OwnAbsence,
  type SharedAbsence,
  type ShownAbsence,
} from "@/app/lib/contact-absence";

/**
 * Contact id → the day on which the line at the top of his chat was hidden.
 * One day only: the next day the line is back (draft 1827).
 */
export const ABSENCE_LINE_HIDDEN_KEY = localKey("aregoland_absence_line_hidden", {
  stays: "device",
  why: "„Hinweis ausblenden“ über einem Chat gilt einen Tag auf dem Gerät, auf dem er getippt wurde; am nächsten Tag steht die Zeile ohnehin wieder da.",
});

/** My own absences, read from the stored profile. */
export function loadOwnAbsences(): OwnAbsence[] {
  try {
    const p = JSON.parse(readLocal(PROFILE_KEY) ?? "{}") as { absences?: unknown };
    return readOwnAbsences(p?.absences);
  } catch {
    return [];
  }
}

/**
 * Every absence a contact shared with me — over all devices of that person
 * this device can prove, newest snapshot first. `[]` when he shared none.
 */
export function absencesOfPerson(
  deviceId: string,
  /** For many lookups in one go: the store and the index read once. */
  ctx?: { all: ReturnType<typeof loadSharedContactProfiles>; devicesOf: (id: string) => string[] },
): SharedAbsence[] {
  if (!deviceId) return [];
  const all = ctx?.all ?? loadSharedContactProfiles();
  let devices: string[] = [deviceId];
  try { devices = ctx ? ctx.devicesOf(deviceId) : buildDeliveryIndex().devicesOf(deviceId); } catch { /* no index yet: the device alone */ }
  let best: { at: number; list: SharedAbsence[] } | null = null;
  for (const id of devices) {
    const p = all[id];
    if (!p) continue;
    const at = Date.parse(p.updatedAt) || 0;
    if (best && best.at >= at) continue;
    best = { at, list: sanitizeSharedAbsences((p as { absences?: unknown }).absences) ?? [] };
  }
  return best?.list ?? [];
}

/** What this contact's absence shows today, or `null`. */
export function shownAbsenceOf(deviceId: string, today: string = todayLocal()): ShownAbsence | null {
  return pickShownAbsence(absencesOfPerson(deviceId), today);
}

/** {@link shownAbsenceOf} for a whole list (Menschen), the store and index read once. */
export function shownAbsencesOf(deviceIds: readonly string[], today: string = todayLocal()): Map<string, ShownAbsence> {
  const out = new Map<string, ShownAbsence>();
  if (deviceIds.length === 0) return out;
  const all = loadSharedContactProfiles();
  let devicesOf: (id: string) => string[] = (id) => [id];
  try { const index = buildDeliveryIndex(); devicesOf = (id) => index.devicesOf(id); } catch { /* the device alone */ }
  for (const id of deviceIds) {
    const shown = pickShownAbsence(absencesOfPerson(id, { all, devicesOf }), today);
    if (shown) out.set(id, shown);
  }
  return out;
}

/** Is the contact absent today (his absence runs)? */
export function isAbsentToday(deviceId: string, today: string = todayLocal()): ShownAbsence | null {
  const shown = shownAbsenceOf(deviceId, today);
  return shown?.running ? shown : null;
}

function readHidden(): Record<string, string> {
  try {
    const raw = JSON.parse(readLocal(ABSENCE_LINE_HIDDEN_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Was the line above this contact's chat hidden today? */
export function isAbsenceLineHiddenToday(deviceId: string, today: string = todayLocal()): boolean {
  return readHidden()[deviceId] === today;
}

/** „Hinweis ausblenden": hidden for today; the past days' marks are dropped. */
export function hideAbsenceLineToday(deviceId: string, today: string = todayLocal()): void {
  const kept: Record<string, string> = {};
  for (const [k, v] of Object.entries(readHidden())) if (v === today) kept[k] = v;
  kept[deviceId] = today;
  writeLocal(ABSENCE_LINE_HIDDEN_KEY, JSON.stringify(kept));
}

/**
 * The contact has blocked me (the No of the pair-room join): his absence goes
 * from this device with it. It would otherwise hold my sendings to him past
 * their end — and a blocked contact never gets anything of the other (0.1.110).
 */
export function forgetAbsenceOf(deviceId: string): void {
  let devices: string[] = [deviceId];
  try { devices = buildDeliveryIndex().devicesOf(deviceId); } catch { /* the device alone */ }
  for (const id of devices) {
    const p = getSharedContactProfile(id);
    if (!p || !(p as { absences?: unknown }).absences) continue;
    const { updatedAt, absences: _gone, ...rest } = p as typeof p & { absences?: unknown };
    void _gone;
    // Same stamp + 1 ms: LWW lets the cleared snapshot win over the one it replaces
    // and over nothing newer — the contact's next real share still wins.
    const at = new Date((Date.parse(updatedAt) || 0) + 1).toISOString();
    saveSharedContactProfile(id, rest, at);
  }
}
