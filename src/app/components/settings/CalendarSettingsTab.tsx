/**
 * CalendarSettingsTab — Sub-Seite „Alltag" in den Einstellungen.
 *
 * Akkordeon-Sektionen rund um Verwaltung des Alltag-Kalenders:
 *   1. Kalender-Prioritäten — Inline Drag-Sort-Liste
 *   2. Räume-Termine im Alltag (1174) — Per-Layer-Sichtbar-Toggles + Farb-Override + Abo-Verwaltung
 *   3. Sachen standardmäßig zu/auf — Container-Default für DayView
 *   4. Aus Datei importieren (.ics) — Eingang zum Import-Flow
 *   5. In Datei exportieren (.ics) — Eingang zum Export-Flow (1118c)
 *
 * 1143a: Geburtstage und Zeitblöcke wurden zurück ins Plus-Dropdown des
 * Alltag-Headers verschoben (siehe `5 Alltag.md` 5.28). Hier bleiben nur
 * noch echte Einstellungen.
 *
 * 1174: Layer-Picker-Panel aus dem Alltag-Header (Stack-Icon zwischen Plus und
 * Heute) ist mit dieser Aufgabe in Sektion 2 umgezogen — Reduktion Header-Lärm.
 *
 * Akkordeon-Pattern aus 1115: nur eine Sektion gleichzeitig offen.
 */

import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence } from "motion/react";
import { ListOrdered, Upload, Download, ChevronsUpDown, Layers, Trash2, LayoutGrid, Award, Timer, Plus } from "lucide-react";
import AppHeader from "../AppHeader";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import SettingRow from "../SettingRow";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import NumberField from "../NumberField";
import {
  BUILTIN_DURATION_MINUTES, addDurationPreset, formatDurationMinutes,
  isValidDurationMinutes, loadDurationPresets, loadUserDurationPresets,
  removeDurationPreset,
} from "@/app/lib/duration-presets";
import {
  loadRewardConfig,
  saveRewardConfig,
  REWARD_EVENT,
  REWARD_PRESETS,
  type RewardConfig,
  type RewardPreset,
} from "@/app/lib/task-rewards";
import {
  DAY_COLLAPSE_DEFAULT_KEY,
  DAY_COLLAPSE_DEFAULT_EVENT,
  loadDayCollapseDefault,
  saveDayCollapseDefault,
  loadDayWidgetFilter,
  saveDayWidgetFilter,
  type DayCollapseDefault,
  type DayWidgetFilter,
} from "@/app/lib/day-preferences";
import { CalendarPrioritiesList } from "@/app/components/CalendarPrioritiesModal";
import IcsImportModal from "@/app/components/IcsImportModal";
import IcsExportModal from "@/app/components/IcsExportModal";
import {
  loadSubscriptions,
  toggleSubscriptionVisibility,
  unsubscribeFromSpaceCalendar,
  type CalendarSubscription,
} from "@/app/lib/calendar-subscriptions";
import {
  stampUpdatedAt,
  broadcastEventUpsert,
  toggleLayerVisibility,
  setLayerColorOverride,
} from "@/app/lib/calendar-sync";
import { scheduleReminder as scheduleSWReminder } from "@/app/lib/reminder-scheduler";
import type { CalendarEvent, CalendarLayer } from "@/app/types";

const LAYERS_KEY = "aregoland_calendar_layers";

function loadLayersLocal(): CalendarLayer[] {
  try { return JSON.parse(localStorage.getItem(LAYERS_KEY) ?? "[]"); } catch { return []; }
}

// Farb-Palette für den Layer-Color-Override-Picker — Spiegel zu CalendarScreen.
const LAYER_COLORS = [
  { id: "blue", bg: "bg-accent", ring: "ring-accent" },
  { id: "purple", bg: "bg-icon-violet-solid", ring: "ring-icon-violet" },
  { id: "pink", bg: "bg-icon-pink-solid", ring: "ring-icon-pink" },
  { id: "green", bg: "bg-accent", ring: "ring-accent" },
  { id: "orange", bg: "bg-warning", ring: "ring-warning" },
  { id: "teal", bg: "bg-icon-teal-solid", ring: "ring-icon-teal" },
];

// Spiegel zu mapSpaceColor in CalendarScreen — Raum-Farbnamen → Tailwind-IDs;
// Hex-Werte (führendes #) durchreichen.
function mapLayerColor(spaceColor: string): string {
  if (spaceColor.startsWith("#")) return spaceColor;
  const map: Record<string, string> = {
    blue: "blue", red: "pink", green: "green", purple: "purple",
    orange: "orange", teal: "teal", yellow: "orange", pink: "pink",
  };
  return map[spaceColor] || "blue";
}

type SectionKey = "priorities" | "spaceLayers" | "ics" | "icsExport" | "dayDefault" | "widget" | "rewards" | "durationPresets" | null;

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function CalendarSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  const [layers, setLayers] = useState<CalendarLayer[]>(loadLayersLocal);
  const [subscriptions, setSubscriptions] = useState<CalendarSubscription[]>(() => loadSubscriptions());
  const [layerColorPickerId, setLayerColorPickerId] = useState<string | null>(null);
  const [dayCollapseDefault, setDayCollapseDefault] = useState<DayCollapseDefault>(() => loadDayCollapseDefault());
  const [widgetFilter, setWidgetFilter] = useState<DayWidgetFilter>(() => loadDayWidgetFilter());
  // Belohnung (5.60): Einstellung je Konto, sync über die eigenen Geräte.
  const [rewardConfig, setRewardConfig] = useState<RewardConfig>(loadRewardConfig);

  // Eigene Dauer-Vorschläge (0.1.32 „Selbst verwaltete Möglichkeiten"): das
  // Auswahl-Feld im Termin WÄHLT nur, angelegt und gelöscht wird hier.
  // Gebaut wie die Ablehn-Vorlagen (4 Menschen Modul 4.40).
  const [durationPresets, setDurationPresets] = useState<number[]>(() => loadDurationPresets());
  const [newDuration, setNewDuration] = useState<number | null>(null);
  const fmtDuration = useCallback(
    (mins: number) => formatDurationMinutes(mins, t('calendar.hourShort'), t('calendar.minShort')),
    [t],
  );
  const handleAddDuration = () => {
    if (!isValidDurationMinutes(newDuration)) return;
    addDurationPreset(newDuration);
    setDurationPresets(loadDurationPresets());
    setNewDuration(null);
  };
  const handleRemoveDuration = (mins: number) => {
    removeDurationPreset(mins);
    setDurationPresets(loadDurationPresets());
  };
  // Schon vorhanden (eingebaut oder selbst angelegt)? Dann nichts anzulegen.
  const newDurationTaken =
    isValidDurationMinutes(newDuration) &&
    (BUILTIN_DURATION_MINUTES.includes(newDuration) || loadUserDurationPresets().includes(newDuration));

  const handleRemoveSubscription = useCallback((spaceId: string) => {
    unsubscribeFromSpaceCalendar(spaceId).catch(() => {});
  }, []);

  const applyReward = (next: RewardConfig) => {
    saveRewardConfig(next);
    setRewardConfig(next);
  };
  const setRewardEnabled = (on: boolean) => applyReward({ ...rewardConfig, enabled: on });
  const setRewardPreset = (preset: RewardPreset) => {
    if (preset === "custom") {
      const base = rewardConfig.scheme;
      // Beim Wechsel auf „Eigene" einen sinnvollen Bonus mitnehmen (nicht 0 —
      // das ist „Nur Punkte"), das Wochenziel bleibt.
      applyReward({
        enabled: rewardConfig.enabled,
        preset: "custom",
        scheme: { weeklyBonus: base.weeklyBonus > 0 ? base.weeklyBonus : 10, weeklyGoalDays: base.weeklyGoalDays },
      });
    } else {
      applyReward({ enabled: rewardConfig.enabled, preset, scheme: REWARD_PRESETS[preset] });
    }
  };
  const setRewardCustom = (patch: Partial<RewardConfig["scheme"]>) =>
    applyReward({ enabled: rewardConfig.enabled, preset: "custom", scheme: { ...rewardConfig.scheme, ...patch } });
  // Pillen-Optionen um den aktuellen Wert ergänzen — ein per Geräte-Abgleich
  // eingetroffener Wert außerhalb des Standard-Satzes (z. B. aus einem anderen
  // App-Stand) bleibt so sichtbar und wählbar, statt dass keine Pille aktiv ist.
  const rewardPill = (base: number[], current: number, label: (n: number) => string) =>
    (base.includes(current) ? base : [...base, current].sort((a, b) => a - b))
      .map((n) => ({ value: String(n), label: label(n) }));

  const setDayCollapse = (value: DayCollapseDefault) => {
    saveDayCollapseDefault(value);
    setDayCollapseDefault(value);
  };

  const setWidgetKind = (key: keyof DayWidgetFilter, next: boolean) => {
    const updated = { ...widgetFilter, [key]: next };
    saveDayWidgetFilter(updated);
    setWidgetFilter(updated);
  };

  useEffect(() => {
    const sync = () => {
      setDayCollapseDefault(loadDayCollapseDefault());
      setWidgetFilter(loadDayWidgetFilter());
    };
    const syncReward = () => setRewardConfig(loadRewardConfig());
    window.addEventListener(DAY_COLLAPSE_DEFAULT_EVENT, sync);
    window.addEventListener(REWARD_EVENT, syncReward);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === DAY_COLLAPSE_DEFAULT_KEY) sync();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DAY_COLLAPSE_DEFAULT_EVENT, sync);
      window.removeEventListener(REWARD_EVENT, syncReward);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    const refresh = () => {
      setLayers(loadLayersLocal());
      setSubscriptions(loadSubscriptions());
    };
    window.addEventListener("aregoland-calendar-layers-changed", refresh);
    window.addEventListener("aregoland:calendar-subscriptions-changed", refresh);
    return () => {
      window.removeEventListener("aregoland-calendar-layers-changed", refresh);
      window.removeEventListener("aregoland:calendar-subscriptions-changed", refresh);
    };
  }, []);

  const [showIcsImport, setShowIcsImport] = useState(false);
  const [showIcsExport, setShowIcsExport] = useState(false);

  // ICS-Import — einziger Eintrittspunkt; schreibt direkt nach aregoland_calendar_events
  const importIcsEvents = useCallback((imported: CalendarEvent[]) => {
    if (imported.length === 0) return;
    const stamped = imported.map((ev) => stampUpdatedAt(ev));
    const CAL_EVENTS_KEY = "aregoland_calendar_events";
    let existing: CalendarEvent[] = [];
    try { existing = JSON.parse(localStorage.getItem(CAL_EVENTS_KEY) ?? "[]"); } catch {}
    const byId = new Map(existing.map((e) => [e.id, e]));
    for (const ev of stamped) byId.set(ev.id, ev);
    localStorage.setItem(CAL_EVENTS_KEY, JSON.stringify(Array.from(byId.values())));
    window.dispatchEvent(new Event('aregoland-calendar-events-changed'));
    for (const ev of stamped) {
      scheduleSWReminder(ev);
      broadcastEventUpsert(ev, 'add');
    }
    setShowIcsImport(false);
  }, []);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('dashboard.calendar')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          {/* Belohnung (5.60): Punkte für erledigte Aufgaben + Wochen-Serie.
              Oben ein paar fertige Beispiele zum Antippen; „Eigene" klappt die
              Feinheiten (Wochenziel + Bonus) auf. Für Kind wie für einen selbst. */}
          <AccordionSection
            icon={<SectionTile icon={Award} tone="amber" />}
            title={t('calendarSettings.rewardTitle')}
            isOpen={openSection === 'rewards'}
            onToggle={() => toggleSection('rewards')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('calendarSettings.rewardDesc')}</p>
              <SettingsCard padding="none" className="divide-y divide-line">
                <div className="p-3">
                  <SettingRow
                    title={t('calendarSettings.rewardEnable')}
                    description={t('calendarSettings.rewardEnableHint')}
                    checked={rewardConfig.enabled}
                    onChange={setRewardEnabled}
                  />
                </div>
              </SettingsCard>
              {rewardConfig.enabled && (
                <>
                  <RadioCardGroup<RewardPreset>
                    ariaLabel={t('calendarSettings.rewardPresetLabel')}
                    value={rewardConfig.preset}
                    onChange={setRewardPreset}
                    options={[
                      { value: 'gentle', label: t('calendarSettings.rewardPresetGentle'), description: t('calendarSettings.rewardPresetGentleHint') },
                      { value: 'push', label: t('calendarSettings.rewardPresetPush'), description: t('calendarSettings.rewardPresetPushHint') },
                      { value: 'pointsOnly', label: t('calendarSettings.rewardPresetPointsOnly'), description: t('calendarSettings.rewardPresetPointsOnlyHint') },
                      { value: 'custom', label: t('calendarSettings.rewardPresetCustom'), description: t('calendarSettings.rewardPresetCustomHint') },
                    ]}
                  />
                  {rewardConfig.preset === 'custom' && (
                    <SettingsCard padding="sm" className="space-y-3">
                      <div>
                        <p className="text-xs font-medium text-fg mb-1.5">{t('calendarSettings.rewardGoalLabel')}</p>
                        <ChoicePills<string>
                          ariaLabel={t('calendarSettings.rewardGoalLabel')}
                          value={String(rewardConfig.scheme.weeklyGoalDays)}
                          onChange={(v) => setRewardCustom({ weeklyGoalDays: Number(v) })}
                          options={rewardPill([4, 5, 6, 7], rewardConfig.scheme.weeklyGoalDays, (n) => t('calendarSettings.rewardGoalDays', { count: n }))}
                        />
                      </div>
                      <div>
                        <p className="text-xs font-medium text-fg mb-1.5">{t('calendarSettings.rewardBonusLabel')}</p>
                        <ChoicePills<string>
                          ariaLabel={t('calendarSettings.rewardBonusLabel')}
                          value={String(rewardConfig.scheme.weeklyBonus)}
                          onChange={(v) => setRewardCustom({ weeklyBonus: Number(v) })}
                          options={rewardPill([5, 10, 20, 40], rewardConfig.scheme.weeklyBonus, (n) => String(n))}
                        />
                      </div>
                    </SettingsCard>
                  )}
                  <NoticeBox tone="info">
                    <span className="text-xs leading-relaxed">{t('calendarSettings.rewardNote')}</span>
                  </NoticeBox>
                </>
              )}
            </div>
          </AccordionSection>

          {/* Eigene Dauer-Vorschläge (0.1.32): früher hingen Anlegen und
              Löschen mitten in der Auswahl-Liste am Termin — ein Löschen-Kreuz
              in einer Auswahl trifft man beim Tippen versehentlich. Verwalten
              gehört auf die Einstellungs-Seite, gewählt wird im Termin. */}
          <AccordionSection
            icon={<SectionTile icon={Timer} tone="teal" />}
            title={t('settings.durationPresets')}
            isOpen={openSection === 'durationPresets'}
            onToggle={() => toggleSection('durationPresets')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('settings.durationPresetsDesc')}</p>
              <SettingsCard padding="none" className="divide-y divide-line">
                {durationPresets.map((mins) => {
                  const builtin = BUILTIN_DURATION_MINUTES.includes(mins);
                  return (
                    <div key={mins} className="flex items-center gap-3 p-3">
                      <Timer size={16} aria-hidden="true" className="shrink-0 text-fg-muted" />
                      <span className="flex-1 min-w-0 text-sm text-fg">{fmtDuration(mins)}</span>
                      {builtin ? (
                        <span className="shrink-0 text-[10px] font-medium text-fg-muted bg-surface-2 px-2 py-0.5 rounded-md">
                          {t('settings.durationPresetBuiltinBadge')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRemoveDuration(mins)}
                          className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-danger rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          aria-label={t('settings.durationPresetRemove')}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </SettingsCard>
              <div className="flex items-center gap-2">
                <NumberField
                  className="flex-1 min-w-0"
                  value={newDuration}
                  onChange={setNewDuration}
                  ariaLabel={t('settings.durationPresetAdd')}
                  placeholder={t('settings.durationPresetPlaceholder')}
                  unit={t('calendar.minShort')}
                  min={1}
                  max={1440}
                />
                <Button
                  onClick={handleAddDuration}
                  disabled={!isValidDurationMinutes(newDuration) || newDurationTaken}
                  size="icon"
                  aria-label={t('settings.durationPresetAdd')}
                >
                  <Plus size={20} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </AccordionSection>

          {/* 1. Kalender-Prioritäten */}
          <AccordionSection
            icon={<SectionTile icon={ListOrdered} tone="violet" />}
            title={t('calendar.priorities.title')}
            isOpen={openSection === 'priorities'}
            onToggle={() => toggleSection('priorities')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('calendar.priorities.hint')}</p>
              <CalendarPrioritiesList layers={layers} subscriptions={subscriptions} />
            </div>
          </AccordionSection>

          {/* 2. Räume-Termine im Alltag (1174) — Layer-Picker aus dem Alltag-Header umgezogen */}
          <AccordionSection
            icon={<SectionTile icon={Layers} tone="blue" />}
            title={t('calendarSettings.spaceLayersTitle')}
            isOpen={openSection === 'spaceLayers'}
            onToggle={() => toggleSection('spaceLayers')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('calendarSettings.spaceLayersDesc')}</p>
              {layers.length === 0 && subscriptions.length === 0 ? (
                <p className="text-xs text-fg-muted italic">{t('calendarSettings.spaceLayersEmpty')}</p>
              ) : (
                <div className="space-y-3">
                  {layers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('calendar.spaceLayers')}</div>
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {layers.map((layer) => {
                          const effective = layer.colorOverride ?? layer.color;
                          const isHex = effective.startsWith("#");
                          const mapped = mapLayerColor(effective);
                          const pickerOpen = layerColorPickerId === layer.spaceId;
                          return (
                            <div key={layer.spaceId} className="p-3 space-y-2">
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => setLayerColorPickerId(pickerOpen ? null : layer.spaceId)}
                                  aria-label={t('calendar.layerColorPick')}
                                  aria-expanded={pickerOpen}
                                  title={t('calendar.layerColorPick')}
                                  className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <span
                                    className={`w-5 h-5 rounded-full ${isHex ? "" : `bg-${mapped}-500`} ${layer.colorOverride !== undefined ? "ring-2 ring-accent ring-offset-2 ring-offset-background" : ""}`}
                                    style={isHex ? { backgroundColor: mapped } : undefined}
                                    aria-hidden="true"
                                  />
                                </button>
                                <SettingRow
                                  className="flex-1"
                                  title={layer.spaceName}
                                  checked={layer.visible}
                                  onChange={() => toggleLayerVisibility(layer.spaceId)}
                                />
                              </div>
                              {pickerOpen && (
                                <div role="group" aria-label={t('calendar.layerColorPick')} className="px-3 py-2 bg-surface-2 rounded-xl flex items-center gap-2 flex-wrap">
                                  {LAYER_COLORS.map((c) => (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => setLayerColorOverride(layer.spaceId, c.id)}
                                      aria-label={t('calendar.layerColorOption', { color: t(`calendar.layerColorNames.${c.id}`) })}
                                      aria-pressed={effective === c.id}
                                      className="w-11 h-11 flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      <span
                                        className={`w-7 h-7 rounded-full ${c.bg} transition-all ${
                                          effective === c.id ? `ring-2 ${c.ring} ring-offset-2 ring-offset-background` : "opacity-60 hover:opacity-100"
                                        }`}
                                        aria-hidden="true"
                                      />
                                    </button>
                                  ))}
                                  <input
                                    type="color"
                                    value={isHex ? effective : "#3b82f6"}
                                    onChange={(e) => setLayerColorOverride(layer.spaceId, e.target.value)}
                                    aria-label={t('calendar.layerColorCustom')}
                                    title={t('calendar.layerColorCustom')}
                                    className="w-11 h-11 rounded-full cursor-pointer border-0 p-1 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
                                  />
                                  {layer.colorOverride !== undefined && (
                                    <button
                                      type="button"
                                      onClick={() => setLayerColorOverride(layer.spaceId, undefined)}
                                      className="ms-auto min-h-[44px] text-xs text-fg-muted hover:text-fg px-3 rounded-lg bg-surface hover:brightness-110 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      {t('calendar.layerColorReset')}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </SettingsCard>
                    </div>
                  )}
                  {subscriptions.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('calendar.subscribedLayers')}</div>
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {subscriptions.map((sub) => (
                          <div key={sub.spaceId} className="flex items-center gap-3 p-3">
                            <span className={`shrink-0 w-3 h-3 rounded-full bg-${mapLayerColor(sub.spaceColor)}-500`} aria-hidden="true" />
                            <SettingRow
                              className="flex-1"
                              title={sub.spaceName}
                              checked={sub.visible}
                              onChange={() => toggleSubscriptionVisibility(sub.spaceId)}
                            />
                            <button
                              onClick={() => handleRemoveSubscription(sub.spaceId)}
                              className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-danger rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              aria-label={t('calendar.unsubscribe')}
                              title={t('calendar.unsubscribe')}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </SettingsCard>
                    </div>
                  )}
                </div>
              )}
            </div>
          </AccordionSection>

          {/* 3. Sachen standardmäßig zu/auf (1155c) */}
          <AccordionSection
            icon={<SectionTile icon={ChevronsUpDown} tone="cyan" />}
            title={t('calendarSettings.dayCollapseDefaultTitle')}
            isOpen={openSection === 'dayDefault'}
            onToggle={() => toggleSection('dayDefault')}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-fg-muted leading-relaxed">
                {t('calendarSettings.dayCollapseDefaultDesc')}
              </p>
              <RadioCardGroup<DayCollapseDefault>
                ariaLabel={t('calendarSettings.dayCollapseDefaultTitle')}
                value={dayCollapseDefault}
                onChange={setDayCollapse}
                options={[
                  { value: "open", label: t('calendarSettings.dayCollapseDefaultOpen'), description: t('calendarSettings.dayCollapseDefaultOpenHint') },
                  { value: "collapsed", label: t('calendarSettings.dayCollapseDefaultClosed'), description: t('calendarSettings.dayCollapseDefaultClosedHint') },
                ]}
              />
            </div>
          </AccordionSection>

          {/* 4. Homescreen-Widget — was das „Heute"-Widget zeigt (Forgejo #58) */}
          <AccordionSection
            icon={<SectionTile icon={LayoutGrid} tone="amber" />}
            title={t('calendarSettings.widgetTitle')}
            isOpen={openSection === 'widget'}
            onToggle={() => toggleSection('widget')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('calendarSettings.widgetDesc')}</p>
              <SettingsCard padding="none" className="divide-y divide-line">
                <div className="p-3">
                  <SettingRow
                    title={t('calendarSettings.widgetEvents')}
                    description={t('calendarSettings.widgetEventsHint')}
                    checked={widgetFilter.events}
                    onChange={(next) => setWidgetKind('events', next)}
                  />
                </div>
                <div className="p-3">
                  <SettingRow
                    title={t('calendarSettings.widgetTasks')}
                    description={t('calendarSettings.widgetTasksHint')}
                    checked={widgetFilter.tasks}
                    onChange={(next) => setWidgetKind('tasks', next)}
                  />
                </div>
                <div className="p-3">
                  <SettingRow
                    title={t('calendarSettings.widgetLists')}
                    description={t('calendarSettings.widgetListsHint')}
                    checked={widgetFilter.lists}
                    onChange={(next) => setWidgetKind('lists', next)}
                  />
                </div>
              </SettingsCard>
              <NoticeBox tone="info">
                <span className="text-xs leading-relaxed">{t('calendarSettings.widgetAndroidNote')}</span>
              </NoticeBox>
            </div>
          </AccordionSection>

          {/* 5. Aus Datei importieren (.ics) */}
          <AccordionSection
            icon={<SectionTile icon={Upload} tone="green" />}
            title={t('calendar.icsImportMenu')}
            isOpen={openSection === 'ics'}
            onToggle={() => toggleSection('ics')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('calendarSettings.icsDesc')}</p>
              <Button onClick={() => setShowIcsImport(true)} block>
                <Upload size={16} aria-hidden="true" />
                {t('calendarSettings.icsPick')}
              </Button>
            </div>
          </AccordionSection>

          {/* 6. In Datei exportieren (.ics) — 1118c */}
          <AccordionSection
            icon={<SectionTile icon={Download} tone="teal" />}
            title={t('calendar.icsExportMenu')}
            isOpen={openSection === 'icsExport'}
            onToggle={() => toggleSection('icsExport')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('calendarSettings.icsExportDesc')}</p>
              <Button onClick={() => setShowIcsExport(true)} block>
                <Download size={16} />
                {t('calendarSettings.icsExportPick')}
              </Button>
            </div>
          </AccordionSection>

        </div>
      </div>

      {/* ICS Import */}
      <AnimatePresence>
        {showIcsImport && (
          <IcsImportModal
            onImport={importIcsEvents}
            onClose={() => setShowIcsImport(false)}
          />
        )}
      </AnimatePresence>

      {/* ICS Export (1118c) */}
      <AnimatePresence>
        {showIcsExport && (
          <IcsExportModal onClose={() => setShowIcsExport(false)} />
        )}
      </AnimatePresence>
    </div>
  );
}

// Aufgabe 1338: nutzt jetzt CollapsibleSection (variant="card").
// 434d (Struktur A): kein Untertitel im zugeklappten Zustand mehr.
function AccordionSection({
  icon, title, isOpen, onToggle, children,
}: {
  icon: React.ReactNode;
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <CollapsibleSection
      variant="card"
      title={title}
      leading={icon}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      {children}
    </CollapsibleSection>
  );
}
