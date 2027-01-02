import { useId } from "react";
import { cn } from "./ui/utils";

// Fortschrittsbalken (`0 App Module.md` 0.1.41) — „wie viel von wie viel":
// belegter Speicher, laufender Auf-/Download, erreichte Punkte. Vorher in
// `CloudSettingsTab`, `KreisScreen`, `WeatherScreen`, `SpacesScreen`,
// `ChatScreen` und `CloudProviderSettingsSheet` je einzeln zusammengesetzt —
// jeder mit eigener Höhe, eigener Farbe und eigenen (oder gar keinen)
// Screenreader-Angaben.
//
// Abgrenzung: Der Balken BERICHTET, er wird nicht bedient. Ein Wert, den der
// Nutzer einstellt, ist der Regler (0.1.45) — die beiden sehen sich ähnlich und
// meinen Gegensätzliches.

export type ProgressTone =
  | "accent"
  | "warning"
  | "danger"
  | "amber"
  | "green"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "violet"
  | "pink";

// Volle Klassen-Literale, damit der Tailwind-Scanner sie generiert.
const FILL: Record<ProgressTone, string> = {
  accent: "bg-accent",
  warning: "bg-warning",
  danger: "bg-danger",
  amber: "bg-icon-amber-solid",
  green: "bg-icon-green-solid",
  teal: "bg-icon-teal-solid",
  cyan: "bg-icon-cyan-solid",
  blue: "bg-icon-blue-solid",
  indigo: "bg-icon-indigo-solid",
  violet: "bg-icon-violet-solid",
  pink: "bg-icon-pink-solid",
};

export interface ProgressSegment {
  /** Anteil in derselben Einheit wie `max`. */
  value: number;
  tone: ProgressTone;
  /** Für die Maus (`title`), z.B. „Bilder: 2,3 GB". */
  label?: string;
}

interface ProgressBase {
  /**
   * Der Stand in Worten („8,1 von 10 GB", „73 %") — Pflicht. Der Balken allein
   * ist keine Information (0.3); der Text steht sichtbar daneben UND ist das,
   * was eine Sprachausgabe vorliest (`aria-valuetext`).
   */
  label: string;
  /** Überschrift links über dem Balken („Belegter Speicher"). */
  title?: string;
  /** Nur nötig, wenn weder `title` noch `label` den Balken benennen. */
  ariaLabel?: string;
  className?: string;
}

interface MeasuredBase {
  form?: "simple";
  value: number;
  /** Bezugsgröße. Default 100 (dann ist `value` ein Prozentwert). */
  max?: number;
}

type SimpleProps = ProgressBase &
  MeasuredBase & {
    /** Ab diesem Prozentsatz trägt die Füllung die Warn-Rolle. */
    warnAt?: number;
    /** Ab diesem Prozentsatz trägt die Füllung die Gefahr-Rolle. */
    dangerAt?: number;
    /** Ton unterhalb der Schwellen. Default `accent`. */
    tone?: ProgressTone;
    scaleFill?: never;
  };

/**
 * Skala einer fremden Norm (0.1.41) — das EINE enge Fenster, durch das eine
 * Füllfarbe von außen kommt: UV-Index nach WHO (5 Stufen), Luftgüte nach
 * EU-Norm (6 Stufen). Diese Farben sind INHALT, nicht Gestaltung; auf unsere
 * Rollen umgebogen sähen zwei verschiedene Messwerte gleich aus (die Palette
 * hat mit Absicht überall dieselbe Helligkeit, eine Skala braucht das
 * Gegenteil).
 *
 * Von außen kommt NUR die Füllfarbe. Spur, Höhe, Rundung, Abstände, der
 * Pflicht-Text und die Sprachausgabe bleiben beim Baustein. `warnAt`/`dangerAt`
 * verbietet der Typ hier: die Norm bestimmt die Farbe, keine Schwelle von uns.
 *
 * KEIN Weg für eigene Farbwünsche — erlaubt nur, wo eine fremde Norm die Farbe
 * vorschreibt; die Norm-Farben liegen dann gebündelt und markiert am Kopf der
 * aufrufenden Datei. Und nur in der messenden Einfach-Form: ein Abschnitt
 * (`segments`) und der unbestimmte Balken tragen keinen Messwert, auf den eine
 * Norm-Stufe passen würde.
 */
type ScaleProps = ProgressBase &
  MeasuredBase & {
    tone: "scale";
    /** Füll-Klasse der Norm-Stufe, z.B. `bg-orange-500`. Pflicht. */
    scaleFill: string;
    warnAt?: never;
    dangerAt?: never;
  };

type SegmentsProps = ProgressBase & {
  form: "segments";
  segments: ProgressSegment[];
  max: number;
};

type IndeterminateProps = ProgressBase & {
  form: "indeterminate";
  tone?: ProgressTone;
};

export type ProgressBarProps = SimpleProps | ScaleProps | SegmentsProps | IndeterminateProps;

const TRACK = "relative h-2 w-full overflow-hidden rounded-full bg-surface-2";

/** Fortschrittsbalken — einfach, mehrteilig oder unbestimmt. Siehe 0.1.41. */
export default function ProgressBar(props: ProgressBarProps) {
  const { label, title, ariaLabel, className } = props;
  const labelId = useId();

  // Der Balken meldet sich immer mit demselben Text, der auch danebensteht —
  // sonst sagt die Sprachausgabe „73", wo „8,1 von 10 GB" gemeint ist. Bei den
  // beiden messenden Formen trägt `aria-valuetext` diesen Text; die unbestimmte
  // Form hat keinen Wert und hängt ihn darum über `aria-describedby` an.
  const common = {
    role: "progressbar" as const,
    "aria-label": ariaLabel ?? title ?? label,
  };

  const head = (
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 text-xs">
      {title && <span className="min-w-0 max-w-full truncate text-fg">{title}</span>}
      <span id={labelId} className="ms-auto shrink-0 max-w-full text-fg-muted">
        {label}
      </span>
    </div>
  );

  if (props.form === "indeterminate") {
    // Kein Balken, der bei 0 % steht (0.1.41): ein Stück Füllung wandert durch
    // die Spur. Die Animation klemmt über „Animationen aus" (0.3) — das Stück
    // bleibt dann sichtbar stehen, statt zu verschwinden.
    return (
      <div className={className}>
        {head}
        <div {...common} aria-describedby={labelId} className={TRACK}>
          <div
            className={cn(
              "progress-drift absolute inset-y-0 w-2/5 rounded-full",
              FILL[props.tone ?? "accent"],
            )}
          />
        </div>
      </div>
    );
  }

  if (props.form === "segments") {
    const { segments, max } = props;
    const sum = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
    return (
      <div className={className}>
        {head}
        <div
          {...common}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={Math.min(sum, max)}
          aria-valuetext={label}
          className={cn(TRACK, "flex")}
        >
          {segments.map((seg, i) => {
            const pct = max > 0 ? (Math.max(0, seg.value) / max) * 100 : 0;
            if (pct <= 0) return null;
            return (
              <div
                key={`${seg.tone}-${i}`}
                className={FILL[seg.tone]}
                style={{ width: `${Math.min(100, pct)}%` }}
                title={seg.label}
              />
            );
          })}
        </div>
      </div>
    );
  }

  const { value, max = 100 } = props;
  const safeMax = max > 0 ? max : 1;
  const pct = Math.min(100, Math.max(0, (value / safeMax) * 100));

  let fill: string;
  if (props.tone === "scale") {
    // Fremde Norm: die Stufen-Farbe gibt der Aufrufer, Schwellen gibt es hier
    // keine — die Norm bestimmt die Farbe, nicht wir.
    fill = props.scaleFill;
  } else {
    // Die Schwellen setzt die aufrufende Seite (0.1.41) — nur sie weiß, ab wann
    // „viel" auch „knapp" heißt.
    const { warnAt, dangerAt, tone = "accent" } = props;
    const activeTone =
      dangerAt !== undefined && pct >= dangerAt
        ? "danger"
        : warnAt !== undefined && pct >= warnAt
          ? "warning"
          : tone;
    fill = FILL[activeTone];
  }

  return (
    <div className={className}>
      {head}
      <div
        {...common}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(Math.max(0, value), max)}
        aria-valuetext={label}
        className={TRACK}
      >
        <div
          className={cn("h-full rounded-full transition-[width]", fill)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
