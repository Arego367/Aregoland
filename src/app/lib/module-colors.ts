// Aufgabe 1338: Eine zentrale Quelle der Modul-Farben. Vorher lebten die
// nur als `TILE_CATALOG` lokal in DashboardScreen.tsx — andere Screens
// (Spaces, Welt, Settings-Icons) referenzierten dieselben Farben hartkodiert.
// Hier sind sie einmal definiert; alle Konsumenten ziehen aus dieser Datei.

import type { DashboardTileId } from "./dashboard-tiles";

export interface ModuleColor {
  /** Tailwind-Klasse fuer voll-deckenden Hintergrund (z.B. Dashboard-Kachel). */
  bg: string;
  /** Tailwind-Klasse fuer transparenten Hintergrund (z.B. Settings-Icon-Tile). */
  bgSoft: string;
  /** Tailwind-Klasse fuer den Text-Ton (passend zu bgSoft). */
  text: string;
  /** Tailwind-Klasse fuer den Ring (Focus, Borders). */
  ring: string;
}

export const MODULE_COLORS: Record<DashboardTileId, ModuleColor> = {
  menschen:  { bg: "bg-pink-600",    bgSoft: "bg-pink-500/20",    text: "text-pink-400",    ring: "ring-pink-500" },
  calendar:  { bg: "bg-purple-600",  bgSoft: "bg-purple-500/20",  text: "text-purple-400",  ring: "ring-purple-500" },
  community: { bg: "bg-orange-600",  bgSoft: "bg-orange-500/20",  text: "text-orange-400",  ring: "ring-orange-500" },
  world:     { bg: "bg-emerald-600", bgSoft: "bg-emerald-500/20", text: "text-emerald-400", ring: "ring-emerald-500" },
  discover:  { bg: "bg-indigo-600",  bgSoft: "bg-indigo-500/20",  text: "text-indigo-400",  ring: "ring-indigo-500" },
  money:     { bg: "bg-green-600",   bgSoft: "bg-green-500/20",   text: "text-green-400",   ring: "ring-green-500" },
  cloud:     { bg: "bg-teal-600",    bgSoft: "bg-teal-500/20",    text: "text-teal-400",    ring: "ring-teal-500" },
};

export function moduleColor(id: DashboardTileId): ModuleColor {
  return MODULE_COLORS[id];
}
