/**
 * Wünsche — the member side of a house's wish forum (2702, sheet
 * `Designer/In-Bau/Wuensche-App-2702.html`, list variant A; card 6.135).
 *
 * List: search, sort pills Neu · Stimmen · Kategorie · Umstritten, „Abgelehnte
 * zeigen", cards with Ja/Nein (0.1.95), 10 first and the next 10 as the end of
 * the list comes into view; „Wunsch schreiben" fixed at the foot. A wish: text,
 * who and when, Ja/Nein, „Unsere Antwort" (0.1.96) right under it, sub-points
 * with their own vote and answer, comments in order (a hidden one stays as
 * „Ausgeblendet — Grund"). Every wish, sub-point and comment of someone else
 * has a ⋯ → „Melden" → Beleidigung / Spam. Nowhere „Bearbeiten" or „Löschen".
 *
 * A running lock stands where writing is (6.65's rule, no page of its own):
 * the notice replaces „Wunsch schreiben", the pairs become text lines.
 *
 * Everything shown is read from the records each time (`space-wishes-list`);
 * this component stores nothing.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, MoreVertical, Plus, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Badge from "@/app/components/Badge";
import Button from "@/app/components/Button";
import ChoicePills from "@/app/components/ChoicePills";
import LiveRegion from "@/app/components/LiveRegion";
import NoticeBox from "@/app/components/NoticeBox";
import SelectField from "@/app/components/SelectField";
import TextField from "@/app/components/TextField";
import Toggle from "@/app/components/Toggle";
import AppMenu from "@/app/components/AppMenu";
import { AdaptiveSheet, DialogClose, DialogTitle } from "@/app/components/ui/AppDialog";
import YesNoPair from "@/app/components/spaces/YesNoPair";
import VerdictCard, { WishStatusBadge } from "@/app/components/spaces/VerdictCard";
import type { Space } from "@/app/lib/spaces-domain";
import { useWishNames, useWishesVersion } from "@/app/hooks/use-space-wishes";
import type { UserIdentity } from "@/app/auth/identity";
import {
  WISH_COMMENT_MAX, WISH_POINT_MAX, WISH_TEXT_MAX,
  addWishComment, addWishPoint, castWishVote, ownWishLockNotice, postWish, readWishRules,
  reportWishItem, requestSpaceWishes, wishMemberIdOf,
  type WishVote, type WishWriteResult,
} from "@/app/lib/space-wishes";
import {
  WISH_SEARCH_MIN_LETTERS, buildWishViews, filterWishes, similarWishes, sortWishes, wishPage,
  type WishSort, type WishView,
} from "@/app/lib/space-wishes-list";
import type { WishOffence } from "@/app/lib/space-wishes-rules";

interface WishesTabProps {
  space: Space;
  identity: UserIdentity | null;
  /** A wish to open right away (deep link from an answer notice). */
  openWishId?: string | null;
  onOpenWishConsumed?: () => void;
}

export default function WishesTab({ space, identity, openWishId, onOpenWishConsumed }: WishesTabProps) {
  const { t, i18n } = useTranslation();
  const version = useWishesVersion(space.id);
  const nameOf = useWishNames(space);
  const meId = identity?.deviceId ? wishMemberIdOf(space, identity.deviceId) : null;

  const [sort, setSort] = useState<WishSort>("neu");
  const [showRejected, setShowRejected] = useState(false);
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => { requestSpaceWishes(space.id); }, [space.id]);
  useEffect(() => {
    if (!openWishId) return;
    setOpenId(openWishId);
    onOpenWishConsumed?.();
  }, [openWishId, onOpenWishConsumed]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal of the store
  const views = useMemo(() => buildWishViews(space.id, meId), [space.id, meId, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- same signal
  const lock = useMemo(() => ownWishLockNotice(space.id), [space.id, version]);
  const rules = useMemo(() => readWishRules(space.id), [space.id, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const shown = filterWishes(views, showRejected);
    return query.trim().length >= WISH_SEARCH_MIN_LETTERS ? similarWishes(shown, query, shown.length) : sortWishes(shown, sort);
  }, [views, showRejected, query, sort]);
  const page = wishPage(list, pages);

  // The next 10 as the end of the list comes into view.
  const endRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = endRef.current;
    if (!el || typeof IntersectionObserver === "undefined" || page.length >= list.length) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setPages((p) => p + 1);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [page.length, list.length]);

  const say = (r: WishWriteResult, okText?: string) => {
    if (r.ok) { if (okText) setStatus(okText); return; }
    if (r.reason === "locked") setStatus(t("spaces.wishes.errorLocked"));
    else if (r.reason === "full") setStatus(t("spaces.wishes.errorFull"));
    else if (r.reason === "feature-off") setStatus(t("spaces.wishes.errorOff"));
    else setStatus(t("spaces.wishes.errorFailed"));
  };
  const vote = (itemId: string) => lock ? undefined : (v: WishVote | null) => { void castWishVote(space.id, itemId, v).then((r) => say(r)); };
  const report = (targetId: string, targetKind: "wish" | "point" | "comment", offence: WishOffence) => {
    void reportWishItem(space.id, targetId, targetKind, offence).then((r) => say(r, t("spaces.wishes.reported")));
  };
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric" });
  const answeredBy = (byId: string) => nameOf(byId);

  const reportMenu = (authorId: string, targetId: string, kind: "wish" | "point" | "comment", label: string) =>
    authorId === meId ? null : (
      <AppMenu
        label={label}
        trigger={
          <button type="button" aria-label={label}
            className="flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <MoreVertical size={18} aria-hidden="true" />
          </button>
        }
        actions={[{
          id: "report", label: t("spaces.wishes.report"),
          submenu: [
            { id: "insult", label: t("spaces.wishes.offence_insult"), onClick: () => report(targetId, kind, "insult") },
            { id: "spam", label: t("spaces.wishes.offence_spam"), onClick: () => report(targetId, kind, "spam") },
          ],
        }]}
      />
    );

  const lockNotice = lock && (
    <NoticeBox tone="warning">
      <p>{t("spaces.wishes.lockedUntil", { date: date(lock.until) })}</p>
      {lock.reason && <p className="mt-1">{lock.reason}</p>}
      {lock.points > 0 && <p className="mt-1">{t("spaces.wishes.lockedPoints", { count: lock.points, days: rules.windowDays })}</p>}
    </NoticeBox>
  );

  const open = openId ? views.find((v) => v.id === openId) ?? null : null;

  return (
    <div className="space-y-3 pb-24">
      <LiveRegion tone="polite">{status}</LiveRegion>
      {open ? (
        <WishDetail
          wish={open}
          spaceId={space.id}
          locked={!!lock}
          lockNotice={lockNotice}
          nameOf={nameOf}
          answeredBy={answeredBy}
          date={date}
          vote={vote}
          reportMenu={reportMenu}
          onBack={() => setOpenId(null)}
          say={say}
        />
      ) : (
        <>
          <TextField form="search" value={query} onChange={(v) => { setQuery(v); setPages(1); }} ariaLabel={t("spaces.wishes.search")} placeholder={t("spaces.wishes.search")} />
          <ChoicePills
            ariaLabel={t("spaces.wishes.sortLabel")}
            value={sort}
            onChange={(v) => { setSort(v); setPages(1); }}
            options={(["neu", "stimmen", "kategorie", "umstritten"] as const).map((s) => ({ value: s, label: t(`spaces.wishes.sort_${s}`) }))}
          />
          <label className="flex min-h-[44px] items-center justify-between gap-3 text-sm text-fg">
            <span>{t("spaces.wishes.showRejected")}</span>
            <Toggle checked={showRejected} onChange={(v) => { setShowRejected(v); setPages(1); }} aria-label={t("spaces.wishes.showRejected")} />
          </label>
          {list.length === 0 ? (
            <p className="py-8 text-center text-sm text-fg-muted">{views.length === 0 ? t("spaces.wishes.empty") : t("spaces.wishes.noMatch")}</p>
          ) : (
            <ul className="space-y-2">
              {page.map((w) => (
                <li key={w.id}>
                  <WishCard wish={w} vote={vote} onOpen={() => setOpenId(w.id)} reportMenu={reportMenu} />
                </li>
              ))}
            </ul>
          )}
          <div ref={endRef} aria-hidden="true" />
          <div className="sticky bottom-2">
            {lockNotice || (
              <Button variant="primary" block onClick={() => setComposeOpen(true)}>
                <Plus size={16} aria-hidden="true" /> {t("spaces.wishes.write")}
              </Button>
            )}
          </div>
        </>
      )}
      <ComposeSheet
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        spaceId={space.id}
        views={views}
        categories={rules.categories}
        onGoTo={(id) => { setComposeOpen(false); setOpenId(id); }}
        onSent={(r) => { say(r, t("spaces.wishes.sent")); if (r.ok) setComposeOpen(false); }}
      />
    </div>
  );
}

type ReportMenu = (authorId: string, targetId: string, kind: "wish" | "point" | "comment", label: string) => React.ReactNode;
type Vote = (itemId: string) => ((v: WishVote | null) => void) | undefined;

function WishCard({ wish, vote, onOpen, reportMenu }: { wish: WishView; vote: Vote; onOpen: () => void; reportMenu: ReportMenu }) {
  const { t } = useTranslation();
  if (wish.hidden) {
    return (
      <div className="rounded-xl border border-line bg-surface p-3 text-sm italic text-fg-muted">
        {t("spaces.wishes.hiddenLine", { reason: wish.hidden.reason })}
      </div>
    );
  }
  return (
    <article className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-start gap-2">
        <button type="button" onClick={onOpen}
          className="flex-1 min-w-0 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg">
          <p className="text-sm font-semibold text-fg line-clamp-3 break-words">{wish.text}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-muted">
            <Badge>{wish.category}</Badge>
            {wish.status !== "neu" && <WishStatusBadge status={wish.status} />}
            {wish.points.length > 0 && <span>{t("spaces.wishes.pointCount", { count: wish.points.length })}</span>}
            {wish.comments.length > 0 && <span>{t("spaces.wishes.commentCount", { count: wish.comments.length })}</span>}
          </div>
        </button>
        {reportMenu(wish.authorId, wish.id, "wish", t("spaces.wishes.moreAbout", { text: wish.text.slice(0, 40) }))}
      </div>
      <div className="mt-2">
        <YesNoPair ja={wish.counts.ja} nein={wish.counts.nein} mine={wish.mine} onVote={vote(wish.id)} klein
          ariaLabel={t("spaces.wishes.voteOn", { text: wish.text.slice(0, 60) })} />
      </div>
    </article>
  );
}

interface WishDetailProps {
  wish: WishView;
  spaceId: string;
  locked: boolean;
  lockNotice: React.ReactNode;
  nameOf: (id: string) => string;
  answeredBy: (id: string) => string;
  date: (iso: string) => string;
  vote: Vote;
  reportMenu: ReportMenu;
  onBack: () => void;
  say: (r: WishWriteResult, okText?: string) => void;
}

function WishDetail({ wish, spaceId, locked, lockNotice, nameOf, answeredBy, date, vote, reportMenu, onBack, say }: WishDetailProps) {
  const { t } = useTranslation();
  const [point, setPoint] = useState("");
  const [comment, setComment] = useState("");
  const [addingPoint, setAddingPoint] = useState(false);
  return (
    <div className="space-y-3">
      <Button variant="ghost" onClick={onBack}>
        <ArrowLeft size={16} className="rtl-mirror" aria-hidden="true" /> {t("spaces.wishes.backToList")}
      </Button>
      <article className="rounded-xl border border-line bg-surface p-3">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            {wish.hidden
              ? <p className="text-sm italic text-fg-muted">{t("spaces.wishes.hiddenLine", { reason: wish.hidden.reason })}</p>
              : <h3 className="text-base font-semibold text-fg whitespace-pre-wrap break-words">{wish.text}</h3>}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-muted">
              <Badge>{wish.category}</Badge>
              <span>{t("spaces.wishes.byOn", { name: nameOf(wish.authorId), date: date(wish.createdAt) })}</span>
            </div>
          </div>
          {!wish.hidden && reportMenu(wish.authorId, wish.id, "wish", t("spaces.wishes.moreAbout", { text: wish.text.slice(0, 40) }))}
        </div>
        {!wish.hidden && (
          <div className="mt-3">
            <YesNoPair ja={wish.counts.ja} nein={wish.counts.nein} mine={wish.mine} onVote={vote(wish.id)}
              ariaLabel={t("spaces.wishes.voteOn", { text: wish.text.slice(0, 60) })} />
          </div>
        )}
      </article>

      {wish.verdict && (
        <VerdictCard status={wish.verdict.status} reason={wish.verdict.reason} at={wish.verdict.updatedAt} by={answeredBy(wish.verdict.byId)} />
      )}

      <section aria-label={t("spaces.wishes.points")} className="space-y-2">
        <h4 className="text-xs font-bold uppercase tracking-wider text-fg-muted">{t("spaces.wishes.points")}</h4>
        {wish.points.map((p) => (
          <div key={p.id} className="rounded-xl border border-line bg-surface p-3">
            {p.hidden ? (
              <p className="text-sm italic text-fg-muted">{t("spaces.wishes.hiddenLine", { reason: p.hidden.reason })}</p>
            ) : (
              <>
                <div className="flex items-start gap-2">
                  <p className="flex-1 min-w-0 text-sm text-fg break-words">{p.text}</p>
                  {p.status !== "neu" && <WishStatusBadge status={p.status} />}
                  {reportMenu(p.authorId, p.id, "point", t("spaces.wishes.moreAbout", { text: p.text.slice(0, 40) }))}
                </div>
                <div className="mt-2">
                  <YesNoPair ja={p.counts.ja} nein={p.counts.nein} mine={p.mine} onVote={vote(p.id)} klein
                    ariaLabel={t("spaces.wishes.voteOn", { text: p.text.slice(0, 60) })} />
                </div>
                {p.verdict && (
                  <div className="mt-2">
                    <VerdictCard compact status={p.verdict.status} reason={p.verdict.reason} at={p.verdict.updatedAt} by={answeredBy(p.verdict.byId)} />
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {!locked && (addingPoint ? (
          <div className="space-y-2">
            <TextField value={point} onChange={setPoint} label={t("spaces.wishes.newPoint")} maxLength={WISH_POINT_MAX} autoFocus
              hint={t("spaces.wishes.noChangeAfter")} />
            <div className="flex gap-2">
              <Button variant="primary" disabled={!point.trim()} onClick={() => {
                void addWishPoint(spaceId, wish.id, point).then((r) => { say(r, t("spaces.wishes.pointAdded")); if (r.ok) { setPoint(""); setAddingPoint(false); } });
              }}>{t("spaces.wishes.add")}</Button>
              <Button variant="ghost" onClick={() => { setPoint(""); setAddingPoint(false); }}>{t("common.cancel")}</Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={() => setAddingPoint(true)}>
            <Plus size={16} aria-hidden="true" /> {t("spaces.wishes.addPoint")}
          </Button>
        ))}
      </section>

      <section aria-label={t("spaces.wishes.comments")} className="space-y-2">
        <h4 className="text-xs font-bold uppercase tracking-wider text-fg-muted">{t("spaces.wishes.comments")}</h4>
        {wish.comments.map((c) => (
          <div key={c.id} className="rounded-xl border border-line bg-surface p-3">
            {c.hidden ? (
              <p className="text-sm italic text-fg-muted">{t("spaces.wishes.hiddenLine", { reason: c.hidden.reason })}</p>
            ) : (
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] text-fg-muted">{t("spaces.wishes.byOn", { name: nameOf(c.authorId), date: date(c.createdAt) })}</p>
                  <p className="mt-0.5 text-sm text-fg whitespace-pre-wrap break-words">{c.text}</p>
                </div>
                {reportMenu(c.authorId, c.id, "comment", t("spaces.wishes.moreAbout", { text: c.text.slice(0, 40) }))}
              </div>
            )}
          </div>
        ))}
        {locked ? lockNotice : (
          <div className="space-y-2">
            <TextField form="multiline" rows={2} value={comment} onChange={setComment} label={t("spaces.wishes.newComment")} maxLength={WISH_COMMENT_MAX} />
            <Button variant="secondary" disabled={!comment.trim()} onClick={() => {
              void addWishComment(spaceId, wish.id, comment).then((r) => { say(r, t("spaces.wishes.commentAdded")); if (r.ok) setComment(""); });
            }}>{t("spaces.wishes.sendComment")}</Button>
          </div>
        )}
      </section>
    </div>
  );
}

interface ComposeSheetProps {
  open: boolean;
  onClose: () => void;
  spaceId: string;
  views: WishView[];
  categories: string[];
  onGoTo: (wishId: string) => void;
  onSent: (r: WishWriteResult) => void;
}

function ComposeSheet({ open, onClose, spaceId, views, categories, onGoTo, onSent }: ComposeSheetProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) { setText(""); setCategory(null); setBusy(false); } }, [open]);
  const matches = useMemo(() => similarWishes(filterWishes(views, true), text), [views, text]);
  return (
    <AdaptiveSheet open={open} onClose={onClose} ariaLabel={t("spaces.wishes.write")}>
      <div className="flex items-start justify-between gap-4">
        <DialogTitle className="text-lg font-semibold">{t("spaces.wishes.write")}</DialogTitle>
        <DialogClose asChild>
          <button type="button" aria-label={t("common.close")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </DialogClose>
      </div>
      <div className="mt-3 space-y-3">
        <TextField form="multiline" rows={3} value={text} onChange={setText} label={t("spaces.wishes.textLabel")} maxLength={WISH_TEXT_MAX} autoFocus />
        {matches.length > 0 && (
          <section aria-label={t("spaces.wishes.existsTitle")} className="space-y-2">
            <h3 className="text-sm font-semibold text-fg">{t("spaces.wishes.existsTitle")}</h3>
            <ul className="space-y-1.5">
              {matches.map((m) => (
                <li key={m.id} className="flex items-center gap-2 rounded-lg border border-line bg-surface p-2">
                  <span className="flex-1 min-w-0 truncate text-sm text-fg">{m.text}</span>
                  <Button variant="ghost" size="sm" onClick={() => onGoTo(m.id)}>{t("spaces.wishes.voteThere")}</Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {/* Short lists as pills (0.1.15, 2–4 entries), a longer one as a select field (0.1.32). */}
        {categories.length <= 4 ? (
          <div>
            <p className="mb-1.5 text-sm font-semibold text-fg">{t("spaces.wishes.category")}</p>
            <ChoicePills ariaLabel={t("spaces.wishes.category")} value={category} onChange={setCategory}
              options={categories.map((c) => ({ value: c, label: c }))} />
          </div>
        ) : (
          <SelectField label={t("spaces.wishes.category")} value={category} onChange={setCategory}
            placeholder={t("spaces.wishes.categoryPick")} options={categories.map((c) => ({ value: c, label: c }))} />
        )}
        <NoticeBox tone="info">{t("spaces.wishes.noChangeAfterWish")}</NoticeBox>
        <Button variant="primary" block disabled={busy || !text.trim() || !category} onClick={() => {
          if (!category) return;
          setBusy(true);
          void postWish(spaceId, { text, category }).then((r) => { setBusy(false); onSent(r); });
        }}>{t("spaces.wishes.send")}</Button>
      </div>
    </AdaptiveSheet>
  );
}
