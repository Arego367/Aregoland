import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import TermsOfService from "./TermsOfService";

/**
 * Die Nutzungsbedingungen als eigener Punkt unter Hilfe — derselbe Rahmen wie
 * `PrivacyPolicyTab.tsx`. Der Text liegt in `TermsOfService.tsx`; hier kommt nur
 * der Kopf mit Zurück-Weg dazu.
 */
export default function TermsOfServiceTab({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.terms")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto">
          <TermsOfService />
        </div>
      </div>
    </div>
  );
}
