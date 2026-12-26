import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { todayLocal } from "@/app/lib/calendar-grid";
import { useTranslation } from "@/i18n/react";
import { pageNodeState } from "@/app/lib/space-site-node";
import { isEventOnWeb } from "@/app/lib/spaces-domain";
import { Calendar as CalendarIcon, Globe } from "lucide-react";
import AddEntryButton from "./AddEntryButton";
import ChoicePills from "./ChoicePills";
import Badge from "./Badge";
import { EntityManagerRow, ROW_DELETE_KEY } from "./EntityManagerSheet";
import { EventFormModal } from "./CalendarScreen";
import { generateId } from "@/app/lib/random-id";
import type { CalendarEvent, EventReminder } from "@/app/types";
import { calendarEventToHouseInput, houseEventToCalendarEvent } from "./house-event-post";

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
//
// 4699y (card 0.1.121 „House"): „Termin hinzufügen" and a tap on an
// appointment one may manage open the ONE appointment window
// (`EventFormModal` with `house`) — members only, all ticked, „Für alle im
// Haus sichtbar". The house's own form and „Wer sieht den Termin?" (guests,
// the web, 3399) are gone; an old post keeps `public`/`webPublic`, they are
// never written or shown again.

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
  // 4699y: what a group appointment holds.
  duration?: CalendarEvent["duration"];
  customDurationMinutes?: number;
  endDate?: string;
  rrule?: string;
  exdates?: string[];
  reminders?: EventReminder[];
  color?: string;
  label?: string;
  people?: string[];
  visibleToAll?: boolean;
}

/** What the window hands to the house — the post's fields (4699y). */
export interface SpaceEventInput {
  title: string;
  description: string;
  eventDate: string;
  eventTime: string;
  eventLocation: string;
  duration: CalendarEvent["duration"];
  customDurationMinutes?: number;
  endDate?: string;
  rrule?: string;
  exdates?: string[];
  reminders?: EventReminder[];
  color?: string;
  label?: string;
  people: string[];
  visibleToAll: boolean;
  /** 4009bl: „Auf der Webseite zeigen" — `undefined` when the window had no switch (the house has no page): unchanged. */
  onWeb?: boolean;
}

export interface HouseMemberLite {
  deviceId: string;
  displayName?: string;
}

export interface SpaceEventManagerSectionProps {
  events: SpaceEventLite[];
  canCreate: boolean;
  // 229b: Pro-Termin-Entscheidung, ob der aktuelle Nutzer ihn bearbeiten/löschen
  // darf (founder/admin/createEvents oder Ersteller). Bestimmt, ob die Zeile das
  // Fenster öffnet + den Papierkorb zeigt oder eine Read-only-Ansicht.
  canManageEvent: (event: SpaceEventLite) => boolean;
  /** 4699y: the house's name and members (the window's „Für wen"), my id in it. */
  spaceName: string;
  /** 4009bl: the house — whether it has a web page decides the window's switch. */
  spaceId: string;
  members: HouseMemberLite[];
  myDeviceId: string;
  /** My own devices in this house — they are „me" in a post's people. */
  myIds: ReadonlySet<string>;
  onAddEvent: (input: SpaceEventInput) => void;
  onUpdateEvent: (postId: string, input: SpaceEventInput) => void;
  onDeleteEvent: (postId: string) => void;
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
}

function eventSortKey(ev: SpaceEventLite): string {
  return `${ev.eventDate ?? ""}T${ev.eventTime ?? "00:00"}`;
}

/** The window open on the house tab: a new one, a saved one, or its copy. */
type WindowState =
  | { kind: "new"; defaults?: { title?: string } }
  | { kind: "edit"; post: SpaceEventLite }
  | { kind: "copy"; event: CalendarEvent; visibleToAll: boolean };

/**
 * 4699y: the one appointment window for a house — „Neuer Termin" with every
 * member ticked, „Termin bearbeiten" with Löschen · Duplizieren. Also used by
 * the news composer's „Termin" (SpacesScreen).
 */

/**
 * 4009bl / 5523m: does the house have a web page (a node with its own
 * address)? `undefined` while it is asked. The window's switch „Auf der
 * Webseite zeigen" and the list's badge „Im Internet" both follow it — the
 * page and its calendar carry a web appointment whether or not the house is
 * findable in the search.
 */
export function useHouseHasPage(spaceId: string): boolean | undefined {
  const [hasPage, setHasPage] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    setHasPage(undefined);
    void pageNodeState(spaceId).then((k) => { if (!gone) setHasPage(k?.kind === "domain"); }, () => { if (!gone) setHasPage(false); });
    return () => { gone = true; };
  }, [spaceId]);
  return hasPage;
}

export function HouseEventWindow({ state, spaceId, spaceName, members, myDeviceId, myIds, onAddEvent, onUpdateEvent, onDeleteEvent, onClose, onDuplicate, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: {
  state: WindowState;
  /** 4009bl: whether the house has a web page decides the switch „Auf der Webseite zeigen". */
  spaceId: string;
  spaceName: string;
  members: HouseMemberLite[];
  myDeviceId: string;
  myIds: ReadonlySet<string>;
  onAddEvent: (input: SpaceEventInput) => void;
  onUpdateEvent?: (postId: string, input: SpaceEventInput) => void;
  onDeleteEvent?: (postId: string) => void;
  onClose: () => void;
  onDuplicate?: (event: CalendarEvent, visibleToAll: boolean) => void;
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();
  const nameOf = (id: string) => members.find((m) => m.deviceId === id)?.displayName;
  const initial = state.kind === "edit" ? houseEventToCalendarEvent(state.post, myIds, nameOf)
    : state.kind === "copy" ? state.event
    : null;
  const visibleToAll = state.kind === "edit" ? state.post.visibleToAll !== false
    : state.kind === "copy" ? state.visibleToAll
    : true;
  // 4009bl: the switch stands only when the house has a web page (a node with its own address).
  const hasPage = useHouseHasPage(spaceId);
  const storedOnWeb = state.kind === "edit" ? state.post.webPublic === true : false;
  // „Neuer Termin": every member ticked (card 0.1.121).
  const everyone = members.map((m) => m.deviceId).filter((id) => !!id && !myIds.has(id));
  // The switch's state is read once when the window opens — so it opens once the page state is known.
  if (hasPage === undefined) return null;
  return (
    <EventFormModal
      key={state.kind === "edit" ? state.post.id : state.kind === "copy" ? state.event.id : "new"}
      initial={initial}
      isDuplicate={state.kind === "copy"}
      defaultDate={todayLocal()}
      defaultInviteeIds={state.kind === "new" ? everyone : undefined}
      defaultTitle={state.kind === "new" ? state.defaults?.title || undefined : undefined}
      house={{ name: spaceName, members, visibleToAll, ...(hasPage ? { web: { on: storedOnWeb } } : {}) }}
      onSave={(ev, opts) => {
        const input = { ...calendarEventToHouseInput(ev, myDeviceId, opts?.houseVisibleToAll !== false), ...(opts?.houseOnWeb !== undefined ? { onWeb: opts.houseOnWeb } : {}) };
        if (state.kind === "edit" && onUpdateEvent) onUpdateEvent(state.post.id, input);
        else onAddEvent(input);
        onClose();
      }}
      onDelete={state.kind === "edit" && onDeleteEvent ? () => { onDeleteEvent(state.post.id); onClose(); } : undefined}
      onDuplicate={state.kind === "edit" && onDuplicate ? () => {
        const ev = houseEventToCalendarEvent(state.post, myIds, nameOf);
        onDuplicate({ ...ev, id: generateId(), title: `${ev.title} ${t("calendar.copySuffix")}` }, state.post.visibleToAll !== false);
      } : undefined}
      onClose={onClose}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
    />
  );
}

export default function SpaceEventManagerSection({
  events,
  canCreate,
  canManageEvent,
  spaceName,
  spaceId,
  members,
  myDeviceId,
  myIds,
  onAddEvent,
  onUpdateEvent,
  onDeleteEvent,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: SpaceEventManagerSectionProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || "de";

  const [filter, setFilter] = useState<"upcoming" | "all">("upcoming");
  const [open, setOpen] = useState<WindowState | null>(null);
  // 5523m: the badge „Im Internet" follows the house having a web page.
  const housePage = useHouseHasPage(spaceId);

  const today = todayLocal();

  const visibleEvents = useMemo(() => {
    const list = filter === "all"
      ? events
      : events.filter((ev) => (ev.endDate ?? ev.eventDate ?? "") >= today || !!ev.rrule);
    return [...list].sort((a, b) => eventSortKey(a).localeCompare(eventSortKey(b)));
  }, [events, filter, today]);

  const upcomingCount = useMemo(
    () => events.filter((ev) => (ev.endDate ?? ev.eventDate ?? "") >= today || !!ev.rrule).length,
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

      {/* Genau eine aus wenigen → Auswahl-Pillen (0.1.15). */}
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
            onWeb={housePage === true && isEventOnWeb(ev)}
            formatDate={formatDate}
            onOpen={() => setOpen({ kind: "edit", post: ev })}
          />
        ))}
      </div>

      {/* + Termin (nur für Berechtigte) — opens the one window (4699y). */}
      {canCreate && (
        <AddEntryButton label={t("spaces.events.add")} onClick={() => setOpen({ kind: "new" })} />
      )}

      {open && (
        <HouseEventWindow
          state={open}
          spaceId={spaceId}
          spaceName={spaceName}
          members={members}
          myDeviceId={myDeviceId}
          myIds={myIds}
          onAddEvent={onAddEvent}
          onUpdateEvent={onUpdateEvent}
          onDeleteEvent={onDeleteEvent}
          onDuplicate={(event, visibleToAll) => setOpen({ kind: "copy", event, visibleToAll })}
          onClose={() => setOpen(null)}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
      )}
    </div>
  );
}

// ── SpaceEventRow ───────────────────────────────────────────────────────────

interface SpaceEventRowProps {
  event: SpaceEventLite;
  // 229b: true → the window + Papierkorb; false → Read-only-Ansicht.
  canManage: boolean;
  /** 5523m: the appointment is on the house's web page (the house has one and it carries the web flag). */
  onWeb: boolean;
  formatDate: (iso: string | undefined) => string;
  onOpen: () => void;
}

export function SpaceEventRow({ event, canManage, onWeb, formatDate, onOpen }: SpaceEventRowProps) {
  const { t } = useTranslation();
  const whenId = useId();
  const webId = useId();

  const dateLabel = formatDate(event.eventDate);
  const endLabel = event.endDate && event.endDate > (event.eventDate ?? "") ? ` – ${formatDate(event.endDate)}` : "";
  const timeLabel = event.eventTime ? ` · ${event.eventTime}` : "";

  const preview = (
    <div className="min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <CalendarIcon size={14} className="text-icon-violet shrink-0" aria-hidden="true" />
        <span className="text-sm font-bold truncate">{event.title}</span>
      </div>
      <div id={whenId} className="text-xs text-fg-muted truncate tabular-nums">
        {dateLabel}
        {endLabel}
        {timeLabel}
        {event.eventLocation ? ` · ${event.eventLocation}` : ""}
      </div>
      {/* 3399 / 5523m: on the web when the house has a page — findable in the search or not. */}
      {onWeb && (
        <div id={webId} className="mt-1">
          <Badge tone="accent" icon={Globe}>{t("spaces.events.onTheWeb")}</Badge>
        </div>
      )}
    </div>
  );

  // 4699y: who may manage it opens the window; everybody else reads it.
  if (canManage) {
    return (
      <div className="rounded-2xl border border-line bg-surface">
        <button
          type="button"
          onClick={onOpen}
          aria-label={t("kreis.openEventAria", { title: event.title })}
          aria-describedby={onWeb ? `${whenId} ${webId}` : whenId}
          className="w-full text-start p-3 min-h-[44px] rounded-2xl hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {preview}
        </button>
      </div>
    );
  }

  return (
    <EntityManagerRow
      entryId={`haus-termin:${event.id}`}
      preview={preview}
      expandedContent={<SpaceEventReadOnly event={event} formatDate={formatDate} />}
      onDelete={undefined}
      deleteTitle={t("spaces.spaceEventDeleteTitle", { title: event.title })}
      deleteFinal={t("spaces.spaceEventDeleteFinal", { title: event.title })}
      deleteLabel={t(ROW_DELETE_KEY.delete)}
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
