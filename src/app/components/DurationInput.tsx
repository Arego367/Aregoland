import { useState } from "react";
import { useTranslation } from "react-i18next";
import ChoicePills from "./ChoicePills";
import NumberField from "./NumberField";

// Kanonisches Dauer-Eingabefeld (Zahl + Einheit). Davor gab es keinen Baustein
// dafür — die Sicherheits-Schalter brauchen aber frei eingebbare Zeitfenster
// (Minuten bis Tage). EIN Baustein: ein Zahlenfeld plus eine Einheiten-Auswahl
// (kanonische ChoicePills). Wert nach außen immer in Millisekunden, damit der
// Aufrufer nichts umrechnen muss.
//
// Der Zahlen-Teil IST das kanonische Zahlen-Feld (`NumberField`, 0.1.31) — kein
// eigenes Feld daneben, das dieselbe Sache ein zweites Mal deutet. Damit gilt
// hier alles von dort: kein natives `<input type="number">`, kein `step`, und
// Mausrad und Pfeiltasten verstellen die Dauer nicht — auch nicht, während das
// Feld den Fokus hat und der Bogen darunter scrollt. Minuten, Stunden und Tage
// sind ganze Zahlen, also OHNE `decimal`.

export type DurationUnit = "min" | "h" | "d";

const UNIT_MS: Record<DurationUnit, number> = {
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

// Die Einheiten-Beschriftung gehört dem Baustein, nicht dem Aufrufer — darum
// liegt sie unter `common.durationUnit*` und nicht bei einer einzelnen Seite.
const UNIT_LABEL_KEYS: Record<DurationUnit, string> = {
  min: "common.durationUnitMinutes",
  h: "common.durationUnitHours",
  d: "common.durationUnitDays",
};

interface DurationInputProps {
  /** Aktueller Wert in Millisekunden. */
  valueMs: number;
  /** Neuer Wert in Millisekunden (bereits auf min/max begrenzt). */
  onChange: (ms: number) => void;
  /** Screenreader-Name des Zahlenfeldes (Pflicht). */
  ariaLabel: string;
  /** Optionale feste Id des Zahlenfeldes (für eine sichtbare `<label htmlFor>`). */
  id?: string;
  /** Erlaubte Einheiten (Vorgabe: Minuten/Stunden/Tage). */
  units?: DurationUnit[];
  minMs?: number;
  maxMs?: number;
  disabled?: boolean;
  className?: string;
}

/** Größte Einheit, in der der Wert glatt aufgeht (für eine lesbare Anzeige). */
function pickUnit(ms: number, units: DurationUnit[]): DurationUnit {
  const ordered = [...units].sort((a, b) => UNIT_MS[b] - UNIT_MS[a]);
  for (const u of ordered) {
    if (ms >= UNIT_MS[u] && ms % UNIT_MS[u] === 0) return u;
  }
  return ordered[ordered.length - 1] ?? "min";
}

/**
 * Dauer-Eingabe — Zahlenfeld + Einheiten-Pillen, ein Wert in Millisekunden.
 * Touch-Ziel ≥ 44 px, Fokus sichtbar. Einheiten-Wechsel deutet die Zahl in der
 * neuen Einheit (z. B. „5" + Minuten → Stunden = 5 Stunden). Min/Max begrenzen
 * das Ergebnis. Ungültige/leere Eingabe lässt den Wert beim Aufrufer unberührt
 * und springt beim Verlassen auf den Mindestwert zurück.
 */
export default function DurationInput({
  valueMs,
  onChange,
  ariaLabel,
  id,
  units = ["min", "h", "d"],
  minMs = UNIT_MS.min,
  maxMs,
  disabled,
  className,
}: DurationInputProps) {
  const { t } = useTranslation();
  const [unit, setUnit] = useState<DurationUnit>(() => pickUnit(valueMs, units));
  // Die Zahl in der gerade gewählten Einheit; `null` = leeres Feld. Den
  // getippten Text hält das Zahlen-Feld selbst (0.1.31).
  const [count, setCount] = useState<number | null>(() =>
    Math.max(1, Math.round(valueMs / UNIT_MS[pickUnit(valueMs, units)])),
  );

  const commit = (n: number | null, u: DurationUnit) => {
    if (n === null || !Number.isFinite(n) || n <= 0) return; // ungültig → Aufrufer unverändert
    let ms = n * UNIT_MS[u];
    ms = Math.max(minMs, ms);
    if (maxMs != null) ms = Math.min(maxMs, ms);
    onChange(ms);
  };

  const resetToMin = (u: DurationUnit) => {
    const minInUnit = Math.max(1, Math.round(minMs / UNIT_MS[u]));
    setCount(minInUnit);
    commit(minInUnit, u);
  };

  return (
    // `text-sm` sitzt hier, damit die Zahl im Feld die Größe erbt — der
    // Baustein bringt keine eigene Schriftgröße mit, und die Pillen setzen ihre
    // selbst.
    <div
      className={`flex items-stretch gap-2 text-sm ${disabled ? "opacity-50 pointer-events-none" : ""} ${className ?? ""}`}
      aria-disabled={disabled || undefined}
    >
      <NumberField
        id={id}
        ariaLabel={ariaLabel}
        value={count}
        onChange={(n) => {
          setCount(n);
          commit(n, unit);
        }}
        // Leeres oder ungültiges Feld springt beim Verlassen auf den
        // Mindestwert — sonst bliebe eine Dauer stehen, die es nicht gibt.
        onBlur={() => {
          if (count === null || !Number.isFinite(count) || count <= 0) resetToMin(unit);
        }}
        min={1}
        // Die Zahl steht in einem 80-px-Feld; mehr als fünf Stellen kann es
        // nicht fassen (und „99999 Tage" ist ohnehin jenseits jeder Dauer).
        maxLength={5}
        surface="surface-2"
        disabled={disabled}
        className="w-20 shrink-0"
      />
      <ChoicePills
        ariaLabel={t("common.durationUnitAria", { label: ariaLabel })}
        options={units.map((u) => ({ value: u, label: t(UNIT_LABEL_KEYS[u]) }))}
        value={unit}
        onChange={(u) => {
          setUnit(u);
          commit(count, u);
        }}
        className="flex-1"
      />
    </div>
  );
}
