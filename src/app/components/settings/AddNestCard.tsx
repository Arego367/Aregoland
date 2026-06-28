/**
 * AddNestCard — „Nest hinzufügen" (Aufgabe 598b).
 *
 * Verbindet einen eigenen Server-Knoten (daemon/nest/) mit GEGENSEITIGEM Beweis an
 * dieses Konto: ein Code in jede Richtung, damit kein Mitleser sich dazwischen-
 * schiebt.
 *
 *  1. Der Nutzer fügt den im Server-Terminal gezeigten CODE S ein.
 *  2. Die Karte zeigt „Ein Nest will sich verbinden" mit den Knoten-Infos
 *     (wer/was/wo/wann) → Annehmen / Ablehnen.
 *  3. Bei Annehmen erzeugt die App CODE A, ZEIGT ihn an und schickt ihn —
 *     zusammen mit dem Konto-Anker — Ende-zu-Ende verschlüsselt an den Knoten.
 *  4. Der Nutzer tippt Code A im Terminal ein; der Knoten verknüpft sich und
 *     bestätigt. Erst dann meldet die Karte Erfolg.
 */

import { useState, useCallback } from "react";
import { Check, Loader2, Server, Terminal } from "lucide-react";
import {
  parseNestPairCode,
  generateCodeA,
  sendNestPairAnchor,
  waitForNestPairAck,
  type NestPairInfo,
} from "@/app/lib/nest-pairing";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import SettingsCard from "../SettingsCard";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import i18n from "@/i18n/i18n";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type State = 'idle' | 'paste' | 'codeA' | 'sent' | 'unconfirmed' | 'error';

const ACK_TIMEOUT_MS = 180000; // 3 min — der Nutzer wechselt zum Terminal und tippt Code A

export default function AddNestCard({ t, onLinked }: { t: TFn; onLinked?: () => void }) {
  // Wie beim Geräte-Hinzufügen: den Konto-Anker weitergeben ist eine kritische
  // Aktion — nur auf einem EUDI-bestätigten Gerät.
  const trusted = useDeviceTrust();
  const [state, setState] = useState<State>('idle');
  const [pasteCode, setPasteCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Geparster Knoten aus Code S — Grundlage für den Annehmen-Dialog.
  const [target, setTarget] = useState<NestPairInfo | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [codeA, setCodeA] = useState('');

  // Auf die Erfolgs-Bestätigung des Knotens warten (er hat Code A geprüft).
  const armWait = useCallback(async (deviceId: string) => {
    const confirmed = await waitForNestPairAck(deviceId, ACK_TIMEOUT_MS);
    setState((cur) => (cur === 'codeA' ? (confirmed ? 'sent' : 'unconfirmed') : cur));
    if (confirmed) onLinked?.();
  }, [onLinked]);

  const submitPastedCode = useCallback(async () => {
    setError(null);
    const parsed = await parseNestPairCode(pasteCode.trim());
    if (!parsed) { setError(t('settings.nestAddInvalid')); return; }
    setTarget(parsed);
    setConfirmOpen(true);
  }, [pasteCode, t]);

  // Annehmen: Code A erzeugen, anzeigen, verschlüsselt mit dem Anker zustellen und
  // auf die Bestätigung warten. Den Ack-Listener VOR dem Senden registrieren (kein
  // verlorener Ack) — wie beim Geräte-Hinzufügen.
  const accept = useCallback(async () => {
    if (!target) return;
    setConfirmOpen(false);
    const code = generateCodeA();
    setCodeA(code);
    setError(null);
    setState('codeA');
    const ackPromise = waitForNestPairAck(target.deviceId, ACK_TIMEOUT_MS);
    try {
      await sendNestPairAnchor(target, code);
    } catch (err) {
      console.error('Nest-Anker senden fehlgeschlagen:', err);
      setError(t('settings.nestAddSendError'));
      setState('error');
      return;
    }
    const confirmed = await ackPromise;
    setState((cur) => (cur === 'codeA' ? (confirmed ? 'sent' : 'unconfirmed') : cur));
    if (confirmed) onLinked?.();
  }, [target, t, onLinked]);

  const reject = useCallback(() => {
    setConfirmOpen(false);
    setTarget(null);
    setPasteCode('');
    setState('idle');
  }, []);

  const restart = useCallback(() => {
    setState('idle');
    setTarget(null);
    setPasteCode('');
    setCodeA('');
    setError(null);
  }, []);

  const keepWaiting = useCallback(() => {
    if (!target) return;
    setState('codeA');
    void armWait(target.deviceId);
  }, [target, armWait]);

  const formatTs = (iso?: string): string | null => {
    if (!iso) return null;
    try { return new Date(iso).toLocaleString(i18n.language); } catch { return iso; }
  };

  return (
    <SettingsCard className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg shrink-0 bg-accent-soft text-accent">
          <Server size={20} aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-fg">{t('settings.nestAddTitle')}</p>
          <p className="text-xs text-fg-muted leading-relaxed mt-0.5">{t('settings.nestAddHint')}</p>
        </div>
      </div>

      {error && <NoticeBox tone="danger" className="text-sm"><p role="alert">{error}</p></NoticeBox>}

      {state === 'sent' ? (
        <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
          <p role="status">{t('settings.nestAddSent')}</p>
        </NoticeBox>
      ) : state === 'codeA' || state === 'unconfirmed' ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-line bg-surface-2 p-4 text-center space-y-2">
            <p className="text-xs font-medium text-fg-muted flex items-center justify-center gap-1.5">
              <Terminal size={14} aria-hidden="true" /> {t('settings.nestAddCodeATitle')}
            </p>
            <p className="text-3xl font-mono font-bold tracking-[0.3em] text-fg select-all" aria-label={codeA.split('').join(' ')}>
              {codeA}
            </p>
            <p className="text-xs text-fg-muted leading-relaxed">{t('settings.nestAddCodeAHint')}</p>
          </div>
          {state === 'codeA' ? (
            <div className="flex items-center justify-center gap-2 py-1 text-fg-muted" role="status">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span className="text-sm">{t('settings.nestAddWaiting')}</span>
            </div>
          ) : (
            <NoticeBox tone="warning" className="space-y-3">
              <p role="status">{t('settings.nestAddUnconfirmed')}</p>
              <div className="flex gap-2">
                <Button variant="secondary" block onClick={restart}>{t('settings.nestAddRestart')}</Button>
                <Button block onClick={keepWaiting}>{t('settings.nestAddKeepWaiting')}</Button>
              </div>
            </NoticeBox>
          )}
        </div>
      ) : state === 'paste' ? (
        <div className="space-y-3">
          <p className="text-xs text-fg-muted leading-relaxed">{t('settings.nestAddPasteHint')}</p>
          <textarea
            value={pasteCode}
            onChange={(e) => setPasteCode(e.target.value)}
            placeholder={t('settings.nestAddPastePlaceholder')}
            rows={3}
            aria-label={t('settings.nestAddPastePlaceholder')}
            className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm font-mono break-all placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => { setState('idle'); setPasteCode(''); setError(null); }}>
              {t('settings.nestAddPasteCancel')}
            </Button>
            <Button block onClick={submitPastedCode} disabled={!pasteCode.trim()}>
              {t('settings.nestAddPasteConnect')}
            </Button>
          </div>
        </div>
      ) : !trusted ? (
        <DeviceConfirmBanner />
      ) : (
        <Button block onClick={() => { setState('paste'); setError(null); }}>
          {t('settings.nestAddPasteBtn')}
        </Button>
      )}

      {/* „Ein Nest will sich verbinden" — bewusster Sicherheits-Schritt mit den
          sichtbaren Knoten-Infos (wer/was/wo/wann). */}
      <CenteredAlertDialog
        open={confirmOpen}
        onOpenChange={(next) => { if (!next) reject(); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl"><Server size={32} className="text-accent" aria-hidden="true" /></div>
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t('settings.nestAddConfirmTitle')}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">{t('settings.nestAddConfirmBody')}</AlertDialogDescription>
        {target && (
          <dl className="text-sm bg-surface-2 rounded-xl border border-line divide-y divide-line mb-6">
            {target.name && (
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t('settings.nestAddInfoName')}</dt>
                <dd className="text-fg font-medium text-end break-all">{target.name}</dd>
              </div>
            )}
            {target.host && (
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t('settings.nestAddInfoHost')}</dt>
                <dd className="text-fg font-medium text-end break-all">{target.host}</dd>
              </div>
            )}
            {target.os && (
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t('settings.nestAddInfoOs')}</dt>
                <dd className="text-fg font-medium text-end break-all">{target.os}</dd>
              </div>
            )}
            {formatTs(target.ts) && (
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t('settings.nestAddInfoTime')}</dt>
                <dd className="text-fg font-medium text-end break-all">{formatTs(target.ts)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3 px-4 py-2.5">
              <dt className="text-fg-muted shrink-0">{t('settings.nestAddInfoId')}</dt>
              <dd className="text-fg font-mono text-xs text-end break-all">{target.deviceId}</dd>
            </div>
          </dl>
        )}
        <div className="flex flex-col gap-2">
          <Button onClick={accept} block>{t('settings.nestAddAccept')}</Button>
          <AlertDialogCancel asChild>
            <Button variant="secondary" className="border border-line" block>{t('settings.nestAddReject')}</Button>
          </AlertDialogCancel>
        </div>
      </CenteredAlertDialog>
    </SettingsCard>
  );
}
