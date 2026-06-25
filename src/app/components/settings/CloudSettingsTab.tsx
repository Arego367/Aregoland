/**
 * CloudSettingsTab — Sub-Seite „Wolke" in den Einstellungen.
 *
 * Sammelt die Wolke-spezifischen Aspekte: Datenspeicher-Anzeige („wo liegen
 * meine Daten"), Foto-Backup und Versions-Retention. Der DSGVO-Export lebt
 * seit Aufgabe 576 hier in der Wolke. Der separate Einstellungs-Eintrag
 * „Backup & Wiederherstellung" ist seit Aufgabe 577f entfernt — das Nest IST
 * das laufende Backup, Wiederherstellen = neues Gerät anmelden (Konto-Rettung
 * über den Willkommens-Flow / `recoverByEudiHash`).
 */

import { useState, useEffect, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  Cloud, Camera, Smartphone, AlertTriangle, Check, History,
  HardDrive, Loader2, MonitorSmartphone, BarChart3, Image as ImageIcon,
  Film, FileText, Gauge, Shield,
} from "lucide-react";
import CloudDeviceBackupTab from "./CloudDeviceBackupTab";
import DataDeletionSection from "./DataDeletionSection";
import { downloadGdprExportFull } from "@/app/lib/gdpr-export";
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
  getCloudSettings, setCloudSettings, setCloudUploadRateLimit, getCloudStats, listFolders,
  type CloudSettings, type RetentionMode, type CloudStats,
  type CloudStatsCategory, type CloudStatsBucket,
} from "@/app/lib/cloud-api";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";
import ActionRow from "../ActionRow";
import HeaderActionsCard from "./HeaderActionsCard";

// 524z Baustein 2: Upload-Drossel-Auswahl. '0' = unbegrenzt, sonst MB/s.
// Gespeichert wird Bytes/Sekunde auf MiB-Basis (1 MB/s = 1024·1024 B/s),
// konsistent zur 1024er-Größenanzeige der App.
type UploadRateChoice = '0' | '1' | '5' | '10';
const MIB = 1024 * 1024;

function choiceToBps(choice: UploadRateChoice): number | null {
  const mib = Number.parseInt(choice, 10);
  return mib > 0 ? mib * MIB : null;
}

function bpsToChoice(bps: number | null): UploadRateChoice {
  if (!bps || bps <= 0) return '0';
  const mib = Math.round(bps / MIB);
  if (mib <= 1) return '1';
  if (mib <= 5) return '5';
  return '10';
}

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  /** Tief-Einstieg: direkt „Geräte & Sicherung" öffnen (Verweis aus Mein Konto → Geräte). */
  initialView?: 'main' | 'devices-backup';
  /** 576a: Konto-Reset aus der „Daten löschen"-Karte braucht den lokalen Wipe-Trigger (App.tsx). */
  onResetAccount?: () => void;
}

export default function CloudSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch, initialView, onResetAccount }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<'main' | 'devices-backup'>(initialView ?? 'main');
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  const [enabled, setEnabled] = useState<boolean>(false);
  const [available, setAvailable] = useState<boolean>(false);
  const [permitted, setPermitted] = useState<boolean>(false);
  const [permissionDeniedSeen, setPermissionDeniedSeen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Struktur A (510p): Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<"photo" | "transfer" | "versions" | "headerActions" | "gdpr" | "deleteData" | null>(null);
  const toggleSection = (key: "photo" | "transfer" | "versions" | "headerActions" | "gdpr" | "deleteData") =>
    setOpenSection((cur) => (cur === key ? null : key));

  // 524z Baustein 2: Upload-Drossel. Auswahl als MB/s-String ('0' = unbegrenzt),
  // gespeichert wird Bytes/Sekunde (MiB-Basis, konsistent zur App-Größenanzeige).
  const [uploadRate, setUploadRate] = useState<UploadRateChoice>('0');
  const [uploadRateSaved, setUploadRateSaved] = useState(false);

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
        setUploadRate(bpsToChoice(s.upload_rate_limit_bps));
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

  const handleChangeUploadRate = useCallback(async (next: UploadRateChoice) => {
    setUploadRate(next);
    setUploadRateSaved(false);
    const id = loadIdentity();
    if (!id) return;
    const signingKey = getSigningKey(id);
    if (!signingKey) return;
    try {
      await setCloudUploadRateLimit(signingKey, id.deviceId, choiceToBps(next));
      setUploadRateSaved(true);
    } catch {
      // Lokaler Index-Schreibvorgang — Fehler hier nur still; UI bleibt auf der Wahl.
    }
  }, []);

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

  const canFlip = available && !!identity && !busy;

  const subHeaderProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch };
  if (view === 'devices-backup') return <CloudDeviceBackupTab onBack={() => setView('main')} {...subHeaderProps} />;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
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

          {/* 576a: Info-Banner aus dem aufgelösten Eintrag „Datenschutz &
              Sicherheit" — passt in die Wolke, weil hier alles rund um die
              eigenen Daten lebt: alles bleibt lokal, der Server hat keinen
              Zugriff. */}
          <NoticeBox tone="info" icon={<Shield size={20} aria-hidden="true" />}>
            {t('settings.privacyNote')}
          </NoticeBox>

          {/* Geräte & Sicherung (494e) — Geräte-Liste, automatischer Abgleich
              und das optionale Sicherungs-Ziel; eigener Bereich in der Wolke.
              510p: Struktur A — kanonische ActionRow statt selbstgebauter
              Klick-Zeile mit Pfeil. */}
          <SettingsCard padding="none">
            <ActionRow
              icon={<Smartphone size={18} aria-hidden="true" />}
              iconTone="accent"
              title={t('settings.cloudDevicesTitle')}
              subtitle={t('settings.cloudDevicesEntryDesc')}
              actionLabel={t('settings.backupOpenAction')}
              actionAriaLabel={t('settings.cloudDevicesTitle')}
              onAction={() => setView('devices-backup')}
            />
          </SettingsCard>

          <CloudStatsSection t={t} deviceId={identity?.deviceId ?? null} />

          <StorageBreakdownSection t={t} />

          {/* 510p: Struktur A — Foto-Backup als aufklappbare Karte (SectionTile
              Camera/teal). Schalter als SettingRow, Hinweise/Fehler als NoticeBox,
              der „nur in der App"-Fall als Info-Box in der Karte. */}
          <CollapsibleSection
            variant="card"
            title={t("cloud.photoBackup.cardTitle")}
            leading={<SectionTile icon={Camera} tone="teal" />}
            isOpen={openSection === "photo"}
            onToggle={() => toggleSection("photo")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("cloud.photoBackup.settingsDescription")}</p>

              {available ? (
                <>
                  <SettingRow
                    title={t("cloud.photoBackup.settingsHeading")}
                    checked={enabled}
                    onChange={() => void handleToggle()}
                    disabled={!canFlip}
                  />

                  {enabled && permitted && (
                    <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />}>
                      {t("cloud.photoBackup.folderHint")}
                    </NoticeBox>
                  )}

                  {enabled && !permitted && (
                    <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
                      <p className="mb-2">{t("cloud.photoBackup.permissionNeeded")}</p>
                      <Button variant="warn" size="sm" onClick={handleGrantPermission}>
                        {t("cloud.photoBackup.permissionGrant")}
                      </Button>
                      {permissionDeniedSeen && (
                        <p className="mt-2">{t("cloud.photoBackup.permissionDeniedHint")}</p>
                      )}
                    </NoticeBox>
                  )}

                  {error && (
                    <NoticeBox tone="danger" icon={<AlertTriangle size={14} aria-hidden="true" />}>
                      {error}
                    </NoticeBox>
                  )}
                </>
              ) : (
                <NoticeBox tone="info" icon={<Smartphone size={14} aria-hidden="true" />}>
                  <p className="font-medium">{t("cloud.photoBackup.unavailableTitle")}</p>
                  <p>{t("cloud.photoBackup.unavailableBody")}</p>
                </NoticeBox>
              )}
            </div>
          </CollapsibleSection>

          {/* 524z Baustein 2: Struktur A — Upload-Drossel als aufklappbare Karte
              (SectionTile Gauge/cyan). Auswahl als ChoicePills (kurzes Set),
              Default „Unbegrenzt". Wirkt am Sendepfad der Direkt-Übertragung. */}
          <CollapsibleSection
            variant="card"
            title={t("cloud.transfer.cardTitle")}
            leading={<SectionTile icon={Gauge} tone="cyan" />}
            isOpen={openSection === "transfer"}
            onToggle={() => toggleSection("transfer")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("cloud.transfer.description")}</p>

              <ChoicePills<UploadRateChoice>
                ariaLabel={t("cloud.transfer.rateLabel")}
                value={uploadRate}
                onChange={(v) => void handleChangeUploadRate(v)}
                options={[
                  { value: "0", label: t("cloud.transfer.unlimited") },
                  { value: "1", label: t("cloud.transfer.rate1") },
                  { value: "5", label: t("cloud.transfer.rate5") },
                  { value: "10", label: t("cloud.transfer.rate10") },
                ]}
              />

              {uploadRateSaved && (
                <span className="text-xs text-accent flex items-center gap-1">
                  <Check size={14} aria-hidden="true" />
                  {t("cloud.transfer.saved")}
                </span>
              )}

              <NoticeBox tone="info" icon={<Gauge size={14} aria-hidden="true" />}>
                {t("cloud.transfer.hint")}
              </NoticeBox>
            </div>
          </CollapsibleSection>

          {/* 510p: Struktur A — Versionen-Standardregel als aufklappbare Karte
              (SectionTile History/blue). Modus als RadioCardGroup; das Zahl-Feld
              bleibt ein eigenes Eingabefeld (kein passender Standard-Baustein,
              anerkannter Sonderfall wie Text-Eingaben). */}
          <CollapsibleSection
            variant="card"
            title={t("cloud.versions.settings.heading")}
            leading={<SectionTile icon={History} tone="blue" />}
            isOpen={openSection === "versions"}
            onToggle={() => toggleSection("versions")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("cloud.versions.settings.description")}</p>

              <RadioCardGroup<RetentionMode>
                ariaLabel={t("cloud.versions.modeLabel")}
                value={retentionMode}
                onChange={setRetentionMode}
                options={[
                  { value: "all", label: t("cloud.versions.modeAll") },
                  { value: "count", label: t("cloud.versions.modeCount") },
                  { value: "days", label: t("cloud.versions.modeDays") },
                ]}
              />

              {(retentionMode === 'count' || retentionMode === 'days') && (
                <label className="block text-sm">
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
                <NoticeBox tone="danger" icon={<AlertTriangle size={14} aria-hidden="true" />}>
                  {retentionError}
                </NoticeBox>
              )}
            </div>
          </CollapsibleSection>

          {/* 512: Schnellzugriff im Kopf — anheftbare Wolke-Aktionen (465b),
              aus der früheren Sammel-Seite hierher in die Modul-Einstellung. */}
          <HeaderActionsCard
            module="cloud"
            isOpen={openSection === "headerActions"}
            onToggle={() => toggleSection("headerActions")}
          />

          {/* 576b: Datenexport (DSGVO) — aus „Backup & Wiederherstellung"
              hierher in die Wolke umgezogen (alles rund um die eigenen Daten).
              Offener, maschinenlesbarer JSON-Export nach Art. 20 DSGVO. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.gdprExport')}
            leading={<SectionTile icon={FileText} tone="blue" />}
            isOpen={openSection === "gdpr"}
            onToggle={() => toggleSection("gdpr")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.gdprExportDesc')}</p>
              <SettingsCard padding="none" className="divide-y divide-line">
                <ActionRow
                  icon={<FileText size={16} aria-hidden="true" />}
                  iconTone="accent"
                  title={t('settings.gdprExportBtn')}
                  actionLabel={t('settings.gdprExportAction')}
                  actionAriaLabel={t('settings.gdprExportBtn')}
                  onAction={() => { void downloadGdprExportFull(loadIdentity()); }}
                />
              </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* 576a: „Daten löschen" aus dem aufgelösten Eintrag „Datenschutz &
              Sicherheit" — Profildaten löschen / Konto zurücksetzen / lokal
              löschen, hier in der Wolke (alles rund um Daten). */}
          <DataDeletionSection
            t={t}
            isOpen={openSection === "deleteData"}
            onToggle={() => toggleSection("deleteData")}
            onResetAccount={onResetAccount}
          />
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
