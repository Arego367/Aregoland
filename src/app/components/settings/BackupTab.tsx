import { useState, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Cloud, AlertTriangle, Check, HardDrive, Download, Upload, Lock, FileText,
  RefreshCw, ChevronRight, Loader2, Server, MonitorSmartphone, FolderOpen, X,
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
  getBackupPreview, getBackupScenario,
  createEncryptedBackup, downloadBackup,
  readBackupFile, decryptBackup, restoreBackup,
  getChatBackupOptIn, setChatBackupOptIn,
  type BackupFileInfo,
} from "@/app/lib/backup";
import { downloadGdprExport, readGdprFile, importGdprExport } from "@/app/lib/gdpr-export";
import {
  CLOUD_BACKUP_CATEGORIES,
  getCloudBackupScope,
  setCloudBackupCategory,
  type CloudBackupScope,
} from "@/app/lib/cloud-backup-scope";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import Toggle from "../Toggle";
import NoticeBox from "../NoticeBox";
import StatusCard from "../StatusCard";

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

type View = 'main' | 'backup-export' | 'backup-import' | 'eudi-recovery' | 'gdpr-import' | 'cloud-scope';

export default function BackupTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('main');

  const subHeaderProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch };

  if (view === 'backup-export')  return <BackupExportView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'backup-import')  return <BackupImportView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'eudi-recovery')  return <EudiRecoveryView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'gdpr-import')    return <GdprImportView   onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'cloud-scope')    return <CloudBackupScopeView onBack={() => setView('main')} t={t} {...subHeaderProps} />;

  return <BackupMain onBack={onBack} onOpenView={setView} t={t} {...subHeaderProps} />;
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
        <div className="max-w-lg mx-auto space-y-4">
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.cloudScopeSectionTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.cloudScopeSectionDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              <button
                onClick={() => onOpenView('cloud-scope')}
                className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={t('settings.cloudScopeTitle')}
              >
                <div className="flex items-center gap-3">
                  <RefreshCcw size={18} className="text-icon-blue" aria-hidden="true" />
                  <div className="text-start">
                    <span className="text-sm font-medium block">{t('settings.cloudScopeTitle')}</span>
                    <span className="text-xs text-fg-muted">{t('settings.cloudScopeEntryDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>
            </SettingsCard>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.backup')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.backupDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              <button
                onClick={() => onOpenView('backup-export')}
                className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px]"
                aria-label={t('settings.backupExport')}
              >
                <div className="flex items-center gap-3">
                  <Download size={18} className="text-icon-blue" aria-hidden="true" />
                  <div className="text-start">
                    <span className="text-sm font-medium block">{t('settings.backupExport')}</span>
                    <span className="text-xs text-fg-muted">{t('settings.backupExportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                onClick={() => onOpenView('backup-import')}
                className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px]"
                aria-label={t('settings.backupImportTitle')}
              >
                <div className="flex items-center gap-3">
                  <Upload size={18} className="text-icon-green" aria-hidden="true" />
                  <div className="text-start">
                    <span className="text-sm font-medium block">{t('settings.backupImportTitle')}</span>
                    <span className="text-xs text-fg-muted">{t('settings.backupImportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                onClick={() => onOpenView('eudi-recovery')}
                className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px]"
                aria-label={t('settings.eudiRecoveryTitle')}
              >
                <div className="flex items-center gap-3">
                  <ShieldCheck size={18} className="text-icon-blue" aria-hidden="true" />
                  <div className="text-start">
                    <span className="text-sm font-medium block">{t('settings.eudiRecoveryTitle')}</span>
                    <span className="text-xs text-fg-muted">{t('settings.eudiRecoveryDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>
            </SettingsCard>

            <SettingsCard padding="none" className="divide-y divide-line">
              <button
                onClick={() => { downloadGdprExport(); }}
                className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px]"
                aria-label={t('settings.gdprExportBtn')}
              >
                <div className="flex items-center gap-3">
                  <FileText size={18} className="text-icon-blue" aria-hidden="true" />
                  <div className="text-start">
                    <span className="text-sm font-medium block">{t('settings.gdprExportBtn')}</span>
                    <span className="text-xs text-fg-muted">{t('settings.gdprExportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                onClick={() => onOpenView('gdpr-import')}
                className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px]"
                aria-label={t('settings.gdprReImport')}
              >
                <div className="flex items-center gap-3">
                  <RefreshCw size={18} className="text-icon-violet" aria-hidden="true" />
                  <div className="text-start">
                    <span className="text-sm font-medium block">{t('settings.gdprReImport')}</span>
                    <span className="text-xs text-fg-muted">{t('settings.gdprReImportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>
            </SettingsCard>
          </div>
        </div>
      </div>
    </div>
  );
}

type BackupTarget = 'download' | 'otherDevice' | 'ownCloud' | 'externalService' | 'aregolandServer';

function BackupExportView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [target, setTarget] = useState<BackupTarget>('download');
  const [includeChats, setIncludeChats] = useState(() => getChatBackupOptIn());
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);

  const preview = useMemo(() => getBackupPreview(), []);
  const scenario = useMemo(() => getBackupScenario(), []);
  const deviceId = useMemo(() => loadIdentity()?.deviceId ?? '', []);

  const handleCreate = async () => {
    setPasswordError('');
    if (password.length < 6) { setPasswordError(t('settings.backupPasswordTooShort')); return; }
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

  const targets: { key: BackupTarget; label: string; desc: string; icon: typeof Download; ready: boolean }[] = [
    { key: 'download',        label: t('settings.backupTargetDownload'),         desc: t('settings.backupTargetDownloadDesc'),         icon: Download,         ready: true  },
    { key: 'otherDevice',     label: t('settings.backupTargetOtherDevice'),      desc: t('settings.backupTargetOtherDeviceDesc'),      icon: MonitorSmartphone, ready: false },
    { key: 'ownCloud',        label: t('settings.backupTargetOwnCloud'),         desc: t('settings.backupTargetOwnCloudDesc'),         icon: HardDrive,        ready: false },
    { key: 'externalService', label: t('settings.backupTargetExternalService'),  desc: t('settings.backupTargetExternalServiceDesc'),  icon: Cloud,            ready: false },
    { key: 'aregolandServer', label: t('settings.backupTargetAregolandServer'),  desc: t('settings.backupTargetAregolandServerDesc'),  icon: Server,           ready: false },
  ];

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.backupExport')}
        onBack={() => { setCreated(false); onBack(); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.backupTargetsTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.backupTargetsDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
              {targets.map(({ key, label, desc, icon: Icon, ready }) => {
                const active = target === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => { if (ready) setTarget(key); }}
                    disabled={!ready}
                    className={`w-full flex items-start gap-3 p-4 text-start transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? 'bg-accent/10' : 'hover:bg-surface-2'} ${!ready ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <div className={`p-2 rounded-lg shrink-0 ${active ? 'bg-accent/20 text-accent' : 'bg-surface-2 text-fg-muted'}`}>
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className={`text-sm font-medium ${active ? 'text-accent' : 'text-fg'}`}>{label}</div>
                      <div className="text-xs text-fg-muted mt-0.5">{desc}</div>
                      {!ready && (
                        <div className="text-[10px] text-warning mt-1">{t('settings.backupTargetComingSoon')}</div>
                      )}
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${active ? 'bg-accent border-accent' : 'border-fg-muted'}`}>
                      {active && <Check size={12} className="text-accent-fg" aria-hidden="true" />}
                    </div>
                  </button>
                );
              })}
            </SettingsCard>
          </div>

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
              <p className="text-xs text-fg-muted bg-surface-2 rounded-lg px-3 py-2 font-mono">
                {t('settings.backupScenario')}: {scenario}
              </p>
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
        title={t('settings.backupImportTitle')}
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
                className="w-full bg-surface-2 border-2 border-dashed border-line hover:border-accent rounded-2xl p-6 text-center transition-colors min-h-[44px]"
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
        title={t('settings.eudiRecoveryTitle')}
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

function GdprImportView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ success: boolean; restored: string[] } | null>(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setError('');
    setImportResult(null);
    try {
      const text = await file.text();
      const data = readGdprFile(text);
      if (!data) {
        setError(t('settings.gdprImportError'));
      } else {
        const result = importGdprExport(data);
        setImportResult({ success: result.restoredCategories.length > 0, restored: result.restoredCategories });
      }
    } catch {
      setError(t('settings.gdprImportError'));
    } finally {
      setImporting(false);
    }
    e.target.value = '';
  };

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.gdprReImport')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.gdprReImportDesc')}</p>

          {importResult ? (
            <div className={`${importResult.success ? 'bg-accent-soft border-accent/30' : 'bg-danger-soft border-danger/30'} border rounded-2xl p-4 space-y-2`}>
              <div className="flex items-center gap-2">
                {importResult.success ? <Check size={18} className="text-accent" aria-hidden="true" /> : <X size={18} className="text-danger" aria-hidden="true" />}
                <span className="text-sm font-medium">{importResult.success ? t('settings.gdprImportSuccess') : t('settings.gdprImportError')}</span>
              </div>
              {importResult.restored.length > 0 && (
                <ul className="text-xs text-fg-muted space-y-1 ps-6">
                  {importResult.restored.map(key => <li key={key}>{key}</li>)}
                </ul>
              )}
              <Button variant="secondary" block onClick={onBack} className="mt-2">
                {t('common.back')}
              </Button>
            </div>
          ) : (
            <>
              <input ref={fileInputRef} type="file" accept=".json" onChange={handleFile} className="hidden" />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="w-full bg-surface-2 border-2 border-dashed border-line hover:border-accent rounded-2xl p-6 text-center transition-colors min-h-[44px]"
              >
                {importing ? (
                  <Loader2 size={24} className="text-icon-violet mx-auto mb-2 animate-spin" aria-hidden="true" />
                ) : (
                  <FolderOpen size={24} className="text-fg-muted mx-auto mb-2" aria-hidden="true" />
                )}
                <span className="text-sm text-fg-muted">{t('settings.gdprImportSelectFile')}</span>
              </button>
            </>
          )}

          {error && <p className="text-xs text-danger text-center" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}

/**
 * Cloud-Geräteabgleich — wählbarer Sicherungs-Umfang (Aufgabe 486b). Pro Inhalts-
 * Typ zwei Schalter: „Sichern" (dieses Gerät lädt den Typ in die eigene Cloud
 * hoch) und „Laden" (dieses Gerät holt ihn von dort). Die Auswahl gilt nur für
 * DIESES Gerät und wird nicht abgeglichen. Honest-Kehrseite oben als Warn-Box.
 */
function CloudBackupScopeView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [scope, setScope] = useState<CloudBackupScope>(() => getCloudBackupScope());

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.cloudScopeTitle')}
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
