/**
 * Welt — localStorage-Wrapper + Last-Write-Wins-Merge.
 *
 * Töpfe:
 *  - `aregoland_world_filters`  — WorldFilter[]
 *  - `aregoland_world_lists`    — WorldList[]
 *  - `aregoland_world_seen`     — WorldSeenRecord[]
 *  - `aregoland_world_settings` — WorldSettings (single object)
 *
 * Konfliktauflösung: LWW via `updatedAt`-Timestamp pro Datensatz. Datensätze
 * ohne `updatedAt` (Bestand) zählen als epoch und werden vom synchronisierten
 * Stand der anderen Geräte ersetzt sobald dieser eintrifft.
 * Ausnahme: die Einträge einer Liste werden Eintrag für Eintrag
 * zusammengeführt (`mergeListItems`), nur der Rest der Liste geht nach LWW.
 * Jeder Satz läuft an der Tür durch eine Form-Prüfung (`normalize*`).
 *
 * UI-Reaktivität: nach jeder Mutation feuert die Funktion ein passendes
 * `aregoland-world-*-changed`-Window-Event, damit Hooks und Screens neu
 * rendern können.
 */

import type {
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
  WorldDisplayMode,
  WorldSortMode,
  WorldBuiltinId,
} from "./world-types";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  tombstonedAt,
} from "@/app/lib/device-sync-tombstones";
import { isPaletteTone, toPaletteTone, type PaletteTone } from "./palette-color";
import { readLocal, readLocalList, writeLocal, localKey, type LocalKey } from "@/app/lib/local-store";
import { definePot } from "@/app/lib/sync-engine";

// Lösch-Notiz-Töpfe (Aufgabe 370). Settings ist ein Einzel-Objekt ohne Löschung.
export const POT_WORLD_FILTER = definePot<WorldFilter>("world_filter");
export const POT_WORLD_LIST = definePot<WorldList>("world_list");
export const POT_WORLD_SEEN = definePot<WorldSeenRecord>("world_seen");

// ── Storage-Keys ─────────────────────────────────────────────────────────────

const FILTERS_KEY = localKey("aregoland_world_filters", { travels: "pot", pot: "world_filter" });
const LISTS_KEY = localKey("aregoland_world_lists", { travels: "pot", pot: "world_list" });
const SEEN_KEY = localKey("aregoland_world_seen", { travels: "pot", pot: "world_seen" });
const SETTINGS_KEY = localKey("aregoland_world_settings", { travels: "pot", pot: "world_settings" });

// ── Defaults ─────────────────────────────────────────────────────────────────

const FOR_LATER_ID = "world-list-for-later";
const MY_HOUSES_ID = "world-list-my-houses";

function epochIso(): string {
  return "1970-01-01T00:00:00.000Z";
}

/**
 * Stempel strikt über `prevMs`: zwei Speicherungen in derselben Millisekunde
 * hätten sonst denselben Stempel, und LWW (`>=`) verwürfe die zweite still.
 */
function stampAfter(prevMs: number): string {
  const now = Date.now();
  return new Date(now > prevMs ? now : prevMs + 1).toISOString();
}

/**
 * Default-Welt-Einstellungen. Anzeigeform `cards` ist der natürlichste
 * Einstieg, weil sie die Mock-Vorschau-Bilder am besten zeigt.
 */
export function defaultWorldSettings(): WorldSettings {
  return {
    displayMode: "cards",
    startEntityId: undefined,
    updatedAt: epochIso(),
  };
}

/** Eingebaute Für-später-Liste. Wird beim ersten Lesen einmal angelegt. */
export function buildForLaterList(): WorldList {
  return {
    id: FOR_LATER_ID,
    kind: "list",
    name: "", // Anzeige-Name kommt aus i18n (`world.forLater.title`)
    icon: "Bookmark",
    tone: "green",
    builtin: "forLater",
    sort: "newest",
    contentTypes: [],
    hideSeen: false,
    itemIds: [],
    createdAt: epochIso(),
    updatedAt: epochIso(),
  };
}

/**
 * Eingebaute Meine-Häuser-Liste. Aggregiert Posts/News/Aktivitäten aus
 * Räumen, denen der Nutzer beigetreten ist. Nicht löschbar, nicht
 * umbenennbar, kein Filter-Editor. `itemIds` bleibt leer — Inhalt wird
 * dynamisch beim Öffnen aus der Raum-Aktivitäts-Schicht gezogen (Welle 2).
 */
export function buildMyHousesList(): WorldList {
  return {
    id: MY_HOUSES_ID,
    kind: "list",
    name: "", // Anzeige-Name kommt aus i18n (`world.myHouses.title`)
    icon: "Home",
    tone: "cyan",
    builtin: "myHouses",
    sort: "newest",
    contentTypes: [],
    hideSeen: false,
    itemIds: [],
    createdAt: epochIso(),
    updatedAt: epochIso(),
  };
}

/** Drei Beispiel-Filter beim ersten Öffnen. Nutzer kann sie löschen oder anpassen. */
export function buildExampleFilters(): WorldFilter[] {
  const created = epochIso();
  return [
    {
      id: "world-filter-example-tagesschau",
      kind: "filter",
      name: "ARD Tagesschau",
      icon: "Newspaper",
      tone: "blue",
      source: "ard-zdf",
      broadcasters: ["das-erste"],
      categories: ["news"],
      shows: ["tagesschau"],
      hideKeywords: [],
      hideSeen: true,
      sort: "newest",
      contentTypes: [],
      createdAt: created,
      updatedAt: created,
    },
    {
      id: "world-filter-example-zdf-heute",
      kind: "filter",
      name: "ZDF heute",
      icon: "Newspaper",
      tone: "amber",
      source: "ard-zdf",
      broadcasters: ["zdf"],
      categories: ["news"],
      shows: ["heute"],
      hideKeywords: [],
      hideSeen: true,
      sort: "newest",
      contentTypes: [],
      createdAt: created,
      updatedAt: created,
    },
    {
      id: "world-filter-example-talk",
      kind: "filter",
      name: "Politische Talks",
      icon: "MessageSquare",
      tone: "violet",
      source: "ard-zdf",
      broadcasters: [],
      categories: ["politics"],
      shows: ["markus-lanz", "maybrit-illner", "anne-will"],
      hideKeywords: [],
      hideSeen: true,
      sort: "newest",
      contentTypes: [],
      createdAt: created,
      updatedAt: created,
    },
  ];
}

// ── Form-Prüfung an der Tür ──────────────────────────────────────────────────

/**
 * Obergrenzen für das, was durch den Abgleich reist. Die Editoren halten sie
 * schon beim Tippen ein (`maxLength`); hier greifen sie für jeden Satz, auch
 * für einen, der von einem anderen Gerät kommt.
 */
export const WORLD_NAME_MAX = 60;
export const WORLD_KEYWORD_MAX = 40;
export const WORLD_KEYWORDS_MAX = 30;
/** Obergrenze für Sender/Kategorien/Sendungen/Listen-Einträge je Satz. */
const WORLD_IDS_MAX = 500;

const SORT_MODES: readonly string[] = ["newest", "oldest", "shortest", "longest"];
const CONTENT_TYPES: readonly string[] = ["video", "audio", "text", "mixed"];
const DISPLAY_MODES: readonly string[] = ["cards", "rows", "grid", "list"];
const FSK_OVERRIDES: readonly number[] = [0, 6, 12, 16, 18];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown, fallback = "", max = 200): string {
  return typeof v === "string" ? v.slice(0, max) : fallback;
}

function isoOr(v: unknown, fallback: string): string {
  return typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : fallback;
}

function strList(v: unknown, maxItems = WORLD_IDS_MAX, maxLen = 200): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || x.length === 0 || out.includes(x)) continue;
    out.push(x.slice(0, maxLen));
    if (out.length >= maxItems) break;
  }
  return out;
}

function oneOf<T extends string>(v: unknown, allowed: readonly string[], fallback: T): T {
  return typeof v === "string" && allowed.includes(v) ? (v as T) : fallback;
}

function optOneOf<T extends string>(v: unknown, allowed: readonly string[]): T | undefined {
  return typeof v === "string" && allowed.includes(v) ? (v as T) : undefined;
}

function stampMap(v: unknown): Record<string, string> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, at] of Object.entries(v)) {
    if (k && typeof at === "string" && !Number.isNaN(Date.parse(at))) out[k] = at;
  }
  return out;
}

/**
 * Ein Filter-Satz in sauberer Form — oder `null`, wenn er keiner ist. Ein Satz
 * ohne Felder-Listen (fremder App-Stand, kaputter Speicher) liesse sonst die
 * ganze Welt-Übersicht beim ersten `.length` leer stehen.
 */
export function normalizeFilter(raw: unknown): WorldFilter | null {
  if (!isObj(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const created = isoOr(raw.createdAt, epochIso());
  return {
    ...(raw as object),
    id: raw.id,
    kind: "filter",
    name: str(raw.name, "", WORLD_NAME_MAX),
    icon: str(raw.icon, "Newspaper", 40),
    tone: raw.tone as PaletteTone,
    source: "ard-zdf",
    broadcasters: strList(raw.broadcasters),
    categories: strList(raw.categories),
    shows: strList(raw.shows),
    fskOverride:
      typeof raw.fskOverride === "number" && FSK_OVERRIDES.includes(raw.fskOverride)
        ? (raw.fskOverride as WorldFilter["fskOverride"])
        : undefined,
    hideKeywords: strList(raw.hideKeywords, WORLD_KEYWORDS_MAX, WORLD_KEYWORD_MAX),
    hideSeen: typeof raw.hideSeen === "boolean" ? raw.hideSeen : true,
    sort: oneOf<WorldSortMode>(raw.sort, SORT_MODES, "newest"),
    contentTypes: strList(raw.contentTypes).filter((c) => CONTENT_TYPES.includes(c)) as WorldFilter["contentTypes"],
    displayMode: optOneOf<WorldDisplayMode>(raw.displayMode, DISPLAY_MODES),
    createdAt: created,
    updatedAt: isoOr(raw.updatedAt, created),
  };
}

/** Wie {@link normalizeFilter}, für einen Listen-Satz. */
export function normalizeList(raw: unknown): WorldList | null {
  if (!isObj(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const created = isoOr(raw.createdAt, epochIso());
  return {
    ...(raw as object),
    id: raw.id,
    kind: "list",
    name: str(raw.name, "", WORLD_NAME_MAX),
    icon: str(raw.icon, "Bookmark", 40),
    tone: raw.tone as PaletteTone,
    builtin: optOneOf<WorldBuiltinId>(raw.builtin, ["forLater", "myHouses"]),
    sort: oneOf<WorldSortMode>(raw.sort, SORT_MODES, "newest"),
    contentTypes: strList(raw.contentTypes).filter((c) => CONTENT_TYPES.includes(c)) as WorldList["contentTypes"],
    hideSeen: typeof raw.hideSeen === "boolean" ? raw.hideSeen : false,
    displayMode: optOneOf<WorldDisplayMode>(raw.displayMode, DISPLAY_MODES),
    itemIds: strList(raw.itemIds),
    itemAddedAt: stampMap(raw.itemAddedAt),
    itemRemovedAt: stampMap(raw.itemRemovedAt),
    createdAt: created,
    updatedAt: isoOr(raw.updatedAt, created),
  };
}

function normalizeSeen(raw: unknown): WorldSeenRecord | null {
  if (!isObj(raw) || typeof raw.itemId !== "string" || !raw.itemId) return null;
  const updatedAt = isoOr(raw.updatedAt, epochIso());
  return { itemId: raw.itemId.slice(0, 200), seenAt: isoOr(raw.seenAt, updatedAt), updatedAt };
}

function normalizeSettings(raw: unknown): WorldSettings | null {
  if (!isObj(raw)) return null;
  return {
    displayMode: oneOf<WorldDisplayMode>(raw.displayMode, DISPLAY_MODES, "cards"),
    startEntityId: typeof raw.startEntityId === "string" && raw.startEntityId ? raw.startEntityId : undefined,
    updatedAt: isoOr(raw.updatedAt, epochIso()),
  };
}

// ── Listen-Einträge zusammenführen ───────────────────────────────────────────

/**
 * Wie lange ein „entfernt"-Vermerk eines Listen-Eintrags bleibt — so lange wie
 * die Lösch-Notizen des Verteilers (device-sync-tombstones, 180 Tage).
 */
const ITEM_REMOVAL_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * Die Einträge zweier Stände derselben Liste zusammenführen.
 *
 * Eine Liste ist EIN Satz; ginge sie als Ganzes nach Last-Write-Wins, verlöre
 * ein Gerät, das offline etwas hinzufügte, seinen Eintrag still an den neueren
 * Stand des anderen. Darum zählt je Eintrag das Jüngere von „hinzugefügt"
 * (`itemAddedAt`) und „entfernt" (`itemRemovedAt`); Gleichstand → entfernt
 * (wie die Lösch-Notizen). Ein Stand ohne Stempel (älterer App-Stand) zählt
 * mit seinem `updatedAt` als Zeitpunkt seiner Einträge.
 */
function mergeListItems(
  a: WorldList,
  b: WorldList,
): Pick<WorldList, "itemIds" | "itemAddedAt" | "itemRemovedAt"> {
  const added = new Map<string, number>();
  const removed = new Map<string, number>();
  const order: string[] = [];
  for (const side of [a, b]) {
    const fallback = ts(side.updatedAt);
    for (const id of side.itemIds) {
      const at = ts(side.itemAddedAt?.[id]) || fallback;
      if (!added.has(id)) order.push(id);
      added.set(id, Math.max(added.get(id) ?? 0, at));
    }
    for (const [id, iso] of Object.entries(side.itemRemovedAt ?? {})) {
      removed.set(id, Math.max(removed.get(id) ?? 0, ts(iso)));
    }
  }
  const cutoff = Date.now() - ITEM_REMOVAL_RETENTION_MS;
  const itemAddedAt: Record<string, string> = {};
  const itemRemovedAt: Record<string, string> = {};
  const present: string[] = [];
  for (const id of order) {
    const at = added.get(id) ?? 0;
    if (at > (removed.get(id) ?? 0)) {
      present.push(id);
      itemAddedAt[id] = new Date(at).toISOString();
    }
  }
  for (const [id, at] of removed) {
    if (at >= cutoff && !(id in itemAddedAt)) itemRemovedAt[id] = new Date(at).toISOString();
  }
  // Neueste zuerst — wie `addItemToList` vorne einfügt. Gleiche Zeit: wie vorgefunden.
  const rank = new Map(order.map((id, i) => [id, i]));
  present.sort((x, y) => (added.get(y)! - added.get(x)!) || rank.get(x)! - rank.get(y)!);
  return { itemIds: present, itemAddedAt, itemRemovedAt };
}

function sameStamps(a?: Record<string, string>, b?: Record<string, string>): boolean {
  const ka = Object.keys(a ?? {});
  return ka.length === Object.keys(b ?? {}).length && ka.every((k) => a![k] === b?.[k]);
}

function sameItems(a: WorldList, b: Pick<WorldList, "itemIds" | "itemAddedAt" | "itemRemovedAt">): boolean {
  return (
    JSON.stringify(a.itemIds) === JSON.stringify(b.itemIds) &&
    sameStamps(a.itemAddedAt, b.itemAddedAt) &&
    sameStamps(a.itemRemovedAt, b.itemRemovedAt)
  );
}

// ── Read/Write-Helpers ───────────────────────────────────────────────────────

function safeRead<T>(key: string): T[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return readLocalList<T>(key);
}

/** Ablegen — `false` heisst, der Stand liegt NICHT so da (1409g). */
function safeWrite(key: LocalKey, value: unknown): boolean {
  return writeLocal(key, JSON.stringify(value));
}

function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

/**
 * Bestand: Filter und Listen trugen früher ein Tailwind-Verlaufspaar
 * (`gradient`, z.B. `"from-emerald-500 to-teal-500"`) statt eines Palette-Tons.
 * Beim Lesen wird der nächstliegende Ton nachgetragen (0.1.42) und das tote Feld
 * abgeworfen — sonst stünde die Kachel ohne Farbe da.
 */
function withTone<T extends { tone?: PaletteTone }>(entry: T): T {
  if (isPaletteTone(entry.tone)) return entry;
  const { gradient, ...rest } = entry as T & { gradient?: unknown };
  return {
    ...(rest as T),
    tone: toPaletteTone(typeof gradient === "string" ? gradient : null),
  };
}

/**
 * Liest einen Topf und trägt fehlende Töne nach. Wurde etwas nachgetragen,
 * wird der Topf einmalig zurückgeschrieben — OHNE Änderungs-Ereignis und OHNE
 * `updatedAt` anzufassen: die Migration ist eine reine Lese-Ergänzung, sie darf
 * im Geräte-Abgleich keinen Vorrang gewinnen und kein Neu-Laden auslösen (das
 * liefe über die Ereignis-Hörer sonst im Kreis).
 */
function readToned<T extends { tone?: PaletteTone }>(
  key: LocalKey,
  normalize: (raw: unknown) => T | null,
): T[] {
  const all = safeRead<unknown>(key)
    .map(normalize)
    .filter((e): e is T => e !== null);
  const migrated = all.map(withTone);
  if (migrated.some((entry, i) => entry !== all[i])) safeWrite(key, migrated);
  return migrated;
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Filter-Listen ────────────────────────────────────────────────────────────

export function listFilters(): WorldFilter[] {
  return readToned<WorldFilter>(FILTERS_KEY, normalizeFilter);
}

/** True, wenn die lokale Liste durch diesen Aufruf verändert wurde. */
export function internalSaveFilter(incoming: WorldFilter): boolean {
  const normalized = normalizeFilter(incoming);
  if (!normalized) return false;
  const filter = withTone(normalized);
  if (isResurrection(POT_WORLD_FILTER, filter.id, ts(filter.updatedAt))) return false;
  const all = listFilters();
  const idx = all.findIndex((f) => f.id === filter.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(filter.updatedAt)) return false;
    all[idx] = filter;
  } else {
    all.push(filter);
  }
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g): sonst verbucht dieses Geraet einen Stand, den es nicht hat.
  if (!safeWrite(FILTERS_KEY, all)) return false;
  clearTombstone(POT_WORLD_FILTER, filter.id);
  dispatch("aregoland-world-filters-changed");
  return true;
}

export function internalRemoveFilter(filterId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_WORLD_FILTER, filterId, deletedAtMs);
  const all = safeRead<WorldFilter>(FILTERS_KEY);
  const filtered = all.filter((f) => f.id !== filterId);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon — bleibt der Satz liegen, holt ihn der naechste
  // Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(FILTERS_KEY, filtered)) return false;
  dispatch("aregoland-world-filters-changed");
  return true;
}

// ── Listen-Listen ────────────────────────────────────────────────────────────

export function listLists(): WorldList[] {
  const all = readToned<WorldList>(LISTS_KEY, normalizeList);
  // Sicherstellen, dass beide eingebaute Listen vorhanden sind (lazy create).
  const hasForLater = all.some((l) => l.builtin === "forLater");
  const hasMyHouses = all.some((l) => l.builtin === "myHouses");
  if (!hasForLater || !hasMyHouses) {
    const prepended: WorldList[] = [];
    if (!hasForLater) prepended.push(buildForLaterList());
    if (!hasMyHouses) prepended.push(buildMyHousesList());
    const next = [...prepended, ...all];
    // Auch wenn das Ablegen scheitert, gilt fuer DIESEN Lauf die vollstaendige
    // Liste: die eingebauten Listen entstehen beim naechsten Lesen wieder (1409g).
    safeWrite(LISTS_KEY, next);
    return next;
  }
  return all;
}

export function findForLaterList(): WorldList {
  return listLists().find((l) => l.builtin === "forLater") ?? buildForLaterList();
}

export function internalSaveList(incoming: WorldList): boolean {
  const normalized = normalizeList(incoming);
  if (!normalized) return false;
  let list = withTone(normalized);
  if (isResurrection(POT_WORLD_LIST, list.id, ts(list.updatedAt))) return false;
  const all = listLists();
  const idx = all.findIndex((l) => l.id === list.id);
  // Eingebaute Liste darf nicht umbenannt werden — Name-Override beim Speichern
  if (idx >= 0 && all[idx].builtin) {
    list = { ...list, builtin: all[idx].builtin, name: all[idx].name };
  }
  if (idx >= 0) {
    // Die Einträge werden zusammengeführt (mergeListItems), der Rest der Liste
    // (Name, Symbol, Sortierung …) geht nach Last-Write-Wins.
    const local = all[idx];
    const items = mergeListItems(local, list);
    const incomingNewer = ts(list.updatedAt) > ts(local.updatedAt);
    if (!incomingNewer && sameItems(local, items)) return false;
    all[idx] = { ...(incomingNewer ? list : local), ...items };
  } else {
    all.push({ ...list, ...mergeListItems(list, list) });
  }
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g): sonst verbucht dieses Geraet einen Stand, den es nicht hat.
  if (!safeWrite(LISTS_KEY, all)) return false;
  clearTombstone(POT_WORLD_LIST, list.id);
  dispatch("aregoland-world-lists-changed");
  return true;
}

export function internalRemoveList(listId: string, deletedAtMs = Date.now()): boolean {
  const all = listLists();
  const target = all.find((l) => l.id === listId);
  // Eingebaute Liste ist nicht löschbar — auch keine Lösch-Notiz dafür.
  if (target?.builtin) return false;
  markTombstone(POT_WORLD_LIST, listId, deletedAtMs);
  if (!target) return false;
  const filtered = all.filter((l) => l.id !== listId);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon — bleibt der Satz liegen, holt ihn der naechste
  // Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(LISTS_KEY, filtered)) return false;
  dispatch("aregoland-world-lists-changed");
  return true;
}

/**
 * Item zur Liste hinzufügen (Idempotent — keine Doppel). Setzt `updatedAt`
 * und den Eintrags-Stempel neu. Gibt den neuen Stand zum Weiterreichen an die
 * anderen Geräte zurück — `null`, wenn es die Liste nicht gibt oder der
 * Speicher ihn nicht annahm (1409g): dann wird auch nichts gesendet.
 */
export function addItemToList(listId: string, itemId: string): WorldList | null {
  const all = listLists();
  const idx = all.findIndex((l) => l.id === listId);
  if (idx < 0) return null;
  const target = all[idx];
  if (target.itemIds.includes(itemId)) return target;
  const now = stampAfter(Math.max(ts(target.updatedAt), ts(target.itemRemovedAt?.[itemId])));
  const { [itemId]: _gone, ...stillRemoved } = target.itemRemovedAt ?? {};
  const next: WorldList = {
    ...target,
    itemIds: [itemId, ...target.itemIds],
    itemAddedAt: { ...target.itemAddedAt, [itemId]: now },
    itemRemovedAt: stillRemoved,
    updatedAt: now,
  };
  all[idx] = next;
  if (!safeWrite(LISTS_KEY, all)) return null;
  dispatch("aregoland-world-lists-changed");
  return next;
}

/** Gegenstück zu {@link addItemToList}; `null` heisst auch hier: nicht abgelegt. */
export function removeItemFromList(listId: string, itemId: string): WorldList | null {
  const all = listLists();
  const idx = all.findIndex((l) => l.id === listId);
  if (idx < 0) return null;
  const target = all[idx];
  if (!target.itemIds.includes(itemId)) return target;
  const now = stampAfter(Math.max(ts(target.updatedAt), ts(target.itemAddedAt?.[itemId])));
  const { [itemId]: _gone, ...stillAdded } = target.itemAddedAt ?? {};
  const next: WorldList = {
    ...target,
    itemIds: target.itemIds.filter((id) => id !== itemId),
    itemAddedAt: stillAdded,
    itemRemovedAt: { ...target.itemRemovedAt, [itemId]: now },
    updatedAt: now,
  };
  all[idx] = next;
  if (!safeWrite(LISTS_KEY, all)) return null;
  dispatch("aregoland-world-lists-changed");
  return next;
}

// ── Gesehen-Status ───────────────────────────────────────────────────────────

/**
 * Wie lange ein Gesehen-Vermerk bleibt. Die Vermerke nennen Beiträge eines
 * Feeds, der weiterzieht; ohne Ablauf wüchse der Topf mit jedem Beitrag, der
 * längst nicht mehr angeboten wird. JEDES Gerät wendet dieselbe Grenze an —
 * auch beim Annehmen —, sonst spielte ein Gerät dem anderen die weggeräumten
 * Vermerke beim nächsten Abgleich zurück.
 */
const SEEN_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

function seenExpired(record: WorldSeenRecord, nowMs = Date.now()): boolean {
  return ts(record.updatedAt) < nowMs - SEEN_RETENTION_MS;
}

export function listSeen(): WorldSeenRecord[] {
  return safeRead<unknown>(SEEN_KEY)
    .map(normalizeSeen)
    .filter((r): r is WorldSeenRecord => r !== null && !seenExpired(r));
}

/** Die gesehenen Item-IDs als Menge — einmal je Darstellung lesen, nicht je Item. */
export function seenIdSet(): Set<string> {
  return new Set(listSeen().map((r) => r.itemId));
}

export function isSeen(itemId: string): boolean {
  return listSeen().some((r) => r.itemId === itemId);
}

export function internalSaveSeen(incoming: WorldSeenRecord): boolean {
  const record = normalizeSeen(incoming);
  if (!record || seenExpired(record)) return false;
  if (isResurrection(POT_WORLD_SEEN, record.itemId, ts(record.updatedAt))) return false;
  // Über `listSeen` gelesen, damit abgelaufene Vermerke beim Schreiben wegfallen.
  const all = listSeen();
  const idx = all.findIndex((r) => r.itemId === record.itemId);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  // Erst ablegen, dann die Loesch-Notiz raeumen und „uebernommen" melden
  // (1409g): sonst verbucht dieses Geraet einen Stand, den es nicht hat.
  if (!safeWrite(SEEN_KEY, all)) return false;
  clearTombstone(POT_WORLD_SEEN, record.itemId);
  dispatch("aregoland-world-seen-changed");
  return true;
}

export function internalRemoveSeen(itemId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_WORLD_SEEN, itemId, deletedAtMs);
  const all = safeRead<WorldSeenRecord>(SEEN_KEY);
  const filtered = all.filter((r) => r.itemId !== itemId);
  if (filtered.length === all.length) return false;
  // Die Loesch-Notiz steht schon — bleibt der Satz liegen, holt ihn der naechste
  // Durchgang. Gemeldet wird trotzdem ehrlich (1409g).
  if (!safeWrite(SEEN_KEY, filtered)) return false;
  dispatch("aregoland-world-seen-changed");
  return true;
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function loadWorldSettings(): WorldSettings {
  try {
    const raw = readLocal(SETTINGS_KEY);
    if (!raw) return defaultWorldSettings();
    return normalizeSettings(JSON.parse(raw)) ?? defaultWorldSettings();
  } catch {
    return defaultWorldSettings();
  }
}

export function internalSaveSettings(incoming: WorldSettings): boolean {
  const settings = normalizeSettings(incoming);
  if (!settings) return false;
  const current = loadWorldSettings();
  if (ts(current.updatedAt) >= ts(settings.updatedAt)) return false;
  if (!safeWrite(SETTINGS_KEY, settings)) return false; // nicht abgelegt ⇒ nicht uebernommen
  dispatch("aregoland-world-settings-changed");
  return true;
}

// ── Wrapper für Aufruf aus der UI (mit Auto-Stamp) ───────────────────────────

// Die Wrapper geben den abgelegten Stand zum Weiterreichen an die anderen
// Geräte zurück — `null`, wenn der Speicher ihn nicht annahm (1409g): dann
// wird auch nichts gesendet. Der Stempel liegt strikt über dem bisherigen
// (`stampAfter`), sonst fiele eine zweite Speicherung in derselben
// Millisekunde per `>=` still weg.

export function saveFilter(filter: WorldFilter): WorldFilter | null {
  const prev = listFilters().find((f) => f.id === filter.id);
  const stamped = { ...filter, updatedAt: stampAfter(ts(prev?.updatedAt)) };
  return internalSaveFilter(stamped) ? stamped : null;
}

export function removeFilter(filterId: string): void {
  internalRemoveFilter(filterId);
}

/**
 * Speichert, was der Listen-Editor einstellt (Name, Symbol, Sortierung …). Die
 * Einträge fasst der Editor nicht an: bei einer bestehenden Liste bleiben die
 * hier abgelegten stehen — ein Entwurf von vor dem Öffnen nähme sonst, was
 * inzwischen hinzukam oder entfernt wurde, wieder zurück.
 */
export function saveList(list: WorldList): WorldList | null {
  const prev = listLists().find((l) => l.id === list.id);
  const updatedAt = stampAfter(ts(prev?.updatedAt));
  const stamped: WorldList = prev
    ? {
        ...list,
        itemIds: prev.itemIds,
        itemAddedAt: prev.itemAddedAt,
        itemRemovedAt: prev.itemRemovedAt,
        updatedAt,
      }
    : {
        ...list,
        itemAddedAt: Object.fromEntries(list.itemIds.map((id) => [id, updatedAt])),
        updatedAt,
      };
  if (!internalSaveList(stamped)) return null;
  return listLists().find((l) => l.id === list.id) ?? null;
}

export function removeList(listId: string): void {
  internalRemoveList(listId);
}

/**
 * Als gesehen markieren. Gibt den abgelegten Vermerk zurück — DENSELBEN, der an
 * die anderen Geräte geht, nicht einen zweiten mit eigener Uhrzeit. Der Stempel
 * liegt über einer frischen Lösch-Notiz („ungesehen" in derselben Millisekunde),
 * sonst wiese `isResurrection` die eigene Markierung ab.
 */
export function markSeen(itemId: string): WorldSeenRecord | null {
  const now = stampAfter(tombstonedAt(POT_WORLD_SEEN, itemId));
  const record = { itemId, seenAt: now, updatedAt: now };
  return internalSaveSeen(record) ? record : null;
}

/** `true`, wenn der Vermerk hier entfernt wurde. */
export function unmarkSeen(itemId: string): boolean {
  return internalRemoveSeen(itemId);
}

/** Gibt den abgelegten Stand zurück, `null` wenn der Speicher ihn nicht annahm. */
export function saveSettings(patch: Partial<WorldSettings>): WorldSettings | null {
  const current = loadWorldSettings();
  const updatedAt = stampAfter(ts(current.updatedAt));
  const next: WorldSettings = {
    displayMode: patch.displayMode ?? current.displayMode,
    // `'startEntityId' in patch` unterscheidet "Schlüssel nicht im Patch" von
    // "Schlüssel mit explizitem undefined" — letzteres ist der Reset auf Default
    // ("Aus — zeige erst die Auswahl") und muss erhalten bleiben.
    startEntityId: "startEntityId" in patch ? patch.startEntityId : current.startEntityId,
    updatedAt,
  };
  return internalSaveSettings(next) ? next : null;
}

// ── First-Run-Setup ──────────────────────────────────────────────────────────

const FIRST_RUN_KEY = localKey("aregoland_world_seeded_v1", {
  stays: "marker",
  why: "Einmal-Merker: die Beispiel-Filter wurden auf diesem Gerät angelegt.",
});

/**
 * Beim ersten Öffnen die drei Beispiel-Filter + die eingebauten Listen (Für
 * später, Meine Häuser) anlegen.
 * Idempotent über einen `aregoland_world_seeded_v1`-Marker — wird die App
 * komplett zurückgesetzt, läuft das Seeding wieder durch.
 */
export function ensureWorldSeeded(): void {
  if (readLocal(FIRST_RUN_KEY)) return;
  const existingFilters = listFilters();
  if (existingFilters.length === 0) {
    const examples = buildExampleFilters();
    if (!safeWrite(FILTERS_KEY, examples)) return; // nichts angelegt ⇒ kein Marker
    dispatch("aregoland-world-filters-changed");
  }
  // Für-später-Liste wird über listLists() lazy angelegt.
  listLists();
  // Der Marker ZULETZT: geht er nicht hinein, laeuft das Anlegen beim naechsten
  // Start noch einmal — idempotent und harmlos. Andersherum stuende der Marker
  // ohne die Beispiel-Filter, und die kaemen nie (1409g).
  writeLocal(FIRST_RUN_KEY, "1");
}

