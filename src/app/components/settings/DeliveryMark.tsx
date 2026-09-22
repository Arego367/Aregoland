import { Clock } from "lucide-react";
import { useTranslation } from "@/i18n/react";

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
 * KEIN „ERNEUT SENDEN" daneben: die Outbox versucht es von selbst und bei jedem
 * Aufwachen — ein Knopf verspräche einen zweiten, schnelleren Weg, den es nicht
 * gibt, und verlangte auf einem Finger-Konto einen Abdruck für nichts. KEIN X:
 * die Schlange trägt keine Frist, ihr Ende ist ein Ereignis
 * (`GUARDIAN_DELIVERY_EXPIRY`). Und KEIN dauerhaftes „Zugestellt", das die Karte
 * am Wackeln hindert (0.1.68 „Änderung ohne Bewegung"): die Ankunft sagt das
 * Verschwinden der Marke.
 */
export default function DeliveryMark({
  /** `answer` für die Antwort auf eine Bitte — sonst die eigene Einstellung. */
  variant = "setting",
  className,
}: {
  variant?: "setting" | "answer";
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <p className={`flex items-center gap-1.5 text-xs text-fg-muted ${className ?? ""}`}>
      <Clock size={16} aria-hidden="true" className="shrink-0" />
      {t(variant === "answer" ? "settings.childDeliveryMarkAnswer" : "settings.childDeliveryMark")}
    </p>
  );
}
