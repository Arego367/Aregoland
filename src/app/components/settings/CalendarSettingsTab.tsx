/**
 * CalendarSettingsTab — Alltag's settings, one page per Alltag page (5812, card 2.4.30).
 *
 * 5812 (Fassung 4): Einstellungen › Module › Alltag is a LIST of pages —
 * Tagesansicht, Wochenansicht, Monatsansicht, Neuer Termin, Homescreen-Widget.
 * Each row opens the very page the matching gear opens (`page`), never a copy:
 *   day      Aufgaben, Termine (Haus-Termine im Alltag + .ics), Tagesansicht, Kochen
 *   week     Wochenansicht
 *   month    Geburtstage
 *   newEvent Termine (only eigene Dauer-Vorschläge + gespeicherte Labels)
 *   widget   Homescreen-Widget (stands nowhere else)
 * A page gets a row and a gear only once it has settings of its own (0.1.61).
 *
 * Before 5812 everything below stood on one long page:
 * 4947f (Fassung 2, card 0.1.5 Structure A): no accordion, seven groups —
 * each a group head and ONE card whose rows are split by divide-y, no
 * explanation sentences:
 *   Aufgaben (Aufgaben auf einmal, Belohnung), Termine (eigene Dauer-
 *   Vorschläge, gespeicherte Labels, Haus-Termine im Alltag, .ics importieren
 *   und exportieren), Tagesansicht, Wochenansicht (mit den Zeitblöcken und
 *   „Wochenplanung vorschlagen"), Geburtstage, Kochen, Homescreen-Widget.
 * The rows of Tagesansicht, Wochenansicht, Geburtstage, Kochen and „Aufgaben
 * auf einmal" come from `DaySettingsSections.tsx`.
 *
 * 1174: Layer-Picker-Panel aus dem Alltag-Header (Stack-Icon zwischen Plus und
 * Heute) ist mit dieser Aufgabe nach „Haus-Termine im Alltag" umgezogen.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { AnimatePresence } from "@/app/components/ui/motion";
import { Upload, Download, Trash2, Timer, Check, Calendar1, CalendarRange, CalendarDays, CalendarPlus, AppWindow } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import ChoicePills from "../ChoicePills";
import SettingRow from "../SettingRow";
import SettingsCard from "../SettingsCard";
import ListRow from "../ListRow";
import { moduleColor } from "@/app/lib/module-colors";
import { Group, Row, SwitchRow } from "./SettingsGroup";
import NoticeBox from "../NoticeBox";
import GuardianHiddenSpacesNotice from "../GuardianHiddenSpacesNotice";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import NumberField from "../NumberField";
import EventColorField from "../EventColorField";
import { eventColorSurface, toEventColor } from "@/app/lib/event-colors";
import { PALETTE_SOLID_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import { loadLabels, removeLabel } from "@/app/lib/calendar-labels";
import type { CalendarLabel } from "@/app/types";
import {
  isBuiltinDuration, isDurationTaken, addDurationPreset, formatDurationMinutes,
  isValidDurationMinutes, loadDurationPresets,
  removeDurationPreset,
} from "@/app/lib/duration-presets";
import {
  loadRewardConfig,
  saveRewardConfig,
  REWARD_EVENT,
  type RewardConfig,
} from "@/app/lib/task-rewards";
import {
  DAY_PREFERENCES_EVENT,
  loadDayWidgetFilter,
  saveDayWidgetFilter,
  type DayWidgetFilter,
} from "@/app/lib/day-preferences";
import {
  BirthdaysRows,
  CookingRows,
  DayLayoutRows,
  OwnTasksRow,
  WeekViewRows,
} from "./DaySettingsSections";
import IcsImportModal from "@/app/components/IcsImportModal";
import IcsExportModal from "@/app/components/IcsExportModal";
import {
  acknowledgeCalendarSubsEnded,
  calendarSubsEndedNoticePending,
  endInAppCalendarSubscriptions,
  SUBS_ENDED_EVENT,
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
import { readLocal } from "@/app/lib/local-store";
import { loadCalendarEventsStrict, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { mergeReimportedEvent } from "@/app/lib/ics-import";

const LAYERS_KEY = "aregoland_calendar_layers";

function loadLayersLocal(): CalendarLayer[] {
  try { return JSON.parse(readLocal(LAYERS_KEY) ?? "[]"); } catch { return []; }
}


/**
 * The settings pages of Alltag (5812): one per Alltag page that has settings
 * of its own. A gear and the row under Einstellungen › Alltag open the same one.
 */
export type AlltagSettingsPage = "day" | "week" | "month" | "newEvent" | "widget";

/** The rows of Einstellungen › Alltag, in this order (sheet Fassung 4, 5812). */
const ALLTAG_SETTINGS_PAGES: AlltagSettingsPage[] = ["day", "week", "month", "newEvent", "widget"];

const PAGE_TITLE_KEY: Record<AlltagSettingsPage, string> = {
  day: "calendarSettings.pageDay",
  week: "calendarSettings.pageWeek",
  month: "calendarSettings.pageMonth",
  newEvent: "calendarSettings.pageNewEvent",
  widget: "calendarSettings.pageWidget",
};

const PAGE_ICON: Record<AlltagSettingsPage, typeof Calendar1> = {
  day: Calendar1,
  week: CalendarRange,
  month: CalendarDays,
  newEvent: CalendarPlus,
  widget: AppWindow,
};

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** Passed along by the settings sub-pages; this page has no search of its own. */
  onOpenSearch?: () => void;
  /**
   * Opened from a gear: exactly this page, its back closes it. Without it the
   * list of pages stands (Einstellungen › Alltag), each row opening its page.
   */
  page?: AlltagSettingsPage | null;
  /** Cooking's signpost (0.1.62): the day page stands scrolled to its group „Kochen". */
  scrollTo?: "cooking";
}

export default function CalendarSettingsTab({ page = null, scrollTo, onBack, ...header }: Props) {
  const { t } = useTranslation();
  const [listPage, setListPage] = useState<AlltagSettingsPage | null>(null);
  if (page) return <AlltagSettingsPageView page={page} scrollTo={scrollTo} onBack={onBack} {...header} />;
  if (listPage) return <AlltagSettingsPageView page={listPage} onBack={() => setListPage(null)} {...header} />;
  // The list (5812): the row building block of the Einstellungen list, one card, no group head.
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('dashboard.calendar')}
        onBack={onBack}
        onOpenProfile={header.onOpenProfile}
        onOpenQRCode={header.onOpenQRCode}
        onOpenSettings={header.onOpenSettings}
        onOpenHelp={header.onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto">
          <SettingsCard padding="none">
            {ALLTAG_SETTINGS_PAGES.map((p) => {
              const Icon = PAGE_ICON[p];
              return (
                <ListRow
                  key={p}
                  onClick={() => setListPage(p)}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Icon size={20} aria-hidden="true" /></div>}
                  label={t(PAGE_TITLE_KEY[p])}
                />
              );
            })}
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}

/** One settings page of Alltag: only its own groups, titled after its page (5812). */
function AlltagSettingsPageView({ page, scrollTo, onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: Omit<Props, "page"> & { page: AlltagSettingsPage }) {
  const { t } = useTranslation();
  // Cooking's signpost: its group into view.
  useEffect(() => {
    if (!scrollTo) return;
    document.getElementById(`calendar-settings-${scrollTo}`)?.scrollIntoView({ block: "start" });
  }, [scrollTo]);

  const [storedLayers, setLayers] = useState<CalendarLayer[]>(loadLayersLocal);
  // Was der Verwalter ausblendet, fehlt nur in der Liste — der Speicher behält
  // die Einträge samt Wahl des Kindes (calendar-proposals `filterBySpaceFilter`).
  const [spaceFilter, setSpaceFilter] = useState<string[] | null>(loadCalendarSpaceFilter);
  const layers = useMemo(() => filterBySpaceFilter(storedLayers, spaceFilter), [storedLayers, spaceFilter]);
  // Wie viele Häuser der Filter gerade wirklich wegnimmt — hängt an denselben
  // Ereignissen wie `spaceFilter`, darum an ihm neu gerechnet.
  const hiddenSpaceCount = useMemo(() => loadHiddenGuardianSpaces().length, [spaceFilter]);
  // 3791: in-app subscriptions of house calendars ended — the notice stands
  // until „Verstanden" (sheet Kalender-Abo-Knoten-3791, notice B).
  const [subsEnded, setSubsEnded] = useState<boolean>(() => {
    endInAppCalendarSubscriptions();
    return calendarSubsEndedNoticePending();
  });
  useEffect(() => {
    const refresh = () => setSubsEnded(calendarSubsEndedNoticePending());
    window.addEventListener(SUBS_ENDED_EVENT, refresh);
    return () => window.removeEventListener(SUBS_ENDED_EVENT, refresh);
  }, []);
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
  const newDurationTaken = isDurationTaken(newDuration);

  // Gespeicherte Labels (3693, 0.1.32 „Auswählen und Verwalten getrennt"): the
  // appointment's label field offers them as suggestions, removed is here.
  const [eventLabels, setEventLabels] = useState<CalendarLabel[]>(() => loadLabels());

  const applyReward = (next: RewardConfig) => {
    if (rewardLocked) return;
    saveRewardConfig(next);
    setRewardConfig(next);
  };
  const setRewardEnabled = (on: boolean) => applyReward({ ...rewardConfig, enabled: on });
  // Aras Q858 (4947): the named kinds Sanft · Ansporn · Nur Punkte · Eigene
  // are gone from this page — goal and bonus stand open. A stored named kind
  // keeps its values and simply shows as them („Nur Punkte" = bonus 0); a
  // change stores the values as „custom".
  const setRewardScheme = (patch: Partial<RewardConfig["scheme"]>) =>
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
    const refresh = () => setLayers(loadLayersLocal());
    const refreshFilter = () => setSpaceFilter(loadCalendarSpaceFilter());
    window.addEventListener("aregoland-calendar-layers-changed", refresh);
    window.addEventListener("aregoland-child-settings-changed", refreshFilter);
    // 1774: der Filter hängt auch an den Mitglieder-Listen der Häuser.
    const unsubscribeSpaces = subscribeSpacesChanged(refreshFilter);
    return () => {
      unsubscribeSpaces();
      window.removeEventListener("aregoland-calendar-layers-changed", refresh);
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
        title={t(PAGE_TITLE_KEY[page])}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-6 max-w-lg mx-auto">

          {/* AUFGABEN (4698, 5.60): how many tasks the card „Aufgaben" shows
              at once, and the reward — points for done tasks + the week streak. */}
          {page === "day" && (
          <Group id="calendar-settings-ownTasks" title={t('calendarSettings.groupTasks')}>
            <OwnTasksRow />
            <SwitchRow
              label={t('calendarSettings.rewardEnable')}
              checked={rewardConfig.enabled}
              onChange={setRewardEnabled}
              disabled={rewardLocked}
            >
              {/* Aras 2944q: auf einem Kind-Konto zeigt der Kasten, dass der
                  Verwalter die Belohnung einstellt (und wer). */}
              <GuardianLockNotice kategorie="rewards" />
            </SwitchRow>
            {rewardConfig.enabled && (
              <>
                <Row label={t('calendarSettings.rewardGoalLabel')}>
                  <ChoicePills<string>
                    ariaLabel={t('calendarSettings.rewardGoalLabel')}
                    value={String(rewardConfig.scheme.weeklyGoalDays)}
                    onChange={(v) => setRewardScheme({ weeklyGoalDays: Number(v) })}
                    disabled={rewardLocked}
                    options={rewardPill([4, 5, 6, 7], rewardConfig.scheme.weeklyGoalDays, (n) => t('calendarSettings.rewardGoalDays', { count: n }))}
                  />
                </Row>
                <Row label={t('calendarSettings.rewardBonusLabel')}>
                  <ChoicePills<string>
                    ariaLabel={t('calendarSettings.rewardBonusLabel')}
                    value={String(rewardConfig.scheme.weeklyBonus)}
                    onChange={(v) => setRewardScheme({ weeklyBonus: Number(v) })}
                    disabled={rewardLocked}
                    options={rewardPill([0, 5, 10, 20, 40], rewardConfig.scheme.weeklyBonus, (n) => String(n))}
                  />
                </Row>
              </>
            )}
          </Group>
          )}

          {/* TERMINE — split (5812): durations and labels belong to „Neuer
              Termin", house appointments and .ics to the day. */}
          {(page === "day" || page === "newEvent") && (
          <Group title={t('calendarSettings.groupEvents')}>
            {page === "newEvent" && (<>
            {/* Eigene Dauer-Vorschläge (0.1.32): the field in the appointment
                only PICKS; creating (field + tick) and deleting are here. */}
            <Row label={t('settings.durationPresets')}>
              <div className="divide-y divide-line">
                {durationPresets.map((mins) => {
                  const builtin = isBuiltinDuration(mins);
                  return (
                    <div key={mins} className="flex items-center gap-3 min-h-[44px]">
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
              </div>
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
                  <Check size={20} aria-hidden="true" />
                </Button>
              </div>
            </Row>

            {/* Gespeicherte Labels (3693): created in the appointment, removed here. */}
            <Row label={t('calendar.savedLabels')}>
              {eventLabels.length === 0 ? (
                <p className="text-xs text-fg-muted italic">{t('settings.eventLabelsEmpty')}</p>
              ) : (
                <div className="divide-y divide-line">
                  {eventLabels.map((l) => (
                    <div key={l.id} className="flex items-center gap-3 min-h-[44px]">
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
                </div>
              )}
            </Row>
            </>)}

            {page === "day" && (<>
            {/* Haus-Termine im Alltag (1174) — der Layer-Picker aus dem Alltag-Header. */}
            <Row label={t('calendarSettings.spaceLayersTitle')}>
              {subsEnded && (
                <NoticeBox tone="info">
                  <p>{t('calendarSettings.subsEndedNotice')}</p>
                  <Button variant="secondary" size="sm" className="mt-2" onClick={acknowledgeCalendarSubsEnded}>
                    {t('calendarSettings.subsEndedOk')}
                  </Button>
                </NoticeBox>
              )}
              {/* 989: Hat der Verwalter eine Auswahl gesetzt (`visibleSpaceIds`),
                  steht in dieser Liste nur, was er freigegeben hat — gefiltert
                  wird hier beim Anzeigen, der Speicher bleibt unberührt.
                  1774: Der Hinweis nennt die Häuser, die wirklich fehlen, und
                  wer sie wieder einblenden kann. Fehlt die Liste NUR wegen des
                  Filters, steht er allein — „Keine Haus-Termine" wäre dann das
                  Gegenteil der Wahrheit (P16). */}
              <GuardianHiddenSpacesNotice />
              {layers.length === 0 ? (
                hiddenSpaceCount === 0 && <p className="text-xs text-fg-muted italic">{t('calendarSettings.spaceLayersEmpty')}</p>
              ) : (
                <div className="divide-y divide-line">
                  {layers.map((layer) => {
                    const effectiveColor = toEventColor(layer.colorOverride ?? layer.color);
                    const dot = eventColorSurface(effectiveColor);
                    const pickerOpen = layerColorPickerId === layer.spaceId;
                    return (
                      <div key={layer.spaceId} className="py-1 space-y-2">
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
                              className={`w-5 h-5 rounded-full ${dot.className} ${layer.colorOverride !== undefined ? "ring-2 ring-accent ring-offset-2 ring-offset-background" : ""}`}
                              style={dot.style}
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
                            <EventColorField
                              value={effectiveColor}
                              onChange={(color) => setLayerColorOverride(layer.spaceId, color)}
                              previewTitle={layer.spaceName}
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
                </div>
              )}
            </Row>

            {/* .ics (1118c): the two buttons open today's windows. */}
            <div className="p-3 space-y-2">
              <Button onClick={() => setShowIcsImport(true)} block>
                <Upload size={16} aria-hidden="true" />
                {t('calendar.icsImportMenu')}
              </Button>
              <Button onClick={() => setShowIcsExport(true)} block>
                <Download size={16} aria-hidden="true" />
                {t('calendar.icsExportMenu')}
              </Button>
            </div>
            </>)}
          </Group>
          )}

          {/* Tagesansicht (3300e): jede Karte Aus · Zu · Offen, Reihenfolge per Ziehen. */}
          {page === "day" && (
          <Group id="calendar-settings-dayView" title={t('daySettings.layoutTitle')}>
            <DayLayoutRows />
          </Group>
          )}

          {/* Wochenansicht (3300d/e): Tage, Wochentage, Stunden, Zeitblöcke, Woche planen. */}
          {page === "week" && (
          <Group id="calendar-settings-weekView" title={t('daySettings.weekTitle')}>
            <WeekViewRows header={{ onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }} />
          </Group>
          )}

          {/* Geburtstage (3300f): zeigen, Erinnerungen, selbst eingetragen. */}
          {page === "month" && (
          <Group id="calendar-settings-birthdays" title={t('daySettings.birthdaysTitle')}>
            <BirthdaysRows />
          </Group>
          )}

          {/* Kochen (0.1.106): Alltag uses the tile only as an option. */}
          {page === "day" && (
          <Group id="calendar-settings-cooking" title={t('daySettings.cookingTitle')}>
            <CookingRows />
          </Group>
          )}

          {/* Homescreen-Widget — was das „Heute"-Widget zeigt (Forgejo #58). */}
          {page === "widget" && (
          <Group title={t('calendarSettings.widgetTitle')}>
            <SwitchRow label={t('calendarSettings.widgetEvents')} checked={widgetFilter.events} onChange={(next) => setWidgetKind('events', next)} />
            <SwitchRow label={t('calendarSettings.widgetTasks')} checked={widgetFilter.tasks} onChange={(next) => setWidgetKind('tasks', next)} />
            <SwitchRow label={t('calendarSettings.widgetLists')} checked={widgetFilter.lists} onChange={(next) => setWidgetKind('lists', next)} />
          </Group>
          )}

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
