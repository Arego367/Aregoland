// 1383 Phase 3: Reports-Tab (Meldungen-Inbox) aus SpacesScreen.tsx extrahiert.
// Aufgabe 1171b: Rollenspezifische Meldungs-Inbox. Setzen/Aufheben von
// Soft-Blocks bzw. Permanent-Bans übernehmen die Handler im Parent (SpacesScreen).

import { AlertTriangle, MessageCircle, User, Ban, Lock, Unlock, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Space } from "@/app/lib/spaces-domain";
import type { UserIdentity } from "@/app/auth/identity";
import type { SpaceReport } from "@/app/lib/spaces-api";
import type { SoftBlock } from "@/app/lib/soft-blocks";
import type { SpaceBan } from "@/app/lib/space-bans";
import { memberDisplayName, isReportSeen } from "@/app/lib/spaces-domain";
import { formatBlockExpiry } from "@/app/lib/soft-blocks";
import Button from "../Button";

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
}: ReportsTabProps) {
  const { t } = useTranslation();
  const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role;
  // 1176: nur Gründer/Admin dürfen Soft-Blocks setzen. „Mit der entsprechenden
  // Permission" — Founder/Admin plus Custom-Rollen, die explizit für
  // Mod-Aufgaben gewählt wurden.
  const canSetSoftBlock = myRole === "founder" || myRole === "admin";
  const inbox = (selectedSpace.reports ?? [])
    .filter(r => r.targetRoleId === myRole)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const openReports = inbox.filter(r => !isReportSeen(r.id));
  const seenReports = inbox.filter(r => isReportSeen(r.id));
  void reportSeenBump;

  const findMember = (aid: string | undefined) => aid ? selectedSpace.members.find(m => m.aregolandId === aid) : undefined;
  const formatTs = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  const renderRow = (r: SpaceReport) => {
    const target = findMember(r.targetId);
    const reporter = r.reporterAnonymous ? null : findMember(r.reporterId);
    const targetLabel = r.type === "member"
      ? (target ? memberDisplayName(target, selectedSpace) : r.targetId)
      : (target ? memberDisplayName(target, selectedSpace) : r.targetId);
    const seen = isReportSeen(r.id);
    const attachedBlock = softBlocksByReport[r.id];
    const attachedBan = permanentBansByReport[r.id];
    return (
      <div key={r.id} className={`rounded-xl border p-3 space-y-2 ${seen ? "bg-gray-800/30 border-gray-700/30" : "bg-amber-500/5 border-amber-500/20"}`}>
        <div className="flex items-start gap-2">
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${r.type === "message" ? "bg-blue-500/15 text-blue-400" : "bg-purple-500/15 text-purple-400"}`}>
            {r.type === "message" ? <MessageCircle size={14} aria-hidden="true" /> : <User size={14} aria-hidden="true" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {r.type === "message" ? t('spaces.reportTypeMessage') : t('spaces.reportTypeMember')}
              </span>
              <span className="text-[10px] text-gray-600">{formatTs(r.createdAt)}</span>
            </div>
            {r.type === "message" && r.preview && (
              <button
                onClick={() => handleOpenReportTarget(r)}
                className="block w-full text-start text-xs text-gray-200 bg-gray-900/60 rounded-lg px-2 py-1.5 mb-1 hover:bg-gray-900 transition-colors line-clamp-3"
              >
                {r.preview}
              </button>
            )}
            <div className="text-[11px] text-gray-400 space-y-0.5">
              <button
                onClick={() => handleOpenReportTarget(r)}
                className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
              >
                {r.type === "member" ? t('spaces.reportOpenMember', { name: targetLabel }) : t('spaces.reportOpenMessage')}
              </button>
              <div className="flex items-center gap-1">
                <span className="text-gray-500">{t('spaces.reportReporterLabel')}:</span>
                {r.reporterAnonymous ? (
                  <span className="text-gray-400 italic">{t('spaces.reportAnonymousLabel')}</span>
                ) : reporter ? (
                  <button
                    onClick={() => setActiveTab("members")}
                    className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
                  >
                    {memberDisplayName(reporter, selectedSpace)}
                  </button>
                ) : (
                  <span className="text-gray-500 font-mono">{r.reporterId}</span>
                )}
              </div>
              {r.note && (
                <div className="bg-gray-900/40 rounded-md px-2 py-1.5 mt-1 text-gray-300">
                  <div className="text-[9px] text-gray-500 uppercase tracking-wider mb-0.5">{t('spaces.reportNote')}</div>
                  {r.note}
                </div>
              )}
            </div>
          </div>
        </div>
        {attachedBan ? (
          <div className="bg-red-600/15 border border-red-500/40 rounded-lg px-2.5 py-2 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-red-200 uppercase tracking-wider">
              <Ban size={11} aria-hidden="true" />
              {t('spaces.permanentBanStatusLabel')}
            </div>
            <div className="text-[11px] text-gray-300">
              {t('spaces.permanentBanStatusBody')}
            </div>
            <button
              onClick={() => handleRevokePermanentBan(r, attachedBan)}
              className="w-full py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              <Unlock size={12} aria-hidden="true" />
              {t('spaces.permanentBanRevoke')}
            </button>
          </div>
        ) : attachedBlock ? (
          <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-2 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-bold text-red-300 uppercase tracking-wider">
              <Lock size={11} aria-hidden="true" />
              {t('spaces.softBlockStatusLabel')}
            </div>
            <div className="text-[11px] text-gray-300">
              {t('spaces.softBlockStatusBody', { date: formatBlockExpiry(attachedBlock.expires_at) })}
            </div>
            <button
              onClick={() => handleRevokeSoftBlock(r, attachedBlock)}
              className="w-full py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              <Unlock size={12} aria-hidden="true" />
              {t('spaces.softBlockRevoke')}
            </button>
            {canSetSoftBlock && (
              <button
                onClick={() => handleOpenPermanentBanBagatelle(r)}
                className="w-full py-1.5 bg-red-700/30 hover:bg-red-700/40 text-red-200 ring-1 ring-red-500/40 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
              >
                <Ban size={12} aria-hidden="true" />
                {t('spaces.permanentBanSet')}
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {!seen && (
              <button
                onClick={() => handleMarkReportSeen(r.id)}
                className="w-full py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5"
              >
                <Check size={12} aria-hidden="true" />
                {t('spaces.reportMarkSeen')}
              </button>
            )}
            {canSetSoftBlock && (
              <Button
                size="sm"
                onClick={() => handleOpenSoftBlockBagatelle(r)}
                block
                className="bg-red-600/20 hover:bg-red-600/30 text-red-300 ring-1 ring-red-500/30 focus-visible:ring-red-500 text-xs font-medium"
              >
                <Lock size={12} aria-hidden="true" />
                {t('spaces.softBlockSet')}
              </Button>
            )}
            {canSetSoftBlock && (
              <Button
                size="sm"
                onClick={() => handleOpenPermanentBanBagatelle(r)}
                block
                className="bg-red-700/30 hover:bg-red-700/40 text-red-200 ring-1 ring-red-500/40 focus-visible:ring-red-500 text-xs font-medium"
              >
                <Ban size={12} aria-hidden="true" />
                {t('spaces.permanentBanSet')}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-gray-800/40 border border-gray-700/40 rounded-xl px-3 py-2.5 flex items-start gap-2">
        <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-[11px] text-gray-400 leading-relaxed">{t('spaces.reportsTabHint')}</p>
      </div>

      <div>
        <h3 className="text-xs font-bold text-amber-300 uppercase tracking-wider px-1 mb-2">
          {t('spaces.reportOpen')} ({openReports.length})
        </h3>
        {openReports.length === 0 ? (
          <p className="text-xs text-gray-600 italic px-1">{t('spaces.reportsNoneOpen')}</p>
        ) : (
          <div className="space-y-2">
            {openReports.map(renderRow)}
          </div>
        )}
      </div>

      {seenReports.length > 0 && (
        <div>
          <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-1 mb-2">
            {t('spaces.reportSeen')} ({seenReports.length})
          </h3>
          <div className="space-y-2">
            {seenReports.map(renderRow)}
          </div>
        </div>
      )}
    </div>
  );
}
