import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserPlus, XCircle, ShieldCheck, CheckCircle2, Link2 } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { ContactSharePayload } from '@/app/auth/share';
import { saveContact, isNonceUsed, markNonceUsed, type StoredContact } from '@/app/auth/contacts';
import { isChildLocked } from '@/app/lib/child-lock';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';

interface ContactLinkDialogProps {
  /** Über `?qr=` geöffnete Kontaktkarte, oder null wenn der Dialog geschlossen ist. */
  payload: ContactSharePayload | null;
  onClose: () => void;
  /** Wird nach erfolgreichem Hinzufügen gerufen (Kontaktliste auffrischen). */
  onAdded: (displayName: string) => void;
}

function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

/**
 * Dialog auf einen geöffneten Kontakt-Teilen-Link (`https://aregoland.de/?qr=…`,
 * Aufgabe 328). Der Link wird von jemandem über eine andere App (Mail, Messenger)
 * weitergeleitet; tippt der Empfänger drauf, landet er hier und entscheidet selbst,
 * ob er die Person als Kontakt aufnimmt — niemand wird ohne Zustimmung verbunden.
 *
 * Kind-Konten (FSK-Hardlock, siehe child-lock.ts) dürfen keinen Kontakt direkt
 * aufnehmen: gespiegelt zum QR-Scanner zeigt der Dialog die Verwalter-Hinweis-Box
 * und der Hinzufügen-Knopf bleibt gesperrt.
 */
export function ContactLinkDialog({ payload, onClose, onAdded }: ContactLinkDialogProps) {
  const { t } = useTranslation();
  const [added, setAdded] = useState(false);
  const [error, setError] = useState('');
  const locked = isChildLocked();

  const handleAdd = async () => {
    if (!payload) return;
    if (locked) { setError(t('childLock.addContactBlocked')); return; }
    if (Date.now() > payload.exp) { setError(t('addContact.codeExpired')); return; }
    if (isNonceUsed(payload.n)) { setError(t('addContact.codeUsed')); return; }
    // 454r: ID↔Schlüssel-Bindung nachrechnen (Fingerabdruck == Arego-ID), bevor
    // der über einen weitergeleiteten Link erhaltene Kontakt gespeichert wird.
    if (!(await isKeySelfCertifying(payload.deviceId, payload.publicKeyJwk))) {
      setError(t('addContact.keyMismatch'));
      return;
    }
    markNonceUsed(payload.n);
    const contact: StoredContact = {
      deviceId: payload.deviceId,
      displayName: payload.displayName,
      publicKeyJwk: payload.publicKeyJwk,
      addedAt: new Date().toISOString(),
      // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
      ...(payload.accountKeyJwk ? { accountKeyJwk: payload.accountKeyJwk } : {}),
    };
    saveContact(contact);
    setAdded(true);
    onAdded(payload.displayName);
  };

  const close = () => { setAdded(false); setError(''); onClose(); };

  return (
    <CenteredAlertDialog
      open={payload !== null}
      onOpenChange={(o) => { if (!o) close(); }}
      size="sm"
      ariaLabel={t('contactLink.title')}
    >
      {payload && (
        <div className="space-y-5">
          {added ? (
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center">
                <CheckCircle2 size={30} className="text-green-400" aria-hidden="true" />
              </div>
              <AlertDialogTitle className="text-xl font-bold text-green-400">
                {t('addContact.contactAdded')}
              </AlertDialogTitle>
              <p className="text-sm text-gray-400">{payload.displayName}</p>
              <Button variant="secondary" block onClick={close}>{t('common.done')}</Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="w-20 h-20 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
                  <span className="text-2xl font-bold text-white select-none" aria-hidden="true">
                    {initial(payload.displayName)}
                  </span>
                </div>
                <div>
                  <AlertDialogTitle className="text-xl font-bold text-white">
                    {payload.displayName}
                  </AlertDialogTitle>
                  <p className="text-sm text-gray-400 font-mono mt-1 break-all">{payload.al_id ?? t('profile.idPending')}</p>
                </div>
              </div>

              {locked ? (
                <div className="flex items-start gap-2 bg-pink-500/10 border border-pink-500/20 rounded-xl p-3">
                  <ShieldCheck size={15} className="text-pink-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-xs text-pink-200/90 leading-relaxed">{t('childLock.addContactBlocked')}</p>
                </div>
              ) : (
                <div className="flex items-start gap-2 bg-sky-500/10 border border-sky-500/20 rounded-xl p-3">
                  <Link2 size={15} className="text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <AlertDialogDescription className="text-xs text-sky-200/80 leading-relaxed">
                    {t('contactLink.body')}
                  </AlertDialogDescription>
                </div>
              )}

              {error && <p className="text-red-400 text-sm text-center">{error}</p>}

              <div className="space-y-2">
                <Button variant="primary" block size="lg" onClick={handleAdd} disabled={locked}>
                  <UserPlus size={18} aria-hidden="true" />
                  {t('people.addContact')}
                </Button>
                <Button variant="secondary" block onClick={close}>
                  <XCircle size={18} aria-hidden="true" />
                  {t('common.cancel')}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </CenteredAlertDialog>
  );
}

export default ContactLinkDialog;
