import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'motion/react';
import {
  X, QrCode, Hash, RefreshCw, Copy, Check, UserPlus,
  ShieldCheck, AlertCircle, Loader2, Clock, CheckCircle2, Camera,
  Search, ArrowDownAZ, ArrowDownZA,
} from 'lucide-react';
import QrCodeTile from './QrCodeTile';
import { stampAregoCode, parseAregoCode } from '@/app/lib/arego-code';
import AppHeader from './AppHeader';
import CollapsibleSection from './CollapsibleSection';
import { Html5Qrcode } from 'html5-qrcode';
import { UserIdentity, buildDirectorySearchUrl } from '@/app/auth/identity';
import { StoredContact, saveContact, isNonceUsed, markNonceUsed, loadContacts, isBlocked } from '@/app/auth/contacts';
import { isChildLocked, isAccountUnverified, isInPersonContactOnly } from '@/app/lib/child-lock';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';
import { loadFsk } from '@/app/auth/fsk';
import { sendSymPairing, sendContactRequest, learnPairedSignalBundle } from '@/app/lib/contact-pairing';
import Button from './Button';
import Tabs from './Tabs';
import SettingsCard from './SettingsCard';
import { setContactStatus } from '@/app/lib/chats';
import {
  createSharePayload, decodePayload, isShortCode,
  registerShortCode, redeemShortCode, ContactSharePayload,
} from '@/app/auth/share';

interface AddContactScreenProps {
  open: boolean;
  onClose: () => void;
  identity: UserIdentity | null;
  onContactAdded: (contact: StoredContact) => void;
  /** 358c: Sektion, die beim Öffnen aufgeklappt ist — 'add' (+ Kontakt), 'mycode' (Mein Code), 'search' (Suchen). Default 'add'. */
  initialView?: MainTab;
  // Account-Menü im AppHeader (durchgereicht von MenschenScreen).
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

type MainTab = 'add' | 'mycode' | 'search';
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

function formatCountdown(ms: number, expiredLabel: string = 'Abgelaufen'): string {
  if (ms <= 0) return expiredLabel;
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

// 6-Zeichen OTP-Input
function ShortCodeInput({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const CHARSET = /^[A-Za-z2-9]$/;
  // Einzelner Ref-Array — useRef darf nicht in Schleifen/Callbacks aufgerufen werden
  const inputRefs = useRef<Array<HTMLInputElement | null>>(Array(6).fill(null));

  const handleKey = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = value.split('');
      if (next[i]) {
        next[i] = '';
        onChange(next.join(''));
      } else if (i > 0) {
        inputRefs.current[i - 1]?.focus();
        next[i - 1] = '';
        onChange(next.join(''));
      }
    }
  };

  const handleChange = (i: number, raw: string) => {
    const char = raw.slice(-1).toUpperCase();
    if (!CHARSET.test(char)) return;
    const next = value.split('').slice(0, 6);
    while (next.length < 6) next.push('');
    next[i] = char;
    onChange(next.join(''));
    if (i < 5) inputRefs.current[i + 1]?.focus();
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 6);
    if (text.length > 0) {
      const padded = text.padEnd(6, '');
      onChange(padded);
      inputRefs.current[Math.min(text.length, 5)]?.focus();
    }
  };

  return (
    <div className="flex gap-2 justify-center" onPaste={handlePaste}>
      {Array.from({ length: 6 }, (_, i) => (
        <input
          key={i}
          ref={(el) => { inputRefs.current[i] = el; }}
          aria-label={t('addContact.codeDigit', { n: i + 1 })}
          type="text"
          inputMode="text"
          maxLength={1}
          value={value[i] ?? ''}
          disabled={disabled}
          onChange={(e) => handleChange(i, e.target.value)}
          onKeyDown={(e) => handleKey(i, e)}
          onClick={() => inputRefs.current[i]?.select()}
          className={`w-11 h-14 text-center text-xl font-mono font-bold rounded-xl border-2 bg-gray-800 text-white outline-none transition-all
            ${value[i] ? 'border-blue-500 text-blue-300' : 'border-gray-700'}
            ${disabled ? 'opacity-50 cursor-not-allowed' : 'focus:border-blue-400'}
          `}
        />
      ))}
    </div>
  );
}

// ── Mein Code Tab ────────────────────────────────────────────────────────────

function MyCodeView({ identity, onContactAdded }: { identity: UserIdentity; onContactAdded: (c: StoredContact) => void }) {
  const { t } = useTranslation();
  // 554/554a: QR und getippter Kurzcode sind DERSELBE 6-Zeichen-Einmal-Code — der
  // QR ist nur die scannbare Darstellung (winzig → zuverlässig scannbar). Der Code
  // dient NUR dem Verbinden (registerShortCode); der Schlüsseltausch läuft beim
  // Verbinden über den P2P-Handshake (4.18), kein MITM-Anker (Aras-Entscheidung
  // 554). Ein gemeinsamer 5-Min-Timer.
  const [code, setCode] = useState('');
  const [codeMs, setCodeMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  // FSK-Gate (328c): Eigenen Code/QR erst ab FSK 12 anzeigen (level >= 12,
  // nicht isChildLocked — FSK-12-Kinder sind erlaubt). Verhindert auch das
  // Server-Registrieren des Kurzcodes (registerShortCode) für jüngere Stufen.
  const myCodeBlocked = (loadFsk()?.level ?? 0) < 12;
  // Hinweis: Gegenseitiger Kontakt-Austausch läuft automatisch über den
  // persistenten Inbox-Listener in App.tsx (inbox:<myDeviceId>).
  // Kein separater WebSocket nötig — funktioniert auch wenn dieses Modal geschlossen ist.

  const generate = useCallback(async () => {
    setLoading(true);
    setError('');
    setCode('');
    try {
      // Code-Gültigkeit 5 Min (Aras, 554). Payload-`exp` = Server-TTL (beide
      // 300_000 ms) — der Einlöser prüft `exp` in processPayload, der Server räumt
      // nach derselben Frist auf. EIN Code, der sowohl getippt als auch als QR
      // gezeigt wird.
      const payload = createSharePayload(identity, 5 * 60 * 1000); // 5 Min
      const c = await registerShortCode(payload);
      setCode(c);
      setCodeMs(5 * 60 * 1000); // 5 Min
    } catch {
      setError(t('addContact.serverUnreachable'));
    } finally {
      setLoading(false);
    }
  }, [identity]);

  useEffect(() => {
    if (!myCodeBlocked) generate();
  }, [generate, myCodeBlocked]);

  // Countdown (ein gemeinsamer Timer für QR + Kurzcode — beide tragen denselben Code)
  useEffect(() => {
    if (codeMs <= 0) return;
    const id = setInterval(() => setCodeMs((ms) => Math.max(0, ms - 1000)), 1000);
    return () => clearInterval(id);
  }, [codeMs > 0]);

  const codeExpired = codeMs <= 0 && code !== '';

  if (myCodeBlocked) {
    return (
      <div className="bg-pink-500/10 border border-pink-500/30 rounded-2xl p-6 text-center space-y-3">
        <div className="w-14 h-14 rounded-full bg-pink-500/20 flex items-center justify-center mx-auto">
          <ShieldCheck size={28} className="text-pink-400" aria-hidden="true" />
        </div>
        <h3 className="text-base font-bold text-pink-200">{t('qrScreen.myCodeFskTitle')}</h3>
        <p className="text-sm text-pink-200/80 leading-relaxed">{t('qrScreen.myCodeFskBlocked')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* QR-Code — trägt denselben 6-Zeichen-Kurzcode (554a): winzige Datenmenge,
          dadurch groß + zuverlässig scannbar. Der Code dient nur dem Verbinden. */}
      <div className="flex flex-col items-center">
        <div className="relative">
          {/* 582c: gemeinsamer Baustein; Wert trägt das Kontakt-Kennzeichen (der
              getippte 6-Zeichen-Kurzcode bleibt bar, nur seine QR-Darstellung wird
              gestempelt). */}
          {code ? (
            <QrCodeTile
              value={stampAregoCode('contact', code)}
              ariaLabel={t('addContact.myCodeQrAlt')}
              dimmed={codeExpired}
              maxWidthClass="max-w-[240px]"
            />
          ) : (
            <div className="bg-white p-6 rounded-3xl shadow-xl w-full max-w-[240px] aspect-square flex items-center justify-center">
              <Loader2 size={32} className="text-gray-400 animate-spin" />
            </div>
          )}
          {codeExpired && (
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <Button onClick={generate} size="sm" className="shadow-lg">
                <RefreshCw size={14} />
                {t('addContact.regenerate')}
              </Button>
            </div>
          )}
        </div>

        {/* Timer (gilt für QR + Kurzcode gemeinsam) */}
        <div className={`mt-2 flex items-center gap-1.5 text-xs font-medium ${
          codeMs < 60_000 ? 'text-red-400' : 'text-gray-400'
        }`}>
          <Clock size={12} />
          <span>{formatCountdown(codeMs, t('addContact.expired'))}</span>
        </div>
      </div>

      {/* Kurzcode */}
      <SettingsCard>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Hash size={16} className="text-blue-400" />
            <span className="text-sm font-semibold text-white">{t('addContact.shortCode')}</span>
            <span className="text-xs text-gray-500">— {t('addContact.shortCodeHint')}</span>
          </div>
          <div className={`text-xs font-medium flex items-center gap-1 ${
            codeMs < 120_000 ? 'text-orange-400' : 'text-gray-500'
          }`}>
            <Clock size={11} />
            {formatCountdown(codeMs, t('addContact.expired'))}
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-2">
            <Loader2 size={20} className="text-blue-400 animate-spin" />
          </div>
        ) : error ? (
          <p className="text-xs text-red-400 text-center">{error}</p>
        ) : code ? (
          <div className="flex items-center justify-between bg-gray-900/60 rounded-xl px-4 py-3">
            <span className="text-2xl font-mono font-bold tracking-[0.3em] text-blue-300">
              {code}
            </span>
            <Button
              variant="ghost"
              onClick={async () => {
                await navigator.clipboard.writeText(code);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="w-11 h-11 rounded-lg text-gray-500 hover:bg-gray-700 px-0"
              aria-label={t('common.copy')}
            >
              {copied ? <Check size={16} className="text-green-400" aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            </Button>
          </div>
        ) : null}

        <p className="text-xs text-gray-600 mt-2 text-center">
          {t('addContact.singleUse')}
        </p>
      </SettingsCard>

      {/* Info */}
      <div className="flex items-start gap-2 bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
        <ShieldCheck size={15} className="text-blue-400 shrink-0 mt-0.5" />
        <p className="text-xs text-blue-200/80 leading-relaxed">
          {t('addContact.privacyInfo')}
        </p>
      </div>

      {/* Hinweis: Gegenseitiger Kontakt-Austausch läuft automatisch im Hintergrund */}
      <div className="flex items-start gap-2 bg-gray-800/40 border border-gray-700/50 rounded-xl p-3">
        <ShieldCheck size={14} className="text-gray-500 shrink-0 mt-0.5" />
        <p className="text-xs text-gray-500 leading-relaxed">
          {t('addContact.autoExchange')}
        </p>
      </div>

      <Button
        variant="ghost"
        onClick={generate}
        disabled={loading}
        block
        className="text-gray-400 hover:bg-gray-800 rounded-xl font-normal"
      >
        <RefreshCw size={14} />
        {t('addContact.generateNewCodes')}
      </Button>
    </div>
  );
}

// ── Suchen Tab (öffentliche Verzeichnis-Suche) ───────────────────────────────

// Aufgabe 439: Anzeigename eines Verzeichnis-Treffers. Fehlt jeder Name, NICHT
// die interne Geräte-ID zeigen (das ist die Routing-ID, keine Nutzer-Kennung),
// sondern einen neutralen Platzhalter.
function profileName(p: DirectoryProfile, t: (k: string) => string): string {
  return [p.firstName, p.lastName].filter(Boolean).join(' ') || p.displayName || p.nickname || t('addContact.unnamed');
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
    return <p className="text-center text-gray-500 py-8">{t('addContact.registerFirst')}</p>;
  }

  // Lokale Filterung nach Name/Spitzname/ID + Sortierung — kein Server-Roundtrip,
  // kein erneutes Signieren.
  const needle = filter.trim().toLowerCase();
  const visible = dir.profiles
    .filter((p) => {
      if (!needle) return true;
      return (
        profileName(p, t).toLowerCase().includes(needle) ||
        p.nickname.toLowerCase().includes(needle) ||
        p.deviceId.toLowerCase().includes(needle)
      );
    })
    .sort((a, b) => {
      const cmp = profileName(a, t).localeCompare(profileName(b, t), 'de', { sensitivity: 'base' });
      return sort === 'az' ? cmp : -cmp;
    });

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-400 text-center">{t('addContact.browseHint')}</p>

      {/* Filter (lokal) + Neu-Laden */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('addContact.filterPlaceholder')}
            aria-label={t('addContact.filterPlaceholder')}
            className="w-full bg-gray-800/60 border border-gray-700 rounded-xl ps-10 pe-12 py-3 text-sm text-white placeholder-gray-600 outline-none transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:border-blue-500"
          />
          {filter && (
            <button
              onClick={() => setFilter('')}
              className="absolute end-1 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-lg text-gray-500 hover:text-white hover:bg-gray-700 focus-visible:ring-2 focus-visible:ring-blue-500 outline-none"
              aria-label={t('addContact.filterClear')}
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        <Button
          variant="ghost"
          onClick={onReload}
          disabled={dir.loading}
          className="w-12 px-0 shrink-0 text-gray-400 hover:bg-gray-800"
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

      {dir.error && (
        <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
          <AlertCircle size={14} className="text-red-400 shrink-0" aria-hidden="true" />
          <p className="text-xs text-red-300">{dir.error}</p>
        </div>
      )}

      {/* Lade-Spinner beim Erst-Abruf */}
      {dir.loading && !dir.loaded && (
        <div className="flex justify-center py-6">
          <Loader2 size={24} className="text-blue-400 animate-spin" aria-hidden="true" />
        </div>
      )}

      {/* Treffer-Zähler */}
      {dir.loaded && !dir.error && dir.profiles.length > 0 && (
        <p className="text-xs text-gray-500 text-center" aria-live="polite">
          {t('addContact.browseCount', { count: visible.length })}
        </p>
      )}

      {/* Niemand öffentlich auffindbar */}
      {dir.loaded && !dir.error && dir.profiles.length === 0 && (
        <p className="text-xs text-gray-500 text-center py-4">{t('addContact.noProfilesFound')}</p>
      )}

      {/* Filter ohne Treffer */}
      {dir.loaded && !dir.error && dir.profiles.length > 0 && visible.length === 0 && (
        <p className="text-xs text-gray-500 text-center py-4">{t('addContact.noMatch')}</p>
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
                className="flex items-center justify-between gap-3 p-3 bg-gray-800/50 rounded-xl border border-gray-700/50"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center text-sm font-bold text-white shrink-0" aria-hidden="true">
                    {(profileName(p, t)[0] ?? '?').toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white truncate">{profileName(p, t)}</div>
                    {p.nickname && <div className="text-[11px] text-gray-500 truncate">@{p.nickname}</div>}
                    {/* 367e: Nur die kurze AL-ID zeigen, wenn freigegeben. Ist sie
                        ausgeblendet (al_id null), keine ID anzeigen — die lange
                        deviceId bleibt im Hintergrund für „Anfrage", wird aber
                        nie sichtbar geleakt. */}
                    {p.al_id && <div className="text-[11px] text-gray-600 font-mono truncate">{p.al_id}</div>}
                  </div>
                </div>

                {state === 'sent' ? (
                  <span className="flex items-center gap-1.5 text-xs font-medium text-green-400 shrink-0 px-2">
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
                    aria-label={t('addContact.requestFrom', { name: profileName(p, t) })}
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
      <div className="flex items-start gap-2 bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
        <ShieldCheck size={15} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-xs text-blue-200/80 leading-relaxed">{t('addContact.searchPrivacy')}</p>
      </div>
    </div>
  );
}

// ── Hinzufügen Tab ───────────────────────────────────────────────────────────

function AddView({ identity, onContactAdded }: { identity: UserIdentity | null; onContactAdded: (c: StoredContact) => void }) {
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
  const [scanning, setScanning] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanRegionId = 'add-contact-qr-scan';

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
    };
    saveContact(contact);
    setContactStatus(payload.deviceId, "mutual");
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

  // 554: Kurzcode einlösen — geteilt vom getippten Code-Feld UND vom QR-Scanner
  // (der neue QR trägt nur den Kurzcode). Holt den server-hinterlegten Payload
  // (Pubkey, kein Name), processPayload prüft die Schlüssel↔ID-Bindung lokal.
  // OHNE den inPersonOnly-Block — der gilt nur fürs Tippen (handleShortCode),
  // nicht fürs QR-Scannen in Person (das ist für FSK 6/12 der erlaubte Weg).
  const redeemAndProcess = async (code: string) => {
    setLoading(true);
    setError('');
    try {
      const payload = await redeemShortCode(code);
      if (!payload) {
        setError(t('addContact.codeNotFound'));
        return;
      }
      await processPayload(payload);
    } catch {
      setError(t('addContact.connectionError'));
    } finally {
      setLoading(false);
    }
  };

  const handleShortCode = async () => {
    // 441k: Kurzcode-Einlösen (getippt) ist für FSK 6/12 gesperrt (nur QR in Person).
    if (inPersonOnly) { setError(t('addContact.inPersonOnlyHint')); return; }
    if (shortCodeInput.replace(/\s/g, '').length < 6) return;
    await redeemAndProcess(shortCodeInput);
  };

  const stopScanner = useCallback(async () => {
    if (scannerRef.current) {
      try { await scannerRef.current.stop(); } catch { /* ignore */ }
      try { scannerRef.current.clear(); } catch { /* ignore */ }
      scannerRef.current = null;
    }
    setScanning(false);
  }, []);

  const startScanner = useCallback(async () => {
    setError('');
    setScanning(true);
    // Wait for DOM to render the scan region
    await new Promise(r => setTimeout(r, 200));
    try {
      const scanner = new Html5Qrcode(scanRegionId);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          stopScanner();
          // 582c: trägt der Code das einheitliche Kontakt-Kennzeichen (AG1c), den
          // Rumpf herausschälen; sonst den Roh-String wie gehabt (Legacy-QR ohne
          // Kennzeichen).
          const arego = parseAregoCode(decodedText.trim());
          const raw = (arego?.type === 'contact' ? arego.body : decodedText).trim();
          // 554/554a: Der QR trägt den 6-Zeichen-Kurzcode → über den Server
          // einlösen (holt Pubkey + Name-Blob). Ein ganz alter QR mit vollem
          // Payload bleibt als Rückfall scannbar (decodePayload).
          if (isShortCode(raw)) {
            void redeemAndProcess(raw);
            return;
          }
          const payload = decodePayload(raw);
          if (!payload) {
            setError(t('addContact.invalidQR'));
            return;
          }
          void processPayload(payload);
        },
        () => { /* ignore scan failures */ }
      );
    } catch {
      setError(t('addContact.cameraError'));
      setScanning(false);
    }
  }, [stopScanner]);

  // Cleanup scanner when tab changes or unmount
  useEffect(() => {
    return () => { stopScanner(); };
  }, [tab, stopScanner]);

  if (success) {
    return (
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="flex flex-col items-center text-center py-6 space-y-4"
      >
        <div className="bg-green-500/20 p-5 rounded-full">
          <CheckCircle2 size={48} className="text-green-400" />
        </div>
        <div>
          <h3 className="text-xl font-bold text-white">{success.displayName}</h3>
          {/* Aufgabe 439: nur die öffentliche AL-ID zeigen, nie die interne
              Geräte-ID. Fehlt die AL-ID, Platzhalter statt Geräte-ID. */}
          <p className="text-sm text-gray-400 font-mono mt-1">{success.alId ?? t('profile.idPending')}</p>
        </div>
        <p className="text-sm text-gray-400">{t('addContact.contactAdded')}</p>
        <div className="flex items-center gap-2 bg-green-500/10 border border-green-500/20 rounded-xl px-4 py-2">
          <ShieldCheck size={14} className="text-green-400" />
          <span className="text-xs text-green-300">{t('addContact.p2pReady')}</span>
        </div>
        {pairingWarning && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3 text-start"
          >
            <AlertCircle size={16} className="text-amber-400 mt-0.5 shrink-0" aria-hidden="true" />
            <span className="text-xs text-amber-200">{pairingWarning}</span>
          </div>
        )}
      </motion.div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 441k: Bei FSK 6/12 nur QR-in-Person — kein Kurzcode-Tab, dafür ein
          freundlicher Hinweis. Ab FSK 16 beide Wege per Tabs. */}
      {inPersonOnly ? (
        <div className="flex items-start gap-2 bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
          <ShieldCheck size={15} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs text-blue-200/80 leading-relaxed">{t('addContact.inPersonOnlyHint')}</p>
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
            <p className="text-sm text-gray-400 text-center">
              {t('addContact.enterShortCode')}
            </p>
            <ShortCodeInput
              value={shortCodeInput}
              onChange={setShortCodeInput}
              disabled={loading}
            />
            {error && (
              <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                <AlertCircle size={14} className="text-red-400 shrink-0" />
                <p className="text-xs text-red-300">{error}</p>
              </div>
            )}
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
            <p className="text-sm text-gray-400 text-center">
              {t('addContact.scanQRHint')}
            </p>

            {/* Camera scanner area */}
            {scanning ? (
              <div className="relative rounded-2xl overflow-hidden border border-gray-700 bg-black">
                <div id={scanRegionId} className="w-full" />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={stopScanner}
                  className="absolute top-2 end-2 bg-black/60 text-white hover:bg-black/80 z-10"
                  aria-label={t('common.close')}
                >
                  <X size={18} aria-hidden="true" />
                </Button>
              </div>
            ) : (
              <Button
                variant="ghost"
                onClick={startScanner}
                block
                className="flex-col gap-3 py-10 bg-gray-800/60 border-2 border-dashed border-gray-700 rounded-2xl hover:border-blue-500/50 hover:bg-blue-500/5 font-normal"
              >
                <div className="w-16 h-16 rounded-full bg-blue-500/15 flex items-center justify-center">
                  <Camera size={28} className="text-blue-400" />
                </div>
                <span className="text-sm font-medium text-gray-300">{t('addContact.openCamera')}</span>
              </Button>
            )}

            {error && (
              <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                <AlertCircle size={14} className="text-red-400 shrink-0" />
                <p className="text-xs text-red-300">{error}</p>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Sektions-Kachel ──────────────────────────────────────────────────────────
// 40×40-Tile mit Gradient + Icon als `leading`-Slot der CollapsibleSection,
// gleiche Optik wie die Haus-Akkordeons in den Einstellungen.
function SectionTile({ icon: Icon, gradient }: { icon: typeof UserPlus; gradient: string }) {
  return (
    <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center text-white`}>
      <Icon size={20} aria-hidden="true" />
    </div>
  );
}

// ── Haupt-Screen ─────────────────────────────────────────────────────────────
// 358c: Der Plus-Knopf öffnet keine Dropdown-Liste und kein Bottom-Sheet mehr,
// sondern diese ganz normale Seite mit AppHeader und drei aufklappbaren Karten
// (wie die Einstellungen): „+ Kontakt", „Mein Code", „Suchen".

export function AddContactScreen({
  open, onClose, identity, onContactAdded, initialView = 'add',
  onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp,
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

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-gray-900 text-white font-sans">
      <AppHeader
        title={t('addContact.title')}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {childLocked ? (
          <div className="max-w-sm mx-auto mt-6 bg-pink-500/10 border border-pink-500/30 rounded-2xl p-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-full bg-pink-500/20 flex items-center justify-center mx-auto">
              <ShieldCheck size={28} className="text-pink-400" aria-hidden="true" />
            </div>
            <h3 className="text-base font-bold text-pink-200">{t('childLock.addContactTitle')}</h3>
            <p className="text-sm text-pink-200/80 leading-relaxed">{t('childLock.addContactBlocked')}</p>
          </div>
        ) : (
          <div className="max-w-xl mx-auto space-y-3">
            {/* + Kontakt — Code/QR von jemandem einlesen */}
            <CollapsibleSection
              variant="card"
              title={t('addContact.addMenu.addContact')}
              leading={<SectionTile icon={UserPlus} gradient="from-pink-600 to-rose-500" />}
              isOpen={openSection === 'add'}
              onToggle={() => toggle('add')}
            >
              <div className="p-4">
                <AddView identity={identity} onContactAdded={onContactAdded} />
              </div>
            </CollapsibleSection>

            {/* Mein Code — eigener Code + QR zum Zeigen */}
            <CollapsibleSection
              variant="card"
              title={t('addContact.myCode')}
              leading={<SectionTile icon={QrCode} gradient="from-blue-600 to-cyan-500" />}
              isOpen={openSection === 'mycode'}
              onToggle={() => toggle('mycode')}
            >
              <div className="p-4">
                {identity ? (
                  <MyCodeView identity={identity} onContactAdded={onContactAdded} />
                ) : (
                  <p className="text-center text-gray-500 py-8">{t('addContact.registerFirst')}</p>
                )}
              </div>
            </CollapsibleSection>

            {/* Suchen — öffentliche Verzeichnis-Suche */}
            <CollapsibleSection
              variant="card"
              title={t('addContact.searchTab')}
              leading={<SectionTile icon={Search} gradient="from-indigo-600 to-violet-500" />}
              isOpen={openSection === 'search'}
              onToggle={() => toggle('search')}
            >
              <div className="p-4">
                {inPersonOnly ? (
                  <div className="flex items-start gap-2 bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
                    <ShieldCheck size={15} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="text-xs text-blue-200/80 leading-relaxed">{t('addContact.searchInPersonOnly')}</p>
                  </div>
                ) : (
                  <SearchView identity={identity} dir={dir} onReload={loadDirectory} />
                )}
              </div>
            </CollapsibleSection>
          </div>
        )}
      </div>
    </div>
  );
}
