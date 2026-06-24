import { WifiOff, ShieldAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { SecurityGateReason } from "@/app/hooks/use-security-gate";

/**
 * Sicherheits-Gate-Bildschirm (Aufgabe 574e, Schalter 1).
 *
 * Vollbild-Overlay der geräteverlust-Sperre. Anders als der `LockScreen` gibt es
 * hier NICHTS zu entsperren — der Bildschirm zeigt nur den Grund und **hebt sich
 * von selbst**, sobald die Bedingung wieder erfüllt ist (der Aufrufer rendert
 * ihn dann nicht mehr). Reversibel, kein Eingabe-Element.
 *
 * Liegt als `fixed`-Vollbild außerhalb der App-Schale → rückt sich per
 * `safe-area` selbst um die System-Streifen ein (0 App Modul.md 0.3).
 */
interface Props {
  reason: SecurityGateReason;
}

const REASONS: Record<SecurityGateReason, { Icon: LucideIcon; title: string; body: string }> = {
  offline: {
    Icon: WifiOff,
    title: "Keine Internet-Verbindung",
    body: "Verbinde dich mit dem Internet, um Aregoland zu nutzen. Sobald du wieder online bist, öffnet sich die App von selbst.",
  },
  "stale-contact": {
    Icon: ShieldAlert,
    title: "Zu lange ohne Verbindung",
    body: "Dein Gerät hatte zu lange keinen Kontakt zu Aregoland. Verbinde dich, um fortzufahren — sobald wieder Kontakt besteht, öffnet sich die App von selbst.",
  },
};

export default function SecurityGateScreen({ reason }: Props) {
  const { Icon, title, body } = REASONS[reason];
  return (
    <div
      className="fixed inset-0 z-[75] bg-background flex items-center justify-center safe-area"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-gate-title"
      aria-describedby="security-gate-body"
    >
      <div className="bg-surface border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center">
        <div className="flex flex-col items-center">
          <div className="bg-warning-soft p-3 rounded-2xl text-warning mb-3" aria-hidden="true">
            <Icon size={28} />
          </div>
          <h2 id="security-gate-title" className="text-lg font-bold text-fg">
            {title}
          </h2>
          <p id="security-gate-body" className="text-sm text-fg-muted mt-2 leading-relaxed">
            {body}
          </p>
          <div
            className="mt-4 flex items-center justify-center gap-2 text-xs text-fg-muted"
            role="status"
            aria-live="polite"
          >
            <span
              className="inline-block w-2 h-2 rounded-full bg-warning animate-pulse motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>Warte auf Verbindung…</span>
          </div>
        </div>
      </div>
    </div>
  );
}
