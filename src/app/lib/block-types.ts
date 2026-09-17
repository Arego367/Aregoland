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
import { writeLocal, localKey } from "@/app/lib/local-store";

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

// ── Eingebaute Beispiel-Typen ───────────────────────────────────────────────
// Reihenfolge = Anzeige-Reihenfolge im Selektor. `builtin: true`, Label via i18nKey.
// Diese leben im Code (nicht in localStorage), damit neue App-Versionen weitere
// Beispiele mitbringen können, ohne eigene Typen des Nutzers zu überschreiben.
// Vorschlags-Farben sind bewusst auf die 6 kanonischen Kalender-Farben beschränkt
// (blue/purple/pink/green/orange/teal) — dieselben, die der Farb-Picker anbietet
// und die `tbColor()` rendert. So spiegelt der Picker beim Bearbeiten immer die
// gesetzte Farbe. Der Nutzer kann jede Farbe pro Typ frei ändern.
export const BUILTIN_BLOCK_TYPES: BlockTypeDef[] = [
  { id: 'work',          builtin: true, i18nKey: 'calendar.blockTypeWork',        icon: 'briefcase',   color: 'blue',   availability: 'context' },
  { id: 'fixed_meeting', builtin: true, i18nKey: 'calendar.blockTypeFixedMeeting', icon: 'lock',       color: 'pink',   availability: 'busy', locksPriority: true },
  { id: 'sport_hobby',   builtin: true, i18nKey: 'calendar.blockTypeSportHobby',  icon: 'dumbbell',    color: 'orange', availability: 'busy' },
  { id: 'buffer',        builtin: true, i18nKey: 'calendar.blockTypeBuffer',      icon: 'timer',       color: 'teal',   availability: 'context' },
  { id: 'available',     builtin: true, i18nKey: 'calendar.blockTypeAvailable',   icon: 'check',       color: 'green',  availability: 'available' },
  { id: 'school',        builtin: true, i18nKey: 'calendar.blockTypeSchool',      icon: 'graduation',  color: 'purple', availability: 'busy' },
  { id: 'study',         builtin: true, i18nKey: 'calendar.blockTypeStudy',       icon: 'book',        color: 'blue',   availability: 'context' },
  { id: 'family',        builtin: true, i18nKey: 'calendar.blockTypeFamily',      icon: 'users',       color: 'pink',   availability: 'busy' },
  { id: 'meal',          builtin: true, i18nKey: 'calendar.blockTypeMeal',        icon: 'utensils',    color: 'orange', availability: 'context' },
  { id: 'sleep',         builtin: true, i18nKey: 'calendar.blockTypeSleep',       icon: 'moon',        color: 'purple', availability: 'busy' },
  { id: 'commute',       builtin: true, i18nKey: 'calendar.blockTypeCommute',     icon: 'car',         color: 'teal',   availability: 'busy' },
  { id: 'leisure',       builtin: true, i18nKey: 'calendar.blockTypeLeisure',     icon: 'coffee',      color: 'green',  availability: 'available' },
  { id: 'appointment',   builtin: true, i18nKey: 'calendar.blockTypeAppointment', icon: 'stethoscope', color: 'pink',   availability: 'busy' },
  { id: 'focus',         builtin: true, i18nKey: 'calendar.blockTypeFocus',       icon: 'target',      color: 'orange', availability: 'busy' },
  { id: 'care',          builtin: true, i18nKey: 'calendar.blockTypeCare',        icon: 'heart',       color: 'pink',   availability: 'busy' },
  { id: 'errands',       builtin: true, i18nKey: 'calendar.blockTypeErrands',     icon: 'cart',        color: 'green',  availability: 'context' },
  { id: 'creative',      builtin: true, i18nKey: 'calendar.blockTypeCreative',    icon: 'palette',     color: 'purple', availability: 'context' },
];

// Legacy-Fallback-Def für den alten 'interruptible'-Typ (nicht mehr auswählbar,
// aber Bestandsdaten/Read-Fallback können darauf zeigen — Lookup muss auflösen).
const LEGACY_INTERRUPTIBLE: BlockTypeDef = {
  id: 'interruptible', builtin: true, i18nKey: 'calendar.blockTypeInterruptible',
  icon: 'clock', color: 'teal', availability: 'context',
};

const BUILTIN_BY_ID = new Map(BUILTIN_BLOCK_TYPES.map((d) => [d.id, d] as const));

export const BLOCK_TYPES_KEY = localKey("aregoland_calendar_block_types", { travels: "pot", pot: "cal_block_type" });

/** Roh gespeicherte Katalog-Einträge (eigene Typen + Overrides eingebauter). */
export function loadBlockTypeCatalog(): BlockTypeDef[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BLOCK_TYPES_KEY) ?? "[]");
    return Array.isArray(raw) ? (raw as BlockTypeDef[]) : [];
  } catch {
    return [];
  }
}

export function saveBlockTypeCatalog(entries: BlockTypeDef[]): void {
  writeLocal(BLOCK_TYPES_KEY, JSON.stringify(entries));
}

/**
 * Effektive, auswählbare Typ-Liste: eingebaute Typen (überlagert von gespeicherten
 * Overrides) plus eigene Typen. Tombstones (`deleted`) werden ausgeblendet —
 * eingebaute Typen können so vom Nutzer auch versteckt werden.
 */
export function resolveBlockTypes(stored: BlockTypeDef[] = loadBlockTypeCatalog()): BlockTypeDef[] {
  const storedById = new Map(stored.map((d) => [d.id, d] as const));
  const out: BlockTypeDef[] = [];
  // 1) Eingebaute in Code-Reihenfolge, Override gewinnt, Tombstone blendet aus.
  for (const b of BUILTIN_BLOCK_TYPES) {
    const ov = storedById.get(b.id);
    if (ov?.deleted) continue;
    out.push(ov ? { ...b, ...ov, builtin: true } : b);
  }
  // 2) Eigene Typen (IDs, die kein eingebauter sind), in Speicher-Reihenfolge.
  for (const d of stored) {
    if (BUILTIN_BY_ID.has(d.id) || d.id === 'interruptible') continue;
    if (d.deleted) continue;
    out.push({ ...d, builtin: false });
  }
  return out;
}

/**
 * Auflösung eines einzelnen Typs (auch für Read-Fallback / SlotPicker / DND).
 * Fällt für unbekannte IDs auf einen neutralen Default zurück, damit nichts crasht.
 */
export function getBlockTypeDef(
  id: string | undefined,
  stored: BlockTypeDef[] = loadBlockTypeCatalog(),
): BlockTypeDef {
  if (id) {
    const ov = stored.find((d) => d.id === id);
    if (ov && !ov.deleted) {
      const base = BUILTIN_BY_ID.get(id);
      return base ? { ...base, ...ov, builtin: true } : { ...ov, builtin: false };
    }
    const builtin = BUILTIN_BY_ID.get(id);
    if (builtin) return builtin;
    if (id === 'interruptible') return LEGACY_INTERRUPTIBLE;
  }
  // Neutraler Default (verhält sich wie 'buffer': kontextabhängig, kein Vorrang).
  return { id: id ?? 'buffer', builtin: true, i18nKey: 'calendar.blockTypeBuffer', icon: 'timer', availability: 'context' };
}

/** Angezeigter Name eines Typs — eigener Name gewinnt, sonst i18n-Label. */
export function blockTypeLabel(
  def: BlockTypeDef,
  t: (key: string) => string,
): string {
  if (def.name && def.name.trim()) return def.name.trim();
  if (def.i18nKey) return t(def.i18nKey);
  return def.id;
}

/** Trägt der Typ Vorrang-Verhalten? (Termin wird bei Überschneidung 'fixed'.) */
export function blockTypeLocksPriority(
  id: string | undefined,
  stored?: BlockTypeDef[],
): boolean {
  return !!getBlockTypeDef(id, stored).locksPriority;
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
  if (id === 'work') {
    if (context === 'work') return 'available';
    if (context === 'private') return 'busy';
    return 'context';
  }
  return getBlockTypeDef(id, stored).availability ?? 'context';
}
