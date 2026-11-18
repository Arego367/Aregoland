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
 *
 * 4458g: the rules run in the core (card 4, part `absence`): which snapshot
 * of a person wins, the shown and running absence, the hidden line, what a
 * block takes. This file reads the stores of other cards (the profile, the
 * shared profiles), hands in the delivery index's devices, `Date.parse` of
 * the stamps and today's date, and writes the cleared snapshots.
 */

import { localKey, readLocal } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { todayLocal } from "@/app/lib/calendar-grid";
import { PROFILE_KEY } from "@/app/lib/own-profile-sync";
import { loadSharedContactProfiles, saveSharedContactProfile, getSharedContactProfile } from "@/app/lib/shared-contact-profiles";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import {
  pickShownAbsence,
  readOwnAbsences,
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
  // The newest snapshot that carries the field wins (the core's rule); `at` as `Date.parse` reads it.
  const snaps = devices.map((id) => {
    const p = all[id];
    return p ? { at: Date.parse(p.updatedAt) || 0, absences: (p as { absences?: unknown }).absences ?? null } : null;
  });
  return JSON.parse(peopleAsk<string>("absence", { q: "ofPerson", snaps: JSON.stringify(snaps) })) as SharedAbsence[];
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
  return JSON.parse(peopleAsk<string>("absence", { q: "absentToday", list: JSON.stringify(absencesOfPerson(deviceId)), today })) as ShownAbsence | null;
}

/** Was the line above this contact's chat hidden today? */
export function isAbsenceLineHiddenToday(deviceId: string, today: string = todayLocal()): boolean {
  return peopleAsk<boolean>("absence", { q: "hidden", deviceId, today });
}

/** „Hinweis ausblenden": hidden for today; the past days' marks are dropped. */
export function hideAbsenceLineToday(deviceId: string, today: string = todayLocal()): void {
  peopleAct("absence", { op: "hide", deviceId, today });
}

/**
 * The contact has blocked me (the No of the pair-room join): his absence goes
 * from this device with it. It would otherwise hold my sendings to him past
 * their end — and a blocked contact never gets anything of the other (0.1.110).
 * The core says which snapshots go again and with which stamp (the same + 1 ms:
 * LWW lets the cleared one win, and the contact's next real share still wins).
 */
export function forgetAbsenceOf(deviceId: string): void {
  let devices: string[] = [deviceId];
  try { devices = buildDeliveryIndex().devicesOf(deviceId); } catch { /* the device alone */ }
  const snaps = devices.map((id) => {
    const p = getSharedContactProfile(id);
    return { id, has: !!p && !!(p as { absences?: unknown }).absences, at: p ? Date.parse(p.updatedAt) || 0 : 0 };
  });
  for (const [id, at] of peopleAsk<[string, string][]>("absence", { q: "forgetPlan", snaps: JSON.stringify(snaps) })) {
    const p = getSharedContactProfile(id);
    if (!p) continue;
    const { updatedAt: _stamp, absences: _gone, ...rest } = p as typeof p & { absences?: unknown };
    void _stamp; void _gone;
    saveSharedContactProfile(id, rest, at);
  }
}
