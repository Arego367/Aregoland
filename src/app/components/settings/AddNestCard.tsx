/**
 * AddNestCard — „Nest hinzufügen" (Aufgabe 598b, Kurzcodes 598h).
 *
 * Verbindet einen eigenen Server-Knoten (daemon/nest/) mit GEGENSEITIGEM Beweis an
 * dieses Konto: ein KURZER (6-Zeichen), tippbarer Code in jede Richtung — kein
 * langes Key-Material, kein Copy-Paste.
 *
 *  1. Der Nutzer tippt den im Server-Terminal gezeigten 12-Zeichen-CODE S ein (5147:
 *     der alte 6-Zeichen-Code ohne Schlüssel-Prüfung geht nicht mehr). Die
 *     App löst ihn beim Signaling-Server ein (`redeemNestPairCode`).
 *  2. Die Karte zeigt „Ein Nest will sich verbinden" mit den Knoten-Infos
 *     (wer/was/wo/wann — KEINE technische ID) → Annehmen / Ablehnen.
 *  3. Bei Annehmen erzeugt die App CODE A (6 Zeichen), ZEIGT ihn an und schickt ihn —
 *     zusammen mit dem Konto-Anker — Ende-zu-Ende verschlüsselt an den Knoten.
 *  4. Der Nutzer tippt Code A im Terminal ein; der Knoten verknüpft sich und
 *     bestätigt. Erst dann meldet die Karte Erfolg.
 */

import { useState, useCallback } from "react";
import { Check, Loader2, Server } from "lucide-react";
import {
  redeemNestPairCodeChecked,
  generateCodeA,
  sendNestPairAnchor,
  waitForNestPairAck,
  type NestPairInfo,
} from "@/app/lib/nest-pairing";
import { DeviceHeldError, accountGuardianNames, joinGuardianNames } from "@/app/lib/device-hold";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import SettingsCard from "../SettingsCard";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import CodeReadout from "../CodeReadout";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import i18n from "@/i18n/i18n";
import TextField from "../TextField";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type State = 'idle' | 'enter' | 'codeA' | 'sent' | 'unconfirmed' | 'error';

const ACK_TIMEOUT_MS = 180000; // 3 min — der Nutzer wechselt zum Terminal und tippt Code A

export default function AddNestCard({ t, onLinked }: { t: TFn; onLinked?: () => void }) {
  // Wie beim Geräte-Hinzufügen: den Konto-Anker weitergeben ist eine kritische
  // Aktion — nur auf einem EUDI-bestätigten Gerät.
  const trusted = useDeviceTrust();
  const [state, setState] = useState<State>('idle');
  const [enterCode, setEnterCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Geparster Knoten aus Code S — Grundlage für den Annehmen-Dialog.
  const [target, setTarget] = useState<NestPairInfo | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [codeA, setCodeA] = useState('');
  const codeComplete = enterCode.length === 12; // 5147: only the key-checked 12
  // 2949al: the refusal under the field (0.1.56) when Code S does not fit the key.
  const [mismatch, setMismatch] = useState(false);

  // Auf die Erfolgs-Bestätigung des Knotens warten (er hat Code A geprüft).
  const armWait = useCallback(async (deviceId: string) => {
    const confirmed = await waitForNestPairAck(deviceId, ACK_TIMEOUT_MS);
    setState((cur) => (cur === 'codeA' ? (confirmed ? 'sent' : 'unconfirmed') : cur));
    if (confirmed) onLinked?.();
  }, [onLinked]);

  const submitCode = useCallback(async () => {
    setError(null);
    setMismatch(false);
    setBusy(true);
    let parsed: NestPairInfo | null = null;
    try {
      const res = await redeemNestPairCodeChecked(enterCode);
      // 2949al: the second half does not fit the key that answered — someone
      // else registered this code. No dialog, nothing sent.
      if (res.kind === 'mismatch') { setBusy(false); setMismatch(true); return; }
      parsed = res.kind === 'ok' ? res.info : null;
    } catch {
      parsed = null;
    }
    setBusy(false);
    if (!parsed) { setError(t('settings.nestAddInvalid')); return; }
    setTarget(parsed);
    setConfirmOpen(true);
  }, [enterCode, t]);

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
      // 1951b: Ein Speicher ist ein weiteres Gerät des Kontos — beim Kind unter 12
      // erst nach dem Ja des Verwalters. Nichts ging hinaus.
      if (err instanceof DeviceHeldError) {
        const name = joinGuardianNames(t, accountGuardianNames());
        setError(name ? t('deviceHold.nestHeld', { name }) : t('deviceHold.nestHeldNoName'));
        setState('error');
        return;
      }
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
    setEnterCode('');
    setState('idle');
  }, []);

  const restart = useCallback(() => {
    setState('idle');
    setTarget(null);
    setEnterCode('');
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

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {error && <NoticeBox tone="danger" className="text-sm"><p>{error}</p></NoticeBox>}
      </LiveRegion>

      {/* Code A steht VOR dem Ansage-Bereich, nicht darin: `CodeReadout` trägt
          selbst eine Live-Region, und die darf nicht in einer zweiten sitzen. */}
      {(state === 'codeA' || state === 'unconfirmed') && (
        <CodeReadout
          value={codeA}
          label={t('settings.nestAddCodeATitle')}
          hint={t('settings.nestAddCodeAHint')}
        />
      )}

      {/* Ansage-Bereich steht vorher schon da (0.1.64): Warten, Unbestätigt und
          Verbunden springen um, während der Mensch schon hier ist — als Zweige
          im Ternary kamen sie samt Rolle herein und blieben stumm. */}
      <LiveRegion tone="polite">
        {state === 'sent' && (
          <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
            <p>{t('settings.nestAddSent')}</p>
          </NoticeBox>
        )}
        {state === 'codeA' && (
          <div className="flex items-center justify-center gap-2 py-1 text-fg-muted">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            <span className="text-sm">{t('settings.nestAddWaiting')}</span>
          </div>
        )}
        {state === 'unconfirmed' && (
          <NoticeBox tone="warning" className="space-y-3">
            <p>{t('settings.nestAddUnconfirmed')}</p>
            {/* `flex-1` statt `block`: zwei Knoepfe mit voller Breite in
                EINER Reihe schieben einander hinaus — der Standard-Knopf
                (0.1.7) traegt `shrink-0` und kann nicht nachgeben. */}
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={restart}>{t('settings.nestAddRestart')}</Button>
              <Button className="flex-1" onClick={keepWaiting}>{t('settings.nestAddKeepWaiting')}</Button>
            </div>
          </NoticeBox>
        )}
      </LiveRegion>

      {state === 'sent' || state === 'codeA' || state === 'unconfirmed' ? null : state === 'enter' ? (
        <div className="space-y-3">
          {/* Der Hinweis-Absatz wandert an das Feld (`hint`, 0.1.37) und der
              Feld-Name ist jetzt ein Name statt des Hinweis-Satzes. Die frueher
              selbst gesetzte Code-Optik (gross, mono, weit gesperrt) faellt weg:
              der Baustein bringt bewusst keinen Prop dafuer mit, sonst waeren die
              Klassen nur umgezogen. */}
          {/* 2949al: Code S is 12 characters (6 – 6, the second half from the
              Nest's key). 5147: the old 6-character code no longer connects. */}
          <TextField
            form="code"
            length={12}
            groupSize={6}
            charset={/[A-Z2-9]/}
            value={enterCode}
            onChange={(v) => { setEnterCode(v.toUpperCase()); setMismatch(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && codeComplete && !busy) submitCode(); }}
            label={t('settings.nestAddEnterLabel')}
            hint={t('settings.nestAddEnterHint')}
            error={mismatch ? t('settings.nestAddMismatch') : undefined}
          />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { setState('idle'); setEnterCode(''); setError(null); }}>
              {t('settings.nestAddEnterCancel')}
            </Button>
            <Button className="flex-1" onClick={submitCode} disabled={!codeComplete || busy}>
              {busy
                ? <span className="flex items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> {t('settings.nestAddEnterConnect')}</span>
                : t('settings.nestAddEnterConnect')}
            </Button>
          </div>
        </div>
      ) : !trusted ? (
        <DeviceConfirmBanner />
      ) : (
        <Button block onClick={() => { setState('enter'); setError(null); }}>
          {t('settings.nestAddEnterBtn')}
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
        {target && (target.name || target.host || target.os || target.ts) && (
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
