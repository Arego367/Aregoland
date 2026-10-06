/**
 * Hooks of the Wünsche area (2702): the change signal of the house's records
 * and the names authors and answerers have in the house today.
 */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { memberDisplayName, type Space } from "@/app/lib/spaces-domain";
import { SPACE_WISHES_CHANGED_EVENT } from "@/app/lib/space-wishes";

/** The name an author/answerer has in the house today — never an identifier. */
export function useWishNames(space: Space) {
  const { t } = useTranslation();
  return useCallback((memberId: string) => {
    const m = (space.members ?? []).find((x) => x.deviceId === memberId);
    return m ? memberDisplayName(m) : t("menschen.unknownLabel");
  }, [space.members, t]);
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
