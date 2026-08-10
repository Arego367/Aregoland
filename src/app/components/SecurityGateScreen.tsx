import { useRef, useState } from "react";
import { WifiOff, ShieldAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { SecurityGateReason } from "@/app/hooks/use-security-gate";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
import LockEmergencyPanel, {
  LockEmergencyButton,
  LOCK_EMERGENCY_TITLE_ID,
} from "./LockEmergencyPanel";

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
 *
 * Der Weg zur Notfall-Hilfe steht auch hier (0 App Modul.md 0.27, R3) — und
 * gerade hier zählt er am meisten: Dieser Bildschirm sperrt zu, WEIL keine
 * Verbindung besteht, und eine Telefonnummer ist genau das, was ohne Internet
 * noch funktioniert. Bis 1033c gab es von hier gar keinen Weg dorthin, auch
 * keinen kaputten. Die Liste liegt lokal (`emergencyContacts.ts`) und wird IN
 * dieser Überlagerung gezeigt, ohne dass das Gate beiseite tritt.
 *
 * NICHT zuständig für `stale-contact-eudi` (1011c): die eskalierte Tage-Sperre
 * hebt sich gerade NICHT von selbst, sie will den EUDI-Hash. Dafür rendert
 * `App.tsx` das `AccountLockedModal`. Der Prop-Typ schließt den Grund darum aus
 * — so kann dieser Bildschirm nicht versehentlich „öffnet sich von selbst"
 * versprechen, wo das nicht stimmt, und der Compiler erzwingt die Fallunter-
 * scheidung im Aufrufer.
 */
interface Props {
  reason: SelfHealingReason;
}

/** Die Gründe, die sich wirklich von selbst wieder heben. */
type SelfHealingReason = Exclude<SecurityGateReason, "stale-contact-eudi">;

const REASONS: Record<SelfHealingReason, { Icon: LucideIcon; title: string; body: string }> = {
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const [emergency, setEmergency] = useState(false);

  // EAA (Aufgabe 574o): echter Focus-Trap zu `aria-modal`. Das Gate hat selbst
  // kein fokussierbares Element — ohne JS-Trap könnte der Tastatur-Fokus per Tab
  // hinter das Overlay (z. B. in die Security-Settings) wandern. Seit 1011c
  // liegt die Mechanik im geteilten Hook: derselbe Trap sichert den
  // Sperrbildschirm der eskalierten Tage-Sperre (`AccountLockedModal`).
  useFocusTrap(dialogRef);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      // 1043a: wie im Sperr-Bildschirm — `inset-visible` + eigene Rollfläche,
      // zentriert in einer INNEREN Hülle mit `min-h-full`. Getippt wird hier
      // nichts, aber die Notfall-Hilfe (R3) ist eine lange Liste: am Container
      // zentriert wäre sie oben und unten abgeschnitten und dorthin käme man
      // nicht mehr. Dieselbe Fläche, dasselbe Bild, nur erreichbar.
      className="inset-visible z-[75] bg-background overflow-y-auto focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby={emergency ? LOCK_EMERGENCY_TITLE_ID : "security-gate-title"}
      aria-describedby={emergency ? undefined : "security-gate-body"}
    >
      <div className="min-h-full flex items-center justify-center safe-area">
      {emergency ? (
        <LockEmergencyPanel onBack={() => setEmergency(false)} />
      ) : (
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

            {/* Der einzige Knopf auf diesem Bildschirm — hier gibt es sonst
                nichts zu bedienen. Damit bekommt der Fokus-Trap oben auch ein
                Ziel: bisher hielt er den Tabulator auf einer Fläche fest, auf der
                gar nichts fokussierbar war. */}
            <LockEmergencyButton onClick={() => setEmergency(true)} block className="mt-5" />
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
