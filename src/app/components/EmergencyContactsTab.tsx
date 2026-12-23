import { useTranslation } from "@/i18n/react";
import { getEmergencyCategories } from "@/app/data/emergencyContacts";
import { emergencyText } from "@/app/lib/emergency-text";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import EmergencyContactCard from "./EmergencyContactCard";

// Die Karte je Anlaufstelle liegt seit 1033b in `EmergencyContactCard` — sie
// wird auch aus jeder Vollbild-Sperre gezeigt (0 App Module.md 0.27), und zwei
// nachgebaute Fassungen liefen auseinander.

interface EmergencyContactsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function EmergencyContactsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: EmergencyContactsTabProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.emergency")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-6">
          <p className="text-sm text-fg-muted">
            {t("help.emergencyIntro")}
          </p>

          {/* Country is fixed to DE today; at Live-Gang pass the user's region here. */}
          {getEmergencyCategories().map((cat) => (
            <section key={cat.id} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-muted px-1">
                {emergencyText(t, cat.titleKey)}
              </h2>
              <div className="space-y-3">
                {cat.contacts.map((c) => (
                  <EmergencyContactCard key={c.id} contact={c} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
