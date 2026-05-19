import { useState } from "react";
import { ArrowLeft, Lock, CreditCard, Euro } from "lucide-react";
import { loadSubscription, getEffectiveStatus, setAutoRenew, topUpAccount, formatDateDE, daysUntil, TOP_UP_PRICE } from "@/app/auth/subscription";

interface SubscriptionTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  subscriptionLocked?: boolean;
  onSubscriptionUnlocked?: () => void;
  // 1162: Wenn true, rendert ohne eigenen Header und ohne h-screen — Eltern-Container
  // (Onboarding-Wizard) bringt Chrome und Layout.
  embed?: boolean;
}

// 1227e (Card 9.6, 1227-Strategie): Pay-as-you-go-Speicher-Tier und
// zweiter Auto-Verlängerung-Toggle sind raus — Aregoland verkauft keinen
// Speicher mehr. Endkunden bringen ihren eigenen Speicher mit
// (PC-Wolke / OneDrive / Google Drive / eigener Server, siehe Wolke-Modul).

export default function SubscriptionTab({ onBack, t, subscriptionLocked, onSubscriptionUnlocked, embed }: SubscriptionTabProps) {
  const [voucherCode, setVoucherCode] = useState("");
  const [subRefresh, setSubRefresh] = useState(0);

  const sub = loadSubscription();
  const status = sub ? getEffectiveStatus(sub) : null;
  const isLocked = subscriptionLocked;

  // Force re-read on subRefresh change
  void subRefresh;

  const handleTopUp = () => {
    const updated = topUpAccount();
    if (!updated) return;
    setSubRefresh(v => v + 1);
    if (isLocked && onSubscriptionUnlocked) onSubscriptionUnlocked();
  };

  // Nächste Abbuchung = paidUntil, wenn Regler an
  const nextBilling = sub?.autoRenew && sub?.paidUntil ? formatDateDE(sub.paidUntil) : null;

  return (
    <div className={`flex flex-col ${embed ? 'h-full' : 'h-screen'} w-full bg-gray-900 text-white font-sans`}>
      {!embed && (
        <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
          {!isLocked && (
            <button
              onClick={onBack}
              className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
            >
              <ArrowLeft size={24} />
            </button>
          )}
          <h1 className="text-xl font-bold">{t('settings.subscriptionSection')}</h1>
        </header>
      )}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">

          {/* Lock-Hinweis */}
          {isLocked && (
            <div className="bg-red-500/10 rounded-2xl p-4 border border-red-500/30">
              <div className="flex gap-3">
                <Lock size={20} className="text-red-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-red-300 font-semibold">{t('settings.subLockedTitle')}</p>
                  <p className="text-sm text-gray-400">{t('settings.subLockedDesc')}</p>
                </div>
              </div>
            </div>
          )}

          {/* ── Status-Block ── */}
          <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-4">
            <p className="text-sm font-bold text-gray-500 uppercase tracking-wider">{t('settings.subCurrentPlan')}</p>

            {status === "trial" && sub && (
              <div className="flex items-center gap-3">
                <div className="w-3 h-3 rounded-full bg-blue-400" />
                <div>
                  <p className="text-blue-400 font-medium">{t('settings.subStatusTrial')}</p>
                  <p className="text-xs text-gray-400">
                    {t('settings.subTrialRemaining', { days: daysUntil(sub.trialEnd) })}
                    {' · '}{t('settings.subUntil')} {formatDateDE(sub.trialEnd)}
                  </p>
                </div>
              </div>
            )}

            {status === "active" && sub && (
              <>
                <div className="flex items-center gap-3">
                  <div className="w-3 h-3 rounded-full bg-green-400" />
                  <div>
                    <p className="text-green-400 font-medium">{t('settings.subStatusActive')}</p>
                    <p className="text-xs text-gray-400">{t('settings.subPayAsYouGoNote')}</p>
                  </div>
                </div>

                {/* Detail rows */}
                <div className="space-y-2 text-sm">
                  {sub.paidUntil && (
                    <div className="flex justify-between">
                      <span className="text-gray-400">{t('settings.subPaidUntil')}</span>
                      <span className="text-white font-medium">{formatDateDE(sub.paidUntil)}</span>
                    </div>
                  )}
                  {nextBilling && (
                    <div className="flex justify-between">
                      <span className="text-gray-400">{t('settings.subNextBilling')}</span>
                      <span className="text-white font-medium">{nextBilling}</span>
                    </div>
                  )}
                </div>
              </>
            )}

            {(status === "grace" || status === "suspended" || status === "deleted_pending") && (
              <div className="flex items-center gap-3">
                <div className={`w-3 h-3 rounded-full ${status === "grace" ? 'bg-amber-400' : 'bg-red-400'}`} />
                <div>
                  <p className={status === "grace" ? "text-amber-400 font-medium" : "text-red-400 font-medium"}>
                    {status === "grace" ? t('settings.subStatusGrace') : status === "suspended" ? t('settings.subStatusSuspended') : t('settings.subStatusDeletedPending')}
                  </p>
                  <p className="text-xs text-gray-500">{t('settings.subStatusUnpaidDesc')}</p>
                </div>
              </div>
            )}

            {!sub && (
              <div className="flex items-center gap-3">
                <div className="w-3 h-3 rounded-full bg-gray-500" />
                <div>
                  <p className="text-gray-300 font-medium">{t('settings.subPlanFree')}</p>
                  <p className="text-xs text-gray-500">{t('settings.subPlanFreeDesc')}</p>
                </div>
              </div>
            )}

            {/* Auto-Renew-Regler (immer sichtbar, wenn Abo existiert) */}
            {sub && (
              <div className="flex items-center justify-between pt-2 border-t border-gray-700/50">
                <div>
                  <p className="text-sm font-medium">{t('settings.subAutoRenewPlan')}</p>
                  <p className="text-xs text-gray-500">{t('settings.subAutoRenewPlanDesc')}</p>
                </div>
                <div
                  className={`relative w-12 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${sub.autoRenew ? 'bg-amber-500' : 'bg-gray-600'}`}
                  onClick={() => { setAutoRenew(!sub.autoRenew); setSubRefresh(v => v + 1); }}
                >
                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${sub.autoRenew ? 'translate-x-6' : 'translate-x-0.5'}`} />
                </div>
              </div>
            )}

            {/* Top-Up-Button */}
            {sub && (
              <button
                onClick={handleTopUp}
                className="w-full bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <Euro size={18} />
                {t('settings.subTopUpNow', { price: TOP_UP_PRICE })}
              </button>
            )}
          </div>

          {/* Warum Abo */}
          <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
            <p className="text-sm font-bold text-gray-500 uppercase tracking-wider">{t('settings.subWhyTitle')}</p>
            <ul className="space-y-2 text-sm text-gray-400">
              <li className="flex gap-2"><span className="text-amber-400 shrink-0">1.</span>{t('settings.subWhy1')}</li>
              <li className="flex gap-2"><span className="text-amber-400 shrink-0">2.</span>{t('settings.subWhy2')}</li>
              <li className="flex gap-2"><span className="text-amber-400 shrink-0">3.</span>{t('settings.subWhy3')}</li>
            </ul>
          </div>

          {/* Gutscheincode (9.3-Stub) */}
          <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
            <p className="text-sm font-bold text-gray-500 uppercase tracking-wider">{t('settings.subVoucher')}</p>
            <p className="text-sm text-gray-500">{t('settings.subVoucherDesc')}</p>
            <div className="flex gap-2">
              <input
                type="text"
                value={voucherCode}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                placeholder={t('settings.subVoucherPlaceholder')}
                className="flex-1 bg-gray-700 border border-gray-600 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-amber-500"
              />
              <button
                disabled={!voucherCode.trim()}
                className="bg-amber-600 hover:bg-amber-500 disabled:bg-gray-600 disabled:text-gray-500 text-white text-sm font-medium px-4 py-2 rounded-xl transition-colors"
              >
                {t('settings.subRedeem')}
              </button>
            </div>
          </div>

          {/* Zahlungsmethode */}
          <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
            <p className="text-sm font-bold text-gray-500 uppercase tracking-wider">{t('settings.subPaymentMethod')}</p>
            <button
              disabled
              className="w-full bg-gray-700 text-gray-500 font-medium py-3 px-4 rounded-xl cursor-not-allowed flex items-center justify-center gap-2"
            >
              <CreditCard size={18} />
              {t('settings.subPaymentSoon')}
            </button>
          </div>

        </div>
      </div>
    </div>
  );
}
