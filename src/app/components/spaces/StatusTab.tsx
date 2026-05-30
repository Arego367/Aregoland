// 1383 Phase 3: Status-Tab (Abwesenheits-Board) aus SpacesScreen.tsx extrahiert.
// Zeigt aktive Abwesenheiten je Sichtbarkeit der Rolle. Filter/Sort liegen
// im Parent, damit der Zustand bei Tab-Wechsel erhalten bleibt.

import { ClipboardList, ArrowUpDown, CheckCircle2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Space } from "@/app/lib/spaces-domain";
import type { UserIdentity } from "@/app/auth/identity";
import type { AbsenceStatusType, MemberAbsenceStatus } from "@/app/types";
import { resolveVisibility, filterByVisibility, getAbsencesBySpace } from "@/app/lib/member-absence";

type StatusFilter = "all" | AbsenceStatusType;
type StatusSort = "name" | "date";

interface StatusTabProps {
  selectedSpace: Space;
  identity: UserIdentity | null;
  statusFilter: StatusFilter;
  setStatusFilter: (f: StatusFilter) => void;
  statusSort: StatusSort;
  setStatusSort: (s: StatusSort) => void;
}

export default function StatusTab({ selectedSpace, identity, statusFilter, setStatusFilter, statusSort, setStatusSort }: StatusTabProps) {
  const { t } = useTranslation();
  const myRole = selectedSpace.members.find(m => m.aregolandId === identity?.aregolandId)?.role ?? "guest";
  const isModRole = myRole === "founder" || myRole === "admin";
  const statusCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
  const isModerator = isModRole || !!statusCustomRole?.permissions.viewAbsenceDetails;

  if (!isModerator) return null;

  const todayStr = new Date().toISOString().slice(0, 10);
  const viewerType = isModRole || statusCustomRole?.permissions.viewAbsenceDetails ? "moderator" : "member";
  const visibility = resolveVisibility(viewerType, true);
  const allAbsences = getAbsencesBySpace(selectedSpace.id);
  const visibleAbsences = filterByVisibility(allAbsences, visibility) as MemberAbsenceStatus[];
  const activeAbsences = visibleAbsences.filter(s => {
    if (s.startDate > todayStr) return false;
    if (s.endDate && s.endDate < todayStr) return false;
    return true;
  });

  const filtered = statusFilter === "all" ? activeAbsences : activeAbsences.filter(a => a.type === statusFilter);
  const sorted = [...filtered].sort((a, b) => {
    if (statusSort === "name") {
      const nameA = selectedSpace.members.find(m => m.aregolandId === a.memberId)?.displayName ?? "";
      const nameB = selectedSpace.members.find(m => m.aregolandId === b.memberId)?.displayName ?? "";
      return nameA.localeCompare(nameB);
    }
    return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
  });

  const typeIcon = (type: AbsenceStatusType) => {
    switch (type) {
      case "sick": return "🤒";
      case "vacation": return "🏖️";
      case "homeoffice": return "🏠";
      case "other": return "📋";
    }
  };
  const typeColor = (type: AbsenceStatusType) => {
    switch (type) {
      case "sick": return "text-red-400 bg-red-500/10 border-red-500/30";
      case "vacation": return "text-blue-400 bg-blue-500/10 border-blue-500/30";
      case "homeoffice": return "text-green-400 bg-green-500/10 border-green-500/30";
      case "other": return "text-gray-400 bg-gray-500/10 border-gray-500/30";
    }
  };

  const totalMembers = selectedSpace.members.length;

  return (
    <div className="space-y-4">
      <div className="bg-gray-800/50 rounded-xl border border-gray-700/50 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-rose-500/20 flex items-center justify-center">
              <ClipboardList size={20} className="text-rose-400" aria-hidden="true" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">
                {viewerType === "moderator"
                  ? t('spaces.statusBoardModeratorTitle')
                  : t('spaces.absenceStatusBoard')}
              </div>
              <div className="text-xs text-gray-500">
                {t('spaces.absenceAbsentCount', { count: activeAbsences.length })} / {totalMembers} {t('spaces.members')}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex gap-2 flex-wrap">
        {(["all", "sick", "vacation", "homeoffice", "other"] as const).map(f => (
          <button
            key={f}
            onClick={() => setStatusFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
              statusFilter === f
                ? "border-rose-500 bg-rose-500/10 text-rose-300"
                : "border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600"
            }`}
          >
            {f === "all" ? t('spaces.filterAll') : `${typeIcon(f)} ${t(`spaces.absenceType${f.charAt(0).toUpperCase() + f.slice(1)}`)}`}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => setStatusSort(statusSort === "name" ? "date" : "name")}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-700 bg-gray-800/50 text-gray-400 hover:border-gray-600 transition-all"
        >
          <ArrowUpDown size={12} aria-hidden="true" />
          {statusSort === "name" ? t('spaces.sortByName') : t('spaces.sortByDate')}
        </button>
      </div>

      {sorted.length === 0 ? (
        <div className="flex flex-col items-center py-10 text-center space-y-3">
          <div className="w-16 h-16 rounded-full bg-gray-800 flex items-center justify-center">
            <CheckCircle2 size={28} className="text-green-500" aria-hidden="true" />
          </div>
          <p className="text-sm text-gray-400">{t('spaces.absenceNoAbsences')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {sorted.map(absence => {
            const member = selectedSpace.members.find(m => m.aregolandId === absence.memberId);
            const reporter = viewerType === "moderator" && absence.reportedBy
              ? selectedSpace.members.find(m => m.aregolandId === absence.reportedBy)
              : null;
            const dateLabel = absence.endDate
              ? `${absence.startDate} – ${absence.endDate}`
              : t('spaces.absenceSince', { date: absence.startDate });
            return (
              <div key={absence.id} className={`rounded-xl border p-3 ${typeColor(absence.type)}`}>
                <div className="flex items-start gap-3">
                  <div className="text-lg mt-0.5">{typeIcon(absence.type)}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {member?.displayName ?? absence.memberId}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800/50 text-gray-400 shrink-0">
                        {t(`spaces.absenceType${absence.type.charAt(0).toUpperCase() + absence.type.slice(1)}`)}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 mt-0.5">{dateLabel}</div>
                    {absence.label && viewerType === "moderator" && (
                      <div className="text-xs text-gray-400 mt-1">{absence.label}</div>
                    )}
                    {absence.note && viewerType === "moderator" && (
                      <div className="text-xs text-gray-500 mt-1 italic">
                        💬 {absence.note}
                      </div>
                    )}
                    {reporter && viewerType === "moderator" && (
                      <div className="text-[10px] text-gray-600 mt-1">
                        {t('spaces.absenceReportedBy')}: {reporter.displayName}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
