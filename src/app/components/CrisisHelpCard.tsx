import { LifeBuoy } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { openEmergencyHelp } from "@/app/lib/crisis-help";

// Aufgabe 555e (DSA-Audit 552j, EU-Leitlinie 6.5.1.10/11): Wird in einem
// Suchfeld ein Krisen-Begriff erkannt (isCrisisQuery), zeigt der Screen DIESE
// Karte STATT der Treffer und leitet aktiv auf den Notfall-Tab mit den
// Hilfsangeboten. Bewusst freundlich/unterstützend, nicht warnend.
//
// Die Karte erscheint WÄHREND des Tippens — also mitten in der Sitzung, und
// genau dann muss eine Sprachausgabe sie ansagen: wer blind nach Hilfe sucht
// und nichts hört, hat keine Hilfe bekommen (**R3**, **R5**). Darum steht der
// Ansage-Bereich (0.1.64) IMMER, und die Aufrufstelle hängt diesen Baustein
// UNBEDINGT ein und sagt über `show`, ob die Karte gerade dasteht. Bis 1745c
// hängten alle vier Aufrufstellen die Karte per `&&` ein: dann kam die Region
// mitsamt ihrem Text herein und blieb stumm (1745f). Wer `show` wieder durch ein
// Tor an der Aufrufstelle ersetzt, macht sie wieder stumm.
export default function CrisisHelpCard({
  show,
  className,
}: {
  /** Liegt ein Krisen-Begriff vor? Ohne ihn bleibt der Bereich leer. */
  show: boolean;
  /** Abstand um die Karte, wenn sie dasteht. Leer nimmt der Bereich keinen Platz. */
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <LiveRegion tone="polite" className={className}>
      {show && (
        <div className="bg-danger-soft border border-danger/30 rounded-2xl p-4 space-y-3">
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
      )}
    </LiveRegion>
  );
}
