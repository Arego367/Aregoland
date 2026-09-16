import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import {
  DESKTOP_UPDATE_EVENT,
  checkForShellUpdate,
  getPendingShellUpdate,
  installShellUpdate,
  isDesktopShell,
  type ShellUpdate,
} from "@/app/lib/desktop-updater";

/**
 * Soft-Hinweis auf eine neue Version der Desktop-Hülle (Aufgabe 493).
 *
 * Erscheint nur in der Aregoland-Desktop-App (Tauri), nachdem die Start-Prüfung
 * (`runStartupShellUpdateCheck` in App.tsx) ein Update gefunden und das
 * `DESKTOP_UPDATE_EVENT` gefeuert hat. Ein Klick auf „Installieren" lädt das
 * signierte Setup, installiert es und startet die App neu (Windows zeigt dabei
 * einmal seine UAC-Abfrage). Im Browser/Android ist die Komponente unsichtbar.
 *
 * EAA: role="status"/aria-live für Screenreader, aria-label am Schließen-Knopf,
 * Fokus sichtbar, Aktion via Enter/Space, Touch-Ziele ≥ 44 px. Anderer Farbton
 * (Akzent/Blau) als der grüne Android-Play-Store-Banner, damit Nutzer die
 * beiden Update-Wege unterscheiden.
 */
export default function DesktopUpdateBanner() {
  const { t } = useTranslation();
  const [update, setUpdate] = useState<ShellUpdate | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!isDesktopShell()) return;
    const onEvent = () => {
      // Das Event trägt nur die Versionsnummer; das Update-Objekt selbst hält
      // die Lib aus der Start-Prüfung (nicht über CustomEvent transportierbar).
      // Fallback: einmal frisch prüfen, falls der Cache leer ist.
      const cached = getPendingShellUpdate();
      if (cached) { setUpdate(cached); setDismissed(false); return; }
      checkForShellUpdate()
        .then(u => { if (u) { setUpdate(u); setDismissed(false); } })
        .catch(() => { /* still — der Settings-Tab bietet den manuellen Weg. */ });
    };
    window.addEventListener(DESKTOP_UPDATE_EVENT, onEvent);
    return () => window.removeEventListener(DESKTOP_UPDATE_EVENT, onEvent);
  }, []);

  const handleInstall = async () => {
    if (installing || !update) return;
    setInstalling(true);
    setError(false);
    try {
      await installShellUpdate(update); // installiert + startet neu
    } catch {
      setError(true);
      setInstalling(false);
    }
  };

  // Der Ansage-Bereich (0.1.64) steht IMMER, auch wenn nichts anzusagen ist —
  // leer statt weg. Bis 1745c stand hier `return null`, und die Rolle kam erst
  // mit dem Banner herein: eine Sprachausgabe liest eine Live-Region nur vor,
  // wenn sich ihr INHALT ändert, während sie schon im Baum steht, und so blieb
  // der Banner beim Erscheinen stumm (dieselbe Bauform wie die gemessenen
  // Nachbarn, 1745f). Er erscheint mitten in der Sitzung (**R5**). Kein
  // `return null` davor.
  const shown = !!update && !dismissed;

  return (
    <LiveRegion tone="polite" className="px-3 pt-3">
      {shown && (
        <div
          className="max-w-2xl mx-auto bg-surface border border-accent rounded-2xl shadow-lg"
        >
          <div className="p-3 flex items-center gap-3">
            <div className="bg-accent/15 p-2 rounded-lg shrink-0" aria-hidden="true">
              <Download size={20} className="text-accent" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-fg">{t("version.desktopUpdateBannerTitle")}</p>
              <p className="text-xs text-fg-muted mt-0.5">
                {error ? t("version.desktopUpdateBannerError") : t("version.desktopUpdateBannerDesc")}
              </p>
            </div>
            {/* Installieren ist die Haupt-Aktion des Banners → volle Stufe aus dem
                Knopf-Baustein (0.1.7). Vorher trug der Knopf die Akzent-Fläche von
                Hand und damit auch Höhe, Rundung und Fokus-Ring aus eigenen Klassen. */}
            <Button
              variant="primary"
              size="sm"
              onClick={handleInstall}
              disabled={installing}
              aria-label={t("version.desktopUpdateBannerInstall")}
            >
              {installing ? t("version.desktopUpdateBannerInstalling") : t("version.desktopUpdateBannerInstall")}
            </Button>
            {/* Wegklicken ist die leise Stufe (0.1.7) — derselbe Schließ-Knopf wie überall. */}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDismissed(true)}
              aria-label={t("version.desktopUpdateBannerDismissAria")}
            >
              <X size={18} aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </LiveRegion>
  );
}
