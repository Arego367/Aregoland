/**
 * „Ausgeblendet" — persons and periods this phone no longer shows (1490bw,
 * card 0.1.105, 11.8).
 *
 * „{Name} ausblenden" on someone else's moment hides every moment of that
 * author; „Zeitraum ausblenden" hides every moment of a span of days — own ones
 * included. Hidden moments disappear from the group card, from „Alle Momente"
 * (its filters included) and from „An diesem Tag". Nothing is deleted, nothing
 * is sent: „Nur auf deinem Handy. Niemand erfährt es." The list with „Zeigen"
 * stands on Einstellungen › Kreis › „Ausgeblendet".
 *
 * A view of this phone, so it stays here (like the never-show list of „An
 * diesem Tag").
 */

import { localKey } from "@/app/lib/local-store";
import { circleAct, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

/**
 * Card 11 (4000a): the record, its reader and its writers run in the core
 * (`core/src/cards/circle/moment_view.rs`, cards module); the functions here
 * are adapters. The event and whether a moment is hidden (the local calendar
 * day of an instant — the device's zone) stay here. The key is declared here
 * for the store door (card 0.78).
 */
localKey("aregoland_moments_hidden", {
  stays: "device",
  why: "Welche Personen und Zeiträume die Momente auf diesem Handy ausblenden, ist eine Ansicht dieses Geräts — niemand erfährt es.",
});

/** Fired when the list changes — the Kreis and the settings page read again. */
export const MOMENTS_HIDDEN_EVENT = "aregoland-moments-hidden-changed";

/** A hidden author: the device the moments carry, with the name as shown then. */
export interface HiddenPerson { deviceId: string; name: string }
/** A hidden span of days, both ends included, `YYYY-MM-DD` in local time. */
export interface HiddenPeriod { from: string; to: string }

export interface MomentsHidden {
  people: HiddenPerson[];
  periods: HiddenPeriod[];
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENTS_HIDDEN_EVENT)); } catch { /* noop */ }
}

export function loadMomentsHidden(): MomentsHidden {
  return JSON.parse(circleRead<string>("momentView", { q: "hidden" })) as MomentsHidden;
}

/** A writer's answer: `false` = it lies nowhere (not even on the shelf, 0.48) — the caller says so. */
function written(done: { ok: boolean; told: boolean }): boolean {
  if (done.told) notify();
  return done.ok;
}

/** „{Name} ausblenden". */
export function hideMomentPerson(person: HiddenPerson): boolean {
  return written(circleAct("momentView", { op: "hidePerson", person: jsonOrNull(person) }));
}

/** „Zeitraum ausblenden" — the ends in either order. `false` for a span that is no span. */
export function hideMomentPeriod(a: string, b: string): boolean {
  return written(circleAct("momentView", { op: "hidePeriod", a: jsonOrNull(a), b: jsonOrNull(b) }));
}

/** „Zeigen" on the settings page. */
export function showMomentPerson(deviceId: string): boolean {
  return written(circleAct("momentView", { op: "showPerson", deviceId: jsonOrNull(deviceId) }));
}

export function showMomentPeriod(period: HiddenPeriod): boolean {
  return written(circleAct("momentView", { op: "showPeriod", period: jsonOrNull(period) }));
}

/** `YYYY-MM-DD` of an instant, in local time. */
function localDay(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Is this moment hidden on this phone? By its author (never one's own — the
 * caller passes `own` for those), or by the day it was posted.
 */
export function isMomentHidden(
  m: { authorDeviceId: string; createdAt: string },
  hidden: MomentsHidden,
  own: (deviceId: string) => boolean = () => false,
): boolean {
  if (!own(m.authorDeviceId) && hidden.people.some((p) => p.deviceId === m.authorDeviceId)) return true;
  if (!hidden.periods.length) return false;
  const day = localDay(m.createdAt);
  return !!day && hidden.periods.some((p) => p.from <= day && day <= p.to);
}
