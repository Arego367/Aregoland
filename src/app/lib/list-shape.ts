/**
 * How many entries a list had when it was last shown on this device (4433ae,
 * card 0 App Module 0.1.116 „How many rows"). The grey placeholder of the next
 * read draws that many rows, so three people show three grey rows and then
 * three people — nothing jumps. Only the number, per list, never a content.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

const LIST_ROWS_KEY = localKey("aregoland_list_rows", {
  stays: "device",
  why: "Wie viele Einträge eine Liste zuletzt auf diesem Gerät hatte — nur die Zahl, damit die grauen Platzhalter beim nächsten Lesen gleich lang sind.",
});

export type ListShapeId = "moments-window" | "phone-gallery";

function readAll(): Record<string, number> {
  try {
    const v = JSON.parse(readLocal(LIST_ROWS_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** The count the list had last time here, or null on its first open. */
export function rememberedRows(list: ListShapeId): number | null {
  const n = readAll()[list];
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** After a finished read: keep the count for the next one (a refused write only loses the hint). */
export function rememberRows(list: ListShapeId, count: number): void {
  const all = readAll();
  if (all[list] === count) return;
  all[list] = Math.max(0, Math.floor(count));
  writeLocal(LIST_ROWS_KEY, JSON.stringify(all));
}

/**
 * How many placeholder rows to draw: as many as last time, at most what fills
 * the visible height; on the first open a full visible height.
 */
export function placeholderCount(remembered: number | null, fitting: number): number {
  const fit = Math.max(1, Math.floor(fitting));
  if (remembered === null) return fit;
  return Math.max(1, Math.min(remembered, fit));
}
