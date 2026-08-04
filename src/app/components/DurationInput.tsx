import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ChoicePills from "./ChoicePills";

// Aufgabe 574d: Kanonisches Dauer-Eingabefeld (Zahl + Einheit). Davor gab es
// keinen Baustein dafür — die Sicherheits-Schalter brauchen aber frei
// eingebbare Zeitfenster (Minuten bis Tage). EIN Baustein: ein Zahlenfeld
// plus eine Einheiten-Auswahl (kanonische ChoicePills). Wert nach außen immer
// in Millisekunden, damit der Aufrufer nichts umrechnen muss.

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
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [unit, setUnit] = useState<DurationUnit>(() => pickUnit(valueMs, units));
  const [text, setText] = useState<string>(() =>
    String(Math.max(1, Math.round(valueMs / UNIT_MS[pickUnit(valueMs, units)]))),
  );

  const commit = (rawText: string, u: DurationUnit) => {
    const n = parseInt(rawText, 10);
    if (!Number.isFinite(n) || n <= 0) return; // ungültig → Aufrufer unverändert
    let ms = n * UNIT_MS[u];
    ms = Math.max(minMs, ms);
    if (maxMs != null) ms = Math.min(maxMs, ms);
    onChange(ms);
  };

  const resetToMin = (u: DurationUnit) => {
    const minInUnit = Math.max(1, Math.round(minMs / UNIT_MS[u]));
    setText(String(minInUnit));
    commit(String(minInUnit), u);
  };

  return (
    <div
      className={`flex items-stretch gap-2 ${disabled ? "opacity-50 pointer-events-none" : ""} ${className ?? ""}`}
      aria-disabled={disabled || undefined}
    >
      <input
        id={inputId}
        type="number"
        inputMode="numeric"
        min={1}
        step={1}
        value={text}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => {
          const cleaned = e.target.value.replace(/[^\d]/g, "").slice(0, 5);
          setText(cleaned);
          commit(cleaned, unit);
        }}
        onBlur={() => {
          const n = parseInt(text, 10);
          if (!Number.isFinite(n) || n <= 0) resetToMin(unit);
        }}
        className="w-20 bg-surface-2 border border-line-strong rounded-lg px-3 text-fg text-sm min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
      <ChoicePills
        ariaLabel={t("common.durationUnitAria", { label: ariaLabel })}
        options={units.map((u) => ({ value: u, label: t(UNIT_LABEL_KEYS[u]) }))}
        value={unit}
        onChange={(u) => {
          setUnit(u);
          commit(text, u);
        }}
        className="flex-1"
      />
    </div>
  );
}
