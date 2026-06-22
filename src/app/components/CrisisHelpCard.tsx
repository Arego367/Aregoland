import { LifeBuoy } from "lucide-react";
import { useTranslation } from "react-i18next";
import Button from "./Button";
import { openEmergencyHelp } from "@/app/lib/crisis-help";

// Aufgabe 555e (DSA-Audit 552j, EU-Leitlinie 6.5.1.10/11): Wird in einem
// Suchfeld ein Krisen-Begriff erkannt (isCrisisQuery), zeigt der Screen DIESE
// Karte STATT der Treffer und leitet aktiv auf den Notfall-Tab mit den
// Hilfsangeboten. Bewusst freundlich/unterstützend, nicht warnend.
export default function CrisisHelpCard() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="bg-danger-soft border border-danger/30 rounded-2xl p-4 space-y-3"
    >
      <div className="flex items-start gap-3">
        <LifeBuoy size={22} className="shrink-0 mt-0.5 text-danger" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <h3 className="font-semibold text-fg">{t("crisisHelp.title")}</h3>
          <p className="text-sm text-fg-muted leading-relaxed">{t("crisisHelp.body")}</p>
        </div>
      </div>
      <Button variant="danger" block onClick={openEmergencyHelp}>
        {t("crisisHelp.openButton")}
      </Button>
    </div>
  );
}
