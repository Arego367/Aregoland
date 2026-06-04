import { useState, useMemo, useEffect } from "react";
import { Shield, Check, Users, Ban, Trash2, DoorOpen, HardDrive, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { loadBlocked, unblockContact, loadContacts } from "@/app/auth/contacts";
import { markMyProfileDeleted } from "@/app/lib/shared-contact-profiles";
import { loadUnknownPolicy, setUnknownPolicy, type UnknownPolicy } from "@/app/lib/menschen-unknown";
import { deleteAccountOnServer, wipeLocalCacheKeepIdentity } from "@/app/auth/account-deletion";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";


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
  const isChildAccount = useMemo(() => {
    try { const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}"); return id.is_child === true || id.accountType === "child"; }
    catch { return false; }
  }, []);

  const [privacyToast, setPrivacyToast] = useState(false);
  const [privacyToastMsg, setPrivacyToastMsg] = useState("");
  const [privacyToastError, setPrivacyToastError] = useState(false);
  const [blockedList, setBlockedList] = useState<string[]>(() => loadBlocked());
  const [unknownPolicy, setUnknownPolicyState] = useState<UnknownPolicy>(() => loadUnknownPolicy());

  useEffect(() => {
    const refresh = () => {
      setBlockedList(loadBlocked());
      setUnknownPolicyState(loadUnknownPolicy());
    };
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland-unknown-policy-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-unknown-policy-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const showPrivacyToast = (msg: string, isError = false) => {
    setPrivacyToastMsg(msg);
    setPrivacyToastError(isError);
    setPrivacyToast(true);
    setTimeout(() => setPrivacyToast(false), 2000);
  };

  const updateUnknownPolicy = (policy: UnknownPolicy) => {
    setUnknownPolicy(policy);
    setUnknownPolicyState(policy);
    showPrivacyToast(t('settings.unknownPolicySaved'));
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      {/* Toast */}
      <AnimatePresence>
        {privacyToast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 ${privacyToastError ? "bg-red-600" : "bg-green-600"} text-white px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium`}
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
        <div className="space-y-6 max-w-lg mx-auto">

          {/* Info banner */}
          <div className="bg-yellow-500/10 border border-yellow-500/20 p-4 rounded-2xl flex gap-3">
            <Shield className="text-yellow-500 shrink-0" size={20} />
            <p className="text-sm text-yellow-200/80 leading-relaxed">{t('settings.privacyNote')}</p>
          </div>

          {/* 358g: „Öffentlich auffindbar" ist nach Einstellungen → Menschen
                gewandert (MenschenSettingsTab). */}

          {/* 1146b: Nachrichten und Anrufe von Unbekannten — Blockieren oder Erlauben.
                Default Erlauben (offene Kommunikations-Vision). Auf Kind-Konten ausgeblendet,
                weil 4.9-Hardlock greift. */}
          {!isChildAccount && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.unknownPolicy')}</h3>
              <p className="text-xs text-gray-400 px-2 mb-2">{t('settings.unknownPolicyDesc')}</p>
              <SettingsCard padding="none">
                <button
                  onClick={() => updateUnknownPolicy("block")}
                  className={`w-full flex items-start gap-3 p-4 text-start transition-colors border-b border-gray-700/50 ${unknownPolicy === "block" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${unknownPolicy === "block" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <Ban size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className={`text-sm font-medium ${unknownPolicy === "block" ? "text-blue-400" : "text-white"}`}>{t('settings.unknownPolicyBlock')}</span>
                    <div className="text-xs text-gray-500 mt-0.5">{t('settings.unknownPolicyBlockDesc')}</div>
                  </div>
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${unknownPolicy === "block" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                    {unknownPolicy === "block" && <Check size={12} className="text-white" />}
                  </div>
                </button>
                <button
                  onClick={() => updateUnknownPolicy("allow")}
                  className={`w-full flex items-start gap-3 p-4 text-start transition-colors ${unknownPolicy === "allow" ? "bg-blue-600/15" : "hover:bg-gray-800"}`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${unknownPolicy === "allow" ? "bg-blue-500/20 text-blue-400" : "bg-gray-700/50 text-gray-500"}`}>
                    <DoorOpen size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className={`text-sm font-medium ${unknownPolicy === "allow" ? "text-blue-400" : "text-white"}`}>{t('settings.unknownPolicyAllow')}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{t('settings.unknownPolicyAllowDesc')}</div>
                  </div>
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${unknownPolicy === "allow" ? "bg-blue-600 border-blue-600" : "border-gray-600"}`}>
                    {unknownPolicy === "allow" && <Check size={12} className="text-white" />}
                  </div>
                </button>
              </SettingsCard>
            </div>
          )}

          {/* 367a: „Kontakt-Anfragen von Unbekannten" und „Profil-Sichtbarkeit"
                sind nach Einstellungen → Menschen (MenschenSettingsTab) gewandert. */}

          {/* Delete data — alle Lösch-Aktionen in einer Sektion (1352).
              Profildaten löschen + Konto zurücksetzen + Lokal löschen. */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.deleteData')}</h3>
            <SettingsCard padding="none">
              <button
                onClick={() => { localStorage.removeItem("aregoland_profile"); markMyProfileDeleted(); window.dispatchEvent(new Event("aregoland-profile-updated")); setPrivacyToastError(false); setPrivacyToastMsg(t('settings.profileDeleted')); setPrivacyToast(true); setTimeout(() => setPrivacyToast(false), 2500); }}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <Users size={16} className="text-gray-400" aria-hidden="true" />
                  <span className="text-sm">{t('settings.deleteProfile')}</span>
                </div>
                <Trash2 size={16} className="text-red-400" aria-hidden="true" />
              </button>
              <DeleteRowResetAccount onResetAccount={onResetAccount} t={t} />
              <DeleteRowLocalDelete t={t} />
            </SettingsCard>
          </div>

          {/* Blocked users */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.blockedUsers')}</h3>
            {blockedList.length === 0 ? (
              <SettingsCard className="text-center">
                <p className="text-sm text-gray-500">{t('settings.noBlockedUsers')}</p>
              </SettingsCard>
            ) : (
              <SettingsCard padding="none">
                {blockedList.map((id) => {
                  const contact = loadContacts().find(c => c.aregolandId === id);
                  return (
                    <div key={id} className="flex items-center justify-between p-4 border-b border-gray-700/50 last:border-0">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-orange-500/20 flex items-center justify-center">
                          <Ban size={16} className="text-orange-400" />
                        </div>
                        <div>
                          <div className="text-sm font-medium">{contact?.displayName ?? id}</div>
                          <div className="text-xs text-gray-500 font-mono">{id}</div>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          unblockContact(id);
                          setBlockedList(loadBlocked());
                          setPrivacyToastError(false);
                          setPrivacyToastMsg(t('settings.userUnblocked'));
                          setPrivacyToast(true);
                          setTimeout(() => setPrivacyToast(false), 2500);
                        }}
                        className="text-xs text-blue-400 hover:text-blue-300 bg-blue-600/10 hover:bg-blue-600/20"
                      >
                        {t('settings.unblock')}
                      </Button>
                    </div>
                  );
                })}
              </SettingsCard>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}

// 1352: Konto-Reset und Lokal-Löschen sind aus der ehemaligen „Gefahrenzone"
// in Mein Konto hierher gewandert — Aras-Linie: alle Lösch-Aktionen in einer
// Sektion. Logik unverändert aus 1137a/1137b (zweistufiger Reset, einstufiges
// Lokal-Löschen).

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
      <button
        onClick={() => { if (online) setStep('confirm1'); }}
        disabled={!online}
        title={!online ? t('settings.resetOfflineHint') : undefined}
        className="w-full flex items-center justify-between p-4 hover:bg-red-500/10 transition-colors border-b border-gray-700/50 last:border-0 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent text-start"
      >
        <div className="flex items-center gap-3">
          <Trash2 size={16} className="text-red-400" aria-hidden="true" />
          <span className="text-sm text-red-400">{t('settings.resetAccount')}</span>
        </div>
        <Trash2 size={16} className="text-red-400" aria-hidden="true" />
      </button>

      <CenteredAlertDialog open={open} onOpenChange={setOpen}>
        <div className="flex justify-center mb-4">
          <div className="bg-red-500/15 p-4 rounded-2xl">
            <Trash2 size={32} className="text-red-500" />
          </div>
        </div>
        {step === 'confirm1' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-gray-400 text-center leading-relaxed mb-6">
              {t('settings.resetConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={() => setStep('confirm2')} block>
                {t('settings.resetConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
        {step === 'confirm2' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetConfirmFinalTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-gray-400 text-center leading-relaxed mb-6">
              {t('settings.resetConfirmFinalDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={handleFinalConfirm} block>
                {t('settings.resetConfirmFinalBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        )}
        {step === 'deleting' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetDeleting')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-red-500 animate-spin" />
            </div>
          </>
        )}
        {step === 'failed' && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.resetConfirmFinalTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-red-300 text-center leading-relaxed mb-2">
              {t('settings.resetFailed')}
            </AlertDialogDescription>
            {errorMsg && (
              <p className="text-xs text-gray-500 text-center mb-4 font-mono break-all">{errorMsg}</p>
            )}
            <div className="flex flex-col gap-2">
              <Button variant="danger" onClick={handleFinalConfirm} block>
                {t('common.retry') ?? 'Erneut versuchen'}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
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
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center justify-between p-4 hover:bg-amber-500/10 transition-colors border-b border-gray-700/50 last:border-0 text-start"
      >
        <div className="flex items-center gap-3">
          <HardDrive size={16} className="text-amber-400" aria-hidden="true" />
          <div className="flex flex-col">
            <span className="text-sm text-amber-400">{t('settings.localDeleteAction')}</span>
            <span className="text-xs text-gray-500">{t('settings.localDeleteHint')}</span>
          </div>
        </div>
        <Trash2 size={16} className="text-amber-400" aria-hidden="true" />
      </button>

      <CenteredAlertDialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <div className="flex justify-center mb-4">
          <div className="bg-amber-500/15 p-4 rounded-2xl">
            <HardDrive size={32} className="text-amber-500" />
          </div>
        </div>
        {!busy ? (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.localDeleteConfirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-gray-400 text-center leading-relaxed mb-6">
              {t('settings.localDeleteConfirmDesc')}
            </AlertDialogDescription>
            <div className="flex flex-col gap-2">
              <Button variant="warn" onClick={handleConfirm} block>
                {t('settings.localDeleteConfirmBtn')}
              </Button>
              <AlertDialogCancel asChild>
                <Button variant="secondary" block className="border border-gray-700">
                  {t('common.cancel')}
                </Button>
              </AlertDialogCancel>
            </div>
          </>
        ) : (
          <>
            <AlertDialogTitle className="text-lg font-bold text-white text-center mb-2">
              {t('settings.localDeleteRunning')}
            </AlertDialogTitle>
            <div className="flex justify-center py-4">
              <Loader2 size={32} className="text-amber-500 animate-spin" />
            </div>
          </>
        )}
      </CenteredAlertDialog>
    </>
  );
}
