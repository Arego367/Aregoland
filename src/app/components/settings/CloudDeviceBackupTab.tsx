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
 * leben als Unter-Seiten hier (früher in BackupTab, das seit Aufgabe 577f
 * entfernt ist). Die reine Ausweis-/Konto-Rettung läuft über den Willkommens-
 * Flow beim Anmelden eines neuen Geräts (`recoverByEudiHash`).
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Smartphone, Trash2, Crown, Edit2, Check, X, Loader2, RefreshCw,
  Info, Star, HardDrive, Cloud, CloudOff, ShieldCheck, AlertTriangle, Upload,
  Download, RefreshCcw, QrCode, Camera, ShieldOff,
} from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import { useTranslation } from "react-i18next";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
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
import { reportDeviceRevoked } from "@/app/auth/device-revocation";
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
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import NestSection from "./NestSection";
import OffloadCleanupCard from "./OffloadCleanupCard";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type View = 'main' | 'cloud-scope' | 'cloud-restore';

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
  // 510q: Struktur A — Lösch-Bestätigung jetzt zustands-gesteuert (wie der
  // Hauptgerät-/Modus-Wechsel) statt als Trigger-Wrapper, damit die Zeile eine
  // kanonische ActionRow sein kann.
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  // 574g Schalter 4: „Gerät als verloren melden" — eigene Bestätigung, da
  // destruktiver als das normale Entfernen (löst die Selbstlöschung aus, sofern
  // das Ziel-Gerät Schalter 4 eingeschaltet hat).
  const [reportLostTarget, setReportLostTarget] = useState<string | null>(null);
  // 510q: Akkordeon — genau eine Karte gleichzeitig offen (Geräte-Karten je
  // deviceId, plus die „Zusätzliche Sicherung"-Karte). Referenz: Menschen-Seite.
  const [openSection, setOpenSection] = useState<string | null>(null);
  const toggleSection = (key: string) => setOpenSection((cur) => (cur === key ? null : key));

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
    if (device.deviceId === ownDeviceId) {
      // Eigenes Gerät entfernen ist kein Verlust-Fall — kein Widerruf-Flag.
      setBusyId(device.deviceId);
      try {
        await unlinkDevice(device.deviceId);
        await refresh();
      } catch {
        setError(t('settings.deviceRemoveFailed'));
      } finally {
        setBusyId(null);
      }
      return;
    }
    setBusyId(device.deviceId);
    try {
      // 574g: Audit-Lücke 574a schließen — das Ablösen hinterlegt VOR dem Unlink
      // (solange beide noch verknüpft sind) ein signiertes Widerruf-Flag, damit
      // das entfernte Gerät beim nächsten Kontakt mitbekommt, dass es entkoppelt
      // wurde, und sich (falls Selbstlöschung dort an ist) selbst löscht.
      // Best-Effort: schlägt das Flag fehl, wird trotzdem entkoppelt.
      try { await reportDeviceRevoked(device.deviceId); } catch { /* best-effort */ }
      await unlinkDevice(device.deviceId);
      await refresh();
    } catch {
      setError(t('settings.deviceRemoveFailed'));
    } finally {
      setBusyId(null);
    }
  };
  // 574g: „Als verloren melden" — wie das Entfernen, aber mit klarer Verlust-/
  // Diebstahl-Rahmung. Hinterlegt das signierte Widerruf-Flag und löst danach das
  // Gerät ab.
  const reportLostDevice = async (device: LinkedDevice) => {
    setBusyId(device.deviceId);
    try {
      try { await reportDeviceRevoked(device.deviceId); } catch { /* best-effort */ }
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

          {/* GERÄTE-LISTE — 510q: Struktur A. Jedes Gerät ist eine eigene
              aufklappbare Karte (SectionTile Smartphone, Ton nach Rolle/Status),
              genau wie die Profile auf der Menschen-Seite. Zugeklappt nur
              Kachel + Name + Pfeil; aufgeklappt Status-Karte, Schalter und
              Aktions-Zeilen aus den kanonischen Bausteinen. */}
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
            <div className="space-y-4">
              {devices.map(device => {
                const isOwn = device.deviceId === ownDeviceId;
                const isRenaming = renamingId === device.deviceId;
                const busy = busyId === device.deviceId;
                const mode = resolveCloudDeviceMode(device);
                const isStorage = mode === 'storage';
                const nextMode: CloudDeviceMode = isStorage ? 'mirror' : 'storage';
                const label = deviceLabel(device.deviceId, device.deviceName);
                const tone: "teal" | "blue" | "indigo" = device.isMainDevice ? "teal" : device.online ? "blue" : "indigo";
                // Schlüssel-Art kurz für die Status-Beschreibung.
                const keyKind = device.keyMaterial === 'hardware-webauthn' || device.keyMaterial === 'hardware-android' || device.hasAttestation
                  ? t('settings.deviceKeyHardware')
                  : t('settings.deviceKeySoftware');
                const statusLine = [
                  device.online ? t('settings.deviceOnline') : t('settings.deviceLastSeen', { when: formatLastSeen(device.lastSeenAt) }),
                  keyKind,
                  isOwn ? t('settings.deviceThisChip') : null,
                  device.isPrimary ? t('settings.devicePrimaryChip') : null,
                ].filter(Boolean).join(' · ');
                return (
                  <CollapsibleSection
                    key={device.deviceId}
                    variant="card"
                    title={label}
                    leading={<SectionTile icon={Smartphone} tone={tone} />}
                    isOpen={openSection === device.deviceId}
                    onToggle={() => toggleSection(device.deviceId)}
                    className={`bg-surface rounded-2xl border overflow-hidden ${isOwn ? 'border-accent/40' : 'border-line'}`}
                  >
                    <div className="p-3 space-y-3">
                      {/* Rolle + Online-Status + Schlüssel-Art */}
                      <StatusCard
                        tone={device.online ? "accent" : "neutral"}
                        icon={device.isMainDevice ? <Star size={20} aria-hidden="true" /> : isStorage ? <HardDrive size={20} aria-hidden="true" /> : <CloudOff size={20} aria-hidden="true" />}
                        title={deviceRole(device)}
                        description={statusLine}
                      />

                      {/* Umbenennen — Eingabefeld ist ein anerkannter Sonderfall
                          (kein Standard-Baustein), nur ein-/ausgeblendet. */}
                      {isRenaming ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            maxLength={80}
                            autoFocus
                            aria-label={t('settings.deviceRenameLabel')}
                            className="flex-1 min-w-0 px-3 py-2 bg-surface-2 border border-line rounded-xl text-sm text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          />
                          <Button size="icon" onClick={() => commitRename(device)} disabled={busy} aria-label={t('common.save')}>
                            <Check size={16} aria-hidden="true" />
                          </Button>
                          <Button variant="secondary" size="icon" onClick={() => setRenamingId(null)} aria-label={t('common.cancel')}>
                            <X size={16} aria-hidden="true" />
                          </Button>
                        </div>
                      ) : (
                        <SettingsCard padding="none" className="divide-y divide-line">
                          <ActionRow
                            icon={<Edit2 size={16} aria-hidden="true" />}
                            title={t('settings.deviceRenameLabel')}
                            subtitle={label}
                            actionLabel={t('common.edit')}
                            actionAriaLabel={t('settings.deviceRenameAria', { device: label })}
                            onAction={() => startRename(device)}
                          />
                        </SettingsCard>
                      )}

                      {/* Dauer-Sicherung — Schalter öffnet die Bestätigung. */}
                      <SettingRow
                        title={t('settings.deviceRoleStorage')}
                        description={isStorage ? t('settings.deviceStorageTitleOn') : t('settings.deviceStorageTitleOff')}
                        checked={isStorage}
                        onChange={() => requestCloudModeChange(device, nextMode)}
                        disabled={busy || device.isSeparated}
                      />

                      {/* Aktionen — Hauptgerät, Primär, Entfernen. */}
                      <SettingsCard padding="none" className="divide-y divide-line">
                        {!device.isMainDevice && (
                          <ActionRow
                            icon={<Star size={16} aria-hidden="true" />}
                            iconTone="accent"
                            title={t('settings.deviceRoleMain')}
                            subtitle={t('settings.deviceMakeMainTitle')}
                            actionLabel={t('settings.deviceActionSelect')}
                            actionAriaLabel={t('settings.deviceMakeMainAria', { device: label })}
                            onAction={() => requestMainDeviceChange(device)}
                            disabled={busy || device.isSeparated}
                          />
                        )}
                        {!device.isPrimary && (
                          <ActionRow
                            icon={<Crown size={16} aria-hidden="true" />}
                            title={t('settings.devicePrimaryChip')}
                            subtitle={t('settings.deviceMakePrimary')}
                            actionLabel={t('settings.deviceActionSelect')}
                            actionAriaLabel={t('settings.deviceMakePrimaryAria', { device: label })}
                            onAction={() => promoteToPrimary(device)}
                            disabled={busy}
                          />
                        )}
                        {!isOwn && (
                          <ActionRow
                            icon={<ShieldOff size={16} aria-hidden="true" />}
                            iconTone="danger"
                            title={t('settings.deviceReportLostRow')}
                            subtitle={t('settings.deviceReportLostSubtitle')}
                            actionLabel={t('settings.deviceReportLostAction')}
                            actionVariant="danger"
                            actionAriaLabel={t('settings.deviceReportLostAria', { device: label })}
                            onAction={() => setReportLostTarget(device.deviceId)}
                            disabled={busy}
                          />
                        )}
                        <ActionRow
                          icon={<Trash2 size={16} aria-hidden="true" />}
                          iconTone="danger"
                          title={t('settings.deviceRemoveRow')}
                          actionLabel={t('settings.deviceRemove')}
                          actionVariant="danger"
                          actionAriaLabel={t('settings.deviceRemoveAria', { device: label })}
                          onAction={() => setRemoveTarget(device.deviceId)}
                          disabled={busy}
                        />
                      </SettingsCard>
                    </div>
                  </CollapsibleSection>
                );
              })}
            </div>
          )}
          </div>

          <AddDeviceByQrCard t={t} onLinked={refresh} />

          {/* NEST (577b) — ersetzt die frühere versteckte Box „Zusätzliche
              Sicherung". Pro Bereich die Drei-Wege-Wahl je Gerät (Alle Geräte /
              Nur dieses Gerät / Nicht dieses Gerät) plus kleiner Sicher-Status.
              Reines P2P, kein Server. */}
          <NestSection t={t} devices={devices} />

          {/* Eigene Cloud (Wolke) — Auslagern/Zurückholen. Bleibt hier
              erreichbar, bis Schritt D (Wolke) den Bereich neu baut. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.nestCloudCardTitle')}
            subtitle={t('settings.nestCloudCardDesc')}
            leading={<SectionTile icon={Cloud} tone="cyan" />}
            isOpen={openSection === 'cloud-entry'}
            onToggle={() => toggleSection('cloud-entry')}
          >
            <div className="p-3">
              <SettingsCard padding="none" className="divide-y divide-line">
                <ActionRow
                  icon={<RefreshCcw size={16} aria-hidden="true" />}
                  iconTone="accent"
                  title={t('settings.cloudSyncEntryTitle')}
                  subtitle={t('settings.cloudSyncEntryDesc')}
                  actionLabel={t('settings.backupOpenAction')}
                  actionAriaLabel={t('settings.cloudSyncEntryTitle')}
                  onAction={() => onOpenView('cloud-scope')}
                />
                <ActionRow
                  icon={<Cloud size={16} aria-hidden="true" />}
                  iconTone="accent"
                  title={t('settings.cloudRestoreEntryTitle')}
                  subtitle={t('settings.cloudRestoreEntryDesc')}
                  actionLabel={t('settings.backupOpenAction')}
                  actionAriaLabel={t('settings.cloudRestoreEntryTitle')}
                  onAction={() => onOpenView('cloud-restore')}
                />
              </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* 577d: Auslagern — auf Geräten bereinigen (Wolke, Schicht 2). Zeigt
              sichtbar den Stand „sicher in der Wolke / bereinigbar" und gibt auf
              Knopfdruck frei. NIE automatisch, nichts hart gelöscht. */}
          <OffloadCleanupCard
            t={t}
            isOpen={openSection === 'offload-cleanup'}
            onToggle={() => toggleSection('offload-cleanup')}
          />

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

      {/* Gerät entfernen — Bestätigung (510q: zustands-gesteuert, passt zur ActionRow). */}
      <CenteredAlertDialog
        open={removeTarget !== null}
        onOpenChange={(next) => { if (next) return; if (busyId === removeTarget) return; setRemoveTarget(null); }}
      >
        {(() => {
          const td = devices.find(d => d.deviceId === removeTarget);
          const isOwn = removeTarget === ownDeviceId;
          const busy = busyId === removeTarget;
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg mb-2">{t('settings.deviceRemoveConfirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed mb-4">
                {isOwn
                  ? t('settings.deviceRemoveConfirmOwn')
                  : t('settings.deviceRemoveConfirmOther', { device: td ? deviceLabel(td.deviceId, td.deviceName) : '' })}
              </AlertDialogDescription>
              <div className="flex gap-2">
                <Button variant="danger" disabled={busy} onClick={() => { if (td) removeDevice(td); setRemoveTarget(null); }} className="flex-1">
                  {t('settings.deviceRemove')}
                </Button>
                <AlertDialogCancel asChild>
                  <Button variant="secondary" disabled={busy} className="flex-1 border border-line">{t('common.cancel')}</Button>
                </AlertDialogCancel>
              </div>
            </>
          );
        })()}
      </CenteredAlertDialog>

      {/* 574g: „Als verloren melden" — eigene, deutlich gerahmte Bestätigung. */}
      <CenteredAlertDialog
        open={reportLostTarget !== null}
        onOpenChange={(next) => { if (next) return; if (busyId === reportLostTarget) return; setReportLostTarget(null); }}
      >
        <div className="flex justify-center mb-4">
          <div className="bg-danger-soft p-4 rounded-2xl"><ShieldOff size={32} className="text-danger" aria-hidden="true" /></div>
        </div>
        {(() => {
          const td = devices.find(d => d.deviceId === reportLostTarget);
          const busy = busyId === reportLostTarget;
          const label = td ? deviceLabel(td.deviceId, td.deviceName) : (reportLostTarget ? deviceLabel(reportLostTarget) : '');
          return (
            <>
              <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t('settings.deviceReportLostConfirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-6">{t('settings.deviceReportLostConfirmBody', { device: label })}</AlertDialogDescription>
              <div className="flex flex-col gap-2">
                <Button variant="danger" disabled={busy} onClick={() => { if (td) reportLostDevice(td); setReportLostTarget(null); }} block>
                  {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {t('settings.deviceReportLostConfirmBtn')}
                </Button>
                <AlertDialogCancel asChild>
                  <Button variant="secondary" disabled={busy} className="border border-line" block>{t('common.cancel')}</Button>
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
  // Manueller Pfad für Geräte ohne Kamera (Nest-Speicher-Gerät auf einem Server,
  // Aufgabe 577c): den im Terminal angezeigten Koppel-Code einfügen statt scannen.
  const [pasteActive, setPasteActive] = useState(false);
  const [pasteCode, setPasteCode] = useState('');

  const submitPastedCode = useCallback(async () => {
    setError(null);
    const target = await parseDeviceAddQrPayload(pasteCode.trim());
    if (!target) { setError(t('settings.deviceAddPasteInvalid')); return; }
    setPasteActive(false);
    setPasteCode('');
    setState('sending');
    try {
      await sendAccountAnchorToNewDevice(target);
      setState('sent');
      onLinked();
    } catch (err) {
      console.error('Geräte-Anker senden fehlgeschlagen:', err);
      setState('error');
      setError(t('settings.deviceAddSendError'));
    }
  }, [pasteCode, t, onLinked]);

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
      ) : pasteActive ? (
        <div className="space-y-3">
          <p className="text-xs text-fg-muted leading-relaxed">{t('settings.deviceAddPasteHint')}</p>
          <textarea
            value={pasteCode}
            onChange={(e) => setPasteCode(e.target.value)}
            placeholder={t('settings.deviceAddPastePlaceholder')}
            rows={4}
            aria-label={t('settings.deviceAddPastePlaceholder')}
            className="w-full bg-surface-2 border border-line rounded-xl px-4 py-2.5 text-sm font-mono break-all placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => { setPasteActive(false); setPasteCode(''); setError(null); }}>
              {t('settings.deviceAddPasteCancel')}
            </Button>
            <Button block onClick={submitPastedCode} disabled={!pasteCode.trim()}>
              {t('settings.deviceAddPasteConnect')}
            </Button>
          </div>
        </div>
      ) : state === 'sending' ? (
        <div className="flex items-center justify-center gap-2 py-4 text-fg-muted" role="status">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          <span className="text-sm">{t('settings.deviceAddSending')}</span>
        </div>
      ) : (
        <div className="space-y-2">
          <Button block onClick={startScanner}>
            <Camera size={18} aria-hidden="true" /> {t('settings.deviceAddScanBtn')}
          </Button>
          <Button variant="secondary" block onClick={() => { setPasteActive(true); setError(null); setState('idle'); }}>
            {t('settings.deviceAddPasteBtn')}
          </Button>
        </div>
      )}
    </SettingsCard>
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
        {/* 510q: Struktur A — kanonische Schalter-Zeile statt selbstgebauter
            Flex-Zeile mit Toggle. */}
        <SettingRow
          title={t('settings.cloudSyncMasterTitle')}
          description={t('settings.cloudSyncMasterDesc')}
          checked={enabled}
          onChange={handleToggle}
          disabled={!ready}
        />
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
