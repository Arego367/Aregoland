import { wireName } from "@/app/lib/shareable-name";
import { Share2, RotateCcw, Download, Clock, Camera, UserPlus, Baby, ExternalLink, TriangleAlert, FileText, X, KeyRound, ShieldCheck, Home, Smartphone, Loader2, Check, QrCode, Hash, Copy, RefreshCw, Pencil, Hourglass, AlertCircle, Palette, Landmark } from "lucide-react";
import AppHeader, { SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import Tabs from "./Tabs";
import SettingsCard from "./SettingsCard";
import QrCodeTile from "./QrCodeTile";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import { downloadQrTilePng } from "@/app/lib/qr-image";
import { shareLinkUrl } from "@/app/lib/share-link";
import { stampAregoCode } from "@/app/lib/arego-code";
import { sendAccountAnchorToNewDevice, waitForAccountAnchorAck } from "@/app/lib/device-pairing";
import { DeviceHeldError, accountGuardianNames, joinGuardianNames } from "@/app/lib/device-hold";
import { PAIR_ACK_TIMEOUT_MS } from "@/app/lib/pairing-code-gate";
import CodeReadout from "./CodeReadout";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { loadIdentity, loadAlId, saveAlId, buildWhoamiUrl, getVerwalter, normalizeAlId } from "@/app/auth/identity";
import { guardianName } from "@/app/lib/guardian-name";
import { isDeviceId } from "@/app/auth/crypto";
import { ownDisplayName, resolveContactRequestName } from "@/app/lib/app-helpers";
import { createSharePayload, encodePayload, registerShortCode, ShortCodeRegisterError, contactQrBody, type ContactSharePayload } from "@/app/auth/share";
import { isNonceUsed, markNonceUsed } from "@/app/auth/contacts";
import { acceptContactPayload } from "@/app/lib/contact-accept";
import { loadFsk } from "@/app/auth/fsk";
import { SELF_DETERMINATION_FSK, loadFskLevel } from "@/app/lib/child-lock";
import { isChildLocked, isAccountUnverified } from "@/app/lib/child-lock";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { requestGuardianLink } from "@/app/lib/fsk-actions";
import { guardianAskReasonKey } from "@/app/lib/parent-inbox";
import { askGuardiansForContact } from "@/app/lib/guardian-bitte-state";
import { useLinksAllowed } from "@/app/hooks/use-links-allowed";
import { linkBlockedHintKey } from "@/app/lib/allow-links";
import { useLinkSafetyCheck } from "@/app/hooks/use-link-safety";
import { LinkSafetyWarningDialog } from "@/app/components/ContentLink";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import { type ScanResult } from "@/app/lib/scan-classify";
import { applyTheme, saveTheme } from "@/app/lib/theme";
import { isOwnDonationIban } from "@/app/lib/epc-code";
import { DONATION_IBAN } from "@/app/lib/donation";

interface QRCodeScreenProps {
  onBack: () => void;
  initialMode?: "display" | "scan";
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /**
   * 328d: Ein gescannter Haus-Einladungs-QR (space-invite). Den eigentlichen
   * Beitritt erledigt SpacesScreen über dieselbe Logik wie der Haus-eigene
   * Scanner (redeemInviteCode/processInvitePayload) — wir routen nur den Roh-Code
   * dorthin, statt die Join-Logik hier zu duplizieren. So gilt automatisch der
   * gleiche Kinderschutz wie beim normalen Beitritt.
   */
  onJoinSpace?: (code: string) => void;
}

/**
 * 1349g: Die Klassifizierung liegt nicht mehr hier, sondern in
 * `lib/scan-classify.ts` — dieselbe Funktion liest jetzt an JEDER Scan-Stelle.
 * Solange sie diesem Bildschirm gehörte, hatten die vier anderen Stellen ihre
 * eigene, viel schmalere Logik („ist das mein Typ? nein → nichts tun") und
 * schwiegen über alles andere.
 *
 * Was dieser Bildschirm zusätzlich tut: er ist die Stelle OHNE Erwartung — hier
 * ist jeder Typ willkommen, und zu jedem steht die passende Karte bereit.
 */

export default function QRCodeScreen({ onBack, initialMode = "display", onOpenProfile, onOpenSettings, onOpenHelp, onJoinSpace }: QRCodeScreenProps) {
  const { t } = useTranslation();
  // 838b: Ist „Links erlauben" aus, wird eine gescannte Web-Adresse nur als Text
  // gezeigt — der „Link öffnen"-Knopf entfällt (kein Weg nach draußen).
  const linksAllowed = useLinksAllowed();
  // 866b: Auch die gescannte Adresse läuft durch die lokale Prüfung — sie ist
  // kein `<a>` (Knopf mit window.open), darum hier direkt statt über ContentLink.
  const isRisky = useLinkSafetyCheck();
  const [qrWarnOpen, setQrWarnOpen] = useState(false);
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
  // 2941i: nur, wenn die AL-ID hier noch fehlt (Karte 2.2.3). Vorher bei jedem
  // Öffnen des Schirms — eine Signatur und ein Server-Aufruf für einen Wert,
  // der schon lokal lag; ein Wechsel kommt über `aregoland-al-id-updated`.
  useEffect(() => {
    if (!identity || loadAlId()) return;
    buildWhoamiUrl(identity)
      .then(url => fetch(url))
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) saveAlId(data.al_id); })
      .catch(() => {});
  }, [identity]);
  const displayId = alId ?? "";
  // FSK-Gate für „Mein Code" (Aufgabe 328c): Der eigene Kontakt-Code/QR ist erst
  // ab FSK 12 zum Anzeigen/Teilen freigegeben. Bewusst über die Stufe (nicht
  // isChildLocked — das sperrte auch FSK-12-Kinder, die hier erlaubt sind).
  // Der Scan-Tab bleibt für alle Stufen offen.
  //
  // 1057d: Vorher ersetzte eine rosa Hinweis-Box den Code-Inhalt („dein Code ist
  // erst ab 12 da"). Genau das schließt der Katalog aus (Regel 1): kein
  // Hinweistext, kein gesperrtes Feld — wer die Stufe nicht hat, sieht die
  // Funktion GAR NICHT. Darum fehlt jetzt der ganze Reiter „Mein Code", und der
  // Schirm öffnet direkt im Scannen. Entschieden wird die Grenze am Server,
  // das hier ist nur der Spiegel.
  //
  // 1349e: Aus EINEM Gate sind zwei geworden, und die Trennlinie läuft mitten
  // durch diesen Schirm.
  //
  //  * Das **Bild** ist die eine Hälfte (`contact:qr-show`, 0). Es zeigt sich
  //    nur dem, der davorsteht, und trägt seit hier einen Nachweis genau dafür.
  //    Ohne diese Hälfte fand ein Konto unter 12 nie einen Kontakt: „vor Ort
  //    scannen ab 0" nützt niemandem, wenn keiner der beiden zeigen darf (1354).
  //  * Das **Weiterreichbare** ist die andere (`contact:code-show`, 12) — die
  //    sechs Zeichen als Text, Teilen, Herunterladen. Das ist der offene Weg zu
  //    Fremden, um den es die ganze Zeit geht, und der bleibt bei 12.
  const myCodeBlocked = !hasFskFor('contact:qr-show');
  const shareableBlocked = !hasFskFor('contact:code-show');

  const [mode, setMode] = useState<"display" | "scan">(myCodeBlocked ? "scan" : initialMode);

  // 599d/599f: „Mein Code" gestaffelt in zwei aufklappbaren Boxen (Look wie
  // „Kontakt hinzufügen") — beide tragen DENSELBEN 6-Zeichen-Kurzcode, nur in zwei
  // Darstellungen (Aras' Modell „dasselbe, zwei Wege"): oben als QR zum Scannen,
  // unten als Klartext zum Durchsagen am Telefon. Der QR trägt bewusst NUR den
  // kurzen Code (nicht das volle Kontakt-Payload) — winzige Datenmenge, dadurch
  // groß und zuverlässig scannbar (599f behebt den unscannbar dichten Voll-QR).
  // Immer nur eine Box offen.
  const [openBox, setOpenBox] = useState<"qr" | "shortcode" | null>("qr");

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
    setEncoded(encodePayload(p));
    setTimeLeft(300);
  }, [identity]);

  useEffect(() => { generate(); }, [generate]);

  useEffect(() => {
    if (timeLeft <= 0) return;
    const t = setInterval(() => setTimeLeft(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [timeLeft > 0]);

  const isExpired = timeLeft <= 0 && payload !== null;
  const formatTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

  // ── Kurzcode zum Durchsagen (599d) ── Server-hinterlegter 6-Zeichen-Einmal-Code
  // (registerShortCode, 5 Min). Eigene Frist/eigener Nonce, unabhängig vom QR —
  // beide sind getrennte Wege zum selben Kontakt (kein gemeinsamer Nonce, damit
  // das Einlösen des einen den anderen nicht verbraucht).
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
      // ihm gesetzt und zusammen mit ihm ungültig — ein Nachweis, der einen
      // Code überlebt, wäre ein Schlüssel zu einer Tür, die es nicht mehr gibt.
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

  // Kurzcode erst beim Anzeigen der Display-Ansicht registrieren (nicht im Scan-Modus).
  // Bewusst NUR an mode/myCodeBlocked/generateShortCode gebunden — NICHT an
  // shortCode/shortCodeLoading: sonst triggert ein Server-Fehler (loading false,
  // code leer) den Effect endlos neu. Beim Tab-Wechsel scan→display wird der Effect
  // ohnehin neu erstellt und liest den aktuellen shortCode (kein Doppel-Register).
  useEffect(() => {
    if (mode === "display" && !myCodeBlocked && !shortCode && !shortCodeLoading) generateShortCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, myCodeBlocked, generateShortCode]);

  useEffect(() => {
    if (shortCodeMs <= 0) return;
    const id = setInterval(() => setShortCodeMs(ms => Math.max(0, ms - 1000)), 1000);
    return () => clearInterval(id);
  }, [shortCodeMs > 0]);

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
  const displayName = useMemo(() => {
    const own = (raw?: string) => (raw && !isDeviceId(raw) ? raw : "");
    try {
      const p = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
      return [p.firstName, p.lastName].filter(Boolean).join(" ") || own(identity?.displayName);
    } catch { return own(identity?.displayName); }
  }, [identity]);

  const handleShare = async () => {
    if (!identity) return;
    // 2943: Die Frist des Voll-Payloads läuft ab dem Öffnen der Ansicht, der Knopf
    // war aber nur am Kurzcode gesperrt — nach 5 Minuten tat „Teilen" still
    // nichts. Darum beim Teilen frisch ziehen, wenn die Frist (fast) um ist.
    let shareEncoded = encoded;
    if (isExpired || !shareEncoded || !payload || payload.exp - Date.now() < 30_000) {
      const fresh = createSharePayload(identity, 5 * 60 * 1000);
      shareEncoded = encodePayload(fresh);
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
      // Link, nicht den rohen Base64-Payload — sonst landet unlesbares Kauderwelsch
      // in der Zwischenablage.
      // 2941i: Zwischenablage gesperrt (unsicherer Kontext, verweigerte Erlaubnis)
      // war eine unbehandelte Ablehnung — wie in CodeReadout still abgefangen.
      try { await navigator.clipboard.writeText(shareUrl); } catch { /* gesperrt */ }
    }
  };

  const handleDownload = () => {
    if (shortCodeExpired) return;
    // 582c: gemeinsame Download-Mechanik (qr-image.ts) statt eigener SVG→PNG-Code.
    downloadQrTilePng(qrRef.current, `Aregoland-QR-${displayId || "code"}.png`);
  };

  // ── Scan state ──
  const scanContainerRef = useRef<HTMLDivElement>(null);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState("");
  const [contactAdded, setContactAdded] = useState(false);
  // 1349e: Ein Kind unter 12 legt den gescannten Kontakt nicht selbst an —
  // die Bitte ist beim Verwalter, und genau das steht danach auf dem Schirm.
  const [guardianAsked, setGuardianAsked] = useState(false);
  // 1349g: Ein gescanntes Erscheinungsbild wird erst auf Tippen übernommen —
  // der Scanner benennt die Folge, bevor er sie auslöst.
  const [themeApplied, setThemeApplied] = useState(false);
  // 599d: Parität zu AddContactScreen — schlägt das Sym-Pairing (Rückrichtung)
  // fehl, in der Erfolgs-Karte warnen statt es still zu schlucken.
  const [contactPairingWarning, setContactPairingWarning] = useState("");

  // 1349g: Kamera-Leben und Erkennung kommen aus demselben Haken wie an den vier
  // anderen Scan-Stellen — sonst wäre „ein Scanner" nur ein Wort. Der Unterschied
  // ist EIN Feld: hier gibt es kein `expect`, also ist jeder Typ willkommen und
  // nichts landet in `other`. Das ist die Stelle ohne Erwartung.
  const {
    scanning, cameraError, start: startScanner, stop: stopScanner,
  } = useCodeScanner({
    regionId: 'qr-scan-region',
    onMatch: (r) => {
      setScanResult(r);
      setContactAdded(false);
      setGuardianAsked(false);
      setThemeApplied(false);
    },
    noCameraText: t('qrScreen.noCamera'),
  });

  useEffect(() => {
    if (mode === "scan") startScanner();
    return () => stopScanner();
  }, [mode]);

  // 2941i: In-Flight-Sperre — zwischen Tippen und Speichern liegen zwei
  // Krypto-Rechnungen; ein zweites Tippen legte den Kontakt doppelt an und
  // schickte das Sym-Pairing zweimal.
  const addingContactRef = useRef(false);
  const handleAddContact = async () => {
    if (addingContactRef.current) return;
    addingContactRef.current = true;
    try {
      await addScannedContact();
    } finally {
      addingContactRef.current = false;
    }
  };

  const addScannedContact = async () => {
    if (!identity || scanResult?.type !== "contact") return;
    const p = scanResult.payload;
    // 1349e: Die Mauer aus 2.5.1a lässt einen Scan VOR ORT durch — aber nur den.
    // Ohne diese Ausnahme fänden sich zwei frische Konten nie (1354): beide
    // stehen auf 0 und ohne Stufe, halten sich gegenseitig die Handys hin, und
    // keiner von beiden dürfte den anderen behalten. Ein Nachweis im QR
    // unterscheidet diesen Weg vom getippten Kurzcode, der hier draußen bleibt.
    //
    // 1354au: Hier stand „ein Nachweis im QR sagt, dass sie wirklich
    // voreinander standen; ein getippter oder WEITERGEREICHTER Code sagt das
    // nicht". Für den weitergereichten KURZCODE stimmt das (403, verlangt 16) —
    // für das weitergereichte BILD nicht: gemessen hat ein drittes Konto den
    // weitergereichten Nachweis eingelöst (1354aq, 200). `inPerson` leitet sich
    // allein daraus ab, dass im gescannten Text ein formgültiger Nachweis
    // stand; ob das Bild vor einem Schirm oder in einem Chat lag, sieht hier
    // niemand — und am Server erst recht nicht.
    //
    // Was der Nachweis leistet: nicht durchsagbar, nicht abtippbar, fünf
    // Minuten, ein einziges Mal. Das ist die Grenze der Bauform, kein
    // Baufehler, und sie wird nirgends als Riegel beschrieben (S7). Für ein
    // Kind UNTER 12 ändert sie ohnehin nichts: dort landet auch der Scan eines
    // weitergereichten Bildes als Bitte beim Verwalter (`isChildLocked`).
    //
    // Gehoben wird dabei nichts: wer hier durchgeht, hat einen Kontakt und
    // weiterhin keine Stufe. Das ist etwas anderes als 1345d, wo zwei frische
    // Konten sich gegenseitig eine STUFE setzten.
    if (isAccountUnverified() && !scanResult.inPerson) {
      setScanError(t('verifyWall.socialBlocked'));
      return;
    }
    if (Date.now() > p.exp) { setScanError(t('addContact.codeExpired')); return; }
    if (isNonceUsed(p.n)) { setScanError(t('addContact.codeUsed')); return; }
    // 454r: ID↔Schlüssel-Bindung nachrechnen (Fingerabdruck == Arego-ID), bevor
    // gespeichert wird — fremder Schlüssel unter echter ID wird so verworfen.
    // Steht VOR der Verwalter-Bitte: ein Kontakt, dessen Schlüssel nicht zu
    // seiner Kennung passt, darf auch nicht beim Verwalter landen.
    if (!(await isKeySelfCertifying(p.deviceId, p.publicKeyJwk))) {
      setScanError(t('addContact.keyMismatch'));
      return;
    }
    // Unter 12 legt das Kind den Kontakt nicht selbst an — daraus wird eine
    // Bitte an seine Verwalter (Kind-Hardlock 437i, dieselbe Zwölfer-Grenze wie
    // beim Haus-Beitritt). Bis hierher endete der Scan an einem abgeblendeten
    // Knopf: das Kind sah den Menschen vor sich und konnte nichts weitergeben,
    // der Verwalter erfuhr nie, wen es meinte.
    if (isChildLocked()) {
      // Ohne Verwalter gibt es niemanden zu fragen — und dieser Zustand ist
      // erreichbar: löst der letzte Verwalter die Verknüpfung, fällt das Konto
      // auf Stufe 0 ohne Nachweis zurück (`relockAfterGuardianLoss`), das
      // Kind-Merkmal in der Identität bleibt aber stehen. „Bitte ist raus" wäre
      // dort eine Zusage, die niemand einlösen kann (**P16**) — die Bitte läge
      // für immer in der Warteschlange. Stattdessen der Weg, den es wirklich
      // gibt: derselbe Satz wie an der Mauer, mit dem Weg in den Support.
      if (getVerwalter().length === 0) {
        setScanError(t('verifyWall.socialBlocked'));
        return;
      }
      // 2158: „Bitte ist raus" nur, wenn sie wirklich wartet. Liegt sie
      // nirgends, steht der Grund dort, wo sonst die Absage des Scans steht —
      // und der Code bleibt UNverbraucht: der Satz bittet das Kind, noch einmal
      // zu fragen, und mit einem verbrauchten Code endete das an „Code schon
      // benutzt". Verbraucht hat ihn ja auch nichts.
      // 2758 (0.1.74): Die Bitte lebt danach in Menschen, als Zeile dieses
      // Menschen — dieses Ergebnis hier ist nur die Tür.
      const askReason = guardianAskReasonKey(askGuardiansForContact({
        fromDeviceId: p.deviceId,
        fromDisplayName: wireName(p.displayName),
        fromPublicKeyJwk: p.publicKeyJwk,
        // 2943 (H MED 4): the AL-ID from a scanned code is outside input —
        // normalised like on every other entry path, junk is dropped.
        ...(normalizeAlId(p.al_id) ? { alId: normalizeAlId(p.al_id)! } : {}),
      }));
      if (askReason) {
        setScanError(t(askReason));
        return;
      }
      markNonceUsed(p.n);
      setGuardianAsked(true);
      return;
    }
    // 599d/2943: Speichern (AL-ID nur in AL-ID-Form, 2786e; nur der BEWIESENE
    // Konto-Schlüssel, 1559), Chat + Pair-Room, gegenseitig markieren, Signal-Linie
    // (454k) und Sym-Pairing (366x) — an EINER Stelle, geteilt mit Kurzcode und Link.
    const accepted = await acceptContactPayload(identity, p);
    if (!accepted) { setScanError(t('addContact.codeUsed')); return; }
    setContactPairingWarning("");
    void accepted.pairing.then((ok) => {
      if (!ok) setContactPairingWarning(t('addContact.pairingDeliveryFailed'));
    });
    setContactAdded(true);
  };

  // ── Geräte-Kopplung (582e) ── Scannt dieser (bestehende) Scanner den QR eines
  // neuen Geräts, koppeln wir es direkt hier — dieselbe Logik wie der eigene
  // Geräte-Scanner (AddDeviceByQrCard): Account-Anker E2E-verschlüsselt zustellen.
  const [deviceCoupleState, setDeviceCoupleState] = useState<"idle" | "sending" | "sent" | "unconfirmed" | "held" | "error">("idle");
  // 1301ab: der Kurzcode, den das neue Gerät verlangt. Er steht nur hier.
  const [deviceShownCode, setDeviceShownCode] = useState<string | null>(null);

  const deviceHeldName = deviceCoupleState === "held" ? joinGuardianNames(t, accountGuardianNames()) : null;

  const handleCoupleDevice = async () => {
    if (scanResult?.type !== "device" || deviceCoupleState === "sending") return;
    setDeviceShownCode(null);
    setDeviceCoupleState("sending");
    setScanError("");
    try {
      // 582i: Erst auf die Empfangs-Bestätigung des neuen Geräts warten, BEVOR wir
      // Erfolg zeigen. Der Anker-Relay selbst ist best-effort (kein Zustell-Beleg);
      // ohne diese Bestätigung würde „gekoppelt" auch erscheinen, wenn das neue
      // Gerät offline war. Listener VOR dem Senden registrieren (kein Race).
      // 1301ab: Das Warten umfasst jetzt einen Menschen, der den Code abtippt.
      const ackPromise = waitForAccountAnchorAck(scanResult.target, PAIR_ACK_TIMEOUT_MS);
      setDeviceShownCode(await sendAccountAnchorToNewDevice(scanResult.target));
      const confirmed = await ackPromise;
      setDeviceCoupleState(confirmed ? "sent" : "unconfirmed");
    } catch (err) {
      // 1951b: Nichts ging hinaus — das neue Gerät wartet auf den Verwalter.
      if (err instanceof DeviceHeldError) {
        setDeviceCoupleState("held");
        return;
      }
      console.error("Geräte-Kopplung fehlgeschlagen:", err);
      setDeviceCoupleState("error");
      setScanError(t('settings.deviceAddSendError'));
    }
  };

  const [childLinking, setChildLinking] = useState(false);
  const [childLinkRequested, setChildLinkRequested] = useState(false);

  // FSK-18-Gate wie im Familien-Tab (FamilyTab.tsx: !(isFsk18 && loadFsk()?.verified)):
  // Ein verifizierter Erwachsener (FSK 18) darf sich nicht über einen Kind-Link-QR
  // selbst zum Kind/FSK 0 herabstufen. Spiegelt die Sperre des Eltern-Scanners.
  // 1353c: Der TRAGENDE Riegel steht seitdem am Server (`/child-link` weist ein
  // bestätigtes Erwachsenen-Konto mit `child_is_adult` ab); dies hier ist die
  // Höflichkeit davor — eine Stufe, die in der Oberfläche entscheidet, ist keine
  // Regel (FSK-Regel 2, dahinter **S17**).
  const childLinkBlocked = (() => {
    const fsk = loadFsk();
    return !!(fsk?.verified && fsk.level >= 18);
  })();

  // 1353e: Ab Stufe 12 bestimmt das Kind selbst (987/987k) — die Verknüpfung
  // nimmt ihm seine Stufe nicht mehr (1353c) und es löst sie selbst wieder. Der
  // Bestätigungs-Text muss darum in beiden Fällen die WAHRHEIT sagen.
  // 2943cx: the stricter of the stored level and the last server answer (D8).
  const childLinkSelfDetermined = loadFskLevel() >= SELF_DETERMINATION_FSK;

  /**
   * 1589 (Aras, aus 1595): Wer muss bestätigen — als NAME, nie als Kennung.
   *
   * Hier stand die rohe Geräte-Kennung im Satz: „54asd6f54asd… muss die
   * Verknüpfung auf seinem Gerät bestätigen". Aras dazu: „wieso immer wieder
   * muss es angezeigt, verstehe ich es nicht." Er hat recht — eine Kennung sagt
   * keinem Menschen, WER da bestätigen muss, und damit erfüllt der Hinweis
   * **P14** nicht: er benennt den Auflöser nicht.
   *
   * `guardianName` ist dieselbe Kaskade wie beim Sperr-Hinweis (1588): eigener
   * Spitzname, Kontakt/Profil, notfalls die AL-ID — die rohe Kennung kommt dort
   * nie heraus, sie liefert stattdessen `null` (439k).
   *
   * **Und `null` ist hier der Normalfall, nicht die Ausnahme.** Wer einen
   * fremden Code scannt, hat den Menschen dahinter meist noch nicht als
   * Kontakt; es gibt schlicht keinen Namen. Dann wird nicht die Kennung
   * schöner formatiert, sondern der Satz kommt ohne Bezeichner aus und
   * beschreibt den Menschen über das, was gerade passiert ist — er hat den
   * Code gezeigt, den das Kind gescannt hat. Das ist die Auskunft, die das
   * Kind wiedererkennt.
   *
   * **Die Verwalter-Liste bleibt hier bewusst LEER.** `guardianName` hat einen
   * dritten Anlauf: gibt es genau einen Verwalter, war er es. Für einen
   * Sperr-Hinweis stimmt das; hier wäre es falsch — der gescannte Mensch ist
   * per Definition noch KEIN Verwalter. Ein Kind, das seinen zweiten Verwalter
   * hinzufügt, bekäme sonst den Namen des ersten zu sehen, und ein falscher
   * Name ist schlimmer als gar keiner (**A17**).
   */
  const scannedParentName = scanResult?.type === "child-link"
    ? guardianName(scanResult.parentId, [])
    : null;

  const handleLinkParent = async () => {
    if (!identity || scanResult?.type !== "child-link" || childLinking) return;
    if (childLinkBlocked) {
      setScanError(t('qrScreen.childLinkFsk18Blocked'));
      return;
    }
    if (scanResult.parentId === identity.deviceId) {
      setScanError(t('qrScreen.childLinkSelf'));
      return;
    }
    setChildLinking(true);
    setScanError("");
    try {
      // 1353d: Der Scan legt die Verknüpfung NICHT mehr an — er bittet darum.
      // Wirksam wird sie erst, wenn der Verwalter sie auf seinem Gerät bestätigt
      // (er unterschreibt dann selbst). Bis dahin ändert sich am Konto nichts:
      // kein Kind-Status, keine FSK-Änderung. Die Bitte wartet lokal und geht
      // raus, sobald der Verwalter erreichbar ist (`child-link-pending.ts`).
      const res = await requestGuardianLink(identity, scanResult.parentId, scanResult.ticket);
      if (!res.ok) {
        setScanError(t('qrScreen.childLinkSignError'));
        return;
      }
      setChildLinkRequested(true);
    } finally {
      setChildLinking(false);
    }
  };

  // 2948f: Kopieren aus einer Scan-Karte meldet, was wirklich geschah —
  // gleiche Linie wie `copy()` im Geld-Schirm (Card 9.4). `writeText` ist ein
  // Versprechen; verweigert lehnt es ab, im unsicheren Kontext fehlt es ganz.
  // Vorher kam weder ein Fehler noch ein „Kopiert".
  const [scanCopy, setScanCopy] = useState<"ok" | "failed" | null>(null);
  const scanCopyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (scanCopyTimer.current) clearTimeout(scanCopyTimer.current);
  }, []);
  const copyFromScan = async (value: string) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }
    setScanCopy(ok ? "ok" : "failed");
    if (scanCopyTimer.current) clearTimeout(scanCopyTimer.current);
    scanCopyTimer.current = setTimeout(() => setScanCopy(null), ok ? 2000 : 6000);
  };
  const scanCopyStatus = (
    <p className="sr-only" role="status" aria-live="polite">
      {scanCopy === "ok" ? t('money.copied') : scanCopy === "failed" ? t('money.copyFailed') : ""}
    </p>
  );
  const scanCopyFailedLine = scanCopy === "failed" && (
    <p className="text-xs text-fg-muted leading-relaxed">{t('money.copyFailed')}</p>
  );

  const resetScan = () => {
    if (scanCopyTimer.current) clearTimeout(scanCopyTimer.current);
    setScanCopy(null);
    setScanResult(null);
    setScanError("");
    setContactAdded(false);
    setGuardianAsked(false);
    setThemeApplied(false);
    setContactPairingWarning("");
    setChildLinkRequested(false);
    setDeviceCoupleState("idle");
    startScanner();
  };

  /**
   * 1349g: Ein gescanntes Erscheinungsbild übernehmen. Rein lokal — es wandern
   * nur Einstellungen mit, kein Bild, kein Name (`settings.themeSharePrivacy`).
   * Darum hängt der Weg auch NICHT an „Links erlauben": es geht nichts nach
   * draußen, und der Code wäre für ein Kind mit Link-Sperre sonst unerreichbar.
   */
  const handleApplyTheme = () => {
    if (scanResult?.type !== "theme") return;
    applyTheme(scanResult.config);
    saveTheme(scanResult.config);
    setThemeApplied(true);
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('qrScreen.title')}
        onBack={() => { stopScanner(); onBack(); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={() => { /* schon hier */ }}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      {/* Mode Switcher — Tabs-Komponente aus 1356.
          1057d: Unter FSK 12 gibt es nur das Scannen — dann steht hier gar keine
          Reiter-Leiste (ein einzelner Reiter wäre eine Auswahl ohne Wahl). */}
      {!myCodeBlocked && (
      <div className={`${SCREEN_EDGE} pt-4`}>
        <Tabs<"display" | "scan">
          value={mode}
          onChange={(v) => { if (v === "display") { stopScanner(); } setMode(v); }}
          ariaLabel={t('qrScreen.title')}
          options={[
            { value: "display", label: t('qrScreen.myCode') },
            { value: "scan", label: t('qrScreen.scan') },
          ]}
          className="bg-surface"
        />
      </div>
      )}

      <div className={`flex-1 flex flex-col items-center py-6 ${SCREEN_EDGE} overflow-y-auto`}>

        {/* ── DISPLAY MODE — gestaffelte Aufklapp-Boxen (599d) ── */}
        {mode === "display" && !myCodeBlocked && (
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="w-full max-w-xl mx-auto space-y-3"
          >
            {/* Box 1 — derselbe Kurzcode als QR. Der Kommentar sagte hier bis
                zuletzt „voller Kontakt-Payload, ohne Server" und widersprach damit
                dem Kommentar zehn Zeilen tiefer: seit 599f traegt der QR NUR den
                6-Zeichen-Kurzcode, und Scannen loest ihn ueber `GET /code/:c` ein —
                genau wie ein durchgesagter Code. Die zwei Boxen sind zwei
                SITUATIONEN (Person steht vor dir / ihr telefoniert), nicht zwei
                technische Wege; die Texte sagen das seit dem Befund des Testers
                auch so (S7 — ein Versprechen ohne Beweis ist Werbung). */}
            <CollapsibleSection
              variant="card"
              title={t('qrScreen.qrBoxTitle')}
              subtitle={t('qrScreen.qrBoxDesc')}
              leading={<SectionTile icon={QrCode} tone="blue" />}
              isOpen={openBox === "qr"}
              onToggle={() => setOpenBox(b => (b === "qr" ? null : "qr"))}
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
                  {shortCodeExpired ? t('qrScreen.expired') : t('qrScreen.validFor', { time: formatTime(Math.ceil(shortCodeMs / 1000)) })}
                </div>
                <div role="status" aria-live="polite" className="sr-only">
                  {shortCodeExpired ? t('qrScreen.codeExpired') : ""}
                </div>

                {/* QR Code (599f) — trägt NUR den gestempelten 6-Zeichen-Kurzcode
                    (AG1c:<code>, winzige Datenmenge → großer, zuverlässig scannbarer
                    Code). Scannen löst ihn wie einen getippten Kurzcode über den Server
                    ein. Gemeinsamer Baustein (582c, QrCodeTile). */}
                <div className="relative group">
                  {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt erst
                      nach dem Registrieren, sonst bliebe er beim Erscheinen stumm. */}
                  <LiveRegion tone="assertive">
                  {!shortCodeLoading && shortCodeError ? (
                    /*
                      1172m: Fehler-Text in FESTEM Dunkelrot, nicht in der
                      Gefahr-Rolle. Die Flaeche darunter ist fest weiss (ein QR
                      braucht weissen Grund, 0.1.19) und kippt nicht mit dem
                      Theme — die Schrift darauf darf es dann auch nicht.
                      `text-danger` ist im Dunkel-Modus hell und stand damit auf
                      Weiss bei 2,68 : 1 (R5). Genau derselbe Gedanke wie bei der
                      Warte-Kachel darunter, deren Kommentar ihn schon nannte;
                      hier war er nur nie angewendet. Fest weisse Flaeche =>
                      feste Schrift, wie auf den Palette-Kacheln (0.1.2).
                    */
                    <div /* rollen-umbau: nicht anfassen — QR braucht weissen Grund (0.1.19) */ className="bg-white p-6 rounded-3xl shadow-2xl mb-6 w-full max-w-[280px] aspect-square flex items-center justify-center text-red-700 text-sm text-center px-4">
                      {shortCodeError}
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
                    // weiss wie QrCodeTile (0.1.19) — ein QR-Code braucht weissen
                    // Grund zum Scannen, die Kachel darf also NICHT mit dem Theme
                    // kippen. Darum auch die Schrift theme-unabhängig dunkel: eine
                    // Text-Rolle wäre im Dunkel-Modus hell und damit auf Weiss
                    // unlesbar (text-gray-400 lag hier bei 2,6:1).
                    //
                    // 1172m: …und genau das stand hier trotzdem. `text-fg-muted`
                    // IST eine Text-Rolle und kippt mit dem Theme — der Kommentar
                    // sagte das Richtige, die Klasse tat das Gegenteil.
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

                {/* Name + ID. 961: Wer keinen Namen gesetzt hat, bekommt hier
                    KEINE leere Überschrift — die AL-ID ist dann das, was ihn
                    ausweist (früher stand oben die Geräte-Kennung).

                    1056u: Und genau das ist der Anstoß. Seit 1056m ist der Name
                    keine Schranke mehr beim Erst-Start — er kann also fehlen.
                    Ticket #89 sagt, warum das trotzdem zählt: „der Betroffene
                    merkt es selbst nie — bei IHM steht sein Name nirgends im
                    Weg." Hier steht er im Weg: auf dem Bildschirm, den er einem
                    anderen Menschen hinhält. Statt eines Hinweis-Satzes („trag
                    mal einen Namen ein" — wieder Text, den Aras gerade
                    rausgeworfen hat) zeigt die Zeile schlicht den ZUSTAND: was
                    das Gegenüber sieht. Steht dort eine Nummer statt eines
                    Namens, versteht das jeder ohne Erklärung. Der Stift daneben
                    ist der Weg ins Profil, mehr braucht es nicht. */}
                {displayName ? (
                  <>
                    <h2 className="text-2xl font-bold mb-1 text-center text-fg">{displayName}</h2>
                    {/* 1100e: bis zu 35 Zeichen — ohne `break-all` quillt die ID
                        aus der Pille heraus, denn eine AL-ID hat keine Stelle, an
                        der sie von selbst umbräche. */}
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
                    {/* Was das Gegenüber WIRKLICH sieht: die AL-ID.
                        1101a: Solange sie noch nicht vergeben ist (Konto war nie
                        online), stand hier die Geräte-ID. Die ist intern und
                        steht nirgends mehr in der Oberfläche — jetzt bleibt es
                        beim Hinweis, dass die Kennung noch kommt. */}
                    {/* 1100e: wie oben — lange AL-ID umbrechen lassen, und der
                        Stift daneben darf dabei nicht zusammengedrückt werden. */}
                    <span className="min-w-0 break-all text-start font-mono tracking-wider text-lg">
                      {displayId || t('profile.idPending')}
                    </span>
                    <Pencil size={18} className="shrink-0" aria-hidden="true" />
                  </button>
                )}

                <p className="text-fg-muted text-center text-sm leading-relaxed mb-6 px-2">
                  {t('qrScreen.scanHint')} <br />
                  {/* 1172m: `opacity-60` ist raus. `text-fg-muted` ist ohnehin
                      die leiseste Text-Rolle und genau so gemessen, dass sie
                      WCAG-AA gerade noch haelt (0.1.2) — jede zusaetzliche
                      Deckkraft darunter reisst sie. Gemessen waren es 2,85 : 1
                      bei 12 px. Leiser wird die Zeile ueber den Schriftgrad,
                      nicht ueber Durchsichtigkeit. */}
                  <span className="text-xs">{t('qrScreen.autoRenew')}</span>
                </p>

                {/* 1349e: Teilen und Herunterladen erst ab 12
                    (`contact:code-show`). Beide erzeugen etwas, das den Raum
                    verlaesst — einen Link und ein Bild, die beliebig
                    weiterwandern. Genau das ist der offene Weg zu Fremden, den
                    der Katalog bei 12 haelt; das BILD auf dem eigenen Schirm
                    ist es nicht und bleibt darum daneben stehen. Ausgeblendet,
                    nicht abgeblendet (Katalog-Regel 1). */}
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
                    onClick={handleDownload}
                    disabled={shortCodeExpired}
                    className="self-center border border-line active:scale-95"
                    title={t('qrScreen.saveAsImage')}
                    aria-label={t('qrScreen.saveAsImage')}
                  >
                    <Download size={20} aria-hidden="true" />
                  </Button>
                </div>
                )}
              </div>
            </CollapsibleSection>

            {/* Box 2 — derselbe Kurzcode zum Vorlesen am Telefon (siehe Box 1).
                1349e: erst ab 12. Sechs Zeichen, die man vorliest, sind der
                weiterreichbare Code — wer sie hoert, war nicht dabei. Die Box
                faellt darunter ganz weg statt gesperrt dazustehen
                (Katalog-Regel 1); der QR darueber bleibt. */}
            {!shareableBlocked && (
            <CollapsibleSection
              variant="card"
              title={t('qrScreen.shortCodeBoxTitle')}
              subtitle={t('qrScreen.shortCodeBoxDesc')}
              leading={<SectionTile icon={Hash} tone="cyan" />}
              isOpen={openBox === "shortcode"}
              onToggle={() => setOpenBox(b => (b === "shortcode" ? null : "shortcode"))}
            >
              <div className="p-4 space-y-4">
                {/* Timer (Kurzcode) */}
                <div role="timer" className={`flex items-center justify-center gap-1.5 text-xs font-medium ${
                  shortCodeExpired ? "text-danger" : shortCodeMs < 60_000 ? "text-warning" : "text-fg-muted"
                }`}>
                  <Clock size={12} aria-hidden="true" />
                  <span>{shortCodeExpired ? t('addContact.expired') : t('qrScreen.validFor', { time: formatTime(Math.ceil(shortCodeMs / 1000)) })}</span>
                </div>
                <div role="status" aria-live="polite" className="sr-only">
                  {shortCodeExpired ? t('qrScreen.codeExpired') : ""}
                </div>

                {/* Kurzcode */}
                {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt erst
                    nach dem Registrieren, sonst bliebe er beim Erscheinen stumm. */}
                <LiveRegion tone="assertive">
                  {!shortCodeLoading && shortCodeError && (
                    <p className="text-sm text-danger text-center">{shortCodeError}</p>
                  )}
                </LiveRegion>
                {shortCodeLoading ? (
                  <div className="flex justify-center py-3">
                    <Loader2 size={22} className="text-accent animate-spin" aria-hidden="true" />
                  </div>
                ) : shortCodeError ? null : shortCode ? (
                  // Baustein 0.1.70: der Kontakt-Kurzcode wird verschickt und
                  // durchgesagt — darum mit Kopieren; abgelaufen → `dimmed`.
                  <CodeReadout
                    value={shortCode}
                    ariaLabel={t('qrScreen.shortCodeBoxTitle')}
                    copy
                    dimmed={shortCodeExpired}
                  />
                ) : null}

                <p className="text-xs text-fg-muted text-center">{t('addContact.singleUse')}</p>

                <Button
                  variant="ghost"
                  onClick={generateShortCode}
                  disabled={shortCodeLoading}
                  block
                  className="text-fg-muted hover:bg-surface rounded-xl font-normal"
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {t('addContact.generateNewCodes')}
                </Button>
              </div>
            </CollapsibleSection>
            )}
          </motion.div>
        )}

        {/* ── SCAN MODE ── */}
        {mode === "scan" && (
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            className="w-full h-full flex flex-col items-center"
          >
            {/* Scanner viewport */}
            {!scanResult && (
              <>
                {/* bg-black bleibt: das ist die Flaeche, auf der das Kamerabild
                    laeuft — Inhalt, keine Theme-Flaeche (0.1.27). */}
                <div
                  id="qr-scan-region"
                  ref={scanContainerRef}
                  className="w-full max-w-[320px] aspect-square rounded-3xl overflow-hidden border border-line mt-4 bg-black"
                />
                {/* Ansage-Bereich steht mit dem Kamera-Bild schon da (0.1.64): der Fehler
                    kommt, während man vor der Kamera bleibt — sonst stumm. */}
                <LiveRegion tone="assertive">
                  {(scanError || cameraError) && (
                    <p className="text-danger text-sm mt-4 text-center">{scanError || cameraError}</p>
                  )}
                </LiveRegion>
                {!scanning && !scanError && !cameraError && (
                  <Button onClick={startScanner} size="lg" className="mt-4">
                    <Camera size={20} aria-hidden="true" />
                    {t('qrScreen.startCamera')}
                  </Button>
                )}
                <p className="text-fg-muted text-center text-sm mt-6 max-w-xs">
                  {t('qrScreen.pointCamera')}
                </p>
              </>
            )}

            {/* ── Scan Result ── */}
            <AnimatePresence>
              {scanResult && (
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="w-full max-w-sm mt-4 space-y-4"
                >
                  {/* Ansage-Bereich für die Karten, die NACH einem Tippen an die Stelle der
                      Frage-Karte treten (0.1.64) — die Ergebnis-Ansicht bleibt dabei stehen,
                      also muss der Rahmen schon da sein. Es ist immer nur eine davon sichtbar;
                      der Rahmen steht darum oben: leer am Ende der `space-y-4`-Liste gäbe er
                      der Karte davor einen Abstand nach unten (Tailwind v4). */}
                  <LiveRegion tone="polite">
                    {/* Gerät gekoppelt — Erfolg */}
                    {scanResult.type === "device" && deviceCoupleState === "sent" && (
                      <div className="bg-accent-soft border border-accent/30 rounded-2xl p-5 text-center space-y-3">
                        <div className="w-16 h-16 rounded-full bg-accent-soft flex items-center justify-center mx-auto">
                          <Check size={28} className="text-accent" aria-hidden="true" />
                        </div>
                        <div className="font-bold text-lg text-accent">{t('qrScreen.deviceCoupled')}</div>
                        <div className="text-sm text-fg-muted">{t('qrScreen.deviceCoupledDesc')}</div>
                        <Button variant="secondary" size="sm" onClick={resetScan} className="mt-2 border border-line">
                          {t('qrScreen.scanAnother')}
                        </Button>
                      </div>
                    )}

                    {/* 582i: Anker abgeschickt, aber das neue Gerät hat sich nicht
                        gemeldet — vermutlich offline. KEIN falscher Erfolg. */}
                    {scanResult.type === "device" && deviceCoupleState === "unconfirmed" && (
                      <div className="bg-warning-soft border border-warning/30 rounded-2xl p-5 text-center space-y-3">
                        <div className="w-16 h-16 rounded-full bg-warning-soft flex items-center justify-center mx-auto">
                          <Smartphone size={28} className="text-warning" aria-hidden="true" />
                        </div>
                        <div className="font-bold text-lg text-warning">{t('qrScreen.deviceCoupleUnconfirmed')}</div>
                        <div className="text-sm text-fg-muted">{t('qrScreen.deviceCoupleUnconfirmedDesc')}</div>
                        <Button variant="secondary" size="sm" onClick={resetScan} className="mt-2 border border-line">
                          {t('qrScreen.scanAnother')}
                        </Button>
                      </div>
                    )}

                    {scanResult.type === "contact" && guardianAsked && (
                      <div className="bg-icon-pink-soft border border-icon-pink/30 rounded-2xl p-5 text-center space-y-3">
                        <div className="w-16 h-16 rounded-full bg-icon-pink-soft flex items-center justify-center mx-auto">
                          <ShieldCheck size={28} className="text-icon-pink" aria-hidden="true" />
                        </div>
                        <div className="font-bold text-lg text-icon-pink">{t('childLock.contactAskedTitle')}</div>
                        <div className="text-sm text-fg-muted">{resolveContactRequestName({ deviceId: scanResult.payload.deviceId, displayName: scanResult.payload.displayName })}</div>
                        <p className="text-sm text-fg-muted leading-relaxed">{t('childLock.contactAskedDesc')}</p>
                        <Button variant="secondary" size="sm" onClick={resetScan} className="mt-2 border border-line">
                          {t('qrScreen.scanAnother')}
                        </Button>
                      </div>
                    )}

                    {/* Contact added success */}
                    {scanResult.type === "contact" && contactAdded && (
                      <div className="bg-accent-soft border border-accent/30 rounded-2xl p-5 text-center space-y-3">
                        <div className="w-16 h-16 rounded-full bg-accent-soft flex items-center justify-center mx-auto">
                          <UserPlus size={28} className="text-accent" />
                        </div>
                        <div className="font-bold text-lg text-accent">{t('addContact.contactAdded')}</div>
                        <div className="text-sm text-fg-muted">{resolveContactRequestName({ deviceId: scanResult.payload.deviceId, displayName: scanResult.payload.displayName })}</div>
                        {contactPairingWarning && (
                          // Kommt oft erst NACH der Karte (Sym-Pairing antwortet später); der
                          // stehende Rahmen oben sagt auch das Nachrücken an — keine zweite Region.
                          <div
                            className="flex items-start gap-2 bg-warning-soft border border-warning/30 rounded-xl px-4 py-3 text-start"
                          >
                            <Smartphone size={16} className="text-warning mt-0.5 shrink-0" aria-hidden="true" />
                            <span className="text-xs text-warning">{contactPairingWarning}</span>
                          </div>
                        )}
                        <Button variant="secondary" size="sm" onClick={resetScan} className="mt-2 border border-line">
                          {t('qrScreen.scanAnother')}
                        </Button>
                      </div>
                    )}

                    {/* Child link — die Bitte ist raus, jetzt ist der Verwalter dran.
                        1353d: Kein „fertig" mehr an dieser Stelle — verknüpft ist
                        erst, wenn der Verwalter bestätigt hat. Was fehlt und wer es
                        auflösen kann, steht darum hier (**P14**). */}
                    {scanResult.type === "child-link" && childLinkRequested && (
                      <div className="bg-icon-pink-soft border border-icon-pink/30 rounded-2xl p-5 text-center space-y-3">
                        <div className="w-16 h-16 rounded-full bg-icon-pink-soft flex items-center justify-center mx-auto">
                          <Hourglass size={28} className="text-icon-pink" aria-hidden="true" />
                        </div>
                        <div className="font-bold text-lg">{t('qrScreen.childLinkPending')}</div>
                        <div className="text-sm text-fg-muted">
                          {scannedParentName
                            ? t('qrScreen.childLinkPendingDesc', { name: scannedParentName })
                            : t('qrScreen.childLinkPendingDescNoName')}
                        </div>
                        <Button variant="secondary" size="sm" onClick={resetScan} className="mt-2 border border-line">
                          {t('qrScreen.scanAnother')}
                        </Button>
                      </div>
                    )}
                  </LiveRegion>

                  {/* Gerät koppeln (582e) — neues Gerät tritt diesem Konto bei */}
                  {/* 1951b: Das neue Gerät wartet auf den Verwalter — der Grund steht hier.
                      Nach dem Ja führt derselbe Scan weiter: der Server sagt dann Ja. */}
                  {scanResult.type === "device" && deviceCoupleState === "held" && (
                    <SettingsCard padding="lg" className="space-y-3">
                      <p className="text-sm text-fg" role="status">
                        {deviceHeldName
                          ? t("deviceHold.scanHeld", { name: deviceHeldName })
                          : t("deviceHold.scanHeldNoName")}
                      </p>
                      <Button variant="secondary" size="sm" onClick={resetScan} className="border border-line">
                        {t('qrScreen.scanAnother')}
                      </Button>
                    </SettingsCard>
                  )}

                  {scanResult.type === "device" && deviceCoupleState !== "sent" && deviceCoupleState !== "unconfirmed" && deviceCoupleState !== "held" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-4">
                        {/* Voll-deckende Palette-Kachel → weisse Aufschrift (0.1.2).
                            Der Glyph erbt sie; ein eigenes `text-fg` sass hier dunkel
                            auf dem festen Mittelton. */}
                        <div className="w-14 h-14 rounded-2xl bg-icon-teal-solid text-white flex items-center justify-center">
                          <Smartphone size={26} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-lg">{t('qrScreen.deviceDetected')}</div>
                          <div className="text-sm text-fg-muted">{t('qrScreen.deviceCoupleQuestion')}</div>
                        </div>
                      </div>
                      {/* Stehende Hülle, damit die Ansage-Bereiche darin schon vor dem
                          Tippen auf „Koppeln" da sind (0.1.64) — sonst blieben „Sende…"
                          und der Fehler stumm. Der Fehler-Rahmen sitzt IN der Hülle statt
                          als letztes Kind der `space-y-4`-Karte: leer gäbe er sonst dem
                          Kind davor einen Abstand nach unten (Tailwind v4: margin-block-end). */}
                      <div>
                      <div className="space-y-3">
                      {deviceCoupleState === "sending" && deviceShownCode && (
                        // 1301ab: Baustein 0.1.70, wie in AddDeviceByQrCard.
                        <CodeReadout
                          value={deviceShownCode}
                          label={t('settings.deviceAddCodeTitle')}
                          hint={t('settings.deviceAddCodeHint')}
                        />
                      )}
                      <LiveRegion tone="polite">
                        {deviceCoupleState === "sending" && (deviceShownCode ? (
                          <div className="flex items-center justify-center gap-2 py-1 text-fg-muted">
                            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                            <span className="text-sm">{t('settings.deviceAddCodeWaiting')}</span>
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-2 py-3 text-fg-muted">
                            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                            <span className="text-sm">{t('settings.deviceAddSending')}</span>
                          </div>
                        ))}
                      </LiveRegion>
                      {deviceCoupleState !== "sending" && (
                        <div className="flex gap-3">
                          <Button onClick={handleCoupleDevice} className="flex-1">
                            <Smartphone size={18} aria-hidden="true" />
                            {t('qrScreen.deviceCoupleButton')}
                          </Button>
                          <Button
                            variant="secondary"
                            size="icon"
                            onClick={resetScan}
                            className="border border-line"
                            aria-label={t('common.cancel')}
                          >
                            <X size={18} aria-hidden="true" />
                          </Button>
                        </div>
                      )}
                      </div>
                      <LiveRegion tone="assertive" className="mt-4">
                        {scanError && <p className="text-danger text-sm">{scanError}</p>}
                      </LiveRegion>
                      </div>
                    </SettingsCard>
                  )}

                  {/* Contact */}
                  {/* 1349e: Der Scan lief bis zum Server und kam mit einem Nein
                      zurück. Vorher landete genau das bei „Gescannter Inhalt"
                      samt Roh-Text `AG1c:AB2CD3` — als hätte man etwas Fremdes
                      gescannt. Jetzt steht der Grund an der Stelle, an der es
                      nicht ging, und bleibt dort stehen (**P14**). */}
                  {scanResult.type === "contact-failed" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-start gap-3">
                        <AlertCircle size={20} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                        {/* Kein Ansage-Rahmen: die Absage kommt MIT dem Scan-Ergebnis, die ganze
                            Ansicht wechselt von der Kamera zur Karte (0.1.64, kein Nachrücken). */}
                        <p className="text-sm text-fg leading-relaxed" role="alert">
                          {t(
                            scanResult.reason === 'offline' ? 'addContact.connectionError'
                            : scanResult.reason === 'retry-later' ? 'addContact.serverRetryLater'
                            : scanResult.reason === 'in-person-only' ? 'addContact.qrOnlyHint'
                            : scanResult.reason === 'blocked' ? 'verifyWall.socialBlocked'
                            : 'addContact.codeNotFound',
                          )}
                        </p>
                      </div>
                      <Button variant="secondary" size="sm" onClick={resetScan} className="border border-line">
                        {t('qrScreen.scanAnother')}
                      </Button>
                    </SettingsCard>
                  )}

                  {scanResult.type === "contact" && !contactAdded && !guardianAsked && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-4">
                        <div className="w-14 h-14 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-xl font-bold">
                          {(resolveContactRequestName({ deviceId: scanResult.payload.deviceId, displayName: scanResult.payload.displayName })[0] ?? "").toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-lg">{resolveContactRequestName({ deviceId: scanResult.payload.deviceId, displayName: scanResult.payload.displayName })}</div>
                          {/* Aufgabe 439: nur die öffentliche AL-ID zeigen, nie die
                              interne Geräte-ID. Ältere Clients senden keine al_id im
                              QR-Payload — dann Platzhalter statt Geräte-ID.
                              1100e: `break-all`, sonst schiebt eine lange AL-ID die
                              Zeile über den Rand des Blattes. */}
                          {/* 0.1.60: ein gescannter FREMDER — es lädt nichts nach, „AL-ID unbekannt" (P16). */}
                          {/* 2943 (H MED 4): normalised, and marked as what it is —
                              the code's own claim. Nothing binds the AL-ID to the
                              key in the code (the server lookup "which AL-ID has
                              this device?" must not exist, S2), so a code can name
                              any AL-ID; the hint says so instead of vouching. */}
                          {(() => {
                            const scannedAlId = normalizeAlId(scanResult.payload.al_id);
                            return (
                              <>
                                <div className={`text-sm text-fg-muted break-all ${scannedAlId ? 'font-mono' : ''}`}>{scannedAlId ?? t('profile.alIdUnknown')}</div>
                                {scannedAlId && <div className="text-xs text-fg-muted">{t('qrScreen.alIdClaimed')}</div>}
                              </>
                            );
                          })()}
                        </div>
                      </div>
                      {/* 1349e: Der Knopf ist NICHT mehr abgeblendet. Ein Kind
                          unter 12 darf den Menschen vor sich weitergeben — nur
                          eben an seinen Verwalter statt direkt in die eigene
                          Liste. Vorher stand hier ein toter Knopf neben dem
                          Satz „bitte deinen Verwalter", ohne einen Weg, ihn zu
                          bitten; der Verwalter erfuhr nie, wen das Kind meinte.
                          Ein abgeblendeter Knopf an einer Altersbedingung wäre
                          zudem genau das, was Katalog-Regel 1 ausschließt. */}
                      <p className="text-sm text-fg-muted">
                        {t(isChildLocked() ? 'childLock.contactAskQuestion' : 'qrScreen.addContactQuestion')}
                      </p>
                      <div>
                      <div className="flex gap-3">
                        <Button
                          onClick={handleAddContact}
                          className="flex-1"
                        >
                          <UserPlus size={18} />
                          {t(isChildLocked() ? 'childLock.contactAskButton' : 'people.addContact')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="icon"
                          onClick={resetScan}
                          className="border border-line"
                          aria-label={t('common.cancel')}
                        >
                          <X size={18} aria-hidden="true" />
                        </Button>
                      </div>
                      {/* Ansage-Bereich steht mit der Karte schon da (0.1.64): sonst bliebe der
                          Fehler nach „Hinzufügen" stumm. In einer Hülle mit den Knöpfen, damit er
                          leer nicht als letztes `space-y`-Kind Abstand erzeugt. */}
                      <LiveRegion tone="assertive" className="mt-4">
                        {scanError && <p className="text-danger text-sm">{scanError}</p>}
                      </LiveRegion>
                      </div>
                    </SettingsCard>
                  )}

                  {/* Child link — Eltern-Kind-Verknüpfung */}
                  {scanResult.type === "child-link" && !childLinkRequested && (
                    <div className="bg-icon-pink-soft border border-icon-pink/30 rounded-2xl p-5 text-center space-y-3">
                      <div className="w-16 h-16 rounded-full bg-icon-pink-soft flex items-center justify-center mx-auto">
                        <Baby size={28} className="text-icon-pink" />
                      </div>
                      <div className="font-bold text-lg">{t('qrScreen.childLinkDetected')}</div>
                      {childLinkBlocked ? (
                        <div className="bg-icon-pink-soft border border-icon-pink/30 rounded-xl p-3 flex items-start gap-2 text-start">
                          <ShieldCheck size={16} className="text-icon-pink shrink-0 mt-0.5" aria-hidden="true" />
                          <p className="text-xs text-icon-pink leading-relaxed">{t('qrScreen.childLinkFsk18Blocked')}</p>
                        </div>
                      ) : (
                        /* 1353e: Der Text sagt vorher, was danach gilt und wer es
                            wieder auflösen kann (**P14**) — stehend an der Stelle, an
                            der entschieden wird, nicht als Toast (Aras 1138b). Zwei
                            Fassungen, weil sich beides je nach Stufe unterscheidet:
                            unter 12 stellt der Verwalter alles ein und nur er löst
                            wieder, ab 12 bleibt beides beim Kind (987/987k, seit
                            1353c auch beim Verknüpfen). Die Stufe steht NICHT im
                            Text — sie begründet hier keine verborgene Funktion
                            (FSK-Katalog Regel 1). */
                        <div className="text-sm text-fg-muted">
                          {scannedParentName
                            ? t(childLinkSelfDetermined ? 'qrScreen.childLinkConfirmSelfDetermined' : 'qrScreen.childLinkConfirm', { name: scannedParentName })
                            : t(childLinkSelfDetermined ? 'qrScreen.childLinkConfirmSelfDeterminedNoName' : 'qrScreen.childLinkConfirmNoName')}
                        </div>
                      )}
                      <div>
                      <div className="flex gap-3 pt-2">
                        <Button
                          onClick={handleLinkParent}
                          disabled={childLinking || childLinkBlocked}
                          className="flex-1 bg-icon-pink-solid hover:bg-icon-pink-solid focus-visible:ring-icon-pink"
                        >
                          <Baby size={18} />
                          {childLinking ? t('common.loading') : t('qrScreen.childLinkConfirmButton')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="icon"
                          onClick={resetScan}
                          className="border border-line"
                          aria-label={t('common.cancel')}
                        >
                          <X size={18} aria-hidden="true" />
                        </Button>
                      </div>
                      {/* Ansage-Bereich steht mit der Karte schon da (0.1.64): sonst bliebe der
                          Fehler nach „Verknüpfen" stumm. In einer Hülle mit den Knöpfen, damit er
                          leer nicht als letztes `space-y`-Kind Abstand erzeugt. */}
                      <LiveRegion tone="assertive" className="mt-3">
                        {scanError && <p className="text-danger text-sm">{scanError}</p>}
                      </LiveRegion>
                      </div>
                    </div>
                  )}

                  {/* Recovery — bewusst kein Roh-Text, enthält private Schlüssel.
                      Old backup QR from the removed backup tab (577f); kept so its
                      private key is never shown as raw "unknown" content (2942k). */}
                  {scanResult.type === "recovery" && (
                    <div className="bg-warning-soft border border-warning/30 rounded-2xl p-5 text-center space-y-3">
                      <div className="w-16 h-16 rounded-full bg-warning-soft flex items-center justify-center mx-auto">
                        <KeyRound size={28} className="text-warning" />
                      </div>
                      <div className="font-bold text-lg">{t('qrScreen.recoveryDetected')}</div>
                      <div className="text-sm text-fg-muted">{t('qrScreen.oldBackupDesc')}</div>
                      <Button variant="secondary" size="sm" onClick={resetScan} className="mt-2 border border-line">
                        {t('qrScreen.recoveryDismiss')}
                      </Button>
                    </div>
                  )}

                  {/* Space-Einladung (328d) — Beitritt erledigt SpacesScreen */}
                  {scanResult.type === "space-invite" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-4">
                        {/* Weisse Aufschrift auf der Palette-Kachel (0.1.2), siehe oben. */}
                        <div className="w-14 h-14 rounded-2xl bg-icon-violet-solid text-white flex items-center justify-center">
                          <Home size={26} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-lg truncate">{scanResult.spaceName || t('qrScreen.spaceInviteDetected')}</div>
                          <div className="text-sm text-fg-muted">{t('qrScreen.spaceInviteDetected')}</div>
                        </div>
                      </div>
                      <p className="text-sm text-fg-muted">
                        {scanResult.spaceName
                          ? t('qrScreen.spaceInviteConfirm', { name: scanResult.spaceName })
                          : t('qrScreen.spaceInviteConfirmNoName')}
                      </p>
                      <div className="flex gap-3">
                        <Button
                          onClick={() => onJoinSpace?.(scanResult.raw)}
                          className="flex-1"
                        >
                          <Home size={18} aria-hidden="true" />
                          {t('qrScreen.spaceInviteJoin')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="icon"
                          onClick={resetScan}
                          className="border border-line"
                          aria-label={t('common.cancel')}
                        >
                          <X size={18} aria-hidden="true" />
                        </Button>
                      </div>
                    </SettingsCard>
                  )}

                  {/* URL */}
                  {scanResult.type === "link" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl bg-accent-soft flex items-center justify-center">
                          <ExternalLink size={22} className="text-accent" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">{t('qrScreen.linkTitle')}</div>
                          <div className="text-xs text-fg-muted truncate">{scanResult.url}</div>
                        </div>
                      </div>
                      {!linksAllowed && (
                        <p className="text-xs text-fg-muted">{t(linkBlockedHintKey())}</p>
                      )}
                      {linksAllowed && isRisky(scanResult.url) && (
                        <NoticeBox tone="danger" icon={<TriangleAlert size={16} aria-hidden="true" />}>
                          {t('links.riskyScanned')}
                        </NoticeBox>
                      )}
                      {qrWarnOpen && (
                        <LinkSafetyWarningDialog
                          href={scanResult.url}
                          open={qrWarnOpen}
                          onOpenChange={setQrWarnOpen}
                          onConfirm={() => window.open(scanResult.url, "_blank", "noopener,noreferrer")}
                        />
                      )}
                      <div className="flex gap-3">
                        {linksAllowed && (
                          <Button
                            onClick={() => {
                              if (isRisky(scanResult.url)) setQrWarnOpen(true);
                              else window.open(scanResult.url, "_blank", "noopener,noreferrer");
                            }}
                            className="flex-1"
                          >
                            <ExternalLink size={16} />
                            {t('qrScreen.openLink')}
                          </Button>
                        )}
                        {/* Steht der Knopf ALLEIN in der Zeile, fuellt er sie (`flex-1`) — dann
                            ist er kein Icon-Knopf, sondern ein breiter Knopf mit einem
                            Symbol darin. Neben dem Link-Knopf ist er der runde 44er. */}
                        <Button
                          variant="secondary"
                          size={linksAllowed ? "icon" : "md"}
                          onClick={resetScan}
                          className={linksAllowed ? "border border-line" : "flex-1 border border-line"}
                          aria-label={t('common.cancel')}
                        >
                          <X size={18} aria-hidden="true" />
                        </Button>
                      </div>
                    </SettingsCard>
                  )}

                  {/* Unknown */}
                  {/* 1349g — DESIGN-CODE. Er ist eine Web-Adresse
                      (`https://app.aregoland.eu/?theme=AT1…`), damit auch eine
                      fremde Kamera-App etwas damit anfangen kann. Genau darum
                      landete er hier bisher als „Link öffnen": der Browser lud
                      die Seite neu, und erst DANN griff der `?theme=`-Weg. Bei
                      ausgeschaltetem „Links erlauben" gab es gar keinen Knopf,
                      also für ein Kind mit Link-Sperre gar keinen Weg.

                      Jetzt wird er hier erkannt und rein LOKAL übernommen —
                      nichts geht nach draußen, darum hängt er auch nicht an
                      „Links erlauben". Übernommen wird erst auf Tippen: der
                      Scanner benennt die Folge, bevor er sie auslöst. */}
                  {scanResult.type === "theme" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-4">
                        <div className="w-14 h-14 rounded-2xl bg-icon-cyan-solid text-white flex items-center justify-center">
                          <Palette size={26} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-lg">{t('qrScreen.themeDetected')}</div>
                          <div className="text-sm text-fg-muted">{t('settings.themeSharePrivacy')}</div>
                        </div>
                      </div>
                      {/* Ansage-Bereich steht mit der Karte schon da (0.1.64): sonst bliebe
                          „übernommen" nach dem Tippen stumm. */}
                      <LiveRegion tone="polite">
                        {themeApplied && <p className="text-sm text-accent">{t('settings.themeShareApplied')}</p>}
                      </LiveRegion>
                      {!themeApplied && (
                        <p className="text-sm text-fg-muted">{t('qrScreen.themeQuestion')}</p>
                      )}
                      <div className="flex gap-3">
                        {!themeApplied && (
                          <Button onClick={handleApplyTheme} className="flex-1">
                            <Palette size={18} aria-hidden="true" />
                            {t('settings.themeShareApply')}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size={themeApplied ? undefined : "icon"}
                          onClick={resetScan}
                          className={themeApplied ? "flex-1 border border-line" : "border border-line"}
                          aria-label={themeApplied ? undefined : t('common.cancel')}
                        >
                          {themeApplied ? t('qrScreen.scanAnother') : <X size={18} aria-hidden="true" />}
                        </Button>
                      </div>
                    </SettingsCard>
                  )}

                  {/* 1349g — ÜBERWEISUNGS-CODE (GiroCode/EPC). Unsere eigene App
                      zeigte auf unseren EIGENEN Spenden-Code „Gescannter Inhalt"
                      plus elf Zeilen Roh-Text (Befund 1349d). Der Code bleibt
                      ein Bank-Standard (**A13**) — gelesen wird er trotzdem.

                      Was hier NICHT passiert: eine Überweisung. Die löst nur
                      eine Bank-App aus. Wir zeigen, was auf dem Code steht, und
                      machen die Felder kopierbar — mehr wäre ein Versprechen,
                      das wir nicht halten können.

                      Keine Altersstufe, auch nicht für unseren Spenden-Code:
                      wer spenden will, darf es (Aras, 2948g; Card 9.6). */}
                  {scanResult.type === "payment" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-4">
                        <div className="w-14 h-14 rounded-2xl bg-icon-green-solid text-white flex items-center justify-center">
                          <Landmark size={26} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-lg">
                            {t(isOwnDonationIban(scanResult.transfer.iban, DONATION_IBAN)
                              ? 'qrScreen.paymentDonationDetected'
                              : 'qrScreen.paymentDetected')}
                          </div>
                          <div className="text-sm text-fg-muted">{t('qrScreen.paymentDesc')}</div>
                        </div>
                      </div>
                      <dl className="space-y-2 text-sm">
                        {scanResult.transfer.recipient && (
                          <div className="flex gap-2">
                            <dt className="text-fg-muted shrink-0">{t('money.recipientLabel')}</dt>
                            <dd className="min-w-0 break-words text-fg">{scanResult.transfer.recipient}</dd>
                          </div>
                        )}
                        <div className="flex gap-2">
                          <dt className="text-fg-muted shrink-0">{t('money.ibanLabel')}</dt>
                          <dd className="min-w-0 break-all font-mono text-fg">{scanResult.transfer.iban}</dd>
                        </div>
                        {scanResult.transfer.amount && (
                          <div className="flex gap-2">
                            <dt className="text-fg-muted shrink-0">{t('qrScreen.paymentAmount')}</dt>
                            <dd className="min-w-0 break-words text-fg">{scanResult.transfer.amount}</dd>
                          </div>
                        )}
                        {scanResult.transfer.purpose && (
                          <div className="flex gap-2">
                            <dt className="text-fg-muted shrink-0">{t('money.purposeLabel')}</dt>
                            <dd className="min-w-0 break-words text-fg">{scanResult.transfer.purpose}</dd>
                          </div>
                        )}
                      </dl>
                      {scanCopyStatus}
                      {scanCopyFailedLine}
                      <div className="flex gap-3">
                        <Button
                          variant="secondary"
                          onClick={() => { void copyFromScan(scanResult.transfer.iban); }}
                          className="flex-1 border border-line"
                        >
                          {scanCopy === "ok" ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
                          {scanCopy === "ok" ? t('money.copied') : t('money.copyIbanAria')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="icon"
                          onClick={resetScan}
                          className="border border-line"
                          aria-label={t('common.cancel')}
                        >
                          <X size={18} aria-hidden="true" />
                        </Button>
                      </div>
                    </SettingsCard>
                  )}

                  {/* 597: Ein 2FA-Code trägt seinen Schlüssel — der Inhalt wird hier
                      nie gezeigt und nie kopiert, nur benannt. Gespeichert wird er im
                      Tresor über dessen eigenen Scanner. */}
                  {scanResult.type === "otp" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl bg-accent-soft flex items-center justify-center">
                          <ShieldCheck size={22} className="text-accent" aria-hidden="true" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">{t('qrScreen.otpTitle')}</div>
                          <div className="text-xs text-fg-muted">{t('qrScreen.otpHint')}</div>
                        </div>
                      </div>
                      <Button variant="secondary" block onClick={resetScan} className="border border-line">
                        {t('common.close')}
                      </Button>
                    </SettingsCard>
                  )}

                  {/* 597am: eine Browser-Erweiterung wird nur unter „Deine Geräte" gekoppelt —
                      dort bekommt sie den Tresor und sonst nichts. */}
                  {scanResult.type === "vault-device" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-xl bg-accent-soft flex items-center justify-center">
                          <ShieldCheck size={22} className="text-accent" aria-hidden="true" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">{t('qrScreen.vaultDeviceTitle')}</div>
                          <div className="text-xs text-fg-muted">{t('qrScreen.vaultDeviceHint')}</div>
                        </div>
                      </div>
                      <Button variant="secondary" block onClick={resetScan} className="border border-line">
                        {t('common.close')}
                      </Button>
                    </SettingsCard>
                  )}

                  {scanResult.type === "unknown" && (
                    <SettingsCard padding="lg" className="space-y-4">
                      <div className="flex items-center gap-3 mb-2">
                        <div className="w-12 h-12 rounded-xl bg-surface-2 flex items-center justify-center">
                          <FileText size={22} className="text-fg-muted" />
                        </div>
                        <div className="font-medium">{t('qrScreen.scannedContent')}</div>
                      </div>
                      <div className="bg-background rounded-xl p-3 text-sm text-fg-muted font-mono break-all max-h-40 overflow-y-auto">
                        {scanResult.raw}
                      </div>
                      {scanCopyStatus}
                      {scanCopyFailedLine}
                      <div className="flex gap-3">
                        <Button
                          variant="secondary"
                          onClick={() => { void copyFromScan(scanResult.raw); }}
                          className="flex-1 border border-line"
                        >
                          {scanCopy === "ok" && <Check size={18} aria-hidden="true" />}
                          {scanCopy === "ok" ? t('money.copied') : t('common.copy')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="icon"
                          onClick={resetScan}
                          className="border border-line"
                          aria-label={t('common.cancel')}
                        >
                          <X size={18} aria-hidden="true" />
                        </Button>
                      </div>
                    </SettingsCard>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </div>
    </div>
  );
}
