/**
 * RelinkThisDeviceCard — „Dieses Gerät neu koppeln" (Heilungsweg für den
 * Abgleich-Ausfall nach dem Konto-Geheimnis-Wechsel, Befund 662p).
 *
 * Ein BESTANDSGERÄT, dem das (richtige) Konto-Geheimnis fehlt — es trifft seine
 * Geschwister-Geräte, kann deren Abgleich aber nicht mehr entschlüsseln — holt
 * sich das Geheimnis hier neu, OHNE das Konto zurückzusetzen: dieselbe
 * Empfangs-Mechanik wie Onboarding-Tür C (QR zeigen, auf den E2E-verschlüsselten
 * Konto-Anker lauschen), nur dass Identität und lokale Daten unangetastet
 * bleiben. Aus dem Anker wird AUSSCHLIESSLICH das Konto-Geheimnis übernommen
 * (account-secret.ts) — keine neue Geräte-ID, kein /identity/link, kein Wipe.
 *
 * Ablauf: „Empfang starten" → QR mit der EIGENEN öffentlichen Identität zeigen
 * (buildDeviceAddQrPayload) → ein funktionierendes Gerät desselben Kontos scannt
 * ihn („Gerät per QR hinzufügen", AddDeviceByQrCard/QRCodeScreen) und stellt den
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
import { RefreshCcw, Loader2, Copy, Check, X, ArrowRightLeft } from "lucide-react";
import {
  loadIdentity,
  getEudiHash,
  isChildAccount,
  recoverByEudiHash,
  addThisDeviceToEudi,
  defaultDeviceName,
  signIdentityUnlink,
  type RecoverFoundResult,
} from "@/app/auth/identity";
import { setAccountSecret } from "@/app/auth/account-secret";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import {
  buildDeviceAddQrPayload,
  decodeReceivedAccountAnchor,
  sendAccountAnchorAck,
  DEVICE_ADD_ANCHOR_EVENT,
} from "@/app/lib/device-pairing";
import { markDeviceNeedsInitialSnapshot, clearSyncDecryptFailure, stopDeviceSync } from "@/app/lib/device-sync";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import QrCodeTile from "../QrCodeTile";
import Button from "../Button";
import NoticeBox from "../NoticeBox";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

interface Props {
  t: TFn;
  isOpen: boolean;
  onToggle: () => void;
}

type RelinkState = "idle" | "waiting" | "confirm" | "applying" | "error";

/** Anstehende Konto-Übernahme — zwischen Anker-Empfang und Nutzer-Bestätigung
 *  festgehalten (Anker-Inhalt + geladener Ziel-Konto-Stand + Anzeige-Infos). */
interface PendingSwitch {
  eudiHash: string;
  accountSecret: string;
  from: string | null;
  /** Geräte-ID aus dem gezeigten QR — der Ack muss sie tragen, nicht die neue. */
  ackDeviceId: string | undefined;
  existing: RecoverFoundResult;
  targetName: string | null;
  targetAlId: string | null;
}

export default function RelinkThisDeviceCard({ t, isOpen, onToggle }: Props) {
  const [state, setState] = useState<RelinkState>("idle");
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const processed = useRef(false);
  const pendingSwitch = useRef<PendingSwitch | null>(null);

  // Hardware-Schlüssel können den ECDH-Anker nicht entschlüsseln — Empfang unmöglich.
  const canReceive = useMemo(() => !!loadIdentity()?.privateKeyJwk, []);

  const stopReceiving = useCallback(() => {
    processed.current = false;
    pendingSwitch.current = null;
    setQr(null);
    setState("idle");
    setError(null);
    setCopied(false);
    setSwitchTarget(null);
  }, []);

  const startReceiving = useCallback(() => {
    const id = loadIdentity();
    if (!id) return;
    processed.current = false;
    setError(null);
    setCopied(false);
    // 876y: async, weil ein Gerät mit Hardware-Identität dabei seinen
    // Siegel-Schlüssel anlegt (einmalig) und ihn in den Code aufnimmt.
    void buildDeviceAddQrPayload(id).then(setQr).catch(() => setQr(null));
    setState("waiting");
  }, []);

  // Karte zugeklappt → Empfang beenden (kein stiller Empfang im Hintergrund).
  useEffect(() => {
    if (!isOpen) stopReceiving();
  }, [isOpen, stopReceiving]);

  // Auf den E2E-verschlüsselten Konto-Anker lauschen — nur solange der Empfang
  // aktiv ist (der Inbox-Listener reicht ihn app-weit als CustomEvent durch).
  useEffect(() => {
    if (state !== "waiting" && state !== "applying") return;
    const handler = (e: Event) => {
      if (processed.current) return;
      const detail = (e as CustomEvent).detail as { sealed?: string; from?: string | null } | undefined;
      const sealed = detail?.sealed;
      const from = detail?.from;
      if (typeof sealed !== "string" || !sealed) return;
      processed.current = true;
      void (async () => {
        setState("applying");
        setError(null);
        try {
          const self = loadIdentity();
          const { eudiHash, accountSecret } = await decodeReceivedAccountAnchor(sealed);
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
              existing: recovered.existing,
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
            sendAccountAnchorAck(from, self?.deviceId, () => setTimeout(reloadOnce, 1500));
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
    };
    window.addEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
    return () => window.removeEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
  }, [state, t]);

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
        const keepKeys = ["aregoland_language", "aregoland_dark_mode", "aregoland_privacy_consent"];
        const kept: Record<string, string> = {};
        for (const k of keepKeys) {
          try {
            const v = localStorage.getItem(k);
            if (v !== null) kept[k] = v;
          } catch { /* Quota/Privacy-Mode */ }
        }
        await wipeLocalAccount();
        for (const [k, v] of Object.entries(kept)) {
          try { localStorage.setItem(k, v); } catch { /* Quota */ }
        }
        // Dem gescannten Konto beitreten — exakt der Tür-C-Pfad des Onboardings.
        await addThisDeviceToEudi(p.eudiHash, p.existing, defaultDeviceName());
        // Konto-Geheimnis VOR dem Reload persistieren, sonst erzeugt die
        // Boot-Kette ein eigenes (falsches) und der Abgleich bleibt unlesbar.
        setAccountSecret(p.accountSecret);
        markDeviceNeedsInitialSnapshot();
        // Wie Tür C: Reload erst NACH dem echten Ack-Versand (an ws.onopen
        // verankert) + Nachlauf; Fallback, falls die Ack-WS nie öffnet. Der Ack
        // trägt die ALTE QR-ID — auf sie wartet das scannende Gerät.
        const reloadOnce = (() => {
          let done = false;
          return () => { if (!done) { done = true; window.location.reload(); } };
        })();
        if (p.from) {
          sendAccountAnchorAck(p.from, p.ackDeviceId, () => setTimeout(reloadOnce, 1500));
          setTimeout(reloadOnce, 8000);
        } else {
          setTimeout(reloadOnce, 1500);
        }
      } catch (err) {
        // Wirft praktisch nur addThisDeviceToEudi (/identity/link) — das lokale
        // Konto ist dann schon gewipt. Beim nächsten App-Start greift das frische
        // Onboarding, wo Tür C die Kopplung erneut versuchen kann.
        console.error("Konto-Übernahme fehlgeschlagen:", err);
        processed.current = false;
        setState("error");
        setError(t("settings.deviceRelinkSwitchError"));
      }
    })();
  }, [t]);

  const copyCode = useCallback(async () => {
    if (!qr) return;
    try {
      await navigator.clipboard.writeText(qr);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* Clipboard nicht verfügbar — QR bleibt der Weg */ }
  }, [qr]);

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.deviceRelinkTitle")}
      leading={<SectionTile icon={RefreshCcw} tone="cyan" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted leading-relaxed">{t("settings.deviceRelinkIntro")}</p>

        {error && (
          <NoticeBox tone="danger" className="text-sm">
            <p role="alert">{error}</p>
          </NoticeBox>
        )}

        {!canReceive ? (
          <NoticeBox tone="warning" className="text-sm">
            <p>{t("settings.deviceRelinkHardwareHint")}</p>
          </NoticeBox>
        ) : state === "applying" ? (
          <div className="flex flex-col items-center gap-3 py-6 text-fg-muted" role="status">
            <Loader2 size={24} className="animate-spin text-accent" aria-hidden="true" />
            <p className="text-sm">{t("settings.deviceRelinkApplying")}</p>
          </div>
        ) : state === "confirm" ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              <ArrowRightLeft size={18} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-sm text-fg leading-relaxed">
                {t("settings.deviceRelinkSwitchIntro", { account: switchTarget ?? "" })}
              </p>
            </div>
            <NoticeBox tone="warning">
              <p role="alert">{t("settings.deviceRelinkSwitchWarning")}</p>
            </NoticeBox>
            <div className="space-y-2">
              <Button variant="danger" block onClick={confirmSwitch}>
                {t("settings.deviceRelinkSwitchConfirm")}
              </Button>
              <Button variant="secondary" block onClick={stopReceiving}>
                <X size={18} aria-hidden="true" /> {t("common.cancel")}
              </Button>
            </div>
          </div>
        ) : state === "waiting" && qr ? (
          <div className="space-y-3">
            <div className="flex justify-center">
              <QrCodeTile
                value={qr}
                ariaLabel={t("settings.deviceRelinkQrAlt")}
                maxWidthClass="max-w-[260px]"
              />
            </div>
            <NoticeBox tone="info">
              <p>{t("settings.deviceRelinkWaiting")}</p>
            </NoticeBox>
            <div className="space-y-2">
              <Button variant="secondary" block onClick={copyCode}>
                {copied
                  ? <><Check size={18} aria-hidden="true" /> {t("settings.deviceRelinkCodeCopied")}</>
                  : <><Copy size={18} aria-hidden="true" /> {t("settings.deviceRelinkCopyCode")}</>}
              </Button>
              <Button variant="secondary" block onClick={stopReceiving}>
                <X size={18} aria-hidden="true" /> {t("common.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <Button block onClick={startReceiving}>
            <RefreshCcw size={18} aria-hidden="true" /> {t("settings.deviceRelinkStart")}
          </Button>
        )}
      </div>
    </CollapsibleSection>
  );
}
