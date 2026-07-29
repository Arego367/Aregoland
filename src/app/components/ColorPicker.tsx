import { useRef } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  PALETTE_NAME_KEYS,
  PALETTE_SOLID_CLASS,
  PALETTE_TONES,
  type PaletteTone,
} from "../lib/palette-color";
import { cn } from "./ui/utils";

// Farb-Auswahl (`0 App Modul.md` 0.1.42) — der Nutzer gibt einer Sache eine
// Farbe (Kalender, Kategorie, Aufgabe, Raum-Rolle) und wählt dafür aus den acht
// Tönen der Icon-Palette (0.1.2), nicht aus dem ganzen Farbraum.
//
// Löst das native `type="color"` ab: das fährt den Farbwähler des
// Betriebssystems hoch (Systemlook, ignoriert das Erscheinungsbild) und liefert
// eine freie Hex-Farbe, die in Hell/Dunkel kippt und den Kontrast reißt. Die
// acht Töne sind in beiden Themes gemessen und wandern mit dem Erscheinungsbild
// mit.
//
// Bestandsdaten: gespeicherte Hex-Farben laufen über `toPaletteTone`
// (`src/app/lib/palette-color.ts`) auf den nächstliegenden Ton.
//
// Abgrenzung: Die Grundfarbe der App selbst (Erscheinungsbild 2.4.35,
// Haus-Look) bleibt der eine freie Farbgriff — das ist NICHT dieser Baustein.

interface ColorPickerProps {
  value: PaletteTone;
  onChange: (tone: PaletteTone) => void;
  /** Screenreader-Name der Gruppe (Pflicht), z.B. „Farbe des Kalenders". */
  ariaLabel: string;
  className?: string;
}

export default function ColorPicker({ value, onChange, ariaLabel, className }: ColorPickerProps) {
  const { t } = useTranslation();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  // Auswahl-Gruppe nach ARIA-Muster: nur der gewählte Kreis ist tabbar, die
  // Pfeiltasten wandern innerhalb der Gruppe (und wählen dabei mit) — sonst
  // müsste man sich mit acht Tab-Schlägen durch acht Farben schlagen.
  const move = (from: number, step: number) => {
    const next = (from + step + PALETTE_TONES.length) % PALETTE_TONES.length;
    onChange(PALETTE_TONES[next]);
    buttons.current[next]?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    // In rechts-nach-links-Sprachen tauschen Links und Rechts die Bedeutung
    // (0.3); Hoch/Runter bleiben, wie sie sind.
    const rtl = document.documentElement.dir === "rtl";
    switch (event.key) {
      case "ArrowRight":
        move(index, rtl ? -1 : 1);
        break;
      case "ArrowLeft":
        move(index, rtl ? 1 : -1);
        break;
      case "ArrowDown":
        move(index, 1);
        break;
      case "ArrowUp":
        move(index, -1);
        break;
      case "Home":
        move(index, -index);
        break;
      case "End":
        move(index, PALETTE_TONES.length - 1 - index);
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
      {PALETTE_TONES.map((tone, index) => {
        const selected = tone === value;
        return (
          <button
            key={tone}
            ref={(el) => {
              buttons.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            // Der Name ist das Farbwort, nicht die Farbe — Farbe allein trägt
            // nie die Bedeutung (0.3).
            aria-label={t(PALETTE_NAME_KEYS[tone])}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tone)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full transition-shadow",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
              // Gewählt = Ring um den Kreis. Beim Fokus wechselt derselbe Ring
              // auf die Akzent-Rolle — so schlagen sich Auswahl und Fokus nicht.
              selected && "ring-2 ring-inset ring-fg",
            )}
          >
            <span
              /* rollen-umbau: nicht anfassen — Palette-Kreis ist theme-fest, sein Häkchen bleibt weiss */
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-white",
                PALETTE_SOLID_CLASS[tone],
              )}
              aria-hidden="true"
            >
              {/* Das Häkchen ist das zweite, farbfreie Merkmal der Wahl (0.3). */}
              {selected && <Check size={16} strokeWidth={3} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
