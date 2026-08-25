/**
 * AddDeviceByQrCard — „Gerät per QR hinzufügen" (Aufgabe 503e). Sitzt an der
 * Geräte-Liste (CloudDeviceBackupTab), wo ein Gerät dazukommt; 578 hatte die
 * Karte in die Wolke-Einstellung verschoben, 755 hat sie zurückgeholt.
 *
 * Dieses (bestehende) Gerät scannt den QR eines NEUEN Geräts (das in seinem
 * Onboarding den QR zeigt), prüft die Selbst-Zertifizierung und stellt den
 * eigenen Account-Anker (eudi_hash) Ende-zu-Ende verschlüsselt per Inbox-Relay
 * zu. Das neue Gerät verknüpft sich dann selbst.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { Check, X, Loader2, QrCode, Camera } from "lucide-react";
import { QrCameraScanner, getCameras } from "@/app/lib/qr-scanner";
import { parseDeviceAddQrPayload, sendAccountAnchorToNewDevice, waitForAccountAnchorAck, type DeviceAddQr } from "@/app/lib/device-pairing";
import { ensureChildAccountAnchor } from "@/app/lib/fsk-actions";
import SettingsCard from "../SettingsCard";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import { isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import TextField from "../TextField";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

export interface AddDeviceByQrCardProps {
  t: TFn;
  onLinked?: () => void;
  /**
   * 876: Abweichender Zustell-Weg. Ohne den Prop stellt die Karte den EIGENEN
   * Konto-Anker zu (Normalfall „mein zweites Gerät"). Der Verwalter-Weg
   * („Kind-Gerät ersetzen") übergibt hier stattdessen den Anker des KIND-Kontos.
   * Der Rest — Scannen, Code einfügen, Warten auf die Empfangs-Bestätigung,
   * Fehler-/Erfolgs-Zustände — bleibt derselbe Baustein.
   */
  deliver?: (target: DeviceAddQr) => Promise<void>;
  /**
   * 1348a: Zeigt „Stattdessen Code einfügen" an. Standard `true` — hier wird ein
   * Nest-Speicher-Gerät gekoppelt, das keine Kamera und keinen Bildschirm für
   * einen QR hat und seinen Koppel-Code stattdessen als Zeile auf die Konsole
   * druckt (`daemon/nest/nest-config.js`, Print-Code-Only). Für den Weg dagegen,
   * auf dem ein zweites HANDY dazukommt, gibt es diesen Code nirgends: das neue
   * Handy zeigt im Einstieg einen QR, sonst nichts. Aras stand genau davor —
   * „diesen CODE gibts es nirgendwo und wir brauchen es nicht". Darum dort
   * `false`; gelöscht wird der Weg NICHT, sonst wäre ein Nest ohne Kamera gar
   * nicht mehr koppelbar (P5).
   */
  allowPasteCode?: boolean;
  /** Überschreibt Titel/Erklärung/Erfolgstext für den Verwalter-Weg. */
  title?: string;
  hint?: string;
  sentText?: string;
  sendErrorText?: string;
}

export default function AddDeviceByQrCard({
  t, onLinked, deliver, allowPasteCode = true, title, hint, sentText, sendErrorText,
}: AddDeviceByQrCardProps) {
  // 593a: Weitere Geräte hinzufügen ist eine kritische Aktion — ein unbestätigtes
  // Gerät darf seinen Konto-Anker nicht an ein neues Gerät weitergeben.
  const trusted = useDeviceTrust();
  // 755 (Aras, Support #84): Ein Kind ohne EUDI (FSK 0/6, vom Verwalter gesetzt)
  // kann die Geräte-Bestätigung nicht selbst leisten — es hat keinen echten
  // Ausweis, sein Konto ist server-seitig nie eudi_verified und darum hier immer
  // `!trusted`. Für so ein Kind koppelt der Elternteil das Gerät direkt (er
  // bedient physisch das Kind-Handy); die EUDI-Sperre entfällt gezielt NUR für
  // dieses Konto. Endgültige, an die FSK-Stufe gekoppelte Regel (kein
  // Testphasen-Hack): ab FSK 12 ist EUDI ohnehin Pflicht (siehe auth/fsk.ts), da
  // greift die normale „Gerät bestätigen"-Bestätigung wie beim Erwachsenen-Konto.
  const childBelowEudiAge = isChildAccount() && loadFskLevel() < 12;
  const scannerRef = useRef<QrCameraScanner | null>(null);
  const scanProcessed = useRef(false);
  const [scanActive, setScanActive] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'unconfirmed' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  // Manueller Pfad für Geräte ohne Kamera (Nest-Speicher-Gerät auf einem Server,
  // Aufgabe 577c): den im Terminal angezeigten Koppel-Code einfügen statt scannen.
  const [pasteActive, setPasteActive] = useState(false);
  const [pasteCode, setPasteCode] = useState('');

  // 582i: Anker zustellen UND auf die Empfangs-Bestätigung des neuen Geräts warten,
  // bevor wir Erfolg melden. Der Relay selbst ist best-effort (kein Zustell-Beleg) —
  // ohne Bestätigung würde „verbunden" auch erscheinen, wenn das neue Gerät offline
  // war. Listener VOR dem Senden registrieren (kein Race).
  const deliverAnchor = useCallback(async (target: DeviceAddQr) => {
    setState('sending');
    try {
      // Support #88: fürs Kind-Konto den Anker ggf. erst erzeugen (755), bevor
      // er ans neue Gerät geht. Die Server-Nachmeldung des Ankers (falls die
      // damalige Registrierung fehlschlug) macht sendAccountAnchorToNewDevice
      // selbst — zentral für alle Sende-Pfade. Beim Verwalter-Weg (876) entfällt
      // beides: dort geht der Anker eines FREMDEN (Kind-)Kontos raus, den der
      // Aufrufer schon beim Server geholt hat.
      if (!deliver) await ensureChildAccountAnchor();
      const ackPromise = waitForAccountAnchorAck(target.deviceId);
      if (deliver) await deliver(target);
      else await sendAccountAnchorToNewDevice(target);
      const confirmed = await ackPromise;
      setState(confirmed ? 'sent' : 'unconfirmed');
      if (confirmed) onLinked?.();
      return confirmed;
    } catch (err) {
      console.error('Geräte-Anker senden fehlgeschlagen:', err);
      setState('error');
      setError(sendErrorText ?? t('settings.deviceAddSendError'));
      return false;
    }
  }, [t, onLinked, deliver, sendErrorText]);

  const submitPastedCode = useCallback(async () => {
    setError(null);
    const target = await parseDeviceAddQrPayload(pasteCode.trim());
    if (!target) { setError(t('settings.deviceAddPasteInvalid')); return; }
    setPasteActive(false);
    setPasteCode('');
    await deliverAnchor(target);
  }, [pasteCode, t, deliverAnchor]);

  const stopScanner = useCallback(() => {
    if (scannerRef.current) {
      scannerRef.current.stop().catch(() => {});
      scannerRef.current.clear();
      scannerRef.current = null;
    }
    setScanActive(false);
  }, []);

  useEffect(() => () => stopScanner(), [stopScanner]);

  const startScanner = useCallback(async () => {
    setError(null);
    setState('idle');
    setScanActive(true);
    scanProcessed.current = false;
    await new Promise((r) => setTimeout(r, 100));
    const el = document.getElementById('device-add-scan-region');
    if (!el) { setError(t('settings.fskParentCameraError')); setScanActive(false); return; }
    try {
      const cameras = await Promise.race([
        getCameras(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
      ]);
      if (!cameras.length) { setError(t('settings.fskParentNoCamera')); setScanActive(false); return; }
      const scanner = new QrCameraScanner('device-add-scan-region');
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decoded) => {
          if (scanProcessed.current) return;
          const target = await parseDeviceAddQrPayload(decoded.trim());
          if (!target) return; // Kein gültiger Geräte-QR — weiter scannen.
          scanProcessed.current = true;
          try { await scanner.stop(); } catch { /* schon gestoppt */ }
          try { scanner.clear(); } catch { /* schon geleert */ }
          scannerRef.current = null;
          setScanActive(false);
          const ok = await deliverAnchor(target);
          // Ohne Erfolg (Fehler ODER unbestätigt) wieder scannbar machen.
          if (!ok) scanProcessed.current = false;
        },
        () => {},
      );
    } catch (e) {
      console.error('Geräte-Scanner-Fehler:', e);
      setError(t('settings.fskParentCameraError'));
      setScanActive(false);
    }
  }, [t, deliverAnchor]);

  return (
    <SettingsCard className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg shrink-0 bg-accent-soft text-accent">
          <QrCode size={20} aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-fg">{title ?? t('settings.deviceAddTitle')}</p>
          <p className="text-xs text-fg-muted leading-relaxed mt-0.5">{hint ?? t('settings.deviceAddHint')}</p>
        </div>
      </div>

      {error && <NoticeBox tone="danger" className="text-sm"><p role="alert">{error}</p></NoticeBox>}

      {state === 'sent' ? (
        <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
          <p role="status">{sentText ?? t('settings.deviceAddSent')}</p>
        </NoticeBox>
      ) : state === 'unconfirmed' ? (
        // 582i: Anker abgeschickt, aber das neue Gerät hat sich nicht gemeldet —
        // vermutlich offline. KEIN falscher Erfolg, Hinweis statt Häkchen.
        <NoticeBox tone="warning" className="space-y-3">
          <p role="status">{t('settings.deviceAddUnconfirmed')}</p>
          <Button variant="secondary" block onClick={() => { setState('idle'); setError(null); }}>
            {t('settings.deviceAddRetry')}
          </Button>
        </NoticeBox>
      ) : scanActive ? (
        <div className="space-y-3">
          {/* bg-black bleibt: das ist die Flaeche, auf der das Kamerabild laeuft —
              Inhalt, keine Theme-Flaeche (0.1.27). */}
          <div id="device-add-scan-region" className="w-full aspect-square rounded-2xl overflow-hidden bg-black" />
          <Button variant="secondary" block onClick={stopScanner}>
            <X size={18} aria-hidden="true" /> {t('common.cancel')}
          </Button>
        </div>
      ) : pasteActive ? (
        <div className="space-y-3">
          {/* Der Hinweis haengt jetzt als `hint` am Feld — so liest ihn die
              Sprachausgabe mit dem Feld zusammen vor (0.1.37), statt als loser
              Absatz darueber. */}
          <TextField
            form="multiline"
            value={pasteCode}
            onChange={setPasteCode}
            ariaLabel={t('settings.deviceAddPastePlaceholder')}
            placeholder={t('settings.deviceAddPastePlaceholder')}
            hint={t('settings.deviceAddPasteHint')}
            rows={4}
            size="sm"
          />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { setPasteActive(false); setPasteCode(''); setError(null); }}>
              {t('settings.deviceAddPasteCancel')}
            </Button>
            <Button className="flex-1" onClick={submitPastedCode} disabled={!pasteCode.trim()}>
              {t('settings.deviceAddPasteConnect')}
            </Button>
          </div>
        </div>
      ) : state === 'sending' ? (
        <div className="flex items-center justify-center gap-2 py-4 text-fg-muted" role="status">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          <span className="text-sm">{t('settings.deviceAddSending')}</span>
        </div>
      ) : (!trusted && !childBelowEudiAge) ? (
        <DeviceConfirmBanner />
      ) : (
        <div className="space-y-2">
          <Button block onClick={startScanner}>
            <Camera size={18} aria-hidden="true" /> {t('settings.deviceAddScanBtn')}
          </Button>
          {allowPasteCode && (
            <Button variant="secondary" block onClick={() => { setPasteActive(true); setError(null); setState('idle'); }}>
              {t('settings.deviceAddPasteBtn')}
            </Button>
          )}
        </div>
      )}
    </SettingsCard>
  );
}
