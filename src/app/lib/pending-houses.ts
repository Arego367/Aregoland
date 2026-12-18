/**
 * 5527f — THE UNFINISHED HOUSE (plan 4724p/x piece 5, designer order 5527p).
 *
 * A house exists only on its node (Aras 4724w/x). After the house form the
 * founder connects the server (Code S → reach check → Code A); the house is
 * founded only once the server confirmed. Until then the record he filled in
 * (its id already derived, `newHouseRecord`) waits here, on this device only,
 * so leaving the pages (back, „Später weitermachen“, app closed) loses
 * nothing: the Haus list shows it as „Wartet auf seinen Server“ (5527q) and
 * „Server verbinden“ comes back to the server page with every entry kept.
 *
 * `anchored`: the founder anchor was written at our server when he tapped
 * „Verbinden“ (the server connects a server only to a house whose founder it
 * knows); deleting such an unfinished house also ends that anchor (5527q).
 */
import type { Space, SpaceAppearance } from "@/app/lib/spaces-domain";
import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";

export interface PendingHouse {
  /** The record as it will be founded — `space.id` is the house id. */
  space: Space;
  /** Banner and icon chosen in the form. */
  appearance?: SpaceAppearance;
  /** When the founder left the form for the server step (ms). */
  startedAt: number;
  /** The founder anchor stands at our server (written at „Verbinden“). */
  anchored?: boolean;
}

const PENDING = localKey("aregoland_pending_houses", {
  stays: "device",
  why: "Ein angefangenes Haus, dessen Server noch nicht bestätigt hat: die Angaben aus dem Haus-Formular, bis das Haus auf seinem Server entsteht oder der Gründer es löscht. Es verlässt das Gerät nicht.",
});

export function pendingHouses(): PendingHouse[] {
  return readLocalList<PendingHouse>(PENDING).filter(p => !!p?.space?.id);
}

export function pendingHouse(spaceId: string): PendingHouse | null {
  return pendingHouses().find(p => p.space.id === spaceId) ?? null;
}

/** Keeps (or replaces) one unfinished house. False when the store refused it. */
export function keepPendingHouse(p: PendingHouse): boolean {
  const rest = pendingHouses().filter(x => x.space.id !== p.space.id);
  const ok = writeLocalList(PENDING, [...rest, p]);
  notifyPending();
  return ok;
}

export function markPendingAnchored(spaceId: string): void {
  const p = pendingHouse(spaceId);
  if (p && !p.anchored) keepPendingHouse({ ...p, anchored: true });
}

export function dropPendingHouse(spaceId: string): void {
  const rest = pendingHouses().filter(x => x.space.id !== spaceId);
  writeLocalList(PENDING, rest);
  notifyPending();
}

export const PENDING_HOUSES_EVENT = "aregoland:pending-houses-changed";
function notifyPending(): void {
  try { window.dispatchEvent(new Event(PENDING_HOUSES_EVENT)); } catch { /* no window */ }
}
