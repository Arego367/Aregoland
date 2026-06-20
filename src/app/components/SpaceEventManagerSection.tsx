import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar as CalendarIcon, Home } from "lucide-react";
import Button from "./Button";
import { EntityManagerRow } from "./EntityManagerSheet";

// ── SpaceEventManagerSection ────────────────────────────────────────────────
//
// Inline-Sektion für den Termine-Tab im Räume-Screen (1159b). Folgt dem
// Manager-Pattern aus 5.43 (`EntityManagerRow` + gestrichelter Add-Button +
// zweistufiger Trash + Akkordeon-Aufklapp), nutzt aber **keine** Sheet-Hülle —
// die Sektion lebt direkt im Tab-Body (ohne Modal-Overlay), analog zu
// `RoomTaskManagerSection`.
//
// Datenmodell: arbeitet auf den vorhandenen `SpacePost`-Einträgen mit
// `badge === "event"`. Kein neues Datenmodell — Storage und Layer-Bridge
// laufen weiter über `aregoland_spaces` und das Layer-System aus 5.8.

export type SpaceEventBadge = "announcement" | "news" | "event";
export type SpaceRoleLite = "founder" | "admin" | "guest" | string;

export interface SpaceEventLite {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: SpaceRoleLite;
  title: string;
  text: string;
  badge: SpaceEventBadge;
  pinned: boolean;
  upvotes: string[];
  comments: unknown[];
  createdAt: string;
  // 1171a: Vorraum-Flag — Gäste sehen den Termin nur bei `public: true`.
  public?: boolean;
  eventDate?: string;
  eventTime?: string;
  eventLocation?: string;
  rsvp?: Record<string, "yes" | "no" | "maybe">;
}

export interface SpaceEventInput {
  title: string;
  description: string;
  eventDate: string;
  eventTime: string;
  eventLocation: string;
  // 1171a: Vorraum-Flag aus dem Formular durchreichen.
  public?: boolean;
}

export interface SpaceEventManagerSectionProps {
  events: SpaceEventLite[];
  canCreate: boolean;
  // 229b: Pro-Termin-Entscheidung, ob der aktuelle Nutzer ihn bearbeiten/löschen
  // darf (founder/admin/createEvents oder Ersteller). Bestimmt, ob die Zeile das
  // Edit-Formular + den Papierkorb zeigt oder eine Read-only-Ansicht.
  canManageEvent: (event: SpaceEventLite) => boolean;
  onAddEvent: (input: SpaceEventInput) => void;
  onUpdateEvent: (postId: string, input: SpaceEventInput) => void;
  onDeleteEvent: (postId: string) => void;
}

interface FormState {
  title: string;
  description: string;
  eventDate: string;
  eventTime: string;
  eventLocation: string;
  // 1171a: Vorraum-Flag im lokalen Form-State.
  public: boolean;
}

const EMPTY_FORM: FormState = {
  title: "",
  description: "",
  eventDate: "",
  eventTime: "",
  eventLocation: "",
  public: false,
};

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function eventSortKey(ev: SpaceEventLite): string {
  return `${ev.eventDate ?? ""}T${ev.eventTime ?? "00:00"}`;
}

export default function SpaceEventManagerSection({
  events,
  canCreate,
  canManageEvent,
  onAddEvent,
  onUpdateEvent,
  onDeleteEvent,
}: SpaceEventManagerSectionProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || "de";

  const [filter, setFilter] = useState<"upcoming" | "all">("upcoming");
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState<FormState>(EMPTY_FORM);

  const today = todayStr();

  const visibleEvents = useMemo(() => {
    const list = filter === "all"
      ? events
      : events.filter((ev) => (ev.eventDate ?? "") >= today);
    return [...list].sort((a, b) => eventSortKey(a).localeCompare(eventSortKey(b)));
  }, [events, filter, today]);

  const upcomingCount = useMemo(
    () => events.filter((ev) => (ev.eventDate ?? "") >= today).length,
    [events, today],
  );

  const formatDate = useCallback(
    (iso: string | undefined) => {
      if (!iso) return "";
      try {
        return new Date(iso + "T00:00:00").toLocaleDateString(locale, {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
      } catch {
        return iso;
      }
    },
    [locale],
  );

  return (
    <div className="space-y-3">
      {/* Header mit Counter */}
      <div className="px-1 text-xs text-gray-400 font-medium">
        {t("spaces.events.counter", {
          upcoming: upcomingCount,
          total: events.length,
        })}
      </div>

      {/* Layer-Hinweis (5.8) */}
      <div className="px-1 text-[11px] text-gray-500">
        {t("spaces.events.layerHint")}
      </div>

      {/* Filter-Pille */}
      <div className="flex gap-2">
        {(["upcoming", "all"] as const).map((opt) => (
          <button
            key={opt}
            onClick={() => setFilter(opt)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
              filter === opt
                ? "bg-blue-600 text-white"
                : "bg-gray-800 text-gray-400 hover:text-white"
            }`}
          >
            {t(
              opt === "upcoming"
                ? "spaces.events.filterUpcoming"
                : "spaces.events.filterAll",
            )}
          </button>
        ))}
      </div>

      {/* Liste */}
      <div className="space-y-2">
        {visibleEvents.length === 0 && (
          <div className="text-center text-sm text-gray-500 py-6">
            {t("spaces.events.empty")}
          </div>
        )}
        {visibleEvents.map((ev) => (
          <SpaceEventRow
            key={ev.id}
            event={ev}
            canManage={canManageEvent(ev)}
            formatDate={formatDate}
            onSave={(input) => onUpdateEvent(ev.id, input)}
            onDelete={() => onDeleteEvent(ev.id)}
          />
        ))}
      </div>

      {/* + Termin (nur für Berechtigte) */}
      {canCreate && !showAddForm && (
        <button
          onClick={() => {
            setAddForm({ ...EMPTY_FORM, eventDate: today });
            setShowAddForm(true);
          }}
          className="w-full min-h-[44px] py-3 rounded-2xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          + {t("spaces.events.add")}
        </button>
      )}
      {canCreate && showAddForm && (
        <div className="rounded-2xl border border-gray-700 bg-gray-800/50 p-4 space-y-3">
          <SpaceEventFormFields form={addForm} onChange={setAddForm} />
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                if (!addForm.title.trim() || !addForm.eventDate) return;
                onAddEvent({
                  title: addForm.title.trim(),
                  description: addForm.description.trim(),
                  eventDate: addForm.eventDate,
                  eventTime: addForm.eventTime,
                  eventLocation: addForm.eventLocation.trim(),
                  public: addForm.public,
                });
                setAddForm(EMPTY_FORM);
                setShowAddForm(false);
              }}
              disabled={!addForm.title.trim() || !addForm.eventDate}
              className="flex-1"
            >
              {t("spaces.events.save")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setAddForm(EMPTY_FORM);
                setShowAddForm(false);
              }}
              className="bg-gray-700 hover:bg-gray-600 text-gray-200"
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── SpaceEventRow ───────────────────────────────────────────────────────────

interface SpaceEventRowProps {
  event: SpaceEventLite;
  // 229b: true → Edit-Formular + Papierkorb; false → Read-only-Ansicht.
  canManage: boolean;
  formatDate: (iso: string | undefined) => string;
  onSave: (input: SpaceEventInput) => void;
  onDelete: () => void;
}

function SpaceEventRow({ event, canManage, formatDate, onSave, onDelete }: SpaceEventRowProps) {
  const { t } = useTranslation();

  const [form, setForm] = useState<FormState>({
    title: event.title,
    description: event.text ?? "",
    eventDate: event.eventDate ?? "",
    eventTime: event.eventTime ?? "",
    eventLocation: event.eventLocation ?? "",
    public: event.public ?? false,
  });

  // Sync down when external changes arrive (z.B. via P2P-Sync der Spaces).
  // Wir lassen das eingebettete Form vom übergebenen `event` getrieben werden,
  // bauen aber lokalen State für laufende Edits.
  // Beim Tausch der `event`-Prop wird ein Reset durchgeführt:
  const eventKey = `${event.id}|${event.title}|${event.eventDate}|${event.eventTime}|${event.eventLocation}|${event.text}|${event.public ? 1 : 0}`;
  const [seenKey, setSeenKey] = useState(eventKey);
  if (seenKey !== eventKey) {
    setSeenKey(eventKey);
    setForm({
      title: event.title,
      description: event.text ?? "",
      eventDate: event.eventDate ?? "",
      eventTime: event.eventTime ?? "",
      eventLocation: event.eventLocation ?? "",
      public: event.public ?? false,
    });
  }

  const dirty =
    form.title !== event.title ||
    (form.description ?? "") !== (event.text ?? "") ||
    (form.eventDate ?? "") !== (event.eventDate ?? "") ||
    (form.eventTime ?? "") !== (event.eventTime ?? "") ||
    (form.eventLocation ?? "") !== (event.eventLocation ?? "") ||
    (form.public ?? false) !== (event.public ?? false);

  const dateLabel = formatDate(event.eventDate);
  const timeLabel = event.eventTime ? ` · ${event.eventTime}` : "";

  const preview = (
    <div className="min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <CalendarIcon size={14} className="text-purple-300 shrink-0" aria-hidden="true" />
        <span className="text-sm font-bold truncate">{event.title}</span>
      </div>
      <div className="text-xs text-gray-400 truncate tabular-nums">
        {dateLabel}
        {timeLabel}
        {event.eventLocation ? ` · ${event.eventLocation}` : ""}
      </div>
    </div>
  );

  const expanded = canManage ? (
    <div className="space-y-3">
      <SpaceEventFormFields form={form} onChange={setForm} />
      <Button
        size="sm"
        onClick={() => {
          if (!form.title.trim() || !form.eventDate) return;
          onSave({
            title: form.title.trim(),
            description: form.description.trim(),
            eventDate: form.eventDate,
            eventTime: form.eventTime,
            eventLocation: form.eventLocation.trim(),
            public: form.public,
          });
        }}
        disabled={!form.title.trim() || !form.eventDate || !dirty}
        block
      >
        {t("spaces.events.save")}
      </Button>
    </div>
  ) : (
    <SpaceEventReadOnly event={event} formatDate={formatDate} />
  );

  return (
    // 229b: Papierkorb nur für Berechtigte — sonst kein onDelete, keine Trash-Aktion.
    <EntityManagerRow
      preview={preview}
      expandedContent={expanded}
      onDelete={canManage ? onDelete : undefined}
    />
  );
}

// ── SpaceEventReadOnly ──────────────────────────────────────────────────────
// 229b: Anzeige eines Termins ohne Bearbeiten/Löschen für Nicht-Berechtigte.

interface SpaceEventReadOnlyProps {
  event: SpaceEventLite;
  formatDate: (iso: string | undefined) => string;
}

function SpaceEventReadOnly({ event, formatDate }: SpaceEventReadOnlyProps) {
  const { t } = useTranslation();
  const dateLabel = formatDate(event.eventDate);
  const timeLabel = event.eventTime ? ` · ${event.eventTime}` : "";
  return (
    <div className="space-y-2 text-sm">
      {event.text?.trim() && (
        <p className="text-gray-200 whitespace-pre-wrap">{event.text}</p>
      )}
      <dl className="space-y-1 text-xs">
        <div className="flex gap-2">
          <dt className="text-gray-500">{t("spaces.events.fieldDate")}:</dt>
          <dd className="text-gray-200 tabular-nums">
            {dateLabel}
            {timeLabel}
          </dd>
        </div>
        {event.eventLocation && (
          <div className="flex gap-2">
            <dt className="text-gray-500">{t("spaces.events.fieldLocation")}:</dt>
            <dd className="text-gray-200">{event.eventLocation}</dd>
          </div>
        )}
      </dl>
      <p className="text-[11px] text-gray-500">{t("spaces.events.readOnlyHint")}</p>
    </div>
  );
}

// ── SpaceEventFormFields ────────────────────────────────────────────────────

interface SpaceEventFormFieldsProps {
  form: FormState;
  onChange: (form: FormState) => void;
}

function SpaceEventFormFields({ form, onChange }: SpaceEventFormFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <div>
        <label className="block text-[11px] text-gray-400 mb-1">
          {t("spaces.events.fieldTitle")}
        </label>
        <input aria-label={t("spaces.events.fieldTitlePlaceholder")}
          type="text"
          value={form.title}
          onChange={(e) => onChange({ ...form, title: e.target.value })}
          placeholder={t("spaces.events.fieldTitlePlaceholder")}
          className="w-full px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white placeholder:text-gray-600"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[11px] text-gray-400 mb-1">
            {t("spaces.events.fieldDate")}
          </label>
          <input aria-label={t("spaces.events.fieldDate")}
            type="date"
            value={form.eventDate}
            onChange={(e) => onChange({ ...form, eventDate: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-[11px] text-gray-400 mb-1">
            {t("spaces.events.fieldTime")}
          </label>
          <input aria-label={t("spaces.events.fieldTime")}
            type="time"
            value={form.eventTime}
            onChange={(e) => onChange({ ...form, eventTime: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white"
          />
        </div>
      </div>
      <div>
        <label className="block text-[11px] text-gray-400 mb-1 flex items-center gap-1">
          <Home size={12} className="text-gray-500" aria-hidden="true" />
          {t("spaces.events.fieldLocation")}
        </label>
        <input aria-label={t("spaces.events.fieldLocationPlaceholder")}
          type="text"
          value={form.eventLocation}
          onChange={(e) => onChange({ ...form, eventLocation: e.target.value })}
          placeholder={t("spaces.events.fieldLocationPlaceholder")}
          className="w-full px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white placeholder:text-gray-600"
        />
      </div>
      <div>
        <label className="block text-[11px] text-gray-400 mb-1">
          {t("spaces.events.fieldDescription")}
        </label>
        <textarea aria-label={t("spaces.events.fieldDescriptionPlaceholder")}
          value={form.description}
          onChange={(e) => onChange({ ...form, description: e.target.value })}
          placeholder={t("spaces.events.fieldDescriptionPlaceholder")}
          rows={2}
          className="w-full px-3 py-2 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white placeholder:text-gray-600 resize-none"
        />
      </div>
      {/* 1171a: Vorraum-Toggle */}
      <button
        type="button"
        role="switch"
        aria-checked={form.public}
        onClick={() => onChange({ ...form, public: !form.public })}
        className={`w-full min-h-[44px] flex items-center justify-between p-2.5 rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${form.public ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40" : "bg-gray-900/40 text-gray-400 hover:bg-gray-800/60"}`}
      >
        <span className="text-xs font-medium">{t('spaces.publicToggle')}</span>
        <span className={`w-9 h-5 rounded-full relative transition-colors shrink-0 ${form.public ? "bg-emerald-500" : "bg-gray-700"}`}>
          <span className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${form.public ? "translate-x-4 rtl:-translate-x-4" : "translate-x-0.5 rtl:-translate-x-0.5"}`} />
        </span>
      </button>
    </div>
  );
}
