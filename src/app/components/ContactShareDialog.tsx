import { useRef, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import { Share2, Loader2, UserPlus, XCircle } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { IncomingContactShare } from '@/app/lib/contact-shares';
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { resolvePeerLabel, resolveContactAlId } from "@/app/lib/app-helpers";

interface ContactShareDialogProps {
  /** Offene Empfehlung, oder null wenn der Dialog geschlossen ist. */
  share: IncomingContactShare | null;
  onClose: () => void;
  /** Anfragen → startet eine Kontakt-Anfrage an die empfohlene Person. Darf asynchron sein. */
  onRequest: (share: IncomingContactShare) => Promise<void> | void;
  /** Verwerfen → Empfehlung rein lokal verwerfen. */
  onDismiss: (share: IncomingContactShare) => void;
  /**
   * Bestätigung nach dem Anfragen. Die Anfrage liegt beim anderen und
   * hinterlässt hier nichts Sichtbares — das Blatt bleibt darum stehen und sagt
   * es (`0 App Module.md` 0.1.56), statt einen Toast hinterherzuschicken.
   */
  result?: ContactShareResult | null;
}

/** 6660w: `refused` — the recommended person switched requests on this way off. */
export interface ContactShareResult { text: string; refused?: boolean }

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? '').toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? '').toUpperCase();
  return first + second;
}

/**
 * Dialog auf eine eingehende Kontakt-Empfehlung (Aufgabe 343b „Teilen", Weg A).
 * Zeigt die Karte der empfohlenen Person (Name, Kennung, Initialen-Bild) plus
 * „von X empfohlen" und lässt den Empfänger selbst entscheiden, ob er daraus
 * eine Kontakt-Anfrage startet. Niemand wird ohne eigene Zustimmung verbunden.
 */
export function ContactShareDialog({ share, onClose, onRequest, onDismiss, result = null }: ContactShareDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  // 2943 (H LOW 10j): the 15 s race below frees the button, but the handler may
  // still be running — a second tap must not start it again. Cleared only when
  // the ORIGINAL call settles.
  const inFlight = useRef<Promise<unknown> | null>(null);

  const handleRequest = async () => {
    if (!share || busy || inFlight.current) return;
    const current = share;
    const run: Promise<unknown> = Promise.resolve().then(() => onRequest(current));
    inFlight.current = run;
    const settle = () => { if (inFlight.current === run) inFlight.current = null; };
    run.then(settle, settle);
    setBusy(true);
    try {
      // 2943 (H LOW): a hanging handler no longer locks the dialog for good
      // (15 s, like ContactRequestDialog), and a failure is no unhandled rejection.
      await Promise.race([run, new Promise((r) => setTimeout(r, 15_000))]);
    } catch { /* the caller reports its own result */ } finally {
      setBusy(false);
    }
  };

  return (
    <CenteredAlertDialog
      open={share !== null}
      onOpenChange={(o) => { if (!o && !busy) onClose(); }}
      size="sm"
      ariaLabel={t('contactShare.title')}
    >
      {share && (() => {
        // Beide Namen sind Schnappschüsse des Empfehlenden; angezeigt wird über
        // die Kaskade, damit mein Spitzname und ein später gelernter Name
        // greifen (0.1.60). Unter dem Namen die AL-ID, nie die Geräte-Kennung.
        const recName = resolvePeerLabel(share.recommendedDeviceId, share.recommendedDisplayName);
        const fromName = resolvePeerLabel(share.fromDeviceId, share.fromDisplayName);
        const recAlId = resolveContactAlId(share.recommendedDeviceId) ?? share.recommendedAlId ?? null;
        return (
        <div className="space-y-5">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
              <span className="text-2xl font-bold select-none" aria-hidden="true">
                {getInitials(recName)}
              </span>
            </div>
            <div>
              <AlertDialogTitle className="text-xl font-bold text-fg">
                {recName}
              </AlertDialogTitle>
              {/* No AL-ID known (older recommendation): the line is left out —
                  „AL-ID unbekannt" says nothing the receiver can act on. */}
              {recAlId && <p className="text-sm text-fg-muted mt-1 break-all font-mono">{recAlId}</p>}
            </div>
            <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed">
              {t('contactShare.body', { from: fromName, name: recName })}
            </AlertDialogDescription>
          </div>

          <div className="flex items-start gap-2 bg-icon-cyan-soft border border-icon-cyan/30 rounded-xl p-3">
            <Share2 size={15} className="text-icon-cyan shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-icon-cyan leading-relaxed">{t('contactShare.hint')}</p>
          </div>

          {/* Die Anfrage liegt jetzt beim anderen — hier sieht man davon
              nichts. Also bleibt das Blatt stehen und sagt es (0.1.56).
              Ansage-Bereich steht vorher schon da (0.1.64): sonst bliebe das
              Ergebnis beim Erscheinen stumm. */}
          <LiveRegion tone="polite" className="mb-3">
            {result && (
              <NoticeBox tone={result.refused ? "info" : "safe"}>
                <p>{result.text}</p>
              </NoticeBox>
            )}
          </LiveRegion>
          {result ? (
            <Button block onClick={onClose}>{t('common.done')}</Button>
          ) : (
          <div className="space-y-2">
            <Button variant="primary" block size="lg" onClick={handleRequest} disabled={busy}>
              {busy ? (
                <Loader2 size={18} className="motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <UserPlus size={18} aria-hidden="true" />
              )}
              {t('contactShare.request')}
            </Button>
            <Button variant="secondary" block onClick={() => { if (!busy) onDismiss(share); }} disabled={busy}>
              <XCircle size={18} aria-hidden="true" />
              {t('contactShare.dismiss')}
            </Button>
          </div>
          )}
        </div>
        );
      })()}
    </CenteredAlertDialog>
  );
}

export default ContactShareDialog;
