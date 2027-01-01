/**
 * Aregoland — Wolke-Hauptscreen (Aufgabe 1222c, Card 10.x Phase 1)
 *
 * Funktionaler Listen-Modus für die Nutzer-Wolke. Navigation wie klassisches
 * Dateisystem: Breadcrumb oben, Ordner-/Datei-Liste in der Mitte, Plus-Knopf
 * für Neu-Anlegen (Ordner / Datei-Upload), Mehr-Menü pro Eintrag (umbenennen,
 * verschieben, herunterladen, löschen).
 *
 * E2E: Datei-Upload und -Download laufen durch `cloud-crypto.ts` — der
 * Speicher-Anbieter sieht nur verschlüsselten Daten-Brei. Schlüssel-Architektur
 * siehe Modul.
 *
 * EAA-Konformität: aria-Labels auf allen interaktiven Elementen, Focus-Ringe,
 * 44 px Touch-Ziele, Tastatur-Navigation (Pfeil hoch/runter in der Liste,
 * Enter öffnet, Esc schließt Dialoge), Kontrast WCAG-AA gegen den Bestand.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isOwnKey } from '@/app/lib/own-key';
import { useTranslation } from "@/i18n/react";
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
  ConfirmDialog,
} from '@/app/components/ui/AppDialog';
import AppMenu, { AppMenuDotsButton, type AppMenuAction } from './AppMenu';
import {
  ArrowLeft, Bookmark, Cloud, Folder, FileText,
  AlertCircle, Pencil, Trash2, Download,
  FolderInput, ChevronRight, Loader2, X, Clock, Send, Filter,
  LayoutGrid, List as ListIcon, Video as VideoIcon,
  Undo2, History,
  Tag as TagIcon, PackageOpen, Server, MonitorSmartphone, Smartphone,
  LifeBuoy,
} from 'lucide-react';
import FileVersionsSheet, { type VersionEntry } from '@/app/components/FileVersionsSheet';
import FileTagsSheet from '@/app/components/FileTagsSheet';
import FolderOffloadSheet from '@/app/components/FolderOffloadSheet';
import { type OffloadFilter } from '@/app/lib/cloud-offload';
import AppHeader, { FLUSH_EDGE, SCREEN_BODY_TOP, SCREEN_EDGE } from "@/app/components/AppHeader";
import ColumnFrame, { type ColumnLevel } from "@/app/components/ColumnFrame";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import LiveRegion from "@/app/components/LiveRegion";
import FileSaveResult from '@/app/components/FileSaveResult';
import { useFileSaves } from '@/app/lib/save-file';
import InlineError from "@/app/components/InlineError";
import { CLOUD_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import Breadcrumb from '@/app/components/Breadcrumb';
import Button from '@/app/components/Button';
import TextField from '@/app/components/TextField';
import { loadIdentity, getSigningKey, getOwnCloudDeviceMode } from '@/app/auth/identity';
import { keepLocalCopy, uploadErrorText, uploadFileToCloudFolder, loadCloudFileBlob } from '@/app/lib/cloud-file-io';
import PhoneGalleryView from '@/app/components/PhoneGalleryView';
import CloudPlaceDialog from '@/app/components/CloudPlaceDialog';
import { isDeviceGalleryAvailable } from '@/app/lib/native/device-gallery-bridge';
import { requestSendToChat } from '@/app/lib/send-to-chat-request';
import { showAppToast } from '@/app/lib/app-toast';
import {
  listFolders, listFiles, createFolder, renameFolder, moveFolder, deleteFolder,
  deleteFile, uploadBlobWithChain,
  discardUploadedObjects,
  CloudFolderDeleteIncompleteError, MAX_CLOUD_FOLDER_DEPTH,
  getFolderProviderChain, setFolderProviderChain, testCloudProviderConnection,
  getFolderOffloadFilter, setFolderOffloadFilter,
  setFolderBookmarkMode, createFileBookmark,
  setUserFileDeletableAfter,
  listTrashFiles, restoreFile, purgeFile, emptyTrash,
  getFileVersions, getFileVersionUploadUrl, commitFileVersion,
  restoreFileVersion, deleteFileVersion, setFileRetention,
  setFileTags,
  type CloudFolder, type CloudFile, type FileVersionsResponse, type RetentionMode,
} from '@/app/lib/cloud-api';
import {
  listProviderAccounts, type CloudProviderAccount,
} from '@/app/lib/cloud-provider-api';
// 548f: Der Cross-Owner-Lösch-Antrag (Patient → Absender-Haus) ist ein Haus-Index-
// Record und wandert P2P über die Haus-Sync, kein Server mehr.
import { goneInHouse } from '@/app/lib/house-file-gone';
import { createSpaceCloudFileDeleteRequest, ownDeleteRequests, type SpaceCloudFileDeleteRequest } from '@/app/lib/space-cloud-api';
import { CLOUD_INDEX_ACCOUNT_EVENTS, readRecord, type CloudIndexFolderRecord } from '@/app/lib/cloud-index-sync';
import { useCloudIndexLive } from '@/app/hooks/use-cloud-index-live';
import { encryptForUpload, plaintextSizeFromEncrypted } from '@/app/lib/cloud-crypto';
import { plaintextSizeFromPwcv1 } from '@/app/lib/cross-owner-crypto';
import {
  dropCachedFile,
} from '@/app/lib/cloud-file-cache';
// 851 Stufe 2 — Spiegelbild-Vorschau (Cards 0.16 + 0.1.30 + 10.20).
import { getPreview, dropPreview } from '@/app/lib/cloud-preview-store';
import { uploadPreviewCompanion, fetchPreviewCompanion } from '@/app/lib/cloud-preview';
import {
  broadcastCloudFileAdded, broadcastCloudFileRemoved,
  CLOUD_FILE_ADDED_EVENT, CLOUD_FILE_REMOVED_EVENT,
} from '@/app/lib/cloud-file-sync';
import {
  ProviderChainSheet, type ProviderChainEntry, type WalletAccountSummary,
} from '@/app/components/ProviderChainSheet';
import { CloudProviderSettingsSheet } from '@/app/components/CloudProviderSettingsSheet';
import {
  CloudFolderGalleryView, galleryAutoLoadsFull, type GalleryFileItem,
} from '@/app/components/CloudFolderGalleryView';
import {
  type CloudFolderMode, resolveFolderMode, saveFolderModeOverride, topFolderBookmarkMode,
} from '@/app/lib/cloud-folder-mode';
// 598k: Das Nest lebt jetzt in der Wolke, nicht mehr unter Einstellungen — die
// Kopplung („Nest hinzufügen") steckt im „+"-Menü, die Nest-Verwaltung (Geräte,
// Abgleich, Bereichs-Verteilung) hinter einem ordner-ähnlichen Eintrag auf der
// Wolke-Wurzel. Beide Stellen wurden aus den Wolke-Einstellungen hierher verlegt.
import CloudDeviceBackupTab from '@/app/components/settings/CloudDeviceBackupTab';
import AddNestCard from '@/app/components/settings/AddNestCard';
// 4225w: the Nest card on the root and the Nest page.
import NestPage, { NestRootCard } from '@/app/components/cloud/NestPage';
import NestAreaPage, { NestAreaRows, type NestByteArea } from '@/app/components/cloud/NestAreaPage';
import CloudAddPage from '@/app/components/cloud/CloudAddPage';
import NestInviteGuestView from '@/app/components/cloud/NestInviteGuestView';
import AddEntryButton from '@/app/components/AddEntryButton';
import ListRow from '@/app/components/ListRow';
import SettingsCard from '@/app/components/SettingsCard';
import { Group } from '@/app/components/settings/SettingsGroup';
import { NestRecoveryCard } from '@/app/components/settings/NestSection';
import { nestToOpenOnTap } from '@/app/lib/nest/nest-attention-notice';
import { getNestByteTransport, NEST_ENDPOINTS_CHANGED_EVENT, NEST_ENDPOINTS_SYNCED_EVENT, NEST_STAND_INS_EVENT, type NestDeviceEndpoint } from '@/app/lib/nest/nest-byte-transport';
import { isTauri } from '@/app/lib/tauri-bridge';
import { formatBytes } from "@/app/lib/storage-limit";
import { cloudSubBack, type CloudSubPage } from "@/app/lib/screen-trail";
import NoticeBox from "./NoticeBox";

interface CloudScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  /** 4953f: the gear on the Wolke top level — Einstellungen › Wolke. */
  onOpenCloudSettings: () => void;
  onOpenHelp?: () => void;
  // 607d: Deep-Link — die Wolke direkt auf der Geräte-Verwaltung („Geräte &
  // Sicherung", nestView='home') öffnen. Genutzt vom „Geräte"-Eintrag in Mein
  // Konto, damit es nur EINE Geräte-Liste gibt (zweite Tür, kein zweiter Screen).
  initialNestView?: 'home' | null;
  onInitialNestViewConsumed?: () => void;
  /**
   * 5561: a tapped Nest notice — open that Nest's page (`nestId` = its key in
   * the hidden set: device id or `url:<address>`) and scroll to its box
   * `[data-nest-attention]`. `null` id or an unknown Nest = the Wolke itself.
   */
  nestDeepLink?: { nestId: string | null; nonce: number } | null;
  onNestDeepLinkConsumed?: () => void;
  /** 6878: open this folder of the own cloud (the answer to a delete request was tapped). */
  folderLink?: { folderId: string; nonce: number } | null;
  onFolderLinkConsumed?: () => void;
  /** 5927m: a Nest code typed in „Gerät verbinden“ — open „Nest hinzufügen“ with it and connect. */
  nestPairRequest?: { code: string; nonce: number } | null;
  onNestPairRequestConsumed?: () => void;
}

/** 5561: how long the Nest page may take to show its box after a notice tap (the Nest is asked first). */
const NEST_BOX_WAIT_MS = 15_000;

interface BreadcrumbEntry {
  id: string | null;
  name: string;
}

type EntryKind = 'folder' | 'file';

interface ListEntry {
  kind: EntryKind;
  id: string;
  name: string;
  size?: number;
  mime?: string;
  /** 1224c: bei Folder-Eintrag — Lesezeichen-Modus an? */
  bookmarkMode?: boolean;
  /** 1224c: bei File-Eintrag — externe Share-URL (Lesezeichen-Modus). */
  externalUrl?: string | null;
  /** 1226b: Erstell-Zeitstempel (ISO). */
  createdAt?: string;
  /** 1226b: Lösch-Kennzeichen — Datei darf ab Datum X gelöscht werden. */
  deletableAfter?: string | null;
  /** 1226b: Cross-Owner-Kopie — Herkunft (Haus-ID + Anzeigename + Empfangs-Zeit). */
  sourceSpaceId?: string | null;
  sourceSpaceName?: string | null;
  /** 6878: this person's newest delete request to that house, with its answer. */
  deleteRequest?: SpaceCloudFileDeleteRequest | null;
  receivedAt?: string | null;
  /** 1253: Freie Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
}

// 2949s: one byte formatter for the cloud (`formatBytes`, storage-limit.ts).

// 1226b: Datum aus ISO-String in alltagsdeutsch — „erstellt am 18.05.2026".
// Bei ungültigem Input gibt's leeren String, der Caller blendet die Zeile aus.
function formatDateDe(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
}

/** Unix ms (or an ISO string from old records) → ISO; undefined when unusable. */
function msToIso(value: number | string | null | undefined): string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : undefined;
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return value;
  return undefined;
}

type TFn = ReturnType<typeof useTranslation>['t'];

/** Only http(s) addresses open as bookmarks (366o). */
function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/** User text for a refused folder create/move (2949: these codes are produced in cloud-api now). */
function folderTreeErrorText(err: unknown, fallback: string, t: TFn): string {
  const msg = err instanceof Error ? err.message : fallback;
  if (msg === 'max_depth_exceeded') return t('cloud.maxDepthExceeded', { max: MAX_CLOUD_FOLDER_DEPTH });
  if (msg === 'move_cycle') return t('cloud.moveIntoItself');
  return msg;
}

// Tag-genauer Vergleich, ob der Lösch-Termin schon erreicht ist.
function isDeletableNow(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t <= Date.now();
}

/**
 * 6878: what the house said to this person's request to delete its copy. The
 * row's button has a name of its own, so a screen reader hears this through
 * `aria-describedby`.
 */
function DeleteAnswerLine({ request }: { request: SpaceCloudFileDeleteRequest }) {
  const { t } = useTranslation();
  const [words, tone] = request.status === 'accepted'
    ? ['cloud.deleteRequestAccepted', 'text-safe']
    : request.status === 'rejected' ? ['cloud.deleteRequestDeclined', 'text-warning'] : ['cloud.deleteRequestOpen', 'text-fg-muted'];
  const open = request.status === 'pending';
  return (
    <div data-delete-answer={request.status}>
      <div className={tone}>{t(words, { date: formatDateDe(open ? request.created_at : request.decided_at) })}</div>
      {!open && request.decided_reason && (
        <div className="whitespace-pre-wrap break-words">{t('spaceCloud.deleteRequestReason', { reason: request.decided_reason })}</div>
      )}
    </div>
  );
}

export default function CloudScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenCloudSettings, onOpenHelp, initialNestView, onInitialNestViewConsumed, nestDeepLink, onNestDeepLinkConsumed, folderLink, onFolderLinkConsumed, nestPairRequest, onNestPairRequestConsumed }: CloudScreenProps) {
  const { t } = useTranslation();

  const identity = useMemo(() => loadIdentity(), []);
  const signingKey = useMemo(() => (identity ? getSigningKey(identity) : null), [identity]);
  const owner = identity?.deviceId ?? '';

  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: t('cloud.title') }]);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [files, setFiles] = useState<CloudFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createName, setCreateName] = useState('');

  // 598k: Nest-Unteransicht in der Wolke. 'home' = Nest-Verwaltung (das frühere
  // Einstellungs-„Nest", CloudDeviceBackupTab), 'pair' = Kopplung „Nest
  // hinzufügen" (AddNestCard). Beide ersetzen den Listen-Render wie der
  // Papierkorb. Zurück führt auf die Wolke-Wurzel.
  // 607d: Beim Öffnen via „Geräte"-Eintrag (Mein Konto) startet die Wolke direkt
  // in der Geräte-Verwaltung. Der Deep-Link wird einmal beim Mount verbraucht
  // (Reset im App-State), damit ein späteres normales Wolke-Öffnen wieder die
  // Datei-Wurzel zeigt.
  const [nestView, setNestView] = useState<null | 'home' | 'pair'>(initialNestView ?? null);
  // 6050l: the way back out of a page of the Wolke (Vision 1B.2A.3V.4A: one
  // step). `subBackRef` holds the Wolke pages the open one was opened FROM
  // („Hinzufügen" → „Geräte" → a Nest page), so back reopens them in turn;
  // `enteredDirectRef` marks a page entered from outside the Wolke (Mein
  // Konto › Geräte, the device-sync toast, a Nest notice, „Gerät verbinden"
  // with a Nest code) — its back leaves the Wolke to the screen before
  // instead of showing the folders the person never saw. Opening a page from
  // the folders clears both (`openSub`).
  const subBackRef = useRef<CloudSubPage[]>([]);
  const enteredDirectRef = useRef(false);
  // 5927m: the code „Nest hinzufügen“ starts with (from „Gerät verbinden“); its nonce remounts the card.
  const [nestPairCode, setNestPairCode] = useState<{ code: string; nonce: number } | null>(null);
  // 5121: „Hinzufügen" as its own page (the „Neu" submenu moved there), and
  // „Gerät verbinden" from it opens the Geräte page with its panel open.
  const [addView, setAddView] = useState(false);
  const [devicesConnect, setDevicesConnect] = useState(false);
  // 4317: Wolke › „Auf diesem Handy" — the phone's own photos (Android app only),
  // and the „Wohin in der Wolke?" dialog its tiles open.
  const phoneGalleryHere = isDeviceGalleryAvailable();
  const [phoneView, setPhoneView] = useState(false);
  const [placeLoad, setPlaceLoad] = useState<null | (() => Promise<File[]>)>(null);
  // 4225w: the Nest page of one address (null = none open). The Nest's bytes
  // only exist in the app (byte areas), so the card stands only there — as
  // the old Nest card in „Geräte" did.
  const [nestPageUrl, setNestPageUrl] = useState<string | null>(null);
  // 4225x: one byte area of the Nest (Fotos / Videos / Dokumente); `from` = back to the Nest page.
  // 4225y: Konto-Rettung's own page (from „Was im Nest liegt"); the value = back to that Nest page.
  const [nestRescueFrom, setNestRescueFrom] = useState<string | null>(null);
  const [nestArea, setNestArea] = useState<{ area: NestByteArea; nestName: string | null; fromNest: string | null } | null>(null);
  const [nestEndpoints, setNestEndpoints] = useState<NestDeviceEndpoint[]>(
    () => (isTauri() ? getNestByteTransport().getShownEndpoints() : []),
  );
  // 6280d: with the stand-ins — an own Nest without an address here keeps its card and page.
  const reloadNestEndpoints = useCallback(() => {
    setNestEndpoints(isTauri() ? getNestByteTransport().getShownEndpoints() : []);
  }, []);
  // Back from „Geräte" or the pairing: a Nest may have come or gone there.
  useEffect(() => { if (nestView === null) reloadNestEndpoints(); }, [nestView, reloadNestEndpoints]);
  // 4237y: a Nest that arrives from a sister device (or one added elsewhere on
  // this device) shows while the Wolke stands open, not only on the next opening.
  useEffect(() => {
    window.addEventListener(NEST_ENDPOINTS_SYNCED_EVENT, reloadNestEndpoints);
    window.addEventListener(NEST_ENDPOINTS_CHANGED_EVENT, reloadNestEndpoints);
    window.addEventListener(NEST_STAND_INS_EVENT, reloadNestEndpoints);
    return () => {
      window.removeEventListener(NEST_STAND_INS_EVENT, reloadNestEndpoints);
      window.removeEventListener(NEST_ENDPOINTS_SYNCED_EVENT, reloadNestEndpoints);
      window.removeEventListener(NEST_ENDPOINTS_CHANGED_EVENT, reloadNestEndpoints);
    };
  }, [reloadNestEndpoints]);
  useEffect(() => {
    if (initialNestView) { enteredDirectRef.current = true; onInitialNestViewConsumed?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 5561: a Nest notice was tapped — that Nest's page, then its box in view.
  // The box shows only once the page has asked the Nest, so it is waited for
  // (bounded); a person who scrolls or leaves meanwhile is not pulled back.
  const stopNestBoxWait = useRef<(() => void) | null>(null);
  useEffect(() => () => stopNestBoxWait.current?.(), []);
  useEffect(() => {
    if (!nestDeepLink) return;
    onNestDeepLinkConsumed?.();
    stopNestBoxWait.current?.();
    const { nestId } = nestDeepLink;
    const eps = isTauri() ? getNestByteTransport().getEndpoints() : [];
    // 5665i: the coarse notice of a Nest's wake names no Nest — open the one
    // it most likely means (the only one, or the one with an open reason).
    const ep = nestId ? eps.find((e) => e.deviceId === nestId || `url:${e.url}` === nestId) : nestToOpenOnTap(eps);
    if (!ep) return;
    setPhoneView(false); setNestView(null); setNestRescueFrom(null); setNestArea(null);
    subBackRef.current = []; enteredDirectRef.current = true;
    setNestPageUrl(ep.url);
    const started = Date.now();
    let moved = false;
    const onMove = () => { moved = true; };
    window.addEventListener('wheel', onMove, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    const timer = window.setInterval(() => {
      const box = document.querySelector<HTMLElement>('[data-nest-attention]');
      if (box && !moved) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (box || moved || Date.now() - started > NEST_BOX_WAIT_MS) stop();
    }, 250);
    function stop() {
      window.clearInterval(timer);
      window.removeEventListener('wheel', onMove);
      window.removeEventListener('touchmove', onMove);
      if (stopNestBoxWait.current === stop) stopNestBoxWait.current = null;
    }
    stopNestBoxWait.current = stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nestDeepLink?.nonce]);
  // 5927m: „Gerät verbinden“ got a Nest's code — the page „Nest hinzufügen“
  // opens with it (one page at a time, as openSub) and connects there.
  useEffect(() => {
    if (!nestPairRequest) return;
    onNestPairRequestConsumed?.();
    setPhoneView(false); setNestPageUrl(null); setNestRescueFrom(null); setNestArea(null);
    setAddView(false); setDevicesConnect(false);
    setNestPairCode({ code: nestPairRequest.code, nonce: nestPairRequest.nonce });
    subBackRef.current = []; enteredDirectRef.current = true;
    setNestView('pair');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nestPairRequest?.nonce]);

  const [renameTarget, setRenameTarget] = useState<{ kind: EntryKind; id: string; name: string } | null>(null);
  const [renameName, setRenameName] = useState('');

  const [moveTarget, setMoveTarget] = useState<{ kind: EntryKind; id: string; name: string } | null>(null);

  // 1224b: Provider-Chain-Sheet pro Top-Ordner.
  const [chainTarget, setChainTarget] = useState<{ id: string; name: string } | null>(null);
  const [chain, setChain] = useState<ProviderChainEntry[] | null>(null);
  const [chainAccepted, setChainAccepted] = useState<string[]>([]);
  const [chainBusy, setChainBusy] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  // 577d: Auslagern-Filter-Sheet pro Top-Ordner.
  const [offloadTarget, setOffloadTarget] = useState<{ id: string; name: string } | null>(null);
  const [offloadFilter, setOffloadFilter] = useState<OffloadFilter | null>(null);
  const [offloadHasProvider, setOffloadHasProvider] = useState(false);
  const [offloadBusy, setOffloadBusy] = useState(false);
  const [offloadError, setOffloadError] = useState<string | null>(null);

  // 1224c: Provider-Wallet (Accounts pro Anbieter) und Lesezeichen-Modus.
  const [walletOpen, setWalletOpen] = useState(false);
  const [walletAccounts, setWalletAccounts] = useState<CloudProviderAccount[]>([]);
  const [bookmarkTarget, setBookmarkTarget] = useState<string | null>(null);
  const [bookmarkName, setBookmarkName] = useState('');
  const [bookmarkUrl, setBookmarkUrl] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const currentParentId = crumbs[crumbs.length - 1].id;
  // 5121: „Hinzufügen" belongs to the level it was opened on.
  useEffect(() => { setAddView(false); }, [currentParentId]);
  // Top-Ordner = das zweite Breadcrumb-Element (das erste ist die virtuelle
  // Wolke-Root mit id=null). Wenn wir auf der Root-Ebene sind, gibt's keinen
  // Top-Ordner.
  const currentTopId = crumbs.length > 1 ? crumbs[1].id : null;

  // 1224c: Bookmark-Status des aktuellen Top-Ordners — in `reload()` aus der
  // Top-Liste nachgeschlagen (topFolderBookmarkMode), in jeder Tiefe.
  const [topBookmarkMode, setTopBookmarkMode] = useState(false);

  // 1226b: Filter „nur Dateien, die jetzt gelöscht werden dürfen" — Aufräum-
  // Hilfe für 10-Jahres-Aufbewahrungs-Sachen. Kein Auto-Delete, nur
  // Sichtbarkeits-Filter.
  const [filterDeletableReady, setFilterDeletableReady] = useState(false);

  // 1242: Papierkorb-Ansicht. `showTrash` ersetzt den Listen-Render durch die
  // Trash-Liste; Wechsel zurück über den Zurück-Knopf in der Trash-Toolbar.
  // Soft-Delete-Datei-Bytes liegen weiter beim Provider — erst Purge räumt.
  const [showTrash, setShowTrash] = useState(false);
  // 5121: the Wolke root with a Nest entered — its own layout (groups, Papierkorb card).
  const nestRoot = !!owner && !showTrash && currentParentId === null && nestEndpoints.length > 0;
  const [trashFiles, setTrashFiles] = useState<CloudFile[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashError, setTrashError] = useState<string | null>(null);

  // 1243: Versionen-Sheet pro Datei.
  const [versionsTarget, setVersionsTarget] = useState<CloudFile | null>(null);
  const [versionsData, setVersionsData] = useState<FileVersionsResponse | null>(null);
  const [versionsBusy, setVersionsBusy] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const newVersionInputRef = useRef<HTMLInputElement | null>(null);

  // 1253b (Card 10.18): Tags pro Datei.
  const [tagsTarget, setTagsTarget] = useState<CloudFile | null>(null);
  const [tagsBusy, setTagsBusy] = useState(false);
  const [tagsError, setTagsError] = useState<string | null>(null);
  // Tag-Filter im aktuellen Ordner — leer = nicht gefiltert. Kommagetrennte
  // Eingabe wirkt als AND-Filter (alle eingegebenen Tags müssen am File hängen).
  const [tagFilter, setTagFilter] = useState<string>('');

  const reloadTrash = useCallback(async (quiet = false) => {
    if (!owner) return;
    if (!quiet) {
      setTrashLoading(true);
      setTrashError(null);
    }
    try {
      const list = await listTrashFiles(owner);
      setTrashFiles(list);
    } catch (err) {
      if (!quiet) setTrashError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      if (!quiet) setTrashLoading(false);
    }
  }, [owner]);

  useEffect(() => {
    if (showTrash) void reloadTrash();
  }, [showTrash, reloadTrash]);

  const handleRestore = useCallback(async (file: CloudFile) => {
    if (!signingKey || !owner) return;
    setBusy(`restore-${file.id}`);
    try {
      await restoreFile(signingKey, owner, file.id);
      await reloadTrash();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'restore_failed';
      // `folder_gone` (restoreFile: its folder was deleted meanwhile, e.g. on
      // another device) gets its own message instead of the raw code.
      setTrashError(msg === 'folder_gone'
        ? t('cloud.trash.restoreFolderGone')
        : t('cloud.trash.restoreFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reloadTrash, t]);

  // The open "really delete?" question; the handlers below run for real only
  // with `confirmed`, which only the dialog passes.
  const [deleteAsk, setDeleteAsk] = useState<
    | { kind: 'purge'; file: CloudFile }
    | { kind: 'emptyTrash' }
    | { kind: 'delete'; entry: ListEntry }
    | null
  >(null);

  const handlePurge = useCallback(async (file: CloudFile, confirmed = false) => {
    if (!signingKey || !owner) return;
    if (!confirmed) { setDeleteAsk({ kind: 'purge', file }); return; }
    setBusy(`purge-${file.id}`);
    try {
      await purgeFile(signingKey, owner, file.id);
      try { await dropCachedFile(file.id); } catch {}
      try { await dropPreview(file.id); } catch {}
      broadcastCloudFileRemoved(file.id);
      await reloadTrash();
    } catch (err) {
      // 524a A6b-pre: ohne Speicher-Geheimnis auf diesem Gerät nicht löschbar.
      setTrashError(err instanceof Error && err.message === 'purge_secret_missing'
        ? t('cloud.secretMissingOnDevice') : t('cloud.trash.purgeFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reloadTrash, t]);

  const handleEmptyTrash = useCallback(async (confirmed = false) => {
    if (!signingKey || !owner) return;
    if (!confirmed) { setDeleteAsk({ kind: 'emptyTrash' }); return; }
    setBusy('empty-trash');
    try {
      const result = await emptyTrash(signingKey, owner);
      // 2949: only the files actually purged lose their local caches — a file
      // that stayed in the trash keeps its copy and preview.
      for (const fileId of result.purgedIds) {
        try { await dropCachedFile(fileId); } catch {}
        try { await dropPreview(fileId); } catch {}
        broadcastCloudFileRemoved(fileId);
      }
      await reloadTrash();
      // …and the failures are named, not swallowed.
      const done = t('cloud.trash.emptyAllResult', { count: result.purged });
      setTrashError(result.failed === 0
        ? done
        : `${done} ${result.secretMissing ? t('cloud.secretMissingOnDevice') : t('cloud.trash.purgeFailed')}`);
    } catch {
      setTrashError(t('cloud.trash.emptyAllFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reloadTrash, t]);

  // 1228a (Card 10.6): Anzeige-Modus pro Ordner — Auto-Erkennung beim ersten
  // Öffnen, manuelle Wahl in localStorage. `null` = Wahl noch nicht aufgelöst
  // (Ordner-Wechsel passiert noch). Wir setzen den effektiven Modus per
  // `useEffect` sobald Dateien geladen sind.
  const [folderMode, setFolderMode] = useState<CloudFolderMode>('list');
  useEffect(() => {
    if (!currentParentId) { setFolderMode('list'); return; }
    // 270b (Befund 2): Lesezeichen (external_url) haben keinen Aregoland-Blob
    // und werden aus der Galerie gefiltert — also auch aus der Auto-Erkennung
    // raushalten, sonst drückt eine Handvoll Lesezeichen einen reinen Bilder-
    // Ordner unter die 60-%-Schwelle und er bleibt fälschlich im Listen-Modus.
    const mimes = files.filter((f) => !f.external_url).map((f) => f.mime_type || '');
    setFolderMode(resolveFolderMode(currentParentId, mimes));
  }, [currentParentId, files]);
  const handlePickMode = useCallback((mode: CloudFolderMode) => {
    if (!currentParentId) return;
    saveFolderModeOverride(currentParentId, mode);
    setFolderMode(mode);
  }, [currentParentId]);

  // 6878: a delete request made or answered shows at once in the open folder.
  const [answersTick, setAnswersTick] = useState(0);
  useEffect(() => {
    const changed = () => setAnswersTick((n) => n + 1);
    window.addEventListener('aregoland-space-index-delete-requests-changed', changed);
    return () => window.removeEventListener('aregoland-space-index-delete-requests-changed', changed);
  }, []);

  // Per file of the folder that came from a house: this person's request with
  // its answer, and when the house deleted its file for good.
  const houseSays = useMemo(() => {
    const byHouse = new Map<string, CloudFile[]>();
    for (const f of files) {
      if (f.source_space_id && f.source_space_file_id) byHouse.set(f.source_space_id, [...(byHouse.get(f.source_space_id) ?? []), f]);
    }
    const out = new Map<string, { request: SpaceCloudFileDeleteRequest | null; deletedAt: string | null }>();
    for (const [spaceId, copies] of byHouse) {
      const gone = goneInHouse(spaceId, copies.map((f) => f.source_space_file_id!));
      for (const f of copies) if (f.source_deleted_at) gone.set(f.source_space_file_id!, f.source_deleted_at);
      const asked = ownDeleteRequests(spaceId, gone);
      for (const f of copies) {
        const request = asked.get(f.source_space_file_id!) ?? null;
        out.set(f.id, { request, deletedAt: request?.status === 'accepted' ? request.decided_at : gone.get(f.source_space_file_id!) ?? null });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, answersTick]);

  const entries: ListEntry[] = useMemo(() => {
    const allFiles = files.map<ListEntry>((f) => ({
      kind: 'file', id: f.id, name: f.name, size: f.size_bytes, mime: f.mime_type,
      externalUrl: f.external_url ?? null,
      // 2949: created_at is Unix ms (index) — before, only strings passed and
      // „erstellt am" never showed.
      createdAt: msToIso(f.created_at),
      deletableAfter: f.deletable_after ?? null,
      sourceSpaceId: f.source_space_id ?? null,
      sourceSpaceName: f.source_space_name ?? null,
      deleteRequest: houseSays.get(f.id)?.request ?? null,
      receivedAt: f.received_at ?? null,
      tags: Array.isArray(f.tags) ? f.tags : [],
    }));
    const filteredFiles = filterDeletableReady
      ? allFiles.filter((entry) => {
          if (!entry.deletableAfter) return false;
          const t = Date.parse(entry.deletableAfter);
          return Number.isFinite(t) && t <= Date.now();
        })
      : allFiles;
    // 1253b: Tag-Filter (AND über alle eingegebenen Tags, case-insensitive).
    const tagTerms = tagFilter
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0);
    const tagFiltered = tagTerms.length === 0
      ? filteredFiles
      : filteredFiles.filter((entry) => {
          const fileTags = (entry.tags ?? []).map((t) => t.toLowerCase());
          return tagTerms.every((term) => fileTags.includes(term));
        });
    return [
      // Bei aktivem Tag-Filter Ordner ausblenden (Ordner tragen keine Tags).
      ...(tagTerms.length === 0
        ? folders.map<ListEntry>((f) => ({ kind: 'folder', id: f.id, name: f.name, bookmarkMode: f.bookmark_mode === true }))
        : []),
      ...tagFiltered,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folders, files, filterDeletableReady, tagFilter, houseSays]);

  // 1226b: Anzahl Dateien insgesamt im aktuellen Ordner — für den Filter-
  // „leer"-Hinweis-Text.
  const hasFilesInFolder = files.length > 0;

  // `quiet` (7093): something changed behind the open list — no loading sign, no
  // error taken away, and the marked row stays marked where it now stands.
  const keepMarked = useRef<string | null>(null);
  const reload = useCallback(async (quiet = false) => {
    if (!owner) return;
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const [folderList, fileList] = await Promise.all([
        listFolders(owner, currentParentId),
        currentParentId ? listFiles(owner, currentParentId) : Promise.resolve<CloudFile[]>([]),
      ]);
      keepMarked.current = quiet ? markedRef.current : null;
      setFolders(folderList);
      setFiles(fileList);
      if (!quiet) setFocusIndex(0);
      // Bookmark mode hangs on the top folder: always look it up in the top
      // list — folderList holds the children of the open folder, so the top
      // folder is never in it once it is open.
      if (currentTopId === null) {
        setTopBookmarkMode(false);
      } else {
        try {
          const tops = await listFolders(owner, null);
          setTopBookmarkMode(topFolderBookmarkMode(tops, currentTopId));
        } catch { /* ignore */ }
      }
    } catch (err) {
      if (!quiet) setError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [owner, currentParentId, currentTopId]);

  useEffect(() => { void reload(); }, [reload]);

  const marked = entries[focusIndex];
  const markedRef = useRef<string | null>(null);
  useEffect(() => {
    const kept = keepMarked.current;
    keepMarked.current = null;
    if (kept === null) return;
    const at = entries.findIndex((e) => `${e.kind}-${e.id}` === kept);
    setFocusIndex((i) => (at >= 0 ? at : Math.max(0, Math.min(i, entries.length - 1))));
  }, [entries]);
  useEffect(() => { markedRef.current = marked ? `${marked.kind}-${marked.id}` : null; }, [marked]);

  // 7093: every change of the own cloud's index re-reads what stands open, the
  // list or the Papierkorb — a file that arrives from a house, from the photo
  // backup or from a linked device shows without leaving the folder.
  const rereadOpen = useCallback(async () => {
    await reload(true);
    if (showTrash) await reloadTrash(true);
  }, [reload, reloadTrash, showTrash]);
  useCloudIndexLive(rereadOpen);

  // Aufgabe 1226a: a linked device's „file added/removed" — a new version's
  // caches are dropped by then (cloud-file-sync), so the list reads again.
  useEffect(() => {
    const handler = () => { void rereadOpen(); };
    window.addEventListener(CLOUD_FILE_ADDED_EVENT, handler);
    window.addEventListener(CLOUD_FILE_REMOVED_EVENT, handler);
    return () => {
      window.removeEventListener(CLOUD_FILE_ADDED_EVENT, handler);
      window.removeEventListener(CLOUD_FILE_REMOVED_EVENT, handler);
    };
  }, [rereadOpen]);

  // 603a: Kein Auto-Aufploppen des Speicher-Wahl-Dialogs mehr beim ersten
  // Öffnen der Wolke (Aras' Wunsch — kein erzwungenes Onboarding-Popup). Die
  // Wolke startet mit dem Default-Speicher; den Wizard „Wo soll deine Wolke
  // leben?" öffnet der Nutzer selbst über das Wolke-Menü (siehe `actions`),
  // wenn er den Speicher-Pfad ändern will.

  // 1224c: Wallet-Accounts initial laden, damit der Provider-Chain-Sheet bei
  // Account-basierten Providern direkt den Picker zeigen kann.
  const reloadWalletAccounts = useCallback(async () => {
    if (!owner) return;
    try {
      const data = await listProviderAccounts(owner);
      setWalletAccounts(data.accounts);
    } catch {
      // Stumm — der Picker zeigt dann „kein Account" und der Nutzer kann
      // direkt das Wallet-Sheet öffnen.
    }
  }, [owner]);
  useEffect(() => { void reloadWalletAccounts(); }, [reloadWalletAccounts]);
  useCloudIndexLive(reloadWalletAccounts, CLOUD_INDEX_ACCOUNT_EVENTS);

  const openFolder = useCallback((folder: CloudFolder) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  }, []);

  const navigateToCrumb = useCallback((index: number) => {
    setCrumbs((prev) => prev.slice(0, index + 1));
  }, []);

  // 6878: the answer to a delete request was tapped — the folder that holds the
  // file, with its way there, and nothing of the Wolke's other pages before it.
  useEffect(() => {
    if (!folderLink) return;
    onFolderLinkConsumed?.();
    const way: BreadcrumbEntry[] = [];
    for (let id: string | null = folderLink.folderId; id && way.length < MAX_CLOUD_FOLDER_DEPTH;) {
      const folder: CloudIndexFolderRecord | undefined = readRecord<CloudIndexFolderRecord>('folder', id);
      if (!folder || way.some((c) => c.id === folder.id)) break;
      way.unshift({ id: folder.id, name: folder.name });
      id = folder.parentFolderId;
    }
    subBackRef.current = []; enteredDirectRef.current = false;
    setPhoneView(false); setNestView(null); setNestPageUrl(null); setNestRescueFrom(null); setNestArea(null);
    setAddView(false); setDevicesConnect(false); setNestPairCode(null); setShowTrash(false);
    setTagFilter(''); setFilterDeletableReady(false);
    setCrumbs((prev) => [prev[0], ...way]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderLink?.nonce]);

  const handleCreateFolder = useCallback(async () => {
    const name = createName.trim();
    if (!name || !signingKey || !owner) return;
    setBusy('create');
    setDialogError(null);
    try {
      await createFolder(signingKey, owner, name, currentParentId);
      setCreateDialogOpen(false);
      setCreateName('');
      await reload();
    } catch (err) {
      setDialogError(folderTreeErrorText(err, 'create_failed', t));
    } finally {
      setBusy(null);
    }
  }, [createName, signingKey, owner, currentParentId, reload, t]);

  // 1224c: Lesezeichen-Modus pro Top-Ordner umschalten + Lesezeichen-Datei anlegen.
  const handleToggleBookmarkMode = useCallback(async (folderId: string, enabled: boolean) => {
    if (!signingKey || !owner) return;
    setBusy('bookmark-toggle');
    setError(null);
    try {
      await setFolderBookmarkMode(signingKey, owner, folderId, enabled);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'bookmark_toggle_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reload]);

  const handleOpenBookmarkDialog = useCallback(() => {
    if (!currentParentId) {
      setError(t('cloud.uploadNeedsFolder'));
      return;
    }
    setBookmarkTarget(currentParentId);
    setBookmarkName('');
    setBookmarkUrl('');
  }, [currentParentId, t]);

  const handleCreateBookmark = useCallback(async () => {
    if (!bookmarkTarget || !signingKey || !owner) return;
    const name = bookmarkName.trim();
    const url = bookmarkUrl.trim();
    if (!name || !url) return;
    // 366o: http/https-Prüfung client-seitig (es gibt keinen Server, der prüft).
    if (!isWebUrl(url)) {
      setDialogError(t('cloud.bookmarkUrlSchemeInvalid'));
      return;
    }
    setBusy('bookmark-create');
    setDialogError(null);
    try {
      await createFileBookmark(signingKey, owner, {
        folder_id: bookmarkTarget, name, external_url: url,
      });
      setBookmarkTarget(null);
      setBookmarkName('');
      setBookmarkUrl('');
      await reload();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'bookmark_create_failed');
    } finally {
      setBusy(null);
    }
  }, [bookmarkTarget, bookmarkName, bookmarkUrl, signingKey, owner, reload, t]);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !owner || !currentParentId) return;
    setBusy('upload');
    setError(null);
    const folderId = currentParentId;
    try {
      // 4317: the one upload door (lib/cloud-file-io.ts), shared with „In die Wolke legen".
      await uploadFileToCloudFolder(file, folderId, { signingKey, owner });
      await reload();
    } catch (err) {
      setError(uploadErrorText(err, 'upload_failed', t));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, currentParentId, reload, t]);

  // 1228a (Card 10.6): Liefert den entschlüsselten Klartext-Blob einer Datei.
  // Kapselt Cache-Hit, Cloud-Roundtrip (direkt / eigener PC) und sowohl den
  // normalen als auch den Cross-Owner-Decrypt-Pfad. Wird vom Download-Hook
  // und vom Galerie-Thumbnail-Pfad geteilt — beim Galerie-Pfad bleibt der
  // Blob im Object-URL und wird nicht heruntergeladen.
  const loadFileBlob = useCallback(
    // 4317: the one read door (lib/cloud-file-io.ts), shared with the chat's „Aus der Wolke".
    (file: CloudFile): Promise<Blob> => loadCloudFileBlob(file, { owner, identity, t }),
  [owner, identity, t]);

  const fileSaves = useFileSaves();
  const handleDownload = useCallback(async (file: CloudFile) => {
    if (!owner) return;
    // 1224c: Lesezeichen-Datei (Modell b) → externer URL direkt im neuen
    // Tab öffnen. Keine Decryption, keine Aregoland-Hoheit über die Datei.
    if (file.external_url) {
      // 2949: checked again on open — a bookmark synced from another device
      // never went through the create check (javascript:/data: … stay shut).
      if (!isWebUrl(file.external_url)) {
        setError(t('cloud.bookmarkUrlSchemeInvalid'));
        return;
      }
      window.open(file.external_url, '_blank', 'noopener,noreferrer');
      return;
    }
    setBusy(`download-${file.id}`);
    setError(null);
    fileSaves.clear();
    try {
      const blob = await loadFileBlob(file);
      void fileSaves.save(file.id, blob, file.name);
    } catch (err) {
      setError(uploadErrorText(err, 'download_failed', t));
    } finally {
      setBusy(null);
    }
  }, [owner, loadFileBlob, fileSaves.save, fileSaves.clear, t]);

  // 1226b: Lösch-Kennzeichen setzen oder zurücknehmen — wird vom Dialog
  // unten getriggert.
  const [deletableAfterTarget, setDeletableAfterTarget] = useState<CloudFile | null>(null);
  const [deletableAfterValue, setDeletableAfterValue] = useState('');
  // 6877: the date comes in as an argument — the state still holds the old one in the tap that clears it.
  const handleSubmitDeletableAfter = useCallback(async (date: string | null) => {
    if (!deletableAfterTarget || !signingKey || !owner) return;
    setBusy('deletable-after');
    setDialogError(null);
    try {
      await setUserFileDeletableAfter(signingKey, owner, deletableAfterTarget.id, date?.trim() || null);
      setDeletableAfterTarget(null);
      setDeletableAfterValue('');
      await reload();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'set_deletable_after_failed');
    } finally {
      setBusy(null);
    }
  }, [deletableAfterTarget, signingKey, owner, reload]);

  // 1253b (Card 10.18): Tag-Liste anpassen — Diff gegen Bestand, dann
  // Add/Remove sequenziell gegen die Single-Tag-Endpoints (Sub 1253a).
  const handleSaveTags = useCallback(async (newTags: string[]) => {
    if (!signingKey || !owner || !tagsTarget) return;
    setTagsBusy(true);
    setTagsError(null);
    try {
      await setFileTags(signingKey, owner, tagsTarget.id, tagsTarget.tags ?? [], newTags);
      setTagsTarget(null);
      await reload();
    } catch (err) {
      setTagsError(err instanceof Error ? err.message : 'set_tags_failed');
    } finally {
      setTagsBusy(false);
    }
  }, [signingKey, owner, tagsTarget, reload]);

  // 1226b: Lösch-Anfrage an das Haus stellen (für Cross-Owner-Kopie). Patient
  // sieht das Ergebnis erst nach Admin-Entscheidung — der eigene Eintrag
  // verschwindet erst dann (Haus bleibt Daten-Hoheit für die Annahme/Ablehnung).
  // 1243: Versions-Aktionen (Card 10.17).
  const openVersionsSheet = useCallback(async (file: CloudFile) => {
    if (!owner) return;
    setVersionsTarget(file);
    setVersionsData(null);
    setVersionsError(null);
    setVersionsBusy(true);
    try {
      const data = await getFileVersions(owner, file.id);
      setVersionsData(data);
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'versions_load_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [owner]);

  const refreshVersions = useCallback(async () => {
    if (!owner || !versionsTarget) return;
    try {
      const data = await getFileVersions(owner, versionsTarget.id);
      setVersionsData(data);
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'versions_load_failed');
    }
  }, [owner, versionsTarget]);

  const handleNewVersionSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !owner || !versionsTarget) return;
    setVersionsBusy(true);
    setVersionsError(null);
    const target = versionsTarget;
    const mime = file.type || 'application/octet-stream';
    // 2949: objects that reached the provider; discarded if the commit fails.
    const uploaded: Array<{ provider: string; storageKey: string }> = [];
    try {
      const upload = await getFileVersionUploadUrl(
        signingKey, owner, target.id, 'application/octet-stream',
      );
      const plaintext = await file.arrayBuffer();
      const encrypted = await encryptForUpload(owner, plaintext);
      const result = await uploadBlobWithChain(
        upload.candidates, encrypted, 'application/octet-stream',
        // 524ay: Direkt-Transfer-Kontext (Ordner der Ziel-Datei).
        { folderId: target.folder_id },
      );
      uploaded.push({ provider: result.provider, storageKey: result.storage_key });
      // 2949: the new content gets its own mirror image — before, every device
      // kept showing the image of the old content.
      const previewCompanion = await uploadPreviewCompanion(
        signingKey, owner, target.folder_id, target.id,
        new Blob([plaintext], { type: mime }), mime, file.size,
        result.storage_key,
      );
      if (previewCompanion) uploaded.push(previewCompanion);
      let updated: CloudFile;
      try {
        updated = await commitFileVersion(signingKey, owner, {
          file_id: target.id,
          version_id: upload.version_id,
          storage_key: result.storage_key,
          mime_type: mime,
          size_bytes: encrypted.size,
          storage_provider: result.provider,
          preview_storage_key: previewCompanion?.storageKey ?? null,
          preview_provider: previewCompanion?.provider ?? null,
        });
      } catch (commitErr) {
        void discardUploadedObjects(target.folder_id, uploaded);
        throw commitErr;
      }
      // The local full copy belonged to the old content; keep the new one on a
      // „keep" device. Without a companion the old mirror image goes too.
      try { await dropCachedFile(target.id); } catch {}
      if (!previewCompanion) { try { await dropPreview(target.id); } catch {} }
      await keepLocalCopy(owner, target.id, encrypted, result.storage_key);
      broadcastCloudFileAdded({
        fileId: target.id,
        folderId: target.folder_id,
        name: target.name,
        mimeType: mime,
        sizeBytes: encrypted.size,
      });
      setVersionsTarget(updated);
      await refreshVersions();
      await reload();
    } catch (err) {
      setVersionsError(uploadErrorText(err, 'version_upload_failed', t));
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, owner, versionsTarget, t, refreshVersions, reload]);

  const handleRestoreVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !owner || !versionsTarget) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await restoreFileVersion(signingKey, owner, versionsTarget.id, versionId);
      // Cache + Spiegelbild der File-ID wegwerfen — die Bytes haben sich geändert.
      try { await dropCachedFile(versionsTarget.id); } catch {}
      try { await dropPreview(versionsTarget.id); } catch {}
      setVersionsTarget(updated);
      await refreshVersions();
      await reload();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_restore_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, owner, versionsTarget, refreshVersions, reload]);

  const handleDeleteVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !owner || !versionsTarget) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      await deleteFileVersion(signingKey, owner, versionsTarget.id, versionId);
      await refreshVersions();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'version_delete_failed';
      // 524a A6b-pre: ohne Speicher-Geheimnis auf diesem Gerät nicht löschbar.
      setVersionsError(msg === 'delete_version_secret_missing' ? t('cloud.secretMissingOnDevice') : msg);
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, owner, versionsTarget, t, refreshVersions]);

  const handleChangeRetention = useCallback(async (mode: RetentionMode | null, value: number | null) => {
    if (!signingKey || !owner || !versionsTarget) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await setFileRetention(signingKey, owner, versionsTarget.id, mode, value);
      setVersionsTarget(updated);
      await refreshVersions();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'retention_save_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, owner, versionsTarget, refreshVersions]);

  const [deleteRequestTarget, setDeleteRequestTarget] = useState<CloudFile | null>(null);
  const [deleteRequestReason, setDeleteRequestReason] = useState('');
  const handleSubmitDeleteRequest = useCallback(async () => {
    if (!deleteRequestTarget || !owner) return;
    // 548f: Cross-Owner-Kopie kennt ihr Herkunfts-Haus (source_space_id) und die
    // Datei dort (source_space_file_id) — der Antrag wandert client-direkt dorthin.
    const { source_space_id: spaceId, source_space_file_id: spaceFileId } = deleteRequestTarget;
    if (!spaceId || !spaceFileId) { setDialogError('delete_request_no_source'); return; }
    // The answer came while the window stood open: it is at the file now.
    if (houseSays.get(deleteRequestTarget.id)?.deletedAt) { setDeleteRequestTarget(null); setDeleteRequestReason(''); return; }
    setBusy('delete-request');
    setDialogError(null);
    try {
      createSpaceCloudFileDeleteRequest(spaceId, spaceFileId, deleteRequestReason.trim());
      setDeleteRequestTarget(null);
      setDeleteRequestReason('');
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'delete_request_failed');
    } finally {
      setBusy(null);
    }
  }, [deleteRequestTarget, deleteRequestReason, owner, houseSays]);

  const handleRename = useCallback(async () => {
    if (!renameTarget || !signingKey || !owner) return;
    const newName = renameName.trim();
    if (!newName) return;
    setBusy('rename');
    setDialogError(null);
    try {
      if (renameTarget.kind === 'folder') {
        await renameFolder(signingKey, owner, renameTarget.id, newName);
      }
      setRenameTarget(null);
      setRenameName('');
      await reload();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'rename_failed');
    } finally {
      setBusy(null);
    }
  }, [renameTarget, renameName, signingKey, owner, reload]);

  // 6803: an error of an open dialog stands IN the dialog. The screen's own
  // message area lies behind the overlay, and every sync reload clears it — the
  // person pressed the button and saw nothing. Closed before the answer came:
  // the message area shows it.
  const dialogOpen = createDialogOpen || renameTarget != null || bookmarkTarget != null
    || deletableAfterTarget != null || deleteRequestTarget != null;
  useEffect(() => { setDialogError(null); }, [createDialogOpen, renameTarget, bookmarkTarget, deletableAfterTarget, deleteRequestTarget]);
  const shownError = error ?? (dialogOpen ? null : dialogError);
  const dialogErrorView = (
    <LiveRegion tone="assertive">
      {dialogError && <InlineError className="mt-3">{dialogError}</InlineError>}
    </LiveRegion>
  );

  // 1224b: Provider-Chain laden & speichern.
  const openChainSheet = useCallback(async (folderId: string, name: string) => {
    if (!owner) return;
    setChainTarget({ id: folderId, name });
    setChain(null);
    setChainError(null);
    setChainBusy(true);
    try {
      const resp = await getFolderProviderChain(owner, folderId);
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainAccepted(resp.accepted_providers);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('cloud.providers.loadFailed'));
    } finally {
      setChainBusy(false);
    }
  }, [owner, t]);

  const handleChainSave = useCallback(async (next: ProviderChainEntry[]) => {
    if (!chainTarget || !signingKey || !owner) return;
    setChainBusy(true);
    setChainError(null);
    try {
      const resp = await setFolderProviderChain(
        signingKey, owner, chainTarget.id,
        next.map((e) => ({ provider: e.provider, config: e.config })),
      );
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainTarget(null);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('cloud.providers.saveFailed'));
    } finally {
      setChainBusy(false);
    }
  }, [chainTarget, signingKey, owner, t]);

  // 577d: Auslagern-Filter pro Top-Ordner laden & speichern.
  const openOffloadSheet = useCallback(async (folderId: string, name: string) => {
    if (!owner) return;
    setOffloadTarget({ id: folderId, name });
    setOffloadError(null);
    setOffloadBusy(true);
    setOffloadFilter(getFolderOffloadFilter(folderId));
    try {
      const resp = await getFolderProviderChain(owner, folderId);
      setOffloadHasProvider(resp.providers.length > 0);
    } catch {
      setOffloadHasProvider(false);
    } finally {
      setOffloadBusy(false);
    }
  }, [owner]);

  const handleOffloadSave = useCallback(async (filter: OffloadFilter | null) => {
    if (!offloadTarget || !signingKey || !owner) return;
    setOffloadBusy(true);
    setOffloadError(null);
    try {
      await setFolderOffloadFilter(signingKey, owner, offloadTarget.id, filter);
      setOffloadTarget(null);
    } catch (err) {
      setOffloadError(err instanceof Error ? err.message : t('cloud.offload.saveFailed'));
    } finally {
      setOffloadBusy(false);
    }
  }, [offloadTarget, signingKey, owner, t]);

  const handleDelete = useCallback(async (entry: ListEntry, confirmed = false) => {
    if (!signingKey || !owner) return;
    if (!confirmed) { setDeleteAsk({ kind: 'delete', entry }); return; }
    setBusy(`delete-${entry.id}`);
    try {
      if (entry.kind === 'folder') {
        await deleteFolder(signingKey, owner, entry.id);
      } else {
        // Soft-Delete (Papierkorb): nur deleted_at setzen, Bytes bleiben beim
        // Anbieter — wiederherstellbar. Lokalen Cache NICHT wegwerfen, damit ein
        // Restore die Datei nicht neu laden + entschlüsseln muss. Der Cache wird
        // erst beim endgültigen Löschen geräumt (handlePurge/handleEmptyTrash).
        await deleteFile(signingKey, owner, entry.id);
      }
      await reload();
    } catch (err) {
      // 2949: a folder whose file bytes could not all be deleted stays in part.
      if (err instanceof CloudFolderDeleteIncompleteError) {
        setError(err.secretMissing ? t('cloud.secretMissingOnDevice') : t('cloud.deleteFolderIncomplete', { count: err.remaining }));
        await reload();
      } else {
        setError(err instanceof Error ? err.message : 'delete_failed');
      }
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reload, t]);

  const handleListKeyDown = useCallback((e: React.KeyboardEvent<HTMLUListElement>) => {
    // The buttons and menus in the rows act for themselves (7204).
    if (!isOwnKey(e) || entries.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusIndex((i) => Math.min(entries.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      const entry = entries[focusIndex];
      if (entry?.kind === 'folder') {
        const folder = folders.find((f) => f.id === entry.id);
        if (folder) openFolder(folder);
      } else if (entry?.kind === 'file') {
        const file = files.find((f) => f.id === entry.id);
        if (file) void handleDownload(file);
      }
    }
  }, [entries, focusIndex, folders, files, openFolder, handleDownload]);

  // 270b (Befund 1): Datei-Menü-Einträge, geteilt zwischen Listen- und
  // Galerie-Modus. Vorher hingen diese Aktionen nur am Listen-Eintrag — beim
  // Umschalten auf Galerie/Video-Galerie verlor der Nutzer still alle Datei-
  // Aktionen (nur noch Lightbox). Jetzt reicht der Screen dieses Menü auch als
  // `renderTileMenu` an die Galerie durch.
  const fileMenuActions = useCallback((file: CloudFile): AppMenuAction[] => [
    // 4317: a Wolke file into a chat — „An wen senden?" (SendToChatHost), read only once a chat is chosen.
    ...(!file.external_url
      ? [{
          id: 'send-to-chat',
          label: t('cloud.sendToChat.menu'),
          icon: Send,
          onClick: () => requestSendToChat({
            subtitle: file.name,
            load: async () => {
              const blob = await loadFileBlob(file);
              return [new File([blob], file.name, { type: file.mime_type || blob.type || 'application/octet-stream' })];
            },
          }),
        }]
      : []),
    { id: 'download', label: t('cloud.download'), icon: Download, onClick: () => void handleDownload(file) },
    {
      id: 'deletable-after',
      label: t('cloud.setDeletableAfter'),
      icon: Clock,
      onClick: () => { setDeletableAfterTarget(file); setDeletableAfterValue(file.deletable_after ?? ''); },
    },
    ...(!file.external_url && !file.source_space_id
      ? [{ id: 'versions', label: t('cloud.versions.menu'), icon: History, onClick: () => void openVersionsSheet(file) }]
      : []),
    { id: 'tags', label: t('cloud.tags.menu'), icon: TagIcon, onClick: () => { setTagsTarget(file); setTagsError(null); } },
    ...(file.source_space_id
      ? [{
          id: 'delete-request',
          label: t('cloud.deleteRequest'),
          // 6878p: the house deleted its file, nobody is left to answer — locked, and it says why.
          disabled: !!houseSays.get(file.id)?.deletedAt,
          disabledLabel: t('cloud.deleteRequestAccepted', { date: formatDateDe(houseSays.get(file.id)?.deletedAt ?? '') }),
          icon: houseSays.get(file.id)?.deletedAt ? AlertCircle : Send,
          warning: true,
          onClick: () => { setDeleteRequestTarget(file); setDeleteRequestReason(''); },
        }]
      : []),
    {
      id: 'delete',
      label: t('cloud.delete'),
      icon: Trash2,
      danger: true,
      separatorBefore: true,
      onClick: () => void handleDelete({ kind: 'file', id: file.id, name: file.name }),
    },
  ], [handleDownload, openVersionsSheet, handleDelete, loadFileBlob, houseSays, t]);

  // Vollständiges Mehr-Menü (Trigger + Inhalt) pro Datei — für die Galerie-Tiles.
  const renderFileMenu = useCallback((file: CloudFile): ReactNode => (
    <AppMenu
      actions={fileMenuActions(file)}
      trigger={<AppMenuDotsButton label={t('cloud.entryMenu', { name: file.name })} />}
    />
  ), [fileMenuActions, t]);

  // 4317: Wolke › „Auf diesem Handy" as a sub-view (as „Geräte" is).
  const phoneNode = owner && phoneGalleryHere && phoneView ? (
      <>
        <PhoneGalleryView
          mode="browse"
          rootLabel={t('cloud.title')}
          nav={{ onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }}
          onBack={() => subBack(() => setPhoneView(false))}
          onSendToChat={(load, subtitle) => requestSendToChat({ subtitle, load })}
          onToCloud={(load) => setPlaceLoad(() => load)}
        />
        {placeLoad && (
          <CloudPlaceDialog
            open
            loadFiles={placeLoad}
            onClose={() => setPlaceLoad(null)}
            onDone={(count, folderName) => {
              setPlaceLoad(null);
              showAppToast({ text: t('cloud.place.done', { count, folder: folderName }), type: 'success' });
            }}
          />
        )}
      </>
  ) : null;

  // 598k: Nest-Verwaltung als Unteransicht der Wolke — rendert den vollen
  // „Geräte & Sicherung"-Screen (Geräte-Liste, Abgleich, Nest-Bereichs-
  // Verteilung). Zuvor nur unter Wolke → Einstellungen erreichbar.
  const homeNode = owner && nestView === 'home' ? (
      <CloudDeviceBackupTab
        key={devicesConnect ? "connect" : "list"}
        initialConnectOpen={devicesConnect}
        onBack={() => subBack(() => { setNestView(null); setDevicesConnect(false); })}
        onOpenNest={(url) => openSubFrom("devices", () => setNestPageUrl(url))}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
  ) : null;

  // 4225y: Konto-Rettung (designer 4225ae: one place, one name — its own page).
  const rescueNode = owner && nestRescueFrom ? (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={t('settings.nestRecoveryTitle')}
          titleIcon={<LifeBuoy size={20} className="text-icon-amber" aria-hidden="true" />}
          onBack={() => { setNestPageUrl(nestRescueFrom); setNestRescueFrom(null); }}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <div className="max-w-lg mx-auto">
            <NestRecoveryCard
              t={t}
              endpointKey={nestEndpoints.map((e) => e.url).join('|')}
            />
          </div>
        </div>
      </div>
  ) : null;

  // 4225x: the page of one byte area (from the root rows or the Nest page).
  const areaNode = owner && nestArea ? (
      <NestAreaPage
        // 7245: another area or Nest is another page — no folder left open from the one before.
        key={`${nestArea.fromNest ?? ''}|${nestArea.area}`}
        area={nestArea.area}
        nestName={nestArea.nestName}
        onBack={() => { setNestPageUrl(nestArea.fromNest); setNestArea(null); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
  ) : null;

  // 4225w: the Nest page (from the card on the root).
  // 4873o: the Nest page also stands as the column before its rescue or area page.
  const nestPageShownUrl = nestPageUrl ?? nestRescueFrom ?? nestArea?.fromNest ?? null;
  const nestPageEndpoint = nestPageShownUrl ? nestEndpoints.find((e) => e.url === nestPageShownUrl) ?? null : null;
  const nestPageNode = owner && nestPageEndpoint ? (
      <NestPage
        endpoint={nestPageEndpoint}
        onBack={() => { subBack(() => { setNestPageUrl(null); setNestRescueFrom(null); setNestArea(null); }); reloadNestEndpoints(); }}
        onRemoved={() => { subBack(() => setNestPageUrl(null)); reloadNestEndpoints(); }}
        onOpenArea={(area, name) => { setNestArea({ area, nestName: name, fromNest: nestPageEndpoint.url }); setNestPageUrl(null); }}
        onOpenRescue={() => { setNestRescueFrom(nestPageEndpoint.url); setNestPageUrl(null); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
  ) : null;

  // 598k: Nest-Kopplung („Nest hinzufügen") als Unteransicht — der gegenseitige
  // 6-Zeichen-Code-Flow (AddNestCard). Erreichbar über das „+"-Menü.
  const pairNode = owner && nestView === 'pair' ? (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={t('settings.nestAddTitle')}
          titleIcon={<Server size={20} className="text-icon-teal" aria-hidden="true" />}
          onBack={() => subBack(() => { setNestPairCode(null); setNestView(null); })}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <div className="max-w-lg mx-auto">
            <AddNestCard
              key={nestPairCode?.nonce ?? 'pair'}
              t={t}
              initialCode={nestPairCode?.code}
              onLinked={() => { setNestPairCode(null); setNestView('home'); }}
            />
          </div>
        </div>
      </div>
  ) : null;

  // 4873o (0.1.120): Wolke on the column frame — level 1 the folders, level 2
  // the page opened from them (this phone, devices, a Nest, a byte area,
  // adding a Nest), level 3 a Nest's rescue or byte area beside its Nest page.
  // One page at a time next to the folders: opening one closes the one before.
  const closeSubs = () => {
    setPhoneView(false); setNestView(null); setNestPageUrl(null); setNestRescueFrom(null); setNestArea(null);
    setAddView(false); setDevicesConnect(false); setNestPairCode(null);
  };
  const openSub = (open: () => void) => {
    subBackRef.current = []; enteredDirectRef.current = false;
    closeSubs();
    open();
  };
  /** 6050l: a page opened from another Wolke page — back returns to `from`. */
  const openSubFrom = (from: CloudSubPage, open: () => void) => {
    subBackRef.current = [...subBackRef.current, from];
    closeSubs();
    open();
  };
  /** 6050l: back out of the open Wolke page (see `subBackRef`). */
  const subBack = (close: () => void) => {
    const step = cloudSubBack(subBackRef.current, enteredDirectRef.current);
    subBackRef.current = step.rest;
    if (step.to === "outside") { enteredDirectRef.current = false; onBack(); return; }
    close();
    if (step.to === "add") setAddView(true);
    else if (step.to === "devices") setNestView('home');
  };

  // 5121: „Hinzufügen" — every row opens what the „Neu" submenu and the menu opened before.
  const addNode = owner && addView ? (
      <CloudAddPage
        atRoot={currentParentId === null}
        hasNest={nestEndpoints.length > 0}
        bookmarkMode={topBookmarkMode}
        onBack={() => subBack(() => setAddView(false))}
        onAddNest={() => openSubFrom("add", () => setNestView('pair'))}
        // 5121ad: the sheet stands in the Wolke level, which a narrow window
        // does not draw while this page is open — close the page first.
        onConnectOwnCloud={() => { setAddView(false); setWalletOpen(true); }}
        onConnectDevice={() => openSubFrom("add", () => { setDevicesConnect(true); setNestView('home'); })}
        onNewFolder={() => { setAddView(false); setCreateName(''); setCreateDialogOpen(true); }}
        // 5121ad: the page picks the file itself (the Wolke's own input is not
        // drawn on a narrow window while this page is open).
        onUploadFile={(e) => { void handleFileSelected(e); setAddView(false); }}
        onAddBookmark={() => { setAddView(false); handleOpenBookmarkDialog(); }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
  ) : null;

  const subOpen = phoneNode ? "phone" : homeNode ? "devices" : (rescueNode || areaNode || nestPageNode) ? "nest" : pairNode ? "pair" : addNode ? "add" : null;
  const subLevels: ColumnLevel[] = [];
  if (phoneNode) subLevels.push({ id: "phone", title: t('cloud.title'), node: phoneNode });
  else if (homeNode) subLevels.push({ id: "devices", title: t('cloud.title'), node: homeNode });
  else if (rescueNode) {
    if (nestPageNode) subLevels.push({ id: "nest", key: nestPageShownUrl ?? undefined, title: t('cloud.title'), node: nestPageNode });
    subLevels.push({ id: "rescue", title: t('settings.nestRecoveryTitle'), node: rescueNode });
  } else if (areaNode) {
    if (nestPageNode && nestArea?.fromNest) subLevels.push({ id: "nest", key: nestPageShownUrl ?? undefined, title: t('cloud.title'), node: nestPageNode });
    subLevels.push({ id: "area", title: t('cloud.title'), node: areaNode });
  } else if (nestPageNode) subLevels.push({ id: "nest", key: nestPageShownUrl ?? undefined, title: t('cloud.title'), node: nestPageNode });
  else if (pairNode) subLevels.push({ id: "pair", title: t('settings.nestAddTitle'), node: pairNode });
  else if (addNode) subLevels.push({ id: "add", title: t('cloud.add.title'), node: addNode });

  const mainNode = (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      {/* 1309: Wolke nutzt jetzt denselben AppHeader wie alle anderen Screens.
          Breadcrumb-Navigation sitzt im `leadingContent`-Slot statt eigenen
          Header-Pfad. Plus-Knopf (Ordner/Upload-Dropdown) zentral, Filter +
          Mode-Picker + Wallet-Settings als `rightExtra`. */}
      <AppHeader
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        srTitle={crumbs.map(c => c.name).join(' / ')}
        /* 4953f: only on the top level, not inside a folder. */
        moduleGear={crumbs.length === 1 ? { module: "cloud", onSettings: onOpenCloudSettings } : undefined}
        leadingContent={
          // Pfadleiste (0.1.40). Die aktive Ebene ist hier der Kopf-Titel des
          // Screens, darum `currentAs="h1"` — das ändert nur das Element, die
          // Optik der Kette gehört dem Baustein. Das Kürzen bei zu wenig Platz
          // (erste Stufe, Auslassung, die letzten beiden) macht ebenfalls der
          // Baustein; vorher schob die Kette waagerecht über den Rand.
          <Breadcrumb
            items={crumbs.map((c) => ({ id: c.id ?? 'root', label: c.name }))}
            onNavigate={(i) => navigateToCrumb(i)}
            ariaLabel={t('cloud.breadcrumbAria')}
            currentAs="h1"
            className="flex-1"
          />
        }
        // 5121: the „Neu" submenu moved to the page „Hinzufügen" (button at the
        // bottom). On the top level only the global entries stay; the filter
        // and the view mode only in a folder. „Speicher-Pfad wählen" and
        // „Verbundene Anbieter" left the menu (5121p): Einstellungen › Wolke ›
        // „Eigene Cloud", and „Eigene Cloud verbinden" under „Hinzufügen".
        actions={[
          ...(currentParentId !== null
            ? [{
                // 1226b: Aufräum-Filter — nur Dateien anzeigen, die jetzt gelöscht werden dürfen.
                id: "filterDeletable",
                label: filterDeletableReady ? t('cloud.filterDeletableReadyOff') : t('cloud.filterDeletableReady'),
                icon: Filter,
                active: filterDeletableReady,
                onClick: () => setFilterDeletableReady((v) => !v),
              }]
            : []),
          // 1228a (Card 10.6): Anzeige-Modus pro Ordner. Nur in Unterordnern.
          ...(currentParentId !== null
            ? [{
                id: "viewMode",
                label: t('cloud.gallery.modePickerAria'),
                icon: LayoutGrid,
                submenu: [
                  { id: "mode-list", label: t('cloud.gallery.modeList'), icon: ListIcon, active: folderMode === 'list', onClick: () => handlePickMode('list') },
                  { id: "mode-gallery", label: t('cloud.gallery.modeGallery'), icon: LayoutGrid, active: folderMode === 'gallery', onClick: () => handlePickMode('gallery') },
                  { id: "mode-video", label: t('cloud.gallery.modeVideoGallery'), icon: VideoIcon, active: folderMode === 'video-gallery', onClick: () => handlePickMode('video-gallery') },
                ],
              }]
            : []),
        ]}
      />

      {/* 1253b (Card 10.18): Tag-Filter — nur in Unter-Ordnern sichtbar
          (Top-Ebene hat keine Dateien). Kommagetrennte Eingabe = AND-Filter. */}
      {currentParentId !== null && !showTrash && (
        <div className="px-4 py-2 border-b border-line">
          {/* Suchform des Eingabefelds (0.1.37): Lupe und Leeren-Kreuz gehören
              dem Baustein — vorher standen beide daneben, das Kreuz nur
              36 px gross und ohne Fokus-Rückgabe ins Feld. */}
          <TextField
            form="search"
            value={tagFilter}
            onChange={setTagFilter}
            placeholder={t('cloud.tags.filterPlaceholder')}
            ariaLabel={t('cloud.tags.filterAria') as string}
            size="sm"
          />
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleFileSelected}
        aria-hidden="true"
      />

      <div className="flex-1 overflow-y-auto p-4">
        {/* 1445q: Die Liste der eigenen Geraete liegt im Schluessel-Speicher —
            an ihr haengt, wem der Abgleich ueberhaupt etwas schickt. Kam ein
            gerade hinzugekommenes Geraet nicht hinein, bekommt es nichts, und
            ohne diesen Hinweis waere das nirgends zu sehen. 2949t: dazu das
            Verzeichnis der Wolke selbst (CLOUD_STORAGE_KEYS). */}
        <StorageFailureNotice
          keys={CLOUD_STORAGE_KEYS}
          title={t('cloud.storageNotSavedTitle')}
          fullBody={t('cloud.storageNotSavedBody')}
          className="mb-3"
        />

        {!owner && (
          <p className="text-center text-fg-muted py-8">{t('cloud.notLoggedIn')}</p>
        )}

        {/* 1242: Papierkorb-Ansicht. Ersetzt den normalen Listen-Render
            komplett — eigener Zurück-Knopf, eigene Toolbar mit
            „Alles endgültig löschen". */}
        {owner && showTrash && (
          <>
            <div className="flex items-center justify-between gap-3 mb-3">
              <button
                type="button"
                onClick={() => setShowTrash(false)}
                aria-label={t('common.back')}
                data-device-back
                className="flex items-center gap-2 px-3 py-2 text-sm text-fg-muted hover:bg-fg/10 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
              >
                <ArrowLeft className="rtl-mirror" size={18} aria-hidden="true" />
                <span>{t('cloud.title')}</span>
              </button>
              {/* Gefahr, aber nicht die Haupt-Aktion der Seite → weiche
                  Stufe (0.1.7). */}
              <Button
                variant="soft"
                tone="danger"
                size="sm"
                onClick={() => void handleEmptyTrash()}
                disabled={busy === 'empty-trash' || trashFiles.length === 0}
              >
                <Trash2 size={16} aria-hidden="true" />
                <span>{t('cloud.trash.emptyAll')}</span>
              </Button>
            </div>
            <div className="mb-3 px-1">
              <h2 className="text-xl font-semibold text-fg flex items-center gap-2">
                <Trash2 size={20} className="text-fg-muted" aria-hidden="true" />
                {t('cloud.trash.title')}
              </h2>
              <p className="text-sm text-fg-muted mt-1">{t('cloud.trash.intro')}</p>
            </div>
            {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
            <LiveRegion tone="assertive">
            {trashError && (
              <div className="mb-3 p-3 bg-warning-soft border border-warning/30 rounded-lg text-warning text-sm flex items-start justify-between gap-2">
                <span>{trashError}</span>
                <button
                  onClick={() => setTrashError(null)}
                  aria-label={t('common.close')}
                  className="p-1 -m-1 hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            )}
            </LiveRegion>
            {trashLoading && (
              <div className="flex items-center justify-center py-8 gap-2 text-fg-muted">
                <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                <span>{t('cloud.trash.loading')}</span>
              </div>
            )}
            {!trashLoading && trashFiles.length === 0 && (
              <p className="text-center text-fg-muted py-8">{t('cloud.trash.empty')}</p>
            )}
            {!trashLoading && trashFiles.length > 0 && (
              <ul aria-label={t('cloud.trash.listAria')} className="space-y-1">
                {trashFiles.map((file) => (
                  <li
                    key={`trash-${file.id}`}
                    className="flex items-center gap-3 p-3 rounded-lg bg-surface hover:bg-surface min-h-[56px]"
                  >
                    <FileText size={22} className="text-fg-muted shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-fg">{file.name}</div>
                      <div className="text-xs text-fg-muted space-y-0.5">
                        <div>
                          {formatBytes(
                            file.source_space_id
                              ? plaintextSizeFromPwcv1(file.size_bytes ?? 0)
                              : plaintextSizeFromEncrypted(file.size_bytes ?? 0, file.created_at),
                          )} · {file.mime_type || 'application/octet-stream'}
                        </div>
                        {file.deleted_at && (
                          <div>{t('cloud.trash.deletedAt', { date: formatDateDe(file.deleted_at) })}</div>
                        )}
                      </div>
                    </div>
                    {/* Wiederherstellen ist die harmlose Neben-Aktion neben dem
                         endgültigen Löschen — grauer Standard-Knopf (0.1.7),
                         kein Palette-Ton. */}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleRestore(file)}
                      disabled={busy === `restore-${file.id}`}
                      aria-label={t('cloud.trash.restoreAria', { name: file.name })}
                      className="min-w-[44px]"
                    >
                      <Undo2 size={16} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('cloud.trash.restore')}</span>
                    </Button>
                    <Button
                      variant="soft"
                      tone="danger"
                      size="sm"
                      onClick={() => void handlePurge(file)}
                      disabled={busy === `purge-${file.id}`}
                      aria-label={t('cloud.trash.purgeAria', { name: file.name })}
                      className="min-w-[44px]"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('cloud.trash.purge')}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {owner && !showTrash && loading && (
          <div className="flex items-center justify-center py-8 gap-2 text-fg-muted">
            <Loader2 size={20} className="animate-spin" aria-hidden="true" />
            <span>{t('cloud.loading')}</span>
          </div>
        )}

        {owner && busy && (
          <div className="flex items-center justify-center py-3 gap-2 text-icon-teal text-sm">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            <span>{busy === 'upload' ? t('cloud.uploadingEncrypted') : busy.startsWith('download-') ? t('cloud.downloadingDecrypted') : t('cloud.working')}</span>
          </div>
        )}

        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
        {shownError && (
          <div className="mb-4 p-3 bg-danger-soft border border-danger/30 rounded-lg text-danger text-sm flex items-start justify-between gap-2">
            <span>{shownError}</span>
            <button
              onClick={() => { setError(null); setDialogError(null); }}
              aria-label={t('common.close')}
              className="p-1 -m-1 hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        </LiveRegion>

        {/* 5739: a Nest invitation at the top of the Wolke root — the offer's
            card and dialog, the notice after „Annehmen", a child's notice. */}
        {owner && !showTrash && currentParentId === null && <NestInviteGuestView />}

        {/* 5121 (4225w): the Wolke root with a Nest — the Nest card, the groups
            „Im Nest" and „Deine Geräte", the root's own entries, Papierkorb,
            and „Hinzufügen" at the very bottom (rendered below with the list). */}
        {nestRoot && (
          <div className="space-y-4 mb-4">
            {nestEndpoints.map((ep) => (
              <NestRootCard key={ep.url} endpoint={ep} current={nestPageShownUrl === ep.url} onOpen={() => openSub(() => setNestPageUrl(ep.url))} />
            ))}
            {/* 4225x: Fotos / Videos / Dokumente on the Nest, each its own page. */}
            <NestAreaRows
              endpoints={nestEndpoints}
              onOpen={(area) => openSub(() => setNestArea({ area, nestName: null, fromNest: null }))}
            />
            <Group title={t('settings.devicesListTitle')}>
              {/* 4317: „Auf diesem Handy" — the phone's own photos; Android app only. */}
              {phoneGalleryHere && (
                <ListRow
                  icon={<Smartphone size={22} className="text-icon-teal" aria-hidden="true" />}
                  label={t('cloud.phoneGallery.title')}
                  sublabel={t('cloud.phoneGallery.rootSubtitle')}
                  ariaLabel={t('cloud.phoneGallery.openAria')}
                  current={subOpen === "phone"}
                  onClick={() => openSub(() => setPhoneView(true))}
                />
              )}
              <ListRow
                icon={<MonitorSmartphone size={22} className="text-icon-teal" aria-hidden="true" />}
                label={t('cloud.nest.title')}
                sublabel={t('cloud.nest.rootSubtitle')}
                ariaLabel={t('cloud.nest.openAria')}
                current={subOpen === "devices"}
                onClick={() => openSub(() => setNestView('home'))}
              />
            </Group>
          </div>
        )}

        {owner && !showTrash && !loading && entries.length === 0 && !nestRoot && (
          <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
            <div className="w-20 h-20 bg-surface rounded-full flex items-center justify-center text-icon-teal mb-2">
              <Cloud size={40} aria-hidden="true" />
            </div>
            <h3 className="text-xl font-semibold text-fg">{t('cloud.yourCloud')}</h3>
            <p className="text-fg-muted max-w-xs text-sm leading-relaxed">{t('cloud.emptyHint')}</p>
            {currentParentId === null && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {phoneGalleryHere && (
                  <button
                    type="button"
                    onClick={() => openSub(() => setPhoneView(true))}
                    aria-current={subOpen === "phone" ? "true" : undefined}
                    aria-label={t('cloud.phoneGallery.openAria')}
                    className={`flex items-center gap-2 px-3 py-2 text-sm text-fg-muted hover:bg-surface-2 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] ${subOpen === "phone" ? "bg-surface-2" : "bg-surface"}`}
                  >
                    <Smartphone size={16} aria-hidden="true" />
                    <span>{t('cloud.phoneGallery.title')}</span>
                  </button>
                )}
                {/* 607n: Auch im leeren Zustand erreichbar — die Geräte-Übersicht
                    (früher als „Nest" geframt). Geräte sind vom Nest entkoppelt:
                    immer da, auch ohne Nest. */}
                <button
                  type="button"
                  onClick={() => openSub(() => setNestView('home'))}
                  aria-current={subOpen === "devices" ? "true" : undefined}
                  aria-label={t('cloud.nest.openAria')}
                  className={`flex items-center gap-2 px-3 py-2 text-sm text-fg-muted hover:bg-surface-2 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px] ${subOpen === "devices" ? "bg-surface-2" : "bg-surface"}`}
                >
                  <MonitorSmartphone size={16} aria-hidden="true" />
                  <span>{t('cloud.nest.title')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowTrash(true)}
                  aria-label={t('cloud.trash.openAria')}
                  className="flex items-center gap-2 px-3 py-2 text-sm text-fg-muted bg-surface hover:bg-surface-2 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
                >
                  <Trash2 size={16} aria-hidden="true" />
                  <span>{t('cloud.trash.title')}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* 1226b: Filter-aktiv, aber nichts gefunden — eigene Erklärungs-Zeile,
            damit der Nutzer nicht denkt, der Ordner sei leer. */}
        {owner && !showTrash && filterDeletableReady && entries.length === 0 && hasFilesInFolder && (
          <p className="text-sm text-fg-muted px-1 py-2">{t('cloud.filterDeletableReadyEmpty')}</p>
        )}

        {/* 1228a (Card 10.6): Galerie- oder Video-Galerie-Modus. Ordner-Liste
            rendert dann oben als kompakter Streifen (Navigation muss bleiben),
            danach das Bild-/Video-Raster mit Datums-Cluster. Lesezeichen-
            Dateien (`external_url`) bleiben außen vor — sie haben keinen
            Aregoland-Blob zum Decryptieren. */}
        {owner && !showTrash && folderMode !== 'list' && entries.length > 0 && (
          <>
            {folders.length > 0 && (
              <ul aria-label={t('cloud.gallery.subfoldersAria')} className="flex flex-wrap gap-2 mb-4">
                {folders.map((f) => (
                  <li key={`gallery-folder-${f.id}`}>
                    <button
                      type="button"
                      onClick={() => openFolder(f)}
                      aria-label={t('cloud.openFolder', { name: f.name })}
                      className="flex items-center gap-2 px-3 py-2 bg-surface hover:bg-surface-2 rounded-lg text-sm text-fg min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                    >
                      <Folder size={16} className="text-icon-teal" aria-hidden="true" />
                      <span className="truncate max-w-[160px]">{f.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <CloudFolderGalleryView
              mode={folderMode === 'video-gallery' ? 'video-gallery' : 'gallery'}
              files={files
                .filter((f) => !f.external_url)
                .filter((f) => !filterDeletableReady || isDeletableNow(f.deletable_after))
                .filter((f) => {
                  // 1253b: Tag-Filter (AND).
                  const terms = tagFilter
                    .split(',')
                    .map((s) => s.trim().toLowerCase())
                    .filter((s) => s.length > 0);
                  if (terms.length === 0) return true;
                  const fileTags = (f.tags ?? []).map((t) => t.toLowerCase());
                  return terms.every((term) => fileTags.includes(term));
                })
                .map<GalleryFileItem>((f) => ({
                  id: f.id,
                  name: f.name,
                  mime: f.mime_type || 'application/octet-stream',
                  createdAt: f.created_at,
                  tags: Array.isArray(f.tags) ? f.tags : [],
                  sizeBytes: f.size_bytes,
                  contentKey: f.storage_key,
                }))}
              loadBlob={(item) => {
                const file = files.find((f) => f.id === item.id);
                if (!file) return Promise.reject(new Error('file_missing'));
                return loadFileBlob(file);
              }}
              loadPreview={async (item) => {
                // „nur Vorschau"-Geräte (mirror) zeigen das Spiegelbild statt
                // des Vollbilds; „behalten"-Geräte (storage) zeigen kleine Bilder
                // scharf (851 Stufe 2). Videos und große Dateien laden auch dort
                // nicht von selbst voll (2949) — sie zeigen das Spiegelbild.
                if (galleryAutoLoadsFull(item)) {
                  const mode = await getOwnCloudDeviceMode();
                  if (mode !== 'mirror') return null;
                }
                const file = files.find((f) => f.id === item.id);
                // Erst der lokale Vorschau-Cache (passend zum aktuellen Inhalt);
                // sonst das winzige Companion-Spiegelbild aus der Cloud holen
                // (851 Option B) — KEIN Vollbild.
                const cached = await getPreview(item.id, file?.storage_key);
                if (cached) return cached;
                return file && owner ? fetchPreviewCompanion(owner, file) : null;
              }}
              renderTileMenu={(item) => {
                const file = files.find((f) => f.id === item.id);
                return file ? renderFileMenu(file) : null;
              }}
              saves={fileSaves}
            />
          </>
        )}

        {owner && !showTrash && folderMode === 'list' && entries.length > 0 && (
          <ul
            ref={listRef}
            tabIndex={0}
            role="listbox"
            aria-label={t('cloud.entriesAria')}
            onKeyDown={handleListKeyDown}
            className="space-y-1 focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded"
          >
            {/* 4317: „Auf diesem Handy" — the phone's own photos, above „Geräte"; Android app only. */}
            {currentParentId === null && !nestRoot && phoneGalleryHere && (
              <li className={`flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface ${subOpen === "phone" ? "bg-surface-2" : ""}`}>
                <button
                  type="button"
                  onClick={() => openSub(() => setPhoneView(true))}
                  aria-current={subOpen === "phone" ? "true" : undefined}
                  aria-label={t('cloud.phoneGallery.openAria')}
                  aria-describedby="cloud-row-phoneGallery"
                  className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                >
                  <Smartphone size={22} className="text-icon-teal shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-fg">{t('cloud.phoneGallery.title')}</div>
                    <div id="cloud-row-phoneGallery" className="truncate text-xs text-fg-muted">{t('cloud.phoneGallery.rootSubtitle')}</div>
                  </div>
                  <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                </button>
              </li>
            )}
            {/* 607n: Top-Level Geräte-Eintrag (früher als „Nest" geframt). Nur
                auf der Wolke-Wurzel sichtbar; öffnet die Geräte-Übersicht
                („Geräte & Sicherung"). Die Geräte-Liste ist vom Nest entkoppelt:
                immer erreichbar, auch ohne Nest. Das Nest sitzt als eigene
                Sektion („Dein Nest") auf demselben Screen darunter. */}
            {currentParentId === null && !nestRoot && (
              <li className={`flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface ${subOpen === "devices" ? "bg-surface-2" : ""}`}>
                <button
                  type="button"
                  onClick={() => openSub(() => setNestView('home'))}
                  aria-current={subOpen === "devices" ? "true" : undefined}
                  aria-label={t('cloud.nest.openAria')}
                  aria-describedby="cloud-row-nest"
                  className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                >
                  <MonitorSmartphone size={22} className="text-icon-teal shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-fg">{t('cloud.nest.title')}</div>
                    <div id="cloud-row-nest" className="truncate text-xs text-fg-muted">{t('cloud.nest.rootSubtitle')}</div>
                  </div>
                  <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                </button>
              </li>
            )}
            {/* 1242: Top-Level Papierkorb-Eintrag. Nur auf der Wolke-Wurzel
                sichtbar; öffnet den Trash-View statt eines Ordners. */}
            {currentParentId === null && !nestRoot && (
              <li className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
                <button
                  type="button"
                  onClick={() => setShowTrash(true)}
                  aria-label={t('cloud.trash.openAria')}
                  className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                >
                  <Trash2 size={22} className="text-fg-muted shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-fg">{t('cloud.trash.title')}</div>
                  </div>
                  <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                </button>
              </li>
            )}
            {entries.map((entry, i) => (
              <li
                key={`${entry.kind}-${entry.id}`}
                role="option"
                aria-selected={i === focusIndex}
                className={`flex flex-wrap items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] ${i === focusIndex ? 'bg-surface' : 'hover:bg-surface'}`}
              >
                <button
                  onClick={() => {
                    setFocusIndex(i);
                    if (entry.kind === 'folder') {
                      const folder = folders.find((f) => f.id === entry.id);
                      if (folder) openFolder(folder);
                    } else {
                      const file = files.find((f) => f.id === entry.id);
                      if (file) void handleDownload(file);
                    }
                  }}
                  className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                  aria-label={entry.kind === 'folder' ? t('cloud.openFolder', { name: entry.name }) : t('cloud.downloadFile', { name: entry.name })}
                  // The label replaces the row's content for a screen reader (7088).
                  aria-describedby={entry.kind === 'file' ? `cloud-entry-${entry.id}` : undefined}
                >
                  {entry.kind === 'folder' ? (
                    <Folder size={22} className="text-icon-teal shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText size={22} className="text-fg-muted shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-fg flex items-center gap-2">
                      <span className="truncate">{entry.name}</span>
                    </div>
                    {entry.kind === 'file' && (
                      <div id={`cloud-entry-${entry.id}`} className="text-xs text-fg-muted space-y-0.5">
                        <div>
                          {formatBytes(
                            entry.sourceSpaceId
                              ? plaintextSizeFromPwcv1(entry.size ?? 0)
                              : plaintextSizeFromEncrypted(entry.size ?? 0, entry.createdAt),
                          )} · {entry.mime || 'application/octet-stream'}
                        </div>
                        {/* 1226b: Erstellungs-Datum als Standard-Info-Zeile. */}
                        {entry.createdAt && (
                          <div>{t('cloud.createdAt', { date: formatDateDe(entry.createdAt) })}</div>
                        )}
                        {/* Cross-Owner-Herkunft. */}
                        {entry.sourceSpaceId && (
                          <div className="text-icon-teal">
                            {t('cloud.receivedFromSpace', {
                              spaceName: entry.sourceSpaceName || entry.sourceSpaceId,
                              date: formatDateDe(entry.receivedAt || entry.createdAt),
                            })}
                          </div>
                        )}
                        {entry.deleteRequest && <DeleteAnswerLine request={entry.deleteRequest} />}
                        {/* Lösch-Kennzeichen — reif vs. künftig farbig differenzieren. */}
                        {entry.deletableAfter && (
                          <div className={isDeletableNow(entry.deletableAfter) ? 'text-warning' : 'text-fg-muted'}>
                            {isDeletableNow(entry.deletableAfter)
                              ? t('cloud.deletableAfterReady')
                              : t('cloud.deletableAfter', { date: formatDateDe(entry.deletableAfter) })}
                          </div>
                        )}
                        {/* 1253b: Tag-Chips. */}
                        {entry.tags && entry.tags.length > 0 && (
                          <div
                            className="flex flex-wrap gap-1 pt-1"
                            aria-label={t('cloud.tags.listAria') as string}
                          >
                            {entry.tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center gap-1 rounded-full bg-icon-teal-soft px-2 py-0.5 text-[11px] text-icon-teal border border-icon-teal/30"
                              >
                                <TagIcon size={10} aria-hidden="true" />
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </button>
                <AppMenu
                  trigger={<AppMenuDotsButton label={t('cloud.entryMenu', { name: entry.name })} />}
                  actions={entry.kind === 'folder'
                    ? [
                        {
                          id: 'rename',
                          label: t('cloud.rename'),
                          icon: Pencil,
                          onClick: () => { setRenameTarget({ kind: 'folder', id: entry.id, name: entry.name }); setRenameName(entry.name); },
                        },
                        {
                          id: 'move',
                          label: t('cloud.move'),
                          icon: FolderInput,
                          onClick: () => setMoveTarget({ kind: 'folder', id: entry.id, name: entry.name }),
                        },
                        // 1224b/577d/1224c: Chain, Auslagern-Filter und Lesezeichen-Modus
                        // nur an Top-Ordnern — sie leben am Top-Vorfahren, Unterordner erben.
                        ...(currentParentId === null
                          ? [
                              {
                                id: 'providers',
                                label: t('cloud.providers.menuLabel'),
                                icon: Cloud,
                                onClick: () => void openChainSheet(entry.id, entry.name),
                              },
                              {
                                id: 'offload',
                                label: t('cloud.offload.menuLabel'),
                                icon: PackageOpen,
                                onClick: () => void openOffloadSheet(entry.id, entry.name),
                              },
                              {
                                id: 'bookmark-mode',
                                label: entry.bookmarkMode
                                  ? t('cloud.bookmarkModeDisable')
                                  : t('cloud.bookmarkModeEnable'),
                                icon: Bookmark,
                                active: !!entry.bookmarkMode,
                                onClick: () => void handleToggleBookmarkMode(entry.id, !(entry.bookmarkMode)),
                              },
                            ]
                          : []),
                        {
                          id: 'delete',
                          label: t('cloud.delete'),
                          icon: Trash2,
                          danger: true,
                          separatorBefore: true,
                          onClick: () => void handleDelete(entry),
                        },
                      ]
                    // 270b: Datei-Aktionen aus der geteilten `fileMenuActions`-
                    // Funktion — identische Einträge wie die Galerie-Tiles,
                    // inkl. eigenem Trennstrich + Löschen.
                    : (() => {
                        const file = files.find((f) => f.id === entry.id);
                        return file ? fileMenuActions(file) : [];
                      })() }
                />
                {entry.kind === 'file' && <FileSaveResult save={fileSaves.at(entry.id)} className="basis-full" />}
              </li>
            ))}
          </ul>
        )}

        {/* 5121: with a Nest, Papierkorb stands as its own card under the root's entries. */}
        {nestRoot && (
          <SettingsCard padding="none" className={entries.length > 0 ? "mt-4" : undefined}>
            <ListRow
              icon={<Trash2 size={22} className="text-fg-muted" aria-hidden="true" />}
              label={t('cloud.trash.title')}
              ariaLabel={t('cloud.trash.openAria')}
              onClick={() => setShowTrash(true)}
            />
          </SettingsCard>
        )}

        {/* 5121: „Hinzufügen" at the very bottom — on the root and in every folder. */}
        {owner && !showTrash && !loading && (
          <div className="mt-4">
            <AddEntryButton
              form="card"
              label={t('cloud.add.title')}
              aria-current={subOpen === "add" ? "true" : undefined}
              onClick={() => openSub(() => setAddView(true))}
            />
          </div>
        )}
      </div>

      {/* Ordner-Anlegen-Dialog */}
      <CenteredDialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)}>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t('cloud.newFolder')}</DialogTitle>
            <DialogDescription className="sr-only">{t('cloud.newFolderDesc')}</DialogDescription>
            <TextField
              value={createName}
              onChange={setCreateName}
              onKeyDown={(e) => { if (e.key === 'Enter' && createName.trim()) void handleCreateFolder(); }}
              placeholder={t('cloud.folderNamePlaceholder')}
              autoFocus
              ariaLabel={t('cloud.folderNameAria')}
            />
            {dialogErrorView}
            <div className="flex justify-end gap-2 mt-4">
              <DialogClose asChild>
                <Button variant="ghost">
                  {t('common.cancel')}
                </Button>
              </DialogClose>
              <Button
                onClick={() => void handleCreateFolder()}
                disabled={!createName.trim() || busy === 'create'}
              >
                {t('cloud.create')}
              </Button>
            </div>
          </CenteredDialog>

      {/* Umbenennen-Dialog */}
      <CenteredDialog open={renameTarget != null} onClose={() => { setRenameTarget(null); }}>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t('cloud.rename')}</DialogTitle>
            <DialogDescription className="sr-only">{t('cloud.renameDesc')}</DialogDescription>
            <TextField
              value={renameName}
              onChange={setRenameName}
              onKeyDown={(e) => { if (e.key === 'Enter' && renameName.trim()) void handleRename(); }}
              autoFocus
              ariaLabel={t('cloud.folderNameAria')}
            />
            {dialogErrorView}
            <div className="flex justify-end gap-2 mt-4">
              <DialogClose asChild>
                <Button variant="ghost">
                  {t('common.cancel')}
                </Button>
              </DialogClose>
              <Button
                onClick={() => void handleRename()}
                disabled={!renameName.trim() || busy === 'rename'}
              >
                {t('common.save')}
              </Button>
            </div>
          </CenteredDialog>

      {/* Löschen / endgültig löschen / Papierkorb leeren — die Rückfrage. */}
      <ConfirmDialog
        open={deleteAsk !== null}
        onOpenChange={(o) => { if (!o) setDeleteAsk(null); }}
        title={deleteAsk?.kind === 'purge' ? t('cloud.trash.purge')
          : deleteAsk?.kind === 'emptyTrash' ? t('cloud.trash.emptyAll')
          : t('cloud.delete')}
        description={deleteAsk?.kind === 'purge' ? t('cloud.trash.confirmPurge', { name: deleteAsk.file.name })
          : deleteAsk?.kind === 'emptyTrash' ? t('cloud.trash.confirmEmptyAll')
          : deleteAsk?.kind === 'delete'
            ? (deleteAsk.entry.kind === 'folder'
              ? t('cloud.confirmDeleteFolder', { name: deleteAsk.entry.name })
              : t('cloud.confirmDeleteFile', { name: deleteAsk.entry.name }))
            : null}
        confirmLabel={deleteAsk?.kind === 'purge' ? t('cloud.trash.purge')
          : deleteAsk?.kind === 'emptyTrash' ? t('cloud.trash.emptyAll')
          : t('cloud.delete')}
        // „Endgültig löschen" → „Ja, Endgültig löschen" läse falsch (0.1.8).
        finalLabel={deleteAsk?.kind === 'purge' || deleteAsk?.kind === 'emptyTrash' ? t('common.confirmYesDelete') : undefined}
        // 3382cg: a file only goes to the trash and can be restored there —
        // stage 2 says so. Folder delete, purge and empty trash are final and
        // keep the default „Das lässt sich nicht rückgängig machen."
        finalDescription={deleteAsk?.kind === 'delete' && deleteAsk.entry.kind === 'file'
          ? t('cloud.trash.confirmToTrashSure') : undefined}
        cancelLabel={t('common.cancel')}
        variant="delete"
        onConfirm={() => {
          const ask = deleteAsk;
          setDeleteAsk(null);
          if (ask?.kind === 'purge') void handlePurge(ask.file, true);
          else if (ask?.kind === 'emptyTrash') void handleEmptyTrash(true);
          else if (ask?.kind === 'delete') void handleDelete(ask.entry, true);
        }}
      />

      {/* Verschieben-Dialog */}
      {moveTarget && signingKey && (
        <MoveDialog
          owner={owner}
          signingKey={signingKey}
          target={moveTarget}
          onClose={() => setMoveTarget(null)}
          onDone={async () => { setMoveTarget(null); await reload(); }}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* 1224b: Provider-Chain-Sheet (Mehr-Menü auf Top-Ebene). */}
      <ProviderChainSheet
        open={chainTarget != null}
        folderName={chainTarget?.name ?? ''}
        chain={chain}
        acceptedProviders={chainAccepted}
        busy={chainBusy}
        errorMessage={chainError}
        onClose={() => setChainTarget(null)}
        onSave={(next) => void handleChainSave(next)}
        onTestConnection={signingKey && owner
          ? (provider, config) => testCloudProviderConnection(signingKey, owner, provider, config)
          : undefined}
        walletAccounts={walletAccounts.map<WalletAccountSummary>((a) => ({
          id: a.id, provider: a.provider, label: a.label, last_test_ok: a.last_test_ok,
        }))}
        onManageWallet={() => setWalletOpen(true)}
      />

      {/* 577d: Auslagern-Filter-Sheet — Datei-Arten pro Top-Ordner. */}
      <FolderOffloadSheet
        open={offloadTarget != null}
        folderName={offloadTarget?.name ?? ''}
        initialFilter={offloadFilter}
        hasProvider={offloadHasProvider}
        busy={offloadBusy}
        errorMessage={offloadError}
        onClose={() => setOffloadTarget(null)}
        onSave={(filter) => void handleOffloadSave(filter)}
      />

      {/* 1224c: Provider-Wallet-Sheet — Anbieter-Accounts pro Nutzer verwalten. */}
      <CloudProviderSettingsSheet
        open={walletOpen}
        owner={owner}
        signingKey={signingKey}
        onClose={() => setWalletOpen(false)}
        onAccountsChanged={() => void reloadWalletAccounts()}
        onTestConnection={signingKey && owner
          ? (provider, config) => testCloudProviderConnection(signingKey, owner, provider, config)
          : undefined}
      />

      {/* 1224c: Lesezeichen-Datei anlegen (Modell b). */}
      <CenteredDialog open={bookmarkTarget != null} onClose={() => { setBookmarkTarget(null); }}>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t('cloud.addBookmark')}</DialogTitle>
            <DialogDescription className="text-sm text-fg-muted mb-3">{t('cloud.bookmarkDesc')}</DialogDescription>
            <TextField
              className="mb-3"
              label={t('cloud.bookmarkNameLabel')}
              value={bookmarkName}
              onChange={setBookmarkName}
              placeholder={t('cloud.bookmarkNamePlaceholder')}
              autoFocus
            />
            <TextField
              className="mb-2"
              label={t('cloud.bookmarkUrlLabel')}
              value={bookmarkUrl}
              onChange={setBookmarkUrl}
              placeholder="https://…"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
            />
            <NoticeBox tone="danger" className="mb-3">{t('cloud.bookmarkWeakerCrypto')}</NoticeBox>
            {dialogErrorView}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost">
                  {t('common.cancel')}
                </Button>
              </DialogClose>
              <Button
                onClick={() => void handleCreateBookmark()}
                disabled={!bookmarkName.trim() || !bookmarkUrl.trim() || busy === 'bookmark-create'}
              >
                {t('common.save')}
              </Button>
            </div>
          </CenteredDialog>

      {/* 1226b: Lösch-Kennzeichen-Setzen-Dialog. */}
      <CenteredDialog
        open={deletableAfterTarget != null}
        onClose={() => { setDeletableAfterTarget(null); setDeletableAfterValue(''); }}
      >
            <DialogTitle className="text-lg font-bold text-fg mb-2">
              {t('cloud.setDeletableAfter')}
            </DialogTitle>
            <DialogDescription className="text-sm text-fg-muted mb-3">
              {t('cloud.setDeletableAfterDesc')}
            </DialogDescription>
            {/* Datums-Form des Eingabefelds (0.1.37) — kein natives Feld mehr:
                der Auswähler des Betriebssystems bringt Systemfarben und
                -schrift mit und reagiert nicht auf das Erscheinungsbild. Der
                Wert bleibt `YYYY-MM-DD`, also unverändert für den Aufrufer. */}
            <TextField
              form="date"
              value={deletableAfterValue ? deletableAfterValue.slice(0, 10) : ''}
              onChange={setDeletableAfterValue}
              ariaLabel={t('cloud.setDeletableAfter')}
            />
            {dialogErrorView}
            <div className="flex justify-between gap-2 mt-4 flex-wrap">
              {/* Warnung als Neben-Aktion → weiche Stufe. Vorher durchsichtig
                  mit Tönung erst beim Überfahren — auf dem Handy also nie. */}
              <Button
                variant="soft"
                tone="warning"
                onClick={() => void handleSubmitDeletableAfter(null)}
                disabled={busy === 'deletable-after'}
              >
                {t('cloud.setDeletableAfterClear')}
              </Button>
              <div className="flex gap-2">
                <DialogClose asChild>
                  <Button variant="ghost">
                    {t('common.cancel')}
                  </Button>
                </DialogClose>
                <Button
                  onClick={() => void handleSubmitDeletableAfter(deletableAfterValue)}
                  disabled={busy === 'deletable-after'}
                >
                  {t('common.save')}
                </Button>
              </div>
            </div>
          </CenteredDialog>

      {/* 1226b: Lösch-Anfrage-Dialog (Cross-Owner-Patient → Haus). */}
      <CenteredDialog
        open={deleteRequestTarget != null}
        onClose={() => { setDeleteRequestTarget(null); setDeleteRequestReason(''); }}
      >
            <DialogTitle className="text-lg font-bold text-fg mb-2">
              {t('cloud.deleteRequest')}
            </DialogTitle>
            <DialogDescription className="text-sm text-fg-muted mb-3">
              {t('cloud.deleteRequestDesc')}
            </DialogDescription>
            <TextField
              form="multiline"
              ariaLabel={t('cloud.deleteRequestReasonPlaceholder')}
              value={deleteRequestReason}
              onChange={setDeleteRequestReason}
              placeholder={t('cloud.deleteRequestReasonPlaceholder')}
              maxLength={500}
              rows={3}
            />
            {dialogErrorView}
            <div className="flex justify-end gap-2 mt-4">
              <DialogClose asChild>
                <Button variant="ghost">
                  {t('common.cancel')}
                </Button>
              </DialogClose>
              <Button
                variant="warn"
                onClick={() => void handleSubmitDeleteRequest()}
                disabled={busy === 'delete-request'}
              >
                {t('cloud.deleteRequestSubmit')}
              </Button>
            </div>
          </CenteredDialog>

      {/* 1243 (Card 10.17): Versionen-Sheet pro Datei. */}
      <input
        ref={newVersionInputRef}
        type="file"
        className="hidden"
        onChange={handleNewVersionSelected}
        aria-label={t('cloud.versions.uploadNewVersion')}
      />
      {versionsTarget && (
        <FileVersionsSheet
          open={versionsTarget != null}
          fileName={versionsTarget.name}
          versions={(() => {
            if (!versionsData) return [];
            // 2949: created_at is Unix ms — the former `* 1000` showed year ~55000.
            // 2996p: the current CONTENT's upload time, not the file's first upload.
            const currentAt = versionsData.current.content_at ?? versionsData.current.created_at;
            const currentCreatedAt = msToIso(currentAt) ?? '';
            // 1243 (Card 10.17): Klartext-Größe anzeigen wie in der Datei-Liste.
            // Eigene User-Wolke-Dateien sind WCv1/WCv2-verschlüsselt (das
            // Versionen-Menü ist für Lesezeichen/Cross-Owner-Kopien ausgeblendet),
            // also den Krypto-Overhead über plaintextSizeFromEncrypted abziehen.
            const list: VersionEntry[] = [{
              id: '__current__',
              size_bytes: plaintextSizeFromEncrypted(versionsData.current.size_bytes, currentAt),
              created_at: currentCreatedAt,
              archived_at: currentCreatedAt,
              is_current: true,
            }];
            for (const v of versionsData.versions) {
              list.push({
                id: v.id,
                size_bytes: plaintextSizeFromEncrypted(v.size_bytes, v.created_at),
                created_at: v.created_at,
                archived_at: v.archived_at,
                is_current: false,
              });
            }
            return list;
          })()}
          retention={versionsData?.retention ?? { mode: 'all', value: null, source: 'default' }}
          fileRetentionMode={versionsTarget.retention_mode ?? null}
          fileRetentionValue={versionsTarget.retention_value ?? null}
          busy={versionsBusy}
          errorMessage={versionsError}
          onClose={() => {
            setVersionsTarget(null);
            setVersionsData(null);
            setVersionsError(null);
          }}
          onRestore={(vid) => void handleRestoreVersion(vid)}
          onDelete={(vid) => void handleDeleteVersion(vid)}
          onChangeRetention={(mode, value) => void handleChangeRetention(mode, value)}
          onUploadNewVersion={() => newVersionInputRef.current?.click()}
        />
      )}

      {/* 1253b (Card 10.18): Tags-Sheet pro Datei. */}
      {tagsTarget && (
        <FileTagsSheet
          open={tagsTarget != null}
          fileName={tagsTarget.name}
          initialTags={tagsTarget.tags ?? []}
          busy={tagsBusy}
          errorMessage={tagsError}
          onClose={() => { setTagsTarget(null); setTagsError(null); }}
          onSave={(newTags) => void handleSaveTags(newTags)}
        />
      )}

    </div>
  );

  return <ColumnFrame module="cloud" levels={[{ id: "folders", title: t('cloud.title'), node: mainNode }, ...subLevels]} />;
}

// 1228a (Card 10.6): kleiner Toolbar-Pill-Button für den Modus-Picker.
interface MoveDialogProps {
  owner: string;
  signingKey: ReturnType<typeof getSigningKey>;
  target: { kind: EntryKind; id: string; name: string };
  onClose: () => void;
  onDone: () => Promise<void>;
  onError: (msg: string) => void;
}

/**
 * Ordner-Picker für die Verschieben-Aktion. Navigiert wie der Haupt-Screen
 * mit Breadcrumb + Liste — der Nutzer drückt unten „Hierher verschieben".
 * Der zu verschiebende Ordner selbst wird aus der Liste gefiltert; seine
 * Nachkommen sind damit nicht betretbar und scheiden als Ziel indirekt aus.
 * `moveFolder` (cloud-api) refuses cycles and the depth limit as well — there
 * is no server any more that would.
 */
function MoveDialog({ owner, signingKey, target, onClose, onDone, onError }: MoveDialogProps) {
  const { t } = useTranslation();
  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: t('cloud.title') }]);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const currentParentId = crumbs[crumbs.length - 1].id;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listFolders(owner, currentParentId)
      .then((list) => { if (!cancelled) setFolders(list.filter((f) => f.id !== target.id)); })
      .catch(() => { if (!cancelled) setFolders([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [owner, currentParentId, target.id]);
  useCloudIndexLive(async () => { setFolders((await listFolders(owner, currentParentId)).filter((f) => f.id !== target.id)); });

  const handleMoveHere = useCallback(async () => {
    setBusy(true);
    try {
      if (target.kind === 'folder') {
        await moveFolder(signingKey, owner, target.id, currentParentId);
      }
      await onDone();
    } catch (err) {
      onError(folderTreeErrorText(err, 'move_failed', t));
      onClose();
    } finally {
      setBusy(false);
    }
  }, [target, signingKey, owner, currentParentId, onDone, onError, onClose, t]);

  return (
    <CenteredDialog open onClose={onClose} padding="compact" className="[--sheet-max:80vh] flex flex-col">
          <DialogTitle className="text-lg font-bold text-fg mb-2">{t('cloud.moveTitle', { name: target.name })}</DialogTitle>
          <DialogDescription className="sr-only">{t('cloud.moveDesc')}</DialogDescription>

          {/* Pfadleiste (0.1.40) — im engen Dialog kürzt der Baustein selbst,
              statt die Kette waagerecht aus dem Rahmen zu schieben. */}
          <Breadcrumb
            items={crumbs.map((c) => ({ id: c.id ?? 'root', label: c.name }))}
            onNavigate={(i) => setCrumbs((prev) => prev.slice(0, i + 1))}
            ariaLabel={t('cloud.breadcrumbAria')}
            className="pb-2 border-b border-line"
          />

          {/* Randbündig (0.1.50, Stufe 0) im schon gepolsterten Dialog: die
              Ordner-Pille reicht bis an dessen Rand und fluchtet mit dem Titel;
              ihren eigenen Rand trägt sie als Innen-Stufe (`p-3`). */}
          <div className={`flex-1 overflow-y-auto py-2 ${FLUSH_EDGE}`}>
            {loading ? (
              <div className="flex items-center justify-center py-6 gap-2 text-fg-muted">
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                <span>{t('cloud.loading')}</span>
              </div>
            ) : folders.length === 0 ? (
              <p className="text-center text-fg-muted py-6 text-sm">{t('cloud.noSubfolders')}</p>
            ) : (
              <ul className="space-y-1">
                {folders.map((f) => (
                  <li key={f.id}>
                    <button
                      onClick={() => setCrumbs((prev) => [...prev, { id: f.id, name: f.name }])}
                      className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-2 min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                      aria-label={t('cloud.openFolder', { name: f.name })}
                    >
                      <Folder size={20} className="text-icon-teal" aria-hidden="true" />
                      <span className="flex-1 text-start truncate">{f.name}</span>
                      <ChevronRight size={16} className="text-fg-muted rtl-mirror" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <DialogClose asChild>
              <Button variant="ghost">
                {t('common.cancel')}
              </Button>
            </DialogClose>
            <Button
              onClick={() => void handleMoveHere()}
              disabled={busy}
            >
              {t('cloud.moveHere')}
            </Button>
          </div>
        </CenteredDialog>
  );
}
