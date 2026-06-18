import { useState, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Cloud, AlertTriangle, Check, HardDrive, Download, Upload, Lock, FileText,
  RefreshCw, ChevronRight, Loader2, FolderOpen,
  ShieldCheck, Fingerprint, Smartphone, Users, RefreshCcw,
} from "lucide-react";
import {
  loadIdentity,
  recoverByEudiHash, addThisDeviceToEudi, replaceDeviceOnEudi,
  defaultDeviceName, shouldUseAndroidKeystore,
  type RecoverFoundResult, type LinkedDevice,
} from "@/app/auth/identity";
import { isWebAuthnAvailable } from "@/app/auth/crypto";
import {
  getBackupPreview,
  createEncryptedBackup, downloadBackup,
  readBackupFile, decryptBackup, restoreBackup,
  getChatBackupOptIn, setChatBackupOptIn,
  type BackupFileInfo,
} from "@/app/lib/backup";
import { downloadGdprExport } from "@/app/lib/gdpr-export";
import {
  CLOUD_BACKUP_CATEGORIES,
  getCloudBackupScope,
  setCloudBackupCategory,
  type CloudBackupScope,
} from "@/app/lib/cloud-backup-scope";
import {
  isCloudBackupEnabled, setCloudBackupEnabled,
  listRestorableCategories, runCloudBackup, runCloudRestore,
} from "@/app/lib/cloud-backup-engine";
import { getBackupCloudAccess, setBackupCloudAccess, clearBackupCloudAccess } from "@/app/lib/cloud-access-sync";
import { isBackupTransferAvailable, isBackupTransferNetworkError } from "@/app/lib/cloud-backup-transfer";
import { isNativeHttpAvailable } from "@/app/lib/native/http";
import { isCloudBackupKeyAvailable } from "@/app/lib/cloud-crypto";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import Toggle from "../Toggle";
import NoticeBox from "../NoticeBox";
import StatusCard from "../StatusCard";

type View = 'main' | 'backup-export' | 'restore' | 'backup-import' | 'eudi-recovery' | 'cloud-scope' | 'cloud-restore';

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function BackupTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('main');

  const subHeaderProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch };

  if (view === 'cloud-scope')    return <CloudBackupScopeView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'backup-export')  return <BackupExportView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'restore')        return <RestoreHubView onBack={() => setView('main')} onOpen={setView} t={t} {...subHeaderProps} />;
  if (view === 'eudi-recovery')  return <EudiRecoveryView onBack={() => setView('restore')} t={t} {...subHeaderProps} />;
  if (view === 'cloud-restore')  return <CloudRestoreView onBack={() => setView('restore')} t={t} {...subHeaderProps} />;
  if (view === 'backup-import')  return <BackupImportView onBack={() => setView('restore')} t={t} {...subHeaderProps} />;

  return <BackupMain onBack={onBack} onOpenView={setView} t={t} {...subHeaderProps} />;
}

/** Eine Menü-Zeile (Eintrag → Sub-Seite oder Aktion). */
function EntryRow({ icon: Icon, iconClass, label, desc, onClick }: {
  icon: typeof Cloud; iconClass: string; label: string; desc: string; onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={label}
    >
      <div className="flex items-center gap-3">
        <Icon size={18} className={iconClass} aria-hidden="true" />
        <div className="text-start">
          <span className="text-sm font-medium block">{label}</span>
          <span className="text-xs text-fg-muted">{desc}</span>
        </div>
      </div>
      <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
    </button>
  );
}

function BackupMain({ onBack, onOpenView, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  onOpenView: (v: View) => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.backup')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-6">
          {/* Sichern — der Cloud-Abgleich ist der Hauptweg, die Datei nur eine schlichte Zusatz-Option. */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.backupSaveSectionTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.backupSaveSectionDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              <EntryRow
                icon={RefreshCcw} iconClass="text-icon-blue"
                label={t('settings.cloudSyncEntryTitle')}
                desc={t('settings.cloudSyncEntryDesc')}
                onClick={() => onOpenView('cloud-scope')}
              />
              <EntryRow
                icon={Download} iconClass="text-icon-green"
                label={t('settings.backupFileEntryTitle')}
                desc={t('settings.backupFileEntryDesc')}
                onClick={() => onOpenView('backup-export')}
              />
            </SettingsCard>
          </div>

          {/* Wiederherstellen — ein klarer Fluss: Ausweis + Cloud, alternativ Datei. */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.restoreSectionTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.restoreSectionDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              <EntryRow
                icon={RefreshCw} iconClass="text-icon-violet"
                label={t('settings.restoreEntryTitle')}
                desc={t('settings.restoreEntryDesc')}
                onClick={() => onOpenView('restore')}
              />
            </SettingsCard>
          </div>

          {/* Deine Daten (DSGVO) — offener, maschinenlesbarer JSON-Export nach Art. 20. */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.gdprExport')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.gdprExportDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              <EntryRow
                icon={FileText} iconClass="text-icon-blue"
                label={t('settings.gdprExportBtn')}
                desc={t('settings.gdprExportDesc')}
                onClick={() => { downloadGdprExport(); }}
              />
            </SettingsCard>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Schlichte „auch als Datei speichern"-Option (CEO 486f). Eine einmalige
 * verschlüsselte Sicherungsdatei zusätzlich zum Cloud-Abgleich — kein Ziel-
 * Wähler mehr (die Cloud ist der Hauptweg). Verschlüsselung mit Passwort.
 */
function BackupExportView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [includeChats, setIncludeChats] = useState(() => getChatBackupOptIn());
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);

  const preview = useMemo(() => getBackupPreview(), []);
  const deviceId = useMemo(() => loadIdentity()?.deviceId ?? '', []);

  const handleCreate = async () => {
    setPasswordError('');
    if (password.length < 8) { setPasswordError(t('settings.backupPasswordTooShort')); return; }
    if (password !== passwordConfirm) { setPasswordError(t('settings.backupPasswordMismatch')); return; }
    if (!deviceId) { setPasswordError(t('settings.backupCreateFailed')); return; }
    setCreating(true);
    try {
      const data = await createEncryptedBackup(password, includeChats, 'password');
      downloadBackup(data, deviceId);
      setCreated(true);
    } catch {
      setPasswordError(t('settings.backupCreateFailed'));
    } finally {
      setCreating(false);
    }
  };

  const handleChatOptInToggle = (next: boolean) => {
    setIncludeChats(next);
    setChatBackupOptIn(next);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.backupFileEntryTitle')}
        onBack={() => { setCreated(false); onBack(); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.backupFileIntro')}</p>

          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.backupPreview')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.backupPreviewDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              {preview.categories.filter(c => c.key !== 'chats').map(cat => (
                <div key={cat.key} className="flex items-center justify-between p-3">
                  <span className="text-sm text-fg-muted">{t(`settings.${cat.label}`)}</span>
                  <span className="text-xs text-fg-muted">{t('settings.backupItems', { count: cat.count })}</span>
                </div>
              ))}
            </SettingsCard>
          </div>

          {preview.categories.some(c => c.key === 'chats') && (
            <SettingsCard className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-accent-soft p-2 rounded-lg text-accent">
                    <Download size={16} aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">{t('settings.backupChatOptIn')}</p>
                    <p className="text-xs text-fg-muted">{t('settings.backupChatOptInDesc')}</p>
                  </div>
                </div>
                <Toggle
                  checked={includeChats}
                  onChange={handleChatOptInToggle}
                  aria-label={t('settings.backupChatOptIn')}
                />
              </div>
              {includeChats && (
                <NoticeBox tone="warning" icon={<AlertTriangle size={12} aria-hidden="true" />}>
                  {t('settings.backupChatOptInWarning')}
                </NoticeBox>
              )}
            </SettingsCard>
          )}

          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.backupEncryption')}</h3>
            <SettingsCard className="space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.backupEncryptionDesc')}</p>
              <div className="space-y-2">
                <input
                  type="password"
                  value={password}
                  onChange={e => { setPassword(e.target.value); setPasswordError(''); }}
                  placeholder={t('settings.backupPasswordPlaceholder')}
                  className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm placeholder-fg-muted focus:outline-none focus:border-accent"
                />
                <input
                  type="password"
                  value={passwordConfirm}
                  onChange={e => { setPasswordConfirm(e.target.value); setPasswordError(''); }}
                  placeholder={t('settings.backupPasswordConfirm')}
                  className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm placeholder-fg-muted focus:outline-none focus:border-accent"
                />
              </div>
              {passwordError && <p className="text-xs text-danger" role="alert">{passwordError}</p>}
            </SettingsCard>
          </div>

          {created ? (
            <StatusCard
              tone="accent"
              icon={<Check size={24} aria-hidden="true" />}
              title={t('settings.backupCreated')}
            />
          ) : (
            <Button onClick={handleCreate} disabled={creating || !password} block>
              {creating ? (
                <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('settings.backupCreating')}</>
              ) : (
                <><Download size={18} aria-hidden="true" /> {t('settings.backupCreateBtn')}</>
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Ein klarer Wiederherstellungs-Fluss (CEO 486f) — führt die früher getrennten
 * Einträge „Backup importieren" und „EUDI-Wallet-Wiederherstellung" zusammen.
 * Empfohlen: Ausweis + eigene Cloud (passend zu 486c). Alternativ: aus einer
 * verschlüsselten Backup-Datei.
 */
function RestoreHubView({ onBack, onOpen, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  onOpen: (v: View) => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.restoreEntryTitle')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.restoreHubIntro')}</p>

          {/* Empfohlener Weg: Ausweis + eigene Cloud, in zwei Schritten. */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.restoreHubCloudTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.restoreHubCloudDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              <EntryRow
                icon={ShieldCheck} iconClass="text-icon-blue"
                label={t('settings.restoreHubStep1Title')}
                desc={t('settings.restoreHubStep1Desc')}
                onClick={() => onOpen('eudi-recovery')}
              />
              <EntryRow
                icon={Cloud} iconClass="text-icon-green"
                label={t('settings.restoreHubStep2Title')}
                desc={t('settings.restoreHubStep2Desc')}
                onClick={() => onOpen('cloud-restore')}
              />
            </SettingsCard>
          </div>

          {/* Alternative: verschlüsselte Backup-Datei. */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.restoreHubFileSectionTitle')}</h3>
            <SettingsCard padding="none" className="divide-y divide-line">
              <EntryRow
                icon={FolderOpen} iconClass="text-icon-violet"
                label={t('settings.restoreHubFileTitle')}
                desc={t('settings.restoreHubFileDesc')}
                onClick={() => onOpen('backup-import')}
              />
            </SettingsCard>
          </div>

          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
            {t('settings.restoreHubAnchorNote')}
          </NoticeBox>
        </div>
      </div>
    </div>
  );
}

function BackupImportView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [importFile, setImportFile] = useState<BackupFileInfo | null>(null);
  const [importKey, setImportKey] = useState('');
  const [importDeviceId, setImportDeviceId] = useState('');
  const [importError, setImportError] = useState('');
  const [decrypting, setDecrypting] = useState(false);
  const [importSuccess, setImportSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const info = readBackupFile(buffer);
      if (!info.valid) {
        setImportError(t('settings.backupImportInvalidFile'));
      } else {
        setImportFile(info);
        setImportError('');
      }
    } catch {
      setImportError(t('settings.backupImportInvalidFile'));
    }
    e.target.value = '';
  };

  const handleDecrypt = async () => {
    if (!importFile || !importKey.trim() || !importDeviceId.trim()) return;
    setDecrypting(true);
    setImportError('');
    try {
      const data = await decryptBackup(importFile, importKey.trim(), importDeviceId.trim());
      if (!data) {
        setImportError(t('settings.backupImportFailed'));
        return;
      }
      restoreBackup(data);
      setImportSuccess(true);
      setTimeout(() => window.location.reload(), 2000);
    } catch {
      setImportError(t('settings.backupImportFailed'));
    } finally {
      setDecrypting(false);
    }
  };

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.restoreHubFileTitle')}
        onBack={() => { setImportFile(null); setImportError(''); setImportSuccess(false); onBack(); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.backupImportDesc')}</p>

          {importSuccess ? (
            <StatusCard
              tone="accent"
              icon={<Check size={24} aria-hidden="true" />}
              title={t('settings.backupImportSuccess')}
              description={t('settings.backupImportReloadNeeded')}
            />
          ) : (
            <>
              <input ref={fileInputRef} type="file" accept=".aregoland" onChange={handleFileSelect} className="hidden" />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full bg-surface-2 border-2 border-dashed border-line hover:border-accent rounded-2xl p-6 text-center transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Download size={24} className="text-fg-muted mx-auto mb-2 rotate-180" aria-hidden="true" />
                <span className="text-sm text-fg-muted">{t('settings.backupImportSelectFile')}</span>
              </button>

              {importFile && (
                <div className="space-y-3">
                  <SettingsCard className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Lock size={16} className="text-fg-muted" aria-hidden="true" />
                      <span className="text-sm font-medium">
                        {importFile.encryptionMethod === 'eudi' ? t('settings.backupEncryptionEudi') : t('settings.backupEncryptionPassword')}
                      </span>
                    </div>
                  </SettingsCard>

                  <div className="space-y-1">
                    <label className="text-xs text-fg-muted">{t('settings.backupImportEnterAregolandId')}</label>
                    <input
                      type="text"
                      value={importDeviceId}
                      onChange={e => setImportDeviceId(e.target.value)}
                      placeholder="z.B. 1a2b3c4d5e6f7a8b9c0d1e2f"
                      className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm font-mono placeholder-fg-muted focus:outline-none focus:border-accent"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-fg-muted">
                      {importFile.encryptionMethod === 'eudi' ? t('settings.backupImportEnterEudi') : t('settings.backupImportEnterPassword')}
                    </label>
                    <input
                      type={importFile.encryptionMethod === 'eudi' ? 'text' : 'password'}
                      value={importKey}
                      onChange={e => { setImportKey(e.target.value); setImportError(''); }}
                      className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm placeholder-fg-muted focus:outline-none focus:border-accent"
                    />
                  </div>

                  <NoticeBox tone="warning">
                    {t('settings.backupImportRestoreWarning')}
                  </NoticeBox>

                  {importError && <p className="text-xs text-danger text-center" role="alert">{importError}</p>}

                  <Button
                    onClick={handleDecrypt}
                    disabled={decrypting || !importKey.trim() || !importDeviceId.trim()}
                    block
                  >
                    {decrypting ? (
                      <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('settings.backupImportDecrypting')}</>
                    ) : (
                      <><Lock size={18} aria-hidden="true" /> {t('settings.backupImportDecrypt')}</>
                    )}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function EudiRecoveryView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [eudiHash, setEudiHash] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<RecoverFoundResult | null>(null);
  const [decisionPending, setDecisionPending] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const androidKeystoreAuto = useMemo(() => shouldUseAndroidKeystore(), []);
  const webauthnAvailable = useMemo(() => isWebAuthnAvailable() && !androidKeystoreAuto, [androidKeystoreAuto]);
  const [useHardwareKey, setUseHardwareKey] = useState(false);

  const handleRecover = async () => {
    if (!eudiHash.trim() || recovering) return;
    setError(null);
    setExisting(null);
    setDecisionError(null);
    setRecovering(true);
    try {
      const result = await recoverByEudiHash(eudiHash.trim());
      if (result.found) {
        setExisting(result.existing);
      } else {
        setError(t('welcome.eudiHashNotFound'));
      }
    } catch {
      setError(t('welcome.eudiHashError'));
    } finally {
      setRecovering(false);
    }
  };

  const handleAddDevice = async () => {
    if (!existing || decisionPending) return;
    setDecisionError(null);
    setDecisionPending(true);
    try {
      await addThisDeviceToEudi(eudiHash.trim(), existing, defaultDeviceName(), { hardware: useHardwareKey });
      window.location.reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'webauthn_cancelled') setDecisionError(t('settings.eudiRecoveryHardwareCancelled'));
      else setDecisionError(t('welcome.eudiHashError'));
      setDecisionPending(false);
    }
  };

  const handleReplaceDevice = async (target: LinkedDevice) => {
    if (!existing || decisionPending) return;
    setDecisionError(null);
    setDecisionPending(true);
    try {
      await replaceDeviceOnEudi(eudiHash.trim(), existing, target.deviceId, defaultDeviceName(), { hardware: useHardwareKey });
      window.location.reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'webauthn_cancelled') setDecisionError(t('settings.eudiRecoveryHardwareCancelled'));
      else setDecisionError(t('welcome.eudiHashError'));
      setDecisionPending(false);
    }
  };

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.restoreHubStep1Title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <SettingsCard className="space-y-3">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-accent-soft rounded-lg shrink-0">
                <ShieldCheck size={20} className="text-accent" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <p className="text-sm text-fg-muted leading-relaxed">{t('welcome.eudiRestoreInfo')}</p>
                <p className="text-xs text-fg-muted leading-relaxed">{t('welcome.eudiRestoreHint')}</p>
              </div>
            </div>
          </SettingsCard>

          {!existing && (
            <SettingsCard className="space-y-3">
              <label htmlFor="eudi-hash-input" className="text-xs text-fg-muted uppercase tracking-wider">
                {t('settings.eudiRecoveryHashLabel')}
              </label>
              <input
                id="eudi-hash-input"
                type="text"
                value={eudiHash}
                onChange={(e) => { setEudiHash(e.target.value); setError(null); }}
                placeholder={t('welcome.eudiHashPlaceholder')}
                className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm placeholder-fg-muted focus:outline-none focus:border-accent"
              />
              {error && <p className="text-xs text-danger" role="alert">{error}</p>}
              <Button
                onClick={handleRecover}
                disabled={!eudiHash.trim() || recovering}
                block
              >
                {recovering ? (
                  <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('welcome.recovering')}</>
                ) : (
                  <><ShieldCheck size={18} aria-hidden="true" /> {t('welcome.restoreAccount')}</>
                )}
              </Button>
            </SettingsCard>
          )}

          {existing && (
            <SettingsCard className="space-y-4">
              <div className="flex gap-3">
                <Users size={20} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-fg">
                    {t('settings.eudiRecoveryLinkedCount', { count: existing.linkedIdentities.filter(d => !d.isSeparated).length })}
                  </p>
                  <p className="text-xs text-fg-muted">{t('settings.eudiRecoveryLinkedHint')}</p>
                </div>
              </div>

              {androidKeystoreAuto && (
                <div className="w-full px-3 py-2.5 rounded-xl border border-accent/40 bg-accent-soft flex items-start gap-2.5">
                  <Fingerprint size={16} className="shrink-0 mt-0.5 text-accent" aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-fg">{t('settings.eudiRecoveryHardwareActive')}</p>
                    <p className="text-xs text-fg-muted leading-relaxed">{t('settings.eudiRecoveryHardwareActiveDesc')}</p>
                  </div>
                </div>
              )}

              {webauthnAvailable && (
                <button
                  type="button"
                  onClick={() => setUseHardwareKey(v => !v)}
                  className={`w-full px-3 py-2.5 rounded-xl border transition-colors flex items-start gap-2.5 text-start min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${useHardwareKey ? 'border-accent/50 bg-accent-soft' : 'border-line bg-surface-2 hover:brightness-110'}`}
                  aria-pressed={useHardwareKey}
                  disabled={decisionPending}
                >
                  <Fingerprint size={16} className={`shrink-0 mt-0.5 ${useHardwareKey ? 'text-accent' : 'text-fg-muted'}`} aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-fg">{t('settings.eudiRecoveryUseHardware')}</p>
                    <p className="text-xs text-fg-muted leading-relaxed">{t('settings.eudiRecoveryUseHardwareDesc')}</p>
                  </div>
                  <span className={`shrink-0 h-4 w-4 mt-1 rounded border ${useHardwareKey ? 'bg-accent border-accent' : 'border-fg-muted'} flex items-center justify-center`} aria-hidden="true">
                    {useHardwareKey && <Check size={11} className="text-accent-fg" />}
                  </span>
                </button>
              )}

              <Button onClick={handleAddDevice} disabled={decisionPending} block>
                {decisionPending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Smartphone size={16} aria-hidden="true" />}
                {t('settings.eudiRecoveryAddDevice')}
              </Button>

              <div className="pt-2 border-t border-line space-y-2">
                <p className="text-xs text-fg-muted uppercase tracking-wider px-1">{t('settings.eudiRecoveryReplaceTitle')}</p>
                {existing.linkedIdentities.filter(d => !d.isSeparated).map(device => (
                  <button
                    key={device.deviceId}
                    onClick={() => handleReplaceDevice(device)}
                    disabled={decisionPending}
                    className="w-full text-start bg-surface-2 hover:brightness-110 disabled:opacity-40 border border-line rounded-xl px-4 py-3 flex items-center gap-3 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Smartphone size={16} className={device.online ? 'text-accent' : 'text-fg-muted'} aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-fg truncate">
                        {device.deviceName?.trim() || t('settings.eudiRecoveryDeviceFallback', { suffix: device.deviceId.slice(-8) })}
                        {device.isPrimary && <span className="text-xs text-warning ms-2">{t('settings.eudiRecoveryDevicePrimary')}</span>}
                      </p>
                      <p className="text-xs text-fg-muted">
                        {device.online
                          ? t('settings.eudiRecoveryDeviceOnline')
                          : t('settings.eudiRecoveryDeviceLastSeen', { date: new Date(device.lastSeenAt).toLocaleDateString('de-DE') })}
                      </p>
                    </div>
                  </button>
                ))}
              </div>

              {decisionError && <p className="text-sm text-danger" role="alert">{decisionError}</p>}

              <Button
                variant="ghost"
                onClick={() => { setExisting(null); setDecisionError(null); }}
                block
                disabled={decisionPending}
              >
                {t('common.cancel')}
              </Button>
            </SettingsCard>
          )}
        </div>
      </div>
    </div>
  );
}

/** Hetzner-Doku zum Einrichten von CORS am Object-Storage-Bucket. */
const HETZNER_CORS_DOC_URL = 'https://docs.hetzner.com/storage/object-storage/';

/**
 * Konkrete CORS-Anleitung (CEO 486r): Weil der Backup-Transfer client-direkt
 * läuft (Browser → eigene Cloud, kein Server-Proxy), muss der Bucket Zugriffe von
 * DIESER App erlauben. Die erlaubte Herkunft ist die echte App-Adresse
 * (`window.location.origin`) — in Produktion app.aregoland.eu, in der Dev-Vorschau
 * z.B. localhost. So sieht der Nutzer genau die Adresse, die er freischalten muss.
 *
 * 486v: In der nativen Hülle (Tauri/Android) läuft der Transfer über den nativen
 * HTTP-Client — KEINE Browser-CORS-Policy, also kein CORS am Bucket nötig. Dann
 * wäre die Anleitung irreführend → nichts anzeigen. Sie bleibt nur im reinen
 * Web-Build (dem Randfall).
 */
function CorsGuideNotice({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  if (isNativeHttpAvailable()) return null;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'app.aregoland.eu';
  return (
    <NoticeBox tone="info" icon={<ShieldCheck size={14} aria-hidden="true" />}>
      <div className="space-y-1.5">
        <p className="font-medium">{t('settings.cloudSyncCorsUseApp')}</p>
        <p>{t('settings.cloudSyncCorsGuide')}</p>
        <p className="font-mono text-[11px] break-all bg-surface-2 rounded px-2 py-1">{origin}</p>
        <a
          href={HETZNER_CORS_DOC_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block underline text-accent hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
        >
          {t('settings.cloudSyncCorsLink')}
        </a>
      </div>
    </NoticeBox>
  );
}

/**
 * Cloud-Geräteabgleich — Steuerung + wählbarer Sicherungs-Umfang (Aufgabe 486n).
 * Oben: Master-Schalter, Cloud-Zugang, „Jetzt sichern". Darunter (486b): pro
 * Inhalts-Typ zwei Schalter „Sichern"/„Laden", nur für DIESES Gerät. Der
 * eigentliche Motor liegt in `cloud-backup-engine.ts`, der Byte-Transfer
 * client-direkt in `cloud-backup-transfer.ts`. Wiederherstellen läuft über den
 * eigenen Wiederherstellungs-Fluss (RestoreHubView), nicht mehr von hier.
 */
function CloudSyncControls({ t }: {
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const [enabled, setEnabled] = useState(() => isCloudBackupEnabled());
  const [hasAccess, setHasAccess] = useState(() => !!getBackupCloudAccess());
  const [showAccessForm, setShowAccessForm] = useState(false);
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('');
  const [bucket, setBucket] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [accessSaved, setAccessSaved] = useState(false);
  const [backupState, setBackupState] = useState<'idle' | 'running' | 'done' | 'nothing' | 'failed' | 'cors'>('idle');
  const [backupCount, setBackupCount] = useState(0);

  const keyReady = useMemo(() => isCloudBackupKeyAvailable(), []);
  const transferReady = hasAccess && isBackupTransferAvailable();
  const ready = keyReady && transferReady;

  const handleToggle = (next: boolean) => { setEnabled(next); setCloudBackupEnabled(next); };

  const handleSaveAccess = () => {
    if (!endpoint.trim() || !bucket.trim() || !accessKey.trim() || !secretKey.trim()) return;
    setBackupCloudAccess({
      provider: 'custom-s3',
      config: {
        endpoint: endpoint.trim(), region: region.trim() || 'us-east-1',
        bucket: bucket.trim(), accessKey: accessKey.trim(), secretKey: secretKey.trim(),
      },
    });
    setHasAccess(true);
    setAccessSaved(true);
    setShowAccessForm(false);
    setSecretKey('');
  };

  const handleClearAccess = () => { clearBackupCloudAccess(); setHasAccess(false); setAccessSaved(false); };

  const handleBackupNow = async () => {
    setBackupState('running');
    try {
      const res = await runCloudBackup();
      if (!res.ran || res.failed.length) {
        // 486v: 'cors' nur im reinen Web-Build — nativ gibt es keine CORS-Sperre,
        // ein Netzfehler ist dort ein echter Verbindungsfehler ('failed').
        const corsLikely = !isNativeHttpAvailable() && res.failed.some(f => isBackupTransferNetworkError(f.error));
        setBackupState(corsLikely ? 'cors' : 'failed');
        return;
      }
      setBackupCount(res.uploaded.length);
      setBackupState(res.uploaded.length ? 'done' : 'nothing');
    } catch (err) {
      setBackupState(!isNativeHttpAvailable() && isBackupTransferNetworkError(err) ? 'cors' : 'failed');
    }
  };

  return (
    <div className="space-y-4">
      <SettingsCard className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">{t('settings.cloudSyncMasterTitle')}</p>
            <p className="text-xs text-fg-muted mt-0.5">{t('settings.cloudSyncMasterDesc')}</p>
          </div>
          <Toggle checked={enabled} onChange={handleToggle} disabled={!ready} aria-label={t('settings.cloudSyncMasterTitle')} />
        </div>
        {!ready && (
          <NoticeBox tone="info" icon={<AlertTriangle size={14} aria-hidden="true" />}>
            {t('settings.cloudSyncNotReady')}
          </NoticeBox>
        )}
      </SettingsCard>

      <SettingsCard className="space-y-3">
        <div className="flex items-center gap-2">
          <HardDrive size={16} className="text-icon-blue" aria-hidden="true" />
          <p className="text-sm font-medium">{t('settings.cloudSyncAccessTitle')}</p>
        </div>
        <p className="text-xs text-fg-muted">{t('settings.cloudSyncAccessDesc')}</p>
        <NoticeBox tone="info">{t(isNativeHttpAvailable() ? 'settings.cloudSyncS3NoteNative' : 'settings.cloudSyncS3Note')}</NoticeBox>
        <CorsGuideNotice t={t} />

        {hasAccess && !showAccessForm ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm text-accent">
              <Check size={16} aria-hidden="true" /> {t('settings.cloudSyncAccessActive')}
            </div>
            <Button variant="ghost" block onClick={handleClearAccess}>{t('settings.cloudSyncAccessClear')}</Button>
          </div>
        ) : showAccessForm ? (
          <div className="space-y-2">
            {([
              ['cloudSyncFieldEndpoint', endpoint, setEndpoint, 'https://…'],
              ['cloudSyncFieldRegion', region, setRegion, 'us-east-1'],
              ['cloudSyncFieldBucket', bucket, setBucket, ''],
              ['cloudSyncFieldAccessKey', accessKey, setAccessKey, ''],
            ] as const).map(([k, val, set, ph]) => (
              <label key={k} className="block space-y-1">
                <span className="text-xs text-fg-muted">{t(`settings.${k}`)}</span>
                <input
                  type="text" value={val} onChange={(e) => set(e.target.value)} placeholder={ph}
                  className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
              </label>
            ))}
            <label className="block space-y-1">
              <span className="text-xs text-fg-muted">{t('settings.cloudSyncFieldSecretKey')}</span>
              <input
                type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value)}
                className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            </label>
            <Button block onClick={handleSaveAccess} disabled={!endpoint.trim() || !bucket.trim() || !accessKey.trim() || !secretKey.trim()}>
              {t('settings.cloudSyncSaveAccess')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" block onClick={() => setShowAccessForm(true)}>{t('settings.cloudSyncSaveAccess')}</Button>
        )}
        {accessSaved && <p className="text-xs text-accent" role="status">{t('settings.cloudSyncAccessSaved')}</p>}
      </SettingsCard>

      <SettingsCard className="space-y-3">
        <Button block onClick={handleBackupNow} disabled={!ready || backupState === 'running'}>
          {backupState === 'running'
            ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('settings.cloudSyncBackingUp')}</>
            : <><Upload size={18} aria-hidden="true" /> {t('settings.cloudSyncBackupNow')}</>}
        </Button>
        {backupState === 'done' && <p className="text-xs text-accent" role="status">{t('settings.cloudSyncBackupDone', { count: backupCount })}</p>}
        {backupState === 'nothing' && <p className="text-xs text-fg-muted" role="status">{t('settings.cloudSyncBackupNothing')}</p>}
        {backupState === 'failed' && <p className="text-xs text-danger" role="alert">{t('settings.cloudSyncBackupFailed')}</p>}
        {backupState === 'cors' && (
          <div role="alert" className="space-y-1.5">
            <p className="text-xs text-danger">{t('settings.cloudSyncBackupCorsFailed')}</p>
            <CorsGuideNotice t={t} />
          </div>
        )}
        <p className="text-xs text-fg-muted">{t('settings.cloudSyncRestoreHint')}</p>
      </SettingsCard>
    </div>
  );
}

function CloudBackupScopeView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [scope, setScope] = useState<CloudBackupScope>(() => getCloudBackupScope());

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.cloudSyncEntryTitle')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.cloudScopeIntro')}</p>

          <CloudSyncControls t={t} />

          <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 pt-2">{t('settings.cloudScopeTitle')}</h3>

          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
            {t('settings.cloudScopeLossWarning')}
          </NoticeBox>

          <NoticeBox tone="info" icon={<ShieldCheck size={14} aria-hidden="true" />}>
            {t('settings.cloudScopeAlwaysIdentity')}
          </NoticeBox>

          <div className="space-y-3">
            {CLOUD_BACKUP_CATEGORIES.map(cat => {
              const label = t(`settings.${cat.labelKey}`);
              const s = scope[cat.id];
              const setFlag = (patch: { backup?: boolean; load?: boolean }) =>
                setScope(setCloudBackupCategory(cat.id, patch));
              return (
                <SettingsCard key={cat.id} className="space-y-3">
                  <div>
                    <p className="text-sm font-medium">{label}</p>
                    <p className="text-xs text-fg-muted mt-0.5">{t(`settings.${cat.descKey}`)}</p>
                    {cat.sizeHintKey && (
                      <p className="text-[11px] text-warning mt-1">{t(`settings.${cat.sizeHintKey}`)}</p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex items-center justify-between gap-2 bg-surface-2 rounded-lg px-3 py-2 min-h-[44px]">
                      <span className="text-xs font-medium">{t('settings.cloudScopeBackup')}</span>
                      <Toggle
                        checked={s.backup}
                        onChange={(next) => setFlag({ backup: next })}
                        aria-label={t('settings.cloudScopeBackupAria', { category: label })}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-surface-2 rounded-lg px-3 py-2 min-h-[44px]">
                      <span className="text-xs font-medium">{t('settings.cloudScopeLoad')}</span>
                      <Toggle
                        checked={s.load}
                        onChange={(next) => setFlag({ load: next })}
                        aria-label={t('settings.cloudScopeLoadAria', { category: label })}
                      />
                    </div>
                  </div>
                </SettingsCard>
              );
            })}
          </div>

          <NoticeBox tone="info">
            {t('settings.cloudScopeFootnote')}
          </NoticeBox>
        </div>
      </div>
    </div>
  );
}

/** Inhalts-Typ (content_type aus dem Index) → Anzeige-Label. */
function restoreCategoryLabel(t: (k: string) => string, contentType: string): string {
  if (contentType === 'account') return t('settings.cloudScopeAlwaysIdentity');
  const cat = CLOUD_BACKUP_CATEGORIES.find(c => c.id === contentType);
  return cat ? t(`settings.${cat.labelKey}`) : contentType;
}

/**
 * Voll-Wiederherstellung auf ein neues/zurückgesetztes Gerät (Aufgabe 486c).
 * Fluss: (Ausweis ist über die EUDI-Wiederherstellung schon gesetzt) → Cloud-
 * Zugang eingetragen → hier nachsehen, was bereitliegt → alles laden → neu starten.
 * Der Konto-Anker und der Schlüssel kommen aus dem Ausweis; ohne ihn kein Weg zurück.
 */
function CloudRestoreView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [available, setAvailable] = useState<{ contentType: string; updatedAt: string }[] | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [corsError, setCorsError] = useState(false);

  const handleScan = async () => {
    setScanning(true);
    setError('');
    setCorsError(false);
    try {
      const items = await listRestorableCategories();
      setAvailable(items.map(i => ({ contentType: i.contentType, updatedAt: i.updatedAt })));
    } catch (err) {
      // 486v: CORS-Diagnose nur im reinen Web-Build (nativ greift keine CORS-Sperre).
      if (!isNativeHttpAvailable() && isBackupTransferNetworkError(err)) { setError(t('settings.cloudRestoreCorsFailed')); setCorsError(true); }
      else setError(t('settings.cloudRestoreFailed'));
    } finally {
      setScanning(false);
    }
  };

  const handleRestore = async () => {
    setRestoring(true);
    setError('');
    setCorsError(false);
    try {
      const res = await runCloudRestore(undefined, { respectScope: false, force: true });
      if (!res.ran || (res.restored.length === 0 && res.failed.length > 0)) {
        if (!isNativeHttpAvailable() && res.failed.some(f => isBackupTransferNetworkError(f.error))) {
          setError(t('settings.cloudRestoreCorsFailed'));
          setCorsError(true);
        } else {
          setError(t('settings.cloudRestoreFailed'));
        }
        return;
      }
      setDone(true);
      setTimeout(() => window.location.reload(), 2000);
    } catch (err) {
      if (!isNativeHttpAvailable() && isBackupTransferNetworkError(err)) { setError(t('settings.cloudRestoreCorsFailed')); setCorsError(true); }
      else setError(t('settings.cloudRestoreFailed'));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.restoreHubStep2Title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.cloudRestoreIntro')}</p>

          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
            {t('settings.cloudRestoreAnchorWarning')}
          </NoticeBox>

          {done ? (
            <StatusCard
              tone="accent"
              icon={<Check size={24} aria-hidden="true" />}
              title={t('settings.cloudRestoreDone')}
            />
          ) : (
            <>
              {available === null ? (
                <Button block onClick={handleScan} disabled={scanning}>
                  {scanning
                    ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('settings.cloudRestoreScanning')}</>
                    : <><Cloud size={18} aria-hidden="true" /> {t('settings.cloudRestoreScan')}</>}
                </Button>
              ) : available.length === 0 ? (
                <NoticeBox tone="info">{t('settings.cloudRestoreNothing')}</NoticeBox>
              ) : (
                <>
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.cloudRestoreAvailable')}</h3>
                    <SettingsCard padding="none" className="divide-y divide-line">
                      {available.map(item => (
                        <div key={item.contentType} className="flex items-center justify-between p-3">
                          <span className="text-sm">{restoreCategoryLabel(t, item.contentType)}</span>
                          <span className="text-xs text-fg-muted">{new Date(item.updatedAt).toLocaleDateString('de-DE')}</span>
                        </div>
                      ))}
                    </SettingsCard>
                  </div>
                  <Button block onClick={handleRestore} disabled={restoring}>
                    {restoring
                      ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('settings.cloudRestoring')}</>
                      : <><Download size={18} aria-hidden="true" /> {t('settings.cloudRestoreBtn')}</>}
                  </Button>
                </>
              )}
              {error && (
                <div role="alert" className="space-y-1.5">
                  <p className="text-xs text-danger text-center">{error}</p>
                  {corsError && <CorsGuideNotice t={t} />}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
