import { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useVersionSync } from "@/app/lib/version-sync";
import { openPlayStore } from "@/app/lib/native/bridge";

/**
 * Soft-Hinweis auf eine neuere APK-Version im Play Store (Aufgabe 1261c).
 *
 * Erscheint nur in der nativen Android-Hülle, wenn `nativeLatest > versionCode`
 * und die Grace-Period (`nativeHardRequiredAfter`) noch nicht abgelaufen ist.
 * Im Browser/PWA bleibt der Banner unsichtbar — `nativeState` ist dort
 * konstruktionsbedingt immer `"ok"`.
 *
 * EAA: aria-label am Schließen-Knopf, Fokus sichtbar, Kontrast WCAG-AA gegen
 * den grünen Hintergrund (anderer Farbton als der Web-Banner, damit Nutzer die
 * beiden Updates unterscheiden können), Aktion via Enter/Space erreichbar,
 * Touch-Ziel ≥ 44 px.
 */
export default function NativeUpdateBanner() {
  const { t } = useTranslation();
  const { nativeState } = useVersionSync();
  const [dismissed, setDismissed] = useState(false);
  const [opening, setOpening] = useState(false);

  if (nativeState !== "soft" || dismissed) return null;

  const handleOpen = () => {
    if (opening) return;
    setOpening(true);
    openPlayStore();
    // Bridge öffnet eine externe Activity — der Banner bleibt sichtbar, falls
    // der Nutzer ohne Update zurückkommt. „Wird geöffnet …" verschwindet beim
    // nächsten Visibility-Cycle (App kommt aus dem Hintergrund zurück).
    setTimeout(() => setOpening(false), 3000);
  };

  return (
    <div className="px-3 pt-3">
      <div
        role="status"
        aria-live="polite"
        className="max-w-2xl mx-auto bg-emerald-950/95 backdrop-blur-md border border-emerald-500/60 rounded-2xl shadow-lg"
      >
        {/* Text-first (Support #78): Titel + Erklärung stehen ganz oben, damit
            sie ohne Ablenkung durch Icon lesbar sind. Icon + Knöpfe folgen in
            einer Zeile darunter. */}
        <div className="p-3">
          <p className="text-sm font-bold text-emerald-100">
            {t("version.nativeUpdateAvailableTitle")}
          </p>
          <p className="text-xs text-emerald-200/80 mt-0.5">
            {t("version.nativeUpdateAvailableDesc")}
          </p>
          <div className="mt-3 flex items-center gap-2">
            <div className="bg-emerald-500/20 p-2 rounded-lg shrink-0" aria-hidden="true">
              <Download size={20} className="text-emerald-300" />
            </div>
            <button
              onClick={handleOpen}
              disabled={opening}
              aria-label={t("version.nativeUpdateOpenAria")}
              className="flex-1 min-h-[44px] bg-emerald-500 hover:bg-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:outline-none disabled:opacity-60 text-white font-semibold text-sm px-3 py-2 rounded-xl transition-colors flex items-center justify-center gap-1"
            >
              <ExternalLink size={14} aria-hidden="true" />
              {opening ? t("version.nativeUpdateOpening") : t("version.nativeUpdateOpen")}
            </button>
            <button
              onClick={() => setDismissed(true)}
              aria-label={t("version.nativeUpdateDismissAria")}
              className="shrink-0 min-h-[44px] min-w-[44px] text-emerald-200/70 hover:text-white focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:outline-none px-2 rounded-lg"
            >
              ×
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
