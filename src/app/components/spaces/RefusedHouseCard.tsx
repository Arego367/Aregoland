import { Lock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { HouseRefusal } from "@/app/lib/house-refused";
import { spaceBanNoticeText } from "@/app/lib/space-bans";
import LeaveHouse from "./LeaveHouse";

/**
 * 5530ip: what an opened house shows when its server refuses this person
 * (`house-refused.ts`) — built like the closed house's card (6.87). The server
 * is named as the source, because the app has no removal signed by the founder.
 * A banned person reads the ban's own notice (6.71), never a reason.
 */
export default function RefusedHouseCard({ space, refusal }: { space: { id: string; name: string }; refusal: HouseRefusal }) {
  const { t } = useTranslation();
  return (
    <div className="bg-surface border border-line rounded-2xl p-6 text-center space-y-3" data-refused-house={refusal.why}>
      <Lock size={40} className="mx-auto text-fg-muted" aria-hidden="true" />
      <p className="text-base font-semibold text-fg">{t('spaces.refusedTitle')}</p>
      <p className="text-sm text-fg-muted leading-relaxed">
        {refusal.why === "banned"
          ? spaceBanNoticeText(t, { bannedUntil: refusal.until, objectionContact: null })
          : t('spaces.refusedDesc')}
      </p>
      <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.refusedKeepHint')}</p>
      <LeaveHouse space={space} refused={refusal.why} />
    </div>
  );
}
