/**
 * Time block editor (5.10) — the sheet that lists, adds, edits, reorders and
 * deletes time blocks, with buffers, holidays, „Nicht stören" and the block
 * types. Moved out of `CalendarScreen` (3300e): it opens from Settings →
 * Alltag → Wochenansicht as well as from the task editor („+ Zeitblock").
 */
import { useState, useMemo, useEffect, useId, useCallback, useRef, type CSSProperties } from "react";
import SelectField from "./SelectField";
import TextField from "./TextField";
import NumberField from "./NumberField";
import EventColorField from "./EventColorField";
import { eventColorTint, isFreeColor } from "@/app/lib/event-colors";
import IconPicker from "./IconPicker";
import { PALETTE_BORDER_CLASS, PALETTE_SOFT_CLASS, PALETTE_TEXT_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import { useTranslation } from "@/i18n/react";
import {
  X,
  Trash2,
  Clock,
  Check,
  Timer,
  GripVertical,
  Settings,
  ChevronDown,
  ChevronUp,
  Save,
  BellOff,
  Bell,
  Users,
  PenLine,
  Plus,
} from "lucide-react";
import AppHeader, { FLUSH_EDGE, SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import CollapsibleSection from "./CollapsibleSection";
import ChoicePills from "./ChoicePills";
import MultiSelect from "./MultiSelect";
import Badge from "./Badge";
import { type Layer } from "@/app/components/ui/AppDialog";
import Toggle from "@/app/components/Toggle";
import type {
  TimeBlock,
  BlockTypeDef,
  TimeBlockReminder,
  TimeBlockException,
  DoNotDisturbSettings,
  DndNotificationMode,
} from "@/app/types";
import { SortableList, moveItem, useSortableItem } from "@/app/components/ui/DragDrop";
import { toDateStr } from "@/app/lib/calendar-grid";
import { stripSubstituteRefs } from "@/app/lib/block-substitute";
import { isBlockWindowValid } from "@/app/lib/block-dnd";
import { loadContacts } from "@/app/auth/contacts";
import { reminderUnitKey, fromCustomReminderMinutes } from "@/app/lib/reminder-units";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
import { broadcastBlockTypeUpsert } from "@/app/lib/calendar-sync";
import {
  BLOCK_TYPE_ICON_KEYS,
  BLOCK_TYPE_ICON_NAME_KEYS,
  blockTypeIconComponent,
  resolveBlockTypes,
  getBlockTypeDef,
  blockTypeLabel,
  loadBlockTypeCatalog,
  saveBlockTypeCatalog,
} from "@/app/lib/block-types";
import { Palmtree } from "lucide-react";
import { createPortal } from "react-dom";
import { PageBar, PageDeleteQuestion } from "./PageBar";
import { categoryChoices } from "@/app/lib/menschen-tabs";


/** Zeitblock-Farbe: gespeicherter Wert (Ton-Name, freie Farbe seit 4319, alter
 *  Farb-Name oder alte Hex-Farbe) → Tönung, Rand und Schrift (0.1.2/0.1.42).
 *  Ein Ton zeichnet über seine Klassen; eine freie Farbe über `style` (30 %
 *  über der Fläche, Rand in der Farbe, Schrift der App) — wer `bg`/`border`
 *  setzt, legt `style` mit an. `bgFaint` ist derselbe Ton, nur ohne eigene
 *  Abstufung: eine zweite, noch blassere Stufe hätte die Kontrast-Norm gerissen. */
export function tbColor(color?: string): { bg: string; bgFaint: string; border: string; text: string; textFaint: string; style?: CSSProperties } {
  if (isFreeColor(color)) {
    const tint = eventColorTint(color);
    return { bg: "", bgFaint: "", border: "", text: tint.textClass, textFaint: tint.textClass, style: tint.style };
  }
  const tone = toPaletteTone(color);
  const soft = PALETTE_SOFT_CLASS[tone];
  const text = PALETTE_TEXT_CLASS[tone];
  return {
    bg: soft,
    bgFaint: soft,
    border: PALETTE_BORDER_CLASS[tone],
    text,
    textFaint: text,
  };
}

/** Format days array as compact string: Mo–Fr, Di, etc. */
function formatDays(days: number[], weekdays: string[]): string {
  if (days.length === 0) return "";
  if (days.length === 7) return `${weekdays[0]}–${weekdays[6]}`;
  const sorted = [...days].sort((a, b) => a - b);
  // Check for consecutive ranges
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (i < sorted.length && sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? weekdays[start] : `${weekdays[start]}–${weekdays[end]}`);
      if (i < sorted.length) { start = sorted[i]; end = sorted[i]; }
    }
  }
  return ranges.join(", ");
}

const TB_REMINDER_LABELS: Record<string, string> = {
  none: 'calendar.remNone', '5min': 'calendar.tbRem5min', '10min': 'calendar.rem10min',
  '30min': 'calendar.rem30min', '1h': 'calendar.rem1h', custom: 'calendar.remCustom',
};

function tbReminderSummary(
  reminders: TimeBlockReminder[],
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (reminders.length === 0) return t('calendar.remNone');
  if (reminders.length === 1) {
    const r = reminders[0];
    if (r.preset === 'custom') {
      const { value, unit } = fromCustomReminderMinutes(r.customMinutes || 15);
      return t('calendar.customReminderValue', { value, unit: t(reminderUnitKey(unit)) });
    }
    return t(TB_REMINDER_LABELS[r.preset] ?? 'calendar.remNone');
  }
  return `${reminders.length} ${t('calendar.remMultiple')}`;
}

// ── Time Block Editor ───────────────────────────────────────────────────────

const WEEKDAY_INDICES = [0, 1, 2, 3, 4, 5, 6]; // Mon-Sun

// ── Contact/List helpers for DND picker ───────────────────────────────────

interface PickerEntry {
  id: string;
  label: string;
  kind: 'contact' | 'list';
}

/** `allowedContacts` names a whole list by this prefix. */
const LIST_PREFIX = 'list:';

/**
 * The lists first, then the contacts. A list is „Freunde", a category contacts
 * carry or an own tab of „Menschen" (7074, `categoryChoices`), so none is
 * offered that can hold nobody; one already chosen (`chosen`) stays, so it can
 * be taken out. A list without a name here (a tab of another device) is left
 * out — a chosen one shows as „Unbekannt", never as a raw id.
 */
function loadPickerEntries(chosen: readonly string[], t: (key: string, opts?: Record<string, unknown>) => string): PickerEntry[] {
  const contacts: PickerEntry[] = loadContacts().map((c) => ({
    id: c.deviceId,
    label: resolvePeerLabel(c.deviceId, c.displayName),
    kind: 'contact' as const,
  }));
  const keep = chosen.filter((id) => id.startsWith(LIST_PREFIX)).map((id) => id.slice(LIST_PREFIX.length));
  const lists: PickerEntry[] = categoryChoices(keep, t)
    .filter((c) => c.label !== c.id)
    .map((c) => ({ id: LIST_PREFIX + c.id, label: c.label, kind: 'list' as const }));
  return [...lists, ...contacts];
}

// ── Do-Not-Disturb Settings Sub-Form ──────────────────────────────────────

export function DndSettingsForm({
  dnd, onChange,
}: {
  dnd: DoNotDisturbSettings;
  onChange: (dnd: DoNotDisturbSettings) => void;
}) {
  const { t } = useTranslation();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  const modes: { value: DndNotificationMode; label: string }[] = [
    { value: 'silent', label: t('calendar.dndSilent') },
    { value: 'vibration', label: t('calendar.dndVibration') },
    { value: 'normal', label: t('calendar.dndNormal') },
  ];

  const selected = dnd.allowedContacts ?? [];
  // What was chosen when the form opened stays offered after it is taken out.
  const [chosenAtOpen] = useState(selected);
  const entries = useMemo(() => loadPickerEntries(chosenAtOpen, t), [chosenAtOpen, t]);
  const toggleEntry = (id: string) => {
    const next = selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
    onChange({ ...dnd, allowedContacts: next });
  };
  const removeEntry = (id: string) => {
    onChange({ ...dnd, allowedContacts: selected.filter(x => x !== id) });
  };

  // 1187: Fehlt der Eintrag (Kontakt oder Liste inzwischen gelöscht), stand hier
  // die rohe Geräte-Kennung — eine gelöschte Person bleibt ja in `allowedContacts`
  // stehen. Die Auflösung endet bei der AL-ID bzw. „Unbekannt"; eine verwaiste
  // Listen-Kennung (`list:…`) findet dort ohnehin nichts und bekommt denselben
  // Platzhalter.
  const labelFor = (id: string) => entries.find(e => e.id === id)?.label ?? resolvePeerLabel(id);
  const kindFor = (id: string) => (id.startsWith(LIST_PREFIX) ? 'list' : 'contact');

  const chosenId = useId();
  const filtered = entries.filter(e =>
    !pickerSearch || e.label.toLowerCase().includes(pickerSearch.toLowerCase())
  );

  return (
    <div className="space-y-3 mt-2">
      {/* Wer darf mich erreichen? — Contact/List Picker */}
      <div>
        <label className="text-xs text-fg-muted mb-1 flex items-center gap-1.5">
          <Users size={12} /> {t('calendar.dndAllowedContacts')}
        </label>

        {/* Selected tags/pills */}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={pickerOpen}
          // No aria-haspopup: it would make this a popup button, and Android
          // drops the aria-label there (3636). aria-expanded says it opens.
          aria-label={t('calendar.dndAllowedContacts')}
          aria-describedby={chosenId}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPickerOpen(!pickerOpen); } }}
          className={`min-h-[44px] flex flex-wrap items-center gap-1.5 p-1.5 rounded-lg border border-line bg-surface cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${pickerOpen ? 'border-accent' : ''}`}
          onClick={() => setPickerOpen(!pickerOpen)}
        >
          {/* The label hides who is chosen from a screen reader; the pills themselves carry remove buttons (7088). */}
          <span id={chosenId} hidden>{selected.length ? selected.map(labelFor).join(", ") : t('calendar.dndContactsPlaceholder')}</span>
          {selected.length === 0 && (
            <span className="text-xs text-fg-muted px-1 py-1">{t('calendar.dndContactsPlaceholder')}</span>
          )}
          {/* Schildchen mit Entfernen-Kreuz (0.1.39) — 44 px statt der früheren
              10 px, und der Name sagt, WEN das Kreuz wegnimmt. Der Ton bleibt
              die Kennung „Liste oder Mensch", die auch die Users-Glyphe trägt.
              Der Kasten darum öffnet beim Klick die Liste; der Baustein reicht
              kein Ereignis an `onRemove` durch, darum fängt die Hülle den Klick
              ab, sobald er aus einem Knopf kommt — sonst klappte die Liste beim
              Entfernen zusätzlich auf. */}
          {selected.map((id) => (
            <span
              key={id}
              onClick={(e) => { if ((e.target as HTMLElement).closest('button')) e.stopPropagation(); }}
            >
              <Badge
                tone={kindFor(id) === 'list' ? 'violet' : 'accent'}
                icon={kindFor(id) === 'list' ? Users : undefined}
                onRemove={() => removeEntry(id)}
                removeLabel={t('calendar.dndEntryRemove', { name: labelFor(id) })}
              >
                {labelFor(id)}
              </Badge>
            </span>
          ))}
        </div>

        {/* Dropdown picker */}
        {pickerOpen && (
          <div className="mt-1 rounded-lg border border-line bg-background overflow-hidden max-h-48 flex flex-col">
            <div onClick={(e) => e.stopPropagation()}>
              <TextField
                form="search"
                size="sm"
                ariaLabel={t('calendar.dndContactsPlaceholder')}
                value={pickerSearch}
                onChange={setPickerSearch}
                placeholder={t('calendar.dndContactsPlaceholder')}
                autoFocus
              />
            </div>
            {/* Randbündig (0.1.50, Stufe 0) in der Auswahl-Karte — Zeile trägt ihren Rand selbst. */}
            <div className={`overflow-y-auto flex-1 ${FLUSH_EDGE}`}>
              {filtered.length === 0 && (
                <p className="text-xs text-fg-muted text-center py-3">—</p>
              )}
              {filtered.map((e) => {
                const isSelected = selected.includes(e.id);
                return (
                  <button
                    key={e.id}
                    onClick={(ev) => { ev.stopPropagation(); toggleEntry(e.id); }}
                    aria-pressed={isSelected}
                    className={`w-full flex items-center gap-2 px-3 min-h-[44px] text-xs text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                      isSelected ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface'
                    }`}
                  >
                    {/* Die Users-Glyphe bleibt im Modul-Ton: sie kennzeichnet
                        „das ist eine Liste" und ist damit eine Kennung, keine
                        Knopf-Farbe (0.1.7). */}
                    {e.kind === 'list' && <Users size={12} className="text-icon-violet shrink-0" aria-hidden="true" />}
                    <span className="flex-1 truncate">{e.label}</span>
                    {isSelected && <Check size={12} className="text-accent shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Benachrichtigungsmodus */}
      <div>
        <span className="text-xs text-fg-muted mb-1 block">{t('calendar.dndNotificationMode')}</span>
        <ChoicePills<DndNotificationMode>
          options={modes}
          value={dnd.notificationMode}
          onChange={(notificationMode) => onChange({ ...dnd, notificationMode })}
          ariaLabel={t('calendar.dndNotificationMode')}
        />
      </div>
    </div>
  );
}

// ── Urlaub / Auszeit + Ersatz-Block (5.10.3) ────────────────────────────────

/** Wert im „Stattdessen gilt"-Feld, der die Anlege-Form aufklappt. */
const SUBSTITUTE_NEW = "__new__";

/** Entwurf eines direkt in der Urlaubs-Box angelegten Ersatz-Blocks. */
interface SubstituteDraft {
  name: string;
  color: string;
  blockType: string;
  isInterruptible: boolean;
}

/**
 * Die „Urlaub / Auszeit"-Box eines Zeitblocks: Datumsbereiche plus je Eintrag
 * das Feld „Stattdessen gilt" (Ersatz-Block, 5.10.3). Leer heißt wie bisher:
 * der Block fällt an diesen Tagen aus. Gefüllt heißt: der gewählte Block steht
 * im Zeitfenster des Originals.
 *
 * Bearbeiten-Form und Anlegen-Form teilen sich diese Box, damit beide Wege
 * gleich aussehen und gleich viel können.
 */
/** A vacation range that ends before it starts matches no day — the block would not pause and nothing would say why. */
function exceptionsValid(exceptions: TimeBlockException[]): boolean {
  return exceptions.every((ex) => ex.endDate >= ex.startDate);
}

function VacationSection({
  exceptions,
  onChange,
  selectableBlocks,
  selfId,
  blockTypeDefs,
  onCreateBlock,
}: {
  exceptions: TimeBlockException[];
  onChange: (next: TimeBlockException[]) => void;
  /** Als Ersatz wählbare Blöcke — inkl. der hier gerade neu angelegten. */
  selectableBlocks: TimeBlock[];
  /** Eigene ID: ein Block kann nicht sein eigener Ersatz sein. */
  selfId?: string;
  blockTypeDefs: BlockTypeDef[];
  /** Legt einen Ersatz-Block an und liefert dessen ID zurück. */
  onCreateBlock: (draft: SubstituteDraft) => string;
}) {
  const { t } = useTranslation();
  // Für welchen Ausnahme-Eintrag steht die Anlege-Form offen (immer höchstens einer).
  const [newFor, setNewFor] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftType, setDraftType] = useState("leisure");
  const [draftColor, setDraftColor] = useState("green");
  const [draftInterruptible, setDraftInterruptible] = useState(true);

  const choices = selectableBlocks.filter((b) => b.id !== selfId);

  const patch = (id: string, fields: Partial<TimeBlockException>) =>
    onChange(exceptions.map((e) => (e.id === id ? { ...e, ...fields } : e)));

  const resetDraft = () => {
    setNewFor(null);
    setDraftName("");
    setDraftType("leisure");
    setDraftColor("green");
    setDraftInterruptible(true);
  };

  const createFor = (exId: string) => {
    const name = draftName.trim();
    if (!name) return;
    const id = onCreateBlock({
      name,
      color: draftColor,
      blockType: draftType,
      isInterruptible: draftInterruptible,
    });
    patch(exId, { substituteBlockId: id });
    resetDraft();
  };

  return (
    <div>
      <p className="text-xs text-fg-muted mb-2">{t('calendar.vacationHint')}</p>
      {exceptions.length === 0 && (
        <p className="text-xs text-fg-muted italic mb-1">{t('calendar.noVacation')}</p>
      )}
      {exceptions.map((ex) => {
        // Zeigt der Verweis ins Leere (Block inzwischen gelöscht, z.B. vom
        // anderen Gerät weggesynct), steht hier wieder „Nichts" — und genau das
        // passiert an diesen Tagen dann auch: der Block fällt aus.
        const current = choices.some((b) => b.id === ex.substituteBlockId)
          ? (ex.substituteBlockId as string)
          : "";
        const labelId = `tb-sub-label-${ex.id}`;
        return (
          <div key={ex.id} className="rounded-xl border border-line p-2 mb-2 space-y-2">
            {/* Die Datums-Felder behalten die volle Breite — der Entfernen-Knopf
                sitzt in der Zeile darunter, sonst schneidet er das Datum ab. */}
            <div className="grid grid-cols-2 gap-2">
              <TextField
                form="date"
                label={t('calendar.exceptionFrom')}
                value={ex.startDate}
                onChange={(next) => patch(ex.id, { startDate: next, endDate: ex.endDate < next ? next : ex.endDate })}
              />
              <TextField
                form="date"
                label={t('calendar.exceptionTo')}
                value={ex.endDate}
                onChange={(next) => patch(ex.id, { endDate: next })}
                error={ex.endDate < ex.startDate ? t('calendar.exceptionEndBeforeStart') : undefined}
              />
            </div>

            {/* Stattdessen gilt: vorhandenen Block wählen oder neuen anlegen */}
            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <label id={labelId} className="text-xs text-fg-muted mb-1 block">
                  {t('calendar.substituteLabel')}
                </label>
                <SelectField
                  ariaLabelledBy={labelId}
                  value={newFor === ex.id ? SUBSTITUTE_NEW : current}
                  onChange={(v) => {
                    if (v === SUBSTITUTE_NEW) {
                      setNewFor(ex.id);
                      return;
                    }
                    if (newFor === ex.id) resetDraft();
                    patch(ex.id, { substituteBlockId: v || undefined });
                  }}
                  options={[
                    { value: "", label: t('calendar.substituteNone') },
                    ...choices.map((b) => ({
                      value: b.id,
                      label: b.name,
                      icon: <BlockTypeGlyph typeId={effectiveBlockType(b)} defs={blockTypeDefs} size={14} />,
                    })),
                    { value: SUBSTITUTE_NEW, label: t('calendar.substituteNew') },
                  ]}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('common.delete')}
                className="shrink-0"
                onClick={() => {
                  if (newFor === ex.id) resetDraft();
                  onChange(exceptions.filter((e) => e.id !== ex.id));
                }}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </div>

            {newFor === ex.id && (
              <div className="rounded-xl border border-line bg-surface p-2 space-y-2">
                <TextField
                  label={t('calendar.blockName')}
                  value={draftName}
                  onChange={setDraftName}
                  placeholder={t('calendar.substituteNamePlaceholder')}
                />
                <div>
                  <label className="text-xs text-fg-muted mb-1 block">{t('calendar.blockType')}</label>
                  <SelectField
                    ariaLabel={t('calendar.blockType')}
                    value={draftType}
                    onChange={(id) => {
                      setDraftType(id);
                      const def = blockTypeDefs.find((d) => d.id === id);
                      if (def?.color) setDraftColor(def.color);
                    }}
                    options={blockTypeDefs.map((d) => ({
                      value: d.id,
                      label: blockTypeLabel(d, t),
                      icon: <BlockTypeGlyph typeId={d.id} defs={blockTypeDefs} size={14} />,
                    }))}
                  />
                </div>
                <div>
                  <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
                  <EventColorField
                    value={draftColor}
                    onChange={setDraftColor}
                    previewTitle={draftName.trim() || t('day.taskCard.timeBlock')}
                    ariaLabel={t('calendar.colorPickerTitle')}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={draftInterruptible} onChange={setDraftInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
                <p className="text-xs text-fg-muted">{t('calendar.substituteNewHint')}</p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => createFor(ex.id)} disabled={!draftName.trim()} className="flex-1">
                    {t('calendar.substituteCreate')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={resetDraft} className="flex-1">
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <Button
        onClick={() => {
          const today = toDateStr(new Date());
          onChange([...exceptions, { id: `exc-${Date.now()}`, startDate: today, endDate: today }]);
        }}
        variant="ghost"
        size="sm"
        className="text-xs font-medium"
      >
        + {t('calendar.addVacation')}
      </Button>
    </div>
  );
}

/** Ein in der Urlaubs-Box angelegter Ersatz-Block: gilt nur als Ersatz, hat
 *  darum keine eigenen Wochentage (siehe 5.10.3). Zeiten erbt er vom Block, in
 *  dem er angelegt wurde — sie zählen erst, wenn ihm jemand Wochentage gibt. */
function buildSubstituteBlock(draft: SubstituteDraft, startTime: string, endTime: string): TimeBlock {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: draft.name,
    daysOfWeek: [],
    startTime,
    endTime,
    isInterruptible: draft.isInterruptible,
    blockType: draft.blockType,
    priority: 0,
    color: draft.color,
  };
}

// ── Sortable Block Item (Drag & Drop + Expandable Edit) ─────────────────

function SortableBlockItem({
  block, index, weekdays, weekdaysFull, weekdayIndices, onRemove, onUpdate,
  blockTypeDefs, onManageTypes, allBlocks,
}: {
  block: TimeBlock; index: number; weekdays: string[]; weekdaysFull: string[]; weekdayIndices: number[];
  /** The bin was tapped: the page asks in its bar, nothing is deleted yet. */
  onRemove: (id: string) => void;
  /** `created`: in der Urlaubs-Box neu angelegte Ersatz-Blöcke — sie werden im
   *  selben Zug wie die Änderung gespeichert, sonst zeigt die Ausnahme auf
   *  einen Block, den es noch nicht gibt. */
  onUpdate: (updated: TimeBlock, created?: TimeBlock[]) => void;
  blockTypeDefs: BlockTypeDef[];
  onManageTypes: () => void;
  /** Alle Blöcke des Editors — Auswahl für „Stattdessen gilt" (5.10.3). */
  allBlocks: TimeBlock[];
}) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition } = useSortableItem(block.id);
  const style = { transform, transition };
  const [expanded, setExpanded] = useState(false);

  // Local edit state — initialized from block, synced on save
  const [editName, setEditName] = useState(block.name);
  const [editDays, setEditDays] = useState<number[]>([...block.daysOfWeek]);
  const [editStart, setEditStart] = useState(block.startTime);
  const [editEnd, setEditEnd] = useState(block.endTime);
  const [editInterruptible, setEditInterruptible] = useState(block.isInterruptible);
  const [editBufferBefore, setEditBufferBefore] = useState(block.bufferBefore?.minutes?.toString() ?? "");
  const [editBufferBeforeName, setEditBufferBeforeName] = useState(block.bufferBefore?.name ?? "");
  const [editBufferAfter, setEditBufferAfter] = useState(block.bufferAfter?.minutes?.toString() ?? "");
  const [editBufferAfterName, setEditBufferAfterName] = useState(block.bufferAfter?.name ?? "");
  const [showBuffer, setShowBuffer] = useState(!!(block.bufferBefore || block.bufferAfter));
  const [showInterruptible, setShowInterruptible] = useState(false);
  const [editExceptions, setEditExceptions] = useState<TimeBlockException[]>(block.exceptions ?? []);
  const [showVacation, setShowVacation] = useState((block.exceptions?.length ?? 0) > 0);
  // Ersatz-Blöcke, die in der Urlaubs-Box angelegt, aber noch nicht gespeichert
  // wurden — sie reisen mit dem Speichern des Blocks mit.
  const [pendingBlocks, setPendingBlocks] = useState<TimeBlock[]>([]);
  const [editDnd, setEditDnd] = useState<DoNotDisturbSettings>(
    block.doNotDisturb ?? { enabled: false, allowedContacts: [], notificationMode: 'silent' }
  );
  const [showDnd, setShowDnd] = useState(editDnd.enabled);
  const [editReminders, setEditReminders] = useState<TimeBlockReminder[]>(block.reminders ?? []);
  const [showReminders, setShowReminders] = useState(editReminders.length > 0);
  const [editColor, setEditColor] = useState(block.color ?? "blue");
  const [editBlockType, setEditBlockType] = useState<string>(effectiveBlockType(block));

  // Beim Aufklappen frisch vom Block füllen (3192): der Block kann sich seit dem
  // ersten Zeichnen geändert haben (anderes Gerät), und ein alter Feldstand
  // überschriebe diese Änderung beim Speichern.
  const seedFromBlock = () => {
    setEditName(block.name);
    setEditDays([...block.daysOfWeek]);
    setEditStart(block.startTime);
    setEditEnd(block.endTime);
    setEditInterruptible(block.isInterruptible);
    setEditBufferBefore(block.bufferBefore?.minutes?.toString() ?? "");
    setEditBufferBeforeName(block.bufferBefore?.name ?? "");
    setEditBufferAfter(block.bufferAfter?.minutes?.toString() ?? "");
    setEditBufferAfterName(block.bufferAfter?.name ?? "");
    setShowBuffer(!!(block.bufferBefore || block.bufferAfter));
    setShowInterruptible(false);
    setEditExceptions(block.exceptions ?? []);
    setShowVacation((block.exceptions?.length ?? 0) > 0);
    setPendingBlocks([]);
    const dnd = block.doNotDisturb ?? { enabled: false, allowedContacts: [], notificationMode: 'silent' as const };
    setEditDnd(dnd);
    setShowDnd(dnd.enabled);
    setEditReminders(block.reminders ?? []);
    setShowReminders((block.reminders?.length ?? 0) > 0);
    setEditColor(block.color ?? "blue");
    setEditBlockType(effectiveBlockType(block));
  };
  const toggleExpanded = () => {
    if (!expanded) seedFromBlock();
    setExpanded(!expanded);
  };


  // Blöcke laufen nicht über Mitternacht: Ende <= Beginn wäre nirgends aktiv
  // (Raster, Nicht-stören, Export) — darum gar nicht erst speicherbar.
  const editWindowValid = isBlockWindowValid(editStart, editEnd);
  const editExceptionsValid = exceptionsValid(editExceptions);

  const saveEdit = () => {
    // Wochentage dürfen leer sein: ein Block, der nur als Ersatz einer
    // Unterbrechung dient (5.10.3), taucht von sich aus in keiner Woche auf.
    if (!editName.trim() || !editWindowValid || !editExceptionsValid) return;
    onUpdate({
      ...block,
      name: editName.trim(),
      daysOfWeek: [...editDays].sort((a, b) => a - b),
      startTime: editStart,
      endTime: editEnd,
      isInterruptible: editInterruptible,
      blockType: editBlockType,
      bufferBefore: editBufferBefore ? { minutes: parseInt(editBufferBefore), name: editBufferBeforeName.trim() || undefined } : undefined,
      bufferAfter: editBufferAfter ? { minutes: parseInt(editBufferAfter), name: editBufferAfterName.trim() || undefined } : undefined,
      // Off keeps the contact list: folding the section away no longer drops it.
      doNotDisturb: editDnd.enabled || (editDnd.allowedContacts?.length ?? 0) > 0 ? editDnd : undefined,
      reminders: editReminders.length > 0 ? editReminders : undefined,
      exceptions: editExceptions.length > 0 ? editExceptions : undefined,
      color: editColor,
    }, pendingBlocks);
    setPendingBlocks([]);
    setExpanded(false);
  };

  const tbc = tbColor(block.color);
  const headId = useId();

  return (
    <div ref={setNodeRef} style={{ ...style, ...tbc.style }} className={`rounded-xl border ${tbc.bg} ${tbc.border} overflow-hidden`}>
      {/* Collapsed header */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={expanded ? t('common.close') : t('common.edit')}
        // The label alone would not say which block this is (7088).
        aria-describedby={headId}
        className="flex items-center gap-2 p-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={toggleExpanded}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleExpanded();
          }
        }}
      >
        <button
          type="button"
          {...handleProps}
          // Der Griff sitzt im aufklappbaren Kopf: Tasten-Ereignisse dürfen
          // nicht weiter nach oben laufen, sonst würde die Leertaste den Block
          // zusätzlich auf-/zuklappen.
          onKeyDown={(e) => { e.stopPropagation(); handleProps.onKeyDown(e); }}
          aria-label={t('dragSort.handle', { name: block.name })}
          className="p-1 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
        <div className="text-sm font-bold text-fg-muted w-5 text-center">{index + 1}.</div>
        <div id={headId} className="flex-1 min-w-0">
          <div className="text-sm font-medium flex items-center gap-1.5">
            <span className="text-fg-muted shrink-0" title={blockTypeLabel(blockTypeDefs.find((d) => d.id === effectiveBlockType(block)) ?? getBlockTypeDef(effectiveBlockType(block)), t)}>
              <BlockTypeGlyph typeId={effectiveBlockType(block)} defs={blockTypeDefs} size={12} />
            </span>
            {/* Ohne eigene Wochentage taucht der Block von sich aus nirgends auf —
                er dient nur als Ersatz einer Unterbrechung (5.10.3). */}
            <span className="truncate">{block.name} | {block.daysOfWeek.length === 0 ? t('calendar.substituteOnly') : `${formatDays(block.daysOfWeek, weekdays)} ${block.startTime}–${block.endTime}`} | {block.isInterruptible ? t('calendar.interruptibleYes') : t('calendar.interruptibleNo')}</span>
          </div>
          {(block.bufferBefore || block.bufferAfter) && (
            <div className="text-xs text-fg-muted mt-0.5">
              {block.bufferBefore && <span>{t('calendar.bufferBefore')}: {block.bufferBefore.minutes} min{block.bufferBefore.name ? ` (${block.bufferBefore.name})` : ""} </span>}
              {block.bufferAfter && <span>{t('calendar.bufferAfter')}: {block.bufferAfter.minutes} min{block.bufferAfter.name ? ` (${block.bufferAfter.name})` : ""}</span>}
            </div>
          )}
          {block.exceptions && block.exceptions.length > 0 && (
            <div className="text-xs text-icon-teal mt-0.5">{t('calendar.vacationLabel')}: {block.exceptions.length}</div>
          )}
          {block.doNotDisturb?.enabled && (
            <div className="text-xs text-icon-violet mt-0.5 flex items-center gap-1"><BellOff size={10} /> {t('calendar.dndActive')}</div>
          )}
        </div>
        <div className="flex items-center gap-1">
          {expanded ? <ChevronUp size={14} className="text-fg-muted" aria-hidden="true" /> : <ChevronDown size={14} className="text-fg-muted" aria-hidden="true" />}
          <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); onRemove(block.id); }}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={t('common.delete')} className="hover:text-danger">
            <Trash2 size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Expanded edit form */}
      {expanded && (
        <div className="border-t border-line p-4 space-y-3">
          {/* Name */}
          <div>
            <TextField
              label={t('calendar.blockName')}
              value={editName}
              onChange={setEditName}
              placeholder={t('calendar.blockNamePlaceholder')}
            />
          </div>

          {/* Block-Typ */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-fg-muted block">{t('calendar.blockType')}</label>
              <Button type="button" variant="ghost" size="sm" onClick={onManageTypes} className="text-xs font-medium">
                <Settings size={12} aria-hidden="true" /> {t('calendar.manageTypes')}
              </Button>
            </div>
            <SelectField
              ariaLabel={t('calendar.blockType')}
              value={blockTypeDefs.some((d) => d.id === editBlockType) ? editBlockType : ""}
              onChange={setEditBlockType}
              options={[
                // Unbekannter (z.B. geloeschter) Typ bleibt als gesperrter
                // Eintrag sichtbar, damit die Zeile nicht leer wirkt.
                ...(blockTypeDefs.some((d) => d.id === editBlockType)
                  ? []
                  : [{
                      value: "",
                      label: blockTypeLabel(getBlockTypeDef(editBlockType), t),
                      disabled: true,
                      icon: <BlockTypeGlyph typeId={editBlockType} defs={blockTypeDefs} size={14} />,
                    }]),
                ...blockTypeDefs.map((d) => ({
                  value: d.id,
                  label: blockTypeLabel(d, t),
                  icon: <BlockTypeGlyph typeId={d.id} defs={blockTypeDefs} size={14} />,
                })),
              ]}
            />
          </div>

          {/* Color picker */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <EventColorField
              value={editColor}
              onChange={setEditColor}
              previewTitle={editName.trim() || t('day.taskCard.timeBlock')}
              ariaLabel={t('calendar.colorPickerTitle')}
            />
          </div>

          {/* Wochentage — mehrere aus einer festen Menge (0.1.38). */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.days')}</label>
            <MultiSelect<number>
              ariaLabel={t('calendar.days')}
              form="pills"
              value={editDays}
              onChange={(next) => setEditDays([...next].sort((a, b) => a - b))}
              options={weekdayIndices.map((i) => ({
                value: i,
                label: weekdaysFull[i] ?? weekdays[i],
                shortLabel: weekdays[i],
              }))}
              summary={t('calendar.daysWhichSummary', { count: editDays.length, total: weekdayIndices.length })}
            />
          </div>

          {/* Time range */}
          <div className="grid grid-cols-2 gap-2">
            <TextField form="time" label={t('calendar.from')} value={editStart} onChange={setEditStart} />
            <TextField form="time" label={t('calendar.to')} value={editEnd} onChange={setEditEnd}
              error={editWindowValid ? undefined : t('calendar.blockEndBeforeStart')} />
          </div>

          {/* Puffer — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.bufferPill')}
            summary={editBufferBefore || editBufferAfter
              ? [editBufferBefore && `${editBufferBefore} Min ${t('calendar.bufferBeforeShort')}`, editBufferAfter && `${editBufferAfter} Min ${t('calendar.bufferAfterShort')}`].filter(Boolean).join(", ")
              : t('calendar.bufferNone')}
            isOpen={showBuffer}
            onToggle={() => setShowBuffer(!showBuffer)}
            leading={<Timer size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferBefore')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferBefore')}
                      unit="min"
                      min={0}
                      value={editBufferBefore === "" ? null : Number(editBufferBefore)}
                      onChange={(raw) => setEditBufferBefore(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={editBufferBeforeName}
                    onChange={setEditBufferBeforeName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferAfter')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferAfter')}
                      unit="min"
                      min={0}
                      value={editBufferAfter === "" ? null : Number(editBufferAfter)}
                      onChange={(raw) => setEditBufferAfter(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={editBufferAfterName}
                    onChange={setEditBufferAfterName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
              </div>
          </CollapsibleSection>

          {/* Unterbrechbar — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.interruptiblePill')}
            summary={editInterruptible ? t('calendar.interruptibleYesPill') : t('calendar.interruptibleNoPill')}
            isOpen={showInterruptible}
            onToggle={() => setShowInterruptible(!showInterruptible)}
            leading={<Clock size={14} aria-hidden="true" />}
          >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={editInterruptible} onChange={setEditInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
              </div>
          </CollapsibleSection>

          {/* Urlaub / Auszeit — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.vacationPill')}
            summary={editExceptions.length > 0 ? String(editExceptions.length) : undefined}
            isOpen={showVacation || !editExceptionsValid}
            onToggle={() => setShowVacation(!showVacation)}
            leading={<Palmtree size={14} aria-hidden="true" />}
          >
              <VacationSection
                exceptions={editExceptions}
                onChange={setEditExceptions}
                selectableBlocks={[...allBlocks, ...pendingBlocks]}
                selfId={block.id}
                blockTypeDefs={blockTypeDefs}
                onCreateBlock={(draft) => {
                  const created = buildSubstituteBlock(draft, editStart, editEnd);
                  setPendingBlocks((prev) => [...prev, created]);
                  return created.id;
                }}
              />
          </CollapsibleSection>

          {/* Do Not Disturb — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.dndLabel')}
            summary={editDnd.enabled ? t('calendar.dndActive') : t('calendar.dndOff')}
            isOpen={showDnd}
            onToggle={() => setShowDnd(!showDnd)}
            leading={editDnd.enabled ? <BellOff size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          >
              <div className="flex items-center justify-between">
                <label className="text-sm text-fg-muted">{t('calendar.dndLabel')}</label>
                <Toggle checked={editDnd.enabled} onChange={(enabled) => setEditDnd(prev => ({ ...prev, enabled }))} aria-label={t('calendar.dndLabel')} />
              </div>
              {editDnd.enabled && <DndSettingsForm dnd={editDnd} onChange={setEditDnd} />}
          </CollapsibleSection>

          {/* Erinnerungen — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.reminder')}
            summary={tbReminderSummary(editReminders, t)}
            isOpen={showReminders}
            onToggle={() => setShowReminders(!showReminders)}
            leading={<Bell size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                {editReminders.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField<TimeBlockReminder['preset']>
                      value={r.preset}
                      onChange={(preset) => {
                        const next = [...editReminders];
                        next[idx] = preset === 'custom' && !r.customMinutes ? { ...r, preset, customMinutes: 15 } : { ...r, preset };
                        setEditReminders(next);
                      }}
                      ariaLabel={t('calendar.reminder')}
                      className="flex-1"
                      options={[
                        { value: '5min', label: t('calendar.tbRem5min') },
                        { value: '10min', label: t('calendar.rem10min') },
                        { value: '30min', label: t('calendar.rem30min') },
                        { value: '1h', label: t('calendar.rem1h') },
                        { value: 'custom', label: t('calendar.remCustom') },
                      ]}
                    />
                    {r.preset === 'custom' && (
                      <NumberField
                        ariaLabel={t('calendar.reminderCustomValue')}
                        min={1}
                        value={r.customMinutes ?? 15}
                        onChange={(raw) => {
                          const next = [...editReminders];
                          next[idx] = { ...r, customMinutes: Math.max(1, Math.round(raw ?? 15)) };
                          setEditReminders(next);
                        }}
                        className="w-24 shrink-0"
                      />
                    )}
                    <Button variant="ghost" size="icon"
                      onClick={() => setEditReminders(prev => prev.filter((_, i) => i !== idx))}
                      aria-label={t('common.delete')}
                      className="hover:text-danger">
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button
                  onClick={() => setEditReminders(prev => [...prev, { preset: '10min' }])}
                  variant="ghost"
                  size="sm"
                  className="text-xs font-medium"
                >
                  + {t('calendar.bdAddReminder')}
                </Button>
              </div>
          </CollapsibleSection>

          {/* Save button */}
          <Button
            size="sm"
            onClick={saveEdit}
            disabled={!editName.trim() || !editWindowValid || !editExceptionsValid}
            block
            className="font-bold"
          >
            <Save size={14} /> {t('common.save')}
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Time Block Editor ──────────────────────────────────────────────────────

// Icon eines Block-Typs aus dem Katalog rendern (per Typ-ID). `defs` ist die
// aufgelöste Typ-Liste; unbekannte IDs (Legacy/gelöscht) fallen über
// getBlockTypeDef auf einen neutralen Default zurück.
function BlockTypeGlyph({ typeId, defs, size = 12 }: { typeId: string; defs: BlockTypeDef[]; size?: number }) {
  const def = defs.find((d) => d.id === typeId) ?? getBlockTypeDef(typeId);
  const Icon = blockTypeIconComponent(def.icon);
  return <Icon size={size} aria-hidden="true" />;
}

// Leitet einen Default-blockType aus dem Legacy-`isInterruptible`-Flag ab,
// wenn `blockType` (noch) nicht gesetzt ist. Nur Read-Path — kein Persist.
// „interruptible" ist kein eigener Typ mehr → interruptible-Blöcke ohne Typ
// erben 'work' (gleiche Verfügbarkeits-Semantik: kontextabhängig, kein Vorrang).
export function effectiveBlockType(b: TimeBlock): string {
  if (b.blockType) return b.blockType;
  return b.isInterruptible ? 'work' : 'fixed_meeting';
}

// ── Block-Typ-Verwaltung (eigene Typen anlegen/bearbeiten, Icons wählen) ─────
// Dialog über dem Zeitblock-Editor. Eingebaute Typen sind bearbeitbar (Name/
// Icon/Farbe/Vorrang als Override), eigene Typen zusätzlich löschbar.
export function BlockTypeManager({
  defs, onPersist, onClose, zClass, header,
}: {
  defs: BlockTypeDef[];
  onPersist: (def: BlockTypeDef) => void;
  onClose: () => void;
  /** Its layer: one above the „Zeitblöcke" page it is opened from (5812). */
  zClass: string;
  /** The one app header's account menu (0.1.1). */
  header: { onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void };
}) {
  const { t } = useTranslation();
  // null = Liste; "__new__" = neuer Typ; sonst = ID des bearbeiteten Typs.
  const [editingId, setEditingId] = useState<string | null>(null);
  // 7073: the own type whose bin was tapped — the page's bar asks for it.
  const [askingId, setAskingId] = useState<string | null>(null);
  const asking = askingId === null ? undefined : defs.find((d) => d.id === askingId && !d.builtin);
  // Gone meanwhile (another own device deleted it): the question goes for good.
  if (askingId !== null && !asking) setAskingId(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("briefcase");
  const [color, setColor] = useState("blue");
  const [locksPriority, setLocksPriority] = useState(false);
  // Die 32 Symbole als Menge für die Symbol-Auswahl (0.1.47) — der lesbare
  // Name kommt vom Aufrufer, nicht vom Baustein.
  const iconOptions = useMemo(
    () => BLOCK_TYPE_ICON_KEYS.map((key) => ({
      key,
      icon: blockTypeIconComponent(key),
      label: t(BLOCK_TYPE_ICON_NAME_KEYS[key]),
    })),
    [t],
  );

  const startNew = () => {
    setEditingId("__new__"); setName(""); setIcon("briefcase"); setColor("blue"); setLocksPriority(false);
  };
  const startEdit = (d: BlockTypeDef) => {
    setAskingId(null);
    setEditingId(d.id);
    setName(d.name ?? (d.i18nKey ? t(d.i18nKey) : ""));
    setIcon(d.icon);
    setColor(d.color ?? "blue");
    setLocksPriority(!!d.locksPriority);
  };

  const save = () => {
    const trimmed = name.trim();
    if (editingId === "__new__") {
      if (!trimmed) return;
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      onPersist({ id, name: trimmed, builtin: false, icon, color, locksPriority, availability: 'context' });
    } else if (editingId) {
      const base = defs.find((d) => d.id === editingId);
      const isBuiltin = !!base?.builtin;
      if (!isBuiltin && !trimmed) return;
      const def: BlockTypeDef = {
        id: editingId,
        builtin: isBuiltin,
        icon,
        color,
        locksPriority,
        availability: base?.availability ?? 'context',
        i18nKey: base?.i18nKey,
      };
      // Bei eingebauten Typen nur einen Namens-Override setzen, wenn der Nutzer
      // den angezeigten Namen wirklich geändert hat (sonst bleibt die Übersetzung).
      if (isBuiltin) {
        if (trimmed && base?.i18nKey && trimmed !== t(base.i18nKey)) def.name = trimmed;
      } else {
        def.name = trimmed;
      }
      onPersist(def);
    }
    setEditingId(null);
  };

  const remove = (d: BlockTypeDef) => {
    onPersist({ id: d.id, builtin: false, icon: d.icon, deleted: true });
    setAskingId(null);
  };

  const CurrentIcon = blockTypeIconComponent(icon);

  // 5812 (0.1.124 „The page pattern"): „Typen verwalten" is a page of its
  // own over „Zeitblöcke" — the one header (back closes; while a type is
  // edited, back returns to the list), the head „Deine Typen" over one card
  // with a row per type, „+ Neuer Typ" the main action in the bottom bar.
  // A type being edited stands in one card under its head, „Abbrechen" ·
  // „Speichern" in the bar. Before 5812 a CenteredDialog.
  const heading = (text: string) => (
    <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{text}</h3>
  );
  const editedDef = editingId && editingId !== "__new__" ? defs.find((d) => d.id === editingId) : undefined;
  return createPortal(
    <div className={`inset-visible ${zClass} flex flex-col bg-background text-fg font-sans safe-edges`} data-block-type-page="">
      <AppHeader
        title={t('calendar.manageTypes')}
        onBack={editingId === null ? onClose : () => setEditingId(null)}
        onOpenProfile={header.onOpenProfile}
        onOpenQRCode={header.onOpenQRCode}
        onOpenSettings={header.onOpenSettings}
        onOpenHelp={header.onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
      <section className="max-w-lg mx-auto">
      {editingId === null ? (
        <>
          {heading(t('calendar.typesYours'))}
          <div className="bg-surface rounded-2xl border border-line divide-y divide-line">
          {defs.map((d) => {
            const Glyph = blockTypeIconComponent(d.icon);
            return (
              <div key={d.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="text-fg-muted shrink-0"><Glyph size={16} aria-hidden="true" /></span>
                <span className="flex-1 min-w-0 truncate text-sm text-fg">{blockTypeLabel(d, t)}</span>
                {d.locksPriority && (
                  <span className="text-[10px] text-warning shrink-0" title={t('calendar.typeLocksPriorityHint')}>{t('calendar.typeLocksPriorityShort')}</span>
                )}
                <Button variant="ghost" size="icon" onClick={() => startEdit(d)} aria-label={t('common.edit')}>
                  <PenLine size={14} aria-hidden="true" />
                </Button>
                {!d.builtin && (
                  <Button variant="ghost" size="icon" onClick={() => setAskingId(d.id)} aria-label={t('common.delete')} className="hover:text-danger focus-visible:ring-danger">
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                )}
              </div>
            );
          })}
          </div>
        </>
      ) : (
        <>
        {heading(editedDef ? blockTypeLabel(editedDef, t) : t('calendar.addType'))}
        <div className="bg-surface rounded-2xl border border-line p-3 space-y-4">
          {/* Name. Das gewählte Symbol sass vorher IM Feld (absolut positioniert
              über einem `ps-8`-Innenabstand); das Eingabefeld (0.1.37) hat dafür
              keinen Platz und nimmt von aussen auch keinen — es steht jetzt
              daneben und zeigt weiterhin, welches Symbol gerade gewählt ist. */}
          <div className="flex items-end gap-2">
            <span className="text-fg-muted shrink-0 min-h-[44px] flex items-center">
              <CurrentIcon size={16} aria-hidden="true" />
            </span>
            <TextField
              label={t('calendar.typeName')}
              value={name}
              onChange={setName}
              placeholder={t('calendar.typeNamePlaceholder')}
              className="flex-1 min-w-0"
            />
          </div>

          {/* Icon-Auswahl */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.typeIcon')}</label>
            {/* Symbol-Auswahl (0.1.47). Das Raster fließt, darum keine feste
                Spaltenzahl mehr: die frühere `grid-cols-8` drückte die Kacheln
                auf einem schmalen Schirm unter 44 px. */}
            <div className="max-h-40 overflow-y-auto p-1">
              <IconPicker
                options={iconOptions}
                value={icon}
                onChange={setIcon}
                ariaLabel={t('calendar.typeIcon')}
              />
            </div>
          </div>

          {/* Farbe */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <EventColorField
              value={color}
              onChange={setColor}
              previewTitle={name.trim() || t('calendar.blockType')}
              ariaLabel={t('calendar.colorPickerTitle')}
            />
          </div>

          {/* Vorrang */}
          <div className="border-t border-line pt-3">
            <div className="flex items-center justify-between gap-3">
              <label className="text-sm text-fg-muted">{t('calendar.typeLocksPriority')}</label>
              <Toggle checked={locksPriority} onChange={setLocksPriority} aria-label={t('calendar.typeLocksPriority')} />
            </div>
            <p className="text-xs text-fg-muted mt-1">{t('calendar.typeLocksPriorityHint')}</p>
          </div>

        </div>
        </>
      )}
      </section>
      </div>
      {asking ? (
        // 7073 (0.1.124, 0.1.8): deleting asks twice in the bar. `key`: the
        // bin of another row starts the question again at stage 1.
        <PageDeleteQuestion
          key={asking.id}
          title={t('cooking.deleteConfirm', { name: blockTypeLabel(asking, t) })}
          onCancel={() => setAskingId(null)}
          onConfirm={() => remove(asking)}
        />
      ) : (
      <PageBar>
        {editingId === null ? (
          <Button block className="font-bold" onClick={startNew}>
            <Plus size={16} aria-hidden="true" /> {t('calendar.addType')}
          </Button>
        ) : (
          <>
            <Button variant="secondary" block onClick={() => setEditingId(null)}>{t('common.cancel')}</Button>
            <Button block className="font-bold" onClick={save} disabled={editingId === "__new__" && !name.trim()}>
              <Check size={16} aria-hidden="true" /> {t('common.save')}
            </Button>
          </>
        )}
      </PageBar>
      )}
    </div>,
    document.body,
  );
}

const noopHeader = () => {};

export function TimeBlockEditor({
  blocks, onSave, onClose, layer, startAdding = false,
  onOpenProfile = noopHeader, onOpenQRCode = noopHeader, onOpenSettings = noopHeader, onOpenHelp,
}: {
  blocks: TimeBlock[];
  onSave: (blocks: TimeBlock[]) => void;
  onClose: () => void;
  /** Open straight into „Zeitblock hinzufügen" (Settings → Alltag → Wochenansicht). */
  startAdding?: boolean;
  /** `stacked`, wenn der Editor aus einem anderen Dialog heraus aufgeht (5.39). */
  layer?: Layer;
  /** The one app header's account menu (0.1.1) — a page of its own since 5812. */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
}) {
  // 5812: opened from „Zeitblock hinzufügen" elsewhere, the page stands scrolled to its add card.
  const addRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (startAdding) addRef.current?.scrollIntoView({ block: "start" });
  }, [startAdding]);
  const { t } = useTranslation();
  const WEEKDAYS_SHORT = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  // Vollnamen für die Sprachausgabe: auf der Pille steht „Mo", vorgelesen wird
  // „Montag" (0.1.38 `shortLabel`).
  const WEEKDAYS_FULL_ADD = t('calendar.weekdaysFull', { returnObjects: true }) as string[];
  // Keine eigene Kopie (3192): jede Änderung wird sofort gespeichert, und
  // `blocks` folgt dem Speicher — auch dem, was ein anderes Gerät schickt.
  // Eine beim Öffnen gezogene Kopie schriebe fremde Änderungen wieder weg.
  const editing = blocks;
  // 7073: the block whose bin was tapped — the page's bar asks for it.
  const [askingId, setAskingId] = useState<string | null>(null);
  const asking = askingId === null ? undefined : editing.find((b) => b.id === askingId);
  // Gone meanwhile (another own device deleted it): the question goes for good.
  if (askingId !== null && !asking) setAskingId(null);

  // Block-Typ-Katalog (eigene Typen + Overrides), lokal + P2P-synchronisiert.
  const [blockTypeCatalog, setBlockTypeCatalog] = useState<BlockTypeDef[]>(loadBlockTypeCatalog);
  const [showTypeManager, setShowTypeManager] = useState(false);
  const blockTypeDefs = useMemo(() => resolveBlockTypes(blockTypeCatalog), [blockTypeCatalog]);
  useEffect(() => {
    const refresh = () => setBlockTypeCatalog(loadBlockTypeCatalog());
    window.addEventListener('aregoland-calendar-block-types-changed', refresh);
    return () => window.removeEventListener('aregoland-calendar-block-types-changed', refresh);
  }, []);
  // Einen Typ speichern (add/update/tombstone) — stempeln, lokal sichern, broadcasten.
  const persistBlockType = useCallback((def: BlockTypeDef) => {
    const stamped: BlockTypeDef = { ...def, updatedAt: new Date().toISOString() };
    const next = loadBlockTypeCatalog();
    const idx = next.findIndex((d) => d.id === stamped.id);
    if (idx >= 0) next[idx] = stamped; else next.push(stamped);
    saveBlockTypeCatalog(next);
    setBlockTypeCatalog(next);
    broadcastBlockTypeUpsert(stamped);
  }, []);

  // New block form state
  const [addName, setAddName] = useState("");
  const [addDays, setAddDays] = useState<number[]>([]);
  const [addStart, setAddStart] = useState("09:00");
  const [addEnd, setAddEnd] = useState("17:00");
  const [addInterruptible, setAddInterruptible] = useState(false);
  const [addBufferBefore, setAddBufferBefore] = useState("");
  const [addBufferBeforeName, setAddBufferBeforeName] = useState("");
  const [addBufferAfter, setAddBufferAfter] = useState("");
  const [addBufferAfterName, setAddBufferAfterName] = useState("");
  const [addDnd, setAddDnd] = useState<DoNotDisturbSettings>({ enabled: false, allowedContacts: [], notificationMode: 'silent' });
  const [addShowDnd, setAddShowDnd] = useState(false);
  const [addShowReminders, setAddShowReminders] = useState(false);
  const [addReminders, setAddReminders] = useState<TimeBlockReminder[]>([]);
  const [addShowBuffer, setAddShowBuffer] = useState(false);
  const [addShowInterruptible, setAddShowInterruptible] = useState(false);
  const [addShowVacation, setAddShowVacation] = useState(false);
  const [addExceptions, setAddExceptions] = useState<TimeBlockException[]>([]);
  // In der Urlaubs-Box der Anlege-Form erzeugte Ersatz-Blöcke (5.10.3) — sie
  // werden zusammen mit dem neuen Block gespeichert.
  const [addPendingBlocks, setAddPendingBlocks] = useState<TimeBlock[]>([]);
  const [addColor, setAddColor] = useState("blue");
  const [addBlockType, setAddBlockType] = useState<string>('work');

  // Maus/Stift greifen nach 5 px Weg; die Tastatur-Bedienung steckt fest in
  // `SortableList` (Griff fokussieren, Leertaste greift, Pfeile verschieben).
  const blockDragActivation = { distance: 5 };


  // Wie beim Bearbeiten: Ende muss nach dem Beginn liegen (kein Lauf über Mitternacht).
  const addWindowValid = isBlockWindowValid(addStart, addEnd);
  const addExceptionsValid = exceptionsValid(addExceptions);

  const addBlock = () => {
    if (!addName.trim() || addDays.length === 0 || !addWindowValid || !addExceptionsValid) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newBlock: TimeBlock = {
      id,
      name: addName.trim(),
      daysOfWeek: [...addDays].sort((a, b) => a - b),
      startTime: addStart,
      endTime: addEnd,
      isInterruptible: addInterruptible,
      blockType: addBlockType,
      priority: editing.length,
      bufferBefore: addBufferBefore ? { minutes: parseInt(addBufferBefore), name: addBufferBeforeName.trim() || undefined } : undefined,
      bufferAfter: addBufferAfter ? { minutes: parseInt(addBufferAfter), name: addBufferAfterName.trim() || undefined } : undefined,
      doNotDisturb: addDnd.enabled ? addDnd : undefined,
      reminders: addReminders.length > 0 ? addReminders : undefined,
      exceptions: addExceptions.length > 0 ? addExceptions : undefined,
      color: addColor,
    };
    // Die hier angelegten Ersatz-Blöcke gehen im selben Zug mit — sonst zeigt
    // die Ausnahme auf einen Block, den es nicht gibt.
    const next = [
      ...editing,
      newBlock,
      ...addPendingBlocks.map((b, i) => ({ ...b, priority: editing.length + 1 + i })),
    ];
    onSave(next);
    setAddName(""); setAddDays([]); setAddStart("09:00"); setAddEnd("17:00");
    setAddInterruptible(false); setAddBufferBefore(""); setAddBufferBeforeName("");
    setAddBufferAfter(""); setAddBufferAfterName("");
    setAddDnd({ enabled: false, allowedContacts: [], notificationMode: 'silent' });
    setAddShowDnd(false); setAddReminders([]); setAddExceptions([]); setAddShowBuffer(false);
    setAddShowInterruptible(false); setAddShowVacation(false); setAddColor("blue"); setAddBlockType('work');
    setAddPendingBlocks([]);
  };

  // Jede bestätigte Änderung (Block-Speichern, Hinzufügen, Entfernen, Umsortieren)
  // wird sofort persistiert — es gibt keinen separaten „Speichern"-Knopf mehr, der
  // nichts tut. Auch keinen Fuß-Knopf: der hervorgehobene Knopf ist die Haupt-Aktion
  // (0.1.8), und Schließen ist keine. Verlassen wird über X, Zurück, Esc, Klick daneben.
  const updateBlock = (updated: TimeBlock, created: TimeBlock[] = []) => {
    const base = editing.map((b) => b.id === updated.id ? updated : b);
    const next = [...base, ...created.map((b, i) => ({ ...b, priority: base.length + i }))];
    onSave(next);
  };

  const removeBlock = (id: string) => {
    // Der gelöschte Block darf nirgends mehr als Ersatz stehen (5.10.3) —
    // sonst bliebe ein toter Verweis liegen. Die Anzeige verträgt ihn zwar
    // (sie fällt auf „Block fällt aus" zurück), aber die Daten sollen sauber
    // bleiben. Löscht ein ANDERES Gerät den Block, greift nur der Rückfall.
    const next = stripSubstituteRefs(editing.filter((b) => b.id !== id), id);
    setAskingId(null);
    onSave(next);
  };

  const handleReorder = (from: number, to: number) => {
    const next = moveItem(editing, from, to);
    onSave(next);
  };


  // 5812 (0.1.124): the add form is the page's second card „Zeitblock
  // hinzufügen" — always open, its parts split by lines; its action
  // „+ Zeitblock hinzufügen" stands in the page's bottom bar.
  const addValid = !!addName.trim() && addDays.length > 0 && addWindowValid && addExceptionsValid;
  const addBlockForm = (
        <div className="bg-surface rounded-2xl border border-line divide-y divide-line [&>*]:p-3">
          {/* Name */}
          <div>
            <TextField
              label={t('calendar.blockName')}
              value={addName}
              onChange={setAddName}
              placeholder={t('calendar.blockNamePlaceholder')}
            />
          </div>

          {/* Block-Typ */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-fg-muted block">{t('calendar.blockType')}</label>
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowTypeManager(true)} className="text-xs font-medium">
                <Settings size={12} aria-hidden="true" /> {t('calendar.manageTypes')}
              </Button>
            </div>
            <SelectField
              ariaLabel={t('calendar.blockType')}
              value={blockTypeDefs.some((d) => d.id === addBlockType) ? addBlockType : ""}
              onChange={(id) => {
                setAddBlockType(id);
                const def = blockTypeDefs.find((d) => d.id === id);
                if (def?.color) setAddColor(def.color);
              }}
              options={[
                ...(blockTypeDefs.some((d) => d.id === addBlockType)
                  ? []
                  : [{
                      value: "",
                      label: blockTypeLabel(getBlockTypeDef(addBlockType), t),
                      disabled: true,
                      icon: <BlockTypeGlyph typeId={addBlockType} defs={blockTypeDefs} size={14} />,
                    }]),
                ...blockTypeDefs.map((d) => ({
                  value: d.id,
                  label: blockTypeLabel(d, t),
                  icon: <BlockTypeGlyph typeId={d.id} defs={blockTypeDefs} size={14} />,
                })),
              ]}
            />
          </div>

          {/* Color picker */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <EventColorField
              value={addColor}
              onChange={setAddColor}
              previewTitle={addName.trim() || t('day.taskCard.timeBlock')}
              ariaLabel={t('calendar.colorPickerTitle')}
            />
          </div>

          {/* Wochentage — mehrere aus einer festen Menge (0.1.38). */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.days')}</label>
            <MultiSelect<number>
              ariaLabel={t('calendar.days')}
              form="pills"
              value={addDays}
              onChange={(next) => setAddDays([...next].sort((a, b) => a - b))}
              options={WEEKDAY_INDICES.map((i) => ({
                value: i,
                label: WEEKDAYS_FULL_ADD[i] ?? WEEKDAYS_SHORT[i],
                shortLabel: WEEKDAYS_SHORT[i],
              }))}
              summary={t('calendar.daysWhichSummary', { count: addDays.length, total: WEEKDAY_INDICES.length })}
            />
          </div>

          {/* Time range */}
          <div className="grid grid-cols-2 gap-2">
            <TextField form="time" label={t('calendar.from')} value={addStart} onChange={setAddStart} />
            <TextField form="time" label={t('calendar.to')} value={addEnd} onChange={setAddEnd}
              error={addWindowValid ? undefined : t('calendar.blockEndBeforeStart')} />
          </div>

          {/* Puffer — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.bufferPill')}
            summary={addBufferBefore || addBufferAfter
              ? [addBufferBefore && `${addBufferBefore} Min ${t('calendar.bufferBeforeShort')}`, addBufferAfter && `${addBufferAfter} Min ${t('calendar.bufferAfterShort')}`].filter(Boolean).join(", ")
              : t('calendar.bufferNone')}
            isOpen={addShowBuffer}
            onToggle={() => setAddShowBuffer(!addShowBuffer)}
            leading={<Timer size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferBefore')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferBefore')}
                      unit="min"
                      min={0}
                      value={addBufferBefore === "" ? null : Number(addBufferBefore)}
                      onChange={(raw) => setAddBufferBefore(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={addBufferBeforeName}
                    onChange={setAddBufferBeforeName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferAfter')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferAfter')}
                      unit="min"
                      min={0}
                      value={addBufferAfter === "" ? null : Number(addBufferAfter)}
                      onChange={(raw) => setAddBufferAfter(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={addBufferAfterName}
                    onChange={setAddBufferAfterName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
              </div>
          </CollapsibleSection>

          {/* Unterbrechbar — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.interruptiblePill')}
            summary={addInterruptible ? t('calendar.interruptibleYesPill') : t('calendar.interruptibleNoPill')}
            isOpen={addShowInterruptible}
            onToggle={() => setAddShowInterruptible(!addShowInterruptible)}
            leading={<Clock size={14} aria-hidden="true" />}
          >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={addInterruptible} onChange={setAddInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
              </div>
          </CollapsibleSection>

          {/* Urlaub / Auszeit — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.vacationPill')}
            summary={addExceptions.length > 0 ? String(addExceptions.length) : undefined}
            isOpen={addShowVacation || !addExceptionsValid}
            onToggle={() => setAddShowVacation(!addShowVacation)}
            leading={<Palmtree size={14} aria-hidden="true" />}
          >
              <VacationSection
                exceptions={addExceptions}
                onChange={setAddExceptions}
                selectableBlocks={[...editing, ...addPendingBlocks]}
                blockTypeDefs={blockTypeDefs}
                onCreateBlock={(draft) => {
                  const created = buildSubstituteBlock(draft, addStart, addEnd);
                  setAddPendingBlocks((prev) => [...prev, created]);
                  return created.id;
                }}
              />
          </CollapsibleSection>

          {/* Do Not Disturb — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.dndLabel')}
            summary={addDnd.enabled ? t('calendar.dndActive') : t('calendar.dndOff')}
            isOpen={addShowDnd}
            onToggle={() => setAddShowDnd(!addShowDnd)}
            leading={addDnd.enabled ? <BellOff size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          >
              <div className="flex items-center justify-between">
                <label className="text-sm text-fg-muted">{t('calendar.dndLabel')}</label>
                <Toggle checked={addDnd.enabled} onChange={(enabled) => setAddDnd(prev => ({ ...prev, enabled }))} aria-label={t('calendar.dndLabel')} />
              </div>
              {addDnd.enabled && <DndSettingsForm dnd={addDnd} onChange={setAddDnd} />}
          </CollapsibleSection>

          {/* Erinnerungen — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.reminder')}
            summary={tbReminderSummary(addReminders, t)}
            isOpen={addShowReminders}
            onToggle={() => setAddShowReminders(!addShowReminders)}
            leading={<Bell size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                {addReminders.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField<TimeBlockReminder['preset']>
                      value={r.preset}
                      onChange={(preset) => {
                        const next = [...addReminders];
                        next[idx] = preset === 'custom' && !r.customMinutes ? { ...r, preset, customMinutes: 15 } : { ...r, preset };
                        setAddReminders(next);
                      }}
                      ariaLabel={t('calendar.reminder')}
                      className="flex-1"
                      options={[
                        { value: '5min', label: t('calendar.tbRem5min') },
                        { value: '10min', label: t('calendar.rem10min') },
                        { value: '30min', label: t('calendar.rem30min') },
                        { value: '1h', label: t('calendar.rem1h') },
                        { value: 'custom', label: t('calendar.remCustom') },
                      ]}
                    />
                    {r.preset === 'custom' && (
                      <NumberField
                        ariaLabel={t('calendar.reminderCustomValue')}
                        min={1}
                        value={r.customMinutes ?? 15}
                        onChange={(raw) => {
                          const next = [...addReminders];
                          next[idx] = { ...r, customMinutes: Math.max(1, Math.round(raw ?? 15)) };
                          setAddReminders(next);
                        }}
                        className="w-24 shrink-0"
                      />
                    )}
                    <Button variant="ghost" size="icon"
                      onClick={() => setAddReminders(prev => prev.filter((_, i) => i !== idx))}
                      aria-label={t('common.delete')}>
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button
                  onClick={() => setAddReminders(prev => [...prev, { preset: '10min' }])}
                  variant="ghost"
                  size="sm"
                  className="text-xs font-medium"
                >
                  + {t('calendar.bdAddReminder')}
                </Button>
              </div>
          </CollapsibleSection>

        </div>
  );

  // 5812 (0.1.124 „The page pattern"): „Zeitblöcke" is a page of its own —
  // the one header (back closes), the heading „Deine Zeitblöcke" over the list
  // (each block is its own coloured card, so no card around them), the heading
  // „Zeitblock hinzufügen" over the add form, its action fixed in the bottom
  // bar. Before 5812 an EntityManagerSheet. Over a page or sheet it came from
  // (`layer="stacked"`) it stands one layer higher.
  const heading = (text: string) => (
    <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{text}</h3>
  );
  return createPortal(
    <div className={`inset-visible ${layer === 'stacked' ? 'z-[60]' : 'z-40'} flex flex-col bg-background text-fg font-sans safe-edges`} data-time-block-page="">
      <AppHeader
        title={t('calendar.timeBlocks')}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-6">
          <section>
            {heading(t('calendar.timeBlocksYours'))}
            {editing.length === 0 ? (
              <div className="bg-surface rounded-2xl border border-line">
                <p className="p-3 text-sm text-fg-muted text-center py-4">{t('calendar.noTimeBlocks')}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <SortableList items={editing.map((b) => b.id)} onReorder={handleReorder} activation={blockDragActivation}>
                  {editing.map((b, i) => (
                    <SortableBlockItem key={b.id} block={b} index={i} weekdays={WEEKDAYS_SHORT} weekdaysFull={WEEKDAYS_FULL_ADD} weekdayIndices={WEEKDAY_INDICES} onRemove={setAskingId} onUpdate={updateBlock}
                      blockTypeDefs={blockTypeDefs} onManageTypes={() => setShowTypeManager(true)} allBlocks={editing} />
                  ))}
                </SortableList>
                <p className="text-xs text-fg-muted text-center px-2">{t('calendar.priorityHint')}</p>
              </div>
            )}
          </section>
          <section ref={addRef}>
            {heading(t('calendar.addTimeBlock'))}
            {addBlockForm}
          </section>
        </div>
      </div>
      {asking ? (
        // 7073 (0.1.124, 0.1.8): deleting asks twice in the bar. `key`: the
        // bin of another row starts the question again at stage 1.
        <PageDeleteQuestion
          key={asking.id}
          title={t('cooking.deleteConfirm', { name: asking.name })}
          onCancel={() => setAskingId(null)}
          onConfirm={() => removeBlock(asking.id)}
        />
      ) : (
        <PageBar>
          <Button block className="font-bold" onClick={addBlock} disabled={!addValid}>
            <Plus size={16} aria-hidden="true" /> {t('calendar.addTimeBlock')}
          </Button>
        </PageBar>
      )}
      {showTypeManager && (
        <BlockTypeManager
          defs={blockTypeDefs}
          onPersist={persistBlockType}
          onClose={() => setShowTypeManager(false)}
          zClass={layer === 'stacked' ? 'z-[61]' : 'z-[41]'}
          header={{ onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }}
        />
      )}
    </div>,
    document.body,
  );
}

