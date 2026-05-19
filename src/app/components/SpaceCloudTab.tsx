/**
 * Aregoland — Haus-Wolke-Tab (Aufgabe 1222d + 1224a, Card 6.74 / 10.7)
 *
 * Rendert die Haus-Wolke innerhalb eines Raum-Views. Owner ist hier der
 * Space — die Datei-Liste ist über alle Mitglieder geteilt. UI spiegelt
 * `CloudScreen.tsx` (Nutzer-Wolke), aber die Aktionen sind gegated nach
 * der Mitglieder-Rolle (`canWrite` / `canDelete`):
 *
 * - Founder, Admin: vollständig — lesen, schreiben, löschen.
 * - Andere Rollen / Custom-Rollen: lesen + schreiben (Ordner anlegen,
 *   hochladen, eigene Datei löschen) — können fremde Inhalte nicht
 *   löschen.
 * - Gast (`guest`): nur lesen. Plus- und Mehr-Menü sind dann ausgeblendet.
 *
 * E2E-Verschlüsselung (1224a, Card 6.74):
 * - Hat der Raum eine MLS-Gruppe (Card 6.27, ab Schwelle ~1000 Mitglieder),
 *   wird jede hochgeladene Datei mit einem AES-GCM-Schlüssel verschlüsselt,
 *   der per `mlsExporter` aus dem MLS-Epoch-Secret abgeleitet ist
 *   (`space-cloud-crypto.ts`). Server sieht nur Daten-Brei.
 * - Räume unter der MLS-Schwelle haben keinen Group-State — dort bleibt der
 *   Phase-1-Klartext-Pfad bestehen (`mls_epoch = null`). Eigene Folge-Welle
 *   wird das schließen.
 *
 * EAA-Konformität: aria-Labels, Tastatur-Navigation, 44 px Touch-Ziele,
 * Fokus-Ringe — wie `CloudScreen.tsx`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Cloud, Folder, FileText, Plus, MoreVertical, FolderPlus,
  Upload, Pencil, Trash2, Download, FolderInput, ChevronRight, Loader2, X,
  Clock, Send, Filter, AlertTriangle, Check,
  LayoutGrid, List as ListIcon, Video as VideoIcon,
  ShieldCheck, Signature,
  ArrowLeft, Undo2, History,
  Tag as TagIcon, Search,
} from 'lucide-react';
import FileVersionsSheet, { type VersionEntry } from '@/app/components/FileVersionsSheet';
import FileTagsSheet from '@/app/components/FileTagsSheet';
import type { SigningKey } from '@/app/auth/crypto';
import {
  listSpaceFolders, listSpaceFiles, createSpaceFolder, renameSpaceFolder,
  moveSpaceFolder, deleteSpaceFolder, getSpaceUploadUrl, commitSpaceFile,
  uploadBlobToSpaceChain,
  getSpaceDownloadDescriptor, deleteSpaceFile, fetchSpaceCloudBlob,
  getSpaceFolderProviderChain, setSpaceFolderProviderChain,
  setSpaceFileDeletableAfter,
  getCrossOwnerUploadUrls, commitCrossOwnerFile,
  listSpaceCloudFileDeleteRequests, decideSpaceCloudFileDeleteRequest,
  listSpaceTrashFiles, restoreSpaceFile, purgeSpaceFile, emptySpaceTrash,
  getSpaceFileVersions, getSpaceFileVersionUploadUrl, commitSpaceFileVersion,
  restoreSpaceFileVersion, deleteSpaceFileVersion, setSpaceFileRetention,
  setSpaceFileTags,
  type SpaceCloudFolder, type SpaceCloudFile,
  type SpaceCloudFileDeleteRequest,
  type SpaceFileVersionsResponse, type SpaceRetentionMode,
} from '@/app/lib/space-cloud-api';
import { testCloudProviderConnection, lookupRecipientPublicKey, DesktopOfflineQueuedError } from '@/app/lib/cloud-api';
import { ProviderChainSheet, type ProviderChainEntry } from '@/app/components/ProviderChainSheet';
import {
  encryptSpaceFileForUpload, decryptSpaceFileDownload,
  hasSpaceCloudKey, plaintextSizeFromEncrypted,
} from '@/app/lib/space-cloud-crypto';
import { encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import {
  CloudFolderGalleryView, type GalleryFileItem,
} from '@/app/components/CloudFolderGalleryView';
import {
  type CloudFolderMode, resolveFolderMode, saveFolderModeOverride,
} from '@/app/lib/cloud-folder-mode';
import {
  signFile, listFileSignatures, lookupSignerDisplayName, type FileSignature,
} from '@/app/lib/file-signature-api';

interface SpaceCloudTabProps {
  spaceId: string;
  spaceName: string;
  actorAregolandId: string;
  signingKey: SigningKey | null;
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
  /** 1226b: Mitglieder-Liste — für den Cross-Owner-Adressat-Picker. */
  spaceMembers?: Array<{ aregolandId: string; displayName: string; role?: string }>;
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
  createdBy?: string;
  /** 1226b: Erstell-Zeitstempel (ISO). */
  createdAt?: string;
  /** 1226b: Lösch-Kennzeichen. */
  deletableAfter?: string | null;
  /** 1226b: Cross-Owner-Audit — wenn gesetzt, wurde diese Datei an einen
   *  Adressaten ausgeliefert. */
  recipientAregolandId?: string | null;
  recipientReceivedAt?: string | null;
  /** 1226b: Pending Lösch-Anfrage zu dieser Datei (id für die Decide-Aktion). */
  pendingDeleteRequestId?: string;
  /** 1253: Freie Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// 1226b: Datum aus ISO-String alltagsdeutsch — „erstellt am 18.05.2026".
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

function isDeletableNow(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t <= Date.now();
}

export default function SpaceCloudTab({
  spaceId,
  spaceName,
  actorAregolandId,
  signingKey,
  canRead,
  canWrite,
  canDelete,
  spaceMembers = [],
}: SpaceCloudTabProps) {
  const { t } = useTranslation();

  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: spaceName }]);
  const [folders, setFolders] = useState<SpaceCloudFolder[]>([]);
  const [files, setFiles] = useState<SpaceCloudFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createName, setCreateName] = useState('');

  const [renameTarget, setRenameTarget] = useState<{ kind: EntryKind; id: string; name: string } | null>(null);
  const [renameName, setRenameName] = useState('');

  const [moveTarget, setMoveTarget] = useState<{ kind: EntryKind; id: string; name: string } | null>(null);

  // 1224b: Provider-Chain-Sheet pro Top-Ordner (nur Verwaltungs-Rolle).
  const [chainTarget, setChainTarget] = useState<{ id: string; name: string } | null>(null);
  const [chain, setChain] = useState<ProviderChainEntry[] | null>(null);
  const [chainAccepted, setChainAccepted] = useState<string[]>([]);
  const [chainBusy, setChainBusy] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const currentParentId = crumbs[crumbs.length - 1].id;

  // 1226b: Aufräum-Filter (Praxis-Use für Aufbewahrungsfristen).
  const [filterDeletableReady, setFilterDeletableReady] = useState(false);

  // 1229a (Card 10.8): Signatur-Schicht. Pro Datei wird der Zähler geladen,
  // damit der Marker in der Liste sichtbar ist. Detail-Daten lädt der
  // „Signatur prüfen"-Dialog separat.
  const [signatureCounts, setSignatureCounts] = useState<Record<string, number>>({});
  const [verifyTarget, setVerifyTarget] = useState<SpaceCloudFile | null>(null);
  const [verifySignatures, setVerifySignatures] = useState<FileSignature[] | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  // 1248a: Fallback-Anzeigenamen für Ex-Mitglieder, die nicht mehr in
  // `spaceMembers` stehen — Lookup über /directory/public-key. Cache-Pro-ID
  // im State, leerer String heißt „nicht hinterlegt".
  const [verifySignerNames, setVerifySignerNames] = useState<Record<string, string>>({});

  // 1228a (Card 10.6): Anzeige-Modus pro Ordner — gespiegelt aus CloudScreen.
  // Auto-Erkennung beim ersten Öffnen anhand des MIME-Mix, manuelle Wahl pro
  // Ordner in localStorage. Modus-Picker zeigt sich nur in Unterordnern.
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

  // 1242: Papierkorb-Ansicht. Spiegel des Nutzer-Wolke-Pfads — Soft-Delete-
  // Dateien des Hauses, Restore + Purge + Alles-Leeren. Nur sichtbar für
  // Mitglieder mit Lösch-Rolle (`canDelete`).
  const [showTrash, setShowTrash] = useState(false);
  const [trashFiles, setTrashFiles] = useState<SpaceCloudFile[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashError, setTrashError] = useState<string | null>(null);

  // 1243: Versionen-Sheet pro Datei.
  const [versionsTarget, setVersionsTarget] = useState<SpaceCloudFile | null>(null);
  const [versionsData, setVersionsData] = useState<SpaceFileVersionsResponse | null>(null);
  const [versionsBusy, setVersionsBusy] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const newVersionInputRef = useRef<HTMLInputElement | null>(null);

  // 1253b (Card 10.18): Tags pro Datei.
  const [tagsTarget, setTagsTarget] = useState<SpaceCloudFile | null>(null);
  const [tagsBusy, setTagsBusy] = useState(false);
  const [tagsError, setTagsError] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string>('');

  // 1226b: Offene Lösch-Anfragen für den ganzen Raum — wird beim Reload
  // mitgeladen, Marker erscheint pro Datei.
  const [pendingDeleteRequests, setPendingDeleteRequests] = useState<SpaceCloudFileDeleteRequest[]>([]);
  const pendingByFileId = useMemo(() => {
    const map = new Map<string, SpaceCloudFileDeleteRequest>();
    for (const req of pendingDeleteRequests) {
      if (!map.has(req.space_file_id)) map.set(req.space_file_id, req);
    }
    return map;
  }, [pendingDeleteRequests]);

  const entries: ListEntry[] = useMemo(() => {
    const allFiles = files.map<ListEntry>((f) => ({
      kind: 'file', id: f.id, name: f.name,
      // Server kennt nur die verschlüsselte Größe — bei MLS-Files den
      // Crypto-Header abziehen, sonst Roh-Größe (Klartext-Fallback).
      size: f.mls_epoch != null ? plaintextSizeFromEncrypted(f.size_bytes) : f.size_bytes,
      mime: f.mime_type, createdBy: f.created_by_aregoland_id,
      createdAt: typeof f.created_at === 'string' ? f.created_at : undefined,
      deletableAfter: f.deletable_after ?? null,
      recipientAregolandId: f.recipient_aregoland_id ?? null,
      recipientReceivedAt: f.recipient_received_at ?? null,
      pendingDeleteRequestId: pendingByFileId.get(f.id)?.id,
      tags: Array.isArray(f.tags) ? f.tags : [],
    }));
    const filteredFiles = filterDeletableReady
      ? allFiles.filter((entry) => isDeletableNow(entry.deletableAfter))
      : allFiles;
    // 1253b: Tag-Filter (AND, case-insensitive).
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
      ...(tagTerms.length === 0
        ? folders.map<ListEntry>((f) => ({
            kind: 'folder', id: f.id, name: f.name, createdBy: f.created_by_aregoland_id,
          }))
        : []),
      ...tagFiltered,
    ];
  }, [folders, files, filterDeletableReady, pendingByFileId, tagFilter]);

  const hasFilesInFolder = files.length > 0;

  // 1226b: Mitglieder-Liste für den Adressat-Picker — Sender wird ausgenommen.
  const recipientOptions = useMemo(
    () => spaceMembers.filter((m) => m.aregolandId && m.aregolandId !== actorAregolandId),
    [spaceMembers, actorAregolandId],
  );

  const reload = useCallback(async () => {
    if (!actorAregolandId || !spaceId) return;
    setLoading(true);
    setError(null);
    try {
      const [folderList, fileList] = await Promise.all([
        listSpaceFolders(actorAregolandId, spaceId, currentParentId),
        currentParentId ? listSpaceFiles(actorAregolandId, spaceId, currentParentId) : Promise.resolve<SpaceCloudFile[]>([]),
      ]);
      setFolders(folderList);
      setFiles(fileList);
      setFocusIndex(0);
      // 1226b: Pending Lösch-Anfragen laden — nur für Admin-Sicht sinnvoll,
      // aber der Server liefert sie für alle (Filter client-seitig). Wir
      // tolerieren Fehler stumm, damit der Haupt-Ladevorgang nicht hängt.
      if (canDelete) {
        try {
          const reqs = await listSpaceCloudFileDeleteRequests(actorAregolandId, spaceId, 'pending');
          setPendingDeleteRequests(reqs);
        } catch { setPendingDeleteRequests([]); }
      } else {
        setPendingDeleteRequests([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, [actorAregolandId, spaceId, currentParentId, canDelete]);

  useEffect(() => { void reload(); }, [reload]);

  // 1229a: Signatur-Zähler pro Datei laden (eine Anfrage pro Datei in der
  // aktuell sichtbaren Liste).
  useEffect(() => {
    if (!actorAregolandId || !spaceId || files.length === 0) {
      setSignatureCounts({});
      return;
    }
    let cancelled = false;
    (async () => {
      const counts: Record<string, number> = {};
      await Promise.all(files.map(async (f) => {
        try {
          const sigs = await listFileSignatures(actorAregolandId, 'space', spaceId, f.id);
          counts[f.id] = sigs.length;
        } catch { counts[f.id] = 0; }
      }));
      if (!cancelled) setSignatureCounts(counts);
    })();
    return () => { cancelled = true; };
  }, [actorAregolandId, spaceId, files]);

  const openFolder = useCallback((folder: SpaceCloudFolder) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  }, []);

  const navigateToCrumb = useCallback((index: number) => {
    setCrumbs((prev) => prev.slice(0, index + 1));
  }, []);

  const handleCreateFolder = useCallback(async () => {
    const name = createName.trim();
    if (!name || !signingKey) return;
    setBusy('create');
    try {
      await createSpaceFolder(signingKey, actorAregolandId, spaceId, name, currentParentId);
      setCreateDialogOpen(false);
      setCreateName('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'create_failed');
    } finally {
      setBusy(null);
    }
  }, [createName, signingKey, actorAregolandId, spaceId, currentParentId, reload]);

  // 1226b: Pending Cross-Owner-Adressat — wird gesetzt, BEVOR der File-Input
  // klickt, damit die Datei-Auswahl direkt im Cross-Owner-Pfad landet.
  const [pendingRecipient, setPendingRecipient] = useState<{ aregolandId: string; displayName: string } | null>(null);

  const handleUploadClick = useCallback(() => {
    if (!currentParentId) {
      setError(t('spaceCloud.uploadNeedsFolder'));
      return;
    }
    setPendingRecipient(null);
    fileInputRef.current?.click();
  }, [currentParentId, t]);

  // 1226b: Cross-Owner-Upload starten — erst Empfänger wählen, dann Datei.
  const [pickRecipientOpen, setPickRecipientOpen] = useState(false);
  const handleSendToMemberClick = useCallback(() => {
    if (!currentParentId) {
      setError(t('spaceCloud.uploadNeedsFolder'));
      return;
    }
    setPickRecipientOpen(true);
  }, [currentParentId, t]);
  const handleRecipientPicked = useCallback((member: { aregolandId: string; displayName: string }) => {
    setPickRecipientOpen(false);
    setPendingRecipient(member);
    fileInputRef.current?.click();
  }, []);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !currentParentId) return;
    const recipient = pendingRecipient; // Snapshot — Reset gleich nach Abgreifen.
    setPendingRecipient(null);
    setBusy('upload');
    setError(null);
    try {
      // ── Standard-Pfad: nur Haus-Wolke-Upload (kein Cross-Owner) ──────
      if (!recipient) {
        const upload = await getSpaceUploadUrl(signingKey, actorAregolandId, spaceId, currentParentId);
        let putBody: Blob | File = file;
        let putMime = file.type || 'application/octet-stream';
        let storedSize = file.size;
        let mlsEpoch: number | null = null;
        if (await hasSpaceCloudKey(spaceId)) {
          const plaintext = await file.arrayBuffer();
          const { blob, epoch } = await encryptSpaceFileForUpload(spaceId, plaintext);
          putBody = blob;
          putMime = 'application/octet-stream';
          storedSize = blob.size;
          mlsEpoch = epoch;
        }
        const candidates = upload.candidates && upload.candidates.length
          ? upload.candidates
          : [{
              position: 0,
              provider: upload.storage_provider,
              storage_key: upload.storage_key,
              upload_url: upload.upload_url,
            }];
        const body = putBody instanceof Blob ? putBody : new Blob([await putBody.arrayBuffer()], { type: putMime });
        const result = await uploadBlobToSpaceChain(
          candidates, body, putMime,
          // 1227c: Cross-Device-Kontext für aregoland-desktop in der Haus-Chain.
          signingKey ? { signingKey, requester: actorAregolandId } : undefined,
        );
        await commitSpaceFile(signingKey, actorAregolandId, spaceId, {
          file_id: upload.file_id,
          folder_id: currentParentId,
          name: file.name,
          mime_type: file.type || 'application/octet-stream',
          size_bytes: storedSize,
          storage_key: result.storage_key,
          mls_epoch: mlsEpoch,
          storage_provider: result.provider,
        });
        await reload();
        return;
      }
      // ── Cross-Owner-Pfad: zwei Blobs, atomarer Doppel-Commit ─────────
      // Haus-Blob: SCv1 wie Standard. Patient-Blob: PWCv1 mit Empfänger-
      // Public-Key. Server reicht zwei Upload-URLs (Haus + Patient-Storage),
      // sender lädt beide hoch und commit-tet atomar.
      const recipientInfo = await lookupRecipientPublicKey(recipient.aregolandId);
      const plaintext = await file.arrayBuffer();
      // Haus-Blob.
      let spaceBody: Blob = file;
      let storedSize = file.size;
      let mlsEpoch: number | null = null;
      const mimeType = file.type || 'application/octet-stream';
      if (await hasSpaceCloudKey(spaceId)) {
        const { blob, epoch } = await encryptSpaceFileForUpload(spaceId, plaintext);
        spaceBody = blob;
        storedSize = blob.size;
        mlsEpoch = epoch;
      } else {
        spaceBody = new Blob([plaintext], { type: mimeType });
      }
      // Patient-Blob.
      const patientBlob = await encryptForRecipient(
        recipient.aregolandId, recipientInfo.public_key_jwk, plaintext,
      );
      // URLs holen + beide Bodys hochladen.
      const urls = await getCrossOwnerUploadUrls(
        signingKey, actorAregolandId, spaceId, currentParentId,
        recipient.aregolandId, mimeType,
      );
      const spacePut = await fetch(urls.space_upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: spaceBody,
      });
      if (!spacePut.ok) throw new Error(`cross_owner_space_put_${spacePut.status}`);
      const patientPut = await fetch(urls.patient_upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: patientBlob,
      });
      if (!patientPut.ok) throw new Error(`cross_owner_patient_put_${patientPut.status}`);
      await commitCrossOwnerFile(signingKey, actorAregolandId, {
        space_id: spaceId,
        space_name: spaceName,
        recipient_aregoland_id: recipient.aregolandId,
        space_file_id: urls.space_file_id,
        space_storage_key: urls.space_storage_key,
        patient_file_id: urls.patient_file_id,
        patient_storage_key: urls.patient_storage_key,
        name: file.name,
        mime_type: mimeType,
        size_bytes: storedSize,
        folder_id: currentParentId,
        mls_epoch: mlsEpoch,
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'upload_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorAregolandId, spaceId, spaceName, currentParentId, reload, pendingRecipient]);

  // 1226b: Lösch-Kennzeichen-Setzen pro Haus-Wolke-Datei.
  const [deletableAfterTarget, setDeletableAfterTarget] = useState<SpaceCloudFile | null>(null);
  const [deletableAfterValue, setDeletableAfterValue] = useState('');
  const handleSubmitDeletableAfter = useCallback(async () => {
    if (!deletableAfterTarget || !signingKey) return;
    setBusy('deletable-after');
    setError(null);
    try {
      const value = deletableAfterValue.trim();
      await setSpaceFileDeletableAfter(
        signingKey, actorAregolandId, spaceId, deletableAfterTarget.id, value || null,
      );
      setDeletableAfterTarget(null);
      setDeletableAfterValue('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'set_deletable_after_failed');
    } finally {
      setBusy(null);
    }
  }, [deletableAfterTarget, deletableAfterValue, signingKey, actorAregolandId, spaceId, reload]);

  // 1253b (Card 10.18): Tag-Liste anpassen — Diff gegen Bestand, dann
  // Add/Remove sequenziell gegen die Single-Tag-Endpoints (Sub 1253a).
  const handleSaveSpaceTags = useCallback(async (newTags: string[]) => {
    if (!signingKey || !tagsTarget || !canWrite) return;
    setTagsBusy(true);
    setTagsError(null);
    try {
      await setSpaceFileTags(
        signingKey, actorAregolandId, spaceId, tagsTarget.id,
        tagsTarget.tags ?? [], newTags,
      );
      setTagsTarget(null);
      await reload();
    } catch (err) {
      setTagsError(err instanceof Error ? err.message : 'set_tags_failed');
    } finally {
      setTagsBusy(false);
    }
  }, [signingKey, tagsTarget, canWrite, actorAregolandId, spaceId, reload]);

  // 1243: Versions-Aktionen (Card 10.17).
  const openVersionsSheet = useCallback(async (file: SpaceCloudFile) => {
    setVersionsTarget(file);
    setVersionsData(null);
    setVersionsError(null);
    setVersionsBusy(true);
    try {
      const data = await getSpaceFileVersions(actorAregolandId, spaceId, file.id);
      setVersionsData(data);
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'versions_load_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [actorAregolandId, spaceId]);

  const refreshSpaceVersions = useCallback(async () => {
    if (!versionsTarget) return;
    try {
      const data = await getSpaceFileVersions(actorAregolandId, spaceId, versionsTarget.id);
      setVersionsData(data);
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'versions_load_failed');
    }
  }, [actorAregolandId, spaceId, versionsTarget]);

  const handleSpaceNewVersionSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !versionsTarget || !canWrite) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const upload = await getSpaceFileVersionUploadUrl(
        signingKey, actorAregolandId, spaceId, versionsTarget.id, 'application/octet-stream',
      );
      const plaintext = await file.arrayBuffer();
      let body: Blob;
      let epoch: number | null = null;
      if (hasSpaceCloudKey(spaceId)) {
        const enc = await encryptSpaceFileForUpload(spaceId, plaintext);
        body = enc.blob;
        epoch = enc.epoch;
      } else {
        body = new Blob([plaintext], { type: 'application/octet-stream' });
      }
      const candidates = upload.candidates && upload.candidates.length
        ? upload.candidates
        : [{
            position: 0,
            provider: upload.storage_provider,
            storage_key: upload.storage_key,
            upload_url: upload.upload_url,
          }];
      const result = await uploadBlobToSpaceChain(
        candidates, body, 'application/octet-stream',
        signingKey ? { signingKey, requester: actorAregolandId } : undefined,
      );
      const updated = await commitSpaceFileVersion(signingKey, actorAregolandId, spaceId, {
        file_id: versionsTarget.id,
        version_id: upload.version_id,
        storage_key: result.storage_key,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: body.size,
        storage_provider: result.provider,
        mls_epoch: epoch,
      });
      setVersionsTarget(updated);
      await refreshSpaceVersions();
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
  }, [signingKey, actorAregolandId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions, reload]);

  const handleRestoreSpaceVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
    if (!window.confirm(t('cloud.versions.confirmRestore'))) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await restoreSpaceFileVersion(signingKey, actorAregolandId, spaceId, versionsTarget.id, versionId);
      setVersionsTarget(updated);
      await refreshSpaceVersions();
      await reload();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_restore_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorAregolandId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions, reload]);

  const handleDeleteSpaceVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
    if (!window.confirm(t('cloud.versions.confirmDelete'))) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      await deleteSpaceFileVersion(signingKey, actorAregolandId, spaceId, versionsTarget.id, versionId);
      await refreshSpaceVersions();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_delete_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorAregolandId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions]);

  const handleChangeSpaceRetention = useCallback(async (mode: SpaceRetentionMode | null, value: number | null) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await setSpaceFileRetention(signingKey, actorAregolandId, spaceId, versionsTarget.id, mode, value);
      setVersionsTarget(updated);
      await refreshSpaceVersions();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'retention_save_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorAregolandId, spaceId, versionsTarget, canWrite, refreshSpaceVersions]);

  // 1226b: Lösch-Anfrage-Decide (Admin).
  const [decideTarget, setDecideTarget] = useState<SpaceCloudFileDeleteRequest | null>(null);
  const [decideReason, setDecideReason] = useState('');
  const handleDecide = useCallback(async (decision: 'accept' | 'reject') => {
    if (!decideTarget || !signingKey) return;
    setBusy('decide');
    setError(null);
    try {
      await decideSpaceCloudFileDeleteRequest(
        signingKey, actorAregolandId, spaceId, decideTarget.id, decision, decideReason.trim(),
      );
      setDecideTarget(null);
      setDecideReason('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'decide_failed');
    } finally {
      setBusy(null);
    }
  }, [decideTarget, decideReason, signingKey, actorAregolandId, spaceId, reload]);

  // 1226b: Open-Decide-Dialog für die Datei via ihrer pending-request-ID.
  const openDecideForFile = useCallback((requestId: string) => {
    const req = pendingDeleteRequests.find((r) => r.id === requestId);
    if (req) { setDecideTarget(req); setDecideReason(''); }
  }, [pendingDeleteRequests]);

  // 1228a (Card 10.6): liefert den Klartext-Blob einer Haus-Wolke-Datei.
  // Eltern verwendet ihn fürs Download UND fürs Galerie-Thumbnail.
  const loadSpaceFileBlob = useCallback(async (file: SpaceCloudFile): Promise<Blob> => {
    // 1227c: Bridge-Token für Cross-Device-Downloads aus einer Haus-Wolke,
    // deren Storage-Provider `aregoland-desktop` ist (Verwalter-PC).
    const descr = await getSpaceDownloadDescriptor(actorAregolandId, spaceId, file.id);
    const raw = await fetchSpaceCloudBlob(descr.url, 'application/octet-stream', {
      desktopBridgeToken: descr.desktopBridgeToken,
      crossDevice: signingKey ? { signingKey, requester: actorAregolandId } : undefined,
    });
    if (file.mls_epoch != null) {
      const plain = await decryptSpaceFileDownload(spaceId, raw, file.mls_epoch);
      return new Blob([plain], { type: file.mime_type || 'application/octet-stream' });
    }
    // Klartext-Pfad (Pre-MLS oder Sub-MLS-Schwelle-Raum) — Body ist schon Klartext.
    return new Blob([await raw.arrayBuffer()], { type: file.mime_type || 'application/octet-stream' });
  }, [actorAregolandId, spaceId, signingKey]);

  // 1229a (Card 10.8): Haus-Wolke-Signieren — Schreibrecht ist Voraussetzung
  // (Rollen-Gating spiegelt die anderen Haus-Aktionen). PAdES/Detached-Wahl
  // anhand des MIME-Typs, identisch zur Nutzer-Wolke.
  const handleSignFile = useCallback(async (file: SpaceCloudFile) => {
    if (!signingKey || !canWrite) return;
    setBusy(`sign-${file.id}`);
    setError(null);
    try {
      const blob = await loadSpaceFileBlob(file);
      const bytes = await blob.arrayBuffer();
      await signFile(signingKey, {
        ownerType: 'space',
        ownerId: spaceId,
        fileId: file.id,
        signerAregolandId: actorAregolandId,
        fileBytes: bytes,
        mimeType: file.mime_type,
      });
      setSignatureCounts((prev) => ({ ...prev, [file.id]: (prev[file.id] ?? 0) + 1 }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'sign_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, canWrite, loadSpaceFileBlob, spaceId, actorAregolandId]);

  const handleVerifyFile = useCallback(async (file: SpaceCloudFile) => {
    setVerifyTarget(file);
    setVerifySignatures(null);
    setVerifyError(null);
    setVerifyBusy(true);
    try {
      const sigs = await listFileSignatures(actorAregolandId, 'space', spaceId, file.id);
      setVerifySignatures(sigs);
      // 1248a: Anzeigenamen für Signierer, die nicht (mehr) im
      // `spaceMembers`-Lookup auftauchen, fallback-weise aus dem öffentlichen
      // Directory nachladen. Mitglieder mit Treffer brauchen keinen Round-Trip.
      const memberIds = new Set(spaceMembers.map((m) => m.aregolandId));
      const unique = Array.from(new Set(sigs.map((s) => s.signer_aregoland_id)));
      const missing = unique.filter((id) =>
        !memberIds.has(id) && verifySignerNames[id] === undefined,
      );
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
  }, [actorAregolandId, spaceId, spaceMembers, verifySignerNames]);

  const handleDownload = useCallback(async (file: SpaceCloudFile) => {
    setBusy(`download-${file.id}`);
    setError(null);
    try {
      const outBlob = await loadSpaceFileBlob(file);
      const objectUrl = URL.createObjectURL(outBlob);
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
  }, [loadSpaceFileBlob]);

  const handleRename = useCallback(async () => {
    if (!renameTarget || !signingKey) return;
    const newName = renameName.trim();
    if (!newName) return;
    setBusy('rename');
    try {
      if (renameTarget.kind === 'folder') {
        await renameSpaceFolder(signingKey, actorAregolandId, spaceId, renameTarget.id, newName);
      }
      setRenameTarget(null);
      setRenameName('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'rename_failed');
    } finally {
      setBusy(null);
    }
  }, [renameTarget, renameName, signingKey, actorAregolandId, spaceId, reload]);

  // Löschen: founder/admin dürfen alles; andere Rollen dürfen nur eigene
  // Einträge entfernen. Der Server prüft die Identität via Signatur, aber
  // nicht die Rolle — also blocken wir hier client-seitig.
  const canDeleteEntry = useCallback((entry: ListEntry): boolean => {
    if (canDelete) return true;
    if (!canWrite) return false;
    return entry.createdBy === actorAregolandId;
  }, [canDelete, canWrite, actorAregolandId]);

  // 1224b: Provider-Chain laden + speichern. Schreibrecht ist die Voraussetzung.
  const openChainSheet = useCallback(async (folderId: string, name: string) => {
    if (!canWrite) return;
    setChainTarget({ id: folderId, name });
    setChain(null);
    setChainError(null);
    setChainBusy(true);
    try {
      const resp = await getSpaceFolderProviderChain(actorAregolandId, spaceId, folderId);
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainAccepted(resp.accepted_providers);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('cloud.providers.loadFailed'));
    } finally {
      setChainBusy(false);
    }
  }, [canWrite, actorAregolandId, spaceId, t]);

  const handleChainSave = useCallback(async (next: ProviderChainEntry[]) => {
    if (!chainTarget || !signingKey) return;
    setChainBusy(true);
    setChainError(null);
    try {
      const resp = await setSpaceFolderProviderChain(
        signingKey, actorAregolandId, spaceId, chainTarget.id,
        next.map((e) => ({ provider: e.provider, config: e.config })),
      );
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainTarget(null);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('cloud.providers.saveFailed'));
    } finally {
      setChainBusy(false);
    }
  }, [chainTarget, signingKey, actorAregolandId, spaceId, t]);

  const handleDelete = useCallback(async (entry: ListEntry) => {
    if (!signingKey) return;
    if (!canDeleteEntry(entry)) return;
    const label = entry.kind === 'folder'
      ? t('spaceCloud.confirmDeleteFolder', { name: entry.name })
      : t('spaceCloud.confirmDeleteFile', { name: entry.name });
    if (!window.confirm(label)) return;
    setBusy(`delete-${entry.id}`);
    try {
      if (entry.kind === 'folder') {
        await deleteSpaceFolder(signingKey, actorAregolandId, spaceId, entry.id);
      } else {
        await deleteSpaceFile(signingKey, actorAregolandId, spaceId, entry.id);
      }
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'delete_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorAregolandId, spaceId, reload, t, canDeleteEntry]);

  // ── 1242: Papierkorb-Aktionen ───────────────────────────────────────────
  const reloadTrash = useCallback(async () => {
    if (!actorAregolandId) return;
    setTrashLoading(true);
    setTrashError(null);
    try {
      const list = await listSpaceTrashFiles(actorAregolandId, spaceId);
      setTrashFiles(list);
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setTrashLoading(false);
    }
  }, [actorAregolandId, spaceId]);

  useEffect(() => {
    if (showTrash) void reloadTrash();
  }, [showTrash, reloadTrash]);

  const handleSpaceRestore = useCallback(async (file: SpaceCloudFile) => {
    if (!signingKey) return;
    setBusy(`restore-${file.id}`);
    try {
      await restoreSpaceFile(signingKey, actorAregolandId, spaceId, file.id);
      await reloadTrash();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'restore_failed';
      setTrashError(msg.includes('folder_gone')
        ? t('spaceCloud.trash.restoreFolderGone')
        : t('spaceCloud.trash.restoreFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorAregolandId, spaceId, reloadTrash, t]);

  const handleSpacePurge = useCallback(async (file: SpaceCloudFile) => {
    if (!signingKey) return;
    if (!window.confirm(t('spaceCloud.trash.confirmPurge', { name: file.name }))) return;
    setBusy(`purge-${file.id}`);
    try {
      await purgeSpaceFile(signingKey, actorAregolandId, spaceId, file.id);
      await reloadTrash();
    } catch {
      setTrashError(t('spaceCloud.trash.purgeFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorAregolandId, spaceId, reloadTrash, t]);

  const handleSpaceEmptyTrash = useCallback(async () => {
    if (!signingKey) return;
    if (!window.confirm(t('spaceCloud.trash.confirmEmptyAll'))) return;
    setBusy('empty-trash');
    try {
      const result = await emptySpaceTrash(signingKey, actorAregolandId, spaceId);
      await reloadTrash();
      setTrashError(t('spaceCloud.trash.emptyAllResult', { count: result.purged }));
    } catch {
      setTrashError(t('spaceCloud.trash.emptyAllFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorAregolandId, spaceId, reloadTrash, t]);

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

  if (!canRead) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center space-y-3 text-gray-500">
        <Cloud size={36} aria-hidden="true" className="opacity-40" />
        <p className="text-sm max-w-xs leading-relaxed">{t('spaceCloud.noAccess')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <nav aria-label={t('spaceCloud.breadcrumbAria')} className="flex items-center gap-1 min-w-0 overflow-x-auto">
          {crumbs.map((c, i) => (
            <div key={`${c.id ?? 'root'}-${i}`} className="flex items-center gap-1 shrink-0">
              {i > 0 && <ChevronRight size={14} className="text-gray-600" aria-hidden="true" />}
              <button
                onClick={() => navigateToCrumb(i)}
                className={`px-2 py-1 rounded text-xs transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none ${i === crumbs.length - 1 ? 'text-white font-semibold' : 'text-gray-400 hover:text-white hover:bg-white/10'}`}
                aria-current={i === crumbs.length - 1 ? 'page' : undefined}
              >
                {c.name}
              </button>
            </div>
          ))}
        </nav>
        <div className="flex items-center gap-2 shrink-0">
          {/* 1226b: Aufräum-Filter. */}
          <button
            type="button"
            onClick={() => setFilterDeletableReady((v) => !v)}
            aria-pressed={filterDeletableReady}
            aria-label={filterDeletableReady ? t('spaceCloud.filterDeletableReadyOff') : t('spaceCloud.filterDeletableReady')}
            className={`p-2 rounded-full transition-all focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center ${filterDeletableReady ? 'text-amber-300 bg-amber-900/40' : 'text-gray-300 hover:text-white hover:bg-white/10'}`}
          >
            <Filter size={18} aria-hidden="true" />
          </button>
          {/* 1228a (Card 10.6): Anzeige-Modus pro Ordner. */}
          {currentParentId !== null && (
            <div role="group" aria-label={t('cloud.gallery.modePickerAria')} className="flex items-center bg-gray-800 rounded-full p-0.5">
              <SpaceModeButton
                active={folderMode === 'list'}
                onClick={() => handlePickMode('list')}
                label={t('cloud.gallery.modeList')}
                icon={<ListIcon size={14} aria-hidden="true" />}
              />
              <SpaceModeButton
                active={folderMode === 'gallery'}
                onClick={() => handlePickMode('gallery')}
                label={t('cloud.gallery.modeGallery')}
                icon={<LayoutGrid size={14} aria-hidden="true" />}
              />
              <SpaceModeButton
                active={folderMode === 'video-gallery'}
                onClick={() => handlePickMode('video-gallery')}
                label={t('cloud.gallery.modeVideoGallery')}
                icon={<VideoIcon size={14} aria-hidden="true" />}
              />
            </div>
          )}
          {canWrite && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  aria-label={t('spaceCloud.newEntry')}
                  className="p-2 text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-40 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                >
                  <Plus size={18} aria-hidden="true" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={8}
                  className="z-50 min-w-[220px] bg-gray-800 border border-gray-700 rounded-xl shadow-xl py-1 text-sm"
                >
                  <DropdownMenu.Item
                    onSelect={() => { setCreateName(''); setCreateDialogOpen(true); }}
                    className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                  >
                    <FolderPlus size={18} aria-hidden="true" className="text-teal-400" />
                    <span>{t('spaceCloud.newFolder')}</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    onSelect={handleUploadClick}
                    disabled={!currentParentId}
                    className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700 data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed"
                  >
                    <Upload size={18} aria-hidden="true" className="text-teal-400" />
                    <span>{t('spaceCloud.uploadFile')}</span>
                  </DropdownMenu.Item>
                  {/* 1226b: Cross-Owner-Upload (Adressat-Picker → Datei-Auswahl). */}
                  {recipientOptions.length > 0 && (
                    <DropdownMenu.Item
                      onSelect={handleSendToMemberClick}
                      disabled={!currentParentId}
                      className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700 data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed"
                    >
                      <Send size={18} aria-hidden="true" className="text-teal-400" />
                      <span>{t('spaceCloud.sendToMember')}</span>
                    </DropdownMenu.Item>
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleFileSelected}
        aria-hidden="true"
      />

      {/* 1253b (Card 10.18): Tag-Filter — nur in Unter-Ordnern sichtbar. */}
      {currentParentId !== null && !showTrash && (
        <div className="px-3 py-2 border-b border-gray-800 flex items-center gap-2">
          <Search size={14} aria-hidden="true" className="text-gray-400 shrink-0" />
          <input
            type="search"
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder={t('cloud.tags.filterPlaceholder')}
            aria-label={t('cloud.tags.filterAria') as string}
            className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none min-h-[32px]"
          />
          {tagFilter && (
            <button
              type="button"
              onClick={() => setTagFilter('')}
              aria-label={t('cloud.tags.filterClear') as string}
              className="text-gray-400 hover:text-white p-1 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[32px] min-h-[32px] flex items-center justify-center"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* 1242: Papierkorb-Ansicht. Ersetzt den normalen Listen-Render
          komplett — Zurück-Knopf + „Alles endgültig löschen" + Trash-Liste. */}
      {showTrash && (
        <>
          <div className="flex items-center justify-between gap-3 mb-2">
            <button
              type="button"
              onClick={() => setShowTrash(false)}
              aria-label={t('common.back')}
              className="flex items-center gap-2 px-3 py-2 text-sm text-gray-200 hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>{spaceName}</span>
            </button>
            {canDelete && (
              <button
                type="button"
                onClick={() => void handleSpaceEmptyTrash()}
                disabled={busy === 'empty-trash' || trashFiles.length === 0}
                className="flex items-center gap-2 px-3 py-2 text-sm text-red-200 bg-red-900/40 hover:bg-red-900/60 disabled:opacity-40 rounded-lg focus-visible:ring-2 focus-visible:ring-red-500 focus:outline-none min-h-[44px]"
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{t('spaceCloud.trash.emptyAll')}</span>
              </button>
            )}
          </div>
          <div className="mb-3 px-1">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Trash2 size={16} className="text-gray-300" aria-hidden="true" />
              {t('spaceCloud.trash.title')}
            </h2>
            <p className="text-xs text-gray-400 mt-1">{t('spaceCloud.trash.intro')}</p>
          </div>
          {!canDelete && (
            <p className="text-xs text-gray-400 px-1 py-2">{t('spaceCloud.trash.noAccess')}</p>
          )}
          {trashError && (
            <div role="alert" className="mb-3 p-3 bg-amber-900/40 border border-amber-700 rounded-lg text-amber-100 text-xs flex items-start justify-between gap-2">
              <span>{trashError}</span>
              <button
                onClick={() => setTrashError(null)}
                aria-label={t('common.close')}
                className="p-1 -m-1 hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          {trashLoading && (
            <div className="flex items-center justify-center py-6 gap-2 text-gray-400 text-sm">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>{t('spaceCloud.trash.loading')}</span>
            </div>
          )}
          {!trashLoading && trashFiles.length === 0 && (
            <p className="text-center text-gray-400 py-6 text-sm">{t('spaceCloud.trash.empty')}</p>
          )}
          {!trashLoading && trashFiles.length > 0 && (
            <ul aria-label={t('spaceCloud.trash.listAria')} className="space-y-1">
              {trashFiles.map((file) => (
                <li
                  key={`trash-${file.id}`}
                  className="flex items-center gap-3 p-3 rounded-lg bg-gray-800/60 hover:bg-gray-800 min-h-[56px]"
                >
                  <FileText size={20} className="text-gray-400 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-white text-sm">{file.name}</div>
                    <div className="text-xs text-gray-500 space-y-0.5">
                      <div>
                        {formatBytes(
                          file.mls_epoch != null
                            ? plaintextSizeFromEncrypted(file.size_bytes ?? 0)
                            : (file.size_bytes ?? 0),
                        )} · {file.mime_type || 'application/octet-stream'}
                      </div>
                      {file.deleted_at && (
                        <div>{t('spaceCloud.trash.deletedAt', { date: formatDateDe(file.deleted_at) })}</div>
                      )}
                    </div>
                  </div>
                  {canDelete && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleSpaceRestore(file)}
                        disabled={busy === `restore-${file.id}`}
                        aria-label={t('spaceCloud.trash.restoreAria', { name: file.name })}
                        className="flex items-center gap-2 px-3 py-2 text-xs text-teal-200 bg-teal-900/40 hover:bg-teal-900/60 disabled:opacity-40 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] min-w-[44px]"
                      >
                        <Undo2 size={14} aria-hidden="true" />
                        <span className="hidden sm:inline">{t('spaceCloud.trash.restore')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSpacePurge(file)}
                        disabled={busy === `purge-${file.id}`}
                        aria-label={t('spaceCloud.trash.purgeAria', { name: file.name })}
                        className="flex items-center gap-2 px-3 py-2 text-xs text-red-200 bg-red-900/40 hover:bg-red-900/60 disabled:opacity-40 rounded-lg focus-visible:ring-2 focus-visible:ring-red-500 focus:outline-none min-h-[44px] min-w-[44px]"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        <span className="hidden sm:inline">{t('spaceCloud.trash.purge')}</span>
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {!showTrash && loading && (
        <div className="flex items-center justify-center py-6 gap-2 text-gray-400 text-sm">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          <span>{t('spaceCloud.loading')}</span>
        </div>
      )}

      {!showTrash && busy && (
        <div className="flex items-center justify-center py-2 gap-2 text-teal-300 text-xs">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>{busy === 'upload' ? t('spaceCloud.uploading') : busy.startsWith('download-') ? t('spaceCloud.downloading') : t('spaceCloud.working')}</span>
        </div>
      )}

      {!showTrash && error && (
        <div role="alert" className="p-3 bg-red-900/40 border border-red-700 rounded-lg text-red-200 text-xs flex items-start justify-between gap-2">
          <span>{error}</span>
          <button
            onClick={() => setError(null)}
            aria-label={t('common.close')}
            className="p-1 -m-1 hover:bg-white/10 rounded focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {!showTrash && !loading && entries.length === 0 && !filterDeletableReady && (
        <div className="flex flex-col items-center justify-center py-10 text-center space-y-3">
          <div className="w-16 h-16 bg-gray-800 rounded-full flex items-center justify-center text-teal-500">
            <Cloud size={32} aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-white">{t('spaceCloud.emptyTitle')}</h3>
          <p className="text-gray-400 max-w-xs text-xs leading-relaxed">{t(canWrite ? 'spaceCloud.emptyHintWrite' : 'spaceCloud.emptyHintRead')}</p>
          {currentParentId === null && canDelete && (
            <button
              type="button"
              onClick={() => setShowTrash(true)}
              aria-label={t('spaceCloud.trash.openAria')}
              className="flex items-center gap-2 px-3 py-2 text-xs text-gray-200 bg-gray-800 hover:bg-gray-700 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{t('spaceCloud.trash.title')}</span>
            </button>
          )}
        </div>
      )}
      {/* 1226b: Filter aktiv aber keine Treffer — eigene Erklärung. */}
      {!showTrash && !loading && filterDeletableReady && entries.length === 0 && hasFilesInFolder && (
        <p className="text-xs text-gray-400 px-1 py-2">{t('spaceCloud.filterDeletableReadyEmpty')}</p>
      )}

      {/* 1228a (Card 10.6): Galerie- oder Video-Galerie-Modus für die Haus-
          Wolke. Klartext-Pfad (Sub-MLS-Schwelle-Räume) und MLS-Pfad sind
          beide abgedeckt — `loadSpaceFileBlob` entscheidet pro Datei anhand
          von `mls_epoch`. */}
      {!showTrash && entries.length > 0 && folderMode !== 'list' && (
        <>
          {folders.length > 0 && (
            <ul aria-label={t('cloud.gallery.subfoldersAria')} className="flex flex-wrap gap-2 mb-3">
              {folders.map((f) => (
                <li key={`gallery-folder-${f.id}`}>
                  <button
                    type="button"
                    onClick={() => openFolder(f)}
                    aria-label={t('spaceCloud.openFolder', { name: f.name })}
                    className="flex items-center gap-2 px-3 py-2 bg-gray-800 hover:bg-gray-700 rounded-lg text-xs text-white min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                  >
                    <Folder size={14} className="text-teal-400" aria-hidden="true" />
                    <span className="truncate max-w-[140px]">{f.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <CloudFolderGalleryView
            mode={folderMode === 'video-gallery' ? 'video-gallery' : 'gallery'}
            files={files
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
              return loadSpaceFileBlob(file);
            }}
          />
        </>
      )}

      {!showTrash && entries.length > 0 && folderMode === 'list' && (
        <ul
          ref={listRef}
          tabIndex={0}
          role="listbox"
          aria-label={t('spaceCloud.entriesAria')}
          onKeyDown={handleListKeyDown}
          className="space-y-1 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded"
        >
          {currentParentId === null && canDelete && (
            <li className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-gray-800/60">
              <button
                type="button"
                onClick={() => setShowTrash(true)}
                aria-label={t('spaceCloud.trash.openAria')}
                className="flex items-center gap-3 flex-1 min-w-0 text-left focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded -m-1 p-1"
              >
                <Trash2 size={20} className="text-gray-300 shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-white text-sm">{t('spaceCloud.trash.title')}</div>
                </div>
                <ChevronRight size={16} className="text-gray-500 shrink-0" aria-hidden="true" />
              </button>
            </li>
          )}
          {entries.map((entry, i) => {
            const allowedDelete = canDeleteEntry(entry);
            return (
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
                  aria-label={entry.kind === 'folder' ? t('spaceCloud.openFolder', { name: entry.name }) : t('spaceCloud.downloadFile', { name: entry.name })}
                >
                  {entry.kind === 'folder' ? (
                    <Folder size={20} className="text-teal-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText size={20} className="text-gray-400 shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-white text-sm flex items-center gap-2">
                      <span className="truncate">{entry.name}</span>
                      {/* 1229a: Signatur-Marker bei Dateien mit ≥ 1 Signatur. */}
                      {entry.kind === 'file' && (signatureCounts[entry.id] ?? 0) > 0 && (
                        <ShieldCheck
                          size={14}
                          className="text-teal-400 shrink-0"
                          aria-label={t('cloud.sign.markerAria', { count: signatureCounts[entry.id] })}
                        />
                      )}
                    </div>
                    {entry.kind === 'file' && (
                      <div className="text-[11px] text-gray-500 space-y-0.5">
                        <div>{formatBytes(entry.size ?? 0)} · {entry.mime || 'application/octet-stream'}</div>
                        {/* 1226b: Erstellungs-Datum als Standard-Info-Zeile. */}
                        {entry.createdAt && (
                          <div>{t('spaceCloud.createdAt', { date: formatDateDe(entry.createdAt) })}</div>
                        )}
                        {/* Cross-Owner-Audit — an wen ausgeliefert. */}
                        {entry.recipientAregolandId && (
                          <div className="text-teal-400">
                            {t('spaceCloud.deliveredTo', {
                              name: spaceMembers.find((m) => m.aregolandId === entry.recipientAregolandId)?.displayName
                                || entry.recipientAregolandId,
                              date: formatDateDe(entry.recipientReceivedAt || entry.createdAt),
                            })}
                          </div>
                        )}
                        {/* Lösch-Kennzeichen. */}
                        {entry.deletableAfter && (
                          <div className={isDeletableNow(entry.deletableAfter) ? 'text-amber-400' : 'text-gray-400'}>
                            {isDeletableNow(entry.deletableAfter)
                              ? t('spaceCloud.deletableAfterReady')
                              : t('spaceCloud.deletableAfter', { date: formatDateDe(entry.deletableAfter) })}
                          </div>
                        )}
                        {/* Pending Lösch-Anfrage-Marker — nur Admin sieht das. */}
                        {entry.pendingDeleteRequestId && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openDecideForFile(entry.pendingDeleteRequestId!); }}
                            className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded"
                          >
                            <AlertTriangle size={12} aria-hidden="true" />
                            <span>{t('spaceCloud.deleteRequestMarker')}</span>
                          </button>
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
                {(canWrite || allowedDelete) && (
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button
                        aria-label={t('spaceCloud.entryMenu', { name: entry.name })}
                        className="p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
                      >
                        <MoreVertical size={16} aria-hidden="true" />
                      </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        align="end"
                        sideOffset={4}
                        className="z-50 min-w-[200px] bg-gray-800 border border-gray-700 rounded-xl shadow-xl py-1 text-sm"
                      >
                        {entry.kind === 'folder' && canWrite && (
                          <DropdownMenu.Item
                            onSelect={() => { setRenameTarget({ kind: 'folder', id: entry.id, name: entry.name }); setRenameName(entry.name); }}
                            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                          >
                            <Pencil size={16} aria-hidden="true" className="text-gray-400" />
                            <span>{t('spaceCloud.rename')}</span>
                          </DropdownMenu.Item>
                        )}
                        {entry.kind === 'folder' && canWrite && (
                          <DropdownMenu.Item
                            onSelect={() => setMoveTarget({ kind: 'folder', id: entry.id, name: entry.name })}
                            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                          >
                            <FolderInput size={16} aria-hidden="true" className="text-gray-400" />
                            <span>{t('spaceCloud.move')}</span>
                          </DropdownMenu.Item>
                        )}
                        {/* 1224b: Provider-Chain nur an Top-Ordnern (parent_folder_id NULL),
                            und nur mit Schreibrecht. Chain lebt am Top-Vorfahren. */}
                        {entry.kind === 'folder' && canWrite && currentParentId === null && (
                          <DropdownMenu.Item
                            onSelect={() => void openChainSheet(entry.id, entry.name)}
                            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                          >
                            <Cloud size={16} aria-hidden="true" className="text-gray-400" />
                            <span>{t('cloud.providers.menuLabel')}</span>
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
                            <span>{t('spaceCloud.download')}</span>
                          </DropdownMenu.Item>
                        )}
                        {/* 1229a (Card 10.8): Signieren — braucht Schreibrecht
                            (analog zum Hochladen, Card 6.74 Rollen-Gating). */}
                        {entry.kind === 'file' && canWrite && (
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
                        {/* 1229a: Signatur prüfen — auch für Leser sichtbar
                            (Schreibrecht ist nicht nötig, um zu prüfen). */}
                        {entry.kind === 'file' && (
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
                        {/* 1226b: Lösch-Kennzeichen pro Datei setzen — nur mit
                            Schreibrecht (typischer Praxis-Workflow: Praxis-
                            Mitarbeiter setzen Aufbewahrungs-Datum, Patient
                            sieht's nur). */}
                        {entry.kind === 'file' && canWrite && (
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
                            <span>{t('spaceCloud.setDeletableAfter')}</span>
                          </DropdownMenu.Item>
                        )}
                        {/* 1243: Versionen — nur für Mitglieder mit Schreibrecht. */}
                        {entry.kind === 'file' && canWrite && (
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
                        {/* 1253b: Tags — nur für Mitglieder mit Schreibrecht. */}
                        {entry.kind === 'file' && canWrite && (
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
                        {/* 1226b: Lösch-Anfrage-Entscheidung — nur Admin sieht
                            den Eintrag, und nur wenn eine offene Anfrage
                            vorliegt. */}
                        {entry.kind === 'file' && canDelete && entry.pendingDeleteRequestId && (
                          <DropdownMenu.Item
                            onSelect={() => openDecideForFile(entry.pendingDeleteRequestId!)}
                            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-amber-900/60 text-amber-200"
                          >
                            <AlertTriangle size={16} aria-hidden="true" />
                            <span>{t('spaceCloud.deleteRequestDecideTitle')}</span>
                          </DropdownMenu.Item>
                        )}
                        {allowedDelete && (
                          <>
                            <DropdownMenu.Separator className="my-1 h-px bg-gray-700" />
                            <DropdownMenu.Item
                              onSelect={() => void handleDelete(entry)}
                              className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-red-900/60 text-red-300"
                            >
                              <Trash2 size={16} aria-hidden="true" />
                              <span>{t('spaceCloud.delete')}</span>
                            </DropdownMenu.Item>
                          </>
                        )}
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Ordner-Anlegen-Dialog */}
      <Dialog.Root open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-3">{t('spaceCloud.newFolder')}</Dialog.Title>
            <Dialog.Description className="sr-only">{t('spaceCloud.newFolderDesc')}</Dialog.Description>
            <input
              type="text"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && createName.trim()) void handleCreateFolder(); }}
              placeholder={t('spaceCloud.folderNamePlaceholder')}
              autoFocus
              aria-label={t('spaceCloud.folderNameAria')}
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
                {t('spaceCloud.create')}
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
            <Dialog.Title className="text-lg font-bold text-white mb-3">{t('spaceCloud.rename')}</Dialog.Title>
            <Dialog.Description className="sr-only">{t('spaceCloud.renameDesc')}</Dialog.Description>
            <input
              type="text"
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && renameName.trim()) void handleRename(); }}
              autoFocus
              aria-label={t('spaceCloud.folderNameAria')}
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
        <SpaceMoveDialog
          actorAregolandId={actorAregolandId}
          spaceId={spaceId}
          spaceName={spaceName}
          signingKey={signingKey}
          target={moveTarget}
          onClose={() => setMoveTarget(null)}
          onDone={async () => { setMoveTarget(null); await reload(); }}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* 1224b: Provider-Chain-Sheet (nur sichtbar mit Schreibrecht auf Top-Ebene). */}
      <ProviderChainSheet
        open={chainTarget != null}
        folderName={chainTarget?.name ?? ''}
        chain={chain}
        acceptedProviders={chainAccepted}
        busy={chainBusy}
        errorMessage={chainError}
        onClose={() => setChainTarget(null)}
        onSave={(next) => void handleChainSave(next)}
        onTestConnection={signingKey && actorAregolandId
          ? (provider, config) => testCloudProviderConnection(signingKey, actorAregolandId, provider, config)
          : undefined}
      />

      {/* 1226b: Adressat-Picker für Cross-Owner-Upload. */}
      <Dialog.Root open={pickRecipientOpen} onOpenChange={(o) => { if (!o) setPickRecipientOpen(false); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-2">{t('spaceCloud.sendToMember')}</Dialog.Title>
            <Dialog.Description className="text-sm text-gray-400 mb-3">{t('spaceCloud.sendToMemberDesc')}</Dialog.Description>
            <p className="text-xs text-gray-500 mb-2">{t('spaceCloud.sendToMemberRecipientLabel')}</p>
            <ul className="space-y-1 max-h-72 overflow-y-auto" role="listbox" aria-label={t('spaceCloud.sendToMemberRecipientLabel')}>
              {recipientOptions.map((m) => (
                <li key={m.aregolandId}>
                  <button
                    type="button"
                    onClick={() => handleRecipientPicked(m)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-3 rounded-lg bg-gray-900 hover:bg-gray-700 text-white text-sm focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                  >
                    <span className="truncate">{m.displayName || m.aregolandId}</span>
                    <Send size={14} aria-hidden="true" className="text-teal-400 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 mt-4">
              <Dialog.Close asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('spaceCloud.sendToMemberCancel')}
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 1243 (Card 10.17): Versionen-Sheet pro Datei. */}
      <input
        ref={newVersionInputRef}
        type="file"
        className="hidden"
        onChange={handleSpaceNewVersionSelected}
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
          onRestore={(vid) => void handleRestoreSpaceVersion(vid)}
          onDelete={(vid) => void handleDeleteSpaceVersion(vid)}
          onChangeRetention={(mode, value) => void handleChangeSpaceRetention(mode, value)}
          onUploadNewVersion={() => newVersionInputRef.current?.click()}
        />
      )}

      {/* 1253b (Card 10.18): Tags-Sheet pro Haus-Wolke-Datei. */}
      {tagsTarget && (
        <FileTagsSheet
          open={tagsTarget != null}
          fileName={tagsTarget.name}
          initialTags={tagsTarget.tags ?? []}
          busy={tagsBusy}
          errorMessage={tagsError}
          onClose={() => { setTagsTarget(null); setTagsError(null); }}
          onSave={(newTags) => void handleSaveSpaceTags(newTags)}
        />
      )}

      {/* 1226b: Lösch-Kennzeichen-Setzen-Dialog. */}
      <Dialog.Root
        open={deletableAfterTarget != null}
        onOpenChange={(o) => { if (!o) { setDeletableAfterTarget(null); setDeletableAfterValue(''); } }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-2">{t('spaceCloud.setDeletableAfter')}</Dialog.Title>
            <Dialog.Description className="text-sm text-gray-400 mb-3">{t('spaceCloud.setDeletableAfterDesc')}</Dialog.Description>
            <input
              type="date"
              value={deletableAfterValue ? deletableAfterValue.slice(0, 10) : ''}
              onChange={(e) => setDeletableAfterValue(e.target.value)}
              aria-label={t('spaceCloud.setDeletableAfter')}
              placeholder={t('spaceCloud.deletableAfterPlaceholder')}
              className="w-full px-4 py-3 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            />
            <div className="flex justify-between gap-2 mt-4 flex-wrap">
              <button
                onClick={() => { setDeletableAfterValue(''); void handleSubmitDeletableAfter(); }}
                disabled={busy === 'deletable-after'}
                className="px-4 py-2 text-amber-300 hover:bg-amber-900/30 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('spaceCloud.setDeletableAfterClear')}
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

      {/* 1226b: Lösch-Anfrage-Entscheidung (Admin). */}
      <Dialog.Root
        open={decideTarget != null}
        onOpenChange={(o) => { if (!o) { setDecideTarget(null); setDecideReason(''); } }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-6 shadow-2xl">
            <Dialog.Title className="text-lg font-bold text-white mb-2">{t('spaceCloud.deleteRequestDecideTitle')}</Dialog.Title>
            {decideTarget && (
              <Dialog.Description className="text-sm text-gray-300 mb-3 space-y-2">
                <div>{t('spaceCloud.deleteRequestFromHint', {
                  name: spaceMembers.find((m) => m.aregolandId === decideTarget.requested_by_aregoland_id)?.displayName
                    || decideTarget.requested_by_aregoland_id,
                })}</div>
                <div className="text-xs text-gray-400">
                  {decideTarget.reason
                    ? t('spaceCloud.deleteRequestReason', { reason: decideTarget.reason })
                    : t('spaceCloud.deleteRequestNoReason')}
                </div>
              </Dialog.Description>
            )}
            <textarea
              value={decideReason}
              onChange={(e) => setDecideReason(e.target.value)}
              placeholder={t('spaceCloud.deleteRequestDecisionPlaceholder')}
              maxLength={500}
              rows={3}
              className="w-full px-4 py-3 bg-gray-900 border border-gray-700 rounded-lg text-white focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
            />
            <div className="flex justify-between gap-2 mt-4 flex-wrap">
              <button
                onClick={() => void handleDecide('reject')}
                disabled={busy === 'decide'}
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-gray-100 rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('spaceCloud.deleteRequestReject')}
              </button>
              <button
                onClick={() => void handleDecide('accept')}
                disabled={busy === 'decide'}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] inline-flex items-center gap-2"
              >
                <Check size={14} aria-hidden="true" />
                {t('spaceCloud.deleteRequestAccept')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* 1229a (Card 10.8): Signatur-prüfen-Dialog. Voll-Validator-UI inkl.
          Anzeigenamen-Lookup und Hash-Re-Bindung gegen Klartext kommt mit
          Sub b — hier zeigt der Dialog die Roh-Signaturen mit Signierer +
          Zeit + Hash-Status. */}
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
                  // 1248a: Anzeigename = Mitglied (primär aus spaceMembers,
                  // damit aktuelle Haus-Namen Vorrang haben) → sonst aus dem
                  // /directory/public-key-Cache (Ex-Mitglieder, Fremd-Signierer).
                  const signerName = spaceMembers.find((m) => m.aregolandId === sig.signer_aregoland_id)?.displayName
                    || verifySignerNames[sig.signer_aregoland_id]
                    || '';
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

// 1228a (Card 10.6): Toolbar-Pill für den Modus-Picker im Haus-Wolke-Tab.
function SpaceModeButton({ active, onClick, label, icon }: {
  active: boolean; onClick: () => void; label: string; icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`min-w-[44px] min-h-[44px] flex items-center justify-center px-2 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none ${active ? 'bg-teal-600 text-white' : 'text-gray-300 hover:text-white hover:bg-white/10'}`}
    >
      {icon}
    </button>
  );
}

interface SpaceMoveDialogProps {
  actorAregolandId: string;
  spaceId: string;
  spaceName: string;
  signingKey: SigningKey;
  target: { kind: EntryKind; id: string; name: string };
  onClose: () => void;
  onDone: () => Promise<void>;
  onError: (msg: string) => void;
}

function SpaceMoveDialog({ actorAregolandId, spaceId, spaceName, signingKey, target, onClose, onDone, onError }: SpaceMoveDialogProps) {
  const { t } = useTranslation();
  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: spaceName }]);
  const [folders, setFolders] = useState<SpaceCloudFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const currentParentId = crumbs[crumbs.length - 1].id;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listSpaceFolders(actorAregolandId, spaceId, currentParentId)
      .then((list) => { if (!cancelled) setFolders(list.filter((f) => f.id !== target.id)); })
      .catch(() => { if (!cancelled) setFolders([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [actorAregolandId, spaceId, currentParentId, target.id]);

  const handleMoveHere = useCallback(async () => {
    setBusy(true);
    try {
      if (target.kind === 'folder') {
        await moveSpaceFolder(signingKey, actorAregolandId, spaceId, target.id, currentParentId);
      }
      await onDone();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'move_failed');
      onClose();
    } finally {
      setBusy(false);
    }
  }, [target, signingKey, actorAregolandId, spaceId, currentParentId, onDone, onError, onClose]);

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 z-40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-md bg-gray-800 border border-gray-700 rounded-2xl p-4 shadow-2xl max-h-[80vh] flex flex-col">
          <Dialog.Title className="text-lg font-bold text-white mb-2">{t('spaceCloud.moveTitle', { name: target.name })}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('spaceCloud.moveDesc')}</Dialog.Description>

          <nav aria-label={t('spaceCloud.breadcrumbAria')} className="flex items-center gap-1 overflow-x-auto pb-2 border-b border-gray-700">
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
                <span>{t('spaceCloud.loading')}</span>
              </div>
            ) : folders.length === 0 ? (
              <p className="text-center text-gray-500 py-6 text-sm">{t('spaceCloud.noSubfolders')}</p>
            ) : (
              <ul className="space-y-1">
                {folders.map((f) => (
                  <li key={f.id}>
                    <button
                      onClick={() => setCrumbs((prev) => [...prev, { id: f.id, name: f.name }])}
                      className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-gray-700 min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none"
                      aria-label={t('spaceCloud.openFolder', { name: f.name })}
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
              {t('spaceCloud.moveHere')}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
