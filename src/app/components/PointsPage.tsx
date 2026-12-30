/**
 * The page „Punkte" (Vision#124, card 5.64): my points and their history, the
 * rewards with their price, how points are counted. The parts take their
 * values and what a press does, so a group's and a house's page
 * (`SharedPointsPage.tsx`) stand on the same ones; {@link OwnPointsPage} is the
 * page of somebody's own points, with nobody to confirm and no ranking.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Award, Clock, Gift, Settings, Trash2, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import AddEntryButton from "./AddEntryButton";
import Button from "./Button";
import ChoicePills from "./ChoicePills";
import InlineError from "./InlineError";
import LiveRegion from "./LiveRegion";
import NumberField from "./NumberField";
import TextField from "./TextField";
import { PagePart, SmallHead } from "./GroupTasksArea";
import { PageBar, PageDeleteQuestion } from "./PageBar";
import { CONFIRM_BUTTON } from "./ui/AppDialog";
import { cn } from "./ui/utils";
import { DEVICE_BACK_ATTR } from "@/app/lib/device-back";
import type { PointsChoices, PointsDone, PointsExpire, PointsLine, PointsPage as PointsState, PointsReward, PointsSettings } from "@/app/lib/points";
import {
  ownPoints, ownPointsChoices, redeemOwn, removeOwnReward, saveOwnReward, setOwnPoints, OWN_POINTS_EVENTS,
} from "@/app/lib/own-points";

/** How many lines of the history stand before „Alle … zeigen". */
const LINES_AT_FIRST = 4;
const PRICE_MAX = 9_999;
const NAME_MAX = 200;
/** Divides two groups inside one part. */
export const DIVIDED = "border-t border-line pt-3 mt-3";

export const localDay = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** The history: what gave or took points, how many, when. */
export function PointsLines({ lines }: { lines: PointsLine[] }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement | null>(null);
  const text = (l: PointsLine): string => {
    switch (l.kind) {
      case "week": return t("points.weekReached");
      case "older": return t("points.older", { count: l.count ?? 0 });
      case "redeemed": return t("points.redeemed", { reward: l.note ?? "" });
      case "expired": return t("points.expired");
      // Somebody else's: the title of a task the manager is not in stays with its people.
      case "task": return l.note || t("points.task");
      default: return l.note || t("points.byManager");
    }
  };
  const year = new Date().getFullYear();
  const when = (day: string): string => {
    const d = localDay(day);
    return d.toLocaleDateString(i18n.language, { day: "numeric", month: "short", ...(d.getFullYear() === year ? {} : { year: "numeric" }) });
  };
  return (
    <>
      <ul ref={list} tabIndex={-1} className="space-y-1 focus:outline-none">
        {(all ? lines : lines.slice(0, LINES_AT_FIRST)).map((l, i) => (
          <li key={i} className="flex items-center gap-2 text-xs">
            <span className="flex-1 min-w-0 truncate text-fg">{text(l)}</span>
            <span className={cn("shrink-0 font-medium tabular-nums", l.points < 0 ? "text-fg-muted" : "text-warning")}>
              {l.points < 0 ? "−" : "+"}{Math.abs(l.points)}
            </span>
            <span className="shrink-0 text-fg-muted tabular-nums">{when(l.day)}</span>
          </li>
        ))}
      </ul>
      {!all && lines.length > LINES_AT_FIRST && (
        <button
          type="button"
          onClick={() => { setAll(true); list.current?.focus(); }}
          className="w-full min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-fg transition-colors rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {t("points.showAll", { count: lines.length })}
        </button>
      )}
    </>
  );
}

/** What I have and how it came about. */
export function MyPointsPart({ title, page }: { title: string; page: PointsState }) {
  const { t, i18n } = useTranslation();
  return (
    <PagePart label={title} head={<SmallHead icon={Award} label={title} />}>
      <div className="text-lg font-bold text-fg">{t("reward.points", { count: page.points })}</div>
      <p className="text-xs text-fg-muted">{t("reward.weekProgress", { active: page.activeDays, goal: page.settings.goal })}</p>
      {page.setAside > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-fg-muted mt-1">
          <Clock size={14} className="shrink-0" aria-hidden="true" />
          <span>{t("points.setAside", { count: page.setAside })}</span>
        </p>
      )}
      {page.expiresOn && page.points > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-fg-muted mt-1">
          <Clock size={14} className="shrink-0" aria-hidden="true" />
          <span>{t("points.expiresOn", { date: localDay(page.expiresOn).toLocaleDateString(i18n.language, { day: "numeric", month: "long" }) })}</span>
        </p>
      )}
      {page.lines.length > 0 && (
        <div className={DIVIDED}><PointsLines lines={page.lines} /></div>
      )}
    </PagePart>
  );
}

/** The rewards; a press on „Einlösen" only asks (`onAsk`). */
export function RewardsPart({ page, manager, onAsk, onEdit, onAdd }: {
  page: PointsState;
  /** Whom a request waits for; nobody in the own points. */
  manager?: string;
  /** Without it nothing is redeemed here (no member any more). */
  onAsk?: (reward: PointsReward) => void;
  /** Only the manager. */
  onEdit?: (reward: PointsReward) => void;
  onAdd?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const title = t("points.rewards");
  const about = (r: PointsState["rewards"][number]) => (
    <>
      <span className="block max-w-full text-sm font-medium text-fg break-words leading-snug">{r.name}</span>
      <span id={`${id}-${r.id}`} className="block">
        <span className="block text-xs text-fg-muted">{t("reward.points", { count: r.price })}</span>
        {r.state === "asked" && manager && (
          <span className="flex items-center gap-1.5 text-xs text-fg-muted mt-0.5">
            <Clock size={14} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0">{t("points.waitingFor", { name: manager })}</span>
          </span>
        )}
        {r.state === "declined" && r.declinedOn && (
          <span className="flex items-center gap-1.5 text-xs text-fg-muted mt-0.5">
            <X size={14} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0">{t("points.declinedOn", { date: localDay(r.declinedOn).toLocaleDateString(i18n.language, { day: "numeric", month: "long" }) })}</span>
          </span>
        )}
        {r.state !== "asked" && r.missing > 0 && <span className="block text-xs text-warning mt-0.5 leading-snug">{t("points.missing", { count: r.missing })}</span>}
      </span>
    </>
  );
  return (
    <PagePart label={title} head={<SmallHead icon={Gift} label={title} />}>
      {page.rewards.length === 0 && <p className="text-xs text-fg-muted">{t("points.noRewards")}</p>}
      {page.rewards.map((r, i) => (
        <div key={r.id} className={cn("flex items-center justify-between gap-3 py-2", i > 0 && "border-t border-line")}>
          {onEdit ? (
            <button
              type="button"
              onClick={() => onEdit(r)}
              aria-label={t("points.editAria", { name: r.name })}
              aria-describedby={`${id}-${r.id}`}
              className="flex-1 min-w-0 min-h-[44px] flex flex-col justify-center text-start rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {about(r)}
            </button>
          ) : <div className="flex-1 min-w-0 min-h-[44px] flex flex-col justify-center">{about(r)}</div>}
          {onAsk && r.state !== "asked" && (
            <Button
              variant="secondary"
              size="sm"
              disabled={r.missing > 0}
              aria-label={t("points.redeemAria", { name: r.name })}
              onClick={() => onAsk(r)}
            >
              {t("points.redeem")}
            </Button>
          )}
        </div>
      ))}
      {onAdd && <AddEntryButton size="sm" label={t("points.reward")} ariaLabel={t("points.newReward")} onClick={onAdd} className="mt-2" />}
    </PagePart>
  );
}

/** How points are counted; every press holds at once. */
export function PointsSettingsPart({ settings, choices, onChange, above, below }: {
  settings: PointsSettings;
  choices: PointsChoices;
  onChange: (change: Partial<PointsSettings>) => void;
  /** Who manages the points, and deleting them: where they are shared. */
  above?: ReactNode;
  below?: ReactNode;
}) {
  const { t } = useTranslation();
  const title = t("common.settings");
  const numbers = (key: "task" | "goal" | "bonus", label: string, say: (n: number) => string = String) => (
    <>
      <p className="text-sm font-medium text-fg mb-2">{label}</p>
      <ChoicePills<string>
        ariaLabel={label}
        value={String(settings[key])}
        onChange={(v) => onChange({ [key]: Number(v) })}
        options={choices[key].map((n) => ({ value: String(n), label: say(n) }))}
      />
    </>
  );
  return (
    <PagePart label={title} head={<SmallHead icon={Settings} label={title} />}>
      {above}
      <div className={above ? DIVIDED : undefined}>{numbers("task", t("points.perTask"))}</div>
      <div className={DIVIDED}>{numbers("goal", t("calendarSettings.rewardGoalLabel"), (n) => t("calendarSettings.rewardGoalDays", { count: n }))}</div>
      <div className={DIVIDED}>{numbers("bonus", t("calendarSettings.rewardBonusLabel"))}</div>
      <div className={DIVIDED}>
        <p className="text-sm font-medium text-fg mb-2">{t("points.expire")}</p>
        <ChoicePills<PointsExpire>
          ariaLabel={t("points.expire")}
          value={settings.expire}
          onChange={(expire) => onChange({ expire })}
          options={[
            { value: "never", label: t("calendar.recurEndNever") },
            { value: "month", label: t("calendar.recurMonthly") },
            { value: "year", label: t("calendar.recurYearly") },
          ]}
        />
      </div>
      {below && <div className={DIVIDED}>{below}</div>}
    </PagePart>
  );
}

export interface PointsHeader {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** A house's colour. */
  backgroundClass?: string;
  backgroundStyle?: CSSProperties;
  inkClass?: string;
}

/** A new reward or one that stands: its name, its price, „Löschen". */
export function PointsRewardPage({ reward, onSave, onRemove, onBack, header }: {
  /** Without one: a new reward. */
  reward?: PointsReward;
  onSave: (reward: { id?: string; name: string; price: number }) => PointsDone;
  onRemove: (id: string) => PointsDone;
  onBack: () => void;
  header: PointsHeader;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(reward?.name ?? "");
  const [price, setPrice] = useState<number | null>(reward?.price ?? null);
  const [deleting, setDeleting] = useState(false);
  const [refused, setRefused] = useState(false);
  const priceId = useId();
  const leave = (done: PointsDone) => { if (done.ok) onBack(); else { setDeleting(false); setRefused(true); } };
  const ready = name.trim().length > 0 && price !== null && price > 0;
  const partTitle = t("points.reward");
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={reward ? partTitle : t("points.newReward")} onBack={deleting ? () => setDeleting(false) : onBack} {...header} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <PagePart label={partTitle} head={<SmallHead icon={Gift} label={partTitle} />}>
            <TextField
              label={t("points.name")}
              value={name}
              onChange={(v) => { setName(v); setRefused(false); }}
              placeholder={t("points.namePlaceholder")}
              maxLength={NAME_MAX}
            />
            <div className="mt-3">
              <label htmlFor={priceId} className="block mb-1.5 text-sm font-medium text-fg">{t("points.price")}</label>
              <NumberField
                id={priceId}
                value={price}
                onChange={(n) => { setPrice(n); setRefused(false); }}
                ariaLabel={t("points.price")}
                unit={t("spaces.roomTasks.fieldRewardSuffix")}
                placeholder="20"
                min={1}
                max={PRICE_MAX}
                clampToMax
                maxLength={4}
              />
            </div>
            <LiveRegion tone="assertive" className="mt-3">
              {refused && <InlineError>{t("common.didNotWork")}</InlineError>}
            </LiveRegion>
          </PagePart>
        </div>
      </div>
      {deleting && reward ? (
        <PageDeleteQuestion
          title={t("points.deleteTitle", { name: reward.name })}
          onConfirm={() => leave(onRemove(reward.id))}
          onCancel={() => setDeleting(false)}
        />
      ) : (
        <PageBar>
          {reward && (
            <Button variant="secondary" block onClick={() => setDeleting(true)}>
              <Trash2 size={16} aria-hidden="true" /> {t("common.delete")}
            </Button>
          )}
          <Button block disabled={!ready} onClick={() => ready && leave(onSave({ id: reward?.id, name: name.trim(), price }))}>
            {t("common.save")}
          </Button>
        </PageBar>
      )}
    </div>
  );
}

/** The bar that asks before a reward is redeemed. */
export function RedeemQuestion({ reward, onConfirm, onCancel }: { reward: PointsReward; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const cancel = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  // The question answers a press further up: the keyboard and the screen reader go to it.
  useEffect(() => { cancel.current?.focus(); }, [reward.id]);
  return (
    <PageBar>
      <div role="group" aria-labelledby={titleId} className="flex flex-col gap-2">
        <p id={titleId} className="text-sm font-bold text-fg">{t("points.ask", { reward: reward.name, count: reward.price })}</p>
        <button
          ref={cancel}
          type="button"
          onClick={onCancel}
          className={cn(CONFIRM_BUTTON.base, CONFIRM_BUTTON.cancel)}
          aria-describedby={titleId}
          {...{ [DEVICE_BACK_ATTR]: "" }}
        >
          {t("common.cancel")}
        </button>
        <Button block onClick={onConfirm}>{t("points.redeem")}</Button>
      </div>
    </PageBar>
  );
}

/** Counts up on each of the events, and when the app is looked at again: a new day may have begun. */
export function useTickOn(events: readonly string[]): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    const shown = () => { if (document.visibilityState === "visible") again(); };
    for (const name of events) window.addEventListener(name, again);
    document.addEventListener("visibilitychange", shown);
    return () => {
      for (const name of events) window.removeEventListener(name, again);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [events]);
  return tick;
}

/** The own points, read again on every change; `null` until somebody is signed in. */
function useOwnPoints(): PointsState | null {
  const tick = useTickOn(OWN_POINTS_EVENTS);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ownPoints(), [tick]);
}

export function OwnPointsPage({ onBack, ...header }: PointsHeader & { onBack: () => void }) {
  const { t } = useTranslation();
  const page = useOwnPoints();
  const [asking, setAsking] = useState<PointsReward | null>(null);
  const [editing, setEditing] = useState<{ reward?: PointsReward } | null>(null);
  const [said, setSaid] = useState<{ refused: boolean; text: string } | null>(null);
  const askedFrom = useRef<HTMLElement | null>(null);

  const ask = (reward: PointsReward) => {
    askedFrom.current = document.activeElement as HTMLElement | null;
    setSaid(null);
    setAsking(reward);
  };
  const close = useCallback(() => { setAsking(null); askedFrom.current?.focus(); }, []);
  const refuse = () => setSaid({ refused: true, text: t("common.didNotWork") });
  const redeem = () => {
    if (!asking) return;
    const done = redeemOwn(asking.id);
    close();
    if (done.ok) setSaid({ refused: false, text: t("points.redeemed", { reward: asking.name }) });
    else refuse();
  };

  if (editing) {
    return (
      <PointsRewardPage
        key={editing.reward?.id ?? "new"}
        reward={editing.reward}
        onSave={saveOwnReward}
        onRemove={removeOwnReward}
        onBack={() => setEditing(null)}
        header={header}
      />
    );
  }
  const open = (reward?: PointsReward) => { setAsking(null); setSaid(null); setEditing({ reward }); };
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("points.titleOwn")} onBack={asking ? close : onBack} {...header} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        {page && (
          <div className="space-y-4 max-w-lg mx-auto">
            <MyPointsPart title={t("points.mineOwn")} page={page} />
            <LiveRegion tone="assertive">
              {said?.refused && <InlineError>{said.text}</InlineError>}
            </LiveRegion>
            <RewardsPart page={page} onAsk={ask} onEdit={open} onAdd={() => open()} />
            <PointsSettingsPart
              settings={page.settings}
              choices={ownPointsChoices()}
              onChange={(change) => { setSaid(null); if (!setOwnPoints(page.settings, change).ok) refuse(); }}
            />
          </div>
        )}
        <LiveRegion tone="polite" className="sr-only">{said && !said.refused && <span>{said.text}</span>}</LiveRegion>
      </div>
      {asking && <RedeemQuestion reward={asking} onConfirm={redeem} onCancel={close} />}
    </div>
  );
}
