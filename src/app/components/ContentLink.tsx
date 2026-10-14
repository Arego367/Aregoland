import { useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { ShieldAlert, TriangleAlert } from "lucide-react";
import { cn } from "@/app/components/ui/utils";
import { useLinksAllowed } from "@/app/hooks/use-links-allowed";
import { useLinkSafetyCheck } from "@/app/hooks/use-link-safety";
import { hostOfUrl } from "@/app/lib/link-safety-lists";
import BlockedLink from "@/app/components/BlockedLink";
import Button from "@/app/components/Button";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";

/**
 * DIE eine Fläche, die eine Web-Adresse aus fremdem Inhalt klickbar macht
 * (Chat, Tagebuch, Bedienungstexte, Pinnwand). Sie trifft BEIDE Entscheidungen
 * an einer Stelle:
 *
 *  1. Darf die Adresse überhaupt klickbar sein? („Links erlauben", 838b)
 *     Nein → reiner Text über {@link BlockedLink}, Antippen erklärt warum.
 *  2. Steht sie auf einer geladenen Gefahren-Liste? (Link-Prüfung, 866b)
 *     Ja → sichtbar als Gefahr markiert, und das Antippen öffnet NICHT sofort,
 *     sondern fragt erst nach.
 *
 * Warum eine Komponente und nicht ein Haken pro Bildschirm: sonst vergisst die
 * nächste neue link-anzeigende Stelle eine der beiden Fragen — und das fällt
 * niemandem auf, weil ein ungeprüfter Link genauso aussieht wie ein geprüfter.
 * Wer eine Adresse anzeigt, nimmt diese Komponente; einen nackten `<a>` auf
 * fremden Inhalt gibt es nicht.
 *
 * Die Prüfung läuft rein lokal gegen die Listen auf dem Gerät. Ist der Schalter
 * aus oder liegt keine Liste da, verhält sich die Komponente wie ein normaler
 * Link — kein Netz, kein Transfer, keine Verzögerung.
 */

interface ContentLinkProps {
  /** Ziel-Adresse (bereits geprüft, dass es eine Web-Adresse ist). */
  href: string;
  children: ReactNode;
  /** Klassen für den klickbaren Link. */
  className?: string;
  /**
   * Klassen für die Text-Darstellung, wenn „Links erlauben" aus ist. Bewusst
   * OHNE Rückfall auf `className`: der ausgeschaltete Link darf gerade NICHT
   * aussehen wie ein Link (keine Link-Farbe, keine Unterstreichung, 838b).
   * Wer dort etwas braucht (Abstand, Umbruch), gibt es hier eigens an.
   */
  blockedClassName?: string;
}

export default function ContentLink({
  href,
  children,
  className,
  blockedClassName,
}: ContentLinkProps) {
  const { t } = useTranslation();
  const linksAllowed = useLinksAllowed();
  const isRisky = useLinkSafetyCheck();
  const [warnOpen, setWarnOpen] = useState(false);

  if (!linksAllowed) {
    return <BlockedLink className={blockedClassName}>{children}</BlockedLink>;
  }

  const risky = isRisky(href);

  return (
    <>
      {/* 2941f: a risky link carries NO `href`. With it, the middle click
          (`auxclick`), the context menu's "open in new tab" and dragging the
          link out all opened the address without the warning — only the plain
          click went through `onClick`. Without it, `role="link"` and the Enter
          key keep it a link for keyboard and screen reader, and every way in
          leads through the dialog. */}
      <a
        href={risky ? undefined : href}
        target={risky ? undefined : "_blank"}
        rel={risky ? undefined : "noopener noreferrer"}
        role={risky ? "link" : undefined}
        tabIndex={risky ? 0 : undefined}
        onKeyDown={
          risky
            ? (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  setWarnOpen(true);
                }
              }
            : undefined
        }
        // Gefahr wird auch SICHTBAR, nicht nur beim Antippen — wer die Warnung
        // wegklickt, soll den Link danach immer noch erkennen.
        className={cn(className, risky && "text-danger decoration-danger cursor-pointer")}
        onClick={
          risky
            ? (e) => {
                e.preventDefault();
                setWarnOpen(true);
              }
            : undefined
        }
      >
        {risky && (
          <TriangleAlert size={12} className="inline align-[-1px] me-0.5" aria-hidden="true" />
        )}
        {children}
        {/* Farbe und Symbol allein reichen nicht (0.3) — Screenreader hören es. */}
        {risky && <span className="sr-only"> ({t('links.riskyBadge')})</span>}
      </a>
      {risky && warnOpen && (
        <LinkSafetyWarningDialog
          href={href}
          open={warnOpen}
          onOpenChange={setWarnOpen}
          onConfirm={() => window.open(href, "_blank", "noopener,noreferrer")}
        />
      )}
    </>
  );
}

/**
 * Die Nachfrage vor einer gelisteten Adresse. Bewusst ein Dialog und kein Toast:
 * hier muss der Nutzer entscheiden, bevor etwas passiert — ein Hinweis, der von
 * selbst wieder verschwindet, käme zu spät. Sicher ist die Vorgabe: „Nicht
 * öffnen" steht oben, „Trotzdem öffnen" trägt die Gefahr-Farbe. Verboten wird
 * nichts — die Entscheidung bleibt beim Nutzer.
 *
 * Auch von Flächen nutzbar, die keinen `<a>` zeigen (gescannter QR-Code).
 */
export function LinkSafetyWarningDialog({
  href,
  open,
  onOpenChange,
  onConfirm,
}: {
  href: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const host = hostOfUrl(href) ?? href;

  return (
    // delete-confirm-ok: warnt vor einer riskanten Adresse; „Trotzdem öffnen" löscht nichts
    <CenteredAlertDialog open={open} onOpenChange={onOpenChange}>
      <div className="flex justify-center mb-4">
        <div className="bg-danger-soft p-4 rounded-2xl">
          <ShieldAlert size={32} className="text-danger" aria-hidden="true" />
        </div>
      </div>
      <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
        {t('links.riskyTitle')}
      </AlertDialogTitle>
      <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-3">
        {t('links.riskyDesc')}
      </AlertDialogDescription>
      <p className="text-sm text-fg text-center font-medium break-all mb-6">{host}</p>
      <div className="flex flex-col gap-2">
        <AlertDialogCancel asChild>
          <Button variant="secondary" block>
            {t('links.riskyCancel')}
          </Button>
        </AlertDialogCancel>
        <Button
          variant="danger"
          block
          onClick={() => {
            onOpenChange(false);
            onConfirm();
          }}
        >
          {t('links.riskyOpenAnyway')}
        </Button>
      </div>
    </CenteredAlertDialog>
  );
}
