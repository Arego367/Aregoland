/**
 * IcsExportModal — Auswahl-Dialog für den .ics-Export (Card 5.42).
 *
 * Drei Auswahl-Bereiche: Kalender-Layer, Zeitraum, Inhaltstypen. Generiert eine
 * RFC-5545-Datei (via {@link generateIcs}) und teilt sie über die Web-Share-API
 * (Files) falls verfügbar, sonst als Download.
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). Vorher eigenes
 * Motion-Overlay mit `bg-black/60` und `rounded-t-3xl`; jetzt zentrale Tokens.
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, X, Check, FileText, Calendar, Cake, Timer, Share2 } from "lucide-react";
import Button from "./Button";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import {
  generateIcs,
  presetRange,
  PERSONAL_LAYER_ID,
  spaceLayerId,
  subscriptionLayerId,
  type ExportContentType,
  type IcsExportInput,
  type RangePreset,
  type SpaceEventSnapshot,
} from "@/app/lib/ics-export";
import type { CalendarEvent, CalendarBirthday, CalendarLayer, TimeBlock } from "@/app/types";
import type { CalendarSubscription, SubscribedEvent } from "@/app/lib/calendar-subscriptions";

interface Props {
  onClose: () => void;
}

const OWN_EVENTS_KEY = "aregoland_calendar_events";
const BIRTHDAYS_KEY = "aregoland_calendar_birthdays";
const BLOCKS_KEY = "aregoland_calendar_time_blocks";
const LAYERS_KEY = "aregoland_calendar_layers";
const SUBSCRIPTIONS_KEY = "aregoland_calendar_subscriptions";
const SUBSCRIBED_EVENTS_KEY = "aregoland_calendar_subscribed_events";

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function loadSpaceEventsSnapshot(): SpaceEventSnapshot[] {
  try {
    const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
    const events: SpaceEventSnapshot[] = [];
    for (const space of spaces) {
      if (!space.posts) continue;
      for (const post of space.posts) {
        if (post.badge === "event" && post.eventDate) {
          events.push({
            spaceId: space.id,
            spaceName: space.name,
            postId: post.id,
            title: post.title,
            date: post.eventDate,
            time: post.eventTime || "00:00",
            location: post.eventLocation,
          });
        }
      }
    }
    return events;
  } catch {
    return [];
  }
}

export default function IcsExportModal({ onClose }: Props) {
  const { t } = useTranslation();

  // ── Storage-Snapshots laden ────────────────────────────────────────────────
  const ownEvents = useMemo(() => loadJson<CalendarEvent[]>(OWN_EVENTS_KEY, []), []);
  const birthdays = useMemo(() => loadJson<CalendarBirthday[]>(BIRTHDAYS_KEY, []), []);
  const blocks = useMemo(() => loadJson<TimeBlock[]>(BLOCKS_KEY, []), []);
  const layers = useMemo(() => loadJson<CalendarLayer[]>(LAYERS_KEY, []), []);
  const spaceEvents = useMemo(() => loadSpaceEventsSnapshot(), []);
  const subscriptions = useMemo(() => loadJson<CalendarSubscription[]>(SUBSCRIPTIONS_KEY, []), []);
  const subscribedEventsBySpace = useMemo(
    () => loadJson<Record<string, SubscribedEvent[]>>(SUBSCRIBED_EVENTS_KEY, {}),
    [],
  );

  // Räume mit mindestens einem Event-Post — nur die zeigen wir als Layer.
  const spaceEventLayerIds = useMemo(() => {
    const set = new Set<string>();
    for (const se of spaceEvents) set.add(se.spaceId);
    return set;
  }, [spaceEvents]);

  const visibleSpaceLayers = useMemo(
    () => layers.filter(l => spaceEventLayerIds.has(l.spaceId)),
    [layers, spaceEventLayerIds],
  );

  // ── Auswahl-State ──────────────────────────────────────────────────────────
  const [selectedLayers, setSelectedLayers] = useState<Set<string>>(() => {
    // Default: alle eigenen Layer angehakt, Räume-/Abo-Layer abgewählt
    const set = new Set<string>();
    set.add(PERSONAL_LAYER_ID);
    return set;
  });

  const [rangePreset, setRangePreset] = useState<RangePreset>("thisYear");
  const initialRange = useMemo(() => presetRange("thisYear"), []);
  const [customStart, setCustomStart] = useState<string>(initialRange.start);
  const [customEnd, setCustomEnd] = useState<string>(initialRange.end);

  const [contentTypes, setContentTypes] = useState<Set<ExportContentType>>(
    () => new Set<ExportContentType>(["events", "birthdays", "blocks"]),
  );

  const [generating, setGenerating] = useState(false);
  const [done, setDone] = useState<null | "shared" | "downloaded">(null);

  const toggleLayer = (id: string) => {
    setSelectedLayers(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleContent = (id: ExportContentType) => {
    setContentTypes(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resolvedRange = useMemo(() => {
    if (rangePreset === "custom") return { start: customStart, end: customEnd };
    return presetRange(rangePreset);
  }, [rangePreset, customStart, customEnd]);

  const canExport = selectedLayers.size > 0
    && contentTypes.size > 0
    && resolvedRange.start <= resolvedRange.end;

  const handleExport = async () => {
    if (!canExport) return;
    setGenerating(true);
    try {
      // Subscribed events flach machen (mit spaceId)
      const subscribedFlat = Object.entries(subscribedEventsBySpace).flatMap(
        ([spaceId, list]) => list.map(ev => ({ ...ev, spaceId })),
      );

      const input: IcsExportInput = {
        ownEvents,
        spaceEvents,
        subscribedEvents: subscribedFlat,
        birthdays,
        blocks,
        contentTypes,
        selectedLayerIds: selectedLayers,
        rangeStart: resolvedRange.start,
        rangeEnd: resolvedRange.end,
      };
      const text = generateIcs(input);
      const filename = `aregoland-kalender-${resolvedRange.start}_${resolvedRange.end}.ics`;
      const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
      const file = new File([blob], filename, { type: "text/calendar" });

      // Web Share API mit Datei-Support — auf iOS/Android öffnet das Share-Sheet,
      // auf Desktop fällt es auf Download zurück.
      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (typeof nav.canShare === "function" && nav.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: t("calendar.icsExportShareTitle") });
          setDone("shared");
          return;
        } catch (err) {
          if ((err as Error).name === "AbortError") {
            setGenerating(false);
            return;
          }
          // Fallback auf Download
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDone("downloaded");
    } finally {
      setGenerating(false);
    }
  };

  if (done) {
    return (
      <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
        <DialogTitle className="sr-only">{t("calendar.icsExportDoneTitle")}</DialogTitle>
        <div className="p-6 pt-2">
          {/* Schließen nur im Kopf (0.1.8) — der Export ist durch, es gibt keine
              Haupt-Aktion mehr, also auch keinen hervorgehobenen Fuß-Knopf. */}
          <div className="flex justify-end">
            <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
              <X size={20} aria-hidden="true" />
            </Button>
          </div>
          <div className="flex flex-col items-center gap-3 pb-6 text-center">
            <div className="w-14 h-14 rounded-full bg-accent-soft flex items-center justify-center">
              <Check size={28} className="text-accent" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold">{t("calendar.icsExportDoneTitle")}</h3>
            <p className="text-sm text-fg-muted max-w-xs">
              {done === "shared" ? t("calendar.icsExportDoneShared") : t("calendar.icsExportDoneDownloaded")}
            </p>
          </div>
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 overflow-y-auto max-h-[88vh]">
        <div className="flex items-center justify-between mb-4">
          <DialogTitle className="text-lg font-bold flex items-center gap-2">
            <Download size={20} className="text-accent" aria-hidden="true" />
            {t("calendar.icsExportTitle")}
          </DialogTitle>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
            <X size={20} aria-hidden="true" />
          </Button>
        </div>

        <p className="text-xs text-fg-muted mb-5">{t("calendar.icsExportIntro")}</p>

        {/* ── Kalender-Layer ─────────────────────────────────────────────── */}
        <Section title={t("calendar.icsExportLayers")} subtitle={t("calendar.icsExportLayersHint")}>
          <LayerRow
            id={PERSONAL_LAYER_ID}
            label={t("calendar.icsExportPersonalLayer")}
            checked={selectedLayers.has(PERSONAL_LAYER_ID)}
            onToggle={toggleLayer}
            dotClass="bg-accent"
          />
          {visibleSpaceLayers.map(layer => (
            <LayerRow
              key={layer.spaceId}
              id={spaceLayerId(layer.spaceId)}
              label={layer.spaceName}
              checked={selectedLayers.has(spaceLayerId(layer.spaceId))}
              onToggle={toggleLayer}
              dotClass="bg-icon-violet-solid"
            />
          ))}
          {subscriptions.map(sub => (
            <LayerRow
              key={sub.spaceId}
              id={subscriptionLayerId(sub.spaceId)}
              label={sub.spaceName}
              checked={selectedLayers.has(subscriptionLayerId(sub.spaceId))}
              onToggle={toggleLayer}
              dotClass="bg-warning"
              badge={t("calendar.icsExportSubBadge")}
            />
          ))}
        </Section>

        {/* ── Zeitraum ───────────────────────────────────────────────────── */}
        <Section title={t("calendar.icsExportRange")} subtitle={t("calendar.icsExportRangeHint")}>
          <div className="grid grid-cols-2 gap-2">
            {(["thisYear", "last12", "next12", "custom"] as RangePreset[]).map(p => (
              <button
                key={p}
                onClick={() => setRangePreset(p)}
                className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  rangePreset === p ? "bg-accent text-accent-fg" : "bg-surface text-fg-muted hover:bg-surface-2"
                }`}
              >
                {t(`calendar.icsExportRange_${p}`)}
              </button>
            ))}
          </div>
          {rangePreset === "custom" && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="text-xs text-fg-muted">
                {t("calendar.icsExportRangeFrom")}
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="mt-1 w-full px-2 py-2 bg-surface rounded-lg text-sm text-fg border border-line outline-none"
                />
              </label>
              <label className="text-xs text-fg-muted">
                {t("calendar.icsExportRangeTo")}
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="mt-1 w-full px-2 py-2 bg-surface rounded-lg text-sm text-fg border border-line outline-none"
                />
              </label>
            </div>
          )}
          <p className="text-xs text-fg-muted mt-2">
            {formatDateDE(resolvedRange.start)} – {formatDateDE(resolvedRange.end)}
          </p>
        </Section>

        {/* ── Inhaltstypen ───────────────────────────────────────────────── */}
        <Section title={t("calendar.icsExportContent")} subtitle={t("calendar.icsExportContentHint")}>
          <ContentRow
            id="events"
            label={t("calendar.icsExportContentEvents")}
            icon={<Calendar size={16} className="text-accent" aria-hidden="true" />}
            checked={contentTypes.has("events")}
            onToggle={toggleContent}
          />
          <ContentRow
            id="birthdays"
            label={t("calendar.icsExportContentBirthdays")}
            icon={<Cake size={16} className="text-icon-pink" aria-hidden="true" />}
            checked={contentTypes.has("birthdays")}
            onToggle={toggleContent}
          />
          <ContentRow
            id="blocks"
            label={t("calendar.icsExportContentBlocks")}
            icon={<Timer size={16} className="text-warning" aria-hidden="true" />}
            checked={contentTypes.has("blocks")}
            onToggle={toggleContent}
          />
        </Section>

        {/* ── Privacy-Shield-Hinweis ─────────────────────────────────────── */}
        <p className="text-xs text-fg-muted italic mb-5 flex items-start gap-1.5">
          <FileText size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          {t("calendar.icsExportShieldNote")}
        </p>

        {/* ── Aktion ─────────────────────────────────────────────────────── */}
        <Button onClick={handleExport} disabled={!canExport || generating} block className="font-bold">
          <Share2 size={16} aria-hidden="true" />
          {generating ? t("calendar.icsExportGenerating") : t("calendar.icsExportBtn")}
        </Button>
      </div>
    </BottomSheet>
  );
}

// ── Sub-components ───────────────────────────────────────────────────────────

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <div className="mb-2">
        <h3 className="text-sm font-bold text-fg-muted">{title}</h3>
        {subtitle && <p className="text-xs text-fg-muted">{subtitle}</p>}
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function LayerRow({
  id, label, checked, onToggle, dotClass, badge,
}: {
  id: string;
  label: string;
  checked: boolean;
  onToggle: (id: string) => void;
  dotClass: string;
  badge?: string;
}) {
  return (
    <button
      onClick={() => onToggle(id)}
      className={`w-full flex items-center gap-3 p-2.5 rounded-lg transition-colors text-start ${
        checked ? "bg-accent-soft ring-1 ring-accent/50" : "bg-surface hover:bg-surface"
      }`}
    >
      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
        checked ? "border-accent bg-accent" : "border-line"
      }`}>
        {checked && <Check size={12} className="text-fg" aria-hidden="true" />}
      </div>
      <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
      <span className="text-sm text-fg truncate flex-1">{label}</span>
      {badge && (
        <span className="text-[10px] uppercase tracking-wide bg-surface-2 text-fg-muted px-1.5 py-0.5 rounded shrink-0">
          {badge}
        </span>
      )}
    </button>
  );
}

function ContentRow({
  id, label, icon, checked, onToggle,
}: {
  id: ExportContentType;
  label: string;
  icon: React.ReactNode;
  checked: boolean;
  onToggle: (id: ExportContentType) => void;
}) {
  return (
    <button
      onClick={() => onToggle(id)}
      className={`w-full flex items-center gap-3 p-2.5 rounded-lg transition-colors text-start ${
        checked ? "bg-accent-soft ring-1 ring-accent/50" : "bg-surface hover:bg-surface"
      }`}
    >
      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
        checked ? "border-accent bg-accent" : "border-line"
      }`}>
        {checked && <Check size={12} className="text-fg" aria-hidden="true" />}
      </div>
      {icon}
      <span className="text-sm text-fg">{label}</span>
    </button>
  );
}

function formatDateDE(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}
