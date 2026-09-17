import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { cn } from "./ui/utils";
import Button from "./Button";

// Der EINE Kasten für einen kurzen Code, den ein Mensch HIER abliest, um ihn
// woanders einzutippen oder durchzusagen (`0 App Module.md` 0.1.70). Gegenseite
// des Code-Feldes (0.1.37, Form `code`).
//
// Fest, überall gleich: eine Größe, Text-Rolle statt Akzent, gerahmter Kasten.
// Einen Prop für Größe, Schrift oder Farbe gibt es bewusst nicht — sonst wären
// die drei Größen, die es vorher gab, nur umgezogen statt abgelöst.
//
// Abgrenzung: getippt → `TextField` (0.1.37). Mehrzeiliger Text zum Lesen und
// Kopieren → `ReadoutField` (0.1.46). Zum Scannen → `QrCodeTile` (0.1.19).

/** Wie lange „Kopiert" stehen bleibt — derselbe Wert wie beim Ablesefeld. */
const COPIED_MS = 2000;

interface CodeReadoutBaseProps {
  /** Der Code. */
  value: string;
  /** Die leise Zeile unter dem Code. */
  hint?: string;
  /**
   * Kopier-Knopf. Vorgabe AUS: ein Code, den der Mensch am anderen Gerät
   * eintippt, hilft in der Zwischenablage dieses Geräts niemandem. An nur dort,
   * wo der Code das Gerät auf anderem Weg verlässt (verschickt, durchgesagt).
   */
  copy?: boolean;
  /** Gilt nicht mehr (abgelaufen): ausgegraut, Kopieren gesperrt. Die Uhr gehört dem Aufrufer. */
  dimmed?: boolean;
  /** Breite und Fluss des Blocks — nicht die Optik des Kastens. */
  className?: string;
}

/** Namenlos darf der Code nicht sein (EAA) — der Typ erzwingt es, wie bei 0.1.37 und 0.1.46. */
type CodeReadoutLabelProps =
  | { label: string; ariaLabel?: string }
  | { label?: undefined; ariaLabel: string };

export type CodeReadoutProps = CodeReadoutBaseProps & CodeReadoutLabelProps;

export default function CodeReadout({
  value,
  label,
  ariaLabel,
  hint,
  copy = false,
  dimmed = false,
  className,
}: CodeReadoutProps) {
  const { t } = useTranslation();
  const autoId = useId();
  const labelId = `${autoId}-label`;
  const hintId = `${autoId}-hint`;
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Zwischenablage gesperrt — der Code steht sichtbar da und ist `select-all`.
      return;
    }
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }, [value]);

  return (
    <div
      role="group"
      aria-labelledby={label ? labelId : undefined}
      aria-label={label ? undefined : ariaLabel}
      aria-describedby={hint ? hintId : undefined}
      className={cn(
        "relative rounded-xl border border-line bg-surface-2 p-4 text-center space-y-2",
        className,
      )}
    >
      {/* Mit Knopf in der Ecke halten Beschriftung und Code seitlich Abstand,
          damit die Mitte die Mitte bleibt und nichts unter dem Knopf liegt. */}
      <div className={cn("space-y-2", copy && "px-10", dimmed && "opacity-40 grayscale")}>
        {label && (
          <p id={labelId} className="text-xs font-medium text-fg-muted">
            {label}
          </p>
        )}
        {/* Sichtbar: der Code am Stück, `aria-hidden`. Vorgelesen: buchstabiert,
            in einem verborgenen Textknoten — ein `aria-label` am rollenlosen
            Absatz ist nach ARIA unzulässig und wird nicht verlässlich gelesen.
            `-mr-[0.3em]` nimmt den Zeichenabstand hinter dem letzten Zeichen
            wieder heraus, sonst stünde der mittige Code einen halben Abstand
            links. `select-all` nur am sichtbaren Code — sonst griffe ein
            Doppeltipp die buchstabierte Fassung mit. `break-all`: lieber umbrechen als über die Kante laufen —
            die Schriftgröße gehört dem Nutzer. */}
        <p className="text-3xl font-mono font-bold text-fg break-all">
          <span aria-hidden="true" className="select-all tracking-[0.3em] -mr-[0.3em]">{value}</span>
          <span className="sr-only select-none">{value.split("").join(" ")}</span>
        </p>
        {hint && (
          <p id={hintId} className="text-xs text-fg-muted leading-relaxed">
            {hint}
          </p>
        )}
      </div>
      {/* Der Erfolg in Worten auch für die Sprachausgabe: ein wechselndes
          `aria-label` allein wird nicht angesagt.
          live-region-ok: `copy` ist eine feste Eigenschaft der Anzeige — der
          Bereich steht ab dem Öffnen da, und nur `copied` wechselt darin. */}
      {copy && (
        <span role="status" aria-live="polite" className="sr-only">
          {copied ? t("common.copied") : ""}
        </span>
      )}
      {copy && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleCopy}
          disabled={dimmed}
          aria-label={copied ? t("common.copied") : t("common.copy")}
          className="absolute top-1 end-1 rounded-lg focus-visible:ring-inset"
        >
          {copied
            ? <Check size={16} aria-hidden="true" />
            : <Copy size={16} aria-hidden="true" />}
        </Button>
      )}
    </div>
  );
}
