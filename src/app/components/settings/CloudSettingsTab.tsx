/**
 * CloudSettingsTab — Sub-Seite „Wolke" in den Einstellungen.
 *
 * Sammelt alle Datenspeicher-Aspekte (Aras-Linie aus 1352): „wo liegen meine
 * Daten" + Backup + Foto-Backup + Versions-Retention. Das ehemalige Backup-
 * und Datenspeicher-Submenu in Mein Konto sind hierher gewandert.
 */

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  Cloud, Camera, Smartphone, AlertTriangle, Check, History,
  HardDrive, Download, Upload, Lock, FileText, RefreshCw, ChevronRight,
  Loader2, Server, MonitorSmartphone, FolderOpen, X,
} from "lucide-react";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { getShellInfo } from "@/app/lib/native/bridge";
import {
  isPhotoBackupAvailable,
  hasMediaPermissions,
  requestMediaPermissions,
  addPermissionResultListener,
} from "@/app/lib/native/photo-backup-bridge";
import {
  isPhotoBackupEnabledPref,
  setPhotoBackupEnabled,
  markAsPrompted,
} from "@/app/lib/photo-backup-manager";
import {
  getCloudSettings, setCloudSettings, type CloudSettings, type RetentionMode,
} from "@/app/lib/cloud-api";
import {
  getBackupPreview, getBackupScenario,
  createEncryptedBackup, downloadBackup,
  readBackupFile, decryptBackup, restoreBackup,
  getChatBackupOptIn, setChatBackupOptIn,
  type BackupFileInfo,
} from "@/app/lib/backup";
import { downloadGdprExport, readGdprFile, importGdprExport } from "@/app/lib/gdpr-export";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import Toggle, { ToggleTrack } from "../Toggle";

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

type View = 'main' | 'backup-export' | 'backup-import' | 'gdpr-import';

export default function CloudSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('main');

  const subHeaderProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch };

  if (view === 'backup-export') return <BackupExportView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'backup-import') return <BackupImportView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'gdpr-import')    return <GdprImportView   onBack={() => setView('main')} t={t} {...subHeaderProps} />;

  return <CloudSettingsMain onBack={onBack} onOpenView={setView} t={t} {...subHeaderProps} />;
}

// ── Hauptseite ──────────────────────────────────────────────────────────────

function CloudSettingsMain({ onBack, onOpenView, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  onOpenView: (v: View) => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  const [enabled, setEnabled] = useState<boolean>(false);
  const [available, setAvailable] = useState<boolean>(false);
  const [permitted, setPermitted] = useState<boolean>(false);
  const [permissionDeniedSeen, setPermissionDeniedSeen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // 1243: Versions-Default-Retention.
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('all');
  const [retentionValue, setRetentionValue] = useState<string>('10');
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const [retentionSaved, setRetentionSaved] = useState(false);

  useEffect(() => {
    const id = loadIdentity();
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const s: CloudSettings = await getCloudSettings(id.aregolandId);
        if (cancelled) return;
        setRetentionMode(s.default_retention_mode);
        setRetentionValue(String(s.default_retention_value ?? (s.default_retention_mode === 'days' ? 30 : 10)));
      } catch (err) {
        if (!cancelled) setRetentionError(err instanceof Error ? err.message : 'load_failed');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSaveRetention = useCallback(async () => {
    const id = loadIdentity();
    const signingKey = await getSigningKey();
    if (!id || !signingKey) return;
    setRetentionBusy(true);
    setRetentionError(null);
    setRetentionSaved(false);
    try {
      let value: number | null = null;
      if (retentionMode !== 'all') {
        const v = Number.parseInt(retentionValue, 10);
        if (!Number.isFinite(v) || v < 1) {
          setRetentionError(t('cloud.versions.settings.invalidValue'));
          setRetentionBusy(false);
          return;
        }
        value = v;
      }
      await setCloudSettings(signingKey, id.aregolandId, retentionMode, value);
      setRetentionSaved(true);
    } catch (err) {
      setRetentionError(err instanceof Error ? err.message : 'save_failed');
    } finally {
      setRetentionBusy(false);
    }
  }, [retentionMode, retentionValue, t]);

  const refreshState = useCallback(() => {
    const id = loadIdentity();
    setIdentity(id);
    setAvailable(isPhotoBackupAvailable());
    setPermitted(hasMediaPermissions());
    if (id) setEnabled(isPhotoBackupEnabledPref(id.aregolandId));
  }, []);

  useEffect(() => {
    refreshState();
    const unlisten = addPermissionResultListener((granted) => {
      setPermitted(granted);
      if (!granted) setPermissionDeniedSeen(true);
      const id = loadIdentity();
      if (granted && id && isPhotoBackupEnabledPref(id.aregolandId)) {
        void setPhotoBackupEnabled(id, true);
      }
    });
    return unlisten;
  }, [refreshState]);

  const shell = getShellInfo();
  const isIos = shell?.platform === "ios";

  const handleToggle = useCallback(async () => {
    if (!identity) return;
    setBusy(true);
    setError(null);
    try {
      const next = !enabled;
      if (next && available && !permitted) {
        const id = identity.aregolandId;
        const { setPhotoBackupEnabledPref } = await import("@/app/lib/photo-backup-manager");
        setPhotoBackupEnabledPref(id, true);
        setEnabled(true);
        requestMediaPermissions();
        markAsPrompted(id);
        return;
      }
      const result = await setPhotoBackupEnabled(identity, next);
      if (!result.ok) {
        setError(result.error || "toggle_failed");
        setEnabled(isPhotoBackupEnabledPref(identity.aregolandId));
        return;
      }
      setEnabled(next);
      markAsPrompted(identity.aregolandId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "toggle_threw");
    } finally {
      setBusy(false);
    }
  }, [enabled, identity, available, permitted]);

  const handleGrantPermission = useCallback(() => {
    requestMediaPermissions();
  }, []);

  const toggleLabel = enabled ? t("cloud.photoBackup.toggleOn") : t("cloud.photoBackup.toggleOff");
  const canFlip = available && !!identity && !busy;

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("dashboard.cloud")}
        titleIcon={<Cloud size={20} className="text-teal-400" aria-hidden="true" />}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          {/* Datenspeicher-Anzeige (1352): wo liegt was. */}
          <StorageBreakdownSection t={t} />

          {/* Backup-Sektion (1352): Backup erstellen + importieren, DSGVO-Export/Import. */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.backup')}</h3>
            <p className="text-xs text-gray-400 px-2">{t('settings.backupDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-gray-700/50">
              <button
                onClick={() => onOpenView('backup-export')}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors min-h-[44px]"
                aria-label={t('settings.backupExport')}
              >
                <div className="flex items-center gap-3">
                  <Download size={18} className="text-blue-400" aria-hidden="true" />
                  <div className="text-left">
                    <span className="text-sm font-medium block">{t('settings.backupExport')}</span>
                    <span className="text-xs text-gray-500">{t('settings.backupExportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-gray-500" aria-hidden="true" />
              </button>

              <button
                onClick={() => onOpenView('backup-import')}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors min-h-[44px]"
                aria-label={t('settings.backupImportTitle')}
              >
                <div className="flex items-center gap-3">
                  <Upload size={18} className="text-green-400" aria-hidden="true" />
                  <div className="text-left">
                    <span className="text-sm font-medium block">{t('settings.backupImportTitle')}</span>
                    <span className="text-xs text-gray-500">{t('settings.backupImportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-gray-500" aria-hidden="true" />
              </button>
            </SettingsCard>

            {/* DSGVO-Export bleibt ein eigener kleiner Eintrag (Art. 20), kein eigenes Menü (1352). */}
            <SettingsCard padding="none" className="divide-y divide-gray-700/50">
              <button
                onClick={() => { downloadGdprExport(); }}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors min-h-[44px]"
                aria-label={t('settings.gdprExportBtn')}
              >
                <div className="flex items-center gap-3">
                  <FileText size={18} className="text-blue-400" aria-hidden="true" />
                  <div className="text-left">
                    <span className="text-sm font-medium block">{t('settings.gdprExportBtn')}</span>
                    <span className="text-xs text-gray-500">{t('settings.gdprExportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-gray-500" aria-hidden="true" />
              </button>

              <button
                onClick={() => onOpenView('gdpr-import')}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors min-h-[44px]"
                aria-label={t('settings.gdprReImport')}
              >
                <div className="flex items-center gap-3">
                  <RefreshCw size={18} className="text-purple-400" aria-hidden="true" />
                  <div className="text-left">
                    <span className="text-sm font-medium block">{t('settings.gdprReImport')}</span>
                    <span className="text-xs text-gray-500">{t('settings.gdprReImportDesc')}</span>
                  </div>
                </div>
                <ChevronRight size={18} className="text-gray-500" aria-hidden="true" />
              </button>
            </SettingsCard>
          </div>

          {/* Foto-Backup */}
          <SettingsCard padding="lg">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-teal-500/15 text-teal-300 p-2 rounded-xl shrink-0">
                <Camera size={20} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-base">{t("cloud.photoBackup.settingsHeading")}</h2>
                <p className="text-gray-400 text-sm mt-1 leading-relaxed">
                  {t("cloud.photoBackup.settingsDescription")}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t("cloud.photoBackup.toggleAria")}
              onClick={canFlip ? handleToggle : undefined}
              disabled={!canFlip}
              className={[
                "w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-all",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                canFlip
                  ? enabled
                    ? "bg-teal-500/15 border-teal-500/50 hover:bg-teal-500/20"
                    : "bg-gray-900 border-gray-700 hover:bg-gray-800"
                  : "bg-gray-900/60 border-gray-800 text-gray-500 cursor-not-allowed",
                "min-h-[44px]",
              ].join(" ")}
            >
              <span className="font-medium">{toggleLabel}</span>
              <ToggleTrack checked={enabled} tone="teal" disabled={!canFlip} />
            </button>

            {available && enabled && permitted && (
              <p className="text-xs text-teal-300/90 mt-3 flex items-start gap-1.5">
                <Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{t("cloud.photoBackup.folderHint")}</span>
              </p>
            )}

            {available && enabled && !permitted && (
              <div className="mt-3 bg-amber-500/10 border border-amber-500/40 rounded-xl p-3 text-sm">
                <p className="text-amber-200 mb-2 flex items-start gap-1.5">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t("cloud.photoBackup.permissionNeeded")}</span>
                </p>
                <button
                  type="button"
                  onClick={handleGrantPermission}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-gray-900 rounded-lg font-medium text-sm min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {t("cloud.photoBackup.permissionGrant")}
                </button>
                {permissionDeniedSeen && (
                  <p className="text-xs text-amber-200/80 mt-2">{t("cloud.photoBackup.permissionDeniedHint")}</p>
                )}
              </div>
            )}

            {error && (
              <p className="text-xs text-red-300 mt-3" role="alert">
                {error}
              </p>
            )}
          </SettingsCard>

          {!available && (
            <SettingsCard padding="lg">
              <div className="flex items-start gap-3">
                <Smartphone size={20} className="text-gray-400 mt-1 shrink-0" aria-hidden="true" />
                <div className="text-sm text-gray-300 leading-relaxed">
                  <h3 className="font-medium text-white mb-1">{t("cloud.photoBackup.unavailableTitle")}</h3>
                  <p>{t("cloud.photoBackup.unavailableBody")}</p>
                  {isIos && (
                    <p className="text-gray-400 mt-2">{t("cloud.photoBackup.iosComingSoon")}</p>
                  )}
                </div>
              </div>
            </SettingsCard>
          )}

          {/* 1243: Default-Aufbewahrung der Versionen */}
          <SettingsCard padding="lg">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-blue-500/15 text-blue-300 p-2 rounded-xl shrink-0">
                <History size={20} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-base">{t("cloud.versions.settings.heading")}</h2>
                <p className="text-gray-400 text-sm mt-1 leading-relaxed">
                  {t("cloud.versions.settings.description")}
                </p>
              </div>
            </div>
            <label className="block text-sm mb-3">
              <span className="block mb-1 text-gray-300">{t("cloud.versions.modeLabel")}</span>
              <select
                value={retentionMode}
                onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                <option value="all">{t("cloud.versions.modeAll")}</option>
                <option value="count">{t("cloud.versions.modeCount")}</option>
                <option value="days">{t("cloud.versions.modeDays")}</option>
              </select>
            </label>
            {(retentionMode === 'count' || retentionMode === 'days') && (
              <label className="block text-sm mb-3">
                <span className="block mb-1 text-gray-300">
                  {retentionMode === 'count'
                    ? t("cloud.versions.valueLabelCount")
                    : t("cloud.versions.valueLabelDays")}
                </span>
                <input
                  type="number"
                  min={1}
                  value={retentionValue}
                  onChange={(e) => setRetentionValue(e.target.value)}
                  className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                />
              </label>
            )}
            <div className="flex items-center justify-between gap-3">
              <Button onClick={() => void handleSaveRetention()} disabled={retentionBusy}>
                {t("cloud.versions.settings.save")}
              </Button>
              {retentionSaved && (
                <span className="text-xs text-teal-300 flex items-center gap-1">
                  <Check size={14} aria-hidden="true" />
                  {t("cloud.versions.settings.saved")}
                </span>
              )}
            </div>
            {retentionError && (
              <p className="text-xs text-red-300 mt-3" role="alert">{retentionError}</p>
            )}
          </SettingsCard>
        </div>
      </div>
    </div>
  );
}

// ── Datenspeicher-Anzeige (1352) ────────────────────────────────────────────
// „Wo liegen deine Daten?" — pro Speicher-Ziel eine Zeile. Heute zeigt nur
// „Dieses Gerät" echte Bytes (lokaler localStorage); andere Ziele sind als
// „Demnächst" markiert, weil die Backup-Pipeline für sie noch nicht da ist.

function estimateLocalStorageBytes(key: string): number {
  const v = localStorage.getItem(key);
  return v ? new Blob([v]).size : 0;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function StorageBreakdownSection({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  const items = useMemo(() => {
    let chats = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("aregoland_chat_") || k.startsWith("aregoland_history_") || k.startsWith("aregoland_pending_"))) {
        chats += estimateLocalStorageBytes(k);
      }
    }
    const profile = estimateLocalStorageBytes("aregoland_profile");
    const contacts = estimateLocalStorageBytes("aregoland_contacts");
    const identity = estimateLocalStorageBytes("aregoland_identity");
    return { chats, profile, contacts, total: chats + profile + contacts + identity };
  }, []);

  const targets: { key: string; label: string; icon: typeof HardDrive; tone: string; bytes: number | null }[] = [
    { key: 'thisDevice',     label: t('settings.storageTargetThisDevice'),     icon: Smartphone,       tone: 'text-teal-400',   bytes: items.total },
    { key: 'otherDevices',   label: t('settings.storageTargetOtherDevices'),   icon: MonitorSmartphone, tone: 'text-gray-400',  bytes: null },
    { key: 'ownCloud',       label: t('settings.storageTargetOwnCloud'),       icon: HardDrive,        tone: 'text-gray-400',   bytes: null },
    { key: 'externalService',label: t('settings.storageTargetExternalService'),icon: Cloud,            tone: 'text-gray-400',   bytes: null },
    { key: 'aregolandServer',label: t('settings.storageTargetAregolandServer'),icon: Server,           tone: 'text-gray-400',   bytes: null },
  ];

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.storageBreakdownTitle')}</h3>
      <p className="text-xs text-gray-400 px-2">{t('settings.storageBreakdownDesc')}</p>
      <SettingsCard padding="none" className="divide-y divide-gray-700/50">
        {targets.map(({ key, label, icon: Icon, tone, bytes }) => (
          <div key={key} className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Icon size={18} className={tone} aria-hidden="true" />
                <span className="text-sm font-medium">{label}</span>
              </div>
              <span className="text-xs font-mono text-gray-300">
                {bytes === null ? t('settings.storageTargetComingSoon') : formatBytes(bytes)}
              </span>
            </div>
            {key === 'thisDevice' && bytes !== null && (
              <div className="pl-7 space-y-1 text-xs text-gray-500">
                <div className="flex justify-between"><span>{t('settings.storageChats')}</span><span className="font-mono">{formatBytes(items.chats)}</span></div>
                <div className="flex justify-between"><span>{t('settings.storageProfile')}</span><span className="font-mono">{formatBytes(items.profile)}</span></div>
                <div className="flex justify-between"><span>{t('settings.storageContacts')}</span><span className="font-mono">{formatBytes(items.contacts)}</span></div>
              </div>
            )}
          </div>
        ))}
      </SettingsCard>
    </div>
  );
}

// ── Backup-Export-View mit Ziel-Wahl (1352) ─────────────────────────────────
// „Wo soll dein Backup hin?" — Aras-Linie aus 1352: ein Backup, viele Ziele.
// Heute funktioniert nur „Datei herunterladen" (alter Pfad), andere Ziele sind
// für die kommenden Provider-Integrationen vorgesehen und als „Demnächst"
// markiert, damit der Nutzer sieht wohin die Reise geht.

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
  const aregolandId = useMemo(() => loadIdentity()?.aregolandId ?? '', []);

  const handleCreate = async () => {
    setPasswordError('');
    if (password.length < 6) { setPasswordError(t('settings.backupPasswordTooShort')); return; }
    if (password !== passwordConfirm) { setPasswordError(t('settings.backupPasswordMismatch')); return; }
    if (!aregolandId) { setPasswordError(t('settings.backupCreateFailed')); return; }
    setCreating(true);
    try {
      const data = await createEncryptedBackup(password, includeChats, 'password');
      // Heute: nur Datei-Download. Andere Targets sind Stub bis Provider-Pipeline da.
      downloadBackup(data, aregolandId);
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
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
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
        <div className="space-y-6 max-w-lg mx-auto">
          {/* Ziel-Wahl */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.backupTargetsTitle')}</h3>
            <p className="text-xs text-gray-400 px-2">{t('settings.backupTargetsDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-gray-700/50">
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
                    className={`w-full flex items-start gap-3 p-4 text-left transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${active ? 'bg-blue-600/15' : 'hover:bg-gray-800'} ${!ready ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <div className={`p-2 rounded-lg shrink-0 ${active ? 'bg-blue-500/20 text-blue-400' : 'bg-gray-700/50 text-gray-400'}`}>
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className={`text-sm font-medium ${active ? 'text-blue-400' : 'text-white'}`}>{label}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{desc}</div>
                      {!ready && (
                        <div className="text-[10px] text-amber-400 mt-1">{t('settings.backupTargetComingSoon')}</div>
                      )}
                    </div>
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-1 ${active ? 'bg-blue-600 border-blue-600' : 'border-gray-600'}`}>
                      {active && <Check size={12} className="text-white" aria-hidden="true" />}
                    </div>
                  </button>
                );
              })}
            </SettingsCard>
          </div>

          {/* Vorschau */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.backupPreview')}</h3>
            <p className="text-xs text-gray-400 px-2">{t('settings.backupPreviewDesc')}</p>
            <SettingsCard padding="none" className="divide-y divide-gray-700/50">
              {preview.categories.filter(c => c.key !== 'chats').map(cat => (
                <div key={cat.key} className="flex items-center justify-between p-3">
                  <span className="text-sm text-gray-300">{t(`settings.backupCat_${cat.key}`)}</span>
                  <span className="text-xs text-gray-500">{cat.count} {t('settings.backupItems')}</span>
                </div>
              ))}
            </SettingsCard>
          </div>

          {/* Chat Opt-in */}
          {preview.categories.some(c => c.key === 'chats') && (
            <SettingsCard className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                    <Download size={16} aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">{t('settings.backupChatOptIn')}</p>
                    <p className="text-xs text-gray-500">{t('settings.backupChatOptInDesc')}</p>
                  </div>
                </div>
                <Toggle
                  checked={includeChats}
                  onChange={handleChatOptInToggle}
                  aria-label={t('settings.backupChatOptIn')}
                />
              </div>
              {includeChats && (
                <p className="text-xs text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {t('settings.backupChatOptInWarning')}
                </p>
              )}
            </SettingsCard>
          )}

          {/* Verschluesselung */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.backupEncryption')}</h3>
            <SettingsCard className="space-y-3">
              <p className="text-xs text-gray-400">{t('settings.backupEncryptionDesc')}</p>
              <p className="text-xs text-gray-500 bg-gray-700/30 rounded-lg px-3 py-2 font-mono">
                {t('settings.backupScenario')}: {scenario}
              </p>
              <div className="space-y-2">
                <input
                  type="password"
                  value={password}
                  onChange={e => { setPassword(e.target.value); setPasswordError(''); }}
                  placeholder={t('settings.backupPasswordPlaceholder')}
                  className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <input
                  type="password"
                  value={passwordConfirm}
                  onChange={e => { setPasswordConfirm(e.target.value); setPasswordError(''); }}
                  placeholder={t('settings.backupPasswordConfirm')}
                  className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              {passwordError && <p className="text-xs text-red-400" role="alert">{passwordError}</p>}
            </SettingsCard>
          </div>

          {/* Erstellen */}
          {created ? (
            <div className="bg-green-500/10 border border-green-500/30 rounded-2xl p-4 text-center space-y-2">
              <Check size={24} className="text-green-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-green-300">{t('settings.backupCreated')}</p>
            </div>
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

// ── Backup-Import-View ──────────────────────────────────────────────────────

function BackupImportView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [importFile, setImportFile] = useState<BackupFileInfo | null>(null);
  const [importKey, setImportKey] = useState('');
  const [importAregolandId, setImportAregolandId] = useState('');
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
    if (!importFile || !importKey.trim() || !importAregolandId.trim()) return;
    setDecrypting(true);
    setImportError('');
    try {
      const data = await decryptBackup(importFile, importKey.trim(), importAregolandId.trim());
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
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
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
        <div className="space-y-6 max-w-lg mx-auto">
          <p className="text-sm text-gray-400">{t('settings.backupImportDesc')}</p>

          {importSuccess ? (
            <div className="bg-green-500/10 border border-green-500/30 rounded-2xl p-4 text-center space-y-2">
              <Check size={24} className="text-green-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-green-300">{t('settings.backupImportSuccess')}</p>
              <p className="text-xs text-green-400/70">{t('settings.backupImportReloadNeeded')}</p>
            </div>
          ) : (
            <>
              <input ref={fileInputRef} type="file" accept=".aregoland" onChange={handleFileSelect} className="hidden" />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full bg-gray-800/50 border-2 border-dashed border-gray-600 hover:border-blue-500 rounded-2xl p-6 text-center transition-colors min-h-[44px]"
              >
                <Download size={24} className="text-gray-400 mx-auto mb-2 rotate-180" aria-hidden="true" />
                <span className="text-sm text-gray-400">{t('settings.backupImportSelectFile')}</span>
              </button>

              {importFile && (
                <div className="space-y-3">
                  <SettingsCard className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Lock size={16} className="text-gray-400" aria-hidden="true" />
                      <span className="text-sm font-medium">
                        {importFile.encryptionMethod === 'eudi' ? t('settings.backupEncryptionEudi') : t('settings.backupEncryptionPassword')}
                      </span>
                    </div>
                  </SettingsCard>

                  <div className="space-y-1">
                    <label className="text-xs text-gray-400">{t('settings.backupImportEnterAregolandId')}</label>
                    <input
                      type="text"
                      value={importAregolandId}
                      onChange={e => setImportAregolandId(e.target.value)}
                      placeholder="AC-XXXX-XXXXXXXX"
                      className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm font-mono placeholder-gray-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-gray-400">
                      {importFile.encryptionMethod === 'eudi' ? t('settings.backupImportEnterEudi') : t('settings.backupImportEnterPassword')}
                    </label>
                    <input
                      type={importFile.encryptionMethod === 'eudi' ? 'text' : 'password'}
                      value={importKey}
                      onChange={e => { setImportKey(e.target.value); setImportError(''); }}
                      className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3">
                    <p className="text-xs text-amber-400">{t('settings.backupImportRestoreWarning')}</p>
                  </div>

                  {importError && <p className="text-xs text-red-400 text-center" role="alert">{importError}</p>}

                  <Button
                    onClick={handleDecrypt}
                    disabled={decrypting || !importKey.trim() || !importAregolandId.trim()}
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

// ── GDPR-Re-Import-View (ARE-308) ───────────────────────────────────────────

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
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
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
        <div className="space-y-6 max-w-lg mx-auto">
          <p className="text-sm text-gray-400">{t('settings.gdprReImportDesc')}</p>

          {importResult ? (
            <div className={`${importResult.success ? 'bg-green-500/10 border-green-500/30' : 'bg-red-500/10 border-red-500/30'} border rounded-2xl p-4 space-y-2`}>
              <div className="flex items-center gap-2">
                {importResult.success ? <Check size={18} className="text-green-400" aria-hidden="true" /> : <X size={18} className="text-red-400" aria-hidden="true" />}
                <span className="text-sm font-medium">{importResult.success ? t('settings.gdprImportSuccess') : t('settings.gdprImportError')}</span>
              </div>
              {importResult.restored.length > 0 && (
                <ul className="text-xs text-gray-400 space-y-1 pl-6">
                  {importResult.restored.map(key => <li key={key}>{key}</li>)}
                </ul>
              )}
              <button onClick={onBack} className="w-full mt-2 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 px-4 rounded-xl transition-colors text-sm">
                {t('common.back')}
              </button>
            </div>
          ) : (
            <>
              <input ref={fileInputRef} type="file" accept=".json" onChange={handleFile} className="hidden" />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="w-full bg-gray-800/50 border-2 border-dashed border-gray-600 hover:border-purple-500 rounded-2xl p-6 text-center transition-colors min-h-[44px]"
              >
                {importing ? (
                  <Loader2 size={24} className="text-purple-400 mx-auto mb-2 animate-spin" aria-hidden="true" />
                ) : (
                  <FolderOpen size={24} className="text-gray-400 mx-auto mb-2" aria-hidden="true" />
                )}
                <span className="text-sm text-gray-400">{t('settings.gdprImportSelectFile')}</span>
              </button>
            </>
          )}

          {error && <p className="text-xs text-red-400 text-center" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}
