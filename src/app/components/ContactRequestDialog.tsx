import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, ShieldCheck, Loader2, UserCheck, XCircle } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { IncomingContactRequest } from '@/app/lib/contact-requests';
import { resolveContactRequestName } from '@/app/lib/app-helpers';

interface ContactRequestDialogProps {
  /** Offene Anfrage, oder null wenn der Dialog geschlossen ist. */
  request: IncomingContactRequest | null;
  onClose: () => void;
  /** Annehmen → beidseitige Verbindung. Darf asynchron sein (Sym-Pairing-Versand). */
  onAccept: (request: IncomingContactRequest) => Promise<void> | void;
  /** Ablehnen → Anfrage verwerfen. */
  onReject: (request: IncomingContactRequest) => void;
  /** Blockieren → Absender blockieren + Anfrage verwerfen. */
  onBlock: (request: IncomingContactRequest) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? '').toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? '').toUpperCase();
  return first + second;
}

/**
 * Antwort-Dialog auf eine eingehende Kontakt-Anfrage (Aufgabe 343a).
 * Zeigt die Profil-Infos des Absenders und lässt den Empfänger entscheiden
 * Ja / Nein / Blockieren. Bei Ja entsteht die beidseitige Verbindung wie nach
 * einem QR-Scan.
 */
export function ContactRequestDialog({
  request,
  onClose,
  onAccept,
  onReject,
  onBlock,
}: ContactRequestDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  const handleAccept = async () => {
    if (!request || busy) return;
    setBusy(true);
    try {
      await onAccept(request);
    } finally {
      setBusy(false);
    }
  };

  return (
    <CenteredAlertDialog
      open={request !== null}
      onOpenChange={(o) => { if (!o && !busy) onClose(); }}
      size="sm"
      ariaLabel={t('contactRequest.title')}
    >
      {request && (() => {
        // 363z: Echten Namen zeigen — namenlose Absender tragen die ID als
        // displayName, dann greift die lokale Namens-Auflösung. Die ID steht
        // separat in der Mono-Zeile darunter, nicht als Name.
        const name = resolveContactRequestName(request);
        return (
        <div className="space-y-5">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
              <span className="text-2xl font-bold text-white select-none" aria-hidden="true">
                {getInitials(name)}
              </span>
            </div>
            <div>
              <AlertDialogTitle className="text-xl font-bold text-white">
                {name}
              </AlertDialogTitle>
              <p className="text-sm text-gray-400 font-mono mt-1 break-all">{request.alId ?? t('profile.idPending')}</p>
            </div>
            <AlertDialogDescription className="text-sm text-gray-300 leading-relaxed">
              {t('contactRequest.body', { name })}
            </AlertDialogDescription>
          </div>

          <div className="flex items-start gap-2 bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
            <ShieldCheck size={15} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-blue-200/80 leading-relaxed">{t('contactRequest.hint')}</p>
          </div>

          <div className="space-y-2">
            <Button variant="primary" block size="lg" onClick={handleAccept} disabled={busy}>
              {busy ? (
                <Loader2 size={18} className="motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <UserCheck size={18} aria-hidden="true" />
              )}
              {t('contactRequest.accept')}
            </Button>
            <Button variant="secondary" block onClick={() => { if (!busy) onReject(request); }} disabled={busy}>
              <XCircle size={18} aria-hidden="true" />
              {t('contactRequest.reject')}
            </Button>
            <Button variant="ghost" block onClick={() => { if (!busy) onBlock(request); }} disabled={busy}
              className="text-red-300 hover:text-red-200 hover:bg-red-500/10">
              <Ban size={18} aria-hidden="true" />
              {t('contactRequest.block')}
            </Button>
          </div>
        </div>
        );
      })()}
    </CenteredAlertDialog>
  );
}

export default ContactRequestDialog;
