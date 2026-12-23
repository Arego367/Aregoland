import { useEffect, useRef } from "react";
import { useTranslation } from "@/i18n/react";
import { ArrowLeft, Phone } from "lucide-react";
import { getEmergencyCategories } from "@/app/data/emergencyContacts";
import { emergencyText } from "@/app/lib/emergency-text";
import Button from "./Button";
import EmergencyContactCard from "./EmergencyContactCard";

/**
 * Notfall-Hilfe aus einer Sperre heraus (0 App Module.md 0.27).
 *
 * Der gemeinsame Baustein für JEDE Fläche, die die ganze App zudeckt und die
 * niemand wegtippen kann. Zwei Teile, die zusammengehören:
 *  • `LockEmergencyButton` — der Weg hinein. Steht in der Sperre neben dem
 *    Aufsperr-Weg (oder allein, wo es nichts aufzusperren gibt).
 *  • `LockEmergencyPanel` — die Anlaufstellen selbst.
 *
 * ── Die Hilfe kommt zur Sperre, nicht die Sperre zur Hilfe ───────────────────
 * Das Panel ersetzt den INHALT derselben Überlagerung: gleiche Stapel-Ebene,
 * gleiche Fokus-Falle, kein Bildschirm-Wechsel. Die Sperre wird nie abgebaut,
 * tritt nie beiseite und gibt nichts frei. Vorher führte der Knopf auf den
 * Hilfe-Bildschirm — der wird INNERHALB der App-Schale gezeichnet und lag damit
 * unter dem Sperr-Overlay: wer drückte, sah nichts (1033).
 *
 * Der Aufrufer hält nur ein `useState` und tauscht:
 *
 *   {emergency
 *     ? <LockEmergencyPanel onBack={() => setEmergency(false)} />
 *     : <die Aufsperr-Ansicht mit <LockEmergencyButton onClick={…} /> >}
 *
 * und setzt `aria-labelledby` seines Dialogs im Notfall-Fall auf
 * `LOCK_EMERGENCY_TITLE_ID` — sonst zeigt die Beschriftung auf eine Überschrift,
 * die gerade nicht mehr im DOM steht.
 *
 * ── Was hier bewusst NICHT steht ─────────────────────────────────────────────
 *  • Kein Konto-Menü im Kopf (kein `AppHeader`): aus einer Sperre heraus ist
 *    ausschließlich die Liste erreichbar, kein Profil, kein QR-Code, keine
 *    Einstellungen, keine Hilfe.
 *  • Kein `lazy()`: die Liste gehört fest ins Haupt-Bundle. Die Geräte-Sperre
 *    hält `fetch` und `WebSocket` zu, das Offline-Gate steht per Definition ohne
 *    Verbindung — ein nachzuladendes Stück wäre dort ein Fehlschlag statt einer
 *    Hotline.
 *  • Keine eigene Hotline-Liste: die Daten kommen aus `getEmergencyCategories()`
 *    wie im Hilfe-Bereich. Zwei Listen liefen auseinander, und die im Notfall
 *    gelesene wäre die ältere.
 *  • Kein Filter, kein Schalter: verwalter-blind wie 2.3.4 selbst.
 */
export const LOCK_EMERGENCY_TITLE_ID = "lock-emergency-title";

/** Der Weg in die Notfall-Hilfe. Beschriftung app-weit gleich. */
export function LockEmergencyButton({
  onClick,
  className,
  block,
}: {
  onClick: () => void;
  className?: string;
  block?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Button
      variant="danger"
      onClick={onClick}
      className={className}
      block={block}
      title={t("settings.accountLockedEmergencyTitle")}
    >
      <Phone size={14} aria-hidden="true" /> {t("settings.accountLockedEmergencyBtn")}
    </Button>
  );
}

export default function LockEmergencyPanel({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Der Knopf, der hierher führte, ist mit dem Inhalts-Tausch aus dem DOM
  // verschwunden — der Fokus fiele auf `document.body`. Die Fokus-Falle des
  // Aufrufers holt ihn erst beim nächsten Tab zurück; wer mit der Sprachausgabe
  // arbeitet, stünde bis dahin im Nichts. Darum den Fokus aktiv auf die
  // Überschrift setzen: die Sprachausgabe liest damit an, was jetzt zu sehen ist.
  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <div className="bg-background border border-danger/30 rounded-2xl w-full max-w-md max-h-full shadow-2xl flex flex-col overflow-hidden">
      <div className="flex items-start gap-3 p-5 pb-4 border-b border-line shrink-0">
        <div className="bg-danger-soft p-2 rounded-lg text-danger shrink-0">
          <Phone size={22} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2
            ref={titleRef}
            id={LOCK_EMERGENCY_TITLE_ID}
            tabIndex={-1}
            className="text-lg font-bold text-fg focus:outline-none"
          >
            {t("lockEmergency.title")}
          </h2>
          <p className="text-xs text-fg-muted mt-1 leading-relaxed">{t("lockEmergency.hint")}</p>
        </div>
      </div>

      {/* `min-h-0`, sonst wächst der Flex-Bereich über seinen Deckel hinaus
          statt zu rollen — bei acht Kategorien wäre das halbe Liste, die
          niemand erreicht. */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
        {getEmergencyCategories().map((cat) => (
          <section key={cat.id} className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-muted px-1">
              {emergencyText(t, cat.titleKey)}
            </h3>
            <div className="space-y-3">
              {cat.contacts.map((c) => (
                <EmergencyContactCard key={c.id} contact={c} />
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Der Rückweg steht AUSSERHALB des rollenden Bereichs: er muss sichtbar
          sein, egal wie weit jemand nach unten gerollt ist. */}
      <div className="p-5 pt-4 border-t border-line shrink-0">
        <Button data-device-back variant="secondary" onClick={onBack} block>
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{t("lockEmergency.back")}</span>
        </Button>
      </div>
    </div>
  );
}
