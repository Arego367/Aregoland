import { useState } from "react";
import { useTranslation } from 'react-i18next';
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import HelpLink from "../HelpLink";
import { ThemeSettingsSections } from "./ThemeTab";

// Erscheinungsbild (643a): eigene Top-Level-Einstellungs-Seite unter der Gruppe
// „App" (SettingsScreen), NICHT mehr eine Unter-Seite von „App-Einstellungen"
// (AppSettingsTab). Bündelt alles zum Aussehen (Hell/Dunkel, Farben, Schrift,
// Hintergrund, gespeicherte Erscheinungsbilder, Teilen — `ThemeSettingsSections`).
// Struktur A: Akkordeon, immer nur eine Karte offen; Header + Scroll-Container
// stellt diese Seite, den Akkordeon-Zustand hält sie lokal.
interface AppearanceTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function AppearanceTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: AppearanceTabProps) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<string | null>(null);
  const toggleSection = (key: string) => setOpenSection(prev => (prev === key ? null : key));

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.appearanceSection')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <ThemeSettingsSections openSection={openSection} onToggle={toggleSection} />
          <HelpLink
            file="2 Mein Konto Bedienung.md"
            section="Erscheinungsbild"
            label={t('settings.appearanceHelpLink')}
            onOpenHelp={onOpenHelp}
          />
        </div>
      </div>
    </div>
  );
}
