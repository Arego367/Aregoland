/**
 * The pocket money configs (11.14) as card 11's part `pocketMoney` in the core
 * (`core/src/cards/circle/pocket_money.rs`, cards module; cover 4456, piece
 * 4456r): the configs per child, a child's config over its ids, the shape a
 * config must have, lifting stored credits into `carried` records, setting a
 * config (the old schedule closed at the change), a received config and
 * pocket money of no known child. An adapter: it hands in the child's ids
 * (card 2), today and the time, mirrors what the core wrote to the own
 * devices and tells the screens. `pocket-money.ts` re-exports it.
 */
import { syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { askCircle } from "@/app/lib/core/pocket-money-core";
import type { PocketMoneyConfig, PocketMoneyEntry, PocketMoneyRhythm } from "@/app/lib/pocket-money";

const POT_CONFIG = definePot<PocketMoneyConfig>("pocket_money_config");
const POT_ENTRY = definePot<PocketMoneyEntry>("pocket_money_entry");
/** Same text as `POCKET_MONEY_EVENT` in `pocket-money.ts` (no load-time import across the pair). */
const EVENT = "aregoland-pocket-money-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* noop */ }
}

/** The local day `YYYY-MM-DD` (the platform's clock and zone). */
function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The `carried` records the core wrote go to the own devices, and the screens hear of them. */
function mirrorFresh(fresh: string): void {
  const list = JSON.parse(fresh) as PocketMoneyEntry[];
  if (!list.length) return;
  for (const e of list) syncUpsert(POT_ENTRY, e);
  notify();
}

export function loadPocketMoneyConfigs(): Record<string, PocketMoneyConfig> {
  return JSON.parse(askCircle<string>("pocketMoney", false, { q: "configs" })) as Record<string, PocketMoneyConfig>;
}

export function getPocketMoneyConfig(childId: string): PocketMoneyConfig | null {
  const out = askCircle<string | null>("pocketMoney", false, { q: "config", child: String(childId), aliases: [...childAliasSet(childId)] });
  return out === null ? null : (JSON.parse(out) as PocketMoneyConfig);
}

export function hasUnassignedPocketMoney(childIds: readonly string[]): boolean {
  const known = new Set<string>();
  for (const id of childIds) for (const alias of childAliasSet(id)) known.add(alias);
  return askCircle<boolean>("pocketMoney", false, { q: "unassigned", known: [...known] });
}

export function liftPocketMoneyCarried(childId: string): PocketMoneyConfig | null {
  const out = askCircle<{ config: string | null; fresh: string }>("pocketMoney", true, { op: "lift", child: String(childId), aliases: [...childAliasSet(childId)] });
  mirrorFresh(out.fresh);
  return out.config === null ? null : (JSON.parse(out.config) as PocketMoneyConfig);
}

export function setPocketMoneyConfig(args: {
  childId: string;
  amountCents: number;
  rhythm: PocketMoneyRhythm;
  weekday?: number;
  dayOfMonth?: number;
  active: boolean;
  configuredBy: string;
}): PocketMoneyConfig | null {
  const out = askCircle<{ config: string | null; fresh: string }>("pocketMoney", true, {
    op: "set", args: JSON.stringify(args), aliases: [...childAliasSet(args.childId)], today: todayLocal(), at: new Date().toISOString(),
  });
  mirrorFresh(out.fresh);
  if (out.config === null) return null;
  const config = JSON.parse(out.config) as PocketMoneyConfig;
  syncUpsert(POT_CONFIG, config);
  notify();
  return config;
}

export function applyIncomingPocketMoneyConfig(raw: unknown): boolean {
  const out = askCircle<{ taken: boolean; fresh: string; written: boolean }>("pocketMoney", true, { op: "incoming", raw: JSON.stringify(raw ?? null), now: Date.now() });
  mirrorFresh(out.fresh);
  if (out.written) notify();
  return out.taken;
}
