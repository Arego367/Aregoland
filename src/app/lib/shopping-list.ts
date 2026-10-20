/**
 * Einkaufsliste (5.62) — EINE Liste, gemeinsamer Zustand, gespeist aus dem
 * Essensplan (5.61) UND von Hand pflegbar.
 *
 * Zwei Quellen in einer Liste (`ShoppingItem.origin`):
 * - `manual` — von Hand getippt (Klopapier). Bleibt IMMER stehen.
 * - `recipe` — aus dem Essensplan projiziert. Wird bei jeder Neuberechnung
 *   (`reconcileFromMealPlan`) neu bestimmt. Weil jeder Eintrag weiß, woher er
 *   kam, löscht die Neuberechnung das von Hand Getippte nie.
 *
 * Modell-Entscheidungen (aus 794/807):
 * - „Laden" ist eine Eigenschaft des Eintrags; die Ansicht gruppiert selbst
 *   danach (`groupByStore`), leeres Laden-Feld = „egal"-Fach.
 * - Menge ist optionaler Freitext, keine Mengen-Rechnerei.
 * - Steht ein Rezept mehrfach in der Woche, trägt die Zeile den Hinweis
 *   „für 3x Spaghetti einkaufen" (`recipeRefs` mit Zähler). Dieselbe Zutat aus
 *   zwei Rezepten bleibt EINE Zeile (Dedupe über `key` = normalisierter Name).
 * - Vorrats-Haken „hab ich immer da" (`pantry`): diese Zutat-Namen kommen nie
 *   auf die Liste (sonst landen Salz/Öl/Mehl jede Woche drauf).
 * - Doppelkauf: `boughtBy` hält einen „gekauft"-Vermerk PRO Person; haken zwei
 *   dasselbe ab, überleben beide Namen (Vereinigungs-Merge), und die Ansicht
 *   zeigt „Doppelkauf?".
 *
 * Gekauft + Löschen (step-f #4): der Kauf-Haken hebt `updatedAt` NICHT — er hat
 * seinen eigenen Anker (`boughtBy[].at`, Vereinigungs-Merge). Sonst gewann ein
 * Haken um t2 per LWW gegen eine Löschung um t1 auf einem anderen Gerät und belebte
 * den Eintrag wieder. Ein manueller Eintrag bleibt gelöscht, sobald eine Seite ihn
 * gelöscht hat (es gibt kein Wieder-Aufnehmen eines manuellen Eintrags).
 *
 * „Erledigtes aufräumen" (`clearBoughtItems`) vermerkt `clearedAt`: die
 * Neuberechnung belebt eine weggeräumte Rezept-Zeile nur, wenn danach ein Essen
 * geplant wurde, das die Zutat braucht.
 *
 * Speicher/Sync: DREI Töpfe am gemeinsamen Daten-Verteiler (sync-engine.ts) für
 * die EIGENEN Geräte — die Einträge (`aregoland_shopping_items`, feld-bewusster
 * Merge), die Vorrats-Namen (`aregoland_shopping_pantry`, LWW) und der Haushalts-
 * Roster (`aregoland_shopping_members`, LWW). Der feld-bewusste Merge
 * (`mergeShoppingItem`/`mergeBought`) ist so gebaut, dass er zwei unabhängige
 * „gekauft"-Haken NICHT verschluckt.
 *
 * Teilen mit dem HAUSHALT (kontakt-basiert, 11.19-Weg): zusätzlich zum Eigen-
 * Geräte-Abgleich reist bei jeder lokalen Änderung die ganze Liste als
 * `shopping_list_post`-Paket P2P an die Roster-Mitglieder-Geräte
 * (`announceShoppingList` → Fanout-Hook → `manager.sendShoppingList`, Pending-
 * Outbox + inhaltsfreier Weckruf bei offline, Nachliefern beim Wiederverbinden).
 * Der Empfang (`applyReceivedShoppingList`) merged pro Eintrag per LWW/Union und
 * spiegelt das Ergebnis über `syncUpsert` auf die eigenen Zweitgeräte (wie
 * `family-round`). Der Roster verbreitet sich selbst (reist im Paket mit,
 * Vereinigungs-Merge). Rein P2P, kein Server, kein Index, kein Puffer.
 */

import { NO_NAME, wireName, type ShareableName } from "@/app/lib/shareable-name";
import type {
  ShoppingItem,
  ShoppingItemOrigin,
  ShoppingBought,
  ShoppingMember,
  ShoppingListPayload,
  MealPlanEntry,
  Recipe,
} from "@/app/types";
import { loadMealPlan } from "@/app/lib/meal-plan";
import { loadRecipes } from "@/app/lib/recipes";
import { cookingShopsIngredients } from "@/app/lib/day-layout";
import { loadIdentity } from "@/app/auth/identity";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { ownShareableName, ownShareableNameAs } from "@/app/lib/app-helpers";
import { shoppingPayloadWithOwnNameGated } from "@/app/lib/own-name-gate";
import { readIdentityKeys } from "@/app/lib/identities/keys";
import {
  definePot,
  registerSyncPot,
  registerJsonArrayPot,
  syncUpsert,
  syncRemove,
} from "@/app/lib/sync-engine";
import { dropLocal, listLocalKeys, readLocalList, writeLocal, writeLocalList, localKey, localKeyFamily } from "@/app/lib/local-store";

export const SHOPPING_ITEMS_KEY = localKey("aregoland_shopping_items", { travels: "pot", pot: "shopping_item" });
export const SHOPPING_PANTRY_KEY = localKey("aregoland_shopping_pantry", { travels: "pot", pot: "shopping_pantry" });
export const SHOPPING_MEMBERS_KEY = localKey("aregoland_shopping_members", { travels: "pot", pot: "shopping_member" });

/** Topf-Marken am Verteiler (zugleich Lösch-Notiz-Töpfe). */
export const POT_SHOPPING_ITEM = definePot<ShoppingItem>("shopping_item");
export const POT_SHOPPING_PANTRY = definePot<PantryEntry>("shopping_pantry");
export const POT_SHOPPING_MEMBER = definePot<ShoppingMember>("shopping_member");

/**
 * 3301 (H5c, rule A — CEO 3301bh): a profile keeps ITS OWN household list
 * beside the page's — its roster, items and pantry under its own keys, sent to
 * its roster as the profile. One list per own identity: merged into the
 * page's, one roster would hold the page and the profile and link them.
 * `scope` is the identity id (`null`/absent = the page, as before).
 *
 * To the person's other devices a profile's lists travel in three pots of
 * their own, each entry tagged with its identity (`<identityId>|<id>`) — the
 * same ids may stand in the page's list (recipe rows have fixed ids), and the
 * tag is what keeps a hidden identity's list home (`hidden-identities.ts`).
 */
const SHOPPING_ITEMS_ID_PREFIX = "aregoland_shopping_items_id_";
const SHOPPING_PANTRY_ID_PREFIX = "aregoland_shopping_pantry_id_";
const SHOPPING_MEMBERS_ID_PREFIX = "aregoland_shopping_members_id_";
const itemsIdKey = localKeyFamily(SHOPPING_ITEMS_ID_PREFIX, { travels: "pot", pot: "shopping_item_identity" });
const pantryIdKey = localKeyFamily(SHOPPING_PANTRY_ID_PREFIX, { travels: "pot", pot: "shopping_pantry_identity" });
const membersIdKey = localKeyFamily(SHOPPING_MEMBERS_ID_PREFIX, { travels: "pot", pot: "shopping_member_identity" });

/** An entry of a profile's list on the way to the person's other devices. */
interface IdentityShoppingEntry<T> {
  /** `<identityId>|<id of the entry>`. */
  key: string;
  identityId: string;
  entry: T;
  updatedAt: string;
}
const POT_SHOPPING_ITEM_ID = definePot<IdentityShoppingEntry<ShoppingItem>>("shopping_item_identity");
const POT_SHOPPING_PANTRY_ID = definePot<IdentityShoppingEntry<PantryEntry>>("shopping_pantry_identity");
const POT_SHOPPING_MEMBER_ID = definePot<IdentityShoppingEntry<ShoppingMember>>("shopping_member_identity");

/** A list's scope: `null` = the page's list, else a further identity's id. */
export type ShoppingScope = string | null | undefined;

function itemsKeyOf(scope: ShoppingScope) { return scope ? itemsIdKey(scope) : SHOPPING_ITEMS_KEY; }
function pantryKeyOf(scope: ShoppingScope) { return scope ? pantryIdKey(scope) : SHOPPING_PANTRY_KEY; }
function membersKeyOf(scope: ShoppingScope) { return scope ? membersIdKey(scope) : SHOPPING_MEMBERS_KEY; }

function wrap<T>(scope: string, id: string, entry: T, updatedAt: string): IdentityShoppingEntry<T> {
  return { key: `${scope}|${id}`, identityId: scope, entry, updatedAt };
}
/** Mirror a stored item to the person's other devices (its own pot per scope). */
function syncItem(item: ShoppingItem, scope: ShoppingScope): void {
  if (scope) syncUpsert(POT_SHOPPING_ITEM_ID, wrap(scope, item.id, item, shoppingItemChangedAt(item)));
  else syncUpsert(POT_SHOPPING_ITEM, item);
}
function syncPantry(entry: PantryEntry, scope: ShoppingScope): void {
  if (scope) syncUpsert(POT_SHOPPING_PANTRY_ID, wrap(scope, entry.id, entry, entry.updatedAt ?? ""));
  else syncUpsert(POT_SHOPPING_PANTRY, entry);
}
function syncPantryRemove(key: string, scope: ShoppingScope): void {
  if (scope) syncRemove(POT_SHOPPING_PANTRY_ID, `${scope}|${key}`);
  else syncRemove(POT_SHOPPING_PANTRY, key);
}
function syncMember(m: ShoppingMember, scope: ShoppingScope): void {
  if (scope) syncUpsert(POT_SHOPPING_MEMBER_ID, wrap(scope, m.deviceId, m, m.updatedAt ?? ""));
  else syncUpsert(POT_SHOPPING_MEMBER, m);
}

/** The further identities that have a list on this device (their ids). */
export function listShoppingScopes(): string[] {
  const ids = new Set<string>();
  for (const prefix of [SHOPPING_ITEMS_ID_PREFIX, SHOPPING_MEMBERS_ID_PREFIX]) {
    for (const k of listLocalKeys(prefix)) ids.add(k.slice(prefix.length));
  }
  ids.delete("");
  return [...ids].sort();
}

/** UI-Reaktivitäts-Event — feuert bei jeder lokalen Änderung (Einträge/Vorrat/Roster). */
export const SHOPPING_CHANGED_EVENT = "aregoland-shopping-changed";

/** Fanout-Event: eine lokale Änderung an die Haushalts-Mitglieder-Geräte fächern. */
export const SHOPPING_SEND_EVENT = "aregoland-send-shopping-list";

/** Deckel für aufbewahrte Grabsteine (`removed`), damit die Liste nicht unbegrenzt wächst. */
const REMOVED_CAP = 300;

/** Ein Vorrats-Eintrag („hab ich immer da"): `id` = normalisierter Name (Dedupe-Schlüssel). */
export interface PantryEntry {
  id: string;
  /** Anzeige-Name (Schreibweise), z.B. „Salz". */
  name: string;
  /**
   * Kochen › Vorräte (0.1.106): `full` („da") never goes onto the list, `low`
   * („knapp") is only a note, `empty` („leer") was put onto the list. Missing =
   * `full` — what „Immer im Vorrat" stored before Vorräte existed.
   */
  state?: PantryState;
  /** Last-Write-Wins-Anker. */
  updatedAt?: string;
}

export type PantryState = "full" | "low" | "empty";

export function pantryStateOf(entry: PantryEntry): PantryState {
  return entry.state === "low" || entry.state === "empty" ? entry.state : "full";
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Eigene Geräte-ID (leer, solange keine Identität geladen ist) — in einer Profil-Liste die des Profils (3301). */
function myDeviceId(scope?: ShoppingScope): string {
  if (scope) return readIdentityKeys(scope)?.deviceId ?? "";
  return loadIdentity()?.deviceId ?? "";
}

/** 3301 (H5c): my device id in a list — the profile's in a profile's list ('' without its keys here). */
export function shoppingSelfId(scope?: ShoppingScope): string {
  return myDeviceId(scope);
}

/** Lokales Kalenderdatum als ISO `YYYY-MM-DD` — Projektions-Grenze „heute und später". */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Normalisierter Dedupe-Schlüssel einer Zutat: getrimmt, Groß/Klein egal. */
export function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

/** Deterministische ID einer Rezept-Zeile aus ihrem Schlüssel — stabil über Neuberechnung + Geräte. */
function recipeItemId(key: string): string {
  return `r:${key}`;
}

function rid(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function notify(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SHOPPING_CHANGED_EVENT));
  }
}

// ── Speicher (Einträge) ───────────────────────────────────────────────────────

export function loadShoppingItems(scope?: ShoppingScope): ShoppingItem[] {
  // Ueber `readLocalList`, nicht direkt am `localStorage` (1409n): sonst sieht der
  // Mensch auf seinem Schirm einen anderen Bestand als den, den der Geraete-
  // Abgleich anbietet — der liest denselben Schluessel seit 1445 ueber das
  // Nachhol-Brett mit.
  return readLocalList<ShoppingItem>(itemsKeyOf(scope));
}

/**
 * Grabsteine (`removed`) deckeln: die neuesten `REMOVED_CAP` bleiben (Schutz gegen
 * Wiederbeleben durch einen Nachzügler), ältere fliegen raus, damit die Liste nicht
 * unbegrenzt wächst. Lebende Einträge bleiben immer.
 */
function pruneRemoved(items: ShoppingItem[]): ShoppingItem[] {
  const removed = items.filter((i) => i.removed);
  if (removed.length <= REMOVED_CAP) return items;
  const drop = new Set(
    removed
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .slice(REMOVED_CAP)
      .map((i) => i.id),
  );
  return items.filter((i) => !drop.has(i.id));
}

/**
 * Ablegen — `false` heisst, die Liste liegt NICHT so da (1409e).
 *
 * Jeder Aufrufer liest das Ergebnis, BEVOR er spiegelt oder ankuendigt: nach dem
 * geschluckten Schreibvorgang ging `announceShoppingList()` P2P an die anderen
 * Menschen, und der Eintrag stand bei allen ausser bei mir.
 *
 * `notify()` feuert trotzdem: seine Hoerer lesen mit `loadShoppingItems()` nach
 * und sehen damit den wahren Bestand — genau das Richtige, wenn nichts abgelegt
 * wurde.
 */
function saveShoppingItems(items: ShoppingItem[], scope?: ShoppingScope): boolean {
  const written = writeLocal(itemsKeyOf(scope), JSON.stringify(pruneRemoved(items)));
  notify();
  return written;
}

// ── Speicher (Vorrat) ─────────────────────────────────────────────────────────

export function loadPantry(scope?: ShoppingScope): PantryEntry[] {
  return readLocalList<PantryEntry>(pantryKeyOf(scope));
}

/** Ablegen — `false` heisst, der Vorrat liegt NICHT so da (1409e). */
function savePantry(entries: PantryEntry[], scope?: ShoppingScope): boolean {
  const written = writeLocal(pantryKeyOf(scope), JSON.stringify(entries));
  notify();
  return written;
}

// ── Merge (geteilt von Verteiler-Empfang UND späterem Haushalts-Teilen) ───────

/**
 * Vereinigt zwei „gekauft"-Vermerk-Listen: pro `deviceId` gewinnt der neueste
 * (`at`) — so überleben zwei unabhängige Haken verschiedener Personen (beide
 * bleiben, weil verschiedene `deviceId`) und ein Zurücknehmen setzt sich per LWW
 * durch, ohne ein älteres `bought:true` desselben Geräts wiederzubeleben.
 */
export function mergeBought(a: ShoppingBought[], b: ShoppingBought[]): ShoppingBought[] {
  const byDevice = new Map<string, ShoppingBought>();
  for (const x of a ?? []) if (x && x.deviceId) byDevice.set(x.deviceId, x);
  for (const x of b ?? []) {
    if (!x || !x.deviceId) continue;
    const cur = byDevice.get(x.deviceId);
    if (!cur || (x.at ?? "") > (cur.at ?? "")) byDevice.set(x.deviceId, x);
  }
  return Array.from(byDevice.values());
}

/**
 * Merge eines eingehenden Eintrags gegen den lokalen Stand: die skalaren Felder
 * (Name/Laden/Menge/recipeRefs/removed) folgen Last-Write-Wins über `updatedAt`,
 * `boughtBy` wird IMMER vereinigt (`mergeBought`) — sonst würde ein LWW-Sieger
 * den Kauf-Vermerk der Gegenseite verschlucken und der Doppelkauf-Hinweis nie
 * feuern.
 *
 * Löschen gewinnt beim MANUELLEN Eintrag immer: er kann nicht wieder aufgenommen
 * werden, ein „lebender" Stand mit neuerem `updatedAt` ist also nie ein gewolltes
 * Zurückholen, sondern ein Nachzügler (Name geändert, bei älteren Geräten auch ein
 * Haken). Eine Rezept-Zeile darf dagegen legitim wiederbelebt werden (die
 * Neuberechnung) — dort bleibt es beim LWW. `clearedAt` wandert nur vorwärts.
 */
export function mergeShoppingItem(local: ShoppingItem, incoming: ShoppingItem): ShoppingItem {
  const base = (incoming.updatedAt ?? "") > (local.updatedAt ?? "") ? incoming : local;
  const merged: ShoppingItem = { ...base, boughtBy: mergeBought(local.boughtBy ?? [], incoming.boughtBy ?? []) };
  const clearedAt = laterOf(local.clearedAt, incoming.clearedAt);
  if (clearedAt) merged.clearedAt = clearedAt;
  const manual = local.origin !== "recipe" || incoming.origin !== "recipe";
  if (manual && (local.removed || incoming.removed)) merged.removed = true;
  return merged;
}

function laterOf(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b || undefined;
  if (!b) return a;
  return a >= b ? a : b;
}

/**
 * Jüngster Änderungs-Zeitpunkt eines Eintrags ÜBER ALLE Anker — `updatedAt` der
 * skalaren Felder UND die Kauf-Haken (`boughtBy[].at`). Für den Verteiler
 * (Historie, Nest, Wiederherstellungs-Angebot): ein Haken ist eine Änderung, auch
 * wenn er `updatedAt` nicht mehr hebt. Der Merge selbst bleibt bei
 * {@link mergeShoppingItem}.
 */
export function shoppingItemChangedAt(item: ShoppingItem): string {
  let at = String(item.updatedAt ?? "");
  for (const b of item.boughtBy ?? []) if (b && typeof b.at === "string" && b.at > at) at = b.at;
  return at;
}

// ── CRUD (manuelle Einträge + Kauf-Haken) ─────────────────────────────────────

/** Manuellen Eintrag anlegen (Klopapier). Leerer Name → kein Eintrag. */
export function addManualItem(input: {
  name: string;
  store?: string;
  amount?: string;
}, scope?: ShoppingScope): ShoppingItem | undefined {
  const name = input.name.trim();
  if (!name) return undefined;
  const items = loadShoppingItems(scope);
  const item: ShoppingItem = {
    id: `m:${rid()}`,
    key: normalizeName(name),
    name,
    store: input.store?.trim() || undefined,
    amount: input.amount?.trim() || undefined,
    origin: "manual",
    boughtBy: [],
    updatedAt: nowIso(),
  };
  items.push(item);
  // Erst ablegen, dann spiegeln und ankuendigen (1409e).
  if (!saveShoppingItems(items, scope)) return undefined;
  syncItem(item, scope);
  announceShoppingList({ scope });
  return item;
}

/** Skalare Felder eines Eintrags ändern (Name/Laden/Menge). `boughtBy`/`origin` bleiben. */
export function updateItem(
  id: string,
  patch: { name?: string; store?: string; amount?: string },
  scope?: ShoppingScope,
): ShoppingItem | undefined {
  const items = loadShoppingItems(scope);
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0) return undefined;
  const cur = items[idx];
  const name = patch.name !== undefined ? patch.name.trim() : cur.name;
  if (patch.name !== undefined && !name) return cur; // leeren Namen nicht zulassen
  const next: ShoppingItem = {
    ...cur,
    name,
    key: patch.name !== undefined ? normalizeName(name) : cur.key,
    store: patch.store !== undefined ? patch.store.trim() || undefined : cur.store,
    amount: patch.amount !== undefined ? patch.amount.trim() || undefined : cur.amount,
    updatedAt: nowIso(),
  };
  items[idx] = next;
  if (!saveShoppingItems(items, scope)) return cur; // nichts abgelegt ⇒ nichts geaendert
  syncItem(next, scope);
  announceShoppingList({ scope });
  return next;
}

/**
 * Eintrag löschen — als `removed`-Grabstein (LWW), NICHT hart entfernt: nur so
 * reist die Löschung im ganzen-Listen-Paket an den Haushalt (Fehlen ≠ Löschen bei
 * Vereinigungs-Merge) und ein Nachzügler belebt den Eintrag nicht wieder. Der
 * Grabstein spiegelt sich per `syncUpsert` auch auf die eigenen Zweitgeräte; die
 * Ansicht (`groupByStore`) filtert `removed` heraus.
 */
export function removeItem(id: string, scope?: ShoppingScope): void {
  const items = loadShoppingItems(scope);
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0 || items[idx].removed) return;
  const next: ShoppingItem = { ...items[idx], removed: true, updatedAt: nowIso() };
  items[idx] = next;
  if (!saveShoppingItems(items, scope)) return;
  syncItem(next, scope);
  announceShoppingList({ scope });
}

/**
 * „Gekauft"-Haken einer Person setzen/zurücknehmen. Der Vermerk wird PRO Person
 * gehalten (`mergeBought`), damit zwei Haken den Doppelkauf zeigen können.
 */
export function setBought(
  id: string,
  who: { deviceId: string; name: ShareableName },
  bought: boolean,
  scope?: ShoppingScope,
): ShoppingItem | undefined {
  const items = loadShoppingItems(scope);
  const idx = items.findIndex((x) => x.id === id);
  if (idx < 0) return undefined;
  const cur = items[idx];
  // `at` ist der Pro-Gerät-LWW-Anker; er muss STRIKT über dem eigenen letzten
  // Vermerk liegen, sonst verschluckt ein schnelles Zurücknehmen im selben
  // Millisekunden-Fenster die Änderung (lokal wie beim Fern-Merge über `at`).
  const prev = (cur.boughtBy ?? []).find((b) => b.deviceId === who.deviceId);
  let at = nowIso();
  if (prev && prev.at >= at) {
    at = new Date(Date.parse(prev.at) + 1).toISOString();
  }
  const mark: ShoppingBought = {
    deviceId: who.deviceId,
    name: who.name,
    at,
    bought,
  };
  // `updatedAt` bleibt stehen (step-f #4): der Haken hat seinen eigenen Anker
  // (`at`). Hob er `updatedAt`, gewann er per LWW gegen eine Löschung auf einem
  // anderen Gerät und holte den Eintrag zurück.
  const next: ShoppingItem = {
    ...cur,
    boughtBy: mergeBought(cur.boughtBy ?? [], [mark]),
  };
  items[idx] = next;
  if (!saveShoppingItems(items, scope)) return cur;
  syncItem(next, scope);
  announceShoppingList({ scope });
  return next;
}

/**
 * „Erledigtes aufräumen": alle gekauften, noch sichtbaren Einträge in EINEM Zug als
 * Grabstein wegräumen und `clearedAt` vermerken. Der Vermerk hält eine Rezept-Zeile
 * draußen, solange der Essensplan sie nur für schon geplante Essen braucht — die
 * Neuberechnung holt sie erst für ein danach geplantes Essen zurück. Liefert die
 * Zahl der weggeräumten Einträge; 0 auch, wenn nichts abgelegt werden konnte.
 */
export function clearBoughtItems(scope?: ShoppingScope): number {
  const items = loadShoppingItems(scope);
  const now = nowIso();
  const toSync: ShoppingItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.removed || !isBought(it)) continue;
    const next: ShoppingItem = { ...it, removed: true, clearedAt: now, updatedAt: now };
    items[i] = next;
    toSync.push(next);
  }
  if (toSync.length === 0) return 0;
  if (!saveShoppingItems(items, scope)) return 0;
  for (const it of toSync) syncItem(it, scope);
  announceShoppingList({ scope });
  return toSync.length;
}

// ── Vorrat („hab ich immer da") ───────────────────────────────────────────────

/** Ist dieser (normalisierte) Zutat-Schlüssel als Vorrat markiert? */
export function isInPantry(key: string, scope?: ShoppingScope): boolean {
  return loadPantry(scope).some((p) => p.id === key);
}

/** Is this ingredient „da" in Vorräte — the one state that keeps it off the list? */
export function isStocked(key: string, scope?: ShoppingScope): boolean {
  return loadPantry(scope).some((p) => p.id === key && pantryStateOf(p) === "full");
}

/**
 * Set a Vorrat's state (adds it when new). `false` = not stored. Setting
 * „leer" does not touch the list here — the caller decides (it depends on the
 * Alltag option).
 */
export function setPantryState(name: string, state: PantryState, scope?: ShoppingScope): boolean {
  const key = normalizeName(name);
  if (!key) return false;
  const p = loadPantry(scope);
  const idx = p.findIndex((x) => x.id === key);
  const entry: PantryEntry = { id: key, name: idx >= 0 ? p[idx].name : name.trim(), state, updatedAt: nowIso() };
  if (idx >= 0) p[idx] = entry;
  else p.push(entry);
  if (!savePantry(p, scope)) return false;
  syncPantry(entry, scope);
  return true;
}

/** Einen Namen in den Vorrat aufnehmen (kommt nie mehr auf die Liste). */
export function addToPantry(name: string, scope?: ShoppingScope): void {
  const key = normalizeName(name);
  if (!key) return;
  const p = loadPantry(scope);
  if (p.some((x) => x.id === key)) return;
  const entry: PantryEntry = { id: key, name: name.trim(), updatedAt: nowIso() };
  p.push(entry);
  if (!savePantry(p, scope)) return;
  syncPantry(entry, scope);
}

/** Einen Namen wieder aus dem Vorrat nehmen. */
export function removeFromPantry(key: string, scope?: ShoppingScope): void {
  const p = loadPantry(scope);
  const next = p.filter((x) => x.id !== key);
  if (next.length === p.length) return;
  if (!savePantry(next, scope)) return;
  syncPantryRemove(key, scope);
}

/**
 * Vorrats-Haken an einem Listen-Eintrag: „hab ich immer da" → Name in den Vorrat
 * (damit die Rezept-Projektion ihn künftig überspringt) UND den aktuellen
 * Eintrag entfernen.
 */
export function markAlwaysStocked(item: ShoppingItem, scope?: ShoppingScope): void {
  addToPantry(item.name, scope);
  removeItem(item.id, scope);
}

// ── Anzeige-Helfer ────────────────────────────────────────────────────────────

/** „Gekauft"-Vermerke, die aktuell auf gekauft stehen (Grabsteine gefiltert). */
export function buyers(item: ShoppingItem): ShoppingBought[] {
  return (item.boughtBy ?? []).filter((b) => b.bought);
}

/** Ist der Eintrag (von irgendwem) als gekauft markiert? */
export function isBought(item: ShoppingItem): boolean {
  return buyers(item).length > 0;
}

/** Doppelkauf: mindestens zwei VERSCHIEDENE Personen haben abgehakt. */
export function isDoubleBuy(item: ShoppingItem): boolean {
  const devices = new Set(buyers(item).map((b) => b.deviceId));
  return devices.size >= 2;
}

/** Eine nach Laden gruppierte Sicht. Leerer Laden („egal"-Fach) steht zuletzt. */
export interface ShoppingStoreGroup {
  /** Laden-Name; `""` = „egal"-Fach. */
  store: string;
  items: ShoppingItem[];
}

export function groupByStore(items: ShoppingItem[]): ShoppingStoreGroup[] {
  const map = new Map<string, ShoppingItem[]>();
  for (const it of items) {
    if (it.removed) continue;
    const store = (it.store ?? "").trim();
    const bucket = map.get(store);
    if (bucket) bucket.push(it);
    else map.set(store, [it]);
  }
  const stores = Array.from(map.keys()).sort((a, b) => {
    if (a === "") return 1; // „egal"-Fach ans Ende
    if (b === "") return -1;
    return a.localeCompare(b);
  });
  return stores.map((s) => ({ store: s, items: map.get(s)! }));
}

// ── Projektion aus dem Essensplan ─────────────────────────────────────────────

interface NeededIngredient {
  key: string;
  name: string;
  store?: string;
  amount?: string;
  recipeRefs: { recipeName: string; count: number }[];
  /** Jüngster Anlege-Zeitpunkt der Essen, die diese Zutat brauchen (gegen `clearedAt`). */
  plannedAt: string;
}

/**
 * Ermittelt die zu kaufenden Zutaten aus dem Essensplan: alle Essen ab `today`
 * (heute und später) mit auflösbarem Rezept, deren Zutaten gruppiert nach
 * normalisiertem Namen (dieselbe Zutat aus zwei Rezepten = EIN Eintrag). Der
 * Zähler je Rezept ist, wie oft das Rezept im Fenster geplant ist („für 3x
 * Spaghetti"). Vorrats-Namen werden übersprungen. Reiner Helfer (testbar).
 */
export function computeNeededIngredients(
  meals: MealPlanEntry[],
  recipes: Recipe[],
  pantry: Set<string>,
  today: string,
): NeededIngredient[] {
  const recipeById = new Map(recipes.map((r) => [r.id, r] as const));

  // Wie oft ist jedes Rezept ab heute geplant? + stabile Reihenfolge der Rezepte.
  const plannedCount = new Map<string, number>();
  // Wann wurde das jüngste dieser Essen angelegt? (`clearedAt`-Vergleich)
  const plannedAtOf = new Map<string, string>();
  const orderedRecipeIds: string[] = [];
  for (const m of meals) {
    if (m.date < today || !m.recipeId || !recipeById.has(m.recipeId)) continue;
    if (!plannedCount.has(m.recipeId)) orderedRecipeIds.push(m.recipeId);
    plannedCount.set(m.recipeId, (plannedCount.get(m.recipeId) ?? 0) + 1);
    const at = String(m.createdAt || m.updatedAt || "");
    if (at > (plannedAtOf.get(m.recipeId) ?? "")) plannedAtOf.set(m.recipeId, at);
  }

  const byKey = new Map<string, NeededIngredient>();
  for (const rid of orderedRecipeIds) {
    const recipe = recipeById.get(rid)!;
    const count = plannedCount.get(rid) ?? 0;
    const plannedAt = plannedAtOf.get(rid) ?? "";
    for (const ing of recipe.ingredients ?? []) {
      const nm = (ing.name ?? "").trim();
      if (!nm) continue;
      const key = normalizeName(nm);
      if (pantry.has(key)) continue; // Vorrat: hab ich immer da
      const thisStore = ing.store?.trim() || undefined;
      const thisAmount = ing.amount?.trim() || undefined;
      let ni = byKey.get(key);
      if (!ni) {
        ni = { key, name: nm, store: thisStore, amount: thisAmount, recipeRefs: [], plannedAt };
        byKey.set(key, ni);
      } else {
        if (plannedAt > ni.plannedAt) ni.plannedAt = plannedAt;
        if (!ni.store && thisStore) ni.store = thisStore;
        // Mehrdeutige Menge (zwei Rezepte, andere Angabe) → weglassen; der Zähler
        // trägt die „wie viel"-Info.
        if (ni.amount !== thisAmount) ni.amount = undefined;
      }
      const ref = ni.recipeRefs.find((r) => r.recipeName === recipe.name);
      if (ref) ref.count = count;
      else ni.recipeRefs.push({ recipeName: recipe.name, count });
    }
  }
  return Array.from(byKey.values());
}

/**
 * Rechnet die Rezept-Zeilen der Liste aus dem aktuellen Essensplan neu (löst die
 * Projektions-Kette Kochbuch → Essensplan → Einkaufsliste ein): fehlende Zeilen
 * anlegen, bestehende Rezept-Zeilen aktualisieren (Kauf-Zustand `boughtBy`
 * bleibt), nicht mehr benötigte Rezept-Zeilen als `removed`-Grabstein entfernen.
 * Eine per „Erledigtes aufräumen" weggeräumte Zeile (`clearedAt`) gilt nur als
 * benötigt, wenn ein Essen, das sie braucht, NACH dem Aufräumen angelegt wurde —
 * sonst käme das schon Gekaufte bei der nächsten Neuberechnung zurück.
 * Manuelle Einträge und bereits gekaufte Rezept-Zeilen bleiben unangetastet.
 * Idempotent: schreibt/sendet nur echte Änderungen (kein Sync-Lärm bei
 * unverändertem Plan).
 *
 * Haushalts-Eigentum (`projectedBy`): der eigene Essensplan ist NUR Autorität über
 * die selbst projizierten Zeilen. Die Rezept-Zeile eines ANDEREN Haushalts-
 * Mitglieds (empfangen, `projectedBy` ≠ ich) bleibt sichtbar und wird hier weder
 * aktualisiert noch entfernt — sonst löschte mein Neurechnen die Zutaten, die der
 * Essensplan eines Mitbewohners braucht. Sie verschwindet erst, wenn deren
 * Neurechnen sie zurücknimmt (Grabstein reist im Paket).
 */
export function reconcileFromMealPlan(): void {
  const items = loadShoppingItems();
  const meals = loadMealPlan();
  const recipes = loadRecipes();
  // Only „da" keeps an ingredient off the list; „knapp" and „leer" do not (0.1.106).
  const pantry = new Set(loadPantry().filter((p) => pantryStateOf(p) === "full").map((p) => p.id));
  const today = todayIso();
  // Weggeräumtes (`clearedAt`) zählt nur für danach geplante Essen als benötigt.
  const clearedAtById = new Map(items.filter((x) => x.clearedAt).map((x) => [x.id, x.clearedAt!] as const));
  // Einstellungen › Alltag › Kochen: without „Zutaten auf die Einkaufsliste" the
  // plan projects nothing, and the rows it projected before go.
  const planned = cookingShopsIngredients() ? meals : [];
  const needed = computeNeededIngredients(planned, recipes, pantry, today).filter((ni) => {
    const cleared = clearedAtById.get(recipeItemId(ni.key));
    return !cleared || ni.plannedAt > cleared;
  });
  const neededByKey = new Map(needed.map((n) => [n.key, n] as const));

  const me = myDeviceId();
  // Darf ICH diese Rezept-Zeile pflegen/entfernen? Ja, wenn ich sie projiziert
  // habe oder sie (noch) keinen Eigentümer trägt (eigene/Alt-Zeile).
  const ownedByMe = (it: ShoppingItem): boolean => !it.projectedBy || it.projectedBy === me;

  let changed = false;
  // Was gespiegelt werden SOLL — gesendet wird erst, wenn der Bestand wirklich
  // abgelegt ist (1409e). Vorher gingen die `syncUpsert`s mitten in der Schleife
  // raus, auch wenn das abschliessende Ablegen scheiterte.
  const toSync: ShoppingItem[] = [];
  const now = nowIso();

  // Rezept-Zeilen anlegen/aktualisieren.
  for (const ni of needed) {
    const id = recipeItemId(ni.key);
    const idx = items.findIndex((x) => x.id === id);
    const refsJson = JSON.stringify(ni.recipeRefs);
    if (idx < 0) {
      const item: ShoppingItem = {
        id,
        key: ni.key,
        name: ni.name,
        store: ni.store,
        amount: ni.amount,
        origin: "recipe",
        projectedBy: me || undefined,
        recipeRefs: ni.recipeRefs,
        boughtBy: [],
        updatedAt: now,
      };
      items.push(item);
      changed = true;
      toSync.push(item);
    } else {
      const cur = items[idx];
      // Fremd-Zeile eines anderen Mitglieds → normalerweise nicht anfassen, nur zeigen.
      // AUSNAHME: ist sie als Grabstein weg (der bisherige Eigentümer braucht sie nicht
      // mehr), ICH brauche die Zutat laut meinem Plan aber → adoptieren (wiederbeleben +
      // Eigentum übernehmen), sonst verschwindet eine von MIR benötigte Zutat spurlos.
      // Eine LEBENDE Fremd-Zeile bleibt beim Eigentümer (kein Eigentums-Pingpong).
      if (!ownedByMe(cur) && !cur.removed) continue;
      const dirty =
        cur.name !== ni.name ||
        cur.store !== ni.store ||
        cur.amount !== ni.amount ||
        cur.origin !== "recipe" ||
        cur.projectedBy !== (me || undefined) ||
        cur.removed === true ||
        JSON.stringify(cur.recipeRefs ?? []) !== refsJson;
      if (dirty) {
        const next: ShoppingItem = {
          ...cur,
          name: ni.name,
          key: ni.key,
          store: ni.store,
          amount: ni.amount,
          origin: "recipe",
          projectedBy: me || undefined,
          recipeRefs: ni.recipeRefs,
          removed: undefined,
          updatedAt: now,
        };
        // Weggeräumt und für ein NEUES Essen zurück: der alte Kauf gilt nicht für
        // dieses Essen — die Haken werden zurückgenommen (per Gerät, `at` strikt
        // darüber), sonst stünde die Zeile gleich wieder als gekauft da.
        if (cur.removed && cur.clearedAt) {
          next.boughtBy = (cur.boughtBy ?? []).map((b) => {
            if (!b.bought) return b;
            const at = b.at >= now ? new Date(Date.parse(b.at) + 1).toISOString() : now;
            return { ...b, bought: false, at };
          });
        }
        items[idx] = next;
        changed = true;
        toSync.push(next);
      }
    }
  }

  // Nicht mehr benötigte, SELBST projizierte Rezept-Zeilen als Grabstein wegräumen
  // — außer sie sind schon gekauft (die bleiben als Historie, bis der Nutzer sie
  // wegräumt).
  //
  // Schutz gegen den Voll-Abräumer auf einem noch-nicht-abgeglichenen Gerät: ist
  // der Essensplan komplett leer, kann das „Plan noch nicht angekommen" heißen
  // statt „alle Essen gelöscht". Dann NICHT entfernen (sonst wischt ein frisches
  // Gerät die Rezept-Zeilen überall weg). Sind Essen da, spiegelt das Fehlen einer
  // Zutat eine echte Änderung — dann räumen wir die eigenen Zeilen auf.
  if (meals.length > 0) {
    for (const it of items) {
      if (it.origin !== "recipe" || it.removed) continue;
      if (neededByKey.has(it.key)) continue;
      if (isBought(it)) continue;
      if (!ownedByMe(it)) continue;
      it.removed = true;
      it.updatedAt = now;
      changed = true;
      toSync.push(it);
    }
  }

  if (changed && saveShoppingItems(items)) {
    for (const it of toSync) syncUpsert(POT_SHOPPING_ITEM, it);
    // 3313: runs at app start, at midnight and on every meal-plan change — the
    // list is delivered, but nobody is woken for what nobody did right now.
    announceShoppingList({ silent: true });
  }
}

// ── Haushalts-Teilen (kontakt-basiert, selbst-verbreitender Roster) ───────────

function ownName(scope?: ShoppingScope): ShareableName {
  // Der Roster reist an jedes Haushalts-Gerät: der eigene Name ohne Platzhalter
  // und ohne rohe Kennung (0.1.60). In einer Profil-Liste der Spitzname (3301).
  return scope ? ownShareableNameAs(myDeviceId(scope)) : ownShareableName();
}

export function loadShoppingMembers(scope?: ShoppingScope): ShoppingMember[] {
  return readLocalList<ShoppingMember>(membersKeyOf(scope));
}

/** Ablegen — `false` heisst, der Roster liegt NICHT so da (1409e). */
function saveShoppingMembers(members: ShoppingMember[], scope?: ShoppingScope): boolean {
  const written = writeLocal(membersKeyOf(scope), JSON.stringify(members));
  notify();
  return written;
}

/** Aktive (nicht ausgetretene) Haushalts-Mitglieder. */
export function activeMembers(scope?: ShoppingScope): ShoppingMember[] {
  return loadShoppingMembers(scope).filter((m) => !m.removed);
}

/** Ist der Haushalt geteilt (mindestens ein anderes aktives Mitglied)? */
export function isHouseholdShared(scope?: ShoppingScope): boolean {
  const me = myDeviceId(scope);
  return activeMembers(scope).some((m) => m.deviceId && m.deviceId !== me);
}

/** Empfänger-Geräte fürs Fächern: aktive Mitglieder ohne mich. */
export function shoppingRecipientDevices(scope?: ShoppingScope): string[] {
  const me = myDeviceId(scope);
  return activeMembers(scope)
    .map((m) => m.deviceId)
    .filter((id) => id && id !== me);
}

/**
 * Vereinigungs-Merge zweier Roster: pro `deviceId` gewinnt der neuere
 * (`updatedAt`); `removed` bleibt als Grabstein (ein Austritt belebt sich nicht
 * wieder). Basis der Roster-Selbst-Verbreitung.
 */
export function mergeShoppingMembers(a: ShoppingMember[], b: ShoppingMember[]): ShoppingMember[] {
  const byId = new Map<string, ShoppingMember>();
  for (const m of a ?? []) if (m && m.deviceId) byId.set(m.deviceId, m);
  for (const m of b ?? []) {
    if (!m || !m.deviceId) continue;
    const cur = byId.get(m.deviceId);
    if (!cur || (m.updatedAt ?? "") > (cur.updatedAt ?? "")) byId.set(m.deviceId, m);
  }
  return Array.from(byId.values());
}

/**
 * Mich selbst als aktives Mitglied sicherstellen — der Roster trägt auch mich,
 * damit die anderen wissen, dass ich dazugehöre, und der „ich bin im eingehenden
 * Roster"-Bootstrap ({@link isShoppingSenderMember}) greift.
 */
function ensureSelfMember(members: ShoppingMember[], scope?: ShoppingScope): ShoppingMember[] {
  const me = myDeviceId(scope);
  if (!me) return members;
  const mine = members.find((m) => m.deviceId === me);
  if (mine && !mine.removed) return members;
  return mergeShoppingMembers(members, [{ deviceId: me, name: ownName(scope), updatedAt: nowIso() }]);
}

/** Einen Kontakt in den Haushalt aufnehmen (und mich selbst sicherstellen). */
export function addShoppingMember(deviceId: string, name: ShareableName, scope?: ShoppingScope): void {
  const id = deviceId.trim();
  if (!id || id === myDeviceId(scope)) return;
  const cur = loadShoppingMembers(scope).find((m) => m.deviceId === id);
  // `updatedAt` STRIKT über den bisherigen Eintrag heben — so schlägt ein erneutes
  // Aufnehmen einen (evtl. gleich-millisekunden-alten) Austritt-Grabstein sicher per
  // LWW, statt an einem `>`-Gleichstand hängenzubleiben.
  let at = nowIso();
  if (cur?.updatedAt && cur.updatedAt >= at) at = new Date(Date.parse(cur.updatedAt) + 1).toISOString();
  const entry: ShoppingMember = { deviceId: id, name: wireName(name.trim()) || cur?.name || NO_NAME, updatedAt: at };
  const members = ensureSelfMember(mergeShoppingMembers(loadShoppingMembers(scope), [entry]), scope);
  if (!saveShoppingMembers(members, scope)) return; // nichts abgelegt ⇒ nichts angekuendigt
  for (const m of members) syncMember(m, scope);
  announceShoppingList({ scope });
}

/**
 * Ein Mitglied entfernen bzw. selbst den Haushalt verlassen (Grabstein, LWW).
 * Das Paket geht bewusst an den Empfänger-Stand VOR dem Entfernen mit — so erfährt
 * auch das gerade entfernte Mitglied noch, dass es raus ist.
 */
export function removeShoppingMember(deviceId: string, scope?: ShoppingScope): void {
  const id = deviceId.trim();
  if (!id) return;
  const members = loadShoppingMembers(scope);
  const idx = members.findIndex((m) => m.deviceId === id);
  if (idx < 0 || members[idx].removed) return;
  const recipientsBefore = shoppingRecipientDevices(scope);
  members[idx] = { ...members[idx], removed: true, updatedAt: nowIso() };
  if (!saveShoppingMembers(members, scope)) return;
  syncMember(members[idx], scope);
  announceShoppingListTo(recipientsBefore, false, scope);
}

/** Ganze Nutzlast fürs Paket: alle Einträge (inkl. Grabsteine) + der ganze Roster. */
export function buildShoppingPayload(scope?: ShoppingScope): ShoppingListPayload {
  return { items: loadShoppingItems(scope), members: loadShoppingMembers(scope) };
}

/** Fächert die aktuelle Liste an die aktiven Haushalts-Mitglieder-Geräte. */
export function announceShoppingList(opts?: { silent?: boolean; scope?: ShoppingScope }): void {
  announceShoppingListTo(shoppingRecipientDevices(opts?.scope), opts?.silent === true, opts?.scope);
}

function announceShoppingListTo(recipientDeviceIds: string[], silent = false, scope?: ShoppingScope): void {
  if (typeof window === "undefined") return;
  const me = myDeviceId(scope);
  // 3301 (H5c): a profile's list without its keys here goes nowhere.
  if (scope && !me) return;
  const recipients = recipientDeviceIds.filter((id) => id && id !== me);
  if (recipients.length === 0) return;
  try {
    window.dispatchEvent(
      new CustomEvent(SHOPPING_SEND_EVENT, {
        // `fromDeviceId`: the list goes out as its own identity (3301 H5c).
        // 3005ai: the roster spreads itself to every member — my row and my
        // „gekauft" marks carry my name only if every member may see it.
        detail: {
          payload: shoppingPayloadWithOwnNameGated(buildShoppingPayload(scope), [...recipients, ...activeMembers(scope).map((m) => m.deviceId)]),
          recipientDeviceIds: recipients, fromDeviceId: me, ...(silent ? { silent: true } : {}),
        },
      }),
    );
  } catch {
    /* noop */
  }
}

function sanitizeBought(raw: unknown): ShoppingBought[] {
  if (!Array.isArray(raw)) return [];
  const out: ShoppingBought[] = [];
  for (const b of raw) {
    if (b && typeof b.deviceId === "string" && b.deviceId && typeof b.at === "string") {
      out.push({
        deviceId: b.deviceId,
        name: typeof b.name === "string" ? b.name : "",
        at: b.at,
        bought: b.bought === true,
      });
    }
  }
  return out;
}

/** Nur strukturell gültige Einträge übernehmen (Fremd-Paket-Schutz). */
function sanitizeItem(raw: any): ShoppingItem | null {
  if (!raw || typeof raw.id !== "string" || !raw.id || typeof raw.name !== "string") return null;
  const origin: ShoppingItemOrigin = raw.origin === "recipe" ? "recipe" : "manual";
  return {
    id: raw.id,
    key: typeof raw.key === "string" && raw.key ? raw.key : normalizeName(raw.name),
    name: raw.name,
    store: typeof raw.store === "string" && raw.store ? raw.store : undefined,
    amount: typeof raw.amount === "string" && raw.amount ? raw.amount : undefined,
    origin,
    projectedBy: typeof raw.projectedBy === "string" && raw.projectedBy ? raw.projectedBy : undefined,
    recipeRefs: Array.isArray(raw.recipeRefs)
      ? raw.recipeRefs
          .filter((r: any) => r && typeof r.recipeName === "string" && typeof r.count === "number")
          .map((r: any) => ({ recipeName: r.recipeName, count: r.count }))
      : undefined,
    boughtBy: sanitizeBought(raw.boughtBy),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : nowIso(),
    removed: raw.removed === true ? true : undefined,
    clearedAt: typeof raw.clearedAt === "string" && raw.clearedAt ? raw.clearedAt : undefined,
  };
}

function sanitizeMembers(raw: unknown): ShoppingMember[] {
  if (!Array.isArray(raw)) return [];
  const out: ShoppingMember[] = [];
  for (const m of raw) {
    if (m && typeof m.deviceId === "string" && m.deviceId && typeof m.updatedAt === "string") {
      out.push({
        deviceId: m.deviceId,
        name: typeof m.name === "string" ? m.name : "",
        updatedAt: m.updatedAt,
        removed: m.removed === true ? true : undefined,
      });
    }
  }
  return out;
}

/**
 * Absender-Mitglieds-Bindung fürs Empfangen: der Sender gehört entweder zum
 * KONTO eines Mitglieds in MEINEM Roster ODER (Bootstrap beim Dazukommen) der
 * eingehende Roster listet sowohl den Sender als auch MICH als aktives Mitglied
 * — d.h. ein bestätigter Kontakt hat mich in seinen Haushalt aufgenommen. So
 * schiebt kein Fremder eine Liste unter, und ein neues Mitglied kommt trotzdem
 * sauber rein.
 *
 * Das erste Bein rechnet konto-weit wie die Kreis-Geschwister (`isBringSenderMember`):
 * der Roster trägt nur das Gerät, von dem aus jemand aufgenommen wurde, und ein
 * Zweitgerät trägt sich nirgends selbst ein. Das Bootstrap-Bein bleibt
 * geräte-exakt — es steht auf einem mitgereisten Roster, nicht auf meinem.
 *
 * 2944f #1: DAS BOOTSTRAP-BEIN IST ENG. Vorher genügte ein mitgereister Roster
 * „[Absender, ich]" — jeder Kontakt (auch ein von mir entferntes Mitglied)
 * wurde damit aktives Mitglied und bekam meine ganze Liste. Jetzt:
 *  - nur, solange ich SELBST keinen Haushalt habe (`isHouseholdShared`) — wer
 *    schon einen hat, nimmt neue Mitglieder nur durch eigenes Aufnehmen auf;
 *  - nie von einem Konto, das ich in meinem Roster entfernt habe (Grabstein).
 * Dass nur Kontakte in den Roster kommen, sortiert der Empfangs-Zweig vorher.
 */
export function isShoppingSenderMember(senderDeviceId: string, incomingMembers: ShoppingMember[], scope?: ShoppingScope): boolean {
  if (!senderDeviceId) return false;
  const sameAccount = (m: ShoppingMember) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId);
  if (activeMembers(scope).some(sameAccount)) return true;
  if (loadShoppingMembers(scope).some((m) => m.removed && sameAccount(m))) return false;
  if (isHouseholdShared(scope)) return false;
  const me = myDeviceId(scope);
  const active = (incomingMembers ?? []).filter((m) => !m.removed).map((m) => m.deviceId);
  return !!me && active.includes(senderDeviceId) && active.includes(me);
}

/**
 * Ein empfangenes Haushalts-Paket übernehmen: Roster union-mergen; Einträge pro
 * Herkunft mergen — MANUELL voll-LWW + `boughtBy`-Union (`mergeShoppingItem`),
 * REZEPT übernehmen wenn neu, sonst NUR `boughtBy` vereinigen (Grabstein des
 * Eigentümers per LWW), weil die Rezept-Projektion Sache des Eigentümer-Geräts
 * bleibt ({@link reconcileFromMealPlan}). Jede Übernahme spiegelt sich per
 * `syncUpsert` auf die eigenen Zweitgeräte. KEIN Re-Announce (der Fanout passiert
 * nur bei LOKALEN Mutationen — sonst Endlos-Schleife). Liefert true bei Änderung.
 */
export function applyReceivedShoppingList(payload: unknown, _fromDeviceId?: string, scope?: ShoppingScope): boolean {
  const p = payload as Partial<ShoppingListPayload> | null;
  if (!p || typeof p !== "object") return false;
  let changed = false;

  if (Array.isArray(p.members)) {
    const local = loadShoppingMembers(scope);
    const localById = new Map(local.map((m) => [m.deviceId, m] as const));
    // Dauerhaftes Entfernen: ein LOKAL entferntes Mitglied wird durch ein eingehendes
    // Paket NICHT wiederbelebt — nur ein lokales erneutes Aufnehmen (`addShoppingMember`)
    // reaktiviert es. Sonst könnte sich ein aktiver Peer nach dem Entfernen einfach
    // zurück-announcen und bliebe unentfernbar.
    const merged = mergeShoppingMembers(local, sanitizeMembers(p.members)).map((m) => {
      const prev = localById.get(m.deviceId);
      return prev?.removed && !m.removed ? prev : m;
    });
    // Erst ablegen, dann auf die eigenen Zweitgeraete spiegeln (1409e).
    const membersToSync: ShoppingMember[] = [];
    for (const m of merged) {
      const prev = localById.get(m.deviceId);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(m)) membersToSync.push(m);
    }
    if (membersToSync.length && saveShoppingMembers(merged, scope)) {
      for (const m of membersToSync) syncMember(m, scope);
      changed = true;
    }
  }

  if (Array.isArray(p.items)) {
    const items = loadShoppingItems(scope);
    const itemsToSync: ShoppingItem[] = [];
    for (const raw of p.items) {
      const incoming = sanitizeItem(raw);
      if (!incoming) continue;
      const idx = items.findIndex((x) => x.id === incoming.id);
      if (incoming.origin === "recipe") {
        if (idx < 0) {
          if (incoming.removed) continue; // Grabstein ohne lokale Zeile → nichts zu tun
          items.push(incoming);
          itemsToSync.push(incoming);
        } else {
          // Feld-Merge wie beim manuellen Eintrag: die skalaren Felder (Name/Laden/
          // Menge/recipeRefs/removed) folgen dem neueren `updatedAt`, `boughtBy` wird
          // immer vereinigt. So übernimmt der Empfänger eine Änderung des Eigentümers
          // (anderer Laden/Menge, neuer „für Nx"-Zähler, Wieder-Aufnahme einer gelöschten
          // Zutat) statt dauerhaft den alten Stand zu zeigen; sein eigener Kauf-Haken
          // (neuerer `updatedAt`) bleibt maßgeblich, wo er neuer ist.
          const merged = mergeShoppingItem(items[idx], incoming);
          if (JSON.stringify(merged) !== JSON.stringify(items[idx])) {
            items[idx] = merged;
            itemsToSync.push(merged);
          }
        }
      } else {
        if (idx < 0) {
          items.push(incoming);
          itemsToSync.push(incoming);
        } else {
          const merged = mergeShoppingItem(items[idx], incoming);
          if (JSON.stringify(merged) !== JSON.stringify(items[idx])) {
            items[idx] = merged;
            itemsToSync.push(merged);
          }
        }
      }
    }
    if (itemsToSync.length && saveShoppingItems(items, scope)) {
      for (const it of itemsToSync) syncItem(it, scope);
      changed = true;
    }
  }

  return changed;
}

// ── Pending-Outbox (Mitglied offline) ─────────────────────────────────────────

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const SHOPPING_PENDING_PREFIX = "aregoland_shopping_pending_";
const shoppingPendingKey = localKeyFamily(SHOPPING_PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung mit der neuesten Fassung der Einkaufsliste.",
});

export function loadShoppingPending(roomId: string): ShoppingListPayload[] {
  return readLocalList<ShoppingListPayload>(SHOPPING_PENDING_PREFIX + roomId);
}

/**
 * Einreihen — je Room nur die NEUESTE Fassung (die ganze Liste reist im Paket).
 *
 * 1445: `false` = die Fassung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und der zentrale Wieder-Online-Anstoß
 * (`getRoomsWithPending` in `chats.ts`, Präfix in `ROOM_PENDING_PREFIXES`) sieht
 * den Raum weiter — was nicht eingereiht werden konnte, gilt als nicht
 * abgeschickt und wird weiter versucht (**P16**).
 */
export function addShoppingPending(roomId: string, payload: ShoppingListPayload): boolean {
  return writeLocalList(shoppingPendingKey(roomId), [payload]);
}

/**
 * Austragen nach dem Nachreichen. Mit `sent` (die gerade verschickten Fassungen)
 * nur, wenn die Warteschlange noch GENAU das enthält — eine neuere Fassung, die
 * während des (asynchronen) Sendens eingereiht wurde, bleibt liegen und reist
 * beim nächsten Anstoß (2945 step-i). Ohne `sent`: bedingungslos.
 */
export function removeShoppingPending(roomId: string, sent?: ShoppingListPayload[]): void {
  if (sent && JSON.stringify(loadShoppingPending(roomId)) !== JSON.stringify(sent)) return;
  dropLocal(SHOPPING_PENDING_PREFIX + roomId);
}

// ── Registrierung am Verteiler ───────────────────────────────────────────────

let shoppingSyncWired = false;

export function initShoppingListSync(): void {
  if (shoppingSyncWired) return;
  shoppingSyncWired = true;

  // Einträge: eigener Topf mit feld-bewusstem Merge (skalare LWW + boughtBy-Union).
  registerSyncPot<ShoppingItem>({
    pot: POT_SHOPPING_ITEM,
    idOf: (i) => String(i.id ?? ""),
    // Haken heben `updatedAt` nicht mehr (step-f #4) — für Historie/Nest zählt
    // trotzdem jede Änderung, darum der jüngste aller Anker.
    updatedAtOf: (i) => shoppingItemChangedAt(i),
    applyUpsert(incoming) {
      const id = String(incoming.id ?? "");
      if (!id) return false;
      const all = loadShoppingItems();
      const idx = all.findIndex((x) => x.id === id);
      if (idx < 0) {
        all.push(incoming);
        saveShoppingItems(all);
        return true;
      }
      const merged = mergeShoppingItem(all[idx], incoming);
      if (JSON.stringify(merged) === JSON.stringify(all[idx])) return false;
      all[idx] = merged;
      saveShoppingItems(all);
      return true;
    },
    applyRemove(id) {
      const all = loadShoppingItems();
      const next = all.filter((x) => x.id !== id);
      if (next.length === all.length) return false;
      saveShoppingItems(next);
      return true;
    },
    readState: loadShoppingItems,
  });

  // Vorrat: einfacher Namens-Topf (LWW pro Eintrag reicht — seltene Änderungen).
  registerJsonArrayPot<PantryEntry>({
    pot: POT_SHOPPING_PANTRY,
    storageKey: SHOPPING_PANTRY_KEY,
    changeEvents: [SHOPPING_CHANGED_EVENT],
  });

  // Haushalts-Roster: pro Mitglied (`deviceId`) LWW über `updatedAt`, `removed`
  // reist als Grabstein mit (ein Austritt ist ein Upsert mit `removed:true`, kein
  // syncRemove — sonst beliebe ein Voll-Stand das Mitglied wieder). So kennen die
  // eigenen Zweitgeräte denselben Haushalt.
  registerJsonArrayPot<ShoppingMember>({
    pot: POT_SHOPPING_MEMBER,
    storageKey: SHOPPING_MEMBERS_KEY,
    idOf: (m) => String(m.deviceId ?? ""),
    updatedAtOf: (m) => String(m.updatedAt ?? ""),
    changeEvents: [SHOPPING_CHANGED_EVENT],
  });

  // 3301 (H5c): the profiles' lists — one pot per kind for all of them, each
  // entry tagged with its identity and written into that identity's list.
  registerIdentityShoppingPot(POT_SHOPPING_ITEM_ID, (sc) => loadShoppingItems(sc), (list, sc) => saveShoppingItems(list, sc),
    (i) => i.id, (cur, inc) => mergeShoppingItem(cur, inc), shoppingItemChangedAt);
  registerIdentityShoppingPot(POT_SHOPPING_PANTRY_ID, (sc) => loadPantry(sc), (list, sc) => savePantry(list, sc),
    (e) => e.id, (cur, inc) => ((inc.updatedAt ?? "") > (cur.updatedAt ?? "") ? inc : cur), (e) => e.updatedAt ?? "");
  registerIdentityShoppingPot(POT_SHOPPING_MEMBER_ID, (sc) => loadShoppingMembers(sc), (list, sc) => saveShoppingMembers(list, sc),
    (m) => m.deviceId, (cur, inc) => ((inc.updatedAt ?? "") > (cur.updatedAt ?? "") ? inc : cur), (m) => m.updatedAt ?? "");
}

function registerIdentityShoppingPot<T>(
  pot: ReturnType<typeof definePot<IdentityShoppingEntry<T>>>,
  load: (scope: string) => T[],
  save: (list: T[], scope: string) => boolean,
  idOf: (entry: T) => string,
  merge: (cur: T, incoming: T) => T,
  stampOf: (entry: T) => string,
): void {
  registerSyncPot<IdentityShoppingEntry<T>>({
    pot,
    idOf: (w) => String(w.key ?? ""),
    updatedAtOf: (w) => String(w.updatedAt ?? ""),
    applyUpsert(w) {
      if (!w || typeof w.identityId !== "string" || !w.identityId || !w.entry) return false;
      const id = idOf(w.entry);
      if (!id || w.key !== `${w.identityId}|${id}`) return false;
      const all = load(w.identityId);
      const idx = all.findIndex((x) => idOf(x) === id);
      if (idx < 0) all.push(w.entry);
      else {
        const merged = merge(all[idx], w.entry);
        if (JSON.stringify(merged) === JSON.stringify(all[idx])) return false;
        all[idx] = merged;
      }
      return save(all, w.identityId);
    },
    applyRemove(key) {
      const sep = key.indexOf("|");
      if (sep <= 0) return false;
      const scope = key.slice(0, sep);
      const id = key.slice(sep + 1);
      const all = load(scope);
      const next = all.filter((x) => idOf(x) !== id);
      if (next.length === all.length) return false;
      return save(next, scope);
    },
    readState: () => listShoppingScopes().flatMap((sc) => load(sc).map((e) => wrap(sc, idOf(e), e, stampOf(e)))),
  });
}
