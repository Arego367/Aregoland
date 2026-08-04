/**
 * Welt — UI-Helfer (Symbol-Auswahl) — aus WorldScreen extrahiert damit
 * Editor-Komponenten sie ohne react-refresh-Warnung importieren können.
 *
 * Die Kachel-Farbe steht NICHT hier: sie kommt aus der Icon-Palette über die
 * Farb-Auswahl (`0 App Modul.md` 0.1.42, `ColorPicker`). Das frühere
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

export const WORLD_ICON_OPTIONS: { key: string; icon: LucideIcon }[] = [
  { key: "Newspaper",     icon: Newspaper },
  { key: "MessageSquare", icon: MessageSquare },
  { key: "Globe",         icon: Globe },
  { key: "Tv",            icon: Tv },
  { key: "Headphones",    icon: Headphones },
  { key: "Music",         icon: Music },
  { key: "Film",          icon: Film },
  { key: "Bookmark",      icon: Bookmark },
  { key: "Filter",        icon: FilterIcon },
];

export function iconFromKey(key: string): LucideIcon {
  return WORLD_ICON_OPTIONS.find((opt) => opt.key === key)?.icon ?? FilterIcon;
}
