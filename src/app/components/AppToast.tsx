import type { KeyboardEvent } from "react";
import { motion, AnimatePresence } from "motion/react";
import Button from "@/app/components/Button";

export interface AppToastInfo {
  text: string;
  type: 'info' | 'warning';
  onClick?: () => void;
  actionLabel?: string;
  onAction?: () => void;
}

interface Props {
  toast: AppToastInfo | null;
}

/**
 * In-App-Toast — auf jedem Screen sichtbar, oben mittig.
 * Lebenszyklus (Auto-Dismiss nach 6s) wird vom Owner (App.tsx) verwaltet.
 */
export default function AppToast({ toast }: Props) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          initial={{ y: -80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -80, opacity: 0 }}
          onClick={toast.onClick}
          // EAA (WCAG 4.1.3): Toast ist eine Live-Region — Screenreader liest den
          // Text beim Einblenden vor. Warnung dringlicher (assertive) als Info.
          aria-live={toast.type === 'warning' ? 'assertive' : 'polite'}
          aria-atomic="true"
          {...(toast.onClick
            ? {
                role: 'button',
                tabIndex: 0,
                onKeyDown: (e: KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toast.onClick!();
                  }
                },
              }
            : {})}
          className={`fixed top-4 start-4 end-4 z-[300] p-4 rounded-2xl shadow-2xl backdrop-blur-xl border ${
            toast.onClick ? 'cursor-pointer active:scale-[0.98] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500' : ''
          } ${
            toast.type === 'warning'
              ? 'bg-red-950/90 border-red-800 text-red-200'
              : 'bg-blue-950/90 border-blue-800 text-blue-200'
          }`}
        >
          <div className={`flex items-center ${toast.actionLabel ? 'justify-between' : 'justify-center'} gap-3`}>
            <p className="text-sm font-medium flex-1">{toast.text}</p>
            {toast.actionLabel && toast.onAction && (
              <Button
                size="sm"
                onClick={(e) => { e.stopPropagation(); toast.onAction!(); }}
                className="bg-green-600 hover:bg-green-500 active:bg-green-700 focus-visible:ring-green-500 text-xs"
              >
                {toast.actionLabel}
              </Button>
            )}
          </div>
          {toast.onClick && <p className="text-[10px] opacity-50 mt-1 text-center">Antippen zum Öffnen</p>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
