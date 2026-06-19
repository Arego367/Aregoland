/**
 * CloudDeviceBackupTab — „Geräte & Sicherung" in der Wolke (Aufgabe 494e).
 *
 * EIN Ort für alles rund um Geräte-Abgleich und Sicherung — führt die früher
 * drei verstreuten Stellen zusammen (Mein Konto → Geräte, Mein Konto → Backup
 * „Cloud-Abgleich", Wolke-Schalter). Drei klare Ebenen, eine Sprache:
 *
 *  - EBENE 0: automatischer P2P-Geräte-Abgleich (immer an, kein Schalter).
 *    Statuszeile „solange ein Gerät da ist, ist alles sicher".
 *  - GERÄTE-LISTE: pro Gerät die Rolle (Hauptgerät / Dauer-Sicherung / Abbild),
 *    Umbenennen, Hauptgerät wählen, „Dauer-Sicherung auf diesem Gerät" (= der
 *    frühere storage-Modus), Entfernen.
 *  - EBENE 1: optionales Sicherungs-Ziel als EINE Auswahl — (a) ein eigenes
 *    Gerät, (b) eine Cloud, (c) nichts. (a) und (b) waren früher zwei getrennte
 *    Mechaniken (storage-Modus vs. Cloud-Backup) — hier eine Frage.
 *
 * Cloud-Zugang, Sicherungs-Umfang und das Zurückholen aus der eigenen Cloud
 * leben als Unter-Seiten hier (früher in BackupTab). Die reine Ausweis-/Konto-
 * Rettung bleibt unter „Backup & Wiederherstellung".
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Smartphone, Trash2, Crown, Edit2, Check, X, Loader2, RefreshCw, Circle,
  Info, Star, HardDrive, Cloud, CloudOff, ShieldCheck, AlertTriangle, Upload,
  Download, RefreshCcw, ChevronRight, QrCode, Camera,
} from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import { useTranslation } from "react-i18next";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/app/components/ui/AppDialog";
import {
  listLinkedDevices,
  setPrimaryDevice,
  unlinkDevice,
  setLinkedDeviceName,
  setMainDevice,
  setCloudDeviceMode,
  resolveCloudDeviceMode,
  loadIdentity,
  getEudiHash,
  type LinkedDevice,
  type CloudDeviceMode,
} from "@/app/auth/identity";
import { parseDeviceAddQrPayload, sendAccountAnchorToNewDevice } from "@/app/lib/device-pairing";
import { clearOwnCache } from "@/app/lib/cloud-file-cache";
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
import NoticeBox from "../NoticeBox";
import Toggle from "../Toggle";
import StatusCard from "../StatusCard";
import RadioCardGroup from "../RadioCardGroup";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type View = 'main' | 'cloud-scope' | 'cloud-restore';

/** Sicherungs-Ziel (Ebene 1) — gemerkte UI-Wahl pro Gerät. */
type BackupTarget = 'device' | 'cloud' | 'none';
const TARGET_KEY = (deviceId: string) => `aregoland.cloud.backupTarget.v1.${deviceId}`;

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function CloudDeviceBackupTab(props: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('main');

  const subHeaderProps = {
    onOpenProfile: props.onOpenProfile,
    onOpenQRCode: props.onOpenQRCode,
    onOpenSettings: props.onOpenSettings,
    onOpenHelp: props.onOpenHelp,
    onOpenSearch: props.onOpenSearch,
  };

  if (view === 'cloud-scope') return <CloudBackupScopeView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'cloud-restore') return <CloudRestoreView onBack={() => setView('main')} t={t} {...subHeaderProps} />;

  return <MainView onBack={props.onBack} onOpenView={setView} t={t} {...subHeaderProps} />;
}

function MainView({ onBack, onOpenView, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  onOpenView: (v: View) => void;
  t: TFn;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const ownIdentity = useMemo(() => loadIdentity(), []);
  const ownDeviceId = ownIdentity?.deviceId ?? null;
  const eudi = getEudiHash();

  const [devices, setDevices] = useState<LinkedDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mainDeviceTarget, setMainDeviceTarget] = useState<string | null>(null);
  const [cloudModeTarget, setCloudModeTarget] = useState<{ id: string; nextMode: CloudDeviceMode } | null>(null);

  // Ebene 1: Sicherungs-Ziel. Default: ein eigenes Gerät hält ohnehin alles
  // (Hauptgerät = Dauer-Sicherung), Cloud nur wenn aktiv eingerichtet.
  const [target, setTarget] = useState<BackupTarget>(() => {
    if (!ownDeviceId) return 'none';
    const stored = localStorage.getItem(TARGET_KEY(ownDeviceId)) as BackupTarget | null;
    if (stored === 'device' || stored === 'cloud' || stored === 'none') return stored;
    return isCloudBackupEnabled() ? 'cloud' : 'device';
  });
  const changeTarget = (next: BackupTarget) => {
    setTarget(next);
    if (ownDeviceId) localStorage.setItem(TARGET_KEY(ownDeviceId), next);
  };

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const list = await listLinkedDevices();
      setDevices(list.filter(d => !d.isSeparated));
    } catch {
      setError(t('settings.devicesLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    refresh();
    const iv = setInterval(refresh, 30_000);
    return () => clearInterval(iv);
  }, [refresh]);

  useEffect(() => {
    const handler = () => { refresh(); };
    window.addEventListener('aregoland-main-device-changed', handler);
    window.addEventListener('aregoland-cloud-device-mode-changed', handler);
    return () => {
      window.removeEventListener('aregoland-main-device-changed', handler);
      window.removeEventListener('aregoland-cloud-device-mode-changed', handler);
    };
  }, [refresh]);

  const startRename = (device: LinkedDevice) => {
    setRenamingId(device.deviceId);
    setRenameValue(device.deviceName ?? "");
  };
  const commitRename = async (device: LinkedDevice) => {
    const name = renameValue.trim().slice(0, 80);
    setBusyId(device.deviceId);
    try {
      await setLinkedDeviceName(device.deviceId, name);
      setRenamingId(null);
      await refresh();
    } catch {
      setError(t('settings.deviceRenameFailed'));
    } finally {
      setBusyId(null);
    }
  };
  const promoteToPrimary = async (device: LinkedDevice) => {
    setBusyId(device.deviceId);
    try {
      await setPrimaryDevice(device.deviceId);
      await refresh();
    } catch {
      setError(t('settings.devicePrimaryFailed'));
    } finally {
      setBusyId(null);
    }
  };
  const removeDevice = async (device: LinkedDevice) => {
    setBusyId(device.deviceId);
    try {
      await unlinkDevice(device.deviceId);
      await refresh();
    } catch {
      setError(t('settings.deviceRemoveFailed'));
    } finally {
      setBusyId(null);
    }
  };
  const requestMainDeviceChange = (device: LinkedDevice) => {
    if (device.isMainDevice) return;
    setMainDeviceTarget(device.deviceId);
  };
  const confirmMainDeviceChange = async () => {
    if (!mainDeviceTarget) return;
    setBusyId(mainDeviceTarget);
    try {
      await setMainDevice(mainDeviceTarget);
      setMainDeviceTarget(null);
      await refresh();
    } catch {
      setError(t('settings.deviceMainFailed'));
    } finally {
      setBusyId(null);
    }
  };
  const requestCloudModeChange = (device: LinkedDevice, nextMode: CloudDeviceMode) => {
    const current = resolveCloudDeviceMode(device);
    if (current === nextMode) return;
    setCloudModeTarget({ id: device.deviceId, nextMode });
  };
  const confirmCloudModeChange = async () => {
    if (!cloudModeTarget) return;
    setBusyId(cloudModeTarget.id);
    try {
      await setCloudDeviceMode(cloudModeTarget.id, cloudModeTarget.nextMode);
      if (cloudModeTarget.id === ownDeviceId && cloudModeTarget.nextMode === 'mirror') {
        try { await clearOwnCache(); } catch {}
      }
      setCloudModeTarget(null);
      await refresh();
    } catch {
      setError(t('settings.deviceModeFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const formatLastSeen = (iso: string): string => {
    try {
      const d = new Date(iso);
      const diff = Date.now() - d.getTime();
      if (diff < 60_000) return t('settings.deviceSeenJustNow');
      if (diff < 3_600_000) return t('settings.deviceSeenMinutes', { count: Math.round(diff / 60_000) });
      if (diff < 86_400_000) return t('settings.deviceSeenHours', { count: Math.round(diff / 3_600_000) });
      return d.toLocaleDateString("de-DE");
    } catch { return iso; }
  };
  const idSuffix = (id: string): string => (id.length <= 8 ? id : id.slice(-8));
  const deviceLabel = (id: string, name?: string | null) => name?.trim() || t('settings.deviceFallbackName', { suffix: idSuffix(id) });
  const deviceRole = (device: LinkedDevice): string => {
    if (device.isMainDevice) return t('settings.deviceRoleMain');
    return resolveCloudDeviceMode(device) === 'storage'
      ? t('settings.deviceRoleStorage')
      : t('settings.deviceRoleMirror');
  };

  const header = (
    <AppHeader
      title={t('settings.cloudDevicesTitle')}
      titleIcon={<Cloud size={20} className="text-icon-teal" aria-hidden="true" />}
      onBack={onBack}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
      rightExtra={
        <button
          onClick={refresh}
          className="w-11 h-11 rounded-full flex items-center justify-center text-fg-muted hover:text-fg hover:bg-fg/10 transition-all focus-visible:ring-2 focus-visible:ring-accent"
          aria-label={t('common.refresh')}
          title={t('common.refresh')}
        >
          <RefreshCw size={20} aria-hidden="true" />
        </button>
      }
      search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
    />
  );

  if (!eudi) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {header}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto">
            <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />} className="p-5">
              {t('settings.devicesNoEudi')}
            </NoticeBox>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      {header}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-6">

          {/* EBENE 0 — automatischer P2P-Abgleich, immer an, kein Schalter. */}
          <StatusCard
            tone="accent"
            icon={<RefreshCcw size={20} aria-hidden="true" />}
            title={t('settings.deviceBackupAutoSyncTitle')}
            description={t('settings.deviceBackupAutoSyncDesc')}
          />

          {error && <NoticeBox tone="danger" className="text-sm">{error}</NoticeBox>}

          {/* GERÄTE-LISTE */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.devicesListTitle')}</h3>
            {loading ? (
              <div className="flex items-center justify-center py-8 text-fg-muted">
                <Loader2 size={20} className="animate-spin me-2" aria-hidden="true" />
                <span className="text-sm">{t('settings.devicesLoading')}</span>
              </div>
            ) : devices.length === 0 ? (
              <p className="text-sm text-fg-muted text-center py-6">{t('settings.devicesEmpty')}</p>
            ) : (
              <div className="space-y-2">
                {devices.map(device => {
                  const isOwn = device.deviceId === ownDeviceId;
                  const isRenaming = renamingId === device.deviceId;
                  const busy = busyId === device.deviceId;
                  const mode = resolveCloudDeviceMode(device);
                  const isStorage = mode === 'storage';
                  const nextMode: CloudDeviceMode = isStorage ? 'mirror' : 'storage';
                  return (
                    <SettingsCard key={device.deviceId} highlighted={isOwn}>
                      <div className="flex items-start gap-3">
                        <div className={`p-2 rounded-lg shrink-0 ${device.online ? "bg-accent-soft text-accent" : "bg-surface-2 text-fg-muted"}`}>
                          <Smartphone size={20} aria-hidden="true" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {isRenaming ? (
                              <div className="flex items-center gap-2 flex-1">
                                <input
                                  type="text"
                                  value={renameValue}
                                  onChange={(e) => setRenameValue(e.target.value)}
                                  maxLength={80}
                                  autoFocus
                                  aria-label={t('settings.deviceRenameLabel')}
                                  className="flex-1 px-2 py-1 bg-background border border-line rounded-lg text-sm text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                                />
                                <button
                                  onClick={() => commitRename(device)}
                                  disabled={busy}
                                  aria-label={t('common.save')}
                                  className="p-1.5 bg-accent hover:brightness-110 rounded-lg text-accent-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <Check size={14} aria-hidden="true" />
                                </button>
                                <button
                                  onClick={() => setRenamingId(null)}
                                  aria-label={t('common.cancel')}
                                  className="p-1.5 bg-surface-2 hover:brightness-110 rounded-lg text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <X size={14} aria-hidden="true" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="font-medium text-fg">{deviceLabel(device.deviceId, device.deviceName)}</span>
                                {device.isPrimary && (
                                  <span className="inline-flex items-center gap-1 text-xs bg-warning-soft text-warning px-2 py-0.5 rounded-full">
                                    <Crown size={11} aria-hidden="true" /> {t('settings.devicePrimaryChip')}
                                  </span>
                                )}
                                {device.isMainDevice && (
                                  <span className="inline-flex items-center gap-1 text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full" title={t('settings.deviceMainChipTitle')}>
                                    <Star size={11} aria-hidden="true" /> {t('settings.deviceMainChip')}
                                  </span>
                                )}
                                {isOwn && (
                                  <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full">{t('settings.deviceThisChip')}</span>
                                )}
                                {device.keyMaterial === 'hardware-webauthn' ? (
                                  <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full" title="WebAuthn-Hardware-Authenticator (Touch ID / Windows Hello / YubiKey)">WebAuthn</span>
                                ) : device.keyMaterial === 'hardware-android' ? (
                                  (() => {
                                    const localLevel = isOwn ? ownIdentity?.hardwareSecurityLevel : undefined;
                                    const level = localLevel ?? device.hardwareSecurityLevel;
                                    const sub = level === 'strongbox' ? 'StrongBox' : level === 'tee' ? 'TEE' : level === 'software' ? 'Software-Fallback' : null;
                                    return (
                                      <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full inline-flex items-center gap-1" title="Android Keystore — hardware-gebundener Schlüssel">
                                        <span>Android-Keystore</span>
                                        {sub && <span className="px-1 rounded bg-accent/20 text-[10px] uppercase tracking-wide">{sub}</span>}
                                      </span>
                                    );
                                  })()
                                ) : device.hasAttestation ? (
                                  <span className="text-xs bg-accent-soft text-accent px-2 py-0.5 rounded-full" title="Hardware-gebundener Schlüssel">Hardware</span>
                                ) : (
                                  <span className="text-xs bg-surface-2 text-fg-muted px-2 py-0.5 rounded-full" title="Software-Schlüssel im Browser-Storage">Software</span>
                                )}
                                <button
                                  onClick={() => startRename(device)}
                                  className="p-1 text-fg-muted hover:text-fg"
                                  aria-label={t('common.edit')}
                                >
                                  <Edit2 size={12} aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </div>

                          {/* Rolle + Online-Status */}
                          <div className="mt-1 flex items-center gap-2 text-xs text-fg-muted flex-wrap">
                            <span className="inline-flex items-center gap-1 font-medium text-fg">
                              {device.isMainDevice ? <Star size={11} aria-hidden="true" /> : isStorage ? <HardDrive size={11} aria-hidden="true" /> : <CloudOff size={11} aria-hidden="true" />}
                              {deviceRole(device)}
                            </span>
                            <span className="text-fg-muted">·</span>
                            <Circle size={8} aria-hidden="true" className={device.online ? "text-accent fill-current" : "text-fg-muted fill-current"} />
                            <span>{device.online ? t('settings.deviceOnline') : t('settings.deviceLastSeen', { when: formatLastSeen(device.lastSeenAt) })}</span>
                          </div>

                          {!isRenaming && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {/* „Dauer-Sicherung auf diesem Gerät" (= storage-Modus, früher „Wolke speichern") */}
                              <button
                                type="button"
                                onClick={() => requestCloudModeChange(device, nextMode)}
                                disabled={busy || device.isSeparated}
                                className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 border transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                  isStorage
                                    ? 'bg-accent-soft border-accent/40 text-accent hover:brightness-110'
                                    : 'bg-surface-2 border-line text-fg hover:bg-accent-soft hover:border-accent/40 hover:text-accent'
                                }`}
                                aria-pressed={isStorage}
                                aria-label={isStorage
                                  ? t('settings.deviceStorageAriaOn', { device: deviceLabel(device.deviceId, device.deviceName) })
                                  : t('settings.deviceStorageAriaOff', { device: deviceLabel(device.deviceId, device.deviceName) })}
                                title={isStorage ? t('settings.deviceStorageTitleOn') : t('settings.deviceStorageTitleOff')}
                              >
                                {isStorage ? <HardDrive size={12} aria-hidden="true" /> : <CloudOff size={12} aria-hidden="true" />}
                                {isStorage ? t('settings.deviceStorageOn') : t('settings.deviceStorageOff')}
                              </button>
                              {/* Hauptgerät */}
                              <button
                                type="button"
                                onClick={() => requestMainDeviceChange(device)}
                                disabled={busy || device.isMainDevice || device.isSeparated}
                                className={`text-xs px-3 py-1.5 rounded-lg flex items-center gap-1.5 border transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                  device.isMainDevice
                                    ? 'bg-accent-soft border-accent/40 text-accent cursor-default'
                                    : 'bg-surface-2 border-line text-fg hover:bg-accent-soft hover:border-accent/40 hover:text-accent disabled:opacity-50 disabled:hover:bg-surface-2 disabled:hover:border-line'
                                }`}
                                role="radio"
                                aria-checked={device.isMainDevice}
                                title={device.isMainDevice ? t('settings.deviceMainChipTitle') : t('settings.deviceMakeMainTitle')}
                              >
                                <span className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border ${device.isMainDevice ? 'border-accent bg-accent/30' : 'border-fg-muted bg-transparent'}`} aria-hidden="true">
                                  {device.isMainDevice && <span className="w-1.5 h-1.5 rounded-full bg-accent" />}
                                </span>
                                {t('settings.deviceMakeMain')}
                              </button>
                              {!device.isPrimary && (
                                <button
                                  onClick={() => promoteToPrimary(device)}
                                  disabled={busy}
                                  className="text-xs bg-surface-2 hover:brightness-110 disabled:opacity-50 text-fg px-3 py-1.5 rounded-lg flex items-center gap-1 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                  <Crown size={12} aria-hidden="true" /> {t('settings.deviceMakePrimary')}
                                </button>
                              )}
                              <CenteredAlertDialog
                                trigger={
                                  <button
                                    disabled={busy}
                                    className="text-xs bg-danger-soft hover:brightness-110 disabled:opacity-50 text-danger px-3 py-1.5 rounded-lg flex items-center gap-1 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                                  >
                                    <Trash2 size={12} aria-hidden="true" /> {t('settings.deviceRemove')}
                                  </button>
                                }
                              >
                                <AlertDialogTitle className="text-lg font-bold text-fg mb-2">
                                  {t('settings.deviceRemoveConfirmTitle')}
                                </AlertDialogTitle>
                                <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed mb-4">
                                  {isOwn
                                    ? t('settings.deviceRemoveConfirmOwn')
                                    : t('settings.deviceRemoveConfirmOther', { device: deviceLabel(device.deviceId, device.deviceName) })}
                                </AlertDialogDescription>
                                <div className="flex gap-2">
                                  <AlertDialogAction asChild>
                                    <Button variant="danger" onClick={() => removeDevice(device)} className="flex-1">
                                      {t('settings.deviceRemove')}
                                    </Button>
                                  </AlertDialogAction>
                                  <AlertDialogCancel asChild>
                                    <Button variant="secondary" className="flex-1 border border-line">
                                      {t('common.cancel')}
                                    </Button>
                                  </AlertDialogCancel>
                                </div>
                              </CenteredAlertDialog>
                            </div>
                          )}
                        </div>
                      </div>
                    </SettingsCard>
                  );
                })}
              </div>
            )}

            <AddDeviceByQrCard t={t} onLinked={refresh} />
          </div>

          {/* EBENE 1 — optionales Sicherungs-Ziel (EINE Auswahl). */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t('settings.deviceBackupTargetTitle')}</h3>
            <p className="text-xs text-fg-muted px-2">{t('settings.deviceBackupTargetDesc')}</p>
            <RadioCardGroup<BackupTarget>
              ariaLabel={t('settings.deviceBackupTargetTitle')}
              value={target}
              onChange={changeTarget}
              options={[
                { value: 'device', label: t('settings.deviceBackupTargetDevice'), description: t('settings.deviceBackupTargetDeviceDesc'), icon: <HardDrive size={18} aria-hidden="true" /> },
                { value: 'cloud', label: t('settings.deviceBackupTargetCloud'), description: t('settings.deviceBackupTargetCloudDesc'), icon: <Cloud size={18} aria-hidden="true" /> },
                { value: 'none', label: t('settings.deviceBackupTargetNone'), description: t('settings.deviceBackupTargetNoneDesc'), icon: <CloudOff size={18} aria-hidden="true" /> },
              ]}
            />

            {target === 'device' && (
              <NoticeBox tone="info" icon={<HardDrive size={16} aria-hidden="true" />}>
                {t('settings.deviceBackupTargetDeviceHint')}
              </NoticeBox>
            )}

            {target === 'cloud' && (
              <SettingsCard padding="none" className="divide-y divide-line">
                <EntryRow
                  icon={RefreshCcw} iconClass="text-icon-blue"
                  label={t('settings.cloudSyncEntryTitle')}
                  desc={t('settings.cloudSyncEntryDesc')}
                  onClick={() => onOpenView('cloud-scope')}
                />
                <EntryRow
                  icon={Cloud} iconClass="text-icon-green"
                  label={t('settings.cloudRestoreEntryTitle')}
                  desc={t('settings.cloudRestoreEntryDesc')}
                  onClick={() => onOpenView('cloud-restore')}
                />
              </SettingsCard>
            )}

            {target === 'none' && (
              <NoticeBox tone="info" icon={<ShieldCheck size={16} aria-hidden="true" />}>
                {t('settings.deviceBackupTargetNoneHint')}
              </NoticeBox>
            )}
          </div>

        </div>
      </div>

      {/* Hauptgerät-Wechsel — Bestätigung */}
      <CenteredAlertDialog
        open={mainDeviceTarget !== null}
        onOpenChange={(next) => { if (next) return; if (busyId === mainDeviceTarget) return; setMainDeviceTarget(null); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl"><Star size={32} className="text-accent" aria-hidden="true" /></div>
        </div>
        {(() => {
          const td = devices.find(d => d.deviceId === mainDeviceTarget);
          const label = td?.deviceName?.trim() || (mainDeviceTarget ? deviceLabel(mainDeviceTarget) : '');
          const busy = busyId === mainDeviceTarget;
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t('settings.deviceMainConfirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">{t('settings.deviceMainConfirmBody', { device: label })}</AlertDialogDescription>
              <div className="flex flex-col gap-2">
                <button onClick={confirmMainDeviceChange} disabled={busy} className="w-full bg-accent hover:brightness-110 disabled:opacity-50 text-accent-fg font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {t('settings.deviceMainConfirmBtn')}
                </button>
                <AlertDialogCancel asChild>
                  <button disabled={busy} className="w-full bg-surface-2 hover:brightness-110 disabled:opacity-50 text-fg font-medium py-3 px-4 rounded-xl transition-colors border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg-muted">{t('common.cancel')}</button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>

      {/* Dauer-Sicherung-Modus-Wechsel — Bestätigung */}
      <CenteredAlertDialog
        open={cloudModeTarget !== null}
        onOpenChange={(next) => { if (next) return; if (busyId === cloudModeTarget?.id) return; setCloudModeTarget(null); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-accent-soft p-4 rounded-2xl">
            {cloudModeTarget?.nextMode === 'storage' ? <HardDrive size={32} className="text-accent" aria-hidden="true" /> : <CloudOff size={32} className="text-accent" aria-hidden="true" />}
          </div>
        </div>
        {(() => {
          const target2 = cloudModeTarget;
          const td = devices.find(d => d.deviceId === target2?.id);
          const label = td?.deviceName?.trim() || (target2 ? deviceLabel(target2.id) : '');
          const busy = busyId === target2?.id;
          const toStorage = target2?.nextMode === 'storage';
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{toStorage ? t('settings.deviceStorageConfirmTitleOn') : t('settings.deviceStorageConfirmTitleOff')}</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">{toStorage ? t('settings.deviceStorageConfirmBodyOn', { device: label }) : t('settings.deviceStorageConfirmBodyOff', { device: label })}</AlertDialogDescription>
              <div className="flex flex-col gap-2">
                <button onClick={confirmCloudModeChange} disabled={busy} className="w-full bg-accent hover:brightness-110 disabled:opacity-50 text-accent-fg font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {toStorage ? t('settings.deviceStorageConfirmBtnOn') : t('settings.deviceStorageConfirmBtnOff')}
                </button>
                <AlertDialogCancel asChild>
                  <button disabled={busy} className="w-full bg-surface-2 hover:brightness-110 disabled:opacity-50 text-fg font-medium py-3 px-4 rounded-xl transition-colors border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fg-muted">{t('common.cancel')}</button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>
    </div>
  );
}

/**
 * „Gerät per QR hinzufügen" (Aufgabe 503e). Dieses (bestehende) Gerät scannt den
 * QR eines NEUEN Geräts (das in seinem Onboarding den QR zeigt), prüft die
 * Selbst-Zertifizierung und stellt den eigenen Account-Anker (eudi_hash) Ende-zu-
 * Ende verschlüsselt per Inbox-Relay zu. Das neue Gerät verknüpft sich dann selbst.
 */
function AddDeviceByQrCard({ t, onLinked }: { t: TFn; onLinked: () => void }) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanProcessed = useRef(false);
  const [scanActive, setScanActive] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const stopScanner = useCallback(() => {
    if (scannerRef.current) {
      scannerRef.current.stop().catch(() => {});
      scannerRef.current.clear();
      scannerRef.current = null;
    }
    setScanActive(false);
  }, []);

  useEffect(() => () => stopScanner(), [stopScanner]);

  const startScanner = useCallback(async () => {
    setError(null);
    setState('idle');
    setScanActive(true);
    scanProcessed.current = false;
    await new Promise((r) => setTimeout(r, 100));
    const el = document.getElementById('device-add-scan-region');
    if (!el) { setError(t('settings.fskParentCameraError')); setScanActive(false); return; }
    try {
      const cameras = await Promise.race([
        Html5Qrcode.getCameras(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
      ]);
      if (!cameras.length) { setError(t('settings.fskParentNoCamera')); setScanActive(false); return; }
      const scanner = new Html5Qrcode('device-add-scan-region');
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decoded) => {
          if (scanProcessed.current) return;
          const target = await parseDeviceAddQrPayload(decoded.trim());
          if (!target) return; // Kein gültiger Geräte-QR — weiter scannen.
          scanProcessed.current = true;
          try { await scanner.stop(); } catch { /* schon gestoppt */ }
          try { scanner.clear(); } catch { /* schon geleert */ }
          scannerRef.current = null;
          setScanActive(false);
          setState('sending');
          try {
            await sendAccountAnchorToNewDevice(target);
            setState('sent');
            onLinked();
          } catch (err) {
            console.error('Geräte-Anker senden fehlgeschlagen:', err);
            setState('error');
            setError(t('settings.deviceAddSendError'));
            scanProcessed.current = false;
          }
        },
        () => {},
      );
    } catch (e) {
      console.error('Geräte-Scanner-Fehler:', e);
      setError(t('settings.fskParentCameraError'));
      setScanActive(false);
    }
  }, [t, onLinked]);

  return (
    <SettingsCard className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg shrink-0 bg-accent-soft text-accent">
          <QrCode size={20} aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-fg">{t('settings.deviceAddTitle')}</p>
          <p className="text-xs text-fg-muted leading-relaxed mt-0.5">{t('settings.deviceAddHint')}</p>
        </div>
      </div>

      {error && <NoticeBox tone="danger" className="text-sm"><p role="alert">{error}</p></NoticeBox>}

      {state === 'sent' ? (
        <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
          <p role="status">{t('settings.deviceAddSent')}</p>
        </NoticeBox>
      ) : scanActive ? (
        <div className="space-y-3">
          <div id="device-add-scan-region" className="w-full aspect-square rounded-2xl overflow-hidden bg-black" />
          <Button variant="secondary" block onClick={stopScanner}>
            <X size={18} aria-hidden="true" /> {t('common.cancel')}
          </Button>
        </div>
      ) : state === 'sending' ? (
        <div className="flex items-center justify-center gap-2 py-4 text-fg-muted" role="status">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          <span className="text-sm">{t('settings.deviceAddSending')}</span>
        </div>
      ) : (
        <Button block onClick={startScanner}>
          <Camera size={18} aria-hidden="true" /> {t('settings.deviceAddScanBtn')}
        </Button>
      )}
    </SettingsCard>
  );
}

/** Eine Menü-Zeile (Eintrag → Sub-Seite). */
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

/** Hetzner-Doku zum Einrichten von CORS am Object-Storage-Bucket. */
const HETZNER_CORS_DOC_URL = 'https://docs.hetzner.com/storage/object-storage/';

/**
 * CORS-Anleitung — nur im reinen Web-Build (486v/494b). In der nativen Hülle
 * (Tauri/Android) läuft der Transfer über den nativen HTTP-Client, also keine
 * Browser-CORS-Policy → nichts anzeigen.
 */
function CorsGuideNotice({ t }: { t: TFn }) {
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
 * Cloud-Geräteabgleich — Master-Schalter, Cloud-Zugang, „Jetzt sichern" plus
 * pro Inhalts-Typ zwei Schalter „Sichern"/„Laden" (nur dieses Gerät). Motor in
 * `cloud-backup-engine.ts`, Byte-Transfer client-direkt in `cloud-backup-transfer.ts`.
 */
function CloudSyncControls({ t }: { t: TFn }) {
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
          <NoticeBox tone="info" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t('settings.cloudSyncNotReady')}</NoticeBox>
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
      </SettingsCard>
    </div>
  );
}

function CloudBackupScopeView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: TFn;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void;
}) {
  const [scope, setScope] = useState<CloudBackupScope>(() => getCloudBackupScope());
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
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

          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t('settings.cloudScopeLossWarning')}</NoticeBox>
          <NoticeBox tone="info" icon={<ShieldCheck size={14} aria-hidden="true" />}>{t('settings.cloudScopeAlwaysIdentity')}</NoticeBox>

          <div className="space-y-3">
            {CLOUD_BACKUP_CATEGORIES.map(cat => {
              const label = t(`settings.${cat.labelKey}`);
              const s = scope[cat.id];
              const setFlag = (patch: { backup?: boolean; load?: boolean }) => setScope(setCloudBackupCategory(cat.id, patch));
              return (
                <SettingsCard key={cat.id} className="space-y-3">
                  <div>
                    <p className="text-sm font-medium">{label}</p>
                    <p className="text-xs text-fg-muted mt-0.5">{t(`settings.${cat.descKey}`)}</p>
                    {cat.sizeHintKey && <p className="text-[11px] text-warning mt-1">{t(`settings.${cat.sizeHintKey}`)}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex items-center justify-between gap-2 bg-surface-2 rounded-lg px-3 py-2 min-h-[44px]">
                      <span className="text-xs font-medium">{t('settings.cloudScopeBackup')}</span>
                      <Toggle checked={s.backup} onChange={(next) => setFlag({ backup: next })} aria-label={t('settings.cloudScopeBackupAria', { category: label })} />
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-surface-2 rounded-lg px-3 py-2 min-h-[44px]">
                      <span className="text-xs font-medium">{t('settings.cloudScopeLoad')}</span>
                      <Toggle checked={s.load} onChange={(next) => setFlag({ load: next })} aria-label={t('settings.cloudScopeLoadAria', { category: label })} />
                    </div>
                  </div>
                </SettingsCard>
              );
            })}
          </div>

          <NoticeBox tone="info">{t('settings.cloudScopeFootnote')}</NoticeBox>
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
 * Aus der eigenen Cloud zurückholen (Aufgabe 486c). Der Konto-Anker + Schlüssel
 * kommen aus dem Ausweis (EUDI-Wiederherstellung unter „Backup & Wiederherstellung");
 * hier wird nachgesehen, was bereitliegt, und alles geladen.
 */
function CloudRestoreView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: TFn;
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
        if (!isNativeHttpAvailable() && res.failed.some(f => isBackupTransferNetworkError(f.error))) { setError(t('settings.cloudRestoreCorsFailed')); setCorsError(true); }
        else setError(t('settings.cloudRestoreFailed'));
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
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.cloudRestoreEntryTitle')}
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
          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t('settings.cloudRestoreAnchorWarning')}</NoticeBox>

          {done ? (
            <StatusCard tone="accent" icon={<Check size={24} aria-hidden="true" />} title={t('settings.cloudRestoreDone')} />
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
