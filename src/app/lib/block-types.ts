/**
 * Block-Typ-Katalog — die auswählbaren Typen eines Zeitblocks (Alltag/Kalender).
 *
 * Früher war der Block-Typ ein festes Enum (`BlockType`) mit hart verdrahteten
 * Icons, Labels und Semantik. Jetzt ist es ein KATALOG: eingebaute Beispiel-Typen
 * (hier im Code, BUILTIN_BLOCK_TYPES) plus vom Nutzer selbst angelegte Typen und
 * Änderungen an eingebauten (Overrides). Der veränderbare Teil lebt in localStorage
 * (`aregoland_calendar_block_types`) und synct P2P zwischen den eigenen Geräten des
 * Nutzers über `calendar-sync.ts` — KEIN Server-Speicher, kein Server-Index.
 *
 * Jeder Typ trägt seine Semantik selbst:
 *  - `availability` — steuert die Slot-Picker-Ampel (Welle D): busy / available / context.
 *  - `locksPriority` — ein Termin in einem solchen Block bekommt bei Überschneidung
 *    automatisch Vorrang ('fixed'). Früher exklusiv 'fixed_meeting', jetzt setzbar.
 *
 * „Unterbrechbar" ist bewusst KEIN Typ mehr (früher doppelt: Typ + eigener Schalter).
 * Es lebt nur noch als per-Block-Schalter (`TimeBlock.isInterruptible`) — ein Ort.
 *
 * 4025: the catalogue — the built-in types, their overrides and tombstones,
 * own types, the legacy type, the default, priority and availability — runs
 * in the core (card 5 part 8, part `blocks`, `core/src/cards/day/blocks.rs`).
 * Here stay the icons and the words of a type's name (the screen's).
 */
import type { LucideIcon } from "lucide-react";
import {
  Briefcase, Lock, Clock, Dumbbell, Timer, CheckCircle2,
  GraduationCap, BookOpen, Users, Utensils, Moon, Car,
  Coffee, Stethoscope, Target, Heart, ShoppingCart, Palette,
  Music, Gamepad2, Plane, Home, Baby, Dog, TreePine, Bike,
  Phone, Video, Wrench, Sparkles, Sun, Star, HelpCircle,
} from "lucide-react";
import type { BlockTypeDef } from "@/app/types";
import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";

// ── Icon-Registry: String-Schlüssel → App-Icon (lucide, der App-Icon-Satz) ──────
// Nur der bestehende Design-System-Icon-Satz, kein Fremd-Icon-Paket.
export const BLOCK_TYPE_ICONS: Record<string, LucideIcon> = {
  briefcase: Briefcase,
  lock: Lock,
  clock: Clock,
  dumbbell: Dumbbell,
  timer: Timer,
  check: CheckCircle2,
  graduation: GraduationCap,
  book: BookOpen,
  users: Users,
  utensils: Utensils,
  moon: Moon,
  car: Car,
  coffee: Coffee,
  stethoscope: Stethoscope,
  target: Target,
  heart: Heart,
  cart: ShoppingCart,
  palette: Palette,
  music: Music,
  gamepad: Gamepad2,
  plane: Plane,
  home: Home,
  baby: Baby,
  dog: Dog,
  tree: TreePine,
  bike: Bike,
  phone: Phone,
  video: Video,
  wrench: Wrench,
  sparkles: Sparkles,
  sun: Sun,
  star: Star,
};

/**
 * Lesbarer Name je Symbol (i18n-Schlüssel). Die Symbol-Auswahl
 * (`0 App Module.md` 0.1.47) verlangt zu jedem Symbol einen Namen in Worten —
 * vorher stand hier der rohe Schlüssel („briefcase"), also ein englischer
 * Bezeichner in einer deutschen Oberfläche.
 *
 * Diese Liste gibt zugleich die Reihenfolge im Picker vor: so kann kein Symbol
 * ohne Namen angeboten werden.
 */
export const BLOCK_TYPE_ICON_NAME_KEYS: Record<string, string> = {
  briefcase:   "calendar.iconNameBriefcase",
  lock:        "calendar.iconNameLock",
  clock:       "calendar.iconNameClock",
  dumbbell:    "calendar.iconNameDumbbell",
  timer:       "calendar.iconNameTimer",
  check:       "calendar.iconNameCheck",
  graduation:  "calendar.iconNameGraduation",
  book:        "calendar.iconNameBook",
  users:       "calendar.iconNameUsers",
  utensils:    "calendar.iconNameUtensils",
  moon:        "calendar.iconNameMoon",
  car:         "calendar.iconNameCar",
  coffee:      "calendar.iconNameCoffee",
  stethoscope: "calendar.iconNameStethoscope",
  target:      "calendar.iconNameTarget",
  heart:       "calendar.iconNameHeart",
  cart:        "calendar.iconNameCart",
  palette:     "calendar.iconNamePalette",
  music:       "calendar.iconNameMusic",
  gamepad:     "calendar.iconNameGamepad",
  plane:       "calendar.iconNamePlane",
  home:        "calendar.iconNameHome",
  baby:        "calendar.iconNameBaby",
  dog:         "calendar.iconNameDog",
  tree:        "calendar.iconNameTree",
  bike:        "calendar.iconNameBike",
  phone:       "calendar.iconNamePhone",
  video:       "calendar.iconNameVideo",
  wrench:      "calendar.iconNameWrench",
  sparkles:    "calendar.iconNameSparkles",
  sun:         "calendar.iconNameSun",
  star:        "calendar.iconNameStar",
};

// Reihenfolge im Icon-Picker.
export const BLOCK_TYPE_ICON_KEYS: string[] = Object.keys(BLOCK_TYPE_ICON_NAME_KEYS);

/** Icon-Komponente zu einem Schlüssel — Fallback HelpCircle für unbekannte Keys. */
export function blockTypeIconComponent(iconKey: string | undefined): LucideIcon {
  return (iconKey && BLOCK_TYPE_ICONS[iconKey]) || HelpCircle;
}

// ── Der Katalog ────────────────────────────────────────────────────────────
// Die eingebauten Beispiel-Typen leben im Kern (in Anzeige-Reihenfolge, Label
// via i18nKey, Vorschlags-Farben aus den 6 kanonischen Kalender-Farben), damit
// neue App-Versionen weitere Beispiele mitbringen können, ohne eigene Typen des
// Nutzers zu überschreiben. localStorage hält nur eigene Typen und Overrides.

export const BLOCK_TYPES_KEY = localKey("aregoland_calendar_block_types", { travels: "pot", pot: "cal_block_type" });

/** Roh gespeicherte Katalog-Einträge (eigene Typen + Overrides eingebauter). */
export function loadBlockTypeCatalog(): BlockTypeDef[] {
  return askDay("blocks", "catalog", {});
}

export function saveBlockTypeCatalog(entries: BlockTypeDef[]): void {
  actDay("blocks", "saveCatalog", { entries });
}

/**
 * Effektive, auswählbare Typ-Liste: eingebaute Typen (überlagert von gespeicherten
 * Overrides) plus eigene Typen. Tombstones (`deleted`) werden ausgeblendet —
 * eingebaute Typen können so vom Nutzer auch versteckt werden. Ohne `stored`
 * der gespeicherte Katalog.
 */
export function resolveBlockTypes(stored?: BlockTypeDef[]): BlockTypeDef[] {
  return askDay("blocks", "types", { stored });
}

/**
 * Auflösung eines einzelnen Typs (auch für Read-Fallback / SlotPicker / DND).
 * Fällt für unbekannte IDs auf einen neutralen Default zurück, damit nichts crasht.
 */
export function getBlockTypeDef(
  id: string | undefined,
  stored?: BlockTypeDef[],
): BlockTypeDef {
  return askDay("blocks", "type", { id, stored });
}

/** Angezeigter Name eines Typs — eigener Name gewinnt, sonst i18n-Label (the core's rule, 4460aw; `t` translates here). */
export function blockTypeLabel(
  def: BlockTypeDef,
  t: (key: string) => string,
): string {
  const shown = askDay<{ text?: string; key?: string }>("blocks", "typeLabel", { def });
  return "key" in shown ? t(shown.key as string) : (shown.text as string);
}

/** Trägt der Typ Vorrang-Verhalten? (Termin wird bei Überschneidung 'fixed'.) */
export function blockTypeLocksPriority(
  id: string | undefined,
  stored?: BlockTypeDef[],
): boolean {
  return askDay("blocks", "locks", { id, stored });
}

/**
 * Verfügbarkeits-Semantik eines Block-Typs im gegebenen Kontext (Slot-Picker).
 * Sonderfall 'work': kontextabhängig (work → available, private → busy, sonst context).
 * Alle anderen Typen (eingebaut wie eigen) liefern ihre gesetzte `availability`.
 */
export function blockTypeAvailability(
  id: string | undefined,
  context?: 'work' | 'private',
  stored?: BlockTypeDef[],
): 'available' | 'busy' | 'context' {
  return askDay("blocks", "availability", { id, context, stored });
}
