/**
 * Aregoland — Wünsche, the house's wish forum: records, store and the house
 * sync for them (2702, protocol 2702ac; card 6 Spaces „Wünsche").
 *
 * A HOUSE FEATURE LIKE ANY OTHER. Every house can switch it on (`wishes` in
 * `SpaceFeatures`), the Aregoland house included; there is no second path or
 * database for us. What a member writes travels in the house sync to every
 * member device, like the house-cloud index (`space-cloud-index-sync.ts`),
 * whose shape this module follows: its own envelope kind `space-wishes`, ops
 * add/request/snapshot, newest stamp wins.
 *
 * EVERY RECORD CARRIES ITS OWN SIGNATURE (`space-wishes-signature.ts`). A
 * snapshot carries other people's wishes and ballots on; a package-level trust
 * („whoever sends it, wrote it", as polls do on a 1:1 line) would let any
 * member hand on a forged vote of someone else.
 *
 * THE RECORDS:
 *  - `wish`     — text, category, author. Never changed after sending.
 *  - `point`    — a sub-point under a wish, by anyone. Never changed.
 *  - `comment`  — under a wish, by anyone. Never changed.
 *  - `ballot`   — ONE record per person and house holding all their Ja/Nein
 *                 (item id → vote). One vote per person and item follows from
 *                 the record being per person; taking a vote back removes its
 *                 entry. Per person, not per vote: each record carries a
 *                 signature of about a kilobyte, and a record per vote would
 *                 fill a device's storage in a busy house.
 *  - `verdict`  — the house's answer on a wish or sub-point: status and a
 *                 reason that may not be empty. Founder or the role right
 *                 „Wünsche moderieren“ only. „First these 3“ is several
 *                 verdicts sent at once.
 *  - `hide`     — a comment (or wish, or sub-point) hidden or shown again, with
 *                 its reason; same right as verdicts. Hidden stays visible as
 *                 „Ausgeblendet — Grund“, the text is not deleted.
 *  - `rules`    — the house's moderation rules (points, window, ladder;
 *                 `space-wishes-rules.ts`). ONE per house, the FOUNDER only
 *                 (Aras 2702an). Missing = our defaults.
 *  - `report`   — a member reports a wish, sub-point or comment (Spam,
 *                 Beleidigung). PRIVATE: goes to the moderators only.
 *  - `decision` — a moderator's decision on a reported item: Verstoß (+points
 *                 by the house rules, each with its own expiry), Nur ausblenden,
 *                 Kein Verstoß; „take a point back“ revokes it. PRIVATE: the
 *                 moderators and the person it is about. A report alone never
 *                 gives points — only a decision does.
 *
 *  - `lock`     — a person may not post, comment, add sub-points or vote here
 *                 until a date. HOUSE-WIDE, because every member device enforces
 *                 it on receipt (the server cannot see inside the envelope). It
 *                 carries no reason — that is the private `lockNote`.
 *  - `lockNote` — the reason of a lock. PRIVATE: moderators and the person.
 *  - `node`     — 2702x: the founder lets a HOUSE NODE (6.73) moderate the
 *                 Wünsche — node id, node key, the name the house sees
 *                 („Knoten: <Name>“) and the switch. FOUNDER only, newest wins;
 *                 `moderates: false` takes it back. A node signs its own
 *                 answers, hides, decisions and locks with its node key
 *                 (`WishNodeProof`); it never posts, comments or votes — it is
 *                 not a person (Aras 2702aa).
 *
 * PRIVATE KINDS. Who reported whom, and anybody's points, are not the house's
 * business: `report` and `decision` go only to the devices that may hold them
 * (`mayHoldWishRecord`), a device that may not drops them on receipt, and a
 * snapshot carries them only to a requester who may.
 *
 * WHO A PERSON IS: the member, not the device. `authorId`/`voterId`/`byId` are
 * the member's id in the roster (`SpaceMember.deviceId`); any of his devices
 * may write for him (`findSpaceMember`). A name is never stored — the house
 * shows the name the member has in the house today.
 *
 * WHAT THIS MODULE DOES NOT DECIDE: who is shown what (lists, sorts, search:
 * `space-wishes-list.ts`), and the FSK door of the area (`space-feature:wishes`
 * in fsk-catalog.ts). The in-app notice on an answer comes with the Wünsche
 * area, which is where it leads; the wake-up call goes out here.
 */

import { hausIdentity, ownIdentityForDevice } from '@/app/lib/identities/haus-identity';

import { loadSpaces, type Space } from "@/app/lib/spaces-domain";
import { resolveKnownShareableName } from "@/app/lib/app-helpers";
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { getLearnedIdentityKey, getSealingKey } from "@/app/lib/learned-identity-keys";
import { getOwnSealCert } from "@/app/lib/device-seal-key";
import { openFromNode, postToNode } from "@/app/lib/space-wishes-node";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import { localKey, type LocalKey } from "@/app/lib/local-store";
import { createWishWriteProof, type WishNodeProof, type WishWriteProof } from "@/app/lib/space-wishes-signature";
import { wakeSpaceMembers } from "@/app/lib/space-wake";
import { notifyWishAnswer } from "@/app/lib/space-wishes-notify";
import { houseRoles, houseWishesAct, houseWishesAsync, houseText as HT, type HouseSyncRules } from "@/app/lib/core/house-core";
import { roleRules } from "@/app/lib/space-role-signature";
import type { WishOffence, WishRuleValues } from "@/app/lib/space-wishes-rules";

// ── Records ──────────────────────────────────────────────────────────────────

export type WishStatus = "neu" | "angenommen" | "geplant" | "gebaut" | "abgelehnt";
export const WISH_STATUSES: readonly WishStatus[] = ["neu", "angenommen", "geplant", "gebaut", "abgelehnt"];
/** 2702dl: „egal“ joined as the third vote (Aras 2702di); a ballot from before it holds only ja/nein and stays as it is. */
export type WishVote = "ja" | "egal" | "nein";
/** The votes in their order everywhere: Ja · Egal · Nein. */
export const WISH_VOTES: readonly WishVote[] = ["ja", "egal", "nein"];

interface WishBase {
  id: string;
  spaceId: string;
  updatedAt: string;
  writeProof?: WishWriteProof | WishNodeProof;
}

export interface WishEntry extends WishBase {
  text: string;
  category: string;
  authorId: string;
  createdAt: string;
}

export interface WishPoint extends WishBase {
  wishId: string;
  text: string;
  authorId: string;
  createdAt: string;
}

export interface WishComment extends WishBase {
  wishId: string;
  text: string;
  authorId: string;
  createdAt: string;
}

export interface WishBallot extends WishBase {
  voterId: string;
  /**
   * Item id (wish or sub-point) → the vote. An item without entry here or in
   * `egal` has no vote. Written with Ja/Nein only (3004): an app from before
   * „egal“ refuses the WHOLE ballot for one value it does not know, and every
   * vote of that person would vanish there. An „egal“ inside `votes` (written
   * by dev apps from 2702dl until 3004) is still read.
   */
  votes: Record<string, WishVote>;
  /** 3004: the items voted „egal“ — a field an app from before it passes by. */
  egal?: string[];
}

export interface WishVerdict extends WishBase {
  itemId: string;
  itemKind: "wish" | "point";
  status: WishStatus;
  reason: string;
  byId: string;
}

export interface WishHide extends WishBase {
  targetId: string;
  targetKind: "wish" | "point" | "comment";
  hidden: boolean;
  reason: string;
  byId: string;
}

export interface WishRules extends WishBase, WishRuleValues {
  byId: string;
}

export interface WishReport extends WishBase {
  targetId: string;
  targetKind: "wish" | "point" | "comment";
  offence: WishOffence;
  reporterId: string;
  createdAt: string;
}

export type WishOutcome = "violation" | "hide-only" | "no-violation";

export interface WishDecision extends WishBase {
  targetId: string;
  targetKind: "wish" | "point" | "comment";
  /** The author of the reported item — whom the points are for. */
  personId: string;
  offence: WishOffence;
  outcome: WishOutcome;
  /** Points given (0 unless `violation`), by the house rules at decision time. */
  points: number;
  decidedAt: string;
  /** When these points stop counting; null unless `violation`. */
  expiresAt: string | null;
  /** „Zurücknehmen“: the points no longer count. */
  revoked: boolean;
  byId: string;
}

export interface WishLock extends WishBase {
  personId: string;
  setAt: string;
  until: string;
  /** „Sperre aufheben“: the lock ends now. */
  lifted: boolean;
  byId: string;
}

/** 2702x: the founder's word that a house node moderates the Wünsche (see the header). */
export interface WishNode extends WishBase {
  /** The node's id on the server (`node-…`). */
  nodeId: string;
  /** Its public node key (ECDSA P-256) — what its proofs are checked against. */
  nodeKeyJwk: JsonWebKey;
  /** The name the house sees: „Knoten: <label>“. */
  label: string;
  /** The founder's switch „Wünsche moderieren“. */
  moderates: boolean;
  byId: string;
}

export interface WishLockNote extends WishBase {
  personId: string;
  /** The lock this reason belongs to (its `setAt`). */
  lockSetAt: string;
  reason: string;
  byId: string;
}

export type WishRecord = WishEntry | WishPoint | WishComment | WishBallot | WishVerdict | WishHide | WishRules | WishReport | WishDecision | WishLock | WishLockNote | WishNode;
export type WishKind = "wish" | "point" | "comment" | "ballot" | "verdict" | "hide" | "rules" | "report" | "decision" | "lock" | "lockNote" | "node";

export const WISH_TEXT_MAX = 2000;
export const WISH_POINT_MAX = 500;
export const WISH_COMMENT_MAX = 2000;
export const WISH_REASON_MAX = 1000;
export const WISH_CATEGORY_MAX = 40;
export const WISH_NODE_LABEL_MAX = 120;


// ── Store ────────────────────────────────────────────────────────────────────

/*
 * 4016b: the records run on the core (`core/src/cards/house/wishes.rs`, card 6
 * 6.141 part 9b, start module) — the reader, the one way in, the form, the
 * ids, locks, authors and who may write or hold what, with the bound per
 * house and kind (1,000 wishes … 50 nodes). The stores stay declared here,
 * where the door documents them (4016d: no web code reads them any more).
 */

const HOW = "Die Wünsche eines Hauses gleichen sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.";
const HOW_PRIVATE = "Meldungen und Entscheidungen zu Wünschen gehen im Haus-Abgleich nur an die Geräte der Moderierenden und, bei einer Entscheidung, der betroffenen Person.";
const STORE: Record<WishKind, { key: LocalKey; notify: string }> = {
  wish: { key: localKey("aregoland_space_wishes", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  point: { key: localKey("aregoland_space_wish_points", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  comment: { key: localKey("aregoland_space_wish_comments", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  ballot: { key: localKey("aregoland_space_wish_ballots", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  verdict: { key: localKey("aregoland_space_wish_verdicts", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  hide: { key: localKey("aregoland_space_wish_hides", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  rules: { key: localKey("aregoland_space_wish_rules", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  report: { key: localKey("aregoland_space_wish_reports", { travels: "space", how: HOW_PRIVATE }), notify: "aregoland-space-wishes-changed" },
  decision: { key: localKey("aregoland_space_wish_decisions", { travels: "space", how: HOW_PRIVATE }), notify: "aregoland-space-wishes-changed" },
  lock: { key: localKey("aregoland_space_wish_locks", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
  lockNote: { key: localKey("aregoland_space_wish_lock_notes", { travels: "space", how: HOW_PRIVATE }), notify: "aregoland-space-wishes-changed" },
  node: { key: localKey("aregoland_space_wish_nodes", { travels: "space", how: HOW }), notify: "aregoland-space-wishes-changed" },
};

void STORE;

/** One event for every kind: a list view reads all of them together. */
export const SPACE_WISHES_CHANGED_EVENT = "aregoland-space-wishes-changed";

/** Kinds in the order a snapshot applies them: what others point at comes first. */
export const WISH_KINDS: readonly WishKind[] = ["node", "rules", "lock", "wish", "point", "comment", "ballot", "verdict", "hide", "report", "decision", "lockNote"];
/** All records of one kind of one house from this device's store. */
export function readWishRecords<T extends WishRecord>(kind: WishKind, spaceId: string): T[] {
  return houseRoles<T[]>('readWishRecords', { kind: HT(kind), spaceId: HT(spaceId) });
}

function dispatchChanged(spaceId: string): void {
  try {
    if (typeof window !== "undefined" && typeof CustomEvent === "function") {
      window.dispatchEvent(new CustomEvent(SPACE_WISHES_CHANGED_EVENT, { detail: { spaceId } }));
    }
  } catch { /* no window */ }
}

/**
 * Put a record into the store. Newest stamp wins; a record of a write-once
 * kind that is already here stays as it is; an id from another house is never
 * overwritten (the stores span all houses of the device, as in 1051a); a house
 * at the bound of a kind takes no more of it. True if the store changed.
 */
export function storeWishRecord(kind: WishKind, record: WishRecord): boolean {
  const changed = houseWishesAct<boolean>('storeWishRecord', { kind: HT(kind), record: HT(record) });
  if (changed) dispatchChanged(record.spaceId);
  return changed;
}

// ── Form ─────────────────────────────────────────────────────────────────────

/**
 * Does the record have exactly the form of its kind? Checked before anything
 * else, on what is sent and on what arrives: a record with a missing reason or
 * an unknown status is refused, not repaired.
 */
export function wishRecordIsWellFormed(kind: WishKind, rec: unknown): rec is WishRecord {
  return houseRoles<boolean>('wishRecordIsWellFormed', { kind: HT(kind), rec: HT(rec) });
}

/** A node id as the server hands them out (`node-<base64url>`); no device id has this form. */
export function isNodeId(v: unknown): v is string {
  return houseRoles<boolean>('isNodeId', { v: HT(v) });
}

export function ballotId(voterId: string): string { return houseRoles<string>('ballotId', { voterId: HT(voterId) }); }

/** The vote of this ballot on one item — from `votes` or the `egal` list (3004) — or null. */
export function ballotVote(b: WishBallot | null | undefined, itemId: string): WishVote | null {
  return houseRoles<WishVote | null>('ballotVote', { b: HT(b), itemId: HT(itemId) });
}
export function verdictId(itemId: string): string { return houseRoles<string>('verdictId', { itemId: HT(itemId) }); }
export function hideId(targetId: string): string { return houseRoles<string>('hideId', { targetId: HT(targetId) }); }
export function rulesId(spaceId: string): string { return houseRoles<string>('rulesId', { spaceId: HT(spaceId) }); }
export function decisionId(targetId: string): string { return houseRoles<string>('decisionId', { targetId: HT(targetId) }); }
export function lockId(personId: string): string { return houseRoles<string>('lockId', { personId: HT(personId) }); }
export function lockNoteId(personId: string): string { return houseRoles<string>('lockNoteId', { personId: HT(personId) }); }
export function nodeGrantId(nodeId: string): string { return houseRoles<string>('nodeGrantId', { nodeId: HT(nodeId) }); }

/** The person's lock that runs at `now` (not lifted, not ended) — or null. */
export function activeWishLock(spaceId: string, personId: string, now = Date.now()): WishLock | null {
  return houseRoles<WishLock | null>('activeWishLock', { spaceId: HT(spaceId), personId: HT(personId), now: HT(now) });
}

/** The author of a wish, sub-point or comment as this device holds it — or null. */
export function wishTargetAuthor(spaceId: string, targetId: string, targetKind: "wish" | "point" | "comment"): string | null {
  return houseRoles<string | null>('wishTargetAuthor', { spaceId: HT(spaceId), targetId: HT(targetId), targetKind: HT(targetKind) });
}

// ── Who may write what ───────────────────────────────────────────────────────

/**
 * 2702x: the founder's grant for a node that moderates here NOW — the newest
 * `node` record for it, written by the house's CURRENT founder, switched on.
 * A grant of an earlier founder counts no more after a hand-over.
 */
export function activeWishNode(space: Space, nodeId: string): WishNode | null {
  return houseRoles<WishNode | null>('activeWishNode', { space: HT(space), nodeId: HT(nodeId) });
}

/** All nodes that moderate the Wünsche of this house now — one per node, its grant as `activeWishNode` reads it (3299u). */
export function activeWishNodes(space: Space): WishNode[] {
  return houseRoles<WishNode[]>('activeWishNodes', { space: HT(space) });
}

/** The member a device writes for: its roster id, or the founder's id. A moderating node writes for itself. */
export function wishMemberIdOf(space: Space, deviceId: string): string | null {
  return houseRoles<string | null>('wishMemberIdOf', { space: HT(space), deviceId: HT(deviceId) });
}

/**
 * May this device moderate the Wünsche of this house (answer, hide, decide
 * reports, points, locks)? The founder, and whoever holds a role with the
 * right „Wünsche moderieren“ (`moderateWishes`, Aras 2702an) — no admin
 * bypass; a role from a delegate-signed grant never (3005d).
 */
export function mayModerateWishes(space: Space, deviceId: string): boolean {
  return houseRoles<boolean>('mayModerateWishes', { space: HT(space), deviceId: HT(deviceId) });
}

/**
 * May `signerDeviceId` write this record into this house — decided with THIS
 * device's own knowledge of the house (roster, roles), never with what the
 * record says about itself (S17). The record must already be well-formed. A
 * moderating node (2702x) writes only the moderation kinds, in its own name.
 */
export function mayWriteWishRecord(space: Space, kind: WishKind, record: WishRecord, signerDeviceId: string): boolean {
  return houseRoles<boolean>('mayWriteWishRecord', { space: HT(space), kind: HT(kind), record: HT(record), signerDeviceId: HT(signerDeviceId) });
}

/**
 * May the device `deviceId` hold this record at all? Public kinds: every
 * member device. A report: moderators only. A decision or lock note:
 * moderators and the person it is about.
 */
export function mayHoldWishRecord(space: Space, kind: WishKind, record: WishRecord, deviceId: string): boolean {
  return houseRoles<boolean>('mayHoldWishRecord', { space: HT(space), kind: HT(kind), record: HT(record), deviceId: HT(deviceId) });
}

// ── Transport ────────────────────────────────────────────────────────────────

/*
 * 4016c: the messages run on the core (`core/src/cards/house/wishes_messages.rs`,
 * card 6 6.141 part 9c, start module): what a message is, whom an own record
 * goes to, the snapshot pieces, the receive path (house, sender, each record
 * against ITS signer, the lock, the notice), the request answers, what a node
 * packet may be taken as, the switched-off node's answer and the node's member
 * list. Here stay the sending, the node lines and the sealing, the house-node
 * lookup and the notice's own gates (`space-wishes-notify.ts`).
 */

interface SpaceWishesAddMessage {
  kind: "space-wishes";
  op: "add";
  space_id: string;
  record_kind: WishKind;
  record: WishRecord;
  ts: string;
}

interface SpaceWishesRequestMessage {
  kind: "space-wishes";
  op: "request";
  space_id: string;
  ts: string;
}

interface SpaceWishesSnapshotMessage {
  kind: "space-wishes";
  op: "snapshot";
  space_id: string;
  records: Partial<Record<WishKind, WishRecord[]>>;
  ts: string;
}

export type SpaceWishesMessage = SpaceWishesAddMessage | SpaceWishesRequestMessage | SpaceWishesSnapshotMessage;

export function isSpaceWishesMessage(payload: unknown): payload is SpaceWishesMessage {
  return houseRoles<boolean>('isSpaceWishesMessage', { payload: HT(payload) });
}

/** This device in the house (`hausIdentity`), `""` for none. */
function meIn(spaceId: string): string {
  return hausIdentity(spaceId)?.deviceId ?? "";
}

/**
 * Send an own record to exactly the devices that may hold it — and to the
 * moderating nodes (2702x). A `node` record also goes to the node it names,
 * moderating or not: switched off, it is no longer among the moderating ones,
 * yet it is the one that must hear it — or it keeps signing answers and hides
 * that every member drops.
 */
function sendRecord(space: Space, kind: WishKind, record: WishRecord): void {
  const plan = houseRoles<{ message: SpaceWishesMessage; to: string[] }>('wishAddPlan', { space: HT(space), kind: HT(kind), record: HT(record), me: HT(meIn(space.id)) });
  for (const to of plan.to) sendSpaceSync(to, plan.message).catch(() => {});
  void sendToNodes(space, plan.message, (nodeId) => mayHoldWishRecord(space, kind, record, nodeId), kind === "node" ? record as WishNode : null);
}

// ── The house's nodes (4356) ─────────────────────────────────────────────────
//
// Every house node with an active house grant gets every record it may hold
// over its Olm line, the founder's switch „Wünsche moderieren“ or not; the
// switch decides only whether it may answer, hide and decide and whether it
// holds the private kinds. A moderating node without an Olm line keeps the
// sealed way of 2702x.

/** Test seam (tests/space-wishes-house-node.smoke.mjs): the house's nodes and their line without a server. */
type HouseNodeLine = { nodes: (spaceId: string) => string[]; send: (spaceId: string, nodeId: string, message: Record<string, unknown>) => Promise<boolean> };
let houseNodeLineForTest: HouseNodeLine | null = null;
export function setHouseNodeLineForTest(line: HouseNodeLine | null): void {
  houseNodeLineForTest = line;
}

/** The house's nodes with an active house grant — the ones with an Olm line (node-sender-keys.ts). */
async function houseWishNodes(spaceId: string): Promise<string[]> {
  if (houseNodeLineForTest) return houseNodeLineForTest.nodes(spaceId);
  try {
    const { houseNodeReadersOf } = await import("@/app/lib/node-sender-keys");
    return houseNodeReadersOf(spaceId);
  } catch {
    return [];
  }
}

/** Is `nodeId` one of the house's nodes with an active house grant? */
async function isHouseWishNode(spaceId: string, nodeId: string): Promise<boolean> {
  return isNodeId(nodeId) && (await houseWishNodes(spaceId)).includes(nodeId);
}

/** One Wünsche message to one house node over its Olm line (kind `space-wishes`, daemon/wishes.js). */
async function handToHouseNode(spaceId: string, nodeId: string, message: SpaceWishesMessage): Promise<boolean> {
  const me = meIn(spaceId);
  if (!me) return false;
  if (houseNodeLineForTest) return houseNodeLineForTest.send(spaceId, nodeId, { kind: "space-wishes", payload: message });
  try {
    const { sendToNodeOverOlm } = await import("@/app/lib/node-sender-keys");
    return await sendToNodeOverOlm({ myDeviceId: me, spaceId, nodeId, message: { kind: "space-wishes", payload: message } });
  } catch {
    return false;
  }
}

/**
 * A message to the house's nodes that may hold it: over the Olm line of every
 * house node, and the sealed way (2702x) to a moderating node the line did
 * not reach. `alsoGrant`: a `node` record goes to the node it names even when
 * that node no longer moderates (see `sendRecord`).
 */
async function sendToNodes(space: Space, message: SpaceWishesMessage, mayHold: (nodeId: string) => boolean, alsoGrant: WishNode | null): Promise<void> {
  const reached = new Set<string>();
  for (const nodeId of await houseWishNodes(space.id)) {
    if (mayHold(nodeId) && await handToHouseNode(space.id, nodeId, message)) reached.add(nodeId);
  }
  // 5202e: which granted nodes get it sealed (not reached over the line, a new grant too) is the core's.
  for (const node of houseRoles<WishNode[]>('wishSealedTargets', { space: HT(space), reached: HT([...reached]), alsoGrant: HT(alsoGrant) })) void postToNode(space.id, node, message);
}

/** What this device hands a house node: the founder everything the node may hold, a member what it signed itself. */
function snapshotsForHouseNode(space: Space, nodeId: string): SpaceWishesSnapshotMessage[] {
  return houseRoles<SpaceWishesSnapshotMessage[]>('wishSnapshotsForHouseNode', { space: HT(space), nodeId: HT(nodeId), me: HT(meIn(space.id)) });
}

/** On opening the Wünsche: every house node asked and handed what this device has for it. Returns the nodes the line reached. */
async function catchUpHouseNodes(space: Space, request: SpaceWishesMessage): Promise<Set<string>> {
  const reached = new Set<string>();
  for (const nodeId of await houseWishNodes(space.id)) {
    if (!(await handToHouseNode(space.id, nodeId, request))) continue;
    reached.add(nodeId);
    for (const snap of snapshotsForHouseNode(space, nodeId)) await handToHouseNode(space.id, nodeId, snap);
  }
  return reached;
}

/**
 * An own record that could not be signed when it was written (a key that
 * asked for a touch, a locked phone) stayed on this device and reached nobody.
 * On opening the Wünsche it is signed now and sent like a fresh one. Returns
 * how many went out.
 */
export async function sendPendingOwnWishRecords(spaceId: string): Promise<number> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  // 5202e: which own records still wait for their proof (area on, my member's, kind by kind) is the core's.
  const own = houseRoles<{ kind: WishKind; rec: WishRecord }[] | null>('wishUnsignedOwn', { space: HT(space ?? null), me: HT(meIn(spaceId)) });
  if (!own || !space) return 0;
  let n = 0;
  for (const { kind, rec } of own) {
    let proof: WishWriteProof | null = null;
    try { proof = await createWishWriteProof(kind, rec); } catch { proof = null; }
    if (!proof) return n;
    attachProof(kind, rec, proof);
    sendRecord(space, kind, { ...rec, writeProof: proof } as WishRecord);
    n += 1;
  }
  return n;
}

/**
 * The house's signed records as snapshot messages for `forDeviceId` — private
 * kinds only as far as that device may hold them, unsigned own records stay
 * home, about 300 kB a piece.
 */
export function buildWishSnapshots(spaceId: string, forDeviceId: string, onlySignedBy: string | null = null): SpaceWishesSnapshotMessage[] {
  return houseRoles<SpaceWishesSnapshotMessage[]>('buildWishSnapshots', { spaceId: HT(spaceId), forDeviceId: HT(forDeviceId), onlySignedBy: HT(onlySignedBy) });
}

/**
 * Ask the other members — and the moderating nodes, which keep the house's
 * Wünsche while its members are offline (Aras 2702aa) — for what they hold,
 * when the Wünsche area opens. The founder's device brings each node up to
 * date at the same moment (member list + snapshot, 2702x).
 */
export function requestSpaceWishes(spaceId: string): void {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const plan = houseRoles<{ message: SpaceWishesMessage; to: string[]; iAmFounder: boolean } | null>('wishRequestPlan', { spaceId: HT(spaceId), me: HT(meIn(spaceId)) });
  if (!plan) return;
  for (const to of plan.to) sendSpaceSync(to, plan.message).catch(() => {});
  void (async () => {
    // 4356: what never got signed goes out first, then every house node is caught up.
    await sendPendingOwnWishRecords(spaceId).catch(() => 0);
    const reached = await catchUpHouseNodes(space, plan.message);
    for (const node of houseRoles<WishNode[]>('wishSealedTargets', { space: HT(space), reached: HT([...reached]), alsoGrant: HT(null) })) {
      void postToNode(spaceId, node, plan.message);
      if (plan.iAmFounder) void pushWishesToNode(space, node);
    }
  })();
}

// ── A node that moderates (2702x) ────────────────────────────────────────────

/** One member as the node needs it: the name the house shows, and where to seal to. */
export interface WishNodeRosterMember {
  member_id: string;
  name: ShareableName;
  founder: boolean;
  /** Founder or „Wünsche moderieren“ — whom the node shows reports and decisions, and takes moderation from. */
  moderator: boolean;
  devices: { device_id: string; key_jwk: JsonWebKey }[];
}

/** The founder's member list for the node: `op: "roster"` — a member device ignores it. */
export interface WishNodeRosterMessage {
  kind: "space-wishes";
  op: "roster";
  space_id: string;
  founder_id: string;
  members: WishNodeRosterMember[];
  ts: string;
}

/**
 * The key a packet to `deviceId` is sealed to, as THIS device knows it: its
 * own (the software identity key, or on a hardware account its seal key), or a
 * learned/proven identity key with its certified seal key swapped in (2952).
 */
function sealKeyFor(deviceId: string, proven: JsonWebKey | null | undefined): JsonWebKey | null {
  // 3301 (H1): any own identity (a Haus may know this device under a profile).
  // 5202e: which key is taken is the core's; the keys are read and derived here.
  const me = ownIdentityForDevice(deviceId);
  const own = me?.deviceId === deviceId;
  const ownKeys = !!me?.privateKeyJwk && !!me?.publicKeyJwk;
  const pick = houseRoles<{ use?: JsonWebKey; sealOf?: JsonWebKey } | null>('wishSealKeyPick', {
    own: HT(own), ownPrivate: HT(!!me?.privateKeyJwk), ownPublic: HT(me?.publicKeyJwk ?? null),
    sealCert: HT(own && !ownKeys ? getOwnSealCert()?.jwk ?? null : null),
    learned: HT(own ? null : getLearnedIdentityKey(deviceId) ?? null), proven: HT(own ? null : proven ?? null),
  });
  if (!pick) return null;
  return pick.use ?? (pick.sealOf ? getSealingKey(deviceId, pick.sealOf) : null);
}

/**
 * The name the node gets for a member — the node shows it to the house, so it
 * goes through the SENDING cascade (0.1.60): the name the member gave the
 * house, else the name this device knows without its own nickname for him,
 * else none (`NO_NAME`; the node then shows no name instead of a placeholder).
 * 4016m: before, the display cascade went here and my private nickname for a
 * member could reach the node.
 */
function rosterName(member: { deviceId: string; displayName?: ShareableName }): ShareableName {
  const given = member.displayName;
  // 5202e: whether the member's own name stands (not empty, no device id) is the core's.
  if (given && houseRoles<boolean>('wishRosterNameStands', { given: HT(given) })) return given;
  return resolveKnownShareableName(member.deviceId) ?? NO_NAME;
}

/** What the roster asks of this device: the key to seal to (as JSON text — its member order), the name the house shows. */
/** What the node roster asks of the web (also the site's packet, 4016f). */
export const WISH_ROSTER_RULES: HouseSyncRules = {
  sealKey: (deviceId: string, proven: JsonWebKey | null | undefined) => JSON.stringify(sealKeyFor(deviceId, proven)),
  memberName: rosterName,
};

/** The house's members for the node — names as the house shows them, devices with the key to seal to. */
export function wishNodeRoster(space: Space): WishNodeRosterMember[] {
  return houseRoles<WishNodeRosterMember[]>('wishNodeRoster', { space: HT(space) }, WISH_ROSTER_RULES);
}

/**
 * The founder's device brings a moderating node up to date: the member list,
 * then the whole house's Wünsche (a moderator may hold every kind).
 */
export async function pushWishesToNode(space: Space, node: { nodeId: string; nodeKeyJwk: JsonWebKey }): Promise<void> {
  const roster = houseRoles<WishNodeRosterMessage | null>('wishNodeRosterMessage', { space: HT(space), me: HT(meIn(space.id)) }, WISH_ROSTER_RULES);
  if (!roster) return;
  if (!(await postToNode(space.id, node, roster))) return;
  for (const snap of buildWishSnapshots(space.id, node.nodeId)) await postToNode(space.id, node, snap);
}

/**
 * A `node_wishes` frame: a packet a moderating node sealed to this device.
 * The node and the house are the server's stamp; the packet is opened only
 * for a house of this device and a node id.
 */
export async function applyIncomingNodeWishes(frame: { space_id?: unknown; node_id?: unknown; enc?: unknown }): Promise<void> {
  const spaceId = typeof frame?.space_id === "string" ? frame.space_id : "";
  const nodeId = typeof frame?.node_id === "string" ? frame.node_id : "";
  if (!houseRoles<boolean>('nodeWishesFrom', { spaceId: HT(spaceId), nodeId: HT(nodeId) })) return;
  const payload = await openFromNode(frame.enc, hausIdentity(spaceId));
  await takeNodeWishesPayload(spaceId, nodeId, payload);
}

/** 3510cz: the same packet over the node's Olm line (`node-member-line.ts`, kind `space-wishes`). */
export async function applyNodeWishesMessage(msg: Record<string, unknown>, ctx: { spaceId: string; nodeId: string }): Promise<void> {
  if (!houseRoles<boolean>('nodeWishesFrom', { spaceId: HT(ctx.spaceId), nodeId: HT(ctx.nodeId) })) return;
  await takeNodeWishesPayload(ctx.spaceId, ctx.nodeId, msg?.payload);
}

async function takeNodeWishesPayload(spaceId: string, nodeId: string, payload: unknown): Promise<void> {
  // 4356: a house node with an active house grant keeps the Wünsche, moderating or not.
  const houseNode = await isHouseWishNode(spaceId, nodeId);
  const plan = houseRoles<{ do: "none" } | { do: "take" } | { do: "answerOff"; grant: WishNode; snapshot: SpaceWishesSnapshotMessage }>('nodeWishesPlan', {
    spaceId: HT(spaceId), nodeId: HT(nodeId), payload: HT(payload), houseNode: HT(houseNode), me: HT(meIn(spaceId)),
  });
  if (plan.do === "take") await applyIncomingSpaceWishes(payload as SpaceWishesMessage, { spaceId, senderDeviceId: nodeId, houseNode });
  else if (plan.do === "answerOff") await postToNode(spaceId, plan.grant, plan.snapshot);
}

/** The authenticated envelope a message arrived in — the only thing a sender cannot claim. */
export interface SpaceWishesEnvelope {
  spaceId: string;
  senderDeviceId: string;
  /** 4356: the sender is one of the house's nodes with an active house grant (checked by the caller). */
  houseNode?: boolean;
}

type WishNotice = { wishId: string; itemText: string; status: WishStatus };

/** One record through the core's receive check; stored → the change event, a notice → shown. */
async function applyIncomingRecord(spaceId: string, kind: WishKind, rec: unknown, now: number, senderDeviceId: string, live: boolean): Promise<boolean> {
  const out = await houseWishesAsync<{ stored: boolean; notice: WishNotice | null }>('applyWishRecord', {
    spaceId: HT(spaceId), kind: HT(kind), record: HT(rec), now: HT(now), sender: HT(senderDeviceId), live: HT(live), me: HT(meIn(spaceId)),
  }, roleRules, (v) => { if (v.stored) dispatchChanged(spaceId); });
  if (out.notice) {
    const space = loadSpaces().find((s) => s.id === spaceId);
    if (space) notifyWishAnswer(space, out.notice);
  }
  return out.stored;
}

type IncomingPlan =
  | { do: "none" }
  | { do: "add"; now: number; kind: WishKind; record: unknown }
  | { do: "snapshot"; now: number; items: { kind: WishKind; record: unknown }[] }
  | { do: "memberRequest"; now: number; snapshots: SpaceWishesSnapshotMessage[] }
  | { do: "nodeRequest"; now: number; line: SpaceWishesSnapshotMessage[]; grant: WishNode | null; sealed: SpaceWishesSnapshotMessage[] };

/**
 * A `space-wishes` message from the house sync. The house is the envelope's;
 * the message may only repeat it, and the authenticated sender must be a
 * member there — otherwise nothing changes and no snapshot goes out. Each
 * record is then checked against ITS signer, not against the sender.
 */
export async function applyIncomingSpaceWishes(message: SpaceWishesMessage, envelope: SpaceWishesEnvelope): Promise<void> {
  const spaceId = envelope?.spaceId ?? "";
  const sender = envelope?.senderDeviceId ?? "";
  const plan = houseRoles<IncomingPlan>('wishIncoming', { message: HT(message), envelope: HT(envelope), me: HT(meIn(spaceId)) });
  switch (plan.do) {
    case "add":
      await applyIncomingRecord(spaceId, plan.kind, plan.record, plan.now, sender, true);
      return;
    case "snapshot":
      for (const it of plan.items) await applyIncomingRecord(spaceId, it.kind, it.record, plan.now, sender, false);
      return;
    case "memberRequest":
      for (const snap of plan.snapshots) await sendSpaceSync(sender, snap).catch(() => {});
      return;
    case "nodeRequest": {
      // 4356: a house node asks — answered over its Olm line; 2702x: a
      // moderating node without one over its sealed way.
      let viaLine = false;
      for (const snap of plan.line) viaLine = (await handToHouseNode(spaceId, sender, snap)) || viaLine;
      if (plan.grant && !viaLine) for (const snap of plan.sealed) await postToNode(spaceId, plan.grant, snap);
      return;
    }
  }
}

// ── Writing (own records) ────────────────────────────────────────────────────

/*
 * 4016d: the writers run on the core (`core/src/cards/house/wishes_writes.rs`,
 * card 6 6.141 part 9d, start module): each writer's checks and record, the
 * one way an own record goes into the store (house, area, member, lock, form,
 * right, bound), the proof on the stored record, what follows a decision, and
 * what the screens read. Here stay the signature, the sending, the wake call
 * of an answer, bringing a switched-on node up to date, and the ids.
 */

/**
 * Fired with `detail: { spaceId }` when an own record could not be signed: it
 * stays on this device and no member takes it. The Wünsche area says so.
 */
export const SPACE_WISHES_UNSIGNED_EVENT = "aregoland-space-wishes-unsigned";

export type WishWriteResult =
  | { ok: true; record: WishRecord }
  | { ok: false; reason: "no-house" | "feature-off" | "not-member" | "not-allowed" | "invalid" | "full" | "unchanged" }
  /** A running lock: shown where the action is blocked (end, reason, points — 6.65's rule, no separate page). */
  | { ok: false; reason: "locked"; until: string };

/** The core's writers and the kind each writes. */
const WRITER_KIND = {
  postWish: "wish", addWishPoint: "point", addWishComment: "comment", castWishVote: "ballot", setWishVerdict: "verdict",
  setWishHidden: "hide", setWishRules: "rules", setWishNode: "node", reportWishItem: "report", decideWishReport: "decision",
  setWishLockNote: "lockNote", setWishLock: "lock", liftWishLock: "lock", revokeWishPoints: "decision",
} as const satisfies Record<string, WishKind>;

/** What the core asks while building a record: a new record's id, drawn exactly where it is built. */
const writeRules: HouseSyncRules = { newId: () => crypto.randomUUID() };

/** Put the fresh proof on the STORED record, as long as it is still the same one. */
function attachProof(kind: WishKind, record: WishRecord, proof: WishWriteProof): void {
  houseWishesAct<null>('attachWishProof', { kind: HT(kind), record: HT(record), proof: HT(proof) });
}

/**
 * The one way an own record leaves this device: the core checks, builds and
 * stores it (the list shows it at once); it is signed and sent after —
 * without a signature it stays local and the unsigned event says so.
 */
async function writeOwn(spaceId: string, writer: keyof typeof WRITER_KIND, input: Record<string, unknown>): Promise<WishWriteResult> {
  const kind: WishKind = WRITER_KIND[writer];
  const out = await houseWishesAsync<WishWriteResult>('wishWrite', {
    writer: HT(writer), spaceId: HT(spaceId), input: HT(input), me: HT(meIn(spaceId)),
  }, writeRules, (v) => { if (v.ok) dispatchChanged(spaceId); });
  if (!out.ok) return out;
  const record = out.record;
  let proof: WishWriteProof | null = null;
  try { proof = await createWishWriteProof(kind, record); } catch { proof = null; }
  if (!proof) {
    try {
      if (typeof window !== "undefined" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent(SPACE_WISHES_UNSIGNED_EVENT, { detail: { spaceId } }));
      }
    } catch { /* no window */ }
    return out;
  }
  const signed = { ...record, writeProof: proof } as WishRecord;
  attachProof(kind, record, proof);
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (space) sendRecord(space, kind, signed);
  return { ok: true, record: signed };
}

/** Send a new wish (category from the house's list); nobody can change it afterwards. */
export function postWish(spaceId: string, input: { text: string; category: string }): Promise<WishWriteResult> {
  return writeOwn(spaceId, "postWish", input);
}

/** Add a sub-point under a wish. Nobody can change it afterwards. */
export function addWishPoint(spaceId: string, wishId: string, text: string): Promise<WishWriteResult> {
  return writeOwn(spaceId, "addWishPoint", { wishId, text });
}

/** Comment under a wish. */
export function addWishComment(spaceId: string, wishId: string, text: string): Promise<WishWriteResult> {
  return writeOwn(spaceId, "addWishComment", { wishId, text });
}

/** The own ballot of this house, or null. */
export function ownBallot(spaceId: string): WishBallot | null {
  return houseRoles<WishBallot | null>('ownBallot', { spaceId: HT(spaceId), me: HT(meIn(spaceId)) });
}

/**
 * Vote Ja/Egal/Nein on a wish or sub-point; `null` takes the vote back.
 * „Egal“ goes into the ballot's `egal` list, never into `votes` (3004).
 */
export function castWishVote(spaceId: string, itemId: string, vote: WishVote | null): Promise<WishWriteResult> {
  return writeOwn(spaceId, "castWishVote", { itemId, vote });
}

/**
 * The house's answer on one or more items with ONE reason („first these 3“).
 * Each item gets its own verdict record; author and voters hear of it with
 * ONE content-free wake call (2702e).
 */
export async function setWishVerdicts(
  spaceId: string,
  items: readonly { itemId: string; itemKind: "wish" | "point" }[],
  status: WishStatus,
  reason: string,
): Promise<WishWriteResult[]> {
  const out: WishWriteResult[] = [];
  for (const it of items) out.push(await writeOwn(spaceId, "setWishVerdict", { itemId: it.itemId, itemKind: it.itemKind, status, reason }));
  const sent = houseRoles<string[]>('wishVerdictsSent', { results: HT(out) }); // 5202e: written and signed
  const space = loadSpaces().find((s) => s.id === spaceId);
  const identity = hausIdentity(spaceId);
  if (sent.length > 0 && space && identity?.deviceId && identity.publicKeyJwk) {
    const me = wishMemberIdOf(space, identity.deviceId);
    wakeSpaceMembers({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk }, space,
      { important: verdictAudience(spaceId, sent, me) });
  }
  return out;
}

/** Who hears of an answer on these items (2702e): authors and voters, without the one who answered. */
export function verdictAudience(spaceId: string, itemIds: readonly string[], exceptMemberId: string | null): string[] {
  return houseRoles<string[]>('verdictAudience', { spaceId: HT(spaceId), itemIds: HT(itemIds), exceptMemberId: HT(exceptMemberId) });
}

/** Hide (or show again) a comment, sub-point or wish, with its reason. */
export function setWishHidden(
  spaceId: string,
  targetId: string,
  targetKind: "wish" | "point" | "comment",
  hidden: boolean,
  reason: string,
): Promise<WishWriteResult> {
  return writeOwn(spaceId, "setWishHidden", { targetId, targetKind, hidden, reason });
}

/** The house's moderation rules: the founder's record, or our defaults. */
export function readWishRules(spaceId: string): WishRuleValues {
  return houseRoles<WishRuleValues>('readWishRules', { spaceId: HT(spaceId) });
}

/** The founder sets the house's rules; running locks and given points keep their dates. */
export function setWishRules(spaceId: string, values: WishRuleValues): Promise<WishWriteResult> {
  return writeOwn(spaceId, "setWishRules", { values });
}

/**
 * 2702x — the founder lets a house node moderate the Wünsche, or no longer
 * (`moderates: false`), and names it as the house sees it. Switched on, the
 * node is brought up to date at once (member list + snapshot).
 */
export async function setWishNode(
  spaceId: string,
  input: { nodeId: string; nodeKeyJwk: JsonWebKey; label: string; moderates: boolean },
): Promise<WishWriteResult> {
  const result = await writeOwn(spaceId, "setWishNode", input);
  if (houseRoles<{ push: boolean }>('wishAfterWrite', { writer: HT("setWishNode"), input: HT(input), result: HT(result) }).push) {
    const space = loadSpaces().find((s) => s.id === spaceId);
    const grant = space ? activeWishNode(space, input.nodeId) : null;
    if (space && grant) void pushWishesToNode(space, grant);
  }
  return result;
}

/** The founder's grant for this node, switched on or off — or null if he never gave one. */
export function wishNodeGrant(spaceId: string, nodeId: string): WishNode | null {
  return houseRoles<WishNode | null>('wishNodeGrant', { spaceId: HT(spaceId), nodeId: HT(nodeId) });
}

/** Report a wish, sub-point or comment as Spam or Beleidigung — to the moderators only. */
export function reportWishItem(
  spaceId: string,
  targetId: string,
  targetKind: "wish" | "point" | "comment",
  offence: WishOffence,
): Promise<WishWriteResult> {
  return writeOwn(spaceId, "reportWishItem", { targetId, targetKind, offence });
}

/**
 * A moderator decides on a reported item: `violation` (hidden, points by the
 * house rules, and the ladder's lock at the new total — a running longer lock
 * is not shortened), `hide-only` (hidden, no points) or `no-violation`.
 */
export async function decideWishReport(
  spaceId: string,
  input: { targetId: string; targetKind: "wish" | "point" | "comment"; offence: WishOffence; outcome: WishOutcome; hideReason: string },
): Promise<WishWriteResult> {
  const result = await writeOwn(spaceId, "decideWishReport", { targetId: input.targetId, targetKind: input.targetKind, offence: input.offence, outcome: input.outcome });
  // 5202e: what follows a decision (the hide, whose lock to look at) is the core's.
  const next = houseRoles<{ hide: boolean; lockFor: string | null }>('wishAfterWrite', { writer: HT("decideWishReport"), input: HT(input), result: HT(result) });
  if (next.hide) {
    await setWishHidden(spaceId, input.targetId, input.targetKind, true, input.hideReason);
  }
  if (next.lockFor !== null) {
    const personId = next.lockFor;
    const days = houseRoles<number>('wishLockAfterDecision', { spaceId: HT(spaceId), personId: HT(personId) });
    if (days > 0) await setWishLock(spaceId, personId, days, input.hideReason);
  }
  return result;
}

/** Give a lock of `days` days from now, with its reason (required). Writes the house-wide `lock` and the private `lockNote`. */
export async function setWishLock(spaceId: string, personId: string, days: number, reason: string): Promise<WishWriteResult> {
  const t = houseRoles<{ setAt: string; until: string } | null>('wishLockTimes', { days: HT(days) });
  if (!t) return { ok: false, reason: "invalid" };
  const note = await writeOwn(spaceId, "setWishLockNote", { personId, lockSetAt: t.setAt, reason });
  if (!note.ok) return note;
  return writeOwn(spaceId, "setWishLock", { personId, setAt: t.setAt, until: t.until });
}

/** „Sperre aufheben“: the person may write again now. */
export function liftWishLock(spaceId: string, personId: string): Promise<WishWriteResult> {
  return writeOwn(spaceId, "liftWishLock", { personId });
}

/** What the locked person sees where an action is blocked (6.65): the end, the reason, the points counting now — or null. */
export function ownWishLockNotice(spaceId: string, now = Date.now()): { until: string; reason: string | null; points: number } | null {
  return houseRoles('ownWishLockNotice', { spaceId: HT(spaceId), now: HT(now), me: HT(meIn(spaceId)) });
}

/** „Zurücknehmen“: the points of this decision no longer count. */
export function revokeWishPoints(spaceId: string, targetId: string): Promise<WishWriteResult> {
  return writeOwn(spaceId, "revokeWishPoints", { targetId });
}

/** Does this house hold any Wünsche content (for the switch-off question, 6.61)? */
export function spaceHasWishes(spaceId: string): boolean {
  return houseRoles<boolean>('spaceHasWishes', { spaceId: HT(spaceId) });
}
