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
 * - Gast (`guest`): nur lesen. Plus- und Mehr-Menü sind dann ausgeblendet
 *   (3248g: vorher sah er gar nichts).
 *
 * E2E-Verschlüsselung (1224a + 418g, Card 6.74):
 * - Hat der Raum eine MLS-Gruppe (Card 6.27, ab Schwelle ~1000 Mitglieder),
 *   wird jede hochgeladene Datei mit einem AES-GCM-Schlüssel verschlüsselt,
 *   der per `mlsExporter` aus dem MLS-Epoch-Secret abgeleitet ist
 *   (`space-cloud-crypto.ts`, SCv1). Server sieht nur Daten-Brei.
 * - Räume unter der MLS-Schwelle verschlüsseln mit einem Ordner-Schlüssel
 *   (`space-cloud-folder-key.ts`, SFv1, `folder_key_id` gesetzt), den der
 *   Gründer über die Haus-Sync verteilt (`resolveUploadEncryption` unten).
 *   Jeder neue Upload ist damit verschlüsselt — Klartext gibt es nur noch
 *   bei Alt-Dateien von vor 418g.
 *
 * EAA-Konformität: aria-Labels, Tastatur-Navigation, 44 px Touch-Ziele,
 * Fokus-Ringe — wie `CloudScreen.tsx`.
 */
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { isOwnKey } from "@/app/lib/own-key";
import { tellFileFailure, usePageShown } from "@/app/lib/file-failure";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from "@/i18n/react";
import {
  CenteredDialog,
  DialogTitle,
  DialogDescription,
  DialogClose,
  ConfirmDialog,
} from '@/app/components/ui/AppDialog';
import AppMenu, { AppMenuDotsButton, type AppMenuAction } from './AppMenu';
import { FLUSH_EDGE, SCREEN_EDGE } from './AppHeader';
import {
  Cloud, Folder, FileText, Plus, FolderPlus,
  Upload, Pencil, Trash2, Download, FolderInput, ChevronRight, Loader2, X,
  Clock, Send, Filter, AlertTriangle, Check,
  LayoutGrid, List as ListIcon, Video as VideoIcon,
  ShieldCheck,
  ArrowLeft, Undo2, History,
  Tag as TagIcon,
  KeyRound, Lock, Users, FolderLock,
} from 'lucide-react';
import Button from '@/app/components/Button';
import { isSameSpacePerson, memberDisplayName, memberHasDevice, type SpaceMember } from '@/app/lib/spaces-domain';
import RadioCardGroup from '@/app/components/RadioCardGroup';
import Toggle from '@/app/components/Toggle';
import LiveRegion from '@/app/components/LiveRegion';
import Breadcrumb from '@/app/components/Breadcrumb';
import { cn } from '@/app/components/ui/utils';
import TextField from '@/app/components/TextField';
import FileVersionsSheet, { type VersionEntry } from '@/app/components/FileVersionsSheet';
import FileTagsSheet from '@/app/components/FileTagsSheet';
import type { SigningKey } from '@/app/auth/crypto';
import {
  listSpaceFolders, listSpaceFiles, createSpaceFolder, renameSpaceFolder,
  moveSpaceFolder, deleteSpaceFolder, getSpaceUploadUrl, commitSpaceFile,
  uploadBlobToSpaceChain,
  deleteSpaceFile, loadSpaceFilePlain,
  getSpaceFolderProviderChain, setSpaceFolderProviderChain, SpaceProviderSecretStoreError,
  MAX_SPACE_CLOUD_FOLDER_DEPTH,
  setSpaceFileDeletableAfter,
  listSpaceCloudFileDeleteRequests, decideSpaceCloudFileDeleteRequest,
  listSpaceTrashFiles, restoreSpaceFile, purgeSpaceFile, emptySpaceTrash,
  getSpaceFileVersions, getSpaceFileVersionUploadUrl, commitSpaceFileVersion,
  restoreSpaceFileVersion, deleteSpaceFileVersion, setSpaceFileRetention,
  setSpaceFileTags, recordSpaceFileContentHash,
  type SpaceCloudFolder, type SpaceCloudFile,
  type SpaceCloudFileDeleteRequest,
  type SpaceFileVersionsResponse, type SpaceRetentionMode,
} from '@/app/lib/space-cloud-api';
import { NoBridgeOnlineError, NoStorageProviderError } from '@/app/lib/space-cloud-relay';
import { RoomCloudAccessDeniedError, mayDecideDeleteRequests, spaceCloudOffers } from '@/app/lib/space-room-cloud';
import { subscribeSpacesChanged } from '@/app/lib/spaces-events';
import { testCloudProviderConnection, lookupRecipientPublicKey } from '@/app/lib/cloud-api';
import { ProviderChainSheet, type ProviderChainEntry } from '@/app/components/ProviderChainSheet';
import { roleLabel as roleLabelOf } from '@/app/lib/space-access-notify';
import {
  plaintextSizeFromEncrypted,
  resolveUploadEncryption as resolveUploadEncryptionForSpace,
  spaceContentHash,
  keyFoldersOf,
  uploadersOfMissingKeys,
  type UploadEncryption,
} from '@/app/lib/space-cloud-crypto';
import {
  generateFolderKey,
  plaintextSizeFromFolderEncrypted,
} from '@/app/lib/space-cloud-folder-key';
import { distributeFolderKey, requestSpaceCloudFolderKeys, chaseFolderKeys, FolderKeyMissingError, FOLDER_KEYS_CHANGED_EVENT } from '@/app/lib/space-cloud-folder-key-sync';
import { readSpaceRecords, requestSpaceCloudIndex, SPACE_INDEX_CHANGE_EVENTS, SPACE_INDEX_UNSIGNED_EVENT, type SpaceIndexFileRecord } from '@/app/lib/space-cloud-index-sync';
import { requestRoomRights, ROOM_RIGHTS_CHANGED_EVENT } from '@/app/lib/space-room-rights-sync';
import { requestSpaceFolderProviderSecrets, settleStorageAccess } from '@/app/lib/space-cloud-folder-secret-sync';
import { CAP_MANAGE, defaultTtlDays } from '@/app/lib/space-cloud-delegation';
import { loadUsableDelegation } from '@/app/lib/space-cloud-delegation-cache';
import { distributeDelegation, requestSpaceCloudDelegation, DELEGATIONS_CHANGED_EVENT } from '@/app/lib/space-cloud-delegation-sync';

import { resolvePeerLabel } from "@/app/lib/app-helpers";
import {
  loadFolderSharePolicy, saveFolderSharePolicy, clearFolderSharePolicy,
  type FolderSharePolicy,
} from '@/app/lib/space-cloud-folder-share-policy';
import {
  loadDelegationPolicy, delegationPolicyToSave, saveDelegationPolicy, clearDelegationPolicy,
} from '@/app/lib/space-cloud-delegation-policy';
import { sendCrossOwnerCopy } from '@/app/lib/cross-owner-delivery';
import { setHouseMemberWatch, houseMemberWatchChanged } from '@/app/lib/house-member-watch';
import { getLearnedIdentityKey } from '@/app/lib/learned-identity-keys';
import {
  CloudFolderGalleryView, type GalleryFileItem,
} from '@/app/components/CloudFolderGalleryView';
import RoomCloudRightsSheet from '@/app/components/RoomCloudRightsSheet';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { useSpaceCloudLive } from '@/app/hooks/use-space-cloud-live';
import { useCloudIndexLive } from '@/app/hooks/use-cloud-index-live';
import {
  type CloudFolderMode, resolveFolderMode, saveFolderModeOverride,
} from '@/app/lib/cloud-folder-mode';
import NoticeBox from "./NoticeBox";
import InlineError from "./InlineError";

/** Maximale Verschachtelungs-Tiefe der Haus-Wolke-Ordner — gehalten in
 *  `createSpaceFolder`/`moveSpaceFolder` (index-only, kein Server prüft mehr). */
const MAX_CLOUD_FOLDER_DEPTH = MAX_SPACE_CLOUD_FOLDER_DEPTH;

interface SpaceCloudTabProps {
  spaceId: string;
  spaceName: string;
  actorDeviceId: string;
  signingKey: SigningKey | null;
  canWrite: boolean;
  canDelete: boolean;
  /** 418y: Ist der Aktor der Haus-Gründer? Nur der Gründer kann gültige
   *  Verwalter-Nachweise ausstellen (der Server prüft `founder_id`), darum ist
   *  der „Wer darf verwalten"-Dialog gründer-exklusiv. */
  isFounder?: boolean;
  /** 1226b: Mitglieder-Liste — für den Cross-Owner-Adressat-Picker. */
  // 1101a: `alId` mitführen — der Anzeige-Fallback ist die AL-ID, nie die
  // Geräte-ID (`memberDisplayName` liest sie als letzte lesbare Stufe).
  spaceMembers?: Array<{ deviceId: string; displayName: string; role?: string; alId?: string; memberDevices?: SpaceMember['memberDevices'] }>;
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

/**
 * 2912w: the reason a permanent delete in the house cloud did not happen, in
 * words. Bytes are deleted before records; on a device without the house
 * storage (`purge_secret_missing`) or for a provider without a byte path the
 * folder, file or request simply stays — and the person learns why (P14).
 * `null` = no known reason, the caller keeps its own fallback.
 */
function spaceDeleteErrorText(err: unknown, t: (key: string) => string): string | null {
  const message = err instanceof Error ? err.message : '';
  if (message === 'purge_secret_missing') return t('spaceCloud.purgeNeedsBridge');
  if (message.startsWith('unsupported_provider')) return t('spaceCloud.providerUnsupported');
  return null;
}

export default function SpaceCloudTab({
  spaceId,
  spaceName,
  actorDeviceId,
  signingKey,
  canWrite,
  canDelete,
  isFounder = false,
  spaceMembers = [],
}: SpaceCloudTabProps) {
  const { t } = useTranslation();

  // 524ca: Relay-/Rechte-Fehler in eine ehrliche, alltagsdeutsche Meldung
  // übersetzen (Aras 524bq: keine Zukunfts-Versprechen, klarer Klartext).
  // null = kein Relay-/Rechte-Fehler → Aufrufer nimmt seine Standard-Meldung.
  const relayErrorMessage = useCallback((err: unknown): string | null => {
    if (err instanceof NoStorageProviderError) return t('spaceCloud.noProvider');
    // 7092: the file is here, its folder's key is not.
    if (err instanceof FolderKeyMissingError) return t(err.notForMe ? 'spaceCloud.folderNotShared' : 'spaceCloud.folderKeyPending');
    if (err instanceof NoBridgeOnlineError) return t('spaceCloud.noBridgeOnline');
    if (err instanceof RoomCloudAccessDeniedError) {
      if (err.op === 'upload') return t('spaceCloud.accessDeniedUpload');
      if (err.op === 'delete') return t('spaceCloud.accessDeniedDelete');
      return t('spaceCloud.accessDeniedSee');
    }
    return null;
  }, [t]);

  const { pageRef, pageShown } = usePageShown();
  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: null, name: spaceName }]);
  const [folders, setFolders] = useState<SpaceCloudFolder[]>([]);
  const [files, setFiles] = useState<SpaceCloudFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // 548l: Hinweis zur Cross-Owner-Zustellung (zugestellt / wartet, weil Mitglied
  // offline / Mitglied hat noch keine eigene Wolke) — kein Fehler, eigener Kanal.
  const [crossOwnerNotice, setCrossOwnerNotice] = useState<string | null>(null);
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

  // 524by: „Raum-Wolke-Rechte"-Dialog (Gründer/Verwalter). Pro Raum jedem
  // Mitglied die drei Häkchen sehen/hochladen/löschen setzen.
  const [roomRightsOpen, setRoomRightsOpen] = useState(false);

  // 418y: „Wer darf verwalten"-Dialog (nur Gründer). Toggle pro Rolle → die
  // gewählten Rollen bekommen einen unterschriebenen Verwalter-Nachweis.
  const [delegationOpen, setDelegationOpen] = useState(false);
  const [delegationRoles, setDelegationRoles] = useState<Set<string>>(new Set());
  const [delegationBusy, setDelegationBusy] = useState(false);
  const [delegationError, setDelegationError] = useState<string | null>(null);
  const [delegationNotice, setDelegationNotice] = useState<string | null>(null);

  // 418y: Verwalter-Recht für die zerstörerischen Aktionen (Löschen, Papierkorb,
  // Provider-Kette, Aufbewahrung, Markierungen) — der Gründer/Admin (`canDelete`)
  // ODER ein Mitglied mit gültigem Verwalter-Nachweis (`hasManageGrant`). Das
  // ist die Rolle allein — ob die Geräte der anderen eine Löschung annehmen,
  // sagt `offers` (7102), und ein Knopf steht nur da, wenn beides gilt.
  const effectiveCanDelete = canDelete || hasManageGrant;
  // 7102: a new authorisation, a new founder or another tick in the room rights
  // changes what this device may offer, while the view stays open.
  const [rightsTick, setRightsTick] = useState(0);
  useEffect(() => {
    const again = () => setRightsTick((n) => n + 1);
    const off = subscribeSpacesChanged(again);
    window.addEventListener(ROOM_RIGHTS_CHANGED_EVENT, again);
    return () => { off(); window.removeEventListener(ROOM_RIGHTS_CHANGED_EVENT, again); };
  }, []);
  // Whose decision on a delete request the whole house takes — not every admin.
  const mayDecide = useMemo(() => mayDecideDeleteRequests(spaceId), [spaceId, rightsTick]);
  // 2949r: the storage chain holds the house's provider secrets; only a bridge
  // (founder or holder of a manage grant) may set it — every other device's
  // push is refused by the receivers (`maySendSecrets`), so the editor stays
  // closed for plain writers instead of saving a chain nobody takes.
  const mayEditChain = isFounder || hasManageGrant;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const currentParentId = crumbs[crumbs.length - 1].id;

  // 1226b: Aufräum-Filter (Praxis-Use für Aufbewahrungsfristen).
  const [filterDeletableReady, setFilterDeletableReady] = useState(false);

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
  // 5530lw: the list and its error line stand on the screen — not behind the trash, not gone with the page.
  const showTrashRef = useRef(showTrash);
  showTrashRef.current = showTrash;
  const listShown = useCallback(() => pageShown() && !showTrashRef.current, [pageShown]);
  const [trashFiles, setTrashFiles] = useState<SpaceCloudFile[]>([]);
  // 7102, 7106: what the others' devices take from this one — a button stands
  // only for that. The lists stand in the deps because the offers read the
  // index they show.
  const offers = useMemo(() => spaceCloudOffers(spaceId), [spaceId, rightsTick, folders, files, trashFiles]);
  // Read once per change, not once per row and redraw.
  const fileRecords = useMemo(
    () => new Map(readSpaceRecords<SpaceIndexFileRecord>('file', spaceId).map((r) => [r.id, r])),
    [offers, spaceId],
  );
  const takenFrom = useCallback((what: 'trash' | 'purge' | 'change' | 'untag' | 'roomDelete', fileId: string): boolean => {
    const rec = fileRecords.get(fileId);
    return !!rec && offers[what](rec);
  }, [offers, fileRecords]);
  const mayChange = useCallback((fileId: string) => canWrite && takenFrom('change', fileId), [canWrite, takenFrom]);
  const mayAddHere = canWrite && offers.into(currentParentId);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashError, setTrashError] = useState<string | null>(null);

  // 1243: Versionen-Sheet pro Datei.
  const [versionsTarget, setVersionsTarget] = useState<SpaceCloudFile | null>(null);
  const versionsTargetRef = useRef(versionsTarget);
  versionsTargetRef.current = versionsTarget;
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
    () => spaceMembers.filter((m) => m.deviceId && !memberHasDevice(m, actorDeviceId)),
    [spaceMembers, actorDeviceId],
  );

  // 2802i: a member who is no contact is learned only from a presence snapshot
  // that names this house as the reason. While the house cloud is open, every
  // possible recipient whose key is still missing stands on the watch list.
  useEffect(() => {
    if (!spaceId || recipientOptions.length === 0) return;
    const owner = `space-cloud:${spaceId}`;
    setHouseMemberWatch(owner, () => {
      const out: Record<string, string> = {};
      for (const m of recipientOptions) if (!getLearnedIdentityKey(m.deviceId)) out[m.deviceId] = spaceId;
      return out;
    });
    return () => setHouseMemberWatch(owner, null);
  }, [spaceId, recipientOptions]);

  // 418h: vorkommende Rollen im Haus (für die Freigabe-Auswahl „eine Rolle").
  const availableRoles = useMemo(() => {
    const set = new Set<string>();
    for (const m of spaceMembers) if (m.role) set.add(m.role);
    return Array.from(set);
  }, [spaceMembers]);

  // 418h: Anzeigename einer Rolle — built-in via i18n, Custom-Rolle als Klartext.
  // 2949r: built-in roles translated, a custom role shows its own name — the
  // missing-key fallback turned `trainer` into „Role trainer".
  const roleLabel = useCallback((role: string): string => roleLabelOf(role, (k, v) => t(k, v ?? {}) as string), [t]);

  // 5530lw: a re-read nobody asked for (another member's change, a key that came in) leaves
  // the sentence about a failed upload or download standing; it takes only its own away.
  const loadFailed = useRef(false);
  const reload = useCallback(async (quiet = false) => {
    if (!actorDeviceId || !spaceId) return;
    setLoading(true);
    if (!quiet || loadFailed.current) setError(null);
    loadFailed.current = false;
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
      // 1226b/548f: Pending Lösch-Anfragen aus dem lokalen Haus-Index lesen
      // (client-direkt, kein Server). Nur wer darüber entscheidet, sieht sie (7102).
      if (mayDecide) {
        try {
          setPendingDeleteRequests(listSpaceCloudFileDeleteRequests(spaceId, 'pending'));
        } catch { setPendingDeleteRequests([]); }
      } else {
        setPendingDeleteRequests([]);
      }
    } catch (err) {
      loadFailed.current = true;
      setError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, [actorDeviceId, spaceId, currentParentId, mayDecide, signingKey]);

  const reloadQuiet = useCallback(() => reload(true), [reload]);
  useEffect(() => { setError(null); }, [spaceId, currentParentId]);
  useEffect(() => { void reloadQuiet(); }, [reloadQuiet]);

  const reloadRef = useRef(reloadQuiet);
  useEffect(() => { reloadRef.current = reloadQuiet; }, [reloadQuiet]);

  // 524a A5 / 5729: every house-index change (delete requests too) re-reads the
  // open view; back online, the house line open or the page in front asks the
  // members again (`use-space-cloud-live`).
  useSpaceCloudLive(spaceId, reloadQuiet, !!(spaceId && actorDeviceId && signingKey && getOpeningKey(hausIdentity(spaceId))));
  useEffect(() => {
    if (!spaceId || !actorDeviceId || !signingKey) return;
    const identity = hausIdentity(spaceId);
    // 2952: what comes back is opened with `getOpeningKey` (the seal key on a
    // keystore/passkey device), so that device asks too.
    if (!getOpeningKey(identity)) return;
    // 524a A5: den Haus-Wolke-Metadaten-Index P2P von den Mitgliedern nachfragen
    // (Catch-up beim Öffnen / nach Beitritt). Eintreffende Schnappschüsse mergen
    // per LWW und feuern die Reaktivitäts-Events, die `reload` neu lesen lassen.
    requestSpaceCloudIndex(spaceId);
    // 524bx: die raum-gebundenen Wolke-Rechte (sehen/hochladen/löschen pro Raum,
    // pro Mitglied) P2P nachfragen — gleicher Catch-up wie der Index.
    requestRoomRights(spaceId);
    // 524bw: ist dieses Gerät eine Brücke (delegierter Verwalter), das beim Setzen
    // offline war/neu installiert wurde, das Haus-Anbieter-Geheimnis beim Gründer
    // nachfragen (Offline-Catch-up). Der Gründer gated die Antwort.
    void requestSpaceFolderProviderSecrets(spaceId);
    // 2949r/7107: on a founder device, whoever no longer may hold the storage
    // access is told to drop it, and every device that may gets it (no-op elsewhere).
    void settleStorageAccess(spaceId);
    // Ordner- + Namens-Schlüssel P2P bei den Verteilern (Gründer/Admins)
    // nachfragen — falls der Live-Push (Haus-Sync) während einer Offline-Phase
    // verpasst wurde oder nach Neuinstallation der lokale Cache leer ist. Die
    // Antworten treffen als normale Schlüssel-Nachrichten ein; das
    // FOLDER_KEYS_CHANGED_EVENT lädt die Ansicht dann neu (Namen erscheinen
    // entschlüsselt). KEIN Server-Abruf — die frühere Server-Blob-Ablage ist
    // ausgebaut (eiserne Regel).
    void requestSpaceCloudFolderKeys(spaceId);
    const onKeysChanged = () => { void reloadRef.current(); };
    window.addEventListener(FOLDER_KEYS_CHANGED_EVENT, onKeysChanged);
    return () => { window.removeEventListener(FOLDER_KEYS_CHANGED_EVENT, onKeysChanged); };
  }, [spaceId, actorDeviceId, signingKey]);

  // 7092: while a listed file's folder key is missing here, keep asking for it.
  const filesRef = useRef(files);
  useEffect(() => { filesRef.current = files; }, [files]);
  const keysNeeded = useMemo(
    () => Array.from(new Set(files.filter((f) => f.folder_key_id).map((f) => `${f.folder_key_id}|${f.created_by_device_id}`))).sort().join(','),
    [files],
  );
  useEffect(() => {
    if (!spaceId || !currentParentId || !keysNeeded || !getOpeningKey(hausIdentity(spaceId))) return;
    return chaseFolderKeys(spaceId, keyFoldersOf(spaceId, currentParentId), () => uploadersOfMissingKeys(spaceId, filesRef.current));
  }, [spaceId, currentParentId, keysNeeded]);

  // 7102: whoever gains the right to decide while the view is open gets the open
  // requests now — they were not sent to this device before; losing it drops them.
  const couldDecide = useRef(mayDecide);
  useEffect(() => {
    if (couldDecide.current === mayDecide) return;
    couldDecide.current = mayDecide;
    requestSpaceCloudIndex(spaceId);
  }, [spaceId, mayDecide]);

  // A change this device could not sign stays local (the members drop it) —
  // say so instead of looking shared.
  useEffect(() => {
    const onUnsigned = (e: Event) => {
      const detail = (e as CustomEvent<{ spaceId?: string }>).detail;
      if (detail?.spaceId === spaceId) setError(t('spaceCloud.unsignedLocalOnly'));
    };
    window.addEventListener(SPACE_INDEX_UNSIGNED_EVENT, onUnsigned);
    return () => { window.removeEventListener(SPACE_INDEX_UNSIGNED_EVENT, onUnsigned); };
  }, [spaceId, t]);

  // 418y: Delegierter fragt seinen Verwalter-Nachweis beim Raum-Öffnen P2P beim
  // Gründer nach (Catch-up nach Offline/Neuinstallation — der Gründer stellt
  // einen frischen Grant aus, wenn der Merker es erlaubt) und prüft lokal, ob
  // ein gültiger im Cache liegt → schaltet die Verwalter-Knöpfe frei. Trifft
  // der Grant asynchron ein, feuert DELEGATIONS_CHANGED_EVENT die Neuprüfung.
  // Der Gründer hat keinen eigenen Nachweis (er darf immer) → bleibt false und
  // nutzt canDelete.
  useEffect(() => {
    if (!spaceId || !actorDeviceId || !signingKey) return;
    let cancelled = false;
    const checkGrant = async () => {
      const grant = await loadUsableDelegation(spaceId, actorDeviceId, CAP_MANAGE);
      if (!cancelled) setHasManageGrant(!!grant);
    };
    void requestSpaceCloudDelegation(spaceId);
    void checkGrant();
    const onDelegationsChanged = () => { void checkGrant(); };
    window.addEventListener(DELEGATIONS_CHANGED_EVENT, onDelegationsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(DELEGATIONS_CHANGED_EVENT, onDelegationsChanged);
    };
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
    // 6916: renewed from the newest choice, a refused write included — else a
    // role taken away on a full store would get fresh proofs. A role only the
    // refused write names gets none yet.
    const policy = delegationPolicyToSave(spaceId);
    if (!policy || policy.roles.length === 0) return;
    const storedRoles = loadDelegationPolicy(spaceId)?.roles ?? [];
    const identity = hausIdentity(spaceId);
    if (!identity?.publicKeyJwk) return;
    const founderPublicKeyJwk = identity.publicKeyJwk;
    const targets = spaceMembers
      .filter((m) => m.role && policy.roles.includes(m.role) && storedRoles.includes(m.role) && m.deviceId && m.deviceId !== actorDeviceId)
      .map((m) => m.deviceId);
    // Devices that left the house or lost the role come off the list right away
    // (the secret and relay gates also check membership and role on every read;
    // this keeps the founder's note itself honest).
    const stillIssued = policy.issuedDeviceIds.filter((id) => targets.includes(id));
    if (stillIssued.length !== policy.issuedDeviceIds.length) {
      saveDelegationPolicy(spaceId, { ...policy, issuedDeviceIds: stillIssued });
      void settleStorageAccess(spaceId);
    }
    if (targets.length === 0) return;
    const RENEW_THRESHOLD_MS = 7 * 86_400_000;
    const issued = new Set(stillIssued);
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
          expiresAt: Date.now() + defaultTtlDays() * 86_400_000,
        });
        void settleStorageAccess(spaceId);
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


  const openFolder = useCallback((folder: SpaceCloudFolder) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  }, []);

  const navigateToCrumb = useCallback((index: number) => {
    setCrumbs((prev) => prev.slice(0, index + 1));
  }, []);

  // Names of folders and files live in the house cloud INDEX, which only
  // travels end-to-end encrypted in the house sync (A6b) — no server and no
  // storage provider sees them. The former name key (418m, minted and sent to
  // every member before each create/rename/upload) protected a server copy
  // that no longer exists; old `enc:` names stay readable with the keys the
  // devices already hold.

  const handleCreateFolder = useCallback(async () => {
    const name = createName.trim();
    if (!name || !signingKey) return;
    setBusy('create');
    setDialogError(null);
    try {
      await createSpaceFolder(signingKey, actorDeviceId, spaceId, name, currentParentId);
      setCreateDialogOpen(false);
      setCreateName('');
      await reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'create_failed';
      setDialogError(msg.includes('max_depth_exceeded') ? t('spaceCloud.maxDepthExceeded', { max: MAX_CLOUD_FOLDER_DEPTH }) : msg);
    } finally {
      setBusy(null);
    }
  }, [createName, signingKey, actorDeviceId, spaceId, currentParentId, reload, t]);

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
    // 2802i: ask again — the member may have opened the house since.
    houseMemberWatchChanged();
    setPickRecipientOpen(true);
  }, [currentParentId, t]);
  const handleRecipientPicked = useCallback((member: { deviceId: string; displayName: string }) => {
    setPickRecipientOpen(false);
    setPendingRecipient(member);
    fileInputRef.current?.click();
  }, []);

  // 418g: Wahl des Verschlüsselungs-Pfads für einen Upload in `folderId`.
  // Die Entscheidung selbst steht in `space-cloud-crypto.ts` — sie ist reine
  // Rechnerei und gehört nicht in eine Komponente (1257ae: hier war sie für
  // keinen Test erreichbar). Hier bleibt nur, was aus der Ansicht kommt.
  const resolveUploadEncryption = useCallback((
    plaintext: ArrayBuffer,
    folderId: string,
    fileId: string,
  ): Promise<UploadEncryption> => resolveUploadEncryptionForSpace({
    spaceId,
    folderId,
    // 2957 D2: the body is bound to its file record (AES-GCM AAD).
    fileId,
    plaintext,
    founderDeviceId: actorDeviceId,
    recipientDeviceIds: spaceMembers.map((m) => m.deviceId),
    canDistribute: !!signingKey,
  }), [spaceId, signingKey, actorDeviceId, spaceMembers]);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !signingKey || !currentParentId) return;
    const recipient = pendingRecipient; // Snapshot — Reset gleich nach Abgreifen.
    setPendingRecipient(null);
    setBusy('upload');
    setError(null);
    let inHouse = false; // the house holds the file; what fails from here on is the copy
    try {
      setCrossOwnerNotice(null);
      // ── Haus-Wolke-Upload — die Haus behält IHRE Kopie (Standard-Pfad, client-
      // direkt, 418g-Verschlüsselung). Bei „An ein Mitglied senden" wandert
      // ZUSÄTZLICH eine eigene Kopie P2P in die EIGENE Wolke des Mitglieds
      // (Option A, 548l) — nichts davon läuft über den Server.
      const upload = await getSpaceUploadUrl(signingKey, actorDeviceId, spaceId, currentParentId);
      const plaintext = await file.arrayBuffer();
      const mimeType = file.type || 'application/octet-stream';
      const enc = await resolveUploadEncryption(plaintext, currentParentId, upload.file_id);
      const candidates = upload.candidates && upload.candidates.length
        ? upload.candidates
        : [{
            position: 0,
            provider: upload.storage_provider,
            storage_key: upload.storage_key,
            upload_url: upload.upload_url,
          }];
      const result = await uploadBlobToSpaceChain(
        candidates, enc.body, 'application/octet-stream',
        // 524bv: Direkt-Transfer auf Brücken-Geräten (Gerät→Speicher ohne Proxy).
        { spaceId, folderId: currentParentId },
      );
      await commitSpaceFile(signingKey, actorDeviceId, spaceId, {
        file_id: upload.file_id,
        folder_id: currentParentId,
        name: file.name,
        mime_type: mimeType,
        size_bytes: enc.body.size,
        storage_key: result.storage_key,
        mls_epoch: enc.mlsEpoch,
        folder_key_id: enc.folderKeyId,
        // 3642af: binds this body to the signed record.
        content_hash: await spaceContentHash(plaintext),
        storage_provider: result.provider,
      });
      inHouse = true;
      // ── Cross-Owner-Kopie P2P an das Mitglied (Option A, 548l) ───────
      if (recipient) {
        const recipientInfo = await lookupRecipientPublicKey(recipient.deviceId);
        const outcome = await sendCrossOwnerCopy({
          recipientDeviceId: recipient.deviceId,
          recipientName: recipient.displayName,
          recipientPublicKeyJwk: recipientInfo.public_key_jwk,
          spaceId,
          spaceName,
          sourceSpaceFileId: upload.file_id,
          // 4350g: a sister device of mine finds the file in this folder to rebuild the copy.
          sourceFolderId: currentParentId ?? undefined,
          fileName: file.name,
          mimeType,
          plaintext,
        });
        if (outcome === 'sent') {
          setCrossOwnerNotice(t('spaceCloud.crossOwnerSent', { name: recipient.displayName }));
        } else if (outcome === 'no_cloud') {
          setCrossOwnerNotice(t('spaceCloud.crossOwnerNoCloud', { name: recipient.displayName }));
        } else {
          setCrossOwnerNotice(t('spaceCloud.crossOwnerQueued', { name: recipient.displayName }));
        }
      }
      await reload();
    } catch (err) {
      // 374-A: Schlüssel des Mitglieds noch nicht gelernt — beide waren nie
      // gleichzeitig online. Klare Ansage statt Roh-Fehlercode.
      const code = err instanceof Error ? err.message : '';
      const reason = relayErrorMessage(err)
        ?? (code === 'cross_owner_recipient_key_not_learned' ? t('spaceCloud.crossOwnerKeyNotLearned')
          : code === 'cross_owner_file_too_large' ? t('spaceCloud.crossOwnerTooLarge')
            : code === 'cross_owner_outbox_full' ? t('spaceCloud.crossOwnerOutboxFull', { name: recipient?.displayName ?? '' })
              : null);
      const what = inHouse && recipient
        ? t('spaceCloud.copyNotSent', { file: file.name, name: recipient.displayName })
        : t('spaceCloud.notUploaded', { file: file.name });
      if (listShown()) setError(reason ?? what);
      else tellFileFailure(what, reason);
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, spaceName, currentParentId, reload, pendingRecipient, resolveUploadEncryption, relayErrorMessage, listShown, t]);

  // 418x/418ac: Delegierte hängen ihren gecachten Verwalter-Nachweis (CAP_MANAGE)
  // an die zerstörerischen Aufrufe (Löschen/Wiederherstellen/Provider-Kette/
  // Aufbewahrung/Markierungen/endgültig löschen/Version wiederherstellen/Lösch-
  // Antrag entscheiden). Der Gründer cacht keinen Grant für sich selbst → null.
  // Kein Server prüft den Grant (1320); `loadUsableDelegation` prüft ihn lokal
  // gegen den Gründer, bevor er einen Knopf freischaltet.
  const loadManageGrant = useCallback(async () => {
    if (!actorDeviceId || !spaceId) return null;
    return await loadUsableDelegation(spaceId, actorDeviceId, CAP_MANAGE);
  }, [actorDeviceId, spaceId]);

  // 1226b: Lösch-Kennzeichen-Setzen pro Haus-Wolke-Datei.
  const [deletableAfterTarget, setDeletableAfterTarget] = useState<SpaceCloudFile | null>(null);
  const [deletableAfterValue, setDeletableAfterValue] = useState('');
  // 6877: the date comes in as an argument — the state still holds the old one in the tap that clears it.
  const handleSubmitDeletableAfter = useCallback(async (date: string | null) => {
    if (!deletableAfterTarget || !signingKey) return;
    setBusy('deletable-after');
    setDialogError(null);
    try {
      await setSpaceFileDeletableAfter(
        signingKey, actorDeviceId, spaceId, deletableAfterTarget.id, date?.trim() || null,
        await loadManageGrant(),
      );
      setDeletableAfterTarget(null);
      setDeletableAfterValue('');
      await reload();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'set_deletable_after_failed');
    } finally {
      setBusy(null);
    }
  }, [deletableAfterTarget, signingKey, actorDeviceId, spaceId, reload, loadManageGrant]);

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
      const enc = await resolveUploadEncryption(plaintext, versionsTarget.folder_id, versionsTarget.id);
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
        // 524bv: Direkt-Transfer auf Brücken-Geräten (Gerät→Speicher ohne Proxy).
        { spaceId, folderId: versionsTarget.folder_id },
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
        content_hash: await spaceContentHash(plaintext),
      });
      // Closed (or another file's) meanwhile: the sheet stays as the person left it.
      if (versionsTargetRef.current?.id === updated.id) {
        setVersionsTarget(updated);
        await refreshSpaceVersions();
      }
      await reload();
    } catch (err) {
      // 5530lw: the sheet of this file says it while it is open, one toast once it is not.
      const what = t('spaceCloud.notUploaded', { file: file.name });
      const reason = relayErrorMessage(err);
      if (pageShown() && versionsTargetRef.current?.id === versionsTarget.id) setVersionsError(reason ?? what);
      else tellFileFailure(what, reason);
    } finally {
      setVersionsBusy(false);
    }
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, t, refreshSpaceVersions, reload, resolveUploadEncryption, relayErrorMessage, pageShown]);

  const handleRestoreSpaceVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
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
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, refreshSpaceVersions, reload, loadManageGrant]);

  const handleDeleteSpaceVersion = useCallback(async (versionId: string) => {
    if (!signingKey || !versionsTarget || !canWrite) return;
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
  }, [signingKey, actorDeviceId, spaceId, versionsTarget, canWrite, refreshSpaceVersions, loadManageGrant]);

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

  // 1226b: Lösch-Anfrage-Decide (`mayDecide`).
  const [decideTarget, setDecideTarget] = useState<SpaceCloudFileDeleteRequest | null>(null);
  const [decideReason, setDecideReason] = useState('');
  // 6878: who asked — and who reads the reason written here.
  const decideName = decideTarget
    ? resolvePeerLabel(decideTarget.requested_by_device_id, spaceMembers.find((m) => memberHasDevice(m, decideTarget.requested_by_device_id))?.displayName)
    : '';
  const handleDecide = useCallback(async (decision: 'accept' | 'reject') => {
    if (!decideTarget || !mayDecideDeleteRequests(spaceId)) return;
    setBusy('decide');
    setDialogError(null);
    try {
      // 548f: Entscheidung client-direkt — Status-Update + (bei accept) Löschung
      // der Haus-Kopie wandern über die Haus-Sync, kein Server.
      await decideSpaceCloudFileDeleteRequest(
        actorDeviceId, spaceId, decideTarget.id, decision, decideReason.trim(),
      );
      setDecideTarget(null);
      setDecideReason('');
      await reload();
    } catch (err) {
      setDialogError(spaceDeleteErrorText(err, t) ?? (err instanceof Error ? err.message : 'decide_failed'));
    } finally {
      setBusy(null);
    }
  }, [decideTarget, decideReason, actorDeviceId, spaceId, reload, t]);

  // 6803: an error of an open dialog stands IN the dialog. The screen's own
  // message area lies behind the overlay, and every sync reload clears it — the
  // person pressed the button and saw nothing. Closed before the answer came:
  // the message area shows it.
  const dialogOpen = createDialogOpen || renameTarget != null || deletableAfterTarget != null || decideTarget != null;
  useEffect(() => { setDialogError(null); }, [createDialogOpen, renameTarget, deletableAfterTarget, decideTarget]);
  const shownError = error ?? (dialogOpen ? null : dialogError);
  const dialogErrorView = (
    <LiveRegion tone="assertive">
      {dialogError && <InlineError className="mt-3">{dialogError}</InlineError>}
    </LiveRegion>
  );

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
    // 4350g: the transport and the decryption are one lib function now
    // (`loadSpaceFilePlain`), shared with a sister device that rebuilds a
    // cross-owner copy from this file.
    const plain = await loadSpaceFilePlain(spaceId, file);
    // 3642af: a body from before the content hash is bound to its record on
    // this first read — by a device that may write here, so the other members
    // take the signed record.
    if (!file.content_hash && mayChange(file.id)) {
      recordSpaceFileContentHash(file.id, file.storage_key, await spaceContentHash(await plain.arrayBuffer()));
    }
    return plain;
  }, [spaceId, signingKey, mayChange]);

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
      const what = t('spaceCloud.notDownloaded', { file: file.name });
      const reason = relayErrorMessage(err);
      if (listShown()) setError(reason ?? what);
      else tellFileFailure(what, reason);
    } finally {
      setBusy(null);
    }
  }, [loadSpaceFileBlob, relayErrorMessage, listShown, t]);

  const handleRename = useCallback(async () => {
    if (!renameTarget || !signingKey) return;
    const newName = renameName.trim();
    if (!newName) return;
    setBusy('rename');
    setDialogError(null);
    try {
      if (renameTarget.kind === 'folder') {
        await renameSpaceFolder(signingKey, actorDeviceId, spaceId, renameTarget.id, newName);
      }
      setRenameTarget(null);
      setRenameName('');
      await reload();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'rename_failed');
    } finally {
      setBusy(null);
    }
  }, [renameTarget, renameName, signingKey, actorDeviceId, spaceId, reload]);

  // Löschen: founder/admin dürfen alles; andere Rollen dürfen nur eigene
  // Einträge entfernen, im Ordner eines Raums mit dem Häkchen „löschen" jede
  // Datei (7106) — und nur, was die Geräte der anderen auch annehmen (7102).
  const canDeleteEntry = useCallback((entry: Pick<ListEntry, 'kind' | 'id' | 'createdBy'>): boolean => {
    // 418y: Gründer/Admin ODER Delegierter; sonst nur Eigenes.
    const byRole = effectiveCanDelete || (canWrite && isSameSpacePerson(spaceMembers, actorDeviceId, entry.createdBy));
    if (entry.kind === 'folder') return byRole && offers.folder(entry.id);
    return (byRole || takenFrom('roomDelete', entry.id)) && takenFrom('trash', entry.id);
  }, [effectiveCanDelete, canWrite, spaceMembers, actorDeviceId, offers, takenFrom]);
  // Who may take a file back: the role, or the tick „löschen" of its room (7106).
  const mayRestore = useCallback(
    (fileId: string) => (effectiveCanDelete || takenFrom('roomDelete', fileId)) && takenFrom('trash', fileId),
    [effectiveCanDelete, takenFrom],
  );
  // The trash is shown to a plain member only for the files they can take back.
  const mayOpenTrash = useMemo(
    () => effectiveCanDelete || [...fileRecords.values()].some((r) => !!r.deletedAt && mayRestore(r.id)),
    [effectiveCanDelete, fileRecords, mayRestore],
  );
  const shownTrash = useMemo(
    () => (effectiveCanDelete ? trashFiles : trashFiles.filter((f) => mayRestore(f.id))),
    [effectiveCanDelete, trashFiles, mayRestore],
  );
  const purgeable = useMemo(
    () => new Set(effectiveCanDelete ? trashFiles.filter((f) => takenFrom('purge', f.id)).map((f) => f.id) : []),
    [effectiveCanDelete, trashFiles, takenFrom],
  );

  // 1224b: Provider-Chain laden + speichern. Schreibrecht ist die Voraussetzung.
  const openChainSheet = useCallback(async (folderId: string, name: string) => {
    if (!mayEditChain) return;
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
  }, [mayEditChain, actorDeviceId, spaceId, t]);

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
      setChainError(err instanceof Error && !(err instanceof SpaceProviderSecretStoreError)
        ? err.message : t('cloud.providers.saveFailed'));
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
      let result = { delivered: [] as string[], skippedNoKey: [] as string[], failed: [] as string[] };
      let keyId = previousPolicy?.keyId ?? '';
      if (needsDistribution) {
        const folderKey = generateFolderKey();
        result = await distributeFolderKey({
          spaceId,
          folderId: shareTarget.id,
          folderKey,
          recipientDeviceIds,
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
      // Rückmeldung: zugestellt + (ggf.) wer noch nicht erreichbar war — ohne
      // gelernten Schlüssel ODER weil die Zustellung scheiterte (beide holen
      // per Catch-up nach).
      const unreachedShare = [...result.skippedNoKey, ...result.failed];
      if (unreachedShare.length > 0) {
        // 1187: der Roster-Name kann leer sein oder die Geräte-Kennung
        // tragen — dieser Text geht an den Menschen. Kaskade bis AL-ID.
        const names = unreachedShare
          .map((id) => resolvePeerLabel(id, spaceMembers.find(m => memberHasDevice(m, id))?.displayName))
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
    const policy = delegationPolicyToSave(spaceId);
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
    const identity = hausIdentity(spaceId);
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
        void settleStorageAccess(spaceId); // 7107: every device of the former managers gives the storage access back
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
        void settleStorageAccess(spaceId);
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
        expiresAt: Date.now() + defaultTtlDays() * 86_400_000,
      });
      void settleStorageAccess(spaceId); // 7107: to every device of the managers, away from the former ones
      renewRef.current = spaceId; // frisch verteilt → diese Sitzung nicht erneut
      const unreachedDelegation = [...result.skippedNoKey, ...result.failed];
      if (unreachedDelegation.length > 0) {
        // 1187: der Roster-Name kann leer sein oder die Geräte-Kennung
        // tragen — dieser Text geht an den Menschen. Kaskade bis AL-ID.
        const names = unreachedDelegation
          .map((id) => resolvePeerLabel(id, spaceMembers.find(m => memberHasDevice(m, id))?.displayName))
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

  // The open "really delete?" question; the handlers below run for real only
  // with `confirmed`, which only the dialog passes.
  const [deleteAsk, setDeleteAsk] = useState<
    | { kind: 'purge'; file: SpaceCloudFile }
    | { kind: 'emptyTrash' }
    | { kind: 'delete'; entry: ListEntry }
    | null
  >(null);

  const handleDelete = useCallback(async (entry: ListEntry, confirmed = false) => {
    if (!signingKey) return;
    if (!canDeleteEntry(entry)) return;
    if (!confirmed) { setDeleteAsk({ kind: 'delete', entry }); return; }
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
      // 2912w: a folder whose files could not all be deleted stays in part.
      await reload().catch(() => {});
      setError(spaceDeleteErrorText(err, t) ?? (err instanceof Error ? err.message : 'delete_failed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reload, canDeleteEntry, loadManageGrant, t]);

  // ── 1242: Papierkorb-Aktionen ───────────────────────────────────────────
  const reloadTrash = useCallback(async (quiet = false) => {
    if (!actorDeviceId || !signingKey) return;
    if (!quiet) {
      setTrashLoading(true);
      setTrashError(null);
    }
    try {
      const list = await listSpaceTrashFiles(signingKey, actorDeviceId, spaceId);
      setTrashFiles(list);
    } catch (err) {
      if (!quiet) setTrashError(err instanceof Error ? err.message : 'load_failed');
    } finally {
      if (!quiet) setTrashLoading(false);
    }
  }, [signingKey, actorDeviceId, spaceId]);

  useEffect(() => {
    if (showTrash) void reloadTrash();
  }, [showTrash, reloadTrash]);
  // 7093: the open Papierkorb follows the house index too, not only the open folder.
  useCloudIndexLive(() => { if (showTrash) void reloadTrash(true); }, SPACE_INDEX_CHANGE_EVENTS);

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

  const handleSpacePurge = useCallback(async (file: SpaceCloudFile, confirmed = false) => {
    if (!signingKey) return;
    if (!confirmed) { setDeleteAsk({ kind: 'purge', file }); return; }
    setBusy(`purge-${file.id}`);
    try {
      await purgeSpaceFile(signingKey, actorDeviceId, spaceId, file.id, await loadManageGrant());
      await reloadTrash();
    } catch (err) {
      setTrashError(spaceDeleteErrorText(err, t) ?? t('spaceCloud.trash.purgeFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reloadTrash, t, loadManageGrant]);

  const handleSpaceEmptyTrash = useCallback(async (confirmed = false) => {
    if (!signingKey) return;
    if (!confirmed) { setDeleteAsk({ kind: 'emptyTrash' }); return; }
    setBusy('empty-trash');
    try {
      const result = await emptySpaceTrash(signingKey, actorDeviceId, spaceId, await loadManageGrant(), purgeable);
      await reloadTrash();
      setTrashError(t('spaceCloud.trash.emptyAllResult', { count: result.purged }));
    } catch {
      setTrashError(t('spaceCloud.trash.emptyAllFailed'));
    } finally {
      setBusy(null);
    }
  }, [signingKey, actorDeviceId, spaceId, reloadTrash, t, loadManageGrant, purgeable]);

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

  // 270b (Befund 1): Datei-Menü-Einträge, geteilt zwischen Listen- und Galerie-
  // Modus. Vorher hingen alle Datei-Aktionen nur am Listen-Eintrag — beim
  // Umschalten auf Galerie/Video-Galerie verlor der Nutzer still alle Aktionen.
  // Rollen- und Raum-Gating (mayChange, canDeleteEntry) gilt so für beide.
  const fileMenuActions = useCallback((file: SpaceCloudFile): AppMenuAction[] => {
    const pendingId = pendingByFileId.get(file.id)?.id;
    const allowedDelete = canDeleteEntry({ kind: 'file', id: file.id, createdBy: file.created_by_device_id });
    return [
      { id: 'download', label: t('spaceCloud.download'), icon: Download, onClick: () => void handleDownload(file) },
      ...(mayChange(file.id)
        ? [
            {
              id: 'deletable-after',
              label: t('spaceCloud.setDeletableAfter'),
              icon: Clock,
              onClick: () => { setDeletableAfterTarget(file); setDeletableAfterValue(file.deletable_after ?? ''); },
            },
            { id: 'versions', label: t('cloud.versions.menu'), icon: History, onClick: () => void openVersionsSheet(file) },
            { id: 'tags', label: t('cloud.tags.menu'), icon: TagIcon, onClick: () => { setTagsTarget(file); setTagsError(null); } },
          ]
        : []),
      ...(mayDecide && pendingId
        ? [{
            id: 'decide-request',
            label: t('spaceCloud.deleteRequestDecideTitle'),
            icon: AlertTriangle,
            warning: true,
            onClick: () => openDecideForFile(pendingId),
          }]
        : []),
      ...(allowedDelete
        ? [{
            id: 'delete',
            label: t('spaceCloud.delete'),
            icon: Trash2,
            danger: true,
            separatorBefore: true,
            onClick: () => void handleDelete({ kind: 'file', id: file.id, name: file.name, createdBy: file.created_by_device_id }),
          }]
        : []),
    ];
  }, [pendingByFileId, mayDecide, canDeleteEntry, mayChange, handleDownload, openVersionsSheet, openDecideForFile, handleDelete, t]);

  // Vollständiges Mehr-Menü (Trigger + Inhalt) pro Datei — für die Galerie-Tiles.
  // Sichtbar nur, wenn es überhaupt eine Aktion gibt (mirror der Listen-Logik).
  const renderFileMenu = useCallback((file: SpaceCloudFile): ReactNode => {
    const actions = fileMenuActions(file);
    if (actions.length < 2) return null; // the download alone is the tile itself
    return (
      <AppMenu
        actions={actions}
        trigger={<AppMenuDotsButton size={16} label={t('spaceCloud.entryMenu', { name: file.name })} />}
      />
    );
  }, [fileMenuActions, t]);

  return (
    <div ref={pageRef} className="space-y-3">
      {/* 5201cy: in a folder the path needs 14rem beside the buttons; where that
          is not there (a phone, a narrow column) the buttons go under it — else
          it was cut to „P… › Hau" and nobody read which folder was open. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Pfadleiste (0.1.40) — dieselbe Kette wie in der Nutzer-Wolke, jetzt
            derselbe Baustein: er kürzt bei Enge, statt waagerecht zu schieben. */}
        <Breadcrumb
          items={crumbs.map((c) => ({ id: c.id ?? 'root', label: c.name }))}
          onNavigate={(i) => navigateToCrumb(i)}
          ariaLabel={t('spaceCloud.breadcrumbAria')}
          className={cn('flex-1', crumbs.length > 1 && 'min-w-[min(14rem,100%)]')}
        />
        {/* 5201do: a founder in a folder has seven buttons (344 px) — on a narrow
            phone they wrap inside the page margin instead of running over it. */}
        <div className="flex flex-wrap items-center justify-end gap-2 max-w-full ms-auto">
          {/* 418y: „Wer darf verwalten" — nur der Gründer kann gültige
              Verwalter-Nachweise ausstellen. */}
          {isFounder && (
            <button
              type="button"
              onClick={openDelegationDialog}
              aria-label={t('spaceCloud.delegation.menu')}
              title={t('spaceCloud.delegation.menu')}
              className="p-2 rounded-full text-fg-muted hover:text-fg hover:bg-fg/10 transition-colors focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <ShieldCheck size={18} aria-hidden="true" />
            </button>
          )}
          {/* 524by: „Raum-Wolke-Rechte" — Gründer/Verwalter setzt pro Raum, pro
              Mitglied die Häkchen sehen/hochladen/löschen. */}
          {(isFounder || effectiveCanDelete) && (
            <button
              type="button"
              onClick={() => setRoomRightsOpen(true)}
              aria-label={t('spaceCloud.roomRights.menu')}
              title={t('spaceCloud.roomRights.menu')}
              className="p-2 rounded-full text-fg-muted hover:text-fg hover:bg-fg/10 transition-colors focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <FolderLock size={18} aria-hidden="true" />
            </button>
          )}
          {/* 1226b: Aufräum-Filter. */}
          {/* Eingeschaltet trägt der Filter seine Bedeutung weich (0.1.7),
              ausgeschaltet ist er leise — beides aus dem Knopf-Baustein. */}
          <Button
            variant={filterDeletableReady ? 'soft' : 'ghost'}
            tone="warning"
            size="icon"
            onClick={() => setFilterDeletableReady((v) => !v)}
            aria-pressed={filterDeletableReady}
          >
            <span className="sr-only">{filterDeletableReady ? t('spaceCloud.filterDeletableReadyOff') : t('spaceCloud.filterDeletableReady')}</span>
            <Filter size={18} aria-hidden="true" />
          </Button>
          {/* 1228a (Card 10.6): Anzeige-Modus pro Ordner. */}
          {currentParentId !== null && (
            <div role="group" aria-label={t('cloud.gallery.modePickerAria')} className="flex items-center bg-surface rounded-full p-0.5">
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
          {mayAddHere && (
            <AppMenu
              sideOffset={8}
              trigger={
                <Button
                  variant="primary"
                  size="icon"
                >
                  <span className="sr-only">{t('spaceCloud.newEntry')}</span>
                  <Plus size={18} aria-hidden="true" />
                </Button>
              }
              actions={[
                {
                  id: 'new-folder',
                  label: t('spaceCloud.newFolder'),
                  icon: FolderPlus,
                  onClick: () => { setCreateName(''); setCreateDialogOpen(true); },
                },
                {
                  id: 'upload',
                  label: t('spaceCloud.uploadFile'),
                  icon: Upload,
                  disabled: !currentParentId,
                  onClick: handleUploadClick,
                },
                // 1226b: Cross-Owner-Upload (Adressat-Picker → Datei-Auswahl).
                ...(recipientOptions.length > 0
                  ? [{
                      id: 'send-to-member',
                      label: t('spaceCloud.sendToMember'),
                      icon: Send,
                      disabled: !currentParentId,
                      onClick: handleSendToMemberClick,
                    }]
                  : []),
              ]}
            />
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
        <div className={`${SCREEN_EDGE} py-2 border-b border-line`}>
          {/* Suchform des Eingabefelds (0.1.37) — Lupe und Leeren-Kreuz gehören
              dem Baustein; das Kreuz hielt hier vorher nur 32 px. */}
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

      {/* 1242: Papierkorb-Ansicht. Ersetzt den normalen Listen-Render
          komplett — Zurück-Knopf + „Alles endgültig löschen" + Trash-Liste. */}
      {showTrash && (
        <>
          <div className="flex items-center justify-between gap-3 mb-2">
            <button
              type="button"
              onClick={() => setShowTrash(false)}
              aria-label={t('common.back')}
              data-device-back
              className="flex items-center gap-2 px-3 py-2 text-sm text-fg-muted hover:bg-fg/10 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
            >
              <ArrowLeft className="rtl-mirror" size={16} aria-hidden="true" />
              <span>{spaceName}</span>
            </button>
            {effectiveCanDelete && (trashFiles.length === 0 || purgeable.size > 0) && (
              <Button
                variant="soft"
                tone="danger"
                size="sm"
                onClick={() => void handleSpaceEmptyTrash()}
                disabled={busy === 'empty-trash' || trashFiles.length === 0}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{t('spaceCloud.trash.emptyAll')}</span>
              </Button>
            )}
          </div>
          <div className="mb-3 px-1">
            <h2 className="text-base font-semibold text-fg flex items-center gap-2">
              <Trash2 size={16} className="text-fg-muted" aria-hidden="true" />
              {t('spaceCloud.trash.title')}
            </h2>
            <p className="text-xs text-fg-muted mt-1">{t('spaceCloud.trash.intro')}</p>
          </div>
          {!mayOpenTrash && (
            <p className="text-xs text-fg-muted px-1 py-2">{t('spaceCloud.trash.noAccess')}</p>
          )}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
          {trashError && (
            <div className="mb-3 flex items-start justify-between gap-2">
              <InlineError className="flex-1">{trashError}</InlineError>
              <button
                onClick={() => setTrashError(null)}
                aria-label={t('common.close')}
                className="p-1 -m-1 hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          </LiveRegion>
          {trashLoading && (
            <div className="flex items-center justify-center py-6 gap-2 text-fg-muted text-sm">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>{t('spaceCloud.trash.loading')}</span>
            </div>
          )}
          {!trashLoading && shownTrash.length === 0 && (
            <p className="text-center text-fg-muted py-6 text-sm">{t('spaceCloud.trash.empty')}</p>
          )}
          {!trashLoading && shownTrash.length > 0 && (
            <ul aria-label={t('spaceCloud.trash.listAria')} className="space-y-1">
              {shownTrash.map((file) => (
                <li
                  key={`trash-${file.id}`}
                  className="flex items-center gap-3 p-3 rounded-lg bg-surface hover:bg-surface min-h-[56px]"
                >
                  <FileText size={20} className="text-fg-muted shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-fg text-sm">{file.name}</div>
                    <div className="text-xs text-fg-muted space-y-0.5">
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
                      `effectiveCanDelete`, jede nur, wenn die anderen sie
                      annehmen (7102). Zurückholen darf auch, wer im Raum
                      das Häkchen „löschen" hat (7106). */}
                  {mayRestore(file.id) && (
                    /* Wiederherstellen ist die harmlose Neben-Aktion neben dem
                       endgültigen Löschen — grauer Standard-Knopf (0.1.7),
                       kein Palette-Ton. */
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleSpaceRestore(file)}
                      disabled={busy === `restore-${file.id}`}
                      aria-label={t('spaceCloud.trash.restoreAria', { name: file.name })}
                      className="min-w-[44px]"
                    >
                      <Undo2 size={14} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('spaceCloud.trash.restore')}</span>
                    </Button>
                  )}
                  {purgeable.has(file.id) && (
                    <Button
                      variant="soft"
                      tone="danger"
                      size="sm"
                      onClick={() => void handleSpacePurge(file)}
                      disabled={busy === `purge-${file.id}`}
                      aria-label={t('spaceCloud.trash.purgeAria', { name: file.name })}
                      className="min-w-[44px]"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span className="hidden sm:inline">{t('spaceCloud.trash.purge')}</span>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {!showTrash && loading && (
        <div className="flex items-center justify-center py-6 gap-2 text-fg-muted text-sm">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          <span>{t('spaceCloud.loading')}</span>
        </div>
      )}

      {!showTrash && busy && (
        <div className="flex items-center justify-center py-2 gap-2 text-icon-teal text-xs">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>{busy === 'upload' ? t('spaceCloud.uploading') : busy.startsWith('download-') ? t('spaceCloud.downloading') : t('spaceCloud.working')}</span>
        </div>
      )}

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
      {!showTrash && shownError && (
        <div className="flex items-start justify-between gap-2">
          <InlineError className="flex-1">{shownError}</InlineError>
          <button
            onClick={() => { setError(null); setDialogError(null); }}
            aria-label={t('common.close')}
            className="p-1 -m-1 hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      </LiveRegion>

      {/* Ansage-Bereich steht vorher schon da (0.1.64): der Hinweis kommt nach dem Senden. */}
      <LiveRegion tone="polite">
      {!showTrash && crossOwnerNotice && (
        <div className="p-3 bg-icon-teal-soft border border-icon-teal/30 rounded-lg text-icon-teal text-xs flex items-start justify-between gap-2">
          <span>{crossOwnerNotice}</span>
          <button
            onClick={() => setCrossOwnerNotice(null)}
            aria-label={t('common.close')}
            className="p-1 -m-1 hover:bg-fg/10 rounded focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      </LiveRegion>

      {!showTrash && !loading && entries.length === 0 && !filterDeletableReady && (
        <div className="flex flex-col items-center justify-center py-10 text-center space-y-3">
          <div className="w-16 h-16 bg-surface rounded-full flex items-center justify-center text-icon-teal">
            <Cloud size={32} aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-fg">{t('spaceCloud.emptyTitle')}</h3>
          <p className="text-fg-muted max-w-xs text-xs leading-relaxed">{t(mayAddHere ? 'spaceCloud.emptyHintWrite' : 'spaceCloud.emptyHintRead')}</p>
          {currentParentId === null && mayOpenTrash && (
            <button
              type="button"
              onClick={() => setShowTrash(true)}
              aria-label={t('spaceCloud.trash.openAria')}
              className="flex items-center gap-2 px-3 py-2 text-xs text-fg-muted bg-surface hover:bg-surface-2 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{t('spaceCloud.trash.title')}</span>
            </button>
          )}
        </div>
      )}
      {/* 1226b: Filter aktiv aber keine Treffer — eigene Erklärung. */}
      {!showTrash && !loading && filterDeletableReady && entries.length === 0 && hasFilesInFolder && (
        <p className="text-xs text-fg-muted px-1 py-2">{t('spaceCloud.filterDeletableReadyEmpty')}</p>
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
                    className="flex items-center gap-2 px-3 py-2 bg-surface hover:bg-surface-2 rounded-lg text-xs text-fg min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                  >
                    <Folder size={14} className="text-icon-teal" aria-hidden="true" />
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
              // The tile shows the message as it stands: the plain sentence, never the code.
              return loadSpaceFileBlob(file).catch((err: unknown) => {
                throw new Error(relayErrorMessage(err) ?? t('common.didNotWork'));
              });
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
          className="space-y-1 focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded"
        >
          {currentParentId === null && mayOpenTrash && (
            <li className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
              <button
                type="button"
                onClick={() => setShowTrash(true)}
                aria-label={t('spaceCloud.trash.openAria')}
                className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
              >
                <Trash2 size={20} className="text-fg-muted shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-fg text-sm">{t('spaceCloud.trash.title')}</div>
                </div>
                <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
              </button>
            </li>
          )}
          {entries.map((entry, i) => {
            const allowedDelete = canDeleteEntry(entry);
            const file = entry.kind === 'file' ? files.find((f) => f.id === entry.id) : undefined;
            // 270b: Datei-Aktionen aus der geteilten `fileMenuActions`-Funktion —
            // identische Einträge + Rollen-Gating wie die Galerie-Tiles.
            const actions: AppMenuAction[] = file ? fileMenuActions(file) : entry.kind === 'file' ? [] : [
              ...(canWrite && offers.changeFolder(entry.id)
                ? [
                    {
                      id: 'rename',
                      label: t('spaceCloud.rename'),
                      icon: Pencil,
                      onClick: () => { setRenameTarget({ kind: 'folder', id: entry.id, name: entry.name }); setRenameName(entry.name); },
                    },
                    {
                      id: 'move',
                      label: t('spaceCloud.move'),
                      icon: FolderInput,
                      onClick: () => setMoveTarget({ kind: 'folder', id: entry.id, name: entry.name }),
                    },
                  ]
                : []),
              // 1224b: Provider-Chain nur an Top-Ordnern (parent_folder_id NULL),
              // und nur für Brücken (2949r). Chain lebt am Top-Vorfahren.
              ...(mayEditChain && currentParentId === null
                ? [{
                    id: 'providers',
                    label: t('cloud.providers.menuLabel'),
                    icon: Cloud,
                    onClick: () => void openChainSheet(entry.id, entry.name),
                  }]
                : []),
              // 418h: Ordner-Freigabe — wer darf diesen Ordner sehen.
              // Verwaltungs-Rolle (Gründer/Admin) wie die anderen
              // steuernden Aktionen.
              ...(canDelete
                ? [{
                    id: 'share',
                    label: t('spaceCloud.share.menu'),
                    icon: KeyRound,
                    onClick: () => openShareDialog(entry.id, entry.name),
                  }]
                : []),
              ...(allowedDelete
                ? [{
                    id: 'delete',
                    label: t('spaceCloud.delete'),
                    icon: Trash2,
                    danger: true,
                    separatorBefore: true,
                    onClick: () => void handleDelete(entry),
                  }]
                : []),
            ];
            return (
              <li
                key={`${entry.kind}-${entry.id}`}
                role="option"
                aria-selected={i === focusIndex}
                className={`flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] ${i === focusIndex ? 'bg-surface' : 'hover:bg-surface'}`}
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
                  aria-label={entry.kind === 'folder' ? t('spaceCloud.openFolder', { name: entry.name }) : t('spaceCloud.downloadFile', { name: entry.name })}
                  // The label replaces the row's content for a screen reader (7088).
                  aria-describedby={`house-cloud-entry-${entry.id}`}
                >
                  {entry.kind === 'folder' ? (
                    <Folder size={20} className="text-icon-teal shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText size={20} className="text-fg-muted shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-fg text-sm flex items-center gap-2">
                      <span className="truncate">{entry.name}</span>
                      {/* 418h: Schloss-Marker bei eingeschränkt freigegebenem Ordner. */}
                      {entry.kind === 'folder' && restrictedFolderIds.has(entry.id) && (
                        <Lock
                          size={13}
                          className="text-warning shrink-0"
                          id={`house-cloud-entry-${entry.id}`}
                          role="img"
                          aria-hidden={false}
                          aria-label={t('spaceCloud.share.restrictedMarker')}
                        />
                      )}
                    </div>
                    {entry.kind === 'file' && (
                      <div id={`house-cloud-entry-${entry.id}`} className="text-[11px] text-fg-muted space-y-0.5">
                        <div>{formatBytes(entry.size ?? 0)} · {entry.mime || 'application/octet-stream'}</div>
                        {/* 1226b: Erstellungs-Datum als Standard-Info-Zeile. */}
                        {entry.createdAt && (
                          <div>{t('spaceCloud.createdAt', { date: formatDateDe(entry.createdAt) })}</div>
                        )}
                        {/* Cross-Owner-Audit — an wen ausgeliefert. */}
                        {entry.recipientDeviceId && (
                          <div className="text-icon-teal">
                            {t('spaceCloud.deliveredTo', {
                              name: spaceMembers.find(m => memberHasDevice(m, entry.recipientDeviceId))?.displayName
                                || entry.recipientDeviceId,
                              date: formatDateDe(entry.recipientReceivedAt || entry.createdAt),
                            })}
                          </div>
                        )}
                        {/* Lösch-Kennzeichen. */}
                        {entry.deletableAfter && (
                          <div className={isDeletableNow(entry.deletableAfter) ? 'text-warning' : 'text-fg-muted'}>
                            {isDeletableNow(entry.deletableAfter)
                              ? t('spaceCloud.deletableAfterReady')
                              : t('spaceCloud.deletableAfter', { date: formatDateDe(entry.deletableAfter) })}
                          </div>
                        )}
                        {/* Pending Lösch-Anfrage-Marker — nur wer entscheiden kann (7102). */}
                        {entry.pendingDeleteRequestId && (
                          <Button
                            variant="soft"
                            tone="warning"
                            size="sm"
                            onClick={(e) => { e.stopPropagation(); openDecideForFile(entry.pendingDeleteRequestId!); }}
                          >
                            <AlertTriangle size={12} aria-hidden="true" />
                            <span>{t('spaceCloud.deleteRequestMarker')}</span>
                          </Button>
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
                {/* The download alone is the row itself. */}
                {actions.length > (file ? 1 : 0) && (
                  <AppMenu
                    trigger={<AppMenuDotsButton size={16} label={t('spaceCloud.entryMenu', { name: entry.name })} />}
                    actions={actions}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Ordner-Anlegen-Dialog */}
      <CenteredDialog open={createDialogOpen && mayAddHere} onClose={() => setCreateDialogOpen(false)}>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t('spaceCloud.newFolder')}</DialogTitle>
            <DialogDescription className="sr-only">{t('spaceCloud.newFolderDesc')}</DialogDescription>
            <TextField
              value={createName}
              onChange={setCreateName}
              onKeyDown={(e) => { if (e.key === 'Enter' && createName.trim()) void handleCreateFolder(); }}
              placeholder={t('spaceCloud.folderNamePlaceholder')}
              autoFocus
              ariaLabel={t('spaceCloud.folderNameAria')}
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
                {t('spaceCloud.create')}
              </Button>
            </div>
          </CenteredDialog>

      {/* Umbenennen-Dialog */}
      <CenteredDialog open={renameTarget != null && offers.changeFolder(renameTarget.id)} onClose={() => setRenameTarget(null)}>
            <DialogTitle className="text-lg font-bold text-fg mb-3">{t('spaceCloud.rename')}</DialogTitle>
            <DialogDescription className="sr-only">{t('spaceCloud.renameDesc')}</DialogDescription>
            <TextField
              value={renameName}
              onChange={setRenameName}
              onKeyDown={(e) => { if (e.key === 'Enter' && renameName.trim()) void handleRename(); }}
              autoFocus
              ariaLabel={t('spaceCloud.folderNameAria')}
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

      {/* Verschieben-Dialog */}
      {moveTarget && signingKey && offers.changeFolder(moveTarget.id) && (
        <SpaceMoveDialog
          actorDeviceId={actorDeviceId}
          spaceId={spaceId}
          spaceName={spaceName}
          signingKey={signingKey}
          target={moveTarget}
          mayMoveInto={offers.into}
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
        className="[--sheet-max:85vh] flex flex-col"
      >
        <DialogTitle className="text-lg font-bold text-fg mb-1 flex items-center gap-2">
          <KeyRound size={18} aria-hidden="true" className="text-icon-teal" />
          {t('spaceCloud.share.title', { name: shareTarget?.name ?? '' })}
        </DialogTitle>
        <DialogDescription className="text-sm text-fg-muted mb-4">
          {t('spaceCloud.share.desc')}
        </DialogDescription>

        <div className="flex-1 overflow-y-auto space-y-4">
          {/* Modus-Wahl: alle Mitglieder oder eingeschränkt. Auswahl-Karten aus
              dem Baustein (0.1.16) — wenige Möglichkeiten mit Erklärtext. Der
              gewählte Eintrag trägt die weiche Akzent-Tönung des Bausteins,
              keinen Palette-Ton (0.1.7). */}
          <RadioCardGroup<'all' | 'restricted'>
            ariaLabel={t('spaceCloud.share.modeAria')}
            value={shareMode}
            onChange={setShareMode}
            options={[
              {
                value: 'all',
                label: t('spaceCloud.share.modeAll'),
                description: t('spaceCloud.share.modeAllHint'),
                icon: <Users size={18} />,
              },
              {
                value: 'restricted',
                label: t('spaceCloud.share.modeRestricted'),
                description: t('spaceCloud.share.modeRestrictedHint'),
                icon: <Lock size={18} />,
              },
            ]}
          />

          {shareMode === 'restricted' && (
            <>
              {availableRoles.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide mb-2">{t('spaceCloud.share.rolesHeading')}</h3>
                  <ul className="space-y-1">
                    {availableRoles.map((role) => (
                      <li key={`share-role-${role}`}>
                        <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-background min-h-[44px]">
                          <span className="text-sm text-fg truncate">{roleLabel(role)}</span>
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
                <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide mb-2">{t('spaceCloud.share.membersHeading')}</h3>
                {recipientOptions.length === 0 ? (
                  <p className="text-xs text-fg-muted px-1">{t('spaceCloud.share.noMembers')}</p>
                ) : (
                  <ul className="space-y-1">
                    {recipientOptions.map((m) => (
                      <li key={`share-member-${m.deviceId}`}>
                        <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-background min-h-[44px]">
                          {/* 1101a: Kaskade statt roher Geräte-ID — die steht
                              nirgends mehr in der Oberfläche. */}
                          <span className="text-sm text-fg truncate">{memberDisplayName(m)}</span>
                          <Toggle
                            tone="teal"
                            checked={shareMembers.has(m.deviceId)}
                            onChange={(on) => toggleShareMember(m.deviceId, on)}
                            aria-label={t('spaceCloud.share.toggleMemberAria', { name: memberDisplayName(m) })}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className="text-xs text-fg-muted leading-relaxed">{t('spaceCloud.share.revokeHint')}</p>
            </>
          )}

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {shareError && (
              <InlineError>{shareError}</InlineError>
            )}
          </LiveRegion>
          <LiveRegion tone="polite">
            {shareNotice && (
              <NoticeBox tone="warning">{shareNotice}</NoticeBox>
            )}
          </LiveRegion>
        </div>

        <div className="flex justify-end gap-2 pt-4 mt-2 border-t border-line">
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
        className="[--sheet-max:85vh] flex flex-col"
      >
        <DialogTitle className="text-lg font-bold text-fg mb-1 flex items-center gap-2">
          <ShieldCheck size={18} aria-hidden="true" className="text-icon-teal" />
          {t('spaceCloud.delegation.title')}
        </DialogTitle>
        <DialogDescription className="text-sm text-fg-muted mb-4">
          {t('spaceCloud.delegation.desc')}
        </DialogDescription>

        <div className="flex-1 overflow-y-auto space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide mb-2">{t('spaceCloud.delegation.rolesHeading')}</h3>
            {availableRoles.filter((r) => r !== 'founder').length === 0 ? (
              <p className="text-xs text-fg-muted px-1">{t('spaceCloud.delegation.noRoles')}</p>
            ) : (
              <ul className="space-y-1">
                {availableRoles.map((role) => {
                  const isFounderRole = role === 'founder';
                  return (
                    <li key={`delegation-role-${role}`}>
                      <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-background min-h-[44px]">
                        <span className="min-w-0">
                          <span className="block text-sm text-fg truncate">{roleLabel(role)}</span>
                          {isFounderRole && (
                            <span className="block text-xs text-fg-muted mt-0.5">{t('spaceCloud.delegation.founderAlways')}</span>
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

          <p className="text-xs text-fg-muted leading-relaxed">{t('spaceCloud.delegation.revokeHint')}</p>

          {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
          <LiveRegion tone="assertive">
            {delegationError && (
              <InlineError>{delegationError}</InlineError>
            )}
          </LiveRegion>
          <LiveRegion tone="polite">
            {delegationNotice && (
              <NoticeBox tone="info">{delegationNotice}</NoticeBox>
            )}
          </LiveRegion>
        </div>

        <div className="flex justify-end gap-2 pt-4 mt-2 border-t border-line">
          <Button variant="secondary" onClick={() => setDelegationOpen(false)} disabled={delegationBusy}>
            {delegationNotice ? t('common.close') : t('common.cancel')}
          </Button>
          <Button onClick={() => void handleDelegationSave()} disabled={delegationBusy}>
            {delegationBusy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            {t('spaceCloud.delegation.save')}
          </Button>
        </div>
      </CenteredDialog>

      {/* 524by: Raum-Wolke-Rechte (Gründer/Verwalter) — pro Raum, pro Mitglied
          die Häkchen sehen/hochladen/löschen + Raum→Ordner-Zuordnung. */}
      <RoomCloudRightsSheet
        open={roomRightsOpen}
        onClose={() => setRoomRightsOpen(false)}
        spaceId={spaceId}
        actorDeviceId={actorDeviceId}
      />

      {/* 1226b: Adressat-Picker für Cross-Owner-Upload. */}
      <CenteredDialog open={pickRecipientOpen} onClose={() => setPickRecipientOpen(false)}>
            <DialogTitle className="text-lg font-bold text-fg mb-2">{t('spaceCloud.sendToMember')}</DialogTitle>
            <DialogDescription className="text-sm text-fg-muted mb-3">{t('spaceCloud.sendToMemberDesc')}</DialogDescription>
            <p className="text-xs text-fg-muted mb-2">{t('spaceCloud.sendToMemberRecipientLabel')}</p>
            <ul className="space-y-1 max-h-72 overflow-y-auto" role="listbox" aria-label={t('spaceCloud.sendToMemberRecipientLabel')}>
              {recipientOptions.map((m) => (
                <li key={m.deviceId}>
                  <button
                    type="button"
                    onClick={() => handleRecipientPicked(m)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-3 rounded-lg bg-background hover:bg-surface-2 text-fg text-sm focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-h-[44px]"
                  >
                    {/* 1101a: siehe oben — nie die Geräte-ID. */}
                    <span className="truncate">{memberDisplayName(m)}</span>
                    <Send size={14} aria-hidden="true" className="text-icon-teal shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 mt-4">
              <DialogClose asChild>
                <Button variant="ghost">
                  {t('spaceCloud.sendToMemberCancel')}
                </Button>
              </DialogClose>
            </div>
          </CenteredDialog>

      {/* Löschen / endgültig löschen / Papierkorb leeren — die Rückfrage. */}
      <ConfirmDialog
        open={deleteAsk !== null}
        onOpenChange={(o) => { if (!o) setDeleteAsk(null); }}
        title={deleteAsk?.kind === 'purge' ? t('spaceCloud.trash.purge')
          : deleteAsk?.kind === 'emptyTrash' ? t('spaceCloud.trash.emptyAll')
          : t('spaceCloud.delete')}
        description={deleteAsk?.kind === 'purge' ? t('spaceCloud.trash.confirmPurge', { name: deleteAsk.file.name })
          : deleteAsk?.kind === 'emptyTrash' ? t('spaceCloud.trash.confirmEmptyAll')
          : deleteAsk?.kind === 'delete'
            ? (deleteAsk.entry.kind === 'folder'
              ? t('spaceCloud.confirmDeleteFolder', { name: deleteAsk.entry.name })
              : t('spaceCloud.confirmDeleteFile', { name: deleteAsk.entry.name }))
            : null}
        confirmLabel={deleteAsk?.kind === 'purge' ? t('spaceCloud.trash.purge')
          : deleteAsk?.kind === 'emptyTrash' ? t('spaceCloud.trash.emptyAll')
          : t('spaceCloud.delete')}
        // „Endgültig löschen" → „Ja, Endgültig löschen" läse falsch (0.1.8).
        finalLabel={deleteAsk?.kind === 'purge' || deleteAsk?.kind === 'emptyTrash' ? t('common.confirmYesDelete') : undefined}
        // 3382cg: a file only goes to the house trash and can be restored
        // there — stage 2 says so. Folder delete, purge and empty trash are
        // final and keep the default „Das lässt sich nicht rückgängig machen."
        finalDescription={deleteAsk?.kind === 'delete' && deleteAsk.entry.kind === 'file'
          ? t('spaceCloud.trash.confirmToTrashSure') : undefined}
        cancelLabel={t('common.cancel')}
        variant="delete"
        onConfirm={() => {
          const ask = deleteAsk;
          setDeleteAsk(null);
          if (ask?.kind === 'purge') void handleSpacePurge(ask.file, true);
          else if (ask?.kind === 'emptyTrash') void handleSpaceEmptyTrash(true);
          else if (ask?.kind === 'delete') void handleDelete(ask.entry, true);
        }}
      />

      {/* 1243 (Card 10.17): Versionen-Sheet pro Datei. */}
      <input
        ref={newVersionInputRef}
        type="file"
        className="hidden"
        onChange={handleSpaceNewVersionSelected}
        aria-label={t('cloud.versions.uploadNewVersion')}
      />
      {versionsTarget && mayChange(versionsTarget.id) && (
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
              // 2996p: the current CONTENT's upload time, not the file's first upload.
              created_at: versionsData.current.content_at || versionsData.current.created_at,
              archived_at: versionsData.current.content_at || versionsData.current.created_at,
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
          mayDelete={offers.dropVersion}
          onChangeRetention={(mode, value) => void handleChangeSpaceRetention(mode, value)}
          onUploadNewVersion={() => newVersionInputRef.current?.click()}
        />
      )}

      {/* 1253b (Card 10.18): Tags-Sheet pro Haus-Wolke-Datei. */}
      {tagsTarget && mayChange(tagsTarget.id) && (
        <FileTagsSheet
          open={tagsTarget != null}
          fileName={tagsTarget.name}
          initialTags={tagsTarget.tags ?? []}
          keepExisting={!takenFrom('untag', tagsTarget.id)}
          busy={tagsBusy}
          errorMessage={tagsError}
          onClose={() => { setTagsTarget(null); setTagsError(null); }}
          onSave={(newTags) => void handleSaveSpaceTags(newTags)}
        />
      )}

      {/* 1226b: Lösch-Kennzeichen-Setzen-Dialog. */}
      <CenteredDialog
        open={deletableAfterTarget != null && mayChange(deletableAfterTarget.id)}
        onClose={() => { setDeletableAfterTarget(null); setDeletableAfterValue(''); }}
      >
            <DialogTitle className="text-lg font-bold text-fg mb-2">{t('spaceCloud.setDeletableAfter')}</DialogTitle>
            <DialogDescription className="text-sm text-fg-muted mb-3">{t('spaceCloud.setDeletableAfterDesc')}</DialogDescription>
            {/* Datums-Form des Eingabefelds (0.1.37) — der Wert bleibt
                `YYYY-MM-DD`, der Auswähler ist unser eigener. */}
            <TextField
              form="date"
              value={deletableAfterValue ? deletableAfterValue.slice(0, 10) : ''}
              onChange={setDeletableAfterValue}
              ariaLabel={t('spaceCloud.setDeletableAfter')}
            />
            {dialogErrorView}
            <div className="flex justify-between gap-2 mt-4 flex-wrap">
              <Button
                variant="soft"
                tone="warning"
                onClick={() => void handleSubmitDeletableAfter(null)}
                disabled={busy === 'deletable-after'}
              >
                {t('spaceCloud.setDeletableAfterClear')}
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

      {/* 1226b: Lösch-Anfrage-Entscheidung — zu, sobald die Entscheidung nicht mehr zählen würde (7102). */}
      <CenteredDialog
        open={decideTarget != null && mayDecide}
        onClose={() => { setDecideTarget(null); setDecideReason(''); }}
      >
            <DialogTitle className="text-lg font-bold text-fg mb-2">{t('spaceCloud.deleteRequestDecideTitle')}</DialogTitle>
            {decideTarget && (
              <DialogDescription className="text-sm text-fg-muted mb-3 space-y-2">
                <div>{t('spaceCloud.deleteRequestFromHint', { name: decideName })}</div>
                <div className="text-xs text-fg-muted">
                  {decideTarget.reason
                    ? t('spaceCloud.deleteRequestReason', { reason: decideTarget.reason })
                    : t('spaceCloud.deleteRequestNoReason')}
                </div>
              </DialogDescription>
            )}
            <TextField
              form="multiline"
              ariaLabel={t('spaceCloud.deleteRequestDecisionPlaceholder', { name: decideName })}
              value={decideReason}
              onChange={setDecideReason}
              placeholder={t('spaceCloud.deleteRequestDecisionPlaceholder', { name: decideName })}
              maxLength={500}
              rows={3}
            />
            {dialogErrorView}
            <div className="flex justify-between gap-2 mt-4 flex-wrap">
              <Button
                variant="secondary"
                onClick={() => void handleDecide('reject')}
                disabled={busy === 'decide'}
                className="bg-surface-2 hover:bg-surface-2 text-fg"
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
      aria-pressed={active}
      title={label}
      // Ausgewählt ist die Akzent-Rolle in der ruhigen Pillen-Tönung (0.1.15),
      // nicht ein voll-deckender Palette-Ton: der Ton der Palette ist eine
      // Kennfarbe und nimmt die vom Nutzer gewählte Akzent-Farbe nicht mit
      // (0.1.7). `ChoicePills` selbst passt hier nicht — die Leiste zeigt
      // Zeichen statt Wörtern, und der Baustein kennt nur Beschriftungen.
      className={`min-w-[44px] min-h-[44px] flex items-center justify-center px-2 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-accent focus:outline-none ${active ? 'bg-accent-soft text-accent ring-1 ring-accent' : 'text-fg-muted hover:text-fg hover:bg-fg/10'}`}
    >
      {/* Name as content: Android drops an aria-label on a toggle (3636). */}
      <span className="sr-only">{label}</span>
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
  /** Would the others' devices take the folder there (7106)? */
  mayMoveInto: (folderId: string | null) => boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
  onError: (msg: string) => void;
}

function SpaceMoveDialog({ actorDeviceId, spaceId, spaceName, signingKey, target, mayMoveInto, onClose, onDone, onError }: SpaceMoveDialogProps) {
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
  useCloudIndexLive(async () => {
    setFolders((await listSpaceFolders(actorDeviceId, spaceId, currentParentId)).filter((f) => f.id !== target.id));
  }, SPACE_INDEX_CHANGE_EVENTS);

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
    <CenteredDialog open onClose={onClose} padding="compact" className="[--sheet-max:80vh] flex flex-col">
          <DialogTitle className="text-lg font-bold text-fg mb-2">{t('spaceCloud.moveTitle', { name: target.name })}</DialogTitle>
          <DialogDescription className="sr-only">{t('spaceCloud.moveDesc')}</DialogDescription>

          {/* Pfadleiste (0.1.40) — im engen Dialog kürzt der Baustein selbst. */}
          <Breadcrumb
            items={crumbs.map((c) => ({ id: c.id ?? 'root', label: c.name }))}
            onNavigate={(i) => setCrumbs((prev) => prev.slice(0, i + 1))}
            ariaLabel={t('spaceCloud.breadcrumbAria')}
            className="pb-2 border-b border-line"
          />

          {/* Randbündig (0.1.50, Stufe 0) im schon gepolsterten Dialog — wie in
              der Wolke: Pille fluchtet mit dem Titel, Innen-Stufe `p-3`. */}
          <div className={`flex-1 overflow-y-auto py-2 ${FLUSH_EDGE}`}>
            {loading ? (
              <div className="flex items-center justify-center py-6 gap-2 text-fg-muted">
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                <span>{t('spaceCloud.loading')}</span>
              </div>
            ) : folders.length === 0 ? (
              <p className="text-center text-fg-muted py-6 text-sm">{t('spaceCloud.noSubfolders')}</p>
            ) : (
              <ul className="space-y-1">
                {folders.map((f) => (
                  <li key={f.id}>
                    <button
                      onClick={() => setCrumbs((prev) => [...prev, { id: f.id, name: f.name }])}
                      className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-surface-2 min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent focus:outline-none"
                      aria-label={t('spaceCloud.openFolder', { name: f.name })}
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
              disabled={busy || !mayMoveInto(currentParentId)}
            >
              {t('spaceCloud.moveHere')}
            </Button>
          </div>
        </CenteredDialog>
  );
}
