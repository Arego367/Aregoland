/**
 * Lokale Mitglieder-Schicht für Chat-Gruppen (Aufgabe 1188).
 *
 * Eine Gruppe ist eine lokale Aggregations-Einheit: `groupId`, Name, Avatar,
 * Mitglieder-Liste. Sie liegt nur auf den Geräten (der Server hält keine
 * Gruppen, S2): die eigenen Geräte gleichen sie über den Sync-Topf
 * `GROUP_POT` ab (`registerSyncPot` unten), die Mitglieder erfahren Anlegen,
 * Aufnahme und Austritt über die Gruppen-Ereignisse (`group-fanout.ts`) und
 * nehmen eine Einladung über `group-invitation-apply.ts` an.
 *
 * `aregoland_group_settings` (`menschen-groups.ts`) bleibt für die Pro-Gruppe-
 * Einstellungen aus 4.8 (hideCallButtons) zuständig; hier liegt nur die
 * Mitglieder- und Metadaten-Schicht.
 *
 * Since 3893a (N2, card 11) this file is an adapter over the core
 * (`core/src/cards/circle/groups.rs`, the start module): the two records, the
 * gated writes, the founder latch, the device sync's two ways in and the
 * readers are the core's. What stays here: the change event, the sync pot's
 * wiring and its send-back latch (`applying`), the signatures (issuing and
 * checking a founder proof is WebCrypto), the hooks of the move and the
 * teardown, the chat row beside a synced group, the done-invitation rows, and
 * what other cards answer (moved away, removed by me, may my name stand,
 * may a group come into being here, which ids are mine or known) — handed in,
 * or asked for with `{need}`. Where the stores held a shape the code could not
 * read, the core refuses and this file throws the `TypeError` JavaScript threw.
 */
import { type ShareableName } from "@/app/lib/shareable-name";
import { memberListMayCarryMyName, ownRosterDeviceId } from "@/app/lib/shared-contact-profiles";
import { ownShareableName } from "@/app/lib/app-helpers";
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { GROUP_ROOM_PREFIX, isBoundGroupId, isGroupRoomId } from "@/app/lib/room-id";
import {
  buildGroupFounderProof,
  generateBoundGroupId,
  isMyBoundGroup,
  membersDigest,
  evaluateGroupFounderBinding,
  type GroupFounderProof,
  type GroupFounderVerdict,
  type WireMember,
} from "@/app/lib/group-founder-binding";
import { isMovedAwayGroupId } from "@/app/lib/group-move-log";
import { type GroupOwnerHandover } from "@/app/lib/group-owner-handover";
import { GROUP_POT, groupRemovedByMe, readmitGroup } from "@/app/lib/group-removal";
import { registerSyncPot, syncUpsert, syncRemove, definePot, deferIncomingEntry } from "@/app/lib/sync-engine";
import { initGroupAdmissionSync, mayJoinGroup } from "@/app/lib/group-guardian-admission";
import { clearDoneGroupInvitationsWhere } from "@/app/lib/group-invitation-done";
import { loadPersistedChats, savePersistedChat, removePersistedChat } from "@/app/lib/chats";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import { loadGroupAreaConfig } from "@/app/lib/group-areas";
import { getAccountPublicKeyJwk } from "@/app/lib/account-key";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import { ACCOUNT_DEVICES_UPDATED_EVENT, getAccountRoster } from "@/app/lib/account-devices";

/**
 * Im Kreis gibt es GENAU EINE privilegierte Person: die Gründerin. Die frühere
 * dritte Rolle `admin` ist mit 1380 weg.
 *
 * **Das ist eine WEGNAHME, kein Entfernen eines toten Zweigs.** Es gab genau
 * einen Vergabe-Weg, und der war legitim: `family-group-migrate.ts` machte beim
 * Rückbau der Familien-Gruppen (1039b) jeden Verwalter zum `admin`. Wer heute
 * eine migrierte Familie hat, hatte dort echte Admins mit echten Rechten. Ab
 * jetzt kann ein Verwalter, der die Gruppe nicht erstellt hat, dort keine
 * Mitglieder mehr aufnehmen, sie nicht umbenennen und keine fremden Momente
 * entfernen. Auch ein schon gespeicherter `admin` gilt nicht mehr — er wird beim
 * Lesen eingeebnet ({@link loadGroupMembers}).
 *
 * **Warum trotzdem:** LAUFEND vergeben ließ sich die Rolle nirgends
 * (einen Rollen-Setzer gibt es nicht — `setGroupMemberRole` ist mit 2950h
 * als toter Export entfallen —, die Oberfläche kennt keine
 * Ernennung) — sie war ein Rest der Familien-Zeit, den Aras abgebaut hat. Was
 * blieb, war ein Erlaubnis-Zweig ohne Vergabe-Weg, und der einzige Weg, ihn NEU
 * zu erreichen, war ausgerechnet die Lücke daneben: ein `member_added` durfte
 * die Rolle aus dem Draht setzen. Ohne Grund kommt keine zweite Rolle zurück
 * (P9); käme sie, dann mit einem eigenen, signierten Vergabe-Weg auf dem
 * Gründer-Anker — nicht zurück in den offenen Draht.
 */
export type GroupMemberRole = "owner" | "member";

/**
 * 2943 (K MED 8): how many members (me included) a NEW group may start with.
 * There is no MLS limit in play here (the chat group fans out per device over
 * the pair lines); the cap keeps one invitation — which carries the whole
 * member list in every packet — and its per-device fanout in a sane size.
 * The child path has its own, narrower cap (`MAX_GROUP_CREATE_MEMBERS`).
 */
export const MAX_GROUP_MEMBERS = 256;

export interface GroupMember {
  deviceId: string;
  displayName: ShareableName;
  avatar?: string;
  role?: GroupMemberRole;
}

export interface GroupMeta {
  id: string;
  name: string;
  avatar?: string;
  createdAt: string;
  /**
   * System-Gruppe (11.11): automatisch aus einer Beziehung abgeleitet und
   * verwaltet — Mitglieder/Name/Verlassen sind in der UI gesperrt.
   * `safe-space` = geschützter Raum Kind + Verwalter, `childId` ist das Kind;
   * wird nicht mehr erzeugt und beim Start abgebaut (`safe-space.ts`).
   * Die frühere Marke `family` fiel mit dem Familien-Rückbau weg (Aras 1039b) —
   * `family-group-migrate.ts` nimmt sie den bestehenden Karten ab. Es gibt keine
   * automatisch gebildete Gruppe mehr; eine Gruppe legt der Mensch an.
   */
  system?: { kind: "safe-space"; childId: string };
  /**
   * LWW-Anker des Geräte-Abgleichs (ISO). Wird bei jeder lokalen Änderung an
   * Meta ODER Mitgliedern neu gestempelt — beide reisen als EIN Datensatz zu
   * meinen anderen Geräten (Sync-Topf `group`, siehe unten). Optional, weil
   * Bestands-Gruppen ihn noch nicht tragen; er entsteht beim ersten Schreiben.
   */
  updatedAt?: string;
  /**
   * Der Gründer-Nachweis dieser Gruppe (1380, nur neue Sorte `group-g…`). Liegt bei
   * JEDEM Mitglied, nicht nur bei der Gründerin: er ist ein weiterreichbares
   * Artefakt und hängt an den eigenen Gruppen-Paketen mit dran, damit auch ein
   * Bootstrap über die erste Nachricht geprüft werden kann.
   */
  founderProof?: GroupFounderProof;
  /**
   * Stempel des zuletzt hier angenommenen, BEGLAUBIGTEN Nachweises (ms). Hält
   * den Rückspul-Angriff auf: ein älterer echter Nachweis heilt nichts mehr.
   */
  founderProofAt?: number;
  /**
   * Die Kennung, unter der diese Gruppe VORHER lief (Umzug 1414, `group-move.ts`).
   * Nur bei einer umgezogenen Bestandsgruppe gesetzt und rein lokale Kenntnis:
   * sie reist NICHT am Draht (`groupWireMeta` schickt Name, Bild und Nachweis),
   * wohl aber im Geräte-Abgleich — und genau dafür steht sie hier. Ein
   * Zweitgerät, das die Gruppe frisch unter der neuen Kennung bekommt, hat
   * seinen eigenen Bestand noch unter der alten liegen und erfährt hieraus, dass
   * es ihn nachziehen muss. Jedes Gerät zieht dabei nur seine EIGENEN Daten um.
   */
  movedFrom?: string;
  /**
   * Set when somebody with the right to do so took ME out of this group
   * (`0 App Module.md` 0.1.78). It travels with the group to my other devices
   * (pot `group`), so every one of them knows it, not only the one the
   * `member_removed` reached. On its own it means nothing: the state holds only
   * while I am also missing from the member list (`group-membership-ended.ts`).
   * The mark is what tells that apart from the other way to be missing — my own
   * entry naming a device that left my account (`group-ownership.ts`,
   * `device-gone`), where nobody removed anybody.
   */
  membershipEndedAt?: string;
  /**
   * 2950n: the owner handover chain of an OLD-kind group (`group-`, `fg-`),
   * checked against the owner in this mirror when it arrived
   * (`adoptOwnerHandover`, `group-ownership.ts`). A bound group carries its
   * chain on the founder proof instead (`founderProof.owner_handover`). Read for
   * one thing only: a moment whose author named a FORMER owner as moderator may
   * be moderated by the current one ({@link handedOverOwnerIds}).
   */
  ownerHandover?: GroupOwnerHandover[];
  /**
   * 3509s: who brought me into this group when it came into being HERE, and
   * whether that person was my contact at that moment. Written once — by the
   * invitation, the first group message or an applied held invitation — and
   * then kept: no later writer drops or replaces it (`keepFounderBinding`), and
   * it travels to my other devices with the group. Read by the group call ring
   * (`groupCountsAsMine`): a group a contact brought me into keeps ringing
   * after an owner handover to someone who is not my contact.
   */
  arrival?: GroupArrival;
}

/** 3509s: the record of how a group came to me (see {@link GroupMeta.arrival}). */
export interface GroupArrival {
  /** The device that brought the group here (bound to its line). */
  by: string;
  /** That person was my contact when the group came into being here. */
  byContact: boolean;
  at: string;
}

export function groupArrival(by: string, byContact: boolean): GroupArrival {
  return { by, byContact, at: new Date().toISOString() };
}

export const MEMBERS_KEY = localKey("aregoland_group_members", { travels: "pot", pot: "group" });
export const META_KEY = localKey("aregoland_group_meta", { travels: "pot", pot: "group" });
const CHANGED_EVENT = "aregoland-group-members-changed";

// ── The core (card 11, `groups`) ─────────────────────────────────────────────

/** A stored shape the code could not read: the core says no, JavaScript threw. */
function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("A stored group record has a shape the code cannot read");
  }
  return err;
}

function groupsAsk<T>(question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Circle, { groups: question });
  } catch (err) {
    throw rethrown(err);
  }
}

function groupsAct<T>(action: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.Circle, { groups: action });
  } catch (err) {
    throw rethrown(err);
  }
}

/** Card 11's own other stores: has this id moved away (1414), did I remove it (1599)? */
function gates(groupId: unknown): { moved: boolean; removed: boolean } {
  const id = typeof groupId === "string" ? groupId : String(groupId);
  return { moved: isMovedAwayGroupId(id), removed: groupRemovedByMe(id) };
}

/** The done-invitation rows (2170p, card 0.1.87) of the groups that stand now. */
function afterMetaWrite(): void {
  clearDoneGroupInvitationsWhere((id) => groupsAsk<boolean>({ q: "has", id }));
}

function dispatchChanged(groupId: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { groupId } }));
}

export function subscribeGroupMembersChanged(handler: (groupId: string | null) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (e: Event) => {
    const detail = (e as CustomEvent<{ groupId?: string }>).detail;
    handler(detail?.groupId ?? null);
  };
  window.addEventListener(CHANGED_EVENT, listener);
  return () => window.removeEventListener(CHANGED_EVENT, listener);
}

// ── Mitglieder ──────────────────────────────────────────────────────────────

/** Read, a stored role other than `owner` is `member` (1380, {@link GroupMemberRole}). */
export function loadGroupMembers(groupId: string): GroupMember[] {
  return JSON.parse(groupsAsk<string>({ q: "members", id: groupId })) as GroupMember[];
}

interface MembersWrite { done?: boolean; touched?: boolean; list?: string; need?: string }

/**
 * The one gated member write (`saveGroupMembers`, `addGroupMember`,
 * `removeGroupMember`): the core keeps an id that moved away (1414) or that I
 * removed (1599) from coming back, writes my name into a list I own only while
 * every member may see it (2943t #2) and lifts the group's sync stamp. It asks
 * for the name rule's answer with `{need}`.
 */
function writeMembers(groupId: string, action: Record<string, unknown>): MembersWrite {
  const q = { ...action, id: groupId, ...gates(groupId), quiet: applying, me: ownRosterDeviceId() };
  let r = groupsAct<MembersWrite>(q);
  if (typeof r.need === "string") {
    r = groupsAct<MembersWrite>({ ...q, may: memberListMayCarryMyName(JSON.parse(r.need) as string[]), name: ownShareableName() });
  }
  if (r.done) {
    if (r.touched) afterMetaWrite();
    dispatchChanged(groupId);
    broadcastGroup(groupId);
    // 1380: Ist das MEINE gebundene Gruppe, deckt der Gründer-Nachweis ab jetzt
    // eine veraltete Liste. Hier nachziehen statt an den Aufruf-Stellen (S12):
    // sonst vergisst es der nächste, der Mitglieder ändert, und die Heilung bei
    // den anderen liefe auf einen Stand, den es nicht mehr gibt.
    void refreshOwnFounderProof(groupId);
  }
  return r;
}

export function saveGroupMembers(groupId: string, members: GroupMember[]): void {
  writeMembers(groupId, { op: "saveMembers", members: JSON.stringify(members) });
}

/** A member entry with its `Object.keys` (a member set to `undefined` drops the stored one). */
function addMember(groupId: string, member: string, keys: string[]): GroupMember[] {
  const r = writeMembers(groupId, { op: "addMember", member, keys });
  return JSON.parse(r.list as string) as GroupMember[];
}

export function addGroupMember(groupId: string, member: GroupMember): GroupMember[] {
  return addMember(groupId, JSON.stringify(member), Object.keys(member));
}

export function removeGroupMember(groupId: string, deviceId: string): GroupMember[] {
  const r = writeMembers(groupId, { op: "removeMember", device: deviceId });
  return JSON.parse(r.list as string) as GroupMember[];
}

/**
 * Mitglieder-Liste wegwerfen. BEWUSST ohne Geräte-Abgleich: die einzigen Aufrufer
 * (`leaveGroup`, der Safe-Space-Abbau) löschen unmittelbar danach auch die Meta —
 * und die ist der Anker des Abgleichs, ihre Lösch-Notiz trägt die ganze Gruppe.
 * Ein Broadcast hier schickte erst eine Gruppe OHNE Mitglieder los und gleich
 * darauf die Lösch-Notiz.
 */
export function deleteGroupMembers(groupId: string): void {
  if (groupsAct<{ done: boolean }>({ op: "deleteMembers", id: groupId }).done) dispatchChanged(groupId);
}

/*
 * HIER STAND `isGroupOwner` — geräte-genau, und zuletzt der Riegel gegen den
 * Doppel-Umzug. Sie ist mit 1450 Schritt B weggefallen, weil ihr letzter
 * Aufrufer weg ist: der Umzug WÜRFELT seine Ziel-Kennung nicht mehr, er leitet
 * sie aus dem Konto-Schlüssel ab (`deriveBoundGroupIdFor`, 11.36). Damit kommen
 * alle Geräte eines Kontos auf dieselbe Kennung, und die Enge, die das vorher
 * verhindern musste, hat nichts mehr zu verhindern.
 *
 * Wer sie wiederhaben will, hat vermutlich die Frage „gehört mir diese Gruppe?"
 * — die wohnt konto-weit in `group-ownership.ts` (`groupOwnership`, 11.41).
 */

/**
 * 301-Gruppen-Ausnahme (4.12): true, wenn `deviceId` Mitglied IRGENDEINER
 * lokalen Chat-Gruppe ist. Basis dafür, dass bei `unknown_policy === "block"`
 * die Gruppen-Pakete eines Mit-Mitglieds durchkommen, obwohl er kein direkter
 * Einzelkontakt ist (man teilt ja dieselbe Gruppe).
 */
export function isMemberOfAnyGroup(deviceId: string): boolean {
  if (!deviceId) return false; // the question crosses as text
  return groupsAsk<boolean>({ q: "any", device: deviceId });
}

/**
 * 2943cz: the name a group roster on this device holds for `deviceId` (first
 * real one; a raw device id is no name). A display aid only — it opens nothing.
 */
export function groupRosterNameOf(deviceId: string): string | null {
  if (!deviceId) return null;
  return groupsAsk<string | null>({ q: "rosterName", device: deviceId });
}

/**
 * 2950e — The question the unknown-sender wall asks (p2p receiver):
 * is `deviceId` a co-member in a group whose roster is VOUCHED here?
 * {@link isMemberOfAnyGroup} believed any list: a member could put a stranger
 * into my mirror (a bootstrap list, a re-sent founder proof), and that
 * stranger then got his group packets past `unknown_policy = block`. A list
 * counts here only when
 *  - I still stand in it myself (a group I was taken out of vouches nothing),
 *  - and its owner — in MY mirror, the role a bound group takes from the
 *    founder's signed list — is me or somebody `isKnown` says I know.
 * So a stranger passes only on the word of the owner of a group I am in and
 * whom I know myself; hearsay from a member, or from another stranger
 * (a chain of unknown owners), does not open the wall. The rule is the core's;
 * it names the ids it needs answered.
 */
export function isVouchedGroupCoMember(
  deviceId: string,
  checks: {
    /** Is this entry me (this device or a proven device of my account)? */
    isMine: (deviceId: string) => boolean;
    /** Do I know this device myself (a contact, not an unknown sender)? */
    isKnown: (deviceId: string) => boolean;
  },
): boolean {
  if (!deviceId) return false;
  // The account's own device list counts as mine too: a group joined on a
  // sibling device names that device, not this one.
  const own = new Set(getAccountRoster().map((d) => d.deviceId));
  const isMine = (id: string) => own.has(id) || checks.isMine(id);
  const first = groupsAsk<boolean | { need: string[] }>({ q: "vouched", device: deviceId });
  if (typeof first === "boolean") return first;
  return groupsAsk<boolean>({
    q: "vouched", device: deviceId, mine: first.need.filter(isMine), known: first.need.filter((id) => checks.isKnown(id)),
  });
}

/**
 * 6510 — the vouch of ONE example group, asked of the core's rule without
 * reading or writing the store (test seam for the scenario
 * `calendar.group-invite`, step `formercontact`): `members` the roster,
 * `meta` its meta (`arrival` counts), `mine`/`known` the ids that are mine and
 * that I know.
 */
export function groupVouchesRule(
  deviceId: string,
  members: readonly GroupMember[],
  meta: Partial<GroupMeta>,
  mine: readonly string[],
  known: readonly string[],
): boolean {
  return groupsAsk<boolean>({
    q: "vouchedRule", device: deviceId, members: JSON.stringify(members), meta: JSON.stringify(meta), mine: [...mine], known: [...known],
  });
}

/**
 * 301-Gruppen-Ausnahme (4.12): Post-Decrypt-Filter. Erkennt anhand des inneren
 * `_t`-Typs, ob ein entschlüsseltes P2P-Paket ein Gruppen-Paket ist
 * (`group_msg`, `group_file_start`, `group_file_chunk`, `group_event`, seit
 * 3509ae auch Ring, Rücknahme und Schlüssel des Gruppen-Anrufs). Wird
 * im P2P-Receiver genutzt, um bei einem unbekannten Gruppen-Mitglied-Sender
 * nur dessen Gruppen-Pakete durchzulassen und seine 1:1-Pakete zu verwerfen.
 * Passing decides nothing: the ring handler asks its own gate, a key is only
 * read by a call I am in.
 */
export function isGroupTraffic(text: string): boolean {
  return groupsAsk<boolean>({ q: "traffic", text });
}

// ── Meta (Name, Avatar) ─────────────────────────────────────────────────────

/** 3509p: the ids of every group that stands on this device. */
export function listGroupIds(): string[] {
  return groupsAsk<string[]>({ q: "ids" });
}

export function loadGroupMeta(groupId: string): GroupMeta | null {
  const text = groupsAsk<string | null>({ q: "meta", id: groupId });
  return text === null ? null : (JSON.parse(text) as GroupMeta);
}

/**
 * Meta schreiben. **Ersetzt den Eintrag**, mischt nicht — mit den Ausnahmen des
 * Gründer-Riegels (`keep_binding` im Kern, 1380/2950e/2950n/3509s): was dieses
 * Gerät sich VERDIENT hat (ein geprüfter Nachweis, sein Rückspul-Stempel, die
 * Übergabe-Kette, die Ankunft), überlebt einen Neubau aus dem Draht. Dazu das
 * Ende meiner Mitgliedschaft (0.1.78): nur wer das Feld nennt, ändert es. Eine
 * umgezogene (1414) oder von mir entfernte (1599) Kennung legt der Draht nicht
 * wieder an.
 */
export function saveGroupMeta(meta: GroupMeta): void {
  const r = groupsAct<{ done: boolean }>({ op: "saveMeta", meta: JSON.stringify(meta), keys: Object.keys(meta), ...gates(meta.id) });
  if (!r.done) return;
  afterMetaWrite();
  dispatchChanged(meta.id);
  broadcastGroup(meta.id);
}

/**
 * Mark or unmark „I am no longer a member of this group" (0.1.78). Goes through
 * the meta write, so the mark reaches my other devices with the group.
 * Returns whether something changed.
 */
export function setGroupMembershipEnded(groupId: string, ended: boolean): boolean {
  const r = groupsAct<{ changed: boolean; done?: boolean; id?: string }>({ op: "ended", id: groupId, ended, ...gates(groupId) });
  if (r.done) {
    afterMetaWrite();
    // Under the id the stored meta carries (a broken record may carry none).
    dispatchChanged(r.id as string);
    broadcastGroup(r.id as string);
  }
  return r.changed;
}

export function deleteGroupMeta(groupId: string): void {
  if (!groupsAct<{ done: boolean }>({ op: "deleteMeta", id: groupId }).done) return;
  afterMetaWrite();
  dispatchChanged(groupId);
  // Die Meta ist der Anker: ihre Lösch-Notiz nimmt die Gruppe auf ALLEN meinen
  // Geräten weg. Verlassen/Auflösen ist eine Konto-Entscheidung, keine des einen
  // Geräts, an dem ich gerade sitze.
  if (!applying) syncRemove(POT_GROUP, groupId);
}

/**
 * Dieselbe Löschung, aber OHNE Lösch-Notiz an meine anderen Geräte — der eine
 * Fall, in dem das richtig ist: der Umzug auf eine gebundene Kennung (1414).
 *
 * Beim Umzug ist die Gruppe nicht weg, sie heißt anders. Eine Lösch-Notiz auf
 * die ALTE Kennung wäre ein Wettlauf mit dem Neuzugang der neuen: käme sie beim
 * Zweitgerät zuerst an, räumte sie dort den ganzen Inhalt weg
 * (`applyRemoveGroup` ruft den Aufräum-Haken), bevor das Gerät überhaupt
 * erfährt, dass es ihn hätte umziehen sollen. Und der Wettlauf ist nicht
 * entscheidbar: zwei Töpfe, ein Verteiler, keine Reihenfolge-Zusage.
 *
 * Also gibt es hier gar keine Notiz. Jedes Gerät räumt seine alte Kennung
 * selbst, und zwar erst NACHDEM es seinen Bestand umgezogen hat — der Auslöser
 * dafür ist `movedFrom` an der neuen Gruppe, die ohnehin abgeglichen wird.
 */
export function deleteGroupMetaLocalOnly(groupId: string): void {
  if (!groupsAct<{ done: boolean }>({ op: "deleteMeta", id: groupId }).done) return;
  afterMetaWrite();
  dispatchChanged(groupId);
}

// ── Geräte-Abgleich: eine Gruppe liegt auf ALLEN meinen Geräten ─────────────
//
// Aras 1039a: „Auf mein Handy habe ich ein Familien Kreis da und noch ein Test
// einen aber auf Windows App sehe ich die beiden nicht." Die Ursache liegt im
// Zuschnitt des Gruppen-Fanouts: `buildGroupRecipients` schickt jedes
// `group_event` an die MITGLIEDER — und meine eigenen Zweitgeräte stehen dort
// nie drin (Mitglied ist die kanonische Kennung einer PERSON, nicht jedes ihrer
// Geräte). Meta, Mitglieder-Liste und Chat-Eintrag blieben darum auf dem Gerät
// liegen, an dem die Gruppe entstand.
//
// Der richtige Weg ist NICHT der Mitglieder-Fanout (er richtet sich an andere
// Menschen), sondern der Daten-Verteiler: eigener Stand zwischen eigenen
// Geräten, LWW, ohne Server (2.7.12). Meta + Mitglieder reisen als EIN
// Datensatz — sie ändern sich immer zusammen, und zwei Töpfe könnten in einer
// halben Gruppe stranden (Karte ohne Mitglieder oder umgekehrt).
//
// Der Chat-Eintrag (`PersistedChat`) wird beim Empfang mitgezogen: ohne ihn
// stünde die Gruppe zwar im Speicher, aber in keiner Liste.

const POT_GROUP = definePot<SyncedGroup>(GROUP_POT);

/** Was zwischen meinen Geräten reist: die Meta samt ihrer Mitglieder-Liste. */
export interface SyncedGroup extends GroupMeta {
  members: GroupMember[];
  updatedAt: string;
}

/** true, WÄHREND ein fremder Stand übernommen wird — dann nie zurücksenden. */
let applying = false;

function collectGroup(groupId: string): SyncedGroup | null {
  // A key the way `all[groupId]` makes one (a meta written without id lies under „undefined").
  const text = groupsAsk<string | null>({ q: "collect", id: String(groupId) });
  return text === null ? null : (JSON.parse(text) as SyncedGroup);
}

/** Den vollen Stand einer Gruppe an meine anderen Geräte geben. */
function broadcastGroup(groupId: string): void {
  if (applying) return;
  const group = collectGroup(groupId);
  if (!group) return; // Mitglieder ohne Meta sind ein halber Stand — nichts zu sagen
  syncUpsert(POT_GROUP, group);
}

/**
 * Fremden (= eigenen, von einem anderen Gerät kommenden) Stand übernehmen —
 * last-write-wins, am Stempeln vorbei (sonst ginge der Stand zurück, eine
 * Endlosschleife), aber durch den Gründer-Riegel: Name, Bild und Mitglieder
 * gewinnen vom anderen Gerät, die geprüfte Unterschrift löschen darf es nicht
 * (Befund des Testers zu 1380), und der mitgeschickte Rückspul-Stempel ist nur
 * eine Behauptung (**S13**, **S17**, Befund 1380ad): er fällt weg und wird
 * danach aus dem mitgeschickten NACHWEIS neu hergeleitet
 * ({@link adoptSyncedFounderStamp}). Die Regeln stehen im Kern
 * (`apply_incoming`); hier liegen die Wege daneben.
 *
 * 1730t: DER VIERTE WEG, auf dem eine Gruppe hier entsteht — er stellt dieselbe
 * Frage wie Einladung, erste Nachricht und Anlegen (`mayJoinGroup`, 11.45).
 * Abgelehnt heißt hier „noch nicht": zurückgestellt statt verworfen, der
 * nächste Abgleich bringt die Gruppe wieder.
 *
 * Die MITGLIEDER gewinnen weiterhin vom anderen Gerät, auch wenn dessen Bindung
 * älter ist (Befund 1380ac, Wurzel auf Deckblatt 1444).
 */
export function applyIncomingGroup(raw: unknown): boolean {
  const g = raw as SyncedGroup;
  const id = typeof g?.id === "string" ? g.id : "";
  const q = { op: "apply", group: JSON.stringify(raw ?? null), moved: isMovedAwayGroupId(id), mayJoin: mayJoinGroup(id) };
  let r = groupsAct<{ ok?: boolean; defer?: boolean; need?: string }>(q);
  if (r.defer) deferIncomingEntry();
  if (r.need !== "readmit") return !!r.ok;
  applying = true;
  try {
    // 1599: Ein legitimes Wieder-Anlegen überholt die alte Lösch-Notiz — dieselbe
    // Regel, die `syncUpsert` seit je anwendet. Hier ist sie NÖTIG und nicht nur
    // hübsch: der Verteiler räumt die Notiz erst NACH diesem Aufruf weg
    // (`applyIncomingUpsert`), und solange sie steht, weist `savePersistedChat`
    // die Karte ab — die Gruppe stünde dann im Speicher, aber in keiner Liste.
    // Sicher ist es, weil der Verteiler direkt davor `isResurrection` gefragt
    // hat: hereingelassen wird nur ein Stand, der JÜNGER ist als die Löschung.
    readmitGroup(g.id);
    r = groupsAct<{ ok?: boolean }>({ ...q, readmitted: true });
    if (!r.ok) return false;
    afterMetaWrite();
    // Ohne Chat-Eintrag stünde die Gruppe in keiner Liste. Name/Bild ziehen mit,
    // damit ein Umbenennen auf dem einen Gerät auf dem anderen ankommt; der
    // Verlaufs-Zustand (Vorschau, Ungelesen, Sortierung) bleibt lokal — den
    // spiegelt der Chat-Spiegel, nicht dieser Topf.
    const chat = loadPersistedChats().find((c) => c.id === g.id);
    savePersistedChat({
      id: g.id,
      name: g.name,
      avatarUrl: g.avatar ?? chat?.avatarUrl ?? "",
      isGroup: true,
      lastMessage: chat?.lastMessage ?? "",
      time: chat?.time ?? "",
      sortKey: chat?.sortKey ?? Date.now(),
      unreadCount: chat?.unreadCount ?? 0,
      roomId: g.id,
    });
    dispatchChanged(g.id);
  } finally {
    applying = false;
  }
  // Ausserhalb des `applying`-Fensters: das Prüfen ist asynchron, und ein
  // dabei angehobener Stempel darf ganz normal an meine übrigen Geräte gehen.
  // In EINER Kette, nicht nebeneinander: zwei gleichzeitig laufende Prüfungen
  // läsen und schrieben denselben Eintrag, und die langsamere gewänne.
  stampCatchUp = stampCatchUp
    .then(() => adoptSyncedFounderStamp(g.id, g.founderProof, g.members))
    .catch(() => { /* eine gescheiterte Prüfung hebt nichts — mehr soll sie nicht */ });
  // 1414: Die Gruppe kommt aus einem UMZUG (`movedFrom`). Dieses Gerät hat
  // seinen eigenen Bestand — Verlauf, Momente, Pinnwand, Kosten — noch unter der
  // alten Kennung liegen; der Haken zieht ihn nach und räumt die alte Karte.
  // Rein lokal: der Haken bewegt ausschließlich, was hier schon liegt.
  if (g.movedFrom) {
    try { moveFollowHook?.(g.movedFrom, g.id); } catch { /* best-effort, wie die Räumung */ }
  }
  return true;
}

/**
 * Was ein Gerät zu tun hat, wenn eine Gruppe mit `movedFrom` hereinkommt.
 * Setzt `group-move.ts` beim App-Start. Als Haken statt als Import, aus
 * demselben Grund wie beim Aufräum-Haken: diese Datei ist die unterste Schicht,
 * der Umzug importiert SIE.
 */
type GroupMoveFollowHook = (from: string, to: string) => void;
let moveFollowHook: GroupMoveFollowHook | null = null;

export function setGroupMoveFollowHook(hook: GroupMoveFollowHook): void {
  moveFollowHook = hook;
}

/** Die Kette der noch laufenden Stempel-Nachprüfungen aus dem Geräte-Abgleich. */
let stampCatchUp: Promise<void> = Promise.resolve();

/**
 * Warten, bis der Stempel-Nachzug des Abgleichs durch ist.
 *
 * `applyIncomingGroup` muss synchron bleiben (der Sync-Verteiler erwartet ein
 * `boolean`), das Prüfen einer Unterschrift ist es nicht. Wer den Stand danach
 * beurteilt, braucht darum einen Haltepunkt — sonst hinge das Ergebnis daran,
 * wann WebCrypto zufällig fertig wird.
 */
export function groupStampCatchUpSettled(): Promise<void> { // test seam (2943l)
  return stampCatchUp;
}

/**
 * Was nach den Stammdaten noch an einer Gruppen-Kennung hängt (Momente,
 * Pinnwand, Kosten, Chat-Verlauf …). Setzt `group-teardown.ts` beim App-Start.
 * Als Haken statt als Import: diese Datei ist die unterste Schicht, die
 * Inhalts-Töpfe importieren SIE — ein Aufruf hinauf wäre ein Import-Ring.
 */
type GroupTeardownHook = (groupId: string) => void;
let teardownHook: GroupTeardownHook | null = null;

export function setGroupTeardownHook(hook: GroupTeardownHook): void {
  teardownHook = hook;
}

/**
 * Lösch-Notiz eines anderen eigenen Geräts: Gruppe hier restlos abbauen.
 * „Restlos" heißt mehr als Meta + Mitglieder + Chat-Eintrag — der Haken räumt
 * auch die Inhalts-Töpfe, sonst bliebe auf diesem Gerät alles liegen, was die
 * Gruppe je getragen hat, nur eben unsichtbar.
 */
function applyRemoveGroup(groupId: string): boolean {
  if (!groupsAct<{ had: boolean }>({ op: "remove", id: groupId }).had) return false;
  applying = true;
  try {
    afterMetaWrite();
    removePersistedChat(groupId);
    dispatchChanged(groupId);
  } finally {
    applying = false;
  }
  // Außerhalb des `applying`-Fensters: die Inhalts-Töpfe hinterlassen ihre
  // eigenen Lösch-Notizen (Momente, Bereichs-Schalter) an meine übrigen Geräte,
  // und die haben mit dem Rücksende-Riegel dieser Datei nichts zu tun.
  try { teardownHook?.(groupId); } catch { /* Räumung ist best-effort */ }
  return true;
}

let wired = false;

/** Am Daten-Verteiler anmelden (App-Start, wie die anderen Töpfe). */
export function initGroupSync(): void {
  if (wired) return;
  wired = true;
  // 1843: Wechselt der Konto-Schlüssel, bekommt jede EIGENE gebundene Gruppe
  // einen neuen Gründer-Nachweis (dasselbe Signal, an dem die Geräte-Listen neu
  // geteilt werden). `refreshOwnFounderProof` tut bei fremden Gruppen nichts.
  try {
    window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, () => {
      for (const id of listGroupIds()) void refreshOwnFounderProof(id).catch(() => {});
    });
  } catch { /* SSR/Tests */ }
  // 1730t: erst das Ja, dann die Gruppe — in einer Abgleich-Antwort liegt die
  // Zusage damit schon da, wenn die Gruppe ankommt, die sie freigibt.
  initGroupAdmissionSync();
  registerSyncPot<SyncedGroup>({
    pot: POT_GROUP,
    idOf: (g) => g.id,
    updatedAtOf: (g) => g.updatedAt ?? "",
    applyUpsert: (g) => applyIncomingGroup(g),
    applyRemove: (id) => applyRemoveGroup(id),
    readState: () => groupsAsk<string[]>({ q: "state" }).map((t) => JSON.parse(t) as SyncedGroup),
  });
}

// ── Gründer-Bindung (1380) ──────────────────────────────────────────────────
//
// Die Regel und ihre Begründung stehen in `group-founder-binding.ts`, der
// Riegel im Speicher im Kern (`keep_binding`, `remember`). Hier liegt, was
// unterschreibt und prüft: ausstellen für die eigene Gruppe, die zwei Wege, auf
// denen eine Draht-Liste in den Spiegel kommt.

/**
 * Den Gründer-Nachweis der EIGENEN gebundenen Gruppe auf den aktuellen
 * Mitgliedsstand bringen. Tut nichts, wenn die Gruppe nicht gebunden ist, mir
 * nicht gehört oder der vorhandene Nachweis die Liste schon deckt — sonst
 * würfelte jeder Spiegel-Anfasser eine neue Unterschrift.
 *
 * DRITTER GRUND, NEU ZU UNTERSCHREIBEN: EIN STEMPEL IN MEINER EIGENEN ZUKUNFT
 * (2038, Support #130). Der Empfänger verwirft einen Nachweis, dessen
 * `issued_at` mehr als `FUTURE_TOLERANCE_MS` vor seiner Uhr liegt
 * (`verifyGroupFounderProof`) — fail-closed und richtig so. Ging die Uhr dieses
 * Geräts beim ANLEGEN der Gruppe vor, trug der Nachweis diesen Stempel
 * dauerhaft: er wurde ja nur bei einer Listen- oder Schlüssel-Änderung neu
 * ausgestellt. Gemessen (2038i): zehn Minuten Vorlauf, und die Gruppe kam bei
 * keinem Mitglied je an — auch nicht beim zweiten Anlauf, auch nicht, nachdem
 * die Uhr wieder stimmte. Auf keiner der beiden Seiten stand ein Wort davon.
 *
 * Ein Stempel, den dieses Gerät selbst noch nicht erreicht hat, ist an der
 * eigenen Uhr als falsch ABLESBAR, ohne irgendetwas über die Gegenseite zu
 * wissen — also wird er ersetzt, sobald die Uhr stimmt, und die Gruppe heilt
 * von allein (**P16**).
 *
 * **Kein Dauerlauf, wenn die Uhr noch falsch geht.** Der neue Stempel ist dann
 * `Date.now()` derselben vorgehenden Uhr, und der liegt beim nächsten Aufruf
 * nicht mehr in der Zukunft — die Zeit geht nur vorwärts. Es wird also genau
 * einmal neu unterschrieben, nicht bei jedem Ankündigen. Was diese Zeile NICHT
 * kann: eine Uhr, die JETZT falsch geht, richtig stellen. Der Absender kann
 * seine eigene Uhr nicht prüfen (**A17**); mehr als „einen nachweislich
 * überholten Stempel nicht festhalten" ist hier nicht zu holen.
 */
export async function refreshOwnFounderProof(
  groupId: string,
  members?: ReadonlyArray<GroupMember>,
): Promise<void> {
  if (!isBoundGroupId(groupId) || applying) return;
  if (!await isMyBoundGroup(groupId)) return;
  const meta = loadGroupMeta(groupId);
  if (!meta) return;
  const list = members ?? loadGroupMembers(groupId);
  // 1843: Deckt der Nachweis die Liste, aber unter einem ANDEREN Konto-Schlüssel
  // (die Gründerin hat ein Gerät entfernt, der alte ist abgelöst), muss er neu
  // ausgestellt werden — sonst reist ein Nachweis weiter, den jeder Empfänger
  // verwirft, der die Ablösung kennt.
  // 3301 (H5c): the key of the group's own identity (a profile's group: its own).
  const current = getAccountPublicKeyJwk(kreisDeviceId(groupId));
  const sameKey = !!current && !!meta.founderProof
    && JSON.stringify({ x: meta.founderProof.founder_account_key_jwk?.x, y: meta.founderProof.founder_account_key_jwk?.y })
      === JSON.stringify({ x: current.x, y: current.y });
  // 2038: Ein Stempel, den diese Uhr selbst noch nicht erreicht hat, gilt nicht
  // als „deckt schon" — er ist beim Empfänger tot (Begründung oben).
  const stempelInZukunft = !!meta.founderProof && meta.founderProof.issued_at > Date.now();
  if (meta.founderProof && sameKey && !stempelInZukunft
    && meta.founderProof.members_digest === await membersDigest(list)) return;
  const founderMemberId = meta.founderProof?.founder_member_id
    ?? list.find((m) => m.role === "owner")?.deviceId
    ?? "";
  if (!founderMemberId) return;
  const proof = await buildGroupFounderProof({ groupId, founderMemberId, members: list });
  if (!proof) return;
  const fresh = loadGroupMeta(groupId);
  if (!fresh) return; // Gruppe ist inzwischen weg — nichts wiederbeleben
  // 2950e: the list may have changed while this one was signed (two member
  // changes in a row, each starting a run). A proof over a list that is no
  // longer the mirror's must not land over the newer run's proof — the run
  // for the current list writes its own.
  if (!members && proof.members_digest !== await membersDigest(loadGroupMembers(groupId))) return;
  saveGroupMeta({ ...fresh, founderProof: proof, founderProofAt: proof.issued_at });
}

/**
 * Die Gruppen-Stammdaten, wie sie am Draht reisen — EINE Stelle für alle
 * Sende-Wege (Einladung, Nachricht, Datei, Umbenennen). Der Gründer-Nachweis
 * hängt hier mit dran, weil er weitergereicht wird: ein Empfänger, der die
 * Gruppe noch nicht kennt, prüft ihn gegen den Anker in ihrer Kennung.
 */
export function groupWireMeta(groupId: string): {
  name: string;
  avatar?: string;
  founderProof?: GroupFounderProof;
  areas?: { enabled: string[]; updatedAt: string };
} | undefined {
  const meta = loadGroupMeta(groupId);
  if (!meta) return undefined;
  // 3382ap: the group's switched-on areas (11.17) ride along. Until here they
  // travelled ONLY when the owner flipped a switch (`group_areas`), so a member
  // added afterwards — and a child whose invitation waited for its guardian —
  // never got them. Now the invitation to a new member carries the current
  // state, and every later group packet heals a member that missed it. The
  // receiver takes it only from the owner (`applyGroupAreasFromWire`), LWW.
  const areas = loadGroupAreaConfig(groupId);
  return {
    name: meta.name,
    avatar: meta.avatar,
    founderProof: meta.founderProof,
    ...(areas ? { areas: { enabled: [...areas.enabled], updatedAt: areas.updatedAt } } : {}),
  };
}

/**
 * 2950n: the member entries that owned this group BEFORE its current owner —
 * every `from` of the stored handover chain (bound: on the founder proof; old
 * kind: `ownerHandover`). Stored chains were checked when they arrived. Read by
 * the moderation rule (`moments.ts`): a moment whose author named a former
 * owner as moderator stays moderatable by the one who took over.
 */
export function handedOverOwnerIds(groupId: string): Set<string> {
  return new Set(JSON.parse(groupsAsk<string>({ q: "handedOver", id: groupId })) as string[]);
}

/**
 * Den geprüften Nachweis ablegen — zum Weiterreichen und als Rückspul-Sperre.
 *
 * Der Rückspul-Stempel wandert **nur mit einer BEGLAUBIGTEN Liste**. Das war
 * einmal versuchsweise gelockert (jede geprüfte Aussage sollte ihn heben, damit
 * die Heilung bei `>=` greifen darf) und ist zurückgebaut: die Lockerung trug
 * nur, solange jede Spiegel-Änderung der Gründerin auch eine Unterschrift
 * erzeugt, und genau das gilt nicht (Begründung bei `evaluateGroupFounderBinding`,
 * Wurzel auf Deckblatt 1444). Ein älterer (echter) Nachweis ersetzt keinen
 * neueren (2950e), eine längere Übergabe-Kette ist Neuigkeit (2950n) — die
 * Regeln stehen im Kern (`remember`).
 */
function rememberFounderProof(groupId: string, verdict: GroupFounderVerdict): void {
  if (verdict.kind !== "accept") return;
  const r = groupsAct<{ done: boolean; id?: string }>({ op: "remember", id: groupId, verdict: JSON.stringify(verdict), ...gates(groupId) });
  if (!r.done) return;
  afterMetaWrite();
  // Under the id the stored meta carries (a broken record may carry none).
  dispatchChanged(r.id as string);
  broadcastGroup(r.id as string);
}

/**
 * Den Rückspul-Stempel aus einem Stand nachziehen, der über den GERÄTE-ABGLEICH
 * kam — aber nur, soweit ein **geprüfter** Nachweis ihn deckt (Befund 1380ad).
 *
 * Im Abgleich reist `founderProofAt` als blosse Zahl mit. Sie ungeprüft zu
 * übernehmen hiesse, eine Behauptung als Tatsache zu nehmen (**S13**, **S17**),
 * und ein zu hoch geratener Stempel ist nicht bloss Rauschen: er liegt dann
 * über jedem echten `issued_at`, das je nachkommt, und **friert die Heilung für
 * diese Gruppe dauerhaft ein** — die Gründerin stellt keinen neuen Nachweis
 * aus, solange ihre Liste gleich bleibt. Gemessen wurde er 320 Sekunden über
 * dem neuesten echten Nachweis, ganz ohne Unterschrift.
 *
 * Darum dieselbe Frage wie am Draht, mit den Daten, die ohnehin mitreisen: der
 * mitgeschickte Nachweis gegen den Anker der Kennung, die mitgeschickte Liste
 * gegen seinen Fingerabdruck. Der Stempel entsteht dann aus dem signierten
 * `issued_at`, nicht aus der Zahl daneben.
 *
 * WAS ER NICHT KANN, und das ist der Normalfall (Grenze (4) in Card 11.35, Wurzel
 * auf Deckblatt 1444): Er hebt den Stempel nur, wenn die abgeglichene Liste zum
 * Fingerabdruck des abgeglichenen Nachweises passt (`rememberFounderProof`
 * verlangt `attested`). Nach jedem `member_added`/`member_removed` ist der
 * Spiegel aber weiter als der gespeicherte Nachweis — einen neuen stellt nur die
 * Gründerin aus —, und genau dieses Paar reist in den Abgleich. Ein Gerät, das
 * die Gruppe auf diesem Weg KENNENLERNT, bleibt darum bis zum nächsten
 * beglaubigten Paket der Gründerin bei Stempel 0 und damit ohne Rückspul-Schutz;
 * ein Rückschritt aus dieser Zeit bleibt danach stehen, weil der Nachzug zwar
 * den Stempel hebt, aber den Spiegel nicht zurückdreht. Ein Gerät, das schon
 * einen Stempel hat, ist nicht betroffen — der Riegel behält den lokalen. Das
 * ist der Preis dieser Prüfung und der kleinere: vorher wurde die blosse Zahl
 * geglaubt, und eine zu hohe fror die Heilung DAUERHAFT ein.
 *
 * Läuft nach dem Schreiben und ausserhalb des `applying`-Fensters, weil das
 * Prüfen asynchron ist — deshalb ist sie exportiert: `applyIncomingGroup` muss
 * synchron bleiben (der Sync-Verteiler erwartet ein `boolean`), und ohne
 * eigenen Einstieg liesse sich der geprüfte Teil nur über eine Wartezeit
 * prüfen. Dass der Aufruf drinsteht, hält ein Quelltext-Anker im Prüflauf fest.
 */
export async function adoptSyncedFounderStamp( // test seam (2943l)
  groupId: string,
  proof: unknown,
  members: ReadonlyArray<GroupMember>,
): Promise<void> {
  if (!proof || !isBoundGroupId(groupId) || !loadGroupMeta(groupId)) return;
  const verdict = await evaluateGroupFounderBinding({ groupId, members, proof });
  rememberFounderProof(groupId, verdict);
}

/**
 * Mitglieder in einen Spiegel schreiben, der die Gruppe noch nicht kennt oder
 * sie gerade nachgereicht bekommt (Re-Add). Vorhandene Einträge behalten ihre
 * Rolle (`addGroupMember`), nichts wird entfernt.
 */
export function upsertGroupMirror(args: {
  groupId: string;
  members: ReadonlyArray<WireMember>;
  verdict: GroupFounderVerdict;
  me: { deviceId: string; displayName: ShareableName };
  /**
   * 2950e: is this entry the one who SENT the list (exact, or a proven device
   * of his account)? For the old kind the owner role comes from the wire, and
   * only the sender's own claim to it counts — a list naming ME (or a third
   * person) as owner made me „founder" of somebody else's group, and the next
   * start moved it to a bound id under MY account and announced it.
   */
  isSenderEntry: (deviceId: string) => boolean;
}): void {
  const mirror = buildMirror(args.members, args.verdict, args.me, args.isSenderEntry);
  for (const m of mirror) addMember(args.groupId, m.text, m.keys);
  rememberFounderProof(args.groupId, args.verdict);
}

/**
 * ES HEILT: die vom Gründer beglaubigte Liste ERSETZT den vorhandenen Spiegel.
 * Ohne das bliebe ein einmal gefälschter Stand für immer stehen — genau die
 * Härte an 1380: die echte Gründerin steht im gefälschten Spiegel gar nicht,
 * käme also über den Rollen-Weg nie wieder hinein.
 *
 * Der Chat-Verlauf hängt an der Kennung und bleibt unberührt; die eigene
 * Mitgliedschaft bleibt erhalten, auch wenn die Liste sie nicht führt.
 */
export function healGroupMirror(args: {
  groupId: string;
  members: ReadonlyArray<WireMember>;
  verdict: GroupFounderVerdict;
  me: { deviceId: string; displayName: ShareableName };
}): void {
  const mirror = buildMirror(args.members, args.verdict, args.me);
  // 2950n: handed over HERE (a chain is stored) — the founder's list no longer
  // rewrites the mirror, even if the packet itself came without the chain.
  if (!groupsAsk<boolean>({ q: "chained", id: args.groupId })) {
    writeMembers(args.groupId, { op: "saveMembers", members: `[${mirror.map((m) => m.text).join(",")}]` });
  }
  rememberFounderProof(args.groupId, args.verdict);
}

/**
 * Die Draht-Liste in Spiegel-Form — Rollen nach dem Urteil (`mirrorRoleFor`),
 * ich immer dabei, mit Namen nur, wenn jedes Mitglied ihn sehen darf (2943t #2).
 * Jeder Eintrag mit seinen `Object.keys` (ein fehlendes Bild nimmt das
 * gespeicherte weg). Der Kern fragt nach, wer der Absender ist und ob mein Name
 * stehen darf.
 */
function buildMirror(
  members: ReadonlyArray<WireMember>,
  verdict: GroupFounderVerdict,
  me: { deviceId: string; displayName: ShareableName },
  isSenderEntry?: (deviceId: string) => boolean,
): Array<{ text: string; keys: string[] }> {
  type Built = { list: Array<{ text: string; keys: string[] }>; need?: undefined } | { need: { senders: string[] | null; may: string[] | null } };
  const q: Record<string, unknown> = {
    q: "mirror", members: JSON.stringify(members ?? null), verdict: JSON.stringify(verdict), me: me.deviceId, myName: me.displayName, judged: !!isSenderEntry,
  };
  let r = groupsAsk<Built>(q);
  if (r.need) {
    if (r.need.senders && isSenderEntry) q.senders = r.need.senders.filter((id) => isSenderEntry(id));
    if (r.need.may) q.may = memberListMayCarryMyName(r.need.may);
    r = groupsAsk<Built>(q);
  }
  return (r as { list: Array<{ text: string; keys: string[] }> }).list;
}

// ── Group-ID-Format ─────────────────────────────────────────────────────────
// Das Präfix kommt aus der zentralen Raum-Kennungs-Weiche (`room-id.ts`),
// damit Erzeuger und Erkenner nie auseinanderlaufen.

export function generateGroupId(): string {
  const random = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${GROUP_ROOM_PREFIX}${hex}`;
}

/**
 * Ist die Id ein Gruppen-Raum? Delegiert an die zentrale Weiche (`room-id.ts`)
 * und schließt damit auch das Alt-Präfix `fg-` ein — die früheren Familien sind
 * seit dem Rückbau (Aras 1039b) normale Gruppen und behalten ihre Kennung.
 */
export function isGroupId(id: string): boolean {
  return isGroupRoomId(id);
}

// ── Erstellen / Verlassen / Löschen ─────────────────────────────────────────

/**
 * Legt eine neue Gruppe an. `args.owner` ist die Gründerin; `args.members`
 * (ohne sie) werden als reguläre Mitglieder eingetragen.
 *
 * Die Kennung ist seit 1380 an das KONTO der Gründerin gebunden
 * (`generateBoundGroupId`) und der Gründer-Nachweis wird gleich mit ausgestellt.
 * Fehlt der Konto-Schlüssel — das Fenster eines frisch verknüpften Geräts, das
 * seinen Erst-Schnappschuss noch erwartet —, entsteht wie früher eine
 * ungebundene Kennung: eine Gruppe ohne Bindung ist besser als eine mit einem
 * Wegwerf-Schlüssel als Anker, der bei der nächsten Konvergenz wertlos wird.
 */
export async function createGroup(args: {
  name: string;
  owner: GroupMember;
  members: GroupMember[];
  avatar?: string;
}): Promise<GroupMeta> {
  // 2943 (K LOW 10): the fallback to an UNBOUND id stays for now. It is the
  // documented case of a freshly linked device before its first snapshot
  // (no account key yet), pinned by tests/group-founder-binding.smoke.mjs 1c
  // and relied on by tests/group-device-sync.smoke.mjs. Refusing here needs
  // that decision changed first.
  // 3301 (H5c): bound to the founder's own account key — a profile founds as itself.
  const id = await generateBoundGroupId(args.owner.deviceId) ?? generateGroupId();
  const meta: GroupMeta = {
    id,
    name: args.name,
    avatar: args.avatar,
    createdAt: new Date().toISOString(),
  };
  saveGroupMeta(meta);
  // The founder as owner, every other member once (the core's `founding`).
  const members = JSON.parse(groupsAsk<string>({
    q: "founding",
    owner: JSON.stringify(args.owner),
    ownerKeys: Object.keys(args.owner),
    members: args.members.map((m) => ({ text: JSON.stringify(m), keys: Object.keys(m) })),
  })) as GroupMember[];
  saveGroupMembers(id, members);
  // Vor der Rückgabe ausstellen, nicht nebenher: die Einladung geht direkt im
  // Anschluss raus (`announceNewGroup`) und muss den Nachweis schon tragen.
  await refreshOwnFounderProof(id, members);
  return loadGroupMeta(id) ?? meta;
}

/**
 * „Gruppe verlassen": eigenes Mitglied entfernen, Meta + Member-Liste
 * lokal löschen. Hat keine Server-Seite — die anderen Mitglieder bekommen
 * den Austritt erst mit, wenn der Verlassen-Sender ein `_t: 'group_event'`-
 * Paket schickt (siehe `sendGroupEvent` im p2p-manager).
 */
export function leaveGroup(groupId: string): void {
  deleteGroupMembers(groupId);
  deleteGroupMeta(groupId);
  // 541a: noch wartende Events dieser Gruppe aus den Outboxen räumen, sonst
  // bekäme ein beim Auflösen offline gewesenes Mitglied später eine Geister-
  // Einladung oder ein Geister-Update in die längst aufgelöste Gruppe. Das
  // eigene `left`-Event wird erst NACH dem Sende-Versuch eingereiht (also nach
  // diesem Aufräumen) und bleibt damit erhalten.
  removeGroupEventPendingForGroup(groupId);
}
