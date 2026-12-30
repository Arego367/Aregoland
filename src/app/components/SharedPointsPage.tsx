/**
 * The page „Punkte · <name>" of a group or a house (Vision#124, card 11.78):
 * what waits for the manager, my own points, the rewards, the ranking, and how
 * points are counted. The ranking shows what everybody COLLECTED; what
 * somebody redeemed or has left stands on nobody else's page, the manager's
 * page of a person included.
 *
 * Without points here the page sets them up; whoever does becomes the manager.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Award, Bell, ChevronRight, Diff, Settings, Trash2, Trophy } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import ChoicePills from "./ChoicePills";
import InlineError from "./InlineError";
import LiveRegion from "./LiveRegion";
import NoticeBox from "./NoticeBox";
import NumberField from "./NumberField";
import TextField from "./TextField";
import { PagePart, SmallHead } from "./GroupTasksArea";
import { PageBar, PageDeleteQuestion } from "./PageBar";
import { PersonAvatar, type AvatarPerson } from "./PersonAvatar";
import {
  DIVIDED, MyPointsPart, PointsLines, PointsRewardPage, PointsSettingsPart, RedeemQuestion, RewardsPart, useTickOn, type PointsHeader,
} from "./PointsPage";
import { cn } from "./ui/utils";
import {
  createPoints, decideRedemption, endPoints, givePoints, pointsPage, pointsPerson, pointsStart, redeemPoints, removePointsReward,
  readGaveWay, savePointsReward, setPointsSettings, POINTS_EVENT, type PointsDone, type PointsPage as PointsState, type PointsReward, type PointsScope,
} from "@/app/lib/points";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";

const GIVE_MAX = 9_999;
const NOTE_MAX = 200;
/** From one more than this the ranking opens with the first five and me. */
const RANKED_AT_ONCE = 6;
const EVENTS = [POINTS_EVENT, "aregoland-group-members-changed", SPACES_CHANGED_EVENT, "storage"];

export interface SharedPoints {
  scope: PointsScope;
  /** My member id in this group or house. */
  me: string;
  /** Everybody who takes part, me among them, in the order of the member list. */
  people: AvatarPerson[];
  /** Do something and tell the others. */
  run: (act: (scope: PointsScope, me: string) => PointsDone) => PointsDone;
  /** No member any more: it reads, nothing is pressed. */
  readOnly?: boolean;
}

/** The words that differ between the places points are shared in. */
const WORDS = {
  group: { mine: "points.mineGroup", ranking: "points.rankingGroup", collected: "points.inGroup", gone: "points.deleteGoneGroup" },
  house: { mine: "points.mineHouse", ranking: "points.rankingHouse", collected: "points.inHouse", gone: "points.deleteGoneHouse" },
} as const;

type Request = PointsState["requests"][number];

function RequestsPart({ requests, personOf, onDecide }: {
  requests: Request[];
  personOf: (id: string) => AvatarPerson;
  onDecide: (request: Request, yes: boolean) => void;
}) {
  const { t } = useTranslation();
  const title = t("points.waiting");
  return (
    <PagePart label={title} head={<SmallHead icon={Bell} label={title} count={requests.length} />}>
      {requests.map((r, i) => {
        const person = personOf(r.member);
        const about = { reward: r.name, name: person.name };
        return (
          <div key={r.id} className={i > 0 ? DIVIDED : undefined}>
            <div className="flex items-center gap-2">
              <PersonAvatar entry={person} size="sm" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-fg break-words">{r.name}</div>
                <div className="text-xs text-fg-muted break-words">{person.name} · {t("reward.points", { count: r.price })}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mt-2">
              <Button size="sm" aria-label={t("points.confirmAria", about)} onClick={() => onDecide(r, true)}>{t("common.confirm")}</Button>
              <Button size="sm" variant="secondary" aria-label={t("points.declineAria", about)} onClick={() => onDecide(r, false)}>{t("common.reject")}</Button>
            </div>
          </div>
        );
      })}
    </PagePart>
  );
}

function RankingPart({ title, ranking, me, personOf, onOpen }: {
  title: string;
  ranking: PointsState["ranking"];
  me: string;
  personOf: (id: string) => AvatarPerson;
  /** The manager's way to a person. */
  onOpen?: (member: string) => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLOListElement | null>(null);
  const places = ranking.map((r, i) => ({ ...r, place: i + 1 }));
  const short = !all && places.length > RANKED_AT_ONCE;
  const shown = short ? places.filter((r) => r.place <= RANKED_AT_ONCE - 1 || r.member === me) : places;
  const row = "w-full flex items-center gap-2 min-h-[44px] py-1 text-start rounded-lg";
  return (
    <PagePart label={title} head={<SmallHead icon={Trophy} label={title} />}>
      <ol ref={list} tabIndex={-1} className="focus:outline-none">
        {shown.map((r) => {
          const person = personOf(r.member);
          const inner = (
            <>
              <span className="w-6 shrink-0 text-sm font-bold text-fg-muted tabular-nums">{r.place}.</span>
              <PersonAvatar entry={person} size="sm" />
              <span className="flex-1 min-w-0 break-words text-sm font-medium text-fg">
                {r.member === me ? t("day.peopleSelfRow", { name: person.name }) : person.name}
              </span>
              <span className="shrink-0 text-sm font-bold text-fg tabular-nums">{t("reward.points", { count: r.points })}</span>
              {onOpen && <ChevronRight size={16} className="text-fg-muted shrink-0" aria-hidden="true" />}
            </>
          );
          return (
            <li key={r.member}>
              {onOpen ? (
                <button type="button" onClick={() => onOpen(r.member)} className={cn(row, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent")}>
                  {inner}
                </button>
              ) : <div className={row}>{inner}</div>}
            </li>
          );
        })}
      </ol>
      {short && (
        <button
          type="button"
          onClick={() => { setAll(true); list.current?.focus(); }}
          className="w-full min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-fg transition-colors rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {t("points.showAllMembers", { count: places.length })}
        </button>
      )}
    </PagePart>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm min-h-[32px]">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium text-fg text-end">{children}</dd>
    </div>
  );
}

/** What a member reads instead of the settings. */
function CountingPart({ page, manager }: { page: PointsState; manager: string }) {
  const { t } = useTranslation();
  const title = t("points.counting");
  const { task, goal, bonus, expire } = page.settings;
  return (
    <PagePart label={title} head={<SmallHead icon={Settings} label={title} />}>
      <dl>
        <Fact label={t("points.manager")}>{manager}</Fact>
        <Fact label={t("points.eachTask")}>{t("reward.points", { count: task })}</Fact>
        <Fact label={t("calendarSettings.rewardGoalLabel")}>{t("calendarSettings.rewardGoalDays", { count: goal })}</Fact>
        <Fact label={t("points.weekBonus")}>{t("reward.points", { count: bonus })}</Fact>
        <Fact label={t("points.expire")}>
          {t(expire === "never" ? "calendar.recurEndNever" : expire === "month" ? "calendar.recurMonthly" : "calendar.recurYearly")}
        </Fact>
      </dl>
    </PagePart>
  );
}

/** The manager's page of one person: what they collected, and giving or taking points. */
function PersonPointsPage({ place, person, scope, me, onGive, onBack, header }: {
  place: keyof typeof WORDS;
  person: AvatarPerson;
  scope: PointsScope;
  me: string;
  onGive: (points: number, note: string) => PointsDone;
  onBack: () => void;
  header: PointsHeader;
}) {
  const { t } = useTranslation();
  const tick = useTickOn(EVENTS);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useMemo(() => pointsPerson(scope, me, person.id), [scope, me, person.id, tick]);
  const [way, setWay] = useState<"give" | "take">("give");
  const [count, setCount] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [refused, setRefused] = useState(false);
  const countId = useId();
  // The points were handed over or deleted meanwhile: this page is the manager's alone.
  useEffect(() => { if (!state) onBack(); }, [state, onBack]);
  if (!state) return null;
  const tooMany = way === "take" && count !== null && count > state.collected;
  const ready = count !== null && count > 0 && note.trim().length > 0 && !tooMany;
  const give = () => {
    if (!ready) return;
    if (onGive(way === "give" ? count : -count, note.trim()).ok) onBack();
    else setRefused(true);
  };
  const collected = t(WORDS[place].collected);
  const change = t("points.giveOrTake");
  const label = count ? t(way === "give" ? "points.give" : "points.take", { count }) : t(way === "give" ? "points.giveNone" : "points.takeNone");
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={person.name} onBack={onBack} {...header} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <PagePart label={collected} head={<SmallHead icon={Award} label={collected} />}>
            <div className="text-lg font-bold text-fg">{t("reward.points", { count: state.collected })}</div>
            <p className="text-xs text-fg-muted">{t("points.collected")}</p>
            {state.lines.length > 0 && <div className={DIVIDED}><PointsLines lines={state.lines} /></div>}
          </PagePart>
          <PagePart label={change} head={<SmallHead icon={Diff} label={change} />}>
            <p className="text-sm font-medium text-fg mb-2">{t("points.way")}</p>
            <ChoicePills<"give" | "take">
              ariaLabel={t("points.way")}
              value={way}
              onChange={(v) => { setWay(v); setRefused(false); }}
              options={[{ value: "give", label: t("points.wayGive") }, { value: "take", label: t("points.wayTake") }]}
            />
            <div className="mt-3">
              <label htmlFor={countId} className="block mb-1.5 text-sm font-medium text-fg">{t("points.howMany")}</label>
              <NumberField
                id={countId}
                value={count}
                onChange={(n) => { setCount(n); setRefused(false); }}
                ariaLabel={t("points.howMany")}
                unit={t("spaces.roomTasks.fieldRewardSuffix")}
                placeholder="5"
                min={1}
                max={GIVE_MAX}
                clampToMax
                maxLength={4}
              />
              <LiveRegion tone="polite">
                {tooMany && <InlineError className="mt-1.5">{t("points.onlyCollected", { name: person.name, count: state.collected })}</InlineError>}
              </LiveRegion>
            </div>
            <div className="mt-3">
              <TextField
                label={t("points.whatFor")}
                value={note}
                onChange={(v) => { setNote(v); setRefused(false); }}
                placeholder={t("points.whatForPlaceholder")}
                maxLength={NOTE_MAX}
              />
            </div>
            <LiveRegion tone="assertive" className="mt-3">
              {refused && <InlineError>{t("common.didNotWork")}</InlineError>}
            </LiveRegion>
          </PagePart>
        </div>
      </div>
      <PageBar><Button block disabled={!ready} onClick={give}>{label}</Button></PageBar>
    </div>
  );
}

type Sub = { what: "reward"; reward?: PointsReward } | { what: "person"; member: string };

export default function SharedPointsPage({ place, name, points, onBack, ...header }: PointsHeader & {
  place: keyof typeof WORDS;
  /** The group's or the house's name. */
  name: string;
  points: SharedPoints;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { scope, me, people, run, readOnly = false } = points;
  const words = WORDS[place];
  const tick = useTickOn(EVENTS);
  const members = people.map((p) => p.id).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const page = useMemo(() => pointsPage(scope, me, members ? members.split("\n") : []), [scope, me, members, tick]);
  const [draft, setDraft] = useState(pointsStart);
  const [sub, setSub] = useState<Sub | null>(null);
  const [asking, setAsking] = useState<PointsReward | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [said, setSaid] = useState<{ refused: boolean; text: string } | null>(null);
  const from = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);

  const manages = !!page?.manages && !readOnly;
  // Somebody else manages now: what only the manager opens closes.
  useEffect(() => { if (!manages) { setDeleting(false); setSub(null); } }, [manages]);

  const personOf = (id: string): AvatarPerson => people.find((p) => p.id === id) ?? { id, name: t("menschen.unknownLabel") };
  const done = (d: PointsDone, text: string): boolean => {
    setSaid(d.ok ? { refused: false, text } : { refused: true, text: t("common.didNotWork") });
    return d.ok;
  };
  const question = (open: () => void) => {
    from.current = document.activeElement as HTMLElement | null;
    setSaid(null);
    setAsking(null);
    setDeleting(false);
    open();
  };
  const closeQuestion = () => { setAsking(null); setDeleting(false); from.current?.focus(); };
  const openSub = (next: Sub) => { closeQuestion(); setSaid(null); setSub(next); };

  if (sub?.what === "reward" && manages) {
    return (
      <PointsRewardPage
        key={sub.reward?.id ?? "new"}
        reward={sub.reward}
        onSave={(r) => run((s, m) => savePointsReward(s, m, r))}
        onRemove={(id) => run((s, m) => removePointsReward(s, m, id))}
        onBack={() => setSub(null)}
        header={header}
      />
    );
  }
  if (sub?.what === "person" && manages) {
    return (
      <PersonPointsPage
        key={sub.member}
        place={place}
        person={personOf(sub.member)}
        scope={scope}
        me={me}
        onGive={(n, note) => run((s, m) => givePoints(s, m, sub.member, n, note))}
        onBack={() => setSub(null)}
        header={header}
      />
    );
  }

  const redeem = () => {
    if (!asking) return;
    const d = run((s, m) => redeemPoints(s, m, asking.id));
    const waits = d.ok && d.items.some((i) => i.kind === "redemption" && i.item.status === "asked");
    closeQuestion();
    // The button has gone with a request that waits.
    if (waits) body.current?.focus();
    done(d, waits ? t("points.waitingFor", { name: personOf(page?.manager ?? "").name }) : t("points.redeemed", { reward: asking.name }));
  };
  const decide = (r: Request, yes: boolean) => {
    const date = new Date().toLocaleDateString(i18n.language, { day: "numeric", month: "long" });
    // The pressed button goes with its request.
    if (done(run((s, m) => decideRedemption(s, m, r.id, yes)), yes ? t("points.redeemed", { reward: r.name }) : `${r.name}: ${t("points.declinedOn", { date })}`)) body.current?.focus();
  };
  const remove = () => {
    const d = run(endPoints);
    setDeleting(false);
    if (done(d, "")) onBack();
  };

  const refusal = <LiveRegion tone="assertive">{said?.refused && <InlineError>{said.text}</InlineError>}</LiveRegion>;
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("kreis.areaPageTitle", { area: t("kreis.areaPoints"), name })} onBack={asking || deleting ? closeQuestion : onBack} {...header} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div ref={body} tabIndex={-1} className="space-y-4 max-w-lg mx-auto focus:outline-none">
          {page ? (
            <>
              {page.gaveWay && (
                <NoticeBox tone="accent">
                  <p>{t(page.gaveWay.manages ? "points.gaveWay" : "points.gaveWayOnly", { name: personOf(page.gaveWay.to).name })}</p>
                  <Button variant="secondary" size="sm" className="mt-2" onClick={() => { if (readGaveWay(scope).ok) body.current?.focus(); }}>
                    {t("points.gaveWayOk")}
                  </Button>
                </NoticeBox>
              )}
              {manages && page.requests.length > 0 && <RequestsPart requests={page.requests} personOf={personOf} onDecide={decide} />}
              <MyPointsPart title={t(words.mine)} page={page} />
              {refusal}
              <RewardsPart
                page={page}
                manager={personOf(page.manager).name}
                onAsk={readOnly ? undefined : (r) => question(() => setAsking(r))}
                onEdit={manages ? (reward) => openSub({ what: "reward", reward }) : undefined}
                onAdd={manages ? () => openSub({ what: "reward" }) : undefined}
              />
              <RankingPart
                title={t(words.ranking)}
                ranking={page.ranking}
                me={me}
                personOf={personOf}
                onOpen={manages ? (member) => openSub({ what: "person", member }) : undefined}
              />
              {manages ? (
                <PointsSettingsPart
                  settings={page.settings}
                  choices={page.choices}
                  onChange={(change) => {
                    const d = run((s, m) => setPointsSettings(s, m, { ...page.settings, ...change }));
                    setSaid(d.ok ? null : { refused: true, text: t("common.didNotWork") });
                  }}
                  above={<dl><Fact label={t("points.manager")}>{t("day.peopleSelfRow", { name: personOf(me).name })}</Fact></dl>}
                  below={(
                    <Button variant="secondary" size="sm" onClick={() => question(() => setDeleting(true))}>
                      <Trash2 size={16} aria-hidden="true" /> {t("points.delete")}
                    </Button>
                  )}
                />
              ) : <CountingPart page={page} manager={personOf(page.manager).name} />}
            </>
          ) : !readOnly && (
            <>
              <PointsSettingsPart
                settings={draft.settings}
                choices={draft.choices}
                onChange={(change) => setDraft((d) => ({ ...d, settings: { ...d.settings, ...change } }))}
              />
              {refusal}
            </>
          )}
        </div>
        <LiveRegion tone="polite" className="sr-only">{said && !said.refused && <span>{said.text}</span>}</LiveRegion>
      </div>
      {!page && !readOnly && (
        <PageBar>
          <NoticeBox tone="info">{t("points.youManage")}</NoticeBox>
          <Button block onClick={() => { if (done(run((s, m) => createPoints(s, m, draft.settings)), "")) body.current?.focus(); }}>{t("points.setUp")}</Button>
        </PageBar>
      )}
      {page && asking && <RedeemQuestion reward={asking} onConfirm={redeem} onCancel={closeQuestion} />}
      {deleting && (
        <PageDeleteQuestion title={t("points.deleteAll")} finalDescription={t(words.gone)} onConfirm={remove} onCancel={closeQuestion} />
      )}
    </div>
  );
}
