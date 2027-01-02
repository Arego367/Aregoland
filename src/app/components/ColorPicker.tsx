import { useRef } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import {
  PALETTE_NAME_KEYS,
  PALETTE_SOLID_CLASS,
  PALETTE_TONES,
  type PaletteTone,
} from "../lib/palette-color";
import { cn } from "./ui/utils";

// Farb-Auswahl (`0 App Module.md` 0.1.42) — der Nutzer gibt einer Sache eine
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
// Zwei Varianten, beide freiwillig — ohne Angabe bleibt alles wie beschrieben:
//
// * `options` — ein EIGENER Ton-Satz statt der acht Palette-Töne. Gebraucht
//   dort, wo die Wahl gar keine Palette-Töne sind: die fünf Hintergrund-/
//   Text-Tönungen des Erscheinungsbilds (2.4.42) sind kein Palette-Ton, sie
//   haben nur einen Farbton-Kanal und kaum Sättigung.
// * `showLabels` — die Namen SICHTBAR unter den Fleck statt nur als
//   Screenreader-Name. Wer Farben schlecht unterscheidet, liest die Wahl dann
//   direkt ab, statt sie an der Position abzuzählen.
//
// Since 4319 a person picks a colour through `EventColorField` everywhere
// (the eight tones plus free colours, sheet „Farbe wählen“) — this row is its
// inner piece. On its own it stays only where the choice is no colour to
// paint with: the five background/text tints of Appearance (2.4.42).

export interface ColorPickerOption<V extends string = string> {
  /** Gespeicherter Wert dieses Flecks. */
  value: V;
  /**
   * Lesbarer Name des Tons — Bild allein trägt nie die Bedeutung (0.3). Er ist
   * der Screenreader-Name des Flecks und mit `showLabels` zusätzlich sichtbar.
   * Der Text kommt vom **Aufrufer**: nur er kennt seinen eigenen Ton-Satz.
   */
  label: string;
  /**
   * Fleck-Farbe als fertiger CSS-Farbwert (`oklch(…)`, `#rrggbb`) — der
   * eigene Ton-Satz hat keine Palette-Klasse.
   *
   * Sie darf nicht beliebig hell sein: auf dem Fleck steht das weiße Häkchen,
   * und das braucht als grafisches Merkmal 3:1. Die Palette liegt bei
   * `--icon-solid-l` = L 0.53 (Faktor 4,9); bei L 0.65 sind es noch 3,3 — alles
   * darüber reißt die Grenze. Dunkler ist immer sicher.
   */
  color?: string;
  /**
   * A palette tone in a custom set (the appointment row, 4115): drawn by its
   * class, so it keeps moving with light/dark. Either this or `color`.
   */
  solidClass?: string;
  /**
   * Check-mark colour on a free colour the caller lets the person choose
   * (appointments, 0.1.42): black or white by contrast instead of white.
   */
  ink?: string;
  /** A very light free colour gets a thin outline, or it melts into a light surface. */
  outline?: boolean;
}

interface ColorPickerProps<V extends string> {
  value: V;
  onChange: (value: V) => void;
  /**
   * Screenreader-Name der Gruppe (Pflicht), z.B. „Farbe des Kalenders". Bleibt
   * auch mit `showLabels` Pflicht: die sichtbaren Namen benennen die einzelnen
   * Flecken, nicht die Reihe.
   */
  ariaLabel: string;
  /** Eigener Ton-Satz statt der acht Palette-Töne. */
  options?: ColorPickerOption<V>[];
  /** Namen sichtbar unter den Fleck stellen. */
  showLabels?: boolean;
  className?: string;
}

/** Ein Fleck der Reihe: Palette-Ton (Klasse) oder eigener Ton (CSS-Farbe). */
interface Swatch<V extends string> {
  value: V;
  label: string;
  solidClass?: string;
  color?: string;
  ink?: string;
  outline?: boolean;
}

export default function ColorPicker<V extends string = PaletteTone>({
  value,
  onChange,
  ariaLabel,
  options,
  showLabels = false,
  className,
}: ColorPickerProps<V>) {
  const { t } = useTranslation();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const swatches: Swatch<V>[] = options
    ? options.map((option) => ({
        value: option.value,
        label: option.label,
        color: option.color,
        solidClass: option.solidClass,
        ink: option.ink,
        outline: option.outline,
      }))
    : PALETTE_TONES.map((tone) => ({
        // Ohne eigenen Ton-Satz IST die Reihe die Palette — `V` ist dann der
        // Ton-Typ des Aufrufers, und der ist `PaletteTone`.
        value: tone as unknown as V,
        label: t(PALETTE_NAME_KEYS[tone]),
        solidClass: PALETTE_SOLID_CLASS[tone],
      }));

  const selectedIndex = swatches.findIndex((swatch) => swatch.value === value);
  // Steht ein Wert im Speicher, den der übergebene Ton-Satz nicht (mehr) kennt,
  // wäre sonst KEIN Fleck tabbar und die Gruppe mit der Tastatur gar nicht
  // erreichbar. Dann führt der erste Fleck hinein — gewählt ist trotzdem keiner.
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;

  // Auswahl-Gruppe nach ARIA-Muster: nur der gewählte Kreis ist tabbar, die
  // Pfeiltasten wandern innerhalb der Gruppe (und wählen dabei mit) — sonst
  // müsste man sich mit acht Tab-Schlägen durch acht Farben schlagen.
  const move = (from: number, step: number) => {
    const next = (from + step + swatches.length) % swatches.length;
    onChange(swatches[next].value);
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
        move(index, swatches.length - 1 - index);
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
      {swatches.map((swatch, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={swatch.value}
            ref={(el) => {
              buttons.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            // Der Name ist das Farbwort, nicht die Farbe — Farbe allein trägt
            // nie die Bedeutung (0.3). Steht er sichtbar unter dem Fleck, IST
            // er schon der Name des Knopfes; ein zweiter hier daneben ließe die
            // Sprachausgabe ihn doppelt lesen.
            aria-label={showLabels ? undefined : swatch.label}
            tabIndex={index === tabbableIndex ? 0 : -1}
            onClick={() => onChange(swatch.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "inline-flex items-center justify-center min-w-[44px] min-h-[44px] transition-shadow",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
              // Gewählt = Ring um den Kreis. Beim Fokus wechselt derselbe Ring
              // auf die Akzent-Rolle — so schlagen sich Auswahl und Fokus nicht.
              selected && "ring-2 ring-inset ring-fg",
              // Mit sichtbarem Namen steht der Fleck über dem Wort, und der
              // Ring umfasst beide — sonst zeigte er auf den Kreis allein und
              // das Wort stünde außerhalb der Wahl.
              showLabels ? "flex-col gap-1 rounded-2xl px-2 py-1" : "rounded-full",
            )}
          >
            <span
              /* rollen-umbau: nicht anfassen — Farb-Kreis ist theme-fest, sein Häkchen bleibt weiss */
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full text-white",
                swatch.solidClass,
              )}
              style={swatch.color ? {
                backgroundColor: swatch.color,
                ...(swatch.ink ? { color: swatch.ink } : {}),
                ...(swatch.outline ? { boxShadow: "inset 0 0 0 1px rgba(128,128,128,.6)" } : {}),
              } : undefined}
              aria-hidden="true"
            >
              {/* Das Häkchen ist das zweite, farbfreie Merkmal der Wahl (0.3). */}
              {selected && <Check size={16} strokeWidth={3} />}
            </span>
            {showLabels && (
              // `text-xs` statt einer festen Pixel-Größe: die Schrift der App
              // ist rem-basiert, sonst bliebe der Name auf „Sehr groß" klein.
              <span
                className={cn(
                  "max-w-full text-xs leading-tight break-words hyphens-auto",
                  selected ? "font-medium text-fg" : "text-fg-muted",
                )}
              >
                {swatch.label}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
