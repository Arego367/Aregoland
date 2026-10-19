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
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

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
  | "areas"
  | "pocketMoney"
  | "rewards";

const AREAS: readonly KreisNewsArea[] = [
  "moments", "pinboard", "bring", "food", "polls", "timetable", "costs", "budget", "areas", "pocketMoney", "rewards",
];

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

function isArea(v: unknown): v is KreisNewsArea {
  return typeof v === "string" && (AREAS as readonly string[]).includes(v);
}

export function loadKreisNews(): Record<string, KreisNewsEntry> {
  const raw = readLocal(KREIS_NEWS_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, KreisNewsEntry> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as { at?: unknown; areas?: unknown } | null;
      if (!key || !v || typeof v.at !== "number" || !Array.isArray(v.areas)) continue;
      const areas = v.areas.filter(isArea);
      if (areas.length > 0) out[key] = { at: v.at, areas: Array.from(new Set(areas)) };
    }
    return out;
  } catch {
    return {};
  }
}

function save(all: Record<string, KreisNewsEntry>): void {
  writeLocal(KREIS_NEWS_KEY, JSON.stringify(all));
  try { window.dispatchEvent(new CustomEvent(KREIS_NEWS_CHANGED_EVENT)); } catch { /* no window */ }
}

/**
 * The place the person has open right now (a group id, {@link KREIS_NEWS_KIDS}
 * or null). Set by the Kreis while a window stands; news for it is shown live
 * and not stored.
 */
let viewing: string | null = null;

function pageVisible(): boolean {
  try { return document.visibilityState === "visible"; } catch { return false; }
}

export function setKreisNewsViewing(key: string | null): void {
  viewing = key;
}

/**
 * Note that a member's content for `key` arrived. Returns true when it was
 * stored as unseen — false when the person is looking at that place already.
 */
export function noteKreisNews(key: string, area: KreisNewsArea, now = Date.now()): boolean {
  if (!key || !isArea(area)) return false;
  // Looking means the window stands AND the app is in front; news that comes
  // while the phone lies in the pocket is stored like any other.
  if (viewing === key && pageVisible()) {
    try {
      window.dispatchEvent(new CustomEvent<KreisNewsLiveDetail>(KREIS_NEWS_LIVE_EVENT, { detail: { key, area } }));
    } catch { /* no window */ }
    return false;
  }
  const all = loadKreisNews();
  const before = all[key];
  const areas = before ? before.areas.filter((a) => a !== area) : [];
  all[key] = { at: now, areas: [...areas, area] };
  save(all);
  return true;
}

/** The person opened `key`: hand over what was new there and clear it. */
export function takeKreisNews(key: string): KreisNewsArea[] {
  const all = loadKreisNews();
  const entry = all[key];
  if (!entry) return [];
  delete all[key];
  save(all);
  return entry.areas;
}

/** Drop the news of places that no longer exist here (group removed, left). */
export function pruneKreisNews(existing: ReadonlySet<string>): void {
  const all = loadKreisNews();
  let changed = false;
  for (const key of Object.keys(all)) {
    if (!existing.has(key)) {
      delete all[key];
      changed = true;
    }
  }
  if (changed) save(all);
}

/** The places with something unseen, newest first. */
export function kreisNewsKeys(): string[] {
  return Object.entries(loadKreisNews())
    .sort((a, b) => b[1].at - a[1].at)
    .map(([key]) => key);
}

/** Is `v` one of the areas a „Neu" can stand on? */
export function isKreisNewsArea(v: unknown): v is KreisNewsArea {
  return isArea(v);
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
