// Aufgabe 1338: Eine zentrale Quelle der Modul-Farben. Vorher lebten die
// nur als `TILE_CATALOG` lokal in DashboardScreen.tsx — andere Screens
// (Spaces, Welt, Settings-Icons) referenzierten dieselben Farben hartkodiert.
// Hier sind sie einmal definiert; alle Konsumenten ziehen aus dieser Datei.
//
// Aufgabe 434b: Die früheren harten Tailwind-Paare (bg-pink-600 …) sind durch
// die Icon-Palette aus theme.css ersetzt. Jedes Modul bekommt EINEN Palette-Ton
// (gleiche OKLCH-Helligkeit, nur Farbton variiert, Auto-Kontrast gegen den
// aktiven Grund). Die Glyphen selbst bleiben fest zugeordnet (siehe DashboardScreen
// / SettingsScreen) — nur die Farbe kommt aus der Palette. Klassen müssen als
// volle Literale stehen bleiben, damit der Tailwind-Scanner sie generiert.

import type { DashboardTileId } from "./dashboard-tiles";

export interface ModuleColor {
  /** Voll-deckende Kachel (z.B. Dashboard) — Palette-`solid`-Ton, weißer Glyph. */
  bg: string;
  /** Transparente Tönung (z.B. Settings-Icon-Tile) — Palette-`soft`-Ton. */
  bgSoft: string;
  /**
   * Glyph-/Text-Farbe passend zu bgSoft. Der Auto-Kontrast klemmt sie gegen den
   * THEME-Grund, nicht gegen die Tönung darunter — die Helligkeiten
   * (`--icon-l-light`/`-dark`) sind darum eigens am Muster `text` auf `bgSoft`
   * gemessen, damit das Paar die Norm hält.
   */
  text: string;
  /** Ring (Focus, Borders) im selben Ton. */
  ring: string;
}

export const MODULE_COLORS: Record<DashboardTileId, ModuleColor> = {
  menschen:  { bg: "bg-icon-pink-solid",   bgSoft: "bg-icon-pink-soft",   text: "text-icon-pink",   ring: "ring-icon-pink" },
  calendar:  { bg: "bg-icon-violet-solid", bgSoft: "bg-icon-violet-soft", text: "text-icon-violet", ring: "ring-icon-violet" },
  kreis:     { bg: "bg-icon-blue-solid",   bgSoft: "bg-icon-blue-soft",   text: "text-icon-blue",   ring: "ring-icon-blue" },
  // Die 8er-Palette ist mit 9 Kacheln voll — Tagebuch teilt sich pink mit
  // Menschen (im 2-Spalten-Default-Raster nicht direkt benachbart).
  diary:     { bg: "bg-icon-pink-solid",   bgSoft: "bg-icon-pink-soft",   text: "text-icon-pink",   ring: "ring-icon-pink" },
  community: { bg: "bg-icon-amber-solid",  bgSoft: "bg-icon-amber-soft",  text: "text-icon-amber",  ring: "ring-icon-amber" },
  world:     { bg: "bg-icon-teal-solid",   bgSoft: "bg-icon-teal-soft",   text: "text-icon-teal",   ring: "ring-icon-teal" },
  discover:  { bg: "bg-icon-indigo-solid", bgSoft: "bg-icon-indigo-soft", text: "text-icon-indigo", ring: "ring-icon-indigo" },
  money:     { bg: "bg-icon-green-solid",  bgSoft: "bg-icon-green-soft",  text: "text-icon-green",  ring: "ring-icon-green" },
  cloud:     { bg: "bg-icon-cyan-solid",   bgSoft: "bg-icon-cyan-soft",   text: "text-icon-cyan",   ring: "ring-icon-cyan" },
  // 597: Der Tresor teilt indigo mit Entdecken (Entwurf Tresor-597.html), wie
  // Tagebuch und Menschen sich pink teilen.
  // Kochen carries amber, the tone of the Essen card in Alltag (0.1.106).
  cooking:   { bg: "bg-icon-amber-solid",  bgSoft: "bg-icon-amber-soft",  text: "text-icon-amber",  ring: "ring-icon-amber" },
  passwords: { bg: "bg-icon-indigo-solid", bgSoft: "bg-icon-indigo-soft", text: "text-icon-indigo", ring: "ring-icon-indigo" },
};

export function moduleColor(id: DashboardTileId): ModuleColor {
  return MODULE_COLORS[id];
}
