import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Palette, CheckCircle2, XCircle, Check } from "lucide-react";
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import ThemeSharePreview from "./ThemeSharePreview";
import { applyTheme, saveTheme, type ThemeConfig } from "@/app/lib/theme";

interface ThemeLinkDialogProps {
  /** Über `?theme=` geöffnetes Theme, oder null wenn der Dialog zu ist. */
  config: ThemeConfig | null;
  onClose: () => void;
}

/**
 * Dialog auf einen geöffneten Theme-Teilen-Link (`https://aregoland.de/?theme=…`,
 * Aufgabe 405f). Der Link ist selbst-enthaltend — alle Stil-Parameter stecken im
 * Code, KEIN Server. Der Empfänger sieht zuerst eine Vorschau und übernimmt das
 * Aussehen mit einem Tippen; seine gespeicherten Themes bleiben unberührt. Es
 * reisen nur Einstellungen mit, kein Bild und keine persönlichen Daten.
 */
export default function ThemeLinkDialog({ config, onClose }: ThemeLinkDialogProps) {
  const { t } = useTranslation();
  const [applied, setApplied] = useState(false);

  const handleApply = () => {
    if (!config) return;
    applyTheme(config);
    saveTheme(config);
    setApplied(true);
  };

  const close = () => { setApplied(false); onClose(); };

  return (
    <CenteredAlertDialog
      open={config !== null}
      onOpenChange={(o) => { if (!o) close(); }}
      size="sm"
      ariaLabel={t("settings.themeShare")}
    >
      {config && (
        <div className="space-y-5">
          {applied ? (
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center">
                <CheckCircle2 size={30} className="text-green-400" aria-hidden="true" />
              </div>
              <AlertDialogTitle className="text-xl font-bold text-green-400">
                {t("settings.themeShareApplied")}
              </AlertDialogTitle>
              <p className="text-sm text-fg-muted">{t("settings.themeShareAppliedDesc")}</p>
              <Button variant="secondary" block onClick={close}>{t("common.done")}</Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="w-16 h-16 rounded-full bg-accent/15 flex items-center justify-center">
                  <Palette size={28} className="text-accent" aria-hidden="true" />
                </div>
                <div>
                  <AlertDialogTitle className="text-xl font-bold text-fg">
                    {t("settings.themeSharePreviewTitle")}
                  </AlertDialogTitle>
                  <AlertDialogDescription className="text-sm text-fg-muted mt-1 leading-relaxed">
                    {t("settings.themeSharePreviewDesc")}
                  </AlertDialogDescription>
                </div>
              </div>

              <ThemeSharePreview config={config} />

              <div className="space-y-2">
                <Button variant="primary" block size="lg" onClick={handleApply}>
                  <Check size={18} aria-hidden="true" />
                  {t("settings.themeShareApply")}
                </Button>
                <Button variant="secondary" block onClick={close}>
                  <XCircle size={18} aria-hidden="true" />
                  {t("settings.themeShareDiscard")}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </CenteredAlertDialog>
  );
}
