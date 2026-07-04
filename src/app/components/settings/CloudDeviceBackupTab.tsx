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
 * entfernt ist). Ein neues Gerät kommt über die Geräte-Kopplung (QR, Onboarding
 * Tür C) ins Konto — nur dabei reist das Konto-Geheimnis mit, aus dem der
 * Backup-Schlüssel abgeleitet wird (account-secret.ts). Die reine Hash-Suche
 * (`recoverByEudiHash`) findet nur den Server-Anker, kann die Sicherung aber
 * NICHT entschlüsseln.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Smartphone, Trash2, Crown, Edit2, Check, X, Loader2, RefreshCw,
  Info, Star, HardDrive, MonitorSmartphone, CloudOff, RefreshCcw, ShieldOff,
  AlertTriangle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n/i18n";
import {
  CenteredAlertDialog,
  ConfirmDialog,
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
import {
  reportDeviceRevoked,
  POST_RESET_NOTICE_KEY,
  POST_RESET_NOTICE_DEVICE_REMOVED,
} from "@/app/auth/device-revocation";
import { beginAccountSecretRotation } from "@/app/auth/account-secret-rotation";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import { loadSyncDecryptFailure, DEVICE_SYNC_BROKEN_EVENT } from "@/app/lib/device-sync";
import { clearOwnCache } from "@/app/lib/cloud-file-cache";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import StatusCard from "../StatusCard";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import NestSection from "./NestSection";
import TransferRateCard from "./TransferRateCard";
import RelinkThisDeviceCard from "./RelinkThisDeviceCard";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  // 598k: optional — aus der Wolke (CloudScreen) heraus gibt es keine
  // In-Seite-Suche; dann wird der Such-Knopf im Kopf nicht gezeigt.
  onOpenSearch?: () => void;
}

export default function CloudDeviceBackupTab(props: Props) {
  const { t } = useTranslation();
  return <MainView {...props} t={t} />;
}

function MainView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: {
  onBack: () => void;
  t: TFn;
  onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch?: () => void;
}) {
  const ownIdentity = useMemo(() => loadIdentity(), []);
  const ownDeviceId = ownIdentity?.deviceId ?? null;
  const eudi = getEudiHash();
  // 593a: Geräte entfernen ist eine kritische Aktion — nur auf EUDI-bestätigtem Gerät.
  const trusted = useDeviceTrust();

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
  // 662p: erwiesener Abgleich-Ausfall (dieses Gerät kann ein Geschwister-Gerät
  // nicht mehr entschlüsseln) — Dauer-Warnung oben, Weg: Relink-Karte öffnen.
  const [syncBroken, setSyncBroken] = useState(() => loadSyncDecryptFailure() !== null);
  useEffect(() => {
    const handler = () => setSyncBroken(loadSyncDecryptFailure() !== null);
    window.addEventListener(DEVICE_SYNC_BROKEN_EVENT, handler);
    return () => window.removeEventListener(DEVICE_SYNC_BROKEN_EVENT, handler);
  }, []);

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
  // 685: Ein ANDERES Gerät ablösen — Entfernen und „Als verloren melden" teilen
  // sich denselben wirksamen Ablauf:
  //  1. Widerruf-Flag hinterlegen (PFLICHT, solange beide noch verknüpft sind).
  //     Der Server stößt das online-Ziel sofort an; ein offline-Ziel holt das
  //     Flag beim nächsten Start und säubert sich dann (device-revocation.ts,
  //     seit 685 ohne Opt-in). Schlägt das Flag fehl → ABBRUCH, sonst bliebe
  //     das entfernte Gerät ohne Säuberungs-Befehl (genau der 685-Bug).
  //  2. Ablösen (unlink) — Registry-Eintrag weg.
  //  3. Konto-Geheimnis-Rotation der verbleibenden Geräte — das entfernte kommt
  //     an nichts Neues mehr heran (account-secret-rotation.ts).
  const removeOtherDevice = async (device: LinkedDevice) => {
    setBusyId(device.deviceId);
    try {
      const flagOk = await reportDeviceRevoked(device.deviceId).catch(() => false);
      if (!flagOk) {
        setError(t('settings.deviceRemoveSignalFailed'));
        return;
      }
      const remaining = await unlinkDevice(device.deviceId);
      const rotationTargets = remaining
        .filter(d => !d.isSeparated && d.deviceId !== device.deviceId)
        .map(d => d.deviceId);
      await beginAccountSecretRotation(rotationTargets);
      await refresh();
    } catch {
      setError(t('settings.deviceRemoveFailed'));
    } finally {
      setBusyId(null);
    }
  };
  const removeDevice = async (device: LinkedDevice) => {
    if (device.deviceId === ownDeviceId) {
      // 685: Eigenes Gerät entfernen = DIESES Gerät verlässt das Konto. Nach dem
      // Ablösen sofort lokal säubern — die Konto-Daten gehören nicht mehr auf
      // dieses Gerät (kein Widerruf-Flag nötig, wir säubern ja selbst; die
      // verbleibenden Geräte brauchen keine Rotation, dieses Gerät vergisst das
      // Geheimnis mit dem Wipe). Nach dem Reload startet die App leer.
      setBusyId(device.deviceId);
      try {
        await unlinkDevice(device.deviceId);
      } catch {
        setError(t('settings.deviceRemoveFailed'));
        setBusyId(null);
        return;
      }
      try { await wipeLocalAccount(); } catch { /* Reload startet trotzdem sauber */ }
      try { localStorage.setItem(POST_RESET_NOTICE_KEY, POST_RESET_NOTICE_DEVICE_REMOVED); } catch { /* ohne Hinweis */ }
      window.location.reload();
      return;
    }
    await removeOtherDevice(device);
  };
  // 574g/685: „Als verloren melden" — wie das Entfernen, mit klarer Verlust-/
  // Diebstahl-Rahmung.
  const reportLostDevice = async (device: LinkedDevice) => {
    await removeOtherDevice(device);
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
      return d.toLocaleDateString(i18n.language);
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
      titleIcon={<MonitorSmartphone size={20} className="text-icon-teal" aria-hidden="true" />}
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
      search={onOpenSearch ? { onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') } : undefined}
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

          {/* 593a: Auf unbestätigtem Gerät — Hinweis + Weg zur Bestätigung. */}
          <DeviceConfirmBanner />

          {/* 662p: Abgleich-Ausfall — die Geräte treffen sich, können sich aber
              nicht mehr entschlüsseln (Konto-Geheimnis passt nicht). Dauer-
              Warnung mit direktem Weg zur Karte „Dieses Gerät neu koppeln". */}
          {syncBroken && (
            <div role="alert">
              <StatusCard
                tone="danger"
                icon={<AlertTriangle size={20} aria-hidden="true" />}
                title={t('settings.deviceSyncBrokenTitle')}
                description={t('settings.deviceSyncBrokenDesc')}
                action={
                  <Button size="sm" variant="danger" onClick={() => setOpenSection('relink')}>
                    {t('settings.deviceSyncBrokenAction')}
                  </Button>
                }
              />
            </div>
          )}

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
                            disabled={busy || !trusted}
                            disabledHint={!trusted ? t('deviceTrust.actionLockedHint') : undefined}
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
                          disabled={busy || !trusted}
                          disabledHint={!trusted ? t('deviceTrust.actionLockedHint') : undefined}
                        />
                      </SettingsCard>
                    </div>
                  </CollapsibleSection>
                );
              })}
            </div>
          )}
          </div>

          {/* Dieses Gerät neu koppeln — Heilungsweg, wenn der Abgleich das
              Konto-Geheimnis der anderen Geräte nicht (mehr) hat: Empfang wie
              Onboarding-Tür C, aber ohne Reset und ohne Identitäts-Wechsel. */}
          <RelinkThisDeviceCard
            t={t}
            isOpen={openSection === 'relink'}
            onToggle={() => toggleSection('relink')}
          />

          {/* NEST (577b) — ersetzt die frühere versteckte Box „Zusätzliche
              Sicherung". Pro Bereich die Drei-Wege-Wahl je Gerät (Alle Geräte /
              Nur dieses Gerät / Nicht dieses Gerät) plus kleiner Sicher-Status.
              Reines P2P, kein Server. */}
          <NestSection t={t} devices={devices} />

          {/* Übertragungs-Tempo (524z/579, 578: aus der Wolke-Einstellung hierher
              verlegt). Drosseln für Sende- UND Empfangspfad der Direkt-Übertragung,
              je mit Schnell-Auswahl + manuellem MB/s-Feld. */}
          <TransferRateCard
            t={t}
            isOpen={openSection === 'transfer'}
            onToggle={() => toggleSection('transfer')}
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

      {/* Gerät entfernen — Bestätigung. Kanonischer ConfirmDialog (destructive):
          zustands-gesteuert, passt zur ActionRow. Die Beschreibung nennt die
          Konsequenz (eigenes Gerät vs. anderes Gerät).
          EUDI-Ausbau (~2027, Aras 685): Sobald echtes EUDI verfügbar ist, soll
          das Entfernen zusätzlich per EUDI-Wallet bestätigt werden. Bis dahin
          genügt diese Sicherheits-Rückfrage — die freie Wahl ist Testphase. */}
      {(() => {
        const td = devices.find(d => d.deviceId === removeTarget);
        const isOwn = removeTarget === ownDeviceId;
        const busy = busyId === removeTarget;
        return (
          <ConfirmDialog
            open={removeTarget !== null}
            onOpenChange={(next) => { if (next) return; if (busy) return; setRemoveTarget(null); }}
            title={t('settings.deviceRemoveConfirmTitle')}
            description={isOwn
              ? t('settings.deviceRemoveConfirmOwn')
              : t('settings.deviceRemoveConfirmOther', { device: td ? deviceLabel(td.deviceId, td.deviceName) : '' })}
            confirmLabel={t('settings.deviceRemove')}
            cancelLabel={t('common.cancel')}
            variant="destructive"
            busy={busy}
            onConfirm={() => { if (td) removeDevice(td); setRemoveTarget(null); }}
          />
        );
      })()}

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
