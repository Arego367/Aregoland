import { useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import SettingRow from "../SettingRow";
import Button from "../Button";
import type { QuietHoursSettings, QuietWindow } from "@/app/lib/quiet-hours";
import TextField from "../TextField";
import MultiSelect from "../MultiSelect";

/**
 * Editor für Ruhezeiten / „Nicht stören" (Aufgabe 446f). Wiederverwendet in den
 * eigenen Benachrichtigungs-Einstellungen (NotificationsTab) und beim Verwalter,
 * der die Ruhezeiten fürs Kind setzt (FamilyTab). Reine kontrollierte
 * Komponente — der Aufrufer hält den Zustand und speichert/sendet bei onChange.
 *
 * 4943g: The editor renders ROWS of a card (switch row, one section per time
 * window, the add row) separated by `divide-y` — the caller supplies the card.
 * No moon tile, no explanation sentences, no empty-state sentence. „Zeitfenster
 * hinzufügen" opens a name field with a tick; only the tick (or Enter) creates
 * the window, with the defaults 22:00–07:00, every day.
 */

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch {
    /* fällt unten durch */
  }
  return `qw-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

interface QuietHoursEditorProps {
  value: QuietHoursSettings;
  onChange: (next: QuietHoursSettings) => void;
  disabled?: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}

export default function QuietHoursEditor({ value, onChange, disabled, t }: QuietHoursEditorProps) {
  const dayShort = t("settings.quietDaysShort").split(",");
  const dayLong = t("settings.quietDaysLong").split(",");

  const setEnabled = (enabled: boolean) => onChange({ ...value, enabled });

  const updateWindow = (id: string, patch: Partial<QuietWindow>) =>
    onChange({ ...value, windows: value.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) });

  const removeWindow = (id: string) =>
    onChange({ ...value, windows: value.windows.filter((w) => w.id !== id) });

  // 4943g: the name comes first; only the tick creates the window.
  const [adding, setAdding] = useState(false);
  const [draftName, setDraftName] = useState("");
  const addWindow = () => {
    onChange({
      ...value,
      windows: [
        ...value.windows,
        { id: newId(), label: draftName.trim(), start: "22:00", end: "07:00", days: [0, 1, 2, 3, 4, 5, 6] },
      ],
    });
    setAdding(false);
    setDraftName("");
  };

  return (
    <div className="divide-y divide-line/60">
      <div className="p-3">
        <SettingRow
          title={t("settings.quietHoursEnable")}
          checked={value.enabled}
          onChange={() => setEnabled(!value.enabled)}
          disabled={disabled}
        />
      </div>

      {value.enabled && value.windows.map((w) => (
            <div key={w.id} className={`p-3 space-y-3 ${disabled ? "opacity-50" : ""}`}>
              <div className="flex items-center gap-2">
                <TextField
                  value={w.label}
                  disabled={disabled}
                  onChange={(v) => updateWindow(w.id, { label: v })}
                  placeholder={t("settings.quietHoursLabelPlaceholder")}
                  ariaLabel={t("settings.quietHoursLabelAria")}
                  size="sm"
                  className="flex-1 min-w-0"
                />
                <Button
                  variant="soft"
                  tone="danger"
                  size="icon"
                  onClick={() => removeWindow(w.id)}
                  disabled={disabled}
                  aria-label={t("settings.quietHoursRemove")}
                >
                  <Trash2 size={18} aria-hidden="true" />
                </Button>
              </div>

              {/* Uhrzeit-Form des Bausteins (0.1.37) statt des nativen
                  `type="time"` — der System-Auswaehler ignoriert das
                  Erscheinungsbild. Die Beschriftung steht jetzt ueber dem Feld
                  (echte `label`-Verbindung) statt daneben. 4943j: Von and Bis
                  always side by side, never wrapping — both `flex-1 min-w-0`;
                  the time value stays uncut down to 320 px. */}
              <div className="flex items-start gap-2">
                <TextField
                  form="time"
                  value={w.start}
                  disabled={disabled}
                  onChange={(v) => updateWindow(w.id, { start: v })}
                  label={t("settings.quietHoursFrom")}
                  size="sm"
                  className="flex-1 min-w-0"
                />
                <TextField
                  form="time"
                  value={w.end}
                  disabled={disabled}
                  onChange={(v) => updateWindow(w.id, { end: v })}
                  label={t("settings.quietHoursTo")}
                  size="sm"
                  className="flex-1 min-w-0"
                />
              </div>

              {/* Mehrere aus einer festen Menge → Mehrfachauswahl (0.1.38),
                  Form `pills`. Die selbst gebaute Wochentags-Reihe hatte weder
                  einen Stand als Text noch `shortLabel`/Vollform-Trennung; der
                  Stand steht jetzt als `summary` daneben. */}
              <MultiSelect
                options={dayShort.map((label, day) => ({
                  value: day,
                  label: dayLong[day] ?? label,
                  shortLabel: label,
                  disabled,
                }))}
                value={w.days}
                onChange={(days) => updateWindow(w.id, { days: [...days].sort((a, b) => a - b) })}
                ariaLabel={t("settings.quietHoursDays")}
                summary={t("settings.quietHoursDaysSummary", { count: w.days.length, total: dayShort.length })}
              />
            </div>
      ))}

      {value.enabled && (
        <div className={`p-3 ${disabled ? "opacity-50" : ""}`}>
          {adding ? (
            <div className="flex items-center gap-2">
              <TextField
                value={draftName}
                disabled={disabled}
                onChange={setDraftName}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addWindow(); } }}
                placeholder={t("settings.quietHoursLabelPlaceholder")}
                ariaLabel={t("settings.quietHoursLabelAria")}
                size="sm"
                className="flex-1 min-w-0"
                autoFocus
              />
              <Button
                variant="primary"
                size="icon"
                onClick={addWindow}
                disabled={disabled}
                aria-label={t("settings.quietHoursSave")}
              >
                <Check size={18} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setAdding(true)} disabled={disabled}>
              <Plus size={16} aria-hidden="true" />
              {t("settings.quietHoursAdd")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
