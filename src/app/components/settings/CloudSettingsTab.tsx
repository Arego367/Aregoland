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
  HardDrive, Loader2, MonitorSmartphone, BarChart3, Image as ImageIcon,
  Film, FileText, ChevronRight,
} from "lucide-react";
import CloudDeviceBackupTab from "./CloudDeviceBackupTab";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import {
  isPhotoBackupAvailable,
  hasMediaPermissions,
  requestMediaPermissions,
  addPermissionResultListener,
} from "@/app/lib/native/photo-backup-bridge";
import {
  isPhotoBackupEnabledPref,
  setPhotoBackupEnabled,
  setPhotoBackupEnabledPref,
} from "@/app/lib/photo-backup-manager";
import {
  getCloudSettings, setCloudSettings, getCloudStats, listFolders,
  type CloudSettings, type RetentionMode, type CloudStats,
  type CloudStatsCategory, type CloudStatsBucket,
} from "@/app/lib/cloud-api";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import StatusCard from "../StatusCard";
import CollapsibleSection from "../CollapsibleSection";
import { ToggleTrack } from "../Toggle";

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  /** Tief-Einstieg: direkt „Geräte & Sicherung" öffnen (Verweis aus Mein Konto → Geräte). */
  initialView?: 'main' | 'devices-backup';
}

export default function CloudSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch, initialView }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<'main' | 'devices-backup'>(initialView ?? 'main');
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
        const s: CloudSettings = await getCloudSettings(id.deviceId);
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
      await setCloudSettings(signingKey, id.deviceId, retentionMode, value);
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
    // hasMediaPermissions ist auf Tauri-Android async (497ap) — Ergebnis nachreichen.
    void hasMediaPermissions().then(setPermitted);
    if (id) setEnabled(isPhotoBackupEnabledPref(id.deviceId));
  }, []);

  useEffect(() => {
    refreshState();
    const unlisten = addPermissionResultListener((granted) => {
      setPermitted(granted);
      if (!granted) setPermissionDeniedSeen(true);
      const id = loadIdentity();
      if (granted && id && isPhotoBackupEnabledPref(id.deviceId)) {
        void setPhotoBackupEnabled(id, true);
      }
    });
    return unlisten;
  }, [refreshState]);

  const handleToggle = useCallback(async () => {
    if (!identity) return;
    setBusy(true);
    setError(null);
    try {
      const next = !enabled;
      if (next && available && !permitted) {
        const id = identity.deviceId;
        setPhotoBackupEnabledPref(id, true);
        setEnabled(true);
        requestMediaPermissions();
        return;
      }
      const result = await setPhotoBackupEnabled(identity, next);
      if (!result.ok) {
        setError(result.error || "toggle_failed");
        setEnabled(isPhotoBackupEnabledPref(identity.deviceId));
        return;
      }
      setEnabled(next);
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

  const subHeaderProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch };
  if (view === 'devices-backup') return <CloudDeviceBackupTab onBack={() => setView('main')} {...subHeaderProps} />;

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("dashboard.cloud")}
        titleIcon={<Cloud size={20} className="text-icon-teal" aria-hidden="true" />}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">

          {/* Geräte & Sicherung (494e) — Geräte-Liste, automatischer Abgleich
              und das optionale Sicherungs-Ziel; eigener Bereich in der Wolke. */}
          <SettingsCard padding="none">
            <button
              onClick={() => setView('devices-backup')}
              className="w-full flex items-center justify-between p-4 hover:bg-surface-2 transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t('settings.cloudDevicesTitle')}
            >
              <div className="flex items-center gap-3">
                <div className="bg-icon-teal-soft p-2 rounded-lg text-icon-teal">
                  <Smartphone size={20} aria-hidden="true" />
                </div>
                <div className="text-start">
                  <span className="text-sm font-medium block">{t('settings.cloudDevicesTitle')}</span>
                  <span className="text-xs text-fg-muted">{t('settings.cloudDevicesEntryDesc')}</span>
                </div>
              </div>
              <ChevronRight size={18} className="text-fg-muted rtl-mirror" aria-hidden="true" />
            </button>
          </SettingsCard>

          <CloudStatsSection t={t} deviceId={identity?.deviceId ?? null} />

          <StorageBreakdownSection t={t} />

          <SettingsCard padding="lg">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-icon-teal-soft text-icon-teal p-2 rounded-xl shrink-0">
                <Camera size={20} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-base">{t("cloud.photoBackup.settingsHeading")}</h2>
                <p className="text-fg-muted text-sm mt-1 leading-relaxed">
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
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                canFlip
                  ? enabled
                    ? "bg-accent-soft border-accent/50 hover:brightness-110"
                    : "bg-surface-2 border-line hover:brightness-110"
                  : "bg-surface-2/60 border-line text-fg-muted cursor-not-allowed",
                "min-h-[44px]",
              ].join(" ")}
            >
              <span className="font-medium">{toggleLabel}</span>
              <ToggleTrack checked={enabled} disabled={!canFlip} />
            </button>

            {available && enabled && permitted && (
              <p className="text-xs text-accent mt-3 flex items-start gap-1.5">
                <Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{t("cloud.photoBackup.folderHint")}</span>
              </p>
            )}

            {available && enabled && !permitted && (
              <div className="mt-3 bg-warning-soft border border-warning/40 rounded-xl p-3 text-sm">
                <p className="text-warning mb-2 flex items-start gap-1.5">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t("cloud.photoBackup.permissionNeeded")}</span>
                </p>
                <Button
                  variant="warn"
                  onClick={handleGrantPermission}
                  className="bg-warning hover:brightness-110 active:brightness-95 text-warning-fg"
                >
                  {t("cloud.photoBackup.permissionGrant")}
                </Button>
                {permissionDeniedSeen && (
                  <p className="text-xs text-warning/80 mt-2">{t("cloud.photoBackup.permissionDeniedHint")}</p>
                )}
              </div>
            )}

            {error && (
              <p className="text-xs text-danger mt-3" role="alert">
                {error}
              </p>
            )}
          </SettingsCard>

          {!available && (
            <StatusCard
              tone="neutral"
              icon={<Smartphone size={20} aria-hidden="true" />}
              title={t("cloud.photoBackup.unavailableTitle")}
              description={t("cloud.photoBackup.unavailableBody")}
            />
          )}

          <SettingsCard padding="lg">
            <div className="flex items-start gap-3 mb-3">
              <div className="bg-icon-blue-soft text-icon-blue p-2 rounded-xl shrink-0">
                <History size={20} aria-hidden="true" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-base">{t("cloud.versions.settings.heading")}</h2>
                <p className="text-fg-muted text-sm mt-1 leading-relaxed">
                  {t("cloud.versions.settings.description")}
                </p>
              </div>
            </div>
            <label className="block text-sm mb-3">
              <span className="block mb-1 text-fg-muted">{t("cloud.versions.modeLabel")}</span>
              <select
                value={retentionMode}
                onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
                className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-fg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
              >
                <option value="all">{t("cloud.versions.modeAll")}</option>
                <option value="count">{t("cloud.versions.modeCount")}</option>
                <option value="days">{t("cloud.versions.modeDays")}</option>
              </select>
            </label>
            {(retentionMode === 'count' || retentionMode === 'days') && (
              <label className="block text-sm mb-3">
                <span className="block mb-1 text-fg-muted">
                  {retentionMode === 'count'
                    ? t("cloud.versions.valueLabelCount")
                    : t("cloud.versions.valueLabelDays")}
                </span>
                <input
                  type="number"
                  min={1}
                  value={retentionValue}
                  onChange={(e) => setRetentionValue(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-fg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
                />
              </label>
            )}
            <div className="flex items-center justify-between gap-3">
              <Button onClick={() => void handleSaveRetention()} disabled={retentionBusy}>
                {retentionBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                {t("cloud.versions.settings.save")}
              </Button>
              {retentionSaved && (
                <span className="text-xs text-accent flex items-center gap-1">
                  <Check size={14} aria-hidden="true" />
                  {t("cloud.versions.settings.saved")}
                </span>
              )}
            </div>
            {retentionError && (
              <p className="text-xs text-danger mt-3" role="alert">{retentionError}</p>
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

// 489a: Größen-Formatierung bis TB für die Wolke-Statistik (Wolke-Daten gehen
// schnell über MB hinaus). 1024er-Basis, konsistent zu `formatBytes`.
function formatSize(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const decimals = i === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[i]}`;
}

// 489a: Wolke-Statistik (Card 10.19). Gesamt-Größe + Datei-Anzahl, nach Typ
// aufgeschlüsselt (Bilder/Videos/Rest), plus pro Top-Ordner dieselbe Aufteilung.
const STATS_CATEGORIES: {
  key: CloudStatsCategory;
  labelKey: string;
  icon: typeof ImageIcon;
  iconClass: string;
  barClass: string;
}[] = [
  { key: "image", labelKey: "cloud.stats.images", icon: ImageIcon, iconClass: "text-icon-teal",   barClass: "bg-icon-teal-solid" },
  { key: "video", labelKey: "cloud.stats.videos", icon: Film,      iconClass: "text-icon-violet", barClass: "bg-icon-violet-solid" },
  { key: "other", labelKey: "cloud.stats.other",  icon: FileText,  iconClass: "text-icon-amber",  barClass: "bg-icon-amber-solid" },
];

function CategoryBar({ bucket }: { bucket: CloudStatsBucket }) {
  const total = bucket.bytes;
  if (total <= 0) return null;
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
      {STATS_CATEGORIES.map(({ key, barClass }) => {
        const pct = (bucket.categories[key].bytes / total) * 100;
        if (pct <= 0) return null;
        return <div key={key} className={barClass} style={{ width: `${pct}%` }} />;
      })}
    </div>
  );
}

function CategoryRows({
  bucket,
  t,
}: {
  bucket: CloudStatsBucket;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  return (
    <div className="space-y-1.5">
      {STATS_CATEGORIES.map(({ key, labelKey, icon: Icon, iconClass }) => {
        const c = bucket.categories[key];
        return (
          <div key={key} className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <Icon size={16} className={iconClass} aria-hidden="true" />
              <span>{t(labelKey)}</span>
            </span>
            <span className="text-fg-muted">
              <span>{t("cloud.stats.filesCount", { count: c.files })}</span>
              <span className="font-mono ms-2">{formatSize(c.bytes)}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function CloudStatsSection({
  t,
  deviceId,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string;
  deviceId: string | null;
}) {
  const [stats, setStats] = useState<CloudStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showFolders, setShowFolders] = useState(false);

  useEffect(() => {
    if (!deviceId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        // Statistik (Server) + Ordner-Liste (für die entschlüsselten Namen)
        // parallel — der Server kennt nur die Ordner-IDs (Namen sind verschlüsselt).
        const [s, folders] = await Promise.all([
          getCloudStats(deviceId),
          listFolders(deviceId, null),
        ]);
        if (cancelled) return;
        const nameById = new Map(folders.map((f) => [f.id, f.name]));
        const named = s.folders.map((fs) => ({ ...fs, name: nameById.get(fs.folder_id) }));
        setStats({ ...s, folders: named });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "load_failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deviceId]);

  return (
    <SettingsCard padding="lg">
      <div className="flex items-start gap-3 mb-3">
        <div className="bg-icon-teal-soft text-icon-teal p-2 rounded-xl shrink-0">
          <BarChart3 size={20} aria-hidden="true" />
        </div>
        <div className="flex-1">
          <h2 className="font-semibold text-base">{t("cloud.stats.title")}</h2>
          <p className="text-fg-muted text-sm mt-1 leading-relaxed">{t("cloud.stats.desc")}</p>
        </div>
      </div>

      {loading && (
        <p className="text-sm text-fg-muted flex items-center gap-2">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {t("cloud.stats.loading")}
        </p>
      )}

      {!loading && error && (
        <p className="text-sm text-danger" role="alert">{t("cloud.stats.loadError")}</p>
      )}

      {!loading && !error && stats && stats.total.files === 0 && (
        <p className="text-sm text-fg-muted">{t("cloud.stats.empty")}</p>
      )}

      {!loading && !error && stats && stats.total.files > 0 && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-end justify-between">
              <span className="text-sm font-medium">{t("cloud.stats.totalLabel")}</span>
              <span className="text-right">
                <span className="text-lg font-semibold font-mono">{formatSize(stats.total.bytes)}</span>
                <span className="block text-xs text-fg-muted">
                  {t("cloud.stats.filesCount", { count: stats.total.files })}
                </span>
              </span>
            </div>
            <CategoryBar bucket={stats.total} />
          </div>

          <CategoryRows bucket={stats.total} t={t} />

          {stats.folders.length > 0 && (
            <CollapsibleSection
              variant="slim"
              title={t("cloud.stats.perFolderTitle")}
              isOpen={showFolders}
              onToggle={() => setShowFolders((v) => !v)}
            >
              <div className="space-y-3 pt-1">
                {stats.folders.map((f) => (
                  <div key={f.folder_id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium truncate me-2">
                        {f.name === "🔒"
                          ? t("cloud.stats.lockedFolder")
                          : f.name || t("cloud.stats.unnamedFolder")}
                      </span>
                      <span className="text-fg-muted shrink-0">
                        <span>{t("cloud.stats.filesCount", { count: f.files })}</span>
                        <span className="font-mono ms-2">{formatSize(f.bytes)}</span>
                      </span>
                    </div>
                    <CategoryBar bucket={f} />
                  </div>
                ))}
              </div>
            </CollapsibleSection>
          )}
        </div>
      )}
    </SettingsCard>
  );
}

function StorageBreakdownSection({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  const items = useMemo(() => {
    let chats = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === "aregoland_chats" || k.startsWith("aregoland_msg_"))) {
        chats += estimateLocalStorageBytes(k);
      }
    }
    const profile = estimateLocalStorageBytes("aregoland_profile");
    const contacts = estimateLocalStorageBytes("aregoland_contacts");
    const identity = estimateLocalStorageBytes("aregoland_identity");
    return { chats, profile, contacts, total: chats + profile + contacts + identity };
  }, []);

  const targets: { key: string; label: string; icon: typeof HardDrive; tone: string; bytes: number | null }[] = [
    { key: 'thisDevice',     label: t('settings.storageTargetThisDevice'),     icon: Smartphone,       tone: 'text-icon-teal',  bytes: items.total },
    { key: 'otherDevices',   label: t('settings.storageTargetOtherDevices'),   icon: MonitorSmartphone, tone: 'text-fg-muted', bytes: null },
    { key: 'ownCloud',       label: t('settings.storageTargetOwnCloud'),       icon: HardDrive,        tone: 'text-fg-muted',   bytes: null },
    { key: 'externalService',label: t('settings.storageTargetExternalService'),icon: Cloud,            tone: 'text-fg-muted',   bytes: null },
  ];

  return (
    <div className="space-y-2">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.storageBreakdownTitle')}</h3>
      <p className="text-xs text-fg-muted px-2">{t('settings.storageBreakdownDesc')}</p>
      <SettingsCard padding="none" className="divide-y divide-line">
        {targets.map(({ key, label, icon: Icon, tone, bytes }) => (
          <div key={key} className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Icon size={18} className={tone} aria-hidden="true" />
                <span className="text-sm font-medium">{label}</span>
              </div>
              <span className="text-xs font-mono text-fg-muted">
                {bytes === null ? t('settings.storageTargetComingSoon') : formatBytes(bytes)}
              </span>
            </div>
            {key === 'thisDevice' && bytes !== null && (
              <div className="ps-7 space-y-1 text-xs text-fg-muted">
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
