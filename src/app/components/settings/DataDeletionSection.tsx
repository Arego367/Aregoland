/**
 * DataDeletionSection — Struktur-A card "Daten löschen".
 *
 * 2098ax: The account row is called "Konto löschen" now. It used to say
 * "Konto zurücksetzen", and that title lied about what the row does: it calls
 * {@link deleteAccountOnServer} and then wipes everything locally — the account
 * and the AL-ID are gone. Aras read the old title as a harmless reset and asked
 * for the row to be taken out of the app altogether; his confusion is the
 * measurement. The row stays — deleting one's own account is a legal duty
 * (DSGVO Art. 17), **R12** puts leaving one's account beyond any age limit, and
 * **S11** means we can never do it for anybody. So the NAME changed, not the
 * row. The hint underneath ("Konto und AL-ID werden gelöscht.") was true all
 * along and is untouched.
 *
 * 1347b: The three rows do very different things but did not say so. Aras
 * wanted to create a NEW account on his child's device, reached for
 * "Profildaten löschen" and "Lokal löschen" — and wondered why the old AL-ID
 * was standing there afterwards ("ging nicht", 1336b). Rightly so: both rows
 * expressly leave the identity in place, and the server refills the AL-ID by
 * itself at the next `/whoami`. The way to a fresh device is "Konto löschen"
 * alone. Every row now carries in its subtitle what it does to account and
 * AL-ID, and the card description names the one way to a new account (**P14** —
 * the reason stands where it did not work). "Konto löschen" is disabled on a
 * device that is not confirmed yet or offline; why, has stood visibly in the
 * row since 1347b ({@link ActionRow}) instead of only in the mouse-over hint.
 *
 * 576a: pulled out of the dissolved entry "Datenschutz & Sicherheit"
 * (PrivacyTab) into the Wolke — everything about data lives there from now on.
 * Content unchanged: delete profile data, delete the account (two-step,
 * server-side), clear the local app cache. Confirmations run over the central
 * AppToast building block; the accordion state is driven by the parent tab
 * (Struktur A, one card open) over `isOpen`/`onToggle`.
 */
import { useState, useEffect, useMemo } from "react";
import { loadIdentity } from "@/app/auth/identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { getActiveProfileId, listProfiles, isActiveProfileSeparated } from "@/app/lib/profiles";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import { Check } from "lucide-react";
import { Users, Trash2, HardDrive, Loader2 } from "lucide-react";
import { deleteOwnProfileData } from "@/app/lib/own-profile-sync";
import { deleteAccountOnServer, wipeLocalCacheKeepIdentity, type DeleteAccountResult } from "@/app/auth/account-deletion";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import Button from "../Button";
import RescueBeforeWipeDialog from "./RescueBeforeWipeDialog";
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
  onResetAccount?: () => Promise<DeleteAccountResult>;
}

export default function DataDeletionSection({ t, isOpen, onToggle, onResetAccount }: Props) {
  // Das gelöschte Profil hinterlässt an dieser Stelle nichts Sichtbares — die
  // Zeile bleibt stehen, wie sie war. Darum die Bestätigung an genau dieser
  // Zeile, und sie bleibt (`0 App Module.md` 0.1.56); vorher trug ein Toast sie
  // 2,5 Sekunden lang quer über den Schirm.
  const [profilGeloescht, setProfilGeloescht] = useState(false);
  // The profile row deletes nothing without asking — the other two rows ask too.
  const [profilFrage, setProfilFrage] = useState(false);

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
              onAction={() => setProfilFrage(true)}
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

      <CenteredAlertDialog open={profilFrage} onOpenChange={setProfilFrage}>
        <div className="flex justify-center mb-4">
          <div className="bg-danger-soft p-4 rounded-2xl">
            <Users size={32} className="text-danger" aria-hidden="true" />
          </div>
        </div>
        <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
          {t('settings.deleteProfileConfirmTitle')}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
          {t('settings.deleteProfileConfirmDesc')}
        </AlertDialogDescription>
        <div className="flex flex-col gap-2">
          <Button
            variant="danger"
            onClick={() => {
              deleteOwnProfileData();
              setProfilFrage(false);
              setProfilGeloescht(true);
            }}
            block
          >
            {t('settings.deleteProfileBtn')}
          </Button>
          <AlertDialogCancel asChild>
            <Button variant="secondary" block>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
        </div>
      </CenteredAlertDialog>
    </>
  );
}

// Account deletion: two-step confirmation, then `onResetAccount` (App.tsx) runs
// the whole rest — farewell, `deleteAccountOnServer`, local wipe, reload — and
// hands back the server's answer when it failed. 2941f: the farewell has to go
// BEFORE the server call (the call closes the sockets it would travel on), and
// only App holds the connections, so the call moved there with it. Without the
// callback the row still deletes on the server alone.
function DeleteRowResetAccount({ onResetAccount, t }: { onResetAccount?: () => Promise<DeleteAccountResult>; t: (key: string, opts?: Record<string, unknown>) => string }) {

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

  // 3274: inside a separated profile the row deletes only that profile (the
  // server decides it, `/account/delete` → `scope: 'profile'`), so the texts
  // say so. In the main profile they say the profiles go with the account.
  const nurProfil = useMemo(() => isActiveProfileSeparated(), []);

  // 2099b: `rescue` sits between the last confirmation and the deletion — the
  // person has decided, and this is the last moment at which anything can still
  // be kept. It has to stand BEFORE `deleteAccountOnServer`, not after: the
  // archive fetches a server part of its own (`/account/export`), and once the
  // account is gone there is nothing left to fetch.
  const [step, setStep] = useState<'idle' | 'confirm1' | 'confirm2' | 'rescue' | 'deleting' | 'failed'>('idle');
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

  // `rescue` is a dialog of its own, so the confirmation dialog steps aside for
  // it instead of standing open and empty behind it.
  const open = step !== 'idle' && step !== 'rescue';
  // 2941f: no way out while the deletion runs — closing reset the state to
  // `idle` and the running call came back to a row that showed nothing.
  const setOpen = (next: boolean) => { if (!next && step !== 'deleting') { setStep('idle'); setErrorMsg(''); } };

  const handleFinalConfirm = async () => {
    setStep('deleting');
    setErrorMsg('');
    const result = onResetAccount ? await onResetAccount() : await deleteAccountOnServer();
    if (!result.ok) {
      setErrorMsg(result.error);
      setStep('failed');
      return;
    }
  };

  return (
    <>
      <ActionRow
        icon={<Trash2 size={16} aria-hidden="true" />}
        iconTone="danger"
        title={t('settings.resetAccount')}
        subtitle={t(nurProfil ? 'settings.resetProfileHint' : 'settings.resetAccountHint')}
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
              {t(nurProfil ? 'settings.resetConfirmTitleProfile' : 'settings.resetConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
              {nurProfil ? t('settings.resetConfirmDescProfile') : (
                <>{t('settings.resetConfirmDesc')} {t('settings.resetConfirmProfilesToo')}</>
              )}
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
              {t(nurProfil ? 'settings.resetConfirmFinalDescProfile' : 'settings.resetConfirmFinalDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={() => setStep('rescue')} block>
                {t(nurProfil ? 'settings.resetConfirmFinalBtnProfile' : 'settings.resetConfirmFinalBtn')}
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

      {/* 2099b: the one rescue step, offered from one place (A22). Cancelling
          here destroys nothing and takes the person all the way back out — the
          account on the server is still untouched at this moment. */}
      <RescueBeforeWipeDialog
        open={step === 'rescue'}
        onProceed={() => { void handleFinalConfirm(); }}
        onCancel={() => setStep('idle')}
      />
    </>
  );
}

function DeleteRowLocalDelete({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  // 2941f: `confirm → rescue → running`, the same order as „Konto löschen". This
  // is a wipe the person presses, and the card promises the one rescue step in
  // front of every such wipe (2.4.28a) — here it was missing.
  const [step, setStep] = useState<'idle' | 'confirm' | 'rescue' | 'running'>('idle');
  const busy = step === 'running';

  // 2941f: the other profiles on this device go too (`localStorage.clear`
  // takes their `__p_*` snapshots, keys included), so the dialog names them —
  // counted once per opening. 2941at: the rescue step after it offers them
  // all in one archive (`withOtherProfiles`).
  const otherProfiles = useMemo(() => {
    if (step !== 'confirm') return 0;
    try {
      const active = getActiveProfileId();
      return listProfiles().filter((p) => p.id !== active).length;
    } catch {
      return 0;
    }
  }, [step]);

  const handleConfirm = async () => {
    setStep('running');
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
        onAction={() => setStep('confirm')}
      />

      <CenteredAlertDialog open={step === 'confirm' || busy} onOpenChange={(next) => { if (!next && !busy) setStep('idle'); }}>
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
            {otherProfiles > 0 && (
              <NoticeBox tone="warning" className="mb-6">
                {t('settings.localDeleteOtherProfilesRescue', { count: otherProfiles })}
              </NoticeBox>
            )}
            <div className="flex flex-col gap-2">
              <Button variant="warn" onClick={() => setStep('rescue')} block>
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

      <RescueBeforeWipeDialog
        open={step === 'rescue'}
        keepsAccount
        withOtherProfiles
        onProceed={() => { void handleConfirm(); }}
        onCancel={() => setStep('idle')}
      />
    </>
  );
}
