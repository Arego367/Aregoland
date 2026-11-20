/**
 * CloudOffloadViews — „Eigene Cloud (Wolke)": Auslagern/Zurückholen aus dem
 * eigenen Speicher (Aufgabe 578: aus der Nest-Seite in die Wolke-Einstellung
 * verschoben).
 *
 * Drei Teile, die zusammengehören:
 *  - `CloudOffloadEntryCard` — die Gruppe „Eigene Cloud" mit zwei Wegen
 *    (Auslagern-Umfang einstellen / aus der Cloud zurückholen); 4952g: offen,
 *    ohne Untertitel.
 *  - `CloudBackupScopeView` — Vollbild-Unterseite: Master-Schalter, Cloud-Zugang,
 *    „Jetzt sichern" und der Sicherungs-Umfang pro Inhalts-Typ.
 *  - `CloudRestoreView` — Vollbild-Unterseite: nachsehen, was bereitliegt, und
 *    alles zurückholen.
 *
 * Byte-Transfer client-direkt (`cloud-backup-transfer.ts`), Motor in
 * `cloud-backup-engine.ts`. Der Server sieht in keinem Pfad den Inhalt.
 */

import { useState, useEffect } from "react";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import i18n from "@/i18n/i18n";
import {
  Cloud, Check, Loader2, RefreshCcw, HardDrive, AlertTriangle, ShieldCheck,
  Upload, Download, Users, Calendar, BookHeart, LayoutGrid, Globe, Euro, UserCog, Vault, Settings,
  type LucideIcon,
} from "lucide-react";
import CircleOfPeople from "../icons/CircleOfPeople";
import TextField from "../TextField";
import {
  CLOUD_BACKUP_TILES,
  getCloudBackupScope,
  setCloudBackupTile,
  tileOfCategory,
  type CloudBackupScope,
  type CloudBackupTileDef,
  type CloudBackupTileId,
  type CloudBackupTileScope,
} from "@/app/lib/cloud-backup-scope";
import {
  isCloudBackupEnabled, setCloudBackupEnabled,
  listRestorableCategories, runCloudBackup, runCloudRestore,
} from "@/app/lib/cloud-backup-engine";
import { getBackupCloudAccess, setBackupCloudAccess, clearBackupCloudAccess, isBackupCloudAccessKnownToRemovedDevice } from "@/app/lib/cloud-access-sync";
import { isPhotoBackupEnabledPref, setPhotoBackupEnabled } from "@/app/lib/photo-backup-manager";
import { loadIdentity } from "@/app/auth/identity";
import { isCellularAutoUploadAllowed, setCellularAutoUploadAllowed } from "@/app/lib/auto-upload-policy";
import { isOnCellular, subscribeNetworkType } from "@/app/lib/network-type";
import { isBackupTransferAvailable, isBackupTransferNetworkError } from "@/app/lib/cloud-backup-transfer";
import { isNativeHttpAvailable } from "@/app/lib/native/http";
import { isCloudBackupKeyAvailable } from "@/app/lib/cloud-crypto";
import {
  loadCloudBackupStatus, recordCloudBackupRun, CLOUD_BACKUP_STATUS_EVENT,
  type CloudBackupStatus,
} from "@/app/lib/cloud-backup-status";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import HelpLink from "../HelpLink";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import StatusCard from "../StatusCard";
import StorageFailureNotice from "../StorageFailureNotice";
import { CLOUD_BACKUP_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import ActionRow from "../ActionRow";
import SettingRow from "../SettingRow";
import { Group, SwitchRow } from "./SettingsGroup";
import { cloudRestoreAnswer, type CloudRestoreAnswer, type CloudRestoreArea, type CloudRestoreHint } from "@/app/lib/cloud-restore-answer";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

interface SubHeaderProps {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

/**
 * Gruppe „Eigene Cloud" — Auslagern/Zurückholen. Öffnet die beiden
 * Vollbild-Unterseiten über die Eltern-Routing-Callbacks. 4952g (sheet
 * Wolke-Einstellungen-Fassung2-4952): eine offene Gruppe ohne Untertitel.
 *
 * Trägt außerdem den EINEN Schalter „Auch im Mobilfunk hochladen" (939): er gilt
 * für alles, was die App von selbst in die Wolke schiebt — den Sicherungs-Lauf
 * und die Aufnahmen-Sicherung. Er sitzt hier, weil beide in diese Wolke laufen.
 */
export function CloudOffloadEntryCard({
  t, onOpenScope, onOpenRestore, onOpenStoragePath, onOpenProviders,
}: {
  t: TFn;
  onOpenScope: () => void;
  onOpenRestore: () => void;
  /** 5121: „Speicher-Pfad wählen" — moved here from the Wolke menu's top level. */
  onOpenStoragePath?: () => void;
  /** 5121: „Verbundene Anbieter" — moved here from the Wolke menu's top level. */
  onOpenProviders?: () => void;
}) {
  const [allowCellular, setAllowCellular] = useState(() => isCellularAutoUploadAllowed());
  const [onCellular, setOnCellular] = useState(() => isOnCellular());
  // Netz-Wechsel im laufenden Betrieb — die Warn-Zeile soll mitgehen, wenn der
  // Nutzer das WLAN verlässt, ohne dass er die Seite neu öffnen muss.
  useEffect(() => subscribeNetworkType(() => setOnCellular(isOnCellular())), []);
  const handleCellular = (next: boolean) => {
    setAllowCellular(next);
    setCellularAutoUploadAllowed(next);
  };

  return (
    <Group title={t('settings.ownCloudGroupTitle')}>
      <ActionRow
        icon={<RefreshCcw size={16} aria-hidden="true" />}
        iconTone="accent"
        title={t('settings.cloudSyncEntryTitle')}
        actionLabel={t('settings.backupOpenAction')}
        actionAriaLabel={t('settings.cloudSyncEntryTitle')}
        onAction={onOpenScope}
      />
      <ActionRow
        icon={<Cloud size={16} aria-hidden="true" />}
        iconTone="accent"
        title={t('settings.cloudRestoreEntryTitle')}
        actionLabel={t('settings.backupOpenAction')}
        actionAriaLabel={t('settings.cloudRestoreEntryTitle')}
        onAction={onOpenRestore}
      />
      {onOpenStoragePath && (
        <ActionRow
          icon={<Cloud size={16} aria-hidden="true" />}
          iconTone="accent"
          title={t('cloud.firstSetup.menuEntry')}
          actionLabel={t('settings.backupOpenAction')}
          actionAriaLabel={t('cloud.firstSetup.menuEntry')}
          onAction={onOpenStoragePath}
        />
      )}
      {onOpenProviders && (
        <ActionRow
          icon={<Settings size={16} aria-hidden="true" />}
          iconTone="accent"
          title={t('cloud.providers.walletTitle')}
          actionLabel={t('settings.backupOpenAction')}
          actionAriaLabel={t('cloud.providers.walletTitle')}
          onAction={onOpenProviders}
        />
      )}
      {/* 939 — Standard ist WLAN; Mobilfunk schaltet der Nutzer selbst dazu.
          Warn-Zeile in derselben Zeile, sobald wirklich Mobilfunk erkannt ist. */}
      <SwitchRow
        label={t('settings.autoUploadCellular')}
        checked={allowCellular}
        onChange={handleCellular}
      >
        {onCellular && !allowCellular && (
          <NoticeBox tone="warning">{t('settings.autoUploadCellularDetected')}</NoticeBox>
        )}
      </SwitchRow>
    </Group>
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
  // Kein Ansage-Rahmen: steht beim Öffnen schon da (Plattform-Prüfung, kein Abo); nach Fehlern trägt ihn die Aufrufstelle.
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
  const [backupState, setBackupState] = useState<'idle' | 'running' | 'done' | 'nothing' | 'partial' | 'failed' | 'cors'>('idle');
  const [backupCount, setBackupCount] = useState(0);
  const [backupFailedCount, setBackupFailedCount] = useState(0);
  // 1772: Wie die Läufe DIESES Geräts ausgegangen sind — auch die selbsttätigen,
  // von denen niemand etwas sieht. Steht, bis ein vollständiger Lauf es auflöst.
  // 3835ai: the status is read by the core's cards module — until it stands, nothing recorded shows.
  const [backupStatus, setBackupStatus] = useState<CloudBackupStatus>(() => (cardsReady() ? loadCloudBackupStatus() : { lastCompleteAt: null, trouble: null, toldAt: null }));
  useEffect(() => {
    let alive = true;
    const handler = () => setBackupStatus(loadCloudBackupStatus());
    if (!cardsReady()) void whenCards().then(() => { if (alive) handler(); });
    window.addEventListener(CLOUD_BACKUP_STATUS_EVENT, handler);
    return () => { alive = false; window.removeEventListener(CLOUD_BACKUP_STATUS_EVENT, handler); };
  }, []);

  // 2949s: both can change while the page is open — the access arrives from
  // another own device (cloud_access pot), the account anchor after a pairing.
  // Read once, the switch stayed greyed out until the page was left.
  const [keyReady, setKeyReady] = useState(() => isCloudBackupKeyAvailable());
  const [accessKnownToRemoved, setAccessKnownToRemoved] = useState(() => isBackupCloudAccessKnownToRemovedDevice());
  // 2949s: photo backup has had no switch since its card left (10.15) — an
  // account that turned it on earlier kept it on for good. The way out stands
  // here, only while it is on (or was on when the page opened).
  const ownId = useState(() => loadIdentity())[0];
  const [photoBackupOn, setPhotoBackupOn] = useState(() => !!ownId && isPhotoBackupEnabledPref(ownId.deviceId));
  const [showPhotoBackup] = useState(() => !!ownId && isPhotoBackupEnabledPref(ownId.deviceId));
  const togglePhotoBackup = async (next: boolean) => {
    if (!ownId) return;
    setPhotoBackupOn(next);
    const r = await setPhotoBackupEnabled(ownId, next);
    if (!r.ok) setPhotoBackupOn(isPhotoBackupEnabledPref(ownId.deviceId));
  };
  useEffect(() => {
    const refresh = () => {
      setHasAccess(!!getBackupCloudAccess());
      setKeyReady(isCloudBackupKeyAvailable());
      setAccessKnownToRemoved(isBackupCloudAccessKnownToRemovedDevice());
    };
    window.addEventListener('aregoland-backup-cloud-access-updated', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('aregoland-backup-cloud-access-updated', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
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
      recordCloudBackupRun(res, Date.now());
      // Die großen Sachen zählen mit: ein Lauf, der nur Fotos gesichert hat, darf
      // nicht „nichts gesichert" melden.
      const saved = res.uploaded.length + res.binary.uploaded;
      if (!res.ran || (res.failed.length && !saved)) {
        const corsLikely = !isNativeHttpAvailable() && res.failed.some(f => isBackupTransferNetworkError(f.error));
        setBackupState(corsLikely ? 'cors' : 'failed');
        return;
      }
      setBackupCount(saved);
      // Teil-Erfolg ehrlich benennen: einzelne Elemente scheitern pro Stück (ein
      // kaputtes Foto), der Rest liegt sicher — und der nächste Lauf holt die
      // Fehlenden nach, weil ihr Zustand nur bei Erfolg geschrieben wird.
      if (res.failed.length) { setBackupFailedCount(res.failed.length); setBackupState('partial'); return; }
      setBackupState(saved ? 'done' : 'nothing');
    } catch (err) {
      recordCloudBackupRun({ thrown: err }, Date.now());
      setBackupState(!isNativeHttpAvailable() && isBackupTransferNetworkError(err) ? 'cors' : 'failed');
    }
  };

  return (
    <div className="space-y-4">
      {/* 2949t: Zugang, Auswahl und die Buchhaltung der Läufe liegen im
          Schlüssel-Speicher — nimmt er sie nicht an, steht das hier, wo
          gesichert wird (0.1.13), statt dass jeder Lauf still von vorn lädt. */}
      <StorageFailureNotice
        keys={CLOUD_BACKUP_STORAGE_KEYS}
        title={t('settings.cloudBackupStorageFullTitle')}
        fullBody={t('settings.cloudBackupStorageFullBody')}
      />
      {/* 1772: Kommt die Sicherung nicht (ganz) an — auch die selbsttätige, von
          der niemand etwas sieht —, steht das OBEN auf der Seite, mit Grund: dort
          landet, wer dem Hinweis folgt, wie bei der Geräte-Seite (0.1.13). Ein
          Zustand, der im Hintergrund entsteht, darum im Ansage-Bereich, der
          vorher schon dasteht (0.1.64). */}
      <LiveRegion tone="polite">
        {backupStatus.trouble && (
          <StatusCard
            tone={backupStatus.trouble.outcome === 'failed' ? 'danger' : 'warning'}
            icon={<AlertTriangle size={20} aria-hidden="true" />}
            title={t(backupStatus.trouble.outcome === 'failed' ? 'settings.cloudSyncTroubleFailedTitle' : 'settings.cloudSyncTroublePartialTitle')}
            description={
              backupStatus.trouble.cause === 'unreachable'
                ? t(isNativeHttpAvailable() ? 'settings.cloudSyncTroubleUnreachableNative' : 'settings.cloudSyncTroubleUnreachable')
                : backupStatus.trouble.cause === 'denied'
                  ? t('settings.cloudSyncTroubleDenied')
                  : backupStatus.trouble.cause === 'clock'
                    ? t('settings.cloudSyncTroubleClock')
                    : t('settings.cloudSyncTroubleOther', { count: backupStatus.trouble.failedCount })
            }
          />
        )}
      </LiveRegion>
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
        {showPhotoBackup && (
          <SettingRow
            title={t('settings.photoBackupLegacyTitle')}
            description={t('settings.photoBackupLegacyDesc')}
            checked={photoBackupOn}
            onChange={(next) => { void togglePhotoBackup(next); }}
          />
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
            {/* 2949s: the access is older than the last device removal — the
                removed device still knows it, and only the provider can
                replace it (cloud-access-sync.ts). */}
            {accessKnownToRemoved && (
              <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
                {t('settings.cloudSyncAccessKnownToRemoved')}
              </NoticeBox>
            )}
            <Button variant="ghost" block onClick={handleClearAccess}>{t('settings.cloudSyncAccessClear')}</Button>
          </div>
        ) : showAccessForm ? (
          <div className="space-y-2">
            {/* Eingabefeld-Baustein (0.1.37) — Beschriftung und Hülle gehören
                ihm; der geheime Schlüssel läuft über die Passwort-Form mit
                Augen-Schalter statt eines nackten `type="password"`. */}
            {([
              ['cloudSyncFieldEndpoint', endpoint, setEndpoint, 'https://…'],
              ['cloudSyncFieldRegion', region, setRegion, 'us-east-1'],
              ['cloudSyncFieldBucket', bucket, setBucket, ''],
              ['cloudSyncFieldAccessKey', accessKey, setAccessKey, ''],
            ] as const).map(([k, val, set, ph]) => (
              <TextField
                key={k}
                label={t(`settings.${k}`)}
                value={val}
                onChange={set}
                placeholder={ph || undefined}
                spellCheck={false}
                size="sm"
              />
            ))}
            <TextField
              form="password"
              label={t('settings.cloudSyncFieldSecretKey')}
              value={secretKey}
              onChange={setSecretKey}
              autoComplete="off"
              size="sm"
            />
            <Button block onClick={handleSaveAccess} disabled={!endpoint.trim() || !bucket.trim() || !accessKey.trim() || !secretKey.trim()}>
              {t('settings.cloudSyncSaveAccess')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" block onClick={() => setShowAccessForm(true)}>{t('settings.cloudSyncSaveAccess')}</Button>
        )}
        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
        <LiveRegion tone="polite">
          {accessSaved && <p className="text-xs text-accent">{t('settings.cloudSyncAccessSaved')}</p>}
        </LiveRegion>
      </SettingsCard>

      <SettingsCard className="space-y-3">
        {backupStatus.lastCompleteAt !== null ? (
          <p className="text-xs text-fg-muted">
            {t('settings.cloudSyncLastComplete', {
              date: new Date(backupStatus.lastCompleteAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
            })}
          </p>
        ) : backupStatus.trouble && (
          <p className="text-xs text-fg-muted">{t('settings.cloudSyncNeverComplete')}</p>
        )}
        <Button block onClick={handleBackupNow} disabled={!ready || backupState === 'running'}>
          {backupState === 'running'
            ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {t('settings.cloudSyncBackingUp')}</>
            : <><Upload size={18} aria-hidden="true" /> {t('settings.cloudSyncBackupNow')}</>}
        </Button>
        {/* Ansage-Bereiche stehen vorher schon da (0.1.64), je einer pro Ton:
            sonst bleibt das Ergebnis der Sicherung beim Erscheinen stumm. */}
        <LiveRegion tone="polite">
          {backupState === 'done' && <p className="text-xs text-accent">{t('settings.cloudSyncBackupDone', { count: backupCount })}</p>}
          {backupState === 'nothing' && <p className="text-xs text-fg-muted">{t('settings.cloudSyncBackupNothing')}</p>}
          {backupState === 'partial' && <p className="text-xs text-warning">{t('settings.cloudSyncBackupPartial', { count: backupCount, failed: backupFailedCount })}</p>}
        </LiveRegion>
        <LiveRegion tone="assertive">
          {backupState === 'failed' && <p className="text-xs text-danger">{t('settings.cloudSyncBackupFailed')}</p>}
          {backupState === 'cors' && (
            <div className="space-y-1.5">
              <p className="text-xs text-danger">{t('settings.cloudSyncBackupCorsFailed')}</p>
              <CorsGuideNotice t={t} />
            </div>
          )}
        </LiveRegion>
      </SettingsCard>
    </div>
  );
}

/**
 * Icon + Farbe je Kachel — dieselbe Sprache wie auf dem Startbildschirm, damit
 * die Zeile „Menschen" hier so aussieht wie die Kachel „Menschen" dort.
 * „Mein Konto" ist keine Startbildschirm-Kachel und bekommt darum hier seinen
 * eigenen Eintrag.
 */
const SCOPE_TILE_META: Record<CloudBackupTileId, { icon: LucideIcon; tone: SectionTileTone }> = {
  account: { icon: UserCog, tone: 'blue' },
  menschen: { icon: Users, tone: 'pink' },
  calendar: { icon: Calendar, tone: 'amber' },
  kreis: { icon: CircleOfPeople, tone: 'violet' },
  diary: { icon: BookHeart, tone: 'teal' },
  community: { icon: LayoutGrid, tone: 'indigo' },
  world: { icon: Globe, tone: 'cyan' },
  money: { icon: Euro, tone: 'green' },
  cloud: { icon: Cloud, tone: 'blue' },
  passwords: { icon: Vault, tone: 'indigo' },
};

/**
 * Eine Kachel-Zeile im Sicherungs-Umfang (Struktur A: aufklappbare Karte).
 *
 * Zugeklappt sind NULL Schalter zu sehen, nur Icon + Name. Das ist der Grund
 * für die Klappe: mit Richtung (Sichern/Zurückholen) und Inhalt (Fotos/Sprache)
 * hat eine Kachel bis zu vier Schalter — als flache Liste wären das über dreißig
 * auf einem Bildschirm.
 */
function ScopeTileCard({
  tile, scope, isOpen, onToggle, onChange, t,
}: {
  tile: CloudBackupTileDef;
  scope: CloudBackupTileScope;
  isOpen: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<CloudBackupTileScope>) => void;
  t: TFn;
}) {
  const label = t(`settings.${tile.labelKey}`);
  const meta = SCOPE_TILE_META[tile.id];
  // Weder hoch noch runter: dann sagen die Medien-Schalter nichts mehr aus.
  const anyDirection = scope.backup || scope.load;
  return (
    <CollapsibleSection
      variant="card"
      title={label}
      leading={<SectionTile icon={meta.icon} tone={meta.tone} />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t(`settings.${tile.descKey}`)}</p>
        <SettingRow
          title={t('settings.cloudScopeBackup')}
          description={t('settings.cloudScopeBackupHint')}
          checked={scope.backup}
          onChange={(next) => onChange({ backup: next })}
        />
        <SettingRow
          title={t('settings.cloudScopeLoad')}
          description={t('settings.cloudScopeLoadHint')}
          checked={scope.load}
          onChange={(next) => onChange({ load: next })}
        />
        {(tile.hasPhotos || tile.hasVoice) && (
          <div className={`space-y-3 ${anyDirection ? '' : 'opacity-60'}`}>
            {tile.sizeHintKey && (
              <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
                {t(`settings.${tile.sizeHintKey}`)}
              </NoticeBox>
            )}
            {tile.hasPhotos && (
              <SettingRow
                title={t('settings.cloudScopePhotos')}
                description={t('settings.cloudScopePhotosHint')}
                checked={scope.photos}
                disabled={!anyDirection}
                onChange={(next) => onChange({ photos: next })}
              />
            )}
            {tile.hasVoice && (
              <SettingRow
                title={t('settings.cloudScopeVoice')}
                description={t('settings.cloudScopeVoiceHint')}
                checked={scope.voice}
                disabled={!anyDirection}
                onChange={(next) => onChange({ voice: next })}
              />
            )}
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
}

export function CloudBackupScopeView({ onBack, t, ...sub }: { onBack: () => void; t: TFn } & SubHeaderProps) {
  // 3835ai: the choice is read by the core's cards module; the tiles appear once it stands.
  const [scope, setScope] = useState<CloudBackupScope | null>(() => (cardsReady() ? getCloudBackupScope() : null));
  useEffect(() => {
    if (scope) return;
    let alive = true;
    void whenCards().then(() => { if (alive) setScope(getCloudBackupScope()); });
    return () => { alive = false; };
  }, [scope]);
  const [openTile, setOpenTile] = useState<CloudBackupTileId | null>(null);
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.cloudSyncEntryTitle')}
        onBack={onBack}
        onOpenProfile={sub.onOpenProfile}
        onOpenQRCode={sub.onOpenQRCode}
        onOpenSettings={sub.onOpenSettings}
        onOpenHelp={sub.onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.cloudScopeIntro')}</p>

          <CloudSyncControls t={t} />

          <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 pt-2">{t('settings.cloudScopeTitle')}</h3>

          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t('settings.cloudScopeLossWarning')}</NoticeBox>
          <NoticeBox tone="info" icon={<ShieldCheck size={14} aria-hidden="true" />}>{t('settings.cloudScopeAlwaysIdentity')}</NoticeBox>

          <div className="space-y-3">
            {scope && CLOUD_BACKUP_TILES.map(tile => (
              <ScopeTileCard
                key={tile.id}
                tile={tile}
                scope={scope[tile.id]}
                isOpen={openTile === tile.id}
                onToggle={() => setOpenTile(openTile === tile.id ? null : tile.id)}
                onChange={(patch) => setScope(setCloudBackupTile(tile.id, patch))}
                t={t}
              />
            ))}
          </div>

          {/* Die Datenschutz-Erklaerung („alles wird vorher auf diesem Geraet
              verschluesselt") stand hier als dauerhafte Box. Sie steht jetzt in
              der Anleitung; der Hilfe-Verweis zeigt darauf (0.1.12/0.1.34). Der
              Verlust-Hinweis und „dein Konto wird immer mitgesichert" bleiben
              oben: beides gilt gerade fuer diese Einstellung. */}
          <HelpLink
            file="10 Wolke Bedienung.md"
            section="Verschlüsselung"
            label={t('settings.cloudScopeHelpLink')}
            onOpenHelp={sub.onOpenHelp}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Inhalts-Typ (Kategorie aus dem Cloud-Pfad) → Anzeige-Label. In der Cloud liegt
 * ein Paket je Kategorie; dem Nutzer zeigen wir die KACHEL, zu der es gehört —
 * „Menschen", nicht „chats".
 */
function restoreCategoryLabel(t: (k: string) => string, contentType: string): string {
  if (contentType === 'account') return t('settings.cloudScopeAlwaysIdentity');
  const tile = tileOfCategory(contentType);
  return tile ? t(`settings.${tile.labelKey}`) : contentType;
}

/**
 * Aus der eigenen Cloud zurückholen (Aufgabe 486c). Der Konto-Anker kommt aus
 * dem Ausweis (EUDI-Wiederherstellung); der Entschlüsselungs-Schlüssel kommt
 * aus dem Konto-Geheimnis, das nur gekoppelte Geräte haben (account-secret.ts,
 * 662 — nicht mehr aus dem server-bekannten Hash). Hier wird nachgesehen, was
 * bereitliegt, und alles geladen.
 */
export function CloudRestoreView({ onBack, t, ...sub }: { onBack: () => void; t: TFn } & SubHeaderProps) {
  const [scanning, setScanning] = useState(false);
  const [available, setAvailable] = useState<{ contentType: string; updatedAt: string }[] | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [done, setDone] = useState(false);
  // ONE state for the failure line and its CORS guide: the guide cannot exist
  // without its text, and the text cannot claim CORS without the guide (1754ai).
  const [failure, setFailure] = useState<'' | 'failed' | 'cors'>('');
  // 1754: a run that gave less than lay there. Stays until the next press.
  const [answer, setAnswer] = useState<CloudRestoreAnswer | null>(null);
  // What came back is only live after a reload — leaving without one would let
  // the running app write its old state over it.
  const leave = answer?.reload ? () => window.location.reload() : onBack;

  const handleScan = async () => {
    setScanning(true);
    setFailure('');
    try {
      const items = await listRestorableCategories();
      setAvailable(items.map(i => ({ contentType: i.contentType, updatedAt: i.updatedAt })));
    } catch (err) {
      setFailure(!isNativeHttpAvailable() && isBackupTransferNetworkError(err) ? 'cors' : 'failed');
    } finally {
      setScanning(false);
    }
  };
  const handleRestore = async () => {
    setRestoring(true);
    setFailure('');
    setAnswer(null);
    try {
      const res = await runCloudRestore(undefined, { respectScope: false, force: true });
      // Die großen Sachen zählen mit: ein Lauf, der nur Fotos zurückgeholt hat,
      // ist kein Fehlschlag.
      const outcome = cloudRestoreAnswer(res);
      const transferBlocked = !isNativeHttpAvailable() && res.failed.some(f => isBackupTransferNetworkError(f.error));
      if (outcome.kind === 'failed') {
        setFailure(transferBlocked ? 'cors' : 'failed');
        return;
      }
      // 1754: less came back than lay there — say what, instead of green done.
      // A specific cause lifts the run out of `failed`; a blocked transfer next to
      // it still gets its setup guide under the button, not only „try again later".
      if (outcome.kind === 'partial') {
        if (transferBlocked) setFailure('cors');
        setAnswer(outcome);
        return;
      }
      setDone(true);
      setTimeout(() => window.location.reload(), 2000);
    } catch (err) {
      setFailure(!isNativeHttpAvailable() && isBackupTransferNetworkError(err) ? 'cors' : 'failed');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.cloudRestoreEntryTitle')}
        onBack={leave}
        onOpenProfile={sub.onOpenProfile}
        onOpenQRCode={sub.onOpenQRCode}
        onOpenSettings={sub.onOpenSettings}
        onOpenHelp={sub.onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t('settings.cloudRestoreIntro')}</p>
          <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t('settings.cloudRestoreAnchorWarning')}</NoticeBox>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): „Wiederhergestellt" kommt erst
              nach dem Knopfdruck und bliebe sonst stumm. */}
          <LiveRegion tone="polite">
            {done && <StatusCard tone="accent" icon={<Check size={24} aria-hidden="true" />} title={t('settings.cloudRestoreDone')} />}
          </LiveRegion>
          {!done && (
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
                          <span className="text-xs text-fg-muted">{new Date(item.updatedAt).toLocaleDateString(i18n.language)}</span>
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
              {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
              <LiveRegion tone="assertive">
                {failure && (
                  <div className="space-y-1.5">
                    <p className="text-xs text-danger text-center">{t(failure === 'cors' ? 'settings.cloudRestoreCorsFailed' : 'settings.cloudRestoreFailed')}</p>
                    {failure === 'cors' && <CorsGuideNotice t={t} />}
                  </div>
                )}
              </LiveRegion>
            </>
          )}
          {/* 1754: the answer to a run that gave less than lay there. Its region
              stands before the answer does (0.1.64), at the end of the column. */}
          <LiveRegion tone="polite">
            {answer && <CloudRestoreAnswerNotice t={t} answer={answer} />}
          </LiveRegion>
        </div>
      </div>
    </div>
  );
}

const RESTORE_HINT_KEY: Record<CloudRestoreHint, string> = {
  unknown: 'settings.cloudRestoreHintUnknown',
  olderApp: 'settings.cloudRestoreHintOlderApp',
  storageFull: 'settings.cloudRestoreHintStorageFull',
  notUsable: 'settings.cloudRestoreHintNotUsable',
  olderThanBefore: 'settings.cloudRestoreHintOlderThanBefore',
};

/** Our own label for an area — never the name from the cloud path (1754). */
function restoreAreaLabel(t: TFn, area: Exclude<CloudRestoreArea, 'unknown'>): string {
  const tile = CLOUD_BACKUP_TILES.find(x => x.id === area);
  return tile ? t(`settings.${tile.labelKey}`) : '';
}

/**
 * „Nicht alles ist zurückgekommen" (1754): which area came back incomplete or at
 * an earlier stand, what the user can do about it, and — if anything was written —
 * the reload that makes it live. The restore button stays above it for the next try.
 */
function CloudRestoreAnswerNotice({ t, answer }: { t: TFn; answer: CloudRestoreAnswer }) {
  return (
    <div className="space-y-3">
      <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>
        <div className="space-y-2">
          <p className="font-semibold">{t('settings.cloudRestorePartialTitle')}</p>
          <ul className="list-disc pl-4 space-y-0.5">
            {answer.lines.map(line => (
              <li key={line.area}>
                {line.area === 'unknown'
                  ? t('settings.cloudRestorePartialUnknown')
                  : t(line.got === 'earlier' ? 'settings.cloudRestorePartialEarlier' : 'settings.cloudRestorePartialNothing',
                      { area: restoreAreaLabel(t, line.area) })}
              </li>
            ))}
          </ul>
          {answer.hints.map(hint => <p key={hint}>{t(RESTORE_HINT_KEY[hint])}</p>)}
          {answer.reload && <p>{t('settings.cloudRestorePartialReloadHint')}</p>}
        </div>
      </NoticeBox>
      {answer.reload && (
        <Button variant="secondary" block onClick={() => window.location.reload()}>
          <RefreshCcw size={18} aria-hidden="true" /> {t('settings.cloudRestoreReloadBtn')}
        </Button>
      )}
    </div>
  );
}
