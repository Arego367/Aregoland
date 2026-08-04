import { useState, useRef, useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ShieldCheck, Users, Camera, X, ArrowLeft, Sparkles, ChevronRight, Smartphone, Loader2, ScrollText, Check, LifeBuoy } from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import QrCodeTile from "./QrCodeTile";
import {
  loadIdentity,
  getEudiHash,
  generateEudiHashCandidate,
  registerEudiHash,
  decodeChildLinkPayload,
  recoverByEudiHash,
  addThisDeviceToEudi,
  defaultDeviceName,
  setOwnDisplayName,
} from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import { ensureAccountSecret, setAccountSecret } from "@/app/auth/account-secret";
import { upgradeFskViaEudi, linkToGuardian } from "@/app/lib/fsk-actions";
import { childLinkErrorMessage } from "@/app/lib/child-link-error";
import {
  buildDeviceAddQrPayload,
  decodeReceivedAccountAnchor,
  sendAccountAnchorAck,
  DEVICE_ADD_ANCHOR_EVENT,
} from "@/app/lib/device-pairing";
import { markDeviceNeedsInitialSnapshot } from "@/app/lib/device-sync";
import { addGuardianAnchor } from "@/app/lib/guardian-anchors";
import { confirmThisDeviceWithLocalProof } from "@/app/auth/device-trust";
// 867 — Tür D: Konto zurückholen per EUDI (ohne Bestandsgerät).
import {
  isSelfEudiProofValue, normalizeEudiProofValue, setLocalEudiProof, type EudiProof,
} from "@/app/auth/eudi-recovery";
import { recoverAccountFromNest, recordRecoveredDeposit } from "@/app/lib/nest/nest-recovery";
import { getNestByteTransport, normalizeNestEndpointUrl } from "@/app/lib/nest/nest-byte-transport";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import PrivacyPolicy from "./PrivacyPolicy";
import { hasPrivacyConsent, recordPrivacyConsent } from "@/app/lib/privacy-consent";

/**
 * Türen-Onboarding (Aufgabe 441h).
 *
 * Erster Eindruck der App: freundlich verpackt, keine Schranke-Optik. Drei Wege
 * führen aus dem unbestätigten Zustand (verified=false):
 *  - Tür A „Eigenes Konto einrichten" → Name + Alter (ab 6; auch ein Kind darf
 *    das allein). Setzt `verified=true` und die FSK-Stufe. In der Testphase ist
 *    das Alter Selbstauskunft; der echte Wallet-Bind kommt zum Live-Gang.
 *  - Tür B „Dieses Gerät gehört einem Kind" → Verwalter-Anbinden (QR vom Eltern-
 *    Gerät scannen). Koppelt das Gerät an einen Verwalter; die Stufe setzt danach
 *    der Verwalter.
 *  - Tür C „Dieses Gerät zu meinem Konto hinzufügen" → Geräte-Kopplung; Name und
 *    Stufe kommen mit dem Konto mit, darum fragt diese Tür nichts davon ab.
 *  - Tür D „Konto zurückholen" (867) → für den, dessen EINZIGES Gerät weg ist.
 *    Ohne sie endete jeder Geräte-Verlust hier: die App würfelte still eine neue
 *    Identität, und alles Alte blieb unerreichbar verschlossen. Tür C hilft da
 *    nicht — sie braucht ein Bestandsgerät zum Scannen. Diese Tür braucht nur den
 *    EUDI-Nachweis und die Adresse des eigenen Nests: von dort kommt der
 *    verschlossene Tresor mit Konto-Anker + Konto-Geheimnis, den nur der
 *    Nachweis öffnet. Danach ist dieses Gerät ein vollwertiges Konto-Gerät und
 *    zieht sich den Rest wie jedes frisch gekoppelte.
 *
 * 896 — Warum der NAME in Tür A steht: die Identität entsteht beim ersten Start
 * still (App.tsx: `createIdentity("")`) und fällt für den Anzeigenamen auf die
 * Geräte-ID zurück. Danach fragte nirgends jemand nach einem Namen. Wer nicht von
 * selbst in „Mein Konto" ging, hieß bei jedem Kontakt wie eine Hex-Kennung —
 * Support-Ticket #89 („Eingeladene Mitglieder werden nach Geräte ID angezeigt").
 *
 * Wird in App.tsx VOR der App gerendert, solange ein Konto weder verifiziert noch
 * an einen Verwalter gekoppelt ist. `onComplete()` schließt das Onboarding, sobald
 * eine Tür durch ist.
 *
 * Datenschutz-Zustimmung (Aufgabe 535h, DSGVO-Befund 2): Bevor irgendeine Tür
 * gewählt werden kann, muss der Nutzer (bzw. beim Kind das koppelnde Elternteil)
 * die Datenschutzerklärung lesen können und aktiv bestätigen, dass er ihr zustimmt.
 * Die Zustimmung wird rein lokal festgehalten (`privacy-consent.ts`), nie zum
 * Server geschickt. Ist sie schon erteilt, wird das Tor übersprungen.
 */
interface Props {
  onComplete: () => void;
}

type Mode = "choice" | "eudi" | "guardian" | "device" | "recover";

// EUDI-Stufen, die ein Mensch beim ersten Start selbst über die Wallet bestätigt.
const EUDI_LEVELS = [6, 12, 16, 18] as const;

export default function OnboardingScreen({ onComplete }: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("choice");

  // ── Datenschutz-Tor (535h) ───────────────────────────────────────────────────
  // Vor der Tür-Wahl: Datenschutzerklärung lesbar + aktive Zustimmung. Liegt sie
  // lokal schon vor, ist das Tor offen. Die Zustimmung verlässt das Gerät nie.
  const [consentGiven, setConsentGiven] = useState(() => hasPrivacyConsent());
  const [consentChecked, setConsentChecked] = useState(false);
  const [showPolicy, setShowPolicy] = useState(false);

  const acceptConsent = useCallback(() => {
    if (!consentChecked) return;
    recordPrivacyConsent();
    setConsentGiven(true);
  }, [consentChecked]);

  // Datenschutz-Overlay per Esc schließbar (Tastatur-Bedienung, EAA).
  useEffect(() => {
    if (!showPolicy) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowPolicy(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPolicy]);

  // ── Tür A: eigenes Konto ───────────────────────────────────────────────────
  // 896: Der Name gehört hierher. Die Identität entsteht beim ersten Start still
  // (App.tsx: `createIdentity("")`) und fällt für den Anzeigenamen auf die
  // Geräte-ID zurück; gefragt wurde danach nirgends. Wer nicht von selbst in
  // „Mein Konto" ging, hieß bei jedem Kontakt wie eine Hex-Kennung — genau der
  // Nutzer-Befund aus Support-Ticket #89 („Eingeladene Mitglieder werden nach
  // Geräte ID angezeigt"). Ein Erst-Tester von außen merkt das nicht einmal: bei
  // IHM steht ja sein eigener Name nirgends im Weg.
  //
  // Ein schon gesetzter echter Name (Konto aus einer früheren Sitzung) wird
  // vorbelegt; die Geräte-ID nie — sie ist ein Platzhalter, kein Name.
  const [ownName, setOwnName] = useState(() => {
    const stored = loadIdentity()?.displayName ?? "";
    return isDeviceId(stored) ? "" : stored;
  });
  const [eudiLevel, setEudiLevel] = useState<(typeof EUDI_LEVELS)[number]>(6);
  const [verifying, setVerifying] = useState(false);
  const [eudiNote, setEudiNote] = useState<string | null>(null);

  const verifyEudi = useCallback(async () => {
    if (verifying) return;
    if (!ownName.trim()) return;
    const identity = loadIdentity();
    if (!identity) return;
    setVerifying(true);
    setEudiNote(null);
    try {
      // 896: Namen VOR allem anderen festschreiben. Ohne ihn trägt die still
      // erzeugte Identität die Geräte-ID als Anzeigenamen, und jeder Kontakt
      // sieht eine Hex-Kennung statt eines Menschen (Support-Ticket #89).
      setOwnDisplayName(ownName);
      // Bis zum echten Wallet-Bind würfelt die App den Hash selbst (Mock).
      let hash = getEudiHash();
      if (!hash) {
        hash = generateEudiHashCandidate();
      }
      // 662: Erstes Gerät des Kontos → Konto-Geheimnis erzeugen (client-only
      // Seed für Sync-/Cloud-Schlüssel; geht nie zum Server, weitere Geräte
      // bekommen es über die Geräte-Kopplung).
      ensureAccountSecret();
      // 611j: Server-Anker (registerEudiHash) immer anbieten — auch wenn der
      // Hash lokal schon liegt. Sonst bleibt ein Gerät, dessen Anker-
      // Registrierung mal abbrach, ohne Konto-Anker, während "Bestätigen"
      // trotzdem grün meldet. Idempotent: ist der Anker da, passiert nichts.
      await registerEudiHash(hash);
      const { serverOk } = await upgradeFskViaEudi(identity, eudiLevel, hash);
      if (serverOk) {
        onComplete();
      } else {
        // Lokal gesetzt, Server gerade nicht erreichbar — Stufe wird nachgeholt.
        setEudiNote(t("onboarding.doorEudiOffline", { level: eudiLevel }));
        setTimeout(() => onComplete(), 1500);
      }
    } finally {
      setVerifying(false);
    }
  }, [verifying, eudiLevel, ownName, onComplete, t]);

  // ── Tür B: Verwalter-Anbinden ───────────────────────────────────────────────
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanProcessed = useRef(false);
  const [scanActive, setScanActive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);

  const stopScanner = useCallback(() => {
    if (scannerRef.current) {
      scannerRef.current.stop().catch(() => {});
      scannerRef.current.clear();
      scannerRef.current = null;
    }
    setScanActive(false);
  }, []);

  const startScanner = useCallback(async () => {
    setScanError(null);
    setScanActive(true);
    scanProcessed.current = false;
    await new Promise((r) => setTimeout(r, 100));
    const el = document.getElementById("onboarding-scan-region");
    if (!el) { setScanError(t("settings.fskParentCameraError")); setScanActive(false); return; }
    try {
      const cameras = await Promise.race([
        Html5Qrcode.getCameras(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000)),
      ]);
      if (!cameras.length) { setScanError(t("settings.fskParentNoCamera")); setScanActive(false); return; }
      const scanner = new Html5Qrcode("onboarding-scan-region");
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decoded) => {
          if (scanProcessed.current) return;
          const parentId = decodeChildLinkPayload(decoded.trim());
          if (!parentId) return;
          scanProcessed.current = true;
          try { await scanner.stop(); } catch { /* schon gestoppt */ }
          try { scanner.clear(); } catch { /* schon geleert */ }
          scannerRef.current = null;
          setScanActive(false);

          const identity = loadIdentity();
          const childId = identity?.deviceId ?? "";
          if (!identity || !childId) return;
          if (parentId === childId) { setScanError(t("qrScreen.childLinkSelf")); return; }

          setLinking(true);
          const res = await linkToGuardian(identity, parentId);
          setLinking(false);
          if (res.ok) {
            onComplete();
          } else if (res.errorCode === "network") {
            setScanError(t("qrScreen.childLinkNetworkError"));
          } else {
            setScanError(childLinkErrorMessage(t, res.status, res.errorCode));
          }
        },
        () => {},
      );
    } catch (e) {
      console.error("Onboarding-Scanner-Fehler:", e);
      setScanError(t("settings.fskParentCameraError"));
      setScanActive(false);
    }
  }, [t, onComplete]);

  // Kamera sauber stoppen, wenn die Tür verlassen oder das Onboarding beendet wird.
  useEffect(() => {
    if (mode !== "guardian") stopScanner();
    return () => stopScanner();
  }, [mode, stopScanner]);

  // ── Tür C: Dieses Gerät zu meinem Konto hinzufügen (503e) ────────────────────
  // Dieses (neue) Gerät zeigt einen QR mit NUR seiner öffentlichen Identität und
  // wartet, bis ein bestehendes Gerät den verschlüsselten Account-Anker zustellt.
  const [deviceQr, setDeviceQr] = useState<string | null>(null);
  const [deviceState, setDeviceState] = useState<"waiting" | "joining" | "confirm" | "error">("waiting");
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const deviceProcessed = useRef(false);
  // 717 (Welle C): Der Neustart wartet auf den Siegel-Schritt — hier gemerkt.
  const deviceReloadRef = useRef<(() => void) | null>(null);

  // QR erzeugen, sobald die Tür betreten wird.
  useEffect(() => {
    if (mode !== "device") { setDeviceQr(null); return; }
    const identity = loadIdentity();
    if (!identity) return;
    deviceProcessed.current = false;
    setDeviceState("waiting");
    setDeviceError(null);
    // 876y: async, weil ein Gerät mit Hardware-Identität dabei seinen
    // Siegel-Schlüssel anlegt (einmalig) und ihn in den Code aufnimmt.
    let cancelled = false;
    void buildDeviceAddQrPayload(identity).then((code) => {
      if (!cancelled) setDeviceQr(code);
    }).catch(() => {
      if (!cancelled) setDeviceError(t("onboarding.deviceAddError"));
    });
    return () => { cancelled = true; };
  }, [mode, t]);

  // Auf den verschlüsselten Account-Anker lauschen (vom Inbox-Listener gefeuert).
  useEffect(() => {
    if (mode !== "device") return;
    const handler = (e: Event) => {
      if (deviceProcessed.current) return;
      const detail = (e as CustomEvent).detail as { sealed?: string; from?: string | null } | undefined;
      const sealed = detail?.sealed;
      const from = detail?.from;
      if (typeof sealed !== "string" || !sealed) return;
      deviceProcessed.current = true;
      void (async () => {
        setDeviceState("joining");
        setDeviceError(null);
        try {
          // 601: Die ID, auf die das scannende Gerät wartet, ist die ID aus dem
          // gezeigten QR — also unsere AKTUELLE (Onboarding-)Identität. Sie VOR
          // dem Koppeln festhalten: addThisDeviceToEudi vergibt diesem Gerät gleich
          // eine neue Identität (neue Geräte-ID), und die Bestätigung muss trotzdem
          // die alte ID tragen, sonst erkennt das scannende Gerät sie nicht.
          const ackDeviceId = loadIdentity()?.deviceId;
          const { eudiHash, accountSecret, guardianIds } = await decodeReceivedAccountAnchor(sealed);
          const recovered = await recoverByEudiHash(eudiHash);
          if (!recovered.found) throw new Error("device_pairing_account_not_found");
          // 876: Ersatzgerät eines Kindes — der Verwalter hat seine ID im E2E-Umschlag
          // mitgeschickt. Sie hier als OUT-OF-BAND bezeugt eintragen (834), BEVOR das
          // erste `auth_ok` kommt: das Gerät übernimmt eine server-gemeldete
          // Verwalter-ID nur aus dem bezeugten Anker-Satz, und mangels Geschwister-
          // Gerät kann es ihn nicht per Geräte-Abgleich lernen. Ohne das bliebe das
          // wiederhergestellte Handy server-seitig ein Kind, lokal aber ohne Verwalter
          // — der Kinderschutz griffe nicht. Bezeugt heißt nicht „gilt": wirksam wird
          // eine ID erst, wenn der Server sie AUCH als Verwalter meldet (Schnittmenge).
          for (const gid of guardianIds) addGuardianAnchor(gid);
          await addThisDeviceToEudi(eudiHash, recovered.existing, defaultDeviceName());
          // 662: Das Konto-Geheimnis (Seed für Sync-/Cloud-Schlüssel) kommt NUR
          // über diesen E2E-Kopplungs-Umschlag — VOR dem Reload persistieren,
          // sonst würde die Boot-Kette ein eigenes (falsches) erzeugen und dieses
          // Gerät könnte den Geräte-Abgleich nicht entschlüsseln.
          if (accountSecret) setAccountSecret(accountSecret);
          // 607g (Befund 2): Dieses Gerät ist frisch verknüpft und hat noch keine
          // Daten. Marker setzen (überlebt den Reload), damit der Geräte-Sync nach
          // dem Boot so lange einen Erst-Schnappschuss anfordert, bis er ankommt —
          // nicht nur EIN Versuch direkt nach dem Reload.
          markDeviceNeedsInitialSnapshot();
          // 602: Dieses Gerät trägt jetzt eine NEUE Identität UND den Konto-Anker
          // (eudi_hash). Die beim App-Start einmalig hochgefahrene Boot-Kette lief
          // aber noch mit dem leeren Einzelkonto (ohne eudi_hash) — der P2P-Geräte-
          // Sync wurde dabei gar nicht gestartet (device-sync.ts bricht ohne
          // eudi_hash sofort ab) und wird danach nie nachgeholt. Ohne Neustart
          // bliebe das Gerät darum inhaltlich ein frisches Konto: keine Kontakte,
          // kein Profil, leere Geräte-Liste — genau Aras' Befund. Wie ALLE anderen
          // Identitäts-Wechsel in App.tsx per Reload neu booten, damit der jetzt
          // vorhandene eudi_hash aufgegriffen und der Konto-Abgleich angeworfen wird.
          const reloadOnce = (() => {
            let done = false;
            return () => { if (!done) { done = true; window.location.reload(); } };
          })();
          deviceReloadRef.current = reloadOnce;
          // 582i: dem scannenden Gerät bestätigen, dass der Anker ankam und die
          // Kopplung hier vollzogen ist — erst dann zeigt es echten Erfolg. 601:
          // mit der ursprünglichen QR-ID, nicht der frisch vergebenen. (Der Ack
          // läuft unabhängig vom Siegel-Schritt unten — best-effort.)
          if (typeof from === "string" && from) {
            sendAccountAnchorAck(from, ackDeviceId, () => {});
          }
          // 717 (Welle C): Statt sofort neu zu starten, das EUDI-Siegel anbieten —
          // der Nachweis (EUDI-Hash) ist eben per E2E-Kopplungs-Umschlag mitgereist,
          // EIN Tipp bestätigt das Gerät (Testphase; 2027 fragt hier die Wallet).
          // Der Neustart (bootet den Konto-Abgleich, siehe 602-Kommentar oben)
          // folgt nach dem Tipp bzw. nach „Später" — dann übernimmt der
          // DeviceConfirmBanner in den Einstellungen das Siegel.
          setDeviceState("confirm");
        } catch (err) {
          console.error("Gerät-Pairing fehlgeschlagen:", err);
          deviceProcessed.current = false;
          setDeviceState("error");
          setDeviceError(t("onboarding.deviceAddError"));
        }
      })();
    };
    window.addEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
    return () => window.removeEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
  }, [mode, t]);

  // ── Tür D: Konto zurückholen per EUDI (867) ─────────────────────────────────
  // Der Weg für „einziges Gerät weg". Zwei Angaben genügen: der EUDI-Nachweis
  // (öffnet den Tresor) und die Adresse des eigenen Nests (dort liegt er). Die
  // Adresse kann NICHT vom Server kommen — er speichert nichts und soll auch
  // nicht wissen, wo die Nester stehen; es ist dieselbe, die der Mensch beim
  // Einrichten seines Nests eingetippt hat.
  const [recoverUrl, setRecoverUrl] = useState("");
  const [recoverProof, setRecoverProof] = useState("");
  const [recoverState, setRecoverState] = useState<"form" | "busy" | "confirm">("form");
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [recoverConfirmBusy, setRecoverConfirmBusy] = useState(false);
  const recoverReloadRef = useRef<(() => void) | null>(null);

  const runRecover = useCallback(async () => {
    if (recoverState === "busy") return;
    const url = recoverUrl.trim();
    const proofValue = normalizeEudiProofValue(recoverProof, "self");
    // Erst die Form prüfen, dann rechnen: ein Vertipper („---") würde sonst
    // 200.000 PBKDF2-Runden kosten und am Ende gar nichts sagen — der Knopf sähe
    // aus, als täte er nichts.
    if (!url || !isSelfEudiProofValue(proofValue)) {
      setRecoverError(t("onboarding.recoverErrProofForm"));
      return;
    }
    setRecoverState("busy");
    setRecoverError(null);
    try {
      // Testphase: der Nachweis ist Selbstauskunft. Ab ~2027 kommt an genau
      // dieser Stelle die Wallet — Protokoll und Tresor bleiben gleich.
      const proof: EudiProof = { source: "self", value: proofValue };
      const res = await recoverAccountFromNest(url, proof);
      if (res.status !== "ok" || !res.vault || !res.recoveryId) {
        setRecoverError(t(
          res.status === "unreachable" ? "onboarding.recoverErrUnreachable"
            : res.status === "no_vault" ? "onboarding.recoverErrNoVault"
              : "onboarding.recoverErrDenied",
        ));
        setRecoverState("form");
        return;
      }
      const vault = res.vault;
      // Der Tresor sagt, WELCHES Konto — der Server sagt, ob es (noch) da ist.
      const recovered = await recoverByEudiHash(vault.eudi_hash);
      if (!recovered.found) {
        setRecoverError(t("onboarding.recoverErrAccountGone"));
        setRecoverState("form");
        return;
      }
      // 662: Das Konto-Geheimnis VOR dem Verknüpfen festschreiben — nicht danach.
      // Bricht es zwischen Verknüpfen und Geheimnis ab (Absturz, Tab zu, voller
      // Speicher), wäre das Gerät server-seitig drin, `fsk.verified` gesetzt und
      // damit das Onboarding samt dieser Tür für immer weg — während die
      // Boot-Kette ein frisches, FALSCHES Geheimnis würfelt. Es gäbe keinen Weg
      // zurück außer lokal alles zu löschen. Andersherum ist der Abbruch
      // harmlos: dann liegt nur ein Geheimnis da, zu dem (noch) keine Identität
      // gehört, und die Tür steht beim nächsten Start wieder offen.
      setAccountSecret(vault.account_secret);
      // Den Nachweis lokal behalten: dieses Gerät kann die Rettung später selbst
      // wieder auffrischen (nach einer Geheimnis-Rotation nötig, 685).
      setLocalEudiProof(proof);
      await addThisDeviceToEudi(vault.eudi_hash, recovered.existing, defaultDeviceName());
      // 876: Verwalter-IDs eines Kind-Kontos als OUT-OF-BAND bezeugt eintragen —
      // nach dem geglückten Verknüpfen (scheitert das, sollen auch keine Anker
      // liegen bleiben), aber lange vor dem ersten `auth_ok`. Ohne sie bliebe ein
      // wiederhergestelltes Kind-Handy server-seitig ein Kind, lokal aber ohne
      // Verwalter — der Kinderschutz griffe nicht, und ohne Geschwister-Gerät
      // kann es die IDs auch nicht per Geräte-Abgleich lernen.
      for (const gid of vault.guardian_ids) addGuardianAnchor(gid);
      // Adresse des Nests übernehmen — von dort zieht das Gerät gleich seine
      // Daten (Abgleich-Speicher + Byte-Rückholweg).
      const transport = getNestByteTransport();
      const known = transport.getEndpoints();
      // Dieselbe Schreibweise wie beim Eintragen in den Einstellungen — sonst
      // stünde dieselbe Adresse später zweimal in der Liste.
      const normalizedUrl = normalizeNestEndpointUrl(url) ?? url.replace(/\/+$/, "");
      if (!known.some((e) => e.url === normalizedUrl)) {
        transport.setEndpoints([...known, { url: normalizedUrl }]);
      }
      // Dort LIEGT die Rettung ja — sonst stünde auf dem frisch geretteten Gerät
      // „Kein Weg zurück hinterlegt", obwohl genau der es gerade gerettet hat.
      await recordRecoveredDeposit(vault, proof, normalizedUrl, res.recoveryId);
      // 607g: frisch verknüpft, noch keine Daten → so lange einen
      // Erst-Schnappschuss anfordern, bis er ankommt.
      markDeviceNeedsInitialSnapshot();
      recoverReloadRef.current = (() => {
        let done = false;
        return () => { if (!done) { done = true; window.location.reload(); } };
      })();
      // 717 Welle C: Siegel anbieten wie nach der Geräte-Kopplung. Der Neustart
      // (bootet den Konto-Abgleich) folgt nach dem Tipp bzw. nach „Später".
      setRecoverState("confirm");
    } catch (err) {
      console.error("Konto-Rückholung fehlgeschlagen:", err);
      setRecoverError(t("onboarding.recoverErrGeneric"));
      setRecoverState("form");
    }
  }, [recoverState, recoverUrl, recoverProof, t]);

  const goBackToChoice = () => { stopScanner(); setMode("choice"); setScanError(null); setEudiNote(null); setDeviceError(null); setRecoverError(null); };

  return (
    <div className="fixed inset-0 z-50 bg-background text-fg overflow-y-auto safe-edges">
      <div className="min-h-full flex flex-col items-center px-5 py-8">
        <div className="w-full max-w-md mx-auto space-y-6">

          {/* Begrüßung */}
          <div className="text-center space-y-3 pt-4">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-accent-soft text-accent flex items-center justify-center">
              <Sparkles size={30} aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold text-fg">{t("onboarding.welcomeTitle")}</h1>
            <p className="text-fg-muted text-sm leading-relaxed">{t("onboarding.welcomeBody")}</p>
          </div>

          {/* ── Datenschutz-Tor: erst lesen + zustimmen, dann die Türen ── */}
          {!consentGiven && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-accent text-accent-fg flex items-center justify-center">
                  <ShieldCheck size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.consentTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.consentSubtitle")}</p>
                </div>
              </div>

              <NoticeBox tone="info">
                <p>{t("onboarding.consentChildHint")}</p>
              </NoticeBox>

              <button
                type="button"
                onClick={() => setShowPolicy(true)}
                className="w-full text-start flex items-center gap-3 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ScrollText size={20} className="shrink-0 text-accent" aria-hidden="true" />
                <span className="flex-1 font-medium text-fg">{t("onboarding.consentReadLink")}</span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={consentChecked}
                onClick={() => setConsentChecked((v) => !v)}
                className="w-full text-start flex items-start gap-3 p-4 rounded-2xl bg-surface border border-line min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span
                  className={`shrink-0 mt-0.5 w-6 h-6 rounded-md border-2 flex items-center justify-center transition-colors ${
                    consentChecked ? "bg-accent border-accent text-accent-fg" : "border-line bg-surface-2"
                  }`}
                >
                  {consentChecked && <Check size={16} aria-hidden="true" />}
                </span>
                <span className="flex-1 text-sm text-fg leading-relaxed">{t("onboarding.consentCheckbox")}</span>
              </button>

              <Button block onClick={acceptConsent} disabled={!consentChecked}>
                {t("onboarding.consentContinue")}
              </Button>
            </div>
          )}

          {/* ── Wahl der zwei Türen ── */}
          {consentGiven && mode === "choice" && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setMode("eudi")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-accent text-accent-fg flex items-center justify-center">
                  <ShieldCheck size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorEudiTitle")}</span>
                  <span className="block text-sm text-fg-muted mt-0.5">{t("onboarding.doorEudiDesc")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setMode("guardian")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-icon-green-solid text-white flex items-center justify-center">
                  <Users size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorGuardianTitle")}</span>
                  <span className="block text-sm text-fg-muted mt-0.5">{t("onboarding.doorGuardianDesc")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setMode("device")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-icon-teal-solid text-white flex items-center justify-center">
                  <Smartphone size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorDeviceTitle")}</span>
                  <span className="block text-sm text-fg-muted mt-0.5">{t("onboarding.doorDeviceDesc")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              {/* Tür D (867): der Weg zurück, wenn das EINZIGE Gerät weg ist —
                  ohne Bestandsgerät, nur mit EUDI-Nachweis. */}
              <button
                type="button"
                onClick={() => setMode("recover")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-icon-amber-solid text-white flex items-center justify-center">
                  <LifeBuoy size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorRecoverTitle")}</span>
                  <span className="block text-sm text-fg-muted mt-0.5">{t("onboarding.doorRecoverDesc")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <p className="text-xs text-fg-muted text-center pt-2">{t("onboarding.doorFootnote")}</p>
            </div>
          )}

          {/* ── Tür A: EUDI ── */}
          {mode === "eudi" && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")}>
                <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                {t("onboarding.backToChoice")}
              </Button>

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-accent text-accent-fg flex items-center justify-center">
                  <ShieldCheck size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorEudiTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.selfSetupSubtitle")}</p>
                </div>
              </div>

              {/* 896: Name zuerst — ohne ihn heißt man bei allen anderen wie eine
                  Geräte-Kennung (Support-Ticket #89). */}
              <div className="space-y-2">
                <label htmlFor="onboarding-name" className="block text-sm font-medium text-fg">
                  {t("onboarding.nameLabel")}
                </label>
                <input
                  id="onboarding-name"
                  type="text"
                  value={ownName}
                  onChange={(e) => setOwnName(e.target.value)}
                  autoComplete="nickname"
                  maxLength={60}
                  placeholder={t("onboarding.namePlaceholder")}
                  aria-describedby="onboarding-name-hint"
                  className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
                <p id="onboarding-name-hint" className="text-xs text-fg-muted">
                  {t("onboarding.nameHint")}
                </p>
              </div>

              <p className="text-sm font-medium text-fg">{t("onboarding.eudiPickAge")}</p>
              <div
                role="radiogroup"
                aria-label={t("onboarding.eudiPickAge")}
                className="grid grid-cols-4 gap-2"
              >
                {EUDI_LEVELS.map((level) => {
                  const active = eudiLevel === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setEudiLevel(level)}
                      className={`min-h-[44px] py-3 rounded-xl font-medium text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active ? "bg-accent text-accent-fg ring-1 ring-accent" : "bg-surface-2 text-fg-muted hover:brightness-110"
                      }`}
                    >
                      FSK {level}
                    </button>
                  );
                })}
              </div>

              <NoticeBox tone="info">
                <p>{t("onboarding.eudiHint")}</p>
              </NoticeBox>

              {eudiNote && (
                <NoticeBox tone="warning">
                  <p role="status">{eudiNote}</p>
                </NoticeBox>
              )}

              <Button block onClick={verifyEudi} disabled={verifying || !ownName.trim()}>
                <ShieldCheck size={18} aria-hidden="true" />
                {verifying ? t("common.loading") : t("onboarding.eudiConfirm")}
              </Button>
              {!ownName.trim() && (
                <p role="status" className="text-xs text-fg-muted text-center">
                  {t("onboarding.nameRequired")}
                </p>
              )}
            </div>
          )}

          {/* ── Tür B: Verwalter-Anbinden ── */}
          {mode === "guardian" && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")}>
                <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                {t("onboarding.backToChoice")}
              </Button>

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-icon-green-solid text-white flex items-center justify-center">
                  <Users size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorGuardianTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.guardianScanHint")}</p>
                </div>
              </div>

              {scanError && (
                <NoticeBox tone="danger">
                  <p role="alert">{scanError}</p>
                </NoticeBox>
              )}

              {scanActive ? (
                <div className="space-y-3">
                  {/* bg-black bleibt: das ist die Flaeche, auf der das Kamerabild
                      laeuft — wie in AddDeviceByQrCard und ThemeTab. */}
                  <div
                    id="onboarding-scan-region"
                    /* rollen-umbau: nicht anfassen — Kamerabild-Flaeche */
                    className="w-full aspect-square rounded-2xl overflow-hidden bg-black"
                  />
                  <Button variant="secondary" block onClick={stopScanner}>
                    <X size={18} aria-hidden="true" />
                    {t("common.cancel")}
                  </Button>
                </div>
              ) : (
                <Button block onClick={startScanner} disabled={linking}>
                  <Camera size={18} aria-hidden="true" />
                  {linking ? t("common.loading") : t("onboarding.guardianScanBtn")}
                </Button>
              )}
            </div>
          )}

          {/* ── Tür C: Dieses Gerät zu meinem Konto hinzufügen ── */}
          {mode === "device" && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")}>
                <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                {t("onboarding.backToChoice")}
              </Button>

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-icon-teal-solid text-white flex items-center justify-center">
                  <Smartphone size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorDeviceTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.deviceShowHint")}</p>
                </div>
              </div>

              {deviceError && (
                <NoticeBox tone="danger">
                  <p role="alert">{deviceError}</p>
                </NoticeBox>
              )}

              {deviceState === "confirm" ? (
                /* 717 (Welle C): Siegel-Schritt — Gerät ist verbunden, EIN Tipp
                   bestätigt es per EUDI (mitgereister Nachweis). „Später" startet
                   ohne Siegel neu; der DeviceConfirmBanner übernimmt dann. */
                <div className="space-y-4">
                  <NoticeBox tone="accent" icon={<ShieldCheck size={20} aria-hidden="true" />}>
                    <p className="text-sm font-medium text-fg">{t("onboarding.deviceConfirmTitle")}</p>
                    <p className="mt-1 leading-relaxed">{t("onboarding.deviceConfirmBody")}</p>
                  </NoticeBox>
                  {deviceError && (
                    <NoticeBox tone="danger"><p role="alert">{deviceError}</p></NoticeBox>
                  )}
                  <Button
                    block
                    disabled={confirmBusy}
                    onClick={() => {
                      setConfirmBusy(true);
                      setDeviceError(null);
                      void confirmThisDeviceWithLocalProof().then((res) => {
                        setConfirmBusy(false);
                        if (!res.ok) {
                          // Siegel scheitert (Netz o.ä.) → trotzdem neu starten;
                          // der Banner in den Einstellungen bietet es erneut an.
                          setDeviceError(t("onboarding.deviceConfirmFailed"));
                          setTimeout(() => deviceReloadRef.current?.(), 2500);
                          return;
                        }
                        deviceReloadRef.current?.();
                      });
                    }}
                  >
                    {confirmBusy
                      ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      : <ShieldCheck size={16} aria-hidden="true" />}
                    {t("onboarding.deviceConfirmBtn")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    block
                    disabled={confirmBusy}
                    onClick={() => deviceReloadRef.current?.()}
                  >
                    {t("onboarding.deviceConfirmLater")}
                  </Button>
                </div>
              ) : deviceState === "joining" ? (
                <div className="flex flex-col items-center gap-3 py-8 text-fg-muted" role="status">
                  <Loader2 size={28} className="animate-spin text-accent" aria-hidden="true" />
                  <p className="text-sm">{t("onboarding.deviceJoining")}</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex justify-center">
                    {/* 582c: gemeinsamer Baustein; deviceQr trägt schon das
                        Geräte-Kennzeichen (AG1d, buildDeviceAddQrPayload). */}
                    {deviceQr ? (
                      <QrCodeTile
                        value={deviceQr}
                        ariaLabel={t("onboarding.deviceQrAlt")}
                        maxWidthClass="max-w-[260px]"
                      />
                    ) : (
                      // Warte-Kachel, solange der Code noch nicht steht. Fläche
                      // bewusst fest weiss wie QrCodeTile (0.1.19) — sonst
                      // spränge sie beim Erscheinen des Codes um.
                      <div /* rollen-umbau: nicht anfassen — QR braucht weissen Grund (0.1.19) */ className="bg-white p-6 rounded-3xl shadow-xl w-full max-w-[260px] aspect-square flex items-center justify-center">
                        <Loader2 size={24} className="animate-spin text-fg-muted" aria-hidden="true" />
                      </div>
                    )}
                  </div>
                  <NoticeBox tone="info">
                    <p>{t("onboarding.deviceWaiting")}</p>
                  </NoticeBox>
                </div>
              )}
            </div>
          )}

          {/* ── Tür D: Konto zurückholen per EUDI (867) ── */}
          {mode === "recover" && (
            <div className="space-y-4">
              {/* Zurück gibt es NUR im Formular. Läuft die Rückholung oder ist sie
                  durch, würde ein Tipp auf Zurück den Neustart umgehen: das Gerät
                  wäre bereits mit dem Konto verknüpft und trüge dessen Geheimnis,
                  stünde aber wieder in der Tür-Auswahl — wer dann „eigenes Konto
                  einrichten" wählt, legt ein zweites Konto über das eben
                  zurückgeholte. Darum weg damit, sobald es losgeht. */}
              {recoverState === "form" && (
                <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")}>
                  <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                  {t("onboarding.backToChoice")}
                </Button>
              )}

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-icon-amber-solid text-white flex items-center justify-center">
                  <LifeBuoy size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorRecoverTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.recoverSubtitle")}</p>
                </div>
              </div>

              {recoverState === "confirm" ? (
                /* Geschafft — dasselbe Siegel-Angebot wie nach der Geräte-Kopplung
                   (717 Welle C): EIN Tipp bestätigt dieses Gerät per EUDI. */
                <div className="space-y-4">
                  <NoticeBox tone="accent" icon={<ShieldCheck size={20} aria-hidden="true" />}>
                    <div role="status">
                      <p className="text-sm font-medium text-fg">{t("onboarding.recoverDoneTitle")}</p>
                      <p className="mt-1 leading-relaxed">{t("onboarding.recoverDoneBody")}</p>
                    </div>
                  </NoticeBox>
                  {recoverError && (
                    <NoticeBox tone="danger"><p role="alert">{recoverError}</p></NoticeBox>
                  )}
                  <Button
                    block
                    disabled={recoverConfirmBusy}
                    onClick={() => {
                      setRecoverConfirmBusy(true);
                      setRecoverError(null);
                      void confirmThisDeviceWithLocalProof().then((res) => {
                        setRecoverConfirmBusy(false);
                        if (!res.ok) {
                          // Siegel scheitert (Netz o.ä.) → trotzdem neu starten;
                          // der Banner in den Einstellungen bietet es erneut an.
                          setRecoverError(t("onboarding.deviceConfirmFailed"));
                          setTimeout(() => recoverReloadRef.current?.(), 2500);
                          return;
                        }
                        recoverReloadRef.current?.();
                      }).catch(() => {
                        // Ohne diesen Zweig bliebe „busy" für immer stehen und
                        // BEIDE Knöpfe (auch „Später") wären gesperrt — das Konto
                        // ist zurück, aber der Neustart käme nie. Sackgasse.
                        setRecoverConfirmBusy(false);
                        setRecoverError(t("onboarding.deviceConfirmFailed"));
                        setTimeout(() => recoverReloadRef.current?.(), 2500);
                      });
                    }}
                  >
                    {recoverConfirmBusy
                      ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                      : <ShieldCheck size={16} aria-hidden="true" />}
                    {t("onboarding.deviceConfirmBtn")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    block
                    disabled={recoverConfirmBusy}
                    onClick={() => recoverReloadRef.current?.()}
                  >
                    {t("onboarding.deviceConfirmLater")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <NoticeBox tone="info">
                    <p>{t("onboarding.recoverHint")}</p>
                  </NoticeBox>

                  <div className="space-y-2">
                    <label htmlFor="onboarding-recover-proof" className="block text-sm font-medium text-fg">
                      {t("onboarding.recoverProofLabel")}
                    </label>
                    <input
                      id="onboarding-recover-proof"
                      type="text"
                      inputMode="text"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      value={recoverProof}
                      onChange={(e) => { setRecoverProof(e.target.value); if (recoverError) setRecoverError(null); }}
                      placeholder={t("onboarding.recoverProofPlaceholder")}
                      aria-describedby="onboarding-recover-proof-hint"
                      className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted font-mono tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    />
                    <p id="onboarding-recover-proof-hint" className="text-xs text-fg-muted">
                      {t("onboarding.recoverProofHint")}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="onboarding-recover-url" className="block text-sm font-medium text-fg">
                      {t("onboarding.recoverUrlLabel")}
                    </label>
                    <input
                      id="onboarding-recover-url"
                      type="url"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={recoverUrl}
                      onChange={(e) => { setRecoverUrl(e.target.value); if (recoverError) setRecoverError(null); }}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runRecover(); } }}
                      placeholder={t("onboarding.recoverUrlPlaceholder")}
                      aria-describedby="onboarding-recover-url-hint"
                      className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-surface border border-line text-fg placeholder:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    />
                    <p id="onboarding-recover-url-hint" className="text-xs text-fg-muted">
                      {t("onboarding.recoverUrlHint")}
                    </p>
                  </div>

                  {recoverError && (
                    <NoticeBox tone="danger">
                      <p role="alert">{recoverError}</p>
                    </NoticeBox>
                  )}

                  <Button
                    block
                    onClick={() => void runRecover()}
                    disabled={recoverState === "busy" || !recoverUrl.trim() || !recoverProof.trim()}
                  >
                    {recoverState === "busy"
                      ? <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                      : <LifeBuoy size={18} aria-hidden="true" />}
                    {recoverState === "busy" ? t("onboarding.recoverBusy") : t("onboarding.recoverStart")}
                  </Button>
                  {recoverState === "busy" && (
                    <p role="status" className="sr-only">{t("onboarding.recoverBusy")}</p>
                  )}
                </div>
              )}
            </div>
          )}

        </div>
      </div>

      {/* ── Datenschutzerklärung als Vollbild-Overlay (dunkel wie im Info-Bereich) ── */}
      {showPolicy && (
        <div
          className="fixed inset-0 z-[60] bg-background text-fg overflow-y-auto safe-edges"
          role="dialog"
          aria-modal="true"
          aria-label={t("onboarding.policyTitle")}
        >
          <div className="sticky top-0 z-10 bg-background backdrop-blur border-b border-line flex items-center gap-3 px-4 py-3">
            <button
              type="button"
              onClick={() => setShowPolicy(false)}
              aria-label={t("common.back")}
              className="p-2 rounded-full bg-fg/20 text-fg min-w-[44px] min-h-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ArrowLeft size={20} className="rtl-mirror" aria-hidden="true" />
            </button>
            <h2 className="font-bold text-base">{t("onboarding.policyTitle")}</h2>
          </div>
          <div className="mx-auto max-w-md px-4 py-4">
            <PrivacyPolicy />
          </div>
        </div>
      )}
    </div>
  );
}
