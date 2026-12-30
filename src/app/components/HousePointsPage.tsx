/**
 * Points of a house (card 6.142): the tile among the house's tiles and the page
 * behind it (`SharedPointsPage`), bound to the members who take part.
 */
import { useTranslation } from "@/i18n/react";
import type { PointsHeader } from "./PointsPage";
import SharedPointsPage from "./SharedPointsPage";
import type { AvatarPerson } from "./PersonAvatar";
import { housePoints, inHousePoints, maySetUpHousePoints, myHousePointsId } from "@/app/lib/house-points";
import { pointsPage, pointsSystem } from "@/app/lib/points";

/** Is there anything here for me: points that run, or the right to set them up? A guest takes no part. */
export function housePointsShown(spaceId: string): boolean {
  const me = myHousePointsId(spaceId);
  return !!me && (!!pointsSystem(housePoints(spaceId)) || maySetUpHousePoints(spaceId, me));
}

/** What the tile says below its name. */
export function useHousePointsActivity(): (spaceId: string) => string {
  const { t } = useTranslation();
  return (spaceId) => {
    const page = pointsPage(housePoints(spaceId), myHousePointsId(spaceId) ?? "", []);
    if (!page) return t("points.notSetUp");
    const mine = t("points.have", { count: page.points });
    return page.requests.length > 0 ? `${mine} · ${t("points.waitingYou", { count: page.requests.length })}` : mine;
  };
}

export default function HousePointsPage({ spaceId, name, people, onBack, ...header }: PointsHeader & {
  spaceId: string;
  name: string;
  /** Everybody in the house; who takes no part is left out here. */
  people: AvatarPerson[];
  onBack: () => void;
}) {
  const me = myHousePointsId(spaceId);
  return (
    <SharedPointsPage
      place="house"
      name={name}
      points={{ scope: housePoints(spaceId), me: me ?? "", people, run: (act) => inHousePoints(spaceId, act), readOnly: !me }}
      onBack={onBack}
      {...header}
    />
  );
}
