/**
 * CalendarSettingsTab — Sub-Seite „Alltag" in den Einstellungen (1118b).
 *
 * Vier Akkordeon-Sektionen für Verwaltungs-Themen rund um den Alltag-Kalender:
 *   1. Geburtstage      — Liste + Detail pro Eintrag (Erinnerung + Farbe)
 *   2. Zeitblöcke       — Eingang zur bestehenden Zeitblock-Verwaltung
 *   3. Kalender-Prioritäten — Inline Drag-Sort-Liste
 *   4. Aus Datei importieren (.ics) — Eingang zum bestehenden Import-Flow
 *
 * Akkordeon-Pattern aus 1115: nur eine Sektion gleichzeitig offen.
 */

import { useState, useMemo, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft, ChevronDown, Cake, Timer, ListOrdered, Upload, Download, Plus, Trash2, Bell, X, Check, Pencil,
} from "lucide-react";
import { BirthdayFormModal, TimeBlockEditor } from "@/app/components/CalendarScreen";
import { CalendarPrioritiesList } from "@/app/components/CalendarPrioritiesModal";
import IcsImportModal from "@/app/components/IcsImportModal";
import IcsExportModal from "@/app/components/IcsExportModal";
import { loadSubscriptions, type CalendarSubscription } from "@/app/lib/calendar-subscriptions";
import { stampUpdatedAt, broadcastBirthdayUpsert, broadcastBirthdayRemove, broadcastEventUpsert, broadcastBlockUpsert, broadcastBlockRemove } from "@/app/lib/calendar-sync";
import { scheduleReminder as scheduleSWReminder, scheduleBirthdayReminder, cancelBirthdayReminder, scheduleBlockReminder, cancelBlockReminder } from "@/app/lib/reminder-scheduler";
import type { CalendarEvent, CalendarBirthday, CalendarLayer, TimeBlock, BirthdayReminder, BirthdayReminderPreset } from "@/app/types";

const BIRTHDAYS_KEY = "aregoland_calendar_birthdays";
const LAYERS_KEY = "aregoland_calendar_layers";
const TIME_BLOCKS_KEY = "aregoland_calendar_time_blocks";

function loadBirthdaysLocal(): CalendarBirthday[] {
  try { return JSON.parse(localStorage.getItem(BIRTHDAYS_KEY) ?? "[]"); } catch { return []; }
}
function saveBirthdaysLocal(list: CalendarBirthday[]) {
  localStorage.setItem(BIRTHDAYS_KEY, JSON.stringify(list));
}
function loadLayersLocal(): CalendarLayer[] {
  try { return JSON.parse(localStorage.getItem(LAYERS_KEY) ?? "[]"); } catch { return []; }
}
function loadTimeBlocksLocal(): TimeBlock[] {
  try { return JSON.parse(localStorage.getItem(TIME_BLOCKS_KEY) ?? "[]"); } catch { return []; }
}
function saveTimeBlocksLocal(list: TimeBlock[]) {
  localStorage.setItem(TIME_BLOCKS_KEY, JSON.stringify(list));
}

const COLORS = [
  { id: "blue",   ring: "ring-blue-500",   bg: "bg-blue-600" },
  { id: "purple", ring: "ring-purple-500", bg: "bg-purple-600" },
  { id: "pink",   ring: "ring-pink-500",   bg: "bg-pink-600" },
  { id: "green",  ring: "ring-green-500",  bg: "bg-green-600" },
  { id: "orange", ring: "ring-orange-500", bg: "bg-orange-600" },
  { id: "teal",   ring: "ring-teal-500",   bg: "bg-teal-600" },
];

type SectionKey = "birthdays" | "blocks" | "priorities" | "ics" | "icsExport" | null;

interface Props { onBack: () => void }

export default function CalendarSettingsTab({ onBack }: Props) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  // Storage state
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(loadBirthdaysLocal);
  const [layers, setLayers] = useState<CalendarLayer[]>(loadLayersLocal);
  const [subscriptions, setSubscriptions] = useState<CalendarSubscription[]>(() => loadSubscriptions());

  useEffect(() => {
    const refresh = () => {
      setBirthdays(loadBirthdaysLocal());
      setLayers(loadLayersLocal());
      setSubscriptions(loadSubscriptions());
    };
    window.addEventListener("aregoland-calendar-birthdays-changed", refresh);
    window.addEventListener("aregoland-calendar-layers-changed", refresh);
    window.addEventListener("aregoland:calendar-subscriptions-changed", refresh);
    return () => {
      window.removeEventListener("aregoland-calendar-birthdays-changed", refresh);
      window.removeEventListener("aregoland-calendar-layers-changed", refresh);
      window.removeEventListener("aregoland:calendar-subscriptions-changed", refresh);
    };
  }, []);

  // Modal state
  const [showBirthdayForm, setShowBirthdayForm] = useState(false);
  const [editingBirthday, setEditingBirthday] = useState<CalendarBirthday | null>(null);
  const [detailBirthday, setDetailBirthday] = useState<CalendarBirthday | null>(null);
  const [showBlockEditor, setShowBlockEditor] = useState(false);
  const [showIcsImport, setShowIcsImport] = useState(false);
  const [showIcsExport, setShowIcsExport] = useState(false);

  // Save handlers — mirror CalendarScreen logic but call broadcast/sync helpers directly
  const saveBirthdayEntry = useCallback((bd: CalendarBirthday) => {
    const stamped = stampUpdatedAt(bd);
    const next = (() => {
      const idx = birthdays.findIndex((b) => b.id === stamped.id);
      if (idx >= 0) return [...birthdays.slice(0, idx), stamped, ...birthdays.slice(idx + 1)];
      return [...birthdays, stamped];
    })();
    saveBirthdaysLocal(next);
    setBirthdays(next);
    cancelBirthdayReminder(stamped.id).then(() => scheduleBirthdayReminder(stamped)).catch(() => {});
    broadcastBirthdayUpsert(stamped, birthdays.some((b) => b.id === stamped.id) ? 'update' : 'add');
    setShowBirthdayForm(false);
    setEditingBirthday(null);
    setDetailBirthday(null);
  }, [birthdays]);

  const saveBirthdayBatch = useCallback((bds: CalendarBirthday[]) => {
    const existingIds = new Set(birthdays.map(b => b.id));
    const existingContactIds = new Set(birthdays.filter(b => b.contactId).map(b => b.contactId));
    const filtered = bds
      .filter(b => !existingIds.has(b.id))
      .filter(b => !b.contactId || !existingContactIds.has(b.contactId))
      .map(b => stampUpdatedAt(b));
    const next = [...birthdays, ...filtered];
    saveBirthdaysLocal(next);
    setBirthdays(next);
    for (const bd of filtered) {
      scheduleBirthdayReminder(bd).catch(() => {});
      broadcastBirthdayUpsert(bd, 'add');
    }
    setShowBirthdayForm(false);
  }, [birthdays]);

  const deleteBirthday = useCallback((id: string) => {
    const next = birthdays.filter((b) => b.id !== id);
    saveBirthdaysLocal(next);
    setBirthdays(next);
    cancelBirthdayReminder(id).catch(() => {});
    broadcastBirthdayRemove(id);
    setDetailBirthday(null);
  }, [birthdays]);

  // Time-block persist — diff alt/neu, broadcast + reschedule reminders
  const persistTimeBlocks = useCallback((next: TimeBlock[]) => {
    const prev = loadTimeBlocksLocal();
    const prevById = new Map(prev.map((b) => [b.id, b] as const));
    const nextIds = new Set(next.map((b) => b.id));
    const removed = prev.map((b) => b.id).filter((id) => !nextIds.has(id));
    const stamped = next.map((b) => {
      const before = prevById.get(b.id);
      if (before && JSON.stringify({ ...before, updatedAt: undefined }) === JSON.stringify({ ...b, updatedAt: undefined })) {
        return before;
      }
      const s = stampUpdatedAt(b);
      broadcastBlockUpsert(s, before ? 'update' : 'add');
      return s;
    });
    saveTimeBlocksLocal(stamped);
    for (const id of removed) {
      cancelBlockReminder(id).catch(() => {});
      broadcastBlockRemove(id);
    }
    for (const block of stamped) {
      cancelBlockReminder(block.id).then(() => scheduleBlockReminder(block)).catch(() => {});
    }
  }, []);

  // ICS-Import — same effect as in CalendarScreen.importIcsEvents
  const importIcsEvents = useCallback((imported: CalendarEvent[]) => {
    if (imported.length === 0) return;
    const stamped = imported.map((ev) => stampUpdatedAt(ev));
    // Use raw localStorage; CalendarScreen reads it on next mount via its own loader.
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
        <h1 className="text-xl font-bold">{t('dashboard.calendar')}</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-3 max-w-lg mx-auto">

          {/* 1. Geburtstage */}
          <AccordionSection
            icon={<div className="bg-pink-500/20 p-2 rounded-lg text-pink-400"><Cake size={18} /></div>}
            title={t('calendar.birthdays')}
            subtitle={birthdays.length === 0 ? t('calendarSettings.bdEmpty') : t('calendarSettings.bdCount', { count: birthdays.length })}
            isOpen={openSection === 'birthdays'}
            onToggle={() => toggleSection('birthdays')}
          >
            <BirthdaysSection
              birthdays={birthdays}
              onOpenDetail={(bd) => setDetailBirthday(bd)}
              onAdd={() => { setEditingBirthday(null); setShowBirthdayForm(true); }}
            />
          </AccordionSection>

          {/* 2. Zeitblöcke */}
          <AccordionSection
            icon={<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Timer size={18} /></div>}
            title={t('calendar.timeBlocks')}
            subtitle={t('calendarSettings.blocksHint')}
            isOpen={openSection === 'blocks'}
            onToggle={() => toggleSection('blocks')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-gray-400 leading-relaxed">{t('calendarSettings.blocksDesc')}</p>
              <button
                onClick={() => setShowBlockEditor(true)}
                className="w-full px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Pencil size={16} />
                {t('calendarSettings.blocksManage')}
              </button>
            </div>
          </AccordionSection>

          {/* 3. Kalender-Prioritäten */}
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

      {/* Birthday Form Modal (Add / Edit name+date) */}
      <AnimatePresence>
        {showBirthdayForm && (
          <BirthdayFormModal
            initial={editingBirthday}
            existingBirthdays={birthdays}
            onSave={saveBirthdayEntry}
            onSaveBatch={saveBirthdayBatch}
            onDelete={deleteBirthday}
            onClose={() => { setShowBirthdayForm(false); setEditingBirthday(null); }}
          />
        )}
      </AnimatePresence>

      {/* Birthday Detail Modal — focused on reminder + color */}
      <AnimatePresence>
        {detailBirthday && (
          <BirthdayDetailModal
            birthday={detailBirthday}
            onSave={saveBirthdayEntry}
            onDelete={deleteBirthday}
            onEditFull={() => { setEditingBirthday(detailBirthday); setShowBirthdayForm(true); setDetailBirthday(null); }}
            onClose={() => setDetailBirthday(null)}
          />
        )}
      </AnimatePresence>

      {/* Time Block Editor */}
      <AnimatePresence>
        {showBlockEditor && (
          <TimeBlockEditor
            blocks={loadTimeBlocksLocal()}
            onSave={(blocks: TimeBlock[]) => { persistTimeBlocks(blocks); setShowBlockEditor(false); }}
            onClose={() => setShowBlockEditor(false)}
          />
        )}
      </AnimatePresence>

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

// ── Geburtstage-Liste ────────────────────────────────────────────────────────

function BirthdaysSection({
  birthdays, onOpenDetail, onAdd,
}: {
  birthdays: CalendarBirthday[];
  onOpenDetail: (bd: CalendarBirthday) => void;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  // Sort: by month + day (Wann)
  const sorted = useMemo(() => {
    return [...birthdays].sort((a, b) => a.date.localeCompare(b.date));
  }, [birthdays]);

  return (
    <div className="p-3 space-y-2">
      <button
        onClick={onAdd}
        className="w-full px-4 py-3 rounded-xl bg-pink-600 hover:bg-pink-500 text-white font-medium text-sm transition-colors flex items-center justify-center gap-2"
      >
        <Plus size={16} />
        {t('calendar.bdCreate')}
      </button>

      {sorted.length === 0 ? (
        <p className="text-xs text-gray-500 text-center py-4">{t('calendarSettings.bdEmptyList')}</p>
      ) : (
        <div className="space-y-1">
          {sorted.map((bd) => <BirthdayRow key={bd.id} bd={bd} onClick={() => onOpenDetail(bd)} />)}
        </div>
      )}
    </div>
  );
}

function BirthdayRow({ bd, onClick }: { bd: CalendarBirthday; onClick: () => void }) {
  const [mm, dd] = bd.date.split('-');
  const dateLabel = `${dd}.${mm}.${bd.year ?? ''}`.replace(/\.$/, '');
  const ageInfo = useMemo(() => computeAgeInfo(bd), [bd]);
  const initial = (bd.name.trim().charAt(0) || '?').toUpperCase();

  // Avatar background from color, fall back to pink
  const avatarBg = bd.color && bd.color.startsWith('#') ? { backgroundColor: bd.color } : undefined;
  const colorMeta = bd.color && !bd.color.startsWith('#') ? COLORS.find(c => c.id === bd.color) : null;
  const avatarClass = avatarBg ? '' : (colorMeta?.bg ?? 'bg-pink-600');

  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-3 p-3 rounded-xl bg-gray-800/60 hover:bg-gray-800 transition-colors text-left"
    >
      <div
        className={`w-9 h-9 rounded-full flex items-center justify-center text-white font-bold text-sm shrink-0 ${avatarClass}`}
        style={avatarBg}
      >
        {initial}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-white truncate">{bd.name}</div>
        <div className="text-xs text-gray-500">
          {dateLabel}
          {ageInfo && <span className="ml-2 text-gray-400">· {ageInfo}</span>}
        </div>
      </div>
      <Pencil size={14} className="text-gray-500 shrink-0" />
    </button>
  );
}

/** Alter heute + Alter beim nächsten Geburtstag (nur wenn Jahrgang bekannt). */
function computeAgeInfo(bd: CalendarBirthday): string | null {
  if (!bd.year) return null;
  const now = new Date();
  const [mm, dd] = bd.date.split('-').map((s) => parseInt(s, 10));
  const thisYearDate = new Date(now.getFullYear(), mm - 1, dd);
  const isFuture = thisYearDate >= new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const turnsNow = now.getFullYear() - bd.year;
  const currentAge = isFuture ? turnsNow - 1 : turnsNow;
  const nextAge = isFuture ? turnsNow : turnsNow + 1;
  return `${currentAge} Jahre · wird ${nextAge}`;
}

// ── BirthdayDetailModal — Erinnerung + Farbe pro Geburtstag ─────────────────

const DEFAULT_REMINDERS: BirthdayReminder[] = [{ preset: '1week' }, { preset: '1day' }];

function BirthdayDetailModal({
  birthday, onSave, onDelete, onEditFull, onClose,
}: {
  birthday: CalendarBirthday;
  onSave: (bd: CalendarBirthday) => void;
  onDelete: (id: string) => void;
  onEditFull: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reminders, setReminders] = useState<BirthdayReminder[]>(
    birthday.reminders && birthday.reminders.length > 0 ? birthday.reminders : DEFAULT_REMINDERS
  );
  const [color, setColor] = useState<string>(birthday.color ?? 'pink');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const REMINDER_PRESETS: { value: BirthdayReminderPreset; label: string }[] = [
    { value: 'none',   label: t('calendar.remNone') },
    { value: '1day',   label: t('calendar.rem1day') },
    { value: '1week',  label: t('calendar.bdRem1week') },
    { value: 'custom', label: t('calendar.remCustom') },
  ];

  const updateReminder = (idx: number, next: BirthdayReminder) =>
    setReminders(prev => prev.map((r, i) => i === idx ? next : r));
  const removeReminder = (idx: number) =>
    setReminders(prev => prev.filter((_, i) => i !== idx));
  const addReminder = () =>
    setReminders(prev => [...prev, { preset: '1day' }]);

  const handleSave = () => {
    onSave({ ...birthday, reminders, color });
  };

  const [mm, dd] = birthday.date.split('-');
  const dateLabel = `${dd}.${mm}.${birthday.year ?? ''}`.replace(/\.$/, '');
  const ageInfo = computeAgeInfo(birthday);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 25 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-gray-900 rounded-t-3xl border-t border-gray-700 p-6 max-h-[85vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <Cake size={20} className="text-pink-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-lg font-bold truncate">{birthday.name}</h2>
              <div className="text-xs text-gray-500">
                {dateLabel}{ageInfo && <span className="ml-2">· {ageInfo}</span>}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-gray-800 shrink-0"><X size={20} /></button>
        </div>

        <div className="space-y-5">
          {/* Color picker */}
          <div>
            <label className="text-xs text-gray-500 mb-2 block">{t('calendarSettings.bdColor')}</label>
            <div className="flex flex-wrap gap-2 items-center">
              {COLORS.map(c => (
                <button
                  key={c.id}
                  onClick={() => setColor(c.id)}
                  className={`w-9 h-9 rounded-full ${c.bg} transition-transform ${color === c.id ? `ring-2 ring-offset-2 ring-offset-gray-900 ${c.ring}` : 'hover:scale-110'}`}
                  aria-label={c.id}
                />
              ))}
              <div className="relative">
                <input
                  type="color"
                  value={color.startsWith('#') ? color : '#ec4899'}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-9 h-9 rounded-full cursor-pointer border-2 border-gray-700"
                />
                {color.startsWith('#') && (
                  <div className="absolute -top-1 -right-1 w-3 h-3 bg-blue-500 rounded-full border border-gray-900" />
                )}
              </div>
            </div>
          </div>

          {/* Reminders */}
          <div>
            <label className="text-xs text-gray-500 mb-2 flex items-center gap-1.5">
              <Bell size={12} /> {t('calendar.reminder')}
            </label>
            <div className="space-y-2">
              {reminders.map((r, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={r.preset}
                    onChange={(e) => updateReminder(idx, { ...r, preset: e.target.value as BirthdayReminderPreset })}
                    className="flex-1 px-3 py-2 bg-gray-800 rounded-lg text-sm text-white border border-gray-700 outline-none"
                  >
                    {REMINDER_PRESETS.map(p => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                  {r.preset === 'custom' && (
                    <input
                      type="number"
                      min={1}
                      value={r.customMinutes ?? 60}
                      onChange={(e) => updateReminder(idx, { ...r, customMinutes: parseInt(e.target.value, 10) || 60 })}
                      className="w-20 px-2 py-2 bg-gray-800 rounded-lg text-sm text-white border border-gray-700 outline-none"
                    />
                  )}
                  <button onClick={() => removeReminder(idx)} className="p-1.5 rounded-full hover:bg-gray-800 text-gray-500 hover:text-red-400">
                    <X size={14} />
                  </button>
                </div>
              ))}
              <button onClick={addReminder} className="text-xs text-pink-400 hover:text-pink-300 font-medium">
                + {t('calendar.bdAddReminder')}
              </button>
            </div>
          </div>

          {/* Edit name + date — secondary action */}
          <button
            onClick={onEditFull}
            className="w-full px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium transition-colors flex items-center justify-center gap-2"
          >
            <Pencil size={14} />
            {t('calendarSettings.bdEditNameDate')}
          </button>

          {/* Save / Delete */}
          <div className="flex gap-2 pt-2">
            {confirmDelete ? (
              <button
                onClick={() => { onDelete(birthday.id); onClose(); }}
                className="flex-1 px-4 py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Trash2 size={16} />
                {t('calendar.confirmDelete')}
              </button>
            ) : (
              <button
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-3 rounded-xl bg-red-600/20 text-red-400 font-bold text-sm hover:bg-red-600/30 transition-colors"
              >
                <Trash2 size={16} />
              </button>
            )}
            <button
              onClick={handleSave}
              className="flex-1 py-3 rounded-xl bg-pink-600 text-white font-bold text-sm hover:bg-pink-500 transition-colors flex items-center justify-center gap-2"
            >
              <Check size={16} />
              {t('common.save')}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
