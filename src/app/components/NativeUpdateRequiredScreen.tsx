import { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useVersionSync } from "@/app/lib/version-sync";
import { openPlayStore } from "@/app/lib/native/bridge";

/**
 * Hard-Block bei abgelaufener Native-Grace-Period (Aufgabe 1261c).
 *
 * Wird ausgespielt, sobald `useVersionSync().nativeState === "hard"`. Das ist
 * der Fall, wenn:
 *   1. Native-Shell läuft (Browser ist davon unberührt).
 *   2. Server meldet `nativeLatest > versionCode`.
 *   3. Server-Stichtag `nativeHardRequiredAfter` liegt in der Vergangenheit
 *      (Aras setzt ihn beim Play-Store-Native-Release auf Live-Commit-Zeitpunkt + 3 Tage).
 *
 * Kein Schließen, kein Reload-Knopf — nur „Im Play Store öffnen". Ein Reload
 * würde nichts ändern: die installierte APK ist das Problem, nicht das Bundle.
 *
 * z-Index liegt eine Stufe über dem Web-Hard-Block-Modal (z-[81] vs. z-[80]),
 * damit der Native-Block bei beidseitig harter Drift sichtbar bleibt — ein
 * Reload würde ohne neue APK den Web-Bundle-Stand sowieso nicht reparieren.
 *
 * EAA: role=alertdialog, fokussierter Aktions-Knopf, Kontrast WCAG-AA, Touch-
 * Ziel ≥ 44 px, Tastatur-bedienbar (Enter/Space lösen die Bridge aus).
 */
export default function NativeUpdateRequiredScreen() {
  const { t } = useTranslation();
  const { nativeState, nativeLocalCode, nativeLatestCode } = useVersionSync();
  const [opening, setOpening] = useState(false);

  if (nativeState !== "hard") return null;

  const handleOpen = () => {
    if (opening) return;
    setOpening(true);
    openPlayStore();
    setTimeout(() => setOpening(false), 3000);
  };

  const versionInfo =
    nativeLocalCode != null && nativeLatestCode != null
      ? t("version.nativeUpdateVersionInfo", {
          local: nativeLocalCode,
          latest: nativeLatestCode,
        })
      : null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="native-update-required-title"
      aria-describedby="native-update-required-desc"
      className="fixed inset-0 z-[81] bg-gray-950 flex items-center justify-center safe-area"
    >
      <div className="bg-gray-900 border border-emerald-500/40 rounded-2xl p-6 w-full max-w-md shadow-2xl text-center">
        {/* Text-first (Support #78): Titel + Erklärung ganz oben, damit sie ohne
            Ablenkung durch Icon lesbar sind. Icon und Knopf folgen darunter. */}
        <h2 id="native-update-required-title" className="text-xl font-bold text-white mb-3">
          {t("version.nativeUpdateRequiredTitle")}
        </h2>
        <p
          id="native-update-required-desc"
          className="text-base text-gray-200 mb-2 leading-relaxed"
        >
          {t("version.nativeUpdateRequiredDesc")}
        </p>
        {versionInfo && (
          <p className="text-xs text-gray-400 mb-5 leading-relaxed">{versionInfo}</p>
        )}
        <div
          className="mx-auto mb-5 w-fit bg-emerald-500/20 p-3 rounded-full text-emerald-300"
          aria-hidden="true"
        >
          <Download size={32} />
        </div>
        <button
          onClick={handleOpen}
          disabled={opening}
          autoFocus
          aria-label={t("version.nativeUpdateOpenAria")}
          className="w-full min-h-[44px] bg-emerald-600 hover:bg-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:outline-none disabled:opacity-60 text-white font-medium py-3 rounded-xl flex items-center justify-center gap-2"
        >
          <ExternalLink size={16} aria-hidden="true" />
          {opening ? t("version.nativeUpdateOpening") : t("version.nativeUpdateOpen")}
        </button>
      </div>
    </div>
  );
}
