import { useEffect, useState } from "react";
import { AlertTriangle, Euro } from "lucide-react";
import { useTranslation } from "react-i18next";
import { loadSubscription, isInGrace, graceDaysRemaining, TOP_UP_PRICE } from "@/app/auth/subscription";

interface Props {
  onOpenSubscription: () => void;
}

/**
 * Karenz-Banner (Aufgabe 1168 Sub b).
 *
 * Erscheint global im oberen Bereich, sobald das Konto in den `grace`-Status
 * gewechselt ist (paidUntil/trialEnd liegt 0-7 Tage in der Vergangenheit). Nach
 * Top-Up verschwindet er automatisch. Nach 7 Tagen Karenz fällt das Konto in
 * `suspended` — dann übernimmt der Vollbild-Lock (subLocked in App.tsx).
 */
export default function PayGraceBanner({ onOpenSubscription }: Props) {
  const { t } = useTranslation();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const handler = () => setRefresh((v) => v + 1);
    window.addEventListener("aregoland-pay-status-changed", handler);
    return () => window.removeEventListener("aregoland-pay-status-changed", handler);
  }, []);
  void refresh;

  const sub = loadSubscription();
  if (!isInGrace(sub)) return null;
  const days = graceDaysRemaining(sub);

  return (
    <div className="px-3 pt-3">
      <div className="max-w-2xl mx-auto bg-amber-950/95 backdrop-blur-md border border-amber-500/60 rounded-2xl shadow-lg">
        <div className="p-3 flex items-center gap-3">
          <div className="bg-amber-500/20 p-2 rounded-lg shrink-0">
            <AlertTriangle size={20} className="text-amber-300" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-amber-100">
              {t('settings.subGraceBannerTitle', { price: TOP_UP_PRICE })}
            </p>
            <p className="text-xs text-amber-200/80 mt-0.5">
              {days > 0
                ? t('settings.subGraceBannerDesc', { days })
                : t('settings.subGraceBannerDescNow')}
            </p>
          </div>
          <button
            onClick={onOpenSubscription}
            className="shrink-0 bg-amber-500 hover:bg-amber-400 text-amber-950 font-semibold text-sm px-3 py-2 rounded-xl transition-colors flex items-center gap-1"
          >
            <Euro size={14} />
            {t('settings.subGraceBannerCta')}
          </button>
        </div>
      </div>
    </div>
  );
}
