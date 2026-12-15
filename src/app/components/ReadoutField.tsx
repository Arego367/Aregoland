import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { cn } from "./ui/utils";
import Button from "./Button";
import InlineError from "./InlineError";

// Der EINE Kasten für Text, in den NICHTS getippt wird (`0 App Module.md`
// 0.1.46): fertiger Text zum Lesen, Markieren und Kopieren — Diagnose-
// Mitschnitte, Protokolle, Anhang-Vorschauen, maschinenlesbare Nachweise.
//
// Kennzeichen: feste Schrittweite. Jede Zeile des Texts ist ein eigener Block;
// eine Zeile, die breiter ist als der Kasten, bricht am Rand um (auch mitten in
// einer langen Geräte-Id oder Adresse), und ihre Fortsetzung steht um 4 Zeichen
// eingerückt (hängender Einzug) — so bleibt jeder Zeilenanfang sichtbar, und die
// Zeit- und ms-Spalten am Zeilenanfang stehen weiter untereinander. Seitwärts
// scrollt der Kasten nie: auf dem Handy ginge sonst das Zeilenende verloren.
// Kopieren gibt den Text genau so heraus, wie er gespeichert ist — ohne die
// Umbrüche der Anzeige.
//
// Gebaut als `<pre>`, bewusst NICHT als gesperrtes `<textarea>`: die
// Sprachausgabe meldete dort ein Textfeld und lädt zum Tippen ein, wo nichts zu
// tippen ist, und das Eingabefeld (0.1.37) hat absichtlich keinen Prop für die
// Feld-Optik — die feste Schrittweite ginge damit verloren.
//
// Abgrenzung: getippt wird → `TextField` (0.1.37). Code-Block INNERHALB eines
// formatierten Textes → `FormattedText` (0.1.28; der steht im Fluss, ohne
// Beschriftung und ohne Knopf). Zum Scannen statt zum Lesen → `QrCodeTile`
// (0.1.19).

/** Wie lange „Kopiert" stehen bleibt, bevor der Knopf zurückfällt. */
const COPIED_MS = 2000;

interface ReadoutFieldBaseProps {
  /** Der anzuzeigende Text. Leer → `emptyText`. */
  value: string;
  /** Sichtbare Zeilen; darüber hinaus scrollt der Kasten. Default 12. */
  rows?: number;
  /**
   * Kopier-Knopf. Default an — er gehört dem Baustein, damit er überall gleich
   * aussieht und den Erfolg überall gleich meldet. Abschalten braucht einen Grund.
   */
  copy?: boolean;
  /**
   * Steht statt einer leeren Fläche da, wenn `value` leer ist. Eine leere Fläche
   * ist keine Information.
   */
  emptyText?: string;
  /** Feste Id des Kastens; sonst automatisch. */
  id?: string;
  /** Zusatz-Klassen des äußeren Blocks (Breite, Fluss) — nicht für die Optik. */
  className?: string;
}

/**
 * Entweder eine sichtbare Beschriftung oder ein `ariaLabel` — namenlos darf der
 * Kasten nicht sein (EAA). Der Typ erzwingt das, statt es nur zu dokumentieren
 * (gleiches Muster wie beim Eingabefeld, 0.1.37).
 */
type ReadoutFieldLabelProps =
  | { label: string; ariaLabel?: string }
  | { label?: undefined; ariaLabel: string };

export type ReadoutFieldProps = ReadoutFieldBaseProps & ReadoutFieldLabelProps;

// Dieselbe Optik wie der Code-Block im formatierten Text (0.1.28), damit Text in
// fester Schrittweite überall in der App gleich aussieht — plus den Rand, der
// den Kasten als eigene Fläche abgrenzt. Alles aus den Rollen (0.1.2), keine
// harten Farben und keine festen px.
// `min-h-[44px]`: der Kasten scrollt, ist darum anfahrbar (siehe `tabIndex`
// unten) — und alles Anfahrbare hält in dieser App 44 × 44 px (**R5**). Bei
// einzeiligem Inhalt und bei `emptyText` misst er sonst 43 (12 px `text-xs` ×
// 1,375 `leading-snug` + 2 × `p-3` + 2 px Rand = 42,5); einen Pixel zu wenig,
// und `tests/ui-standard-audit.ts` meldet ihn. Der Boden kostet genau diesen
// einen Pixel — mehrzeiliger Inhalt ist ohnehin weit höher.
//
// **Boden schlägt Deckel**, und das ist CSS' eigene Kaskade, nicht unsere
// Erfindung: bei `rows={1}` steht der Kasten 44 px und nicht die ~43, die
// `capFor` rechnet. Der Baustein-Test misst darum den Deckel ab `rows` ≥ 2 und
// den Boden am einzeiligen Inhalt.
const BOX =
  "bg-surface-2 border border-line text-fg font-mono text-xs leading-snug rounded-lg p-3 " +
  "min-h-[44px] overflow-y-auto overflow-x-hidden whitespace-pre-wrap wrap-anywhere select-text " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

// Die drei Werte MÜSSEN zu den Klassen oben passen — aus ihnen rechnet der
// Browser den Höhen-Deckel (siehe `capFor`). Gemessen wird bewusst NICHT: eine
// Messung in `useLayoutEffect` läuft im Entwickler-Server, bevor das Stylesheet
// da ist (dann steht dort die nackte `<pre>`-Grundoptik), und der Deckel bliebe
// dauerhaft falsch. Ein `calc` rechnet der Browser selbst — immer zum richtigen
// Zeitpunkt und auch dann noch, wenn der Nutzer Schriftgröße oder Dichte
// umstellt. Dass Klassen und Werte zusammenpassen, klagt der Baustein-Test ein.
const LEADING_SNUG = 1.375;      // = leading-snug
const PADDING_UNITS = 3;         // = p-3, je oben und unten
const BORDER_PX = 1;             // = border

// Eine Zeile des Texts: eigener Block mit hängendem Einzug — die erste Zeile
// beginnt am Rand, jede umgebrochene Fortsetzung 4 Zeichen weiter innen.
// Eine leere Zeile hält ihre Höhe (`min-h` = eine Zeile `leading-snug`), sonst
// fiele sie in der Anzeige weg.
const LINE = "block ps-[4ch] [text-indent:-4ch] min-h-[1.375em]";

/** Höhen-Deckel für `rows` Zeilen — inklusive Innenabstand und Rand (border-box). */
function capFor(rows: number): string {
  return (
    `calc(${rows} * ${LEADING_SNUG}em` +
    ` + var(--spacing) * ${PADDING_UNITS * 2}` +
    ` + ${BORDER_PX * 2}px)`
  );
}

export default function ReadoutField({
  value,
  label,
  ariaLabel,
  rows = 12,
  copy = true,
  emptyText,
  id,
  className,
}: ReadoutFieldProps) {
  const { t } = useTranslation();
  const autoId = useId();
  const boxId = id ?? `${autoId}-readout`;
  const labelId = `${autoId}-label`;
  const [copied, setCopied] = useState(false);
  // A refused copy says so and how to go on, instead of a button that does
  // nothing (3201, audit P4-4).
  const [copyFailed, setCopyFailed] = useState(false);
  const copyErrorId = `${autoId}-copy-error`;
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isEmpty = value === "";

  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Zwischenablage gesperrt (unsicherer Kontext, verweigerte Erlaubnis) —
      // der Text steht sichtbar da und lässt sich von Hand markieren.
      setCopied(false);
      setCopyFailed(true);
      return;
    }
    setCopyFailed(false);
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }, [value]);

  return (
    <div className={className}>
      {/* Kopfzeile: Beschriftung links, Kopier-Knopf am Zeilenende. Ohne
          sichtbare Beschriftung bleibt nur der Knopf — dann rechtsbündig. */}
      {(label || copy) && (
        <div className={cn("flex items-center gap-2 mb-1.5", label ? "justify-between" : "justify-end")}>
          {label && (
            <span id={labelId} className="text-xs font-medium text-fg-muted">
              {label}
            </span>
          )}
          {copy && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              disabled={isEmpty}
              aria-describedby={copyFailed ? copyErrorId : undefined}
              className="shrink-0"
            >
              {copied
                ? <Check size={16} aria-hidden="true" />
                : <Copy size={16} aria-hidden="true" />}
              {copied ? t("common.copied") : t("common.copy")}
            </Button>
          )}
        </div>
      )}
      <InlineError id={copyErrorId} className="mb-1.5">
        {copy && copyFailed ? t("common.copyFailedByHand") : null}
      </InlineError>

      {/* Der Kasten scrollt, also ist er selbst anfahrbar (WCAG 2.1.1) — sonst
          käme ein Nutzer ohne Maus nicht an den unteren Teil eines langen
          Mitschnitts. `group` und nicht `region`: sonst stünden allein die
          Diagnose-Kästen als vier Landmarken in der Sprungliste. */}
      <pre
        id={boxId}
        style={{ maxHeight: capFor(rows) }}
        tabIndex={0}
        role="group"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : ariaLabel}
        className={cn(BOX, isEmpty && "text-fg-muted")}
      >
        {isEmpty
          ? (emptyText ?? "")
          : value.split("\n").map((line, i) => (
              <span key={i} className={LINE}>{line}</span>
            ))}
      </pre>
    </div>
  );
}
