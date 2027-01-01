// 1383 Phase 3: Reports-Tab (Meldungen-Inbox) aus SpacesScreen.tsx extrahiert.
// Aufgabe 1171b: Rollenspezifische Meldungs-Inbox. Setzen/Aufheben von
// Soft-Blocks bzw. Permanent-Bans übernehmen die Handler im Parent (SpacesScreen).

import { pageSectionName } from "@/app/lib/page-section-name";
import { appLocale } from "@/app/lib/clock-format";
import { AlertTriangle, MessageCircle, User, Ban, Lock, Unlock, Check, Globe, Pencil, Mail } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { memberHasDevice, memberHasRole, memberCanModerateBlocks } from "@/app/lib/spaces-domain";
import { roleMatrixAdminAllows } from "@/app/lib/space-role-matrix-signature";
import type { Space } from "@/app/lib/spaces-domain";
import type { UserIdentity } from "@/app/auth/identity";
import type { SpaceReport } from "@/app/lib/spaces-api";
import type { SoftBlock } from "@/app/lib/soft-blocks";
import { formatSpaceBanDay, type SpaceBan } from "@/app/lib/space-bans";
import { memberDisplayName, isReportSeen } from "@/app/lib/spaces-domain";
import { formatBlockExpiry } from "@/app/lib/soft-blocks";
import { resolveSenderDisplayName, resolveKnownSenderName } from "@/app/lib/app-helpers";
import Button, { buttonClasses } from "../Button";
import type { FounderPageReport } from "@/app/lib/page-reports";
import { mailtoHref } from "@/app/lib/mailto-href";
import { usePageCore } from "@/app/hooks/use-page-core";
import InlineError from "../InlineError";

interface ReportsTabProps {
  selectedSpace: Space;
  identity: UserIdentity | null;
  softBlocksByReport: Record<string, SoftBlock>;
  permanentBansByReport: Record<string, SpaceBan>;
  reportSeenBump: number;
  setActiveTab: (tab: "members") => void;
  handleOpenReportTarget: (report: SpaceReport) => void;
  handleMarkReportSeen: (reportId: string) => void;
  handleOpenSoftBlockBagatelle: (report: SpaceReport) => void;
  handleRevokeSoftBlock: (report: SpaceReport, block: SoftBlock) => void;
  handleOpenPermanentBanBagatelle: (report: SpaceReport) => void;
  handleRevokePermanentBan: (report: SpaceReport, ban: SpaceBan) => void;
  /**
   * Die Absage zu EINER Meldung — sie steht unter deren Knöpfen und bleibt dort
   * (`0 App Module.md` 0.1.56). Vorher trug ein Toast sie sechs Sekunden lang
   * quer über den Schirm, und in einer Liste aus Meldungen war danach nicht
   * mehr zu sehen, welche gemeint war.
   */
  moderationError?: { reportId: string; text: string } | null;
  /**
   * 3400 (card 0.1.104 ⑧): reports about the house's public page, from its
   * node — only the founder has them. Empty for everyone else.
   */
  pageReports?: FounderPageReport[];
  /** „Seite bearbeiten": the house's website settings. */
  onEditPage?: () => void;
}

export default function ReportsTab({
  selectedSpace,
  identity,
  softBlocksByReport,
  permanentBansByReport,
  reportSeenBump,
  setActiveTab,
  handleOpenReportTarget,
  handleMarkReportSeen,
  handleOpenSoftBlockBagatelle,
  handleRevokeSoftBlock,
  handleOpenPermanentBanBagatelle,
  handleRevokePermanentBan,
  moderationError,
  pageReports = [],
  onEditPage,
}: ReportsTabProps) {
  const { t } = useTranslation();
  // 4458k: the reply address links through the small page module, loaded when a page report carries one.
  usePageCore(pageReports.some((p) => !!p.contact));
  const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
  const myRole = myMember?.role;
  // 2912am: the founder, or a holder of the role right `moderateBlocks` — for
  // the admin role the founder's own signed switch. The server checks the same
  // right through the founder-published list `__moderate__` (fail-closed); until
  // 2912am every admin saw the buttons and the server answered not_space_founder.
  const canSetSoftBlock = !!myMember && memberCanModerateBlocks(
    myMember,
    selectedSpace.customRoles ?? [],
    roleMatrixAdminAllows(selectedSpace, "moderateBlocks"),
  );
  const inbox = (selectedSpace.reports ?? [])
    // 2945: a report addressed to ANY of my roles is mine — the same rule as
    // the tab and badge in the parent and the report fan-out (`memberHasRole`).
    // On the primary role only, a member with a secondary moderator role got
    // the reports delivered and the tab shown, and an empty inbox.
    .filter(r => r.targetRoleId !== undefined && !!myMember && memberHasRole(myMember, r.targetRoleId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  // 3400: the page's reports stand with the house's own, newest first — one inbox.
  type Entry = { at: number; house?: SpaceReport; page?: FounderPageReport };
  const entries: Entry[] = [
    ...inbox.map((r) => ({ at: new Date(r.createdAt).getTime(), house: r })),
    ...pageReports.map((p) => ({ at: Date.parse(p.receivedAt), page: p })),
  ].sort((a, b) => b.at - a.at);
  const idOf = (e: Entry) => (e.house ? e.house.id : e.page!.id);
  const openReports = entries.filter(e => !isReportSeen(idOf(e)));
  const seenReports = entries.filter(e => isReportSeen(idOf(e)));
  void reportSeenBump;

  const findMember = (aid: string | undefined) => aid ? selectedSpace.members.find(m => memberHasDevice(m, aid)) : undefined;
  // 5960: the name of a reported member who has left the roster. The report
  // carries only the device id; the posts and comments of this house still
  // carry the name the person wrote under. `null` when nothing knows it.
  const formerMemberName = (aid: string | undefined): string | null => {
    if (!aid) return null;
    const known = resolveKnownSenderName(aid);
    if (known) return known;
    for (const p of selectedSpace.posts ?? []) {
      if (p.authorId === aid && p.authorName) return p.authorName;
      const c = (p.comments ?? []).find(c => c.authorId === aid && c.authorName);
      if (c) return c.authorName;
    }
    return null;
  };
  const formatTs = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  const renderRow = (r: SpaceReport) => {
    const target = findMember(r.targetId);
    // 4012x: nobody blocks or bans himself, and no holder lifts his own block
    // (the server refuses both) — the row about me offers none of it.
    const aboutMe = !!myMember && !!r.targetId && memberHasDevice(myMember, r.targetId);
    const mayModerateRow = canSetSoftBlock && !aboutMe;
    const reporter = r.reporterAnonymous ? null : findMember(r.reporterId);
    // Never the raw device ID. 5960: someone no longer in the roster is named
    // by the cascade (contacts, profile) or the name they posted under in this
    // house, and gets NO Members-tab link — they cannot be found there.
    const targetLabel = target ? memberDisplayName(target) : formerMemberName(r.targetId);
    const seen = isReportSeen(r.id);
    const attachedBlock = softBlocksByReport[r.id];
    const attachedBan = permanentBansByReport[r.id];
    return (
      <div key={r.id} className={`rounded-xl border p-3 space-y-2 ${seen ? "bg-surface border-line" : "bg-warning-soft border-warning/30"}`}>
        <div className="flex items-start gap-2">
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${r.type === "message" ? "bg-accent-soft text-accent" : "bg-icon-violet-soft text-icon-violet"}`}>
            {r.type === "message" ? <MessageCircle size={14} aria-hidden="true" /> : <User size={14} aria-hidden="true" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                {r.type === "message" ? t('spaces.reportTypeMessage') : t('spaces.reportTypeMember')}
              </span>
              <span className="text-[10px] text-fg-muted">{formatTs(r.createdAt)}</span>
            </div>
            {r.type === "message" && r.preview && (
              <button
                onClick={() => handleOpenReportTarget(r)}
                className="block w-full text-start text-xs text-fg-muted bg-background rounded-lg px-2 py-1.5 mb-1 hover:bg-background transition-colors line-clamp-3"
              >
                {r.preview}
              </button>
            )}
            {/* Die zwei Verweise hier springen (auf das gemeldete Mitglied, in
                den Mitglieder-Reiter) — als Text-Link sind sie regelkonform
                (0.1.7), denn sie sind DAUERHAFT unterstrichen, nicht erst beim
                Überfahren. Weg musste nur das wirkungslose `hover:text-accent`,
                das die Schriftfarbe auf sich selbst setzte: dickerer Strich
                beim Überfahren ist eine echte Rückmeldung und senkt den
                Kontrast nicht. Fokus-Ring nachgezogen (EAA).

                `text-[11px]` steht dran, weil ein `<button>` seine Größe NICHT
                vom Umfeld erbt: die Grundschicht (theme.css) setzt ihm
                `font-size: var(--text-base)`. Ohne die Klasse standen die zwei
                Verweise mit 16 px in einem 11-px-Absatz — der eine mitten im
                Satz „Gemeldet von: …".

                Die kleinere Schrift darf das Tipp-Ziel nicht mitnehmen: der
                obere Verweis steht auf einer eigenen Zeile und bekommt darum
                die vollen 44 px (EAA). Der untere steht mitten im Satz — dort
                greift die Inline-Ausnahme (WCAG 2.5.8), er hält die 24 px. */}
            <div className="text-[11px] text-fg-muted space-y-0.5">
              {r.type === "member" && !target ? (
                // 5960: no longer in the house — plain text, no jump to a tab
                // where the person is not.
                <div className="text-fg-muted">
                  {targetLabel
                    ? t('spaces.reportMemberGone', { name: targetLabel })
                    : t('spaces.reportMemberGoneUnnamed')}
                </div>
              ) : (
                <button
                  onClick={() => handleOpenReportTarget(r)}
                  className="inline-flex items-center min-h-[44px] text-start text-[11px] text-accent underline underline-offset-2 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                >
                  {r.type === "member" ? t('spaces.reportOpenMember', { name: targetLabel ?? "" }) : t('spaces.reportOpenMessage')}
                </button>
              )}
              <div className="flex items-center gap-1">
                <span className="text-fg-muted">{t('spaces.reportReporterLabel')}:</span>
                {r.reporterAnonymous ? (
                  <span className="text-fg-muted italic">{t('spaces.reportAnonymousLabel')}</span>
                ) : reporter ? (
                  <button
                    onClick={() => setActiveTab("members")}
                    className="inline-flex items-center min-h-[24px] text-[11px] text-accent underline underline-offset-2 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                  >
                    {memberDisplayName(reporter)}
                  </button>
                ) : (
                  <span className="text-fg-muted">{formerMemberName(r.reporterId) ?? resolveSenderDisplayName(r.reporterId ?? "")}</span>
                )}
              </div>
              {r.note && (
                <div className="bg-background rounded-md px-2 py-1.5 mt-1 text-fg-muted">
                  <div className="text-[9px] text-fg-muted uppercase tracking-wider mb-0.5">{t('spaces.reportNote')}</div>
                  {r.note}
                </div>
              )}
            </div>
          </div>
        </div>
        {attachedBan ? (
          <div className="bg-danger-soft border border-danger/30 rounded-lg px-2.5 py-2 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-danger uppercase tracking-wider">
              <Ban size={11} aria-hidden="true" />
              {t('spaces.permanentBanStatusLabel')}
            </div>
            <div className="text-[11px] text-fg-muted">
              {attachedBan.banned_until
                ? t('spaces.permanentBanStatusBodyUntil', { date: formatSpaceBanDay(attachedBan.banned_until) })
                : t('spaces.permanentBanStatusBody')}
            </div>
            {mayModerateRow && (
              <Button
                variant="secondary"
                size="sm"
                block
                onClick={() => handleRevokePermanentBan(r, attachedBan)}
                className="text-xs font-medium"
              >
                <Unlock size={12} aria-hidden="true" />
                {t('spaces.permanentBanRevoke')}
              </Button>
            )}
          </div>
        ) : attachedBlock ? (
          <div className="bg-danger-soft border border-danger/30 rounded-lg px-2.5 py-2 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-danger uppercase tracking-wider">
              <Lock size={11} aria-hidden="true" />
              {t('spaces.softBlockStatusLabel')}
            </div>
            <div className="text-[11px] text-fg-muted">
              {t('spaces.softBlockStatusBody', { date: formatBlockExpiry(attachedBlock.expires_at) })}
            </div>
            {mayModerateRow && (
              <Button
                variant="secondary"
                size="sm"
                block
                onClick={() => handleRevokeSoftBlock(r, attachedBlock)}
                className="text-xs font-medium"
              >
                <Unlock size={12} aria-hidden="true" />
                {t('spaces.softBlockRevoke')}
              </Button>
            )}
            {mayModerateRow && (
              <Button
                variant="soft"
                tone="danger"
                size="sm"
                block
                onClick={() => handleOpenPermanentBanBagatelle(r)}
                className="text-xs font-medium"
              >
                <Ban size={12} aria-hidden="true" />
                {t('spaces.permanentBanSet')}
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {!seen && (
              <Button
                variant="secondary"
                size="sm"
                block
                onClick={() => handleMarkReportSeen(r.id)}
                className="text-xs font-medium"
              >
                <Check size={12} aria-hidden="true" />
                {t('spaces.reportMarkSeen')}
              </Button>
            )}
            {mayModerateRow && (
              <Button
                variant="soft"
                tone="danger"
                size="sm"
                onClick={() => handleOpenSoftBlockBagatelle(r)}
                block
                className="text-xs font-medium"
              >
                <Lock size={12} aria-hidden="true" />
                {t('spaces.softBlockSet')}
              </Button>
            )}
            {mayModerateRow && (
              <Button
                variant="soft"
                tone="danger"
                size="sm"
                onClick={() => handleOpenPermanentBanBagatelle(r)}
                block
                className="text-xs font-medium"
              >
                <Ban size={12} aria-hidden="true" />
                {t('spaces.permanentBanSet')}
              </Button>
            )}
          </div>
        )}
        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError>{moderationError?.reportId === r.id ? moderationError.text : null}</InlineError>
      </div>
    );
  };

  /** A report about the public page (0.1.104 ⑧) — who reported stays unknown. */
  const renderPageRow = (p: FounderPageReport) => {
    const seen = isReportSeen(p.id);
    const was = p.target.kind === "house"
      ? t("pageReport.wholeHouse")
      : t("pageReport.bereich", { name: pageSectionName(p.target, t) });
    const reasons = p.reasons.map((r) => (r === "copyright" ? t("pageReport.reasonCopyright") : t(`chat.report.reason.${r}`))).join(", ");
    const mail = p.contact ? mailtoHref(p.contact) : null;
    return (
      <div key={p.id} className={`rounded-xl border p-3 space-y-2 ${seen ? "bg-surface border-line" : "bg-warning-soft border-warning/30"}`}>
        <div className="flex items-start gap-2">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-icon-cyan-soft text-icon-cyan">
            <Globe size={14} aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">{t("spaces.pageReportType")}</span>
              <span className="text-[10px] text-fg-muted">{formatTs(p.receivedAt)}</span>
            </div>
            <p className="text-xs text-fg-muted bg-background rounded-lg px-2 py-1.5 mb-1 line-clamp-3">
              {was}{p.quote ? `: „${p.quote}“` : ""}
            </p>
            <div className="text-[11px] text-fg-muted space-y-0.5">
              {reasons && <div>{t("spaces.pageReportReasons", { list: reasons })}</div>}
              {p.reasons.includes("copyright") && (p.name || p.goodFaith) && (
                <div>{[p.name, p.goodFaith ? t("pageReport.goodFaith") : null].filter(Boolean).join(" · ")}</div>
              )}
              <div className="flex items-center gap-1">
                <span>{t("spaces.reportReporterLabel")}:</span>
                <span className="italic">{t("spaces.pageReportNoAccount")}</span>
              </div>
              {p.contact && (
                <div className="flex items-center gap-1">
                  <span>{t("spaces.pageReportReplyTo")}:</span>
                  <span className="break-all">{p.contact}</span>
                </div>
              )}
              {p.note && (
                <div className="bg-background rounded-md px-2 py-1.5 mt-1 text-fg-muted">
                  <div className="text-[9px] text-fg-muted uppercase tracking-wider mb-0.5">{t("spaces.reportNote")}</div>
                  {p.note}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          {onEditPage && (
            <Button variant="secondary" size="sm" block onClick={onEditPage} className="text-xs font-medium">
              <Pencil size={12} aria-hidden="true" />
              {t("spaces.pageReportEdit")}
            </Button>
          )}
          {mail && (
            <a href={mail} className={buttonClasses({ variant: "secondary", size: "sm", block: true, className: "text-xs font-medium" })}>
              <Mail size={12} aria-hidden="true" />
              {t("spaces.pageReportAnswer")}
            </a>
          )}
          {!seen && (
            <Button variant="secondary" size="sm" block onClick={() => handleMarkReportSeen(p.id)} className="text-xs font-medium">
              <Check size={12} aria-hidden="true" />
              {t("spaces.reportMarkSeen")}
            </Button>
          )}
        </div>
      </div>
    );
  };
  const renderEntry = (e: Entry) => (e.house ? renderRow(e.house) : renderPageRow(e.page!));

  return (
    <div className="space-y-4">
      <div className="bg-surface border border-line rounded-xl px-3 py-2.5 flex items-start gap-2">
        <AlertTriangle size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.reportsTabHint')}</p>
      </div>

      <div>
        <h3 className="text-xs font-bold text-warning uppercase tracking-wider px-1 mb-2">
          {t('spaces.reportOpen')} ({openReports.length})
        </h3>
        {openReports.length === 0 ? (
          <p className="text-xs text-fg-muted italic px-1">{t('spaces.reportsNoneOpen')}</p>
        ) : (
          <div className="space-y-2">
            {openReports.map(renderEntry)}
          </div>
        )}
      </div>

      {seenReports.length > 0 && (
        <div>
          <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-1 mb-2">
            {t('spaces.reportSeen')} ({seenReports.length})
          </h3>
          <div className="space-y-2">
            {seenReports.map(renderEntry)}
          </div>
        </div>
      )}
    </div>
  );
}
