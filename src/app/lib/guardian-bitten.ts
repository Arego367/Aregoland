/**
 * Aregoland — the child's own Bitten to its guardians that have no other place
 * (cover sheet 2758, `0 App Module.md` 0.1.74).
 *
 * Six Bitten exist. Three already lived somewhere that survives a reload — the
 * Haus join (`space-join-guardian.ts`), creating a circle and joining one
 * (`group-guardian-admission.ts`). The other three lived in `useState` and were
 * gone after a reload while the request itself kept waiting in the relay queue:
 * **calendar subscription, contact scan, level request.** This file is their
 * record, so the place the card names (calendar list, Menschen row, level
 * choice) can stand there again after a reload (**P16**).
 *
 * **What this record is NOT.** It is not the queue and it says nothing about
 * delivery on its own: whether the request is still waiting is read off the
 * relay queue, at its `relayId` (`guardian-bitte-state.ts`). The one thing kept
 * here is the fold the queue cannot keep — **a guardian device has
 * acknowledged it** ({@link noteGuardianBitteReached}). The queue drops its
 * entry once EVERY guardian device has acknowledged; without this mark the Haken
 * would turn back into nothing the moment the last device acknowledged.
 *
 * **One guardian device is enough, and reached never becomes unreached** (the
 * fold of the delivery door, 1983). Nothing about which device, how many, or
 * when is stored (**P9**, **R2**) — a boolean, not `deliveredTo`.
 *
 * Deliberately imports nothing from the relay queue: the queue reads this file
 * (to mark a reach and to tell whether a calendar or contact request was
 * withdrawn, {@link withdrawnGuardianBitte}), so the other direction would close
 * a cycle.
 */

import { readLocal, placeLocal, dropLocal, localKey } from "@/app/lib/local-store";
import { normalizeAlId } from "@/app/auth/identity";

export type GuardianBitteKind = "calendar" | "contact" | "level";

interface GuardianBitteBase {
  /** The relay entry this Bitte went out as. A newer state gets a new one. */
  relayId: string;
  /** When it was asked (ms) — the Menschen row sorts by it (0.1.73). */
  askedAt: number;
  /** A guardian device acknowledged it. Set once, never taken back. */
  reached?: true;
  /**
   * The child took it back. The record stays until the relay queue has dropped
   * the entry — it is what tells the queue that the request asks for nothing
   * any more (`relayObjectGone`), the same shape as the Haus join wish.
   */
  withdrawn?: true;
}

export interface CalendarBitte extends GuardianBitteBase {
  kind: "calendar";
  spaceId: string;
  spaceName: string;
}

export interface ContactBitte extends GuardianBitteBase {
  kind: "contact";
  deviceId: string;
  displayName: string;
  alId?: string;
}

export interface LevelBitte extends GuardianBitteBase {
  kind: "level";
  level: number;
}

export type GuardianBitte = CalendarBitte | ContactBitte | LevelBitte;

const BITTEN_KEY = localKey("aregoland_child_guardian_bitten", {
  stays: "transport",
  why: "Die eigenen Bitten des Kindes an seine Verwalter (Kalender-Abo, Kontakt-Scan, Stufe) und ob ein Verwalter-Gerät sie quittiert hat — sie gehören zur Warteschlange dieses Geräts; ein Zweitgerät, das den Auftrag nie hielt, weiß davon nichts.",
});

/** Fires when a Bitte is added, reached, withdrawn or dropped. */
export const GUARDIAN_BITTEN_EVENT = "aregoland-guardian-bitten-changed";

/** The identity of a Bitte — one per space, one per person, one level at a time. */
export function guardianBitteId(b: Pick<CalendarBitte, "kind" | "spaceId"> | Pick<ContactBitte, "kind" | "deviceId"> | Pick<LevelBitte, "kind">): string {
  if (b.kind === "calendar") return `calendar:${b.spaceId}`;
  if (b.kind === "contact") return `contact:${b.deviceId}`;
  return "level";
}

function parse(raw: unknown): GuardianBitte | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  // An empty `relayId` is a Bitte that never entered the queue (the guardians
  // hear nothing at this level) — it stands, without a sign.
  if (typeof o.relayId !== "string") return null;
  const base = {
    relayId: o.relayId,
    askedAt: typeof o.askedAt === "number" && Number.isFinite(o.askedAt) ? o.askedAt : 0,
    ...(o.reached === true ? { reached: true as const } : {}),
    ...(o.withdrawn === true ? { withdrawn: true as const } : {}),
  };
  if (o.kind === "calendar" && typeof o.spaceId === "string" && o.spaceId) {
    return { ...base, kind: "calendar", spaceId: o.spaceId, spaceName: typeof o.spaceName === "string" ? o.spaceName : "" };
  }
  if (o.kind === "contact" && typeof o.deviceId === "string" && o.deviceId) {
    return {
      ...base,
      kind: "contact",
      deviceId: o.deviceId,
      displayName: typeof o.displayName === "string" ? o.displayName : "",
      // 2786e: read back in the same shape it may be written in.
      ...(normalizeAlId(o.alId) ? { alId: normalizeAlId(o.alId)! } : {}),
    };
  }
  if (o.kind === "level" && typeof o.level === "number") {
    return { ...base, kind: "level", level: o.level };
  }
  return null;
}

/** Every Bitte this device holds, withdrawn ones included. Read through the door. */
export function loadGuardianBitten(): GuardianBitte[] {
  try {
    const raw = readLocal(BITTEN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: GuardianBitte[] = [];
    for (const item of parsed) {
      const b = parse(item);
      if (b && !out.some((o) => guardianBitteId(o) === guardianBitteId(b))) out.push(b);
    }
    return out;
  } catch {
    return [];
  }
}

/** `false` = it lies nowhere, and the old state still stands (**P16**). */
function save(list: GuardianBitte[]): boolean {
  let ok = true;
  if (list.length) ok = placeLocal(BITTEN_KEY, JSON.stringify(list)) !== "nowhere";
  else dropLocal(BITTEN_KEY);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(GUARDIAN_BITTEN_EVENT));
  return ok;
}

/**
 * Records a Bitte that went out as relay entry `relayId`. Asking the same thing
 * again replaces the earlier one — reach and withdrawal start over, because it
 * is a new entry in the queue. A level Bitte replaces any level Bitte: exactly
 * one stands, the newest (0.1.74).
 */
export function addGuardianBitte(b: GuardianBitte): boolean {
  const id = guardianBitteId(b);
  const rest = loadGuardianBitten().filter((o) => guardianBitteId(o) !== id);
  const { reached: _r, withdrawn: _w, ...fresh } = b;
  return save([...rest, fresh as GuardianBitte]);
}

/**
 * The relay queue calls this when a guardian device acknowledged entry
 * `relayId`. Only that exact state counts — a late receipt for a replaced
 * Bitte finds no record and changes nothing.
 */
export function noteGuardianBitteReached(relayId: string): void {
  const list = loadGuardianBitten();
  if (!list.some((b) => b.relayId === relayId && !b.reached)) return;
  save(list.map((b) => (b.relayId === relayId ? { ...b, reached: true as const } : b)));
}

/**
 * The child takes a calendar or contact Bitte back („Bitte zurückziehen").
 * Marked, not removed — see {@link GuardianBitteBase.withdrawn}. `false` = the
 * store did not take it, the Bitte still stands, and the caller has to say so.
 */
export function withdrawGuardianBitte(id: string): boolean {
  const list = loadGuardianBitten();
  const b = list.find((o) => guardianBitteId(o) === id);
  if (!b || b.withdrawn) return true;
  return save(list.map((o) => (guardianBitteId(o) === id ? { ...o, withdrawn: true as const } : o)));
}

/** Drops records outright — answered, or withdrawn and gone from the queue. */
export function dropGuardianBitten(ids: readonly string[]): void {
  if (!ids.length) return;
  const list = loadGuardianBitten();
  const next = list.filter((b) => !ids.includes(guardianBitteId(b)));
  if (next.length !== list.length) save(next);
}

/**
 * For the relay queue: did the child withdraw the Bitte this entry stands for?
 * A missing record is NOT withdrawn — that is also „the store did not take the
 * record", and dropping the request then would lose it exactly when something
 * already went wrong (the direction `relayObjectGone` defaults to).
 */
export function withdrawnGuardianBitte(id: string): boolean {
  return loadGuardianBitten().find((b) => guardianBitteId(b) === id)?.withdrawn === true;
}
