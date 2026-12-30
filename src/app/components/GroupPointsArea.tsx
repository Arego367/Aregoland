/**
 * Points in a Circle group (card 11.78): the card in the group window and the
 * page behind it (`SharedPointsPage`), bound to the group's members.
 */
import type { ReactNode } from "react";
import { Award, ChevronRight } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AddEntryButton from "./AddEntryButton";
import { AreaSettingsButton } from "./GroupTasksArea";
import type { AvatarPerson } from "./PersonAvatar";
import type { PointsHeader } from "./PointsPage";
import SharedPointsPage from "./SharedPointsPage";
import { groupPoints, inGroupPoints, myPointsId } from "@/app/lib/group-points";
import { pointsPage } from "@/app/lib/points";

export function GroupPointsCard({ groupId, groupName, readOnly, newsMark, onOpen }: {
  groupId: string;
  groupName: string;
  readOnly: boolean;
  newsMark: ReactNode;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const page = pointsPage(groupPoints(groupId), myPointsId(groupId) ?? "", []);
  const waiting = readOnly ? 0 : page?.requests.length ?? 0;
  const title = t("points.groupCard");
  return (
    <div className="px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <Award size={13} aria-hidden="true" /> {title}
          </h4>
          {newsMark}
        </span>
        {page && <AreaSettingsButton area={title} groupName={groupName} onOpen={onOpen} />}
      </div>
      {page ? (
        <button
          type="button"
          onClick={onOpen}
          className="w-full flex items-center gap-2 min-h-[44px] text-start rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-medium text-fg">{t("points.have", { count: page.points })}</span>
            {waiting > 0 && <span className="block text-xs text-fg-muted">{t("points.waitingYou", { count: waiting })}</span>}
          </span>
          <ChevronRight size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
        </button>
      ) : (
        <>
          <p className="text-xs text-fg-muted">{t("points.none")}</p>
          {!readOnly && <AddEntryButton className="mt-2" onClick={onOpen} label={t("points.setUp")} />}
        </>
      )}
    </div>
  );
}

export function GroupPointsPage({ groupId, groupName, people, readOnly, onBack, ...header }: PointsHeader & {
  groupId: string;
  groupName: string;
  people: AvatarPerson[];
  readOnly: boolean;
  onBack: () => void;
}) {
  const me = myPointsId(groupId);
  return (
    <SharedPointsPage
      place="group"
      name={groupName}
      points={{ scope: groupPoints(groupId), me: me ?? "", people, run: (act) => inGroupPoints(groupId, act), readOnly: readOnly || !me }}
      onBack={onBack}
      {...header}
    />
  );
}
