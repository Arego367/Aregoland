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
 */

import { definePot, defineValuePot, registerJsonArrayPot, registerSyncedValue, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const VAULT_FILTERS_KEY = localKey("aregoland_vault_filters", { travels: "pot", pot: "vault_filter" });
export const VAULT_FILTER_MENU_KEY = localKey("aregoland_vault_filter_menu", { travels: "pot", pot: "setting_vault_filter_menu" });

export type BuiltinFilter = "all" | "passwords" | "codes" | "passkeys" | "cards" | "tickets";
/** 597cu: „Passkeys" after „2FA-Codes", as the template draws it. */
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

const MAX_NAME = 60;
const MAX_ENTRIES = 5000;

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_FILTERS_CHANGED_EVENT));
}

export function isBuiltinFilter(v: unknown): v is BuiltinFilter {
  return typeof v === "string" && (BUILTIN_FILTERS as readonly string[]).includes(v);
}

export function isVaultFilter(v: unknown): v is VaultFilter {
  if (!v || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  return (
    typeof f.id === "string" &&
    typeof f.name === "string" &&
    f.name.trim().length > 0 &&
    Array.isArray(f.entryIds) &&
    f.entryIds.length <= MAX_ENTRIES &&
    f.entryIds.every((x) => typeof x === "string") &&
    typeof f.createdAt === "string" &&
    typeof f.updatedAt === "string"
  );
}

// ── own filters ──────────────────────────────────────────────────────────────

export function loadVaultFilters(): VaultFilter[] {
  try {
    const raw = readLocal(VAULT_FILTERS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isVaultFilter) : [];
  } catch {
    return [];
  }
}

function saveAll(list: VaultFilter[]): boolean {
  const written = writeLocal(VAULT_FILTERS_KEY, JSON.stringify(list));
  notifyChanged();
  return written;
}

export interface VaultFilterInput {
  name: string;
  entryIds: string[];
}

function clean(input: VaultFilterInput): VaultFilterInput | null {
  const name = input.name.trim().slice(0, MAX_NAME);
  if (!name) return null;
  return { name, entryIds: [...new Set(input.entryIds)].slice(0, MAX_ENTRIES) };
}

/** Create — `undefined` if the name is empty or the store did not take it. */
export function addVaultFilter(input: VaultFilterInput): VaultFilter | undefined {
  const fields = clean(input);
  if (!fields) return undefined;
  const all = loadVaultFilters();
  const now = new Date().toISOString();
  const filter: VaultFilter = { ...fields, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
  all.push(filter);
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_VAULT_FILTER, filter);
  return filter;
}

export function updateVaultFilter(id: string, input: VaultFilterInput): VaultFilter | undefined {
  const fields = clean(input);
  if (!fields) return undefined;
  const all = loadVaultFilters();
  const idx = all.findIndex((f) => f.id === id);
  if (idx < 0) return undefined;
  const next: VaultFilter = { ...fields, id, createdAt: all[idx].createdAt, updatedAt: new Date().toISOString() };
  all[idx] = next;
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_VAULT_FILTER, next);
  return next;
}

/** Delete a filter — its entries stay where they are. */
export function removeVaultFilter(id: string): boolean {
  const before = loadVaultFilters();
  const all = before.filter((f) => f.id !== id);
  if (all.length === before.length) return false;
  if (!saveAll(all)) return false;
  syncRemove(POT_VAULT_FILTER, id);
  return true;
}

/** How many of a filter's picked entries still exist. */
export function liveEntryCount(filter: VaultFilter, existingIds: ReadonlySet<string>): number {
  return filter.entryIds.filter((id) => existingIds.has(id)).length;
}

// ── built-in filters in the menu ─────────────────────────────────────────────

function normalizeMenu(v: unknown): VaultFilterMenu {
  const hidden = v && typeof v === "object" && Array.isArray((v as VaultFilterMenu).hidden) ? (v as VaultFilterMenu).hidden : [];
  return { hidden: [...new Set(hidden.filter((h): h is BuiltinFilter => isBuiltinFilter(h) && h !== "all"))] };
}

export function loadFilterMenu(): VaultFilterMenu {
  try {
    return normalizeMenu(JSON.parse(readLocal(VAULT_FILTER_MENU_KEY) ?? "null"));
  } catch {
    return { hidden: [] };
  }
}

function writeMenu(menu: VaultFilterMenu): boolean {
  const ok = writeLocal(VAULT_FILTER_MENU_KEY, JSON.stringify(menu));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_FILTER_MENU_EVENT));
  return ok;
}

/** Show or hide a built-in filter in the menu („Alle" always stays). `false` if the store did not take it. */
export function setBuiltinInMenu(filter: BuiltinFilter, shown: boolean): boolean {
  if (filter === "all") return true;
  const menu = loadFilterMenu();
  const hidden = shown ? menu.hidden.filter((h) => h !== filter) : [...new Set([...menu.hidden, filter])];
  return writeMenu({ hidden });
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
    accept: (item) => isVaultFilter(item),
  });
  registerSyncedValue({
    pot: defineValuePot("setting_vault_filter_menu"),
    read: () => loadFilterMenu(),
    apply: (value) => writeMenu(normalizeMenu(value)),
    changeEvents: [VAULT_FILTER_MENU_EVENT],
  });
}
