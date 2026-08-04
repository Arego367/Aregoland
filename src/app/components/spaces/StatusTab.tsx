// 1383 Phase 3: Status-Tab (Abwesenheits-Board) aus SpacesScreen.tsx extrahiert.
// Zeigt aktive Abwesenheiten je Sichtbarkeit der Rolle. Filter/Sort liegen
// im Parent, damit der Zustand bei Tab-Wechsel erhalten bleibt.

import { useEffect, useState } from "react";
import { ClipboardList, ArrowUpDown, CheckCircle2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Space } from "@/app/lib/spaces-domain";
import type { UserIdentity } from "@/app/auth/identity";
import type { AbsenceStatusType } from "@/app/types";
import { getAbsencesBySpace, subscribeAbsenceChanged } from "@/app/lib/member-absence";
import { resolveMemberName } from "@/app/lib/app-helpers";
import { isDeviceId } from "@/app/auth/crypto";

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
  // Aufgabe 189f: nach eingehendem Gründer-Sync neu rendern (die Liste wird
  // direkt aus dem lokalen Spiegel abgeleitet). Hook vor dem early-return,
  // damit die Hook-Reihenfolge stabil bleibt.
  const [, setSyncVersion] = useState(0);
  useEffect(() => subscribeAbsenceChanged(() => setSyncVersion(v => v + 1)), []);

  const myRole = selectedSpace.members.find(m => m.deviceId === identity?.deviceId)?.role ?? "guest";
  const isModRole = myRole === "founder" || myRole === "admin";
  const statusCustomRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === myRole);
  const isModerator = isModRole || !!statusCustomRole?.permissions.viewAbsenceDetails;

  // Das Status-Board ist per Design nur für Moderatoren sichtbar (founder/admin
  // oder viewAbsenceDetails). Nicht-Moderatoren sehen den Tab gar nicht erst.
  if (!isModerator) return null;

  const todayStr = new Date().toISOString().slice(0, 10);
  const activeAbsences = getAbsencesBySpace(selectedSpace.id).filter(s => {
    if (s.startDate > todayStr) return false;
    if (s.endDate && s.endDate < todayStr) return false;
    return true;
  });

  const filtered = statusFilter === "all" ? activeAbsences : activeAbsences.filter(a => a.type === statusFilter);
  const sorted = [...filtered].sort((a, b) => {
    if (statusSort === "name") {
      const nameA = selectedSpace.members.find(m => m.deviceId === a.memberId)?.displayName ?? "";
      const nameB = selectedSpace.members.find(m => m.deviceId === b.memberId)?.displayName ?? "";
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
      case "sick": return "text-danger bg-danger-soft border-danger/30";
      case "vacation": return "text-accent bg-accent-soft border-accent/30";
      case "homeoffice": return "text-accent bg-accent-soft border-accent/30";
      case "other": return "text-fg-muted bg-surface-2 border-line";
    }
  };

  const totalMembers = selectedSpace.members.length;

  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-xl border border-line p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-danger-soft flex items-center justify-center">
              <ClipboardList size={20} className="text-danger" aria-hidden="true" />
            </div>
            <div>
              <div className="text-sm font-semibold text-fg">
                {t('spaces.statusBoardModeratorTitle')}
              </div>
              <div className="text-xs text-fg-muted">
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
                ? "border-danger bg-danger-soft text-danger"
                : "border-line bg-surface text-fg-muted hover:border-line"
            }`}
          >
            {f === "all" ? t('spaces.filterAll') : `${typeIcon(f)} ${t(`spaces.absenceType${f.charAt(0).toUpperCase() + f.slice(1)}`)}`}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => setStatusSort(statusSort === "name" ? "date" : "name")}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-line bg-surface text-fg-muted hover:border-line transition-all"
        >
          <ArrowUpDown size={12} aria-hidden="true" />
          {statusSort === "name" ? t('spaces.sortByName') : t('spaces.sortByDate')}
        </button>
      </div>

      {sorted.length === 0 ? (
        <div className="flex flex-col items-center py-10 text-center space-y-3">
          <div className="w-16 h-16 rounded-full bg-surface flex items-center justify-center">
            <CheckCircle2 size={28} className="text-accent" aria-hidden="true" />
          </div>
          <p className="text-sm text-fg-muted">{t('spaces.absenceNoAbsences')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {sorted.map(absence => {
            const member = selectedSpace.members.find(m => m.deviceId === absence.memberId);
            const reporter = absence.reportedBy
              ? selectedSpace.members.find(m => m.deviceId === absence.reportedBy)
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
                      {/* 961: Jede Stufe muss auf eine Geräte-Kennung prüfen, nicht
                          nur auf „gesetzt". Die letzte Stufe war die rohe `memberId`
                          — genau das, was nie in der Oberfläche stehen darf; und
                          `??` liess ein leeres Feld durch, statt weiterzureichen.
                          Ende der Kaskade ist jetzt `resolveMemberName` (Kontakte /
                          Profil / AL-ID / „Unbekannt"). */}
                      <span className="text-sm font-semibold text-fg truncate">
                        {[member?.displayName, absence.displayName].find(n => n && !isDeviceId(n))
                          ?? resolveMemberName(absence.memberId, identity?.deviceId ?? "")}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface text-fg-muted shrink-0">
                        {t(`spaces.absenceType${absence.type.charAt(0).toUpperCase() + absence.type.slice(1)}`)}
                      </span>
                    </div>
                    <div className="text-xs text-fg-muted mt-0.5">{dateLabel}</div>
                    {absence.label && (
                      <div className="text-xs text-fg-muted mt-1">{absence.label}</div>
                    )}
                    {absence.note && (
                      <div className="text-xs text-fg-muted mt-1 italic">
                        💬 {absence.note}
                      </div>
                    )}
                    {reporter && (
                      <div className="text-[10px] text-fg-muted mt-1">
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
