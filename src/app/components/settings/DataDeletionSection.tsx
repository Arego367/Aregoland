/**
 * DataDeletionSection — Struktur-A-Karte „Daten löschen".
 *
 * 1347b: Die drei Zeilen tun sehr Verschiedenes, sagten es aber nicht. Aras
 * wollte auf dem Gerät seines Kindes ein NEUES Konto anlegen, griff zu
 * „Profildaten löschen" und „Lokal löschen" — und wunderte sich, dass die alte
 * AL-ID danach wieder dastand („ging nicht", 1336b). Sie steht zu Recht: beide
 * Zeilen lassen die Identität ausdrücklich stehen, und der Server füllt die
 * AL-ID beim nächsten `/whoami` von selbst nach. Der Weg zum frischen Gerät ist
 * allein „Konto zurücksetzen". Jede Zeile trägt jetzt in ihrer Unterzeile, was
 * sie mit Konto und AL-ID macht, und die Karten-Beschreibung nennt den einen
 * Weg zum neuen Konto (**P14** — der Grund steht dort, wo es nicht ging).
 * „Konto zurücksetzen" ist auf einem noch nicht bestätigten oder offline
 * stehenden Gerät gesperrt; warum, steht seit 1347b sichtbar in der Zeile
 * ({@link ActionRow}) statt nur im Mauszeiger-Hinweis.
 *
 * 576a: aus dem aufgelösten Eintrag „Datenschutz & Sicherheit" (PrivacyTab)
 * in die Wolke gezogen — dort liegt künftig alles rund um Daten. Inhalt
 * unverändert: Profildaten löschen, Konto zurücksetzen (zweistufig,
 * server-seitig), App-Cache lokal leeren. Bestätigungen laufen über den
 * zentralen AppToast-Baustein; der Akkordeon-Zustand wird vom
 * Eltern-Tab (Struktur A, eine Karte offen) über `isOpen`/`onToggle`
 * gesteuert.
 */

import { useState, useEffect, useMemo } from "react";
import { loadIdentity } from "@/app/auth/identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import { Check } from "lucide-react";
import { Users, Trash2, HardDrive, Loader2 } from "lucide-react";
import { markMyProfileDeleted } from "@/app/lib/shared-contact-profiles";
import { deleteAccountOnServer, wipeLocalCacheKeepIdentity } from "@/app/auth/account-deletion";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ActionRow from "../ActionRow";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust, deviceLockedHint } from "@/app/auth/device-trust";

interface Props {
  t: (key: string, opts?: Record<string, unknown>) => string;
  isOpen: boolean;
  onToggle: () => void;
  onResetAccount?: () => void;
}

export default function DataDeletionSection({ t, isOpen, onToggle, onResetAccount }: Props) {
  // Das gelöschte Profil hinterlässt an dieser Stelle nichts Sichtbares — die
  // Zeile bleibt stehen, wie sie war. Darum die Bestätigung an genau dieser
  // Zeile, und sie bleibt (`0 App Module.md` 0.1.56); vorher trug ein Toast sie
  // 2,5 Sekunden lang quer über den Schirm.
  const [profilGeloescht, setProfilGeloescht] = useState(false);

  return (
    <>
      <CollapsibleSection
        variant="card"
        title={t('settings.deleteData')}
        leading={<SectionTile icon={Trash2} tone="pink" />}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t('settings.deleteDataDesc')}</p>
          <DeviceConfirmBanner />
          <SettingsCard padding="none" className="divide-y divide-line">
            <ActionRow
              icon={<Users size={16} aria-hidden="true" />}
              title={t('settings.deleteProfile')}
              subtitle={t('settings.deleteProfileHint')}
              actionLabel={t('settings.deleteProfileBtn')}
              actionAriaLabel={t('settings.deleteProfile')}
              actionVariant="danger"
              onAction={() => {
                localStorage.removeItem("aregoland_profile");
                markMyProfileDeleted();
                window.dispatchEvent(new Event("aregoland-profile-updated"));
                setProfilGeloescht(true);
              }}
            />
            {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Bestätigung beim Erscheinen stumm. */}
            <LiveRegion tone="polite">
              {profilGeloescht && (
                <div className="p-3">
                  <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                    <p>{t('settings.profileDeleted')}</p>
                  </NoticeBox>
                </div>
              )}
            </LiveRegion>
            <DeleteRowResetAccount onResetAccount={onResetAccount} t={t} />
            <DeleteRowLocalDelete t={t} />
          </SettingsCard>
        </div>
      </CollapsibleSection>
    </>
  );
}

// Konto-Reset: zweistufige Bestätigung, server-seitige Löschung. Den lokalen
// Wipe übernimmt `onResetAccount` (App.tsx) — es meldet davor den Kontakten die
// Konto-Löschung über den profile_share-Kanal (braucht die noch vorhandenen
// Kontakte/Verbindungen), kein separater wipeLocalAccount() hier.
function DeleteRowResetAccount({ onResetAccount, t }: { onResetAccount?: () => void; t: (key: string, opts?: Record<string, unknown>) => string }) {

  // 1617 Schritt AF Punkt 4 (**P14**): Wer Gründer eines Hauses ist, erfährt
  // HIER, dass eine laufende Gründer-Übertragung mit dieser Löschung verfällt —
  // bevor er sie zerstört, nicht danach.
  //
  // Gefragt wird „bist du Gründer?", NICHT „läuft ein Antrag?". Das ist
  // Absicht: `fetchFounderTransfer` antwortet auf einen Netz-Fehler mit
  // demselben `null` wie auf „kein Antrag". Ein Satz, der an dieser Antwort
  // hinge, verschwände genau dann, wenn der Server gerade nicht erreichbar ist
  // — die Warnung wäre stumm, und stumm sähe aus wie „alles gut" (**P16**: im
  // Zweifel bleibt der sichere Zustand stehen). Die Gründerschaft steht dagegen
  // lokal fest und kann nicht falsch sein.
  //
  // Für alle anderen steht nichts da — ein Satz, der jeden Löschenden trifft,
  // wäre Lärm (**P13**).
  const istGruender = useMemo(() => {
    try {
      const me = loadIdentity();
      if (!me?.deviceId) return false;
      return loadSpaces().some((sp) => sp.founderId === me.deviceId);
    } catch {
      return false;
    }
  }, []);

  const [step, setStep] = useState<'idle' | 'confirm1' | 'confirm2' | 'deleting' | 'failed'>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [online, setOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  // 593a: Konto löschen ist eine kritische Aktion — nur auf EUDI-bestätigtem Gerät.
  const trusted = useDeviceTrust();
  useEffect(() => {
    const set = () => setOnline(navigator.onLine);
    window.addEventListener('online', set);
    window.addEventListener('offline', set);
    return () => {
      window.removeEventListener('online', set);
      window.removeEventListener('offline', set);
    };
  }, []);

  const open = step !== 'idle';
  const setOpen = (next: boolean) => { if (!next) { setStep('idle'); setErrorMsg(''); } };

  const handleFinalConfirm = async () => {
    setStep('deleting');
    setErrorMsg('');
    const result = await deleteAccountOnServer();
    if (!result.ok) {
      setErrorMsg(result.error);
      setStep('failed');
      return;
    }
    onResetAccount?.();
  };

  return (
    <>
      <ActionRow
        icon={<Trash2 size={16} aria-hidden="true" />}
        iconTone="danger"
        title={t('settings.resetAccount')}
        subtitle={t('settings.resetAccountHint')}
        actionLabel={t('settings.resetAccountBtn')}
        actionAriaLabel={t('settings.resetAccount')}
        actionVariant="danger"
        disabled={!online || !trusted}
        disabledHint={!trusted ? deviceLockedHint(t) : t('settings.resetOfflineHint')}
        onAction={() => { if (online && trusted) setStep('confirm1'); }}
      />

      <CenteredAlertDialog open={open} onOpenChange={setOpen}>
        <div className="flex justify-center mb-4">
          <div className="bg-danger-soft p-4 rounded-2xl">
            <Trash2 size={32} className="text-danger" />
          </div>
        </div>
        {step === 'confirm1' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.resetConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
              {t('settings.resetConfirmDesc')}
            </AlertDialogDescription>
            {istGruender && (
              <NoticeBox tone="warning" className="mb-6">
                {t('settings.resetConfirmTransferWarn')}
              </NoticeBox>
            )}
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={() => setStep('confirm2')} block>
                {t('settings.resetConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block>
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
        {step === 'confirm2' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.resetConfirmFinalTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
              {t('settings.resetConfirmFinalDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={handleFinalConfirm} block>
                {t('settings.resetConfirmFinalBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block>
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
        {step === 'deleting' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.resetDeleting')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-danger animate-spin" />
            </div>
          </>
        )}
        {step === 'failed' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.resetConfirmFinalTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-danger text-center leading-relaxed mb-2">
              {t('settings.resetFailed')}
            </AlertDialogDescription>
            {errorMsg && (
              <p className="text-xs text-fg-muted text-center mb-4 font-mono break-all">{errorMsg}</p>
            )}
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={handleFinalConfirm} block>
                {t('common.retry') ?? 'Erneut versuchen'}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block>
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </>
  );
}

function DeleteRowLocalDelete({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    await wipeLocalCacheKeepIdentity();
    window.location.reload();
  };

  return (
    <>
      <ActionRow
        icon={<HardDrive size={16} aria-hidden="true" />}
        title={t('settings.localDeleteAction')}
        subtitle={t('settings.localDeleteHint')}
        actionLabel={t('settings.localDeleteBtn')}
        actionAriaLabel={t('settings.localDeleteAction')}
        actionVariant="warn"
        onAction={() => setOpen(true)}
      />

      <CenteredAlertDialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <div className="flex justify-center mb-4">
          <div className="bg-warning-soft p-4 rounded-2xl">
            <HardDrive size={32} className="text-warning" />
          </div>
        </div>
        {!busy ? (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.localDeleteConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
              {t('settings.localDeleteConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="warn" onClick={handleConfirm} block>
                {t('settings.localDeleteConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block>
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        ) : (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.localDeleteRunning')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-warning animate-spin" />
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </>
  );
}
