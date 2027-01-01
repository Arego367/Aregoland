/**
 * „Ausblenden" of a Nest's „Braucht deine Aufmerksamkeit" on ALL own devices
 * (5560a, part 1 of 5152; Aras Q1221 on 5152g; card 10 10.60).
 *
 * Per Nest the reason keys the person hid lie in one entry
 * `{ id, keys, updatedAt }` of the pot `setting_nest_attention_hidden` at the
 * device distributor (last write wins per Nest, E2E over the own-device
 * channel, no server). The entry is keyed by the Nest's DEVICE ID, not its
 * address: another own device may know the same Nest under another address.
 * An empty `keys` stays as an entry (no deletion note needed) so a later
 * „shown again" also travels.
 *
 * A taken remote entry fires {@link NEST_ATTENTION_HIDDEN_EVENT}, so an open
 * page or card drops the box at once.
 *
 * What THIS device last saw as the Nest's reasons stays here
 * (`aregoland_nest_attention_seen`): a hidden key is dropped only for a reason
 * this device saw before and now sees gone (`prunedHidden`, nest-state.ts) —
 * a device with an old view never undoes another device's fresh hide.
 */
import { definePot, registerJsonArrayPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey, readLocal, readLocalList, writeLocal } from "@/app/lib/local-store";
import { prunedHidden } from "@/app/components/cloud/nest-state";

export interface NestAttentionHidden {
  /** The Nest's device id (or `url:<address>` while it is not known yet). */
  id: string;
  /** The hidden reason keys (`attentionReasons` in nest-state.ts). */
  keys: string[];
  updatedAt: string;
}

const POT_NEST_ATTENTION_HIDDEN = definePot<NestAttentionHidden>("setting_nest_attention_hidden");
const HIDDEN_KEY = localKey("aregoland_nest_attention_hidden_ids", { travels: "pot", pot: "setting_nest_attention_hidden" });
/** Before 5560: per Nest ADDRESS, this device only — still read until the Nest's entry is written. */
const OLD_HIDDEN_KEY = localKey("aregoland_nest_attention_hidden", {
  stays: "marker",
  why: "Alter Merker (vor 5560) der ausgeblendeten Gründe je Nest-Adresse; wird nur noch gelesen, bis der Eintrag je Nest geschrieben ist.",
});
const SEEN_KEY = localKey("aregoland_nest_attention_seen", {
  stays: "marker",
  why: "Welche Gründe dieses Gerät zuletzt beim Nest sah — ein ausgeblendeter Grund fällt nur heraus, wenn DIESES Gerät ihn verschwinden sah.",
});

export const NEST_ATTENTION_HIDDEN_EVENT = "aregoland-nest-attention-hidden";

/** The key of a Nest in the hidden set: its device id, else its address. */
export function nestAttentionKey(nestId: string | null | undefined, url: string): string {
  return nestId || `url:${url}`;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);

function isEntry(v: unknown): v is NestAttentionHidden {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  return typeof e.id === "string" && !!e.id && Array.isArray(e.keys) && typeof e.updatedAt === "string";
}

function readOld(url: string): string[] {
  try {
    const v = JSON.parse(readLocal(OLD_HIDDEN_KEY) || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? strings((v as Record<string, unknown>)[url]) : [];
  } catch {
    return [];
  }
}

/** The hidden reason keys of a Nest — its entry, or the old per-address marker while it has none. */
export function readNestHidden(nestKey: string, url: string): string[] {
  const entry = readLocalList<NestAttentionHidden>(HIDDEN_KEY).find((e) => isEntry(e) && e.id === nestKey);
  return entry ? strings(entry.keys) : readOld(url);
}

/** Write a Nest's hidden set here and send it to the own devices. `false` if the store did not take it. */
export function writeNestHidden(nestKey: string, keys: readonly string[]): boolean {
  const entry: NestAttentionHidden = { id: nestKey, keys: [...keys], updatedAt: new Date().toISOString() };
  const all = readLocalList<NestAttentionHidden>(HIDDEN_KEY).filter((e) => isEntry(e) && e.id !== nestKey);
  all.push(entry);
  if (!writeLocal(HIDDEN_KEY, JSON.stringify(all))) return false;
  syncUpsert(POT_NEST_ATTENTION_HIDDEN, entry);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NEST_ATTENTION_HIDDEN_EVENT));
  return true;
}

function readSeenAll(): Record<string, unknown> {
  try {
    const v = JSON.parse(readLocal(SEEN_KEY) || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** The reasons this device last saw at the Nest — null when it never looked. */
export function readNestSeenReasons(nestKey: string): string[] | null {
  const v = readSeenAll()[nestKey];
  return Array.isArray(v) ? strings(v) : null;
}

export function writeNestSeenReasons(nestKey: string, keys: readonly string[]): void {
  const all = readSeenAll();
  all[nestKey] = [...keys];
  writeLocal(SEEN_KEY, JSON.stringify(all));
}

/**
 * 5561: this device read the Nest's reasons now (`current`) — note them as
 * seen and drop the hidden keys of reasons it saw go away (`prunedHidden`),
 * as the Nest page does. Answers the hidden set after that.
 */
export function noteNestReasons(nestKey: string, url: string, current: readonly string[]): string[] {
  const now = readNestHidden(nestKey, url);
  const kept = prunedHidden(now, readNestSeenReasons(nestKey), current);
  writeNestSeenReasons(nestKey, current);
  if (kept.length !== now.length) writeNestHidden(nestKey, kept);
  return kept;
}

/** Forget what this device last saw at this Nest (7245: a test run's made-up Nest). */
export function forgetNestSeenReasons(nestKey: string): void {
  const all = readSeenAll();
  if (!(nestKey in all)) return;
  delete all[nestKey];
  writeLocal(SEEN_KEY, JSON.stringify(all));
}

let wired = false;

/** Once in the start chain (BackgroundPiece, before initSyncEngine). */
export function initNestAttentionSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<NestAttentionHidden>({
    pot: POT_NEST_ATTENTION_HIDDEN,
    storageKey: HIDDEN_KEY,
    changeEvents: [NEST_ATTENTION_HIDDEN_EVENT],
    accept: (item) => isEntry(item) && item.keys.every((k) => typeof k === "string"),
  });
}
