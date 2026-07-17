import { type ReactNode } from "react";
import { useLinkBlockedHint } from "@/app/hooks/use-links-allowed";

/**
 * 838d: Ein Link, während „Links erlauben" AUS ist. Zeigt seinen Text als reinen
 * Text (keine Link-Farbe/Unterstreichung), ist aber antippbar: beim Antippen
 * erscheint der zentrale Hinweis ({@link useLinkBlockedHint}) — „Links sind aus"
 * plus der Weg zur Einstellung, bzw. bei einem FSK-0/6-Kind „Dein Verwalter kann
 * das einschalten". So wirkt ein toter Link nicht einfach kaputt (Aras 763p).
 *
 * EAA: eigenes interaktives Element mit `role="button"`, per Tab erreichbar, mit
 * Enter/Leertaste auslösbar und sichtbarem Fokus-Ring. Die EINE Stelle für den
 * ausgeschalteten Link — jede link-anzeigende Fläche nutzt ihn (Chat, Tagebuch/
 * Bedienung, Pinboard), keine pro Screen nachgebaute Variante.
 */
export default function BlockedLink({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const showHint = useLinkBlockedHint();
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={showHint}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          showHint();
        }
      }}
      className={`cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className ?? ""}`}
    >
      {children}
    </span>
  );
}
