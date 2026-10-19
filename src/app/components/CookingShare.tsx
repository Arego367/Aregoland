import { useMemo, useState } from "react";
import { ChevronRight, Users, Utensils } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from "./ui/AppDialog";
import { loadPersistedChats } from "@/app/lib/chats";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { openFoodOfferInGroup } from "@/app/lib/cooking-nav";
import type { Recipe } from "@/app/types";

/**
 * „Teilen" on a recipe page (0.1.106): shared only into Kreis groups, device to
 * device. „In einer Gruppe anbieten" opens that group's area „Essen" with the
 * offer sheet on this recipe (0.1.107).
 */
export function CookingShareSheet({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [picking, setPicking] = useState(false);
  const groups = useMemo(
    () => loadPersistedChats()
      .filter((c) => c.isGroup && !isHiddenConversation(c) && !groupMembershipEnded(c.id))
      .sort((a, b) => a.name.localeCompare(b.name, i18n.language)),
    [i18n.language],
  );
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <DialogTitle className="text-lg font-bold">{picking ? t("cooking.share.offerTitle") : t("cooking.share.title")}</DialogTitle>
        {!picking ? (
          <>
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="w-full flex items-center gap-3 rounded-2xl border border-line bg-surface-2 px-3 py-3 min-h-[56px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Utensils size={18} className="text-accent shrink-0" aria-hidden="true" />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-fg">{t("cooking.share.offer")}</span>
                <span className="block text-xs text-fg-muted">{t("cooking.share.offerHint")}</span>
              </span>
              <ChevronRight size={16} className="rtl-mirror text-fg-muted shrink-0" aria-hidden="true" />
            </button>
            <p className="text-xs text-fg-muted">{t("cooking.share.onlyKreis")}</p>
          </>
        ) : groups.length === 0 ? (
          <p className="text-sm text-fg-muted">{t("cooking.share.noGroups")}</p>
        ) : (
          <ul className="space-y-1.5" aria-label={t("cooking.share.whichGroup")}>
            {groups.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => { onClose(); openFoodOfferInGroup({ groupId: g.id, recipeId: recipe.id }); }}
                  className="w-full flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 min-h-[48px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Users size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-0 text-sm text-fg truncate">{g.name}</span>
                  <ChevronRight size={16} className="rtl-mirror text-fg-muted shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
}
