/**
 * Welt — UI-Helfer (Icons, Gradients) — aus WorldScreen extrahiert damit
 * Editor-Komponenten sie ohne react-refresh-Warnung importieren können.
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

export const WORLD_GRADIENTS: string[] = [
  "from-emerald-500 to-teal-500",
  "from-blue-500 to-cyan-500",
  "from-purple-500 to-pink-500",
  "from-orange-500 to-amber-500",
  "from-rose-500 to-pink-500",
  "from-indigo-500 to-blue-500",
  "from-green-500 to-emerald-500",
  "from-yellow-500 to-orange-500",
];
