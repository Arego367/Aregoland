/**
 * One gate for every way onto a tile screen (2942j).
 *
 * A tile can vanish from the start page for three reasons that have nothing to
 * do with the person's own "show/hide" choice:
 *
 *  1. The FSK level does not reach the tile (`tile:*` in `fsk-catalog.ts`).
 *  2. The guardian switched the world off for a child under 12 (694).
 *  3. The house tile leads nowhere for this account (1129b,
 *     `isSpacesTileHidden`).
 *  4. The Apple app has no Geld tile: it is the donation, and Apple allows money
 *     for the maker only through in-app purchase (3375cj, `isAppleApp`).
 *
 * The start page filtered all three, but the other ways onto the same screen
 * did not: the remembered spot (`ui-restore`), the start-screen setting, a
 * tapped notification at cold start, and a level drop while the screen is open.
 * They all ask this module now, so a fourth reason only has to be added here.
 *
 * Like the catalogue itself this is hiding, not protection (catalogue rule 2):
 * whatever sits behind a tile is decided by the server or the receiver.
 *
 * The person's own visibility choice (`DashboardTilePref.visible`) is NOT part
 * of the gate: a tile hidden by choice is still a place the person may go to,
 * e.g. as start screen.
 */

import { useEffect, useState } from "react";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { isChildWorldOff, CHILD_WORLD_MODE_KEY } from "@/app/lib/child-lock";
import { isSpacesTileHidden } from "@/app/lib/space-join-guardian";
import { isAppleApp } from "@/app/lib/apple-app";
import { FSK_STORAGE_KEY } from "@/app/auth/fsk";
import { IDENTITY_STORAGE_KEY } from "@/app/auth/identity";
import type { DashboardTileId } from "@/app/lib/dashboard-tiles";

// 3642bf: the gate runs in the core (card 0, `fsk.rs`: `SCREEN_TILE`,
// `tile_shown`). The reasons that other cards and the platform own come with
// the question until those cards run in the core (card 0.134).
function gateInputs(): { childWorldOff: boolean; spacesTileHidden: boolean; appleApp: boolean } {
  return { childWorldOff: isChildWorldOff(), spacesTileHidden: isSpacesTileHidden(), appleApp: isAppleApp() };
}

/** The tile behind a screen, or `null` for screens without a tile (settings, chat, …). */
export function tileForScreen(screen: string): DashboardTileId | null {
  return queryCard<DashboardTileId | null>(CoreCard.App, { fsk: { q: "tileForScreen", screen } });
}

/**
 * Would the start page show this tile for this account (ignoring the person's
 * own show/hide choice)? Used by the start page and the start-screen settings.
 */
export function isTileShown(id: DashboardTileId): boolean {
  return queryCard<boolean>(CoreCard.App, { fsk: { q: "tileShown", id, inputs: gateInputs() } });
}

/**
 * {@link isTileShown} for a whole list: the inputs are the account's, not the
 * tile's, so they are asked once. Asked per tile they were most of the core's
 * work before the start page's first picture (7185, card 0.134.5).
 */
export function shownTiles<T extends { id: DashboardTileId }>(tiles: readonly T[]): T[] {
  const inputs = gateInputs();
  return tiles.filter(({ id }) => queryCard<boolean>(CoreCard.App, { fsk: { q: "tileShown", id, inputs } }));
}

/**
 * May the app put this screen up? Screens that are not behind a tile are always
 * reachable here (their own rules live elsewhere).
 */
export function isTileReachable(screen: string): boolean {
  return queryCard<boolean>(CoreCard.App, { fsk: { q: "tileReachable", screen, inputs: gateInputs() } });
}

/** In-page events after which the gate may answer differently. */
const GATE_EVENTS = [
  FSK_UPDATED_EVENT,
  "aregoland-world-mode-changed",
  "aregoland-profile-updated",
] as const;

/**
 * Storage keys (other tab / other window) the gate reads. Other keys are
 * ignored, so a busy key elsewhere does not re-run every gate. `null` is a
 * cleared storage. The house list itself is not watched across tabs: joining
 * or leaving a house arrives here through the profile event in this tab.
 */
const GATE_STORAGE_KEYS: ReadonlySet<string> = new Set([
  FSK_STORAGE_KEY,
  IDENTITY_STORAGE_KEY,
  CHILD_WORLD_MODE_KEY,
]);

/** Call `fn` whenever an input of the gate changed. Returns the unsubscribe. */
export function subscribeTileGate(fn: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || GATE_STORAGE_KEYS.has(e.key)) fn();
  };
  for (const name of GATE_EVENTS) window.addEventListener(name, fn);
  window.addEventListener("storage", onStorage);
  return () => {
    for (const name of GATE_EVENTS) window.removeEventListener(name, fn);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * A counter that moves whenever the gate may answer differently — for
 * `useMemo` deps (the gate reads localStorage, which React cannot observe).
 */
export function useTileGateTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeTileGate(() => setTick((n) => n + 1)), []);
  return tick;
}

/** Live answer of {@link isTileReachable} for one screen. */
export function useTileReachable(screen: string): boolean {
  const tick = useTileGateTick();
  const [reachable, setReachable] = useState(() => isTileReachable(screen));
  useEffect(() => {
    setReachable(isTileReachable(screen));
  }, [screen, tick]);
  return reachable;
}
