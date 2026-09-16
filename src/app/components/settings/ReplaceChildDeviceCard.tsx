/**
 * „Gerät ersetzen" (876) — Verwalter-Weg, wenn das Handy eines Kindes verloren
 * oder zurückgesetzt ist.
 *
 * Bis hierher kostete ein zurückgesetztes Kind-Handy das GANZE Konto: der
 * Konto-Anker lag nur auf diesem Gerät, und ein Kind unter FSK 12 hat keine
 * eigene EUDI-Identifikation, mit der es sein Konto zurückholen könnte. Server-
 * seitig standen AL-ID, Altersfreigabe und die Verwalter-Verknüpfung unverändert
 * — nur kam niemand mehr heran. Hier holt der Verwalter den Anker (2.5.19) und
 * übergibt ihn dem Ersatz-Handy, das sich damit auf das BESTEHENDE Konto setzt.
 *
 * Zwei Schritte, wie ein Verwalter es erwartet: „das alte Gerät ist weg" →
 * „neues Gerät verbinden". Der zweite Schritt ist der bestehende Geräte-Baustein
 * ({@link AddDeviceByQrCard}) mit abweichendem Zustell-Weg — kein zweiter
 * Scanner, kein Eigenbau.
 *
 * Sichtbar nur unter FSK 12: ab 12 bestimmt das Kind sein Alter selbst und stellt
 * sein Konto über die EIGENE EUDI-Identifikation wieder her (der Server weist den
 * Verwalter-Abruf ab, `child_self_verified`).
 *
 * Was NICHT zurückkommt: die Inhalte. Der Verwalter besitzt das Konto-Geheimnis
 * des Kindes nicht (und darf es nicht besitzen), der Server speichert nichts —
 * ohne ein zweites lebendes Kind-Gerät ist der alte Verlauf weg. Das steht hier
 * ehrlich als Hinweis, statt hinterher zu enttäuschen.
 */

import { useCallback, useState } from "react";
import { Smartphone } from "lucide-react";
import ActionRow from "../ActionRow";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import SettingsCard from "../SettingsCard";
import AddDeviceByQrCard from "./AddDeviceByQrCard";
import { fetchChildAccountAnchor } from "@/app/lib/child-account-anchor";
import { sendChildAccountAnchorToNewDevice } from "@/app/lib/device-pairing";
import { splitWitnessedGuardians, type WitnessedGuardianIds } from "@/app/lib/guardian-witness";
import type { DeviceAddQr } from "@/app/lib/device-pairing";
import { markChildForSettingsResend } from "@/app/lib/child-settings-resend";
import { answerChildDeviceHold } from "@/app/lib/device-hold";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

/**
 * Server-Fehlercode → verständlicher Satz. Unbekanntes fällt auf den Sammel-Text.
 *
 * 876v: Beim unbekannten Fall steht der rohe Code mit dabei. Aras' Rückmeldung
 * „die Verbindung war nicht möglich" ließ sich sonst nicht einordnen — die
 * Diagnose-Sonde erfasst den Anker-Abruf nicht, also gibt es außer dem
 * Bildschirmtext keinen Anhaltspunkt. Der Klartext-Satz bleibt vorn, die
 * technische Kennung steht dahinter (App-Regel: Technik nur MIT Erklärung).
 */
function anchorErrorText(t: TFn, code: string, childName: string): string {
  switch (code) {
    case 'child_self_verified': return t('settings.childDeviceReplaceErrFsk', { name: childName });
    case 'not_guardian': return t('settings.childDeviceReplaceErrNotGuardian');
    case 'device_not_verified': return t('settings.childDeviceReplaceErrDevice');
    case 'network': return t('settings.childDeviceReplaceErrNetwork');
    default: return code
      ? t('settings.childDeviceReplaceErrGenericCode', { code })
      : t('settings.childDeviceReplaceErrGeneric');
  }
}

export default function ReplaceChildDeviceCard({
  t, childId, childName, onReplaced,
}: {
  t: TFn;
  /** Geräte-ID des Kindes, dessen Konto gerettet wird (das alte, verlorene Gerät). */
  childId: string;
  /** Anzeigename des Kindes — nur für die Texte. */
  childName: string;
  /** Nach erfolgreicher Kopplung: Familien-Ansicht auffrischen. */
  onReplaced?: () => void;
}) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<{
    anchor: string;
    guardianIds: WitnessedGuardianIds;
    unwitnessedCount: number;
  } | null>(null);

  const prepare = useCallback(async () => {
    setError(null);
    setPhase('loading');
    // `createIfMissing`: Kinder aus der Zeit vor dem Konto-Anker (755) haben
    // server-seitig gar keinen — ohne Nachziehen bliebe genau ihr Konto tot.
    // Das gehört hinter DIESEN bestätigten Griff und nicht an einen Anzeige-
    // Abruf: bei einem noch lebenden Kind-Gerät entstünde sonst ein zweiter Anker.
    const res = await fetchChildAccountAnchor(childId, { createIfMissing: true });
    if (!res.ok) {
      setError(anchorErrorText(t, res.errorCode, childName));
      setPhase('idle');
      return;
    }
    // 1752: Mit reist nur, was dieses Gerät selbst bezeugen kann — die
    // Server-Liste allein machte das neue Handy zum Anker für jede Kennung, die
    // der Server hineinschreibt (`guardian-witness.ts`). Was herausfällt, steht
    // unten, bevor verbunden wird (P14).
    const split = splitWitnessedGuardians(childId, res.anchor.serverGuardianIds);
    setAnchor({
      anchor: res.anchor.anchor,
      guardianIds: split.witnessed,
      unwitnessedCount: split.unwitnessed.length,
    });
    setPhase('ready');
  }, [childId, childName, t]);

  const deliver = useCallback(async (target: DeviceAddQr) => {
    if (!anchor) throw new Error('child_replace_no_anchor');
    // 1951b: Dass der Verwalter selbst verbindet, IST sein Ja — es wird vorher
    // beim Server eingetragen, sonst hielte der Server das Ersatz-Handy beim
    // Koppeln an. Ab 12 oder ohne bestätigten Verwalter gibt es nichts zu
    // bejahen; dann entscheidet der Server beim Koppeln selbst.
    const yes = await answerChildDeviceHold({ childId, deviceId: target.deviceId }, true);
    if (!yes.ok && yes.error !== 'child_self_verified' && yes.error !== 'guardian_not_confirmed') {
      throw new Error(yes.error);
    }
    // 1301ab: der Kurzcode geht an die Karte zurück, die ihn anzeigt.
    return sendChildAccountAnchorToNewDevice(target, anchor.anchor, anchor.guardianIds);
  }, [anchor, childId]);

  const handleLinked = useCallback(() => {
    setPhase('done');
    // Der gehaltene Verwalter-Zustand (Einstellungen, Kind-Profil) muss dem neuen
    // Gerät nachgeliefert werden — die Outbox ist leer, weil das alte Gerät alles
    // quittiert hatte. Nur vormerken: Verschlüsseln geht erst, wenn der Schlüssel
    // des neuen Geräts gelernt ist; der Backoff-Treiber holt das nach.
    markChildForSettingsResend(childId);
    onReplaced?.();
  }, [childId, onReplaced]);

  return (
    // 876w: Sitzt jetzt INNERHALB der Geräte-Karte (die bringt ihr eigenes p-3
    // mit) — deshalb hier nur noch der Abstand, kein zweiter Rand.
    <div className="space-y-3">
      <p className="text-xs text-fg-muted">{t('settings.childDeviceReplaceIntro', { name: childName })}</p>

      <NoticeBox tone="warning">
        <p>{t('settings.childDeviceReplaceHonest')}</p>
      </NoticeBox>

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {error && (
          <NoticeBox tone="danger">
            <p>{error}</p>
          </NoticeBox>
        )}
      </LiveRegion>

      {/* Ansage-Bereich steht vorher schon da (0.1.64): „gesendet" ersetzt die
          Geräte-Karte, als eigener Zweig kam es samt Rolle herein und blieb stumm. */}
      <LiveRegion tone="polite">
        {phase === 'done' && (
          <NoticeBox tone="accent">
            <p>{t('settings.childDeviceReplaceSent', { name: childName })}</p>
            <p className="mt-1">{t('settings.childDeviceReplaceOldHint')}</p>
          </NoticeBox>
        )}
      </LiveRegion>

      {phase === 'done' ? null : phase === 'ready' && anchor ? (
        <>
          {anchor.unwitnessedCount > 0 && (
            <NoticeBox tone="warning">
              <p>{t('settings.childDeviceReplaceUnwitnessed', { name: childName, count: anchor.unwitnessedCount })}</p>
            </NoticeBox>
          )}
          <AddDeviceByQrCard
            t={t}
            deliver={deliver}
            /* 1348a: Kein „Code einfügen" auf diesem Weg. Hier kommt immer ein
               Handy dazu, und ein Handy zeigt im Einstieg einen QR — einen Code
               zum Abtippen gibt es dabei nirgends. Aras stand genau vor diesem
               Knopf: „diesen CODE gibts es nirgendwo und wir brauchen es nicht."
               In der allgemeinen Geräte-Liste bleibt er, weil dort ein Nest ohne
               Kamera gekoppelt wird, das seinen Code auf die Konsole druckt. */
            allowPasteCode={false}
            title={t('settings.childDeviceReplaceConnectTitle')}
            hint={t('settings.childDeviceReplaceConnectHint', { name: childName })}
            sentText={t('settings.childDeviceReplaceSent', { name: childName })}
            sendErrorText={t('settings.childDeviceReplaceSendError')}
            onLinked={handleLinked}
          />
        </>
      ) : (
        <SettingsCard padding="none">
          <ActionRow
            icon={<Smartphone size={16} aria-hidden="true" />}
            title={t('settings.childDeviceReplaceStartTitle')}
            subtitle={t('settings.childDeviceReplaceStartSubtitle', { name: childName })}
            actionLabel={phase === 'loading' ? t('settings.childDeviceReplaceLoading') : t('settings.childDeviceReplaceStartAction')}
            actionAriaLabel={t('settings.childDeviceReplaceStartAria', { name: childName })}
            onAction={() => void prepare()}
            disabled={phase === 'loading'}
          />
        </SettingsCard>
      )}
    </div>
  );
}
