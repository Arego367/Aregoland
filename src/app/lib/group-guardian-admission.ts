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
 * guardian who is not CONFIRMED cannot decide for a child (1346). The Haus join
 * asks the same (`spaceJoinGate`). There the server refuses his approval; a group has no server in between
 * (**S2**), so the child device refuses it itself — and does not ask him in the
 * first place, otherwise it would wait for a yes that cannot count. Because the
 * value is the bolt here and not display, it is read strictly
 * (`isVerwalterConfirmedByServer`): an absent field is a no (**S10**, 1730u).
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
 * handler, the guardian relay outbox, the group stores and the child actions can
 * all ask it. The one thing it sends is the approval record to the account's own
 * devices (`syncUpsert`).
 */

import { isAccountUnverified, isChildLocked } from "@/app/lib/child-lock";
import { getVerwalter, isVerwalterConfirmedByServer } from "@/app/auth/identity";
import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { sha256 } from "@/app/lib/vault/sync-crypto";
import { clearRefusedGroupMoveByAnnounced } from "@/app/lib/group-move-refused";
import { groupRemovedByMe } from "@/app/lib/group-removal";
import {
  HELD_GROUP_INVITATIONS_EVENT,
  clearDoneGroupInvitation,
  noteDoneGroupInvitation,
} from "@/app/lib/group-invitation-done";
// The row about an invitation that went through lives in its own leaf, so the
// deletion note (`group-removal.ts`) and the group store can clear it without a
// ring through this module (2170p). Re-exported: the Kreis reads it from here.
export {
  clearDoneGroupInvitation,
  dismissDoneGroupInvitation,
  loadDoneGroupInvitations,
  type DoneGroupInvitation,
} from "@/app/lib/group-invitation-done";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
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
    // 1730u: streng — ein fehlendes `guardian_confirmed` ist kein „bestätigt"
    // (**S10**). Hier steht kein Server hinter dem Wert, er IST der Riegel.
    return getVerwalter().length > 0 && isVerwalterConfirmedByServer() ? "guardian" : "none";
  }
  if (isAccountUnverified()) return "none";
  return "self";
}

// ── What the guardian already said yes to ───────────────────────────────────

/**
 * The groups a guardian approved, checked against his signature
 * (`handleChildGroupJoinApproved`, and a group created on his yes —
 * `handleChildGroupCreateApproved`). Once there, this group may come into being
 * here on every way — also when the held invitation is gone (full storage, or
 * the yes came to another device of this account): then the next invitation,
 * group message or device sync creates it.
 *
 * **It travels to the account's other devices** (pot `group_admission`, 1730t).
 * The yes reaches exactly the device that asked; the group itself reaches the
 * others through the device sync, and `applyIncomingGroup` asks `mayJoinGroup`
 * like every other way. Without the entry travelling, the child's second device
 * would refuse a group its guardian approved. What travels is only „this group
 * was approved", and it is written nowhere but behind a verified signature — the
 * same account's devices, sealed, are the only senders (`device-sync.ts`).
 *
 * It ends with the membership it opened (2950e). The yes was for joining
 * THIS time; once the child left the group, removed it, or was taken out, a
 * later invitation is a new join and goes to the guardian again
 * ({@link clearGroupAdmission}, called from `removeGroupForMe`, the sibling
 * teardown and `endMyGroupMembership`). Before, the entry stayed for ever and
 * any later invitation with a valid proof took the child back in without
 * anybody asking. The removal travels as a pot removal, so a sibling's older
 * snapshot does not bring it back (the tombstone is older than any new yes).
 * Entries from before 1730t are plain identifiers and are still read.
 */
export interface GroupAdmissionRecord {
  /** The group identifier. */
  id: string;
  /** When the yes was stored (ISO) — the sync's comparison stamp. */
  updatedAt: string;
}

export const POT_GROUP_ADMISSION = definePot<GroupAdmissionRecord>("group_admission");

const ADMITTED_KEY = localKey("aregoland_group_guardian_admitted", {
  travels: "pot",
  pot: "group_admission",
});

function readAdmitted(): GroupAdmissionRecord[] {
  return readLocalList<unknown>(ADMITTED_KEY)
    .map((e) => (typeof e === "string" ? { id: e, updatedAt: "" }
      : e && typeof e === "object" && typeof (e as GroupAdmissionRecord).id === "string"
        ? { id: (e as GroupAdmissionRecord).id, updatedAt: String((e as GroupAdmissionRecord).updatedAt ?? "") }
        : null))
    .filter((e): e is GroupAdmissionRecord => !!e && !!e.id);
}

export function isGroupAdmittedByGuardian(groupId: string): boolean {
  return !!groupId && readAdmitted().some((r) => r.id === groupId);
}

/** Store without sending — the one write both the local yes and the sync use. */
function storeAdmitted(record: GroupAdmissionRecord): boolean {
  const list = readAdmitted();
  if (list.some((r) => r.id === record.id)) return true;
  return writeLocalList(ADMITTED_KEY, [...list, record]);
}

/** `false` = not stored; the caller must not acknowledge the approval then (**P16**). */
export function markGroupAdmittedByGuardian(groupId: string): boolean {
  if (!groupId) return false;
  if (isGroupAdmittedByGuardian(groupId)) return true;
  const record = { id: groupId, updatedAt: new Date().toISOString() };
  if (!storeAdmitted(record)) return false;
  syncUpsert(POT_GROUP_ADMISSION, record);
  return true;
}

/**
 * Wired in `initGroupSync` — BEFORE the group pot, so that in one sync answer the
 * approval is in place when the group it approves is applied. Should the group
 * still arrive first, `applyIncomingGroup` defers it and the next sync brings it
 * again.
 */
export function initGroupAdmissionSync(): void {
  registerSyncPot<GroupAdmissionRecord>({
    pot: POT_GROUP_ADMISSION,
    idOf: (r) => (r && typeof r.id === "string" ? r.id : ""),
    updatedAtOf: (r) => String(r?.updatedAt ?? ""),
    applyUpsert: (r) => !!r && typeof r.id === "string" && !!r.id
      && storeAdmitted({ id: r.id, updatedAt: String(r.updatedAt ?? "") }),
    // 2950e: a sibling's membership ended — the yes ends here too.
    applyRemove: (id) => dropAdmitted(id),
    readState: () => readAdmitted(),
  });
}

/** Drop the local entry; `true` = it was there and is gone now. */
function dropAdmitted(groupId: string): boolean {
  const list = readAdmitted();
  const rest = list.filter((r) => r.id !== groupId);
  if (rest.length === list.length) return false;
  return writeLocalList(ADMITTED_KEY, rest);
}

/**
 * 2950e: the membership this yes opened has ended — the child left, removed
 * the group, or was taken out. `travel: false` on the sibling teardown (the
 * removal arrives there as its own pot removal).
 */
export function clearGroupAdmission(groupId: string, opts: { travel: boolean } = { travel: true }): void {
  if (!groupId || !isGroupAdmittedByGuardian(groupId)) return;
  dropAdmitted(groupId);
  if (opts.travel) syncRemove(POT_GROUP_ADMISSION, groupId);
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
  /**
   * 3382ap: the group's areas state as the invitation carried it
   * (`groupWireMeta().areas`, sender text) — applied with the group once the
   * guardian's yes lets it in (`applyHeldGroupInvitation`), only from the owner.
   */
  areas?: unknown;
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
  /**
   * 2950x: the roster digest this child asked its guardian about AGAIN, after a
   * yes came that did not cover the held roster (a yes from before 2950, or one
   * signed over a shortened list). Once per roster — a redelivered old yes does
   * not ask a second time.
   */
  reaskedFor?: string;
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
export { HELD_GROUP_INVITATIONS_EVENT };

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

/**
 * 2950e: at most this many invitations wait at once. Any contact can invite,
 * and every invitation carries a whole member list — without a bound one
 * sender could fill the storage. Past the bound the OLDEST waiting one goes
 * (it is the one least likely to be answered); a person never invited by
 * fifty groups at once loses nothing.
 */
export const MAX_HELD_GROUP_INVITATIONS = 50;

/** A newer invitation to the same group replaces the older one. `false` = not stored. */
export function holdGroupInvitation(inv: HeldGroupInvitation): boolean {
  const rest = loadHeldGroupInvitations()
    .filter((i) => i.groupId !== inv.groupId)
    .sort((a, b) => (a.heldAt ?? 0) - (b.heldAt ?? 0))
    .slice(-(MAX_HELD_GROUP_INVITATIONS - 1));
  const stored = writeLocalList(HELD_KEY, [...rest, inv]);
  // 2170 (card 0.1.87): a fresh invitation to the same group is waiting again,
  // so the row about the one that went through gives way to the waiting row.
  if (stored) clearDoneGroupInvitation(inv.groupId);
  if (stored) announceHeld();
  return stored;
}

/**
 * Invitations the invited person cleared away (1950o).
 *
 * **Why clearing away needs a memory at all.** Dropping the held entry alone is
 * not a way to clear anything: the first group message of the same group parks
 * it again (`onGroupMessage` files nothing without the level, so the packet
 * returns until it is filed — `11 Circle Module.md` 11.45). The row would be back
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
  // Über den Trichter, wie jede Stelle, die eine gehaltene Einladung
  // ausmustert (1705s). Hier ist angewandt worden NICHTS — der Mensch räumt
  // weg, es entsteht keine Gruppe —, also fällt auch die Absage.
  // 2170: and `attempted: false` — the person has just cleared the invitation
  // away themselves, so no row about it comes back (card 0.1.87).
  retireHeldGroupInvitation(groupId, null, { attempted: false });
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

/**
 * EINE GEHALTENE EINLADUNG AUSMUSTERN — der eine Weg, den jede Stelle nimmt.
 *
 * WARUM ES IHN GIBT, und warum er nicht der dritte Riegel ist (**A20**). An der
 * Absage über eine nicht bestätigte Umzugs-Ankündigung (Card 0.1.80) hing
 * dreimal hintereinander derselbe Fehler, und jedes Mal wurde er an einer
 * AUFRUF-STELLE repariert: 1705g baute das Räumen, 1705j fand die zweite
 * Richtung, und 1705q fand eine dritte Tür (Befund des Testers) — ein Mitglied
 * der alten Gruppe kündigt an, die Einladung wird zur Verwalter-Frage, und
 * wenn dasselbe Mitglied den Eingeladenen danach mit einem gewöhnlichen
 * `member_removed` wieder herausnimmt, fiel die Zeile still auf einen Satz
 * zurück, der einen Menschen nennt, der von alldem nichts weiß. Beim dritten
 * Mal wird die Bauform geändert und nicht noch ein Bolzen gesetzt.
 *
 * DIE BAUFORM IST DIE VON `purgeGroupContentLocal` (`group-teardown.ts`): dort
 * münden alle Wege, an denen eine GRUPPEN-Kennung ausgemustert wird, und das
 * Räumen steht einmal darauf. Für eine ausgemusterte EINLADUNG gab es keine
 * solche Stelle. Jetzt gibt es sie — und das Schlupfloch daneben ist zu, weil
 * {@link dropHeld} nicht mehr exportiert wird: von außen führt kein zweiter Weg
 * an dieser Funktion vorbei (**S12** — unmöglich machen, nicht verbieten).
 *
 * `applied` IST DER AUSGANG, KEINE ABSICHT. Jede Aufruf-Stelle hat den Wert
 * ohnehin zur Hand: `applyHeldGroupInvitation` gibt ihn zurück, und wo gar
 * nichts angewandt wurde, ist er `null`. Daran hängt das Einzige, was der
 * Trichter zu entscheiden hat:
 *
 *  * **Es ist eine Gruppe daraus geworden** → die Absage BLEIBT stehen. Die
 *    Zeile heißt ab jetzt „daneben steht jetzt eine zweite Gruppe" und sagt
 *    damit genau das, was die vorige Gestalt für den Fall eines Ja angekündigt
 *    hat. Sie hier zu räumen hieße, den Menschen mit zwei Karten und ohne ein
 *    Wort dazu stehen zu lassen.
 *  * **Es ist keine geworden** — weggeräumt, zurückgezogen, Nachweis hält nicht
 *    mehr — → die Absage FÄLLT. Worauf die Zeile zeigte, gibt es nicht mehr;
 *    ein stiller Rückfall auf einen anderen Satz ist genau das, was 0.1.80
 *    verbietet.
 *
 * Kein Signal verlässt dabei das Gerät (**P9**).
 *
 * `attempted` IS THE SECOND THING THE FUNNEL DECIDES (2170, card 0.1.87):
 * whether `applyHeldGroupInvitation` really ran for this invitation. Three of
 * the callers arrive with `applied === null`, and only the ones that TRIED want
 * a row — an invitation that was applied and produced no group is over, and the
 * waiting row turns into the row that says so ({@link noteDoneGroupInvitation}).
 * One the person cleared away themselves (`dismissGroupInvitation`), or one the
 * sender withdrew (`member_removed`), was never tried: a row there would hand
 * the person a refusal of their own doing, or a failure where nothing failed.
 * Left out, it is `false`: a caller that does not say it tried gets no row —
 * the direction in which nobody is told something untrue.
 *
 * `false` = the row could not be stored. Then the held invitation STAYS, and so
 * does the waiting row: dropping it anyway is exactly the silent disappearance
 * this was built against (**P16**). The next attempt — the guardian's outbox
 * delivering again, or the next drain — runs into the same answer and writes
 * the row then.
 */
export function retireHeldGroupInvitation(
  groupId: string,
  applied: { name: string } | null,
  opts: { attempted: boolean } = { attempted: false },
): boolean {
  if (!groupId) return false;
  if (!applied && opts.attempted && !noteDoneGroupInvitation(groupId)) return false;
  if (applied) clearDoneGroupInvitation(groupId);
  dropHeld(groupId);
  if (!applied) clearRefusedGroupMoveByAnnounced(groupId);
  return true;
}

// ── Invitations that went through and produced no group (2170) ──────────────

/**
 * WHICH of the four sentences stands under a row that went through — card
 * 0.1.87. Decided here and not in the screen for the reason 2025g gave for
 * {@link heldInvitationLine}: otherwise the sentence a person READS hangs on a
 * condition no check run touches.
 *
 * BOTH AXES ARE READ OFF WHAT THIS DEVICE HOLDS AT THE TIME OF LOOKING, never
 * off a stored cause, the trigger or the level (0.1.80). And they are read
 * HERE, from the group identifier, so no caller can hand a naked `true` in:
 *  - the opener off {@link isGroupAdmittedByGuardian} — written only behind a
 *    checked guardian signature, or by the account's own sealed devices;
 *  - the branch off the deletion note (`groupRemovedByMe`) — written only by
 *    one's own removal. If it stands, „only a new invitation brings you back"
 *    is true whichever `null` exit it was (`readmitGroup` needs a
 *    `group_announce`).
 * A shape nobody can stand in simply never fires; nothing was built for it.
 */
export function doneInvitationLine(groupId: string): string {
  const removed = groupRemovedByMe(groupId);
  if (isGroupAdmittedByGuardian(groupId)) {
    return removed ? "kreis.guardianYesNoGroupRemoved" : "kreis.guardianYesNoGroupUnconfirmed";
  }
  return removed ? "kreis.inviteDoneNoGroupRemoved" : "kreis.inviteDoneNoGroupUnconfirmed";
}

/**
 * Die reine Schreib-Bewegung. BEWUSST NICHT EXPORTIERT: sie ist das Schlupfloch,
 * an dem die drei Reparaturen oben vorbeigelaufen sind. Wer von außen eine
 * gehaltene Einladung ausmustert, nimmt {@link retireHeldGroupInvitation}.
 */
function dropHeld(groupId: string): void {
  const list = loadHeldGroupInvitations();
  const rest = list.filter((i) => i.groupId !== groupId);
  if (rest.length === list.length) return;
  if (writeLocalList(HELD_KEY, rest)) announceHeld();
}

/**
 * WHICH SENTENCE STANDS UNDER A HELD INVITATION — the half of Support #128 a
 * person actually READS.
 *
 * The data half of that report is held down by `guardianAsked` being the FACT
 * and no longer the intention (see above). This is the other half: whoever
 * reads the mark has to turn it into the right sentence, and until 2025 the
 * Kreis said „waiting for the yes of Papa" over a question nobody had asked.
 * The decision lives here, as a value, so a run can measure it without a
 * browser — the sentence itself stays in the screen, where the texts are.
 *
 * WHAT THE FOUR CASES SAY, and why each is its own (**P14**):
 *  - the guardian decides and was really asked → he is named, and it is true;
 *  - the guardian decides, was asked, but nobody is named → the same statement
 *    without a name, because a guardian without a display name is still one;
 *  - the guardian decides and the question never went out → what is in the way
 *    and who can clear it, NOT a decision nobody was asked for (**P16**);
 *  - nobody can decide → the child learns a guardian is missing, a grown
 *    account learns it is the level.
 *
 * A MISSING MARK IS NOT A FAILED ONE, and the difference is the whole point of
 * the third case. Entries from before 1950 carry no mark at all; the queue reads
 * that as „not asked" and simply asks again on the next start. The SENTENCE may
 * not: `inviteNotAsked` names a full device as the cause, and saying that about
 * an entry that merely predates the mark would be the same kind of untrue
 * statement this line was fixed to stop making (**P16**). Only a mark standing
 * explicitly on `false` — written from a send that really failed — says it.
 */
export interface HeldInvitationLine {
  /** Translation key for the sentence under the invitation. */
  key: string;
  /** What the sentence interpolates, when it names somebody. */
  params?: { name: string };
}

export function heldInvitationLine(opts: {
  admission: GroupAdmission;
  /** The mark on the held invitation. Only an explicit `false` is a failure. */
  guardianAsked?: boolean;
  /** The guardian's display name, or nothing if none is known. */
  guardianName?: string | null;
  isChild: boolean;
}): HeldInvitationLine {
  if (opts.admission === "guardian") {
    if (opts.guardianAsked === false) return { key: "kreis.inviteNotAsked" };
    return opts.guardianName
      ? { key: "kreis.inviteWaitingGuardian", params: { name: opts.guardianName } }
      : { key: "kreis.inviteWaitingGuardianNoName" };
  }
  if (opts.admission === "none") {
    return { key: opts.isChild ? "kreis.inviteNeedsGuardian" : "kreis.inviteNeedsLevel" };
  }
  return { key: "kreis.inviteArriving" };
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

/**
 * 2950e — What the guardian's yes to a JOIN covers: this group, its name and
 * exactly these members (the child itself left out). The counterpart of
 * {@link groupCreationDigest} (card 11.34): the request names the roster the
 * child holds, the guardian signs this digest back, and the child takes the
 * invitation in only when the one it holds THEN gives the same digest. A
 * newer invitation with another roster asks again instead of riding on the
 * old yes.
 *
 * Synchronous on purpose (own SHA-256, `vault/sync-crypto.ts`): it is
 * computed where the invitation is parked, and parking must not wait — the
 * packet is filed in the same step.
 */
export function groupJoinRosterDigest(groupId: string, name: string, memberIds: ReadonlyArray<string>): string {
  const canonical = JSON.stringify([groupId, name, [...new Set(memberIds)].sort()]);
  return Array.from(sha256(new TextEncoder().encode(canonical)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The digest of a held invitation as the guardian was asked about it — `me` left out. */
export function heldInvitationRosterDigest(inv: HeldGroupInvitation, me: string): string {
  return groupJoinRosterDigest(inv.groupId, inv.name, inv.members.map((m) => m.deviceId).filter((id) => id !== me));
}
