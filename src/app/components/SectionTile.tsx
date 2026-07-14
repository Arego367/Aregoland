import type { LucideIcon } from "lucide-react";

// Aufgabe 434d: Kanonische 40×40-Icon-Kachel für den `leading`-Slot der
// CollapsibleSection (variant="card") und gleichartige Settings-Köpfe. Davor
// baute jede Seite ihr eigenes `bg-gradient-to-br from-teal-600 to-cyan-500`-
// Tile mit harten Tailwind-Gradienten — die kennen keinen Auto-Kontrast und
// fallen aus dem Farb-System. Hier EIN Baustein: voll-deckende Kachel aus der
// Icon-Palette (434b, gleiche OKLCH-Helligkeit pro Ton) mit weißem Glyph. Der
// Glyph bleibt fest zugeordnet (Abschnitt C), nur die FARBE kommt aus der
// Palette/dem Theme.

export type SectionTileTone =
  | "amber"
  | "green"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "violet"
  | "pink";

// Volle Klassen-Literale, damit der Tailwind-Scanner sie generiert (keine
// dynamische `bg-icon-${tone}-solid`-Interpolation).
const SOLID: Record<SectionTileTone, string> = {
  amber: "bg-icon-amber-solid",
  green: "bg-icon-green-solid",
  teal: "bg-icon-teal-solid",
  cyan: "bg-icon-cyan-solid",
  blue: "bg-icon-blue-solid",
  indigo: "bg-icon-indigo-solid",
  violet: "bg-icon-violet-solid",
  pink: "bg-icon-pink-solid",
};

interface SectionTileProps {
  icon: LucideIcon;
  /** Palette-Ton (Abschnitt C). Glyph bleibt fest, nur die Farbe kommt hierher. */
  tone: SectionTileTone;
  className?: string;
}

/**
 * Icon-Kachel — 40×40, voll-deckende Palette-Fläche mit weißem Glyph. Für die
 * zugeklappten Settings-Karten (Struktur A): Kachel + Titel + Pfeil, kein
 * Untertitel. Rein dekorativ (`aria-hidden`); der Titel der CollapsibleSection
 * benennt die Karte.
 */
export default function SectionTile({ icon: Icon, tone, className }: SectionTileProps) {
  return (
    <div
      /* rollen-umbau: nicht anfassen — die Palette-Kachel ist theme-fest, ihr Glyph bleibt weiss */
      className={`w-10 h-10 rounded-xl ${SOLID[tone]} flex items-center justify-center text-white ${className ?? ""}`} /* rollen-umbau: nicht anfassen */
      aria-hidden="true"
    >
      <Icon size={20} />
    </div>
  );
}
