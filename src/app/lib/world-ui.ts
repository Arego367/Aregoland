/**
 * Welt — UI-Helfer (Symbol-Auswahl) — aus WorldScreen extrahiert damit
 * Editor-Komponenten sie ohne react-refresh-Warnung importieren können.
 *
 * Die Kachel-Farbe steht NICHT hier: sie kommt aus der Icon-Palette über die
 * Farb-Auswahl (`0 App Module.md` 0.1.42, `ColorPicker`). Das frühere
 * `WORLD_GRADIENTS` (acht harte Tailwind-Verlaufspaare) ist damit weg.
 */

import {
  Bookmark,
  Filter as FilterIcon,
  Newspaper,
  MessageSquare,
  Globe,
  Tv,
  Headphones,
  Music,
  Film,
  type LucideIcon,
} from "lucide-react";

/**
 * Die neun Symbole samt i18n-Schlüssel ihres lesbaren Namens. Der Name steht
 * bei jedem Eintrag mit dabei, nicht in einer zweiten Liste: die Symbol-Auswahl
 * (`0 App Module.md` 0.1.47) verlangt zu jedem Symbol einen Namen in Worten —
 * ein Bild allein trägt nie die Bedeutung. Vorher stand hier der rohe Schlüssel
 * („Newspaper-Icon wählen"), also ein englischer Bezeichner in einer deutschen
 * Oberfläche.
 */
export const WORLD_ICON_OPTIONS: { key: string; icon: LucideIcon; nameKey: string }[] = [
  { key: "Newspaper",     icon: Newspaper,     nameKey: "world.iconNameNewspaper" },
  { key: "MessageSquare", icon: MessageSquare, nameKey: "world.iconNameMessage" },
  { key: "Globe",         icon: Globe,         nameKey: "world.iconNameGlobe" },
  { key: "Tv",            icon: Tv,            nameKey: "world.iconNameTv" },
  { key: "Headphones",    icon: Headphones,    nameKey: "world.iconNameHeadphones" },
  { key: "Music",         icon: Music,         nameKey: "world.iconNameMusic" },
  { key: "Film",          icon: Film,          nameKey: "world.iconNameFilm" },
  { key: "Bookmark",      icon: Bookmark,      nameKey: "world.iconNameBookmark" },
  { key: "Filter",        icon: FilterIcon,    nameKey: "world.iconNameFilter" },
];

export function iconFromKey(key: string): LucideIcon {
  return WORLD_ICON_OPTIONS.find((opt) => opt.key === key)?.icon ?? FilterIcon;
}
