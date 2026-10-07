/**
 * Hooks of the Wünsche area (2702): the change signal of the house's records
 * and the names authors and answerers have in the house today.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { memberDisplayName, type Space } from "@/app/lib/spaces-domain";
import { SPACE_WISHES_CHANGED_EVENT, isNodeId, wishNodeGrant, type WishNode } from "@/app/lib/space-wishes";

/** The name an author/answerer has in the house today — never an identifier. */
export function useWishNames(space: Space) {
  const { t } = useTranslation();
  return useCallback((memberId: string) => {
    // 2702x: a moderating node is named as technology, never as a person.
    if (isNodeId(memberId)) {
      const g = wishNodeGrant(space.id, memberId);
      return t("spaces.wishes.nodeName", { name: g?.label ?? memberId });
    }
    const m = (space.members ?? []).find((x) => x.deviceId === memberId);
    return m ? memberDisplayName(m) : t("menschen.unknownLabel");
  }, [space.id, space.members, t]);
}

/** Re-read on every change of the house's Wünsche. */
export function useWishesVersion(spaceId: string): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ spaceId?: string }>).detail?.spaceId;
      if (!id || id === spaceId) setV((x) => x + 1);
    };
    window.addEventListener(SPACE_WISHES_CHANGED_EVENT, on);
    return () => window.removeEventListener(SPACE_WISHES_CHANGED_EVENT, on);
  }, [spaceId]);
  return v;
}

/** 2702x: the founder's grant for a node of this house as it stands now (re-read on every change). */
export function useWishNodeGrant(spaceId: string, nodeId: string): WishNode | null {
  const version = useWishesVersion(spaceId);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the re-read trigger
  return useMemo(() => wishNodeGrant(spaceId, nodeId), [spaceId, nodeId, version]);
}
