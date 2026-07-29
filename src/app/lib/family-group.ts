/**
 * Familien-Gruppen (11.15) — das EXPLIZITE Publikum der Kind-Familien-Momente.
 * Ersetzt die früher aus „Verwalter + Geschwister" ABGELEITETE Runde (609cc):
 * eine Familien-Gruppe ist eine Familien-Einheit mit einem ERSTELLER (Verwalter)
 * und Mitgliedern (Kinder + Verwalter). Das Momente-Publikum eines Kindes ist
 * genau die Mitgliedschaft seiner Gruppe(n) — ein Kind kann in mehreren Gruppen
 * sein (bei getrennten Verwaltern je eine), sein Moment geht an ALLE seine
 * Gruppen, und getrennte Gruppen sehen sich untereinander nichts.
 *
 * Der frühere Überschreib-Eck-Fall (zwei Verwalter A/B eines Kindes C, deren je
 * eigene Runde sich beim Kind per LWW überschrieb) ist strukturell weg: Gruppen
 * sind nach GRUPPEN-ID abgelegt (nicht nach Kind-ID), zwei Verwalter-Gruppen
 * kollidieren also nie; C's Publikum ist die VEREINIGUNG beider.
 *
 * Eiserne Regel: Gruppen-Mitgliedschaft ist reine lokale/P2P-Realität wie die
 * Verwalter-Kind-Verknüpfung — KEIN Server-Index, kein Server-Speicher, auch
 * nicht verschlüsselt. Der ERSTELLER ist die alleinige Autorität und verteilt
 * die Gruppe versiegelt über die 1:1-Leitungen an ihre Mitglieder (Pending-
 * Outbox je Leitung + Weck-Ruf); eigene Zweitgeräte über den Sync-Topf
 * `family_group`. LWW über `updatedAt`.
 */
import { registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";
import { isResurrection } from "@/app/lib/device-sync-tombstones";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { FAMILY_GROUP_ROOM_PREFIX } from "@/app/lib/room-id";

export type FamilyGroupRole = "guardian" | "child";

export interface FamilyGroupMember {
  deviceId: string;
  role: FamilyGroupRole;
}

export interface FamilyGroup {
  /** Stabile Gruppen-Kennung ("fg-<hex>"). Das Publikum hängt hieran, nicht am Kind. */
  id: string;
  /** Ersteller = alleinige Verwaltungs-Autorität (ein Verwalter). */
  creatorId: string;
  /** Optionaler Anzeige-Name (Verwaltung 11.16; UI-Fallback sonst). */
  name?: string;
  /** Mitglieder der Familien-Einheit (Kinder + Verwalter). */
  members: FamilyGroupMember[];
  /** LWW-Anker (ISO). */
  updatedAt: string;
}

const GROUPS_KEY = "aregoland_family_groups";
const PENDING_PREFIX = "aregoland_family_group_pending_";
const POT_GROUP = "family_group";
const MAX_MEMBERS = 64;

export const FAMILY_GROUP_EVENT = "aregoland-family-group-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(FAMILY_GROUP_EVENT)); } catch { /* noop */ }
}

function newGroupId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  // Präfix aus der zentralen Raum-Kennungs-Weiche (`room-id.ts`) — so erkennen
  // Chat-Ablage und Gruppen-Fanout die Familien-Gruppe als Gruppen-Raum.
  return `${FAMILY_GROUP_ROOM_PREFIX}${Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function loadFamilyGroups(): Record<string, FamilyGroup> {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

function writeFamilyGroups(map: Record<string, FamilyGroup>): void {
  try { localStorage.setItem(GROUPS_KEY, JSON.stringify(map)); } catch { /* Quota */ }
}

export function listFamilyGroups(): FamilyGroup[] {
  return Object.values(loadFamilyGroups());
}

export function getFamilyGroup(id: string): FamilyGroup | null {
  return loadFamilyGroups()[id] ?? null;
}

/** Alle Gruppen, in denen `deviceId` Mitglied ist. */
export function groupsForMember(deviceId: string): FamilyGroup[] {
  if (!deviceId) return [];
  return listFamilyGroups().filter((g) => g.members.some((m) => m.deviceId === deviceId));
}

/** Alle Gruppen, die `creatorId` erstellt hat (= seine Verwaltungs-Autorität). */
export function groupsCreatedBy(creatorId: string): FamilyGroup[] {
  if (!creatorId) return [];
  return listFamilyGroups().filter((g) => g.creatorId === creatorId);
}

/**
 * Alle Gruppen, die MEIN KONTO erstellt hat (Ersteller ist eines meiner Geräte).
 * Der Ersteller ist gerätespezifisch, die Autorität aber konto-weit — so bleibt
 * eine Gruppe „meine", auch wenn das Hauptgerät wechselt (Neu-Wahl) oder ein
 * anderes eigenes Gerät sie angelegt hat.
 */
export function familyGroupsOwnedBy(myDeviceIds: string[]): FamilyGroup[] {
  const set = new Set(myDeviceIds);
  return listFamilyGroups().filter((g) => set.has(g.creatorId));
}

/**
 * Das Familien-Momente-Publikum eines Mitglieds: die VEREINIGUNG aller
 * Mitglieder-Kennungen über alle Gruppen, in denen `memberId` steckt — OHNE
 * `memberId` selbst. Für ein Kind sind das seine Verwalter + Geschwister aus
 * ALLEN seinen Gruppen, ohne Kollision zwischen getrennten Gruppen.
 */
export function familyAudienceMemberIds(memberId: string): string[] {
  if (!memberId) return [];
  const ids = new Set<string>();
  for (const g of groupsForMember(memberId)) {
    for (const m of g.members) if (m.deviceId !== memberId) ids.add(m.deviceId);
  }
  return Array.from(ids);
}

/** Die VERWALTER (guardian-Rolle) über alle Gruppen eines Kindes. */
export function guardianIdsForChild(childId: string): string[] {
  if (!childId) return [];
  const ids = new Set<string>();
  for (const g of groupsForMember(childId)) {
    for (const m of g.members) if (m.role === "guardian" && m.deviceId !== childId) ids.add(m.deviceId);
  }
  return Array.from(ids);
}

function isValidGroupShape(g: Partial<FamilyGroup>): boolean {
  if (!g || typeof g.id !== "string" || !g.id) return false;
  if (typeof g.creatorId !== "string" || !g.creatorId) return false;
  if (typeof g.updatedAt !== "string") return false;
  if (g.name !== undefined && typeof g.name !== "string") return false;
  if (!Array.isArray(g.members) || g.members.length > MAX_MEMBERS) return false;
  return g.members.every(
    (m) => m && typeof m.deviceId === "string" && !!m.deviceId &&
      (m.role === "guardian" || m.role === "child"),
  );
}

// ── Schreiben (Ersteller-Autorität) ──────────────────────────────────────────

/**
 * Lokales Schreiben + Verteilung an die eigenen Geräte. Frische Ersteller-Aktion
 * — IMMER angenommen (der LWW-Vergleich greift nur auf der Empfangsseite,
 * {@link applyIncomingFamilyGroup}). Der Aufrufer stempelt `updatedAt`.
 */
function persistFamilyGroup(group: FamilyGroup): FamilyGroup {
  const map = loadFamilyGroups();
  const stamped: FamilyGroup = { ...group, updatedAt: group.updatedAt || new Date().toISOString() };
  map[stamped.id] = stamped;
  writeFamilyGroups(map);
  syncUpsert(POT_GROUP, stamped);
  notify();
  return stamped;
}

/** Neue Familien-Gruppe anlegen (Ersteller ist immer Verwalter-Mitglied). */
export function createFamilyGroup(input: {
  creatorId: string;
  members: FamilyGroupMember[];
  name?: string;
}): FamilyGroup {
  const dedup = new Map<string, FamilyGroupMember>();
  dedup.set(input.creatorId, { deviceId: input.creatorId, role: "guardian" });
  for (const m of input.members) {
    if (!m?.deviceId) continue;
    if (!dedup.has(m.deviceId)) dedup.set(m.deviceId, { deviceId: m.deviceId, role: m.role });
  }
  return persistFamilyGroup({
    id: newGroupId(),
    creatorId: input.creatorId,
    name: input.name,
    members: Array.from(dedup.values()),
    updatedAt: new Date().toISOString(),
  });
}

/** Mitglied in eine Gruppe aufnehmen (Ersteller-Aktion, 11.16). */
export function addFamilyGroupMember(groupId: string, member: FamilyGroupMember): FamilyGroup | null {
  const g = getFamilyGroup(groupId);
  if (!g || !member?.deviceId) return null;
  if (g.members.some((m) => m.deviceId === member.deviceId)) return g;
  return persistFamilyGroup({
    ...g,
    members: [...g.members, { deviceId: member.deviceId, role: member.role }],
    updatedAt: new Date().toISOString(),
  });
}

/** Mitglied aus einer Gruppe entfernen (Ersteller-Aktion, 11.16). */
export function removeFamilyGroupMember(groupId: string, deviceId: string): FamilyGroup | null {
  const g = getFamilyGroup(groupId);
  if (!g) return null;
  const members = g.members.filter((m) => m.deviceId !== deviceId);
  if (members.length === g.members.length) return g;
  return persistFamilyGroup({ ...g, members, updatedAt: new Date().toISOString() });
}

/** Gruppe umbenennen (Ersteller-Aktion, 11.16). */
export function renameFamilyGroup(groupId: string, name: string): FamilyGroup | null {
  const g = getFamilyGroup(groupId);
  if (!g) return null;
  return persistFamilyGroup({ ...g, name, updatedAt: new Date().toISOString() });
}

function removeFamilyGroupLocal(groupId: string): boolean {
  const map = loadFamilyGroups();
  if (!(groupId in map)) return false;
  delete map[groupId];
  writeFamilyGroups(map);
  notify();
  return true;
}

/** Gruppe entfernen — lokal + Lösch-Notiz an die eigenen Geräte. */
export function deleteFamilyGroup(groupId: string): boolean {
  if (!removeFamilyGroupLocal(groupId)) return false;
  syncRemove(POT_GROUP, groupId);
  return true;
}

/**
 * Alle Gruppen verwerfen, deren Ersteller zu EINEM der übergebenen Geräte gehört
 * (Kind verliert einen Verwalter). KONTO-WEIT: der Aufrufer gibt alle Geräte des
 * Ex-Verwalters mit — sonst überlebte eine auf einem anderen Gerät desselben
 * Verwalters angelegte Gruppe (Ersteller ist gerätespezifisch) und der Ex-Verwalter
 * könnte sich über TOFU (`knownFromCreator`) zurück-injizieren. Jede gelöschte
 * Gruppe bekommt eine Lösch-Notiz (`syncRemove` → `isResurrection` blockt die
 * Wiederbelebung auch beim direkten P2P-Empfang).
 */
export function removeFamilyGroupsFromCreator(creatorDeviceIds: string[]): boolean {
  const set = new Set(creatorDeviceIds.filter(Boolean));
  if (set.size === 0) return false;
  let changed = false;
  for (const g of listFamilyGroups()) {
    if (set.has(g.creatorId) && deleteFamilyGroup(g.id)) changed = true;
  }
  // Auch wartende Gruppen dieses Erstellers fallen (882): sie würden zwar nie
  // freigegeben (er ist kein Verwalter mehr, und die Lösch-Notiz sticht), sollen
  // aber nach der Loslösung nicht bis zur Verfalls-Frist herumliegen.
  dropHeldFamilyGroupsFromCreator(set);
  return changed;
}

/**
 * Startzustand/Abgleich auf der Verwalter-Seite. Drei Aufgaben: (1) gelöste Kinder
 * fallen aus meinen Gruppen; (2) hat mein Konto noch GAR KEINE Gruppe, wird EINE
 * Default-Gruppe „eine Familie" aus den aktuell verknüpften Kindern angelegt — das
 * spiegelt den Bestand, ohne den Überschreib-Eck-Fall; (3) 757l (Aras 757ao):
 * JEDES verknüpfte Kind erscheint automatisch — auch später verknüpfte werden in
 * die EINZIGE Familien-Gruppe nachgefaltet. NUR bei mehreren eigenen Gruppen
 * (getrennte Haushalte, deprecated → normale Gruppen) bleibt die Aufnahme-Abfrage
 * (11.16, {@link childrenAwaitingPlacement}), damit ein Kind nicht in den falschen
 * Haushalt fällt. Der Verwalter darf weiter zusätzlich Mitglieder einladen.
 *
 * `myDeviceIds` = alle Geräte meines Kontos (der Ersteller-Vergleich läuft konto-
 * weit). `isMain`: NUR das Hauptgerät legt an/pflegt — sonst legte jedes eigene
 * Gerät eine Doppel-Gruppe an (der Ersteller ist gerätespezifisch); Zweitgeräte
 * bekommen die Gruppe über den Sync-Topf. Idempotent — true, wenn sich etwas änderte.
 */
export function ensureFamilyGroupsBootstrap(
  myDeviceId: string,
  opts: { myDeviceIds: string[]; isMain: boolean },
): boolean {
  if (!myDeviceId || !opts.isMain) return false;
  const linked = loadLinkedChildren().map((c) => c.childId);
  if (linked.length === 0) return false;
  const linkedSet = new Set(linked);
  const owned = () => familyGroupsOwnedBy(opts.myDeviceIds);
  let changed = false;

  // 1) Prune: Kind-Mitglieder, die keine verknüpften Kinder mehr sind.
  for (const g of owned()) {
    const kept = g.members.filter((m) => m.role !== "child" || linkedSet.has(m.deviceId));
    if (kept.length !== g.members.length) {
      persistFamilyGroup({ ...g, members: kept, updatedAt: new Date().toISOString() });
      changed = true;
    }
  }

  // 2) Noch keine Konto-Gruppe → eine Default-Gruppe mit allen aktuellen Kindern.
  if (owned().length === 0) {
    createFamilyGroup({
      creatorId: myDeviceId,
      members: linked.map((id) => ({ deviceId: id, role: "child" as const })),
    });
    return true;
  }

  // 3) 757l (Aras 757ao): JEDES verknüpfte Kind erscheint automatisch in der
  //    Familien-Gruppe. Später verknüpfte Kinder werden in die EINZIGE
  //    Familien-Gruppe nachgefaltet (das frühere „kein Nachfalten" entfällt).
  //    Bei MEHREREN eigenen Gruppen (getrennte Haushalte — bewusst deprecated,
  //    solche Fälle nutzen normale Gruppen) bleibt die manuelle Aufnahme-Abfrage
  //    (11.16), damit ein Kind nicht in den falschen Haushalt fällt. Der Verwalter
  //    darf weiter zusätzlich Mitglieder einladen (addFamilyGroupMember).
  const ownedGroups = owned();
  if (ownedGroups.length === 1) {
    const g = ownedGroups[0];
    const present = new Set(g.members.map((m) => m.deviceId));
    const toAdd = linked.filter((id) => !present.has(id));
    if (toAdd.length > 0) {
      persistFamilyGroup({
        ...g,
        members: [...g.members, ...toAdd.map((id) => ({ deviceId: id, role: "child" as const }))],
        updatedAt: new Date().toISOString(),
      });
      changed = true;
    }
  }
  return changed;
}

/**
 * Verknüpfte Kinder, die in KEINER meiner Familien-Gruppen liegen — sie warten auf
 * die Aufnahme-Abfrage „zu welcher Familie?" (11.16). Rein abgeleitet (kein eigener
 * Speicher): sobald ein Kind irgendwo eingeordnet ist, fällt es hier heraus — auf
 * jedem meiner Geräte gleich.
 */
export function childrenAwaitingPlacement(linkedChildIds: string[], myDeviceIds: string[]): string[] {
  const placed = new Set<string>();
  for (const g of familyGroupsOwnedBy(myDeviceIds)) {
    for (const m of g.members) if (m.role === "child") placed.add(m.deviceId);
  }
  return linkedChildIds.filter((id) => !placed.has(id));
}

// ── Empfang (Ersteller-P2P oder eigene Geräte) — LWW ──────────────────────────

export function applyIncomingFamilyGroup(raw: unknown): boolean {
  const g = raw as Partial<FamilyGroup>;
  if (!isValidGroupShape(g)) return false;
  const tsMs = Date.parse(g.updatedAt as string) || 0;
  // Lösch-Notiz-Schutz: eine bereits gelöschte Gruppe (z.B. nach Verwalter-
  // Loslösung) darf über den DIREKTEN P2P-Empfang NICHT wiederbelebt werden —
  // dieser Pfad umgeht die Sync-Engine, die diese Prüfung sonst selbst macht.
  // Sonst könnte ein Zweitgerät mit altem Stand die entfernte Familie zurückholen.
  if (isResurrection(POT_GROUP, g.id as string, tsMs)) return false;
  const map = loadFamilyGroups();
  const local = map[g.id as string];
  if (local && Date.parse(local.updatedAt) >= tsMs) return false;
  map[g.id as string] = g as FamilyGroup;
  writeFamilyGroups(map);
  syncUpsert(POT_GROUP, g as FamilyGroup);
  notify();
  return true;
}

// ── Pending-Outbox (Empfänger offline) ───────────────────────────────────────

export function loadFamilyGroupPending(roomId: string): FamilyGroup[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

/** Einreihen — je Gruppe nur der NEUESTE Stand (ersetzt Wartendes). */
export function addFamilyGroupPending(roomId: string, group: FamilyGroup): void {
  const queue = loadFamilyGroupPending(roomId).filter((p) => p.id !== group.id);
  queue.push(group);
  try { localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue.slice(-16))); } catch { /* Quota */ }
}

export function removeFamilyGroupPending(roomId: string, group: FamilyGroup): void {
  const queue = loadFamilyGroupPending(roomId)
    .filter((p) => !(p.id === group.id && p.updatedAt === group.updatedAt));
  try {
    if (queue.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
    else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue));
  } catch { /* Quota */ }
}

// ── Wartetopf (Empfänger: Nachweis fehlt NOCH) ───────────────────────────────
//
// 882: Der Nachweis „der Ersteller ist Mit-Verwalter eines meiner Kinder" hängt
// an der vom KIND gesendeten Verwalter-Liste (`family_round`). Die reist auf
// einer eigenen Leitung und kann NACH der Familien-Gruppe eintreffen — dann
// verwarf der Empfang die Gruppe endgültig (der Ersteller sendet nur beim
// eigenen App-Start erneut, der Empfänger fragt nie nach). Statt zu verwerfen,
// legt der Empfang eine solche Gruppe hier ab und bewertet sie erneut, sobald
// eine Runde eintrifft ({@link releaseHeldFamilyGroups}). Die Autorität bleibt
// unverändert streng — der Topf verlängert nur den Moment der Prüfung.
//
// Missbrauch begrenzt: hinein kommt nur, was Transport-Bindung + Ersteller-
// Bindung + eigene Mitgliedschaft bereits bestanden hat und dessen Nachweis
// überhaupt noch entstehen KANN (Entscheidung in `family-group-gate.ts`); dazu
// Deckel {@link HOLD_MAX} (älteste fallen raus), je Gruppe nur der neueste Stand
// und eine Verfalls-Frist von {@link HOLD_TTL_MS}.

const HOLD_KEY = "aregoland_family_group_hold";
const HOLD_MAX = 8;
const HOLD_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 Tage

export interface HeldFamilyGroup {
  group: FamilyGroup;
  /** Der beim Empfang transport-verifizierte Absender (ein Ersteller-Gerät). */
  senderDeviceId: string;
  /** Empfangs-Zeitpunkt (ISO) — Anker der Verfalls-Frist. */
  receivedAt: string;
}

function isValidHeldShape(h: Partial<HeldFamilyGroup>): boolean {
  if (!h || typeof h.senderDeviceId !== "string" || !h.senderDeviceId) return false;
  if (typeof h.receivedAt !== "string") return false;
  return isValidGroupShape(h.group as Partial<FamilyGroup>);
}

export function loadHeldFamilyGroups(): HeldFamilyGroup[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HOLD_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isValidHeldShape) : [];
  } catch { return []; }
}

function writeHeldFamilyGroups(list: HeldFamilyGroup[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(HOLD_KEY);
    else localStorage.setItem(HOLD_KEY, JSON.stringify(list.slice(-HOLD_MAX)));
  } catch { /* Quota */ }
}

/** In den Wartetopf legen — je Gruppe nur der NEUESTE Stand. */
export function holdFamilyGroup(group: FamilyGroup, senderDeviceId: string): void {
  if (!senderDeviceId || !isValidGroupShape(group)) return;
  const queue = loadHeldFamilyGroups();
  const waiting = queue.find((h) => h.group.id === group.id);
  // Ein älterer Stand legt sich nie über einen neueren wartenden.
  if (waiting && (Date.parse(waiting.group.updatedAt) || 0) > (Date.parse(group.updatedAt) || 0)) return;
  const rest = queue.filter((h) => h.group.id !== group.id);
  rest.push({ group, senderDeviceId, receivedAt: new Date().toISOString() });
  writeHeldFamilyGroups(rest);
}

/**
 * Einen wartenden Stand verwerfen, wenn `updatedAt` ihn überholt. Der Empfang
 * ruft das bei JEDEM authentischen Stand des Erstellers — auch bei dem, der mich
 * aus der Gruppe nimmt, und auch wenn er selbst (mangels Nachweis) nichts
 * bewirkt. Sonst könnte ein wartender Alt-Stand später eine zurückgenommene
 * Mitgliedschaft wiederbeleben: die Entfernung muss sitzen. Ein wartender
 * NEUERER Stand bleibt liegen (er trägt die frischere Aussage).
 */
export function dropHeldFamilyGroupUpTo(groupId: string, updatedAt: string): void {
  const queue = loadHeldFamilyGroups();
  const ts = Date.parse(updatedAt) || 0;
  const kept = queue.filter((h) => !(h.group.id === groupId && (Date.parse(h.group.updatedAt) || 0) <= ts));
  if (kept.length !== queue.length) writeHeldFamilyGroups(kept);
}

/** Alle wartenden Gruppen dieser Ersteller-Geräte verwerfen (Verwalter-Loslösung). */
function dropHeldFamilyGroupsFromCreator(creatorDeviceIds: Set<string>): void {
  const queue = loadHeldFamilyGroups();
  const kept = queue.filter((h) => !creatorDeviceIds.has(h.group.creatorId));
  if (kept.length !== queue.length) writeHeldFamilyGroups(kept);
}

/**
 * Den Wartetopf neu bewerten — aufgerufen, sobald neues Nachweis-Material
 * ankommt (eine `family_round`) und einmal beim App-Start. `decide` ist die
 * GLEICHE Prüfung wie beim Empfang (`decideIncomingFamilyGroup`), nur mit dem
 * aktuellen lokalen Stand: `apply` übernehmen (LWW/Lösch-Notiz prüft
 * {@link applyIncomingFamilyGroup} selbst) und aus dem Topf nehmen, `keep`
 * weiter warten lassen, `drop` verwerfen. Verfallene Einträge fallen ohne
 * Nachfrage heraus. Rückgabe: wie viele Gruppen wirklich übernommen wurden.
 */
export function releaseHeldFamilyGroups(
  decide: (held: HeldFamilyGroup) => "apply" | "keep" | "drop",
): number {
  const queue = loadHeldFamilyGroups();
  if (queue.length === 0) return 0;
  const now = Date.now();
  const kept: HeldFamilyGroup[] = [];
  let applied = 0;
  for (const held of queue) {
    if (now - (Date.parse(held.receivedAt) || 0) > HOLD_TTL_MS) continue; // verfallen
    const verdict = decide(held);
    // Auch ein von LWW/Lösch-Notiz abgewiesenes `apply` verlässt den Topf: der
    // wartende Stand ist dann überholt, nicht „noch nicht beweisbar".
    if (verdict === "apply") { if (applyIncomingFamilyGroup(held.group)) applied++; continue; }
    if (verdict === "keep") kept.push(held);
  }
  if (kept.length !== queue.length) writeHeldFamilyGroups(kept);
  return applied;
}

// ── Zustimmung beim Teilen (864): Familien-Aufnahme ──────────────────────────

/** Nutzlast einer geparkten Familien-Aufnahme (was das „Annehmen" braucht). */
export interface FamilyGroupSharePayload {
  group: FamilyGroup;
  senderDeviceId: string;
}

/**
 * Wie das Zustimmungs-Gate (`share-consent.ts`) eine Familien-Aufnahme kennt und
 * übernimmt — hier definiert, damit Empfangs-Handler und Test dasselbe Verhalten
 * benutzen (kein zweiter Eigenbau).
 *
 * `isKnown`: die Gruppe liegt schon lokal — dann ist es ein Update auf etwas
 * bereits Angenommenes (oder der Nachweis kam inzwischen doch, dann räumt
 * `reconcilePendingShares` die offene Frage von selbst weg).
 * `apply`: übernehmen wie ohne Gate (LWW/Lösch-Notiz prüft die Funktion selbst).
 */
export const familyGroupShareHandler = {
  isKnown: (p: unknown) => !!getFamilyGroup((p as FamilyGroupSharePayload)?.group?.id ?? ""),
  apply: (p: unknown) => { applyIncomingFamilyGroup((p as FamilyGroupSharePayload)?.group); },
};

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

let wired = false;

export function initFamilyGroupSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<FamilyGroup>({
    pot: POT_GROUP,
    idOf: (g) => g.id,
    updatedAtOf: (g) => g.updatedAt ?? "",
    applyUpsert: (g) => {
      // Direkt-Übernahme ohne Re-Broadcast-Schleife: der Topf ruft uns nur
      // zwischen den eigenen Geräten — gleiche LWW-Regel wie der P2P-Empfang.
      if (!isValidGroupShape(g as Partial<FamilyGroup>)) return false;
      const map = loadFamilyGroups();
      const local = map[(g as FamilyGroup).id];
      if (local && Date.parse(local.updatedAt) >= (Date.parse((g as FamilyGroup).updatedAt) || 0)) return false;
      map[(g as FamilyGroup).id] = g as FamilyGroup;
      writeFamilyGroups(map);
      notify();
      return true;
    },
    applyRemove: (id) => removeFamilyGroupLocal(id),
    readState: () => listFamilyGroups(),
  });
}
