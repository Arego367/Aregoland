import { useRef, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import { Share2, Loader2, Check, XCircle } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import { pendingShareText, type PendingShare } from '@/app/lib/share-consent';

interface PendingShareDialogProps {
  /** Offene Freigabe, oder null wenn der Dialog geschlossen ist. */
  share: PendingShare | null;
  onClose: () => void;
  /** Annehmen → übernimmt das Geteilte lokal. Darf asynchron sein. */
  onAccept: (share: PendingShare) => Promise<void> | void;
  /** Ablehnen → still verwerfen (kommt nicht wieder). */
  onDecline: (share: PendingShare) => void;
}

/**
 * Dialog auf eine eingehende Freigabe (Zustimmung beim Teilen, Aufgabe 864).
 * Zeigt, WER WAS mit dir teilen möchte, und lässt dich selbst entscheiden.
 * Vor „Annehmen" erscheint das Geteilte nirgends bei dir.
 */
export function PendingShareDialog({ share, onClose, onAccept, onDecline }: PendingShareDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  // 2943 (H LOW 10j): the 15 s race below frees the button, but the handler may
  // still be running — a second tap must not start it again. Cleared only when
  // the ORIGINAL call settles.
  const inFlight = useRef<Promise<unknown> | null>(null);

  const handleAccept = async () => {
    if (!share || busy || inFlight.current) return;
    const current = share;
    const run: Promise<unknown> = Promise.resolve().then(() => onAccept(current));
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

  // Ein Satz für Einblendung und Dialog — die Formulierung liegt in
  // `share-consent.ts` (dort auch der eigene Satz für die Familien-Aufnahme).
  const body = share ? pendingShareText(share, t) : '';

  return (
    <CenteredAlertDialog
      open={share !== null}
      onOpenChange={(o) => { if (!o && !busy) onClose(); }}
      size="sm"
      ariaLabel={t('shareConsent.title')}
    >
      {share && (
        <div className="space-y-5">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-16 h-16 rounded-full bg-icon-green-soft flex items-center justify-center">
              <Share2 size={28} className="text-icon-green" aria-hidden="true" />
            </div>
            <div>
              <AlertDialogTitle className="text-xl font-bold text-fg">
                {t('shareConsent.title')}
              </AlertDialogTitle>
            </div>
            <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed">
              {body}
            </AlertDialogDescription>
          </div>

          <div className="flex items-start gap-2 bg-icon-green-soft border border-icon-green/30 rounded-xl p-3">
            <Share2 size={15} className="text-icon-green shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-icon-green leading-relaxed">{t('shareConsent.hint')}</p>
          </div>

          <div className="space-y-2">
            <Button variant="primary" block size="lg" onClick={handleAccept} disabled={busy}>
              {busy ? (
                <Loader2 size={18} className="motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <Check size={18} aria-hidden="true" />
              )}
              {t('common.accept')}
            </Button>
            <Button variant="secondary" block onClick={() => { if (!busy) onDecline(share); }} disabled={busy}>
              <XCircle size={18} aria-hidden="true" />
              {t('common.reject')}
            </Button>
          </div>
        </div>
      )}
    </CenteredAlertDialog>
  );
}

export default PendingShareDialog;
