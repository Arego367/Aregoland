/**
 * DataDeletionSection — Struktur-A-Karte „Daten löschen".
 *
 * 576a: aus dem aufgelösten Eintrag „Datenschutz & Sicherheit" (PrivacyTab)
 * in die Wolke gezogen — dort liegt künftig alles rund um Daten. Inhalt
 * unverändert: Profildaten löschen, Konto zurücksetzen (zweistufig,
 * server-seitig), App-Cache lokal leeren. Selbst-enthaltend inkl. eigenem
 * Toast und den Bestätigungs-Dialogen; der Akkordeon-Zustand wird vom
 * Eltern-Tab (Struktur A, eine Karte offen) über `isOpen`/`onToggle`
 * gesteuert.
 */

import { useState, useEffect } from "react";
import { Check, Ban, Users, Trash2, HardDrive, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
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
import { useDeviceTrust } from "@/app/auth/device-trust";

interface Props {
  t: (key: string, opts?: Record<string, unknown>) => string;
  isOpen: boolean;
  onToggle: () => void;
  onResetAccount?: () => void;
}

export default function DataDeletionSection({ t, isOpen, onToggle, onResetAccount }: Props) {
  const [toast, setToast] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [toastError, setToastError] = useState(false);

  return (
    <>
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 ${toastError ? "bg-danger text-danger-fg" : "bg-accent text-accent-fg"} px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium`}
          >
            {toastError ? <Ban size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {toastMsg || t('settings.profileDeleted')}
          </motion.div>
        )}
      </AnimatePresence>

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
              actionLabel={t('settings.deleteProfileBtn')}
              actionAriaLabel={t('settings.deleteProfile')}
              actionVariant="danger"
              onAction={() => {
                localStorage.removeItem("aregoland_profile");
                markMyProfileDeleted();
                window.dispatchEvent(new Event("aregoland-profile-updated"));
                setToastError(false);
                setToastMsg(t('settings.profileDeleted'));
                setToast(true);
                setTimeout(() => setToast(false), 2500);
              }}
            />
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
        actionLabel={t('settings.resetAccountBtn')}
        actionAriaLabel={t('settings.resetAccount')}
        actionVariant="danger"
        disabled={!online || !trusted}
        disabledHint={!trusted ? t('deviceTrust.actionLockedHint') : t('settings.resetOfflineHint')}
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
