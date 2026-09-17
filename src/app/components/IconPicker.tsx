import { useRef } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { cn } from "./ui/utils";

// Symbol-Auswahl (`0 App Module.md` 0.1.47) — der Nutzer gibt einer Sache ein
// Symbol (Welt-Filter, Welt-Liste, Zeitblock-Typ im Alltag) und wählt es aus
// einer festen übergebenen Menge.
//
// Zwilling der Farb-Auswahl (0.1.42): gleiches Raster, gleiche Bedienung,
// gleiche Ansage — nur steht hier ein Symbol statt eines Farbtons. Wer im
// Formular „Name / Symbol / Farbe" untereinander stellt, bekommt damit zwei
// gleich gebaute Reihen statt zweier Eigenbauten.
//
// Die Symbole selbst gehören dem Aufrufer: nur die Seite weiß, welche Menge
// dort zur Wahl steht und was ein Symbol dort bedeutet. Der Baustein trägt
// darum weder eine eigene Symbol-Liste noch eigene Texte.
//
// Abgrenzung: Farbe statt Symbol → `ColorPicker` (0.1.42). Eigenes Bild
// hochladen → Datei-Dialog des Systems. Eine Aktion auslösen → `Button`
// (0.1.7). Wenige Möglichkeiten mit Erklärtext → `RadioCardGroup` (0.1.16).

export interface IconPickerOption {
  /** Gespeicherter Wert dieser Kachel. */
  key: string;
  /**
   * Entweder die Glyph-Komponente oder das Zeichen selbst (Emoji).
   *
   * Zwei Sorten, ein Baustein: für den Nutzer ist beides dasselbe Feld — „gib
   * der Sache ein Bild" — und darf sich darum nicht verschieden anfühlen. Auf
   * der Zeichen-Kachel greift die Text-Rolle naturgemäß nicht (ein Emoji bringt
   * seine eigenen Farben mit); die Wahl trägt ohnehin Fläche, Ring und Häkchen,
   * und die sind rollen-gebunden.
   */
  icon: LucideIcon | string;
  /**
   * Lesbarer Name des Symbols („Nachrichten", „Musik", „Film") — geht als
   * `aria-label` an die Kachel. Bild allein trägt nie die Bedeutung (0.3).
   */
  label: string;
}

interface IconPickerProps {
  options: IconPickerOption[];
  /** `key` der gewählten Kachel. */
  value: string;
  onChange: (key: string) => void;
  /** Screenreader-Name der Gruppe (Pflicht), z.B. „Symbol des Filters". */
  ariaLabel: string;
  className?: string;
}

/**
 * Kacheln je Zeile — gemessen statt gerechnet. Das Raster fließt (feste
 * Kachelgröße, so viele je Zeile wie passen), also kennt nur das Layout die
 * Zahl: alle Kacheln, deren Oberkante auf der des ersten liegt, sind die erste
 * Zeile. Ohne diese Messung wüsste Hoch/Runter nicht, wie weit eine Reihe ist.
 */
function tilesPerRow(tiles: (HTMLButtonElement | null)[]): number {
  const boxes = tiles.filter((el): el is HTMLButtonElement => !!el).map((el) => el.getBoundingClientRect());
  if (boxes.length === 0) return 1;
  const firstTop = boxes[0].top;
  let count = 0;
  for (const box of boxes) {
    // 1 px Spielraum: Teilpixel-Layouts geben nicht überall exakt denselben Wert.
    if (Math.abs(box.top - firstTop) > 1) break;
    count++;
  }
  return Math.max(1, count);
}

export default function IconPicker({ options, value, onChange, ariaLabel, className }: IconPickerProps) {
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedIndex = options.findIndex((option) => option.key === value);
  // Steht ein Wert im Speicher, den die übergebene Menge nicht (mehr) kennt,
  // wäre sonst KEINE Kachel tabbar und die Gruppe mit der Tastatur gar nicht
  // erreichbar. Dann führt die erste Kachel hinein — gewählt ist trotzdem keine.
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;

  // Auswahl-Gruppe nach ARIA-Muster: nur die gewählte Kachel ist tabbar, die
  // Pfeiltasten wandern innerhalb der Gruppe (und wählen dabei mit) — sonst
  // müsste man sich mit einem Tab-Schlag je Symbol durch das ganze Raster
  // schlagen.
  const move = (from: number, step: number) => {
    const next = (from + step + options.length) % options.length;
    onChange(options[next].key);
    tiles.current[next]?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    // In rechts-nach-links-Sprachen tauschen Links und Rechts die Bedeutung
    // (0.3); Hoch/Runter bleiben, wie sie sind — sie gehen eine ganze Reihe.
    const rtl = document.documentElement.dir === "rtl";
    const row = tilesPerRow(tiles.current);
    switch (event.key) {
      case "ArrowRight":
        move(index, rtl ? -1 : 1);
        break;
      case "ArrowLeft":
        move(index, rtl ? 1 : -1);
        break;
      case "ArrowDown":
        move(index, row);
        break;
      case "ArrowUp":
        move(index, -row);
        break;
      case "Home":
        move(index, -index);
        break;
      case "End":
        move(index, options.length - 1 - index);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn("flex flex-wrap items-center gap-1", className)}
    >
      {options.map(({ key, icon: Icon, label }, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={key}
            ref={(el) => {
              tiles.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            // Der Name ist das Wort, nicht das Bild — ein Symbol allein trägt
            // nie die Bedeutung (0.3).
            aria-label={label}
            tabIndex={index === tabbableIndex ? 0 : -1}
            onClick={() => onChange(key)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-xl transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
              // Gewählt = Ring um die Kachel. Beim Fokus wechselt derselbe Ring
              // auf die Akzent-Rolle — so schlagen sich Auswahl und Fokus nicht.
              selected
                ? "bg-accent-soft text-accent ring-2 ring-inset ring-fg"
                : "bg-surface-2 text-fg-muted hover:text-fg",
            )}
          >
            {typeof Icon === "string" ? (
              <span className="text-xl leading-none" aria-hidden="true">
                {Icon}
              </span>
            ) : (
              <Icon size={20} aria-hidden="true" />
            )}
            {/* Das Häkchen ist das zweite, farbfreie Merkmal der Wahl (0.3). Es
                sitzt in der Ecke, damit das Symbol darunter sichtbar bleibt,
                und trägt eine eigene deckende Fläche, damit es auch über einem
                dicht gezeichneten Glyph lesbar ist. */}
            {selected && (
              <span
                className="absolute top-1 end-1 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-fg"
                aria-hidden="true"
              >
                <Check size={10} strokeWidth={3} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
