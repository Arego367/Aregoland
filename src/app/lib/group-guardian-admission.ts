/**
 * Being taken into a group — who decides (1730).
 *
 * Aras (1703x): a child under 12 is taken into a group like anyone else; if it
 * has a guardian, the invitation goes to the guardian first and only counts
 * after his yes. From 12 the child decides itself.
 *
 * THE TEMPLATE IS THE CONTACT SCAN, NOT A NEW RULE (**A13**). `handleAddContact`
 * in `QRCodeScreen.tsx` and the incoming contact request in
 * `use-inbox-listener.ts` ask exactly this, in this order:
 *
 *  1. `isChildLocked()` (child account on 0/6) — with a guardian the request
 *     goes to him; WITHOUT one it stops. That state is reachable: when the last
 *     guardian unlinks, the account falls back to 0 while the child flag stays
 *     (`relockAfterGuardianLoss`). A request there would wait for nobody
 *     (**P16**).
 *  2. `isAccountUnverified()` — the wall for an account that went through
 *     neither door (441i). The scan lets a code shown in person through it; a
 *     group invitation has no such proof, so it stays out. This is the case 1358
 *     was about: a fresh account without any proof carries no child flag.
 *  3. Everyone else takes part themselves.
 *
 * One addition, and it comes from the guardian side, not from invention: a
 * guardian who is not CONFIRMED cannot decide for a child (1346,
 * `hasConfirmedVerwalter`). The Haus join asks the same (`spaceJoinGate`).
 * There the server refuses his approval; a group has no server in between
 * (**S2**), so the child device refuses it itself — and does not ask him in the
 * first place, otherwise it would wait for a yes that cannot count.
 *
 * WHERE THIS IS DECIDED. On the receiving side, on the child's own device — the
 * only level a device knows reliably is its own (**S17**). This is not a server
 * bolt and is never described as one (**S7**): a modified device of the other
 * side accepts what it wants.
 *
 * CREATING a group asks the same question (`KreisScreen`, `NewGroupModal`):
 * `self` creates at once, `guardian` holds the wish until the guardian's yes
 * ({@link HeldGroupCreation}), `none` does not offer creating at all. There is
 * no level of its own for it any more — every member's device answers for
 * itself whether it lets the group in.
 *
 * Leaf module: reads only its own storage and the account state, so the p2p
 * handler, the guardian relay outbox and the child actions can all ask it.
 */

import { isAccountUnverified, isChildLocked } from "@/app/lib/child-lock";
import { getVerwalter, hasConfirmedVerwalter } from "@/app/auth/identity";
import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";
import type { WireMember } from "@/app/lib/group-founder-binding";
import type { ShareableName } from "@/app/lib/shareable-name";

/**
 * How does an unknown group come into being on this device?
 *  - `self`     — like for anyone: the invitation counts as it arrives.
 *  - `guardian` — child under 12 with a confirmed guardian: held until his yes.
 *  - `none`     — not at all: a child account without a guardian, or an account
 *                 that went through neither door.
 */
export type GroupAdmission = "self" | "guardian" | "none";

export function groupAdmission(): GroupAdmission {
  if (isChildLocked()) {
    return getVerwalter().length > 0 && hasConfirmedVerwalter() ? "guardian" : "none";
  }
  if (isAccountUnverified()) return "none";
  return "self";
}

// ── What the guardian already said yes to ───────────────────────────────────

/**
 * The groups a guardian approved, checked against his signature
 * (`handleChildGroupJoinApproved`). Once there, this group may come into being
 * here on any of the three ways — also when the held invitation is gone (full
 * storage, or the yes came to a device that never held it): then the next
 * invitation or the next group message creates it.
 *
 * Never removed. It is a list of group identifiers and nothing else; a removed
 * entry would turn a real yes back into a question nobody asks again.
 */
const ADMITTED_KEY = localKey("aregoland_group_guardian_admitted", {
  stays: "transport",
  why: "Gruppen, zu denen der Verwalter Ja gesagt hat — die Zusage geht an das Gerät, das gefragt hat; die Gruppe selbst reist danach über den Geräte-Abgleich.",
});

export function isGroupAdmittedByGuardian(groupId: string): boolean {
  return !!groupId && readLocalList<string>(ADMITTED_KEY).includes(groupId);
}

/** `false` = not stored; the caller must not acknowledge the approval then (**P16**). */
export function markGroupAdmittedByGuardian(groupId: string): boolean {
  if (!groupId) return false;
  const list = readLocalList<string>(ADMITTED_KEY).filter((id) => typeof id === "string");
  if (list.includes(groupId)) return true;
  return writeLocalList(ADMITTED_KEY, [...list, groupId]);
}

/** The one question the receiving paths ask about an UNKNOWN group. */
export function mayJoinGroup(groupId: string): boolean {
  return groupAdmission() === "self" || isGroupAdmittedByGuardian(groupId);
}

// ── Invitations waiting for a decision ──────────────────────────────────────

/**
 * An invitation that arrived and passed every check of its path — sender bound
 * to the transport, founder proof, owner role — and stopped only at the level.
 * It stays on this device until somebody may answer for it: a group event is
 * delivered once, nobody would send it again (`group-event-pending.ts`).
 *
 * **Every `groupAdmission()` that is not `self` ends up here, not only
 * `guardian`** (1950). A `none` verdict used to drop the invitation on the
 * floor: no group, nothing held, nobody asked — the invited person saw nothing
 * and no guardian was ever shown anything (measured at 1950 for all three
 * shapes of `none`: a child without a guardian, a child whose anchored guardian
 * is not confirmed, and an account that went through neither door). That is a
 * silent disappearance, and an invitation may not silently disappear
 * (**P16**); a level a person may not pass alone is put to whoever can decide
 * it instead of being refused (**P17**). Holding costs nothing and changes no
 * verdict — {@link mayJoinGroup} still answers exactly as before, and nothing
 * is applied until it says yes.
 *
 * The founder proof travels along and is checked AGAIN when the invitation is
 * applied; a stored verdict is not believed.
 */
export interface HeldGroupInvitation {
  groupId: string;
  name: string;
  avatar?: string;
  members: WireMember[];
  founderProof?: unknown;
  /** Device that invited — the account-bound owner check already passed. */
  senderDeviceId: string;
  /**
   * `true` when it came as an invitation (`group_announce`), `false` when the
   * first group message brought it. Only an invitation brings back a group I
   * removed myself (1599, `readmitGroup`) — a message does not.
   */
  fromInvitation: boolean;
  /** When it was held (ms). */
  heldAt: number;
  /**
   * `true` once the guardians were asked for exactly this invitation. Only then
   * does a later run leave it alone: without the mark, a held invitation whose
   * account REACHED a decidable state in the meantime (a guardian was linked,
   * or he became confirmed) would wait for a question nobody ever asked.
   *
   * Absent on an entry from before 1950 — and that reads as „not asked", which
   * is the safe direction: asking twice replaces the one request the relay
   * keeps per group (`relayKey`), asking never leaves the person outside.
   */
  guardianAsked?: boolean;
}

const HELD_KEY = localKey("aregoland_group_invitations_held", {
  stays: "transport",
  why: "Gruppen-Einladung an ein Kind unter 12, die auf das Ja des Verwalters wartet — kam nur an dieses Gerät.",
});

/**
 * Fired when a held invitation comes, goes or changes — the Kreis listens and
 * shows what is waiting. Same shape and same reason as
 * {@link HELD_GROUP_CREATIONS_EVENT}: a held invitation that nobody can see is
 * as good as gone (**P16**).
 */
export const HELD_GROUP_INVITATIONS_EVENT = "aregoland-group-invitations-held-changed";

function announceHeld(): void {
  try { window.dispatchEvent(new CustomEvent(HELD_GROUP_INVITATIONS_EVENT)); } catch { /* SSR / no DOM */ }
}

export function loadHeldGroupInvitations(): HeldGroupInvitation[] {
  return readLocalList<HeldGroupInvitation>(HELD_KEY).filter(
    (i): i is HeldGroupInvitation => !!i && typeof i.groupId === "string" && !!i.groupId && Array.isArray(i.members),
  );
}

export function heldGroupInvitation(groupId: string): HeldGroupInvitation | null {
  return loadHeldGroupInvitations().find((i) => i.groupId === groupId) ?? null;
}

/** A newer invitation to the same group replaces the older one. `false` = not stored. */
export function holdGroupInvitation(inv: HeldGroupInvitation): boolean {
  const rest = loadHeldGroupInvitations().filter((i) => i.groupId !== inv.groupId);
  const stored = writeLocalList(HELD_KEY, [...rest, inv]);
  if (stored) announceHeld();
  return stored;
}

/**
 * Invitations the invited person cleared away (1950o).
 *
 * **Why clearing away needs a memory at all.** Dropping the held entry alone is
 * not a way to clear anything: the first group message of the same group parks
 * it again (`onGroupMessage` files nothing without the level, so the packet
 * returns until it is filed — `11 Kreis Modul.md` 11.45). The row would be back
 * within the minute, and the app would have said yes to something that did not
 * happen (**P16**).
 *
 * **Which way back stays open** is exactly the distinction the held invitation
 * already carries in `fromInvitation`, and it is the one 1599 settled for a
 * group I removed myself: an INVITATION brings it back, somebody TALKING in the
 * group does not. So this list is read in one place ({@link isGroupInvitationDismissed},
 * asked by `parkGroupInvitation`) and lifted in one place (a fresh
 * `group_announce`).
 *
 * **Deliberately NOT the sync tombstone** that `group-removal.ts` uses, and this
 * is not a second memory of the same fact — it is a different fact. That one
 * says „this group was here and I deleted it"; it travels in the snapshot and
 * deletes the group on my other devices, which is right for a group I had. Here
 * the group was never here: nothing to delete, and a travelling deletion could
 * hit a device where a guardian's yes has meanwhile landed. A held invitation
 * reaches exactly one device, and so does its removal.
 *
 * A list of group identifiers and nothing else.
 */
const DISMISSED_KEY = localKey("aregoland_group_invitations_dismissed", {
  stays: "transport",
  why: "Gruppen-Einladungen, die der Eingeladene weggeräumt hat — die Einladung kam nur an dieses Gerät, die Entscheidung gilt auch nur hier.",
});

export function isGroupInvitationDismissed(groupId: string): boolean {
  return !!groupId && readLocalList<string>(DISMISSED_KEY).includes(groupId);
}

/**
 * Wegräumen: erst merken, dann den Eintrag fallen lassen. `false` = der
 * Speicher hat das Merken nicht angenommen — dann bleibt ALLES stehen und der
 * Aufrufer sagt es. Andersherum verschwände die Zeile jetzt und käme beim
 * nächsten Paket wieder; ein „weggeräumt", das nicht hält, ist keins (**P16**).
 *
 * Kein Signal verlässt dabei das Gerät. Der Einladende hat erfahren, dass seine
 * Einladung angekommen ist, und erfährt nie mehr als das (**P9**) — das hier ist
 * keine Ablehnung, sondern ein Aufräumen auf dem eigenen Schirm.
 */
export function dismissGroupInvitation(groupId: string): boolean {
  if (!groupId) return false;
  const list = readLocalList<string>(DISMISSED_KEY).filter((id) => typeof id === "string");
  if (!list.includes(groupId) && !writeLocalList(DISMISSED_KEY, [...list, groupId])) return false;
  dropHeldGroupInvitation(groupId);
  return true;
}

/**
 * Eine ECHTE neue Einladung hebt das Wegräumen auf — sonst wäre daraus eine
 * dauerhafte Sperre geworden, die niemand gewollt und niemand gesehen hat.
 * Gerufen von `parkGroupInvitation`, und nur für `fromInvitation`.
 */
export function undismissGroupInvitation(groupId: string): void {
  const list = readLocalList<string>(DISMISSED_KEY);
  if (!list.includes(groupId)) return;
  writeLocalList(DISMISSED_KEY, list.filter((id) => id !== groupId));
}

export function dropHeldGroupInvitation(groupId: string): void {
  const list = loadHeldGroupInvitations();
  const rest = list.filter((i) => i.groupId !== groupId);
  if (rest.length === list.length) return;
  if (writeLocalList(HELD_KEY, rest)) announceHeld();
}

// ── Groups a child wants to create, waiting for the guardian ────────────────

/**
 * A group a child under 12 with a guardian wants to CREATE. Held is not
 * created (**P16**): no group identifier exists yet, nothing is stored in the
 * group stores, nothing is announced, no chat card stands. Only the guardian's
 * signed yes turns it into a group (`handleChildGroupCreateApproved`); a wish
 * that is never answered never becomes one.
 *
 * Its own store and not the held invitations: an invitation is a group that
 * exists elsewhere and carries its founder proof; this is a name and a list of
 * the child's own contacts, and it has no identifier until it is created.
 *
 * What happens when the guardian falls away: the wish stays and says so where
 * it stands (`KreisScreen`) — nobody can answer it any more, and the child can
 * take it back. It is never created on its own, not even from 12: the child
 * then creates itself, with one tap, instead of a group appearing that it asked
 * for months ago.
 */
export interface HeldGroupCreation {
  /** Local identifier of the wish — the guardian's yes names it. */
  requestId: string;
  name: string;
  /** The chosen contacts, names as they will be sent (never my nickname). */
  members: { deviceId: string; displayName: ShareableName }[];
  /** When the child asked (ms). */
  requestedAt: number;
}

const HELD_CREATIONS_KEY = localKey("aregoland_group_creations_held", {
  stays: "transport",
  why: "Gruppe, die ein Kind unter 12 anlegen möchte — wartet auf das Ja des Verwalters und ist bis dahin keine Gruppe.",
});

/** Fired when a held creation comes, goes or is answered — the Kreis listens. */
export const HELD_GROUP_CREATIONS_EVENT = "aregoland-group-creations-held-changed";

export function loadHeldGroupCreations(): HeldGroupCreation[] {
  return readLocalList<HeldGroupCreation>(HELD_CREATIONS_KEY).filter(
    (c): c is HeldGroupCreation =>
      !!c && typeof c.requestId === "string" && !!c.requestId && typeof c.name === "string" && Array.isArray(c.members),
  );
}

export function heldGroupCreation(requestId: string): HeldGroupCreation | null {
  return loadHeldGroupCreations().find((c) => c.requestId === requestId) ?? null;
}

/** `false` = not stored — then nothing may be sent to the guardian (**P16**). */
export function holdGroupCreation(creation: HeldGroupCreation): boolean {
  const rest = loadHeldGroupCreations().filter((c) => c.requestId !== creation.requestId);
  const stored = writeLocalList(HELD_CREATIONS_KEY, [...rest, creation]);
  if (stored) window.dispatchEvent(new CustomEvent(HELD_GROUP_CREATIONS_EVENT));
  return stored;
}

/** `false` = the store did not take the removal; the wish is still there. */
export function dropHeldGroupCreation(requestId: string): boolean {
  const list = loadHeldGroupCreations();
  const rest = list.filter((c) => c.requestId !== requestId);
  if (rest.length === list.length) return true;
  const stored = writeLocalList(HELD_CREATIONS_KEY, rest);
  if (stored) window.dispatchEvent(new CustomEvent(HELD_GROUP_CREATIONS_EVENT));
  return stored;
}

/**
 * What the guardian's yes to a creation covers: the name and exactly these
 * members. The request travels through a relay that does not prove its sender
 * (812), so the guardian may have been shown another list than the child holds —
 * the yes is bound to the content, and the child device compares before it
 * creates anything.
 *
 * SHA-256 over `[name, sorted member ids]`, hex. Names of members are not in it:
 * they are display, the ids decide who gets in.
 */
export async function groupCreationDigest(name: string, memberIds: ReadonlyArray<string>): Promise<string> {
  const canonical = JSON.stringify([name, [...memberIds].sort()]);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
