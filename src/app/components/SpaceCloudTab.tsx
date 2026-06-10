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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '@/app/components/ui/AppDialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Cloud, Folder, FileText, Plus, MoreVertical, FolderPlus,
  Upload, Pencil, Trash2, Download, FolderInput, ChevronRight, Loader2, X,
  Clock, Send, Filter, AlertTriangle, Check,
  LayoutGrid, List as ListIcon, Video as VideoIcon,
  ShieldCheck, Signature,
  ArrowLeft, Undo2, History,
  Tag as TagIcon, Search,
  KeyRound, Lock, Users,
} from 'lucide-react';
import Button from '@/app/components/Button';
import Toggle from '@/app/components/Toggle';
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
import { testCloudProviderConnection, lookupRecipientPublicKey, DesktopOfflineError } from '@/app/lib/cloud-api';
import { ProviderChainSheet, type ProviderChainEntry } from '@/app/components/ProviderChainSheet';
import {
  encryptSpaceFileForUpload, decryptSpaceFileDownload,
  hasSpaceCloudKey, plaintextSizeFromEncrypted,
} from '@/app/lib/space-cloud-crypto';
import {
  generateFolderKey, encryptFileWithFolderKey, decryptFileWithFolderKey,
  plaintextSizeFromFolderEncrypted,
} from '@/app/lib/space-cloud-folder-key';
import { loadLatestFolderKey, loadFolderKey } from '@/app/lib/space-cloud-folder-key-cache';
import { distributeFolderKey, ensureSpaceNameKey, fetchAllFolderKeysFromServer } from '@/app/lib/space-cloud-folder-key-sync';
import { CAP_MANAGE, DEFAULT_TTL_DAYS } from '@/app/lib/space-cloud-delegation';
import { loadUsableDelegation } from '@/app/lib/space-cloud-delegation-cache';
import { distributeDelegation, fetchDelegationsFromServer } from '@/app/lib/space-cloud-delegation-sync';
import { loadIdentity } from '@/app/auth/identity';
import {
  loadFolderSharePolicy, saveFolderSharePolicy, clearFolderSharePolicy,
  type FolderSharePolicy,
} from '@/app/lib/space-cloud-folder-share-policy';
import {
  loadDelegationPolicy, saveDelegationPolicy, clearDelegationPolicy,
} from '@/app/lib/space-cloud-delegation-policy';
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

/**
 * Maximale Verschachtelungs-Tiefe der Haus-Wolke-Ordner (Top-Ebene = 1). Muss
 * mit MAX_CLOUD_FOLDER_DEPTH im signaling-server (`server.js`) übereinstimmen.
 */
const MAX_CLOUD_FOLDER_DEPTH = 32;

interface SpaceCloudTabProps {
  spaceId: string;
  spaceName: string;
  actorDeviceId: string;
  signingKey: SigningKey | null;
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
  /** 418y: Ist der Aktor der Haus-Gründer? Nur der Gründer kann gültige
   *  Verwalter-Nachweise ausstellen (der Server prüft `founder_id`), darum ist
   *  der „Wer darf verwalten"-Dialog gründer-exklusiv. */
  isFounder?: boolean;
  /** 1226b: Mitglieder-Liste — für den Cross-Owner-Adressat-Picker. */
  spaceMembers?: Array<{ deviceId: string; displayName: string; role?: string }>;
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
  recipientDeviceId?: string | null;
  recipientReceivedAt?: string | null;
  /** 1226b: Pending Lösch-Anfrage zu dieser Datei (id für die Decide-Aktion). */
  pendingDeleteRequestId?: string;
  /** 1253: Freie Schlagwörter pro Datei (Card 10.18). */
  tags?: string[];
}

// 418g: Anzeige-Größe einer Haus-Wolke-Datei. Sowohl der MLS-Pfad (SCv1,
// `mls_epoch`) als auch der Ordner-Schlüssel-Pfad (SFv1, `folder_key_id`)
// tragen denselben 32-Byte-Krypto-Overhead; Alt-Klartext-Dateien tragen die
// echte Größe.
function displayPlaintextSize(f: {
  size_bytes?: number | null;
  mls_epoch?: number | null;
  folder_key_id?: string | null;
}): number {
  const size = f.size_bytes ?? 0;
  if (f.folder_key_id) return plaintextSizeFromFolderEncrypted(size);
  if (f.mls_epoch != null) return plaintextSizeFromEncrypted(size);
  return size;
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
  actorDeviceId,
  signingKey,
  canRead,
  canWrite,
  canDelete,
  isFounder = false,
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

  // 418h (Schritt 4/5): Ordner-Freigabe. Der Gründer wählt pro Ordner, wer ihn
  // sehen darf — alle Mitglieder, oder nur bestimmte Rollen/Personen. Speichern
  // erzeugt eine neue Schlüssel-Generation und verteilt sie (Schritt 2) nur an
  // die gewählte Menge; wer nicht (mehr) gewählt ist, bekommt den neuen Schlüssel
  // nicht — „Recht entziehen wirkt für künftige Daten". Die Auswahl ist ein
  // gründer-lokaler Merker (Server bleibt blind, keine „wer-darf"-Liste).
  const [shareTarget, setShareTarget] = useState<{ id: string; name: string } | null>(null);
  const [shareMode, setShareMode] = useState<'all' | 'restricted'>('all');
  const [shareRoles, setShareRoles] = useState<Set<string>>(new Set());
  const [shareMembers, setShareMembers] = useState<Set<string>>(new Set());
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  // Ordner mit gründer-lokalem Einschränkungs-Merker → kleiner Schloss-Marker.
  const [restrictedFolderIds, setRestrictedFolderIds] = useState<Set<string>>(new Set());

  // 418y: Hält der Aktor selbst einen gültigen Verwalter-Nachweis (delegiert vom
  // Gründer)? Wird beim Raum-Öffnen aus der Server-Ablage gezogen + lokal
  // geprüft. Erweitert die Lösch-/Verwalter-Knöpfe für Delegierte (der Gründer
  // selbst braucht keinen Nachweis — er darf am Server immer).
  const [hasManageGrant, setHasManageGrant] = useState(false);

  // 418y: „Wer darf verwalten"-Dialog (nur Gründer). Toggle pro Rolle → die
  // gewählten Rollen bekommen einen unterschriebenen Verwalter-Nachweis.
  const [delegationOpen, setDelegationOpen] = useState(false);
  const [delegationRoles, setDelegationRoles] = useState<Set<string>>(new Set());
  const [delegationBusy, setDelegationBusy] = useState(false);
  const [delegationError, setDelegationError] = useState<string | null>(null);
  const [delegationNotice, setDelegationNotice] = useState<string | null>(null);

  // 418y: Verwalter-Recht für die zerstörerischen Aktionen (Löschen, Papierkorb,
  // Provider-Kette, Aufbewahrung, Markierungen) — der Gründer/Admin (`canDelete`)
  // ODER ein Mitglied mit gültigem Verwalter-Nachweis (`hasManageGrant`). Gilt
  // genau für die Aktionen, die der Server (418x) per Delegation freigibt; die
  // vier noch gründer-exklusiven Aktionen (endgültig löschen/Purge, Version
  // wiederherstellen, deletable-after, Lösch-Antrag entscheiden) bleiben an
  // `canDelete`.
  const effectiveCanDelete = canDelete || hasManageGrant;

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
  // 1248a/374: Fallback-Anzeigenamen für Ex-Mitglieder, die nicht mehr in
  // `spaceMembers` stehen — Lookup über /directory/name (nur Name, kein
  // Schlüssel). Cache-Pro-ID im State, leerer String heißt „nicht hinterlegt".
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
      // Server kennt nur die verschlüsselte Größe — Crypto-Header abziehen
      // (MLS oder Ordner-Schlüssel), sonst Roh-Größe (Alt-Klartext).
      size: displayPlaintextSize(f),
      mime: f.mime_type, createdBy: f.created_by_device_id,
      createdAt: typeof f.created_at === 'string' ? f.created_at : undefined,
      deletableAfter: f.deletable_after ?? null,
      recipientDeviceId: f.recipient_device_id ?? null,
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
            kind: 'folder', id: f.id, name: f.name, createdBy: f.created_by_device_id,
          }))
        : []),
      ...tagFiltered,
    ];
  }, [folders, files, filterDeletableReady, pendingByFileId, tagFilter]);

  const hasFilesInFolder = files.length > 0;

  // 1226b: Mitglieder-Liste für den Adressat-Picker — Sender wird ausgenommen.
  const recipientOptions = useMemo(
    () => spaceMembers.filter((m) => m.deviceId && m.deviceId !== actorDeviceId),
    [spaceMembers, actorDeviceId],
  );

  // 418h: vorkommende Rollen im Haus (für die Freigabe-Auswahl „eine Rolle").
  const availableRoles = useMemo(() => {
    const set = new Set<string>();
    for (const m of spaceMembers) if (m.role) set.add(m.role);
    return Array.from(set);
  }, [spaceMembers]);

  // 418h: Anzeigename einer Rolle — built-in via i18n, Custom-Rolle als Klartext.
  const roleLabel = useCallback((role: string): string => {
    const key = `spaces.role_${role}`;
    const label = t(key);
    return label === key ? role : label;
  }, [t]);

  const reload = useCallback(async () => {
    if (!actorDeviceId || !spaceId) return;
    setLoading(true);
    setError(null);
    try {
      // Die Datei-Liste verlangt eine Signatur des Aufrufers (seit 418i Riegel-
      // Abbau jedes Mitglied, nicht mehr nur der Gründer). Ohne signingKey
      // (Schlüssel noch nicht geladen) zeigen wir nur die Ordner.
      const [folderList, fileList] = await Promise.all([
        listSpaceFolders(actorDeviceId, spaceId, currentParentId),
        currentParentId && signingKey
          ? listSpaceFiles(signingKey, actorDeviceId, spaceId, currentParentId)
          : Promise.resolve<SpaceCloudFile[]>([]),
      ]);
      setFolders(folderList);
      setFiles(fileList);
      setFocusIndex(0);
      // 1226b: Pending Lösch-Anfragen laden — nur für Admin-Sicht sinnvoll,
      // aber der Server liefert sie für alle (Filter client-seitig). Wir
      // tolerieren Fehler stumm, damit der Haupt-Ladevorgang nicht hängt.
      if (canDelete && signingKey) {
        try {
          const reqs = await listSpaceCloudFileDeleteRequests(signingKey, actorDeviceId, spaceId, 'pending');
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
  }, [actorDeviceId, spaceId, currentParentId, canDelete, signingKey]);

  useEffect(() => { void reload(); }, [reload]);

  // 418i (Catch-up nach Riegel-Abbau): Ein Mitglied zieht die Ordner- UND Namens-
  // Schlüssel des Raums in EINEM Abruf aus der persistenten Server-Ablage —
  // falls der Live-Push (Haus-Sync) während einer Offline-Phase verpasst wurde
  // oder nach Neuinstallation der lokale Cache leer ist. Läuft einmal je Raum,
  // sobald der signingKey da ist; danach einmal neu laden, damit verschlüsselte
  // Datei-/Ordner-Namen entschlüsselt erscheinen. Best-effort — Fehler stumm.
  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);
  useEffect(() => {
    if (!spaceId || !actorDeviceId || !signingKey) return;
    const identity = loadIdentity();
    if (!identity?.privateKeyJwk) return;
    let cancelled = false;
    void fetchAllFolderKeysFromServer({
      spaceId,
      recipientDeviceId: actorDeviceId,
      myPrivateKeyJwk: identity.privateKeyJwk,
      signingKey,
    }).then((cached) => {
      if (!cancelled && cached > 0) void reloadRef.current();
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [spaceId, actorDeviceId, signingKey]);

  // 418y: Delegierter zieht seinen Verwalter-Nachweis beim Raum-Öffnen aus der
  // Server-Ablage (Catch-up nach Offline/Neuinstallation) und prüft lokal, ob er
  // gültig ist → schaltet die Verwalter-Knöpfe frei. Der Gründer hat keinen
  // eigenen Nachweis (er darf am Server immer) → bleibt false und nutzt canDelete.
  useEffect(() => {
    if (!spaceId || !actorDeviceId || !signingKey) return;
    const identity = loadIdentity();
    if (!identity?.privateKeyJwk) return;
    const priv = identity.privateKeyJwk;
    let cancelled = false;
    void (async () => {
      try {
        await fetchDelegationsFromServer({ spaceId, myDeviceId: actorDeviceId, myPrivateKeyJwk: priv, signingKey });
      } catch { /* best-effort — der Live-Push hat den Nachweis evtl. schon gecacht */ }
      const grant = await loadUsableDelegation(spaceId, actorDeviceId, CAP_MANAGE);
      if (!cancelled) setHasManageGrant(!!grant);
    })();
    return () => { cancelled = true; };
  }, [spaceId, actorDeviceId, signingKey]);

  // 418y (Ablauf-Modell, Kern): Solange eine Rolle im gründer-lokalen Merker
  // „darf verwalten" steht, erneuert der Gründer beim Raum-Öffnen die Nachweise,
  // bevor sie ablaufen (< 7 Tage Rest) — und stellt neu beigetretenen Rollen-
  // Mitgliedern einen aus. Entfernt der Gründer die Rolle (Merker), wird nicht
  // mehr erneuert → der Nachweis läuft nach ≤ TTL (30 Tage) ab (= „entziehen").
  // Einmal je Raum, best-effort.
  const renewRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isFounder || !signingKey || !spaceId || !actorDeviceId) return;
    if (renewRef.current === spaceId) return; // schon erneuert für diesen Raum
    const policy = loadDelegationPolicy(spaceId);
    if (!policy || policy.roles.length === 0) return;
    const identity = loadIdentity();
    if (!identity?.publicKeyJwk) return;
    const founderPublicKeyJwk = identity.publicKeyJwk;
    const targets = spaceMembers
      .filter((m) => m.role && policy.roles.includes(m.role) && m.deviceId && m.deviceId !== actorDeviceId)
      .map((m) => m.deviceId);
    if (targets.length === 0) return;
    const RENEW_THRESHOLD_MS = 7 * 86_400_000;
    const issued = new Set(policy.issuedDeviceIds);
    const hasNewMember = targets.some((id) => !issued.has(id));
    const expiringSoon = !policy.expiresAt || policy.expiresAt - Date.now() < RENEW_THRESHOLD_MS;
    if (!hasNewMember && !expiringSoon) return;
    renewRef.current = spaceId;
    void (async () => {
      try {
        const result = await distributeDelegation({
          spaceId, granteeDeviceIds: targets, signingKey,
          founderDeviceId: actorDeviceId, founderPublicKeyJwk,
        });
        saveDelegationPolicy(spaceId, {
          roles: policy.roles,
          issuedDeviceIds: result.delivered,
          lastIssuedAt: new Date().toISOString(),
          expiresAt: Date.now() + DEFAULT_TTL_DAYS * 86_400_000,
        });
      } catch {
        // Erneuerung fehlgeschlagen — Merker bleibt unverändert, das nächste
        // Öffnen versucht es erneut.
        renewRef.current = null;
      }
    })();
  }, [isFounder, signingKey, spaceId, actorDeviceId, spaceMembers]);

  // 418h: Schloss-Marker — welche der aktuell sichtbaren Ordner hat der Gründer
  // eingeschränkt (gründer-lokaler Merker)? Nur relevant mit Verwaltungs-Rolle.
  useEffect(() => {
    if (!canDelete) { setRestrictedFolderIds(new Set()); return; }
    const next = new Set<string>();
    for (const f of folders) {
      const policy = loadFolderSharePolicy(spaceId, f.id);
      if (policy && policy.mode === 'restricted') next.add(f.id);
    }
    setRestrictedFolderIds(next);
  }, [folders, spaceId, canDelete]);

  // 1229a: Signatur-Zähler pro Datei laden (eine Anfrage pro Datei in der
  // aktuell sichtbaren Liste).
  useEffect(() => {
    if (!actorDeviceId || !spaceId || files.length === 0) {
      setSignatureCounts({});
      return;
    }
    let cancelled = false;
    (async () => {
      const counts: Record<string, number> = {};
      await Promise.all(files.map(async (f) => {
        try {
          const sigs = await listFileSignatures(actorDeviceId, 'space', spaceId, f.id);
          counts[f.id] = sigs.length;
        } catch { counts[f.id] = 0; }
      }));
      if (!cancelled) setSignatureCounts(counts);
    })();
    return () => { cancelled = true; };
  }, [actorDeviceId, spaceId, files]);

  const openFolder = useCallback((folder: SpaceCloudFolder) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  }, []);

  const navigateToCrumb = useCallback((index: number) => {
    setCrumbs((prev) => prev.slice(0, index + 1));
  }, []);

  // 418m: Vor jedem namens-erzeugenden Schreibvorgang (Ordner anlegen/umbenennen,
  // Datei-Upload) sicherstellen, dass ein Raum ohne MLS-Gruppe einen
  // Space-Namens-Schlüssel hat — sonst liefe der Name Klartext (letztes
  // Klartext-Loch). In MLS-Räumen deckt der Epoch-Schlüssel die Namen → No-op.
  const ensureNameKey = useCallback(async () => {
    if (!signingKey) return;
    if (await hasSpaceCloudKey(spaceId)) return; // MLS-Raum → sn1-Pfad
    const recipientDeviceIds = spaceMembers.map((m) => m.deviceId).filter(Boolean);
    await ensureSpaceNameKey({
      spaceId, recipientDeviceIds, signingKey, founderDeviceId: actorDeviceId,
    });
  }, [spaceId, signingKey, actorDeviceId, spaceMembers]);

  const handleCreateFolder = useCallback(async () => {
    const name = createName.trim();
    if (!name || !signingKey) return;
    setBusy('create');
    try {
      await ensureNameKey(); // 418m
      await createSpaceFolder(signingKey, actorDeviceId, spaceId, name, currentParentId);
      setCreateDialogOpen(false);
      setCreateName('');
      await reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'create_failed';
      setError(msg.includes('max_depth_exceeded') ? t('spaceCloud.maxDepthExceeded', { max: MAX_CLOUD_FOLDER_DEPTH }) : msg);
    } finally {
      setBusy(null);
    }
  }, [createName, signingKey, actorDeviceId, spaceId, currentParentId, reload, t, ensureNameKey]);

  // 1226b: Pending Cross-Owner-Adressat — wird gesetzt, BEVOR der File-Input
  // klickt, damit die Datei-Auswahl direkt im Cross-Owner-Pfad landet.
  const [pendingRecipient, setPendingRecipient] = useState<{ deviceId: string; displayName: string } | null>(null);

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
  const handleRecipientPicked = useCallback((member: { deviceId: string; displayName: string }) => {
    setPickRecipientOpen(false);
    setPendingRecipient(member);
    fileInputRef.current?.click();
  }, []);

  // 418g: Wahl des Verschlüsselungs-Pfads für einen Upload in `folderId`.
  //  1) Liegt ein Ordner-Schlüssel im Cache (eingeschränkter Ordner ODER bereits
  //     verschlüsselter Klein-Raum-Ordner), wird damit verschlüsselt (SFv1).
  //  2) Sonst, hat der Raum eine MLS-Gruppe → bewährter MLS-Exporter-Pfad (SCv1).
  //  3) Sonst (kleiner Raum ohne MLS) — Teil-B-Klartext-Loch schließen: der
  //     Gründer erzeugt einen Ordner-Schlüssel, verteilt ihn über die Haus-Sync
  //     an alle Mitglieder (Schritt 2) und verschlüsselt damit. Kein Klartext
  //     mehr am Server, unabhängig von der Raumgröße.
  const resolveUploadEncryption = useCallback(async (
    plaintext: ArrayBuffer,
    folderId: string,
  ): Promise<{ body: Blob; mlsEpoch: number | null; folderKeyId: string | null }> => {
    const existing = await loadLatestFolderKey(spaceId, folderId);
    if (existing) {
      const blob = await encryptFileWithFolderKey(existing, plaintext);
      return { body: blob, mlsEpoch: null, folderKeyId: existing.keyId };
    }
    if (await hasSpaceCloudKey(spaceId)) {
      const { blob, epoch } = await encryptSpaceFileForUpload(spaceId, plaintext);
      return { body: blob, mlsEpoch: epoch, folderKeyId: null };
    }
    if (!signingKey) throw new Error('signing_key_required');
    const folderKey = generateFolderKey();
    const recipientDeviceIds = spaceMembers.map((m) => m.deviceId).filter(Boolean);
    await distributeFolderKey({
      spaceId, folderId, folderKey, recipientDeviceIds,
      signingKey, founderDeviceId: actorDeviceId,
    });
    const blob = await encryptFileWithFolderKey(folderKey, plaintext);
    return { body: blob, mlsEpoch: null, folderKeyId: folderKey.keyId };
  }, [spaceId, signingKey, actorDeviceId, spaceMembers]);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !currentParentId) return;
    const recipient = pendingRecipient; // Snapshot — Reset gleich nach Abgreifen.
    setPendingRecipient(null);
    setBusy('upload');
    setError(null);
    try {
      await ensureNameKey(); // 418m — Datei-Name darf nicht Klartext liegen
      // ── Standard-Pfad: nur Haus-Wolke-Upload (kein Cross-Owner) ──────
      if (!recipient) {
        const upload = await getSpaceUploadUrl(signingKey, actorDeviceId, spaceId, currentParentId);
        // 418g: jeder Upload wird verschlüsselt — Ordner-Schlüssel (SFv1),
        // MLS-Exporter (SCv1) oder, bei kleinen Räumen ohne MLS, ein frisch
        // verteilter Ordner-Schlüssel. Kein Klartext-Pfad mehr.
        const plaintext = await file.arrayBuffer();
        const enc = await resolveUploadEncryption(plaintext, currentParentId);
        const putBody: Blob = enc.body;
        const putMime = 'application/octet-stream';
        const storedSize = enc.body.size;
        const mlsEpoch = enc.mlsEpoch;
        const folderKeyId = enc.folderKeyId;
        const candidates = upload.candidates && upload.candidates.length
          ? upload.candidates
          : [{
              position: 0,
              provider: upload.storage_provider,
              storage_key: upload.storage_key,
              upload_url: upload.upload_url,
            }];
        // File extends Blob → putBody ist immer Blob-kompatibel; kein Cast nötig.
        const body: Blob = putBody;
        const result = await uploadBlobToSpaceChain(
          candidates, body, putMime,
          // 1227c: Cross-Device-Kontext für aregoland-desktop in der Haus-Chain.
          signingKey ? { signingKey, requester: actorDeviceId } : undefined,
        );
        await commitSpaceFile(signingKey, actorDeviceId, spaceId, {
          file_id: upload.file_id,
          folder_id: currentParentId,
          name: file.name,
          mime_type: file.type || 'application/octet-stream',
          size_bytes: storedSize,
          storage_key: result.storage_key,
          mls_epoch: mlsEpoch,
          folder_key_id: folderKeyId,
          storage_provider: result.provider,
        });
        await reload();
        return;
      }
      // ── Cross-Owner-Pfad: zwei Blobs, atomarer Doppel-Commit ─────────
      // Haus-Blob: SCv1 wie Standard. Patient-Blob: PWCv1 mit Empfänger-
      // Public-Key. Server reicht zwei Upload-URLs (Haus + Patient-Storage),
      // sender lädt beide hoch und commit-tet atomar.
      const recipientInfo = await lookupRecipientPublicKey(recipient.deviceId);
      const plaintext = await file.arrayBuffer();
      const mimeType = file.type || 'application/octet-stream';
      // Haus-Blob: gleicher Verschlüsselungs-Pfad wie der Standard-Upload (418g —
      // Ordner-Schlüssel / MLS / Klein-Raum-Schlüssel, nie Klartext). Die
      // Patient-Kopie unten bleibt PWCv1.
      const spaceEnc = await resolveUploadEncryption(plaintext, currentParentId);
      const spaceBody: Blob = spaceEnc.body;
      const storedSize = spaceEnc.body.size;
      const mlsEpoch = spaceEnc.mlsEpoch;
      const spaceFolderKeyId = spaceEnc.folderKeyId;
      // Patient-Blob.
      const patientBlob = await encryptForRecipient(
        recipient.deviceId, recipientInfo.public_key_jwk, plaintext,
      );
      // URLs holen + beide Bodys hochladen.
      const urls = await getCrossOwnerUploadUrls(
        signingKey, actorDeviceId, spaceId, currentParentId,
        recipient.deviceId, mimeType,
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
      await commitCrossOwnerFile(signingKey, actorDeviceId, {
        space_id: spaceId,
        space_name: spaceName,
        recipient_device_id: recipient.deviceId,
        recipient_public_key_jwk: recipientInfo.public_key_jwk,
        space_file_id: urls.space_file_id,
        space_storage_key: urls.space_storage_key,
        patient_file_id: urls.patient_file_id,
        patient_storage_key: urls.patient_storage_key,
        name: file.name,
        mime_type: mimeType,
        size_bytes: storedSize,
        folder_id: currentParentId,
        mls_epoch: mlsEpoch,
        folder_key_id: spaceFolderKeyId,
      });
      await reload();
    } catch (err) {
      // 374-A: Schlüssel des Mitglieds noch nicht gelernt — beide waren nie
      // gleichzeitig online. Klare Ansage statt Roh-Fehlercode.
      if (err instanceof Error && err.message === 'cross_owner_recipient_key_not_learned') {
        setError(
          'Der Schlüssel dieses Mitglieds ist noch nicht bekannt. Das Mitglied muss einmal gleichzeitig mit dir online gewesen sein, dann kannst du die Datei für es ablegen.',
        );
      } else {
        setError(err instanceof Error ? err.message : 'upload_failed');
      }
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, spaceName, currentParentId, reload, pendingRecipient, resolveUploadEncryption, ensureNameKey]);

  // 418x/418ac: Delegierte hängen ihren gecachten Verwalter-Nachweis (CAP_MANAGE)
  // an die zerstörerischen Aufrufe (Löschen/Wiederherstellen/Provider-Kette/
  // Aufbewahrung/Markierungen/endgültig löschen/Version wiederherstellen/Lösch-
  // Antrag entscheiden). Der Gründer cacht keinen Grant für sich selbst → null →
  // die API schickt nichts mit, der Server lässt ihn über den Gründer-Pfad durch.
  const loadManageGrant = useCallback(async () => {
    if (!actorDeviceId || !spaceId) return null;
    return await loadUsableDelegation(spaceId, actorDeviceId, CAP_MANAGE);
  }, [actorDeviceId, spaceId]);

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
        signingKey, actorDeviceId, spaceId, deletableAfterTarget.id, value || null,
        await loadManageGrant(),
      );
      setDeletableAfterTarget(null);
      setDeletableAfterValue('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'set_deletable_after_failed');
    } finally {
      setBusy(null);
    }
  }, [deletableAfterTarget, deletableAfterValue, signingKey, actorDeviceId, spaceId, reload, loadManageGrant]);

  // 1253b (Card 10.18): Tag-Liste anpassen — Diff gegen Bestand, dann
  // Add/Remove sequenziell gegen die Single-Tag-Endpoints (Sub 1253a).
  const handleSaveSpaceTags = useCallback(async (newTags: string[]) => {
    if (!signingKey || !tagsTarget || !canWrite) return;
    setTagsBusy(true);
    setTagsError(null);
    try {
      await setSpaceFileTags(
        signingKey, actorDeviceId, spaceId, tagsTarget.id,
        tagsTarget.tags ?? [], newTags, await loadManageGrant(),
      );
      setTagsTarget(null);
      await reload();
    } catch (err) {
      setTagsError(err instanceof Error ? err.message : 'set_tags_failed');
    } finally {
      setTagsBusy(false);
    }
  }, [signingKey, tagsTarget, canWrite, actorDeviceId, spaceId, reload, loadManageGrant]);

  // 1243: Versions-Aktionen (Card 10.17).
  const openVersionsSheet = useCallback(async (file: SpaceCloudFile) => {
    setVersionsTarget(file);
    setVersionsData(null);
    setVersionsError(null);
    setVersionsBusy(true);
    try {
      if (!signingKey) throw new Error('signing_key_required');
      const data = await getSpaceFileVersions(signingKey, actorDeviceId, spaceId, file.id);
      setVersionsData(data);
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'versions_load_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorDeviceId, spaceId]);

  const refreshSpaceVersions = useCallback(async () => {
    if (!versionsTarget || !signingKey) return;
    try {
      const data = await getSpaceFileVersions(signingKey, actorDeviceId, spaceId, versionsTarget.id);
      setVersionsData(data);
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'versions_load_failed');
    }
  }, [signingKey, actorDeviceId, spaceId, versionsTarget]);

  const handleSpaceNewVersionSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !versionsTarget || !canWrite) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const upload = await getSpaceFileVersionUploadUrl(
        signingKey, actorDeviceId, spaceId, versionsTarget.id, 'application/octet-stream',
      );
      const plaintext = await file.arrayBuffer();
      // 418g: neue Version mit demselben Pfad verschlüsseln wie die Datei selbst
      // (Ordner-Schlüssel / MLS / Klein-Raum-Schlüssel) — der Resolver wählt
      // anhand des Datei-Ordners.
      const enc = await resolveUploadEncryption(plaintext, versionsTarget.folder_id);
      const body: Blob = enc.body;
      const epoch = enc.mlsEpoch;
      const folderKeyId = enc.folderKeyId;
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
        signingKey ? { signingKey, requester: actorDeviceId } : undefined,
      );
      const updated = await commitSpaceFileVersion(signingKey, actorDeviceId, spaceId, {
        file_id: versionsTarget.id,
        version_id: upload.version_id,
        storage_key: result.storage_key,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: body.size,
        storage_provider: result.provider,
        mls_epoch: epoch,
        folder_key_id: folderKeyId,
      });
      setVersionsTarget(updated);
      await refreshSpaceVersions();
      await reload();
    } catch (err) {
      if (err instanceof DesktopOfflineError) {
        setVersionsError(t('cloud.desktopOffline'));
      } else {
        setVersionsError(err instanceof Error ? err.message : 'version_upload_failed');
      }
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions, reload, resolveUploadEncryption]);

  const handleRestoreSpaceVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
    if (!window.confirm(t('cloud.versions.confirmRestore'))) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await restoreSpaceFileVersion(signingKey, actorDeviceId, spaceId, versionsTarget.id, versionId, await loadManageGrant());
      setVersionsTarget(updated);
      await refreshSpaceVersions();
      await reload();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_restore_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions, reload, loadManageGrant]);

  const handleDeleteSpaceVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
    if (!window.confirm(t('cloud.versions.confirmDelete'))) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      await deleteSpaceFileVersion(signingKey, actorDeviceId, spaceId, versionsTarget.id, versionId, await loadManageGrant());
      await refreshSpaceVersions();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'version_delete_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions, loadManageGrant]);

  const handleChangeSpaceRetention = useCallback(async (mode: SpaceRetentionMode | null, value: number | null) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
    setVersionsBusy(true);
    setVersionsError(null);
    try {
      const updated = await setSpaceFileRetention(signingKey, actorDeviceId, spaceId, versionsTarget.id, mode, value, await loadManageGrant());
      setVersionsTarget(updated);
      await refreshSpaceVersions();
    } catch (err) {
      setVersionsError(err instanceof Error ? err.message : 'retention_save_failed');
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, refreshSpaceVersions, loadManageGrant]);

  // 1226b: Lösch-Anfrage-Decide (Admin).
  const [decideTarget, setDecideTarget] = useState<SpaceCloudFileDeleteRequest | null>(null);
  const [decideReason, setDecideReason] = useState('');
  const handleDecide = useCallback(async (decision: 'accept' | 'reject') => {
    if (!decideTarget || !signingKey) return;
    setBusy('decide');
    setError(null);
    try {
      await decideSpaceCloudFileDeleteRequest(
        signingKey, actorDeviceId, spaceId, decideTarget.id, decision, decideReason.trim(),
        await loadManageGrant(),
      );
      setDecideTarget(null);
      setDecideReason('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'decide_failed');
    } finally {
      setBusy(null);
    }
  }, [decideTarget, decideReason, signingKey, actorDeviceId, spaceId, reload, loadManageGrant]);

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
    // 266j: Download-URL verlangt jetzt eine Gründer-Signatur.
    if (!signingKey) throw new Error('signing_key_required');
    const descr = await getSpaceDownloadDescriptor(signingKey, actorDeviceId, spaceId, file.id);
    const raw = await fetchSpaceCloudBlob(descr.url, 'application/octet-stream', {
      desktopBridgeToken: descr.desktopBridgeToken,
      crossDevice: signingKey ? { signingKey, requester: actorDeviceId } : undefined,
    });
    // 418g: Ordner-Schlüssel-Pfad (SFv1) — eingeschränkter Ordner oder
    // verschlüsselter kleiner Raum. Der passende gecachte Ordner-Schlüssel wird
    // über die key_id der Datei gezogen.
    if (file.folder_key_id) {
      const fk = await loadFolderKey(spaceId, file.folder_id, file.folder_key_id);
      if (!fk) throw new Error('space_cloud_folder_key_missing');
      const plain = await decryptFileWithFolderKey(fk, raw);
      return new Blob([plain], { type: file.mime_type || 'application/octet-stream' });
    }
    if (file.mls_epoch != null) {
      const plain = await decryptSpaceFileDownload(spaceId, raw, file.mls_epoch);
      return new Blob([plain], { type: file.mime_type || 'application/octet-stream' });
    }
    // Klartext-Pfad (nur Alt-Dateien — neue Uploads sind immer verschlüsselt, 418g).
    return new Blob([await raw.arrayBuffer()], { type: file.mime_type || 'application/octet-stream' });
  }, [actorDeviceId, spaceId, signingKey]);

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
        signerDeviceId: actorDeviceId,
        fileBytes: bytes,
        mimeType: file.mime_type,
      });
      setSignatureCounts((prev) => ({ ...prev, [file.id]: (prev[file.id] ?? 0) + 1 }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'sign_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, canWrite, loadSpaceFileBlob, spaceId, actorDeviceId]);

  const handleVerifyFile = useCallback(async (file: SpaceCloudFile) => {
    setVerifyTarget(file);
    setVerifySignatures(null);
    setVerifyError(null);
    setVerifyBusy(true);
    try {
      const sigs = await listFileSignatures(actorDeviceId, 'space', spaceId, file.id);
      setVerifySignatures(sigs);
      // 1248a: Anzeigenamen für Signierer, die nicht (mehr) im
      // `spaceMembers`-Lookup auftauchen, fallback-weise aus dem öffentlichen
      // Directory nachladen. Mitglieder mit Treffer brauchen keinen Round-Trip.
      const memberIds = new Set(spaceMembers.map((m) => m.deviceId));
      const unique = Array.from(new Set(sigs.map((s) => s.signer_device_id)));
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
  }, [actorDeviceId, spaceId, spaceMembers, verifySignerNames]);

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
        await ensureNameKey(); // 418m
        await renameSpaceFolder(signingKey, actorDeviceId, spaceId, renameTarget.id, newName);
      }
      setRenameTarget(null);
      setRenameName('');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'rename_failed');
    } finally {
      setBusy(null);
    }
  }, [renameTarget, renameName, signingKey, actorDeviceId, spaceId, reload, ensureNameKey]);

  // Löschen: founder/admin dürfen alles; andere Rollen dürfen nur eigene
  // Einträge entfernen. Der Server prüft die Identität via Signatur, aber
  // nicht die Rolle — also blocken wir hier client-seitig.
  const canDeleteEntry = useCallback((entry: ListEntry): boolean => {
    if (effectiveCanDelete) return true; // 418y: Gründer/Admin ODER Delegierter
    if (!canWrite) return false;
    return entry.createdBy === actorDeviceId;
  }, [effectiveCanDelete, canWrite, actorDeviceId]);

  // 1224b: Provider-Chain laden + speichern. Schreibrecht ist die Voraussetzung.
  const openChainSheet = useCallback(async (folderId: string, name: string) => {
    if (!canWrite) return;
    setChainTarget({ id: folderId, name });
    setChain(null);
    setChainError(null);
    setChainBusy(true);
    try {
      const resp = await getSpaceFolderProviderChain(actorDeviceId, spaceId, folderId);
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainAccepted(resp.accepted_providers);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('cloud.providers.loadFailed'));
    } finally {
      setChainBusy(false);
    }
  }, [canWrite, actorDeviceId, spaceId, t]);

  const handleChainSave = useCallback(async (next: ProviderChainEntry[]) => {
    if (!chainTarget || !signingKey) return;
    setChainBusy(true);
    setChainError(null);
    try {
      const resp = await setSpaceFolderProviderChain(
        signingKey, actorDeviceId, spaceId, chainTarget.id,
        next.map((e) => ({ provider: e.provider, config: e.config })),
        await loadManageGrant(),
      );
      setChain(resp.providers.map((p) => ({ ...p })));
      setChainTarget(null);
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('cloud.providers.saveFailed'));
    } finally {
      setChainBusy(false);
    }
  }, [chainTarget, signingKey, actorDeviceId, spaceId, t, loadManageGrant]);

  // ── 418h: Ordner-Freigabe-Dialog öffnen + speichern ─────────────────────
  const openShareDialog = useCallback((folderId: string, name: string) => {
    if (!canDelete) return;
    const policy = loadFolderSharePolicy(spaceId, folderId);
    setShareTarget({ id: folderId, name });
    setShareMode(policy?.mode ?? 'all');
    setShareRoles(new Set(policy?.roles ?? []));
    setShareMembers(new Set(policy?.memberDeviceIds ?? []));
    setShareError(null);
    setShareNotice(null);
  }, [canDelete, spaceId]);

  const toggleShareRole = useCallback((role: string, on: boolean) => {
    setShareRoles((prev) => {
      const next = new Set(prev);
      if (on) next.add(role); else next.delete(role);
      return next;
    });
  }, []);

  const toggleShareMember = useCallback((deviceId: string, on: boolean) => {
    setShareMembers((prev) => {
      const next = new Set(prev);
      if (on) next.add(deviceId); else next.delete(deviceId);
      return next;
    });
  }, []);

  const handleShareSave = useCallback(async () => {
    if (!shareTarget || !signingKey) return;
    // Empfänger-Menge bestimmen: alle Mitglieder, oder die Vereinigung aus den
    // gewählten Rollen + einzeln gewählten Personen.
    let recipientDeviceIds: string[];
    if (shareMode === 'all') {
      recipientDeviceIds = spaceMembers.map((m) => m.deviceId).filter(Boolean);
    } else {
      const set = new Set<string>();
      for (const m of spaceMembers) {
        if (m.role && shareRoles.has(m.role)) set.add(m.deviceId);
      }
      for (const id of shareMembers) set.add(id);
      recipientDeviceIds = Array.from(set).filter(Boolean);
    }
    if (shareMode === 'restricted' && recipientDeviceIds.length === 0) {
      setShareError(t('spaceCloud.share.errorEmpty'));
      return;
    }
    const previousPolicy = loadFolderSharePolicy(spaceId, shareTarget.id);
    // Additiv (Entscheidung 418d-A): einen Ordner-Schlüssel verteilen wir NUR,
    // wenn eingeschränkt wird ODER eine bestehende Einschränkung wieder auf
    // „alle" geöffnet wird (dann braucht es einen neuen Schlüssel für alle,
    // damit künftige Uploads wieder für jeden lesbar sind). War der Ordner nie
    // eingeschränkt, bleibt „alle Mitglieder" der Standard-Pfad (MLS bzw. der
    // Klein-Raum-Schlüssel aus 418g) — keine Rotation nötig.
    const needsDistribution = shareMode === 'restricted' || previousPolicy?.mode === 'restricted';
    setShareBusy(true);
    setShareError(null);
    setShareNotice(null);
    try {
      // Neue Schlüssel-Generation → nur an die gewählte Menge verteilt. Wer
      // rausfällt, behält alte Dateien (alter Schlüssel), sieht aber nichts
      // Neues mehr (Schritt 2-Semantik „wirkt für künftige Daten").
      let result = { delivered: [] as string[], skippedNoKey: [] as string[] };
      let keyId = previousPolicy?.keyId ?? '';
      if (needsDistribution) {
        const folderKey = generateFolderKey();
        result = await distributeFolderKey({
          spaceId,
          folderId: shareTarget.id,
          folderKey,
          recipientDeviceIds,
          signingKey,
          founderDeviceId: actorDeviceId,
        });
        keyId = folderKey.keyId;
      }
      if (shareMode === 'restricted') {
        const policy: FolderSharePolicy = {
          mode: 'restricted',
          roles: Array.from(shareRoles),
          memberDeviceIds: Array.from(shareMembers),
          keyId,
          setAt: new Date().toISOString(),
        };
        saveFolderSharePolicy(spaceId, shareTarget.id, policy);
        setRestrictedFolderIds((prev) => new Set(prev).add(shareTarget.id));
      } else {
        // „Alle dürfen" → Einschränkung aufgehoben, Merker entfernen.
        clearFolderSharePolicy(spaceId, shareTarget.id);
        setRestrictedFolderIds((prev) => {
          const next = new Set(prev);
          next.delete(shareTarget.id);
          return next;
        });
      }
      // Rückmeldung: zugestellt + (ggf.) wer noch nicht erreichbar war.
      if (result.skippedNoKey.length > 0) {
        const names = result.skippedNoKey
          .map((id) => spaceMembers.find((m) => m.deviceId === id)?.displayName || id)
          .join(', ');
        setShareNotice(t('spaceCloud.share.savedWithSkipped', {
          count: result.delivered.length,
          names,
        }));
      } else {
        setShareTarget(null);
      }
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'share_failed');
    } finally {
      setShareBusy(false);
    }
  }, [shareTarget, signingKey, shareMode, shareRoles, shareMembers, spaceMembers, spaceId, actorDeviceId, t]);

  // ── 418y: „Wer darf verwalten" (nur Gründer) ────────────────────────────────
  const openDelegationDialog = useCallback(() => {
    const policy = loadDelegationPolicy(spaceId);
    setDelegationRoles(new Set(policy?.roles ?? []));
    setDelegationError(null);
    setDelegationNotice(null);
    setDelegationOpen(true);
  }, [spaceId]);

  const toggleDelegationRole = useCallback((role: string, on: boolean) => {
    setDelegationRoles((prev) => {
      const next = new Set(prev);
      if (on) next.add(role); else next.delete(role);
      return next;
    });
  }, []);

  const handleDelegationSave = useCallback(async () => {
    if (!signingKey) return;
    const identity = loadIdentity();
    if (!identity?.publicKeyJwk) return;
    const founderPublicKeyJwk = identity.publicKeyJwk;
    const roles = Array.from(delegationRoles);
    // Zielmenge: aktuelle Mitglieder der gewählten Rollen (ohne Gründer selbst).
    const targets = spaceMembers
      .filter((m) => m.role && delegationRoles.has(m.role) && m.deviceId && m.deviceId !== actorDeviceId)
      .map((m) => m.deviceId);
    setDelegationBusy(true);
    setDelegationError(null);
    setDelegationNotice(null);
    try {
      if (roles.length === 0) {
        // Keine Rolle mehr berechtigt → Merker leeren, nichts mehr erneuern.
        // Bereits ausgestellte Nachweise laufen über die TTL (30 Tage) ab.
        clearDelegationPolicy(spaceId);
        renewRef.current = spaceId;
        setDelegationNotice(t('spaceCloud.delegation.savedNone'));
        return;
      }
      if (targets.length === 0) {
        // Rollen gewählt, aber (noch) keine Mitglieder darin — Merker setzen,
        // die Nachweise folgen automatisch, sobald jemand die Rolle hat.
        saveDelegationPolicy(spaceId, {
          roles, issuedDeviceIds: [], lastIssuedAt: new Date().toISOString(), expiresAt: 0,
        });
        renewRef.current = null; // Auto-Erneuerung darf greifen, sobald Mitglieder da sind
        setDelegationNotice(t('spaceCloud.delegation.saved', { count: 0 }));
        return;
      }
      const result = await distributeDelegation({
        spaceId, granteeDeviceIds: targets, signingKey,
        founderDeviceId: actorDeviceId, founderPublicKeyJwk,
      });
      saveDelegationPolicy(spaceId, {
        roles,
        issuedDeviceIds: result.delivered,
        lastIssuedAt: new Date().toISOString(),
        expiresAt: Date.now() + DEFAULT_TTL_DAYS * 86_400_000,
      });
      renewRef.current = spaceId; // frisch verteilt → diese Sitzung nicht erneut
      if (result.skippedNoKey.length > 0) {
        const names = result.skippedNoKey
          .map((id) => spaceMembers.find((m) => m.deviceId === id)?.displayName || id)
          .join(', ');
        setDelegationNotice(t('spaceCloud.delegation.savedWithSkipped', {
          count: result.delivered.length, names,
        }));
      } else {
        setDelegationNotice(t('spaceCloud.delegation.saved', { count: result.delivered.length }));
      }
    } catch (err) {
      setDelegationError(err instanceof Error ? err.message : t('spaceCloud.delegation.error'));
    } finally {
      setDelegationBusy(false);
    }
  }, [signingKey, delegationRoles, spaceMembers, spaceId, actorDeviceId, t]);

  const handleDelete = useCallback(async (entry: ListEntry) => {
    if (!signingKey) return;
    if (!canDeleteEntry(entry)) return;
    const label = entry.kind === 'folder'
      ? t('spaceCloud.confirmDeleteFolder', { name: entry.name })
      : t('spaceCloud.confirmDeleteFile', { name: entry.name });
    if (!window.confirm(label)) return;
    setBusy(`delete-${entry.id}`);
    try {
      const grant = await loadManageGrant();
      if (entry.kind === 'folder') {
        await deleteSpaceFolder(signingKey, actorDeviceId, spaceId, entry.id, grant);
        clearFolderSharePolicy(spaceId, entry.id); // 418h: Freigabe-Merker mit aufräumen.
      } else {
        await deleteSpaceFile(signingKey, actorDeviceId, spaceId, entry.id, grant);
      }
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'delete_failed');
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reload, t, canDeleteEntry, loadManageGrant]);

  // ── 1242: Papierkorb-Aktionen ───────────────────────────────────────────
  const reloadTrash = useCallback(async () => {
    if (!actorDeviceId || !signingKey) return;
    setTrashLoading(true);
    setTrashError(null);
    try {
      const list = await listSpaceTrashFiles(signingKey, actorDeviceId, spaceId);
      setTrashFiles(list);
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setTrashLoading(false);
    }
  }, [signingKey, actorDeviceId, spaceId]);

  useEffect(() => {
    if (showTrash) void reloadTrash();
  }, [showTrash, reloadTrash]);

  const handleSpaceRestore = useCallback(async (file: SpaceCloudFile) => {
    if (!signingKey) return;
    setBusy(`restore-${file.id}`);
    try {
      await restoreSpaceFile(signingKey, actorDeviceId, spaceId, file.id, await loadManageGrant());
      await reloadTrash();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'restore_failed';
      setTrashError(msg.includes('folder_gone')
        ? t('spaceCloud.trash.restoreFolderGone')
        : t('spaceCloud.trash.restoreFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reloadTrash, t, loadManageGrant]);

  const handleSpacePurge = useCallback(async (file: SpaceCloudFile) => {
    if (!signingKey) return;
    if (!window.confirm(t('spaceCloud.trash.confirmPurge', { name: file.name }))) return;
    setBusy(`purge-${file.id}`);
    try {
      await purgeSpaceFile(signingKey, actorDeviceId, spaceId, file.id, await loadManageGrant());
      await reloadTrash();
    } catch {
      setTrashError(t('spaceCloud.trash.purgeFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reloadTrash, t, loadManageGrant]);

  const handleSpaceEmptyTrash = useCallback(async () => {
    if (!signingKey) return;
    if (!window.confirm(t('spaceCloud.trash.confirmEmptyAll'))) return;
    setBusy('empty-trash');
    try {
      const result = await emptySpaceTrash(signingKey, actorDeviceId, spaceId, await loadManageGrant());
      await reloadTrash();
      setTrashError(t('spaceCloud.trash.emptyAllResult', { count: result.purged }));
    } catch {
      setTrashError(t('spaceCloud.trash.emptyAllFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reloadTrash, t, loadManageGrant]);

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

  // 270b (Befund 1): Datei-Menü-Einträge, geteilt zwischen Listen- und Galerie-
  // Modus. Vorher hingen alle Datei-Aktionen nur am Listen-Eintrag — beim
  // Umschalten auf Galerie/Video-Galerie verlor der Nutzer still alle Aktionen.
  // Rollen-Gating (canWrite/canDelete) bleibt identisch zur Liste.
  const fileMenuItems = useCallback((file: SpaceCloudFile): ReactNode => {
    const pendingId = pendingByFileId.get(file.id)?.id;
    const allowedDelete = effectiveCanDelete || (canWrite && file.created_by_device_id === actorDeviceId);
    return (
      <>
        <DropdownMenu.Item
          onSelect={() => void handleDownload(file)}
          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
        >
          <Download size={16} aria-hidden="true" className="text-gray-400" />
          <span>{t('spaceCloud.download')}</span>
        </DropdownMenu.Item>
        {canWrite && (
          <DropdownMenu.Item
            onSelect={() => void handleSignFile(file)}
            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
          >
            <Signature size={16} aria-hidden="true" className="text-gray-400" />
            <span>{t('cloud.sign.menu')}</span>
          </DropdownMenu.Item>
        )}
        <DropdownMenu.Item
          onSelect={() => void handleVerifyFile(file)}
          className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
        >
          <ShieldCheck size={16} aria-hidden="true" className="text-gray-400" />
          <span>{t('cloud.sign.verifyMenu')}</span>
        </DropdownMenu.Item>
        {canWrite && (
          <DropdownMenu.Item
            onSelect={() => { setDeletableAfterTarget(file); setDeletableAfterValue(file.deletable_after ?? ''); }}
            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
          >
            <Clock size={16} aria-hidden="true" className="text-gray-400" />
            <span>{t('spaceCloud.setDeletableAfter')}</span>
          </DropdownMenu.Item>
        )}
        {canWrite && (
          <DropdownMenu.Item
            onSelect={() => void openVersionsSheet(file)}
            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
          >
            <History size={16} aria-hidden="true" className="text-gray-400" />
            <span>{t('cloud.versions.menu')}</span>
          </DropdownMenu.Item>
        )}
        {canWrite && (
          <DropdownMenu.Item
            onSelect={() => { setTagsTarget(file); setTagsError(null); }}
            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
          >
            <TagIcon size={16} aria-hidden="true" className="text-gray-400" />
            <span>{t('cloud.tags.menu')}</span>
          </DropdownMenu.Item>
        )}
        {effectiveCanDelete && pendingId && (
          <DropdownMenu.Item
            onSelect={() => openDecideForFile(pendingId)}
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
              onSelect={() => void handleDelete({ kind: 'file', id: file.id, name: file.name, createdBy: file.created_by_device_id })}
              className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-red-900/60 text-red-300"
            >
              <Trash2 size={16} aria-hidden="true" />
              <span>{t('spaceCloud.delete')}</span>
            </DropdownMenu.Item>
          </>
        )}
      </>
    );
  }, [pendingByFileId, effectiveCanDelete, canWrite, actorDeviceId, handleDownload, handleSignFile, handleVerifyFile, openVersionsSheet, openDecideForFile, handleDelete, t]);

  // Vollständiges Mehr-Menü (Trigger + Inhalt) pro Datei — für die Galerie-Tiles.
  // Sichtbar nur, wenn es überhaupt eine Aktion gibt (mirror der Listen-Logik).
  const renderFileMenu = useCallback((file: SpaceCloudFile): ReactNode => {
    const allowedDelete = effectiveCanDelete || (canWrite && file.created_by_device_id === actorDeviceId);
    if (!canWrite && !allowedDelete) return null;
    return (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            aria-label={t('spaceCloud.entryMenu', { name: file.name })}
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
            {fileMenuItems(file)}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    );
  }, [fileMenuItems, canWrite, effectiveCanDelete, actorDeviceId, t]);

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
              {i > 0 && <ChevronRight size={14} className="text-gray-600 rtl-mirror" aria-hidden="true" />}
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
          {/* 418y: „Wer darf verwalten" — nur der Gründer kann gültige
              Verwalter-Nachweise ausstellen. */}
          {isFounder && (
            <button
              type="button"
              onClick={openDelegationDialog}
              aria-label={t('spaceCloud.delegation.menu')}
              title={t('spaceCloud.delegation.menu')}
              className="p-2 rounded-full text-gray-300 hover:text-white hover:bg-white/10 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <ShieldCheck size={18} aria-hidden="true" />
            </button>
          )}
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
              <ArrowLeft className="rtl-mirror" size={16} aria-hidden="true" />
              <span>{spaceName}</span>
            </button>
            {effectiveCanDelete && (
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
          {!effectiveCanDelete && (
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
                        {formatBytes(displayPlaintextSize(file))} · {file.mime_type || 'application/octet-stream'}
                      </div>
                      {file.deleted_at && (
                        <div>{t('spaceCloud.trash.deletedAt', { date: formatDateDe(file.deleted_at) })}</div>
                      )}
                    </div>
                  </div>
                  {/* 418y/418ac: Wiederherstellen UND endgültiges Löschen (Purge)
                      sind delegierte Verwalter-Aktionen (Gründer/Admin ODER
                      Delegierter mit gültigem manage-Nachweis) → an
                      `effectiveCanDelete`. */}
                  {effectiveCanDelete && (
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
                  )}
                  {effectiveCanDelete && (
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
          {currentParentId === null && effectiveCanDelete && (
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
            renderTileMenu={(item) => {
              const file = files.find((f) => f.id === item.id);
              return file ? renderFileMenu(file) : null;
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
          {currentParentId === null && effectiveCanDelete && (
            <li className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-gray-800/60">
              <button
                type="button"
                onClick={() => setShowTrash(true)}
                aria-label={t('spaceCloud.trash.openAria')}
                className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded -m-1 p-1"
              >
                <Trash2 size={20} className="text-gray-300 shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-white text-sm">{t('spaceCloud.trash.title')}</div>
                </div>
                <ChevronRight size={16} className="text-gray-500 shrink-0 rtl-mirror" aria-hidden="true" />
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
                  className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none rounded -m-1 p-1"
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
                      {/* 418h: Schloss-Marker bei eingeschränkt freigegebenem Ordner. */}
                      {entry.kind === 'folder' && restrictedFolderIds.has(entry.id) && (
                        <Lock
                          size={13}
                          className="text-amber-400 shrink-0"
                          aria-label={t('spaceCloud.share.restrictedMarker')}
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
                        {entry.recipientDeviceId && (
                          <div className="text-teal-400">
                            {t('spaceCloud.deliveredTo', {
                              name: spaceMembers.find((m) => m.deviceId === entry.recipientDeviceId)?.displayName
                                || entry.recipientDeviceId,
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
                        {/* 418h: Ordner-Freigabe — wer darf diesen Ordner sehen.
                            Verwaltungs-Rolle (Gründer/Admin) wie die anderen
                            steuernden Aktionen. */}
                        {entry.kind === 'folder' && canDelete && (
                          <DropdownMenu.Item
                            onSelect={() => openShareDialog(entry.id, entry.name)}
                            className="flex items-center gap-3 px-4 py-3 cursor-pointer outline-none data-[highlighted]:bg-gray-700"
                          >
                            <KeyRound size={16} aria-hidden="true" className="text-gray-400" />
                            <span>{t('spaceCloud.share.menu')}</span>
                          </DropdownMenu.Item>
                        )}
                        {/* 270b: Datei-Aktionen aus der geteilten `fileMenuItems`-
                            Funktion — identische Einträge + Rollen-Gating wie die
                            Galerie-Tiles, inkl. eigenem Separator + Löschen. */}
                        {entry.kind === 'file' && (() => {
                          const file = files.find((f) => f.id === entry.id);
                          return file ? fileMenuItems(file) : null;
                        })()}
                        {/* Ordner-Löschen (Datei-Variante steckt in fileMenuItems). */}
                        {entry.kind === 'folder' && allowedDelete && (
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
      <CenteredDialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)}>
            <DialogTitle className="text-lg font-bold text-white mb-3">{t('spaceCloud.newFolder')}</DialogTitle>
            <DialogDescription className="sr-only">{t('spaceCloud.newFolderDesc')}</DialogDescription>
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
              <DialogClose asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.cancel')}
                </button>
              </DialogClose>
              <button
                onClick={() => void handleCreateFolder()}
                disabled={!createName.trim() || busy === 'create'}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('spaceCloud.create')}
              </button>
            </div>
          </CenteredDialog>

      {/* Umbenennen-Dialog */}
      <CenteredDialog open={renameTarget != null} onClose={() => setRenameTarget(null)}>
            <DialogTitle className="text-lg font-bold text-white mb-3">{t('spaceCloud.rename')}</DialogTitle>
            <DialogDescription className="sr-only">{t('spaceCloud.renameDesc')}</DialogDescription>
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
              <DialogClose asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.cancel')}
                </button>
              </DialogClose>
              <button
                onClick={() => void handleRename()}
                disabled={!renameName.trim() || busy === 'rename'}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
              >
                {t('common.save')}
              </button>
            </div>
          </CenteredDialog>

      {/* Verschieben-Dialog */}
      {moveTarget && signingKey && (
        <SpaceMoveDialog
          actorDeviceId={actorDeviceId}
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
        onTestConnection={signingKey && actorDeviceId
          ? (provider, config) => testCloudProviderConnection(signingKey, actorDeviceId, provider, config)
          : undefined}
      />

      {/* 418h (Schritt 4/5): Ordner-Freigabe — wer darf diesen Ordner sehen. */}
      <CenteredDialog
        open={shareTarget != null}
        onClose={() => setShareTarget(null)}
        size="md"
        className="max-h-[85vh] flex flex-col"
      >
        <DialogTitle className="text-lg font-bold text-white mb-1 flex items-center gap-2">
          <KeyRound size={18} aria-hidden="true" className="text-teal-400" />
          {t('spaceCloud.share.title', { name: shareTarget?.name ?? '' })}
        </DialogTitle>
        <DialogDescription className="text-sm text-gray-400 mb-4">
          {t('spaceCloud.share.desc')}
        </DialogDescription>

        <div className="flex-1 overflow-y-auto space-y-4">
          {/* Modus-Wahl: alle Mitglieder oder eingeschränkt. */}
          <div role="radiogroup" aria-label={t('spaceCloud.share.modeAria')} className="space-y-2">
            <button
              type="button"
              role="radio"
              aria-checked={shareMode === 'all'}
              onClick={() => setShareMode('all')}
              className={`w-full flex items-start gap-3 p-3 rounded-lg text-start border transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] ${shareMode === 'all' ? 'border-teal-500 bg-teal-500/10' : 'border-gray-700 bg-gray-900 hover:bg-gray-800'}`}
            >
              <Users size={18} aria-hidden="true" className="text-teal-400 shrink-0 mt-0.5" />
              <span>
                <span className="block text-sm text-white font-medium">{t('spaceCloud.share.modeAll')}</span>
                <span className="block text-xs text-gray-400 mt-0.5">{t('spaceCloud.share.modeAllHint')}</span>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={shareMode === 'restricted'}
              onClick={() => setShareMode('restricted')}
              className={`w-full flex items-start gap-3 p-3 rounded-lg text-start border transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px] ${shareMode === 'restricted' ? 'border-teal-500 bg-teal-500/10' : 'border-gray-700 bg-gray-900 hover:bg-gray-800'}`}
            >
              <Lock size={18} aria-hidden="true" className="text-amber-400 shrink-0 mt-0.5" />
              <span>
                <span className="block text-sm text-white font-medium">{t('spaceCloud.share.modeRestricted')}</span>
                <span className="block text-xs text-gray-400 mt-0.5">{t('spaceCloud.share.modeRestrictedHint')}</span>
              </span>
            </button>
          </div>

          {shareMode === 'restricted' && (
            <>
              {availableRoles.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">{t('spaceCloud.share.rolesHeading')}</h3>
                  <ul className="space-y-1">
                    {availableRoles.map((role) => (
                      <li key={`share-role-${role}`}>
                        <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-900 min-h-[44px]">
                          <span className="text-sm text-white truncate">{roleLabel(role)}</span>
                          <Toggle
                            tone="teal"
                            checked={shareRoles.has(role)}
                            onChange={(on) => toggleShareRole(role, on)}
                            aria-label={t('spaceCloud.share.toggleRoleAria', { role: roleLabel(role) })}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">{t('spaceCloud.share.membersHeading')}</h3>
                {recipientOptions.length === 0 ? (
                  <p className="text-xs text-gray-500 px-1">{t('spaceCloud.share.noMembers')}</p>
                ) : (
                  <ul className="space-y-1">
                    {recipientOptions.map((m) => (
                      <li key={`share-member-${m.deviceId}`}>
                        <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-900 min-h-[44px]">
                          <span className="text-sm text-white truncate">{m.displayName || m.deviceId}</span>
                          <Toggle
                            tone="teal"
                            checked={shareMembers.has(m.deviceId)}
                            onChange={(on) => toggleShareMember(m.deviceId, on)}
                            aria-label={t('spaceCloud.share.toggleMemberAria', { name: m.displayName || m.deviceId })}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className="text-xs text-gray-500 leading-relaxed">{t('spaceCloud.share.revokeHint')}</p>
            </>
          )}

          {shareError && (
            <div role="alert" className="p-3 bg-red-900/40 border border-red-700 rounded-lg text-red-200 text-xs">
              {shareError}
            </div>
          )}
          {shareNotice && (
            <div role="status" className="p-3 bg-amber-900/40 border border-amber-700 rounded-lg text-amber-100 text-xs">
              {shareNotice}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-4 mt-2 border-t border-gray-700">
          <Button variant="secondary" onClick={() => setShareTarget(null)} disabled={shareBusy}>
            {shareNotice ? t('common.close') : t('common.cancel')}
          </Button>
          <Button onClick={() => void handleShareSave()} disabled={shareBusy}>
            {shareBusy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            {t('spaceCloud.share.save')}
          </Button>
        </div>
      </CenteredDialog>

      {/* 418y (Schritt 4/4): „Wer darf verwalten" — der Gründer gibt Rollen das
          Verwalter-Recht (Löschen, Wiederherstellen, Speicher-Kette, Aufbewahrung,
          Markierungen). Speichern verteilt einen signierten Nachweis an die
          aktuellen Mitglieder der gewählten Rollen; der Server prüft nur die
          Gründer-Signatur und führt keine Rechte-Liste. */}
      <CenteredDialog
        open={delegationOpen}
        onClose={() => setDelegationOpen(false)}
        size="md"
        className="max-h-[85vh] flex flex-col"
      >
        <DialogTitle className="text-lg font-bold text-white mb-1 flex items-center gap-2">
          <ShieldCheck size={18} aria-hidden="true" className="text-teal-400" />
          {t('spaceCloud.delegation.title')}
        </DialogTitle>
        <DialogDescription className="text-sm text-gray-400 mb-4">
          {t('spaceCloud.delegation.desc')}
        </DialogDescription>

        <div className="flex-1 overflow-y-auto space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">{t('spaceCloud.delegation.rolesHeading')}</h3>
            {availableRoles.filter((r) => r !== 'founder').length === 0 ? (
              <p className="text-xs text-gray-500 px-1">{t('spaceCloud.delegation.noRoles')}</p>
            ) : (
              <ul className="space-y-1">
                {availableRoles.map((role) => {
                  const isFounderRole = role === 'founder';
                  return (
                    <li key={`delegation-role-${role}`}>
                      <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-gray-900 min-h-[44px]">
                        <span className="min-w-0">
                          <span className="block text-sm text-white truncate">{roleLabel(role)}</span>
                          {isFounderRole && (
                            <span className="block text-xs text-gray-500 mt-0.5">{t('spaceCloud.delegation.founderAlways')}</span>
                          )}
                        </span>
                        <Toggle
                          tone="teal"
                          checked={isFounderRole ? true : delegationRoles.has(role)}
                          disabled={isFounderRole || delegationBusy}
                          onChange={(on) => toggleDelegationRole(role, on)}
                          aria-label={t('spaceCloud.delegation.toggleRoleAria', { role: roleLabel(role) })}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <p className="text-xs text-gray-500 leading-relaxed">{t('spaceCloud.delegation.revokeHint')}</p>

          {delegationError && (
            <div role="alert" className="p-3 bg-red-900/40 border border-red-700 rounded-lg text-red-200 text-xs">
              {delegationError}
            </div>
          )}
          {delegationNotice && (
            <div role="status" className="p-3 bg-amber-900/40 border border-amber-700 rounded-lg text-amber-100 text-xs">
              {delegationNotice}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-4 mt-2 border-t border-gray-700">
          <Button variant="secondary" onClick={() => setDelegationOpen(false)} disabled={delegationBusy}>
            {delegationNotice ? t('common.close') : t('common.cancel')}
          </Button>
          <Button onClick={() => void handleDelegationSave()} disabled={delegationBusy}>
            {delegationBusy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            {t('spaceCloud.delegation.save')}
          </Button>
        </div>
      </CenteredDialog>

      {/* 1226b: Adressat-Picker für Cross-Owner-Upload. */}
      <CenteredDialog open={pickRecipientOpen} onClose={() => setPickRecipientOpen(false)}>
            <DialogTitle className="text-lg font-bold text-white mb-2">{t('spaceCloud.sendToMember')}</DialogTitle>
            <DialogDescription className="text-sm text-gray-400 mb-3">{t('spaceCloud.sendToMemberDesc')}</DialogDescription>
            <p className="text-xs text-gray-500 mb-2">{t('spaceCloud.sendToMemberRecipientLabel')}</p>
            <ul className="space-y-1 max-h-72 overflow-y-auto" role="listbox" aria-label={t('spaceCloud.sendToMemberRecipientLabel')}>
              {recipientOptions.map((m) => (
                <li key={m.deviceId}>
                  <button
                    type="button"
                    onClick={() => handleRecipientPicked(m)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-3 rounded-lg bg-gray-900 hover:bg-gray-700 text-white text-sm focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                  >
                    <span className="truncate">{m.displayName || m.deviceId}</span>
                    <Send size={14} aria-hidden="true" className="text-teal-400 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 mt-4">
              <DialogClose asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('spaceCloud.sendToMemberCancel')}
                </button>
              </DialogClose>
            </div>
          </CenteredDialog>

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
            // 1243 (Card 10.17): Klartext-Größe anzeigen wie in der Datei-Liste.
            // Verschlüsselte Dateien (MLS oder Ordner-Schlüssel) tragen einen
            // Krypto-Overhead, der hier abgezogen wird; Alt-Klartext-Dateien
            // tragen schon die echte Größe. Pro Version entscheiden, da sich der
            // Verschlüsselungs-Stand über die Historie ändern kann (418g).
            const list: VersionEntry[] = [{
              id: '__current__',
              size_bytes: displayPlaintextSize(versionsData.current),
              created_at: versionsData.current.created_at,
              archived_at: versionsData.current.created_at,
              is_current: true,
            }];
            for (const v of versionsData.versions) {
              list.push({
                id: v.id,
                size_bytes: displayPlaintextSize(v),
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
      <CenteredDialog
        open={deletableAfterTarget != null}
        onClose={() => { setDeletableAfterTarget(null); setDeletableAfterValue(''); }}
      >
            <DialogTitle className="text-lg font-bold text-white mb-2">{t('spaceCloud.setDeletableAfter')}</DialogTitle>
            <DialogDescription className="text-sm text-gray-400 mb-3">{t('spaceCloud.setDeletableAfterDesc')}</DialogDescription>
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
                <DialogClose asChild>
                  <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                    {t('common.cancel')}
                  </button>
                </DialogClose>
                <button
                  onClick={() => void handleSubmitDeletableAfter()}
                  disabled={busy === 'deletable-after'}
                  className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
                >
                  {t('common.save')}
                </button>
              </div>
            </div>
          </CenteredDialog>

      {/* 1226b: Lösch-Anfrage-Entscheidung (Admin). */}
      <CenteredDialog
        open={decideTarget != null}
        onClose={() => { setDecideTarget(null); setDecideReason(''); }}
      >
            <DialogTitle className="text-lg font-bold text-white mb-2">{t('spaceCloud.deleteRequestDecideTitle')}</DialogTitle>
            {decideTarget && (
              <DialogDescription className="text-sm text-gray-300 mb-3 space-y-2">
                <div>{t('spaceCloud.deleteRequestFromHint', {
                  name: spaceMembers.find((m) => m.deviceId === decideTarget.requested_by_device_id)?.displayName
                    || decideTarget.requested_by_device_id,
                })}</div>
                <div className="text-xs text-gray-400">
                  {decideTarget.reason
                    ? t('spaceCloud.deleteRequestReason', { reason: decideTarget.reason })
                    : t('spaceCloud.deleteRequestNoReason')}
                </div>
              </DialogDescription>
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
              <Button
                variant="secondary"
                onClick={() => void handleDecide('reject')}
                disabled={busy === 'decide'}
                className="bg-gray-700 hover:bg-gray-600 text-gray-100"
              >
                {t('spaceCloud.deleteRequestReject')}
              </Button>
              <Button
                variant="danger"
                onClick={() => void handleDecide('accept')}
                disabled={busy === 'decide'}
              >
                <Check size={14} aria-hidden="true" />
                {t('spaceCloud.deleteRequestAccept')}
              </Button>
            </div>
          </CenteredDialog>

      {/* 1229a (Card 10.8): Signatur-prüfen-Dialog. Voll-Validator-UI inkl.
          Anzeigenamen-Lookup und Hash-Re-Bindung gegen Klartext kommt mit
          Sub b — hier zeigt der Dialog die Roh-Signaturen mit Signierer +
          Zeit + Hash-Status. */}
      <CenteredDialog
        open={verifyTarget != null}
        onClose={() => {
          setVerifyTarget(null);
          setVerifySignatures(null);
          setVerifyError(null);
        }}
      >
            <DialogTitle className="text-lg font-bold text-white mb-2 flex items-center gap-2">
              <ShieldCheck size={20} aria-hidden="true" className="text-teal-400" />
              {t('cloud.sign.verifyTitle')}
            </DialogTitle>
            <DialogDescription className="text-sm text-gray-400 mb-3">
              {verifyTarget?.name}
            </DialogDescription>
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
                  // 1248a/374: Anzeigename = Mitglied (primär aus spaceMembers,
                  // damit aktuelle Haus-Namen Vorrang haben) → sonst aus dem
                  // /directory/name-Cache (Ex-Mitglieder, Fremd-Signierer).
                  const signerName = spaceMembers.find((m) => m.deviceId === sig.signer_device_id)?.displayName
                    || verifySignerNames[sig.signer_device_id]
                    || '';
                  return (
                  <li key={sig.id} className="border border-gray-700 rounded-lg p-3 bg-gray-900/60">
                    {signerName ? (
                      <div className="text-white text-sm font-medium">{signerName}</div>
                    ) : (
                      <div className="text-gray-500 text-xs italic">{t('cloud.sign.displayNameUnknown')}</div>
                    )}
                    <div className="text-gray-400 text-xs mt-1 break-all">
                      {t('cloud.sign.aregolandIdLabel', { id: sig.signer_device_id })}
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
              <DialogClose asChild>
                <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                  {t('common.close')}
                </button>
              </DialogClose>
            </div>
          </CenteredDialog>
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
  actorDeviceId: string;
  spaceId: string;
  spaceName: string;
  signingKey: SigningKey;
  target: { kind: EntryKind; id: string; name: string };
  onClose: () => void;
  onDone: () => Promise<void>;
  onError: (msg: string) => void;
}

function SpaceMoveDialog({ actorDeviceId, spaceId, spaceName, signingKey, target, onClose, onDone, onError }: SpaceMoveDialogProps) {
  const { t } = useTranslation();
  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: spaceName }]);
  const [folders, setFolders] = useState<SpaceCloudFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const currentParentId = crumbs[crumbs.length - 1].id;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listSpaceFolders(actorDeviceId, spaceId, currentParentId)
      .then((list) => { if (!cancelled) setFolders(list.filter((f) => f.id !== target.id)); })
      .catch(() => { if (!cancelled) setFolders([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [actorDeviceId, spaceId, currentParentId, target.id]);

  const handleMoveHere = useCallback(async () => {
    setBusy(true);
    try {
      if (target.kind === 'folder') {
        await moveSpaceFolder(signingKey, actorDeviceId, spaceId, target.id, currentParentId);
      }
      await onDone();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'move_failed';
      onError(msg.includes('max_depth_exceeded') ? t('spaceCloud.maxDepthExceeded', { max: MAX_CLOUD_FOLDER_DEPTH }) : msg);
      onClose();
    } finally {
      setBusy(false);
    }
  }, [target, signingKey, actorDeviceId, spaceId, currentParentId, onDone, onError, onClose, t]);

  return (
    <CenteredDialog open onClose={onClose} padding="compact" className="max-h-[80vh] flex flex-col">
          <DialogTitle className="text-lg font-bold text-white mb-2">{t('spaceCloud.moveTitle', { name: target.name })}</DialogTitle>
          <DialogDescription className="sr-only">{t('spaceCloud.moveDesc')}</DialogDescription>

          <nav aria-label={t('spaceCloud.breadcrumbAria')} className="flex items-center gap-1 overflow-x-auto pb-2 border-b border-gray-700">
            {crumbs.map((c, i) => (
              <div key={`${c.id ?? 'root'}-${i}`} className="flex items-center gap-1 shrink-0">
                {i > 0 && <ChevronRight size={14} className="text-gray-500 rtl-mirror" aria-hidden="true" />}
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
                      <span className="flex-1 text-start truncate">{f.name}</span>
                      <ChevronRight size={16} className="text-gray-500 rtl-mirror" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-gray-700">
            <DialogClose asChild>
              <button className="px-4 py-2 text-gray-300 hover:text-white hover:bg-white/10 rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]">
                {t('common.cancel')}
              </button>
            </DialogClose>
            <button
              onClick={() => void handleMoveHere()}
              disabled={busy}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded-lg font-medium focus-visible:ring-2 focus-visible:ring-blue-500 focus:outline-none min-h-[44px]"
            >
              {t('spaceCloud.moveHere')}
            </button>
          </div>
        </CenteredDialog>
  );
}
