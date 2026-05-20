import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useVersionSync } from "@/app/lib/version-sync";

/**
 * Hard-Block bei Versions-Drift (Aufgabe 1261b).
 *
 * Wird ausgespielt, sobald `useVersionSync()` den State `hard` meldet — die App
 * läuft seit Frist (Default 24 h) auf einem veralteten Bundle. Keine Schließen-
 * Option, keine Tab-Navigation an den Knöpfen vorbei: ohne Aktualisierung kommt
 * niemand mehr in die App. Frist konfigurierbar via `version-hard-after-ms` in
 * localStorage.
 *
 * EAA: role=alertdialog, fokussierter Aktions-Knopf, Kontrast WCAG-AA, Touch-Ziel
 * ≥ 44 px, Tastatur-bedienbar (Enter/Space lösen Refresh aus).
 */
export default function UpdateRequiredScreen() {
  const { t } = useTranslation();
  const { state, apply, buildTime, channel } = useVersionSync();
  const [applying, setApplying] = useState(false);

  if (state !== "hard") return null;

  const handleApply = async () => {
    if (applying) return;
    setApplying(true);
    await apply();
  };

  const sub = buildTime
    ? t("version.updateRequiredServerInfo", {
        channel: channel ?? "?",
        buildTime: new Date(buildTime).toLocaleString("de-DE"),
      })
    : null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="update-required-title"
      aria-describedby="update-required-desc"
      className="fixed inset-0 z-[80] bg-gray-950 flex items-center justify-center p-4"
    >
      <div className="bg-gray-900 border border-blue-500/40 rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="bg-blue-500/20 p-2 rounded-lg text-blue-300" aria-hidden="true">
            <Download size={22} />
          </div>
          <h2 id="update-required-title" className="text-lg font-bold text-white">
            {t("version.updateRequiredTitle")}
          </h2>
        </div>
        <p id="update-required-desc" className="text-sm text-gray-300 mb-2 leading-relaxed">
          {t("version.updateRequiredDesc")}
        </p>
        {sub && (
          <p className="text-xs text-gray-500 mb-4 leading-relaxed">{sub}</p>
        )}
        <button
          onClick={handleApply}
          disabled={applying}
          autoFocus
          aria-label={t("version.updateApplyAria")}
          className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-500 focus-visible:ring-2 focus-visible:ring-blue-300 focus-visible:outline-none disabled:opacity-60 text-white font-medium py-3 rounded-xl flex items-center justify-center gap-2"
        >
          <RefreshCw size={16} className={applying ? "animate-spin" : ""} aria-hidden="true" />
          {applying ? t("version.updateApplying") : t("version.updateRequiredCta")}
        </button>
      </div>
    </div>
  );
}
