/**
 * Der Start-Bildschirm: welche Kachel die App beim Öffnen zeigt.
 *
 * Eigene Datei, weil drei Stellen ihn schreiben (Einstellungs-Seite, App-Start,
 * Verwalter-Einstellung beim Kind) und ein Schlüssel genau EINE Antwort auf
 * „reist das?" hat — hier steht sie.
 *
 * Since 3642q the rules run in the core (`core/src/cards/dashboard/start.rs`):
 * the old names and what they mean now, the choices, the boot decision and
 * what `landingScreen` reads. This file is the adapter; the gate (card 0's
 * `isTileReachable`) is asked here and handed in, the tapped notification and
 * the remembered spot stay with their callers.
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";

export const START_SCREEN_KEY = localKey("aregoland_start_screen", {
  stays: "unserved",
  why: "Die eigene Wahl des Start-Bildschirms reist zu keinem anderen eigenen Gerät; beim Kind setzt sie der Verwalter-Kanal je Gerät.",
});

/** The screens a stored start screen may open (the core's table). */
export const START_SCREEN_CHOICES: readonly string[] = filledOnTouch([] as string[], (t) => {
  t.push(...queryCard<string[]>(CoreCard.Dashboard, { start: { q: "choices" } }));
});

/**
 * The screen the app starts on from the stored choice (`App.tsx`): an old
 * name is written back under its current one; a choice the gate refuses
 * starts on the start page — silently, as everywhere with FSK (1057d, 2942j).
 * `chosen`: the stored choice was taken (the caller sets „back" to the start
 * page).
 */
export function startScreenAtBoot(isReachable: (screen: string) => boolean): { screen: string; chosen: boolean } {
  const reachable = START_SCREEN_CHOICES.filter(isReachable);
  return actCard<{ screen: string; chosen: boolean }>(CoreCard.Dashboard, { start: { op: "boot", reachable } });
}

/**
 * `landingScreen`'s last source: what the store holds (past the shelf), under
 * its current name; `null` when nothing is there.
 */
export function storedStartScreen(): string | null {
  return queryCard<string | null>(CoreCard.Dashboard, { start: { q: "landing" } });
}

/** The stored choice through the shelf (2943 I MED 1: shelf-aware). */
export function savedStartScreen(): string | null {
  return queryCard<string | null>(CoreCard.Dashboard, { start: { q: "saved" } });
}

/** The person's own choice; `true` when it landed in the store. */
export function saveStartScreen(id: string): boolean {
  return actCard<boolean>(CoreCard.Dashboard, { start: { op: "save", screen: id } });
}
