/**
 * ShowThisDeviceCodePanel — „Code dieses Geräts zeigen".
 *
 * Die Empfangs-Seite der Geräte-Kopplung: dieses Gerät zeigt seinen `AG1d`-Code
 * und wartet darauf, dass ein Gerät desselben Kontos ihn scannt und den
 * Konto-Anker zustellt. Ein Gerät hat GENAU EINEN Code — derselbe, den ein
 * frisches Gerät im Einstieg zeigt (Onboarding-Weg 2).
 *
 * 1349f: Das Panel hieß bis hierher `RelinkThisDeviceCard` und saß als eigene
 * aufklappbare Karte „Dieses Gerät neu koppeln" unter der Geräte-Liste. Damit
 * war der Code eines eingerichteten Geräts NIRGENDS ohne Umweg zu finden: wer
 * nur ein zweites Gerät dazunehmen wollte, klappte eine Karte nicht auf, die
 * sich über Reparatur erklärt („wenn der Abgleich dauerhaft nicht mehr klappt").
 * Aras' Befund „beim Kind-Konto gar kein QR-Bild" traf jedes Konto gleich. Jetzt
 * ist es ein Zweig der Karte „Gerät verbinden" ({@link AddDeviceByQrCard}) —
 * zeigen und scannen liegen nebeneinander, wie zwei Richtungen desselben Wegs.
 * Die Reparatur bleibt einer von zwei Anlässen und wird im Panel erklärt.
 *
 * Zwei Anlässe, EIN Vorgang:
 * - dieses Gerät kommt zu einem bestehenden Konto dazu / wechselt hinein;
 * - dieses Bestandsgerät hat das (richtige) Konto-Geheimnis nicht mehr und holt
 *   es sich neu, OHNE Reset (Heilungsweg für den Abgleich-Ausfall, Befund 662p).
 *   Aus dem Anker wird dann AUSSCHLIESSLICH das Konto-Geheimnis übernommen
 *   (account-secret.ts) — keine neue Geräte-ID, kein /identity/link, kein Wipe.
 *
 * Ablauf: Panel öffnen → QR mit der EIGENEN öffentlichen Identität zeigen
 * (buildDeviceAddQrPayload) → ein funktionierendes Gerät desselben Kontos scannt
 * ihn („Gerät verbinden", AddDeviceByQrCard/QRCodeScreen) und stellt den
 * Anker zu → hier prüfen, Konto-Geheimnis übernehmen, Erst-Schnappschuss-Marker
 * setzen (voller Aufhol-Abgleich nach dem Neustart) → Ack an das scannende Gerät,
 * dann Reload (die Boot-Kette leitet Sync-/Cloud-Schlüssel neu ab).
 *
 * Konto-Übernahme (Support #88): Trägt der Anker ein ANDERES Konto als das
 * lokale, wird er nicht mehr hart abgewiesen — die Karte bietet die bewusste
 * Übernahme an. Das ist der Heilungsweg für ein Gerät, das beim Erst-Start
 * fälschlich ein eigenes Konto (eigene AL-ID) angelegt hat und nachträglich
 * Teil des bestehenden Kontos werden soll: Nach expliziter Bestätigung (mit
 * Nennung des Ziel-Kontos und der Verlust-Konsequenz) wird dieses Gerät aus
 * seinem alten Konto herausgelöst — NUR dieses Gerät (self-unlink über
 * /identity/unlink, wenn ein Konto-Anker da ist); ein Wechsel löscht NIE ein
 * ganzes Konto (kein /account/delete — das würde am selben Hash hängende
 * Geschwister-Geräte mitreißen). Ohne Anker gibt es nichts zu lösen, die
 * isolierte alte ID räumt der Auto-Cleanup. Dann wird lokal alles gewipt
 * (wie Konto-Reset; Sprache/Dunkelmodus/Datenschutz-
 * Zustimmung überleben) und dann exakt der Onboarding-Tür-C-Pfad gefahren:
 * addThisDeviceToEudi (neue Identität + /identity/link), Konto-Geheimnis
 * setzen, Erst-Schnappschuss-Marker, Ack mit der alten QR-ID, Reload.
 * Kind-Konten sind vom Wechsel ausgenommen (Verwalter-Bindung).
 *
 * Geräte mit Hardware-Schlüssel (WebAuthn/Android-Keystore) können den
 * ECDH-Umschlag nicht entschlüsseln — für sie zeigt die Karte einen Hinweis
 * statt des Start-Knopfs.
 */

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Loader2, Copy, X, ArrowRightLeft } from "lucide-react";
import {
  loadIdentity,
  getEudiHash,
  recoverByEudiHash,
  addThisDeviceToEudi,
  defaultDeviceName,
  signIdentityUnlink,
  type RecoverFoundResult,
  type PersonLinkVoucher,
} from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { setAccountSecret } from "@/app/auth/account-secret";
import { takeIncomingAccountProof } from "@/app/auth/account-proof-fp";
import { addGuardianAnchor } from "@/app/lib/guardian-anchors";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import RescueBeforeWipeDialog from "./RescueBeforeWipeDialog";
import {
  buildDeviceAddQrPayload,
  decodeReceivedAccountAnchorWithProof,
  sendAccountAnchorAck,
  DEVICE_ADD_ANCHOR_EVENT,
} from "@/app/lib/device-pairing";
import { markDeviceNeedsInitialSnapshot, clearSyncDecryptFailure, stopDeviceSync } from "@/app/lib/device-sync";
import QrCodeTile from "../QrCodeTile";
import ReadoutField from "../ReadoutField";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import TextField from "../TextField";
import { AnchorInbox, PAIR_CODE_LENGTH, PAIR_CODE_CHARSET_RE } from "@/app/lib/pairing-code-gate";
import { writeLocal } from "@/app/lib/local-store";
import { LANGUAGE_KEY } from "@/i18n/i18n";
import { DARK_MODE_KEY } from "@/app/lib/theme";
import { CONSENT_KEY as PRIVACY_CONSENT_KEY } from "@/app/lib/privacy-consent";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

interface Props {
  t: TFn;
  /**
   * Panel offen — der Empfang läuft NUR solange. Zugeklappt lauscht nichts im
   * Hintergrund (und es gibt nie zwei Empfänger auf demselben Anker-Ereignis).
   */
  isOpen: boolean;
  /** Zurück zur Knopf-Auswahl der Karte. */
  onClose: () => void;
}

// 1301ab: „code" — ein Anker ist da, genommen wird er erst mit dem Kurzcode.
// 2099b: `rescue` stands between the confirmed takeover and `confirmSwitch`,
// which wipes this device. The warning above it says honestly what goes; until
// now it gave no way to keep any of it (G4, third condition).
type RelinkState = "idle" | "waiting" | "code" | "confirm" | "rescue" | "applying" | "error";

/** Anstehende Konto-Übernahme — zwischen Anker-Empfang und Nutzer-Bestätigung
 *  festgehalten (Anker-Inhalt + geladener Ziel-Konto-Stand + Anzeige-Infos). */
interface PendingSwitch {
  eudiHash: string;
  accountSecret: string;
  from: string | null;
  /** Geräte-ID aus dem gezeigten QR — der Ack muss sie tragen, nicht die neue. */
  ackDeviceId: string | undefined;
  /** 1301u: die Zahl aus dem Anker, mit der die Bestätigung ihren Absender beweist. */
  ackNonce: string | null;
  existing: RecoverFoundResult;
  /**
   * 876/1628: Die Verwalter-IDs aus dem E2E-Umschlag — out-of-band bezeugt, weil
   * sie nicht vom Server kommen. Sie MUESSEN vor dem Verknuepfen verankert sein:
   * `applyRecoverState` nimmt seit 1628 nur bezeugte Verwalter an. Leer, wenn das
   * Zielkonto kein Kind-Konto ist oder der Sender eine App-Fassung vor 876 faehrt.
   */
  guardianIds: string[];
  /** 2941cq: the target account's proof fingerprint record, raw. */
  proofFp?: unknown;
  /** 5713: the pairing device's voucher for the shown id. */
  linkProof: PersonLinkVoucher | null;
  targetName: string | null;
  targetAlId: string | null;
}

export default function ShowThisDeviceCodePanel({ t, isOpen, onClose }: Props) {
  const [state, setState] = useState<RelinkState>("idle");
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const processed = useRef(false);
  const pendingSwitch = useRef<PendingSwitch | null>(null);
  // 1301ab: gesammelte Anker statt „der erste gewinnt" (pairing-code-gate.ts).
  const inbox = useRef(new AnchorInbox());
  const [pairCode, setPairCode] = useState("");
  const [pairCodeError, setPairCodeError] = useState<string | null>(null);
  // 1301ab: Feld und Alt-Hinweis unabhängig — siehe OnboardingScreen.
  const [legacySeen, setLegacySeen] = useState(false);
  const [codedSeen, setCodedSeen] = useState(false);

  // Hardware-Schlüssel können den ECDH-Anker nicht entschlüsseln — Empfang unmöglich.
  const canReceive = useMemo(() => !!loadIdentity()?.privateKeyJwk, []);

  const stopReceiving = useCallback(() => {
    processed.current = false;
    inbox.current.clear();
    setPairCode("");
    setPairCodeError(null);
    setLegacySeen(false);
    setCodedSeen(false);
    pendingSwitch.current = null;
    setQr(null);
    setState("idle");
    setError(null);
    setSwitchTarget(null);
  }, []);

  const startReceiving = useCallback(() => {
    const id = loadIdentity();
    // 2943: Nach einem gescheiterten Konto-Wechsel ist das alte Konto schon
    // gewipt — hier gibt es keine Identität mehr, und der Knopf tat nichts. Der
    // Weg weiter ist der Neustart ins frische Onboarding (so sagt es der Fehlertext).
    if (!id) { window.location.reload(); return; }
    processed.current = false;
    inbox.current.clear();
    setPairCode("");
    setPairCodeError(null);
    setLegacySeen(false);
    setCodedSeen(false);
    setError(null);
    // 876y: async, weil ein Gerät mit Hardware-Identität dabei seinen
    // Siegel-Schlüssel anlegt (einmalig) und ihn in den Code aufnimmt.
    void buildDeviceAddQrPayload(id).then(setQr).catch(() => setQr(null));
    setState("waiting");
  }, []);

  // Auf/zu → Empfang an/aus. Zu heißt: kein stiller Empfang im Hintergrund.
  // Auf heißt: der Code steht sofort da. 1349f — bis hierher lag hinter dem
  // Aufklappen noch ein zweiter Knopf („Empfang starten"); wer den Code sucht,
  // hat mit dem Öffnen schon gesagt, was er will. Alle drei Abhängigkeiten sind
  // stabil (useCallback/useMemo ohne Deps), der Effekt läuft also nur beim
  // echten Auf/Zu-Wechsel und nicht bei jedem State-Schritt.
  useEffect(() => {
    if (!isOpen) { stopReceiving(); return; }
    if (!canReceive) return;
    startReceiving();
  }, [isOpen, canReceive, startReceiving, stopReceiving]);

  // Auf den E2E-verschlüsselten Konto-Anker lauschen — nur solange der Empfang
  // aktiv ist (der Inbox-Listener reicht ihn app-weit als CustomEvent durch).
  useEffect(() => {
    if (state !== "waiting" && state !== "code") return;
    const handler = (e: Event) => {
      if (processed.current) return;
      const detail = (e as CustomEvent).detail as { sealed?: string; from?: string | null } | undefined;
      const sealed = detail?.sealed;
      const from = detail?.from;
      if (typeof sealed !== "string" || !sealed) return;
      // 1301ab: nur entschlüsseln und ablegen — übernommen wird erst mit Code.
      void decodeReceivedAccountAnchorWithProof(sealed).then((decoded) => {
        if (processed.current) return;
        inbox.current.add({ ...decoded, from: typeof from === "string" && from ? from : null });
        setLegacySeen(inbox.current.hasLegacy);
        setCodedSeen(inbox.current.hasCoded);
        setState((cur) => (cur === "waiting" ? "code" : cur));
      }).catch(() => { /* nicht für dieses Gerät — weiter warten */ });
    };
    window.addEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
    return () => window.removeEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
  }, [state]);

  // 1301ab: Übernehmen mit dem getippten Kurzcode — nur der passende Anker.
  const applyWithCode = useCallback(() => {
    if (processed.current) return;
    const wahl = inbox.current.pick(pairCode);
    if (wahl.kind === "empty") return;
    if (wahl.kind === "only-legacy") { setLegacySeen(true); return; }
    if (wahl.kind === "no-match") { setPairCodeError(t("settings.deviceRelinkCodeWrong")); return; }
    const anchor = wahl.anchor;
    const from = anchor.from;
    processed.current = true;
    setPairCodeError(null);
      void (async () => {
        setState("applying");
        setError(null);
        try {
          const self = loadIdentity();
          const { eudiHash, accountSecret, guardianIds, ackNonce, proofFp, linkProof } = anchor;
          // Ohne Konto-Geheimnis heilt/koppelt der Anker nichts (Sender mit alter App).
          if (!accountSecret) throw new Error("relink_no_secret");
          const localHash = getEudiHash();
          if (!localHash || eudiHash.trim() !== localHash.trim()) {
            // Anker eines ANDEREN Kontos: nicht mehr hart abweisen, sondern die
            // bewusste Übernahme anbieten (Support #88 — ein Gerät mit fälschlich
            // eigenem Konto wird nachträglich Teil des bestehenden Kontos).
            // Kind-Konten sind ausgenommen: der Wechsel würde die Verwalter-
            // Bindung dieses Geräts abstreifen.
            if (isChildAccount()) throw new Error("relink_child_locked");
            const recovered = await recoverByEudiHash(eudiHash);
            if (!recovered.found) throw new Error("relink_error");
            // AL-ID des Ziel-Kontos für die Bestätigung (rein informativ).
            // 1245: Hier stand ein `GET /whoami/<Zielgerät>`. Genau die Auskunft
            // gibt es nicht mehr — „welche AL-ID hat diese Geräte-ID?" ist dem
            // Server verboten (Card 1101a, S2). Nachweisen könnte dieses Gerät
            // sich für das FREMDE Zielgerät ohnehin nicht: es hat dessen privaten
            // Schlüssel nicht. Die AL-ID kommt jetzt aus derselben Antwort, aus
            // der ohnehin Ziel-ID und Name stammen (`/eudi/recover`) — dort ist
            // der Nachweis der Konto-Anker, den der Nutzer gerade eingescannt hat.
            // Fehlt sie (Ziel hat noch keine), nennt die Bestätigung nur den Namen.
            const targetAlId = recovered.existing.alId ?? null;
            const targetName = recovered.existing.profile?.displayName?.trim() || null;
            pendingSwitch.current = {
              eudiHash,
              accountSecret,
              from: typeof from === "string" && from ? from : null,
              ackDeviceId: self?.deviceId,
              ackNonce,
              existing: recovered.existing,
              guardianIds,
              proofFp,
              linkProof: linkProof ?? null,
              targetName,
              targetAlId,
            };
            setSwitchTarget(
              targetName && targetAlId ? `${targetName} (${targetAlId})`
                : targetName || targetAlId || t("settings.deviceRelinkSwitchUnknownAccount"),
            );
            setState("confirm");
            return;
          }
          setAccountSecret(accountSecret);
          // 2941cq: the account's proof fingerprint (taken only where it may stand).
          await takeIncomingAccountProof(proofFp);
          // Sync anhalten: der laufende Manager entschlüsselt bis zum Reload
          // noch mit dem ALTEN Schlüssel — jeder Frame der Gegenseite würde den
          // eben gelöschten Ausfall-Marker sofort wieder setzen. Der Reload
          // startet den Sync ohnehin frisch (der Ack unten läuft über die
          // Pairing-WS, nicht über den Sync-Kanal).
          stopDeviceSync();
          // Alte Ausfall-Beweislage ist mit dem frischen Geheimnis wertlos —
          // Warnung weg; hält der Ausfall an, läuft die Erkennung neu auf.
          clearSyncDecryptFailure();
          // Voller Aufhol-Abgleich nach dem Neustart: während der Ausfall-Zeit
          // gingen Änderungen verloren — Erst-Schnappschuss anfordern, bis er
          // ankommt (Merker überlebt den Reload).
          markDeviceNeedsInitialSnapshot();
          // Wie Tür C: Reload erst NACH dem echten Ack-Versand (an ws.onopen
          // verankert) + Nachlauf, sonst zeigt das scannende Gerät fälschlich
          // „Noch nicht bestätigt"; Fallback, falls die Ack-WS nie öffnet.
          const reloadOnce = (() => {
            let done = false;
            return () => { if (!done) { done = true; window.location.reload(); } };
          })();
          if (typeof from === "string" && from) {
            sendAccountAnchorAck(from, self?.deviceId, () => setTimeout(reloadOnce, 1500), ackNonce);
            setTimeout(reloadOnce, 8000);
          } else {
            setTimeout(reloadOnce, 1500);
          }
        } catch (err) {
          console.error("Neu-Koppeln fehlgeschlagen:", err);
          processed.current = false;
          const code = err instanceof Error ? err.message : "";
          setState("error");
          setError(
            code === "relink_child_locked"
              ? t("settings.deviceRelinkChildLocked")
              : code === "relink_no_secret"
                ? t("settings.deviceRelinkOldSender")
                : t("settings.deviceRelinkError"),
          );
        }
      })();
  }, [pairCode, t]);

  // Bestätigte Konto-Übernahme: altes Konto dieses Geräts aufgeben, dann exakt
  // der Onboarding-Tür-C-Pfad (neue Identität unter dem Ziel-Konto-Anker).
  const confirmSwitch = useCallback(() => {
    const p = pendingSwitch.current;
    if (!p) return;
    pendingSwitch.current = null;
    void (async () => {
      setState("applying");
      setError(null);
      try {
        // Laufenden Geräte-Abgleich anhalten — er gehört noch zum ALTEN Konto.
        stopDeviceSync();
        // Dieses Gerät aus seinem ALTEN Konto herauslösen — und NUR dieses Gerät.
        // Ein Konto-Wechsel darf nie ein ganzes Konto löschen: /account/delete
        // löscht server-seitig ALLE Geräte am selben Hash (collectDeviceIdsForDeletion
        // über den SERVER-Hash, unabhängig vom lokalen), und der device_not_verified-
        // Wächter garantiert das Gegenteil NICHT (eine fehlende Link-Zeile gilt als
        // verified). Also ausschließlich self-unlink (target = eigene ID), das der
        // Server signatur- + verified-gated genau auf dieses Gerät begrenzt. Ohne
        // lokalen Konto-Anker gibt es nichts zu lösen — die dann isolierte alte ID
        // bleibt als verwaiste Zeile zurück und wird vom Inaktivitäts-Auto-Cleanup
        // geräumt (best-effort; scheitert der Aufruf, ändert das nichts am Wechsel).
        const oldIdentity = loadIdentity();
        const oldHash = getEudiHash();
        if (oldHash && oldIdentity) {
          try {
            const trimmed = oldHash.trim();
            const { signature, timestamp } = await signIdentityUnlink(oldIdentity, trimmed, oldIdentity.deviceId);
            await fetch("/identity/unlink", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                eudi_hash: trimmed,
                device_id: oldIdentity.deviceId,
                target_device_id: oldIdentity.deviceId,
                signature,
                timestamp,
                public_key_jwk: oldIdentity.publicKeyJwk,
              }),
            });
          } catch { /* best-effort — verwaiste ID räumt der Auto-Cleanup */ }
        }
        // Lokal ALLES vom alten Konto wipen (wie Konto-Reset) — sonst würden
        // dessen Kontakte/Chats ins neue Konto verschleppt und hochgesynct.
        // Geräte-gebundene UI-Vorlieben und die Datenschutz-Zustimmung der
        // Person überleben (kommen nie per Sync zurück; die Person am Gerät
        // bleibt dieselbe).
        const keepKeys = [LANGUAGE_KEY, DARK_MODE_KEY, PRIVACY_CONSENT_KEY];
        const kept: Array<[(typeof keepKeys)[number], string]> = [];
        for (const k of keepKeys) {
          try {
            const v = localStorage.getItem(k);
            if (v !== null) kept.push([k, v]);
          } catch { /* Quota/Privacy-Mode */ }
        }
        const wiped = await wipeLocalAccount();
        for (const [k, v] of kept) {
          writeLocal(k, v);
        }
        // 2949 (J F5): A file of the native mirror stayed — the old account could
        // come back from it on a later start, into the new one. Do not go on: the
        // switch reports failure, and a retry wipes again (`processed` is reset).
        if (!wiped) throw new Error("switch_wipe_incomplete");
        // 876/1628: Die mitgereisten Verwalter-IDs VOR dem Verknüpfen verankern —
        // `addThisDeviceToEudi` legt die Verwalter-Liste in seinem Lauf an und nimmt
        // dabei nur bezeugte IDs. Steht der Anker erst danach, käme das übernommene
        // Kind-Gerät gesperrt, aber ohne erreichbaren Verwalter an. Leere Liste =
        // kein Kind-Konto / Sender vor 876; dann ändert die Schleife nichts.
        for (const gid of p.guardianIds) addGuardianAnchor(gid);
        // Dem gescannten Konto beitreten — exakt der Tür-C-Pfad des Onboardings.
        await addThisDeviceToEudi(p.eudiHash, p.existing, defaultDeviceName(), { holdIdentity: oldIdentity, linkProof: p.linkProof });
        // Konto-Geheimnis VOR dem Reload persistieren, sonst erzeugt die
        // Boot-Kette ein eigenes (falsches) und der Abgleich bleibt unlesbar.
        setAccountSecret(p.accountSecret);
        // 2941cq: the new account's proof fingerprint — the wipe above cleared the old one.
        await takeIncomingAccountProof(p.proofFp);
        markDeviceNeedsInitialSnapshot();
        // Wie Tür C: Reload erst NACH dem echten Ack-Versand (an ws.onopen
        // verankert) + Nachlauf; Fallback, falls die Ack-WS nie öffnet. Der Ack
        // trägt die ALTE QR-ID — auf sie wartet das scannende Gerät.
        const reloadOnce = (() => {
          let done = false;
          return () => { if (!done) { done = true; window.location.reload(); } };
        })();
        if (p.from) {
          sendAccountAnchorAck(p.from, p.ackDeviceId, () => setTimeout(reloadOnce, 1500), p.ackNonce);
          setTimeout(reloadOnce, 8000);
        } else {
          setTimeout(reloadOnce, 1500);
        }
      } catch (err) {
        // Wirft praktisch nur addThisDeviceToEudi (/identity/link) oder ein
        // unvollständiger Wipe (switch_wipe_incomplete) — das lokale Konto ist
        // dann schon gewipt. Beim nächsten App-Start greift das frische
        // Onboarding, wo Tür C die Kopplung erneut versuchen kann.
        console.error("Konto-Übernahme fehlgeschlagen:", err);
        processed.current = false;
        setState("error");
        // 1951b: kein Fehler, sondern ein Warten auf den Verwalter — der Grund steht darüber.
        setError((err as Error)?.message === "device_held_for_guardian"
          ? t("deviceHold.joinHeld")
          : t("settings.deviceRelinkSwitchError"));
      }
    })();
  }, [t]);

  if (!isOpen) return null;

  return (
    <div className="space-y-3">
        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
          {error && (
            <NoticeBox tone="danger" className="text-sm">
              <p>{error}</p>
            </NoticeBox>
          )}
        </LiveRegion>

        {/* Ansage-Bereich steht vorher schon da (0.1.64): „wird übernommen" löst
            den Code-Zweig ab, als eigener Zweig kam es samt Rolle herein und blieb stumm. */}
        <LiveRegion tone="polite">
          {canReceive && state === "applying" && (
            <div className="flex flex-col items-center gap-3 py-6 text-fg-muted">
              <Loader2 size={24} className="animate-spin text-accent" aria-hidden="true" />
              <p className="text-sm">{t("settings.deviceRelinkApplying")}</p>
            </div>
          )}
        </LiveRegion>

        {/* Ansage-Bereich steht vorher schon da (0.1.64): die Frage „anderes Konto
            übernehmen?" kommt mit einem fremden Anker, während der Mensch wartet.
            Die Knöpfe stehen unten im Zweig, nicht im Bereich — angesagt werden Frage und Warnung. */}
        <LiveRegion tone="assertive">
          {canReceive && (state === "confirm" || state === "rescue") && (
            <div className="space-y-3">
              <div className="flex items-start gap-2">
                <ArrowRightLeft size={18} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-fg leading-relaxed">
                  {t("settings.deviceRelinkSwitchIntro", { account: switchTarget ?? "" })}
                </p>
              </div>
              <NoticeBox tone="warning">
                <p>{t("settings.deviceRelinkSwitchWarning")}</p>
              </NoticeBox>
            </div>
          )}
        </LiveRegion>

        {!canReceive ? (
          // P14: der Grund steht dort, wo es nicht ging — und der Weg zurück
          // gleich daneben, sonst ist das Panel eine Sackgasse.
          <div className="space-y-3">
            <NoticeBox tone="warning" className="text-sm">
              <p>{t("settings.deviceRelinkHardwareHint")}</p>
            </NoticeBox>
            <Button variant="secondary" block onClick={onClose}>
              <X size={18} aria-hidden="true" /> {t("common.cancel")}
            </Button>
          </div>
        ) : state === "applying" ? null : (state === "confirm" || state === "rescue") ? (
          // Frage und Warnung stehen oben im Ansage-Bereich; hier nur die Knöpfe.
          <div className="space-y-2">
            <Button variant="danger" block onClick={() => setState("rescue")}>
              {t("settings.deviceRelinkSwitchConfirm")}
            </Button>
            <Button variant="secondary" block onClick={stopReceiving}>
              <X size={18} aria-hidden="true" /> {t("common.cancel")}
            </Button>
            {/* 2099b: the one rescue step (A22). Cancelling it goes back to the
                question, not out of the panel — nothing has been destroyed yet. */}
            <RescueBeforeWipeDialog
              open={state === "rescue"}
              onProceed={confirmSwitch}
              onCancel={() => setState("confirm")}
            />
          </div>
        ) : (state === "waiting" || state === "code") && qr ? (
          <div className="space-y-3">
            {/* 1301ab: Code-Feld über dem QR — der QR bleibt stehen, damit ein
                zuerst eingetroffener fremder Anker den echten nicht verdrängt. */}
            {/* Ansage-Bereich steht vorher schon da (0.1.64): der Hinweis kommt mit
                einem eintreffenden Anker, während der QR schon steht. */}
            <LiveRegion tone="polite">
              {state === "code" && legacySeen && (
                <NoticeBox tone="warning">
                  <p>{t("settings.deviceRelinkCodeOldDevice")}</p>
                </NoticeBox>
              )}
            </LiveRegion>
            {state === "code" && codedSeen && (
              <div className="space-y-3">
                <TextField
                  form="code"
                  length={PAIR_CODE_LENGTH}
                  charset={PAIR_CODE_CHARSET_RE}
                  value={pairCode}
                  onChange={(v) => { setPairCode(v); setPairCodeError(null); }}
                  label={t("settings.deviceRelinkCodeLabel")}
                  hint={t("settings.deviceRelinkCodeHint")}
                  error={pairCodeError ?? undefined}
                />
                <Button block onClick={applyWithCode} disabled={pairCode.length !== PAIR_CODE_LENGTH}>
                  {t("settings.deviceRelinkCodeButton")}
                </Button>
              </div>
            )}
            <div className="flex justify-center">
              <QrCodeTile
                value={qr}
                ariaLabel={t("settings.deviceCodeQrAlt")}
                maxWidthClass="max-w-[260px]"
              />
            </div>
            <NoticeBox tone="info">
              <p>{t("settings.deviceCodeWaiting")}</p>
            </NoticeBox>
            {/* Der Reparatur-Anlass steht dort, wo der Code steht — als zweiter
                Grund, denselben Code zu zeigen, statt als eigene Karte, die
                niemand aufklappt, der nur ein Gerät dazunehmen will (1349f). */}
            <p className="text-xs text-fg-muted leading-relaxed">{t("settings.deviceCodeRepairHint")}</p>
            {/* 2098aa: Derselbe Code als Text, im Baustein statt als
                selbstgebauter Knopf. Hier stand ein eigener „Code kopieren" mit
                eigenem `copied`-Zustand — genau das Muster, das 0.1.46 abschafft:
                dieselbe Sache sah an jeder Stelle anders aus, und der Wert lebte
                nur in der Zwischenablage, wo ihn niemand nachsehen konnte. Der
                Einstieg (`OnboardingScreen`, Weg 2) zeigt denselben Code jetzt
                genauso, und das ist derselbe Griff für dasselbe Kennzeichen.
                Der Kopier-Knopf gehört dem Baustein; scheitert die
                Zwischenablage, braucht es keine Meldung, weil der Text dasteht. */}
            <ReadoutField
              value={qr}
              label={t("settings.deviceCodeTextLabel")}
            />
            <Button variant="secondary" block onClick={onClose}>
              <X size={18} aria-hidden="true" /> {t("settings.deviceCodeHide")}
            </Button>
          </div>
        ) : (
          // Der Code wird gerade gebaut (`buildDeviceAddQrPayload` ist async und
          // legt bei Hardware-Identität einmalig den Siegel-Schlüssel an), oder
          // ein Fehler hat den Empfang angehalten: erneut anbieten, nie stumm
          // leer bleiben (P14).
          <div className="space-y-2">
            <Button block onClick={startReceiving}>
              <Copy size={18} aria-hidden="true" /> {t("settings.deviceCodeShowAgain")}
            </Button>
            <Button variant="secondary" block onClick={onClose}>
              <X size={18} aria-hidden="true" /> {t("common.cancel")}
            </Button>
          </div>
        )}
    </div>
  );
}
