/**
 * A child under 12 invited into a group (card 2 2.5; 1730, 1979e, 2025,
 * 2943 D13, 2950e) as card 2's part `parentInbox` in the core
 * (`core/src/cards/account/parent_inbox.rs`, start module; cover 4456, piece
 * 4456ac): the guardian's inbox of such invitations (one per child and group,
 * at most 16 names, the count never below them, the roster digest only as 64
 * hex, the caps, an answered invitation whose yes still waits answers a
 * repeat, marked answered, removed) and the payload of the child's ask (the
 * full count, as many names as fit the envelope). An adapter: the id an
 * invitation draws, the event and the sending stay on the web.
 * `parent-inbox.ts` re-exports it.
 */
import { askInbox } from "@/app/lib/core/parent-inbox-core";
import { sendGuardianRelay } from "@/app/lib/parent-inbox-forwarding";
import type { ShareableName } from "@/app/lib/shareable-name";
import type { PendingChildGroupJoinRequest } from "@/app/lib/parent-inbox";

function updated(): void {
  window.dispatchEvent(new CustomEvent("aregoland-parent-group-join-inbox-updated"));
}

export function loadPendingChildGroupJoinRequests(): PendingChildGroupJoinRequest[] {
  return JSON.parse(askInbox<string>(false, { q: "groupJoins" })) as PendingChildGroupJoinRequest[];
}

/** Adds a request. One per child and group — a newer invitation replaces the older. */
export function addPendingChildGroupJoinRequest(
  req: Omit<PendingChildGroupJoinRequest, "id" | "requestedAt" | "members"> & {
    id?: string; requestedAt?: number; members?: unknown;
  },
): PendingChildGroupJoinRequest {
  const out = askInbox<{ entry: string; saved: boolean }>(true, { op: "groupJoinAdd", req: JSON.stringify(req) });
  if (out.saved) updated();
  return JSON.parse(out.entry) as PendingChildGroupJoinRequest;
}

/**
 * 1979e (0.1.88): Der Verwalter hat diese Bitte beantwortet — sein Ja liegt in
 * der Zustell-Warteschlange. Die Karte bleibt stehen und trägt statt der zwei
 * Knöpfe die Zustands-Zeile; weg ist sie erst mit der Quittung.
 */
export function markPendingChildGroupJoinRequestAnswered(id: string, now: number = Date.now()): void {
  if (askInbox<{ saved: boolean }>(true, { op: "groupJoinMark", id: String(id), now }).saved) updated();
}

export function removePendingChildGroupJoinRequest(id: string): void {
  askInbox(true, { op: "groupJoinRemove", id: String(id) });
  updated();
}

/**
 * 1730 — a child under 12 with a guardian was invited into a group; this asks
 * the guardians and waits locally until it can go out (Weg B, 812h). Strict:
 * `guardianAsked` is written from the answer, and it is DURABLE (2025) — so
 * only `stored` counts, and `false` where not even the ask without names fits.
 */
export function requestGroupJoinApproval(req: {
  groupId: string;
  groupName: string;
  inviterId: string;
  inviterName: ShareableName;
  members: ReadonlyArray<{ deviceId: string; displayName?: ShareableName }>;
  /** 2950e: what the guardian's yes will be bound to (`groupJoinRosterDigest`). */
  rosterDigest: string;
}): boolean {
  const payload = askInbox<string | null>(false, { q: "groupJoinAsk", req: JSON.stringify(req) });
  return payload !== null && sendGuardianRelay(JSON.parse(payload) as Record<string, unknown>) === "stored";
}
