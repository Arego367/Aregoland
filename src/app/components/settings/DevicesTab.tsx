import { useTranslation } from "react-i18next";
import { Smartphone, ChevronRight } from "lucide-react";
import AppHeader from "../AppHeader";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";

/**
 * DevicesTab — Verweis (Aufgabe 494e).
 *
 * Die Geräte-Liste und alles rund um Sicherung sind in die Wolke gewandert
 * („Geräte & Sicherung"). Hier bleibt nur ein Einstieg, damit man die Geräte
 * auch über Mein Konto findet — ein Tipp öffnet den Wolke-Bereich.
 */
interface DevicesTabProps {
  onBack: () => void;
  onOpenCloudBackup: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function DevicesTab({ onBack, onOpenCloudBackup, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: DevicesTabProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.devicesTabTitle')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">
          <NoticeBox tone="accent" icon={<Smartphone size={20} aria-hidden="true" />} className="p-5">
            <div className="space-y-1">
              <p className="text-sm font-medium text-fg">{t('settings.devicesMovedTitle')}</p>
              <p className="text-xs leading-relaxed">{t('settings.devicesMovedDesc')}</p>
            </div>
          </NoticeBox>

          <SettingsCard padding="none">
            <button
              onClick={onOpenCloudBackup}
              className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t('settings.cloudDevicesTitle')}
            >
              <div className="flex items-center gap-3">
                <div className="bg-icon-teal-soft p-2 rounded-lg text-icon-teal">
                  <Smartphone size={20} aria-hidden="true" />
                </div>
                <div className="text-start">
                  <span className="text-sm font-medium block">{t('settings.cloudDevicesTitle')}</span>
                  <span className="text-xs text-fg-muted">{t('settings.devicesMovedOpen')}</span>
                </div>
              </div>
              <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}
