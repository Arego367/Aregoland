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
 *
 * 5357 — take-over by code: when the Nest behind Code S is already a storage
 * device of THIS account (a recovered device, 5148p §H), the dialog is „Dein
 * Nest übernehmen": the same info plus „Bisherige Geräte abmelden" (the other
 * person devices, all switched on). „Übernehmen" removes the chosen devices the
 * one way (`removeOtherDevices`: unlink, flag, secret rotation, 10.27) and then
 * pairs as above — the anchor carries the NEW secret, so a removed device does
 * not get back in. The Nest takes it only from the same account
 * (`aregoland-nest-pair` on a paired Nest, daemon `pickAnchor`).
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
import { readOwnClusterDevices, loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { sameDeviceId } from "@/app/lib/nest/nest-card";
import { buildDeviceCards } from "@/app/lib/device-directory";
import { removeOtherDevices } from "@/app/lib/device-removal";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { handOverSecretToNests } from "@/app/lib/nest/nest-secret-handover";
import { formatDeviceLastSeen } from "./device-list-parts";
import Toggle from "../Toggle";
import { whenCards } from "@/app/lib/core/app-core";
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

/** 5357: a person device of the account the take-over may sign off. */
interface FormerDevice { deviceId: string; label: string; seenAt: string | null }

/**
 * 5357: is the Nest behind Code S already a storage device of this account?
 * Then the other person devices (never this one, never a storage device) are
 * offered for sign-off. Only an answer that lists this device counts (1131a):
 * anything else is the first pairing as before.
 */
async function takeoverFor(nestDeviceId: string): Promise<FormerDevice[] | null> {
  const own = loadIdentity()?.deviceId;
  await whenCards(); // sameDeviceId is closed while the cards module loads
  const snap = await readOwnClusterDevices().catch(() => null);
  if (!own || !snap || snap.self !== 'listed') return null;
  const ours = snap.devices.some((d) => d.isStorageDevice && sameDeviceId(d.deviceId, nestDeviceId));
  if (!ours) return null;
  const former = snap.devices.filter((d) => !d.isStorageDevice && d.deviceId !== own);
  const cards = new Map(buildDeviceCards(former.map((d) => d.deviceId)).map((c) => [c.deviceId, c]));
  return former.map((d) => ({
    deviceId: d.deviceId,
    label: cards.get(d.deviceId)?.label ?? '',
    seenAt: cards.get(d.deviceId)?.lastSeenAt ?? null,
  }));
}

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
  // 5357: set = the Nest is already ours (take-over); the devices to sign off.
  const [takeover, setTakeover] = useState<FormerDevice[] | null>(null);
  const [signOff, setSignOff] = useState<Set<string>>(new Set());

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
    if (!parsed) { setBusy(false); setError(t('settings.nestAddInvalid')); return; }
    const former = await takeoverFor(parsed.deviceId);
    setBusy(false);
    setTakeover(former);
    setSignOff(new Set((former ?? []).map((d) => d.deviceId)));
    setTarget(parsed);
    setConfirmOpen(true);
  }, [enterCode, t]);

  // Annehmen: Code A erzeugen, anzeigen, verschlüsselt mit dem Anker zustellen und
  // auf die Bestätigung warten. Den Ack-Listener VOR dem Senden registrieren (kein
  // verlorener Ack) — wie beim Geräte-Hinzufügen.
  const accept = useCallback(async () => {
    if (!target) return;
    setConfirmOpen(false);
    // 5357: take-over — sign the chosen devices off first (10.27 rotation), so
    // the anchor below carries the new secret. A lost device must always be
    // removable (3510bz): a house that refuses the seat move does not keep it.
    const chosen = (takeover ?? []).filter((d) => signOff.has(d.deviceId));
    if (chosen.length) {
      setBusy(true);
      try {
        const out = await removeOtherDevices(
          chosen.map((d) => ({ deviceId: d.deviceId, label: d.label || t('settings.deviceFallbackUnknown') })),
          { removeAnyway: true },
        );
        if (out.kind === 'retry') {
          setError(t('settings.deviceRemoveHouseMoveFailed', { houses: out.houses.join(', ') }));
          setState('error');
          return;
        }
        if (out.kind === 'done' && out.notRemoved.length) {
          setError(t('settings.deviceRemoveFailed'));
          setState('error');
          return;
        }
        // The other Nests of the account get the new secret as after any
        // removal (2949f) — only where no fingerprint prompt would come out of
        // nowhere; else their card offers „Schlüssel übergeben" (P32).
        if (!requiresTouchToSign(loadIdentity())) {
          const urls = getNestByteTransport().getEndpoints()
            .filter((e) => !e.deviceId || !sameDeviceId(e.deviceId, target.deviceId))
            .map((e) => e.url);
          if (urls.length) void handOverSecretToNests(urls);
        }
      } catch {
        setError(t('settings.deviceRemoveFailed'));
        setState('error');
        return;
      } finally {
        setBusy(false);
      }
    }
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
  }, [target, t, onLinked, takeover, signOff]);

  const reject = useCallback(() => {
    setConfirmOpen(false);
    setTarget(null);
    setTakeover(null);
    setEnterCode('');
    setState('idle');
  }, []);

  const restart = useCallback(() => {
    setState('idle');
    setTarget(null);
    setTakeover(null);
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
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t(takeover ? 'settings.nestTakeoverTitle' : 'settings.nestAddConfirmTitle')}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">
          {takeover ? `${t('settings.nestTakeoverBody')} ${t('settings.nestAddConfirmBody')}` : t('settings.nestAddConfirmBody')}
        </AlertDialogDescription>
        {target && (target.name || target.host || target.os || target.ts) && (
          <dl className={`text-sm bg-surface-2 rounded-xl border border-line divide-y divide-line ${takeover?.length ? 'mb-4' : 'mb-6'}`}>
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
        {/* 5357: „Bisherige Geräte abmelden" — every other person device, all on. */}
        {takeover && takeover.length > 0 && (
          <div className="mb-6 space-y-2">
            <p className="text-xs font-medium text-fg-muted px-1">{t('settings.nestTakeoverDevices')}</p>
            <div className="bg-surface-2 rounded-xl border border-line divide-y divide-line">
              {takeover.map((d) => {
                const name = d.label || t('settings.deviceFallbackUnknown');
                const seen = formatDeviceLastSeen(d.seenAt, t, i18n.language);
                return (
                  <div key={d.deviceId} className="flex items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-fg">{name}</div>
                      {seen && <div className="text-xs text-fg-muted">{t('settings.deviceLastSeen', { when: seen })}</div>}
                    </div>
                    <Toggle
                      checked={signOff.has(d.deviceId)}
                      onChange={(next) => setSignOff((cur) => {
                        const out = new Set(cur);
                        if (next) out.add(d.deviceId); else out.delete(d.deviceId);
                        return out;
                      })}
                      aria-label={t('settings.nestTakeoverDeviceSwitch', { name })}
                    />
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-fg-muted px-1">{t('settings.nestTakeoverDevicesHint')}</p>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Button onClick={accept} block disabled={busy}>{t(takeover ? 'settings.nestTakeoverAccept' : 'settings.nestAddAccept')}</Button>
          <AlertDialogCancel asChild>
            <Button variant="secondary" className="border border-line" block>{t('settings.nestAddReject')}</Button>
          </AlertDialogCancel>
        </div>
      </CenteredAlertDialog>
    </SettingsCard>
  );
}
