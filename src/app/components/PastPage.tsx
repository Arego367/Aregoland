/**
 * The page „Vergangenes" (5.89, 7048): past appointments, done tasks and
 * ticked-off lists on three tabs, one card per month, the newest first — and
 * the group „Automatisch löschen" of its settings page. Rows, setting and
 * deletion are the core's (`lib/past.ts`); a tap on a row opens the entry in
 * Alltag as ever.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ListChecks, Repeat } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import ChoicePills from "./ChoicePills";
import NoticeBox from "./NoticeBox";
import Tabs from "./Tabs";
import { PagePart } from "./GroupTasksArea";
import { useTaskCardActions } from "./DayView";
import { Group, Row, SwitchRow } from "./settings/SettingsGroup";
import { cn } from "./ui/utils";
import { loadIdentity } from "@/app/auth/identity";
import { ownShareableName } from "@/app/lib/app-helpers";
import { eventColorPaint } from "@/app/lib/event-colors";
import {
  changePast, loadPastSettings, pastGoing, pastRows, sweepPast, PAST_EVENT,
  type PastCounts, type PastPeriod, type PastRows, type PastSettings, type PastTab,
} from "@/app/lib/past";
import { formatNameList } from "@/app/lib/list-format";
import { loadTaskLists, loadTasks, ownDeviceIds } from "@/app/lib/tasks";

/** What moves the rows: the stores they are read from. */
const ROW_EVENTS = [
  "aregoland-calendar-events-changed",
  "aregoland-calendar-invitations-changed",
  "aregoland-tasks-changed",
  "aregoland-task-lists-changed",
  "aregoland:room-tasks-changed",
] as const;

/** Where the person stood on the page; kept while an entry of it is open. */
export interface PastPlace {
  tab: PastTab;
  top: number;
}

/** A tapped row: the appointment with the time it stands for, the task (a series by its master), the list. */
export type PastEntry =
  | { kind: "event"; id: string; date: string }
  | { kind: "task"; id: string }
  | { kind: "list"; id: string };

interface HeaderActions {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

function useVersion(names: readonly string[]): [number, () => void] {
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  useEffect(() => {
    for (const n of names) window.addEventListener(n, bump);
    return () => { for (const n of names) window.removeEventListener(n, bump); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [version, bump];
}

function usePastSettings(): PastSettings {
  const [version] = useVersion([PAST_EVENT]);
  return useMemo(() => loadPastSettings(), [version]);
}

const localDate = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d ?? 1);
};

const ROW_BUTTON = "flex-1 min-w-0 flex items-center gap-3 min-h-[44px] py-1.5 text-start rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

function PastRow({ lead, title, repeated, sub, onOpen, children }: { lead: ReactNode; title: string; repeated?: boolean; sub: string; onOpen: () => void; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <button type="button" onClick={onOpen} className={ROW_BUTTON}>
        {lead}
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            <span className="line-clamp-2 min-w-0">{title}</span>
            {repeated && <Repeat size={12} className="shrink-0 text-fg-muted" aria-hidden="true" />}
          </span>
          <span className="block text-xs text-fg-muted">{sub}</span>
        </span>
      </button>
      {children}
    </li>
  );
}

export function PastPage({ place, onPlace, onBack, onOpen, onSettings, ...header }: HeaderActions & {
  place: PastPlace;
  onPlace: (place: PastPlace) => void;
  onBack: () => void;
  onOpen: (entry: PastEntry) => void;
  onSettings: () => void;
}) {
  const { t, i18n } = useTranslation();
  const settings = usePastSettings();
  const [version, refresh] = useVersion(ROW_EVENTS);
  const [tab, setTab] = useState<PastTab>(place.tab);
  const months = useMemo(() => pastRows(tab), [tab, version]);
  const scroll = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = place.top; }, []);

  const me = loadIdentity()?.deviceId ?? "";
  const tasks = useMemo(() => loadTasks(), [version]);
  const lists = useMemo(() => loadTaskLists(), [version]);
  const ownIds = useMemo(() => ownDeviceIds(), [version]);
  const { handleReopenItem } = useTaskCardActions({
    tasks, taskLists: lists, myDeviceId: me, myName: ownShareableName(), ownIds, refresh,
    // Opening a task again never asks for a report.
    onReport: () => {},
  });

  const open = (entry: PastEntry) => {
    onPlace({ tab, top: scroll.current?.scrollTop ?? 0 });
    onOpen(entry);
  };
  const day = (d: string) => localDate(d).toLocaleDateString(i18n.language, { weekday: "short", day: "numeric", month: "short" });
  const said = (repeated: boolean, date: string) => (repeated ? t("past.lastOn", { date }) : date);

  const eventRow = (r: PastRows["events"]) => (
    <PastRow
      key={r.id}
      lead={<span className={cn("w-1 h-9 rounded-full shrink-0", eventColorPaint(r.color).className)} style={eventColorPaint(r.color).style} aria-hidden="true" />}
      title={r.title}
      repeated={r.repeated}
      sub={said(r.repeated, r.endDate !== r.date ? `${day(r.date)} – ${day(r.endDate)}` : day(r.date) + (r.startTime ? ` · ${r.startTime}` : ""))}
      onOpen={() => open({ kind: "event", id: r.id, date: r.date })}
    />
  );
  const taskRow = (r: PastRows["tasks"]) => (
    <PastRow
      key={r.id}
      lead={<Check size={16} className="text-accent shrink-0" aria-hidden="true" />}
      title={r.title}
      repeated={r.repeated}
      sub={r.calledOff ? `${t("day.finishedCancelled")} · ${day(r.day)}` : t(r.repeated ? "past.lastDoneOn" : "past.doneOn", { date: day(r.day) })}
      onOpen={() => open({ kind: "task", id: r.id })}
    >
      {r.acts && (
        <Button variant="ghost" size="sm" onClick={() => handleReopenItem(r.id)} aria-label={t("day.reopenAria", { title: r.title })}>
          {t("day.reopen")}
        </Button>
      )}
    </PastRow>
  );
  const listRow = (r: PastRows["lists"]) => (
    <PastRow
      key={r.id}
      lead={<ListChecks size={16} className="text-warning shrink-0" aria-hidden="true" />}
      title={r.title}
      sub={t("past.listLine", { done: r.total, total: r.total, date: day(r.day) })}
      onOpen={() => open({ kind: "list", id: r.id })}
    />
  );
  const row = (r: PastRows[PastTab]): ReactNode =>
    tab === "events" ? eventRow(r as PastRows["events"]) : tab === "tasks" ? taskRow(r as PastRows["tasks"]) : listRow(r as PastRows["lists"]);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("past.title")}
        onBack={onBack}
        {...header}
        pageGear={{ label: t("past.gear"), onSettings: () => { onPlace({ tab, top: scroll.current?.scrollTop ?? 0 }); onSettings(); } }}
      />
      <div ref={scroll} className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          {settings.on && !settings.seen && (
            <NoticeBox tone="accent">
              {t("past.notice", { after: t(`past.after${settings.months}`) })}
              <div className="flex flex-wrap justify-end gap-2 mt-2">
                <Button variant="ghost" size="sm" onClick={() => { onPlace({ tab, top: 0 }); onSettings(); }}>{t("common.change")}</Button>
                <Button variant="secondary" size="sm" onClick={() => changePast({ seen: true })}>{t("calendarSettings.subsEndedOk")}</Button>
              </div>
            </NoticeBox>
          )}
          <Tabs<PastTab>
            value={tab}
            onChange={setTab}
            ariaLabel={t("past.title")}
            options={[
              { value: "events", label: t("day.eventsTitle") },
              { value: "tasks", label: t("day.freestandingTasksTitle") },
              { value: "lists", label: t("day.listsTitle") },
            ]}
          />
          {months.length === 0 && (
            <p className="text-sm text-fg-muted text-center py-4">
              {t(tab === "events" ? "past.emptyEvents" : tab === "tasks" ? "past.emptyTasks" : "past.emptyLists")}
            </p>
          )}
          {months.map(({ month, rows }) => {
            const label = localDate(month).toLocaleDateString(i18n.language, { month: "long", year: "numeric" });
            return (
              <PagePart
                key={month}
                label={label}
                head={<h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">{label}</h4>}
              >
                <ul className="divide-y divide-line">{(rows as PastRows[PastTab][]).map(row)}</ul>
              </PagePart>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * The group „Automatisch löschen": the switch and the period. A period that
 * would delete something at once is asked for first; the old value stands
 * until „Löschen".
 */
export function PastSettingsGroup() {
  const { t, i18n } = useTranslation();
  const settings = usePastSettings();
  const [asked, setAsked] = useState<{ months: PastPeriod; going: PastCounts } | null>(null);

  const take = (months: PastPeriod) => {
    const going = pastGoing(months);
    if (going.events + going.tasks + going.lists > 0) { setAsked({ months, going }); return; }
    setAsked(null);
    changePast({ on: true, months });
  };
  const box = asked && (() => {
    const { months, going } = asked;
    const parts = [
      going.events > 0 && t("past.events", { count: going.events }),
      going.tasks > 0 && t("past.tasks", { count: going.tasks }),
      going.lists > 0 && t("past.lists", { count: going.lists }),
    ].filter((p): p is string => !!p);
    return (
      <div role="alert">
        <NoticeBox tone="danger">
          {t("past.going", {
            count: going.events + going.tasks + going.lists,
            what: formatNameList(i18n.language, parts),
            older: t(`past.older${months}`),
          })}
          <div className="flex flex-wrap justify-end gap-2 mt-2">
            <Button variant="ghost" size="sm" onClick={() => setAsked(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" size="sm" onClick={() => { setAsked(null); changePast({ on: true, months }); sweepPast(); }}>{t("common.delete")}</Button>
          </div>
        </NoticeBox>
      </div>
    );
  })();

  return (
    <Group title={t("past.autoTitle")}>
      <SwitchRow
        label={t("past.autoSwitch")}
        checked={settings.on}
        onChange={(on) => { if (on) take(settings.months); else { setAsked(null); changePast({ on: false }); } }}
      >
        {!settings.on && box}
      </SwitchRow>
      {settings.on && (
        <Row label={t("past.autoPeriod")}>
          <ChoicePills<string>
            value={String(settings.months)}
            onChange={(v) => {
              const months = Number(v) as PastPeriod;
              if (months === settings.months) setAsked(null); else take(months);
            }}
            ariaLabel={t("past.autoPeriod")}
            options={settings.choices.map((m) => ({ value: String(m), label: t(`past.period${m}`) }))}
          />
          {box}
        </Row>
      )}
    </Group>
  );
}
