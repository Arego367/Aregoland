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
import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { listLocalKeys, readLocal, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";
import { isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";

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
const HIDDEN_KEY = localKey("aregoland_group_area_hidden", {
  stays: "unserved",
  why: "Das persönliche Ausblenden von Bereichen soll nicht an Mitglieder, fehlt aber auch auf den eigenen Geräten.",
});
// Record<groupId, GroupAreaKey[]>  (lokal je Nutzer)
const ORDER_KEY = localKey("aregoland_group_area_order", {
  stays: "unserved",
  why: "Die eigene Reihenfolge der Bereiche soll nicht an Mitglieder, fehlt aber auch auf den eigenen Geräten.",
});
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const GROUP_AREAS_PENDING_PREFIX = "aregoland_group_areas_pending_";
const PENDING_PREFIX = GROUP_AREAS_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Bereichs-Stände an Mitglieder.",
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

// ── Speicher ─────────────────────────────────────────────────────────────────

function readConfigs(): Record<string, GroupAreaConfig> {
  try {
    const raw = JSON.parse(readLocal(CONFIG_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** Ablegen — `false` heisst, der Schalter-Stand liegt NICHT so da (1409f). */
function writeConfigs(map: Record<string, GroupAreaConfig>): boolean {
  return writeLocal(CONFIG_KEY, JSON.stringify(map));
}

function readHidden(): Record<string, GroupAreaKey[]> {
  try {
    const raw = JSON.parse(readLocal(HIDDEN_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** Ablegen — `false` heisst, die Ausblendungen liegen NICHT so da (1409f). */
function writeHidden(map: Record<string, GroupAreaKey[]>): boolean {
  return writeLocal(HIDDEN_KEY, JSON.stringify(map));
}

function readOrder(): Record<string, GroupAreaKey[]> {
  try {
    const raw = JSON.parse(readLocal(ORDER_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

/** Ablegen — `false` heisst, die Reihenfolge liegt NICHT so da (1409f). */
function writeOrder(map: Record<string, GroupAreaKey[]>): boolean {
  return writeLocal(ORDER_KEY, JSON.stringify(map));
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GROUP_AREAS_EVENT)); } catch { /* noop */ }
}

/** true, WÄHREND eine fremde Lösch-Notiz übernommen wird — dann nie zurücksenden. */
let applyingConfig = false;

/** Nur bekannte Schlüssel behalten (Vorwärts-Kompatibilität + Tipp-Schutz). */
function sanitize(keys: unknown): GroupAreaKey[] {
  if (!Array.isArray(keys)) return [];
  const known = new Set<string>(GROUP_AREA_KEYS);
  const seen = new Set<string>();
  const out: GroupAreaKey[] = [];
  for (const k of keys) {
    if (typeof k === "string" && known.has(k) && !seen.has(k)) {
      seen.add(k);
      out.push(k as GroupAreaKey);
    }
  }
  return out;
}

// ── Geteilter Einschalt-Stand ────────────────────────────────────────────────

export function loadGroupAreaConfig(groupId: string): GroupAreaConfig | null {
  return readConfigs()[groupId] ?? null;
}

export function enabledGroupAreas(groupId: string): GroupAreaKey[] {
  return sanitize(readConfigs()[groupId]?.enabled);
}

export function isGroupAreaEnabled(groupId: string, area: GroupAreaKey): boolean {
  return enabledGroupAreas(groupId).includes(area);
}

/**
 * Einen Bereich ein-/ausschalten (geteilt). Gibt die neue Config für den
 * P2P-Fanout an die Mitglieder zurück (bzw. null, wenn sich nichts ändert).
 */
export function setGroupAreaEnabled(
  groupId: string,
  area: GroupAreaKey,
  on: boolean,
  setBy: string,
): GroupAreaConfig | null {
  const map = readConfigs();
  const current = sanitize(map[groupId]?.enabled);
  const has = current.includes(area);
  if (on === has) return null;
  const next = on
    ? [...current, area]
    : current.filter((k) => k !== area);
  // Reihenfolge kanonisch halten (nach GROUP_AREA_KEYS).
  const ordered = GROUP_AREA_KEYS.filter((k) => next.includes(k));
  const config: GroupAreaConfig = {
    groupId,
    enabled: ordered,
    updatedAt: new Date().toISOString(),
    setBy,
  };
  map[groupId] = config;
  // Erst ablegen, dann spiegeln (1409f).
  if (!writeConfigs(map)) return null;
  notify();
  syncUpsert(POT_CONFIG, config);
  return config;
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
  const ordered = GROUP_AREA_KEYS.filter((k) => areas.includes(k));
  const map = readConfigs();
  const config: GroupAreaConfig = {
    groupId,
    enabled: ordered,
    updatedAt: new Date().toISOString(),
    setBy,
  };
  map[groupId] = config;
  if (!writeConfigs(map)) return null;
  notify();
  syncUpsert(POT_CONFIG, config);
  return config;
}

/**
 * Eingehende Config übernehmen (LWW über `updatedAt`).
 *
 * 2950c: der Stempel muss ein gültiges ISO-Datum sein und darf höchstens die
 * Uhren-Toleranz vor der eigenen Uhr liegen (`area-stamp.ts`) — bis dahin fror
 * ein `"z"` oder `"9999-…"` eines Mitglieds den Stand für alle ein. Verglichen
 * wird in Millisekunden. Kommt der Stand von einem MITGLIED, steht als `setBy`
 * der belegte Absender (`senderDeviceId`), nicht was das Paket behauptet.
 */
export function applyIncomingGroupAreaConfig(
  incoming: { groupId: string; enabled: string[]; updatedAt: string; setBy: string },
  senderDeviceId?: string,
): boolean {
  if (!incoming || typeof incoming.groupId !== "string" || !isAcceptableAreaStamp(incoming.updatedAt)) {
    return false;
  }
  const map = readConfigs();
  const local = map[incoming.groupId];
  if (local && !isAreaStampNewer(incoming.updatedAt, local.updatedAt)) return false;
  map[incoming.groupId] = {
    groupId: incoming.groupId,
    enabled: sanitize(incoming.enabled),
    updatedAt: incoming.updatedAt,
    setBy: senderDeviceId ?? (typeof incoming.setBy === "string" ? incoming.setBy : ""),
  };
  if (!writeConfigs(map)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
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
  return sanitize(readHidden()[groupId]);
}

/** Einen Bereich für MICH ausblenden bzw. wieder einblenden (kein Fanout). */
export function setGroupAreaHidden(groupId: string, area: GroupAreaKey, hidden: boolean): void {
  const map = readHidden();
  const current = sanitize(map[groupId]);
  const has = current.includes(area);
  if (hidden === has) return;
  const next = hidden ? [...current, area] : current.filter((k) => k !== area);
  if (next.length === 0) delete map[groupId];
  else map[groupId] = GROUP_AREA_KEYS.filter((k) => next.includes(k));
  writeHidden(map);
  notify();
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
  const stored = sanitize(readOrder()[groupId]);
  if (stored.length === 0) return [...GROUP_AREA_KEYS];
  const seen = new Set<GroupAreaKey>(stored);
  return [...stored, ...GROUP_AREA_KEYS.filter((k) => !seen.has(k))];
}

/** true, solange die kanonische Reihenfolge gilt (nichts von Hand sortiert). */
export function isDefaultGroupAreaOrder(groupId: string): boolean {
  // Am WERT gemessen, nicht daran ob der Schlüssel existiert: ein Zug hin und
  // wieder zurück ist wieder der Standard.
  const order = groupAreaOrder(groupId);
  return order.every((k, i) => k === GROUP_AREA_KEYS[i]);
}

/**
 * Meine Reihenfolge setzen (kein Fanout — reist nicht). Entspricht sie der
 * kanonischen, fliegt der Eintrag wieder raus: kein toter Stand im Speicher.
 */
export function setGroupAreaOrder(groupId: string, order: GroupAreaKey[]): void {
  if (!groupId) return;
  const clean = sanitize(order);
  const seen = new Set<GroupAreaKey>(clean);
  const full = [...clean, ...GROUP_AREA_KEYS.filter((k) => !seen.has(k))];
  const map = readOrder();
  if (full.every((k, i) => k === GROUP_AREA_KEYS[i])) {
    if (!(groupId in map)) return;
    delete map[groupId];
  } else {
    map[groupId] = full;
  }
  writeOrder(map);
  notify();
}

/** Zurück auf die kanonische Reihenfolge. */
export function resetGroupAreaOrder(groupId: string): void {
  const map = readOrder();
  if (!(groupId in map)) return;
  delete map[groupId];
  writeOrder(map);
  notify();
}

/**
 * Bereichs-Stand einer Gruppe wegräumen — geteilter Einschalt-Stand, mein
 * persönliches Ausblenden UND meine Reihenfolge. Teil des Aufräumens beim eigenen Austritt (11.26).
 * Die Lösch-Notiz geht über den Daten-Verteiler an MEINE Geräte (dort steht
 * derselbe Stand); an die Mitglieder geht nichts — für sie bleibt die Gruppe.
 * Wartende Stände dieser Gruppe fliegen aus allen Outboxen.
 */
export function removeGroupAreaState(groupId: string): void {
  if (!groupId) return;
  const configs = readConfigs();
  let hadConfig = groupId in configs;
  if (hadConfig) {
    delete configs[groupId];
    // Nicht abgelegt ⇒ der Stand steht noch, und dann darf auch keine
    // Loesch-Notiz an die eigenen Geraete gehen (1409f).
    if (!writeConfigs(configs)) hadConfig = false;
  }
  const hidden = readHidden();
  const hadHidden = groupId in hidden;
  if (hadHidden) {
    delete hidden[groupId];
    writeHidden(hidden);
  }
  const order = readOrder();
  const hadOrder = groupId in order;
  if (hadOrder) {
    delete order[groupId];
    writeOrder(order);
  }
  if (hadConfig || hadHidden || hadOrder) notify();
  if (hadConfig && !applyingConfig) syncRemove(POT_CONFIG, groupId);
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
  if (!from || !to || from === to) return 0;
  let n = 0;
  const configs = readConfigs();
  const config = configs[from];
  if (config) {
    const moved: GroupAreaConfig = { ...config, groupId: to, updatedAt: new Date().toISOString() };
    delete configs[from];
    configs[to] = moved;
    if (writeConfigs(configs)) {
      n++;
      if (!applyingConfig) { syncRemove(POT_CONFIG, from); syncUpsert(POT_CONFIG, moved); }
    }
  }
  const hidden = readHidden();
  if (from in hidden) {
    hidden[to] = hidden[from];
    delete hidden[from];
    if (writeHidden(hidden)) n++;
  }
  const order = readOrder();
  if (from in order) {
    order[to] = order[from];
    delete order[from];
    if (writeOrder(order)) n++;
  }
  if (n > 0) notify();
  return n;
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
  const enabled = new Set(enabledGroupAreas(groupId));
  const hidden = new Set(hiddenGroupAreas(groupId));
  return groupAreaOrder(groupId).filter(
    (k) => (enabled.has(k) || activity[k] === true) && !hidden.has(k),
  );
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

/** Wartende Config je Leitung — nur der neueste Stand pro Gruppe. */
export function loadGroupAreasPending(roomId: string): GroupAreaConfig[] {
  return readLocalList<GroupAreaConfig>(PENDING_PREFIX + roomId);
}

function writeGroupAreasPending(roomId: string, items: GroupAreaConfig[]): boolean {
  return writeLocalList(pendingKey(roomId), items);
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listGroupAreasPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addGroupAreasPending(roomId: string, config: GroupAreaConfig): boolean {
  // Pro Gruppe nur die neueste Fassung aufheben.
  const rest = loadGroupAreasPending(roomId).filter((c) => c.groupId !== config.groupId);
  return writeGroupAreasPending(roomId, [...rest, config]);
}

export function removeGroupAreasPending(roomId: string, groupId: string, updatedAt: string): void {
  const rest = loadGroupAreasPending(roomId).filter(
    (c) => !(c.groupId === groupId && c.updatedAt === updatedAt),
  );
  writeGroupAreasPending(roomId, rest);
}

export function listGroupAreasPendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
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
        const before = readConfigs();
        if (!(id in before)) return false;
        removeGroupAreaState(id);
        return true;
      } finally { applyingConfig = false; }
    },
    readState: () => Object.values(readConfigs()),
  });
}
