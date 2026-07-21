import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share2, Loader2, Check, XCircle } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { PendingShare } from '@/app/lib/share-consent';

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

  const handleAccept = async () => {
    if (!share || busy) return;
    setBusy(true);
    try {
      await onAccept(share);
    } finally {
      setBusy(false);
    }
  };

  const kindLabel = share ? t(`shareConsent.kind_${share.kind}`) : '';
  const body = share
    ? share.title
      ? t('shareConsent.bodyNamed', { from: share.fromName, kind: kindLabel, title: share.title })
      : t('shareConsent.body', { from: share.fromName, kind: kindLabel })
    : '';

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
