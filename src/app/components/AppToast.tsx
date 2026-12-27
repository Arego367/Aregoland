import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { Ban, Check, Info, TriangleAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AboveDialogs from "@/app/components/ui/above-dialogs";
import LiveRegion from "./LiveRegion";
import {
  hideAppToast,
  subscribeAppToast,
  type ActiveAppToast,
  type AppToastAction,
} from "@/app/lib/app-toast";

export type { AppToastAction, AppToastInfo } from "@/app/lib/app-toast";

// Farb-Rollen statt harter Tailwind-Paare (0.1.2) — das Erscheinungsbild
// (Akzentfarbe, Hell/Dunkel) greift automatisch. info/success teilen die
// Akzent-Rolle und unterscheiden sich nur im Icon.
const TONE = {
  info: { className: "bg-accent text-accent-fg", icon: Info, live: "polite" },
  success: { className: "bg-accent text-accent-fg", icon: Check, live: "polite" },
  warning: { className: "bg-warning text-warning-fg", icon: TriangleAlert, live: "assertive" },
  danger: { className: "bg-danger text-danger-fg", icon: Ban, live: "assertive" },
} as const;

function toastActions(toast: ActiveAppToast): AppToastAction[] {
  if (toast.actions?.length) return toast.actions;
  if (toast.actionLabel && toast.onAction) {
    return [{ label: toast.actionLabel, onAction: toast.onAction }];
  }
  return [];
}

function ToastItem({ toast }: { toast: ActiveAppToast }) {
  const { t } = useTranslation();
  const tone = TONE[toast.type];
  const ToneIcon = tone.icon;
  const actions = toastActions(toast);

  // Auto-Ausblenden — Timer pro Toast, Default 6 s.
  useEffect(() => {
    const timer = setTimeout(() => hideAppToast(toast.id), toast.durationMs ?? 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Antippen/Aktion läuft genau EINMAL und schließt den eigenen Toast —
  // schützt gegen Doppelklick im Exit-Animations-Fenster (zwei
  // widersprüchliche Antworten mit derselben request_id wären möglich).
  const handledRef = useRef(false);
  const runOnce = (fn: () => void) => {
    if (handledRef.current) return;
    handledRef.current = true;
    hideAppToast(toast.id);
    fn();
  };

  // Antippbarer Toast MIT Aktions-Knöpfen: der Container wird dann NICHT selbst
  // zum Knopf. Zwei Gründe: (1) Knopf im Knopf ist ungültiges ARIA (axe
  // „nested-interactive"); (2) der Container-Handler fängt Enter/Space der
  // inneren Knöpfe ab — deren `keydown` blubbert hoch, das `preventDefault`
  // schluckt den Knopf-Klick, und statt „Annehmen" löst der Antipp-Weg aus.
  // Tastatur und Screenreader kämen damit an die Aktionen nicht heran (EAA).
  // Stattdessen bekommt das Öffnen einen eigenen Knopf in der Aktions-Reihe;
  // der Container-Tap bleibt für Maus/Finger unverändert erhalten.
  const containerIsButton = Boolean(toast.onClick) && actions.length === 0;
  const buttons: AppToastAction[] =
    toast.onClick && actions.length > 0
      ? [...actions, { label: t("common.open"), onAction: toast.onClick }]
      : actions;

  return (
    <motion.div
      initial={{ y: -80, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: -80, opacity: 0 }}
      onClick={toast.onClick ? () => runOnce(toast.onClick!) : undefined}
      // EAA (WCAG 4.1.3): Die Ansage macht NICHT der Toast selbst — er kommt mit
      // seinem Text herein und bliebe als Live-Region stumm (0.1.64). Er
      // erscheint in einem stehenden Ansage-Bereich des Hosts (`AppToastHost`).
      {...(containerIsButton
        ? {
            role: "button",
            tabIndex: 0,
            onKeyDown: (e: KeyboardEvent) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                runOnce(toast.onClick!);
              }
            },
          }
        : {})}
      className={`pointer-events-auto w-max max-w-full px-5 py-2.5 rounded-xl shadow-2xl ${tone.className} ${
        toast.onClick ? "cursor-pointer active:scale-[0.98] transition-transform" : ""
      } ${
        containerIsButton ? "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current" : ""
      }`}
    >
      <div className="flex items-center justify-center gap-2">
        {toast.icon ?? <ToneIcon size={16} aria-hidden="true" className="shrink-0" />}
        <p className="text-sm font-medium text-center">{toast.text}</p>
      </div>
      {/* Knopf-Reihe umbrechend: mit Antipp-Ziel kommt zu den Aktionen der
          Öffnen-Knopf dazu — drei Knöpfe passen auf einem schmalen Gerät nicht
          in eine Zeile. */}
      {buttons.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
          {buttons.map((action, i) => (
            <button
              key={`${i}:${action.label}`}
              onClick={(e) => {
                e.stopPropagation();
                runOnce(action.onAction);
              }}
              // Auf-Ton-Knopf: erbt die -fg-Farbe der Rolle (AA-sicher),
              // Rahmen/Hover über currentColor — funktioniert auf allen Tönen.
              className="min-h-[44px] px-4 rounded-xl border border-current/40 text-sm font-semibold hover:bg-current/10 active:bg-current/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
      {/* Hinweiszeile nur ohne Aktions-Knöpfe — sonst steht das Öffnen als
          eigener Knopf da und die Zeile wäre doppelt gemoppelt. */}
      {containerIsButton && (
        <p className="text-[10px] opacity-60 mt-1 text-center">{t("common.tapToOpen")}</p>
      )}
    </motion.div>
  );
}

/**
 * In-App-Toasts — auf jedem Screen sichtbar, oben mittig gestapelt (Deckel im
 * Store, `lib/app-toast.ts`). Der Host abonniert den zentralen Store
 * (`showAppToast`) und rendert pro Toast einen eigenen Auto-Dismiss-Timer.
 * Genau EINMAL in App.tsx gerendert. 1966af: Steht der Hinweis „Nachrichten
 * kommen gerade nicht an", beginnen die Toasts unter ihm (`--banner-row-bottom`).
 */
export default function AppToastHost() {
  const [toasts, setToasts] = useState<ActiveAppToast[]>([]);
  useEffect(() => subscribeAppToast(setToasts), []);
  return (
    <AboveDialogs><div data-app-toast="" className="fixed top-[max(1rem,env(safe-area-inset-top),calc(var(--visible-top,0px)_+_0.5rem))] start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-[300] flex flex-col items-center gap-2 w-max max-w-[min(24rem,calc(100vw-2rem))] pointer-events-none">
      {/* Die Toasts erscheinen IN zwei stehenden Ansage-Bereichen (0.1.64), einer je
          Ton: ein Toast kommt samt Text herein und wäre als eigene Live-Region
          stumm (1745m). Die Bereiche stehen mit dem Host für das ganze App-Leben da;
          leer nehmen sie keinen Platz. Warnung/Fehler dringlicher (assertive). Der
          Preis: Toasts verschiedenen Tons stehen nach Ton gruppiert statt streng
          nach Eingang — gleichzeitig verschiedene Töne sind selten. */}
      <LiveRegion tone="polite" className="flex flex-col items-center gap-2 max-w-full">
        <AnimatePresence>
          {toasts.filter((toast) => TONE[toast.type].live === "polite").map((toast) => (
            <ToastItem key={toast.id} toast={toast} />
          ))}
        </AnimatePresence>
      </LiveRegion>
      <LiveRegion tone="assertive" className="flex flex-col items-center gap-2 max-w-full">
        <AnimatePresence>
          {toasts.filter((toast) => TONE[toast.type].live === "assertive").map((toast) => (
            <ToastItem key={toast.id} toast={toast} />
          ))}
        </AnimatePresence>
      </LiveRegion>
    </div></AboveDialogs>
  );
}
