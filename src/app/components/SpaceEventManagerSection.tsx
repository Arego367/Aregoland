import { useCallback, useMemo, useState } from "react";
import { todayLocal } from "@/app/lib/calendar-grid";
import { useTranslation } from "@/i18n/react";
import { Calendar as CalendarIcon, Globe } from "lucide-react";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import ChoicePills from "./ChoicePills";
import TextField from "./TextField";
import Badge from "./Badge";
import EventVisibilityChoice from "./EventVisibilityChoice";
import { eventVisibilityFlags, eventVisibilityOf } from "@/app/lib/event-visibility";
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
  // 3399: on the open web (house page, calendar subscription).
  webPublic?: boolean;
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
  // 3399: web flag, only together with `public`.
  webPublic?: boolean;
}

export interface SpaceEventManagerSectionProps {
  events: SpaceEventLite[];
  canCreate: boolean;
  // 3399: the „Öffentlich im Internet" card only in a public house.
  houseIsPublic: boolean;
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
  // 3399: web flag; true only together with `public`.
  webPublic: boolean;
}

const EMPTY_FORM: FormState = {
  title: "",
  description: "",
  eventDate: "",
  eventTime: "",
  eventLocation: "",
  public: false,
  webPublic: false,
};

function todayStr(): string {
  return todayLocal();
}

function eventSortKey(ev: SpaceEventLite): string {
  return `${ev.eventDate ?? ""}T${ev.eventTime ?? "00:00"}`;
}

export default function SpaceEventManagerSection({
  events,
  canCreate,
  houseIsPublic,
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
      <div className="px-1 text-xs text-fg-muted font-medium">
        {t("spaces.events.counter", {
          upcoming: upcomingCount,
          total: events.length,
        })}
      </div>

      {/* Layer-Hinweis (5.8) */}
      <div className="px-1 text-[11px] text-fg-muted">
        {t("spaces.events.layerHint")}
      </div>

      {/* Genau eine aus wenigen → Auswahl-Pillen (0.1.15). Vorher eine eigene
          Reihe, deren gewählte Pille die volle Akzent-Fläche trug: „ausgewählt"
          ist die weiche Tönung, und die kommt aus dem Baustein (0.1.7). */}
      <ChoicePills<"upcoming" | "all">
        options={[
          { value: "upcoming", label: t("spaces.events.filterUpcoming") },
          { value: "all", label: t("spaces.events.filterAll") },
        ]}
        value={filter}
        onChange={setFilter}
        ariaLabel={t("spaces.events.filterAria")}
      />

      {/* Liste */}
      <div className="space-y-2">
        {visibleEvents.length === 0 && (
          <div className="text-center text-sm text-fg-muted py-6">
            {t("spaces.events.empty")}
          </div>
        )}
        {visibleEvents.map((ev) => (
          <SpaceEventRow
            key={ev.id}
            event={ev}
            canManage={canManageEvent(ev)}
            houseIsPublic={houseIsPublic}
            formatDate={formatDate}
            onSave={(input) => onUpdateEvent(ev.id, input)}
            onDelete={() => onDeleteEvent(ev.id)}
          />
        ))}
      </div>

      {/* + Termin (nur für Berechtigte) */}
      {canCreate && !showAddForm && (
        <AddEntryButton
          label={t("spaces.events.add")}
          onClick={() => {
            setAddForm({ ...EMPTY_FORM, eventDate: today });
            setShowAddForm(true);
          }}
        />
      )}
      {canCreate && showAddForm && (
        <div className="rounded-2xl border border-line bg-surface p-4 space-y-3">
          <SpaceEventFormFields form={addForm} onChange={setAddForm} houseIsPublic={houseIsPublic} />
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
                  webPublic: addForm.webPublic,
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
              className="bg-surface-2 hover:bg-surface-2 text-fg-muted"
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
  houseIsPublic: boolean;
  formatDate: (iso: string | undefined) => string;
  onSave: (input: SpaceEventInput) => void;
  onDelete: () => void;
}

function SpaceEventRow({ event, canManage, houseIsPublic, formatDate, onSave, onDelete }: SpaceEventRowProps) {
  const { t } = useTranslation();

  const [form, setForm] = useState<FormState>({
    title: event.title,
    description: event.text ?? "",
    eventDate: event.eventDate ?? "",
    eventTime: event.eventTime ?? "",
    eventLocation: event.eventLocation ?? "",
    public: event.public ?? false,
    webPublic: event.public === true && event.webPublic === true,
  });

  // Sync down when external changes arrive (z.B. via P2P-Sync der Spaces).
  // Wir lassen das eingebettete Form vom übergebenen `event` getrieben werden,
  // bauen aber lokalen State für laufende Edits.
  // Beim Tausch der `event`-Prop wird ein Reset durchgeführt:
  const eventKey = `${event.id}|${event.title}|${event.eventDate}|${event.eventTime}|${event.eventLocation}|${event.text}|${event.public ? 1 : 0}|${event.webPublic ? 1 : 0}`;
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
      webPublic: event.public === true && event.webPublic === true,
    });
  }

  const dirty =
    form.title !== event.title ||
    (form.description ?? "") !== (event.text ?? "") ||
    (form.eventDate ?? "") !== (event.eventDate ?? "") ||
    (form.eventTime ?? "") !== (event.eventTime ?? "") ||
    (form.eventLocation ?? "") !== (event.eventLocation ?? "") ||
    (form.public ?? false) !== (event.public ?? false) ||
    form.webPublic !== (event.public === true && event.webPublic === true);

  const dateLabel = formatDate(event.eventDate);
  const timeLabel = event.eventTime ? ` · ${event.eventTime}` : "";

  const preview = (
    <div className="min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <CalendarIcon size={14} className="text-icon-violet shrink-0" aria-hidden="true" />
        <span className="text-sm font-bold truncate">{event.title}</span>
      </div>
      <div className="text-xs text-fg-muted truncate tabular-nums">
        {dateLabel}
        {timeLabel}
        {event.eventLocation ? ` · ${event.eventLocation}` : ""}
      </div>
      {/* 3399: its own line — next to the title it cut the title short. */}
      {houseIsPublic && event.public === true && event.webPublic === true && (
        <div className="mt-1">
          <Badge tone="accent" icon={Globe}>{t("spaces.events.onTheWeb")}</Badge>
        </div>
      )}
    </div>
  );

  const expanded = canManage ? (
    <div className="space-y-3">
      <SpaceEventFormFields form={form} onChange={setForm} houseIsPublic={houseIsPublic} />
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
            webPublic: form.webPublic,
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
      entryId={`haus-termin:${event.id}`}
      preview={preview}
      expandedContent={expanded}
      onDelete={canManage ? onDelete : undefined}
      deleteTitle={t("spaces.spaceEventDeleteTitle", { title: event.title })}
      deleteFinal={t("spaces.spaceEventDeleteFinal", { title: event.title })}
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
        <p className="text-fg-muted whitespace-pre-wrap">{event.text}</p>
      )}
      <dl className="space-y-1 text-xs">
        <div className="flex gap-2">
          <dt className="text-fg-muted">{t("spaces.events.fieldDate")}:</dt>
          <dd className="text-fg-muted tabular-nums">
            {dateLabel}
            {timeLabel}
          </dd>
        </div>
        {event.eventLocation && (
          <div className="flex gap-2">
            <dt className="text-fg-muted">{t("spaces.events.fieldLocation")}:</dt>
            <dd className="text-fg-muted">{event.eventLocation}</dd>
          </div>
        )}
      </dl>
      <p className="text-[11px] text-fg-muted">{t("spaces.events.readOnlyHint")}</p>
    </div>
  );
}

// ── SpaceEventFormFields ────────────────────────────────────────────────────

interface SpaceEventFormFieldsProps {
  form: FormState;
  onChange: (form: FormState) => void;
  houseIsPublic: boolean;
}

function SpaceEventFormFields({ form, onChange, houseIsPublic }: SpaceEventFormFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <TextField
        value={form.title}
        onChange={(v) => onChange({ ...form, title: v })}
        label={t("spaces.events.fieldTitle")}
        placeholder={t("spaces.events.fieldTitlePlaceholder")}
        size="sm"
      />
      <div className="grid grid-cols-2 gap-2">
        <TextField
          form="date"
          value={form.eventDate}
          onChange={(v) => onChange({ ...form, eventDate: v })}
          label={t("spaces.events.fieldDate")}
          size="sm"
        />
        <TextField
          form="time"
          value={form.eventTime}
          onChange={(v) => onChange({ ...form, eventTime: v })}
          label={t("spaces.events.fieldTime")}
          size="sm"
        />
      </div>
      <TextField
        value={form.eventLocation}
        onChange={(v) => onChange({ ...form, eventLocation: v })}
        label={t("spaces.events.fieldLocation")}
        placeholder={t("spaces.events.fieldLocationPlaceholder")}
        size="sm"
      />
      <TextField
        form="multiline"
        value={form.description}
        onChange={(v) => onChange({ ...form, description: v })}
        label={t("spaces.events.fieldDescription")}
        placeholder={t("spaces.events.fieldDescriptionPlaceholder")}
        rows={2}
        size="sm"
      />
      {/* 3399: who sees the event (variant C) — replaces the guest switch. */}
      <EventVisibilityChoice
        value={eventVisibilityOf(form)}
        onChange={(v) => onChange({ ...form, ...eventVisibilityFlags(v) })}
        houseIsPublic={houseIsPublic}
      />
    </div>
  );
}
