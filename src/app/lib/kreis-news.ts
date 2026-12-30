/**
 * What is new in the Kreis, per group (3454).
 *
 * Aras got „Neues im Kreis", tapped it, and found a Kreis in which nothing
 * said what was new or where. The wake-up is content-free — it cannot carry
 * the group (iron rule, `notification-target.ts`). So the device itself notes,
 * the moment a member's content is filed here, WHICH group got WHAT, and the
 * Kreis shows it until the person has looked: a „Neu" on the group's row, and
 * inside the group window on each area that changed.
 *
 * A group is keyed by its id; pocket money, family points and the other
 * child things live in the children window and share the key {@link KREIS_NEWS_KIDS}.
 *
 * Only what another person did counts. The callers are the receive handlers in
 * `use-p2p-handlers.ts`, and they note only a stand that is really new on this
 * device — a resend of something already here notes nothing.
 *
 * 3642x: the record, its rules and the place being looked at live in the core
 * (card 11, `core/src/cards/circle/news.rs`, in the cards module — card
 * 0.134.5). This file is the adapter: the events, the page's visibility and
 * {@link storesChangedBy} stay here. The Kreis screen loads only once the
 * cards module stands (`screen-chunks.ts`); receivers await it
 * (`kreis-news-notice.ts`).
 */

import { localKey, readLocal } from "@/app/lib/local-store";
import { actCard, CoreCard, CoreRefused, queryCard, queryCardOr } from "@/app/lib/core/app-core";

/** The children window — not a group, but a place in the Kreis of its own. */
export const KREIS_NEWS_KIDS = "kids";

/** The areas a „Neu" can stand on. The group ones are the area keys of 11.17. */
export type KreisNewsArea =
  | "moments"
  | "pinboard"
  | "bring"
  | "food"
  | "polls"
  | "timetable"
  | "costs"
  | "budget"
  | "points"
  | "areas"
  | "pocketMoney"
  | "rewards";

/** The word for each area, as „Neu: …" names it (row subtitle, notification). */
export const KREIS_NEWS_AREA_LABEL: Record<KreisNewsArea, string> = {
  moments: "kreis.areaMoments",
  pinboard: "kreis.areaPinboard",
  bring: "kreis.areaBring",
  food: "kreis.areaFood",
  polls: "kreis.areaPolls",
  timetable: "kreis.areaTimetable",
  costs: "kreis.areaCosts",
  budget: "kreis.areaBudget",
  points: "kreis.areaPoints",
  areas: "kreis.newsAreas",
  pocketMoney: "kreis.newsPocketMoney",
  rewards: "kreis.newsRewards",
};

export interface KreisNewsEntry {
  /** When the newest of it arrived here (this device's clock). */
  at: number;
  /** What is new, in the order it arrived, each once. */
  areas: KreisNewsArea[];
}

export const KREIS_NEWS_KEY = localKey("aregoland_kreis_news", {
  stays: "device",
  why: "What this device received in the Kreis and the person has not looked at yet. Every device receives the content itself and the person looks on each device separately; a „Neu“ cleared on the phone must not hide what the computer has not shown yet.",
});

/** Fired on every change, so an open Kreis redraws its marks. */
export const KREIS_NEWS_CHANGED_EVENT = "aregoland-kreis-news-changed";

/**
 * Fired when news arrives for the place the person is looking at right now —
 * it is not stored (they are looking), but the open window marks the area.
 */
export const KREIS_NEWS_LIVE_EVENT = "aregoland-kreis-news-live";

export interface KreisNewsLiveDetail {
  key: string;
  area: KreisNewsArea;
}

/** A JavaScript `TypeError` of the web code, as the core refuses it. */
function rethrown(err: unknown): never {
  if (err instanceof CoreRefused && err.rule === "kreis-news-type-error") throw new TypeError("Cannot read properties of undefined (reading 'filter')");
  throw err;
}

function changed(): void {
  try { window.dispatchEvent(new CustomEvent(KREIS_NEWS_CHANGED_EVENT)); } catch { /* no window */ }
}

/**
 * The record as the web code read it — broken entries and unknown areas
 * dropped. Empty while the cards module loads (only the Kreis screen reads
 * it, and that loads after the module).
 */
export function loadKreisNews(): Record<string, KreisNewsEntry> {
  const text = queryCardOr<string, null>(CoreCard.Circle, { news: { q: "load" } }, null);
  return text === null ? {} : (JSON.parse(text) as Record<string, KreisNewsEntry>);
}

function pageVisible(): boolean {
  try { return document.visibilityState === "visible"; } catch { return false; }
}

/**
 * The place the person has open right now (a group id, {@link KREIS_NEWS_KIDS}
 * or null). Set by the Kreis while a window stands; news for it is shown live
 * and not stored.
 */
export function setKreisNewsViewing(key: string | null): void {
  actCard(CoreCard.Circle, { news: { op: "viewing", key } });
}

/**
 * Note that a member's content for `key` arrived. Returns true when it was
 * stored as unseen — false when the person is looking at that place already
 * (then the open window hears it live). Looking means the window stands AND
 * the app is in front; news that comes while the phone lies in the pocket is
 * stored like any other.
 */
export function noteKreisNews(key: string, area: KreisNewsArea, now = Date.now()): boolean {
  let done: { stored: boolean; live: boolean; saved: boolean };
  try {
    done = actCard(CoreCard.Circle, { news: { op: "note", key, area: area ?? null, now, visible: pageVisible() } });
  } catch (err) {
    rethrown(err);
  }
  if (done.live) {
    try {
      window.dispatchEvent(new CustomEvent<KreisNewsLiveDetail>(KREIS_NEWS_LIVE_EVENT, { detail: { key, area } }));
    } catch { /* no window */ }
  }
  if (done.saved) changed();
  return done.stored;
}

/** The person opened `key`: hand over what was new there and clear it. */
export function takeKreisNews(key: string): KreisNewsArea[] {
  const done = actCard<{ areas: KreisNewsArea[] | null; saved: boolean }>(CoreCard.Circle, { news: { op: "take", key } });
  if (done.saved) changed();
  return done.areas ?? (undefined as unknown as KreisNewsArea[]);
}

/** Drop the news of places that no longer exist here (group removed, left). */
export function pruneKreisNews(existing: ReadonlySet<string>): void {
  const done = actCard<{ saved: boolean }>(CoreCard.Circle, { news: { op: "prune", keep: [...existing] } });
  if (done.saved) changed();
}

/**
 * The places with something unseen, newest first. Nothing while the cards
 * module loads: a coarse tap then opens the list (App.tsx), its loading state.
 * `since` (7100): only what arrived from then on — the news a notice reports.
 */
export function kreisNewsKeys(since?: number): string[] {
  const keys = queryCardOr<string[], string[]>(CoreCard.Circle, { news: { q: "keys" } }, []);
  if (since === undefined) return keys;
  const news = loadKreisNews();
  return keys.filter((k) => (news[k]?.at ?? 0) >= since);
}

/** Is `v` one of the areas a „Neu" can stand on? (The receivers ask after `whenCards()`.) */
export function isKreisNewsArea(v: unknown): v is KreisNewsArea {
  return queryCard<boolean>(CoreCard.Circle, { news: { q: "isArea", value: v === undefined ? null : v } });
}

/**
 * Run a receiving door and say whether it changed what lies under any of the
 * named stores. A resend of what is here already writes the same bytes, so it
 * reads as unchanged — only a stand that is new on this device counts.
 */
export function storesChangedBy<T>(storeNames: readonly string[], apply: () => T): { result: T; changed: boolean } {
  const before = storeNames.map((n) => readLocal(n));
  const result = apply();
  const changed = storeNames.some((n, i) => readLocal(n) !== before[i]);
  return { result, changed };
}
