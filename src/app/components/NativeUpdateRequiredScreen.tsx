import { useRef, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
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
 *
 * 2941j: Der Tab-Fokus bleibt im Zwang (`useFocusTrap`); was darunter liegt,
 * legt App.tsx still (`updateBlocksScreen`). Steht die Geräte-Sperre darüber
 * (`covered`), fängt sie den Fokus, nicht dieser Zwang.
 */
export default function NativeUpdateRequiredScreen({ covered = false }: { covered?: boolean }) {
  const { t } = useTranslation();
  const { nativeState, nativeLocalCode, nativeLatestCode } = useVersionSync();
  const [opening, setOpening] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, nativeState === "hard" && !covered);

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
      ref={dialogRef}
      tabIndex={-1}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="native-update-required-title"
      aria-describedby="native-update-required-desc"
      className="inset-gate z-[81] bg-background flex items-center justify-center safe-area focus:outline-none"
    >
      <div className="bg-background border border-accent/30 rounded-2xl p-6 w-full max-w-md shadow-2xl text-center">
        {/* Text-first (Support #78): Titel + Erklärung ganz oben, damit sie ohne
            Ablenkung durch Icon lesbar sind. Icon und Knopf folgen darunter. */}
        <h2 id="native-update-required-title" className="text-xl font-bold text-fg mb-3">
          {t("version.nativeUpdateRequiredTitle")}
        </h2>
        <p
          id="native-update-required-desc"
          className="text-base text-fg-muted mb-2 leading-relaxed"
        >
          {t("version.nativeUpdateRequiredDesc")}
        </p>
        {versionInfo && (
          <p className="text-xs text-fg-muted mb-5 leading-relaxed">{versionInfo}</p>
        )}
        <div
          className="mx-auto mb-5 w-fit bg-accent-soft p-3 rounded-full text-accent"
          aria-hidden="true"
        >
          <Download size={32} />
        </div>
        {/* Der einzige Ausgang dieses Blocks ist die Haupt-Aktion → volle Stufe
            aus dem Knopf-Baustein (0.1.7). Vorher die Akzent-Fläche von Hand,
            samt eigener Höhe, Rundung und Fokus-Ring. */}
        <Button
          variant="primary"
          size="lg"
          block
          onClick={handleOpen}
          disabled={opening}
          autoFocus
          aria-label={t("version.nativeUpdateOpenAria")}
        >
          <ExternalLink size={16} aria-hidden="true" />
          {opening ? t("version.nativeUpdateOpening") : t("version.nativeUpdateOpen")}
        </Button>
      </div>
    </div>
  );
}
