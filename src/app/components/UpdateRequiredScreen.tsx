import { useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { useVersionSync } from "@/app/lib/version-sync";
import { formatDateTime } from "@/app/lib/clock-format";
import Button from "./Button";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";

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
 *
 * 2941j: Der Tab-Fokus bleibt im Zwang (`useFocusTrap`); was darunter liegt,
 * legt App.tsx still (`updateBlocksScreen`). Nicht gefangen wird, solange etwas
 * DARÜBER steht: die Geräte-Sperre (`covered`) oder der Native-Zwang (z-[81]).
 */
export default function UpdateRequiredScreen({ covered = false }: { covered?: boolean }) {
  const { t } = useTranslation();
  const { state, nativeState, apply, buildTime, channel } = useVersionSync();
  const [applying, setApplying] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, state === "hard" && !covered && nativeState !== "hard");

  if (state !== "hard") return null;

  const handleApply = async () => {
    if (applying) return;
    setApplying(true);
    await apply();
  };

  const sub = buildTime
    ? t("version.updateRequiredServerInfo", {
        channel: channel ?? "?",
        buildTime: formatDateTime(buildTime),
      })
    : null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="update-required-title"
      aria-describedby="update-required-desc"
      className="inset-gate z-[80] bg-background flex items-center justify-center safe-area focus:outline-none"
    >
      <div className="bg-background border border-accent/30 rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="bg-accent-soft p-2 rounded-lg text-accent" aria-hidden="true">
            <Download size={22} />
          </div>
          <h2 id="update-required-title" className="text-lg font-bold text-fg">
            {t("version.updateRequiredTitle")}
          </h2>
        </div>
        <p id="update-required-desc" className="text-sm text-fg-muted mb-2 leading-relaxed">
          {t("version.updateRequiredDesc")}
        </p>
        {sub && (
          <p className="text-xs text-fg-muted mb-4 leading-relaxed">{sub}</p>
        )}
        <Button
          onClick={handleApply}
          disabled={applying}
          autoFocus
          block
          aria-label={t("version.updateApplyAria")}
        >
          <RefreshCw size={16} className={applying ? "animate-spin" : ""} aria-hidden="true" />
          {applying ? t("version.updateApplying") : t("version.updateRequiredCta")}
        </Button>
      </div>
    </div>
  );
}
