/**
 * A child under 12 who wants to create a group, and the sweep of the
 * guardian's answered cards (card 2 2.5; 1730o, 1979e, 2025, 2943 D13,
 * 3382ao) as card 2's part `parentInbox` in the core
 * (`core/src/cards/account/parent_inbox.rs`, start module; cover 4456, piece
 * 4456ad): the guardian's inbox of such wishes (at most 30 members, every one
 * an object with an id — a shortened list is never taken, since the yes is
 * bound to it —, the caps, the held yes, marked answered, removed, withdrawn
 * by the child), the child's ask (every member, never cut), whether a wish
 * fits the envelope, the withdrawal's notice, and the sweep over all five
 * inboxes. An adapter: the id a wish draws, the events and the sending stay
 * on the web. `parent-inbox.ts` re-exports it.
 */
import { askInbox } from "@/app/lib/core/parent-inbox-core";
import { sendGuardianRelay } from "@/app/lib/parent-inbox-forwarding";
import type { ShareableName } from "@/app/lib/shareable-name";
import type { PendingChildGroupCreateRequest } from "@/app/lib/parent-inbox";

/** The event each inbox tells its screens by (the sweep's `saved` names them). */
const EVENTS: Record<string, string> = {
  contacts: "aregoland-parent-inbox-updated",
  spaces: "aregoland-parent-space-join-inbox-updated",
  groups: "aregoland-parent-group-join-inbox-updated",
  creates: "aregoland-parent-group-create-inbox-updated",
  calendar: "aregoland-parent-calendar-invite-inbox-updated",
};

function updated(inbox: string): void {
  window.dispatchEvent(new CustomEvent(EVENTS[inbox]));
}

type CreateWish = {
  requestId: string;
  groupName: string;
  members: ReadonlyArray<{ deviceId: string; displayName: ShareableName }>;
};

export function loadPendingChildGroupCreateRequests(): PendingChildGroupCreateRequest[] {
  return JSON.parse(askInbox<string>(false, { q: "groupCreates" })) as PendingChildGroupCreateRequest[];
}

/**
 * Adds a wish. One per child and wish. `null` when it carries more members than
 * a wish may — a yes to a list the guardian was shown only in part would be a
 * decision about people he never saw.
 */
export function addPendingChildGroupCreateRequest(req: {
  childId: string;
  requestId: string;
  groupName: string;
  members: unknown;
  id?: string;
  requestedAt?: number;
}): PendingChildGroupCreateRequest | null {
  const out = askInbox<{ entry: string | null; saved: boolean }>(true, { op: "groupCreateAdd", req: JSON.stringify(req) });
  if (out.saved) updated("creates");
  return out.entry === null ? null : (JSON.parse(out.entry) as PendingChildGroupCreateRequest);
}

/**
 * 1979e (0.1.88): Der Verwalter hat diese Bitte beantwortet — sein Ja liegt in
 * der Zustell-Warteschlange. Die Karte bleibt stehen und trägt statt der zwei
 * Knöpfe die Zustands-Zeile; weg ist sie erst mit der Quittung.
 */
export function markPendingChildGroupCreateRequestAnswered(id: string, now: number = Date.now()): void {
  if (askInbox<{ saved: boolean }>(true, { op: "groupCreateMark", id: String(id), now }).saved) updated("creates");
}

export function removePendingChildGroupCreateRequest(id: string): void {
  askInbox(true, { op: "groupCreateRemove", id: String(id) });
  updated("creates");
}

/**
 * 3382ao: the child withdrew its wish (`group_create_withdrawn`) — the row bound
 * to exactly this child and request id goes, answered or not.
 */
export function withdrawPendingChildGroupCreateRequest(childId: string, requestId: string): void {
  if (askInbox<{ saved: boolean }>(true, { op: "groupCreateWithdraw", child: String(childId), request: String(requestId) }).saved) updated("creates");
}

/**
 * 1730o — a child under 12 with a guardian wants to create a group; waits
 * locally until it can go out (Weg B, 812h). Never cut: the yes is bound to
 * exactly this list (`groupCreationDigest`). Strict: the held wish is durable.
 */
export function requestGroupCreateApproval(req: CreateWish): boolean {
  return sendGuardianRelay(JSON.parse(askInbox<string>(false, { q: "groupCreateAsk", req: JSON.stringify(req) })) as Record<string, unknown>) === "stored";
}

/**
 * 3382ao — the child took its wish back: this notice takes the row out at the
 * guardian's. `false` = it did not reach the queue.
 */
export function sendGroupCreateWithdrawal(requestId: string): boolean {
  const sent = sendGuardianRelay(JSON.parse(askInbox<string>(false, { q: "groupCreateWithdrawal", id: String(requestId) })) as Record<string, unknown>);
  return sent === "stored" || sent === "shelved";
}

/** 2025 — does this wish fit an envelope? Asked BEFORE the wish arises. */
export function groupCreateWishFits(req: CreateWish): boolean {
  return askInbox<boolean>(false, { q: "groupCreateFits", req: JSON.stringify(req) });
}

/**
 * 1979e (0.1.88): every answered card whose yes no longer waits in the delivery
 * queue goes — the arrival is told by the card's going (0.1.68). Without the
 * child's devices nothing is read and nothing goes (**P16**).
 *
 * @returns wie viele Karten weggeräumt wurden.
 */
export function dropAnsweredChildRequests(childDeviceIds: readonly string[]): number {
  const out = askInbox<{ count: number; saved: string[] }>(true, { op: "sweep", devices: [...childDeviceIds].map(String) });
  for (const inbox of out.saved) updated(inbox);
  return out.count;
}
