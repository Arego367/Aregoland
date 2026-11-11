// 1383 Phase 3: Status-Tab (Abwesenheits-Board) aus SpacesScreen.tsx extrahiert.
// Zeigt aktive Abwesenheiten je Sichtbarkeit der Rolle. Filter/Sort liegen
// im Parent, damit der Zustand bei Tab-Wechsel erhalten bleibt.

import { useEffect, useState } from "react";
import { todayLocal } from "@/app/lib/calendar-grid";
import { formatIsoDateIn } from "@/app/lib/date-field-format";
import { ClipboardList, ArrowUpDown, CheckCircle2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { countAbsentPeople, memberHasDevice, memberRoleList } from "@/app/lib/spaces-domain";
import type { Space } from "@/app/lib/spaces-domain";
import type { UserIdentity } from "@/app/auth/identity";
import type { AbsenceStatusType } from "@/app/types";
import Button from "@/app/components/Button";
import SelectField from "@/app/components/SelectField";
import { absenceTypeLabelKey, getAbsencesBySpace, shownAbsenceType, subscribeAbsenceChanged, type ShownAbsenceType } from "@/app/lib/member-absence";
import { resolveMemberName, resolvePeerLabel } from "@/app/lib/app-helpers";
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
  const { t, i18n } = useTranslation();
  // Aufgabe 189f: nach eingehendem Gründer-Sync neu rendern (die Liste wird
  // direkt aus dem lokalen Spiegel abgeleitet). Hook vor dem early-return,
  // damit die Hook-Reihenfolge stabil bleibt.
  const [, setSyncVersion] = useState(0);
  useEffect(() => subscribeAbsenceChanged(() => setSyncVersion(v => v + 1)), []);

  // 2945: every role of the member counts (multi-role), the same rule the
  // parent uses to show this tab (`memberGrantsPerm(..., "viewAbsenceDetails")`).
  // On the primary role only, a custom role with viewAbsenceDetails held as a
  // secondary role showed the tab and a blank page.
  const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
  const myRoles = myMember ? memberRoleList(myMember) : ["guest"];
  const isModRole = myRoles.includes("founder") || myRoles.includes("admin");
  const isModerator = isModRole || myRoles.some(r => !!(selectedSpace.customRoles ?? []).find(cr => cr.name === r)?.permissions.viewAbsenceDetails);

  // Das Status-Board ist per Design nur für Moderatoren sichtbar (founder/admin
  // oder viewAbsenceDetails). Nicht-Moderatoren sehen den Tab gar nicht erst.
  if (!isModerator) return null;

  const todayStr = todayLocal();
  const activeAbsences = getAbsencesBySpace(selectedSpace.id).filter(s => {
    if (s.startDate > todayStr) return false;
    if (s.endDate && s.endDate < todayStr) return false;
    return true;
  });

  const filtered = statusFilter === "all" ? activeAbsences : activeAbsences.filter(a => shownAbsenceType(a) === statusFilter);
  const sorted = [...filtered].sort((a, b) => {
    if (statusSort === "name") {
      const nameA = selectedSpace.members.find(m => memberHasDevice(m, a.memberId))?.displayName ?? "";
      const nameB = selectedSpace.members.find(m => memberHasDevice(m, b.memberId))?.displayName ?? "";
      return nameA.localeCompare(nameB);
    }
    return new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime();
  });

  // 4650: the board shows a report's SHOWN type — „Krank" only with its
  // consent; a `sick` record without it stands as „Abwesend", no reason.
  const typeIcon = (type: ShownAbsenceType) => {
    switch (type) {
      case "sick": return "🤒";
      case "vacation": return "🏖️";
      case "homeoffice": return "🏠";
      case "other": return "📋";
      case "unstated": return "📋";
    }
  };
  const typeColor = (type: ShownAbsenceType) => {
    switch (type) {
      case "sick": return "text-danger bg-danger-soft border-danger/30";
      case "vacation": return "text-accent bg-accent-soft border-accent/30";
      case "homeoffice": return "text-accent bg-accent-soft border-accent/30";
      case "other": return "text-fg-muted bg-surface-2 border-line";
      case "unstated": return "text-fg-muted bg-surface-2 border-line";
    }
  };

  const totalMembers = selectedSpace.members.length;
  // 3382cg: people, not reports — one person reported twice is one absent.
  const absentPeople = countAbsentPeople(activeAbsences, selectedSpace.members);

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
                {t('spaces.absenceAbsentCount', { count: absentPeople })} / {t('spaces.organigram.memberCount', { count: totalMembers })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Genau EINE aus fünf. Von Hand war die gewählte Pille
          `border-danger bg-danger-soft text-danger` — auch bei „Alle" und
          „Urlaub"; „ausgewählt" trägt aber nie eine Bedeutungs-Farbe (0.1.7),
          rot heisst Gefahr. Es wurde das Auswahl-Feld (0.1.32) und nicht die
          Pillen-Reihe (0.1.15): die Reihe bricht nicht um und macht alle Pillen
          gleich breit — gemessen brauchen die fünf Beschriftungen dafür 592 px
          (breiteste: „🏠 Homeoffice" mit 112 px), inhaltsbreit immer noch
          375 px, und der Behälter hier ist auf einem 375-px-Handy 343 px breit
          (`p-4` am Reiter-Inhalt). Passt nicht in EINE Zeile, also Feld.
          Das Emoji sitzt als schmückendes Symbol davor (`aria-hidden` im
          Baustein) — die Bedeutung trägt das Wort daneben.
          Die Beschriftung steht SICHTBAR darüber (0.1.32 lässt beides zu): das
          zugeklappte Feld sagt für sich nur „Alle", und woraufhin gefiltert
          wird, stand vorher allein in den fünf nebeneinander liegenden Pillen. */}
      <div className="space-y-1">
        <label id="absence-filter-label" htmlFor="absence-filter" className="block text-[11px] text-fg-muted">
          {t('spaces.absenceFilterLabel')}
        </label>
        <SelectField<StatusFilter>
          id="absence-filter"
          ariaLabelledBy="absence-filter-label"
          value={statusFilter}
          onChange={setStatusFilter}
          size="sm"
          className="w-auto"
          options={[
            { value: "all", label: t('spaces.filterAll') },
            ...(["sick", "vacation", "homeoffice", "other"] as const).map(f => ({
              value: f,
              label: t(absenceTypeLabelKey(f)),
              icon: <span className="text-sm leading-none">{typeIcon(f)}</span>,
            })),
          ]}
        />
      </div>

      <div className="flex items-center gap-2">
        {/* 1172h: War ein Eigenbau-`<button>` mit `py-1.5` — 165 x 30 px, also
            unter dem EAA-Ziel (R5) und am Baustein vorbei (P3). Der
            Standard-Knopf (0.1.7) haelt seine 44 selbst. Gefunden vom
            Ansichts-Modus des UI-Standard-Pruefers, Fall `haus/reiter-status`. */}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setStatusSort(statusSort === "name" ? "date" : "name")}
        >
          <ArrowUpDown size={12} aria-hidden="true" />
          {statusSort === "name" ? t('spaces.sortByName') : t('spaces.sortByDate')}
        </Button>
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
            const member = selectedSpace.members.find(m => memberHasDevice(m, absence.memberId));
            const reporter = absence.reportedBy
              ? selectedSpace.members.find(m => memberHasDevice(m, absence.reportedBy))
              : null;
            const dateLabel = absence.endDate
              ? `${formatIsoDateIn(absence.startDate, i18n.language)} – ${formatIsoDateIn(absence.endDate, i18n.language)}`
              : t('spaces.absenceSince', { date: formatIsoDateIn(absence.startDate, i18n.language) });
            return (
              <div key={absence.id} className={`rounded-xl border p-3 ${typeColor(shownAbsenceType(absence))}`}>
                <div className="flex items-start gap-3">
                  <div className="text-lg mt-0.5">{typeIcon(shownAbsenceType(absence))}</div>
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
                        {t(absenceTypeLabelKey(shownAbsenceType(absence)))}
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
                        {/* 1187: wie die Namenszeile oben — der Roster-Name kann
                            leer sein oder die Geräte-Kennung tragen. */}
                        {t('spaces.absenceReportedBy')}: {resolvePeerLabel(reporter.deviceId, reporter.displayName)}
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
