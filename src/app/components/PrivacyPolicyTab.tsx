import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import PrivacyPolicy from "./PrivacyPolicy";

/**
 * 1135 — Die Datenschutzerklärung als eigener Punkt unter Hilfe.
 *
 * Sie hing vorher am festverdrahteten „Aregoland Official"-Raum (dessen
 * Datenschutz-Reiter). Der Raum ist raus; das Dokument bleibt und braucht
 * darum einen gewöhnlichen Platz in der App. Der Text selbst liegt
 * unverändert in `PrivacyPolicy.tsx` und wird von der öffentlichen Seite
 * (`PublicOfficialSpace`) ebenfalls gerendert — hier kommt nur der Rahmen
 * dazu (Kopf mit Zurück-Weg), damit es ein Bildschirm wie jeder andere ist.
 */
export default function PrivacyPolicyTab({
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
        title={t("help.privacy")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto">
          <PrivacyPolicy />
        </div>
      </div>
    </div>
  );
}
