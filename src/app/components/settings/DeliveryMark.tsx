import { Clock, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import { refusedDeliveryKeys, resendRefusedGuardianDelivery } from "@/app/lib/guardian-delivery-outbox";

/**
 * „In Zustellung" — der Zustand EINER Sendung des Verwalters an sein Kind, an
 * der Zeile, an der er sie gemacht hat (Card 0.1.88, abgeleitet aus 0.1.68).
 *
 * DIE ZEILE IST DER PLATZ, und das ist keine Gestaltungs-Frage, sondern der
 * Dedupe-Schlüssel: eine gehaltene Zustellung trägt `setting:<kategorie>` bzw.
 * `calendar:<spaceId>` …, eine je Sache, und ein neuerer Stand ersetzt den
 * älteren. Die Zeile, an der der Verwalter diese Sache gesetzt hat, IST also
 * der Platz genau dieser einen Sendung — Stufe 1 in 0.1.68, die alle Zustände
 * trägt, die sie haben kann. Eine Karte über mehreren Zeilen wäre Stufe 2, und
 * Stufe 2 gibt es für das X allein, das dieser Weg nicht hat.
 *
 * ZEICHEN UND WORT, als eigene Zeile direkt unter der Zeile. 0.1.68 gibt das
 * Wort einer ZEILE und hält es innerhalb eines Verlaufs zurück; das hier ist
 * eine Zeile, und daneben steht ein WERT — das eine andere, als das ein
 * einzelnes Zeichen gelesen werden könnte.
 *
 * WAS ES NIE GIBT (0.1.88, letzte Zeile): keinen Grund, keine Zahl („Bei 1 von
 * 2 Geräten" ist weg — mehrere Kind-Geräte sind mehrere Empfänger EINER
 * Sendung), keinen Geräte-Namen, keine Frist, und nichts über die App des
 * Kindes oder ihre Fassung (**P18**).
 *
 * KEIN „ERNEUT SENDEN" an der Uhr: die Outbox versucht es von selbst und bei
 * jedem Aufwachen — ein Knopf verspräche einen zweiten, schnelleren Weg, den es
 * nicht gibt, und verlangte auf einem Finger-Konto einen Abdruck für nichts. Und
 * KEIN dauerhaftes „Zugestellt", das die Karte am Wackeln hindert (0.1.68
 * „Änderung ohne Bewegung"): die Ankunft sagt das Verschwinden der Marke.
 *
 * DAS X (3356b): Die Schlange trägt keine Frist, aber das Kind kann ein Paket
 * endgültig ablehnen (signiert, `guardian_delivery_refused`). Dann versucht
 * niemand es mehr — und genau dafür nennt 0.1.88 die eine Form: „0.1.68's X
 * with „Erneut senden", at this same line". Gedämpfte Rolle wie die Uhr (das
 * Wort trägt den Unterschied, 0.1.68), der Knopf `secondary`/`sm` darunter.
 * Ohne Grund (**P18**).
 */
export default function DeliveryMark({
  /** `answer` für die Antwort auf eine Bitte — sonst die eigene Einstellung. */
  variant = "setting",
  /** 3356b: `refused` = das Kind hat abgelehnt, niemand versucht es mehr. */
  state = "waiting",
  /** 3356b: „Erneut senden" — nur beim X. */
  onResend,
  className,
}: {
  variant?: "setting" | "answer";
  state?: "waiting" | "refused";
  onResend?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (state === "refused") {
    return (
      <div className={className ?? ""} data-delivery-state="refused">
        <p className="flex items-center gap-1.5 text-xs text-fg-muted">
          <X size={16} aria-hidden="true" className="shrink-0" />
          {t(variant === "answer" ? "settings.childDeliveryMarkAnswerRefused" : "settings.childDeliveryMarkRefused")}
        </p>
        {onResend && (
          <Button variant="secondary" size="sm" className="mt-1.5" onClick={onResend}>
            {t("settings.childDeliveryResend")}
          </Button>
        )}
      </div>
    );
  }
  return (
    <p className={`flex items-center gap-1.5 text-xs text-fg-muted ${className ?? ""}`}>
      <Clock size={16} aria-hidden="true" className="shrink-0" />
      {t(variant === "answer" ? "settings.childDeliveryMarkAnswer" : "settings.childDeliveryMark")}
    </p>
  );
}

/**
 * 3356b: The state line of an ANSWERED request card (0.1.88 „Die vier
 * Freigaben"): „Antwort in Zustellung" while the yes is tried, and 0.1.68's X
 * „Antwort nicht zugestellt" with „Erneut senden" once the child refused it
 * for good. The card reads the one held delivery of its child device; it
 * re-renders on `GUARDIAN_DELIVERIES_CHANGED_EVENT` like every other mark.
 */
export function AnswerMark({ childId, deliveryKey }: { childId: string; deliveryKey: string }) {
  const refused = refusedDeliveryKeys([childId]).has(deliveryKey);
  return refused
    ? <DeliveryMark variant="answer" state="refused" onResend={() => void resendRefusedGuardianDelivery([childId], deliveryKey)} />
    : <DeliveryMark variant="answer" />;
}
