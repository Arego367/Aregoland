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
 *
 * 3897c: the list's own store — the items and the pantry per scope, the
 * merges, the item and pantry writers and the meal plan's projection — runs in
 * the core (card 5, `core/src/cards/day/shopping.rs`); the functions of that
 * part are adapters, replaying in order what happens around the store (change
 * event, hand-overs to the own devices, the household announcement). My device
 * id in a list, a new id, the meal plan, the recipes and today come in. The
 * household side — the roster, whether a sender belongs, the received packet,
 * the pending outbox and the device-sync pots' apply — runs there too since
 * 3897an (`household.rs`); my name in a list and the name a contact is added
 * under come in, whether a device is the sender's person is asked. Since
 * 4460ay the rest of the rules are the core's too (`shopping_flow.rs`): the
 * view by store (the platform's collation, `localeCompare`, handed in as each
 * store's place), whether a tick stands, whom an announcement reaches with
 * its payload and the ids that gate my name, the profiles' tagged pots, the
 * waiting list's shape, what a send leaves of it and the move of the old one.
 * What stays here: the facts (my device id, the collation, today's local
 * date, the waiting list's pot) and the events — the own-name gate is card
 * 4's, the announcement event the transport's.
 */

import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import type {
  ShoppingItem,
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
import { actDay, askDay } from "@/app/lib/day-core";
import {
  definePot,
  registerSyncPot,
  registerJsonArrayPot,
  syncUpsert,
  syncRemove,
} from "@/app/lib/sync-engine";
import { dropLocal, listLocalKeys, localKey, localKeyFamily, readLocalList } from "@/app/lib/local-store";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShoppingListMessage } from "@/app/lib/p2p-manager";
import type { SendRoom } from "@/app/lib/send-room";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, flushReceiptQueue, receiptQueue, stampReceipt, type ReceiptQueueOps, type WithReceipt,
} from "@/app/lib/circle-receipts";
import { circleQueueRooms, loadCircleQueue, mayDeliverCircleItem, writeCircleQueue } from "@/app/lib/circle-pot";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";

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
export const SHOPPING_ITEMS_ID_KEY = localKeyFamily(SHOPPING_ITEMS_ID_PREFIX, { travels: "pot", pot: "shopping_item_identity" });
export const SHOPPING_PANTRY_ID_KEY = localKeyFamily(SHOPPING_PANTRY_ID_PREFIX, { travels: "pot", pot: "shopping_pantry_identity" });
export const SHOPPING_MEMBERS_ID_KEY = localKeyFamily(SHOPPING_MEMBERS_ID_PREFIX, { travels: "pot", pot: "shopping_member_identity" });

/** An entry of a profile's list on the way to the person's other devices. */
interface IdentityShoppingEntry<T> {
  /** `<identityId>|<id of the entry>`. */
  key: string;
  identityId: string;
  entry: T;
  updatedAt: string;
}
export const POT_SHOPPING_ITEM_ID = definePot<IdentityShoppingEntry<ShoppingItem>>("shopping_item_identity");
const POT_SHOPPING_PANTRY_ID = definePot<IdentityShoppingEntry<PantryEntry>>("shopping_pantry_identity");
export const POT_SHOPPING_MEMBER_ID = definePot<IdentityShoppingEntry<ShoppingMember>>("shopping_member_identity");

/** A list's scope: `null` = the page's list, else a further identity's id. */
export type ShoppingScope = string | null | undefined;

/** The further identities that have a list on this device (their ids). */
export function listShoppingScopes(): string[] {
  return shopAsk<string[]>("shopScopes", {});
}

/** UI-Reaktivitäts-Event — feuert bei jeder lokalen Änderung (Einträge/Vorrat/Roster). */
export const SHOPPING_CHANGED_EVENT = "aregoland-shopping-changed";

/** Fanout-Event: eine lokale Änderung an die Haushalts-Mitglieder-Geräte fächern. */
export const SHOPPING_SEND_EVENT = "aregoland-send-shopping-list";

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
  return shopAsk<PantryState>("shopPantryStateOf", { entry });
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
  return shopAsk<string>("shopNormalize", { name });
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

type ShopEffect =
  | { e: "shopChanged" }
  | { e: "shopSync"; pot: string; entry: unknown }
  | { e: "shopSyncRemove"; pot: string; id: string }
  | { e: "shopAnnounce"; scope?: ShoppingScope; silent?: boolean }
  | { e: "shopAnnounceTo"; scope?: ShoppingScope; recipients: string[] };
type ShopAnswer<T> = { need: Array<{ k: string; t: string }> } | { ret?: T; error?: string; fx?: ShopEffect[] };
const SHOP_POTS: Record<string, unknown> = {
  shopping_item: POT_SHOPPING_ITEM, shopping_item_identity: POT_SHOPPING_ITEM_ID,
  shopping_pantry: POT_SHOPPING_PANTRY, shopping_pantry_identity: POT_SHOPPING_PANTRY_ID,
  shopping_member: POT_SHOPPING_MEMBER, shopping_member_identity: POT_SHOPPING_MEMBER_ID,
};

/** One call of the core's shopping piece (part `tasks`), `Date.parse` answered until it stops asking. */
function shopCall<T>(act: boolean, q: string, args: Record<string, unknown>, prove?: (id: string) => boolean): T {
  const clock = { walls: {}, days: {}, parses: {} as Record<string, number | null>, provens: {} as Record<string, boolean>, orders: {} as Record<string, number> };
  for (;;) {
    const done = (act ? actDay : askDay)<ShopAnswer<T>>("tasks", q, { ...args, clock });
    if ("need" in done) {
      // The stores' places in the platform's collation, all asked at once.
      Object.assign(clock.orders, collationPlaces(done.need.filter((n) => n.k === "order").map((n) => n.t)));
      for (const n of done.need) {
        if (n.k === "order") continue;
        if (n.k === "proven") {
          clock.provens[n.t] = prove ? prove(n.t) : false;
          continue;
        }
        const ms = Date.parse(n.t);
        clock.parses[n.t] = Number.isNaN(ms) ? null : ms;
      }
      continue;
    }
    for (const e of done.fx ?? []) {
      if (e.e === "shopChanged") notify();
      else if (e.e === "shopSync") syncUpsert(SHOP_POTS[e.pot] as never, e.entry as never);
      else if (e.e === "shopSyncRemove") syncRemove(SHOP_POTS[e.pot] as never, e.id);
      else if (e.e === "shopAnnounce") announceShoppingList({ scope: e.scope, ...(e.silent ? { silent: true } : {}) });
      else if (e.e === "shopAnnounceTo") announceShoppingListTo(e.recipients, false, e.scope);
    }
    if (done.error !== undefined) throw new Error(done.error);
    return done.ret as T;
  }
}
/** Each name's place in the platform's order (`localeCompare`; equal names, equal places). */
function collationPlaces(names: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  let place = -1;
  let prev = "";
  [...new Set(names)].sort((a, b) => a.localeCompare(b)).forEach((n, i) => {
    if (i === 0 || prev.localeCompare(n) !== 0) place++;
    out[n] = place;
    prev = n;
  });
  return out;
}

const shopAsk = <T>(q: string, args: Record<string, unknown>): T => shopCall<T>(false, q, args);
const shopAct = <T>(q: string, args: Record<string, unknown>): T => shopCall<T>(true, q, args);

// ── Speicher (Einträge) ───────────────────────────────────────────────────────

export function loadShoppingItems(scope?: ShoppingScope): ShoppingItem[] {
  return shopAsk<ShoppingItem[]>("shopItems", { scope: scope ?? null });
}

// ── Speicher (Vorrat) ─────────────────────────────────────────────────────────

export function loadPantry(scope?: ShoppingScope): PantryEntry[] {
  return shopAsk<PantryEntry[]>("shopPantry", { scope: scope ?? null });
}

// ── Merge (geteilt von Verteiler-Empfang UND späterem Haushalts-Teilen) ───────

/**
 * Vereinigt zwei „gekauft"-Vermerk-Listen: pro `deviceId` gewinnt der neueste
 * (`at`) — so überleben zwei unabhängige Haken verschiedener Personen (beide
 * bleiben, weil verschiedene `deviceId`) und ein Zurücknehmen setzt sich per LWW
 * durch, ohne ein älteres `bought:true` desselben Geräts wiederzubeleben.
 */
export function mergeBought(a: ShoppingBought[], b: ShoppingBought[]): ShoppingBought[] {
  return shopAsk<ShoppingBought[]>("shopMergeBought", { a, b });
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
  return shopAsk<ShoppingItem>("shopMergeItem", { local, incoming });
}

/**
 * Jüngster Änderungs-Zeitpunkt eines Eintrags ÜBER ALLE Anker — `updatedAt` der
 * skalaren Felder UND die Kauf-Haken (`boughtBy[].at`). Für den Verteiler
 * (Historie, Nest, Wiederherstellungs-Angebot): ein Haken ist eine Änderung, auch
 * wenn er `updatedAt` nicht mehr hebt. Der Merge selbst bleibt bei
 * {@link mergeShoppingItem}.
 */
export function shoppingItemChangedAt(item: ShoppingItem): string {
  return shopAsk<string>("shopChangedAt", { item });
}

// ── CRUD (manuelle Einträge + Kauf-Haken) ─────────────────────────────────────

/** Manuellen Eintrag anlegen (Klopapier). Leerer Name → kein Eintrag. */
export function addManualItem(input: {
  name: string;
  store?: string;
  amount?: string;
}, scope?: ShoppingScope): ShoppingItem | undefined {
  return shopAct<ShoppingItem | undefined>("shopAdd", { input, scope: scope ?? null, me: myDeviceId(scope), newId: rid() });
}

/** Skalare Felder eines Eintrags ändern (Name/Laden/Menge). `boughtBy`/`origin` bleiben. */
export function updateItem(
  id: string,
  patch: { name?: string; store?: string; amount?: string },
  scope?: ShoppingScope,
): ShoppingItem | undefined {
  return shopAct<ShoppingItem | undefined>("shopUpdate", { id, patch, scope: scope ?? null, me: myDeviceId(scope) });
}

/**
 * Eintrag löschen — als `removed`-Grabstein (LWW), NICHT hart entfernt: nur so
 * reist die Löschung im ganzen-Listen-Paket an den Haushalt (Fehlen ≠ Löschen bei
 * Vereinigungs-Merge) und ein Nachzügler belebt den Eintrag nicht wieder. Der
 * Grabstein spiegelt sich per `syncUpsert` auch auf die eigenen Zweitgeräte; die
 * Ansicht (`groupByStore`) filtert `removed` heraus.
 */
export function removeItem(id: string, scope?: ShoppingScope): void {
  shopAct("shopRemove", { id, scope: scope ?? null, me: myDeviceId(scope) });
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
  return shopAct<ShoppingItem | undefined>("shopSetBought", { id, who, bought, scope: scope ?? null, me: myDeviceId(scope) });
}

/**
 * „Erledigtes aufräumen": alle gekauften, noch sichtbaren Einträge in EINEM Zug als
 * Grabstein wegräumen und `clearedAt` vermerken. Der Vermerk hält eine Rezept-Zeile
 * draußen, solange der Essensplan sie nur für schon geplante Essen braucht — die
 * Neuberechnung holt sie erst für ein danach geplantes Essen zurück. Liefert die
 * Zahl der weggeräumten Einträge; 0 auch, wenn nichts abgelegt werden konnte.
 */
export function clearBoughtItems(scope?: ShoppingScope): number {
  return shopAct<number>("shopClearBought", { scope: scope ?? null, me: myDeviceId(scope) });
}

// ── Vorrat („hab ich immer da") ───────────────────────────────────────────────

/** Ist dieser (normalisierte) Zutat-Schlüssel als Vorrat markiert? */
export function isInPantry(key: string, scope?: ShoppingScope): boolean {
  return shopAsk<boolean>("shopInPantry", { key, scope: scope ?? null });
}

/** Is this ingredient „da" in Vorräte — the one state that keeps it off the list? */
export function isStocked(key: string, scope?: ShoppingScope): boolean {
  return shopAsk<boolean>("shopStocked", { key, scope: scope ?? null });
}

/**
 * Set a Vorrat's state (adds it when new). `false` = not stored. Setting
 * „leer" does not touch the list here — the caller decides (it depends on the
 * Alltag option).
 */
export function setPantryState(name: string, state: PantryState, scope?: ShoppingScope): boolean {
  return shopAct<boolean>("shopPantryState", { name, state, scope: scope ?? null });
}

/** Einen Namen in den Vorrat aufnehmen (kommt nie mehr auf die Liste). */
export function addToPantry(name: string, scope?: ShoppingScope): void {
  shopAct("shopPantryAdd", { name, scope: scope ?? null });
}

/** Einen Namen wieder aus dem Vorrat nehmen. */
export function removeFromPantry(key: string, scope?: ShoppingScope): void {
  shopAct("shopPantryRemove", { key, scope: scope ?? null });
}

/**
 * Vorrats-Haken an einem Listen-Eintrag: „hab ich immer da" → Name in den Vorrat
 * (damit die Rezept-Projektion ihn künftig überspringt) UND den aktuellen
 * Eintrag entfernen.
 */
export function markAlwaysStocked(item: ShoppingItem, scope?: ShoppingScope): void {
  shopAct("shopAlwaysStocked", { item, scope: scope ?? null, me: myDeviceId(scope) });
}

// ── Anzeige-Helfer ────────────────────────────────────────────────────────────

/** „Gekauft"-Vermerke, die aktuell auf gekauft stehen (Grabsteine gefiltert). */
export function buyers(item: ShoppingItem): ShoppingBought[] {
  return shopAsk<ShoppingBought[]>("shopBuyers", { item });
}

/** Ist der Eintrag (von irgendwem) als gekauft markiert? */
export function isBought(item: ShoppingItem): boolean {
  return shopAsk<boolean>("shopBought", { item });
}

/** Doppelkauf: mindestens zwei VERSCHIEDENE Personen haben abgehakt. */
export function isDoubleBuy(item: ShoppingItem): boolean {
  return shopAsk<boolean>("shopDoubleBuy", { item });
}

/** Eine nach Laden gruppierte Sicht. Leerer Laden („egal"-Fach) steht zuletzt. */
export interface ShoppingStoreGroup {
  /** Laden-Name; `""` = „egal"-Fach. */
  store: string;
  items: ShoppingItem[];
}

export function groupByStore(items: ShoppingItem[]): ShoppingStoreGroup[] {
  return shopAsk<ShoppingStoreGroup[]>("shopGroups", { items });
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
  return shopAsk<NeededIngredient[]>("shopNeeded", { meals, recipes, pantry: [...pantry], today });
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
  shopAct("shopReconcile", { meals: loadMealPlan(), recipes: loadRecipes(), shops: cookingShopsIngredients(), today: todayIso(), me: myDeviceId() });
}

// ── Haushalts-Teilen (kontakt-basiert, selbst-verbreitender Roster) ───────────

function ownName(scope?: ShoppingScope): ShareableName {
  // Der Roster reist an jedes Haushalts-Gerät: der eigene Name ohne Platzhalter
  // und ohne rohe Kennung (0.1.60). In einer Profil-Liste der Spitzname (3301).
  return scope ? ownShareableNameAs(myDeviceId(scope)) : ownShareableName();
}

export function loadShoppingMembers(scope?: ShoppingScope): ShoppingMember[] {
  return shopAsk<ShoppingMember[]>("shopMembers", { scope: scope ?? null });
}

/** Aktive (nicht ausgetretene) Haushalts-Mitglieder. */
export function activeMembers(scope?: ShoppingScope): ShoppingMember[] {
  return shopAsk<ShoppingMember[]>("shopActive", { scope: scope ?? null });
}

/** Ist der Haushalt geteilt (mindestens ein anderes aktives Mitglied)? */
export function isHouseholdShared(scope?: ShoppingScope): boolean {
  return shopAsk<boolean>("shopShared", { scope: scope ?? null, me: myDeviceId(scope) });
}

/** Empfänger-Geräte fürs Fächern: aktive Mitglieder ohne mich. */
export function shoppingRecipientDevices(scope?: ShoppingScope): string[] {
  return shopAsk<string[]>("shopRecipients", { scope: scope ?? null, me: myDeviceId(scope) });
}

/**
 * Vereinigungs-Merge zweier Roster: pro `deviceId` gewinnt der neuere
 * (`updatedAt`); `removed` bleibt als Grabstein (ein Austritt belebt sich nicht
 * wieder). Basis der Roster-Selbst-Verbreitung.
 */
export function mergeShoppingMembers(a: ShoppingMember[], b: ShoppingMember[]): ShoppingMember[] {
  return shopAsk<ShoppingMember[]>("shopMergeMembers", { a, b });
}

/** Einen Kontakt in den Haushalt aufnehmen (und mich selbst sicherstellen). */
export function addShoppingMember(deviceId: string, name: ShareableName, scope?: ShoppingScope): void {
  shopAct("shopAddMember", { deviceId, wired: wireName(name.trim()), scope: scope ?? null, me: myDeviceId(scope), myName: ownName(scope) });
}

/**
 * Ein Mitglied entfernen bzw. selbst den Haushalt verlassen (Grabstein, LWW).
 * Das Paket geht bewusst an den Empfänger-Stand VOR dem Entfernen mit — so erfährt
 * auch das gerade entfernte Mitglied noch, dass es raus ist.
 */
export function removeShoppingMember(deviceId: string, scope?: ShoppingScope): void {
  shopAct("shopRemoveMember", { deviceId, scope: scope ?? null, me: myDeviceId(scope) });
}

/** Ganze Nutzlast fürs Paket: alle Einträge (inkl. Grabsteine) + der ganze Roster. */
export function buildShoppingPayload(scope?: ShoppingScope): ShoppingListPayload {
  return shopAsk<ShoppingListPayload>("shopPayload", { scope: scope ?? null });
}

/** Fächert die aktuelle Liste an die aktiven Haushalts-Mitglieder-Geräte. */
export function announceShoppingList(opts?: { silent?: boolean; scope?: ShoppingScope }): void {
  announceShoppingListTo(shoppingRecipientDevices(opts?.scope), opts?.silent === true, opts?.scope);
}

function announceShoppingListTo(recipientDeviceIds: string[], silent = false, scope?: ShoppingScope): void {
  if (typeof window === "undefined") return;
  const me = myDeviceId(scope);
  // 3301 (H5c): a profile's list without its keys here goes nowhere (the core says).
  const to = shopAsk<{ to: string[]; gate: string[]; payload: ShoppingListPayload } | null>("shopAudience", { scope: scope ?? null, me, recipients: recipientDeviceIds });
  if (!to) return;
  try {
    window.dispatchEvent(
      new CustomEvent(SHOPPING_SEND_EVENT, {
        // `fromDeviceId`: the list goes out as its own identity (3301 H5c).
        // 3005ai: the roster spreads itself to every member — my row and my
        // „gekauft" marks carry my name only if every member may see it.
        detail: {
          payload: shoppingPayloadWithOwnNameGated(to.payload, to.gate),
          recipientDeviceIds: to.to, fromDeviceId: me, ...(silent ? { silent: true } : {}),
        },
      }),
    );
  } catch {
    /* noop */
  }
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
  return shopCall<boolean>(false, "shopSenderMember", { sender: senderDeviceId, members: incomingMembers, scope: scope ?? null, me: myDeviceId(scope) },
    (id) => isSenderAccountProven(id, senderDeviceId));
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
  return shopAct<boolean>("shopReceived", { payload, scope: scope ?? null });
}

/**
 * „Annehmen" of a household's list, after {@link applyReceivedShoppingList}
 * took `payload` in (7077): the joined list goes to the household once, so the
 * entries this person had before reach everybody at once and not with their
 * next change. Only the tap calls this, never a receipt (else an endless loop).
 */
export function announceJoinedShoppingList(payload: unknown, scope?: ShoppingScope): void {
  shopAct("shopJoined", { payload, scope: scope ?? null });
}

/**
 * A household packet the consent gate let in without a tap: taken in as in
 * {@link applyReceivedShoppingList}. When it takes this person into a household
 * while they had none (a guardian added their child, 7077), the joined list
 * goes out once, as after a tap.
 */
export function applyDirectShoppingList(payload: unknown, scope?: ShoppingScope): boolean {
  return shopAct<boolean>("shopReceivedDirect", { payload, scope: scope ?? null, me: myDeviceId(scope) });
}

// ── Pending-Outbox (Mitglied offline) ─────────────────────────────────────────
//
// 4350c: the waiting list lies in the travelling pot (family `house`, queue
// `shopping`, row `shopping-list`, `circle-pot.ts`): one entry per line — the
// whole list travels, so a newer version replaces the waiting one; every own
// device may deliver it (it carries the message as built, author included),
// without a line it goes to the recipient's Nest, and towards a device that
// acknowledges (`shoppingAckCapable`) only its receipt clears it; towards an
// older one the send success, as before. Until 4350c the core kept it under
// `aregoland_shopping_pending_<room>`; that key is read once, at start, to
// move it.

/** Exportiert fuer `storage-watch-keys.ts` bis 4350c; seitdem nur der alte Schlüssel des Umzugs. */
export const SHOPPING_PENDING_PREFIX = "aregoland_shopping_pending_";
export const SHOPPING_PENDING_KEY = localKeyFamily(SHOPPING_PENDING_PREFIX, {
  stays: "transport",
  why: "4350c: alte Warteschlange je Leitung mit der neuesten Fassung der Einkaufsliste — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

/** One waiting list on one line: the message as it goes out (its author and the whole list). */
export interface PendingShoppingList {
  msg: ShoppingListMessage;
}

function loadQueue(roomId: string): WithReceipt<PendingShoppingList>[] {
  return shopAsk<WithReceipt<PendingShoppingList>[]>("shopQueueKeep", { items: loadCircleQueue<unknown>(roomId, "shopping") });
}

function writeQueue(roomId: string, items: WithReceipt<PendingShoppingList>[]): boolean {
  const stored = writeCircleQueue(roomId, "shopping", "shopping-list", items);
  announceCirclePending();
  return stored;
}

/** The waiting entries of one line (at most one), with their marks. */
export function loadShoppingPendingEntries(roomId: string): WithReceipt<PendingShoppingList>[] {
  return loadQueue(roomId);
}

/** The waiting versions of the list on one line (at most one). */
export function loadShoppingPending(roomId: string): ShoppingListPayload[] {
  return loadQueue(roomId).map((e) => e.msg.payload);
}

/**
 * Einreihen — je Room nur die NEUESTE Fassung (die ganze Liste reist im Paket).
 * `ack`: the receipt id the door minted for this target. `false` = die Fassung
 * liegt NICHT im Topf; was nicht eingereiht werden konnte, gilt als nicht
 * abgeschickt (**P16**).
 */
export function addShoppingPending(roomId: string, msg: ShoppingListMessage, ack: AckId = null): boolean {
  return writeQueue(roomId, [stampReceipt<PendingShoppingList>({ msg }, "shopping-list", ack)]);
}

/**
 * Austragen. Mit `sent` (die gerade verschickte Fassung) nur, wenn die
 * Warteschlange noch GENAU sie enthält — eine neuere Fassung, die während des
 * (asynchronen) Sendens eingereiht wurde, bleibt liegen (2945 step-i). Ohne
 * `sent`: bedingungslos.
 */
export function removeShoppingPending(roomId: string, sent?: ShoppingListPayload): void {
  const next = shopAsk<WithReceipt<PendingShoppingList>[] | null>("shopAfterSend", { items: loadQueue(roomId), sent });
  if (next) writeQueue(roomId, next);
}

/** Every pair room — of THIS device — with a waiting list. */
export function listShoppingPendingRooms(): string[] {
  return circleQueueRooms("shopping");
}

// Built on first use: the receipt rules ask the door's tables, and this module
// is loaded inside the door's import cycle.
let shopOps: ReceiptQueueOps<PendingShoppingList> | null = null;
const realShopOps = () => (shopOps ??= receiptQueue<PendingShoppingList>("shopping-list", {
  load: loadQueue,
  write: writeQueue,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "shopping"),
}));
export const shoppingReceipts: ReceiptQueueOps<PendingShoppingList> = {
  kind: "shopping-list",
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "shopping"),
  removeByAckIds: (roomId, ackIds) => realShopOps().removeByAckIds(roomId, ackIds),
  bumpAttempts: (roomId, ackId) => realShopOps().bumpAttempts(roomId, ackId),
  endTrying: (roomId, ackId, until) => realShopOps().endTrying(roomId, ackId, until),
  ensureDeadlines: (roomId, now) => realShopOps().ensureDeadlines(roomId, now),
  ensureReceiptIds: (roomId) => realShopOps().ensureReceiptIds(roomId),
  load: (roomId) => realShopOps().load(roomId),
  askIds: (roomId) => realShopOps().askIds(roomId),
  reopenEnded: (roomId, pick, now) => realShopOps().reopenEnded(roomId, pick, now),
  reopenPicked: (roomId, pick, rules, now) => realShopOps().reopenPicked(roomId, pick, rules, now),
  scan: (items, rules) => realShopOps().scan(items, rules),
  sweep: (roomId, target, rules, now) => realShopOps().sweep(roomId, target, rules, now),
  sendingsAnsweredBy: (roomId, ackIds) => realShopOps().sendingsAnsweredBy(roomId, ackIds),
};

/** A receipt came back on this line — clear the list that waited for it. */
export function removeShoppingByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  return shoppingReceipts.removeByAckIds(roomId, ackIds);
}

registerAskSource("shopping-list", (roomId) =>
  targetOfRoom(roomId) ? shoppingReceipts.askIds(roomId).map((id) => ({ kind: "shopping-list" as const, id })) : [],
);

/** What a flush needs of the P2P manager. */
export interface ShoppingSender {
  sendShoppingList(room: SendRoom, msg: ShoppingListMessage & { _ob?: string }): Promise<boolean>;
  /** Does the device on this line acknowledge the list (`shoppingAckCapable`)? */
  peerSupportsShoppingAck(roomId: string): boolean;
}

const flushing = new Map<string, Promise<void>>();

/** Re-send this line's waiting list through the common queue run; one run per line at a time. */
export function flushShoppingPendingQueue(manager: ShoppingSender, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    if (!loadQueue(roomId).length) return;
    shoppingReceipts.ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: shoppingReceipts,
      peerAcknowledges: manager.peerSupportsShoppingAck(roomId),
      items: loadQueue(roomId),
      send: (item, ob, marks) => resendFromQueue(
        { kind: "shopping-list", roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
        (room) => manager.sendShoppingList(room, ob ? { ...item.msg, _ob: ob } : item.msg),
      ),
      // Only what went out: a newer version queued meanwhile stays.
      clearOnSendOk: (item) => removeShoppingPending(roomId, item.msg.payload),
    });
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}

/**
 * Once, at start: the old device-local version (`aregoland_shopping_pending_<room>`,
 * a list of payloads) into the pot, as the message my device would have sent.
 * A line this account cannot name stays lying. Returns how many moved.
 */
export function migrateLegacyShoppingPending(): number {
  let moved = 0;
  for (const name of listLocalKeys(SHOPPING_PENDING_PREFIX)) {
    const roomId = name.slice(SHOPPING_PENDING_PREFIX.length);
    const me = ownIdentityForRoom(roomId)?.deviceId ?? null;
    const target = me ? targetOfRoom(roomId) : null;
    const step = shopAsk<{ skip: true } | { msg?: ShoppingListMessage; moved: boolean }>("shopLegacy", {
      me, target, old: target ? readLocalList<unknown>(name) : [], queued: target ? loadQueue(roomId).length : 0,
    });
    if ("skip" in step) continue;
    if (step.msg && !writeQueue(roomId, [{ msg: step.msg }])) continue;
    dropLocal(SHOPPING_PENDING_KEY(roomId));
    if (step.moved) moved++;
  }
  return moved;
}

// ── Registrierung am Verteiler ───────────────────────────────────────────────

/** The page's item pot, an own device's item arriving: merged per field. */
export function applyShoppingItemUpsert(incoming: ShoppingItem): boolean {
  return shopAct<boolean>("shopPotUpsert", { pot: "shopping_item", entry: incoming });
}

/** The page's item pot, an own device's removal. */
export function applyShoppingItemRemove(id: string): boolean {
  return shopAct<boolean>("shopPotRemove", { pot: "shopping_item", id });
}

/** The kinds of a profile's list that travel in their own tagged pot (3301 H5c). */
export type IdentityShoppingKind = "item" | "pantry" | "member";

/** A profile's entry arriving from an own device, written into that identity's list. */
export function applyIdentityShoppingUpsert(kind: IdentityShoppingKind, w: IdentityShoppingEntry<any>): boolean {
  return shopAct<boolean>("shopIdPotUpsert", { kind, entry: w });
}

/** A profile's entry removed on an own device (`<identity>|<id>`). */
export function applyIdentityShoppingRemove(kind: IdentityShoppingKind, key: string): boolean {
  return shopAct<boolean>("shopIdPotRemove", { kind, key });
}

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
    applyUpsert: (incoming) => applyShoppingItemUpsert(incoming),
    applyRemove: (id) => applyShoppingItemRemove(id),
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
  registerIdentityShoppingPot(POT_SHOPPING_ITEM_ID, "item");
  registerIdentityShoppingPot(POT_SHOPPING_PANTRY_ID, "pantry");
  registerIdentityShoppingPot(POT_SHOPPING_MEMBER_ID, "member");
}

function registerIdentityShoppingPot<T>(pot: ReturnType<typeof definePot<IdentityShoppingEntry<T>>>, kind: IdentityShoppingKind): void {
  registerSyncPot<IdentityShoppingEntry<T>>({
    pot,
    idOf: (w) => String(w.key ?? ""),
    updatedAtOf: (w) => String(w.updatedAt ?? ""),
    applyUpsert: (w) => applyIdentityShoppingUpsert(kind, w),
    applyRemove: (key) => applyIdentityShoppingRemove(kind, key),
    readState: () => shopAsk<IdentityShoppingEntry<T>[]>("shopIdState", { kind }),
  });
}
