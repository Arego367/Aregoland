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
} from 'lucide-react';
import type { SigningKey } from '@/app/auth/crypto';
import {
  listSpaceFolders, listSpaceFiles, createSpaceFolder, renameSpaceFolder,
  moveSpaceFolder, deleteSpaceFolder, getSpaceUploadUrl, commitSpaceFile,
  uploadBlobToSpaceChain,
  getSpaceDownloadUrl, deleteSpaceFile,
  getSpaceFolderProviderChain, setSpaceFolderProviderChain,
  type SpaceCloudFolder, type SpaceCloudFile,
} from '@/app/lib/space-cloud-api';
import { testCloudProviderConnection } from '@/app/lib/cloud-api';
import { ProviderChainSheet, type ProviderChainEntry } from '@/app/components/ProviderChainSheet';
import {
  encryptSpaceFileForUpload, decryptSpaceFileDownload,
  hasSpaceCloudKey, plaintextSizeFromEncrypted,
} from '@/app/lib/space-cloud-crypto';

interface SpaceCloudTabProps {
  spaceId: string;
  spaceName: string;
  actorAregolandId: string;
  signingKey: SigningKey | null;
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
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
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SpaceCloudTab({
  spaceId,
  spaceName,
  actorAregolandId,
  signingKey,
  canRead,
  canWrite,
  canDelete,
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

  const entries: ListEntry[] = useMemo(() => [
    ...folders.map<ListEntry>((f) => ({
      kind: 'folder', id: f.id, name: f.name, createdBy: f.created_by_aregoland_id,
    })),
    ...files.map<ListEntry>((f) => ({
      kind: 'file', id: f.id, name: f.name,
      // Server kennt nur die verschlüsselte Größe — bei MLS-Files den
      // Crypto-Header abziehen, sonst Roh-Größe (Klartext-Fallback).
      size: f.mls_epoch != null ? plaintextSizeFromEncrypted(f.size_bytes) : f.size_bytes,
      mime: f.mime_type, createdBy: f.created_by_aregoland_id,
    })),
  ], [folders, files]);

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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, [actorAregolandId, spaceId, currentParentId]);

  useEffect(() => { void reload(); }, [reload]);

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

  const handleUploadClick = useCallback(() => {
    if (!currentParentId) {
      setError(t('spaceCloud.uploadNeedsFolder'));
      return;
    }
    fileInputRef.current?.click();
  }, [currentParentId, t]);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !currentParentId) return;
    setBusy('upload');
    setError(null);
    try {
      const upload = await getSpaceUploadUrl(signingKey, actorAregolandId, spaceId, currentParentId);
      // 1224a: Wenn der Raum eine MLS-Gruppe hat, verschlüsseln wir vor dem
      // PUT mit dem aktuellen Epoch-Schlüssel. Sonst Klartext-Fallback
      // (Räume unter der MLS-Schwelle). Server sieht in beiden Pfaden nur
      // den jeweiligen Body — den Klartext-Fall ersetzt die nächste Welle.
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
      // 1224b: über die Chain hochladen — bei Voll-Fehler springt der Client
      // zum nächsten Kandidaten. `result.provider` wandert in das Commit.
      const candidates = upload.candidates && upload.candidates.length
        ? upload.candidates
        : [{
            position: 0,
            provider: upload.storage_provider,
            storage_key: upload.storage_key,
            upload_url: upload.upload_url,
          }];
      const body = putBody instanceof Blob ? putBody : new Blob([await putBody.arrayBuffer()], { type: putMime });
      const result = await uploadBlobToSpaceChain(candidates, body, putMime);
      await commitSpaceFile(signingKey, actorAregolandId, spaceId, {
        file_id: upload.file_id,
        folder_id: currentParentId,
        name: file.name,
        // MIME bleibt der Klartext-MIME — auch wenn der Body verschlüsselt
        // ist, beschreibt das Feld die Datei aus Nutzer-Sicht.
        mime_type: file.type || 'application/octet-stream',
        size_bytes: storedSize,
        storage_key: result.storage_key,
        mls_epoch: mlsEpoch,
        storage_provider: result.provider,
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'upload_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorAregolandId, spaceId, currentParentId, reload]);

  const handleDownload = useCallback(async (file: SpaceCloudFile) => {
    setBusy(`download-${file.id}`);
    setError(null);
    try {
      const url = await getSpaceDownloadUrl(actorAregolandId, spaceId, file.id);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`download_get_${res.status}`);
      const raw = await res.blob();
      // 1224a: `mls_epoch` in den Metadaten signalisiert, dass der Body mit
      // dem MLS-Epoch-Schlüssel verschlüsselt ist. Sonst Klartext.
      let outBlob: Blob = raw;
      if (file.mls_epoch != null) {
        const plain = await decryptSpaceFileDownload(spaceId, raw, file.mls_epoch);
        outBlob = new Blob([plain], { type: file.mime_type || 'application/octet-stream' });
      }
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
  }, [actorAregolandId, spaceId]);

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
        {canWrite && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                aria-label={t('spaceCloud.newEntry')}
                className="p-2 text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-40 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0"
              >
                <Plus size={18} aria-hidden="true" />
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
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleFileSelected}
        aria-hidden="true"
      />

      {loading && (
        <div className="flex items-center justify-center py-6 gap-2 text-gray-400 text-sm">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          <span>{t('spaceCloud.loading')}</span>
        </div>
      )}

      {busy && (
        <div className="flex items-center justify-center py-2 gap-2 text-teal-300 text-xs">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>{busy === 'upload' ? t('spaceCloud.uploading') : busy.startsWith('download-') ? t('spaceCloud.downloading') : t('spaceCloud.working')}</span>
        </div>
      )}

      {error && (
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

      {!loading && entries.length === 0 && (
        <div className="flex flex-col items-center justify-center py-10 text-center space-y-3">
          <div className="w-16 h-16 bg-gray-800 rounded-full flex items-center justify-center text-teal-500">
            <Cloud size={32} aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-white">{t('spaceCloud.emptyTitle')}</h3>
          <p className="text-gray-400 max-w-xs text-xs leading-relaxed">{t(canWrite ? 'spaceCloud.emptyHintWrite' : 'spaceCloud.emptyHintRead')}</p>
        </div>
      )}

      {entries.length > 0 && (
        <ul
          ref={listRef}
          tabIndex={0}
          role="listbox"
          aria-label={t('spaceCloud.entriesAria')}
          onKeyDown={handleListKeyDown}
          className="space-y-1 focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded"
        >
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
                    <div className="truncate text-white text-sm">{entry.name}</div>
                    {entry.kind === 'file' && (
                      <div className="text-[11px] text-gray-500">
                        {formatBytes(entry.size ?? 0)} · {entry.mime || 'application/octet-stream'}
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
    </div>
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
