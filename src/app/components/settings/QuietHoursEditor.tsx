import { Plus, Trash2, Moon } from "lucide-react";
import Toggle from "../Toggle";
import Button from "../Button";
import type { QuietHoursSettings, QuietWindow } from "@/app/lib/quiet-hours";
import TextField from "../TextField";

/**
 * Editor für Ruhezeiten / „Nicht stören" (Aufgabe 446f). Wiederverwendet in den
 * eigenen Benachrichtigungs-Einstellungen (NotificationsTab) und beim Verwalter,
 * der die Ruhezeiten fürs Kind setzt (FamilyTab). Reine kontrollierte
 * Komponente — der Aufrufer hält den Zustand und speichert/sendet bei onChange.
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

  const addWindow = () =>
    onChange({
      ...value,
      windows: [
        ...value.windows,
        { id: newId(), label: "", start: "22:00", end: "07:00", days: [0, 1, 2, 3, 4, 5, 6] },
      ],
    });

  const toggleDay = (w: QuietWindow, day: number) => {
    const days = w.days.includes(day) ? w.days.filter((d) => d !== day) : [...w.days, day].sort((a, b) => a - b);
    updateWindow(w.id, { days });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-lg ${value.enabled ? "bg-icon-indigo-soft text-icon-indigo" : "bg-surface-2 text-fg-muted"}`}>
            <Moon size={18} aria-hidden="true" />
          </div>
          <div>
            <div className="font-medium text-sm text-fg">{t("settings.quietHoursEnable")}</div>
            <div className="text-xs text-fg-muted">{t("settings.quietHoursEnableDesc")}</div>
          </div>
        </div>
        <Toggle checked={value.enabled} onChange={() => setEnabled(!value.enabled)} disabled={disabled} aria-label={t("settings.quietHoursEnable")} />
      </div>

      {value.enabled && (
        <div className={`space-y-3 ${disabled ? "opacity-50" : ""}`}>
          {value.windows.length === 0 && (
            <p className="text-xs text-fg-muted px-1">{t("settings.quietHoursEmpty")}</p>
          )}
          {value.windows.map((w) => (
            <div key={w.id} className="rounded-xl border border-line bg-surface-2 p-3 space-y-3">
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
                <button
                  type="button"
                  onClick={() => removeWindow(w.id)}
                  disabled={disabled}
                  aria-label={t("settings.quietHoursRemove")}
                  className="shrink-0 p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-danger hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Trash2 size={18} aria-hidden="true" />
                </button>
              </div>

              {/* Uhrzeit-Form des Bausteins (0.1.37) statt des nativen
                  `type="time"` — der System-Auswaehler ignoriert das
                  Erscheinungsbild. Die Beschriftung steht jetzt ueber dem Feld
                  (echte `label`-Verbindung) statt daneben. */}
              <div className="flex items-start gap-2 flex-wrap">
                <TextField
                  form="time"
                  value={w.start}
                  disabled={disabled}
                  onChange={(v) => updateWindow(w.id, { start: v })}
                  label={t("settings.quietHoursFrom")}
                  size="sm"
                  className="flex-1 min-w-[9rem]"
                />
                <TextField
                  form="time"
                  value={w.end}
                  disabled={disabled}
                  onChange={(v) => updateWindow(w.id, { end: v })}
                  label={t("settings.quietHoursTo")}
                  size="sm"
                  className="flex-1 min-w-[9rem]"
                />
              </div>

              <div className="flex gap-1.5 flex-wrap" role="group" aria-label={t("settings.quietHoursDays")}>
                {dayShort.map((label, day) => {
                  const active = w.days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      role="switch"
                      aria-checked={active}
                      aria-label={dayLong[day] ?? label}
                      disabled={disabled}
                      onClick={() => toggleDay(w, day)}
                      className={`min-h-[44px] min-w-[44px] flex-1 rounded-lg text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted border border-line"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <Button variant="secondary" size="sm" onClick={addWindow} disabled={disabled}>
            <Plus size={16} aria-hidden="true" />
            {t("settings.quietHoursAdd")}
          </Button>
        </div>
      )}
    </div>
  );
}
