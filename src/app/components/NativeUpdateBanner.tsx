import { useState } from "react";
import { Download, ExternalLink, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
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

  const handleOpen = () => {
    if (opening) return;
    setOpening(true);
    openPlayStore();
    // Bridge öffnet eine externe Activity — der Banner bleibt sichtbar, falls
    // der Nutzer ohne Update zurückkommt. „Wird geöffnet …" verschwindet beim
    // nächsten Visibility-Cycle (App kommt aus dem Hintergrund zurück).
    setTimeout(() => setOpening(false), 3000);
  };

  // Der Ansage-Bereich (0.1.64) steht IMMER, auch wenn nichts anzusagen ist —
  // leer statt weg. Bis 1745c stand hier `return null`, und die Rolle kam erst
  // mit dem Banner herein: eine Sprachausgabe liest eine Live-Region nur vor,
  // wenn sich ihr INHALT ändert, während sie schon im Baum steht, und so blieb
  // der Banner beim Erscheinen stumm (dieselbe Bauform wie die gemessenen
  // Nachbarn, 1745f). Er erscheint mitten in der Sitzung (**R5**). Kein
  // `return null` davor.
  const shown = nativeState === "soft" && !dismissed;

  return (
    <LiveRegion tone="polite" className="px-3 pt-3">
      {shown && (
        <div
          className="max-w-2xl mx-auto bg-accent-soft backdrop-blur-md border border-accent/30 rounded-2xl shadow-lg"
        >
          {/* Text-first (Support #78): Titel + Erklärung stehen ganz oben, damit
              sie ohne Ablenkung durch Icon lesbar sind. Icon + Knöpfe folgen in
              einer Zeile darunter. */}
          <div className="p-3">
            <p className="text-sm font-bold text-accent">
              {t("version.nativeUpdateAvailableTitle")}
            </p>
            <p className="text-xs text-accent mt-0.5">
              {t("version.nativeUpdateAvailableDesc")}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <div className="bg-accent-soft p-2 rounded-lg shrink-0" aria-hidden="true">
                <Download size={20} className="text-accent" />
              </div>
              {/* Aktualisieren ist die Haupt-Aktion des Banners → volle Stufe aus dem
                  Knopf-Baustein (0.1.7). Vorher trug der Knopf die Akzent-Fläche von
                  Hand und damit auch Höhe, Rundung und Fokus-Ring aus eigenen Klassen. */}
              <Button
                variant="primary"
                size="sm"
                className="flex-1"
                onClick={handleOpen}
                disabled={opening}
                aria-label={t("version.nativeUpdateOpenAria")}
              >
                <ExternalLink size={14} aria-hidden="true" />
                {opening ? t("version.nativeUpdateOpening") : t("version.nativeUpdateOpen")}
              </Button>
              {/* Wegklicken ist eine leise Aktion, kein Akzent (0.1.7): nackte
                  Akzent-Schrift zeigt auf dem Handy keine Fläche zum Tippen. */}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setDismissed(true)}
                aria-label={t("version.nativeUpdateDismissAria")}
              >
                <X size={18} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </LiveRegion>
  );
}
