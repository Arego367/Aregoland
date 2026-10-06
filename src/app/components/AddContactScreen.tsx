import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from "@/i18n/react";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import {
  QrCode, Hash, RefreshCw, Check, UserPlus,
  ShieldCheck, AlertCircle, Loader2, CheckCircle2, Camera,
  Search, ArrowDownAZ, ArrowDownZA,
} from 'lucide-react';
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import CollapsibleSection from './CollapsibleSection';
import SectionTile from './SectionTile';
import VerifyWallNotice from './VerifyWallNotice';
import LiveRegion from './LiveRegion';
import { UserIdentity, buildDirectorySearchUrl } from '@/app/auth/identity';
import { StoredContact, saveContact, isNonceUsed, markNonceUsed, loadContacts, isBlocked } from '@/app/auth/contacts';
import { ensureContactChat } from '@/app/lib/contact-link';
import { isChildLocked, isAccountUnverified, isInPersonContactOnly } from '@/app/lib/child-lock';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';
import { provenAccountAnchor } from '@/app/lib/account-key-cert';
import { sendSymPairing, sendContactRequest, learnPairedSignalBundle } from '@/app/lib/contact-pairing';
import Button from './Button';
import TextField from './TextField';
import Tabs from './Tabs';
import { setContactStatus } from '@/app/lib/chats';
import { redeemShortCode, ContactSharePayload } from '@/app/auth/share';
import { resolveContactRequestName } from "@/app/lib/app-helpers";

interface AddContactScreenProps {
  open: boolean;
  onClose: () => void;
  identity: UserIdentity | null;
  onContactAdded: (contact: StoredContact) => void;
  /** 358c: Sektion, die beim Öffnen aufgeklappt ist — 'add' (+ Kontakt), 'search' (Suchen). Default 'add'. */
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

type MainTab = 'add' | 'search';
type AddTab = 'shortcode' | 'qr';

/** Treffer aus der öffentlichen Verzeichnis-Suche (`GET /directory`). */
interface DirectoryProfile {
  deviceId: string;
  displayName: string;
  firstName: string;
  lastName: string;
  nickname: string;
  /** Aufgabe 359: öffentliche AL-ID des Treffers (vom Server, kann null sein). */
  al_id?: string | null;
}

/** Zustand des „Anfragen"-Knopfes pro Such-Treffer. */
type RequestState = 'idle' | 'sending' | 'sent' | 'failed';

/** Sortierung der öffentlichen Kontakt-Liste (lokal, ohne erneutes Signieren). */
type DirectorySort = 'az' | 'za';

/**
 * 358e: Zustand der „Öffentliche Kontakte"-Liste. Wird im Haupt-Screen gehalten
 * (nicht in `SearchView`), damit der EINMALIGE signierte Verzeichnis-Abruf das
 * Auf-/Zuklappen der Karte überlebt — sonst löste jedes Öffnen einen neuen
 * Hardware-/WebAuthn-Touch aus.
 */
interface DirectoryState {
  loaded: boolean;
  loading: boolean;
  error: string;
  profiles: DirectoryProfile[];
}

const EMPTY_DIRECTORY: DirectoryState = { loaded: false, loading: false, error: '', profiles: [] };

// ── Hilfsfunktionen ──────────────────────────────────────────────────────────

/**
 * Der Kurzcode beim Kontakt-Hinzufügen: 6 Zeichen, Buchstaben und die Ziffern
 * 2–9 (0 und 1 fehlen bewusst — sie sehen wie O und I aus, und der Code wird
 * von einem Bildschirm abgetippt). Getippte Kleinbuchstaben nimmt die Code-Form
 * des Eingabefelds (0.1.37) selbst in Großschreibung an.
 */
const SHORT_CODE_LENGTH = 6;
const SHORT_CODE_CHARSET = /[A-Z2-9]/;

// ── Suchen Tab (öffentliche Verzeichnis-Suche) ───────────────────────────────

// Aufgabe 439: Anzeigename eines Verzeichnis-Treffers — nie die interne
// Geräte-ID. Der Treffer bringt seinen eigenen Namen mit wie eine Anfrage; die
// Kaskade entscheidet (0.1.60), keine eigene Kette: kenne ich den Menschen, gilt
// mein Spitzname, sonst sein Name, sonst was ich über ihn weiß, sonst
// „Unbekannt" — seine AL-ID steht darunter.
//
// 2941d: Der Treffer trägt nur noch die Namen, die er freigegeben hat — wer Vor-
// und Nachname abschaltet, kommt mit leerem `displayName`. Dann ist sein
// freigegebener Spitzname sein Name in der Suche, nicht „Unbekannt".
function profileName(p: DirectoryProfile): string {
  return resolveContactRequestName({ deviceId: p.deviceId, displayName: p.displayName || p.nickname });
}

/**
 * Öffentliche Kontakte: listet alle Menschen, die sich in den Datenschutz-
 * Einstellungen „öffentlich auffindbar" gemacht haben (Eintrag in `user_directory`).
 * Der Abruf ist nicht anonym — `buildDirectorySearchUrl` signiert die Anfrage mit
 * der eigenen Identität (344d), der Server trennt zudem nach FSK-Band. Weil das
 * Signieren je nach Schlüssel-Art einen Hardware-/WebAuthn-Touch auslöst, wird
 * EINMAL beim Öffnen der Karte geladen (Browse-Modus, leere Query) — danach
 * filtert und sortiert der Nutzer die schon geladene Liste rein lokal, OHNE neu zu
 * signieren (358e). „Neu laden" löst einen frischen signierten Abruf aus. Ein
 * Treffer liefert keinen Public-Key — Verbindung entsteht über eine Kontakt-
 * Anfrage (4.28), die der Gegenüber annehmen muss.
 */
function SearchView({
  identity, dir, onReload,
}: { identity: UserIdentity | null; dir: DirectoryState; onReload: () => void }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<DirectorySort>('az');
  const [reqState, setReqState] = useState<Record<string, RequestState>>({});

  const sendRequest = async (p: DirectoryProfile) => {
    if (!identity) return;
    setReqState((s) => ({ ...s, [p.deviceId]: 'sending' }));
    const r = await sendContactRequest(identity, p.deviceId);
    // 454cz: requests_disabled (Gegenseite nimmt keine Anfragen) sieht aus wie ein
    // normaler Versand — kein „nimmt keine Anfragen"-Status mehr (Stealth 454az/454bd).
    // Nur ein echter eigener Sende-Fehler bleibt als „Nochmal" sichtbar.
    setReqState((s) => ({
      ...s,
      [p.deviceId]: r.ok || r.reason === 'requests_disabled' ? 'sent' : 'failed',
    }));
  };

  if (!identity) {
    return <p className="text-center text-fg-muted py-8">{t('addContact.registerFirst')}</p>;
  }

  // Lokale Filterung nach Name/Spitzname/ID + Sortierung — kein Server-Roundtrip,
  // kein erneutes Signieren.
  const needle = filter.trim().toLowerCase();
  const visible = dir.profiles
    .filter((p) => {
      if (!needle) return true;
      return (
        profileName(p).toLowerCase().includes(needle) ||
        p.nickname.toLowerCase().includes(needle) ||
        p.deviceId.toLowerCase().includes(needle)
      );
    })
    .sort((a, b) => {
      const cmp = profileName(a).localeCompare(profileName(b), 'de', { sensitivity: 'base' });
      return sort === 'az' ? cmp : -cmp;
    });

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted text-center">{t('addContact.browseHint')}</p>

      {/* Filter (lokal) + Neu-Laden */}
      <div className="flex gap-2">
        {/* Such-Form des Eingabefelds (0.1.37): Lupe und Leeren-Kreuz gehören
            zum Baustein — kein eigener Nachbau. */}
        <TextField
          form="search"
          value={filter}
          onChange={setFilter}
          placeholder={t('addContact.filterPlaceholder')}
          ariaLabel={t('addContact.filterPlaceholder')}
          className="flex-1"
        />
        <Button
          variant="ghost"
          size="icon"
          onClick={onReload}
          disabled={dir.loading}
          className="text-fg-muted hover:bg-surface"
          aria-label={t('addContact.reload')}
        >
          <RefreshCw size={18} className={dir.loading ? 'animate-spin' : ''} aria-hidden="true" />
        </Button>
      </div>

      {/* Sortierung — lokal, A–Z / Z–A nach Name */}
      <Tabs<DirectorySort>
        value={sort}
        onChange={setSort}
        ariaLabel={t('addContact.sortLabel')}
        options={[
          { value: 'az', label: t('addContact.sortAz'), icon: ArrowDownAZ },
          { value: 'za', label: t('addContact.sortZa'), icon: ArrowDownZA },
        ]}
      />

      {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem
          Abruf — sonst bliebe er beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {dir.error && (
          <div className="flex items-center gap-2 bg-danger-soft border border-danger/30 rounded-xl px-3 py-2">
            <AlertCircle size={14} className="text-danger shrink-0" aria-hidden="true" />
            <p className="text-xs text-danger">{dir.error}</p>
          </div>
        )}
      </LiveRegion>

      {/* Lade-Spinner beim Erst-Abruf */}
      {dir.loading && !dir.loaded && (
        <div className="flex justify-center py-6">
          <Loader2 size={24} className="text-accent animate-spin" aria-hidden="true" />
        </div>
      )}

      {/* Treffer-Zähler. Ansage-Bereich steht vorher schon da (0.1.64): die Zahl
          kommt nach dem Abruf — sonst bliebe sie beim ersten Erscheinen stumm. */}
      <LiveRegion tone="polite">
        {dir.loaded && !dir.error && dir.profiles.length > 0 && (
          <p className="text-xs text-fg-muted text-center">
            {t('addContact.browseCount', { count: visible.length })}
          </p>
        )}
      </LiveRegion>

      {/* Niemand öffentlich auffindbar */}
      {dir.loaded && !dir.error && dir.profiles.length === 0 && (
        <p className="text-xs text-fg-muted text-center py-4">{t('addContact.noProfilesFound')}</p>
      )}

      {/* Filter ohne Treffer */}
      {dir.loaded && !dir.error && dir.profiles.length > 0 && visible.length === 0 && (
        <p className="text-xs text-fg-muted text-center py-4">{t('addContact.noMatch')}</p>
      )}

      {/* Treffer-Liste */}
      {visible.length > 0 && (
        <div className="space-y-2" role="list">
          {visible.map((p) => {
            const state = reqState[p.deviceId] ?? 'idle';
            return (
              <div
                key={p.deviceId}
                role="listitem"
                className="flex items-center justify-between gap-3 p-3 bg-surface rounded-xl border border-line"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-sm font-bold shrink-0" aria-hidden="true">
                    {(profileName(p)[0] ?? '?').toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-fg truncate">{profileName(p)}</div>
                    {p.nickname && <div className="text-[11px] text-fg-muted truncate">@{p.nickname}</div>}
                    {/* 367e: Nur die kurze AL-ID zeigen, wenn freigegeben. Ist sie
                        ausgeblendet (al_id null), keine ID anzeigen — die lange
                        deviceId bleibt im Hintergrund für „Anfrage", wird aber
                        nie sichtbar geleakt. */}
                    {p.al_id && <div className="text-[11px] text-fg-muted font-mono truncate">{p.al_id}</div>}
                  </div>
                </div>

                {state === 'sent' ? (
                  <span className="flex items-center gap-1.5 text-xs font-medium text-accent shrink-0 px-2">
                    <Check size={15} aria-hidden="true" />
                    {t('addContact.requestSent')}
                  </span>
                ) : (
                  <Button
                    onClick={() => sendRequest(p)}
                    disabled={state === 'sending'}
                    size="sm"
                    variant={state === 'failed' ? 'secondary' : 'primary'}
                    className="shrink-0 min-h-[44px]"
                    aria-label={t('addContact.requestFrom', { name: profileName(p) })}
                  >
                    {state === 'sending'
                      ? <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                      : <UserPlus size={15} aria-hidden="true" />}
                    {state === 'failed' ? t('addContact.requestRetry') : t('addContact.request')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Datenschutz-Hinweis */}
      <div className="flex items-start gap-2 bg-accent-soft border border-accent/30 rounded-xl p-3">
        <ShieldCheck size={15} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-accent leading-relaxed">{t('addContact.searchPrivacy')}</p>
      </div>
    </div>
  );
}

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

  /**
   * Sym-Pairing-Handshake: A schickt nach erfolgreichem QR/Kurzcode-Einlesen
   * die eigene Identität an den Inbox-Raum von B. B speichert A direkt als
   * mutual-Kontakt — keine Bestätigung nötig, weil der eingelesene Code von B
   * die wechselseitige Einwilligung beweist. Transport in `contact-pairing.ts`
   * (geteilt mit dem Annehmen einer Kontakt-Anfrage, 343a).
   */
  const sendSymPairingHandshake = (
    targetDeviceId: string,
    recipientPublicKeyJwk?: JsonWebKey | null,
  ): Promise<boolean> =>
    sendSymPairing(identity, targetDeviceId, recipientPublicKeyJwk);

  const processPayload = async (payload: ContactSharePayload) => {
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
    markNonceUsed(payload.n);
    // Schlüsseltausch (Aras-Entscheidung 554): Der Pubkey kam im Klartext über den
    // Code (er ist nicht geheim) und wird beim Verbinden über den P2P-Handshake
    // bestätigt (4.18). Kein MITM-Anker bewusst — bei der WebView-Architektur kommt
    // der Client-Code ohnehin vom Server; ein Anker brächte keinen realen
    // Zusatznutzen. Die self-zertifizierende Arego-ID (454r, oben) bleibt als
    // Grund-Invariante (ID = Fingerabdruck des Schlüssels), das ist kein Zusatz-Anker.
    const contact: StoredContact = {
      deviceId: payload.deviceId,
      displayName: payload.displayName,
      publicKeyJwk: payload.publicKeyJwk,
      addedAt: new Date().toISOString(),
      ...(payload.al_id ? { alId: payload.al_id } : {}),
      // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
      // 1559: nur den BEWIESENEN — der Konto-Schlüssel im Payload ist ein Feld,
      // das die Gegenseite frei setzt, und daran hängt der Personen-Hebel 693.
      ...(await provenAccountAnchor(payload)),
    };
    saveContact(contact);
    setContactStatus(payload.deviceId, "mutual");
    // Chat + Pair-Room anlegen — sonst ist der EINLÖSER unerreichbar: die Start-
    // Verbindungen speisen sich nur aus der Chat-Liste, nie aus den Kontakten. Ohne
    // Chat betritt er den Room nie, und alles, was die Gegenseite ihm schickt
    // (Gruppen-Einladung, Momente …), verpufft in einem leeren Room. Die Gegenseite
    // macht das längst (use-inbox-listener) — das ist die fehlende Hälfte.
    if (identity) ensureContactChat(identity.deviceId, contact);
    // 454k: die geprüfte Signal-Linie sofort aus dem gescannten/eingelösten Code
    // lernen (Bundle gegen die Arego-ID geprüft) — der erste Chat/Anruf läuft dann
    // über Signal, nie über den schwachen ECDH-Pfad. Rein lokal; Fehler/Abwesenheit
    // des Bundles ist die sichtbare 454g-Ausnahme, kein stiller Rückfall.
    void learnPairedSignalBundle(payload);
    setPairingWarning('');
    // Lokaler Kontakt ist schon gespeichert — der Handshake darf parallel
    // laufen. Schlägt er endgültig fehl, sehen wir das in der Success-View.
    // 366x: Der gescannte/eingelöste Code trägt den Pubkey der Gegenseite — damit
    // sealt der Handshake unseren eigenen Namen für sie (Server nur Ciphertext).
    sendSymPairingHandshake(payload.deviceId, payload.publicKeyJwk).then((ok) => {
      if (!ok) setPairingWarning(t('addContact.pairingDeliveryFailed'));
    });
    setSuccess(contact);
    onContactAdded(contact);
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
          <h3 className="text-xl font-bold text-fg">{resolveContactRequestName({ deviceId: success.deviceId, displayName: success.displayName })}</h3>
          {/* Aufgabe 439: nur die öffentliche AL-ID zeigen, nie die interne
              Geräte-ID. Fehlt die AL-ID, Platzhalter statt Geräte-ID.
              1100e: `break-all` — eine AL-ID darf 32 Zeichen lang sein und hat
              keine Stelle, an der sie von selbst umbräche. */}
          {/* 0.1.60: „Wird geladen …" wäre bei einem Fremden unwahr — es lädt
              nichts nach (P16). `font-mono` gehört dem Bezeichner, nicht dem Platz. */}
          <p className={`text-sm text-fg-muted mt-1 break-all ${success.alId ? 'font-mono' : ''}`}>{success.alId ?? t('profile.alIdUnknown')}</p>
        </div>
        <p className="text-sm text-fg-muted">{t('addContact.contactAdded')}</p>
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
            { value: 'qr', label: 'QR-Code', icon: QrCode },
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

// ── Sektions-Kachel ──────────────────────────────────────────────────────────
// ── Haupt-Screen ─────────────────────────────────────────────────────────────
// 358c: Der Plus-Knopf öffnet keine Dropdown-Liste und kein Bottom-Sheet mehr,
// sondern diese ganz normale Seite mit AppHeader und aufklappbaren Karten (wie die
// Einstellungen): „+ Kontakt", „Suchen". 599d: „Mein Code" ist nach „Mein Konto →
// QR-Code" gewandert (der eine zentrale QR-Platz), darum hier raus.

export function AddContactScreen({
  open, onClose, identity, onContactAdded, initialView = 'add',
  onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onScanQRCode,
}: AddContactScreenProps) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<MainTab | null>(initialView);
  const childLocked = isChildLocked();
  // 441k: FSK 6/12 → keine Verzeichnis-Suche (nur QR in Person). Ab FSK 16 frei.
  const inPersonOnly = isInPersonContactOnly();

  // 358e: Öffentliche-Kontakte-Liste wird hier gehalten (nicht in SearchView),
  // damit der einmalige signierte Verzeichnis-Abruf das Auf-/Zuklappen der Karte
  // überlebt — sonst löste jedes Öffnen einen neuen WebAuthn-/Hardware-Touch aus.
  const [dir, setDir] = useState<DirectoryState>(EMPTY_DIRECTORY);

  const loadDirectory = useCallback(async () => {
    if (!identity || isChildLocked() || isAccountUnverified() || isInPersonContactOnly()) return;
    setDir((d) => ({ ...d, loading: true, error: '' }));
    try {
      // Leere Query = Browse-Modus: Server listet alle öffentlich auffindbaren
      // Profile des eigenen FSK-Bands (signiert, 358e-Server-Zweig).
      const url = await buildDirectorySearchUrl(identity, '');
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const myId = identity.deviceId;
        const contactIds = new Set(loadContacts().map((c) => c.deviceId));
        const profiles: DirectoryProfile[] = (data.profiles ?? []).filter(
          (p: DirectoryProfile) => p.deviceId !== myId && !contactIds.has(p.deviceId) && !isBlocked(p.deviceId),
        );
        setDir({ loaded: true, loading: false, error: '', profiles });
      } else {
        setDir({ loaded: true, loading: false, error: t('addContact.searchError'), profiles: [] });
      }
    } catch {
      setDir({ loaded: true, loading: false, error: t('addContact.connectionError'), profiles: [] });
    }
  }, [identity, t]);

  // Beim Öffnen die gewünschte Sektion aufklappen.
  useEffect(() => {
    if (open) setOpenSection(initialView);
  }, [open, initialView]);

  // Erst-Abruf, sobald die „Öffentliche Kontakte"-Karte zum ersten Mal offen ist.
  useEffect(() => {
    if (open && openSection === 'search' && !dir.loaded && !dir.loading) loadDirectory();
  }, [open, openSection, dir.loaded, dir.loading, loadDirectory]);

  if (!open) return null;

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

            {/* Suchen — öffentliche Verzeichnis-Suche */}
            <CollapsibleSection
              variant="card"
              title={t('addContact.searchTab')}
              leading={<SectionTile icon={Search} tone="indigo" />}
              isOpen={openSection === 'search'}
              onToggle={() => toggle('search')}
            >
              <div className="p-4">
                {inPersonOnly ? (
                  <div className="flex items-start gap-2 bg-accent-soft border border-accent/30 rounded-xl p-3">
                    <ShieldCheck size={15} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="text-xs text-accent leading-relaxed">{t('addContact.searchInPersonOnly')}</p>
                  </div>
                ) : (
                  <SearchView identity={identity} dir={dir} onReload={loadDirectory} />
                )}
              </div>
            </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}
