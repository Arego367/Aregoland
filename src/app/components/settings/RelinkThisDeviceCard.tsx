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
 * Anker zu → hier prüfen (eudi_hash MUSS zum lokalen Konto passen; ein fremdes
 * Konto wird abgewiesen), Konto-Geheimnis übernehmen, Erst-Schnappschuss-Marker
 * setzen (voller Aufhol-Abgleich nach dem Neustart) → Ack an das scannende Gerät,
 * dann Reload (die Boot-Kette leitet Sync-/Cloud-Schlüssel neu ab).
 *
 * Geräte mit Hardware-Schlüssel (WebAuthn/Android-Keystore) können den
 * ECDH-Umschlag nicht entschlüsseln — für sie zeigt die Karte einen Hinweis
 * statt des Start-Knopfs.
 */

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { RefreshCcw, Loader2, Copy, Check, X } from "lucide-react";
import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import { setAccountSecret } from "@/app/auth/account-secret";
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

type RelinkState = "idle" | "waiting" | "applying" | "error";

export default function RelinkThisDeviceCard({ t, isOpen, onToggle }: Props) {
  const [state, setState] = useState<RelinkState>("idle");
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const processed = useRef(false);

  // Hardware-Schlüssel können den ECDH-Anker nicht entschlüsseln — Empfang unmöglich.
  const canReceive = useMemo(() => !!loadIdentity()?.privateKeyJwk, []);

  const stopReceiving = useCallback(() => {
    processed.current = false;
    setQr(null);
    setState("idle");
    setError(null);
    setCopied(false);
  }, []);

  const startReceiving = useCallback(() => {
    const id = loadIdentity();
    if (!id) return;
    processed.current = false;
    setError(null);
    setCopied(false);
    setQr(buildDeviceAddQrPayload(id));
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
          // Nur das EIGENE Konto heilen: ein Anker eines fremden Kontos wird
          // abgewiesen — Konto-Wechsel läuft weiter über den Reset-Weg.
          const localHash = getEudiHash();
          if (!localHash || eudiHash.trim() !== localHash.trim()) {
            throw new Error("relink_wrong_account");
          }
          // Ohne Konto-Geheimnis heilt der Anker nichts (Sender mit alter App).
          if (!accountSecret) throw new Error("relink_no_secret");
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
            code === "relink_wrong_account"
              ? t("settings.deviceRelinkWrongAccount")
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
