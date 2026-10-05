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

import type { DeleteAccountResult } from "@/app/auth/account-deletion";
import { useState, useEffect, useId, useMemo, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import {
  Cloud, Smartphone, AlertTriangle, Check, History,
  HardDrive, Loader2, MonitorSmartphone, BarChart3, Image as ImageIcon,
  Film, FileText, Info,
} from "lucide-react";
import CloudDeviceBackupTab from "./CloudDeviceBackupTab";
import DataDeletionSection from "./DataDeletionSection";
import OffloadCleanupCard from "./OffloadCleanupCard";
import { CloudOffloadEntryCard, CloudBackupScopeView, CloudRestoreView } from "./CloudOffloadViews";
import GdprExportDialog from "./GdprExportDialog";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { sumChatMediaBytes } from "@/app/lib/chat-media";
import {
  getCloudSettings, setCloudSettings, getCloudStats, listFolders,
  type CloudSettings, type RetentionMode, type CloudStats,
  type CloudStatsCategory, type CloudStatsBucket,
} from "@/app/lib/cloud-api";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import { TransferPrioritySection } from "./TransferSettingsTab";
import RadioCardGroup from "../RadioCardGroup";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import ActionRow from "../ActionRow";
import ProgressBar, { type ProgressTone } from "../ProgressBar";
import NumberField from "../NumberField";

type SettingsView = 'main' | 'devices-backup' | 'cloud-scope' | 'cloud-restore';

type OpenSection = "transferPriority" | "versions" | "cloudOffload" | "offloadCleanup" | "gdpr" | "deleteData";

interface Props {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  /**
   * Tief-Einstieg: direkt „Nest" (Geräte) öffnen (Verweis aus Mein Konto → Geräte)
   * bzw. die Sicherungs-Seite (1772: der Hinweis, dass die Sicherung nicht ankommt).
   */
  initialView?: 'main' | 'devices-backup' | 'cloud-scope';
  /** 576a: Konto-Reset aus der „Daten löschen"-Karte braucht den lokalen Wipe-Trigger (App.tsx). */
  onResetAccount?: () => Promise<DeleteAccountResult>;
}

export default function CloudSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch, initialView, onResetAccount }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<SettingsView>(initialView ?? 'main');
  const [identity, setIdentity] = useState<UserIdentity | null>(null);

  // Struktur A (510p): Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<OpenSection | null>(null);
  const [gdprOpen, setGdprOpen] = useState(false);
  const toggleSection = (key: OpenSection) =>
    setOpenSection((cur) => (cur === key ? null : key));

  const [retentionMode, setRetentionMode] = useState<RetentionMode>('all');
  const [retentionValue, setRetentionValue] = useState<string>('10');
  const retentionValueId = useId();
  const [retentionBusy, setRetentionBusy] = useState(false);
  const [retentionError, setRetentionError] = useState<string | null>(null);
  const [retentionSaved, setRetentionSaved] = useState(false);

  useEffect(() => {
    const id = loadIdentity();
    setIdentity(id);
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

  const subHeaderProps = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch };
  if (view === 'devices-backup') return <CloudDeviceBackupTab onBack={() => setView('main')} {...subHeaderProps} />;
  if (view === 'cloud-scope') return <CloudBackupScopeView onBack={() => setView('main')} t={t} {...subHeaderProps} />;
  if (view === 'cloud-restore') return <CloudRestoreView onBack={() => setView('main')} t={t} {...subHeaderProps} />;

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
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">

          {/* 598k: Das „Nest" (Geräte-Liste, Abgleich, Bereichs-Verteilung) und
              die Nest-Kopplung („Nest hinzufügen") sind aus den Einstellungen in
              die Wolke selbst gezogen — sichtbar als Eintrag auf der Wolke-Wurzel
              bzw. im „+"-Menü (siehe CloudScreen). „Gerät hinzufügen" sitzt seit
              755 ebenfalls dort, direkt an der Geräte-Liste — Geräte gehören an
              einen Ort, nicht in die Einstellungen. */}

          <CloudStatsSection t={t} deviceId={identity?.deviceId ?? null} />

          <StorageBreakdownSection t={t} />

          {/* Eigene Cloud (Wolke) (578: aus der Nest-Seite hierher verschoben) —
              Auslagern/Zurückholen aus dem eigenen Speicher. */}
          <CloudOffloadEntryCard
            t={t}
            isOpen={openSection === "cloudOffload"}
            onToggle={() => toggleSection("cloudOffload")}
            onOpenScope={() => setView('cloud-scope')}
            onOpenRestore={() => setView('cloud-restore')}
          />

          {/* Auf Geräten bereinigen (577d, 578: aus der Nest-Seite hierher
              verschoben) — gibt lokal Platz frei, wenn sicher in der Wolke. */}
          <OffloadCleanupCard
            t={t}
            isOpen={openSection === "offloadCleanup"}
            onToggle={() => toggleSection("offloadCleanup")}
          />

          {/* 894 (0.36) — Vorrang der Wolke in der Übertragungs-Schleuse. Ab
              Werk hinten: die Wolke lädt von selbst und darf einem Chat-Foto
              weichen. Tempo für alles zusammen liegt in den App-Einstellungen. */}
          <TransferPrioritySection
            kinds={["cloud"]}
            openSection={openSection}
            onToggle={(key) => toggleSection(key as OpenSection)}
          />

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

              {(retentionMode === 'count' || retentionMode === 'days') && (() => {
                // Getippte Zahl → Zahlen-Feld (0.1.31).
                const valueLabel = retentionMode === 'count'
                  ? t("cloud.versions.valueLabelCount")
                  : t("cloud.versions.valueLabelDays");
                const num = Number(retentionValue.trim());
                return (
                  <div className="text-sm">
                    <label htmlFor={retentionValueId} className="block mb-1 text-fg-muted">
                      {valueLabel}
                    </label>
                    <NumberField
                      id={retentionValueId}
                      value={retentionValue.trim() === '' || !Number.isFinite(num) ? null : num}
                      onChange={(v) => setRetentionValue(v === null ? '' : String(v))}
                      ariaLabel={valueLabel}
                      min={1}
                    />
                  </div>
                );
              })()}

              <div className="flex items-center justify-between gap-3">
                <Button onClick={() => void handleSaveRetention()} disabled={retentionBusy}>
                  {retentionBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
                  {t("cloud.versions.settings.save")}
                </Button>
                {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
                <LiveRegion tone="polite">
                  {retentionSaved && (
                    <span className="text-xs text-accent flex items-center gap-1">
                      <Check size={14} aria-hidden="true" />
                      {t("cloud.versions.settings.saved")}
                    </span>
                  )}
                </LiveRegion>
              </div>

              {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
              <LiveRegion tone="assertive">
                {retentionError && (
                  <NoticeBox tone="danger" icon={<AlertTriangle size={14} aria-hidden="true" />}>
                    {retentionError}
                  </NoticeBox>
                )}
              </LiveRegion>
            </div>
          </CollapsibleSection>

          {/* 1714x: Zweite Hälfte des Daten-Hinweises aus der Entwicklungsphase.
              Der Satz am Eingang (`onboarding.devPhaseDataHint`) sagt, DASS man
              sich alles herunterladen kann; er nennt den Weg bewusst nicht, weil
              beim Anlegen des Kontos noch nichts zu sichern ist. Hier steht der
              Ausweg neben der Tür, die er öffnet (0.1.59).

              Er darf dauerhaft stehen, weil er ein ZUSTAND ist und keine
              Erklärung: solange gebaut wird, kann ein Umbau etwas mitnehmen
              (0.1.12). Fällt die Entwicklungsphase, fallen beide Sätze zusammen
              — dieser hier und der am Eingang. */}
          <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
            <p>{t('settings.devPhaseCloudHint')}</p>
          </NoticeBox>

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
                  onAction={() => setGdprOpen(true)}
                />
              </SettingsCard>
            </div>
          </CollapsibleSection>

          {/* 576a: "Daten löschen", out of the dissolved entry "Datenschutz &
              Sicherheit" — delete profile data / delete account / delete
              locally, here in the Wolke (everything about data). */}
          <DataDeletionSection
            t={t}
            isOpen={openSection === "deleteData"}
            onToggle={() => toggleSection("deleteData")}
            onResetAccount={onResetAccount}
          />

          <GdprExportDialog open={gdprOpen} onClose={() => setGdprOpen(false)} identity={identity} />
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
  tone: ProgressTone;
}[] = [
  { key: "image", labelKey: "cloud.stats.images", icon: ImageIcon, iconClass: "text-icon-teal",   tone: "teal" },
  { key: "video", labelKey: "cloud.stats.videos", icon: Film,      iconClass: "text-icon-violet", tone: "violet" },
  { key: "other", labelKey: "cloud.stats.other",  icon: FileText,  iconClass: "text-icon-amber",  tone: "amber" },
];

/**
 * Belegung nach Art — die mehrteilige Form des Fortschrittsbalkens (0.1.41).
 * Vorher drei nebeneinandergelegte `div`s mit `aria-hidden`: der Stand stand
 * nirgends in Worten, und für die Sprachausgabe war der Balken gar nicht da.
 * Jetzt trägt der Baustein Überschrift, Stand-Text und die Balken-Rolle.
 */
function CategoryBar({
  bucket,
  title,
  t,
}: {
  bucket: CloudStatsBucket;
  title: string;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const total = bucket.bytes;
  return (
    <ProgressBar
      form="segments"
      // Ein leerer Ordner fällt NICHT aus der Liste: er behält seine Zeile mit
      // Namen und „0 B", nur die Spur bleibt leer. `max` darf dabei nie 0 sein.
      max={Math.max(1, total)}
      title={title}
      label={`${formatSize(total)} · ${t("cloud.stats.filesCount", { count: bucket.files })}`}
      segments={STATS_CATEGORIES.map(({ key, labelKey, tone }) => ({
        value: bucket.categories[key].bytes,
        tone,
        label: `${t(labelKey)}: ${formatSize(bucket.categories[key].bytes)}`,
      }))}
    />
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

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {!loading && error && (
          <p className="text-sm text-danger">{t("cloud.stats.loadError")}</p>
        )}
      </LiveRegion>

      {!loading && !error && stats && stats.total.files === 0 && (
        <p className="text-sm text-fg-muted">{t("cloud.stats.empty")}</p>
      )}

      {!loading && !error && stats && stats.total.files > 0 && (
        <div className="space-y-4">
          <CategoryBar bucket={stats.total} title={t("cloud.stats.totalLabel")} t={t} />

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
                  <CategoryBar
                    key={f.folder_id}
                    bucket={f}
                    title={
                      f.name === "🔒"
                        ? t("cloud.stats.lockedFolder")
                        : f.name || t("cloud.stats.unnamedFolder")
                    }
                    t={t}
                  />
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
  // localStorage-Anteile: synchron und sofort da.
  const local = useMemo(() => {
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
    return { chats, profile, contacts, identity };
  }, []);

  // Die Bilder, Videos und Sprachnachrichten der 1:1-/Gruppen-Chats liegen seit
  // der Trennung im Medien-Speicher (IndexedDB), nicht mehr im
  // `aregoland_msg_*`-Verlauf. Ohne sie zählte ein 5-MB-Foto gar nicht mit und
  // die „Chats"-Zeile war viel zu niedrig. Async nachladen (Cursor über den
  // Medien-Speicher); bis es da ist, steht erst der localStorage-Anteil, dann
  // tickt der Wert einmal auf den vollen hoch. Nur `direct` — die Haus-Medien
  // gehören zur Kachel „Haus", die hier ohnehin nicht mitgezählt wird.
  const [mediaBytes, setMediaBytes] = useState(0);
  useEffect(() => {
    let alive = true;
    sumChatMediaBytes("direct")
      .then((n) => { if (alive) setMediaBytes(n); })
      .catch(() => { /* Datenbank zu — dann eben ohne Medien-Anteil, nicht abstürzen */ });
    return () => { alive = false; };
  }, []);

  const chats = local.chats + mediaBytes;
  const items = {
    chats,
    profile: local.profile,
    contacts: local.contacts,
    total: chats + local.profile + local.contacts + local.identity,
  };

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
