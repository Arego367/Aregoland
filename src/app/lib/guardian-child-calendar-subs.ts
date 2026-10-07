/**
 * 2944c #20 — Verwalter-Seite: welche Raum-Kalender ein Kind-Gerät auf
 * Freigabe eines Verwalters abonniert HAT.
 *
 * Quelle ist allein die unterschriebene Rückmeldung des Kind-Geräts
 * (`child-guardian-state.ts`, Feld `calendarSubs`) — nicht die eigene Freigabe.
 * Damit sieht jeder Verwalter auch, was der andere freigegeben hat, und er sieht
 * den Stand, der beim Kind WIRKLICH gilt (1707). Eine Freigabe von vor diesem
 * Umbau steht hier ebenso, sobald das Kind-Gerät meldet.
 *
 * Das ist zugleich die Fähigkeits-Prüfung für die Rücknahme
 * (`child_calendar_sub_revoked`): nur ein Kind-Gerät, das dieses Feld meldet,
 * kennt die Rücknahme. Ein Gerät auf älterem Stand meldet keine Abos, steht hier
 * also nicht — und bekommt darum nie eine Rücknahme, die es nicht versteht und
 * nie quittieren würde.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const GUARDIAN_CHILD_CALENDAR_SUBS_KEY = localKey("aregoland_guardian_child_calendar_subs", {
  travels: "guardian",
  how: "Jedes Kind-Gerät meldet seine freigegebenen Kalender-Abos unterschrieben an jedes Verwalter-Gerät (child_guardian_state).",
});
export const GUARDIAN_CHILD_CALENDAR_SUBS_EVENT = "aregoland-guardian-child-calendar-subs-updated";

export interface ReportedCalendarSub {
  spaceId: string;
  spaceName: string;
  /** Wann das Kind-Gerät das Abo angelegt hat (ISO). */
  at: string;
}

/**
 * `revoked`: when THIS device last sent a revoke per house. Between the child's
 * receipt (the held delivery is gone) and its next report (it no longer lists
 * the house) the row would otherwise come back for a moment (**P13**); a report
 * newer than the revoke ends the marker.
 */
type Store = Record<string, { at: string; subs: ReportedCalendarSub[]; revoked?: Record<string, string> }>;

const MAX_SUBS_PER_DEVICE = 100;

function load(): Store {
  try {
    const parsed = JSON.parse(readLocal(GUARDIAN_CHILD_CALENDAR_SUBS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Store : {};
  } catch {
    return {};
  }
}

/** Die gemeldeten Abos eines Kind-Geräts. */
export function reportedCalendarSubs(childDeviceId: string): ReportedCalendarSub[] {
  const entry = load()[childDeviceId];
  return Array.isArray(entry?.subs) ? entry.subs : [];
}

/**
 * Eine geöffnete, geprüfte Meldung übernehmen. Der Stand ERSETZT den vorigen
 * dieses Geräts — außer er ist älter (ein wieder eingespielter Umschlag soll
 * keine zurückgenommene Freigabe wieder anzeigen). `true` = geändert.
 */
export function adoptReportedCalendarSubs(childDeviceId: string, report: unknown): boolean {
  if (!childDeviceId || !report || typeof report !== "object") return false;
  const r = report as { at?: unknown; subs?: unknown };
  const at = typeof r.at === "string" && Number.isFinite(Date.parse(r.at)) ? r.at : "";
  if (!at || !Array.isArray(r.subs)) return false;
  const store = load();
  const held = store[childDeviceId];
  if (held && Date.parse(held.at) > Date.parse(at)) return false;
  const subs: ReportedCalendarSub[] = [];
  for (const s of r.subs.slice(0, MAX_SUBS_PER_DEVICE)) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    if (typeof o.spaceId !== "string" || !o.spaceId) continue;
    subs.push({
      spaceId: o.spaceId.slice(0, 64),
      spaceName: typeof o.spaceName === "string" ? o.spaceName.slice(0, 200) : "",
      at: typeof o.at === "string" ? o.at : "",
    });
  }
  const before = JSON.stringify(held?.subs ?? []);
  const revoked: Record<string, string> = {};
  for (const [spaceId, when] of Object.entries(held?.revoked ?? {})) {
    if (Date.parse(when) > Date.parse(at)) revoked[spaceId] = when;
  }
  store[childDeviceId] = { at, subs, ...(Object.keys(revoked).length ? { revoked } : {}) };
  if (!writeLocal(GUARDIAN_CHILD_CALENDAR_SUBS_KEY, JSON.stringify(store))) return false;
  const changed = before !== JSON.stringify(subs);
  if (changed && typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_CHILD_CALENDAR_SUBS_EVENT)); } catch { /* noop */ }
  }
  return changed;
}

/** Dieses Gerät hat für dieses Kind-Gerät und Haus eine Rücknahme abgeschickt. */
export function noteCalendarRevokeSent(childDeviceId: string, spaceId: string, atIso: string): void {
  const store = load();
  const entry = store[childDeviceId];
  if (!entry) return;
  entry.revoked = { ...(entry.revoked ?? {}), [spaceId]: atIso };
  writeLocal(GUARDIAN_CHILD_CALENDAR_SUBS_KEY, JSON.stringify(store));
}

/** Liegt eine Rücknahme dieses Geräts vor, die jünger ist als die letzte Meldung? */
export function revokedSinceReport(childDeviceId: string, spaceId: string): boolean {
  const entry = load()[childDeviceId];
  const when = entry?.revoked?.[spaceId];
  return !!entry && !!when && Date.parse(when) > Date.parse(entry.at);
}

/** Beim Lösen der Verknüpfung: was dieses Kind-Gerät gemeldet hat, fällt weg. */
export function forgetReportedCalendarSubs(childDeviceId: string): void {
  const store = load();
  if (!store[childDeviceId]) return;
  delete store[childDeviceId];
  writeLocal(GUARDIAN_CHILD_CALENDAR_SUBS_KEY, JSON.stringify(store));
}
