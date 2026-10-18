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

import { localKey, placeLocal, readLocal } from "@/app/lib/local-store";

const HIDDEN_KEY = localKey("aregoland_moments_hidden", {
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

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENTS_HIDDEN_EVENT)); } catch { /* noop */ }
}

export function loadMomentsHidden(): MomentsHidden {
  try {
    const raw = JSON.parse(readLocal(HIDDEN_KEY) ?? "null") as Partial<MomentsHidden> | null;
    const people = Array.isArray(raw?.people)
      ? raw!.people.filter((p): p is HiddenPerson => !!p && typeof p.deviceId === "string" && !!p.deviceId && typeof p.name === "string")
      : [];
    const periods = Array.isArray(raw?.periods)
      ? raw!.periods.filter((p): p is HiddenPeriod => !!p && typeof p.from === "string" && typeof p.to === "string" && DAY.test(p.from) && DAY.test(p.to) && p.from <= p.to)
      : [];
    return { people, periods };
  } catch {
    return { people: [], periods: [] };
  }
}

/** `false`: it lies nowhere (not even on the shelf, 0.48) — the caller says so. */
function store(state: MomentsHidden): boolean {
  const ok = placeLocal(HIDDEN_KEY, JSON.stringify(state)) !== "nowhere";
  if (ok) notify();
  return ok;
}

/** „{Name} ausblenden". */
export function hideMomentPerson(person: HiddenPerson): boolean {
  const state = loadMomentsHidden();
  if (state.people.some((p) => p.deviceId === person.deviceId)) return true;
  return store({ ...state, people: [...state.people, { deviceId: person.deviceId, name: person.name.trim() || person.deviceId }] });
}

/** „Zeitraum ausblenden" — the ends in either order. `false` for a span that is no span. */
export function hideMomentPeriod(a: string, b: string): boolean {
  if (!DAY.test(a) || !DAY.test(b)) return false;
  const period = a <= b ? { from: a, to: b } : { from: b, to: a };
  const state = loadMomentsHidden();
  if (state.periods.some((p) => p.from === period.from && p.to === period.to)) return true;
  return store({ ...state, periods: [...state.periods, period] });
}

/** „Zeigen" on the settings page. */
export function showMomentPerson(deviceId: string): boolean {
  const state = loadMomentsHidden();
  return store({ ...state, people: state.people.filter((p) => p.deviceId !== deviceId) });
}

export function showMomentPeriod(period: HiddenPeriod): boolean {
  const state = loadMomentsHidden();
  return store({ ...state, periods: state.periods.filter((p) => !(p.from === period.from && p.to === period.to)) });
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
