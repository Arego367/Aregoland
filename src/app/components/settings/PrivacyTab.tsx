import { useState, useEffect } from "react";
import { Shield, ShieldCheck, Check, Users, Ban, Trash2, HardDrive, Loader2, RotateCcw } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { markMyProfileDeleted } from "@/app/lib/shared-contact-profiles";
import { deleteAccountOnServer, wipeLocalCacheKeepIdentity } from "@/app/auth/account-deletion";
import { isChildAccount, resetToSafeChildDefaults } from "@/app/lib/child-safe-defaults";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ActionRow from "../ActionRow";


interface PrivacyTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  onResetAccount?: () => void;
}

export default function PrivacyTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch, onResetAccount }: PrivacyTabProps) {
  const [privacyToast, setPrivacyToast] = useState(false);
  const [privacyToastMsg, setPrivacyToastMsg] = useState("");
  const [privacyToastError, setPrivacyToastError] = useState(false);
  // 510j: Struktur A — eine aufklappbare Karte „Daten löschen". Nur eine Karte
  // auf dieser Seite, der Akkordeon-Zustand ist daher ein einfacher Schalter.
  const [deleteDataOpen, setDeleteDataOpen] = useState(false);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      {/* Toast */}
      <AnimatePresence>
        {privacyToast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 ${privacyToastError ? "bg-danger text-danger-fg" : "bg-accent text-accent-fg"} px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium`}
          >
            {privacyToastError ? <Ban size={16} aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}
            {privacyToastMsg || t('settings.profileDeleted')}
          </motion.div>
        )}
      </AnimatePresence>
      <AppHeader
        title={t('settings.privacy')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          {/* Info banner — kanonische Hinweis-Box (Warnung). */}
          <NoticeBox tone="warning" icon={<Shield size={20} aria-hidden="true" />}>
            {t('settings.privacyNote')}
          </NoticeBox>

          {/* 552k (DSA Art. 28 / EU-Leitlinie 6.3.1.18): Ein-Klick-Rücksetzung auf
              die sichersten Schutz-Einstellungen — nur für Kind-Konten sichtbar. */}
          {isChildAccount() && (
            <ChildSafeDefaultsSection
              t={t}
              onResult={(msg, isError) => {
                setPrivacyToastError(isError);
                setPrivacyToastMsg(msg);
                setPrivacyToast(true);
                setTimeout(() => setPrivacyToast(false), 3000);
              }}
            />
          )}

          {/* 358g: „Öffentlich auffindbar" ist nach Einstellungen → Menschen
                gewandert (MenschenSettingsTab). */}

          {/* 367a/430: „Nachrichten und Anrufe von Unbekannten", „Kontakt-Anfragen
                von Unbekannten", „Profil-Sichtbarkeit" und „Blockierte Nutzer" sind
                nach Einstellungen → Menschen (MenschenSettingsTab) gewandert. */}

          {/* Delete data — alle Lösch-Aktionen in einer Sektion (1352).
              510j: jetzt Struktur A — eine CollapsibleSection variant="card" mit
              SectionTile; die drei Aktionen als kanonische ActionRow. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.deleteData')}
            leading={<SectionTile icon={Trash2} tone="pink" />}
            isOpen={deleteDataOpen}
            onToggle={() => setDeleteDataOpen((o) => !o)}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.deleteDataDesc')}</p>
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
                    setPrivacyToastError(false);
                    setPrivacyToastMsg(t('settings.profileDeleted'));
                    setPrivacyToast(true);
                    setTimeout(() => setPrivacyToast(false), 2500);
                  }}
                />
                <DeleteRowResetAccount onResetAccount={onResetAccount} t={t} />
                <DeleteRowLocalDelete t={t} />
              </SettingsCard>
            </div>
          </CollapsibleSection>

        </div>
      </div>
    </div>
  );
}

// 1352: Konto-Reset und Lokal-Löschen sind aus der ehemaligen „Gefahrenzone"
// in Mein Konto hierher gewandert — Aras-Linie: alle Lösch-Aktionen in einer
// Sektion. Logik unverändert aus 1137a/1137b (zweistufiger Reset, einstufiges
// Lokal-Löschen). 510j: die Auslöse-Zeile ist jetzt eine kanonische ActionRow,
// die Dialoge bleiben unverändert.

function DeleteRowResetAccount({ onResetAccount, t }: { onResetAccount?: () => void; t: (key: string, opts?: Record<string, unknown>) => string }) {
  const [step, setStep] = useState<'idle' | 'confirm1' | 'confirm2' | 'deleting' | 'failed'>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [online, setOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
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
    // 74: Den lokalen Wipe übernimmt onResetAccount (App.tsx) — es meldet
    // davor den Kontakten die Konto-Löschung über den profile_share-Kanal,
    // was die noch vorhandenen Kontakte/Verbindungen braucht. Kein separater
    // wipeLocalAccount() mehr hier, sonst wären die Kontakte vor dem Broadcast
    // schon weg.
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
        disabled={!online}
        disabledHint={t('settings.resetOfflineHint')}
        onAction={() => { if (online) setStep('confirm1'); }}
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

// 552k (DSA Art. 28 / EU-Kommission-Leitlinie C/2025/5519, 6.3.1.18): Ein-Klick-
// Rücksetzung auf die sichersten Schutz-Einstellungen für Kind-Konten. Eigene
// Struktur-A-Karte mit kanonischer ActionRow + zweistufenfreier Bestätigung
// (reversibel, daher kein Doppel-Confirm wie beim Konto-Reset). Setzt zurück:
// alle Benachrichtigungen aus, nicht auffindbar, keine Anfragen/Pakete von
// Unbekannten — Konto, Kontakte und Nachrichten bleiben unangetastet. Die genaue
// Werte-Liste lebt in `lib/child-safe-defaults.ts`.
function ChildSafeDefaultsSection({
  t,
  onResult,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string;
  onResult: (msg: string, isError: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    const { serverSynced } = await resetToSafeChildDefaults();
    setBusy(false);
    setConfirmOpen(false);
    onResult(
      serverSynced ? t('settings.childSafeResetDone') : t('settings.childSafeResetPartial'),
      !serverSynced,
    );
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t('settings.childSafeResetTitle')}
      leading={<SectionTile icon={ShieldCheck} tone="green" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t('settings.childSafeResetDesc')}</p>
        <NoticeBox tone="info" icon={<ShieldCheck size={16} aria-hidden="true" />}>
          {t('settings.childSafeResetNotice')}
        </NoticeBox>
        <SettingsCard padding="none" className="divide-y divide-line">
          <ActionRow
            icon={<RotateCcw size={16} aria-hidden="true" />}
            iconTone="accent"
            title={t('settings.childSafeResetTitle')}
            actionLabel={t('settings.childSafeResetBtn')}
            actionAriaLabel={t('settings.childSafeResetTitle')}
            actionVariant="primary"
            onAction={() => setConfirmOpen(true)}
          />
        </SettingsCard>
      </div>

      <CenteredAlertDialog open={confirmOpen} onOpenChange={(next) => { if (!busy) setConfirmOpen(next); }}>
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            <ShieldCheck size={32} className="text-accent" aria-hidden="true" />
          </div>
        </div>
        {!busy ? (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">
              {t('settings.childSafeResetConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">
              {t('settings.childSafeResetConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={handleConfirm} block>
                {t('settings.childSafeResetConfirmBtn')}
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
              {t('settings.childSafeResetRunning')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-accent animate-spin" aria-hidden="true" />
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </CollapsibleSection>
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
