/**
 * The own contact code as a card ("QR-Code zum Scannen", card 2.2.1–2.2.4).
 *
 * 5181: The card stood only on the QR-Code screen. Aras did not find where his
 * mother gets her code when he adds her (5117) — so the same card now also
 * stands first on „Kontakt hinzufügen" (4.16). Both screens use THIS file: the
 * state ({@link useOwnContactCode}) and the card ({@link OwnQrCodeCard}). The
 * QR-Code screen's second box (the short code to read out) reads the same
 * state, so QR and read-out code stay one code (599d „dasselbe, zwei Wege").
 *
 * Gate: whoever may not show the own code (`contact:qr-show`) gets neither the
 * hook's registration nor the card — the caller does not mount them
 * (catalogue rule 1: hidden, not greyed).
 */
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { AlertCircle, Share2, RotateCcw, Download, Clock, Loader2, QrCode, Pencil } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import QrCodeTile from "./QrCodeTile";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import FileSaveResult from "@/app/components/FileSaveResult";
import { useFileSaves } from "@/app/lib/save-file";
import LiveRegion from "./LiveRegion";
import { ERROR_KIND_KEY } from "./notice-tone";
import { downloadQrTilePng } from "@/app/lib/qr-image";
import { shareLinkUrl } from "@/app/lib/share-link";
import { stampAregoCode } from "@/app/lib/arego-code";
import { loadIdentity, loadAlId, saveAlId, buildWhoamiUrl } from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import { ownDisplayName } from "@/app/lib/app-helpers";
import { getOwnSealCert } from "@/app/lib/device-seal-key";
import { createSharePayload, encodePayload, registerShortCode, ShortCodeRegisterError, contactQrBody, type ContactSharePayload } from "@/app/auth/share";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { readLocal } from "@/app/lib/local-store";

export const formatCodeTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

/**
 * State of the own contact code. `active`: register the short code now (the
 * QR-Code screen passes false while it scans — no code goes to the server for
 * a view nobody sees).
 */
export function useOwnContactCode(active: boolean) {
  const { t } = useTranslation();
  const identity = useMemo(() => loadIdentity(), []);
  // Aufgabe 359: öffentliche AL-ID unter dem Code zeigen statt des Krypto-
  // Fingerabdrucks. Aufgabe 425: KEIN Fallback mehr auf die Geräte-ID — liegt die
  // AL-ID noch nicht lokal vor, holt sie der /whoami-Aufruf nach (Server vergibt
  // lazy) und bis dahin zeigt die Anzeige den Platzhalter statt der Geräte-ID.
  const [alId, setAlId] = useState<string | null>(loadAlId);
  useEffect(() => {
    const onUpdate = (e: Event) => setAlId((e as CustomEvent).detail?.alId ?? loadAlId());
    window.addEventListener('aregoland-al-id-updated', onUpdate);
    return () => window.removeEventListener('aregoland-al-id-updated', onUpdate);
  }, []);
  // 1245: mit Eigentümer-Nachweis (buildWhoamiUrl) — die eigene AL-ID gibt der
  // Server nur noch gegen Signatur heraus.
  //
  // 2941i: nur, wenn die AL-ID hier noch fehlt (Karte 2.2.3). Ein Wechsel kommt
  // über `aregoland-al-id-updated`.
  useEffect(() => {
    if (!identity || loadAlId()) return;
    buildWhoamiUrl(identity)
      .then(url => fetch(url))
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) saveAlId(data.al_id); })
      .catch(() => {});
  }, [identity]);
  const displayId = alId ?? "";

  // ── Volles Kontakt-Payload (599f: nur noch für den Teilen-Link `?qr=…`) ──
  // Der per Messenger geteilte Link trägt das selbst-enthaltende Voll-Payload
  // (kein Scan nötig → keine Dichte-Grenze). Der QR im Bild dagegen trägt nur den
  // kurzen Code (siehe unten), damit er scannbar bleibt. qrRef zeigt auf die
  // Kurzcode-Kachel (für den Download als PNG).
  const [payload, setPayload] = useState<ContactSharePayload | null>(null);
  const [encoded, setEncoded] = useState("");
  const [timeLeft, setTimeLeft] = useState(0);
  const qrRef = useRef<HTMLDivElement>(null);

  const generate = useCallback(() => {
    if (!identity) return;
    const p = createSharePayload(identity, 5 * 60 * 1000); // 5 Min (Aras 582n)
    setPayload(p);
    setEncoded(encodeForLink(p));
    setTimeLeft(300);
  }, [identity]);

  useEffect(() => { generate(); }, [generate]);

  const shareRunning = timeLeft > 0;
  useEffect(() => {
    if (!shareRunning) return;
    const id = setInterval(() => setTimeLeft(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [shareRunning]);

  const isExpired = timeLeft <= 0 && payload !== null;

  // ── Kurzcode (599d) ── Server-hinterlegter 6-Zeichen-Einmal-Code
  // (registerShortCode, 5 Min). Eigene Frist/eigener Nonce, unabhängig vom
  // Teilen-Payload — getrennte Wege zum selben Kontakt (kein gemeinsamer Nonce,
  // damit das Einlösen des einen den anderen nicht verbraucht).
  const [shortCode, setShortCode] = useState("");
  /** 1349e: Der Anwesenheits-Nachweis zu {@link shortCode} — nur fürs QR-Bild. */
  const [shortCodePresence, setShortCodePresence] = useState<string | null>(null);
  const [shortCodeMs, setShortCodeMs] = useState(0);
  const [shortCodeLoading, setShortCodeLoading] = useState(false);
  const [shortCodeError, setShortCodeError] = useState("");
  // In-Flight-Sperre gegen doppeltes Registrieren (Auto-Effect + manueller Knopf):
  // `shortCodeLoading` allein reicht nicht (Closure-/Render-Verzug), sonst können
  // zwei `POST /code` rausgehen und ein verwaister Code 5 Min lang live bleiben.
  const shortCodeBusyRef = useRef(false);

  const generateShortCode = useCallback(async () => {
    if (!identity || shortCodeBusyRef.current) return;
    shortCodeBusyRef.current = true;
    setShortCodeLoading(true);
    setShortCodeError("");
    setShortCode("");
    setShortCodePresence(null);
    try {
      const p = createSharePayload(identity, 5 * 60 * 1000); // 5 Min
      const c = await registerShortCode(p);
      setShortCode(c.code);
      // 1349e: Der Nachweis gehört zu GENAU diesem Code. Er wird zusammen mit
      // ihm gesetzt und zusammen mit ihm ungültig.
      setShortCodePresence(c.presence);
      setShortCodeMs(5 * 60 * 1000);
    } catch (err) {
      // 2941i: „nicht erreichbar" nur, wenn er es wirklich nicht war.
      setShortCodeError(t(err instanceof ShortCodeRegisterError && err.reason === 'retry-later'
        ? 'addContact.serverRetryLater' : 'addContact.serverUnreachable'));
    } finally {
      shortCodeBusyRef.current = false;
      setShortCodeLoading(false);
    }
  }, [identity, t]);

  // Kurzcode erst registrieren, wenn die Ansicht aktiv ist (nicht im Scan-Modus).
  // Bewusst NUR an active/generateShortCode gebunden — NICHT an
  // shortCode/shortCodeLoading: sonst triggert ein Server-Fehler (loading false,
  // code leer) den Effect endlos neu.
  useEffect(() => {
    if (active && !shortCode && !shortCodeLoading) generateShortCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, generateShortCode]);

  const shortCodeRunning = shortCodeMs > 0;
  useEffect(() => {
    if (!shortCodeRunning) return;
    const id = setInterval(() => setShortCodeMs(ms => Math.max(0, ms - 1000)), 1000);
    return () => clearInterval(id);
  }, [shortCodeRunning]);

  const shortCodeExpired = shortCodeMs <= 0 && shortCode !== "";

  // 599f: Bei Ablauf beides frisch ziehen — den Kurzcode (QR + Durchsage) und das
  // volle Teilen-Payload hinter dem Teilen-Knopf, damit sie im Gleichschritt bleiben.
  const regenerate = useCallback(() => {
    generate();
    generateShortCode();
  }, [generate, generateShortCode]);

  // Der ECHTE Name dieses Menschen — leer, wenn er keinen gesetzt hat. 961: die
  // Geräte-Kennung kommt hier nie mehr rein; `isDeviceId` fängt zusätzlich einen
  // Bestands-Wert ab, der noch nicht durch die Heilung in `loadIdentity` lief.
  // Read again when it changes while the page is open, also by an own device (4476gs).
  const [profileTick, setProfileTick] = useState(0);
  useEffect(() => {
    const onProfile = () => setProfileTick((n) => n + 1);
    window.addEventListener("aregoland-profile-updated", onProfile);
    return () => window.removeEventListener("aregoland-profile-updated", onProfile);
  }, []);
  const displayName = useMemo(() => {
    const stored = loadIdentity()?.displayName;
    const own = (raw?: string) => (raw && !isDeviceId(raw) ? raw : "");
    try {
      const p = JSON.parse(readLocal("aregoland_profile") ?? "{}");
      return [p.firstName, p.lastName].filter(Boolean).join(" ") || own(stored);
    } catch { return own(stored); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileTick]);

  const handleShare = async () => {
    if (!identity) return;
    // 2943: Die Frist des Voll-Payloads läuft ab dem Öffnen der Ansicht, der Knopf
    // war aber nur am Kurzcode gesperrt — nach 5 Minuten tat „Teilen" still
    // nichts. Darum beim Teilen frisch ziehen, wenn die Frist (fast) um ist.
    let shareEncoded = encoded;
    if (isExpired || !shareEncoded || !payload || payload.exp - Date.now() < 30_000) {
      const fresh = createSharePayload(identity, 5 * 60 * 1000);
      shareEncoded = encodeForLink(fresh);
      setPayload(fresh);
      setEncoded(shareEncoded);
      setTimeLeft(300);
    }
    const shareUrl = shareLinkUrl("qr", shareEncoded);
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Aregoland",
          // 961: „{{name}} auf Aregoland hinzufügen" darf nicht mit einem leeren
          // Namen rausgehen — ohne echten Namen die lesbare AL-ID nehmen.
          text: t('qrScreen.shareText', { name: displayName || ownDisplayName() }),
          url: shareUrl,
        });
      } catch { /* user cancelled */ }
    } else {
      // 585g: Fallback ohne Web Share API (Desktop) kopiert denselben teilbaren
      // Link, nicht den rohen Base64-Payload.
      // 2941i: Zwischenablage gesperrt war eine unbehandelte Ablehnung — wie in
      // CodeReadout still abgefangen.
      try { await navigator.clipboard.writeText(shareUrl); } catch { /* gesperrt */ }
    }
  };

  const fileSaves = useFileSaves();
  const handleDownload = async () => {
    if (shortCodeExpired) return;
    fileSaves.clear();
    // 582c: gemeinsame Download-Mechanik (qr-image.ts) statt eigener SVG→PNG-Code.
    const saved = await downloadQrTilePng(qrRef.current, `Aregoland-QR-${displayId || "code"}.png`);
    if (saved) fileSaves.show("qr", saved);
  };

  return {
    displayId, displayName, qrRef,
    shortCode, shortCodePresence, shortCodeMs, shortCodeLoading, shortCodeError, shortCodeExpired,
    generateShortCode, regenerate, handleShare, handleDownload, fileSaves,
  };
}

export type OwnContactCode = ReturnType<typeof useOwnContactCode>;

interface OwnQrCodeCardProps {
  code: OwnContactCode;
  isOpen: boolean;
  onToggle: () => void;
  /** The pencil next to a missing name leads into the profile (1056u). */
  onOpenProfile: () => void;
}

/**
 * 6660bn: the payload of the share link `?qr=`, with my seal certificate where
 * my identity key opens no seal: whoever opens the link asks me by a request
 * whose name I can read. The QR carries only the short code and stays as it is.
 */
function encodeForLink(p: ContactSharePayload): string {
  const sealCert = getOwnSealCert();
  return encodePayload(sealCert ? { ...p, sealCert } : p);
}

/**
 * Box 1 — derselbe Kurzcode als QR. Seit 599f trägt der QR NUR den
 * 6-Zeichen-Kurzcode, und Scannen löst ihn über `GET /code/:c` ein — genau wie
 * einen durchgesagten Code.
 */
export default function OwnQrCodeCard({ code, isOpen, onToggle, onOpenProfile }: OwnQrCodeCardProps) {
  const { t } = useTranslation();
  const {
    displayId, displayName, qrRef,
    shortCode, shortCodePresence, shortCodeMs, shortCodeLoading, shortCodeError, shortCodeExpired,
    regenerate, handleShare, handleDownload, fileSaves,
  } = code;
  // 1349e: Teilen und Herunterladen erst ab 12 (`contact:code-show`).
  const shareableBlocked = !hasFskFor('contact:code-show');

  return (
    <CollapsibleSection
      variant="card"
      title={t('qrScreen.qrBoxTitle')}
      leading={<SectionTile icon={QrCode} tone="blue" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-4 flex flex-col items-center">
        {/* Timer Badge — bindet an die Kurzcode-Frist, weil der QR seit 599f
            NUR den 6-Zeichen-Kurzcode trägt. role="timer" hält die Sekunden-
            Updates aus der Vorlese-Warteschlange (Default aria-live="off"),
            sonst läge ein Screenreader im Sekundentakt. Den Ablauf kündigt die
            sr-only Status-Region darunter einmalig an. */}
        <div role="timer" className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-mono font-medium mb-6 transition-colors ${
          shortCodeExpired
            ? "bg-danger-soft text-danger border border-danger/30"
            : shortCodeMs < 60_000
              ? "bg-warning-soft text-warning border border-warning/30 animate-pulse"
              : "bg-accent-soft text-accent border border-accent/30"
        }`}>
          <Clock size={14} aria-hidden="true" />
          {shortCodeExpired ? t('qrScreen.expired') : t('qrScreen.validFor', { time: formatCodeTime(Math.ceil(shortCodeMs / 1000)) })}
        </div>
        <div role="status" aria-live="polite" className="sr-only">
          {shortCodeExpired ? t('qrScreen.codeExpired') : ""}
        </div>

        {/* QR Code (599f) — trägt NUR den gestempelten 6-Zeichen-Kurzcode
            (AG1c:<code>, winzige Datenmenge → großer, zuverlässig scannbarer
            Code). Gemeinsamer Baustein (582c, QrCodeTile). */}
        <div className="relative group">
          {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt erst
              nach dem Registrieren, sonst bliebe er beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
          {!shortCodeLoading && shortCodeError ? (
            /*
              1172m: Fehler-Text in FESTEM Dunkelrot, nicht in der Gefahr-Rolle.
              Die Flaeche darunter ist fest weiss (ein QR braucht weissen Grund,
              0.1.19) und kippt nicht mit dem Theme — die Schrift darauf darf es
              dann auch nicht (`text-danger` stand im Dunkel-Modus bei 2,68 : 1).
            */
            <div /* rollen-umbau: nicht anfassen — QR braucht weissen Grund (0.1.19) */ className="bg-white p-6 rounded-3xl shadow-2xl mb-6 w-full max-w-[280px] aspect-square flex items-center justify-center text-red-700 text-sm px-4">
              {/* The form of `InlineErrorCore` in the tile's own fixed red (4477ajt). */}
              <p className="flex items-start gap-1.5">
                <AlertCircle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
                <span className="min-w-0"><span className="font-bold">{t(ERROR_KIND_KEY)}</span> {shortCodeError}</span>
              </p>
            </div>
          ) : null}
          </LiveRegion>
          {/* 2941i: Nach einem Fehler der Weg zurück — unter 12 gibt es
              die Kurzcode-Box mit „Neue Codes generieren" nicht, und
              ohne diesen Knopf blieb dort nur, den Schirm zu verlassen. */}
          {!shortCodeLoading && shortCodeError && (
            <div className="flex justify-center -mt-2 mb-6">
              <Button onClick={regenerate} size="sm" className="font-bold">
                <RotateCcw size={16} aria-hidden="true" />
                {t('qrScreen.recreate')}
              </Button>
            </div>
          )}
          {shortCodeLoading ? (
            <div /* rollen-umbau: nicht anfassen — QR braucht weissen Grund (0.1.19) */ className="bg-white p-6 rounded-3xl shadow-2xl mb-6 w-full max-w-[280px] aspect-square flex items-center justify-center">
              <Loader2 size={32} className="text-fg-muted animate-spin" aria-hidden="true" />
            </div>
          ) : shortCodeError ? null : shortCode ? (
            <QrCodeTile
              ref={qrRef}
              value={stampAregoCode("contact", contactQrBody(shortCode, shortCodePresence))}
              ariaLabel={t('qrScreen.myCodeQrAlt')}
              dimmed={shortCodeExpired}
              className="mb-6"
            />
          ) : (
            // Warte-Kachel, solange kein Code da ist. Fläche bewusst fest
            // weiss wie QrCodeTile (0.1.19), darum auch die Schrift
            // theme-unabhängig dunkel (1172m).
            <div /* rollen-umbau: nicht anfassen — QR braucht weissen Grund (0.1.19) */ className="bg-white p-6 rounded-3xl shadow-2xl mb-6 w-full max-w-[280px] aspect-square flex items-center justify-center text-black">...</div>
          )}

          {shortCodeExpired && (
            <div className="absolute inset-0 flex flex-col items-center justify-center z-10">
              <div className="bg-background backdrop-blur-sm p-4 rounded-2xl border border-line shadow-xl flex flex-col items-center gap-3">
                <span className="text-fg-muted font-medium">{t('qrScreen.codeExpired')}</span>
                <Button onClick={regenerate} size="sm" className="font-bold">
                  <RotateCcw size={16} aria-hidden="true" />
                  {t('qrScreen.recreate')}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Name + ID. 961: Wer keinen Namen gesetzt hat, bekommt hier KEINE
            leere Überschrift — die AL-ID ist dann das, was ihn ausweist.
            1056u: Statt eines Hinweis-Satzes zeigt die Zeile schlicht den
            ZUSTAND: was das Gegenüber sieht. Der Stift daneben ist der Weg ins
            Profil. */}
        {displayName ? (
          <>
            <h2 className="text-2xl font-bold mb-1 text-center text-fg">{displayName}</h2>
            {/* 1100e: bis zu 35 Zeichen — ohne `break-all` quillt die ID aus
                der Pille heraus. */}
            <p className="max-w-full break-all text-center text-accent font-mono tracking-wider text-lg mb-6 bg-accent-soft px-3 py-1 rounded-lg border border-accent/30">
              {displayId || t('profile.idPending')}
            </p>
          </>
        ) : (
          <button
            type="button"
            onClick={onOpenProfile}
            aria-label={t('qrScreen.noNameYet')}
            className="mb-6 flex min-h-[44px] max-w-full items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-1 text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {/* Was das Gegenüber WIRKLICH sieht: die AL-ID (1101a: nie die
                Geräte-ID). 1100e: lange AL-ID umbrechen lassen, der Stift darf
                dabei nicht zusammengedrückt werden. */}
            <span className="min-w-0 break-all text-start font-mono tracking-wider text-lg">
              {displayId || t('profile.idPending')}
            </span>
            <Pencil size={18} className="shrink-0" aria-hidden="true" />
          </button>
        )}

        <p className="text-fg-muted text-center text-sm leading-relaxed mb-6 px-2">
          {t('qrScreen.scanHint')} <br />
          {/* 1172m: kein `opacity-60` — `text-fg-muted` hält WCAG-AA gerade
              noch (0.1.2); leiser wird die Zeile über den Schriftgrad. */}
          <span className="text-xs">{t('qrScreen.autoRenew')}</span>
        </p>

        {/* 1349e: Teilen und Herunterladen erst ab 12 (`contact:code-show`).
            Beide erzeugen etwas, das den Raum verlaesst — einen Link und ein
            Bild. Das BILD auf dem eigenen Schirm ist es nicht und bleibt darum
            daneben stehen. Ausgeblendet, nicht abgeblendet (Katalog-Regel 1). */}
        {!shareableBlocked && (
        <div className="flex gap-3 w-full">
          <Button
            onClick={handleShare}
            disabled={shortCodeExpired}
            className="flex-1 py-3.5 shadow-lg shadow-accent/20 active:scale-95"
          >
            <Share2 size={20} aria-hidden="true" />
            {t('common.share')}
          </Button>
          <Button
            variant="secondary"
            size="icon"
            onClick={() => void handleDownload()}
            disabled={shortCodeExpired}
            className="self-center border border-line active:scale-95"
            title={t('qrScreen.saveAsImage')}
            aria-label={t('qrScreen.saveAsImage')}
          >
            <Download size={20} aria-hidden="true" />
          </Button>
        </div>
        )}
        <FileSaveResult save={fileSaves.at("qr")} className="mt-3 w-full" />
      </div>
    </CollapsibleSection>
  );
}
