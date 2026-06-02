import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share2, Loader2, UserPlus, XCircle } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { IncomingContactShare } from '@/app/lib/contact-shares';

interface ContactShareDialogProps {
  /** Offene Empfehlung, oder null wenn der Dialog geschlossen ist. */
  share: IncomingContactShare | null;
  onClose: () => void;
  /** Anfragen → startet eine Kontakt-Anfrage an die empfohlene Person. Darf asynchron sein. */
  onRequest: (share: IncomingContactShare) => Promise<void> | void;
  /** Verwerfen → Empfehlung rein lokal verwerfen. */
  onDismiss: (share: IncomingContactShare) => void;
}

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
export function ContactShareDialog({ share, onClose, onRequest, onDismiss }: ContactShareDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  const handleRequest = async () => {
    if (!share || busy) return;
    setBusy(true);
    try {
      await onRequest(share);
    } finally {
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
      {share && (
        <div className="space-y-5">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
              <span className="text-2xl font-bold text-white select-none" aria-hidden="true">
                {getInitials(share.recommendedDisplayName)}
              </span>
            </div>
            <div>
              <AlertDialogTitle className="text-xl font-bold text-white">
                {share.recommendedDisplayName}
              </AlertDialogTitle>
              <p className="text-sm text-gray-400 font-mono mt-1 break-all">{share.recommendedAregolandId}</p>
            </div>
            <AlertDialogDescription className="text-sm text-gray-300 leading-relaxed">
              {t('contactShare.body', { from: share.fromDisplayName, name: share.recommendedDisplayName })}
            </AlertDialogDescription>
          </div>

          <div className="flex items-start gap-2 bg-sky-500/10 border border-sky-500/20 rounded-xl p-3">
            <Share2 size={15} className="text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-sky-200/80 leading-relaxed">{t('contactShare.hint')}</p>
          </div>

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
        </div>
      )}
    </CenteredAlertDialog>
  );
}

export default ContactShareDialog;
