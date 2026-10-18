import { useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Download, Share2 } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import {
  loadKeepSmallDefault,
  loadOriginalAlways,
  saveKeepSmallDefault,
  saveOriginalAlways,
} from "@/app/lib/moment-media-receive";

interface KreisSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

// Struktur A (0 App Module.md 0.1.5, 0.1.61): eine Sektion offen, jede mit ihrer Zusammenfassung.
type SectionKey = "originals" | "sharing";

/**
 * Einstellungen › Kreis (1490bf, Card 0.1.105). Die Seite des Kreises — was die
 * Momente auf DIESEM Gerät tun: ob es Originale von selbst holt und wie es
 * teilt. „Momente aufbewahren", „Stichwörter und Personen", „An diesem Tag"
 * und „Ausgeblendet" kommen mit den Stücken, die ihnen eine Wirkung geben.
 */
export default function KreisSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: KreisSettingsTabProps) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const toggleSection = (key: SectionKey) => setOpenSection((cur) => (cur === key ? null : key));
  const [originalAlways, setOriginalAlways] = useState(() => loadOriginalAlways());
  const [keepSmall, setKeepSmall] = useState(() => loadKeepSmallDefault());

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("dashboard.kreis")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.originalsTitle")}
            subtitle={originalAlways ? t("kreis.settings.originalsAlways") : t("kreis.settings.originalsSmall")}
            leading={<SectionTile icon={Download} tone="blue" />}
            isOpen={openSection === "originals"}
            onToggle={() => toggleSection("originals")}
          >
            <div className="p-3 space-y-3">
              <SettingRow
                title={t("kreis.settings.originalAlways")}
                hint={t("kreis.settings.originalAlwaysHint")}
                checked={originalAlways}
                onChange={(next) => { saveOriginalAlways(next); setOriginalAlways(loadOriginalAlways()); }}
              />
              {/* 0.1.62: der Ort, an dem die Grenze steht — sie bleibt dort, eine Einstellung hat einen Ort. */}
              <p className="text-xs text-fg-muted">{t("kreis.settings.originalsSignpost")}</p>
            </div>
          </CollapsibleSection>
          <CollapsibleSection
            variant="card"
            title={t("kreis.settings.sharingTitle")}
            subtitle={keepSmall ? t("kreis.settings.sharingKeepSmall") : t("kreis.settings.sharingSmallAndOriginal")}
            leading={<SectionTile icon={Share2} tone="pink" />}
            isOpen={openSection === "sharing"}
            onToggle={() => toggleSection("sharing")}
          >
            <div className="p-3 space-y-3">
              <SettingRow
                title={t("kreis.composeKeepSmall")}
                hint={t("kreis.settings.keepSmallDefaultHint")}
                checked={keepSmall}
                onChange={(next) => { saveKeepSmallDefault(next); setKeepSmall(loadKeepSmallDefault()); }}
              />
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}
