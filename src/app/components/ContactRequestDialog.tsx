import { useRef, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import { Ban, ShieldCheck, Loader2, UserCheck, XCircle } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { IncomingContactRequest } from '@/app/lib/contact-requests';
import { resolveContactRequestName } from '@/app/lib/app-helpers';
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import UncheckedLine from "./UncheckedLine";

interface ContactRequestDialogProps {
  /** Offene Anfrage, oder null wenn der Dialog geschlossen ist. */
  request: IncomingContactRequest | null;
  onClose: () => void;
  /** Annehmen → beidseitige Verbindung. Darf asynchron sein (Sym-Pairing-Versand). */
  onAccept: (request: IncomingContactRequest) => Promise<unknown> | void;
  /** Ablehnen → Anfrage verwerfen. */
  onReject: (request: IncomingContactRequest) => void;
  /** Blockieren → Absender blockieren + Anfrage verwerfen. */
  onBlock: (request: IncomingContactRequest) => void;
  /**
   * Was aus dem Annehmen wurde. Steht IM Blatt und hält es offen
   * (`0 App Module.md` 0.1.56) — vorher schloss es sich, und ein Toast trug die
   * Auskunft davon, ob die Antwort schon rausging oder erst später geht.
   */
  result?: string | null;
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
  result = null,
}: ContactRequestDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  // 2943 (H LOW 10j): the 15 s race below frees the button, but the handler may
  // still be running — a second tap must not start it again. Cleared only when
  // the ORIGINAL call settles.
  const inFlight = useRef<Promise<unknown> | null>(null);

  const handleAccept = async () => {
    if (!request || busy || inFlight.current) return;
    const current = request;
    const run: Promise<unknown> = Promise.resolve().then(() => onAccept(current));
    inFlight.current = run;
    const settle = () => { if (inFlight.current === run) inFlight.current = null; };
    run.then(settle, settle);
    setBusy(true);
    try {
      // 2943: ein hängendes Annehmen sperrt den Dialog nicht für immer, und ein
      // Fehler wird nicht zur unbehandelten Ablehnung.
      await Promise.race([run, new Promise((r) => setTimeout(r, 15_000))]);
    } catch { /* der Aufrufer meldet sein Ergebnis selbst */ } finally {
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
          {/* Angenommen — und was daraus wurde. Der Kontakt steht ab jetzt in
              der Liste; ob die Antwort SCHON beim anderen ist, sieht man dort
              aber nicht. Darum bleibt das Blatt stehen und sagt es (0.1.56). */}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): das Ergebnis kommt nach dem
              Annehmen — sonst bliebe es beim Erscheinen stumm. */}
          <LiveRegion tone="polite" className="mb-3">
            {result && (
              <NoticeBox tone="safe">
                <p>{result}</p>
              </NoticeBox>
            )}
          </LiveRegion>
          {result && <Button block onClick={onClose}>{t('common.done')}</Button>}
          {!result && (
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
              <span className="text-2xl font-bold select-none" aria-hidden="true">
                {getInitials(name)}
              </span>
            </div>
            <div>
              <AlertDialogTitle className="text-xl font-bold text-fg">
                {name}
              </AlertDialogTitle>
              {/* 0.1.60: nothing loads for a stranger — „AL-ID unbekannt", never „Wird geladen …" (P16).
                  6958: without a name the title is the AL-ID; it does not stand there twice. */}
              {request.alId !== name && <p className={`text-sm text-fg-muted mt-1 break-all ${request.alId ? 'font-mono' : ''}`}>{request.alId ?? t('profile.alIdUnknown')}</p>}
              <UncheckedLine deviceId={request.deviceId} displayName={request.displayName} alId={request.alId} />
            </div>
            <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed">
              {t('contactRequest.body', { name })}
            </AlertDialogDescription>
          </div>
          )}

          {!result && (
          <div className="flex items-start gap-2 bg-accent-soft border border-accent/30 rounded-xl p-3">
            <ShieldCheck size={15} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-accent leading-relaxed">{t('contactRequest.hint')}</p>
          </div>
          )}

          {!result && (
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
              className="text-danger hover:text-danger hover:bg-danger-soft">
              <Ban size={18} aria-hidden="true" />
              {t('contactRequest.block')}
            </Button>
          </div>
          )}
        </div>
        );
      })()}
    </CenteredAlertDialog>
  );
}

export default ContactRequestDialog;
