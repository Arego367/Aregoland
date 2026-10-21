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
 */
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { memberListMayCarryMyName, ownRosterDeviceId } from "@/app/lib/shared-contact-profiles";
import { ownShareableName } from "@/app/lib/app-helpers";
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { GROUP_ROOM_PREFIX, isBoundGroupId, isGroupRoomId } from "@/app/lib/room-id";
import {
  buildGroupFounderProof,
  generateBoundGroupId,
  isMyBoundGroup,
  membersDigest,
  mirrorRoleFor,
  evaluateGroupFounderBinding,
  FUTURE_TOLERANCE_MS,
  type GroupFounderProof,
  type GroupFounderVerdict,
  type WireMember,
} from "@/app/lib/group-founder-binding";
import { isMovedAwayGroupId } from "@/app/lib/group-move-log";
import { longerChain, type GroupOwnerHandover } from "@/app/lib/group-owner-handover";
import { GROUP_POT, groupRemovedByMe, readmitGroup } from "@/app/lib/group-removal";
import { registerSyncPot, syncUpsert, syncRemove, definePot, deferIncomingEntry } from "@/app/lib/sync-engine";
import { initGroupAdmissionSync, mayJoinGroup } from "@/app/lib/group-guardian-admission";
import { clearDoneGroupInvitationsWhere } from "@/app/lib/group-invitation-done";
import { loadPersistedChats, savePersistedChat, removePersistedChat } from "@/app/lib/chats";
import { readLocal, writeLocal, localKey, type LocalKey } from "@/app/lib/local-store";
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

// ── Helpers ──────────────────────────────────────────────────────────────────

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = readLocal(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: LocalKey, value: unknown): void {
  writeLocal(key, JSON.stringify(value));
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

function readAllMembers(): Record<string, GroupMember[]> {
  return readJson<Record<string, GroupMember[]>>(MEMBERS_KEY, {});
}

function writeAllMembers(map: Record<string, GroupMember[]>): void {
  writeJson(MEMBERS_KEY, map);
}

export function loadGroupMembers(groupId: string): GroupMember[] {
  return (readAllMembers()[groupId] ?? []).map(normalizeStoredRole);
}

/**
 * Alles außer `owner` ist `member` — auch ein `admin`, der vor 1380 in einen
 * Spiegel geschrieben wurde, sei es legitim über den Familien-Rückbau oder über
 * den offenen Draht. Der Zweig, der ihn gelten ließ, ist weg; die Einträge
 * liegen aber noch da. Sie hier beim LESEN einzuebnen ist billiger als eine
 * Wanderung und lässt nichts zurück, das beim nächsten Umbau von allein wieder
 * etwas bedeutet. Dass das einem migrierten Familien-Verwalter echte Rechte
 * nimmt, ist gewollt und oben bei {@link GroupMemberRole} begründet.
 */
function normalizeStoredRole(m: GroupMember): GroupMember {
  return m?.role === "owner" ? m : { ...m, role: "member" };
}

export function saveGroupMembers(groupId: string, members: GroupMember[]): void {
  const all = readAllMembers();
  // 1414: Derselbe Riegel wie in {@link saveGroupMeta}, für den zweiten Weg. Die
  // Meta allein reicht nicht: ein spätes `group_announce` auf die umgezogene
  // Kennung wird von dort zwar abgewiesen, schreibt aber weiter MITGLIEDER
  // (`upsertGroupMirror` → `addGroupMember`) — und dann stünde die alte Gruppe
  // wieder da, nur ohne Karte. Genau die ungebundene Gruppe, die der Umzug
  // gerade abgeschafft hat, und ausgerechnet über den Phantom-Bootstrap, der
  // der Anlass war. Ein VORHANDENER Spiegel darf sich weiter ändern — dann läuft
  // der Umzug noch und schreibt selbst.
  if (!all[groupId] && isMovedAwayGroupId(groupId)) return;
  // 1599: und derselbe Riegel für die ENTFERNTE Gruppe, aus demselben Grund wie
  // eine Zeile höher — die Meta allein reicht nicht. Wird sie dort abgewiesen,
  // schreibt der Bootstrap trotzdem weiter MITGLIEDER, und dann stünde die
  // entfernte Gruppe wieder da, nur ohne Karte.
  if (!all[groupId] && groupRemovedByMe(groupId)) return;
  all[groupId] = withOwnNameGated(members);
  writeAllMembers(all);
  // Der LWW-Anker sitzt an der META, die Mitglieder reisen mit ihr — eine
  // Mitglieder-Änderung MUSS ihn darum mit anheben. Ohne das trüge der neue
  // Stand den alten Zeitpunkt und das Zweitgerät wiese ihn als „nicht neuer"
  // ab: der neue Mitgliedsstand käme nie an.
  touchGroupMeta(groupId);
  dispatchChanged(groupId);
  broadcastGroup(groupId);
  // 1380: Ist das MEINE gebundene Gruppe, deckt der Gründer-Nachweis ab jetzt
  // eine veraltete Liste. Hier nachziehen statt an den Aufruf-Stellen (S12):
  // sonst vergisst es der nächste, der Mitglieder ändert, und die Heilung bei
  // den anderen liefe auf einen Stand, den es nicht mehr gibt.
  void refreshOwnFounderProof(groupId);
}

/**
 * 2943 (Aras 2943t #2): my name in a list I SIGN and send (my own group, I am
 * the owner entry) — the list reaches every member in one packet, so the
 * strictest member decides ({@link memberListMayCarryMyName}). If one of them
 * may not see my name, my entry carries none. Runs at the one write door, so a
 * member added later who may not see it blanks it before the next announce
 * reads the list; the founder proof is re-issued right after
 * (`refreshOwnFounderProof` in {@link saveGroupMembers}). A list someone else
 * founded is not rewritten here — it is covered by HIS proof.
 */
function withOwnNameGated(members: GroupMember[]): GroupMember[] {
  const me = ownRosterDeviceId();
  if (!me) return members;
  const mine = members.find((m) => m?.deviceId === me && m.role === "owner");
  if (!mine) return members;
  if (memberListMayCarryMyName(members.map((m) => m.deviceId))) {
    // A name blanked here earlier comes back once every member may see it
    // again — every later write passes the blanked entry back in, so without
    // this it stayed empty for good.
    if (mine.displayName) return members;
    const name = ownShareableName();
    return name ? members.map((m) => (m.deviceId === me ? { ...m, displayName: name } : m)) : members;
  }
  if (!mine.displayName) return members;
  return members.map((m) => (m.deviceId === me ? { ...m, displayName: NO_NAME } : m));
}

export function addGroupMember(groupId: string, member: GroupMember): GroupMember[] {
  const current = loadGroupMembers(groupId);
  const idx = current.findIndex((m) => m.deviceId === member.deviceId);
  const next = current.slice();
  if (idx >= 0) {
    next[idx] = { ...current[idx], ...member, role: current[idx].role ?? member.role ?? "member" };
  } else {
    next.push({ role: "member", ...member });
  }
  saveGroupMembers(groupId, next);
  return next;
}

export function removeGroupMember(groupId: string, deviceId: string): GroupMember[] {
  const current = loadGroupMembers(groupId);
  const next = current.filter((m) => m.deviceId !== deviceId);
  if (next.length === current.length) return current;
  saveGroupMembers(groupId, next);
  return next;
}

/**
 * Mitglieder-Liste wegwerfen. BEWUSST ohne Geräte-Abgleich: die einzigen Aufrufer
 * (`leaveGroup`, der Safe-Space-Abbau) löschen unmittelbar danach auch die Meta —
 * und die ist der Anker des Abgleichs, ihre Lösch-Notiz trägt die ganze Gruppe.
 * Ein Broadcast hier schickte erst eine Gruppe OHNE Mitglieder los und gleich
 * darauf die Lösch-Notiz.
 */
export function deleteGroupMembers(groupId: string): void {
  const all = readAllMembers();
  if (!(groupId in all)) return;
  delete all[groupId];
  writeAllMembers(all);
  dispatchChanged(groupId);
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
 * lokalen Chat-Gruppe ist. Scannt alle Mitglieder-Listen in
 * `aregoland_group_members`. Basis dafür, dass bei `unknown_policy === "block"`
 * die Gruppen-Pakete eines Mit-Mitglieds durchkommen, obwohl er kein direkter
 * Einzelkontakt ist (man teilt ja dieselbe Gruppe).
 */
export function isMemberOfAnyGroup(deviceId: string): boolean {
  if (!deviceId) return false;
  const all = readAllMembers();
  for (const members of Object.values(all)) {
    if (members.some((m) => m.deviceId === deviceId)) return true;
  }
  return false;
}

/**
 * 2943cz: the name a group roster on this device holds for `deviceId` (first
 * real one; a raw device id is no name). A display aid only — it opens nothing.
 */
export function groupRosterNameOf(deviceId: string): string | null {
  if (!deviceId) return null;
  for (const members of Object.values(readAllMembers())) {
    const name = members.find((m) => m.deviceId === deviceId)?.displayName?.trim();
    if (name && name !== deviceId && !/^[0-9a-f]{12,}$/i.test(name)) return name;
  }
  return null;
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
 * (a chain of unknown owners), does not open the wall.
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
  const all = readAllMembers();
  for (const [groupId, members] of Object.entries(all)) {
    if (!members.some((m) => m.deviceId === deviceId)) continue;
    if (!members.some((m) => isMine(m.deviceId))) continue;
    if (loadGroupMeta(groupId)?.membershipEndedAt) continue;
    if (members.some((m) => m.role === "owner" && (isMine(m.deviceId) || checks.isKnown(m.deviceId)))) return true;
  }
  return false;
}

const GROUP_TRAFFIC_TYPES = new Set([
  "group_msg",
  "group_file_start",
  "group_file_chunk",
  "group_event",
  // 3509ae: the group call of a co-member who is no contact. Without these the
  // frame filter dropped his ring before the ring gate (`groupRingAllowedFrom`,
  // 3509g) was ever asked — and his call key, so even a call a contact started
  // stayed without his picture and voice. Passing here decides nothing: the
  // ring handler asks its own gate, a key is only read by a call I am in.
  "group_call_ring",
  "group_call_cancel",
  "group_call_key",
]);

/**
 * 301-Gruppen-Ausnahme (4.12): Post-Decrypt-Filter. Erkennt anhand des inneren
 * `_t`-Typs, ob ein entschlüsseltes P2P-Paket ein Gruppen-Paket ist
 * (`group_msg`, `group_file_start`, `group_file_chunk`, `group_event`, seit
 * 3509ae auch Ring, Rücknahme und Schlüssel des Gruppen-Anrufs). Wird
 * im P2P-Receiver genutzt, um bei einem unbekannten Gruppen-Mitglied-Sender
 * nur dessen Gruppen-Pakete durchzulassen und seine 1:1-Pakete zu verwerfen.
 */
export function isGroupTraffic(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as { _t?: unknown };
    return typeof parsed?._t === "string" && GROUP_TRAFFIC_TYPES.has(parsed._t);
  } catch {
    return false;
  }
}

// ── Meta (Name, Avatar) ─────────────────────────────────────────────────────

function readAllMeta(): Record<string, GroupMeta> {
  return readJson<Record<string, GroupMeta>>(META_KEY, {});
}

function writeAllMeta(map: Record<string, GroupMeta>): void {
  writeJson(META_KEY, map);
  // 2170p (card 0.1.87): a group that stands here now is no longer one an
  // invitation „produced none of". At the ONE meta write, not at `saveGroupMeta`:
  // the device sync (`applyIncomingGroup`) writes past that, and the row then
  // stood above the very group it said had not come (finding of the Tester).
  clearDoneGroupInvitationsWhere((id) => id in map);
}

/** 3509p: the ids of every group that stands on this device. */
export function listGroupIds(): string[] {
  return Object.keys(readAllMeta());
}

export function loadGroupMeta(groupId: string): GroupMeta | null {
  return readAllMeta()[groupId] ?? null;
}

/**
 * Die Gründer-Bindung über einen Meta-Neubau retten — **der eine Riegel für
 * BEIDE Schreib-Wege** in den Meta-Topf: {@link saveGroupMeta} (lokal) und
 * `applyIncomingGroup` (Geräte-Abgleich). Er ersetzt den Eintrag wie bisher und
 * nimmt nur `founderProof`/`founderProofAt` davon aus.
 *
 * Warum der Riegel hier unten sitzt und nicht an den Aufruf-Stellen (**S12**):
 * Die meisten Aufrufer bauen ihre Meta aus dem, was am Draht ankam — Name,
 * Bild, sonst nichts. Wer so baut, lässt jedes Feld fallen, an das er nicht
 * gedacht hat, und merkt es nie. Genau das ist zweimal passiert: der
 * `meta_updated`-Zweig dachte an die System-Marke (`system: current?.system`)
 * und nicht an die Bindung, und der Geräte-Abgleich schrieb den eingehenden
 * Stand ganz roh in den Topf. Beide Male verloren ALLE Mitglieder ihren
 * Nachweis, und mit `founderProofAt = 0` fiel die Rückspul-Sperre: jeder alte
 * echte Nachweis heilte wieder, ein einfaches Mitglied warf damit einen später
 * Aufgenommenen aus dem Spiegel (Befunde des Testers zu 1380). Ein Riegel an
 * der einen Aufruf-Stelle hat den zweiten Weg schon nicht gehalten.
 *
 * Die Grenze ist scharf und nicht „alles mischen": gerettet wird genau, was der
 * Empfänger sich **verdient** hat (eine geprüfte Unterschrift), nie das, was er
 * **bekommen** hat (Name, Bild, alles aus dem Paket). Ein Wire-getriebener
 * Neubau kann eine geprüfte Bindung gar nicht legitim erzeugen — also darf er
 * sie auch nicht löschen. Wer sie WIRKLICH ändern will, gibt sie mit
 * (`refreshOwnFounderProof`, `rememberFounderProof`); wer die Gruppe loswerden
 * will, nimmt `deleteGroupMeta`, und dann ist auch nichts mehr zu retten.
 *
 * Drei Feinheiten, jede ein gemessener Weg am Riegel vorbei:
 *
 *  1. **Der Stempel wächst nur** (`Math.max`, nicht `??`). Gerettet gegen
 *     Weglassen war er schon; gegen UNTERSETZEN nicht. Ein Aufrufer mit einem
 *     kleineren Wert senkte die Sperre, und danach heilte der alte Nachweis
 *     wieder — derselbe Schaden, nur durch eine andere Tür. Kein Aufrufer
 *     braucht das Gegenteil: die Stempel kommen aus `issued_at` geprüfter
 *     Nachweise, und wer die Gruppe wirklich loswerden will, löscht sie.
 *  2. **Ein Stempel aus der Zukunft zählt nicht.** Er kann nur von einem
 *     kaputten eigenen Gerät kommen (`verifyGroupFounderProof` weist
 *     vorausdatierte Nachweise ab), fröre hier aber die Heilung dauerhaft ein —
 *     und gerade die Heilung ist die Reparatur gegen einen gefälschten Spiegel.
 *     Dieselbe Toleranz wie dort, aus demselben Grund (Uhren-Versatz).
 *  3. **Ein Nachweis, der über eine andere Gruppe spricht, ersetzt nichts.**
 *     Jeder geprüfte Nachweis trägt `group_id === id` (das prüft
 *     `verifyGroupFounderProof`), lokal ist die Bedingung also folgenlos; sie
 *     hält nur Schrott aus dem Abgleich vom Weitergabe-Weg fern.
 */
/** Ein Rückspul-Stempel als Zahl — Schrott zählt als „kein Stempel", nie als NaN. */
function proofStamp(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/**
 * 2950e: the stamp of the kept proof that a replacing proof must reach. A kept
 * stamp from the future counts as none (2038: such a proof is dead at every
 * receiver and is re-signed on purpose).
 */
function keptProofAt(proof: GroupFounderProof | undefined): number {
  const at = proofStamp(proof?.issued_at);
  return at <= Date.now() + FUTURE_TOLERANCE_MS ? at : 0;
}

function keepFounderBinding(prev: GroupMeta | undefined, next: GroupMeta): GroupMeta {
  const stamp = proofStamp;
  const incomingAt = stamp(next.founderProofAt);
  const at = Math.max(
    stamp(prev?.founderProofAt),
    incomingAt <= Date.now() + FUTURE_TOLERANCE_MS ? incomingAt : 0,
  );
  const incomingProof = next.founderProof;
  // 2950e: an incoming proof older than the kept one replaces nothing either.
  const usableProof = incomingProof && incomingProof.group_id === next.id
    && (incomingProof.issued_at ?? 0) >= keptProofAt(prev?.founderProof) ? incomingProof : undefined;
  const keptProof = usableProof ?? prev?.founderProof;
  // 2950n: the owner handover chain is earned the same way (every link was
  // checked before it was stored) and only grows — a writer that brings a
  // proof without it, or a shorter one, does not drop it (`longerChain`).
  const handover = longerChain(prev?.founderProof?.owner_handover, usableProof?.owner_handover);
  return {
    ...next,
    founderProof: keptProof && handover?.length ? { ...keptProof, owner_handover: handover } : keptProof,
    founderProofAt: at || undefined,
    // 2950n: the same for the old kind, which has no proof to ride on.
    ownerHandover: longerChain(prev?.ownerHandover, next.ownerHandover),
    // 3509s: written once, then kept — a rebuild from the wire or an older
    // device's record without it does not drop it, and nobody rewrites it.
    arrival: prev?.arrival ?? next.arrival,
  };
}

/**
 * Meta schreiben. **Ersetzt den Eintrag**, mischt nicht — mit der einen
 * Ausnahme, die {@link keepFounderBinding} beschreibt.
 */
export function saveGroupMeta(meta: GroupMeta): void {
  const all = readAllMeta();
  // 1414: Eine umgezogene Kennung ist VERBRAUCHT und kommt nie wieder. Ohne
  // diesen Riegel legt sie das nächste Paket eines Mitglieds, das den Umzug noch
  // nicht kennt, hier neu an — und dann stünde genau die ungebundene Gruppe
  // wieder da, die der Umzug gerade abgeschafft hat. Der Riegel sitzt an der
  // Schreib-Stelle und nicht an den Aufrufern (**S12**): es gibt fünf Wege, auf
  // denen eine Gruppen-Meta entsteht (Anlegen, Einladung, erste Nachricht,
  // Umbenennen, Geräte-Abgleich), und jeder einzelne müsste sonst daran denken.
  // Ein bereits vorhandener Eintrag darf sich weiter ändern — dann ist der Umzug
  // noch am Laufen und schreibt selbst.
  if (!all[meta.id] && isMovedAwayGroupId(meta.id)) return;
  // 1599: Dieselbe Bauform für die ENTFERNTE Gruppe. Steht ihre Lösch-Notiz
  // noch, ist sie bei mir weg — auf allen meinen Geräten, so sagt es
  // `group-teardown.ts` zu. Der Draht baut sie nicht wieder auf.
  if (!all[meta.id] && groupRemovedByMe(meta.id)) return;
  // 0.1.78: the end of my membership survives a rebuild from the wire the same
  // way the founder binding does — `meta_updated` builds its meta from name and
  // picture and would drop it. Only a writer that names the field changes it
  // ({@link setGroupMembershipEnded}).
  const withMark = "membershipEndedAt" in meta
    ? meta
    : { ...meta, membershipEndedAt: all[meta.id]?.membershipEndedAt };
  all[meta.id] = {
    ...keepFounderBinding(all[meta.id], withMark),
    updatedAt: nextGroupStamp(all[meta.id]?.updatedAt),
  };
  writeAllMeta(all);
  dispatchChanged(meta.id);
  broadcastGroup(meta.id);
}

/**
 * Mark or unmark „I am no longer a member of this group" (0.1.78). Goes through
 * {@link saveGroupMeta}, so the mark reaches my other devices with the group.
 * Returns whether something changed.
 */
export function setGroupMembershipEnded(groupId: string, ended: boolean): boolean {
  const meta = loadGroupMeta(groupId);
  if (!meta) return false;
  if (!!meta.membershipEndedAt === ended) return false;
  saveGroupMeta({ ...meta, membershipEndedAt: ended ? new Date().toISOString() : undefined });
  return true;
}

export function deleteGroupMeta(groupId: string): void {
  const all = readAllMeta();
  if (!(groupId in all)) return;
  delete all[groupId];
  writeAllMeta(all);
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
  const all = readAllMeta();
  if (!(groupId in all)) return;
  delete all[groupId];
  writeAllMeta(all);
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
  const meta = readAllMeta()[groupId];
  if (!meta) return null;
  return { ...meta, updatedAt: meta.updatedAt ?? new Date().toISOString(), members: loadGroupMembers(groupId) };
}

/**
 * Den LWW-Anker der Gruppe auf jetzt setzen (ohne Broadcast — den löst der
 * Aufrufer aus). Bewusst nicht über {@link saveGroupMeta}: das riefe sich selbst.
 */
/**
 * 2950e: the next LWW stamp of a group — now, but always past the one it
 * replaces. Creating and moving write the meta and then the members within
 * the same millisecond; with equal stamps a sibling device took the first
 * state (meta, NO members) and refused the second as „not newer" (`>=` in
 * `applyIncomingGroup`), and the group stood there empty.
 */
function nextGroupStamp(prev: string | undefined): string {
  const before = Date.parse(prev ?? "");
  const now = Date.now();
  return new Date(Number.isFinite(before) && before >= now ? before + 1 : now).toISOString();
}

function touchGroupMeta(groupId: string): void {
  if (applying) return;
  const all = readAllMeta();
  const meta = all[groupId];
  if (!meta) return;
  all[groupId] = { ...meta, updatedAt: nextGroupStamp(meta.updatedAt) };
  writeAllMeta(all);
}

/** Den vollen Stand einer Gruppe an meine anderen Geräte geben. */
function broadcastGroup(groupId: string): void {
  if (applying) return;
  const group = collectGroup(groupId);
  if (!group) return; // Mitglieder ohne Meta sind ein halber Stand — nichts zu sagen
  syncUpsert(POT_GROUP, group);
}

function isValidGroupShape(g: Partial<SyncedGroup>): boolean {
  if (!g || typeof g.id !== "string" || !g.id) return false;
  if (typeof g.name !== "string") return false;
  if (typeof g.updatedAt !== "string") return false;
  if (!Array.isArray(g.members)) return false;
  return g.members.every((m) => m && typeof m.deviceId === "string" && !!m.deviceId);
}

/**
 * Fremden (= eigenen, von einem anderen Gerät kommenden) Stand übernehmen.
 * Schreibt DIREKT in den Speicher, nicht über `saveGroupMeta`/`saveGroupMembers`:
 * die stempeln `updatedAt` neu und würden den Stand zurückschicken — eine
 * Endlosschleife, und der LWW-Vergleich hätte keinen festen Anker mehr.
 *
 * Der ZWEITE Schreib-Weg in den Meta-Topf, und darum geht auch er über
 * {@link keepFounderBinding}. Dass Name, Bild und Mitglieder hier vom anderen
 * Gerät gewinnen sollen, ist gewollt — die geprüfte Unterschrift LÖSCHEN zu
 * dürfen folgt daraus nicht. Ein eigenes Zweitgerät mit einer App-Fassung von
 * vor 1380 verlor sie beim Umbenennen und schickte den Verlust mit frischem
 * `updatedAt` herüber; danach heilte hier jeder alte echte Nachweis wieder
 * (Befund des Testers zu 1380). Exportiert, weil dieser Weg zur Bindung gehört
 * und beim Lesen nicht unter `registerSyncPot` verschwinden soll.
 *
 * DER STEMPEL KOMMT NICHT AUS DEM PAKET. `founderProofAt` reist hier als blosse
 * Zahl mit; sie wird beim Schreiben weggelassen und danach aus dem
 * mitgeschickten NACHWEIS neu hergeleitet ({@link adoptSyncedFounderStamp}) —
 * eine Behauptung zählt nicht (**S13**, **S17**), und ein zu hoher Stempel
 * fröre die Heilung dauerhaft ein (Befund 1380ad). Der lokale Stempel bleibt
 * dabei erhalten, er kann nur wachsen.
 *
 * Die MITGLIEDER dagegen gewinnen weiterhin vom anderen Gerät, auch wenn dessen
 * Bindung älter ist. Ein Riegel dagegen war da und ist zurückgebaut: er hat
 * rechtmäßige Mitglieder-Änderungen still verworfen, die von einem eigenen
 * Gerät ohne Bindung kamen (Befund 1380ac) — und zwar auch Entfernungen, also
 * in der Richtung, die wehtut. Solange der Mitglieder-Spiegel keinen eigenen
 * Stand hat, ist „ältere Bindung" nicht dasselbe wie „älterer Stand"; die
 * Wurzel liegt auf Deckblatt 1444.
 */
export function applyIncomingGroup(raw: unknown): boolean {
  const g = raw as SyncedGroup;
  if (!isValidGroupShape(g)) return false;
  const metaMap = readAllMeta();
  const local = metaMap[g.id];
  // 1414: Ein Zweitgerät, das den Umzug noch nicht gemacht hat, bietet die ALTE
  // Kennung weiter an. Sie ist hier verbraucht — sonst käme die ungebundene
  // Gruppe über den Abgleich zurück, und zwar dauerhaft im Wechsel (dieses Gerät
  // räumt, jenes schickt nach). Das Zweitgerät zieht selber um, sobald es die
  // neue Gruppe mit ihrem `movedFrom` sieht.
  if (!local && isMovedAwayGroupId(g.id)) return false;
  // 1730t: DER VIERTE WEG, auf dem eine Gruppe hier entsteht — ein eigenes
  // Gerät bringt sie mit. Er stellt dieselbe Frage wie Einladung, erste
  // Nachricht und Anlegen (`mayJoinGroup`, 11.45). Das Argument „es kommt ja
  // nur von meinem eigenen Gerät, und das hat selbst gefragt" trägt nicht
  // allein: Stufe und Verwalter-Bestätigung sind je Gerät gespiegelt und kommen
  // zu verschiedenen Zeiten an — ein Geschwister, das eine Anmeldung zurückliegt,
  // legt eine Gruppe an, die dieses Gerät ablehnen würde. Im Zweifel steht der
  // sichere Zustand (**P16**).
  //
  // Abgelehnt heißt hier „noch nicht", nicht „nie": das Ja des Verwalters reist
  // selbst über den Abgleich (`group_admission`), und eine Stufe wird gelernt.
  // Darum zurückgestellt statt verworfen — der nächste Abgleich bringt die
  // Gruppe wieder. Eine BEKANNTE Gruppe (`local`) läuft unberührt weiter:
  // gestuft ist das Entstehen, nicht das Weiterleben.
  if (!local && !mayJoinGroup(g.id)) {
    deferIncomingEntry();
    return false;
  }
  if (local && Date.parse(local.updatedAt ?? "") >= (Date.parse(g.updatedAt) || 0)) return false;
  const { members, ...meta } = g;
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
    // Der behauptete Stempel fällt hier weg; `keepFounderBinding` behält damit
    // den lokalen, und der geprüfte kommt gleich darunter nach.
    metaMap[g.id] = keepFounderBinding(local, { ...meta, founderProofAt: undefined });
    writeAllMeta(metaMap);
    const allMembers = readAllMembers();
    allMembers[g.id] = members;
    writeAllMembers(allMembers);
    // Ohne Chat-Eintrag stünde die Gruppe in keiner Liste. Name/Bild ziehen mit,
    // damit ein Umbenennen auf dem einen Gerät auf dem anderen ankommt; der
    // Verlaufs-Zustand (Vorschau, Ungelesen, Sortierung) bleibt lokal — den
    // spiegelt der Chat-Spiegel, nicht dieser Topf.
    const chat = loadPersistedChats().find((c) => c.id === g.id);
    savePersistedChat({
      id: g.id,
      name: meta.name,
      avatarUrl: meta.avatar ?? chat?.avatarUrl ?? "",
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
    .then(() => adoptSyncedFounderStamp(g.id, meta.founderProof, members))
    .catch(() => { /* eine gescheiterte Prüfung hebt nichts — mehr soll sie nicht */ });
  // 1414: Die Gruppe kommt aus einem UMZUG (`movedFrom`). Dieses Gerät hat
  // seinen eigenen Bestand — Verlauf, Momente, Pinnwand, Kosten — noch unter der
  // alten Kennung liegen; der Haken zieht ihn nach und räumt die alte Karte.
  // Rein lokal: der Haken bewegt ausschließlich, was hier schon liegt.
  if (meta.movedFrom) {
    try { moveFollowHook?.(meta.movedFrom, g.id); } catch { /* best-effort, wie die Räumung */ }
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
  const metaMap = readAllMeta();
  const allMembers = readAllMembers();
  const had = groupId in metaMap || groupId in allMembers;
  if (!had) return false;
  applying = true;
  try {
    delete metaMap[groupId];
    writeAllMeta(metaMap);
    delete allMembers[groupId];
    writeAllMembers(allMembers);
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
      for (const id of Object.keys(readAllMeta())) void refreshOwnFounderProof(id).catch(() => {});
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
    readState: () => {
      const out: SyncedGroup[] = [];
      for (const id of Object.keys(readAllMeta())) {
        const g = collectGroup(id);
        if (g) out.push(g);
      }
      return out;
    },
  });
}

// ── Gründer-Bindung (1380) ──────────────────────────────────────────────────
//
// Die Regel und ihre Begründung stehen in `group-founder-binding.ts`. Hier liegt
// nur, was den Nachweis mit dem SPEICHER verbindet: ausstellen für die eigene
// Gruppe, ablegen für die Weitergabe, und die zwei Schreib-Wege in den Spiegel.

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
  const meta = loadGroupMeta(groupId);
  const chain = meta?.founderProof?.owner_handover ?? meta?.ownerHandover ?? [];
  return new Set(chain.map((l) => l.from_member_id));
}

/**
 * Den geprüften Nachweis ablegen — zum Weiterreichen und als Rückspul-Sperre.
 *
 * Der Rückspul-Stempel wandert **nur mit einer BEGLAUBIGTEN Liste**. Das war
 * einmal versuchsweise gelockert (jede geprüfte Aussage sollte ihn heben, damit
 * die Heilung bei `>=` greifen darf) und ist zurückgebaut: die Lockerung trug
 * nur, solange jede Spiegel-Änderung der Gründerin auch eine Unterschrift
 * erzeugt, und genau das gilt nicht (Begründung bei `evaluateGroupFounderBinding`,
 * Wurzel auf Deckblatt 1444).
 */
function rememberFounderProof(groupId: string, verdict: GroupFounderVerdict): void {
  if (verdict.kind !== "accept") return;
  const meta = loadGroupMeta(groupId);
  if (!meta) return;
  const nextAt = verdict.attested
    ? Math.max(proofStamp(meta.founderProofAt), verdict.proof.issued_at)
    : meta.founderProofAt;
  // Abgelegt wird auch ein Nachweis, dessen Liste hier nicht mehr passt: er ist
  // echt und trägt bei der Weitergabe weiterhin den Eigentümer.
  // 2950e: but never an OLDER one over a newer — a member re-sending an old
  // (still genuine) proof swapped the forwarded proof back to a stale list.
  const proof = verdict.proof.issued_at >= keptProofAt(meta.founderProof) ? verdict.proof : meta.founderProof;
  // 2950n: a longer handover chain on the same proof is news too.
  if (meta.founderProof?.issued_at === proof?.issued_at && meta.founderProofAt === nextAt
    && (verdict.proof.owner_handover?.length ?? 0) <= (meta.founderProof?.owner_handover?.length ?? 0)) return;
  // The checked chain goes along even when the older proof is kept;
  // `keepFounderBinding` keeps whichever chain extends the other.
  const chain = longerChain(proof?.owner_handover, verdict.proof.owner_handover);
  saveGroupMeta({ ...meta, founderProof: proof && chain?.length ? { ...proof, owner_handover: chain } : proof, founderProofAt: nextAt });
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
 * einen Stempel hat, ist nicht betroffen — `keepFounderBinding` behält den
 * lokalen. Das ist der Preis dieser Prüfung und der kleinere: vorher wurde die
 * blosse Zahl geglaubt, und eine zu hohe fror die Heilung DAUERHAFT ein.
 *
 * Läuft nach dem Schreiben und
 * ausserhalb des `applying`-Fensters, weil das Prüfen asynchron ist — deshalb
 * ist sie exportiert: `applyIncomingGroup` muss synchron bleiben (der
 * Sync-Verteiler erwartet ein `boolean`), und ohne eigenen Einstieg liesse sich
 * der geprüfte Teil nur über eine Wartezeit prüfen. Dass der Aufruf drinsteht,
 * hält ein Quelltext-Anker im Prüflauf fest.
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
  for (const m of mirror) addGroupMember(args.groupId, m);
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
  // 2950n: handed over HERE (a chain is stored) — the founder's list no longer
  // rewrites the mirror, even if the packet itself came without the chain.
  if (!loadGroupMeta(args.groupId)?.founderProof?.owner_handover?.length) {
    saveGroupMembers(args.groupId, buildMirror(args.members, args.verdict, args.me));
  }
  rememberFounderProof(args.groupId, args.verdict);
}

/** Die Draht-Liste in Spiegel-Form — Rollen nach `mirrorRoleFor`, ich immer dabei. */
function buildMirror(
  members: ReadonlyArray<WireMember>,
  verdict: GroupFounderVerdict,
  me: { deviceId: string; displayName: ShareableName },
  isSenderEntry?: (deviceId: string) => boolean,
): GroupMember[] {
  const mirror: GroupMember[] = members
    .filter((m) => m && typeof m.deviceId === "string" && !!m.deviceId)
    .map((m) => ({
      deviceId: m.deviceId,
      displayName: m.displayName ?? NO_NAME,
      avatar: m.avatar,
      // 2950e: old kind — exactly the sender may be owner (see upsertGroupMirror).
      role: verdict.kind !== "accept" && isSenderEntry && !isSenderEntry(m.deviceId) ? "member" : mirrorRoleFor(verdict, m),
    }));
  if (!mirror.some((m) => m.deviceId === me.deviceId)) {
    // 2943 (Aras 2943t #2): the mirror travels on to my other devices and into
    // lists I forward — my name only if every member may see it.
    const mayName = memberListMayCarryMyName(mirror.map((m) => m.deviceId));
    mirror.push({ deviceId: me.deviceId, displayName: mayName ? me.displayName : NO_NAME, role: "member" });
  }
  return mirror;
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
  const dedup = new Map<string, GroupMember>();
  dedup.set(args.owner.deviceId, { ...args.owner, role: "owner" });
  for (const m of args.members) {
    if (m.deviceId === args.owner.deviceId) continue;
    if (!dedup.has(m.deviceId)) dedup.set(m.deviceId, { role: "member", ...m });
  }
  const members = Array.from(dedup.values());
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
