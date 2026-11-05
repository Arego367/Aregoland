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

import { findSpaceMember, loadSpaces, memberDisplayName, memberRoleList, type Space } from "@/app/lib/spaces-domain";
import { getLearnedIdentityKey, getSealingKey } from "@/app/lib/learned-identity-keys";
import { getOwnSealCert } from "@/app/lib/device-seal-key";
import { openFromNode, postToNode } from "@/app/lib/space-wishes-node";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import { localKey, readLocalList, writeLocal, type LocalKey } from "@/app/lib/local-store";
import { createWishWriteProof, isWishNodeProof, verifyWishNodeProof, verifyWishWriteProof, type WishNodeProof, type WishWriteProof } from "@/app/lib/space-wishes-signature";
import { wakeSpaceMembers } from "@/app/lib/space-wake";
import { notifyWishAnswer } from "@/app/lib/space-wishes-notify";
import { WISH_RULE_DEFAULTS, WISH_RULE_LIMITS, lockDaysFor, pointsFor, wishRulesAreValid, type WishOffence, type WishRuleValues } from "@/app/lib/space-wishes-rules";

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

/** Kinds that are written once and never again. */
const IMMUTABLE: ReadonlySet<WishKind> = new Set(["wish", "point", "comment", "report"]);

/** Kinds that only moderators (and for a decision: its person) may hold. */
const PRIVATE: ReadonlySet<WishKind> = new Set(["report", "decision", "lockNote"]);

/** 2702x: what a node may write — the moderation kinds, never a person's. */
const NODE_KINDS: ReadonlySet<WishKind> = new Set(["verdict", "hide", "decision", "lock", "lockNote"]);

/** Kinds a running lock stops (2702e: post, comment, sub-point, vote). Reading and reporting stay. */
const LOCKED_KINDS: ReadonlySet<WishKind> = new Set(["wish", "point", "comment", "ballot"]);

export const WISH_TEXT_MAX = 2000;
export const WISH_POINT_MAX = 500;
export const WISH_COMMENT_MAX = 2000;
export const WISH_REASON_MAX = 1000;
export const WISH_CATEGORY_MAX = 40;
const ID_MAX = 128;
export const WISH_NODE_LABEL_MAX = 120;
/** Entries in one ballot — every wish and sub-point a person can vote on. */
const BALLOT_MAX_ENTRIES = 10_000;

/**
 * Upper bounds per house and kind. Each record carries its signature (about a
 * kilobyte), and everything lies in this device's storage; a house that
 * reaches a bound takes no more of that kind until the forum is cleaned up.
 */
export const WISH_CAPS: Readonly<Record<WishKind, number>> = {
  wish: 1000,
  point: 3000,
  comment: 5000,
  ballot: 5000,
  verdict: 4000,
  hide: 5000,
  rules: 1,
  report: 5000,
  decision: 5000,
  lock: 5000,
  lockNote: 5000,
  node: 50,
};

// ── Store ────────────────────────────────────────────────────────────────────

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

/** One event for every kind: a list view reads all of them together. */
export const SPACE_WISHES_CHANGED_EVENT = "aregoland-space-wishes-changed";

/** Kinds in the order a snapshot applies them: what others point at comes first. */
export const WISH_KINDS: readonly WishKind[] = ["node", "rules", "lock", "wish", "point", "comment", "ballot", "verdict", "hide", "report", "decision", "lockNote"];
const KNOWN_KINDS = new Set<string>(WISH_KINDS);

function isKnownKind(kind: unknown): kind is WishKind {
  return typeof kind === "string" && KNOWN_KINDS.has(kind);
}

function readAll<T extends WishRecord>(kind: WishKind): T[] {
  return readLocalList<T>(STORE[kind].key);
}

/** All records of one kind of one house from this device's store. */
export function readWishRecords<T extends WishRecord>(kind: WishKind, spaceId: string): T[] {
  return readAll<T>(kind).filter((r) => r?.spaceId === spaceId);
}

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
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
 * overwritten (the stores span all houses of the device, as in 1051a). True if
 * the store changed.
 */
function storeRecord(kind: WishKind, record: WishRecord): boolean {
  const all = readAll<WishRecord>(kind);
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (all[idx].spaceId !== record.spaceId) return false;
    if (IMMUTABLE.has(kind)) return false;
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    if (all.filter((r) => r.spaceId === record.spaceId).length >= WISH_CAPS[kind]) return false;
    all.push(record);
  }
  writeLocal(STORE[kind].key, JSON.stringify(all));
  dispatchChanged(record.spaceId);
  return true;
}

// ── Form ─────────────────────────────────────────────────────────────────────

function str(v: unknown, max: number, { empty = false } = {}): v is string {
  return typeof v === "string" && v.length <= max && (empty || v.trim().length > 0);
}

function isoOk(v: unknown): v is string {
  return typeof v === "string" && Number.isFinite(Date.parse(v));
}

/**
 * Does the record have exactly the form of its kind? Checked before anything
 * else, on what is sent and on what arrives: a record with a missing reason or
 * an unknown status is refused, not repaired.
 */
export function wishRecordIsWellFormed(kind: WishKind, rec: unknown): rec is WishRecord {
  if (!rec || typeof rec !== "object") return false;
  const r = rec as Record<string, unknown>;
  if (!str(r.id, ID_MAX) || !str(r.spaceId, ID_MAX) || !isoOk(r.updatedAt)) return false;
  switch (kind) {
    case "wish":
      return str(r.text, WISH_TEXT_MAX) && str(r.category, WISH_CATEGORY_MAX)
        && str(r.authorId, ID_MAX) && isoOk(r.createdAt);
    case "point":
      return str(r.wishId, ID_MAX) && str(r.text, WISH_POINT_MAX) && str(r.authorId, ID_MAX) && isoOk(r.createdAt);
    case "comment":
      return str(r.wishId, ID_MAX) && str(r.text, WISH_COMMENT_MAX) && str(r.authorId, ID_MAX) && isoOk(r.createdAt);
    case "ballot": {
      if (!str(r.voterId, ID_MAX) || r.id !== ballotId(r.voterId)) return false;
      const v = r.votes;
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const entries = Object.entries(v as Record<string, unknown>);
      if (!entries.every(([k, x]) => k.length > 0 && k.length <= ID_MAX && WISH_VOTES.includes(x as WishVote))) return false;
      if (r.egal === undefined) return entries.length <= BALLOT_MAX_ENTRIES;
      const e = r.egal;
      if (!Array.isArray(e) || entries.length + e.length > BALLOT_MAX_ENTRIES) return false;
      // One vote per item: an id once, and not also in `votes`.
      return e.every((k) => str(k, ID_MAX) && !Object.prototype.hasOwnProperty.call(v, k)) && new Set(e).size === e.length;
    }
    case "verdict":
      return str(r.itemId, ID_MAX) && r.id === verdictId(r.itemId)
        && (r.itemKind === "wish" || r.itemKind === "point")
        && WISH_STATUSES.includes(r.status as WishStatus)
        && str(r.reason, WISH_REASON_MAX) && str(r.byId, ID_MAX);
    case "hide":
      return str(r.targetId, ID_MAX) && r.id === hideId(r.targetId)
        && (r.targetKind === "wish" || r.targetKind === "point" || r.targetKind === "comment")
        && typeof r.hidden === "boolean"
        && str(r.reason, WISH_REASON_MAX) && str(r.byId, ID_MAX);
    case "rules":
      return r.id === rulesId(r.spaceId) && str(r.byId, ID_MAX) && wishRulesAreValid(r);
    case "report":
      return str(r.targetId, ID_MAX) && isTargetKind(r.targetKind) && isOffence(r.offence)
        && str(r.reporterId, ID_MAX) && isoOk(r.createdAt);
    case "decision": {
      if (!str(r.targetId, ID_MAX) || r.id !== decisionId(r.targetId) || !isTargetKind(r.targetKind)) return false;
      if (!str(r.personId, ID_MAX) || !isOffence(r.offence) || !str(r.byId, ID_MAX) || !isoOk(r.decidedAt)) return false;
      if (typeof r.revoked !== "boolean" || typeof r.points !== "number" || !Number.isInteger(r.points)) return false;
      if (r.outcome === "violation") {
        return r.points >= 0 && r.points <= WISH_RULE_LIMITS.maxPointsPerReport
          && isoOk(r.expiresAt) && Date.parse(r.expiresAt) > Date.parse(r.decidedAt);
      }
      return (r.outcome === "hide-only" || r.outcome === "no-violation") && r.points === 0 && r.expiresAt === null;
    }
    case "lock":
      return str(r.personId, ID_MAX) && r.id === lockId(r.personId) && isoOk(r.setAt) && isoOk(r.until)
        && Date.parse(r.until) > Date.parse(r.setAt) && typeof r.lifted === "boolean" && str(r.byId, ID_MAX);
    case "lockNote":
      return str(r.personId, ID_MAX) && r.id === lockNoteId(r.personId) && isoOk(r.lockSetAt)
        && str(r.reason, WISH_REASON_MAX) && str(r.byId, ID_MAX);
    case "node":
      return isNodeId(r.nodeId) && r.id === nodeGrantId(r.nodeId) && isPublicP256(r.nodeKeyJwk)
        && str(r.label, WISH_NODE_LABEL_MAX) && typeof r.moderates === "boolean" && str(r.byId, ID_MAX);
  }
}

/** A node id as the server hands them out (`node-<base64url>`); no device id has this form. */
export function isNodeId(v: unknown): v is string {
  return typeof v === "string" && /^node-[A-Za-z0-9_-]{8,64}$/.test(v);
}

/** A PUBLIC P-256 key — a private part (`d`) is refused, it must never travel. */
function isPublicP256(v: unknown): v is JsonWebKey {
  if (!v || typeof v !== "object") return false;
  const k = v as Record<string, unknown>;
  return k.kty === "EC" && k.crv === "P-256" && str(k.x, 64) && str(k.y, 64) && !("d" in k);
}

function isTargetKind(v: unknown): v is "wish" | "point" | "comment" {
  return v === "wish" || v === "point" || v === "comment";
}

function isOffence(v: unknown): v is WishOffence {
  return v === "spam" || v === "insult";
}

export function ballotId(voterId: string): string { return `ballot:${voterId}`; }

const egalSets = new WeakMap<WishBallot, ReadonlySet<string>>();

/** The vote of this ballot on one item — from `votes` or the `egal` list (3004) — or null. */
export function ballotVote(b: WishBallot | null | undefined, itemId: string): WishVote | null {
  if (!b) return null;
  const v = Object.prototype.hasOwnProperty.call(b.votes, itemId) ? b.votes[itemId] : undefined;
  if (v) return v;
  if (!b.egal?.length) return null;
  let set = egalSets.get(b);
  if (!set) { set = new Set(b.egal); egalSets.set(b, set); }
  return set.has(itemId) ? "egal" : null;
}
export function verdictId(itemId: string): string { return `verdict:${itemId}`; }
export function hideId(targetId: string): string { return `hide:${targetId}`; }
export function rulesId(spaceId: string): string { return `rules:${spaceId}`; }
export function decisionId(targetId: string): string { return `decision:${targetId}`; }
export function lockId(personId: string): string { return `lock:${personId}`; }
export function lockNoteId(personId: string): string { return `locknote:${personId}`; }
export function nodeGrantId(nodeId: string): string { return `node:${nodeId}`; }

/** The person's lock that runs at `now` (not lifted, not ended) — or null. */
export function activeWishLock(spaceId: string, personId: string, now = Date.now()): WishLock | null {
  const l = readWishRecords<WishLock>("lock", spaceId).find((x) => x.personId === personId);
  return l && !l.lifted && Date.parse(l.until) > now ? l : null;
}

/** The author of a wish, sub-point or comment as this device holds it — or null. */
export function wishTargetAuthor(spaceId: string, targetId: string, targetKind: "wish" | "point" | "comment"): string | null {
  const rec = readWishRecords<WishEntry | WishPoint | WishComment>(targetKind, spaceId).find((r) => r.id === targetId);
  return rec?.authorId ?? null;
}

// ── Who may write what ───────────────────────────────────────────────────────

/**
 * 2702x: the founder's grant for a node that moderates here NOW — the newest
 * `node` record for it, written by the house's CURRENT founder, switched on.
 * A grant of an earlier founder counts no more after a hand-over.
 */
export function activeWishNode(space: Space, nodeId: string): WishNode | null {
  if (!isNodeId(nodeId) || !space.founderId) return null;
  const g = readWishRecords<WishNode>("node", space.id).find((r) => r.nodeId === nodeId);
  return g && g.moderates && g.byId === space.founderId && !!g.writeProof ? g : null;
}

/**
 * All nodes that moderate the Wünsche of this house now — one per node, its
 * grant as `activeWishNode` reads it.
 *
 * 3299u: this used to keep a record only if `activeWishNode(…) === g`. Both
 * sides come from `readWishRecords`, which parses the list fresh on every
 * call, so the two were never the same object and the list was always empty:
 * a member's own wish never went to the node and reached it only with the
 * founder's next snapshot.
 */
export function activeWishNodes(space: Space): WishNode[] {
  const out = new Map<string, WishNode>();
  for (const g of readWishRecords<WishNode>("node", space.id)) {
    if (out.has(g.nodeId)) continue;
    const active = activeWishNode(space, g.nodeId);
    if (active) out.set(g.nodeId, active);
  }
  return [...out.values()];
}

/** The member a device writes for: its roster id, or the founder's id. A moderating node writes for itself. */
export function wishMemberIdOf(space: Space, deviceId: string): string | null {
  if (!deviceId) return null;
  if (isNodeId(deviceId)) return activeWishNode(space, deviceId) ? deviceId : null;
  const m = findSpaceMember(space.members, deviceId);
  if (m) return m.deviceId;
  return space.founderId && space.founderId === deviceId ? space.founderId : null;
}

/**
 * May this device moderate the Wünsche of this house (answer, hide, decide
 * reports, points, locks)? The founder, and whoever holds a role with the
 * right „Wünsche moderieren“ (`moderateWishes`, Aras 2702an: „wer die Rolle
 * hat, der darf das, mehr nicht, weniger auch nicht“) — no admin bypass. A
 * custom role named like a built-in one never counts (863f).
 */
export function mayModerateWishes(space: Space, deviceId: string): boolean {
  if (!deviceId) return false;
  if (isNodeId(deviceId)) return !!activeWishNode(space, deviceId);
  if (space.founderId === deviceId) return true;
  const m = findSpaceMember(space.members, deviceId);
  if (!m) return false;
  if (space.founderId && m.deviceId === space.founderId) return true;
  const roles = memberRoleList(m);
  if (roles.includes("founder")) return true;
  // 3005d: a role from a DELEGATE-signed grant does not carry this founder-only
  // right (see `memberCanModerateBlocks`).
  if (m.roleGrant?.issuer_id) return false;
  return roles.some((r) => r !== "admin" && r !== "founder" && r !== "guest"
    && (space.customRoles ?? []).find((cr) => cr.name === r)?.permissions.moderateWishes === true);
}

/**
 * May `signerDeviceId` write this record into this house — decided with THIS
 * device's own knowledge of the house (roster, roles), never with what the
 * record says about itself (S17). The record must already be well-formed.
 *
 *  - wish/point/comment: the author is the signer's member; write-once.
 *  - ballot: only the voter's own ballot.
 *  - verdict/hide: founder or „Wünsche moderieren“, written in his own name.
 *  - rules: the founder only.
 *  - report: in the reporter's own name.
 *  - decision: a moderator, about the item's real author.
 *  - lock/lockNote: a moderator.
 *  - node: the founder only (2702x).
 *  A moderating node (2702x) writes only the moderation kinds, in its own name.
 */
export function mayWriteWishRecord(space: Space, kind: WishKind, record: WishRecord, signerDeviceId: string): boolean {
  const memberId = wishMemberIdOf(space, signerDeviceId);
  if (!memberId) return false;
  // 2702x: a node moderates and nothing else — it is not a person.
  if (isNodeId(signerDeviceId) && !NODE_KINDS.has(kind)) return false;
  switch (kind) {
    case "wish":
    case "point":
    case "comment":
      return (record as WishEntry).authorId === memberId;
    case "ballot":
      return (record as WishBallot).voterId === memberId;
    case "verdict":
    case "hide":
      return (record as WishVerdict).byId === memberId && mayModerateWishes(space, signerDeviceId);
    case "rules":
      return !!space.founderId && memberId === space.founderId && (record as WishRules).byId === memberId;
    case "report":
      return (record as WishReport).reporterId === memberId;
    case "decision": {
      // The person is read from THIS device's copy of the item, never taken from
      // the decision: otherwise a moderator could book points on anybody.
      const d = record as WishDecision;
      return d.byId === memberId && mayModerateWishes(space, signerDeviceId)
        && wishTargetAuthor(space.id, d.targetId, d.targetKind) === d.personId;
    }
    case "lock":
    case "lockNote":
      return (record as WishLock).byId === memberId && mayModerateWishes(space, signerDeviceId);
    case "node":
      return !!space.founderId && memberId === space.founderId && (record as WishNode).byId === memberId;
  }
}

/**
 * May the device `deviceId` hold this record at all? Public kinds: every
 * member device. A report: moderators only. A decision: moderators and the
 * person it is about.
 */
export function mayHoldWishRecord(space: Space, kind: WishKind, record: WishRecord, deviceId: string): boolean {
  if (!PRIVATE.has(kind)) return true;
  if (mayModerateWishes(space, deviceId)) return true;
  return (kind === "decision" || kind === "lockNote")
    && (record as WishDecision | WishLockNote).personId === wishMemberIdOf(space, deviceId);
}

// ── Transport ────────────────────────────────────────────────────────────────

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
  return !!payload && typeof payload === "object" && (payload as { kind?: unknown }).kind === "space-wishes";
}

/** Every member device of the house except this one — the founder included. */
function recipients(space: Space): string[] {
  const me = hausIdentity(space.id)?.deviceId ?? "";
  const ids = new Set<string>();
  for (const m of space.members ?? []) {
    if (m.deviceId) ids.add(m.deviceId);
    for (const d of m.memberDevices?.devices ?? []) if (d?.deviceId) ids.add(d.deviceId);
  }
  if (space.founderId) ids.add(space.founderId);
  ids.delete(me);
  ids.delete("aregoland");
  return [...ids];
}

function broadcast(space: Space, message: SpaceWishesMessage): void {
  for (const to of recipients(space)) sendSpaceSync(to, message).catch(() => {});
}

/**
 * Send an own record to exactly the devices that may hold it — and to the
 * moderating nodes (2702x). A `node` record also goes to the node it names,
 * moderating or not: switched off, it is no longer among the moderating ones,
 * yet it is the one that must hear it — or it keeps signing answers and hides
 * that every member drops.
 */
function sendRecord(space: Space, kind: WishKind, record: WishRecord): void {
  const message: SpaceWishesMessage = { kind: "space-wishes", op: "add", space_id: space.id, record_kind: kind, record, ts: new Date().toISOString() };
  for (const to of recipients(space)) {
    if (mayHoldWishRecord(space, kind, record, to)) sendSpaceSync(to, message).catch(() => {});
  }
  void sendToNodes(space, message, (nodeId) => mayHoldWishRecord(space, kind, record, nodeId), kind === "node" ? record as WishNode : null);
}

// ── The house's nodes (4356) ─────────────────────────────────────────────────
//
// WHY. Up to 4356 a wish went to a node only while the founder had switched
// „Wünsche moderieren“ on for it (the `node` record, 2702x). A house whose
// founder never pressed that switch — the Aregoland house and KZ — handed its
// node nothing: KZ showed no wish at all. Since 3510 a house's node with an
// active house grant holds the house state and has an Olm line to every
// member; it keeps the house's Wünsche like everything else of the house.
// So now EVERY such node gets every record it may hold over that line, the
// switch or not. The switch decides only what it always meant: whether the
// node may answer, hide and decide, and whether it holds the private kinds
// (`mayHoldWishRecord` — a node without the switch is no moderator).
// A moderating node without an Olm line (no house state yet) keeps the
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
  const me = hausIdentity(spaceId)?.deviceId ?? "";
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
  const sealed = activeWishNodes(space);
  if (alsoGrant && !sealed.some((n) => n.nodeId === alsoGrant.nodeId)) sealed.push(alsoGrant);
  for (const node of sealed) if (!reached.has(node.nodeId)) void postToNode(space.id, node, message);
}

/**
 * What this device hands a house node so it holds the house's Wünsche: the
 * founder everything the node may hold, a member what it signed itself — the
 * node takes from a member nothing else (daemon/wishes.js `takesAdd`).
 */
function snapshotsForHouseNode(space: Space, nodeId: string): SpaceWishesSnapshotMessage[] {
  const me = hausIdentity(space.id)?.deviceId ?? "";
  const iAmFounder = !!space.founderId && wishMemberIdOf(space, me) === space.founderId;
  return buildWishSnapshots(space.id, nodeId, iAmFounder ? null : me);
}

/**
 * On opening the Wünsche: every house node asked for what it holds and handed
 * what this device has for it. Returns the nodes the Olm line reached.
 */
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
 * asked for a touch, a locked phone) stayed on this device and reached nobody
 * — no one listened to SPACE_WISHES_UNSIGNED_EVENT. On opening the Wünsche it
 * is signed now and sent like a fresh one. Returns how many went out.
 */
export async function sendPendingOwnWishRecords(spaceId: string): Promise<number> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || space.features?.wishes !== true) return 0;
  const memberId = wishMemberIdOf(space, hausIdentity(spaceId)?.deviceId ?? "");
  if (!memberId) return 0;
  let n = 0;
  for (const kind of WISH_KINDS) {
    for (const rec of readWishRecords(kind, spaceId)) {
      if (rec.writeProof || writtenForOf(kind, rec) !== memberId) continue;
      let proof: WishWriteProof | null = null;
      try { proof = await createWishWriteProof(kind, rec); } catch { proof = null; }
      if (!proof) return n;
      attachProof(kind, rec, proof);
      sendRecord(space, kind, { ...rec, writeProof: proof } as WishRecord);
      n += 1;
    }
  }
  return n;
}

/** The member a record is written in the name of. */
function writtenForOf(kind: WishKind, rec: WishRecord): string {
  switch (kind) {
    case "wish": case "point": case "comment": return (rec as WishEntry).authorId;
    case "ballot": return (rec as WishBallot).voterId;
    case "report": return (rec as WishReport).reporterId;
    default: return (rec as { byId?: string }).byId ?? "";
  }
}

/** A snapshot travels in pieces of about this size (the server takes 1 MiB per body). */
const SNAPSHOT_BUDGET_BYTES = 300_000;

function chunkBySize<T>(items: readonly T[], budget: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const item of items) {
    const s = JSON.stringify(item)?.length ?? 0;
    if (cur.length > 0 && size + s > budget) { out.push(cur); cur = []; size = 0; }
    cur.push(item);
    size += s;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * The house's signed records as snapshot messages for `forDeviceId` — private
 * kinds only as far as that device may hold them. Unsigned own records stay home.
 */
export function buildWishSnapshots(spaceId: string, forDeviceId: string, onlySignedBy: string | null = null): SpaceWishesSnapshotMessage[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const out: SpaceWishesSnapshotMessage[] = [];
  for (const kind of WISH_KINDS) {
    const items = readWishRecords(kind, spaceId)
      .filter((r) => !!r.writeProof && mayHoldWishRecord(space, kind, r, forDeviceId))
      .filter((r) => onlySignedBy === null || (r.writeProof as { signer_id?: string }).signer_id === onlySignedBy);
    for (const chunk of chunkBySize(items, SNAPSHOT_BUDGET_BYTES)) {
      out.push({ kind: "space-wishes", op: "snapshot", space_id: spaceId, records: { [kind]: chunk }, ts: new Date().toISOString() });
    }
  }
  return out;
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
  const message: SpaceWishesMessage = { kind: "space-wishes", op: "request", space_id: spaceId, ts: new Date().toISOString() };
  broadcast(space, message);
  const iAmFounder = !!space.founderId && wishMemberIdOf(space, hausIdentity(spaceId)?.deviceId ?? "") === space.founderId;
  void (async () => {
    // 4356: what never got signed goes out first, then every house node is caught up.
    await sendPendingOwnWishRecords(spaceId).catch(() => 0);
    const reached = await catchUpHouseNodes(space, message);
    for (const node of activeWishNodes(space)) {
      if (reached.has(node.nodeId)) continue;
      void postToNode(spaceId, node, message);
      if (iAmFounder) void pushWishesToNode(space, node);
    }
  })();
}

// ── A node that moderates (2702x) ────────────────────────────────────────────

/** One member as the node needs it: the name the house shows, and where to seal to. */
export interface WishNodeRosterMember {
  member_id: string;
  name: string;
  founder: boolean;
  /** Founder or „Wünsche moderieren“ — whom the node shows reports and decisions, and takes moderation from. */
  moderator: boolean;
  devices: { device_id: string; key_jwk: JsonWebKey }[];
}

/**
 * The founder's member list for the node: `op: "roster"` — never a
 * `SpaceWishesMessage`, a member device has no use for it and ignores it.
 */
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
 * No key known → the node cannot reach that device directly; what the node
 * writes still reaches it through the other members' snapshots.
 */
function sealKeyFor(deviceId: string, proven: JsonWebKey | null | undefined): JsonWebKey | null {
  // 3301 (H1): any own identity (a Haus may know this device under a profile).
  const me = ownIdentityForDevice(deviceId);
  if (me?.deviceId === deviceId) {
    if (me.privateKeyJwk && me.publicKeyJwk) return me.publicKeyJwk;
    return getOwnSealCert()?.jwk ?? null;
  }
  const identityKey = getLearnedIdentityKey(deviceId) ?? proven ?? null;
  return identityKey ? getSealingKey(deviceId, identityKey) : null;
}

/** The house's members for the node — names as the house shows them, devices with the key to seal to. */
export function wishNodeRoster(space: Space): WishNodeRosterMember[] {
  const out: WishNodeRosterMember[] = [];
  for (const m of space.members ?? []) {
    if (!m.deviceId) continue;
    const devices: { device_id: string; key_jwk: JsonWebKey }[] = [];
    const main = sealKeyFor(m.deviceId, m.memberDevices?.identityPublicKeyJwk);
    if (main) devices.push({ device_id: m.deviceId, key_jwk: main });
    for (const d of m.memberDevices?.devices ?? []) {
      if (!d?.deviceId || d.deviceId === m.deviceId) continue;
      const k = sealKeyFor(d.deviceId, d.publicKeyJwk);
      if (k) devices.push({ device_id: d.deviceId, key_jwk: k });
    }
    out.push({
      member_id: m.deviceId, name: memberDisplayName(m), founder: m.deviceId === space.founderId,
      moderator: mayModerateWishes(space, m.deviceId), devices,
    });
  }
  return out;
}

/**
 * The founder's device brings a moderating node up to date: the member list,
 * then the whole house's Wünsche (a moderator may hold every kind). Called
 * when the founder switches the node on and whenever he opens the Wünsche.
 */
export async function pushWishesToNode(space: Space, node: { nodeId: string; nodeKeyJwk: JsonWebKey }): Promise<void> {
  if (!space.founderId || wishMemberIdOf(space, hausIdentity(space.id)?.deviceId ?? "") !== space.founderId) return;
  const roster: WishNodeRosterMessage = {
    kind: "space-wishes", op: "roster", space_id: space.id, founder_id: space.founderId,
    members: wishNodeRoster(space), ts: new Date().toISOString(),
  };
  if (!(await postToNode(space.id, node, roster))) return;
  for (const snap of buildWishSnapshots(space.id, node.nodeId)) await postToNode(space.id, node, snap);
}

/**
 * A `node_wishes` frame: a packet a moderating node sealed to this device.
 * The node and the house are the server's stamp; the packet is taken only
 * while the founder's grant for that node is on, and then it is an ordinary
 * `space-wishes` message from that node — every record checked against its
 * own signer.
 */
export async function applyIncomingNodeWishes(frame: { space_id?: unknown; node_id?: unknown; enc?: unknown }): Promise<void> {
  const spaceId = typeof frame?.space_id === "string" ? frame.space_id : "";
  const nodeId = typeof frame?.node_id === "string" ? frame.node_id : "";
  if (!spaceId || !isNodeId(nodeId)) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return;
  const payload = await openFromNode(frame.enc, hausIdentity(spaceId));
  await takeNodeWishesPayload(space, nodeId, payload);
}

/**
 * 3510cz: the same packet over the node's Olm line (`node-member-line.ts`,
 * kind `space-wishes`) — the way a node that holds the house state writes.
 * Taken by the same rule as the sealed path above.
 */
export async function applyNodeWishesMessage(msg: Record<string, unknown>, ctx: { spaceId: string; nodeId: string }): Promise<void> {
  const space = loadSpaces().find((s) => s.id === ctx.spaceId);
  if (!space || !isNodeId(ctx.nodeId)) return;
  await takeNodeWishesPayload(space, ctx.nodeId, msg?.payload);
}

async function takeNodeWishesPayload(space: Space, nodeId: string, payload: unknown): Promise<void> {
  // 4356: a house node with an active house grant keeps the Wünsche, moderating or not.
  const houseNode = await isHouseWishNode(space.id, nodeId);
  if (!activeWishNode(space, nodeId) && !houseNode) {
    await answerSwitchedOffNode(space, nodeId, payload);
    return;
  }
  if (!isSpaceWishesMessage(payload) || payload.space_id !== space.id) return;
  await applyIncomingSpaceWishes(payload, { spaceId: space.id, senderDeviceId: nodeId, houseNode });
}

/**
 * A node the founder switched off that still asks (it was offline when the
 * switch-off went out; it asks the founder on every login): the founder's
 * device answers with the switched-off grant and nothing else, so the node
 * stops moderating. Nothing it sends is taken.
 */
async function answerSwitchedOffNode(space: Space, nodeId: string, payload: unknown): Promise<void> {
  const g = wishNodeGrant(space.id, nodeId);
  if (!g || g.moderates || !g.writeProof || !space.founderId || g.byId !== space.founderId) return;
  if (wishMemberIdOf(space, hausIdentity(space.id)?.deviceId ?? "") !== space.founderId) return;
  if (!isSpaceWishesMessage(payload) || payload.op !== "request" || payload.space_id !== space.id) return;
  const snap: SpaceWishesSnapshotMessage = { kind: "space-wishes", op: "snapshot", space_id: space.id, records: { node: [g] }, ts: new Date().toISOString() };
  await postToNode(space.id, g, snap);
}

/** The authenticated envelope a message arrived in — the only thing a sender cannot claim. */
export interface SpaceWishesEnvelope {
  spaceId: string;
  senderDeviceId: string;
  /** 4356: the sender is one of the house's nodes with an active house grant (checked by the caller). */
  houseNode?: boolean;
}

/**
 * An answer notices only when it arrives LIVE (op `add`) and is fresh — a
 * snapshot brings a new device or a late joiner the whole history, and every
 * old answer would ring once (2702bp).
 */
const ANSWER_NOTICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

async function applyIncomingRecord(space: Space, kind: WishKind, rec: unknown, now: number, senderDeviceId: string, live: boolean): Promise<boolean> {
  if (!wishRecordIsWellFormed(kind, rec) || rec.spaceId !== space.id) return false;
  const proof = await verifyAnyWishProof(space, kind, rec, now);
  if (!proof) return false;
  if (!mayWriteWishRecord(space, kind, rec, proof.signer_id)) return false;
  // A private record that reached a device which may not hold it is dropped.
  if (!mayHoldWishRecord(space, kind, rec, hausIdentity(space.id)?.deviceId ?? "")) return false;
  if (refusedByLock(space, kind, rec, proof.signer_id, senderDeviceId, now)) return false;
  const before = kind === "verdict" ? readWishRecords<WishVerdict>("verdict", space.id).find((v) => v.id === rec.id)?.status : undefined;
  if (!storeRecord(kind, rec)) return false;
  if (kind === "verdict" && live && (rec as WishVerdict).status !== before
    && now - Date.parse((rec as WishVerdict).updatedAt) < ANSWER_NOTICE_MAX_AGE_MS) {
    noticeAnswer(space, rec as WishVerdict);
  }
  return true;
}

/**
 * Whose proof is it: a member's account chain, or (2702x) a moderating node's
 * key — read from the founder's `node` record this device holds, never from
 * the proof. Returns the signer id either way.
 */
async function verifyAnyWishProof(space: Space, kind: WishKind, rec: WishRecord, now: number): Promise<{ signer_id: string } | null> {
  if (isWishNodeProof(rec.writeProof)) {
    const grant = activeWishNode(space, rec.writeProof.signer_id);
    if (!grant) return null;
    return verifyWishNodeProof(rec, { spaceId: space.id, kind, nodeId: grant.nodeId, nodeKeyJwk: grant.nodeKeyJwk, now });
  }
  return verifyWishWriteProof(rec, { spaceId: space.id, kind, now });
}

/** A NEW status reaches its author and its voters as a notice on this device (6.135) — live and fresh only. */
function noticeAnswer(space: Space, v: WishVerdict): void {
  const me = wishMemberIdOf(space, hausIdentity(space.id)?.deviceId ?? "");
  if (!me || v.byId === me) return;
  const item = readWishRecords<WishEntry | WishPoint>(v.itemKind, space.id).find((r) => r.id === v.itemId);
  if (!item) return;
  const voted = readWishRecords<WishBallot>("ballot", space.id).some((b) => b.voterId === me && !!ballotVote(b, v.itemId));
  if (item.authorId !== me && !voted) return;
  const wishId = v.itemKind === "point" ? (item as WishPoint).wishId : item.id;
  notifyWishAnswer(space, { wishId, itemText: item.text, status: v.status });
}

/**
 * A running lock stops what its person DELIVERS — from any of their devices,
 * whatever the record's own stamp says (a stamp is the writer's word; a
 * back-dated one would walk past a date check). What is already here stays,
 * the ballot included („an existing vote stays“).
 *
 * What ANOTHER member hands on is taken: an honest device holds only what it
 * took before it knew of the lock, so a snapshot brings a newcomer the
 * person's earlier wishes and votes instead of hiding their history for the
 * length of the lock.
 */
function refusedByLock(space: Space, kind: WishKind, rec: WishRecord, signerDeviceId: string, senderDeviceId: string, now: number): boolean {
  if (!LOCKED_KINDS.has(kind)) return false;
  const memberId = wishMemberIdOf(space, signerDeviceId);
  if (!memberId || wishMemberIdOf(space, senderDeviceId) !== memberId) return false;
  if (!activeWishLock(space.id, memberId, now)) return false;
  const here = readWishRecords(kind, space.id).find((r) => r.id === rec.id);
  return !here || here.updatedAt !== rec.updatedAt;
}

/**
 * A `space-wishes` message from the house sync. The house is the envelope's;
 * the message may only repeat it, and the authenticated sender must be a
 * member there — otherwise nothing changes and no snapshot goes out. Each
 * record is then checked against ITS signer, not against the sender.
 */
export async function applyIncomingSpaceWishes(message: SpaceWishesMessage, envelope: SpaceWishesEnvelope): Promise<void> {
  const spaceId = envelope?.spaceId ?? "";
  const sender = envelope?.senderDeviceId ?? "";
  if (!message || !spaceId || message.space_id !== spaceId) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || (!wishMemberIdOf(space, sender) && !(envelope.houseNode === true && isNodeId(sender)))) return;
  const now = Date.now();
  switch (message.op) {
    case "add":
      if (isKnownKind(message.record_kind)) await applyIncomingRecord(space, message.record_kind, message.record, now, sender, true);
      return;
    case "request":
      if (isNodeId(sender)) {
        // 4356: a house node asks — answered over its Olm line; 2702x: a
        // moderating node without one over its sealed way.
        let viaLine = false;
        if (envelope.houseNode === true) {
          for (const snap of snapshotsForHouseNode(space, sender)) viaLine = (await handToHouseNode(spaceId, sender, snap)) || viaLine;
        }
        const node = activeWishNode(space, sender);
        if (node && !viaLine) for (const snap of buildWishSnapshots(spaceId, sender)) await postToNode(spaceId, node, snap);
      } else if (sender !== (hausIdentity(spaceId)?.deviceId ?? "")) {
        for (const snap of buildWishSnapshots(spaceId, sender)) await sendSpaceSync(sender, snap).catch(() => {});
      }
      return;
    case "snapshot": {
      const records = message.records && typeof message.records === "object" ? message.records : {};
      for (const kind of WISH_KINDS) {
        const items = records[kind];
        if (!Array.isArray(items)) continue;
        for (const rec of items) await applyIncomingRecord(space, kind, rec, now, sender, false);
      }
      return;
    }
  }
}

// ── Writing (own records) ────────────────────────────────────────────────────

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

function newId(): string {
  return crypto.randomUUID();
}

/** Stamp: now, and at least 1 ms after the record's previous stamp (a lagging clock must not lose an own change). */
function stampAfter(prev?: string): string {
  const p = ts(prev);
  return new Date(Math.max(Date.now(), p + 1)).toISOString();
}

/**
 * Check, store, sign, send — the one way an own record leaves this device.
 * Stored first (the list shows it at once), signed and sent after; without a
 * signature it stays local and the unsigned event says so.
 */
async function writeOwn(spaceId: string, kind: WishKind, build: (space: Space, me: string, memberId: string) => WishRecord | null): Promise<WishWriteResult> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return { ok: false, reason: "no-house" };
  // 2702x: the founder's word on a node stays writable with the area off —
  // renaming or removing a node must reach its grant either way.
  if (space.features?.wishes !== true && kind !== "node") return { ok: false, reason: "feature-off" };
  const me = hausIdentity(spaceId)?.deviceId ?? "";
  const memberId = wishMemberIdOf(space, me);
  if (!memberId) return { ok: false, reason: "not-member" };
  if (LOCKED_KINDS.has(kind)) {
    const lock = activeWishLock(spaceId, memberId);
    if (lock) return { ok: false, reason: "locked", until: lock.until };
  }
  const record = build(space, me, memberId);
  if (!record || !wishRecordIsWellFormed(kind, record)) return { ok: false, reason: "invalid" };
  if (!mayWriteWishRecord(space, kind, record, me)) return { ok: false, reason: "not-allowed" };
  const before = readWishRecords(kind, spaceId).length;
  if (!storeRecord(kind, record)) {
    return { ok: false, reason: before >= WISH_CAPS[kind] ? "full" : "unchanged" };
  }
  let proof: WishWriteProof | null = null;
  try { proof = await createWishWriteProof(kind, record); } catch { proof = null; }
  if (!proof) {
    try {
      if (typeof window !== "undefined" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent(SPACE_WISHES_UNSIGNED_EVENT, { detail: { spaceId } }));
      }
    } catch { /* no window */ }
    return { ok: true, record };
  }
  const signed = { ...record, writeProof: proof } as WishRecord;
  attachProof(kind, record, proof);
  sendRecord(space, kind, signed);
  return { ok: true, record: signed };
}

/** Put the fresh proof on the STORED record, as long as it is still the same one. */
function attachProof(kind: WishKind, record: WishRecord, proof: WishWriteProof): void {
  const all = readAll<WishRecord>(kind);
  const idx = all.findIndex((r) => r.id === record.id && r.spaceId === record.spaceId);
  if (idx < 0 || all[idx].updatedAt !== record.updatedAt || all[idx].writeProof) return;
  all[idx] = { ...all[idx], writeProof: proof };
  writeLocal(STORE[kind].key, JSON.stringify(all));
}

const clean = (s: string) => s.trim();

/**
 * Send a new wish. Nobody can change it afterwards. The category must be one
 * of the house's list as this device holds it (receivers do not re-check: the
 * founder may have edited the list since, and an old wish keeps its category).
 */
export function postWish(spaceId: string, input: { text: string; category: string }): Promise<WishWriteResult> {
  if (!readWishRules(spaceId).categories.includes(input.category.trim())) return Promise.resolve({ ok: false, reason: "invalid" });
  return writeOwn(spaceId, "wish", (_s, _me, memberId) => {
    const now = new Date().toISOString();
    return { id: newId(), spaceId, text: clean(input.text), category: clean(input.category), authorId: memberId, createdAt: now, updatedAt: now };
  });
}

/** Add a sub-point under a wish. Nobody can change it afterwards. */
export function addWishPoint(spaceId: string, wishId: string, text: string): Promise<WishWriteResult> {
  return writeOwn(spaceId, "point", (_s, _me, memberId) => {
    const now = new Date().toISOString();
    return { id: newId(), spaceId, wishId, text: clean(text), authorId: memberId, createdAt: now, updatedAt: now };
  });
}

/** Comment under a wish. */
export function addWishComment(spaceId: string, wishId: string, text: string): Promise<WishWriteResult> {
  return writeOwn(spaceId, "comment", (_s, _me, memberId) => {
    const now = new Date().toISOString();
    return { id: newId(), spaceId, wishId, text: clean(text), authorId: memberId, createdAt: now, updatedAt: now };
  });
}

/** The own ballot of this house, or null. */
export function ownBallot(spaceId: string): WishBallot | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const memberId = space ? wishMemberIdOf(space, hausIdentity(spaceId)?.deviceId ?? "") : null;
  if (!memberId) return null;
  return readWishRecords<WishBallot>("ballot", spaceId).find((b) => b.voterId === memberId) ?? null;
}

/**
 * Vote Ja/Egal/Nein on a wish or sub-point; `null` takes the vote back. Tapping
 * the same vote again is the caller's „take back“ — it passes `null`. „Egal“
 * goes into the ballot's `egal` list, never into `votes` (3004, see
 * `WishBallot`); an „egal“ still in `votes` moves there on the next vote.
 */
export function castWishVote(spaceId: string, itemId: string, vote: WishVote | null): Promise<WishWriteResult> {
  return writeOwn(spaceId, "ballot", (_s, _me, memberId) => {
    const prev = readWishRecords<WishBallot>("ballot", spaceId).find((b) => b.voterId === memberId);
    const votes: Record<string, WishVote> = {};
    const egal = new Set(prev?.egal ?? []);
    for (const [k, x] of Object.entries(prev?.votes ?? {})) {
      if (x === "egal") egal.add(k); else votes[k] = x;
    }
    delete votes[itemId];
    egal.delete(itemId);
    if (vote === "egal") egal.add(itemId); else if (vote) votes[itemId] = vote;
    return {
      id: ballotId(memberId), spaceId, voterId: memberId, votes,
      ...(egal.size > 0 ? { egal: [...egal] } : {}),
      updatedAt: stampAfter(prev?.updatedAt),
    };
  });
}

/**
 * The house's answer on one or more items with ONE reason („first these 3“).
 * Each item gets its own verdict record; all of them or none are refused for
 * a missing right or an empty reason.
 */
export async function setWishVerdicts(
  spaceId: string,
  items: readonly { itemId: string; itemKind: "wish" | "point" }[],
  status: WishStatus,
  reason: string,
): Promise<WishWriteResult[]> {
  const out: WishWriteResult[] = [];
  for (const it of items) {
    out.push(await writeOwn(spaceId, "verdict", (_s, _me, memberId) => {
      const prev = readWishRecords<WishVerdict>("verdict", spaceId).find((v) => v.itemId === it.itemId);
      return { id: verdictId(it.itemId), spaceId, itemId: it.itemId, itemKind: it.itemKind, status, reason: clean(reason), byId: memberId, updatedAt: stampAfter(prev?.updatedAt) };
    }));
  }
  // Author and voters hear of it (2702e) — ONE wake call for all answered items,
  // content-free like every house wake-up; the answer itself travels in the sync.
  const sent = out.flatMap((r) => (r.ok && r.record.writeProof ? [(r.record as WishVerdict).itemId] : []));
  const space = loadSpaces().find((s) => s.id === spaceId);
  const identity = hausIdentity(spaceId);
  if (sent.length > 0 && space && identity?.deviceId && identity.publicKeyJwk) {
    const me = wishMemberIdOf(space, identity.deviceId);
    wakeSpaceMembers({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk }, space,
      { important: verdictAudience(spaceId, sent, me) });
  }
  return out;
}

/**
 * Who hears of an answer on these items (2702e): the author of each item and
 * everyone who voted on it — member ids, without the one who answered.
 */
export function verdictAudience(spaceId: string, itemIds: readonly string[], exceptMemberId: string | null): string[] {
  const ids = new Set(itemIds);
  const out = new Set<string>();
  for (const w of readWishRecords<WishEntry>("wish", spaceId)) if (ids.has(w.id)) out.add(w.authorId);
  for (const p of readWishRecords<WishPoint>("point", spaceId)) if (ids.has(p.id)) out.add(p.authorId);
  for (const b of readWishRecords<WishBallot>("ballot", spaceId)) {
    if (itemIds.some((id) => ballotVote(b, id) !== null)) out.add(b.voterId);
  }
  if (exceptMemberId) out.delete(exceptMemberId);
  return [...out];
}

/** Hide (or show again) a comment, sub-point or wish, with its reason. */
export function setWishHidden(
  spaceId: string,
  targetId: string,
  targetKind: "wish" | "point" | "comment",
  hidden: boolean,
  reason: string,
): Promise<WishWriteResult> {
  return writeOwn(spaceId, "hide", (_s, _me, memberId) => {
    const prev = readWishRecords<WishHide>("hide", spaceId).find((h) => h.targetId === targetId);
    return { id: hideId(targetId), spaceId, targetId, targetKind, hidden, reason: clean(reason), byId: memberId, updatedAt: stampAfter(prev?.updatedAt) };
  });
}

/** The house's moderation rules: the founder's record, or our defaults. */
export function readWishRules(spaceId: string): WishRuleValues {
  const r = readWishRecords<WishRules>("rules", spaceId)[0];
  if (!r) return { ...WISH_RULE_DEFAULTS, ladder: WISH_RULE_DEFAULTS.ladder.map((s) => ({ ...s })), categories: [...WISH_RULE_DEFAULTS.categories] };
  return {
    spamPoints: r.spamPoints, insultPoints: r.insultPoints, windowDays: r.windowDays,
    // A record from before categories (2702au form) falls back to the defaults instead of breaking the area.
    ladder: r.ladder.map((s) => ({ ...s })), banSuggestAt: r.banSuggestAt, categories: [...(r.categories ?? WISH_RULE_DEFAULTS.categories)],
  };
}

/**
 * The founder sets the house's rules („Zurücksetzen“ passes the defaults).
 * Refused for anyone else and for a ladder whose steps overtake each other.
 * Running locks and given points keep their dates — the change reaches only
 * what is decided after it.
 */
export function setWishRules(spaceId: string, values: WishRuleValues): Promise<WishWriteResult> {
  return writeOwn(spaceId, "rules", (_s, _me, memberId) => {
    const prev = readWishRecords<WishRules>("rules", spaceId)[0];
    return {
      id: rulesId(spaceId), spaceId, byId: memberId,
      spamPoints: values.spamPoints, insultPoints: values.insultPoints, windowDays: values.windowDays,
      ladder: values.ladder.map((s) => ({ from: s.from, days: s.days })), banSuggestAt: values.banSuggestAt,
      categories: values.categories.map((c) => c.trim()),
      updatedAt: stampAfter(prev?.updatedAt),
    };
  });
}

/**
 * 2702x — the founder lets a house node moderate the Wünsche, or no longer
 * (`moderates: false`), and names it as the house sees it. The node key comes
 * from the server's node list (`SpaceNode.public_key`); it is what the node's
 * proofs are checked against on every member device. Switched on, the node is
 * brought up to date at once (member list + snapshot).
 */
export async function setWishNode(
  spaceId: string,
  input: { nodeId: string; nodeKeyJwk: JsonWebKey; label: string; moderates: boolean },
): Promise<WishWriteResult> {
  const { kty, crv, x, y } = input.nodeKeyJwk as { kty?: string; crv?: string; x?: string; y?: string };
  const nodeKeyJwk = { kty, crv, x, y } as JsonWebKey;
  const result = await writeOwn(spaceId, "node", (_s, _me, memberId) => {
    const prev = readWishRecords<WishNode>("node", spaceId).find((r) => r.nodeId === input.nodeId);
    return {
      id: nodeGrantId(input.nodeId), spaceId, nodeId: input.nodeId, nodeKeyJwk,
      label: clean(input.label).slice(0, WISH_NODE_LABEL_MAX), moderates: input.moderates,
      byId: memberId, updatedAt: stampAfter(prev?.updatedAt),
    };
  });
  if (result.ok && input.moderates) {
    const space = loadSpaces().find((s) => s.id === spaceId);
    const grant = space ? activeWishNode(space, input.nodeId) : null;
    if (space && grant) void pushWishesToNode(space, grant);
  }
  return result;
}

/** The founder's grant for this node, switched on or off — or null if he never gave one. */
export function wishNodeGrant(spaceId: string, nodeId: string): WishNode | null {
  return readWishRecords<WishNode>("node", spaceId).find((r) => r.nodeId === nodeId) ?? null;
}

/** Report a wish, sub-point or comment as Spam or Beleidigung — to the moderators only. */
export function reportWishItem(
  spaceId: string,
  targetId: string,
  targetKind: "wish" | "point" | "comment",
  offence: WishOffence,
): Promise<WishWriteResult> {
  return writeOwn(spaceId, "report", (_s, _me, memberId) => {
    const now = new Date().toISOString();
    return { id: newId(), spaceId, targetId, targetKind, offence, reporterId: memberId, createdAt: now, updatedAt: now };
  });
}

/**
 * A moderator decides on a reported item:
 *  - `violation`    — the item is hidden with `hideReason`, its author gets the
 *                     points of the house rules for this offence, counting for
 *                     the rules' window from now;
 *  - `hide-only`    — hidden with `hideReason`, no points;
 *  - `no-violation` — nothing happens to the item, no points.
 * A later decision on the same item replaces the earlier one.
 */
export async function decideWishReport(
  spaceId: string,
  input: { targetId: string; targetKind: "wish" | "point" | "comment"; offence: WishOffence; outcome: WishOutcome; hideReason: string },
): Promise<WishWriteResult> {
  const personId = wishTargetAuthor(spaceId, input.targetId, input.targetKind);
  if (!personId) return { ok: false, reason: "invalid" };
  const rules = readWishRules(spaceId);
  const result = await writeOwn(spaceId, "decision", (_s, _me, memberId) => {
    const prev = readWishRecords<WishDecision>("decision", spaceId).find((d) => d.targetId === input.targetId);
    const now = Date.now();
    const violation = input.outcome === "violation";
    return {
      id: decisionId(input.targetId), spaceId, targetId: input.targetId, targetKind: input.targetKind,
      personId, offence: input.offence, outcome: input.outcome,
      points: violation ? pointsFor(input.offence, rules) : 0,
      decidedAt: new Date(now).toISOString(),
      expiresAt: violation ? new Date(now + rules.windowDays * 86_400_000).toISOString() : null,
      revoked: false, byId: memberId, updatedAt: stampAfter(prev?.updatedAt),
    };
  });
  if (result.ok && input.outcome !== "no-violation") {
    await setWishHidden(spaceId, input.targetId, input.targetKind, true, input.hideReason);
  }
  // „Verstoß“ does what the preview said: the ladder of the house rules at the
  // new total. A running longer lock is not shortened.
  if (result.ok && input.outcome === "violation") {
    const total = readWishRecords<WishDecision>("decision", spaceId)
      .filter((d) => d.personId === personId && d.outcome === "violation" && !d.revoked && !!d.expiresAt && Date.parse(d.expiresAt) > Date.now())
      .reduce((n, d) => n + d.points, 0);
    const days = lockDaysFor(total, rules);
    const running = activeWishLock(spaceId, personId);
    if (days > 0 && (!running || Date.parse(running.until) < Date.now() + days * 86_400_000)) {
      await setWishLock(spaceId, personId, days, input.hideReason);
    }
  }
  return result;
}

/**
 * Give a lock of `days` days from now, with its reason (required). Replaces a
 * running one. Writes the house-wide `lock` and the private `lockNote`.
 */
export async function setWishLock(spaceId: string, personId: string, days: number, reason: string): Promise<WishWriteResult> {
  if (!Number.isInteger(days) || days < 1 || days > WISH_RULE_LIMITS.maxLockDays) return { ok: false, reason: "invalid" };
  const setAt = new Date().toISOString();
  const until = new Date(Date.parse(setAt) + days * 86_400_000).toISOString();
  const prevNote = readWishRecords<WishLockNote>("lockNote", spaceId).find((n) => n.personId === personId);
  const note = await writeOwn(spaceId, "lockNote", (_s, _me, memberId) => (
    { id: lockNoteId(personId), spaceId, personId, lockSetAt: setAt, reason: clean(reason), byId: memberId, updatedAt: stampAfter(prevNote?.updatedAt) }
  ));
  if (!note.ok) return note;
  return writeOwn(spaceId, "lock", (_s, _me, memberId) => {
    const prev = readWishRecords<WishLock>("lock", spaceId).find((l) => l.personId === personId);
    return { id: lockId(personId), spaceId, personId, setAt, until, lifted: false, byId: memberId, updatedAt: stampAfter(prev?.updatedAt) };
  });
}

/** „Sperre aufheben“: the person may write again now. */
export function liftWishLock(spaceId: string, personId: string): Promise<WishWriteResult> {
  const prev = readWishRecords<WishLock>("lock", spaceId).find((l) => l.personId === personId);
  if (!prev || prev.lifted) return Promise.resolve({ ok: false, reason: "unchanged" });
  return writeOwn(spaceId, "lock", (_s, _me, memberId) => {
    const { writeProof: _p, ...bare } = prev;
    return { ...bare, lifted: true, byId: memberId, updatedAt: stampAfter(prev.updatedAt) };
  });
}

/**
 * What the locked person sees where an action is blocked (6.65's rule: no
 * separate page): the end, the reason, and the points counting now — or null
 * without a running lock.
 */
export function ownWishLockNotice(spaceId: string, now = Date.now()): { until: string; reason: string | null; points: number } | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const memberId = space ? wishMemberIdOf(space, hausIdentity(spaceId)?.deviceId ?? "") : null;
  if (!memberId) return null;
  const lock = activeWishLock(spaceId, memberId, now);
  if (!lock) return null;
  const note = readWishRecords<WishLockNote>("lockNote", spaceId).find((n) => n.personId === memberId && n.lockSetAt === lock.setAt);
  const points = readWishRecords<WishDecision>("decision", spaceId)
    .filter((d) => d.personId === memberId && d.outcome === "violation" && !d.revoked && !!d.expiresAt && Date.parse(d.expiresAt) > now)
    .reduce((n, d) => n + d.points, 0);
  return { until: lock.until, reason: note?.reason ?? null, points };
}

/** „Zurücknehmen“: the points of this decision no longer count. */
export function revokeWishPoints(spaceId: string, targetId: string): Promise<WishWriteResult> {
  const prev = readWishRecords<WishDecision>("decision", spaceId).find((d) => d.targetId === targetId);
  if (!prev || prev.outcome !== "violation" || prev.revoked) return Promise.resolve({ ok: false, reason: "unchanged" });
  return writeOwn(spaceId, "decision", (_s, _me, memberId) => {
    const { writeProof: _p, ...bare } = prev;
    return { ...bare, revoked: true, byId: memberId, updatedAt: stampAfter(prev.updatedAt) };
  });
}

/** Does this house hold any Wünsche content (for the switch-off question, 6.61)? */
export function spaceHasWishes(spaceId: string): boolean {
  return readWishRecords("wish", spaceId).length > 0;
}
