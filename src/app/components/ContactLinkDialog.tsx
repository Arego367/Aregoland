import { useState, useRef } from 'react';
import { useTranslation } from "@/i18n/react";
import { UserPlus, XCircle, ShieldCheck, CheckCircle2, Link2 } from 'lucide-react';
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import type { ContactSharePayload } from '@/app/auth/share';
import { loadContacts, saveContact, isNonceUsed, markNonceUsed, type StoredContact } from '@/app/auth/contacts';
import { isChildLocked, isAccountUnverified, isInPersonContactOnly } from '@/app/lib/child-lock';
import VerifyWallNotice from './VerifyWallNotice';
import { isKeySelfCertifying, learnIdentityKeyFromPresence, learnSealCert } from '@/app/lib/learned-identity-keys';
import { provenAccountAnchor } from '@/app/lib/account-key-cert';
import { resolveContactRequestName } from "@/app/lib/app-helpers";
import { getContactOutboxForTarget } from "@/app/lib/contact-outbox";
import { sendContactRequest } from "@/app/lib/contact-pairing";
import { loadIdentity } from "@/app/auth/identity";
import { requestRefusalText } from "@/app/lib/contact-refusal";
import InlineError from "./InlineError";
import LiveRegion from "./LiveRegion";
import NoticeBox from "./NoticeBox";
import UncheckedLine from "./UncheckedLine";

interface ContactLinkDialogProps {
  /** Über `?qr=` geöffnete Kontaktkarte, oder null wenn der Dialog geschlossen ist. */
  payload: ContactSharePayload | null;
  onClose: () => void;
  /** Called when somebody who is a contact already was saved anew (refresh the lists). */
  onAdded: (displayName: string) => void;
}

/**
 * Warum dieser Link gerade nicht eingelöst werden darf — `null` heißt: er darf.
 *
 * 1563: Bis dahin fragte dieser Dialog als einziger Kontakt-Weg NUR nach dem
 * Kind-Hardlock. Gemessen (1563c) kam darüber ein wildfremder Erwachsener sowohl
 * in ein frisches Konto ohne jede Stufe als auch in ein 12-jähriges Kind-Konto —
 * während derselbe Mensch, dieselbe Minute, über „Kontakt hinzufügen" gar kein
 * Eingabefeld mehr vorfand. Der Katalog stuft „Kurzcode einlösen (getippt,
 * durchgesagt, **weitergereicht**)" auf 16 und sagt dazu, der Scan sei die
 * Schranke und nicht die Stufe: „der Scan verlangt, dass beide zusammen im
 * selben Raum stehen". Ein weitergeleiteter Link verlangt das gerade nicht — er
 * ist der offene Weg zu Fremden, um den es im Kind-Hardlock die ganze Zeit geht
 * (**R1**, **R4**).
 *
 * Dieselben drei Schranken wie in `AddContactScreen.processPayload`, in
 * derselben Reihenfolge: der engste Grund gewinnt. Ein Konto auf Stufe 0 ist
 * gleichzeitig ohne Nachweis UND unter 16 — es soll die Mauer lesen, die einen
 * Ausgang nennt, nicht den QR-Hinweis.
 */
type LinkBlock = 'child' | 'wall' | 'inPerson' | null;

function linkBlock(): LinkBlock {
  if (isChildLocked()) return 'child';
  if (isAccountUnverified()) return 'wall';
  if (isInPersonContactOnly()) return 'inPerson';
  return null;
}

function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase();
}

/**
 * Dialog auf einen geöffneten Kontakt-Teilen-Link (`https://app.aregoland.eu/?qr=…`,
 * Aufgabe 328). Der Link wird von jemandem über eine andere App (Mail, Messenger)
 * weitergeleitet; tippt der Empfänger drauf, landet er hier und entscheidet selbst,
 * ob er die Person als Kontakt aufnimmt — niemand wird ohne Zustimmung verbunden.
 *
 * Kind-Konten (FSK-Hardlock, siehe child-lock.ts) dürfen keinen Kontakt direkt
 * aufnehmen: gespiegelt zum QR-Scanner zeigt der Dialog die Verwalter-Hinweis-Box
 * und der Hinzufügen-Knopf bleibt gesperrt.
 *
 * 1563: Daneben stehen seitdem die beiden anderen Schranken, die jeder andere
 * Kontakt-Weg schon hatte — die Mauer ohne Nachweis und „unter 16 nur vor Ort"
 * (siehe {@link linkBlock}). Wie sie gezeigt werden, folgt Katalog-Regel 1 und
 * **P14**: Einen Zustand, den der Mensch selbst auflösen kann (Verwalter fragen,
 * uns schreiben), erklärt die App an einem gesperrten Knopf — dort ist der Grund
 * die Hilfe. An einer reinen Altersgrenze kann er heute nichts ändern; dort
 * verschwindet der Knopf ganz, und stehen bleibt der Weg, den es WIRKLICH gibt
 * („Scanne den QR-Code der anderen Person"). Kein stummes Nein und keine
 * Altersangabe — der Wächter `tests/fsk-no-age-hints.smoke.mjs` hält beides.
 */
export function ContactLinkDialog({ payload, onClose, onAdded }: ContactLinkDialogProps) {
  const { t } = useTranslation();
  const [done, setDone] = useState<'sent' | 'added' | null>(null);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const block = linkBlock();

  // 2943: ein Doppel-Tipp startet keinen zweiten Lauf — zwischen der Prüfung
  // des Einmal-Werts und seinem Verbrauchen liegen `await`s.
  const busy = useRef(false);
  const handleAdd = async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try { await handleAddNow(); }
    // 6008: a throw (key store, storage) must not end in silence.
    catch { setError(t('common.error')); }
    finally { busy.current = false; setSending(false); }
  };

  const handleAddNow = async () => {
    if (!payload) return;
    // Der Riegel sitzt hier und nicht am Knopf: eine ausgeblendete oder
    // gesperrte Schaltfläche ist Höflichkeit, kein Schutz (Katalog-Regel 2).
    const grund = linkBlock();
    if (grund === 'child') { setError(t('childLock.addContactBlocked')); return; }
    if (grund === 'wall') { setError(t('verifyWall.socialBlocked')); return; }
    if (grund === 'inPerson') { setError(t('addContact.qrOnlyHint')); return; }
    if (Date.now() > payload.exp) { setError(t('addContact.codeExpired')); return; }
    if (isNonceUsed(payload.n)) { setError(t('addContact.codeUsed')); return; }
    // 454r: ID↔Schlüssel-Bindung nachrechnen (Fingerabdruck == Arego-ID), bevor
    // der über einen weitergeleiteten Link erhaltene Kontakt gespeichert wird.
    if (!(await isKeySelfCertifying(payload.deviceId, payload.publicKeyJwk))) {
      setError(t('addContact.keyMismatch'));
      return;
    }
    // 2955ca: the link's owner learns of it as a contact request. A link
    // carries no pairing secret that could prove the adder (as the short code
    // does), and it may have been forwarded to anyone, so the owner decides
    // like for any request.
    // 6660: nobody stands in the list who has not said yes. As after a
    // recommendation the contact is made by the owner's pairing back
    // (`noteAskedContact`; the inbox listener checks key and account anchor
    // again, from the owner's own card). The link's key is learned here, so the
    // outbox can seal the request again later. Refused at the owner's switch
    // the link stays good for another time (6660w). Somebody I have already is
    // saved anew.
    // 6660bn: a sharer whose identity key opens no seal names the key that does;
    // without it my name would reach them unreadable.
    if (payload.sealCert) await learnSealCert(payload.deviceId, payload.publicKeyJwk, payload.sealCert).catch(() => false);
    const me = loadIdentity();
    const known = loadContacts().some((c) => c.deviceId === payload.deviceId);
    if (!known) {
      await learnIdentityKeyFromPresence(payload.deviceId, payload.publicKeyJwk);
      const sent = await sendContactRequest(me, payload.deviceId, { recipientPublicKeyJwk: payload.publicKeyJwk, displayName: payload.displayName || payload.al_id });
      if (sent.reason === 'requests_disabled') {
        setRefused(requestRefusalText(payload.deviceId, payload.displayName, false));
        return;
      }
      // Not through yet, but queued: it goes out by itself.
      if (!sent.ok && !getContactOutboxForTarget(payload.deviceId).some((i) => i.kind === 'contact-request')) {
        setError(t('spaces.insertContactFailed', { name: resolveContactRequestName({ ...payload, alId: payload.al_id }) }));
        return;
      }
      markNonceUsed(payload.n);
      setDone('sent');
      return;
    }
    markNonceUsed(payload.n);
    const contact: StoredContact = {
      deviceId: payload.deviceId,
      displayName: payload.displayName,
      publicKeyJwk: payload.publicKeyJwk,
      addedAt: new Date().toISOString(),
      // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
      // 1559: nur den BEWIESENEN — ein weitergereichter Link ist genau der Weg,
      // auf dem ein fremder Konto-Schlüssel am leichtesten mitreist.
      ...(await provenAccountAnchor(payload)),
    };
    saveContact(contact);
    void sendContactRequest(me, payload.deviceId).catch(() => {});
    setDone('added');
    onAdded(payload.displayName);
  };

  const close = () => { setDone(null); setError(''); setRefused(null); onClose(); };

  return (
    <CenteredAlertDialog
      open={payload !== null}
      onOpenChange={(o) => { if (!o) close(); }}
      size="sm"
      ariaLabel={t('contactLink.title')}
    >
      {payload && (
        <div className="space-y-5">
          {done ? (
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-accent-soft flex items-center justify-center">
                <CheckCircle2 size={30} className="text-accent" aria-hidden="true" />
              </div>
              <AlertDialogTitle className="text-xl font-bold text-accent">
                {t(done === 'sent' ? 'contactRequest.sentToast' : 'addContact.contactAdded')}
              </AlertDialogTitle>
              <p className="text-sm text-fg-muted">{resolveContactRequestName({ deviceId: payload.deviceId, displayName: payload.displayName, alId: payload.al_id })}</p>
              <Button variant="secondary" block onClick={close}>{t('common.done')}</Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="w-20 h-20 rounded-full bg-icon-blue-solid text-white flex items-center justify-center">
                  <span className="text-2xl font-bold select-none" aria-hidden="true">
                    {initial(resolveContactRequestName({ deviceId: payload.deviceId, displayName: payload.displayName, alId: payload.al_id }))}
                  </span>
                </div>
                <div>
                  <AlertDialogTitle className="text-xl font-bold text-fg">
                    {resolveContactRequestName({ deviceId: payload.deviceId, displayName: payload.displayName, alId: payload.al_id })}
                  </AlertDialogTitle>
                  {/* 0.1.60: bei einem Fremden lädt nichts nach — „AL-ID unbekannt" (P16). */}
                  {!(payload.al_id && payload.al_id === resolveContactRequestName({ deviceId: payload.deviceId, displayName: payload.displayName, alId: payload.al_id })) && <p className={`text-sm text-fg-muted mt-1 break-all ${payload.al_id ? 'font-mono' : ''}`}>{payload.al_id ?? t('profile.alIdUnknown')}</p>}
                  <UncheckedLine deviceId={payload.deviceId} displayName={payload.displayName} alId={payload.al_id} />
                </div>
              </div>

              {block === 'child' && (
                <div className="flex items-start gap-2 bg-icon-pink-soft border border-icon-pink/30 rounded-xl p-3">
                  <ShieldCheck size={15} className="text-icon-pink shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-xs text-icon-pink leading-relaxed">{t('childLock.addContactBlocked')}</p>
                </div>
              )}
              {/* 1563: dieselbe Box wie an der Mauer in „Kontakt hinzufügen"
                  (1056n) — ein Satz und die eigene Kennung. Sie rendert sich
                  selbst weg, sobald eine Stufe da ist. */}
              {block === 'wall' && <VerifyWallNotice />}
              {/* 1563: wortgleich zur Stelle in `AddContactScreen` (441k) — sie
                  beschreibt, was DA ist, und nennt keine Altersgrenze. */}
              {block === 'inPerson' && (
                <div className="flex items-start gap-2 bg-accent-soft border border-accent/30 rounded-xl p-3">
                  <ShieldCheck size={15} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-xs text-accent leading-relaxed">{t('addContact.qrOnlyHint')}</p>
                </div>
              )}
              {block === null && (
                <div className="flex items-start gap-2 bg-icon-cyan-soft border border-icon-cyan/30 rounded-xl p-3">
                  <Link2 size={15} className="text-icon-cyan shrink-0 mt-0.5" aria-hidden="true" />
                  <AlertDialogDescription className="text-xs text-icon-cyan leading-relaxed">
                    {t('contactLink.body')}
                  </AlertDialogDescription>
                </div>
              )}

              <InlineError>{error || null}</InlineError>
              <LiveRegion tone="polite">
                {refused && (
                  <NoticeBox tone="info">
                    <p>{refused}</p>
                  </NoticeBox>
                )}
              </LiveRegion>

              {refused ? (
                <Button block onClick={close}>{t('common.done')}</Button>
              ) : (
              <div className="space-y-2">
                {/* 1563: Bei einer reinen Altersgrenze („nur vor Ort") gibt es den
                    Knopf gar nicht — Katalog-Regel 1. Beim Kind-Hardlock und an
                    der Mauer bleibt er stehen und gesperrt: beides kann der
                    Mensch auflösen, und daneben steht wie. */}
                {block !== 'inPerson' && (
                  <Button variant="primary" block size="lg" onClick={handleAdd} disabled={block !== null || sending}>
                    <UserPlus size={18} aria-hidden="true" />
                    {t('people.addContact')}
                  </Button>
                )}
                <Button variant="secondary" block onClick={close}>
                  <XCircle size={18} aria-hidden="true" />
                  {t('common.cancel')}
                </Button>
              </div>
              )}
            </>
          )}
        </div>
      )}
    </CenteredAlertDialog>
  );
}

export default ContactLinkDialog;
