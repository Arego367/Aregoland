import { useState, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Cloud, AlertTriangle, Check, Download, Lock, FileText,
  RefreshCw, ChevronRight, Loader2, FolderOpen,
  ShieldCheck, Fingerprint, Smartphone, Users,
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
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import Toggle from "../Toggle";
import NoticeBox from "../NoticeBox";
import StatusCard from "../StatusCard";

type View = 'main' | 'backup-export' | 'restore' | 'backup-import' | 'eudi-recovery';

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

  if (view === 'backup-export')  return <BackupExportView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'restore')        return <RestoreHubView onBack={() => setView('main')} onOpen={setView} t={t} {...subHeaderProps} />;
  if (view === 'eudi-recovery')  return <EudiRecoveryView onBack={() => setView('restore')} t={t} {...subHeaderProps} />;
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
          {/* Sichern — verschlüsselte Sicherungs-Datei der Konto-Daten. Der
              laufende Geräte-Abgleich und das Cloud-Sicherungs-Ziel leben in der
              Wolke → „Geräte & Sicherung" (Aufgabe 494e). */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.backupSaveSectionTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.backupSaveSectionDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-line">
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

          {/* Konto-Rettung: Ausweis-/EUDI-Wiederherstellung. Das Zurückholen
              der Wolke-Daten aus der eigenen Cloud liegt in der Wolke →
              „Geräte & Sicherung" (Aufgabe 494e). */}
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
            </SettingsCard>
            <NoticeBox tone="info" icon={<Cloud size={14} aria-hidden="true" />}>
              {t('settings.restoreHubCloudMovedHint')}
            </NoticeBox>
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
