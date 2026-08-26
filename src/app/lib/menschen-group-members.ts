/**
 * Lokale Mitglieder-Schicht für Chat-Gruppen (Aufgabe 1188).
 *
 * Eine Gruppe ist eine lokale Aggregations-Einheit: `groupId` (UUID),
 * Name, Avatar, Mitglieder-Liste. Persistiert ausschließlich pro Gerät —
 * Server-Sync für Gruppen folgt später. Beim Hinzufügen/Entfernen eines
 * Mitglieds passiert nichts auf der Gegenseite (keine Gruppen-Bekanntmachung
 * via P2P); ein Empfänger sieht eine Gruppe erst, sobald er die erste
 * Nachricht darin bekommt — der Sender hängt im `_t: 'group_msg'`-Paket
 * die Gruppen-Metadaten mit, und der Empfänger legt seinen lokalen Spiegel
 * der Gruppe an (siehe `applyGroupContext` in der P2P-Empfangs-Schicht).
 *
 * `aregoland_group_settings` (`menschen-groups.ts`) bleibt für die Pro-Gruppe-
 * Einstellungen aus 4.8 (hideCallButtons) zuständig; hier liegt nur die
 * Mitglieder- und Metadaten-Schicht.
 */
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { GROUP_ROOM_PREFIX, isGroupRoomId } from "@/app/lib/room-id";
import { registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";
import { loadPersistedChats, savePersistedChat, removePersistedChat } from "@/app/lib/chats";
import { hasFskFor } from "@/app/lib/fsk-catalog";

export type GroupMemberRole = "owner" | "admin" | "member";

export interface GroupMember {
  deviceId: string;
  displayName: string;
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
}

const MEMBERS_KEY = "aregoland_group_members";
const META_KEY = "aregoland_group_meta";
const CHANGED_EVENT = "aregoland-group-members-changed";

// ── Helpers ──────────────────────────────────────────────────────────────────

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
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
  return readAllMembers()[groupId] ?? [];
}

export function saveGroupMembers(groupId: string, members: GroupMember[]): void {
  const all = readAllMembers();
  all[groupId] = members;
  writeAllMembers(all);
  // Der LWW-Anker sitzt an der META, die Mitglieder reisen mit ihr — eine
  // Mitglieder-Änderung MUSS ihn darum mit anheben. Ohne das trüge der neue
  // Stand den alten Zeitpunkt und das Zweitgerät wiese ihn als „nicht neuer"
  // ab: der neue Mitgliedsstand käme nie an.
  touchGroupMeta(groupId);
  dispatchChanged(groupId);
  broadcastGroup(groupId);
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

export function setGroupMemberRole(groupId: string, deviceId: string, role: GroupMemberRole): void {
  const current = loadGroupMembers(groupId);
  const idx = current.findIndex((m) => m.deviceId === deviceId);
  if (idx < 0) return;
  const next = current.slice();
  next[idx] = { ...current[idx], role };
  saveGroupMembers(groupId, next);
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

export function isGroupOwner(groupId: string, deviceId: string): boolean {
  return loadGroupMembers(groupId).some((m) => m.deviceId === deviceId && m.role === "owner");
}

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

const GROUP_TRAFFIC_TYPES = new Set([
  "group_msg",
  "group_file_start",
  "group_file_chunk",
  "group_event",
]);

/**
 * 301-Gruppen-Ausnahme (4.12): Post-Decrypt-Filter. Erkennt anhand des inneren
 * `_t`-Typs, ob ein entschlüsseltes P2P-Paket ein Gruppen-Paket ist
 * (`group_msg`, `group_file_start`, `group_file_chunk`, `group_event`). Wird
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
}

export function loadGroupMeta(groupId: string): GroupMeta | null {
  return readAllMeta()[groupId] ?? null;
}

export function saveGroupMeta(meta: GroupMeta): void {
  const all = readAllMeta();
  all[meta.id] = { ...meta, updatedAt: new Date().toISOString() };
  writeAllMeta(all);
  dispatchChanged(meta.id);
  broadcastGroup(meta.id);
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

const POT_GROUP = "group";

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
function touchGroupMeta(groupId: string): void {
  if (applying) return;
  const all = readAllMeta();
  const meta = all[groupId];
  if (!meta) return;
  all[groupId] = { ...meta, updatedAt: new Date().toISOString() };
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
 */
function applyIncomingGroup(raw: unknown): boolean {
  const g = raw as SyncedGroup;
  if (!isValidGroupShape(g)) return false;
  const metaMap = readAllMeta();
  const local = metaMap[g.id];
  if (local && Date.parse(local.updatedAt ?? "") >= (Date.parse(g.updatedAt) || 0)) return false;
  const { members, ...meta } = g;
  applying = true;
  try {
    metaMap[g.id] = meta;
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
  return true;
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

// ── FSK: Stufe 12 für Gruppen ───────────────────────────────────────────────

/**
 * Nimmt dieses Konto überhaupt an Gruppen teil? (FSK-Katalog,
 * `contact:group-create` = Stufe 12; `Doku/Agenten/FSK-Stufen.md` → Menschen)
 *
 * EINE Frage für beide Seiten, damit sie nicht auseinanderlaufen können:
 *
 *  - **Anlegen** (Oberfläche, `KreisScreen`): unter 12 fehlt der Menü-Eintrag
 *    GANZ — kein abgeblendeter Knopf, kein Hinweis (Katalog-Regel 1).
 *  - **Beitreten** (Empfang, `use-p2p-handlers`): unter 12 legt dieses Gerät
 *    für eine bislang unbekannte Gruppe keinen Spiegel an — weder aus einer
 *    Einladung (`group_announce`) noch aus dem Bootstrap der ersten
 *    Gruppen-Nachricht.
 *
 * Warum der Empfang zählt: bei einer Gruppe vermittelt kein Server (**S2**), es
 * gibt also keine Stelle, die einem Fremden das Anlegen verweigern könnte.
 * Belastbar ist allein, was das eigene Gerät für sich selbst entscheidet — es
 * kennt seine EIGENE Stufe vom Anker (`/whoami`), und nur die. Eine im Paket
 * mitgeschickte Stufe zählt nie (Katalog-Regel 3). Dieselbe Bauform wie das
 * Empfangs-Gate beim Teilen (`share-consent.ts`, Card 4.81).
 *
 * Und das wird nicht schöngeredet (**S7**): ein verändertes Gerät der Gegenseite
 * nimmt an, was es will. Bei Ende-zu-Ende ist das die Grenze des Machbaren — es
 * ist die beste Stelle, die es hier gibt, aber kein Server-Riegel.
 *
 * Die Frage ist bewusst NICHT `isChildLocked()` (FSK 0/6 UND Kind-Flag): die 12
 * hängt an der Stufe, nicht am Flag. Ein frisches Konto ohne jeden Nachweis
 * trägt das Kind-Flag nie und käme sonst durch (1358).
 *
 * Gestuft ist das ENTSTEHEN einer Gruppe, nicht das Reden in einer, die schon
 * da ist: eine bekannte Gruppe bleibt unberührt.
 */
export function mayTakePartInGroups(): boolean {
  return hasFskFor("contact:group-create");
}

// ── Erstellen / Verlassen / Löschen ─────────────────────────────────────────

/**
 * Legt eine neue Gruppe an. `myMember` ist der Owner; `initialMembers`
 * (ohne `myMember`) werden als reguläre Mitglieder eingetragen.
 */
export function createGroup(args: {
  name: string;
  owner: GroupMember;
  members: GroupMember[];
  avatar?: string;
}): GroupMeta {
  const id = generateGroupId();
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
  saveGroupMembers(id, Array.from(dedup.values()));
  return meta;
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
