// 1162: Onboarding-Wizard zwischen Registration und Dashboard.
// Zwei explizite Schritte: EUDI-Verifikation + Abo-Aktivierung. Beide optional,
// jeweils mit Skip-Button. EUDI-„Jetzt verbinden" ist solange Stub, wie das
// EUDI-Wallet noch nicht produktiv ist — verlinkt auf Einstellungen → FSK.
import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Shield, ShieldCheck, ArrowLeft, ArrowRight, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import SubscriptionTab from "./settings/SubscriptionTab";

type Step = "eudi" | "subscription";

interface OnboardingExtrasProps {
  onFinish: () => void;
  onConnectEudi: () => void;
}

export default function OnboardingExtras({ onFinish, onConnectEudi }: OnboardingExtrasProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("eudi");

  if (step === "subscription") {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <header className="px-4 py-4 flex items-center justify-between gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
          <div className="flex items-baseline gap-3 min-w-0">
            <span className="text-xs text-gray-500 uppercase tracking-wider shrink-0">
              {t('onboarding.stepLabel', { current: 2, total: 2 })}
            </span>
            <h1 className="text-xl font-bold truncate">{t('onboarding.subStepTitle')}</h1>
          </div>
          <button
            onClick={onFinish}
            className="text-sm text-gray-400 hover:text-white px-3 py-1.5 rounded-lg hover:bg-white/5 shrink-0"
          >
            {t('onboarding.skip')}
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-hidden">
          <SubscriptionTab onBack={onFinish} t={t} embed />
        </div>

        <div className="px-4 py-3 bg-gray-900 border-t border-gray-800 flex items-center justify-between gap-3">
          <button
            onClick={() => setStep("eudi")}
            className="flex items-center gap-2 text-gray-300 hover:text-white px-4 py-2 rounded-lg hover:bg-white/5 transition-colors"
          >
            <ArrowLeft size={18} />
            <span>{t('common.back')}</span>
          </button>
          <button
            onClick={onFinish}
            className="bg-blue-600 hover:bg-blue-500 text-white font-semibold px-6 py-2.5 rounded-xl flex items-center gap-2 shadow-lg shadow-blue-600/25 active:scale-98 transition-all"
          >
            <span>{t('onboarding.finish')}</span>
            <Check size={18} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-screen bg-gray-900 text-white font-sans flex flex-col">
      <header className="px-4 py-4 flex items-center justify-between gap-4 bg-gray-900 border-b border-gray-800">
        <div className="flex items-baseline gap-3 min-w-0">
          <span className="text-xs text-gray-500 uppercase tracking-wider shrink-0">
            {t('onboarding.stepLabel', { current: 1, total: 2 })}
          </span>
          <h1 className="text-xl font-bold truncate">{t('onboarding.eudiStepTitle')}</h1>
        </div>
        <button
          onClick={() => setStep("subscription")}
          className="text-sm text-gray-400 hover:text-white px-3 py-1.5 rounded-lg hover:bg-white/5 shrink-0"
        >
          {t('onboarding.skip')}
        </button>
      </header>

      <AnimatePresence mode="wait">
        <motion.div
          key="eudi"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          className="flex-1 min-h-0 overflow-y-auto px-6 py-6 flex flex-col items-center text-center"
        >
          <motion.div
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
            className="bg-blue-600/20 p-5 rounded-3xl mb-6 mt-4"
          >
            <ShieldCheck size={48} className="text-blue-400" />
          </motion.div>
          <h2 className="text-2xl font-bold mb-3 max-w-md">{t('onboarding.eudiHeading')}</h2>
          <p className="text-gray-300 max-w-md leading-relaxed mb-4">{t('onboarding.eudiBody1')}</p>
          <p className="text-gray-500 text-sm max-w-md leading-relaxed">{t('onboarding.eudiBody2')}</p>
        </motion.div>
      </AnimatePresence>

      <div className="px-4 py-3 bg-gray-900 border-t border-gray-800 flex flex-col gap-2 max-w-md mx-auto w-full">
        <button
          onClick={() => setStep("subscription")}
          className="w-full bg-blue-600 hover:bg-blue-500 text-white font-semibold py-3.5 px-6 rounded-2xl flex items-center justify-center gap-3 shadow-lg shadow-blue-600/25 active:scale-98 transition-all"
        >
          <span>{t('onboarding.eudiLater')}</span>
          <ArrowRight size={18} />
        </button>
        <button
          onClick={onConnectEudi}
          className="w-full bg-gray-800 hover:bg-gray-700 text-gray-200 py-3 px-6 rounded-2xl flex items-center justify-center gap-2 border border-gray-700 transition-colors"
        >
          <Shield size={16} />
          <span>{t('onboarding.eudiConnectNow')}</span>
        </button>
      </div>
    </div>
  );
}
