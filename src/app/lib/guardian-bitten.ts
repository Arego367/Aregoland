/**
 * Aregoland — the child's own Bitten to its guardians that have no other place
 * (cover sheet 2758, `0 App Module.md` 0.1.74).
 *
 * Four Bitten exist. Three already lived somewhere that survives a reload — the
 * Haus join (`space-join-guardian.ts`), creating a circle and joining one
 * (`group-guardian-admission.ts`). The fourth lived in `useState` and was gone
 * after a reload while the request itself kept waiting in the relay queue:
 * **contact scan.** This file is its record, so the place the card names (the
 * Menschen row) can stand there again after a reload (**P16**). The level
 * request was another until 2990: the child unlocks 12+ itself now, and a
 * stored level record is no longer read. The calendar subscription was one
 * until 3791: there is no in-app subscription any more, and a stored calendar
 * record is no longer read either.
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
 * (to mark a reach and to tell whether a contact request was withdrawn,
 * {@link withdrawnGuardianBitte}), so the other direction would close a cycle.
 */

import { readLocal, localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { normalizeAlId } from "@/app/auth/identity";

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

export interface ContactBitte extends GuardianBitteBase {
  kind: "contact";
  deviceId: string;
  displayName: string;
  alId?: string;
}

export type GuardianBitte = ContactBitte;

const BITTEN_KEY = localKey("aregoland_child_guardian_bitten", {
  stays: "transport",
  why: "Die eigenen Bitten des Kindes an seine Verwalter (Kontakt-Scan) und ob ein Verwalter-Gerät sie quittiert hat — sie gehören zur Warteschlange dieses Geräts; ein Zweitgerät, das den Auftrag nie hielt, weiß davon nichts.",
});

/** Fires when a Bitte is added, reached, withdrawn or dropped. */
export const GUARDIAN_BITTEN_EVENT = "aregoland-guardian-bitten-changed";

// 3900t: the store, its reading, its writes and the open requests' signs are
// the core's (card 2, part `guardianNotes`). The AL-ID's Unicode normalisation
// stays here: the core names the raw AL-IDs it holds, this hands back the answers.
type SaveAnswer = { saved?: boolean; stored?: boolean; text?: string | null } | null;
function notesAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianNotes: question });
}
function notesAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { guardianNotes: action });
}
/** `normalizeAlId` for every AL-ID the store holds. */
export function bittenAlIdNorm(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const raw of notesAsk<string[]>({ q: "alIds" })) out[raw] = normalizeAlId(raw);
  return out;
}
/** After a write: the event, and whether it lies anywhere (`placeLocal` !== "nowhere"). */
export function bittenSaved(r: SaveAnswer): boolean {
  if (!r?.saved) return true;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(GUARDIAN_BITTEN_EVENT));
  if (r.stored) return true;
  return r.text != null && readLocal(BITTEN_KEY) === r.text;
}

/** The identity of a Bitte — one per person. */
export function guardianBitteId(b: Pick<ContactBitte, "kind" | "deviceId">): string {
  // 4456bu: the id form is the core's.
  return notesAsk<string>({ q: "bitteId", device: String(b.deviceId) });
}

// (3900t: `parse` runs in the core.)

/** Every Bitte this device holds, withdrawn ones included. Read through the door. */
export function loadGuardianBitten(): GuardianBitte[] {
  return JSON.parse(notesAsk<string>({ q: "bitten", norm: bittenAlIdNorm() })) as GuardianBitte[];
}

/** `false` = it lies nowhere, and the old state still stands (**P16**). */
// (3900t: `save` runs in the core; {@link bittenSaved} sends the event.)

/**
 * Records a Bitte that went out as relay entry `relayId`. Asking the same thing
 * again replaces the earlier one — reach and withdrawal start over, because it
 * is a new entry in the queue.
 */
export function addGuardianBitte(b: GuardianBitte): boolean {
  return bittenSaved(notesAct<SaveAnswer>({ op: "add", bitte: JSON.stringify(b), norm: bittenAlIdNorm() }));
}

/**
 * The relay queue calls this when a guardian device acknowledged entry
 * `relayId`. Only that exact state counts — a late receipt for a replaced
 * Bitte finds no record and changes nothing.
 */
export function noteGuardianBitteReached(relayId: string): void {
  bittenSaved(notesAct<SaveAnswer>({ op: "reached", relayId: String(relayId), norm: bittenAlIdNorm() }));
}

/**
 * The child takes a contact Bitte back („Bitte zurückziehen").
 * Marked, not removed — see {@link GuardianBitteBase.withdrawn}. `false` = the
 * store did not take it, the Bitte still stands, and the caller has to say so.
 */
export function withdrawGuardianBitte(id: string): boolean {
  return bittenSaved(notesAct<SaveAnswer>({ op: "withdraw", id: String(id), norm: bittenAlIdNorm() }));
}

/** Drops records outright — answered, or withdrawn and gone from the queue. */
export function dropGuardianBitten(ids: readonly string[]): void {
  if (!ids.length) return;
  bittenSaved(notesAct<SaveAnswer>({ op: "dropBitten", ids: [...ids].map(String), norm: bittenAlIdNorm() }));
}

/**
 * For the relay queue: did the child withdraw the Bitte this entry stands for?
 * A missing record is NOT withdrawn — that is also „the store did not take the
 * record", and dropping the request then would lose it exactly when something
 * already went wrong (the direction `relayObjectGone` defaults to).
 */
export function withdrawnGuardianBitte(id: string): boolean {
  return notesAsk<boolean>({ q: "withdrawn", id: String(id), norm: bittenAlIdNorm() });
}
