import { useTranslation } from '@/i18n/react';
import { MediaLabel } from "./MediaOverlay";

/**
 * The two lines on the picture of the card „An diesem Tag“ (card 11 11.8).
 * On their own surface: two lines reach too far in for the scrim, over a white
 * photo it gave 3.5:1 (6748).
 */
export default function OnThisDayCaption({ day, count, years }: { day: string; count: number; years: readonly (string | number)[] }) {
  const { t } = useTranslation();
  return (
    <span className="absolute inset-x-0 bottom-0 flex p-2">
      <MediaLabel className="min-w-0">
        <span className="min-w-0">
          <span className="block text-base font-bold">{t("kreis.onThisDayTitle")}</span>
          <span className="block text-xs">{t("kreis.onThisDaySubtitle", { count, date: day, years: years.join(", ") })}</span>
        </span>
      </MediaLabel>
    </span>
  );
}
