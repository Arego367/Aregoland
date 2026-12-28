import { useState, useEffect, useRef } from 'react';
import { useTranslation } from "@/i18n/react";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import {
  QrCode, Hash, UserPlus,
  ShieldCheck, AlertCircle, Loader2, CheckCircle2, Camera,
} from 'lucide-react';
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import CollapsibleSection from './CollapsibleSection';
import SectionTile from './SectionTile';
import VerifyWallNotice from './VerifyWallNotice';
import LiveRegion from './LiveRegion';
import { UserIdentity } from '@/app/auth/identity';
import { StoredContact, isNonceUsed } from '@/app/auth/contacts';
import { acceptContactPayload } from '@/app/lib/contact-accept';
import { isChildLocked, isAccountUnverified, isInPersonContactOnly } from '@/app/lib/child-lock';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';
import Button from './Button';
import TextField from './TextField';
import Tabs from './Tabs';
import { redeemShortCode, ContactSharePayload } from '@/app/auth/share';
import { resolveContactRequestName } from "@/app/lib/app-helpers";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import OwnQrCodeCard, { useOwnContactCode } from './OwnQrCodeCard';

interface AddContactScreenProps {
  open: boolean;
  onClose: () => void;
  identity: UserIdentity | null;
  onContactAdded: (contact: StoredContact) => void;
  /**
   * 358c: Sektion, die beim Öffnen aufgeklappt ist. Ohne Angabe (5181) die
   * eigene Code-Karte — und wo es sie nicht gibt, „+ Kontakt".
   */
  initialView?: MainTab;
  // Account-Menü im AppHeader (durchgereicht von MenschenScreen).
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /**
   * 599d: Öffnet den EINEN universellen Scanner unter „Mein Konto → QR-Code"
   * (Scan-Modus). Der eigene QR-Scanner in dieser Seite ist entfallen — der
   * „QR-Code scannen"-Knopf führt hierüber auf denselben Screen.
   */
  onScanQRCode?: () => void;
}

type MainTab = 'code' | 'add';
type AddTab = 'shortcode' | 'qr';

// ── Hilfsfunktionen ──────────────────────────────────────────────────────────

/**
 * Der Kurzcode beim Kontakt-Hinzufügen: 6 Zeichen, Buchstaben und die Ziffern
 * 2–9 (0 und 1 fehlen bewusst — sie sehen wie O und I aus, und der Code wird
 * von einem Bildschirm abgetippt). Getippte Kleinbuchstaben nimmt die Code-Form
 * des Eingabefelds (0.1.37) selbst in Großschreibung an.
 */
const SHORT_CODE_LENGTH = 6;
const SHORT_CODE_CHARSET = /[A-Z2-9]/;

// ── Hinzufügen Tab ───────────────────────────────────────────────────────────

function AddView({ identity, onContactAdded, onScanQRCode }: { identity: UserIdentity | null; onContactAdded: (c: StoredContact) => void; onScanQRCode?: () => void }) {
  const { t } = useTranslation();
  // 441k: FSK 6/12 dürfen Kontakte nur per QR-Scan in Person aufnehmen — kein
  // Kurzcode-Einlösen. Dann gibt es nur den QR-Pfad; Standard-Tab ist 'qr'.
  const inPersonOnly = isInPersonContactOnly();
  const [tab, setTab] = useState<AddTab>(inPersonOnly ? 'qr' : 'shortcode');
  const [shortCodeInput, setShortCodeInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<StoredContact | null>(null);
  const [pairingWarning, setPairingWarning] = useState('');

  // Sym-Pairing-Handshake: A schickt nach erfolgreichem QR/Kurzcode-Einlesen die
  // eigene Identität an den Inbox-Raum von B; B speichert A direkt als
  // mutual-Kontakt (der eingelesene Code beweist die Einwilligung). Ausgelöst in
  // `acceptContactPayload` (contact-accept.ts), Transport in `contact-pairing.ts`.
  // 2943: ein zweiter Tipp während des Einlösens startet keinen zweiten Lauf.
  const processing = useRef(false);

  const processPayload = async (payload: ContactSharePayload) => {
    if (processing.current) return;
    processing.current = true;
    try { await processPayloadNow(payload); }
    // 6008: a throw (key store, storage) must not end in silence.
    catch { setError(t('common.error')); }
    finally { processing.current = false; }
  };

  const processPayloadNow = async (payload: ContactSharePayload) => {
    if (isChildLocked()) {
      setError(t('childLock.addContactBlocked'));
      return;
    }
    if (isAccountUnverified()) {
      setError(t('verifyWall.socialBlocked'));
      return;
    }
    if (payload.exp < Date.now()) {
      setError(t('addContact.codeExpired'));
      return;
    }
    if (isNonceUsed(payload.n)) {
      setError(t('addContact.codeUsed'));
      return;
    }
    // 454r: ID↔Schlüssel-Bindung nachrechnen, BEVOR der Kontakt gespeichert (und
    // der Nonce verbraucht) wird. Die Arego-ID ist der Fingerabdruck des
    // Schlüssels — passt er nicht zur ID, hat ein bösartiger Server die Karte
    // manipuliert (fremder Schlüssel unter echter ID). Rein lokale Rechnung.
    if (!(await isKeySelfCertifying(payload.deviceId, payload.publicKeyJwk))) {
      setError(t('addContact.keyMismatch'));
      return;
    }
    // Schlüsseltausch (Aras-Entscheidung 554): Der Pubkey kam im Klartext über den
    // Code (er ist nicht geheim) und wird beim Verbinden über den P2P-Handshake
    // bestätigt (4.18). Kein MITM-Anker bewusst — bei der WebView-Architektur kommt
    // der Client-Code ohnehin vom Server; ein Anker brächte keinen realen
    // Zusatznutzen. Die self-zertifizierende Arego-ID (454r, oben) bleibt als
    // Grund-Invariante (ID = Fingerabdruck des Schlüssels), das ist kein Zusatz-Anker.
    //
    // 2943: Speichern, gegenseitig markieren, Chat, Signal-Linie und Sym-Pairing
    // an EINER Stelle (`contact-accept.ts`) — geteilt mit Scan und Link.
    const accepted = await acceptContactPayload(identity, payload);
    if (!accepted) { setError(t('addContact.codeUsed')); return; }
    setPairingWarning('');
    // Lokaler Kontakt ist schon gespeichert — der Handshake läuft parallel.
    // Schlägt er endgültig fehl, sehen wir das in der Success-View.
    void accepted.pairing.then((ok) => {
      if (!ok) setPairingWarning(t('addContact.pairingDeliveryFailed'));
    });
    setSuccess(accepted.contact);
    onContactAdded(accepted.contact);
  };

  // 554: Kurzcode einlösen — der getippte Weg. Holt den server-hinterlegten
  // Payload (Pubkey, kein Name), processPayload prüft die Schlüssel↔ID-Bindung
  // lokal.
  //
  // 1349e: Hier kommt bewusst KEIN Anwesenheits-Nachweis mit — ein getippter
  // Code hat keinen, das ist sein ganzes Wesen. Der Server wendet darum
  // `contact:code-redeem` (16) an, und genau so ist es gemeint. Das Scannen
  // liegt seit hier im einen zentralen Scanner (QRCodeScreen), der den
  // Nachweis aus dem Bild mitschickt.
  //
  // Und jeder Ausgang trägt jetzt seinen Grund (**P14**): vorher wurde aus
  // „abgelaufen", „schon benutzt", „steht dir nicht offen" und „Server
  // unerreichbar" derselbe eine Satz.
  const redeemAndProcess = async (code: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await redeemShortCode(code);
      if (!res.ok) {
        setError(t(
          res.reason === 'offline' ? 'addContact.connectionError'
          : res.reason === 'retry-later' ? 'addContact.serverRetryLater'
          : res.reason === 'in-person-only' ? 'addContact.qrOnlyHint'
          : res.reason === 'blocked' ? 'verifyWall.socialBlocked'
          : 'addContact.codeNotFound',
        ));
        return;
      }
      await processPayload(res.payload);
    } catch {
      setError(t('addContact.connectionError'));
    } finally {
      setLoading(false);
    }
  };

  const handleShortCode = async () => {
    // 441k: Kurzcode-Einlösen (getippt) ist für FSK 6/12 gesperrt (nur QR in Person).
    // Verteidigung: der Kurzcode-Weg wird unter FSK 16 gar nicht erst gerendert,
    // dieser Zweig ist also normalerweise unerreichbar. Die Meldung nennt darum
    // ebenfalls nur den vorhandenen Weg (Regel 1), nicht den fehlenden.
    if (inPersonOnly) { setError(t('addContact.qrOnlyHint')); return; }
    if (shortCodeInput.replace(/\s/g, '').length < 6) return;
    await redeemAndProcess(shortCodeInput);
  };

  if (success) {
    return (
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="flex flex-col items-center text-center py-6 space-y-4"
      >
        <div className="bg-accent-soft p-5 rounded-full">
          <CheckCircle2 size={48} className="text-accent" />
        </div>
        <div>
          <h3 className="text-xl font-bold text-fg">{resolveContactRequestName({ deviceId: success.deviceId, displayName: success.displayName, alId: success.alId })}</h3>
          {/* Aufgabe 439: nur die öffentliche AL-ID zeigen, nie die interne
              Geräte-ID. Fehlt die AL-ID, Platzhalter statt Geräte-ID.
              1100e: `break-all` — eine AL-ID darf 32 Zeichen lang sein und hat
              keine Stelle, an der sie von selbst umbräche. */}
          {/* 0.1.60: „Wird geladen …" wäre bei einem Fremden unwahr — es lädt
              nichts nach (P16). `font-mono` gehört dem Bezeichner, nicht dem Platz. */}
          {!(success.alId && success.alId === resolveContactRequestName({ deviceId: success.deviceId, displayName: success.displayName, alId: success.alId })) && <p className={`text-sm text-fg-muted mt-1 break-all ${success.alId ? 'font-mono' : ''}`}>{success.alId ?? t('profile.alIdUnknown')}</p>}
          {/* 2943 (H4): the AL-ID came with the code/link itself, nothing binds
              it to the key — same hint as on the scan screen (QRCodeScreen). */}
          {success.alId && <div className="text-xs text-fg-muted">{t('qrScreen.alIdClaimed')}</div>}
        </div>
        <p className="text-sm text-fg-muted">{t('addContact.contactAdded')}</p>
        <p className="text-sm text-fg-muted leading-relaxed">{t('addContact.connectedOnceMutual')}</p>
        {/* Ansage-Bereich steht vorher schon da (0.1.64): die Warnung kommt erst nach
            dem Handshake — sonst bliebe sie stumm. */}
        <LiveRegion tone="polite">
          {pairingWarning && (
            <div className="flex items-start gap-2 bg-warning-soft border border-warning/30 rounded-xl px-4 py-3 text-start">
              <AlertCircle size={16} className="text-warning mt-0.5 shrink-0" aria-hidden="true" />
              <span className="text-xs text-warning">{pairingWarning}</span>
            </div>
          )}
        </LiveRegion>
      </motion.div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 441k: Bei FSK 6/12 nur QR-in-Person — kein Kurzcode-Tab. Ab FSK 16 beide
          Wege per Tabs.

          1057d: Der Hinweis sagt jetzt nur noch, WAS geht („scanne den QR-Code"),
          und kein Wort mehr darüber, was fehlt. Vorher stand hier „Einen Kurzcode
          eintippen oder suchen geht für dich noch nicht" — das nennt die
          verborgene Funktion beim Namen und stellt sie für später in Aussicht.
          Genau das schließt Katalog-Regel 1 aus: wer die Stufe nicht hat, sieht
          die Funktion gar nicht, auch nicht als Ankündigung. Die Anleitung zum
          vorhandenen Weg bleibt — sie beschreibt, was da IST. */}
      {inPersonOnly ? (
        <div className="flex items-start gap-2 bg-accent-soft border border-accent/30 rounded-xl p-3">
          <ShieldCheck size={15} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs text-accent leading-relaxed">{t('addContact.qrOnlyHint')}</p>
        </div>
      ) : (
        <Tabs<AddTab>
          value={tab}
          onChange={(v) => { setTab(v); setError(''); }}
          ariaLabel={t('addContact.title')}
          options={[
            { value: 'shortcode', label: t('addContact.shortCode'), icon: Hash },
            { value: 'qr', label: t('common.qrCode'), icon: QrCode },
          ]}
        />
      )}

      <AnimatePresence mode="wait">
        {!inPersonOnly && tab === 'shortcode' && (
          <motion.div
            key="shortcode"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            className="space-y-4"
          >
            {/* Code-Form des Eingabefelds (0.1.37): Kästen, Fokus-Sprung,
                Rücktaste über die Kastengrenze und Einfügen aus der
                Zwischenablage gehören dem Baustein. Die Erklärzeile ist der
                `hint` und hängt damit über `aria-describedby` am Feld, der
                Fehler ist der `error` (mit `aria-invalid`) — beides stand
                vorher als eigener Absatz bzw. eigene Box lose daneben. */}
            <TextField
              form="code"
              length={SHORT_CODE_LENGTH}
              charset={SHORT_CODE_CHARSET}
              value={shortCodeInput}
              onChange={setShortCodeInput}
              label={t('addContact.shortCode')}
              hint={t('addContact.enterShortCode')}
              error={error || undefined}
              disabled={loading}
            />
            <Button
              onClick={handleShortCode}
              disabled={loading || shortCodeInput.replace(/\s/g, '').length < 6}
              block
              className="py-3.5"
            >
              {loading ? <Loader2 size={18} className="animate-spin" /> : <UserPlus size={18} />}
              {loading ? t('addContact.checking') : t('addContact.addContact')}
            </Button>
          </motion.div>
        )}

        {tab === 'qr' && (
          <motion.div
            key="qr"
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            className="space-y-3"
          >
            {/* In the QR-only state the hint above already says what to do;
                the generic line would add the Kurzcode that is not offered. */}
            {!inPersonOnly && (
              <p className="text-sm text-fg-muted text-center">
                {t('addContact.scanQRHint')}
              </p>
            )}

            {/* 599d: Kein eigener Scanner mehr — der EINE universelle Scanner sitzt
                unter „Mein Konto → QR-Code". Dieser Knopf führt dorthin (Scan-Modus),
                kein zweiter Mechanismus. */}
            <Button
              onClick={() => onScanQRCode?.()}
              block
              className="flex-col gap-3 py-10 rounded-2xl"
            >
              <div className="w-16 h-16 rounded-full bg-fg/10 flex items-center justify-center">
                <Camera size={28} className="text-fg" aria-hidden="true" />
              </div>
              <span className="text-sm font-medium">{t('addContact.scanQrButton')}</span>
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Eigener Code ─────────────────────────────────────────────────────────────
// 5181: Die Karte „QR-Code zum Scannen" — DIESELBE wie auf der QR-Code-Seite
// (OwnQrCodeCard, 2.2.1–2.2.4). Eigene Komponente, damit der Kurzcode erst
// registriert wird, wenn die Karte wirklich dasteht (nicht bei geschlossener
// Seite und nie unter der Altersstufe).
function OwnCodeSection({ isOpen, onToggle, onOpenProfile }: { isOpen: boolean; onToggle: () => void; onOpenProfile: () => void }) {
  const code = useOwnContactCode(true);
  return <OwnQrCodeCard code={code} isOpen={isOpen} onToggle={onToggle} onOpenProfile={onOpenProfile} />;
}

// ── Haupt-Screen ─────────────────────────────────────────────────────────────
// 358c: Der Plus-Knopf öffnet keine Dropdown-Liste und kein Bottom-Sheet mehr,
// sondern diese ganz normale Seite mit AppHeader und aufklappbaren Karten (wie die
// Einstellungen): „+ Kontakt". Die Karte „Öffentliche Kontakte" (Verzeichnis-Suche)
// ist mit dem öffentlichen Verzeichnis entfallen. 599d: „Mein Code" war nach „Mein Konto →
// QR-Code" gewandert. 5181 (Aras, 5117j): Er steht wieder ganz oben — wer jemanden
// hinzufügt, braucht oft zuerst den EIGENEN Code für das Gegenüber. Dieselbe Karte
// wie dort (OwnQrCodeCard), keine Kopie. Immer nur eine Karte offen.

export function AddContactScreen({
  open, onClose, identity, onContactAdded, initialView,
  onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onScanQRCode,
}: AddContactScreenProps) {
  const { t } = useTranslation();
  // 5181: Wer den eigenen Code nicht zeigen darf (`contact:qr-show`, wie
  // `myCodeBlocked` auf der QR-Code-Seite), hat die Karte nicht — dann öffnet
  // „+ Kontakt" wie bisher (Katalog-Regel 1: ausgeblendet, nicht gesperrt).
  const showOwnCode = hasFskFor('contact:qr-show');
  const startSection: MainTab = initialView ?? (showOwnCode ? 'code' : 'add');
  const [openSection, setOpenSection] = useState<MainTab | null>(startSection);
  const childLocked = isChildLocked();
  // Beim Öffnen die gewünschte Sektion aufklappen.
  useEffect(() => {
    if (open) setOpenSection(startSection);
  }, [open, startSection]);

  if (!open) return null;

  // Immer nur eine Karte offen: das Öffnen der einen klappt die andere zu.
  const toggle = (section: MainTab) =>
    setOpenSection((cur) => (cur === section ? null : section));

  // 1043a: `inset-visible` statt `fixed inset-0` — hier wird ein Arego-Code
  // eingetippt. Die Fläche liegt AUSSERHALB der App-Schale und bezieht sich
  // darum auf die Layout-Fläche, die eine Bildschirm-Tastatur nicht
  // verkleinert; ohne die Klasse säße das Feld hinter der Tastatur.
  return (
    <div className="inset-visible z-40 flex flex-col bg-background text-fg font-sans safe-edges">
      <AppHeader
        title={t('addContact.title')}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        {/* 1349e: Fuer ein Kind unter 12 stand hier eine Sackgasse — eine Karte
            „nur dein Verwalter kann das" und sonst NICHTS. Der Bildschirm heisst
            „Kontakt hinzufuegen" und bot dabei keinen einzigen Weg, das zu tun,
            auch nicht den, der dem Kind zusteht: den Code des anderen vor Ort
            scannen. Die Karte bleibt — sie sagt wahr, wer am Ende entscheidet —,
            aber der Weg steht jetzt darunter. Gescannt wird im einen zentralen
            Scanner, und dort wird daraus eine Bitte an den Verwalter. */}
        {childLocked && (
          <div className="max-w-lg mx-auto mt-2 mb-3 bg-icon-pink-soft border border-icon-pink/30 rounded-2xl p-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-full bg-icon-pink-soft flex items-center justify-center mx-auto">
              <ShieldCheck size={28} className="text-icon-pink" aria-hidden="true" />
            </div>
            <h3 className="text-base font-bold text-icon-pink">{t('childLock.addContactTitle')}</h3>
            <p className="text-sm text-icon-pink leading-relaxed">{t('childLock.addContactBlocked')}</p>
          </div>
        )}
        {/* Standard-Spalte (0.1.50) — vorher `max-w-xl`, das war 64 px breiter
            als jede Nachbarseite bei gleichem Rand. */}
        <div className="max-w-lg mx-auto space-y-3">
            {/* 1056n: Steht das Konto auf FSK 0, sind die drei Karten darunter
                wirkungslos — der Hinweis sagt in einem Satz, was fehlt, und nennt
                die Kennung. Er rendert sich selbst weg, sobald eine Stufe da ist. */}
            <VerifyWallNotice />

            {/* 5181: eigener Code zuerst — das Gegenüber scannt ihn. */}
            {showOwnCode && (
              <OwnCodeSection
                isOpen={openSection === 'code'}
                onToggle={() => toggle('code')}
                onOpenProfile={onOpenProfile}
              />
            )}

            {/* + Kontakt — Code/QR von jemandem einlesen */}
            <CollapsibleSection
              variant="card"
              title={t('addContact.addMenu.addContact')}
              leading={<SectionTile icon={UserPlus} tone="pink" />}
              isOpen={openSection === 'add'}
              onToggle={() => toggle('add')}
            >
              <div className="p-4">
                <AddView identity={identity} onContactAdded={onContactAdded} onScanQRCode={onScanQRCode} />
              </div>
            </CollapsibleSection>

        </div>
      </div>
    </div>
  );
}
