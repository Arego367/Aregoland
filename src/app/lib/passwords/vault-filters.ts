/**
 * The vault's filters (597cl, `Tresor-Leiste-597.html`, block 0.1.108; Aras
 * Q294: own filters are entries picked by hand).
 *
 * Built-in filters: Alle, Passwörter, 2FA-Codes, Passkeys, Karten, Tickets — each but
 * „Alle" can be taken out of the filter menu (`aregoland_vault_filter_menu`,
 * value pot `setting_vault_filter_menu`). Own filters: a name and the ids of
 * the entries the person picked — password entries and cards/tickets alike;
 * an entry may sit in several, deleting a filter keeps its entries
 * (`aregoland_vault_filters`, pot `vault_filter`). Both travel to the own
 * devices and lie in the backup with the vault.
 *
 * Every mutation writes first and mirrors only what was written (as in
 * `entries.ts`).
 *
 * Since 3828b the records, their shape check, the menu's rules and every
 * writer run in the core's cards module (`core/src/cards/passwords/filters.rs`,
 * card 0.134.5); this file keeps the names, the events, the mirroring and the
 * sync registration.
 */

import { definePot, defineValuePot, registerJsonArrayPot, registerSyncedValue, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

export const VAULT_FILTERS_KEY = localKey("aregoland_vault_filters", { travels: "pot", pot: "vault_filter" });
export const VAULT_FILTER_MENU_KEY = localKey("aregoland_vault_filter_menu", { travels: "pot", pot: "setting_vault_filter_menu" });

export type BuiltinFilter = "all" | "passwords" | "codes" | "passkeys" | "cards" | "tickets";
/** 597cu: „Passkeys" after „2FA-Codes", as the template draws it (the core's `BUILTIN_FILTERS`). */
export const BUILTIN_FILTERS: readonly BuiltinFilter[] = ["all", "passwords", "codes", "passkeys", "cards", "tickets"];

export interface VaultFilter {
  id: string;
  name: string;
  /** Ids of password entries and cards/tickets — picked by hand. */
  entryIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface VaultFilterMenu {
  /** Built-in filters taken out of the menu („Alle" never). */
  hidden: BuiltinFilter[];
}

export const POT_VAULT_FILTER = definePot<VaultFilter>("vault_filter");
export const VAULT_FILTERS_CHANGED_EVENT = "aregoland-vault-filters-changed";
/** The built-in filters' menu switches changed (own event: the menu is its own value pot). */
export const VAULT_FILTER_MENU_EVENT = "aregoland-vault-filter-menu-changed";

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_FILTERS_CHANGED_EVENT));
}

// ── The core (3828b, card 0.134.5) ──────────────────────────────────────────

const t = (v: unknown): string | undefined => JSON.stringify(v);

/** A TypeError the record code throws stays a TypeError for the caller. */
function core<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Passwords, { filters: q }));
const act = <T>(a: Record<string, unknown>): T => core(() => actCard<T>(CoreCard.Passwords, { filters: a }));

interface Saved {
  entry: string | null;
  wrote: boolean;
}

function landed(done: Saved): VaultFilter | undefined {
  if (done.wrote) notifyChanged();
  if (done.entry === null) return undefined;
  const filter = JSON.parse(done.entry) as VaultFilter;
  syncUpsert(POT_VAULT_FILTER, filter);
  return filter;
}

export function isBuiltinFilter(v: unknown): v is BuiltinFilter {
  return ask<boolean>({ q: "isBuiltin", value: t(v) });
}

export function isVaultFilter(v: unknown): v is VaultFilter {
  if (v === undefined) return false;
  return ask<boolean>({ q: "isFilter", value: t(v) });
}

// ── own filters ──────────────────────────────────────────────────────────────

export function loadVaultFilters(): VaultFilter[] {
  return JSON.parse(ask<{ text: string }>({ q: "list" }).text) as VaultFilter[];
}

export interface VaultFilterInput {
  name: string;
  entryIds: string[];
}

/** Create — `undefined` if the name is empty or the store did not take it. */
export function addVaultFilter(input: VaultFilterInput): VaultFilter | undefined {
  const text = t(input);
  if (!ask<boolean>({ q: "usable", input: text })) return undefined;
  return landed(act<Saved>({ op: "add", input: text, id: t(crypto.randomUUID()) }));
}

export function updateVaultFilter(id: string, input: VaultFilterInput): VaultFilter | undefined {
  return landed(act<Saved>({ op: "update", id: t(id), input: t(input) }));
}

/** Delete a filter — its entries stay where they are. */
export function removeVaultFilter(id: string): boolean {
  const done = act<{ removed: boolean; wrote: boolean }>({ op: "remove", id: t(id) });
  if (done.wrote) notifyChanged();
  if (!done.removed) return false;
  syncRemove(POT_VAULT_FILTER, id);
  return true;
}

/** How many of a filter's picked entries still exist. */
export function liveEntryCount(filter: VaultFilter, existingIds: ReadonlySet<string>): number {
  return ask<number>({ q: "live", entryIds: t(filter.entryIds), existing: t([...existingIds]) });
}

// ── built-in filters in the menu ─────────────────────────────────────────────

export function loadFilterMenu(): VaultFilterMenu {
  return JSON.parse(ask<{ text: string }>({ q: "menu" }).text) as VaultFilterMenu;
}

function menuWritten(done: { ok: boolean; wrote: boolean }): boolean {
  if (done.wrote && typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_FILTER_MENU_EVENT));
  return done.ok;
}

/** Show or hide a built-in filter in the menu („Alle" always stays). `false` if the store did not take it. */
export function setBuiltinInMenu(filter: BuiltinFilter, shown: boolean): boolean {
  return menuWritten(act({ op: "menu", filter: t(filter), shown }));
}

// ── registration at the device distributor ──────────────────────────────────

let wired = false;

export function initVaultFiltersSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<VaultFilter>({
    pot: POT_VAULT_FILTER,
    storageKey: VAULT_FILTERS_KEY,
    changeEvents: [VAULT_FILTERS_CHANGED_EVENT],
    // A remote filter may arrive before the cards module stands (card 0.134.5).
    accept: async (item) => {
      await whenCards();
      return isVaultFilter(item);
    },
  });
  // The menu is read and taken by the core, so its value pot stands once the
  // cards module does (card 0.134.5): a menu from another device before that
  // is not taken and comes again with the next sync (P16), and nothing here
  // can change it while the vault's screen waits for the module.
  void whenCards().then(() =>
    registerSyncedValue({
      pot: defineValuePot("setting_vault_filter_menu"),
      read: () => loadFilterMenu(),
      apply: (value) => menuWritten(act({ op: "menuApply", value: t(value) })),
      changeEvents: [VAULT_FILTER_MENU_EVENT],
    }),
  );
}
