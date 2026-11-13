/**
 * A child's wish to join a house (card 2 2.5; 1129a, 1291, 1979e, 2943 D13,
 * 2945ak/ao) as card 2's part `parentInbox` in the core
 * (`core/src/cards/account/parent_inbox.rs`, start module; cover 4456, piece
 * 4456ab): the guardian's inbox of such wishes (one per child and house, the
 * caps, an answered wish whose yes still waits answers a repeat, marked
 * answered, removed) and the payload of the child's ask (the sealed name blob
 * dropped when too long, the pre-key bundle only while both fit the
 * envelope). An adapter: the id a wish draws, the event and the sending
 * (`sendGuardianRelay`) stay on the web. `parent-inbox.ts` re-exports it.
 */
import { askInbox } from "@/app/lib/core/parent-inbox-core";
import { sendGuardianRelay, type GuardianRelaySent } from "@/app/lib/parent-inbox-forwarding";
import type { PendingChildSpaceJoinRequest } from "@/app/lib/parent-inbox";

function updated(): void {
  window.dispatchEvent(new CustomEvent("aregoland-parent-space-join-inbox-updated"));
}

export function loadPendingChildSpaceJoinRequests(): PendingChildSpaceJoinRequest[] {
  return JSON.parse(askInbox<string>(false, { q: "spaceJoins" })) as PendingChildSpaceJoinRequest[];
}

/** Fügt eine Beitritts-Bitte hinzu. Doppel-Bitten (Kind + Haus) werden zusammengefasst. */
export function addPendingChildSpaceJoinRequest(
  req: Omit<PendingChildSpaceJoinRequest, "id" | "requestedAt"> & { id?: string; requestedAt?: number },
): PendingChildSpaceJoinRequest {
  const out = askInbox<{ entry: string; saved: boolean }>(true, { op: "spaceJoinAdd", req: JSON.stringify(req) });
  if (out.saved) updated();
  return JSON.parse(out.entry) as PendingChildSpaceJoinRequest;
}

/**
 * 1979e (0.1.88): Der Verwalter hat diese Bitte beantwortet — sein Ja liegt in
 * der Zustell-Warteschlange. Die Karte bleibt stehen und trägt statt der zwei
 * Knöpfe die Zustands-Zeile; weg ist sie erst mit der Quittung.
 */
export function markPendingChildSpaceJoinRequestAnswered(id: string, now: number = Date.now()): void {
  if (askInbox<{ saved: boolean }>(true, { op: "spaceJoinMark", id: String(id), now }).saved) updated();
}

export function removePendingChildSpaceJoinRequest(id: string): void {
  askInbox(true, { op: "spaceJoinRemove", id: String(id) });
  updated();
}

/**
 * 1129a — ein Kind unter 12 möchte einem Haus beitreten: daraus wird eine
 * Bitte an seine Verwalter, die lokal wartet, bis sie raus kann (Weg B, 812h).
 * 2158: `shelved` reicht hier — die Zeile „wartet auf deine Verwalter" läuft
 * nach `SPACE_JOIN_WISH_UNANSWERED_MS` in ihren eigenen Grund.
 */
export function requestSpaceJoinApproval(req: {
  spaceId: string;
  spaceName: string;
  gruenderId: string;
  sealed?: string;
  /** 1291: Das eigene Pre-Key-Bündel — der Verwalter reicht es nur durch. */
  bundle?: unknown;
  /** 2945ak/2945ao: the house lies above the child's level (server `needsGuardian`). */
  aboveLevel?: boolean;
}): GuardianRelaySent {
  return sendGuardianRelay(JSON.parse(askInbox<string>(false, { q: "spaceJoinAsk", req: JSON.stringify(req) })) as Record<string, unknown>);
}
