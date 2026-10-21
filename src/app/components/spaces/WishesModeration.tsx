/**
 * Wünsche — what a moderator has beyond the member side (2702, sheet
 * `Designer/In-Bau/Wuensche-Hausbesitzer-2702.html`; card 6.135). Shown only
 * to the founder and holders of „Wünsche moderieren“.
 *
 *  - `AnswerSheet`: status pills, the reason (sending stays off without a
 *    sentence), and how many people the answer reaches. One sheet for one wish
 *    or for several chosen sub-points („erst diese 3“).
 *  - `HideSheet`: hide a wish, sub-point or comment with its reason.
 *  - `ReportsView`: open reports first; one opens to the reported text, the
 *    reason, how often and by whom, the person's points, the sentence what
 *    „Verstoß“ results in, and Kein Verstoß / Nur ausblenden / Verstoß +N.
 *  - `LocksView`: everyone with points or a lock — points with date, reason
 *    and expiry („Punkt zurücknehmen“), the lock's end, „Sperre geben“
 *    (duration suggested from the points, reason required) and „Sperre aufheben“.
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import ChoicePills from "@/app/components/ChoicePills";
import NoticeBox from "@/app/components/NoticeBox";
import SelectField from "@/app/components/SelectField";
import TextField from "@/app/components/TextField";
import { AdaptiveSheet, DialogClose, DialogTitle } from "@/app/components/ui/AppDialog";
import { useWishNames, useWishesVersion } from "@/app/hooks/use-space-wishes";
import {
  WISH_REASON_MAX, WISH_STATUSES, decideWishReport, liftWishLock, readWishRecords, revokeWishPoints,
  setWishHidden, setWishLock, setWishVerdicts, verdictAudience,
  type WishComment, type WishEntry, type WishPoint, type WishReport, type WishStatus, type WishWriteResult,
} from "@/app/lib/space-wishes";
import { previewWishDecision, suggestedLockDays, wishReportQueue, wishSanctionPeople } from "@/app/lib/space-wishes-moderation";
import type { WishOffence } from "@/app/lib/space-wishes-rules";
import type { Space } from "@/app/lib/spaces-domain";

const DURATIONS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365];

function SheetHead({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-start justify-between gap-4">
      <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
      <DialogClose asChild>
        <button type="button" aria-label={t("common.close")}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </DialogClose>
    </div>
  );
}

export interface AnswerTarget {
  items: { itemId: string; itemKind: "wish" | "point" }[];
  /** The current status, when one item is answered again („Antwort ändern“). */
  status?: WishStatus;
  reason?: string;
}

export function AnswerSheet({ space, meId, target, onClose, say }: {
  space: Space; meId: string | null; target: AnswerTarget | null; onClose: () => void;
  say: (r: WishWriteResult, okText?: string) => void;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<WishStatus | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setStatus(target?.status && target.status !== "neu" ? target.status : null);
    setReason(target?.reason ?? "");
    setBusy(false);
  }, [target]);
  const reach = target ? verdictAudience(space.id, target.items.map((i) => i.itemId), meId).length : 0;
  const title = target && target.items.length > 1 ? t("spaces.wishes.answerMany", { count: target.items.length }) : t("spaces.wishes.answer");
  return (
    <AdaptiveSheet open={!!target} onClose={onClose} ariaLabel={title}>
      <SheetHead title={title} />
      <div className="mt-3 space-y-3">
        <ChoicePills ariaLabel={t("spaces.wishes.statusLabel")} value={status} onChange={setStatus}
          options={WISH_STATUSES.filter((s) => s !== "neu").map((s) => ({ value: s, label: t(`spaces.wishes.status_${s}`) }))} />
        <TextField form="multiline" rows={3} value={reason} onChange={setReason} label={t("spaces.wishes.reason")}
          maxLength={WISH_REASON_MAX} hint={t("spaces.wishes.reasonHint")} />
        <p className="text-[11px] text-fg-muted">{t("spaces.wishes.answerReach", { count: reach })}</p>
        <Button variant="primary" block disabled={busy || !status || !reason.trim() || !target} onClick={() => {
          if (!status || !target) return;
          setBusy(true);
          void setWishVerdicts(space.id, target.items, status, reason).then((rs) => {
            setBusy(false);
            const bad = rs.find((r) => !r.ok);
            say(bad ?? rs[0], t("spaces.wishes.answerSent"));
            if (!bad) onClose();
          });
        }}>{t("spaces.wishes.answerSend")}</Button>
      </div>
    </AdaptiveSheet>
  );
}

export interface HideTarget {
  targetId: string;
  targetKind: "wish" | "point" | "comment";
}

export function HideSheet({ spaceId, target, onClose, say }: {
  spaceId: string; target: HideTarget | null; onClose: () => void; say: (r: WishWriteResult, okText?: string) => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<WishOffence | null>(null);
  useEffect(() => { setReason(null); }, [target]);
  return (
    <AdaptiveSheet open={!!target} onClose={onClose} ariaLabel={t("spaces.wishes.hide")}>
      <SheetHead title={t("spaces.wishes.hide")} />
      <div className="mt-3 space-y-3">
        <p className="text-sm text-fg-muted">{t("spaces.wishes.hideWhy")}</p>
        <ChoicePills ariaLabel={t("spaces.wishes.reason")} value={reason} onChange={setReason}
          options={[{ value: "insult", label: t("spaces.wishes.offence_insult") }, { value: "spam", label: t("spaces.wishes.offence_spam") }]} />
        <Button variant="primary" block disabled={!reason || !target} onClick={() => {
          if (!reason || !target) return;
          void setWishHidden(spaceId, target.targetId, target.targetKind, true, t(`spaces.wishes.offence_${reason}`))
            .then((r) => { say(r, t("spaces.wishes.hidden")); if (r.ok) onClose(); });
        }}>{t("spaces.wishes.hide")}</Button>
      </div>
    </AdaptiveSheet>
  );
}

/** The text of a reported item, as this device holds it. */
function itemText(spaceId: string, kind: "wish" | "point" | "comment", id: string): { text: string; authorId: string } | null {
  const r = readWishRecords<WishEntry | WishPoint | WishComment>(kind, spaceId).find((x) => x.id === id);
  return r ? { text: r.text, authorId: r.authorId } : null;
}

export function ReportsView({ space, say }: { space: Space; say: (r: WishWriteResult, okText?: string) => void }) {
  const { t, i18n } = useTranslation();
  const version = useWishesVersion(space.id);
  const nameOf = useWishNames(space);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal of the store
  const queue = useMemo(() => wishReportQueue(space.id), [space.id, version]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric" });

  const open = openId ? queue.find((g) => g.targetId === openId) ?? null : null;
  if (open) {
    const item = itemText(space.id, open.targetKind, open.targetId);
    const offence = open.offences[0];
    const reporters = [...new Set(readWishRecords<WishReport>("report", space.id).filter((r) => r.targetId === open.targetId).map((r) => r.reporterId))];
    const pv = item ? previewWishDecision(space.id, item.authorId, offence) : null;
    const decide = (outcome: "violation" | "hide-only" | "no-violation") => {
      setBusy(true);
      void decideWishReport(space.id, {
        targetId: open.targetId, targetKind: open.targetKind, offence, outcome, hideReason: t(`spaces.wishes.offence_${offence}`),
      }).then((r) => { setBusy(false); say(r, t("spaces.wishes.decided")); if (r.ok) setOpenId(null); });
    };
    return (
      <div className="space-y-3">
        <Button data-device-back variant="ghost" onClick={() => setOpenId(null)}>
          <ArrowLeft size={16} className="rtl-mirror" aria-hidden="true" /> {t("spaces.wishes.tabReports")}
        </Button>
        <div className="rounded-xl border border-dashed border-line-strong bg-surface p-3">
          <p className="text-sm text-fg whitespace-pre-wrap break-words">{item?.text ?? t("spaces.wishes.reportedGone")}</p>
        </div>
        <p className="text-sm text-fg">
          {t("spaces.wishes.reportedAs", { reason: open.offences.map((o) => t(`spaces.wishes.offence_${o}`)).join(", "), count: open.count })}
        </p>
        <p className="text-[11px] text-fg-muted">{t("spaces.wishes.reportedBy", { names: reporters.map(nameOf).join(", ") })}</p>
        {item && pv && (
          <>
            <p className="text-sm text-fg">{t("spaces.wishes.personPoints", { name: nameOf(item.authorId), count: pv.current })}</p>
            <NoticeBox tone="info">
              {pv.lockDays > 0 && pv.until
                ? t("spaces.wishes.previewLock", { add: pv.add, total: pv.total, count: pv.lockDays, date: date(pv.until) })
                : t("spaces.wishes.previewNotice", { add: pv.add, total: pv.total })}
              {pv.banSuggest && <span className="block mt-1">{t("spaces.wishes.previewBan")}</span>}
            </NoticeBox>
            <div className="space-y-2">
              <Button variant="secondary" block disabled={busy} onClick={() => decide("no-violation")}>{t("spaces.wishes.decideNone")}</Button>
              <Button variant="secondary" block disabled={busy} onClick={() => decide("hide-only")}>{t("spaces.wishes.decideHide")}</Button>
              <Button variant="primary" block disabled={busy} onClick={() => decide("violation")}>
                {t("spaces.wishes.decideViolation", { reason: t(`spaces.wishes.offence_${offence}`), add: pv.add })}
              </Button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (queue.length === 0) return <p className="py-8 text-center text-sm text-fg-muted">{t("spaces.wishes.noReports")}</p>;
  return (
    <ul className="space-y-2">
      {queue.map((g) => {
        const item = itemText(space.id, g.targetKind, g.targetId);
        return (
          <li key={g.targetId}>
            <button type="button" onClick={() => setOpenId(g.targetId)}
              className="w-full rounded-xl border border-line bg-surface p-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <p className="text-sm text-fg line-clamp-2 break-words">{item?.text ?? t("spaces.wishes.reportedGone")}</p>
              <p className="mt-1 text-[11px] text-fg-muted">
                {t("spaces.wishes.reportedAs", { reason: g.offences.map((o) => t(`spaces.wishes.offence_${o}`)).join(", "), count: g.count })}
                {" · "}{g.open ? t("spaces.wishes.reportOpen") : t("spaces.wishes.reportDecided")}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function LocksView({ space, say }: { space: Space; say: (r: WishWriteResult, okText?: string) => void }) {
  const { t, i18n } = useTranslation();
  const version = useWishesVersion(space.id);
  const nameOf = useWishNames(space);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal of the store
  const people = useMemo(() => wishSanctionPeople(space.id), [space.id, version]);
  const [lockFor, setLockFor] = useState<string | null>(null);
  const [days, setDays] = useState(1);
  const [reason, setReason] = useState("");
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric" });
  useEffect(() => {
    if (lockFor) { setDays(suggestedLockDays(space.id, lockFor)); setReason(""); }
  }, [lockFor, space.id]);

  return (
    <div className="space-y-2">
      {people.length === 0 && <p className="py-8 text-center text-sm text-fg-muted">{t("spaces.wishes.noSanctions")}</p>}
      {people.map((p) => (
        <section key={p.personId} className="rounded-xl border border-line bg-surface p-3 space-y-2" aria-label={nameOf(p.personId)}>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-fg">{nameOf(p.personId)}</h4>
            <span className="text-[11px] text-fg-muted">{t("spaces.wishes.pointsCount", { count: p.points })}</span>
          </div>
          {p.entries.map((e) => (
            <div key={e.targetId} className="flex items-center justify-between gap-2 text-[12px] text-fg-muted">
              <span>{t("spaces.wishes.pointEntry", { count: e.points, reason: t(`spaces.wishes.offence_${e.offence}`), date: date(e.decidedAt), until: date(e.expiresAt) })}</span>
              <Button variant="ghost" size="sm" onClick={() => { void revokeWishPoints(space.id, e.targetId).then((r) => say(r, t("spaces.wishes.pointsRevoked"))); }}>
                {t("spaces.wishes.revokePoint")}
              </Button>
            </div>
          ))}
          {p.lockedUntil ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-warning">{t("spaces.wishes.lockedUntilShort", { date: date(p.lockedUntil) })}</span>
              <Button variant="secondary" size="sm" onClick={() => { void liftWishLock(space.id, p.personId).then((r) => say(r, t("spaces.wishes.lockLifted"))); }}>
                {t("spaces.wishes.liftLock")}
              </Button>
            </div>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setLockFor(p.personId)}>{t("spaces.wishes.giveLock")}</Button>
          )}
        </section>
      ))}
      <AdaptiveSheet open={!!lockFor} onClose={() => setLockFor(null)} ariaLabel={t("spaces.wishes.giveLock")}>
        <SheetHead title={t("spaces.wishes.giveLock")} />
        <div className="mt-3 space-y-3">
          <p className="text-sm text-fg">{lockFor ? nameOf(lockFor) : ""}</p>
          <SelectField label={t("spaces.wishes.lockDuration")} value={days} onChange={setDays}
            options={[...new Set([...DURATIONS, days])].sort((a, b) => a - b).map((d) => ({ value: d, label: t("spaces.wishes.rulesDays", { count: d }) }))} />
          <TextField form="multiline" rows={2} value={reason} onChange={setReason} label={t("spaces.wishes.reason")}
            maxLength={WISH_REASON_MAX} hint={t("spaces.wishes.lockReasonHint")} />
          <Button variant="primary" block disabled={!reason.trim() || !lockFor} onClick={() => {
            if (!lockFor) return;
            void setWishLock(space.id, lockFor, days, reason).then((r) => { say(r, t("spaces.wishes.lockGiven")); if (r.ok) setLockFor(null); });
          }}>{t("spaces.wishes.giveLock")}</Button>
        </div>
      </AdaptiveSheet>
    </div>
  );
}
