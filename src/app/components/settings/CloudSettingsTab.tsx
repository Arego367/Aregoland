/**
 * CloudSettingsTab — Sub-Seite „Wolke" in den Einstellungen.
 *
 * Sammelt die Wolke-spezifischen Aspekte: Datenspeicher-Anzeige („wo liegen
 * meine Daten"), Foto-Backup und Versions-Retention. Der DSGVO-Export lebt
 * seit Aufgabe 576 hier in der Wolke. Der separate Einstellungs-Eintrag
 * „Backup & Wiederherstellung" ist seit Aufgabe 577f entfernt — das Nest IST
 * das laufende Backup, Wiederherstellen = neues Gerät anmelden (Konto-Rettung
 * über den Willkommens-Flow / `recoverByEudiHash`).
 *
 * 4952g (sheet Wolke-Einstellungen-Fassung2-4952): Structure A like the other
 * settings pages (4936p, 4937l) — group head + ONE card per topic (`Group`/`Row`
 * from `SettingsGroup.tsx`), rows divided by lines, no accordion, no section
 * tiles, no explanation sentences. Order: Wolke-Statistik, Wo liegen deine
 * Daten?, Speicher, Übertragen, Eigene Cloud, Auf Geräten bereinigen,
 * Versionen, the dev-phase notice, Datenexport (DSGVO), Daten löschen.
 */

import type { DeleteAccountResult } from "@/app/auth/account-deletion";
import { useState, useEffect, useId, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import {
  Cloud, Smartphone, AlertTriangle, Check,
  HardDrive, Loader2, MonitorSmartphone, Image as ImageIcon,
  Film, FileText, Info,
} from "lucide-react";
import CloudDeviceBackupTab from "./CloudDeviceBackupTab";
import DataDeletionSection from "./DataDeletionSection";
import OffloadCleanupCard from "./OffloadCleanupCard";
import { CloudOffloadEntryCard, CloudBackupScopeView, CloudRestoreView } from "./CloudOffloadViews";
import GdprExportDialog from "./GdprExportDialog";
import CloudStorageSetupDialogs from "../cloud/CloudStorageSetupDialogs";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import {
  getCloudSettings, setCloudSettings, getCloudStats, listFolders,
  type CloudSettings, type RetentionMode, type CloudStats,
  type CloudStatsCategory, type CloudStatsBucket,
} from "@/app/lib/cloud-api";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import { Group, Row } from "./SettingsGroup";
import { TransferPriorityPills, TransferSpeedGroup } from "./TransferSettingsTab";
import { StorageSettingsGroup, StorageUsedLines, useStorageUsed } from "./StorageLimitTab";
import RadioCardGroup from "../RadioCardGroup";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import ActionRow from "../ActionRow";
import ProgressBar, { type ProgressTone } from "../ProgressBar";
import NumberField from "../NumberField";
import { formatBytes } from "@/app/lib/storage-limit";

type SettingsView = 'main' | 'devices-backup' | 'cloud-scope' | 'cloud-restore';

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

  const [gdprOpen, setGdprOpen] = useState(false);
  // 5121: „Speicher-Pfad wählen" and „Verbundene Anbieter" (from the Wolke menu).
  const [wizardOpen, setWizardOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);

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

          {/* 4937l (sheet App-Einstellungen-Fassung4-4937): SPEICHER and
              ÜBERTRAGEN moved here from the App settings, directly under
              „Wo liegen deine Daten?". 4952g: the Wolke's own Vorrang is the
              row „Hoch- und Herunterladen" of ÜBERTRAGEN (894, 0.36: ab Werk
              hinten — die Wolke lädt von selbst und darf einem Chat-Foto
              weichen); the separate Vorrang card went. */}
          <StorageSettingsGroup />
          <TransferSpeedGroup>
            <Row label={t("settings.transfer.cloudUpDown")}>
              <TransferPriorityPills kind="cloud" ariaLabel={t("settings.transfer.cloudUpDown")} />
            </Row>
          </TransferSpeedGroup>

          {/* Eigene Cloud (578: aus der Nest-Seite hierher verschoben) —
              Auslagern/Zurückholen aus dem eigenen Speicher. */}
          <CloudOffloadEntryCard
            t={t}
            onOpenScope={() => setView('cloud-scope')}
            onOpenRestore={() => setView('cloud-restore')}
            onOpenStoragePath={identity ? () => setWizardOpen(true) : undefined}
            onOpenProviders={identity ? () => setWalletOpen(true) : undefined}
          />
          <CloudStorageSetupDialogs
            wizardOpen={wizardOpen}
            onWizardClose={() => setWizardOpen(false)}
            walletOpen={walletOpen}
            onWalletOpen={() => setWalletOpen(true)}
            onWalletClose={() => setWalletOpen(false)}
          />

          {/* Auf Geräten bereinigen (577d, 578: aus der Nest-Seite hierher
              verschoben) — gibt lokal Platz frei, wenn sicher in der Wolke. */}
          <OffloadCleanupCard t={t} />

          {/* Versionen — die Standardregel. Die drei Regeln stehen als Zeilen
              der Karte (RadioCardGroup `embedded`, keine Karte in der Karte);
              das Zahl-Feld bleibt ein eigenes Eingabefeld. */}
          <Group title={t("cloud.versions.settings.title")}>
            <RadioCardGroup<RetentionMode>
              embedded
              ariaLabel={t("cloud.versions.settings.title")}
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
                <div className="p-3 space-y-2">
                  <label htmlFor={retentionValueId} className="block text-sm font-medium text-fg">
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

            <div className="p-3 space-y-3">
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
          </Group>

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
              Offener, maschinenlesbarer Export nach Art. 20 DSGVO. */}
          <Group title={t('settings.gdprExport')}>
            <ActionRow
              icon={<FileText size={16} aria-hidden="true" />}
              iconTone="accent"
              title={t('settings.gdprExportBtn')}
              actionLabel={t('settings.gdprExportAction')}
              actionAriaLabel={t('settings.gdprExportBtn')}
              onAction={() => setGdprOpen(true)}
            />
          </Group>

          {/* 576a: "Daten löschen", out of the dissolved entry "Datenschutz &
              Sicherheit" — delete profile data / delete account / delete
              locally, here in the Wolke (everything about data). */}
          <DataDeletionSection t={t} onResetAccount={onResetAccount} />

          <GdprExportDialog open={gdprOpen} onClose={() => setGdprOpen(false)} identity={identity} />
        </div>
      </div>
    </div>
  );
}

// 2949s: one byte formatter for the cloud (`formatBytes`, storage-limit.ts) —
// the two copies here differed at MB/TB.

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
      label={`${formatBytes(total)} · ${t("cloud.stats.filesCount", { count: bucket.files })}`}
      segments={STATS_CATEGORIES.map(({ key, labelKey, tone }) => ({
        value: bucket.categories[key].bytes,
        tone,
        label: `${t(labelKey)}: ${formatBytes(bucket.categories[key].bytes)}`,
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
              <span className="font-mono ms-2">{formatBytes(c.bytes)}</span>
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

  const hasFiles = !loading && !error && !!stats && stats.total.files > 0;

  // 4952g: head „Wolke-Statistik", no icon tile, no sentence. „Pro Ordner" no
  // longer folds — the per-folder bars always stand in a row of their own.
  return (
    <Group title={t("cloud.stats.title")}>
      <div className="p-3 space-y-4">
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

        {hasFiles && stats && (
          <>
            <CategoryBar bucket={stats.total} title={t("cloud.stats.totalLabel")} t={t} />
            <CategoryRows bucket={stats.total} t={t} />
          </>
        )}
      </div>

      {hasFiles && stats && stats.folders.length > 0 && (
        <Row label={t("cloud.stats.perFolderTitle")}>
          <div className="space-y-3">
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
        </Row>
      )}
    </Group>
  );
}

function StorageBreakdownSection({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  // 4952g: „Dieses Gerät" carries what „Belegt" counts (files and media + small
  // data, `useStorageUsed`) and, indented, exactly its lines — the old Chats /
  // Profil / Kontakte estimate from localStorage went with it.
  const used = useStorageUsed();

  const targets: { key: string; label: string; icon: typeof HardDrive; tone: string; text: string | null }[] = [
    {
      key: 'thisDevice', label: t('settings.storageTargetThisDevice'), icon: Smartphone, tone: 'text-icon-teal',
      text: used.totalBytes === null ? t('settings.storageLimit.usageUnknown') : formatBytes(used.totalBytes),
    },
    { key: 'otherDevices',   label: t('settings.storageTargetOtherDevices'),   icon: MonitorSmartphone, tone: 'text-fg-muted', text: null },
    { key: 'ownCloud',       label: t('settings.storageTargetOwnCloud'),       icon: HardDrive,        tone: 'text-fg-muted',   text: null },
    { key: 'externalService',label: t('settings.storageTargetExternalService'),icon: Cloud,            tone: 'text-fg-muted',   text: null },
  ];

  return (
    <Group title={t('settings.storageBreakdownTitle')}>
      {targets.map(({ key, label, icon: Icon, tone, text }) => (
        <div key={key} className="p-4 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon size={18} className={tone} aria-hidden="true" />
              <span className="text-sm font-medium">{label}</span>
            </div>
            <span className="text-xs font-mono text-fg-muted">
              {text ?? t('settings.storageTargetComingSoon')}
            </span>
          </div>
          {key === 'thisDevice' && (
            <div className="ps-7 space-y-2">
              <StorageUsedLines used={used} />
            </div>
          )}
        </div>
      ))}
    </Group>
  );
}
