import { useState } from "react";
import { Download, ExternalLink, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";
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
    <LiveRegion tone="polite">
      {shown && (
        // 1966ay: Ein Eintrag der Banner-Zeile (0.1.79). Der handgebaute Kasten
        // samt `backdrop-blur-md`/`shadow-lg` ist weg — in einer gedeckelten
        // Rollfläche hat er nichts zu suchen —, und die volle Stufe des Knopfes
        // auch: in der Zeile ist jede Aktion `secondary` (0.1.7). Wegtippbar
        // bleibt dieser Zustand, denn er meldet nichts Kaputtes (P16).
        <BannerEntry
          id="update-native"
          tone="accent"
          icon={<Download size={20} aria-hidden="true" />}
          title={t("version.nativeUpdateAvailableTitle")}
          description={t("version.nativeUpdateAvailableDesc")}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={handleOpen}
              disabled={opening}
              aria-label={t("version.nativeUpdateOpenAria")}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {opening ? t("version.nativeUpdateOpening") : t("version.nativeUpdateOpen")}
            </Button>
          }
          dismiss={
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDismissed(true)}
              aria-label={t("version.nativeUpdateDismissAria")}
            >
              <X size={18} aria-hidden="true" />
            </Button>
          }
        />
      )}
    </LiveRegion>
  );
}
