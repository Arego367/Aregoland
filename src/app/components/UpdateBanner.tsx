import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useVersionSync } from "@/app/lib/version-sync";

/**
 * Soft-Hinweis bei Versions-Drift (Aufgabe 1261b).
 *
 * Erscheint global, sobald `/version` einen neueren Build meldet als der im
 * Bundle eingebaute `__BUILD_COMMIT__`. Bis zur Hard-Block-Frist (24 h) ist der
 * Banner pro Sitzung verbergbar; nach Frist übernimmt `UpdateRequiredScreen`.
 *
 * EAA: aria-label am Schließen-Knopf, Fokus sichtbar, Kontrast WCAG-AA gegen
 * den blauen Hintergrund, Aktion via Enter/Space erreichbar, Touch-Ziel ≥ 44 px.
 */
export default function UpdateBanner() {
  const { t } = useTranslation();
  const { state, apply } = useVersionSync();
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);

  if (state !== "soft" || dismissed) return null;

  const handleApply = async () => {
    if (applying) return;
    setApplying(true);
    await apply();
  };

  return (
    <div className="px-3 pt-3">
      <div
        role="status"
        aria-live="polite"
        className="max-w-2xl mx-auto bg-blue-950/95 backdrop-blur-md border border-blue-500/60 rounded-2xl shadow-lg"
      >
        <div className="p-3 flex items-center gap-3">
          <div className="bg-blue-500/20 p-2 rounded-lg shrink-0" aria-hidden="true">
            <Download size={20} className="text-blue-300" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-blue-100">
              {t("version.updateAvailableTitle")}
            </p>
            <p className="text-xs text-blue-200/80 mt-0.5">
              {t("version.updateAvailableDesc")}
            </p>
          </div>
          <button
            onClick={handleApply}
            disabled={applying}
            aria-label={t("version.updateApplyAria")}
            className="shrink-0 min-h-[44px] min-w-[44px] bg-blue-500 hover:bg-blue-400 focus-visible:ring-2 focus-visible:ring-blue-300 focus-visible:outline-none disabled:opacity-60 text-white font-semibold text-sm px-3 py-2 rounded-xl transition-colors flex items-center gap-1"
          >
            <RefreshCw size={14} className={applying ? "animate-spin" : ""} aria-hidden="true" />
            {applying ? t("version.updateApplying") : t("version.updateApply")}
          </button>
          <button
            onClick={() => setDismissed(true)}
            aria-label={t("version.updateDismissAria")}
            className="shrink-0 min-h-[44px] min-w-[44px] text-blue-200/70 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-300 focus-visible:outline-none px-2 rounded-lg"
          >
            ×
          </button>
        </div>
      </div>
    </div>
  );
}
