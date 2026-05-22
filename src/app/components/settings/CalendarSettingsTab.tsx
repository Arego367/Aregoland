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
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ChevronDown, ListOrdered, Upload, Download, ChevronsUpDown, Layers, Trash2 } from "lucide-react";
import SettingsHeaderActions from "./SettingsHeaderActions";
import {
  DAY_COLLAPSE_DEFAULT_KEY,
  DAY_COLLAPSE_DEFAULT_EVENT,
  loadDayCollapseDefault,
  saveDayCollapseDefault,
  type DayCollapseDefault,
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
  { id: "blue", bg: "bg-blue-600", ring: "ring-blue-500" },
  { id: "purple", bg: "bg-purple-600", ring: "ring-purple-500" },
  { id: "pink", bg: "bg-pink-600", ring: "ring-pink-500" },
  { id: "green", bg: "bg-green-600", ring: "ring-green-500" },
  { id: "orange", bg: "bg-orange-600", ring: "ring-orange-500" },
  { id: "teal", bg: "bg-teal-600", ring: "ring-teal-500" },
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

type SectionKey = "priorities" | "spaceLayers" | "ics" | "icsExport" | "dayDefault" | null;

interface Props {
  onBack: () => void;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function CalendarSettingsTab({ onBack, onOpenProfile, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  const [layers, setLayers] = useState<CalendarLayer[]>(loadLayersLocal);
  const [subscriptions, setSubscriptions] = useState<CalendarSubscription[]>(() => loadSubscriptions());
  const [layerColorPickerId, setLayerColorPickerId] = useState<string | null>(null);
  const [dayCollapseDefault, setDayCollapseDefault] = useState<DayCollapseDefault>(() => loadDayCollapseDefault());

  const handleRemoveSubscription = useCallback((spaceId: string) => {
    unsubscribeFromSpaceCalendar(spaceId).catch(() => {});
  }, []);

  const setDayCollapse = (value: DayCollapseDefault) => {
    saveDayCollapseDefault(value);
    setDayCollapseDefault(value);
  };

  useEffect(() => {
    const sync = () => setDayCollapseDefault(loadDayCollapseDefault());
    window.addEventListener(DAY_COLLAPSE_DEFAULT_EVENT, sync);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === DAY_COLLAPSE_DEFAULT_KEY) sync();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DAY_COLLAPSE_DEFAULT_EVENT, sync);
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

  // ICS-Import — same effect as in CalendarScreen.importIcsEvents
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
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all">
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 truncate">{t('dashboard.calendar')}</h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-3 max-w-lg mx-auto">

          {/* 1. Kalender-Prioritäten */}
          <AccordionSection
            icon={<div className="bg-purple-500/20 p-2 rounded-lg text-purple-400"><ListOrdered size={18} /></div>}
            title={t('calendar.priorities.title')}
            subtitle={t('calendarSettings.prioritiesHint')}
            isOpen={openSection === 'priorities'}
            onToggle={() => toggleSection('priorities')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-gray-400 leading-relaxed">{t('calendar.priorities.hint')}</p>
              <CalendarPrioritiesList layers={layers} subscriptions={subscriptions} />
            </div>
          </AccordionSection>

          {/* 2. Räume-Termine im Alltag (1174) — Layer-Picker aus dem Alltag-Header umgezogen */}
          <AccordionSection
            icon={<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Layers size={18} /></div>}
            title={t('calendarSettings.spaceLayersTitle')}
            subtitle={t('calendarSettings.spaceLayersHint')}
            isOpen={openSection === 'spaceLayers'}
            onToggle={() => toggleSection('spaceLayers')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-gray-400 leading-relaxed">{t('calendarSettings.spaceLayersDesc')}</p>
              {layers.length === 0 && subscriptions.length === 0 ? (
                <p className="text-xs text-gray-500 italic">{t('calendarSettings.spaceLayersEmpty')}</p>
              ) : (
                <div className="space-y-1.5">
                  {layers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t('calendar.spaceLayers')}</div>
                      {layers.map((layer) => {
                        const effective = layer.colorOverride ?? layer.color;
                        const isHex = effective.startsWith("#");
                        const mapped = mapLayerColor(effective);
                        const pickerOpen = layerColorPickerId === layer.spaceId;
                        return (
                          <div key={layer.spaceId} className="space-y-1">
                            <div className={`w-full flex items-center gap-3 p-2 rounded-xl transition-all ${
                              layer.visible ? "bg-gray-800/70" : "bg-gray-800/30 opacity-50"
                            }`}>
                              <button
                                type="button"
                                onClick={() => setLayerColorPickerId(pickerOpen ? null : layer.spaceId)}
                                title={t('calendar.layerColorPick')}
                                className={`w-4 h-4 rounded-full hover:scale-125 transition-transform ${layer.visible ? "" : "opacity-30"} ${isHex ? "" : `bg-${mapped}-500`} ${layer.colorOverride !== undefined ? "ring-2 ring-white/40 ring-offset-1 ring-offset-gray-900" : ""}`}
                                style={isHex ? { backgroundColor: mapped } : undefined}
                              />
                              <button
                                type="button"
                                onClick={() => toggleLayerVisibility(layer.spaceId)}
                                className="flex-1 flex items-center gap-3 text-left"
                              >
                                <span className="text-sm font-medium flex-1 truncate">{layer.spaceName}</span>
                                <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${
                                  layer.visible ? "bg-blue-600 border-blue-600" : "border-gray-600"
                                }`}>
                                  {layer.visible && <span className="text-white text-xs font-bold">✓</span>}
                                </div>
                              </button>
                            </div>
                            {pickerOpen && (
                              <div className="px-3 py-2 bg-gray-800/50 rounded-xl flex items-center gap-2 flex-wrap">
                                {LAYER_COLORS.map((c) => (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => setLayerColorOverride(layer.spaceId, c.id)}
                                    className={`w-7 h-7 rounded-full ${c.bg} transition-all ${
                                      effective === c.id ? `ring-2 ${c.ring} ring-offset-2 ring-offset-gray-900` : "opacity-60 hover:opacity-100"
                                    }`}
                                  />
                                ))}
                                <input
                                  type="color"
                                  value={isHex ? effective : "#3b82f6"}
                                  onChange={(e) => setLayerColorOverride(layer.spaceId, e.target.value)}
                                  className="w-7 h-7 rounded-full cursor-pointer border-0 p-0 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
                                  title="Colorpicker"
                                />
                                {layer.colorOverride !== undefined && (
                                  <button
                                    type="button"
                                    onClick={() => setLayerColorOverride(layer.spaceId, undefined)}
                                    className="ml-auto text-xs text-gray-300 hover:text-white px-2 py-1 rounded-md bg-gray-700/60 hover:bg-gray-700 transition-colors"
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
                  {subscriptions.length > 0 && (
                    <div className="space-y-1.5 pt-2">
                      <div className="text-xs font-bold text-gray-500 uppercase tracking-wider">{t('calendar.subscribedLayers')}</div>
                      {subscriptions.map((sub) => (
                        <div
                          key={sub.spaceId}
                          className={`w-full flex items-center gap-3 p-2 rounded-xl transition-all ${
                            sub.visible ? "bg-gray-800/70" : "bg-gray-800/30 opacity-50"
                          }`}
                        >
                          <button onClick={() => toggleSubscriptionVisibility(sub.spaceId)} className="flex items-center gap-3 flex-1 min-w-0">
                            <div className={`w-3 h-3 rounded-full bg-${mapLayerColor(sub.spaceColor)}-500 ${sub.visible ? "" : "opacity-30"}`} />
                            <span className="text-sm font-medium flex-1 text-left truncate">{sub.spaceName}</span>
                            <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${
                              sub.visible ? "bg-blue-600 border-blue-600" : "border-gray-600"
                            }`}>
                              {sub.visible && <span className="text-white text-xs font-bold">✓</span>}
                            </div>
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); handleRemoveSubscription(sub.spaceId); }}
                            className="text-gray-500 hover:text-red-400 transition-colors p-1"
                            aria-label={t('calendar.unsubscribe')}
                            title={t('calendar.unsubscribe')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </AccordionSection>

          {/* 3. Sachen standardmäßig zu/auf (1155c) */}
          <AccordionSection
            icon={<div className="bg-cyan-500/20 p-2 rounded-lg text-cyan-300"><ChevronsUpDown size={18} /></div>}
            title={t('calendarSettings.dayCollapseDefaultTitle')}
            subtitle={t('calendarSettings.dayCollapseDefaultHint')}
            isOpen={openSection === 'dayDefault'}
            onToggle={() => toggleSection('dayDefault')}
          >
            <div className="p-3 space-y-2">
              <p className="text-xs text-gray-400 leading-relaxed">
                {t('calendarSettings.dayCollapseDefaultDesc')}
              </p>
              <div className="space-y-2">
                <DayCollapseOption
                  value="open"
                  label={t('calendarSettings.dayCollapseDefaultOpen')}
                  description={t('calendarSettings.dayCollapseDefaultOpenHint')}
                  current={dayCollapseDefault}
                  onSelect={setDayCollapse}
                />
                <DayCollapseOption
                  value="collapsed"
                  label={t('calendarSettings.dayCollapseDefaultClosed')}
                  description={t('calendarSettings.dayCollapseDefaultClosedHint')}
                  current={dayCollapseDefault}
                  onSelect={setDayCollapse}
                />
              </div>
            </div>
          </AccordionSection>

          {/* 4. Aus Datei importieren (.ics) */}
          <AccordionSection
            icon={<div className="bg-green-500/20 p-2 rounded-lg text-green-400"><Upload size={18} /></div>}
            title={t('calendar.icsImportMenu')}
            subtitle={t('calendarSettings.icsHint')}
            isOpen={openSection === 'ics'}
            onToggle={() => toggleSection('ics')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-gray-400 leading-relaxed">{t('calendarSettings.icsDesc')}</p>
              <button
                onClick={() => setShowIcsImport(true)}
                className="w-full px-4 py-3 rounded-xl bg-green-600 hover:bg-green-500 text-white font-medium text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Upload size={16} />
                {t('calendarSettings.icsPick')}
              </button>
            </div>
          </AccordionSection>

          {/* 5. In Datei exportieren (.ics) — 1118c */}
          <AccordionSection
            icon={<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Download size={18} /></div>}
            title={t('calendar.icsExportMenu')}
            subtitle={t('calendarSettings.icsExportHint')}
            isOpen={openSection === 'icsExport'}
            onToggle={() => toggleSection('icsExport')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-gray-400 leading-relaxed">{t('calendarSettings.icsExportDesc')}</p>
              <button
                onClick={() => setShowIcsExport(true)}
                className="w-full px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Download size={16} />
                {t('calendarSettings.icsExportPick')}
              </button>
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

function DayCollapseOption({
  value,
  label,
  description,
  current,
  onSelect,
}: {
  value: DayCollapseDefault;
  label: string;
  description: string;
  current: DayCollapseDefault;
  onSelect: (v: DayCollapseDefault) => void;
}) {
  const active = current === value;
  return (
    <button
      type="button"
      onClick={() => onSelect(value)}
      className={`w-full text-left p-3 rounded-xl border transition-colors flex items-start gap-3 ${
        active
          ? "bg-cyan-500/10 border-cyan-400/60"
          : "bg-gray-800/50 border-gray-700/60 hover:bg-gray-800"
      }`}
    >
      <span
        className={`mt-0.5 w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
          active ? "border-cyan-400 bg-cyan-400" : "border-gray-500"
        }`}
        aria-hidden="true"
      >
        {active && <span className="w-1.5 h-1.5 rounded-full bg-gray-900" />}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-white">{label}</span>
        <span className="block text-xs text-gray-400 mt-0.5">{description}</span>
      </span>
    </button>
  );
}

// ── Reusable accordion section ───────────────────────────────────────────────

function AccordionSection({
  icon, title, subtitle, isOpen, onToggle, children,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 p-4 hover:bg-gray-800/80 transition-colors text-left"
      >
        {icon}
        <div className="flex-1 min-w-0">
          <div className="font-medium text-white">{title}</div>
          {subtitle && <div className="text-xs text-gray-500 truncate">{subtitle}</div>}
        </div>
        <ChevronDown size={18} className={`text-gray-400 transition-transform shrink-0 ${isOpen ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-gray-700/50"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
