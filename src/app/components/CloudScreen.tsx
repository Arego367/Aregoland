/**
 * Aregoland — Wolke-Hauptscreen (Aufgabe 1222c, Card 10.x Phase 1)
 *
 * Funktionaler Listen-Modus für die Nutzer-Wolke. Navigation wie klassisches
 * Dateisystem: Breadcrumb oben, Ordner-/Datei-Liste in der Mitte, Plus-Knopf
 * für Neu-Anlegen (Ordner / Datei-Upload), Mehr-Menü pro Eintrag (umbenennen,
 * verschieben, herunterladen, löschen).
 *
 * E2E: Datei-Upload und -Download laufen durch `cloud-crypto.ts` — der Server
 * sieht nur verschlüsselten Daten-Brei. Schlüssel-Architektur siehe Modul.
 *
 * EAA-Konformität: aria-Labels auf allen interaktiven Elementen, Focus-Ringe,
 * 44 px Touch-Ziele, Tastatur-Navigation (Pfeil hoch/runter in der Liste,
 * Enter öffnet, Esc schließt Dialoge), Kontrast WCAG-AA gegen den Bestand.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ArrowLeft, Bookmark, Cloud, ExternalLink, Folder, FileText, Link2, Plus,
  MoreVertical, FolderPlus, Settings, Upload, Pencil, Trash2, Download,
  FolderInput, ChevronRight, Loader2, X, Clock, Send, Filter,
  LayoutGrid, List as ListIcon, Video as VideoIcon,
  ShieldCheck, Signature,
  Undo2, History,
  Tag as TagIcon, Search,
} from 'lucide-react';
import FileVersionsSheet, { type VersionEntry } from '@/app/components/FileVersionsSheet';
import FileTagsSheet from '@/app/components/FileTagsSheet';
import FileShareLinksSheet from '@/app/components/FileShareLinksSheet';
import { loadIdentity, getSigningKey, getOwnCloudDeviceMode } from '@/app/auth/identity';
import {
  listFolders, listFiles, createFolder, renameFolder, moveFolder, deleteFolder,
  getUploadUrl, commitFile, getDownloadDescriptor, deleteFile, uploadBlobWithChain, fetchCloudBlob,
  getFolderProviderChain, setFolderProviderChain, testCloudProviderConnection,
  setFolderBookmarkMode, createFileBookmark,
  listFileReplicas, reportFileReplica,
  setUserFileDeletableAfter, requestCrossOwnerDeletion,
  listTrashFiles, restoreFile, purgeFile, emptyTrash,
  getFileVersions, getFileVersionUploadUrl, commitFileVersion,
  restoreFileVersion, deleteFileVersion, setFileRetention,
  setFileTags,
  DesktopOfflineQueuedError,
  type CloudFolder, type CloudFile, type FileVersionsResponse, type RetentionMode,
} from '@/app/lib/cloud-api';
import {
  listProviderAccounts, type CloudProviderAccount,
} from '@/app/lib/cloud-provider-api';
import { encryptForUpload, decryptDownload, plaintextSizeFromEncrypted } from '@/app/lib/cloud-crypto';
import { decryptFromSender, plaintextSizeFromPwcv1 } from '@/app/lib/cross-owner-crypto';
import {
  getCachedFile, putCachedFile, dropCachedFile,
} from '@/app/lib/cloud-file-cache';
import {
  broadcastCloudFileAdded, broadcastCloudFileRemoved,
  CLOUD_FILE_ADDED_EVENT, CLOUD_FILE_REMOVED_EVENT,
} from '@/app/lib/cloud-file-sync';
import {
  ProviderChainSheet, type ProviderChainEntry, type WalletAccountSummary,
} from '@/app/components/ProviderChainSheet';
import { CloudProviderSettingsSheet } from '@/app/components/CloudProviderSettingsSheet';
import {
  CloudFolderGalleryView, type GalleryFileItem,
} from '@/app/components/CloudFolderGalleryView';
import {
  type CloudFolderMode, resolveFolderMode, saveFolderModeOverride,
} from '@/app/lib/cloud-folder-mode';
import {
  CloudFirstSetupWizard, isFirstSetupDone, markFirstSetupDone,
} from '@/app/components/CloudFirstSetupWizard';
import {
  signFile, listFileSignatures, lookupSignerDisplayName, type FileSignature,
} from '@/app/lib/file-signature-api';

interface CloudScreenProps {
  onBack: () => void;
}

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
  receivedAt?: string | null;
  /** 1253: Freie Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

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

// Tag-genauer Vergleich, ob der Lösch-Termin schon erreicht ist.
function isDeletableNow(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t <= Date.now();
}

export default function CloudScreen({ onBack }: CloudScreenProps) {
  const { t } = useTranslation();

  const identity = useMemo(() => loadIdentity(), []);
  const signingKey = useMemo(() => (identity ? getSigningKey(identity) : null), [identity]);
  const owner = identity?.aregolandId ?? '';

  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: t('cloud.title') }]);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [files, setFiles] = useState<CloudFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createName, setCreateName] = useState('');

  const [renameTarget, setRenameTarget] = useState<{ kind: EntryKind; id: string; name: string } | null>(null);
  const [renameName, setRenameName] = useState('');

  const [moveTarget, setMoveTarget] = useState<{ kind: EntryKind; id: string; name: string } | null>(null);

  // 1224b: Provider-Chain-Sheet pro Top-Ordner.
  const [chainTarget, setChainTarget] = useState<{ id: string; name: string } | null>(null);
  const [chain, setChain] = useState<ProviderChainEntry[] | null>(null);
  const [chainAccepted, setChainAccepted] = useState<string[]>([]);
  const [chainBusy, setChainBusy] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  // 1224c: Provider-Wallet (Accounts pro Anbieter) und Lesezeichen-Modus.
  const [walletOpen, setWalletOpen] = useState(false);
  const [walletAccounts, setWalletAccounts] = useState<CloudProviderAccount[]>([]);
  const [bookmarkTarget, setBookmarkTarget] = useState<string | null>(null);
  const [bookmarkName, setBookmarkName] = useState('');
  const [bookmarkUrl, setBookmarkUrl] = useState('');

  // 1227e: Erst-Setup-Wizard — beim ersten Öffnen der Wolke wählt der Nutzer
  // einen Pfad (PC/Mac, OneDrive, Google Drive, Eigener Server). Wizard läuft
  // genau einmal pro Aregoland-Account, Flag in localStorage.
  const [wizardOpen, setWizardOpen] = useState(false);
  // Stellt sicher, dass die Wizard-Auto-Öffnung nur einmal pro Mount läuft —
  // sonst flackert der Dialog beim Folder-Reload.
  const wizardAutoOpenChecked = useRef(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const currentParentId = crumbs[crumbs.length - 1].id;
  // Top-Ordner = das zweite Breadcrumb-Element (das erste ist die virtuelle
  // Wolke-Root mit id=null). Wenn wir auf der Root-Ebene sind, gibt's keinen
  // Top-Ordner.
  const currentTopId = crumbs.length > 1 ? crumbs[1].id : null;

  // 1224c: Bookmark-Status des aktuellen Top-Ordners — Client-side aus dem
  // letzten geladenen Folder-State. Top-Ebene lädt alle Top-Ordner; in
  // Unterordnern wird `topBookmarkMode` aus dem zuletzt gesehenen Top-Eintrag
  // beibehalten (gepflegt im `openFolder`-Pfad weiter unten).
  const [topBookmarkMode, setTopBookmarkMode] = useState(false);

  // 1226b: Filter „nur Dateien, die jetzt gelöscht werden dürfen" — Aufräum-
  // Hilfe für 10-Jahres-Aufbewahrungs-Sachen. Kein Auto-Delete, nur
  // Sichtbarkeits-Filter.
  const [filterDeletableReady, setFilterDeletableReady] = useState(false);

  // 1229a (Card 10.8): Signatur-Schicht mit EUDI-Hash-Stub. Pro angezeigter
  // Datei merken wir uns, ob mindestens eine Signatur dranhängt — der Marker
  // in der Liste hängt nur an `signatureCounts[fileId] > 0`. Detail-Daten
  // (Signierer-Liste, Status) lädt der „Signatur prüfen"-Dialog separat.
  const [signatureCounts, setSignatureCounts] = useState<Record<string, number>>({});
  const [verifyTarget, setVerifyTarget] = useState<CloudFile | null>(null);
  const [verifySignatures, setVerifySignatures] = useState<FileSignature[] | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  // 1248a: Anzeigenamen pro Signierer-Aregoland-ID. Wird beim Öffnen des
  // Validator-Dialogs nach `listFileSignatures` lazily über das
  // /directory/public-key-API gefüllt; leerer String heißt „nicht hinterlegt".
  const [verifySignerNames, setVerifySignerNames] = useState<Record<string, string>>({});

  // 1242: Papierkorb-Ansicht. `showTrash` ersetzt den Listen-Render durch die
  // Trash-Liste; Wechsel zurück über den Zurück-Knopf in der Trash-Toolbar.
  // Soft-Delete-Datei-Bytes liegen weiter beim Provider — erst Purge räumt.
  const [showTrash, setShowTrash] = useState(false);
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
  // 1254b (Card 10.x): Direkt-Download-Link-Sheet pro Datei.
  const [shareTarget, setShareTarget] = useState<CloudFile | null>(null);
  const [tagsBusy, setTagsBusy] = useState(false);
  const [tagsError, setTagsError] = useState<string | null>(null);
  // Tag-Filter im aktuellen Ordner — leer = nicht gefiltert. Kommagetrennte
  // Eingabe wirkt als AND-Filter (alle eingegebenen Tags müssen am File hängen).
  const [tagFilter, setTagFilter] = useState<string>('');

  const reloadTrash = useCallback(async () => {
    if (!owner) return;
    setTrashLoading(true);
    setTrashError(null);
    try {
      const list = await listTrashFiles(owner);
      setTrashFiles(list);
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setTrashLoading(false);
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
      // Server-Code 409 `folder_gone` ist klar zu unterscheiden — Nutzer-
      // freundliche Meldung statt rohem Error-String.
      setTrashError(msg.includes('folder_gone')
        ? t('cloud.trash.restoreFolderGone')
        : t('cloud.trash.restoreFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reloadTrash, t]);

  const handlePurge = useCallback(async (file: CloudFile) => {
    if (!signingKey || !owner) return;
    if (!window.confirm(t('cloud.trash.confirmPurge', { name: file.name }))) return;
    setBusy(`purge-${file.id}`);
    try {
      await purgeFile(signingKey, owner, file.id);
      try { await dropCachedFile(file.id); } catch {}
      broadcastCloudFileRemoved(file.id);
      await reloadTrash();
    } catch {
      setTrashError(t('cloud.trash.purgeFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reloadTrash, t]);

  const handleEmptyTrash = useCallback(async () => {
    if (!signingKey || !owner) return;
    if (!window.confirm(t('cloud.trash.confirmEmptyAll'))) return;
    setBusy('empty-trash');
    try {
      const result = await emptyTrash(signingKey, owner);
      // Lokale Caches für alle gerade gepurgten Dateien räumen.
      for (const file of trashFiles) {
        try { await dropCachedFile(file.id); } catch {}
        broadcastCloudFileRemoved(file.id);
      }
      await reloadTrash();
      setTrashError(t('cloud.trash.emptyAllResult', { count: result.purged }));
    } catch {
      setTrashError(t('cloud.trash.emptyAllFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, trashFiles, reloadTrash, t]);

  // 1228a (Card 10.6): Anzeige-Modus pro Ordner — Auto-Erkennung beim ersten
  // Öffnen, manuelle Wahl in localStorage. `null` = Wahl noch nicht aufgelöst
  // (Ordner-Wechsel passiert noch). Wir setzen den effektiven Modus per
  // `useEffect` sobald Dateien geladen sind.
  const [folderMode, setFolderMode] = useState<CloudFolderMode>('list');
  useEffect(() => {
    if (!currentParentId) { setFolderMode('list'); return; }
    const mimes = files.map((f) => f.mime_type || '');
    setFolderMode(resolveFolderMode(currentParentId, mimes));
  }, [currentParentId, files]);
  const handlePickMode = useCallback((mode: CloudFolderMode) => {
    if (!currentParentId) return;
    saveFolderModeOverride(currentParentId, mode);
    setFolderMode(mode);
  }, [currentParentId]);

  const entries: ListEntry[] = useMemo(() => {
    const allFiles = files.map<ListEntry>((f) => ({
      kind: 'file', id: f.id, name: f.name, size: f.size_bytes, mime: f.mime_type,
      externalUrl: f.external_url ?? null,
      createdAt: typeof f.created_at === 'string' ? f.created_at : undefined,
      deletableAfter: f.deletable_after ?? null,
      sourceSpaceId: f.source_space_id ?? null,
      sourceSpaceName: f.source_space_name ?? null,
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
  }, [folders, files, filterDeletableReady, tagFilter]);

  // 1226b: Anzahl Dateien insgesamt im aktuellen Ordner — für den Filter-
  // „leer"-Hinweis-Text.
  const hasFilesInFolder = files.length > 0;

  const reload = useCallback(async () => {
    if (!owner) return;
    setLoading(true);
    setError(null);
    try {
      const [folderList, fileList] = await Promise.all([
        listFolders(owner, currentParentId),
        currentParentId ? listFiles(owner, currentParentId) : Promise.resolve<CloudFile[]>([]),
      ]);
      setFolders(folderList);
      setFiles(fileList);
      setFocusIndex(0);
      // Bookmark-Status pflegen: bei Top-Ebene den passenden Eintrag aus der
      // gerade geladenen Liste, bei Unterordnern aus der Top-Liste nachziehen.
      if (currentTopId === null) {
        setTopBookmarkMode(false);
      } else if (currentParentId === null) {
        // Sollte nicht passieren (Top != null aber Parent == null), aber sicher ist sicher.
      } else if (currentParentId === currentTopId) {
        const top = folderList.find((f) => f.id === currentTopId);
        if (top) setTopBookmarkMode(top.bookmark_mode === true);
      } else {
        // Wir sind in einem Unterordner — Top-Eintrag separat nachladen.
        try {
          const tops = await listFolders(owner, null);
          const top = tops.find((f) => f.id === currentTopId);
          setTopBookmarkMode(top?.bookmark_mode === true);
        } catch { /* ignore */ }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, [owner, currentParentId, currentTopId]);

  useEffect(() => { void reload(); }, [reload]);

  // 1229a: nach jedem File-List-Refresh die Signatur-Zähler pro Datei laden.
  // Eine Anfrage pro Datei — Anzahl bleibt klein (Datei-Liste pro Ordner),
  // deshalb kein Batch-Endpoint nötig. Marker in der Liste hängt nur am
  // Vorhandensein, nicht an den Detail-Daten.
  useEffect(() => {
    if (!owner || files.length === 0) {
      setSignatureCounts({});
      return;
    }
    let cancelled = false;
    (async () => {
      const counts: Record<string, number> = {};
      await Promise.all(files.map(async (f) => {
        try {
          const sigs = await listFileSignatures(owner, 'user', owner, f.id);
          counts[f.id] = sigs.length;
        } catch { counts[f.id] = 0; }
      }));
      if (!cancelled) setSignatureCounts(counts);
    })();
    return () => { cancelled = true; };
  }, [owner, files]);

  // Aufgabe 1226a: Multi-Device-Sync — wenn ein verknüpftes Gerät eine Datei
  // hinzufügt oder löscht, refresht die Liste hier automatisch. Der Listener
  // wird einmal pro CloudScreen-Mount registriert.
  useEffect(() => {
    const handler = () => { void reload(); };
    window.addEventListener(CLOUD_FILE_ADDED_EVENT, handler);
    window.addEventListener(CLOUD_FILE_REMOVED_EVENT, handler);
    return () => {
      window.removeEventListener(CLOUD_FILE_ADDED_EVENT, handler);
      window.removeEventListener(CLOUD_FILE_REMOVED_EVENT, handler);
    };
  }, [reload]);

  // 1227e: Wizard-Auto-Öffnung bei erstem Öffnen der Wolke. Läuft genau einmal
  // pro Mount; Flag in localStorage verhindert Dauer-Trigger. Wenn der Nutzer
  // gerade aus einem OAuth-Callback zurück-redirected ist (`?cloud_oauth=…` in
  // der URL), läuft der Wizard nicht — der Callback-Handler im Wallet-Sheet
  // legt das Konto an und der Flag wurde schon vor dem Redirect gesetzt.
  useEffect(() => {
    if (!owner) return;
    if (wizardAutoOpenChecked.current) return;
    wizardAutoOpenChecked.current = true;
    const hasOAuthCallback = new URLSearchParams(window.location.search).has('cloud_oauth');
    if (hasOAuthCallback) return;
    if (!isFirstSetupDone(owner)) setWizardOpen(true);
  }, [owner]);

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

  const openFolder = useCallback((folder: CloudFolder) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  }, []);

  const navigateToCrumb = useCallback((index: number) => {
    setCrumbs((prev) => prev.slice(0, index + 1));
  }, []);

  const handleCreateFolder = useCallback(async () => {
    const name = createName.trim();
    if (!name || !signingKey || !owner) return;
    setBusy('create');
    try {
      await createFolder(signingKey, owner, name, currentParentId);
      setCreateDialogOpen(false);
      setCreateName('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'create_failed');
    } finally {
      setBusy(null);
    }
  }, [createName, signingKey, owner, currentParentId, reload]);

  const handleUploadClick = useCallback(() => {
    if (!currentParentId) {
      setError(t('cloud.uploadNeedsFolder'));
      return;
    }
    fileInputRef.current?.click();
  }, [currentParentId, t]);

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
    setBusy('bookmark-create');
    setError(null);
    try {
      await createFileBookmark(signingKey, owner, {
        folder_id: bookmarkTarget, name, external_url: url,
      });
      setBookmarkTarget(null);
      setBookmarkName('');
      setBookmarkUrl('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'bookmark_create_failed');
    } finally {
      setBusy(null);
    }
  }, [bookmarkTarget, bookmarkName, bookmarkUrl, signingKey, owner, reload]);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !owner || !currentParentId) return;
    setBusy('upload');
    setError(null);
    try {
      const upload = await getUploadUrl(signingKey, owner, currentParentId);
      const plaintext = await file.arrayBuffer();
      const encrypted = await encryptForUpload(owner, plaintext);
      // 1224b: über die Chain hochladen — bei Voll-Fehler eines Providers
      // springt der Client zum nächsten Kandidaten. `result.provider`
      // dokumentiert den Provider, der die Datei tatsächlich aufgenommen hat.
      const candidates = upload.candidates && upload.candidates.length
        ? upload.candidates
        : [{
            position: 0,
            provider: upload.storage_provider,
            storage_key: upload.storage_key,
            upload_url: upload.upload_url,
          }];
      const result = await uploadBlobWithChain(
        candidates,
        encrypted,
        'application/octet-stream',
        // 1227c: Cross-Device-Kontext für aregoland-desktop-Chain-Einträge.
        signingKey ? { signingKey, requester: owner } : undefined,
      );
      await commitFile(signingKey, owner, {
        file_id: upload.file_id,
        folder_id: currentParentId,
        name: file.name,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: encrypted.size,
        storage_key: result.storage_key,
        storage_provider: result.provider,
      });
      // Aufgabe 1226a: Den verschlüsselten Blob lokal cachen — beim Lesen
      // wird er direkt aus IndexedDB geholt, ohne Cloud-Roundtrip. Server
      // hat den Replica-Eintrag schon (siehe upsertCloudFileReplica im
      // /commit-Endpoint). Bei Quota-Fehler: 'dropped' nachmelden, damit
      // andere Geräte wissen, dass diese Datei nicht von hier abgeholt
      // werden kann.
      try {
        await putCachedFile(upload.file_id, encrypted, 'application/octet-stream');
      } catch (cacheErr) {
        console.warn('[Cloud-1226a] Cache-Write fehlgeschlagen, Bookkeeping korrigieren:', cacheErr);
        try { await reportFileReplica(owner, upload.file_id, 'dropped'); } catch {}
      }
      // Multi-Device-Broadcast — andere verknüpfte Geräte bekommen den
      // Eintrag in der File-Liste sofort zu sehen (Reload-Trigger).
      broadcastCloudFileAdded({
        fileId: upload.file_id,
        folderId: currentParentId,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: encrypted.size,
      });
      await reload();
    } catch (err) {
      // 1227c: PC-Wolke offline → ehrliche Meldung; Server hat die Anfrage
      // gepuffert, wir hören auf `aregoland-desktop-back-online` und der
      // Nutzer kann den Upload neu starten.
      if (err instanceof DesktopOfflineQueuedError) {
        setError(t('cloud.desktopOffline'));
      } else {
        setError(err instanceof Error ? err.message : 'upload_failed');
      }
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, currentParentId, reload]);

  // 1228a (Card 10.6): Liefert den entschlüsselten Klartext-Blob einer Datei.
  // Kapselt Cache-Hit, Cloud-Roundtrip (tauri-bridge-aware) und sowohl den
  // normalen als auch den Cross-Owner-Decrypt-Pfad. Wird vom Download-Hook
  // und vom Galerie-Thumbnail-Pfad geteilt — beim Galerie-Pfad bleibt der
  // Blob im Object-URL und wird nicht heruntergeladen.
  const loadFileBlob = useCallback(async (file: CloudFile): Promise<Blob> => {
    if (!owner) throw new Error('no_owner');
    if (file.external_url) throw new Error('cloud_bookmark_no_blob');
    let encrypted: Blob | null = await getCachedFile(file.id);
    const cacheHit = encrypted !== null;
    if (!encrypted) {
      // 1227c: Download-Descriptor liefert Bridge-Token für Cross-Device-Pfad
      // zum Aregoland-Desktop. `fetchCloudBlob` nutzt es, wenn der Marker
      // `tauri-bridge:` ist und wir nicht in Tauri laufen.
      const descr = await getDownloadDescriptor(owner, file.id);
      try {
        encrypted = await fetchCloudBlob(descr.url, 'application/octet-stream', {
          desktopBridgeToken: descr.desktopBridgeToken,
          crossDevice: signingKey ? { signingKey, requester: owner } : undefined,
        });
      } catch (downloadErr) {
        let detail = downloadErr instanceof Error ? downloadErr.message : 'download_failed';
        try {
          const replicas = await listFileReplicas(owner, file.id);
          const onlineCacheHosts = replicas.filter(r => r.status === 'cached' && r.online);
          const offlineCacheHosts = replicas.filter(r => r.status === 'cached' && !r.online);
          if (onlineCacheHosts.length === 0 && offlineCacheHosts.length > 0) {
            const names = offlineCacheHosts.map(r => r.device_name || r.aregoland_id.slice(-8)).join(', ');
            detail = t('cloud.replicasOffline', { devices: names });
          } else if (onlineCacheHosts.length === 0 && offlineCacheHosts.length === 0) {
            detail = t('cloud.noReachableSource');
          }
        } catch {}
        throw new Error(detail);
      }
    }
    let plaintext: ArrayBuffer;
    if (file.source_space_id) {
      if (!identity?.privateKeyJwk) {
        throw new Error('cross_owner_no_private_key_available');
      }
      plaintext = await decryptFromSender(identity.privateKeyJwk, owner, encrypted);
    } else {
      plaintext = await decryptDownload(owner, encrypted);
    }
    if (!cacheHit && encrypted) {
      try {
        const mode = await getOwnCloudDeviceMode();
        if (mode === 'storage') {
          await putCachedFile(file.id, encrypted, 'application/octet-stream');
          try { await reportFileReplica(owner, file.id, 'cached'); } catch {}
        }
      } catch {}
    }
    return new Blob([plaintext], { type: file.mime_type || 'application/octet-stream' });
  }, [owner, identity, signingKey, t]);

  // 1229a (Card 10.8): Signieren — Klartext-Inhalt laden, SHA-256 binden,
  // ECDSA-Signatur an /file-signature posten. PAdES für PDFs, Detached für
  // alles andere — Format-Wahl trifft `file-signature-api` anhand des
  // MIME-Typs. Bei Lesezeichen-Dateien (kein Aregoland-Storage) gibt's nichts
  // zum Signieren — Hinweis statt Krach.
  const handleSignFile = useCallback(async (file: CloudFile) => {
    if (!owner || !signingKey) return;
    if (file.external_url) {
      setError(t('cloud.sign.notForBookmark'));
      return;
    }
    setBusy(`sign-${file.id}`);
    setError(null);
    try {
      const blob = await loadFileBlob(file);
      const bytes = await blob.arrayBuffer();
      await signFile(signingKey, {
        ownerType: 'user',
        ownerId: owner,
        fileId: file.id,
        signerAregolandId: owner,
        fileBytes: bytes,
        mimeType: file.mime_type,
      });
      setSignatureCounts((prev) => ({ ...prev, [file.id]: (prev[file.id] ?? 0) + 1 }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'sign_failed');
    } finally {
      setBusy(null);
    }
  }, [owner, signingKey, loadFileBlob, t]);

  // 1229a: „Signatur prüfen"-Dialog öffnen. Voll-Validator-UI inkl. Hash-
  // Status-Verbalisierung kommt in Sub b — hier zeigt der Dialog die Roh-
  // Signaturen mit Signierer + Zeit + Hash-Status.
  const handleVerifyFile = useCallback(async (file: CloudFile) => {
    if (!owner) return;
    setVerifyTarget(file);
    setVerifySignatures(null);
    setVerifyError(null);
    setVerifyBusy(true);
    try {
      const sigs = await listFileSignatures(owner, 'user', owner, file.id);
      setVerifySignatures(sigs);
      // 1248a: Anzeigenamen für noch nicht gecachte Signierer parallel
      // nachladen. Eigene ID wird übersprungen — die kennt die Nutzer-Wolke
      // immer und braucht keinen Round-Trip.
      const unique = Array.from(new Set(sigs.map((s) => s.signer_aregoland_id)));
      const missing = unique.filter((id) => verifySignerNames[id] === undefined && id !== owner);
      if (missing.length > 0) {
        const pairs = await Promise.all(missing.map(async (id) => [id, await lookupSignerDisplayName(id)] as const));
        setVerifySignerNames((prev) => {
          const next = { ...prev };
          for (const [id, name] of pairs) next[id] = name;
          return next;
        });
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'verify_failed');
    } finally {
      setVerifyBusy(false);
    }
  }, [owner, verifySignerNames]);

  const handleDownload = useCallback(async (file: CloudFile) => {
    if (!owner) return;
    // 1224c: Lesezeichen-Datei (Modell b) → externer URL direkt im neuen
    // Tab öffnen. Keine Decryption, keine Aregoland-Hoheit über die Datei.
    if (file.external_url) {
      window.open(file.external_url, '_blank', 'noopener,noreferrer');
      return;
    }
    setBusy(`download-${file.id}`);
    setError(null);
    try {
      const blob = await loadFileBlob(file);
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'download_failed');
    } finally {
      setBusy(null);
    }
  }, [owner, loadFileBlob]);

  // 1226b: Lösch-Kennzeichen setzen oder zurücknehmen — wird vom Dialog
  // unten getriggert.
  const [deletableAfterTarget, setDeletableAfterTarget] = useState<CloudFile | null>(null);
  const [deletableAfterValue, setDeletableAfterValue] = useState('');
  const handleSubmitDeletableAfter = useCallback(async () => {
    if (!deletableAfterTarget || !signingKey || !owner) return;
    setBusy('deletable-after');
    setError(null);
    try {
      const value = deletableAfterValue.trim();
      await setUserFileDeletableAfter(signingKey, owner, deletableAfterTarget.id, value || null);
      setDeletableAfterTarget(null);
      setDeletableAfterValue('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'set_deletable_after_failed');
    } finally {
      setBusy(null);
    }
  }, [deletableAfterTarget, deletableAfterValue, signingKey, owner, reload]);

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
    try {
      const upload = await getFileVersionUploadUrl(
        signingKey, owner, versionsTarget.id, 'application/octet-stream',
      );
      const plaintext = await file.arrayBuffer();
      const encrypted = await encryptForUpload(owner, plaintext);
      const candidates = upload.candidates && upload.candidates.length
        ? upload.candidates
        : [{
            position: 0,
            provider: upload.storage_provider,
            storage_key: upload.storage_key,
            upload_url: upload.upload_url,
          }];
      const result = await uploadBlobWithChain(
        candidates, encrypted, 'application/octet-stream',
        signingKey ? { signingKey, requester: owner } : undefined,
      );
      const updated = await commitFileVersion(signingKey, owner, {
        file_id: versionsTarget.id,
        version_id: upload.version_id,
        storage_key: result.storage_key,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: encrypted.size,
        storage_provider: result.provider,
      });
      // Cache-Eintrag der File-ID aktualisieren (Bytes der aktuellen Version).
      try {
        await putCachedFile(versionsTarget.id, encrypted, 'application/octet-stream');
      } catch (cacheErr) {
        console.warn('[Cloud-1243] Cache-Write für neue Version fehlgeschlagen:', cacheErr);
        try { await reportFileReplica(owner, versionsTarget.id, 'dropped'); } catch {}
      }
      broadcastCloudFileAdded({
        fileId: versionsTarget.id,
        folderId: versionsTarget.folder_id,
        name: versionsTarget.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: encrypted.size,
      });
      setVersionsTarget(updated);
      await refreshVersions();
      await reload();
    } catch (err) {
      if (err instanceof DesktopOfflineQueuedError) {
        setVersionsError(t('cloud.desktopOffline'));
      } else {
        setVersionsError(err instanceof Error ? err.message : 'version_upload_failed');
      }
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, owner, versionsTarget, t, refreshVersions]);

  const handleRestoreVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !owner || !versionsTarget) return;
    if (!window.confirm(t('cloud.versions.confirmRestore'))) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await restoreFileVersion(signingKey, owner, versionsTarget.id, versionId);
      // Cache der File-ID wegwerfen — die Bytes haben sich geändert.
      try { await dropCachedFile(versionsTarget.id); } catch {}
      setVersionsTarget(updated);
      await refreshVersions();
      await reload();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_restore_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, owner, versionsTarget, t, refreshVersions]);

  const handleDeleteVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !owner || !versionsTarget) return;
    if (!window.confirm(t('cloud.versions.confirmDelete'))) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      await deleteFileVersion(signingKey, owner, versionsTarget.id, versionId);
      await refreshVersions();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_delete_failed');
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
    if (!deleteRequestTarget || !signingKey || !owner) return;
    setBusy('delete-request');
    setError(null);
    try {
      await requestCrossOwnerDeletion(
        signingKey, owner, deleteRequestTarget.id, deleteRequestReason.trim(),
      );
      setDeleteRequestTarget(null);
      setDeleteRequestReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'delete_request_failed');
    } finally {
      setBusy(null);
    }
  }, [deleteRequestTarget, deleteRequestReason, signingKey, owner]);

  const handleRename = useCallback(async () => {
    if (!renameTarget || !signingKey || !owner) return;
    const newName = renameName.trim();
    if (!newName) return;
    setBusy('rename');
    try {
      if (renameTarget.kind === 'folder') {
        await renameFolder(signingKey, owner, renameTarget.id, newName);
      }
      setRenameTarget(null);
      setRenameName('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'rename_failed');
    } finally {
      setBusy(null);
    }
  }, [renameTarget, renameName, signingKey, owner, reload]);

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

  // 1227e: „Eigener Server"-Pfad aus dem Wizard. Legt einen ersten Top-Ordner
  // an und öffnet die Anbieter-Liste darauf — der Nutzer wählt dort S3,
  // WebDAV oder SFTP (Card 10.4 Protokoll-Adapter aus 1224d).
  const handleWizardOwnServer = useCallback(async () => {
    if (!signingKey || !owner) return;
    setBusy('first-setup-own-server');
    setError(null);
    try {
      const folder = await createFolder(signingKey, owner, t('cloud.firstSetup.ownServerFolderName'), null);
      await reload();
      void openChainSheet(folder.id, folder.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'first_setup_own_server_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, t, reload, openChainSheet]);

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

  const handleDelete = useCallback(async (entry: ListEntry) => {
    if (!signingKey || !owner) return;
    const label = entry.kind === 'folder'
      ? t('cloud.confirmDeleteFolder', { name: entry.name })
      : t('cloud.confirmDeleteFile', { name: entry.name });
    if (!window.confirm(label)) return;
    setBusy(`delete-${entry.id}`);
    try {
      if (entry.kind === 'folder') {
        await deleteFolder(signingKey, owner, entry.id);
      } else {
        await deleteFile(signingKey, owner, entry.id);
        // Aufgabe 1226a: lokalen Cache mit weg + andere Geräte informieren,
        // damit deren Cache auch leerläuft (sonst hängen ewig tote Bytes).
        try { await dropCachedFile(entry.id); } catch {}
        broadcastCloudFileRemoved(entry.id);
      }
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'delete_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, owner, reload, t]);

  const handleListKeyDown = useCallback((e: React.KeyboardEvent<HTMLUListElement>) => {
    if (entries.length === 0) return;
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

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      <header className="px-4 py-3 flex items-center justify-between bg-gray-900/95 backdrop-blur-md sticky top-0 z-20 border-b border-gray-800">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            aria-label={t('common.back')}
            className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <ArrowLeft size={24} aria-hidden="true" />
          </button>
          <nav aria-label={t('cloud.breadcrumbAria')} className="flex items-center gap-1 min-w-0 overflow-x-auto">
            {crumbs.map((c, i) => (
              <div key={`${c.id ?? 'root'}-${i}`} className="flex items-center gap-1 shrink-0">
                {i > 0 && <ChevronRight size={16} className="text-gray-500" aria-hidden="true" />}
                <button
                  onClick={() => navigateToCrumb(i)}
                  className={`px-2 py-1 rounded transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none ${i === crumbs.length - 1 ? 'text-white font-semibold' : 'text-gray-400 hover:text-white hover:bg-white/10'}`}
                  aria-current={i === crumbs.length - 1 ? 'page' : undefined}
                >
                  {c.name}
                </button>
              </div>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* 1226b: Aufräum-Filter — nur Dateien anzeigen, die jetzt gelöscht
              werden dürfen (Praxis-Use für 10-Jahres-Aufbewahrungs-Sachten). */}
          <button
            type="button"
            onClick={() => setFilterDeletableReady((v) => !v)}
            aria-pressed={filterDeletableReady}
            aria-label={filterDeletableReady ? t('cloud.filterDeletableReadyOff') : t('cloud.filterDeletableReady')}
            className={`p-2 rounded-full transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center ${filterDeletableReady ? 'text-amber-300 bg-amber-900/40' : 'text-gray-300 hover:text-white hover:bg-white/10'}`}
          >
            <Filter size={20} aria-hidden="true" />
          </button>
          {/* 1228a (Card 10.6): Anzeige-Modus pro Ordner. Sichtbar nur in
              Unterordnern — auf der Top-Ebene gibt es keine Dateien zum
              Galerie-Rendern, dort wäre der Knopf eine Falle. */}
          {currentParentId !== null && (
            <div role="group" aria-label={t('cloud.gallery.modePickerAria')} className="flex items-center bg-gray-800 rounded-full p-0.5">
              <ModeButton
                active={folderMode === 'list'}
                onClick={() => handlePickMode('list')}
                label={t('cloud.gallery.modeList')}
                icon={<ListIcon size={16} aria-hidden="true" />}
              />
              <ModeButton
                active={folderMode === 'gallery'}
                onClick={() => handlePickMode('gallery')}
                label={t('cloud.gallery.modeGallery')}
                icon={<LayoutGrid size={16} aria-hidden="true" />}
              />
              <ModeButton
                active={folderMode === 'video-gallery'}
                onClick={() => handlePickMode('video-gallery')}
                label={t('cloud.gallery.modeVideoGallery')}
                icon={<VideoIcon size={16} aria-hidden="true" />}
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => setWalletOpen(true)}
            aria-label={t('cloud.providers.walletOpenAria')}
            disabled={!owner}
            className="p-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-full transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center disabled:opacity-40"
          >
            <Settings size={20} aria-hidden="true" />
          </button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                aria-label={t('cloud.newEntry')}
                disabled={!owner}
                className="p-2 text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-40 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={8}
                className="z-50 min-w-[200px] bg-gray-800 border border-gray-700 rounded-xl shadow-xl py-1 text-sm"
              >
                <DropdownMenu.Item
                  onSelect={() => { setCreateName(''); setCreateDialogOpen(true); }}
                  className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                >
                  <FolderPlus size={18} aria-hidden="true" className="text-teal-400" />
                  <span>{t('cloud.newFolder')}</span>
                </DropdownMenu.Item>
                {topBookmarkMode ? (
                  <DropdownMenu.Item
                    onSelect={handleOpenBookmarkDialog}
                    disabled={!currentParentId}
                    className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700 data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed"
                  >
                    <Link2 size={18} aria-hidden="true" className="text-teal-400" />
                    <span>{t('cloud.addBookmark')}</span>
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Item
                    onSelect={handleUploadClick}
                    disabled={!currentParentId}
                    className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700 data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed"
                  >
                    <Upload size={18} aria-hidden="true" className="text-teal-400" />
                    <span>{t('cloud.uploadFile')}</span>
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>

      {/* 1253b (Card 10.18): Tag-Filter — nur in Unter-Ordnern sichtbar
          (Top-Ebene hat keine Dateien). Kommagetrennte Eingabe = AND-Filter. */}
      {currentParentId !== null && !showTrash && (
        <div className="px-4 py-2 border-b border-gray-800 flex items-center gap-2">
          <Search size={16} aria-hidden="true" className="text-gray-400 shrink-0" />
          <input
            type="search"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder={t('cloud.tags.filterPlaceholder')}
            aria-label={t('cloud.tags.filterAria') as string}
            className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none min-h-[36px]"
          />
          {tagFilter && (
            <button
              type="button"
              onClick={() => setTagFilter('')}
              aria-label={t('cloud.tags.filterClear') as string}
              className="text-gray-400 hover:text-white p-1 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[36px] min-h-[36px] flex items-center justify-center"
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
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
        {!owner && (
          <p className="text-center text-gray-400 py-8">{t('cloud.notLoggedIn')}</p>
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
                className="flex items-center gap-2 px-3 py-2 text-sm text-gray-200 hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                <ArrowLeft size={18} aria-hidden="true" />
                <span>{t('cloud.title')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleEmptyTrash()}
                disabled={busy === 'empty-trash' || trashFiles.length === 0}
                className="flex items-center gap-2 px-3 py-2 text-sm text-red-200 bg-red-900/40 hover:bg-red-900/60 disabled:opacity-40 rounded-lg focus-visible:ring-2 focus-visible:ring-red-500 focus:outline-none min-h-[44px]"
              >
                <Trash2 size={16} aria-hidden="true" />
                <span>{t('cloud.trash.emptyAll')}</span>
              </button>
            </div>
            <div className="mb-3 px-1">
              <h2 className="text-xl font-semibold text-white flex items-center gap-2">
                <Trash2 size={20} className="text-gray-300" aria-hidden="true" />
                {t('cloud.trash.title')}
              </h2>
              <p className="text-sm text-gray-400 mt-1">{t('cloud.trash.intro')}</p>
            </div>
            {trashError && (
              <div role="alert" className="mb-3 p-3 bg-amber-900/40 border border-amber-700 rounded-lg text-amber-100 text-sm flex items-start justify-between gap-2">
                <span>{trashError}</span>
                <button
                  onClick={() => setTrashError(null)}
                  aria-label={t('common.close')}
                  className="p-1 -m-1 hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            )}
            {trashLoading && (
              <div className="flex items-center justify-center py-8 gap-2 text-gray-400">
                <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                <span>{t('cloud.trash.loading')}</span>
              </div>
            )}
            {!trashLoading && trashFiles.length === 0 && (
              <p className="text-center text-gray-400 py-8">{t('cloud.trash.empty')}</p>
            )}
            {!trashLoading && trashFiles.length > 0 && (
              <ul aria-label={t('cloud.trash.listAria')} className="space-y-1">
                {trashFiles.map((file) => (
                  <li
                    key={`trash-${file.id}`}
                    className="flex items-center gap-3 p-3 rounded-lg bg-gray-800/60 hover:bg-gray-800 min-h-[56px]"
                  >
                    <FileText size={22} className="text-gray-400 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-white">{file.name}</div>
                      <div className="text-xs text-gray-500 space-y-0.5">
                        <div>
                          {formatBytes(
                            file.source_space_id
                              ? plaintextSizeFromPwcv1(file.size_bytes ?? 0)
                              : plaintextSizeFromEncrypted(file.size_bytes ?? 0),
                          )} · {file.mime_type || 'application/octet-stream'}
                        </div>
                        {file.deleted_at && (
                          <div>{t('cloud.trash.deletedAt', { date: formatDateDe(file.deleted_at) })}</div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRestore(file)}
                      disabled={busy === `restore-${file.id}`}
                      aria-label={t('cloud.trash.restoreAria', { name: file.name })}
                      className="flex items-center gap-2 px-3 py-2 text-sm text-teal-200 bg-teal-900/40 hover:bg-teal-900/60 disabled:opacity-40 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] min-w-[44px]"
                    >
                      <Undo2 size={16} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('cloud.trash.restore')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePurge(file)}
                      disabled={busy === `purge-${file.id}`}
                      aria-label={t('cloud.trash.purgeAria', { name: file.name })}
                      className="flex items-center gap-2 px-3 py-2 text-sm text-red-200 bg-red-900/40 hover:bg-red-900/60 disabled:opacity-40 rounded-lg focus-visible:ring-2 focus-visible:ring-red-500 focus:outline-none min-h-[44px] min-w-[44px]"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('cloud.trash.purge')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {owner && !showTrash && loading && (
          <div className="flex items-center justify-center py-8 gap-2 text-gray-400">
            <Loader2 size={20} className="animate-spin" aria-hidden="true" />
            <span>{t('cloud.loading')}</span>
          </div>
        )}

        {owner && busy && (
          <div className="flex items-center justify-center py-3 gap-2 text-teal-300 text-sm">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            <span>{busy === 'upload' ? t('cloud.uploadingEncrypted') : busy.startsWith('download-') ? t('cloud.downloadingDecrypted') : t('cloud.working')}</span>
          </div>
        )}

        {error && (
          <div role="alert" className="mb-4 p-3 bg-red-900/40 border border-red-700 rounded-lg text-red-200 text-sm flex items-start justify-between gap-2">
            <span>{error}</span>
            <button
              onClick={() => setError(null)}
              aria-label={t('common.close')}
              className="p-1 -m-1 hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        {owner && !showTrash && !loading && entries.length === 0 && (
          <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
            <div className="w-20 h-20 bg-gray-800 rounded-full flex items-center justify-center text-teal-500 mb-2">
              <Cloud size={40} aria-hidden="true" />
            </div>
            <h3 className="text-xl font-semibold text-white">{t('cloud.yourCloud')}</h3>
            <p className="text-gray-400 max-w-xs text-sm leading-relaxed">{t('cloud.emptyHint')}</p>
            {currentParentId === null && (
              <button
                type="button"
                onClick={() => setShowTrash(true)}
                aria-label={t('cloud.trash.openAria')}
                className="flex items-center gap-2 px-3 py-2 text-sm text-gray-200 bg-gray-800 hover:bg-gray-700 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                <Trash2 size={16} aria-hidden="true" />
                <span>{t('cloud.trash.title')}</span>
              </button>
            )}
          </div>
        )}

        {/* 1226b: Filter-aktiv, aber nichts gefunden — eigene Erklärungs-Zeile,
            damit der Nutzer nicht denkt, der Ordner sei leer. */}
        {owner && !showTrash && filterDeletableReady && entries.length === 0 && hasFilesInFolder && (
          <p className="text-sm text-gray-400 px-1 py-2">{t('cloud.filterDeletableReadyEmpty')}</p>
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
                      className="flex items-center gap-2 px-3 py-2 bg-gray-800 hover:bg-gray-700 rounded-lg text-sm text-white min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                    >
                      <Folder size={16} className="text-teal-400" aria-hidden="true" />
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
                }))}
              loadBlob={(item) => {
                const file = files.find((f) => f.id === item.id);
                if (!file) return Promise.reject(new Error('file_missing'));
                return loadFileBlob(file);
              }}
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
            className="space-y-1 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded"
          >
            {/* 1242: Top-Level Papierkorb-Eintrag. Nur auf der Wolke-Wurzel
                sichtbar; öffnet den Trash-View statt eines Ordners. */}
            {currentParentId === null && (
              <li className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-gray-800/60">
                <button
                  type="button"
                  onClick={() => setShowTrash(true)}
                  aria-label={t('cloud.trash.openAria')}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded -m-1 p-1"
                >
                  <Trash2 size={22} className="text-gray-300 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-white">{t('cloud.trash.title')}</div>
                  </div>
                  <ChevronRight size={18} className="text-gray-500 shrink-0" aria-hidden="true" />
                </button>
              </li>
            )}
            {entries.map((entry, i) => (
              <li
                key={`${entry.kind}-${entry.id}`}
                role="option"
                aria-selected={i === focusIndex}
                className={`flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] ${i === focusIndex ? 'bg-gray-800' : 'hover:bg-gray-800/60'}`}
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
                  className="flex items-center gap-3 flex-1 min-w-0 text-left focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded -m-1 p-1"
                  aria-label={entry.kind === 'folder' ? t('cloud.openFolder', { name: entry.name }) : t('cloud.downloadFile', { name: entry.name })}
                >
                  {entry.kind === 'folder' ? (
                    <Folder size={22} className="text-teal-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText size={22} className="text-gray-400 shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-white flex items-center gap-2">
                      <span className="truncate">{entry.name}</span>
                      {/* 1229a: Signatur-Marker. Erscheint bei Dateien mit ≥ 1 Signatur.
                          aria-label macht ihn screenreader-sichtbar. */}
                      {entry.kind === 'file' && (signatureCounts[entry.id] ?? 0) > 0 && (
                        <ShieldCheck
                          size={16}
                          className="text-teal-400 shrink-0"
                          aria-label={t('cloud.sign.markerAria', { count: signatureCounts[entry.id] })}
                        />
                      )}
                    </div>
                    {entry.kind === 'file' && (
                      <div className="text-xs text-gray-500 space-y-0.5">
                        <div>
                          {formatBytes(
                            entry.sourceSpaceId
                              ? plaintextSizeFromPwcv1(entry.size ?? 0)
                              : plaintextSizeFromEncrypted(entry.size ?? 0),
                          )} · {entry.mime || 'application/octet-stream'}
                        </div>
                        {/* 1226b: Erstellungs-Datum als Standard-Info-Zeile. */}
                        {entry.createdAt && (
                          <div>{t('cloud.createdAt', { date: formatDateDe(entry.createdAt) })}</div>
                        )}
                        {/* Cross-Owner-Herkunft. */}
                        {entry.sourceSpaceId && (
                          <div className="text-teal-400">
                            {t('cloud.receivedFromSpace', {
                              spaceName: entry.sourceSpaceName || entry.sourceSpaceId,
                              date: formatDateDe(entry.receivedAt || entry.createdAt),
                            })}
                          </div>
                        )}
                        {/* Lösch-Kennzeichen — reif vs. künftig farbig differenzieren. */}
                        {entry.deletableAfter && (
                          <div className={isDeletableNow(entry.deletableAfter) ? 'text-amber-400' : 'text-gray-400'}>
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
                                className="inline-flex items-center gap-1 rounded-full bg-teal-500/10 px-2 py-0.5 text-[11px] text-teal-200 border border-teal-500/20"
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
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <button
                      aria-label={t('cloud.entryMenu', { name: entry.name })}
                      className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                    >
                      <MoreVertical size={18} aria-hidden="true" />
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      align="end"
                      sideOffset={4}
                      className="z-50 min-w-[200px] bg-gray-800 border border-gray-700 rounded-xl shadow-xl py-1 text-sm"
                    >
                      {entry.kind === 'folder' && (
                        <DropdownMenu.Item
                          onSelect={() => { setRenameTarget({ kind: 'folder', id: entry.id, name: entry.name }); setRenameName(entry.name); }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Pencil size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.rename')}</span>
                        </DropdownMenu.Item>
                      )}
                      {entry.kind === 'folder' && (
                        <DropdownMenu.Item
                          onSelect={() => setMoveTarget({ kind: 'folder', id: entry.id, name: entry.name })}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <FolderInput size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.move')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1224b: Provider-Chain nur an Top-Ordnern — die Chain lebt am
                          Top-Vorfahren, Unterordner erben sie. */}
                      {entry.kind === 'folder' && currentParentId === null && (
                        <DropdownMenu.Item
                          onSelect={() => void openChainSheet(entry.id, entry.name)}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Cloud size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.providers.menuLabel')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1224c: Lesezeichen-Modus nur an Top-Ordnern — Unterordner erben. */}
                      {entry.kind === 'folder' && currentParentId === null && (
                        <DropdownMenu.Item
                          onSelect={() => void handleToggleBookmarkMode(entry.id, !(entry.bookmarkMode))}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Bookmark size={16} aria-hidden="true" className={entry.bookmarkMode ? 'text-teal-400' : 'text-gray-400'} />
                          <span>
                            {entry.bookmarkMode
                              ? t('cloud.bookmarkModeDisable')
                              : t('cloud.bookmarkModeEnable')}
                          </span>
                        </DropdownMenu.Item>
                      )}
                      {entry.kind === 'file' && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) void handleDownload(file);
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Download size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.download')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1229a (Card 10.8): Signieren — nur bei Aregoland-Dateien
                          (Lesezeichen-Modus hat keine Hoheit über den Inhalt). */}
                      {entry.kind === 'file' && !entry.externalUrl && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) void handleSignFile(file);
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Signature size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.sign.menu')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1229a: Signatur prüfen — bei allen Dateien sichtbar,
                          auch ohne bestehende Signatur (Dialog zeigt dann „keine"). */}
                      {entry.kind === 'file' && !entry.externalUrl && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) void handleVerifyFile(file);
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <ShieldCheck size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.sign.verifyMenu')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1226b: Lösch-Kennzeichen pro Datei setzen. */}
                      {entry.kind === 'file' && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) {
                              setDeletableAfterTarget(file);
                              setDeletableAfterValue(file.deletable_after ?? '');
                            }
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Clock size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.setDeletableAfter')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1243: Versionen — nur für eigene Aregoland-Storage-Dateien
                          (Cross-Owner-Patient-Kopien und Lesezeichen haben keine
                          Versions-Historie). */}
                      {entry.kind === 'file' && !entry.externalUrl && !entry.sourceSpaceId && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) void openVersionsSheet(file);
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <History size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.versions.menu')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1253b: Tags — alle Dateien (Lesezeichen + Cross-Owner-
                          Patient-Kopie inklusive, da Tags Aregoland-Metadaten sind
                          und nicht beim externen Provider landen). */}
                      {entry.kind === 'file' && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) {
                              setTagsTarget(file);
                              setTagsError(null);
                            }
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <TagIcon size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.tags.menu')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1254b (Card 10.x): Direkt-Download-Link erzeugen +
                          verwalten. Nur für eigene Aregoland-Storage-Dateien —
                          Lesezeichen (externe URL) und Cross-Owner-Patient-Kopien
                          haben keinen eigenen verschlüsselten Blob zum Streamen. */}
                      {entry.kind === 'file' && !entry.externalUrl && !entry.sourceSpaceId && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) setShareTarget(file);
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                        >
                          <Link2 size={16} aria-hidden="true" className="text-gray-400" />
                          <span>{t('cloud.share.menu')}</span>
                        </DropdownMenu.Item>
                      )}
                      {/* 1226b: Lösch-Anfrage beim Haus stellen — nur bei
                          Cross-Owner-Kopien sinnvoll. */}
                      {entry.kind === 'file' && entry.sourceSpaceId && (
                        <DropdownMenu.Item
                          onSelect={() => {
                            const file = files.find((f) => f.id === entry.id);
                            if (file) {
                              setDeleteRequestTarget(file);
                              setDeleteRequestReason('');
                            }
                          }}
                          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-amber-900/60 text-amber-200"
                        >
                          <Send size={16} aria-hidden="true" />
                          <span>{t('cloud.deleteRequest')}</span>
                        </DropdownMenu.Item>
                      )}
                      <DropdownMenu.Separator className="my-1 h-px bg-gray-700" />
                      <DropdownMenu.Item
                        onSelect={() => void handleDelete(entry)}
                        className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-red-900/60 text-red-300"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        <span>{t('cloud.delete')}</span>
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Ordner-Anlegen-Dialog */}
      <Dialog.Root open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-3">{t('cloud.newFolder')}</Dialog.Title>
            <Dialog.Description className="sr-only">{t('cloud.newFolderDesc')}</Dialog.Description>
            <input
              type="text"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && createName.trim()) void handleCreateFolder(); }}
              placeholder={t('cloud.folderNamePlaceholder')}
              autoFocus
              aria-label={t('cloud.folderNameAria')}
              className="w-full px-4 py-3 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            />
            <div className="flex justify-end gap-2 mt-4">
              <Dialog.Close asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                onClick={() => void handleCreateFolder()}
                disabled={!createName.trim() || busy === 'create'}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('cloud.create')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Umbenennen-Dialog */}
      <Dialog.Root open={renameTarget != null} onOpenChange={(open) => { if (!open) setRenameTarget(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-3">{t('cloud.rename')}</Dialog.Title>
            <Dialog.Description className="sr-only">{t('cloud.renameDesc')}</Dialog.Description>
            <input
              type="text"
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && renameName.trim()) void handleRename(); }}
              autoFocus
              aria-label={t('cloud.folderNameAria')}
              className="w-full px-4 py-3 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            />
            <div className="flex justify-end gap-2 mt-4">
              <Dialog.Close asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                onClick={() => void handleRename()}
                disabled={!renameName.trim() || busy === 'rename'}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('common.save')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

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

      {/* 1224c: Provider-Wallet-Sheet — Anbieter-Accounts pro Nutzer verwalten. */}
      <CloudProviderSettingsSheet
        open={walletOpen}
        owner={owner}
        signingKey={signingKey}
        onClose={() => setWalletOpen(false)}
        onAccountsChanged={() => void reloadWalletAccounts()}
      />

      {/* 1227e: Erst-Setup-Wizard — beim ersten Öffnen der Wolke. Setzt sich
          selbst auf „done", wenn der Nutzer einen Pfad gewählt oder den
          Dialog mit X geschlossen hat. */}
      <CloudFirstSetupWizard
        open={wizardOpen}
        owner={owner}
        signingKey={signingKey}
        onClose={() => {
          if (owner) markFirstSetupDone(owner);
          setWizardOpen(false);
        }}
        onOpenOwnServer={() => {
          setWizardOpen(false);
          void handleWizardOwnServer();
        }}
      />

      {/* 1224c: Lesezeichen-Datei anlegen (Modell b). */}
      <Dialog.Root open={bookmarkTarget != null} onOpenChange={(open) => { if (!open) setBookmarkTarget(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-3">{t('cloud.addBookmark')}</Dialog.Title>
            <Dialog.Description className="text-sm text-gray-400 mb-3">{t('cloud.bookmarkDesc')}</Dialog.Description>
            <label className="block text-xs text-gray-400 mb-3">
              {t('cloud.bookmarkNameLabel')}
              <input
                type="text"
                value={bookmarkName}
                onChange={(e) => setBookmarkName(e.target.value)}
                placeholder={t('cloud.bookmarkNamePlaceholder')}
                autoFocus
                className="mt-1 w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              />
            </label>
            <label className="block text-xs text-gray-400 mb-2">
              {t('cloud.bookmarkUrlLabel')}
              <input
                type="url"
                value={bookmarkUrl}
                onChange={(e) => setBookmarkUrl(e.target.value)}
                placeholder="https://…"
                className="mt-1 w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              />
            </label>
            <p className="text-xs text-amber-400 mb-3 flex items-center gap-1">
              <ExternalLink size={12} aria-hidden="true" />
              <span>{t('cloud.bookmarkWeakerCrypto')}</span>
            </p>
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                onClick={() => void handleCreateBookmark()}
                disabled={!bookmarkName.trim() || !bookmarkUrl.trim() || busy === 'bookmark-create'}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('common.save')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 1226b: Lösch-Kennzeichen-Setzen-Dialog. */}
      <Dialog.Root
        open={deletableAfterTarget != null}
        onOpenChange={(open) => { if (!open) { setDeletableAfterTarget(null); setDeletableAfterValue(''); } }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-2">
              {t('cloud.setDeletableAfter')}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-gray-400 mb-3">
              {t('cloud.setDeletableAfterDesc')}
            </Dialog.Description>
            <input
              type="date"
              value={deletableAfterValue ? deletableAfterValue.slice(0, 10) : ''}
              onChange={(e) => setDeletableAfterValue(e.target.value)}
              aria-label={t('cloud.setDeletableAfter')}
              placeholder={t('cloud.deletableAfterPlaceholder')}
              className="w-full px-4 py-3 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            />
            <div className="flex justify-between gap-2 mt-4 flex-wrap">
              <button
                onClick={() => { setDeletableAfterValue(''); void handleSubmitDeletableAfter(); }}
                disabled={busy === 'deletable-after'}
                className="px-4 py-2 text-amber-300 hover:bg-amber-900/30 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('cloud.setDeletableAfterClear')}
              </button>
              <div className="flex gap-2">
                <Dialog.Close asChild>
                  <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                    {t('common.cancel')}
                  </button>
                </Dialog.Close>
                <button
                  onClick={() => void handleSubmitDeletableAfter()}
                  disabled={busy === 'deletable-after'}
                  className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                >
                  {t('common.save')}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 1226b: Lösch-Anfrage-Dialog (Cross-Owner-Patient → Haus). */}
      <Dialog.Root
        open={deleteRequestTarget != null}
        onOpenChange={(open) => { if (!open) { setDeleteRequestTarget(null); setDeleteRequestReason(''); } }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-2">
              {t('cloud.deleteRequest')}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-gray-400 mb-3">
              {t('cloud.deleteRequestDesc')}
            </Dialog.Description>
            <textarea
              value={deleteRequestReason}
              onChange={(e) => setDeleteRequestReason(e.target.value)}
              placeholder={t('cloud.deleteRequestReasonPlaceholder')}
              maxLength={500}
              rows={3}
              className="w-full px-4 py-3 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2 mt-4">
              <Dialog.Close asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                onClick={() => void handleSubmitDeleteRequest()}
                disabled={busy === 'delete-request'}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('cloud.deleteRequestSubmit')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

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
            const list: VersionEntry[] = [{
              id: '__current__',
              size_bytes: versionsData.current.size_bytes,
              created_at: versionsData.current.created_at,
              archived_at: versionsData.current.created_at,
              is_current: true,
            }];
            for (const v of versionsData.versions) {
              list.push({
                id: v.id,
                size_bytes: v.size_bytes,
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

      {/* 1254b (Card 10.x): Direkt-Download-Link-Sheet pro Datei. */}
      {shareTarget && signingKey && owner && (
        <FileShareLinksSheet
          open={shareTarget != null}
          file={shareTarget}
          owner={owner}
          signingKey={signingKey}
          onClose={() => setShareTarget(null)}
        />
      )}

      {/* 1229a (Card 10.8): Signatur-prüfen-Dialog. Stub-Validator — Voll-
          Validator-UI (mit Hash-Re-Berechnung gegen Klartext-Inhalt und
          Anzeigenamen-Lookup) kommt mit Sub b. */}
      <Dialog.Root
        open={verifyTarget != null}
        onOpenChange={(open) => {
          if (!open) {
            setVerifyTarget(null);
            setVerifySignatures(null);
            setVerifyError(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-2 flex items-center gap-2">
              <ShieldCheck size={20} aria-hidden="true" className="text-teal-400" />
              {t('cloud.sign.verifyTitle')}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-gray-400 mb-3">
              {verifyTarget?.name}
            </Dialog.Description>
            {verifyBusy && (
              <div className="flex items-center gap-2 text-gray-400 text-sm py-4">
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                <span>{t('cloud.sign.loading')}</span>
              </div>
            )}
            {verifyError && (
              <div className="text-red-400 text-sm py-2">{verifyError}</div>
            )}
            {!verifyBusy && verifySignatures && verifySignatures.length === 0 && (
              <div className="text-gray-400 text-sm py-4">{t('cloud.sign.noneFound')}</div>
            )}
            {!verifyBusy && verifySignatures && verifySignatures.length > 0 && (
              <ul className="space-y-3 max-h-[50vh] overflow-y-auto">
                {verifySignatures.map((sig) => {
                  // 1248a: Anzeigename = bei eigener Signatur aus der Identity,
                  // sonst aus dem /directory/public-key-Lookup. Leer wenn keine
                  // Quelle einen Namen kennt — dann erscheint die Hinweis-Zeile.
                  const signerName = sig.signer_aregoland_id === owner
                    ? (identity?.displayName ?? '')
                    : (verifySignerNames[sig.signer_aregoland_id] ?? '');
                  return (
                  <li key={sig.id} className="border border-gray-700 rounded-lg p-3 bg-gray-900/60">
                    {signerName ? (
                      <div className="text-white text-sm font-medium">{signerName}</div>
                    ) : (
                      <div className="text-gray-500 text-xs italic">{t('cloud.sign.displayNameUnknown')}</div>
                    )}
                    <div className="text-gray-400 text-xs mt-1 break-all">
                      {t('cloud.sign.aregolandIdLabel', { id: sig.signer_aregoland_id })}
                    </div>
                    <div className="text-gray-400 text-xs mt-1">
                      {t('cloud.sign.signedAt', { date: formatDateDe(sig.signed_at) })}
                    </div>
                    <div className={`text-xs mt-1 ${sig.eudi_hash_status === 'qes' ? 'text-teal-400' : 'text-amber-300'}`}>
                      {sig.eudi_hash_status === 'qes'
                        ? t('cloud.sign.statusQes')
                        : t('cloud.sign.statusStub')}
                    </div>
                    <div className="text-gray-500 text-xs mt-1">
                      {t('cloud.sign.format', {
                        format: sig.signature_format === 'pades'
                          ? t('cloud.sign.formatPades')
                          : t('cloud.sign.formatDetached'),
                      })}
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
            <div className="flex justify-end gap-2 mt-4">
              <Dialog.Close asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.close')}
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

// 1228a (Card 10.6): kleiner Toolbar-Pill-Button für den Modus-Picker.
function ModeButton({ active, onClick, label, icon }: {
  active: boolean; onClick: () => void; label: string; icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`min-w-[44px] min-h-[44px] flex items-center justify-center px-3 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none ${active ? 'bg-teal-600 text-white' : 'text-gray-300 hover:text-white hover:bg-white/10'}`}
    >
      {icon}
    </button>
  );
}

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
 * Eigener Ordner und seine Nachkommen werden als Ziel ausgeschlossen
 * (Server verhindert Zyklen zusätzlich).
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

  const handleMoveHere = useCallback(async () => {
    setBusy(true);
    try {
      if (target.kind === 'folder') {
        await moveFolder(signingKey, owner, target.id, currentParentId);
      }
      await onDone();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'move_failed');
      onClose();
    } finally {
      setBusy(false);
    }
  }, [target, signingKey, owner, currentParentId, onDone, onError, onClose]);

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-4 shadow-2xl max-h-[80vh] flex flex-col">
          <Dialog.Title className="text-lg font-bold text-white mb-2">{t('cloud.moveTitle', { name: target.name })}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('cloud.moveDesc')}</Dialog.Description>

          <nav aria-label={t('cloud.breadcrumbAria')} className="flex items-center gap-1 overflow-x-auto pb-2 border-b border-gray-700">
            {crumbs.map((c, i) => (
              <div key={`${c.id ?? 'root'}-${i}`} className="flex items-center gap-1 shrink-0">
                {i > 0 && <ChevronRight size={14} className="text-gray-500" aria-hidden="true" />}
                <button
                  onClick={() => setCrumbs((prev) => prev.slice(0, i + 1))}
                  className={`px-2 py-1 rounded text-sm focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none ${i === crumbs.length - 1 ? 'text-white font-semibold' : 'text-gray-400 hover:text-white'}`}
                  aria-current={i === crumbs.length - 1 ? 'page' : undefined}
                >
                  {c.name}
                </button>
              </div>
            ))}
          </nav>

          <div className="flex-1 overflow-y-auto py-2">
            {loading ? (
              <div className="flex items-center justify-center py-6 gap-2 text-gray-400">
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                <span>{t('cloud.loading')}</span>
              </div>
            ) : folders.length === 0 ? (
              <p className="text-center text-gray-500 py-6 text-sm">{t('cloud.noSubfolders')}</p>
            ) : (
              <ul className="space-y-1">
                {folders.map((f) => (
                  <li key={f.id}>
                    <button
                      onClick={() => setCrumbs((prev) => [...prev, { id: f.id, name: f.name }])}
                      className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-gray-700 min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                      aria-label={t('cloud.openFolder', { name: f.name })}
                    >
                      <Folder size={20} className="text-teal-400" aria-hidden="true" />
                      <span className="flex-1 text-left truncate">{f.name}</span>
                      <ChevronRight size={16} className="text-gray-500" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-gray-700">
            <Dialog.Close asChild>
              <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                {t('common.cancel')}
              </button>
            </Dialog.Close>
            <button
              onClick={() => void handleMoveHere()}
              disabled={busy}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
              {t('cloud.moveHere')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
