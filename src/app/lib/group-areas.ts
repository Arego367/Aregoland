/**
 * Bereichs-Sichtbarkeit je Gruppe (757 Fundament — Aras 609dp/757g). Jede
 * Gruppe bietet mehrere BEREICHE an (Termine, Aufgaben, Listen, Momente + die
 * neuen Pinnwand/Kosten/Abstimmung/Wer-bringt-was). Standard: ALLE Bereiche
 * AUS. Ein Bereich ist sichtbar, wenn er EINGESCHALTET ist ODER AKTIVITÄT hat,
 * außer der Nutzer hat ihn für sich PERSÖNLICH ausgeblendet.
 *
 * Zwei Ebenen (Entscheidung 757i):
 *  - EINSCHALTEN ist eine GETEILTE Gruppen-Eigenschaft (bei der Erstellung +
 *    in den Gruppen-Einstellungen gesetzt): welche Bereiche die Gruppe
 *    anbietet. Reist P2P an die Mitglieder (LWW über `updatedAt`), eigene
 *    Geräte über den Sync-Topf `group_areas`. KEIN Server (eiserne Regel).
 *  - AUSBLENDEN ist PERSÖNLICH-lokal je Nutzer/Gerät: jeder blendet für sich
 *    leere/ungewollte Bereiche aus. Reist nie, liegt nur lokal.
 *  - Die REIHENFOLGE ist ebenfalls PERSÖNLICH-lokal (wie das Ausblenden):
 *    jeder ordnet sich die Bereiche selbst. Sie reist nicht — sonst würde ein
 *    Mitglied allen anderen die Karte umsortieren, und das ist keine
 *    Eigenschaft der Gruppe, sondern meine Sicht auf sie.
 *
 * Auto-Einblendung: ein Bereich mit Inhalt taucht auf, auch wenn nicht
 * eingeschaltet — so bleibt eine Gruppe aufgeräumt und konvergiert trotzdem
 * (postet ein Mitglied etwas in einen Bereich, sehen ihn alle).
 */
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { announceCirclePending, stampReceipt, type WithReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { circleAct, circleRead } from "@/app/lib/core/circle-core";

/** Ein Bereich einer Gruppen-Karte. Feste Reihenfolge in `GROUP_AREA_KEYS`. */
export type GroupAreaKey =
  | "events"
  | "tasks"
  | "lists"
  | "moments"
  | "pinboard"
  | "costs"
  | "budget"
  | "polls"
  | "bring"
  | "food"
  | "timetable";

/** Alle Bereiche in der Reihenfolge, in der sie in der Karte erscheinen. */
export const GROUP_AREA_KEYS: GroupAreaKey[] = [
  "events",
  "tasks",
  "lists",
  "moments",
  "pinboard",
  "costs",
  "budget",
  "polls",
  "bring",
  // 0.1.107: „Essen" — offered meals, modelled on „Wer bringt was".
  "food",
  "timetable",
];

// Record<groupId, GroupAreaConfig> (geteilt, LWW)
export const CONFIG_KEY = localKey("aregoland_group_area_config", { travels: "pot", pot: "group_areas" });
// Record<groupId, GroupAreaKey[]>  (lokal je Nutzer)
export const HIDDEN_KEY = localKey("aregoland_group_area_hidden", {
  stays: "unserved",
  why: "Das persönliche Ausblenden von Bereichen soll nicht an Mitglieder, fehlt aber auch auf den eigenen Geräten.",
});
// Record<groupId, GroupAreaKey[]>  (lokal je Nutzer)
export const ORDER_KEY = localKey("aregoland_group_area_order", {
  stays: "unserved",
  why: "Die eigene Reihenfolge der Bereiche soll nicht an Mitglieder, fehlt aber auch auf den eigenen Geräten.",
});
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const GROUP_AREAS_PENDING_PREFIX = "aregoland_group_areas_pending_";
const PENDING_PREFIX = GROUP_AREAS_PENDING_PREFIX;
export const groupAreasPendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Bereichs-Stände an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
const POT_CONFIG = definePot<GroupAreaConfig>("group_areas");

export const GROUP_AREAS_EVENT = "aregoland-group-areas-changed";

/** Geteilter Einschalt-Stand einer Gruppe (LWW über `updatedAt`). */
export interface GroupAreaConfig {
  groupId: string;
  /** Die eingeschalteten Bereiche (nur diese Menge reist). */
  enabled: GroupAreaKey[];
  /** LWW-Stempel (ISO). */
  updatedAt: string;
  /** Geräte-Id, die zuletzt gesetzt hat. */
  setBy: string;
}

// ── Kern ─────────────────────────────────────────────────────────────────────
//
// 4005 (N2, 3642x): the records, the rules and the owner gate live in the core
// (`core/src/cards/circle/switches.rs`, card 11's part `areaSwitches`, start
// module). This file keeps the change event, the device sync's pot and the
// send event to the members. The keys stay declared here: their reach is
// answered at the store door (`CONFIG_KEY` travels in the pot).

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GROUP_AREAS_EVENT)); } catch { /* noop */ }
}

/** true, WÄHREND eine fremde Lösch-Notiz übernommen wird — dann nie zurücksenden. */
let applyingConfig = false;

function parsedOrNull<T>(text: string | null): T | null {
  return text === null ? null : (JSON.parse(text) as T);
}

// ── Geteilter Einschalt-Stand ────────────────────────────────────────────────

export function loadGroupAreaConfig(groupId: string): GroupAreaConfig | null {
  return parsedOrNull<GroupAreaConfig>(circleRead<string | null>("areaSwitches", { q: "config", id: groupId }));
}

export function enabledGroupAreas(groupId: string): GroupAreaKey[] {
  return circleRead<GroupAreaKey[]>("areaSwitches", { q: "enabled", id: groupId });
}

export function isGroupAreaEnabled(groupId: string, area: GroupAreaKey): boolean {
  return enabledGroupAreas(groupId).includes(area);
}

/** Der neue eigene Stand liegt da: melden und an meine Geräte spiegeln (1409f: erst ablegen, dann spiegeln). */
function ownConfig(text: string | null): GroupAreaConfig | null {
  const config = parsedOrNull<GroupAreaConfig>(text);
  if (!config) return null;
  notify();
  syncUpsert(POT_CONFIG, config);
  return config;
}

/**
 * Einen Bereich ein-/ausschalten (geteilt). Gibt die neue Config für den
 * P2P-Fanout an die Mitglieder zurück (bzw. null, wenn sich nichts ändert
 * oder der Speicher sie nicht angenommen hat, 1409f). Die Reihenfolge bleibt
 * kanonisch (nach `GROUP_AREA_KEYS`).
 */
export function setGroupAreaEnabled(
  groupId: string,
  area: GroupAreaKey,
  on: boolean,
  setBy: string,
): GroupAreaConfig | null {
  return ownConfig(circleAct<string | null>("areaSwitches", { op: "set", id: groupId, area, on, setBy }));
}

/**
 * Den ganzen Einschalt-Satz auf einmal setzen (z.B. bei der Gruppen-
 * Erstellung). Gibt die neue Config für den Fanout zurück — `null`, wenn der
 * Speicher sie nicht angenommen hat (1409f): dann gibt es nichts zu faechern.
 */
export function setGroupAreasEnabled(
  groupId: string,
  areas: GroupAreaKey[],
  setBy: string,
): GroupAreaConfig | null {
  return ownConfig(circleAct<string | null>("areaSwitches", { op: "setAll", id: groupId, areas: [...areas], setBy }));
}

/**
 * Eingehende Config übernehmen (LWW über `updatedAt`).
 *
 * 2950c: der Stempel muss ein gültiges Datum sein und darf höchstens die
 * Uhren-Toleranz vor der eigenen Uhr liegen (`stamp.rs`) — bis dahin fror
 * ein `"z"` oder `"9999-…"` eines Mitglieds den Stand für alle ein. Verglichen
 * wird in Millisekunden. Kommt der Stand von einem MITGLIED, steht als `setBy`
 * der belegte Absender (`senderDeviceId`), nicht was das Paket behauptet.
 */
export function applyIncomingGroupAreaConfig(
  incoming: { groupId: string; enabled: string[]; updatedAt: string; setBy: string },
  senderDeviceId?: string,
): boolean {
  const taken = circleAct<boolean>("areaSwitches", {
    op: "apply",
    incoming: JSON.stringify(incoming) ?? null,
    sender: senderDeviceId ?? null,
  });
  if (taken) notify();
  return taken;
}

/**
 * Den geänderten Einschalt-Stand an die Gruppen-Mitglieder-Geräte fächern
 * (der Outbox-Hook `use-calendar-sync-outbox` fängt das Event, sendet je Gerät,
 * offline → Pending + Weck-Ruf). `recipientDeviceIds` = alle Mitglieder-Geräte
 * (das eigene Gerät wird beim Versand übersprungen). Kein Server.
 */
export function announceGroupAreaConfig(config: GroupAreaConfig | null, recipientDeviceIds: string[]): void {
  if (!config || typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("aregoland-send-group-areas", { detail: { config, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Persönliches Ausblenden (nur lokal) ──────────────────────────────────────

export function hiddenGroupAreas(groupId: string): GroupAreaKey[] {
  return circleRead<GroupAreaKey[]>("areaSwitches", { q: "hidden", id: groupId });
}

/** Einen Bereich für MICH ausblenden bzw. wieder einblenden (kein Fanout). */
export function setGroupAreaHidden(groupId: string, area: GroupAreaKey, hidden: boolean): void {
  if (circleAct<boolean>("areaSwitches", { op: "hide", id: groupId, area, hidden })) notify();
}

// ── Persönliche Reihenfolge (nur lokal) ──────────────────────────────────────

/**
 * MEINE Reihenfolge der Bereiche einer Gruppe — immer ALLE bekannten Bereiche,
 * auch die ausgeschalteten (im Verwalten-Blatt stehen sie ja alle). Ohne
 * eigenen Stand gilt die kanonische Reihenfolge `GROUP_AREA_KEYS`.
 *
 * Ein Bereich, den es beim Speichern noch nicht gab, hängt hinten an (in
 * kanonischer Reihenfolge) — ein später gebauter Bereich fällt so nie aus der
 * Liste, nur weil einmal sortiert wurde.
 */
export function groupAreaOrder(groupId: string): GroupAreaKey[] {
  return circleRead<GroupAreaKey[]>("areaSwitches", { q: "order", id: groupId });
}

/** true, solange die kanonische Reihenfolge gilt (nichts von Hand sortiert) — am WERT gemessen. */
export function isDefaultGroupAreaOrder(groupId: string): boolean {
  return circleRead<boolean>("areaSwitches", { q: "isDefault", id: groupId });
}

/**
 * Meine Reihenfolge setzen (kein Fanout — reist nicht). Entspricht sie der
 * kanonischen, fliegt der Eintrag wieder raus: kein toter Stand im Speicher.
 */
export function setGroupAreaOrder(groupId: string, order: GroupAreaKey[]): void {
  if (circleAct<boolean>("areaSwitches", { op: "setOrder", id: groupId, order: [...order] })) notify();
}

/** Zurück auf die kanonische Reihenfolge. */
export function resetGroupAreaOrder(groupId: string): void {
  if (circleAct<boolean>("areaSwitches", { op: "resetOrder", id: groupId })) notify();
}

/**
 * Bereichs-Stand einer Gruppe wegräumen — geteilter Einschalt-Stand, mein
 * persönliches Ausblenden UND meine Reihenfolge. Teil des Aufräumens beim eigenen Austritt (11.26).
 * Die Lösch-Notiz geht über den Daten-Verteiler an MEINE Geräte (dort steht
 * derselbe Stand) — nur wenn der Stand wirklich fort ist (1409f); an die
 * Mitglieder geht nichts — für sie bleibt die Gruppe.
 * Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
export function removeGroupAreaState(groupId: string): void {
  const done = circleAct<{ notify: boolean; syncRemove: boolean; throws?: string }>("areaSwitches", {
    op: "remove",
    id: groupId,
    applying: applyingConfig,
  });
  if (done.notify) notify();
  if (done.syncRemove) syncRemove(POT_CONFIG, groupId);
  // 4348d: the group's waiting states leave the pot's queue on every line.
  for (const roomId of listGroupAreasPendingRooms()) {
    const items = loadGroupAreasPending(roomId);
    const keep = items.filter((c) => c.groupId !== groupId);
    if (keep.length !== items.length) writeGroupAreasPending(roomId, keep);
  }
}

/**
 * Bereichs-Schalter, Ausblendungen und Reihenfolge einer Gruppe auf eine NEUE
 * Kennung umschreiben (Umzug, 1414). Gegenstück zu
 * {@link removeGroupAreaState}. Liefert die Zahl der umgeschriebenen Töpfe.
 *
 * Der geteilte Schalter-Stand (`CONFIG_KEY`) hängt am Daten-Verteiler und geht
 * darum auch an meine anderen Geräte: dort liegt derselbe Stand noch unter der
 * ALTEN Kennung, und ohne den Anstoß entschiede die Reihenfolge des Abgleichs,
 * welche gewinnt. Der Stempel wächst dafür ausdrücklich mit — er ist der
 * LWW-Anker, und ein gleich alter Stand setzt sich nirgends durch.
 *
 * Ausblendung und Reihenfolge sind rein persönlich und reisen nicht.
 */
export function moveGroupAreaState(from: string, to: string): number {
  const done = circleAct<{ n: number; moved?: string }>("areaSwitches", { op: "move", from, to });
  if (done.moved !== undefined && !applyingConfig) {
    syncRemove(POT_CONFIG, from);
    syncUpsert(POT_CONFIG, JSON.parse(done.moved) as GroupAreaConfig);
  }
  if (done.n > 0) notify();
  return done.n;
}

// ── Der Auflöser ─────────────────────────────────────────────────────────────

/**
 * Welche Bereiche eine Gruppen-Karte zeigt: eingeschaltet ODER mit Aktivität,
 * und NICHT persönlich ausgeblendet. `activity[area] === true` heißt „dort
 * liegt etwas". Reihenfolge folgt MEINER Sortierung (`groupAreaOrder`) und
 * damit ohne eigenen Stand weiter `GROUP_AREA_KEYS`.
 */
export function visibleGroupAreas(
  groupId: string,
  activity: Partial<Record<GroupAreaKey, boolean>>,
): GroupAreaKey[] {
  return circleRead<GroupAreaKey[]>("areaSwitches", { q: "visible", id: groupId, activity: JSON.stringify(activity) });
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

/**
 * 4348d: the states still to be sent to a member's device lie in the
 * travelling pot (`circle-pot.ts`, queue `areas`, row `group-area-switch`) —
 * every own device may deliver them, and a member that acknowledges clears
 * its entry with its receipt (`_ob` → `pkt_ack`).
 */
export function loadGroupAreasPending(roomId: string): WithReceipt<GroupAreaConfig>[] {
  return loadCircleQueue<WithReceipt<GroupAreaConfig>>(roomId, "areas");
}

/** The queue's one writer (also the receipt operations', `circle-receipt-queues.ts`). */
export function writeGroupAreasPending(roomId: string, items: WithReceipt<GroupAreaConfig>[]): boolean {
  const stored = writeCircleQueue(roomId, "areas", "group-area-switch", items);
  announceCirclePending();
  return stored;
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listGroupAreasPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**). Pro Gruppe nur die neueste Fassung. `ack` is the
 * receipt id the door minted for this member (`null`: it does not acknowledge).
 */
export function addGroupAreasPending(roomId: string, config: GroupAreaConfig, ack: AckId = null): boolean {
  const rest = loadGroupAreasPending(roomId).filter((c) => c.groupId !== config.groupId);
  return writeGroupAreasPending(roomId, [...rest, stampReceipt(config, "group-area-switch", ack)]);
}

export function removeGroupAreasPending(roomId: string, groupId: string, updatedAt: string): void {
  const items = loadGroupAreasPending(roomId);
  const keep = items.filter((c) => !(c.groupId === groupId && c.updatedAt === updatedAt));
  if (keep.length !== items.length) writeGroupAreasPending(roomId, keep);
}

export function listGroupAreasPendingRooms(): string[] {
  return circleQueueRooms("areas");
}

/** 4348d: the old device-local queue (`aregoland_group_areas_pending_<room>`) into the pot — once, at start. */
export function moveLegacyGroupAreasPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, groupAreasPendingKey, "areas", "group-area-switch");
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

let wired = false;

export function initGroupAreasSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<GroupAreaConfig>({
    pot: POT_CONFIG,
    idOf: (c) => c.groupId,
    updatedAtOf: (c) => c.updatedAt ?? "",
    applyUpsert: (c) => applyIncomingGroupAreaConfig(c),
    // Lösch-Notiz eines anderen eigenen Geräts: dort wurde die Gruppe entfernt
    // (11.26) — dann hat ihr Bereichs-Stand auch hier nichts mehr zu suchen.
    applyRemove: (id) => {
      applyingConfig = true;
      try {
        if (!circleRead<boolean>("areaSwitches", { q: "has", id })) return false;
        removeGroupAreaState(id);
        return true;
      } finally { applyingConfig = false; }
    },
    readState: () => circleRead<string[]>("areaSwitches", { q: "state" }).map((t) => JSON.parse(t) as GroupAreaConfig),
  });
}
