/**
 * AddNestCard — „Nest hinzufügen" (598b; ONE code since 5927l, designer sheet
 * Nest-einrichten-Fassung2-5927, Aras 5927i „Nur der eine Code“).
 *
 *  1. The person types the 12-character code from the Nest's terminal (6 – 6,
 *     the second half from the Nest's key, 2949al) and taps „Verbinden“. The app
 *     redeems it (`redeemNestPairCodeChecked`; a half that does not fit the key
 *     is refused under the field, nothing sent).
 *  2. Right away the app sends the account anchor, end-to-end sealed to the
 *     Nest's key (`sendNestPairAnchor`), and shows „Verbinde mit dem Nest …“
 *     with „Abbrechen“ (back to the field). There is no „Ein Nest will sich
 *     verbinden“ dialog and no Code A any more: the Nest links on the anchor
 *     and confirms; then „Nest verbunden …“.
 *
 * 5357 — take-over by code: when the Nest behind the code is already a storage
 * device of THIS account, the dialog „Dein Nest übernehmen" stays (the same
 * info plus „Bisherige Geräte abmelden", all switched on). „Übernehmen" removes
 * the chosen devices the one way (`removeOtherDevices`: unlink, flag, secret
 * rotation, 10.27) and then pairs as above — the anchor carries the NEW secret,
 * so a removed device does not get back in. The Nest takes it only from the
 * same account (daemon `anchorFits`).
 *
 * 5995p — the home network (designer order 5995n, card 10 10.92): the Android
 * and the Windows app search it when the card opens („Suche im Heimnetz …“)
 * and list every NEW Nest that answered under „Im Heimnetz gefunden“ with
 * „Verbinden“; one tap takes the same way as a typed code, with the code the
 * Nest announces. Nothing found: a notice pointing to http://al-nest.local and
 * „Code eingeben“. The browser does not search.
 */

import { useState, useCallback, useRef, useEffect } from "react";
import { Loader2, Server } from "lucide-react";
import {
  redeemNestPairCodeChecked,
  sendNestPairAnchor,
  waitForNestPairAck,
  nestTakeoverFor,
  takePairedNestAddr,
  type NestPairInfo,
  type NestTakeoverDevice,
} from "@/app/lib/nest-pairing";
import { DeviceHeldError, accountGuardianNames, joinGuardianNames } from "@/app/lib/device-hold";
import { loadIdentity, requiresTouchToSign } from "@/app/auth/identity";
import { sameDeviceId } from "@/app/lib/nest/nest-card";
import { removeOtherDevices } from "@/app/lib/device-removal";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { handOverSecretToNests } from "@/app/lib/nest/nest-secret-handover";
import { formatDeviceLastSeen } from "./device-list-parts";
import Toggle from "../Toggle";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import SettingsCard from "../SettingsCard";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import InlineError from "../InlineError";
import LiveRegion from "../LiveRegion";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import i18n from "@/i18n/i18n";
import TextField from "../TextField";
import { nestNameFrom, rememberNestName } from "@/app/lib/nest/nest-name";
import { homeNestName, homeSearchOffered, searchHomeNests, type HomeNest } from "@/app/lib/nest/nest-home-search";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type State = 'idle' | 'enter' | 'waiting' | 'sent' | 'unconfirmed' | 'error';

// 5927l: the Nest links on the anchor at once — no Code A to type any more.
const ACK_TIMEOUT_MS = 60000;

/**
 * `initialCode` (5927m): a Nest's code typed in „Gerät verbinden“ — the card
 * starts in the field with it and connects at once (on a confirmed device).
 */
export default function AddNestCard({ t, onLinked, initialCode }: { t: TFn; onLinked?: () => void; initialCode?: string }) {
  // Wie beim Geräte-Hinzufügen: den Konto-Anker weitergeben ist eine kritische
  // Aktion — nur auf einem EUDI-bestätigten Gerät.
  const trusted = useDeviceTrust();
  const [state, setState] = useState<State>(initialCode ? 'enter' : 'idle');
  const [enterCode, setEnterCode] = useState(initialCode ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Der Knoten hinter dem Code.
  const [target, setTarget] = useState<NestPairInfo | null>(null);
  // 5357: only the take-over still asks (its device sign-off).
  const [confirmOpen, setConfirmOpen] = useState(false);
  // 5927l: every connect attempt has its number — an ack of an attempt the
  // person cancelled must not end the next one.
  const attempt = useRef(0);
  const codeComplete = enterCode.length === 12; // 5147: only the key-checked 12
  // 2949al: the refusal under the field (0.1.56) when Code S does not fit the key.
  const [mismatch, setMismatch] = useState(false);
  // 5357: set = the Nest is already ours (take-over); the devices to sign off.
  const [takeover, setTakeover] = useState<NestTakeoverDevice[] | null>(null);
  const [signOff, setSignOff] = useState<Set<string>>(new Set());
  // 5995p: the home-network search — 'searching', the new Nests found, or
  // null where this app does not search (browser, Apple devices).
  const [home, setHome] = useState<HomeNest[] | 'searching' | null>(null);

  // Auf die Erfolgs-Bestätigung des Knotens warten — nur für den laufenden Versuch.
  const settle = useCallback((mine: number, confirmed: boolean, to: NestPairInfo) => {
    if (attempt.current !== mine) return;
    // 5927n: the Nest's own name for its row in „Wolke → Geräte“ (the server keeps none).
    if (confirmed) rememberNestName(to.deviceId, nestNameFrom(to));
    // 6209: the address typed on this page before the code is this Nest's —
    // bound now, so a page that reaches it only over the line finds its peer.
    if (confirmed) getNestByteTransport().bindPairedNest(to.deviceId);
    // 6264 (Aras Q1603): no address for this Nest yet — the app stores the
    // one the Nest named in its code, nobody types it.
    if (confirmed) void takePairedNestAddr(to.deviceId).then((addr) => getNestByteTransport().storePairedNest(to.deviceId, addr));
    setState((cur) => (cur === 'waiting' ? (confirmed ? 'sent' : 'unconfirmed') : cur));
    if (confirmed) onLinked?.();
  }, [onLinked]);

  const armWait = useCallback(async (to: NestPairInfo) => {
    const mine = attempt.current;
    settle(mine, await waitForNestPairAck(to.deviceId, ACK_TIMEOUT_MS), to);
  }, [settle]);

  // 5927l: send the anchor and wait — the ack listener BEFORE sending (no lost ack).
  const connect = useCallback(async (to: NestPairInfo) => {
    const mine = ++attempt.current;
    setError(null);
    setState('waiting');
    const ackPromise = waitForNestPairAck(to.deviceId, ACK_TIMEOUT_MS);
    try {
      await sendNestPairAnchor(to);
    } catch (err) {
      if (attempt.current !== mine) return;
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
    settle(mine, await ackPromise, to);
  }, [t, settle]);

  const submitCode = useCallback(async (typed?: string) => {
    const code = typed ?? enterCode;
    setError(null);
    setMismatch(false);
    setBusy(true);
    let parsed: NestPairInfo | null = null;
    try {
      const res = await redeemNestPairCodeChecked(code);
      // 2949al: the second half does not fit the key that answered — someone
      // else registered this code. No dialog, nothing sent.
      if (res.kind === 'mismatch') { setBusy(false); setMismatch(true); return; }
      parsed = res.kind === 'ok' ? res.info : null;
    } catch {
      parsed = null;
    }
    if (!parsed) { setBusy(false); setError(t('settings.nestAddInvalid')); return; }
    const former = await nestTakeoverFor(parsed.deviceId);
    setBusy(false);
    setTakeover(former);
    setSignOff(new Set((former ?? []).map((d) => d.deviceId)));
    setTarget(parsed);
    // 5927l: a new Nest connects at once; only the take-over (5357) asks first.
    if (former) setConfirmOpen(true);
    else void connect(parsed);
  }, [enterCode, t, connect]);

  // 5927m: came with a code from „Gerät verbinden“ — connect once, as if „Verbinden“
  // was tapped (only on a confirmed device; else the field waits with the code in it).
  const startedWith = useRef(false);
  useEffect(() => {
    if (startedWith.current || !initialCode || initialCode.length !== 12 || !trusted) return;
    startedWith.current = true;
    void submitCode(initialCode);
  }, [initialCode, trusted, submitCode]);

  // 5995p: search once when the card opens on a confirmed device (not when it
  // came with a code — that one connects at once).
  const searched = useRef(false);
  useEffect(() => {
    if (searched.current || initialCode || !trusted || !homeSearchOffered()) return;
    searched.current = true;
    let live = true;
    setHome('searching');
    void searchHomeNests().then((found) => { if (live) setHome(found); });
    return () => { live = false; };
  }, [initialCode, trusted]);

  // 5357: „Übernehmen" — sign the chosen devices off, then connect.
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
          chosen.map((d) => ({ deviceId: d.deviceId, label: d.label || t('settings.deviceFallbackUnknown'), storage: false })),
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
    await connect(target);
  }, [target, t, takeover, signOff, connect]);

  const reject = useCallback(() => {
    setConfirmOpen(false);
    setTarget(null);
    setTakeover(null);
    setEnterCode('');
    setState('idle');
  }, []);

  const restart = useCallback(() => {
    attempt.current += 1;
    setState('idle');
    setTarget(null);
    setTakeover(null);
    setEnterCode('');
    setError(null);
  }, []);

  // 5927l: „Abbrechen“ while connecting — the attempt is dropped, back to the field.
  const cancelWaiting = useCallback(() => {
    attempt.current += 1;
    setTarget(null);
    setTakeover(null);
    setEnterCode('');
    setError(null);
    setState('enter');
  }, []);

  const keepWaiting = useCallback(() => {
    if (!target) return;
    setState('waiting');
    void armWait(target);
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
      <InlineError>{error}</InlineError>

      {/* Ansage-Bereich steht vorher schon da (0.1.64): Warten, Unbestätigt und
          Verbunden springen um, während der Mensch schon hier ist — als Zweige
          im Ternary kamen sie samt Rolle herein und blieben stumm. */}
      <LiveRegion tone="polite">
        {state === 'sent' && (
          <NoticeBox tone="safe">
            <p>{t('settings.nestAddSent')}</p>
          </NoticeBox>
        )}
        {state === 'waiting' && (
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

      {/* 5927l: „Abbrechen“ while connecting (designer sheet: one secondary button). */}
      {state === 'waiting' && (
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={cancelWaiting}>{t('settings.nestAddEnterCancel')}</Button>
        </div>
      )}

      {/* 5927m: the field only on a confirmed device — a code handed in from
          „Gerät verbinden“ waits behind the banner like a typed one would. */}
      {state === 'sent' || state === 'waiting' || state === 'unconfirmed' ? null : state === 'enter' && trusted ? (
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
            onKeyDown={(e) => { if (e.key === 'Enter' && codeComplete && !busy) void submitCode(); }}
            label={t('settings.nestAddEnterLabel')}
            hint={t('settings.nestAddEnterHint')}
            error={mismatch ? t('settings.nestAddMismatch') : undefined}
          />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { setState('idle'); setEnterCode(''); setError(null); }}>
              {t('settings.nestAddEnterCancel')}
            </Button>
            <Button className="flex-1" onClick={() => void submitCode()} disabled={!codeComplete || busy}>
              {busy
                ? <span className="flex items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> {t('settings.nestAddEnterConnect')}</span>
                : t('settings.nestAddEnterConnect')}
            </Button>
          </div>
        </div>
      ) : !trusted ? (
        <DeviceConfirmBanner />
      ) : (
        <>
          {/* 5995p: the home network first, „Code eingeben“ below as before. */}
          {home === 'searching' && (
            <div className="flex items-center justify-center gap-2 py-1 text-fg-muted">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span className="text-sm">{t('settings.nestHomeSearching')}</span>
            </div>
          )}
          {Array.isArray(home) && home.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-fg-muted px-1">{t('settings.nestHomeFound')}</p>
              <div className="bg-surface-2 rounded-xl border border-line divide-y divide-line">
                {home.map((n) => (
                  <div key={n.instance} className="flex items-center gap-3 px-3 py-2">
                    <div className="p-2 rounded-lg shrink-0 bg-accent-soft text-accent">
                      <Server size={18} aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-fg break-all">{homeNestName(n)}</div>
                      <div className="text-xs text-fg-muted">{t('settings.nestHomeNew')}</div>
                    </div>
                    <Button onClick={() => void submitCode(n.code)} disabled={busy}>
                      {t('settings.nestAddEnterConnect')}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {Array.isArray(home) && home.length === 0 && (
            <NoticeBox tone="info">
              <p>{t('settings.nestHomeNone')}</p>
            </NoticeBox>
          )}
          <Button block onClick={() => { setState('enter'); setError(null); }}>
            {t('settings.nestAddEnterBtn')}
          </Button>
        </>
      )}

      {/* 5357: „Dein Nest übernehmen" — only for a Nest that is already ours
          (5927l: a new Nest connects without a dialog). */}
      <CenteredAlertDialog
        open={confirmOpen}
        onOpenChange={(next) => { if (!next) reject(); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl"><Server size={32} className="text-accent" aria-hidden="true" /></div>
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t('settings.nestTakeoverTitle')}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">
          {`${t('settings.nestTakeoverBody')} ${t('settings.nestAddConfirmBody')}`}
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
          <Button onClick={accept} block disabled={busy}>{t('settings.nestTakeoverAccept')}</Button>
          <AlertDialogCancel asChild>
            <Button variant="secondary" className="border border-line" block>{t('settings.nestAddReject')}</Button>
          </AlertDialogCancel>
        </div>
      </CenteredAlertDialog>
    </SettingsCard>
  );
}
