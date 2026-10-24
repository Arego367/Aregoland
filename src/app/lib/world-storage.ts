/**
 * Welt — die eigenen Filter, Listen, Gesehen-Vermerke und Welt-Einstellungen.
 *
 * Töpfe:
 *  - `aregoland_world_filters`  — WorldFilter[]
 *  - `aregoland_world_lists`    — WorldList[]
 *  - `aregoland_world_seen`     — WorldSeenRecord[]
 *  - `aregoland_world_settings` — WorldSettings (single object)
 *
 * Seit 3642t (N2) laufen die Regeln im Kern (`core/src/cards/world/store.rs`,
 * Karte 7 im Karten-Modul, card 0.134.5): Form-Prüfung an der Tür, die
 * Nachtragung alter Töne, die eingebauten Listen, Last-Write-Wins mit den
 * Lösch-Notizen, das Zusammenführen der Listen-Einträge Eintrag für Eintrag,
 * der Ablauf der Gesehen-Vermerke, die Stempel der UI-Wrapper und das
 * Erst-Anlegen. Diese Datei ist der Adapter: gleiche Namen, gleiche
 * Signaturen; die Gründe stehen jetzt bei den Regeln im Kern.
 *
 * UI-Reaktivität: nach jeder Mutation feuert der Adapter die
 * `aregoland-world-*-changed`-Window-Events, die der Kern nennt, damit Hooks
 * und Screens neu rendern können.
 *
 * Die Karte liegt im Karten-Modul: vor dessen Ankunft wirft jeder Aufruf
 * `CoreNotReady`. Die Welt-Bildschirme warten im Lade-Stück auf `whenCards()`,
 * der Abgleich registriert seine Töpfe erst danach (`world-sync.ts`).
 */

import type {
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
} from "./world-types";
import { PALETTE_TONES, toPaletteTone } from "./palette-color";
import { localKey } from "@/app/lib/local-store";
import { definePot } from "@/app/lib/sync-engine";
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

// Lösch-Notiz-Töpfe (Aufgabe 370). Settings ist ein Einzel-Objekt ohne Löschung.
export const POT_WORLD_FILTER = definePot<WorldFilter>("world_filter");
export const POT_WORLD_LIST = definePot<WorldList>("world_list");
export const POT_WORLD_SEEN = definePot<WorldSeenRecord>("world_seen");

// ── Storage-Keys (der Kern schreibt sie über die Speicher-Tür) ───────────────

export const FILTERS_KEY = localKey("aregoland_world_filters", { travels: "pot", pot: "world_filter" });
export const LISTS_KEY = localKey("aregoland_world_lists", { travels: "pot", pot: "world_list" });
export const SEEN_KEY = localKey("aregoland_world_seen", { travels: "pot", pot: "world_seen" });
export const SETTINGS_KEY = localKey("aregoland_world_settings", { travels: "pot", pot: "world_settings" });

export const FIRST_RUN_KEY = localKey("aregoland_world_seeded_v1", {
  stays: "marker",
  why: "Einmal-Merker: die Beispiel-Filter wurden auf diesem Gerät angelegt.",
});

/**
 * Obergrenzen für das, was durch den Abgleich reist. Die Editoren halten sie
 * schon beim Tippen ein (`maxLength`); der Kern wendet sie auf jeden Satz an,
 * auch auf einen, der von einem anderen Gerät kommt. Spiegel der Werte des
 * Kerns (`store.rs`), die Vektoren halten beide gleich (`world.json`).
 */
export const WORLD_NAME_MAX = 60;
export const WORLD_KEYWORD_MAX = 40;
export const WORLD_KEYWORDS_MAX = 30;

// ── Der Weg in den Kern ──────────────────────────────────────────────────────

/**
 * Karte 0s Palette (0.1.42) als Eingabe: der Kern entscheidet keinen Ton
 * selbst. Alte Sätze tragen statt eines Tons ein Tailwind-Verlaufspaar
 * (`gradient`); nennt der Kern eines, das hier noch fehlt (`needTones`),
 * kommt sein Ton über `toPaletteTone` dazu und die Aktion läuft noch einmal —
 * vorher hat der Kern nichts getan.
 */
const legacyTones: Record<string, string> = {};

function palette() {
  return { tones: PALETTE_TONES, fallback: toPaletteTone(null), legacy: legacyTones };
}

interface StoreDone {
  ret?: unknown;
  events?: string[];
  needTones?: string[];
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

/** Ein kaputter Satz, an dem der Web-Code mit `TypeError` stand (`null.id`). */
function thrownAsWeb(err: unknown): unknown {
  if (err instanceof CoreRefused && (err.rule === "world-record-null" || err.rule === "world-record-shape")) {
    return new TypeError(`world: ${err.rule}`);
  }
  return err;
}

function storeAct<T>(op: Record<string, unknown>): T {
  for (let round = 0; ; round++) {
    let done: StoreDone;
    try {
      done = actCard<StoreDone>(CoreCard.World, { store: { ...op, palette: palette() } });
    } catch (err) {
      throw thrownAsWeb(err);
    }
    if (done.needTones) {
      if (round > 0) throw new Error("world: the core asked twice for palette tones");
      for (const g of done.needTones) legacyTones[g] = toPaletteTone(g);
      continue;
    }
    for (const e of done.events ?? []) dispatch(e);
    return done.ret as T;
  }
}

function storeAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.World, { store: question });
}

/**
 * Ein Satz für den Kern: sein JSON-Text plus die Namen seiner Glieder in
 * ihrer Reihenfolge — auch die mit `undefined`, die der Text auslässt. So
 * legt der Kern die Glieder an dieselben Plätze wie `{...satz, …}` hier.
 */
function recordArgs(value: unknown, member = "record"): Record<string, unknown> {
  const out: Record<string, unknown> = { [member]: JSON.stringify(value) ?? "null" };
  if (value !== null && typeof value === "object" && !Array.isArray(value)) out.keys = Object.keys(value);
  return out;
}

const parsed = <T>(text: unknown): T | null => (typeof text === "string" ? (JSON.parse(text) as T) : null);

// ── Defaults ─────────────────────────────────────────────────────────────────

interface Defaults {
  forLater: string;
  myHouses: string;
  examples: string;
  settings: string;
}

const defaults = (): Defaults => storeAsk<Defaults>({ q: "defaults" });

/** Default-Welt-Einstellungen (Anzeigeform `cards`). */
export function defaultWorldSettings(): WorldSettings {
  return JSON.parse(defaults().settings) as WorldSettings;
}

/** Eingebaute Für-später-Liste. Wird beim ersten Lesen einmal angelegt. */
export function buildForLaterList(): WorldList {
  return JSON.parse(defaults().forLater) as WorldList;
}

/**
 * Eingebaute Meine-Häuser-Liste. Nicht löschbar, nicht umbenennbar, kein
 * Filter-Editor; `itemIds` bleibt leer (Inhalt kommt aus den Häusern).
 */
export function buildMyHousesList(): WorldList {
  return JSON.parse(defaults().myHouses) as WorldList;
}

/** Drei Beispiel-Filter beim ersten Öffnen. Nutzer kann sie löschen oder anpassen. */
export function buildExampleFilters(): WorldFilter[] {
  return JSON.parse(defaults().examples) as WorldFilter[];
}

// ── Form-Prüfung an der Tür ──────────────────────────────────────────────────

/** Ein Filter-Satz in sauberer Form — oder `null`, wenn er keiner ist. */
export function normalizeFilter(raw: unknown): WorldFilter | null {
  return parsed<WorldFilter>(storeAsk<string | null>({ q: "normalizeFilter", ...recordArgs(raw) }));
}

/** Wie {@link normalizeFilter}, für einen Listen-Satz. */
export function normalizeList(raw: unknown): WorldList | null {
  return parsed<WorldList>(storeAsk<string | null>({ q: "normalizeList", ...recordArgs(raw) }));
}

// ── Filter-Listen ────────────────────────────────────────────────────────────

/** Liest die Filter; fehlende Töne alter Sätze werden nachgetragen (ohne Ereignis). */
export function listFilters(): WorldFilter[] {
  return JSON.parse(storeAct<string>({ op: "filters" })) as WorldFilter[];
}

/** True, wenn die lokale Liste durch diesen Aufruf verändert wurde. */
export function internalSaveFilter(incoming: WorldFilter): boolean {
  return storeAct<boolean>({ op: "saveFilterIn", ...recordArgs(incoming) });
}

export function internalRemoveFilter(filterId: string, deletedAtMs?: number): boolean {
  return storeAct<boolean>({ op: "removeFilterIn", id: filterId, deletedAtMs });
}

// ── Listen-Listen ────────────────────────────────────────────────────────────

/** Die Listen; beide eingebaute Listen entstehen beim Lesen, wenn sie fehlen. */
export function listLists(): WorldList[] {
  return JSON.parse(storeAct<string>({ op: "lists" })) as WorldList[];
}

export function findForLaterList(): WorldList {
  return JSON.parse(storeAct<string>({ op: "forLater" })) as WorldList;
}

export function internalSaveList(incoming: WorldList): boolean {
  return storeAct<boolean>({ op: "saveListIn", ...recordArgs(incoming) });
}

export function internalRemoveList(listId: string, deletedAtMs?: number): boolean {
  return storeAct<boolean>({ op: "removeListIn", id: listId, deletedAtMs });
}

/**
 * Item zur Liste hinzufügen (Idempotent — keine Doppel). Gibt den neuen Stand
 * zum Weiterreichen an die anderen Geräte zurück — `null`, wenn es die Liste
 * nicht gibt oder der Speicher ihn nicht annahm (1409g): dann wird auch
 * nichts gesendet.
 */
export function addItemToList(listId: string, itemId: string): WorldList | null {
  return parsed<WorldList>(storeAct<string | null>({ op: "addItem", listId, itemId }));
}

/** Gegenstück zu {@link addItemToList}; `null` heisst auch hier: nicht abgelegt. */
export function removeItemFromList(listId: string, itemId: string): WorldList | null {
  return parsed<WorldList>(storeAct<string | null>({ op: "removeItem", listId, itemId }));
}

// ── Gesehen-Status ───────────────────────────────────────────────────────────

/** Die Gesehen-Vermerke; abgelaufene (180 Tage) fallen weg. */
export function listSeen(): WorldSeenRecord[] {
  return JSON.parse(storeAsk<string>({ q: "seen" })) as WorldSeenRecord[];
}

/** Die gesehenen Item-IDs als Menge — einmal je Darstellung lesen, nicht je Item. */
export function seenIdSet(): Set<string> {
  return new Set(listSeen().map((r) => r.itemId));
}

export function isSeen(itemId: string): boolean {
  return listSeen().some((r) => r.itemId === itemId);
}

export function internalSaveSeen(incoming: WorldSeenRecord): boolean {
  return storeAct<boolean>({ op: "saveSeenIn", ...recordArgs(incoming) });
}

export function internalRemoveSeen(itemId: string, deletedAtMs?: number): boolean {
  return storeAct<boolean>({ op: "removeSeenIn", id: itemId, deletedAtMs });
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function loadWorldSettings(): WorldSettings {
  return JSON.parse(storeAsk<string>({ q: "settings" })) as WorldSettings;
}

export function internalSaveSettings(incoming: WorldSettings): boolean {
  return storeAct<boolean>({ op: "saveSettingsIn", ...recordArgs(incoming) });
}

// ── Wrapper für Aufruf aus der UI (mit Auto-Stamp) ───────────────────────────

// Die Wrapper geben den abgelegten Stand zum Weiterreichen an die anderen
// Geräte zurück — `null`, wenn der Speicher ihn nicht annahm (1409g): dann
// wird auch nichts gesendet. Der Stempel liegt strikt über dem bisherigen.

export function saveFilter(filter: WorldFilter): WorldFilter | null {
  return parsed<WorldFilter>(storeAct<string | null>({ op: "saveFilter", ...recordArgs(filter) }));
}

export function removeFilter(filterId: string): void {
  internalRemoveFilter(filterId);
}

/**
 * Speichert, was der Listen-Editor einstellt (Name, Symbol, Sortierung …). Die
 * Einträge fasst der Editor nicht an: bei einer bestehenden Liste bleiben die
 * abgelegten stehen.
 */
export function saveList(list: WorldList): WorldList | null {
  return parsed<WorldList>(storeAct<string | null>({ op: "saveList", ...recordArgs(list) }));
}

export function removeList(listId: string): void {
  internalRemoveList(listId);
}

/**
 * Als gesehen markieren. Gibt den abgelegten Vermerk zurück — DENSELBEN, der an
 * die anderen Geräte geht, nicht einen zweiten mit eigener Uhrzeit.
 */
export function markSeen(itemId: string): WorldSeenRecord | null {
  return parsed<WorldSeenRecord>(storeAct<string | null>({ op: "markSeen", itemId }));
}

/** `true`, wenn der Vermerk hier entfernt wurde. */
export function unmarkSeen(itemId: string): boolean {
  return internalRemoveSeen(itemId);
}

/**
 * Gibt den abgelegten Stand zurück, `null` wenn der Speicher ihn nicht annahm.
 * `startEntityId` mit explizitem `undefined` im Patch ist der Reset auf
 * Default ("Aus — zeige erst die Auswahl") — die Glieder-Namen reisen mit.
 */
export function saveSettings(patch: Partial<WorldSettings>): WorldSettings | null {
  return parsed<WorldSettings>(storeAct<string | null>({ op: "saveSettings", ...recordArgs(patch, "patch") }));
}

// ── First-Run-Setup ──────────────────────────────────────────────────────────

/**
 * Beim ersten Öffnen die drei Beispiel-Filter + die eingebauten Listen (Für
 * später, Meine Häuser) anlegen. Idempotent über den
 * `aregoland_world_seeded_v1`-Marker.
 */
export function ensureWorldSeeded(): void {
  storeAct<null>({ op: "seed" });
}
