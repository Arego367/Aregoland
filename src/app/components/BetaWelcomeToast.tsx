import { motion, AnimatePresence } from "motion/react";
import Button from "@/app/components/Button";
import i18n from "@/i18n/i18n";

interface Props {
  show: boolean;
  onDismiss: () => void;
  onOpenSupport: () => void;
}

/**
 * Einmaliger Beta-Willkommens-Toast nach Login (siehe sessionStorage-Marker
 * `aregoland_beta_welcome_seen`).
 */
export default function BetaWelcomeToast({ show, onDismiss, onOpenSupport }: Props) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 40 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50"
        >
          <div className="bg-gray-800 border border-gray-700 rounded-2xl p-6 max-w-sm w-full shadow-xl">
            <h3 className="text-base font-bold text-white mb-3">{i18n.t('betaWelcome.title')}</h3>
            <p className="text-sm text-gray-300 leading-relaxed mb-3">
              {i18n.t('betaWelcome.paragraph1')}
            </p>
            <p className="text-sm text-gray-300 leading-relaxed mb-4">
              {i18n.t('betaWelcome.feedbackPrefix')}
              {/* 1356: inline Link bleibt als <button>, aber min-h-[44px] für Touch-Ziel. */}
              <button
                type="button"
                onClick={() => { onDismiss(); onOpenSupport(); }}
                className="inline-flex items-center min-h-[44px] px-1 text-amber-400 font-medium hover:text-amber-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded"
              >
                {i18n.t('betaWelcome.supportLink')}
              </button>
            </p>
            <Button
              variant="warn"
              onClick={onDismiss}
              block
              className="bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-black"
            >
              {i18n.t('betaWelcome.dismissButton')}
            </Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
