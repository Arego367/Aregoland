/**
 * CloudSettingsTab — Sub-Seite „Wolke" in den Einstellungen.
 *
 * Sammelt die Wolke-spezifischen Aspekte: Datenspeicher-Anzeige („wo liegen
 * meine Daten"), Foto-Backup und Versions-Retention. Backup &
 * Wiederherstellung (Backup erstellen, Backup importieren, DSGVO-Export,
 * DSGVO-Re-Import) lebt seit Aufgabe 17 in `BackupTab.tsx` unter
 * Mein Konto → Privatsphäre & Sicherheit.
 */

import { useState, useEffect, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  Cloud, Camera, Smartphone, AlertTriangle, Check, History,
  HardDrive, Loader2, MonitorSmartphone,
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
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import { ToggleTrack } from "../Toggle";

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function CloudSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: Props) {
  const { t } = useTranslation();
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  const [enabled, setEnabled] = useState<boolean>(false);
  const [available, setAvailable] = useState<boolean>(false);
  const [permitted, setPermitted] = useState<boolean>(false);
  const [permissionDeniedSeen, setPermissionDeniedSeen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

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
    if (!id) return;
    const signingKey = getSigningKey(id);
    if (!signingKey) return;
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

          <StorageBreakdownSection t={t} />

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
                <Button
                  variant="warn"
                  onClick={handleGrantPermission}
                  className="bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-gray-900"
                >
                  {t("cloud.photoBackup.permissionGrant")}
                </Button>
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
                {retentionBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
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
