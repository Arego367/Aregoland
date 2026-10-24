/**
 * CalendarSettingsTab — Sub-Seite „Alltag" in den Einstellungen.
 *
 * Akkordeon-Sektionen rund um den Alltag (0.1.61: alle zu, immer nur eine
 * offen, jede sagt im Kopf, was eingestellt ist):
 *   Belohnung, eigene Dauer-Vorschläge, Kalender-Prioritäten, Haus-Termine im
 *   Alltag, Alltag-Ansicht, Tage-Ansicht (mit den Zeitblöcken), Geburtstage,
 *   Woche planen, Homescreen-Widget, .ics importieren, .ics exportieren.
 *
 * 3300e: „Alltag-Ansicht", „Tage-Ansicht", „Geburtstage" und „Woche planen"
 * kamen mit dem Alltag-Umbau dazu (`DaySettingsSections.tsx`); „Sachen
 * standardmäßig zu/auf" ist weg — das steht jetzt pro Karte in
 * „Alltag-Ansicht". Das Zahnrad in der Alltag-Leiste öffnet diese Seite mit
 * dem Abschnitt seiner Ansicht schon offen (`initialSection`).
 *
 * 1174: Layer-Picker-Panel aus dem Alltag-Header (Stack-Icon zwischen Plus und
 * Heute) ist mit dieser Aufgabe in Sektion 2 umgezogen — Reduktion Header-Lärm.
 *
 * Akkordeon-Pattern aus 1115: nur eine Sektion gleichzeitig offen.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { AnimatePresence } from "@/app/components/ui/motion";
import { Upload, Download, Layers, Trash2, LayoutGrid, Award, Timer, Plus, LayoutList, CalendarDays, Cake, CalendarRange, Utensils, Tag } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import SettingRow from "../SettingRow";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import GuardianHiddenSpacesNotice from "../GuardianHiddenSpacesNotice";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import GuardianBitteStateLine from "../GuardianBitteStateLine";
import { useGuardianBitten } from "@/app/hooks/use-guardian-bitten";
import { withdrawGuardianBitteAt } from "@/app/lib/guardian-bitte-state";
import NumberField from "../NumberField";
import ColorPicker from "../ColorPicker";
import { PALETTE_SOLID_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import { loadLabels, removeLabel } from "@/app/lib/calendar-labels";
import type { CalendarLabel } from "@/app/types";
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
  DAY_PREFERENCES_EVENT,
  loadDayWidgetFilter,
  saveDayWidgetFilter,
  type DayWidgetFilter,
} from "@/app/lib/day-preferences";
import {
  BirthdaysSection,
  DayLayoutSection,
  DaysViewSection,
  WeekPlanSection,
  useBirthdaysSummary,
  useDayLayoutSummary,
  useDaysViewSummary,
  useWeekPlanSummary,
  CookingSection,
  useCookingSummary,
} from "./DaySettingsSections";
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
import { loadCalendarSpaceFilter, filterBySpaceFilter, loadHiddenGuardianSpaces } from "@/app/lib/calendar-proposals";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import type { CalendarEvent, CalendarLayer } from "@/app/types";
import LiveRegion from "@/app/components/LiveRegion";
import { loadCalendarEventsStrict, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { mergeReimportedEvent } from "@/app/lib/ics-import";

const LAYERS_KEY = "aregoland_calendar_layers";

function loadLayersLocal(): CalendarLayer[] {
  try { return JSON.parse(localStorage.getItem(LAYERS_KEY) ?? "[]"); } catch { return []; }
}


/** The sections a gear in the Alltag bar (or a birthday) can open directly. */
export type CalendarSettingsSection = "dayLayout" | "daysView" | "birthdays" | "cooking";

type SectionKey = "spaceLayers" | "ics" | "icsExport" | "widget" | "rewards" | "durationPresets" | "eventLabels" | "dayLayout" | "daysView" | "birthdays" | "weekPlan" | "cooking" | null;

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** Passed along by the settings sub-pages; this page has no search of its own. */
  onOpenSearch?: () => void;
  /** Opened from the Alltag bar: this section stands open already (0.1.61). */
  initialSection?: CalendarSettingsSection | null;
}

export default function CalendarSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection = null }: Props) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey>(initialSection);
  // Die geöffnete Sektion ins Bild holen, wenn das Zahnrad hierher führte.
  useEffect(() => {
    if (!initialSection) return;
    document.getElementById(`calendar-settings-${initialSection}`)?.scrollIntoView({ block: "start" });
  }, [initialSection]);
  const dayLayoutSummary = useDayLayoutSummary();
  const daysViewSummary = useDaysViewSummary();
  const birthdaysSummary = useBirthdaysSummary();
  const weekPlanSummary = useWeekPlanSummary();
  const cookingSummary = useCookingSummary();
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  const [storedLayers, setLayers] = useState<CalendarLayer[]>(loadLayersLocal);
  // Was der Verwalter ausblendet, fehlt nur in der Liste — der Speicher behält
  // die Einträge samt Wahl des Kindes (calendar-proposals `filterBySpaceFilter`).
  const [spaceFilter, setSpaceFilter] = useState<string[] | null>(loadCalendarSpaceFilter);
  const layers = useMemo(() => filterBySpaceFilter(storedLayers, spaceFilter), [storedLayers, spaceFilter]);
  // Wie viele Häuser der Filter gerade wirklich wegnimmt — hängt an denselben
  // Ereignissen wie `spaceFilter`, darum an ihm neu gerechnet.
  const hiddenSpaceCount = useMemo(() => loadHiddenGuardianSpaces().length, [spaceFilter]);
  const [subscriptions, setSubscriptions] = useState<CalendarSubscription[]>(() => loadSubscriptions());
  // 2758 (0.1.74): Die Kalender-Bitten eines Kindes an seine Verwalter — sie
  // leben hier, wo ein freigegebenes Abo lebt und beendet wird, nicht am
  // Haus-Treffer, an dem gefragt wurde (der ist eine Tür).
  const calendarBitten = useGuardianBitten("calendar");
  const [bitteWithdrawFailed, setBitteWithdrawFailed] = useState<string | null>(null);
  const [layerColorPickerId, setLayerColorPickerId] = useState<string | null>(null);
  const [widgetFilter, setWidgetFilter] = useState<DayWidgetFilter>(() => loadDayWidgetFilter());
  // Belohnung (5.60): Einstellung je Konto, sync über die eigenen Geräte.
  const [rewardConfig, setRewardConfig] = useState<RewardConfig>(loadRewardConfig);
  // Aras 2944q/2944z: auf einem Kind-Konto stellt die Belohnung der Verwalter
  // ein (Kategorie `rewards`, auch ab FSK 12) — das Kind sieht sie nur.
  const { locked: rewardLocked } = useGuardianLock('rewards');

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

  // Gespeicherte Labels (3693, 0.1.32 „Auswählen und Verwalten getrennt"): the
  // appointment's label field offers them as suggestions, removed is here.
  const [eventLabels, setEventLabels] = useState<CalendarLabel[]>(() => loadLabels());
  useEffect(() => {
    if (openSection === 'eventLabels') setEventLabels(loadLabels());
  }, [openSection]);

  const handleRemoveSubscription = useCallback((spaceId: string) => {
    unsubscribeFromSpaceCalendar(spaceId).catch(() => {});
  }, []);

  const applyReward = (next: RewardConfig) => {
    if (rewardLocked) return;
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

  const setWidgetKind = (key: keyof DayWidgetFilter, next: boolean) => {
    const updated = { ...widgetFilter, [key]: next };
    saveDayWidgetFilter(updated);
    setWidgetFilter(updated);
  };

  useEffect(() => {
    const sync = () => setWidgetFilter(loadDayWidgetFilter());
    const syncReward = () => setRewardConfig(loadRewardConfig());
    window.addEventListener(DAY_PREFERENCES_EVENT, sync);
    window.addEventListener(REWARD_EVENT, syncReward);
    return () => {
      window.removeEventListener(DAY_PREFERENCES_EVENT, sync);
      window.removeEventListener(REWARD_EVENT, syncReward);
    };
  }, []);

  useEffect(() => {
    const refresh = () => {
      setLayers(loadLayersLocal());
      setSubscriptions(loadSubscriptions());
    };
    const refreshFilter = () => setSpaceFilter(loadCalendarSpaceFilter());
    window.addEventListener("aregoland-calendar-layers-changed", refresh);
    window.addEventListener("aregoland:calendar-subscriptions-changed", refresh);
    window.addEventListener("aregoland-child-settings-changed", refreshFilter);
    // 1774: der Filter hängt auch an den Mitglieder-Listen der Häuser.
    const unsubscribeSpaces = subscribeSpacesChanged(refreshFilter);
    return () => {
      unsubscribeSpaces();
      window.removeEventListener("aregoland-calendar-layers-changed", refresh);
      window.removeEventListener("aregoland:calendar-subscriptions-changed", refresh);
      window.removeEventListener("aregoland-child-settings-changed", refreshFilter);
    };
  }, []);

  const [showIcsImport, setShowIcsImport] = useState(false);
  const [showIcsExport, setShowIcsExport] = useState(false);

  // Was beim Öffnen des Imports schon im Kalender steht — `null` = der
  // gespeicherte Stand ist unlesbar, dann darf der Import nicht schreiben.
  const [importBlocked, setImportBlocked] = useState(false);
  const importBase = useMemo(
    () => (showIcsImport ? loadCalendarEventsStrict() : []),
    [showIcsImport],
  );
  const importExistingIds = useMemo(
    () => new Set((importBase ?? []).map((e) => e.id)),
    [importBase],
  );

  // ICS-Import — einziger Eintrittspunkt; schreibt über den Termin-Speicher
  // (calendar-events-store). 2944b #3: ein unlesbarer Speicher bricht ab, statt
  // ihn mit den importierten Terminen zu ERSETZEN; ein Termin, der schon da
  // ist, wird nur auf Wunsch (im Import abgehakt) und nur im Inhalt ersetzt —
  // Erinnerungen, Farbe, Eingeladene bleiben.
  const importIcsEvents = useCallback((imported: CalendarEvent[]): boolean => {
    if (imported.length === 0) return true;
    const existing = loadCalendarEventsStrict();
    if (existing === null) {
      setImportBlocked(true);
      return false;
    }
    const byId = new Map(existing.map((e) => [e.id, e]));
    const written: Array<{ ev: CalendarEvent; kind: 'add' | 'update' }> = [];
    for (const ev of imported) {
      const prev = byId.get(ev.id);
      const next = stampUpdatedAt(prev ? mergeReimportedEvent(prev, ev) : ev);
      byId.set(next.id, next);
      written.push({ ev: next, kind: prev ? 'update' : 'add' });
    }
    saveCalendarEvents(Array.from(byId.values()));
    window.dispatchEvent(new Event('aregoland-calendar-events-changed'));
    for (const { ev, kind } of written) {
      scheduleSWReminder(ev);
      broadcastEventUpsert(ev, kind);
    }
    setShowIcsImport(false);
    return true;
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

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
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
                    disabled={rewardLocked}
                  />
                </div>
              </SettingsCard>
              {rewardConfig.enabled && (
                <>
                  <RadioCardGroup<RewardPreset>
                    ariaLabel={t('calendarSettings.rewardPresetLabel')}
                    value={rewardConfig.preset}
                    onChange={setRewardPreset}
                    disabled={rewardLocked}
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
                          disabled={rewardLocked}
                          options={rewardPill([4, 5, 6, 7], rewardConfig.scheme.weeklyGoalDays, (n) => t('calendarSettings.rewardGoalDays', { count: n }))}
                        />
                      </div>
                      <div>
                        <p className="text-xs font-medium text-fg mb-1.5">{t('calendarSettings.rewardBonusLabel')}</p>
                        <ChoicePills<string>
                          ariaLabel={t('calendarSettings.rewardBonusLabel')}
                          value={String(rewardConfig.scheme.weeklyBonus)}
                          onChange={(v) => setRewardCustom({ weeklyBonus: Number(v) })}
                          disabled={rewardLocked}
                          options={rewardPill([5, 10, 20, 40], rewardConfig.scheme.weeklyBonus, (n) => String(n))}
                        />
                      </div>
                    </SettingsCard>
                  )}
                  <NoticeBox tone="info">
                    {/* 2944aj: the note names the goal and bonus actually set — on a child
                        account the guardian picks them, so a fixed „6 von 7" was wrong. */}
                    <span className="text-xs leading-relaxed">
                      {rewardConfig.scheme.weeklyBonus > 0
                        ? t('calendarSettings.rewardNoteGoal', { count: rewardConfig.scheme.weeklyBonus, goal: rewardConfig.scheme.weeklyGoalDays })
                        : t('calendarSettings.rewardNoteNoBonus')}
                    </span>
                  </NoticeBox>
                </>
              )}
              {/* Aras 2944q: auf einem Kind-Konto zeigt der Kasten, dass der
                  Verwalter die Belohnung einstellt (und wer). */}
              <GuardianLockNotice kategorie="rewards" />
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

          {/* Gespeicherte Labels (3693): früher Schildchen mit Löschen-Kreuz
              mitten im Termin — gelöscht wird jetzt hier, gebaut wie die
              Dauer-Vorschläge darüber. Angelegt wird ein Label im Termin. */}
          <AccordionSection
            icon={<SectionTile icon={Tag} tone="violet" />}
            title={t('calendar.savedLabels')}
            summary={eventLabels.length > 0 ? String(eventLabels.length) : undefined}
            isOpen={openSection === 'eventLabels'}
            onToggle={() => toggleSection('eventLabels')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted leading-relaxed">{t('settings.eventLabelsDesc')}</p>
              {eventLabels.length === 0 ? (
                <p className="text-xs text-fg-muted italic">{t('settings.eventLabelsEmpty')}</p>
              ) : (
                <SettingsCard padding="none" className="divide-y divide-line">
                  {eventLabels.map((l) => (
                    <div key={l.id} className="flex items-center gap-3 p-3">
                      <span
                        aria-hidden="true"
                        className={`w-3 h-3 rounded-full shrink-0 ${PALETTE_SOLID_CLASS[toPaletteTone(l.color)]}`}
                      />
                      <span className="flex-1 min-w-0 text-sm text-fg truncate">{l.name}</span>
                      <button
                        type="button"
                        onClick={() => setEventLabels(removeLabel(l.id))}
                        className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-danger rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        aria-label={t('settings.eventLabelRemove', { name: l.name })}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </SettingsCard>
              )}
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
              {/* 989: Hat der Verwalter eine Auswahl gesetzt (`visibleSpaceIds`),
                  steht in dieser Liste nur, was er freigegeben hat — gefiltert
                  wird hier beim Anzeigen, der Speicher bleibt unberührt.
                  1774: Der Hinweis nennt die Häuser, die wirklich fehlen, und
                  wer sie wieder einblenden kann. Fehlt die Liste NUR wegen des
                  Filters, steht er allein — „Keine Haus-Termine" wäre dann das
                  Gegenteil der Wahrheit (P16). */}
              <GuardianHiddenSpacesNotice />
              {layers.length === 0 && subscriptions.length === 0 && calendarBitten.length === 0 ? (
                hiddenSpaceCount === 0 && <p className="text-xs text-fg-muted italic">{t('calendarSettings.spaceLayersEmpty')}</p>
              ) : (
                <div className="space-y-3">
                  {layers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('calendar.spaceLayers')}</div>
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {layers.map((layer) => {
                          const effectiveTone = toPaletteTone(layer.colorOverride ?? layer.color);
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
                                    className={`w-5 h-5 rounded-full ${PALETTE_SOLID_CLASS[effectiveTone]} ${layer.colorOverride !== undefined ? "ring-2 ring-accent ring-offset-2 ring-offset-background" : ""}`}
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
                                <div className="px-3 py-2 bg-surface-2 rounded-xl flex items-center gap-2 flex-wrap">
                                  <ColorPicker
                                    value={effectiveTone}
                                    onChange={(tone) => setLayerColorOverride(layer.spaceId, tone)}
                                    ariaLabel={t('calendar.layerColorPick')}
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
                  {/* 2758 (0.1.74): Die Gruppen-Überschrift trägt die Sorte, das
                      Schildchen entfällt (0.1.59). Kein Farbpunkt und kein
                      Schalter — es gibt noch nichts einzufärben und nichts
                      auszublenden; an ihrer Stelle der Rückweg (**P5**). */}
                  {calendarBitten.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('spaces.joinWaitingGuardian')}</div>
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {calendarBitten.map(({ bitte, sign }) => (
                          <div key={bitte.spaceId} className="p-3 space-y-2">
                            <div className="flex items-center gap-3">
                              <div className="flex-1 min-w-0">
                                <div id={`calendar-bitte-${bitte.spaceId}`} className="text-sm font-medium text-fg truncate">{bitte.spaceName}</div>
                                <GuardianBitteStateLine sign={sign} className="mt-0.5" />
                              </div>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="shrink-0"
                                aria-describedby={`calendar-bitte-${bitte.spaceId}`}
                                onClick={() => setBitteWithdrawFailed(withdrawGuardianBitteAt(bitte) ? null : bitte.spaceId)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                {t('childLock.bitteWithdraw')}
                              </Button>
                            </div>
                            {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
                            <LiveRegion tone="assertive">
                              {bitteWithdrawFailed === bitte.spaceId && (
                                <p className="text-xs text-danger">{t('childLock.bitteWithdrawFailed')}</p>
                              )}
                            </LiveRegion>
                          </div>
                        ))}
                      </SettingsCard>
                    </div>
                  )}
                  {/* 2758: Steht eine Bitte darüber, gehört der Leer-Satz an die
                      Abo-Gruppe — „Keine Haus-Termine" sagte sonst das Gegenteil
                      der Wahrheit (**P16**). */}
                  {subscriptions.length === 0 && calendarBitten.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('calendar.subscribedLayers')}</div>
                      <p className="text-xs text-fg-muted italic">{t('calendar.subscribedEmpty')}</p>
                    </div>
                  )}
                  {subscriptions.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-fg-muted uppercase tracking-wider">{t('calendar.subscribedLayers')}</div>
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {subscriptions.map((sub) => (
                          <div key={sub.spaceId} className="flex items-center gap-3 p-3">
                            <span className={`shrink-0 w-3 h-3 rounded-full ${PALETTE_SOLID_CLASS[toPaletteTone(sub.spaceColor)]}`} aria-hidden="true" />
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

          {/* Alltag-Ansicht (3300e): jede Karte Aus · Zu · Offen, Reihenfolge per Ziehen. */}
          <AccordionSection
            id="calendar-settings-dayLayout"
            icon={<SectionTile icon={LayoutList} tone="cyan" />}
            title={t('daySettings.layoutTitle')}
            summary={dayLayoutSummary}
            isOpen={openSection === 'dayLayout'}
            onToggle={() => toggleSection('dayLayout')}
          >
            <DayLayoutSection />
          </AccordionSection>

          {/* Tage-Ansicht (3300d/e): Tage, Wochentage, Stunden, Zeitblöcke. */}
          <AccordionSection
            id="calendar-settings-daysView"
            icon={<SectionTile icon={CalendarDays} tone="violet" />}
            title={t('daySettings.daysTitle')}
            summary={daysViewSummary}
            isOpen={openSection === 'daysView'}
            onToggle={() => toggleSection('daysView')}
          >
            <DaysViewSection />
          </AccordionSection>

          {/* Geburtstage (3300f): zeigen, Erinnerungen, selbst eingetragen. */}
          <AccordionSection
            id="calendar-settings-birthdays"
            icon={<SectionTile icon={Cake} tone="pink" />}
            title={t('daySettings.birthdaysTitle')}
            summary={birthdaysSummary}
            isOpen={openSection === 'birthdays'}
            onToggle={() => toggleSection('birthdays')}
          >
            <BirthdaysSection />
          </AccordionSection>

          {/* Woche planen (3300e): der Impuls „Neue Woche – kurz planen?" an/aus. */}
          <AccordionSection
            icon={<SectionTile icon={CalendarRange} tone="blue" />}
            title={t('daySettings.weekPlanSection')}
            summary={weekPlanSummary}
            isOpen={openSection === 'weekPlan'}
            onToggle={() => toggleSection('weekPlan')}
          >
            <WeekPlanSection />
          </AccordionSection>

          {/* Kochen (0.1.106): Alltag uses the tile only as an option. */}
          <AccordionSection
            id="calendar-settings-cooking"
            icon={<SectionTile icon={Utensils} tone="amber" />}
            title={t('daySettings.cookingTitle')}
            summary={cookingSummary}
            isOpen={openSection === 'cooking'}
            onToggle={() => toggleSection('cooking')}
          >
            <CookingSection />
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
            onClose={() => { setShowIcsImport(false); setImportBlocked(false); }}
            existingIds={importExistingIds}
            blockedReason={importBase === null || importBlocked ? t('calendar.icsImportStoreUnreadable') : undefined}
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
// 0.1.61 (3240u): der Kopf darf sagen, was eingestellt ist (`summary`).
function AccordionSection({
  id, icon, title, summary, isOpen, onToggle, children,
}: {
  id?: string;
  icon: React.ReactNode;
  title: string;
  summary?: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-4">
      <CollapsibleSection
        variant="card"
        title={title}
        subtitle={summary}
        leading={icon}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        {children}
      </CollapsibleSection>
    </div>
  );
}
