/**
 * Einkaufslisten-Manager (5.62) — Verwaltungs-Bottom-Sheet für die eine
 * Einkaufsliste, geöffnet am Stift der Einkaufsliste unter „Listen" (3300b:
 * sie ist eine Listen-Art, kein Menü-Eintrag mehr). Unten „Aus Listen nehmen".
 *
 * EINE Liste, nach Laden gruppiert („egal"-Fach zuletzt). Jeder Eintrag: Kauf-Haken
 * mit Namen (Doppelkauf-Hinweis, wenn zwei dasselbe abhaken), optionaler Mengen-
 * und Rezept-Hinweis („für 3x Spaghetti"), Vorrats-Haken „hab ich immer da". Neue
 * Einträge kommen aus dem Essensplan (`reconcileFromMealPlan` — app-weit über
 * `useShoppingMealPlanReconcile` bei Plan-/Rezept-Änderung, beim Start und beim
 * Tageswechsel; hier zusätzlich beim Öffnen) ODER von Hand („+ Eintrag").
 *
 * CRUD direkt gegen `shopping-list.ts`; der Manager hört auf
 * `aregoland-shopping-changed`/`-meal-plan-changed`/`-recipes-changed` + `storage`
 * und zieht Fern-Sync live nach.
 */

import { NO_NAME, wireName, type ShareableName } from "@/app/lib/shareable-name";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { openCooking } from "@/app/lib/cooking-nav";
import { ShoppingCart, Check, PackageCheck, Trash2, X, Plus, Store, Users, UserPlus } from "lucide-react";
import { EntityManagerSheet } from "./EntityManagerSheet";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import TextField from "./TextField";
import type { ShoppingItem, ShoppingMember } from "@/app/types";
import {
  loadShoppingItems,
  loadPantry,
  addManualItem,
  removeItem,
  clearBoughtItems,
  setBought,
  markAlwaysStocked,
  removeFromPantry,
  reconcileFromMealPlan,
  groupByStore,
  buyers,
  isBought,
  isDoubleBuy,
  activeMembers,
  addShoppingMember,
  removeShoppingMember,
  shoppingSelfId,
  type PantryEntry,
  type ShoppingScope,
  SHOPPING_CHANGED_EVENT,
} from "@/app/lib/shopping-list";
import { listIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { MEAL_PLAN_CHANGED_EVENT } from "@/app/lib/meal-plan";
import { setShoppingListShown } from "@/app/lib/shopping-list-place";
import { RECIPES_CHANGED_EVENT } from "@/app/lib/recipes";
import { loadContacts } from "@/app/auth/contacts";
import { resolveMemberName, resolvePeerLabel, ownShareableNameAs, resolveKnownShareableName } from "@/app/lib/app-helpers";

/** Inline-Formular für einen manuellen Eintrag: Name (Pflicht) + Laden + Menge. */
export function AddItemForm({ onDone, scope = null }: { onDone: () => void; scope?: ShoppingScope }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [store, setStore] = useState("");
  const [amount, setAmount] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    addManualItem({ name, store, amount }, scope);
    setName("");
    setStore("");
    setAmount("");
    onDone();
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      {/* Eingabefeld (0.1.37) statt roher Felder. Die drei teilten sich vorher
          eine seiten-eigene Klassen-Konstante `INPUT_CLASS` — ein Baustein-Nachbau
          ohne Baustein-Namen, an dem das Erscheinungsbild nicht griff. Die Zeile
          ist eng, darum keine sichtbaren Beschriftungen: `ariaLabel` ist der dafür
          vorgesehene Weg des Bausteins. `className` trägt nur Breite und Fluss. */}
      <TextField
        ariaLabel={t("shopping.namePlaceholder")}
        value={name}
        onChange={setName}
        placeholder={t("shopping.namePlaceholder")}
        autoFocus
      />
      <div className="flex gap-2">
        <TextField
          ariaLabel={t("shopping.storePlaceholder")}
          value={store}
          onChange={setStore}
          placeholder={t("shopping.storePlaceholder")}
          className="flex-1 min-w-0"
        />
        <TextField
          ariaLabel={t("shopping.amountPlaceholder")}
          value={amount}
          onChange={setAmount}
          placeholder={t("shopping.amountPlaceholder")}
          className="w-[max(7rem,calc(5ch+4rem))] shrink-0"
        />
      </div>
      <div className="button-row gap-2 pt-1">
        <Button type="button" variant="secondary" onClick={onDone} className="flex-1">
          {t("common.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={!name.trim()} className="flex-1">
          {t("shopping.addSubmit")}
        </Button>
      </div>
    </form>
  );
}

/** Eine Einkaufszeile: Kauf-Haken (mein Zustand) + Name/Menge/Rezept-Hinweis +
 *  Käufer-Namen/Doppelkauf + „hab ich immer da" + Löschen (nur manuelle). */
export function ShoppingRow({
  item,
  myDeviceId,
  myName,
  scope = null,
}: {
  item: ShoppingItem;
  myDeviceId: string;
  myName: ShareableName;
  /** 3301 (H5c): the list's identity (a profile's list); `null` = the page's. */
  scope?: ShoppingScope;
}) {
  const { t } = useTranslation();
  // 3276: statt des 3-Sekunden-Scharfstellens fragt Löschen zweimal (0.1.8).
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const boughtList = buyers(item);
  const done = isBought(item);
  const iBought = boughtList.some((b) => b.deviceId === myDeviceId);
  const doubleBuy = isDoubleBuy(item);

  // „für 3x Spaghetti · 2x Chili" — nur Rezepte, die mehrfach geplant sind.
  const recipeHint = useMemo(() => {
    const multi = (item.recipeRefs ?? []).filter((r) => r.count >= 2);
    if (multi.length === 0) return "";
    const parts = multi.map((r) => t("shopping.recipeTimes", { count: r.count, recipe: r.recipeName }));
    return t("shopping.recipeHint", { list: parts.join(" · ") });
  }, [item.recipeRefs, t]);

  const buyerNames = boughtList
    .map((b) => resolveMemberName(b.deviceId, myDeviceId))
    .join(", ");

  const toggleBought = () => setBought(item.id, { deviceId: myDeviceId, name: myName }, !iBought, scope);


  const metaParts: string[] = [];
  if (item.amount) metaParts.push(item.amount);

  return (
    <div
      className={`flex items-start gap-2 rounded-xl border border-line bg-surface p-2 ${
        done ? "opacity-60" : ""
      }`}
    >
      {/* Kauf-Haken — mein eigener „gekauft"-Zustand. */}
      <button
        type="button"
        onClick={toggleBought}
        aria-pressed={iBought}
        className={`shrink-0 mt-0.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          iBought
            ? "bg-accent border-accent text-accent-fg"
            : "border-line text-transparent hover:border-accent"
        }`}
      >
        <span className="sr-only">{iBought ? t("shopping.undoBought") : t("shopping.markBought")}</span>
        <Check size={20} aria-hidden="true" />
      </button>

      <div className="flex-1 min-w-0 py-1">
        <div className={`text-sm font-semibold text-fg ${done ? "line-through" : ""}`}>
          {item.name}
        </div>
        {metaParts.length > 0 && (
          <div className="text-xs text-fg-muted">{metaParts.join(" · ")}</div>
        )}
        {recipeHint && <div className="text-xs text-fg-muted">{recipeHint}</div>}
        {done && (
          <div className="text-xs mt-0.5">
            <span className="text-icon-green">{t("shopping.boughtBy", { names: buyerNames })}</span>
            {doubleBuy && (
              <span className="text-warning font-semibold"> · {t("shopping.doubleBuy")}</span>
            )}
          </div>
        )}
      </div>

      {/* Vorrats-Haken „hab ich immer da" — only on a profile's list: the page's
          Vorräte live in Kochen › Vorräte (0.1.106). */}
      {scope && (
      <button
        type="button"
        onClick={() => markAlwaysStocked(item, scope)}
        aria-label={t("shopping.alwaysStocked")}
        title={t("shopping.alwaysStocked")}
        className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <PackageCheck size={18} aria-hidden="true" />
      </button>
      )}

      {/* Löschen — nur manuelle Einträge (Rezept-Zeilen räumt die Neuberechnung / der Vorrats-Haken). */}
      {item.origin === "manual" && (
        <button
          type="button"
          onClick={() => setConfirmingDelete(true)}
          aria-label={t("shopping.deleteItem")}
          className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent text-fg-muted hover:text-danger"
        >
          <Trash2 size={18} aria-hidden="true" />
        </button>
      )}
      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={t("shopping.deleteTitle", { name: item.name })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("shopping.deleteFinal", { name: item.name })}
        onConfirm={() => removeItem(item.id, scope)}
      />
    </div>
  );
}

/**
 * „Mit dem Haushalt teilen" — kontakt-basiert (11.19-Weg): Kontakte als Mitglieder
 * der EINEN gemeinsamen Liste. Alle sehen denselben Stand; wer abhakt, steht mit
 * Namen dran (Doppelkauf-Hinweis). Zeigt die anderen Mitglieder als entfernbare
 * Chips + einen Kontakt-Auswähler zum Dazunehmen. Rein P2P (kein Server).
 */
function ShareSection({ myDeviceId, scope }: { myDeviceId: string; scope: ShoppingScope }) {
  const { t } = useTranslation();
  const [members, setMembers] = useState<ShoppingMember[]>(() => activeMembers(scope));
  const [pickerOpen, setPickerOpen] = useState(false);
  // 3301 (H5c): a profile's household is made of the profile's contacts.
  const contacts = useMemo(() => (scope ? listIdentityContacts(scope) : loadContacts()), [scope]);

  useEffect(() => {
    const refresh = () => setMembers(activeMembers(scope));
    window.addEventListener(SHOPPING_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(SHOPPING_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [scope]);

  const others = useMemo(() => members.filter((m) => m.deviceId !== myDeviceId), [members, myDeviceId]);
  const addable = useMemo(() => {
    const memberIds = new Set(members.map((m) => m.deviceId));
    return contacts.filter((c) => c.deviceId && !memberIds.has(c.deviceId));
  }, [members, contacts]);

  return (
    <div className="mb-4">
      <div className="flex items-center gap-1.5 px-1 mb-1">
        <Users size={13} className="text-fg-muted shrink-0" aria-hidden="true" />
        <h3 className="text-xs font-bold uppercase tracking-wider text-fg-muted">{t("shopping.shareTitle")}</h3>
      </div>
      <p className="text-xs text-fg-muted px-1 mb-2">{t("shopping.shareHint")}</p>
      <div className="flex flex-wrap gap-2 px-1">
        {others.map((m) => {
          const name = resolveMemberName(m.deviceId, myDeviceId);
          return (
            <span
              key={m.deviceId}
              className="inline-flex items-center gap-1 min-h-[44px] rounded-full bg-surface-2 border border-line pl-3 pr-1 text-sm text-fg"
            >
              {name}
              <button
                type="button"
                onClick={() => removeShoppingMember(m.deviceId, scope)}
                aria-label={t("shopping.shareRemove", { name })}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </span>
          );
        })}
        {/* Steht als Chip zwischen den Namens-Chips — darum nicht über die
            ganze Breite und rund wie sie (0.1.49 + `rounded-full`). */}
        <AddEntryButton
          block={false}
          className="rounded-full text-sm"
          icon={UserPlus}
          label={t("shopping.shareAdd")}
          aria-expanded={pickerOpen}
          onClick={() => setPickerOpen((v) => !v)}
        />
      </div>
      {others.length === 0 && !pickerOpen && (
        <p className="text-xs text-fg-muted px-1 mt-2">{t("shopping.shareNobody")}</p>
      )}
      {pickerOpen && (
        <div className="mt-2 space-y-1 px-1">
          {addable.length === 0 ? (
            <p className="text-xs text-fg-muted">{t("shopping.shareNoContacts")}</p>
          ) : (
            addable.map((c) => (
              <button
                key={c.deviceId}
                type="button"
                onClick={() => addShoppingMember(c.deviceId, scope ? wireName(c.displayName) : resolveKnownShareableName(c.deviceId) ?? NO_NAME, scope)}
                className="w-full flex items-center gap-2 min-h-[44px] px-3 rounded-lg bg-surface border border-line text-sm text-fg text-left hover:border-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Plus size={16} className="text-accent shrink-0" aria-hidden="true" />
                <span className="truncate">{resolvePeerLabel(c.deviceId, c.displayName)}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default function ShoppingListManager({ onClose, scope = null }: { onClose: () => void; scope?: ShoppingScope }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ShoppingItem[]>(() => loadShoppingItems(scope));
  const [pantry, setPantry] = useState<PantryEntry[]>(() => loadPantry(scope));

  // 3301 (H5c): in a profile's list I am the profile (its device, its nickname).
  const myDeviceId = useMemo(() => shoppingSelfId(scope), [scope]);
  // Wer etwas gekauft hat, reist mit der Liste an den Haushalt — der eigene
  // Name ohne Platzhalter (0.1.60).
  const myName = useMemo(() => ownShareableNameAs(myDeviceId), [myDeviceId]);

  // Beim Öffnen aus dem Essensplan neu rechnen; danach nur noch Anzeige nachziehen.
  useEffect(() => {
    // The meal plan feeds the page's list only (a profile's list is its household's).
    if (!scope) reconcileFromMealPlan();
    const refresh = () => {
      setItems(loadShoppingItems(scope));
      setPantry(loadPantry(scope));
    };
    // Plan-/Rezept-Änderung (lokal oder per Sync) → Rezept-Zeilen neu rechnen.
    const reconcileAndRefresh = () => {
      if (!scope) reconcileFromMealPlan();
      refresh();
    };
    refresh();
    window.addEventListener(SHOPPING_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener(MEAL_PLAN_CHANGED_EVENT, reconcileAndRefresh);
    window.addEventListener(RECIPES_CHANGED_EVENT, reconcileAndRefresh);
    return () => {
      window.removeEventListener(SHOPPING_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener(MEAL_PLAN_CHANGED_EVENT, reconcileAndRefresh);
      window.removeEventListener(RECIPES_CHANGED_EVENT, reconcileAndRefresh);
    };
  }, [scope]);

  const groups = useMemo(() => groupByStore(items), [items]);
  const hasBought = useMemo(() => items.some((it) => isBought(it)), [items]);
  const isEmpty = items.length === 0;

  // In EINEM Zug und mit `clearedAt` — sonst holte die Neuberechnung gekaufte
  // Rezept-Zeilen sofort wieder auf die Liste.
  const clearBought = () => {
    clearBoughtItems(scope);
  };

  return (
    <EntityManagerSheet
      title={t("shopping.title")}
      addLabel={t("shopping.addItem")}
      hint={t("shopping.hint")}
      renderAddForm={(close) => <AddItemForm onDone={close} />}
      footer={
        <div className="space-y-2">
          {hasBought && (
            <Button type="button" variant="secondary" onClick={clearBought} className="w-full">
              {t("shopping.clearBought")}
            </Button>
          )}
          {/* 3300b: blendet die Liste unter „Listen" aus — was draufsteht, bleibt. */}
          <Button type="button" variant="ghost" onClick={() => { setShoppingListShown(false); onClose(); }} className="w-full">
            {t("shopping.hideFromLists")}
          </Button>
        </div>
      }
      onClose={onClose}
    >
      <ShareSection myDeviceId={myDeviceId} scope={scope} />

      {isEmpty ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <ShoppingCart size={28} className="text-fg-muted" aria-hidden="true" />
          <p className="text-sm text-fg-muted">{t("shopping.empty")}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.store || "__any__"} className="space-y-2">
              <div className="flex items-center gap-1.5 px-1">
                <Store size={13} className="text-fg-muted shrink-0" aria-hidden="true" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-muted truncate">
                  {g.store || t("shopping.storeAny")}
                </h3>
              </div>
              {g.items.map((it) => (
                <ShoppingRow key={it.id} item={it} myDeviceId={myDeviceId} myName={myName} scope={scope} />
              ))}
            </div>
          ))}
        </div>
      )}

      {/* The page's Vorräte stand in Kochen (0.1.106): a signpost instead of the old list. */}
      {!scope && (
        <Button variant="ghost" size="sm" className="mt-3 ps-1 shrink whitespace-normal text-start" onClick={() => openCooking({ view: "stock" })}>
          <PackageCheck size={14} aria-hidden="true" />
          {t("shopping.stockInCooking")}
        </Button>
      )}

      {/* Vorrat verwalten — „hab ich immer da"-Namen wieder freigeben (a profile's list). */}
      {scope && pantry.length > 0 && (
        <div className="mt-4 pt-4 border-t border-line">
          <div className="flex items-center gap-1.5 px-1 mb-2">
            <PackageCheck size={13} className="text-fg-muted shrink-0" aria-hidden="true" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-fg-muted">
              {t("shopping.pantryTitle")}
            </h3>
          </div>
          <p className="text-xs text-fg-muted px-1 mb-2">{t("shopping.pantryHint")}</p>
          <div className="flex flex-wrap gap-2 px-1">
            {pantry.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1 min-h-[44px] rounded-full bg-surface-2 border border-line pl-3 pr-1 text-sm text-fg"
              >
                {p.name}
                <button
                  type="button"
                  onClick={() => removeFromPantry(p.id, scope)}
                  aria-label={t("shopping.pantryRemove", { name: p.name })}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
    </EntityManagerSheet>
  );
}
