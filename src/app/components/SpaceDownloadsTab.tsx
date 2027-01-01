/**
 * Aregoland — Download-Bereich eines Raums (Card 6.94).
 *
 * Der dritte Bereich im geöffneten Raum, neben „Chats" und „Dateien". Der
 * Unterschied zur Haus-Wolke daneben: die Wolke ist der ARBEITS-Speicher des
 * Hauses (Ordner, Versionen, Papierkorb), hier steht, was das Haus BEREITSTELLT
 * — eine kurze Liste von Angeboten mit Fassung, Prüfsumme und dem Siegel des
 * Hauses.
 *
 * Was hier bedient wird, ist in `space-downloads.ts` festgelegt; diese Datei
 * baut nichts nach, sie zeigt es an:
 *  - EINSTELLEN/ERSETZEN — wer im Raum „hochladen" hat (`mayPublishDownload`).
 *  - ENTFERNEN — wer im Raum „löschen" hat (`mayRemoveDownload`).
 *  - ÖFFENTLICH — allein der Gründer (`mayListPublicly`), und an dem Schalter
 *    steht, was er bedeutet, BEVOR er umgelegt wird.
 *  - LADEN — jeder, der den Raum sieht; ein gebundener Eintrag zusätzlich nur
 *    mit einer Berechtigung des Hauses auf sein Konto.
 *
 * ZWEI SORTEN, ZWEI KNÖPFE (Card 6.95, **S16**): ein OFFENER Eintrag wird
 * GELADEN — er geht als Datei in den Download-Ordner und darf frei weiter. Ein
 * GEBUNDENER wird GEÖFFNET — er liegt verschlüsselt in der gebundenen Ablage und
 * wird nur in der App angezeigt (`BoundDownloadViewer`); einen Weg von hier in
 * den Dateimanager gibt es für ihn nicht.
 *
 * Bausteine ausschließlich aus `0 App Module.md` (**P3**): Button, TextField,
 * RadioCardGroup, Toggle, Badge, NoticeBox, AddEntryButton, CenteredDialog,
 * FullScreenDialog, AppMenu. EAA: aria-Label an jedem Bedien-Element,
 * 44-px-Tap-Ziele, Fokus-Ringe über die Bausteine, dekorative Symbole
 * `aria-hidden`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { seesHouseRoom } from '@/app/lib/open-house-chat';
import { tellFileFailure, usePageShown } from '@/app/lib/file-failure';
import { useTranslation } from "@/i18n/react";
import {
  CenteredDialog, DialogTitle, DialogDescription, DialogClose,
} from '@/app/components/ui/AppDialog';
import AppMenu, { AppMenuDotsButton, type AppMenuAction } from './AppMenu';
import {
  Download, Upload, Trash2, Pencil, ShieldCheck, ShieldOff, Lock, Globe,
  Loader2, KeyRound, Package, Eye, Smartphone, HardDriveDownload,
} from 'lucide-react';
import Button from '@/app/components/Button';
import Badge from '@/app/components/Badge';
import NoticeBox from '@/app/components/NoticeBox';
import FileSaveResult from '@/app/components/FileSaveResult';
import { useFileSaves, type FileSaves } from '@/app/lib/save-file';
import InlineError from "@/app/components/InlineError";
import LiveRegion from '@/app/components/LiveRegion';
import TextField from '@/app/components/TextField';
import RadioCardGroup from '@/app/components/RadioCardGroup';
import Toggle from '@/app/components/Toggle';
import AddEntryButton from '@/app/components/AddEntryButton';
import { loadSpaces, memberDisplayName, memberHasDevice, type SpaceMember } from '@/app/lib/spaces-domain';
import {
  visibleSpaceDownloads, getSpaceDownload,
  mayPublishDownload, mayRemoveDownload, mayListPublicly, maySealDownloads,
  spaceCanHostDownloads, NoSpaceStorageError,
  putSpaceDownloadFile, fetchSpaceDownloadContent,
  buildSpaceDownload, saveSpaceDownload, removeSpaceDownload,
  setSpaceDownloadPublic, sealSpaceDownload, newSpaceDownloadId,
  downloadSealIsValid, dropSpaceDownloadObjects, dropSupersededDownloadObjects,
  sweepRemovedDownloads,
  type SpaceIndexDownloadRecord, type SpaceDownloadAccess,
} from '@/app/lib/space-downloads';
import {
  grantDownloadAccess, revokeDownloadAccess, listDownloadGrants,
  distributeDownloadEntitlements, requestDownloadEntitlements,
  ENTITLEMENTS_CHANGED_EVENT, DownloadKeyNotStoredError,
} from '@/app/lib/space-download-entitlements';
import { fetchSiteBlocks, imprintComplete, mergedImprint } from '@/app/lib/space-site-publish';
import { requestSpaceCloudIndex } from '@/app/lib/space-cloud-index-sync';
import { broadcastPublicDownloads } from '@/app/lib/space-download-publish';
import { NoBridgeOnlineError } from '@/app/lib/space-cloud-relay';
import { RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
import {
  openBoundDownload, AppLockedError, NoEntitlementError, BoundContentUnreachableError,
  ContentTooLargeError, DOWNLOAD_STORE_ISSUE_EVENT,
  type OpenBoundContent, type StoreIssue,
} from '@/app/lib/space-download-open';
import { storageMayBeEvicted } from '@/app/lib/storage-persist';
import { downloadLimits } from '@/app/lib/space-download-chunks';
import {
  listVaultEntries, dropVaultEntry, VAULT_CHANGED_EVENT,
} from '@/app/lib/space-download-vault';
import BoundDownloadViewer from '@/app/components/BoundDownloadViewer';
import { APP_LOCK_STATE_EVENT, isAppLockedNow } from '@/app/auth/app-lock';

const DOWNLOADS_CHANGED = 'aregoland-space-index-downloads-changed';

interface SpaceMemberLite {
  deviceId: string;
  displayName?: string;
  role?: string;
  memberDevices?: SpaceMember['memberDevices'];
}

interface SpaceDownloadsTabProps {
  spaceId: string;
  roomId: string;
  actorDeviceId: string;
  spaceMembers: SpaceMemberLite[];
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Der Browser-Download einer fertig entschlüsselten Datei — von hier geht sie in
 * den Download-Ordner und damit in den Dateimanager.
 *
 * Deshalb steht der Riegel im Rumpf und nicht bei den Aufrufern: ein GEBUNDENER
 * Eintrag darf diesen Weg nie nehmen (**S16**), auch nicht, wenn eine spätere
 * Änderung ihn versehentlich hierher verdrahtet. Für ihn gibt es
 * `openBoundDownload` + `BoundDownloadViewer` — das ist der ganze Unterschied
 * zwischen den beiden Sorten, und er soll laut brechen statt still.
 */
function saveToDisk(saves: FileSaves, entry: SpaceIndexDownloadRecord, content: Blob): void {
  if (entry.access !== 'open') throw new Error('space_download_bound_never_to_disk');
  void saves.save(entry.id, content, entry.fileName || 'download');
}

export default function SpaceDownloadsTab({
  spaceId, roomId, actorDeviceId, spaceMembers,
}: SpaceDownloadsTabProps) {
  const { t } = useTranslation();
  const { pageRef, pageShown } = usePageShown();
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sealOk, setSealOk] = useState<Record<string, boolean>>({});
  const [maySeal, setMaySeal] = useState(false);

  // Einstell-/Ersetzen-Maske
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [fTitle, setFTitle] = useState('');
  const [fDesc, setFDesc] = useState('');
  const [fVersion, setFVersion] = useState('');
  const [fAccess, setFAccess] = useState<SpaceDownloadAccess>('open');
  const [fFile, setFFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /**
   * Anteil 0..1, solange etwas Großes läuft — eine Datei in Stücken dauert, und
   * ein Kreisel ohne Zahl sagt einem Menschen nicht, ob es noch läuft (**P14**).
   */
  const [progress, setProgress] = useState<number | null>(null);
  /**
   * Was der Ablage im Weg stand, und ob ein Inhalt vom System geräumt war —
   * beides Auskünfte, die vorher still verschluckt wurden (1215c, **P14**).
   */
  const [storeIssue, setStoreIssue] = useState<StoreIssue | null>(null);
  const [evictedNote, setEvictedNote] = useState(false);

  // Öffentlich-Schalter und Berechtigungen
  const [publicTarget, setPublicTarget] = useState<SpaceIndexDownloadRecord | null>(null);
  // 5530fz: does the legal notice hold what the page needs? null = not known (yet, or not on this device).
  const [imprintThere, setImprintThere] = useState<boolean | null>(null);
  useEffect(() => {
    setImprintThere(null);
    if (!publicTarget || publicTarget.publicListed) return;
    let gone = false;
    void fetchSiteBlocks(spaceId).then((own) => {
      if (!gone && own) setImprintThere(imprintComplete(mergedImprint(own.blocks.impressum?.payload, own.impressumSnapshot)));
    }).catch(() => {});
    return () => { gone = true; };
  }, [publicTarget, spaceId]);
  const [grantTarget, setGrantTarget] = useState<SpaceIndexDownloadRecord | null>(null);
  const [grantError, setGrantError] = useState(false);

  // Gebundene Ablage: was liegt auf DIESEM Gerät, und was ist gerade offen.
  const [onDevice, setOnDevice] = useState<Set<string>>(() => new Set());
  const [viewing, setViewing] = useState<{ content: OpenBoundContent; title: string } | null>(null);

  const canPublish = mayPublishDownload(spaceId, roomId, actorDeviceId);
  const canRemove = mayRemoveDownload(spaceId, roomId, actorDeviceId);
  const isFounder = mayListPublicly(spaceId, actorDeviceId);
  const hasStorage = spaceCanHostDownloads(spaceId);

  const entries = useMemo(
    () => visibleSpaceDownloads(spaceId, actorDeviceId).filter((e) => e.roomId === roomId),
    // `version` zieht die Liste nach jedem Sync/jeder eigenen Änderung neu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spaceId, actorDeviceId, roomId, version],
  );

  // Beim Öffnen einmal nachfragen: den Index (Metadaten aller Einträge) und die
  // eigenen Berechtigungen. Beides fire-and-forget — wer offline ist, bekommt
  // es beim nächsten Öffnen.
  useEffect(() => {
    requestSpaceCloudIndex(spaceId);
    void requestDownloadEntitlements(spaceId);
    // Selbstheilend: ist ein früherer Push verlorengegangen (offline, Server
    // gerade weg), steht die öffentliche Seite auf einem alten Stand. Einmal je
    // Öffnen kostet nichts und richtet das ohne Zutun.
    if (mayListPublicly(spaceId, actorDeviceId)) void broadcastPublicDownloads(spaceId);
  }, [spaceId, actorDeviceId]);

  // Der Inhalt wird gezeigt, bleibt aber nicht liegen — das sagt der Öffnen-Weg
  // jetzt, statt es zu verschlucken.
  useEffect(() => {
    const onIssue = (ev: Event) => {
      const detail = (ev as CustomEvent<StoreIssue>).detail;
      if (detail?.spaceId === spaceId) setStoreIssue(detail);
    };
    window.addEventListener(DOWNLOAD_STORE_ISSUE_EVENT, onIssue);
    return () => window.removeEventListener(DOWNLOAD_STORE_ISSUE_EVENT, onIssue);
  }, [spaceId]);

  // Hat ein ANDERES Gerät einen Eintrag gelöscht, nimmt der Index nur den
  // Datensatz heraus. Schlüssel, Berechtigungen und die gebundene Ablage dieses
  // Geräts räumen wir hier nach — beim Öffnen und bei jeder Änderung der Liste.
  useEffect(() => {
    let alive = true;
    const sweep = () => {
      void sweepRemovedDownloads(spaceId)
        .then((n) => { if (alive && n > 0) setVersion((v) => v + 1); })
        .catch(() => { /* kein IndexedDB (SSR/Test) — beim nächsten Mal */ });
    };
    sweep();
    window.addEventListener(DOWNLOADS_CHANGED, sweep);
    return () => { alive = false; window.removeEventListener(DOWNLOADS_CHANGED, sweep); };
  }, [spaceId]);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(DOWNLOADS_CHANGED, bump);
    window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, bump);
    window.addEventListener(VAULT_CHANGED_EVENT, bump);
    return () => {
      window.removeEventListener(DOWNLOADS_CHANGED, bump);
      window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, bump);
      window.removeEventListener(VAULT_CHANGED_EVENT, bump);
    };
  }, []);

  // Was von diesem Haus schon auf dem Gerät liegt — nur die Kennungen, ohne die
  // Bytes anzufassen. Trägt das Abzeichen und den Menü-Eintrag „Vom Gerät nehmen".
  useEffect(() => {
    let alive = true;
    void listVaultEntries(spaceId)
      .then((list) => { if (alive) setOnDevice(new Set(list.map((e) => e.entryId))); })
      .catch(() => { /* kein IndexedDB (SSR/Test) → kein Abzeichen */ });
    return () => { alive = false; };
  }, [spaceId, version]);

  // Der Klartext hängt an einer Objekt-Adresse: sie wird zurückgenommen, sobald
  // der Betrachter zugeht — und beim Verlassen des Reiters auch ohne Zutun.
  useEffect(() => () => { viewing?.content.release(); }, [viewing]);

  // Geht die App zu, nimmt `space-download-open` die Adresse zurück. Dann muss
  // auch der Betrachter weg: sonst stünde nach dem Entsperren ein Fenster da,
  // dessen Inhalt es nicht mehr gibt.
  useEffect(() => {
    const onLockState = () => { if (isAppLockedNow()) setViewing(null); };
    window.addEventListener(APP_LOCK_STATE_EVENT, onLockState);
    return () => window.removeEventListener(APP_LOCK_STATE_EVENT, onLockState);
  }, []);

  useEffect(() => {
    let alive = true;
    void maySealDownloads(spaceId, actorDeviceId).then((v) => { if (alive) setMaySeal(v); });
    return () => { alive = false; };
  }, [spaceId, actorDeviceId]);

  // Das Siegel prüft Krypto und damit asynchron — die Liste zeigt seinen
  // Zustand ehrlich an, statt ihn zu behaupten (**S6**).
  useEffect(() => {
    let alive = true;
    void (async () => {
      const next: Record<string, boolean> = {};
      for (const e of entries) next[e.id] = await downloadSealIsValid(e);
      if (alive) setSealOk(next);
    })();
    return () => { alive = false; };
  }, [entries]);

  const resetForm = useCallback(() => {
    setEditId(null);
    setFTitle(''); setFDesc(''); setFVersion(''); setFAccess('open'); setFFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const openNew = useCallback(() => { resetForm(); setError(null); setFormOpen(true); }, [resetForm]);

  const openEdit = useCallback((entry: SpaceIndexDownloadRecord) => {
    setEditId(entry.id);
    setFTitle(entry.title);
    setFDesc(entry.description);
    setFVersion(entry.version);
    setFAccess(entry.access);
    setFFile(null);
    setError(null);
    setFormOpen(true);
  }, []);

  /** The reason in a sentence a person understands; null = none is known. */
  const knownReason = useCallback((err: unknown): string | null => {
    if (err instanceof NoSpaceStorageError) return t('spaceDownloads.errNoStorage');
    if (err instanceof NoBridgeOnlineError) return t('spaceDownloads.errNoBridge');
    if (err instanceof RoomCloudAccessDeniedError) return t('spaceDownloads.errNotAllowed');
    if (err instanceof AppLockedError) return t('spaceDownloads.errAppLocked');
    if (err instanceof NoEntitlementError) return t('spaceDownloads.errNoEntitlement');
    if (err instanceof DownloadKeyNotStoredError) return t('spaceDownloads.errKeyNotStored');
    if (err instanceof ContentTooLargeError) {
      return t('spaceDownloads.errTooLarge', {
        size: formatBytes(err.sizeBytes), limit: formatBytes(err.limitBytes),
      });
    }
    if (err instanceof BoundContentUnreachableError) {
      // „War hier und ist weg" ist etwas anderes als „war nie hier" — und nur
      // das Erste erklärt, warum ein Inhalt plötzlich eine Brücke braucht.
      return err.wasEvicted ? t('spaceDownloads.errEvicted') : t('spaceDownloads.errNoBridge');
    }
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'space_download_hash_mismatch') return t('spaceDownloads.errHashMismatch');
    if (msg === 'space_download_no_entry_key') return t('spaceDownloads.errNoEntitlement');
    return null;
  }, [t]);
  const explain = useCallback((err: unknown): string => knownReason(err) ?? t('spaceDownloads.errGeneric'), [knownReason, t]);

  /** 5530lw: the page says it while it is on the screen, one toast once it is gone. */
  const downloadFailed = useCallback((entry: SpaceIndexDownloadRecord, err: unknown) => {
    if (pageShown()) setError(explain(err));
    else tellFileFailure(t('spaceCloud.notDownloaded', { file: entry.title }), knownReason(err));
  }, [pageShown, explain, knownReason, t]);

  const handleSave = useCallback(async () => {
    const existing = editId ? getSpaceDownload(editId) : undefined;
    if (!fTitle.trim()) return;
    if (!existing && !fFile) return;
    const title = fTitle.trim();
    const roomName = loadSpaces().find((h) => h.id === spaceId)?.rooms?.find((r) => r.id === roomId)?.name ?? '';
    /** Is the room still there, and may this person still see it? */
    const roomSeen = () => {
      const house = loadSpaces().find((h) => h.id === spaceId);
      return !!house && seesHouseRoom(house, roomId, actorDeviceId);
    };
    setBusy(editId ?? 'new');
    setError(null);
    try {
      const entryId = existing?.id ?? newSpaceDownloadId();
      let storageProvider = existing?.storageProvider ?? '';
      let storageKey = existing?.storageKey ?? '';
      let contentHash = existing?.contentHash ?? '';
      let sizeBytes = existing?.sizeBytes ?? 0;
      let entryKeyId = existing?.entryKeyId ?? null;
      let chunkBytes = existing?.chunkBytes ?? 0;
      let fileName = existing?.fileName ?? '';
      let mimeType = existing?.mimeType ?? 'application/octet-stream';
      let uploaded: Parameters<typeof dropSpaceDownloadObjects>[0] | null = null;

      if (fFile) {
        // Die Datei geht als Blob weiter, nicht als Speicher-Block: gelesen wird
        // abschnittsweise, und über 2 GB gäbe es den Block gar nicht (1215a).
        // Beim ERSETZEN landet sie unter einem frischen Schlüssel; die alte
        // Fassung bleibt liegen, bis der neue Datensatz gespeichert ist.
        const put = await putSpaceDownloadFile({
          spaceId, entryId, access: fAccess, file: fFile,
          mimeType: fFile.type || 'application/octet-stream',
          previous: existing ?? null,
          onProgress: (done, total) => setProgress(total > 0 ? done / total : null),
        });
        storageProvider = put.provider;
        storageKey = put.storageKey;
        contentHash = put.contentHash;
        sizeBytes = put.sizeBytes;
        chunkBytes = put.chunkBytes;
        entryKeyId = fAccess === 'bound' ? (put.entryKey?.keyId ?? null) : null;
        fileName = fFile.name;
        mimeType = fFile.type || 'application/octet-stream';
        uploaded = {
          spaceId, storageProvider, storageKey, sizeBytes,
          ...(chunkBytes ? { chunkBytes } : {}),
        };
      } else if (existing && fAccess !== existing.access) {
        // Die Sorte lässt sich nicht ohne die Bytes umstellen: offen heißt
        // Klartext im Speicher, gebunden heißt verschlüsselt — dazwischen liegt
        // ein neuer Upload, kein Feld-Wechsel.
        setError(t('spaceDownloads.errAccessNeedsFile'));
        setBusy(null);
        return;
      }

      const draft = buildSpaceDownload({
        spaceId, roomId, entryId,
        title: fTitle.trim(), description: fDesc.trim(), version: fVersion.trim(),
        fileName, mimeType, sizeBytes, contentHash, storageProvider, storageKey,
        access: fAccess, entryKeyId, chunkBytes,
        // Ein Eintrag verliert seine Freigabe, wenn eine NEUE Datei
        // dahinterliegt: das Siegel deckt den alten Inhalt, und was unter der
        // Adresse des Hauses steht, soll niemand unbemerkt austauschen können.
        publicListed: existing ? (existing.publicListed && !fFile) : false,
        createdByDeviceId: existing?.createdByDeviceId ?? actorDeviceId,
        createdAt: existing?.createdAt,
        createProof: existing?.createProof,
      });
      try {
        // 5530lr: the upload takes its time. Gone meanwhile, the room (or the right in it) takes no
        // entry: nobody would see it, and its bytes would stay in the house's storage.
        if (!roomSeen()) throw new Error('space_download_room_closed');
        if (!mayPublishDownload(spaceId, roomId, actorDeviceId)) throw new RoomCloudAccessDeniedError('upload', roomId);
        const seal = await sealSpaceDownload(draft);
        saveSpaceDownload(seal ? { ...draft, seal } : draft, existing ? 'update' : 'add');
      } catch (err) {
        // Kein Datensatz → die eben hochgeladenen Bytes zeigt niemand an. Weg
        // damit (nur die NEUEN; die alte Fassung ist unberührt).
        if (uploaded) await dropSpaceDownloadObjects(uploaded).catch(() => {});
        throw err;
      }
      // Erst jetzt, mit gespeichertem Datensatz, gehen die alten Objekte. Die
      // Funktion liest die Ablage selbst nach und lässt alles liegen, wenn sie
      // noch auf die alte Fassung zeigt.
      if (existing && uploaded) void dropSupersededDownloadObjects(existing).catch(() => {});
      if (fAccess === 'bound') void distributeDownloadEntitlements(spaceId, entryId);
      setFormOpen(false);
      resetForm();
      setVersion((v) => v + 1);
      // Die öffentliche Seite wird vom Gründer gepusht (Card 6.94, Schritt D).
      // Auch beim blossen Ersetzen nötig: die Freigabe fällt dabei weg, und
      // dann muss die Datei auch draussen verschwinden.
      if (isFounder) void broadcastPublicDownloads(spaceId);
    } catch (err) {
      if (fFile && !roomSeen()) tellFileFailure(t('spaceDownloads.notUploadedRoomHidden', { file: title, room: roomName }));
      else if (pageShown()) setError(explain(err));
      // A change without a new file went with its room or its page: no file was lost.
      else if (fFile) tellFileFailure(t('spaceCloud.notUploaded', { file: title }), knownReason(err));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }, [editId, fTitle, fDesc, fVersion, fAccess, fFile, spaceId, roomId, actorDeviceId, isFounder, resetForm, explain, knownReason, pageShown, t]);

  /**
   * OFFENER Eintrag: als Datei heraus. Das ist der Sinn der Sorte — sie darf
   * frei weitergegeben werden.
   */
  const fileSaves = useFileSaves();
  const handleDownload = useCallback(async (entry: SpaceIndexDownloadRecord) => {
    setBusy(entry.id);
    setError(null);
    fileSaves.clear();
    try {
      const content = await fetchSpaceDownloadContent({
        entry,
        onProgress: (done, total) => setProgress(total > 0 ? done / total : null),
      });
      if (!content) throw new NoBridgeOnlineError();
      saveToDisk(fileSaves, entry, content);
    } catch (err) {
      downloadFailed(entry, err);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }, [downloadFailed, fileSaves]);

  /**
   * GEBUNDENER Eintrag: in der App ansehen. Es gibt hier bewusst keinen Weg in
   * den Dateimanager — der Klartext lebt nur, solange der Betrachter offen ist
   * (**S16**).
   */
  const handleOpenBound = useCallback(async (entry: SpaceIndexDownloadRecord) => {
    setBusy(entry.id);
    setError(null);
    setStoreIssue(null);
    setEvictedNote(false);
    try {
      const content = await openBoundDownload(entry);
      // The page went meanwhile: nothing shows the content any more, so it is given back here.
      if (!pageShown()) { content.release(); return; }
      setEvictedNote(!!content.wasEvicted);
      setViewing({ content, title: entry.title });
    } catch (err) {
      downloadFailed(entry, err);
    } finally {
      setBusy(null);
    }
  }, [downloadFailed, pageShown]);

  /** Die lokale Kopie wieder hergeben — der Eintrag bleibt, nur die Bytes gehen. */
  const handleDropFromDevice = useCallback(async (entry: SpaceIndexDownloadRecord) => {
    setBusy(entry.id);
    setError(null);
    try {
      await dropVaultEntry(entry.spaceId, entry.id);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(null);
    }
  }, [explain]);

  const handleRemove = useCallback(async (entry: SpaceIndexDownloadRecord) => {
    setBusy(entry.id);
    setError(null);
    try {
      await removeSpaceDownload(entry.id);
      setVersion((v) => v + 1);
      if (isFounder) void broadcastPublicDownloads(spaceId);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(null);
    }
  }, [explain, isFounder, spaceId]);

  const handleTogglePublic = useCallback(async (entry: SpaceIndexDownloadRecord, next: boolean) => {
    // Das Siegel wird dabei voll geprüft (Krypto) — das dauert einen Moment.
    setBusy(entry.id);
    try {
      const saved = await setSpaceDownloadPublic(entry.id, next);
      if (!saved) setError(t('spaceDownloads.errPublicRefused'));
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(null);
      setPublicTarget(null);
      setVersion((v) => v + 1);
    }
    void broadcastPublicDownloads(spaceId);
  }, [t, explain, spaceId]);

  const menuFor = useCallback((entry: SpaceIndexDownloadRecord): AppMenuAction[] => {
    const actions: AppMenuAction[] = [];
    if (canPublish) {
      actions.push({
        id: 'edit', label: t('spaceDownloads.edit'), icon: Pencil,
        onClick: () => openEdit(entry),
      });
    }
    if (isFounder && entry.access === 'open') {
      actions.push({
        id: 'public',
        label: entry.publicListed ? t('spaceDownloads.unpublish') : t('spaceDownloads.publish'),
        icon: Globe,
        onClick: () => setPublicTarget(entry),
      });
    }
    if (entry.access === 'bound' && maySeal) {
      actions.push({
        id: 'grants', label: t('spaceDownloads.manageGrants'), icon: KeyRound,
        onClick: () => setGrantTarget(entry),
      });
    }
    if (entry.access === 'bound' && onDevice.has(entry.id)) {
      actions.push({
        id: 'drop-local', label: t('spaceDownloads.dropFromDevice'), icon: HardDriveDownload,
        onClick: () => void handleDropFromDevice(entry),
      });
    }
    if (canRemove) {
      actions.push({
        id: 'remove', label: t('spaceDownloads.remove'), icon: Trash2, danger: true,
        onClick: () => void handleRemove(entry),
      });
    }
    return actions;
  }, [canPublish, canRemove, isFounder, maySeal, onDevice, t, openEdit, handleRemove, handleDropFromDevice]);

  return (
    <div ref={pageRef} className="space-y-3">
      {!hasStorage && (
        <NoticeBox tone="accent">{t('spaceDownloads.noStorage')}</NoticeBox>
      )}
      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
      <InlineError>{formOpen ? null : error}</InlineError>
      {/* Große Dateien laufen in Stücken — ohne Zahl sähe es aus, als hinge es. */}
      {/* Ansage-Bereich steht vorher schon da (0.1.64), wie bei den beiden folgenden. */}
      <LiveRegion tone="polite">
        {progress != null && (
          <NoticeBox tone="info">
            {t('spaceDownloads.progressBusy', { percent: Math.round(progress * 100) })}
          </NoticeBox>
        )}
      </LiveRegion>
      {/* „Geht nicht" bekommt einen Grund — und zwar dort, wo es nicht ging. */}
      <LiveRegion tone="polite">
        {storeIssue && (
          <NoticeBox tone="warning">
            {storeIssue.reason === 'limit'
              ? t('spaceDownloads.storeIssueLimit', {
                  capacity: formatBytes(storeIssue.capacityBytes ?? 0),
                })
              : storeIssue.reason === 'device'
                ? t('spaceDownloads.storeIssueDevice', {
                    capacity: formatBytes(storeIssue.capacityBytes ?? 0),
                  })
                : t('spaceDownloads.storeIssueError')}
          </NoticeBox>
        )}
      </LiveRegion>
      <LiveRegion tone="polite">
        {evictedNote && <NoticeBox tone="info">{t('spaceDownloads.noteEvicted')}</NoticeBox>}
      </LiveRegion>
      {/* Steht irgendwo „Auf diesem Gerät", ohne dass der Browser die
          Dauerhaft-Zusage gegeben hat, verspricht das Abzeichen mehr, als wir
          halten können — dann steht die Wahrheit einmal darüber (**S7**).
          Einmal, nicht an jedem Eintrag: die App bleibt ruhig (**P13**). */}
      {onDevice.size > 0 && storageMayBeEvicted() && (
        <NoticeBox tone="info">{t('spaceDownloads.mayEvictNote')}</NoticeBox>
      )}

      {entries.length === 0 && (
        <div className="text-center py-8 text-fg-muted">
          <Package size={24} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
          <p className="text-sm font-medium text-fg">{t('spaceDownloads.emptyTitle')}</p>
          <p className="text-xs mt-1">
            {canPublish ? t('spaceDownloads.emptyHintWrite') : t('spaceDownloads.emptyHintRead')}
          </p>
        </div>
      )}

      {entries.map((entry) => {
        const actions = menuFor(entry);
        const sealed = sealOk[entry.id] === true;
        return (
          <div key={entry.id} className="p-3 bg-surface rounded-xl border border-line">
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-fg truncate">{entry.title}</span>
                  {entry.version && <Badge tone="neutral">{entry.version}</Badge>}
                </div>
                {entry.description && (
                  <p className="text-xs text-fg-muted mt-0.5">{entry.description}</p>
                )}
                <div className="text-xs text-fg-muted mt-1 truncate">
                  {entry.fileName} · {formatBytes(entry.sizeBytes)}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                  <Badge
                    tone={entry.access === 'bound' ? 'indigo' : 'neutral'}
                    icon={entry.access === 'bound' ? Lock : undefined}
                  >
                    {entry.access === 'bound' ? t('spaceDownloads.kindBound') : t('spaceDownloads.kindOpen')}
                  </Badge>
                  <Badge
                    tone={sealed ? 'green' : 'warning'}
                    icon={sealed ? ShieldCheck : ShieldOff}
                  >
                    {sealed ? t('spaceDownloads.sealed') : t('spaceDownloads.unsealed')}
                  </Badge>
                  {entry.publicListed && (
                    <Badge tone="amber" icon={Globe}>
                      {t('spaceDownloads.publicBadge')}
                    </Badge>
                  )}
                  {entry.access === 'bound' && onDevice.has(entry.id) && (
                    <Badge tone="neutral" icon={Smartphone}>
                      {t('spaceDownloads.onDeviceBadge')}
                    </Badge>
                  )}

                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {/* Zwei Sorten, zwei Handlungen: offen wird GELADEN (Datei
                    heraus), gebunden wird GEÖFFNET (nur in der App).

                    `icon` statt `sm`: ein Knopf, der NUR ein Symbol trägt, misst
                    mit `sm` 40 px breit (44 hoch, aber `px-3` um ein 16-px-Symbol)
                    und reißt damit das Antipp-Ziel (**R5**). Gemessen an der
                    Bibliothek, hier gilt dasselbe. */}
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => void (entry.access === 'bound'
                    ? handleOpenBound(entry)
                    : handleDownload(entry))}
                  disabled={busy === entry.id}
                  aria-label={entry.access === 'bound'
                    ? t('spaceDownloads.openAria', { title: entry.title })
                    : t('spaceDownloads.downloadAria', { title: entry.title })}
                >
                  {busy === entry.id
                    ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    : entry.access === 'bound'
                      ? <Eye size={16} aria-hidden="true" />
                      : <Download size={16} aria-hidden="true" />}
                </Button>
                {actions.length > 0 && (
                  <AppMenu
                    actions={actions}
                    trigger={<AppMenuDotsButton label={t('spaceDownloads.menuAria', { title: entry.title })} />}
                  />
                )}
              </div>
            </div>
            {entry.access === 'open' && <FileSaveResult save={fileSaves.at(entry.id)} className="mt-2" />}
          </div>
        );
      })}

      {canPublish && (
        <AddEntryButton
          label={t('spaceDownloads.add')}
          icon={Upload}
          onClick={openNew}
          disabled={!hasStorage}
          ariaLabel={t('spaceDownloads.addAria')}
        />
      )}

      {/* Einstellen / Ersetzen */}
      <CenteredDialog open={formOpen} onClose={() => { setFormOpen(false); resetForm(); }}>
        <DialogTitle className="text-lg font-bold text-fg mb-1">
          {editId ? t('spaceDownloads.editTitle') : t('spaceDownloads.addTitle')}
        </DialogTitle>
        <DialogDescription className="text-xs text-fg-muted mb-3">
          {t('spaceDownloads.formIntro')}
        </DialogDescription>
        <div className="space-y-3">
          <TextField
            value={fTitle}
            onChange={setFTitle}
            label={t('spaceDownloads.fieldTitle')}
            placeholder={t('spaceDownloads.fieldTitlePlaceholder')}
            ariaLabel={t('spaceDownloads.fieldTitle')}
            autoFocus
          />
          <TextField
            value={fDesc}
            onChange={setFDesc}
            label={t('spaceDownloads.fieldDesc')}
            form="multiline"
            ariaLabel={t('spaceDownloads.fieldDesc')}
          />
          <TextField
            value={fVersion}
            onChange={setFVersion}
            label={t('spaceDownloads.fieldVersion')}
            placeholder={t('spaceDownloads.fieldVersionPlaceholder')}
            ariaLabel={t('spaceDownloads.fieldVersion')}
          />
          <div>
            <label
              htmlFor="space-download-file"
              className="block text-xs font-medium text-fg-muted mb-1"
            >
              {editId ? t('spaceDownloads.fieldFileReplace') : t('spaceDownloads.fieldFile')}
            </label>
            <input
              id="space-download-file"
              ref={fileInputRef}
              type="file"
              onChange={(e) => setFFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-fg-muted file:me-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:bg-surface-2 file:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
              aria-label={editId ? t('spaceDownloads.fieldFileReplace') : t('spaceDownloads.fieldFile')}
            />
          </div>
          <RadioCardGroup<SpaceDownloadAccess>
            ariaLabel={t('spaceDownloads.kindAria')}
            value={fAccess}
            onChange={setFAccess}
            options={[
              {
                value: 'open',
                label: t('spaceDownloads.kindOpen'),
                description: t('spaceDownloads.kindOpenHint'),
                icon: <Download size={18} aria-hidden="true" />,
              },
              {
                value: 'bound',
                label: t('spaceDownloads.kindBound'),
                description: t('spaceDownloads.kindBoundHint'),
                icon: <Lock size={18} aria-hidden="true" />,
              },
            ]}
          />

          {/* Was der Schutz hält und was nicht — an DIESER Stelle, bevor die
              Sorte gewählt ist, nicht in einer Hilfe-Seite. Wer eine Datei
              gebunden einstellt, sagt seinen Leuten damit etwas zu; er soll
              vorher wissen, was davon trägt (**S7**). Zwei Boxen wie am
              Öffentlich-Schalter: die eine sagt, was hält, die andere, wo es
              aufhört. */}
          {fAccess === 'bound' && (
            <>
              <NoticeBox tone="info">{t('spaceDownloads.kindBoundHolds')}</NoticeBox>
              <NoticeBox tone="warning">{t('spaceDownloads.kindBoundLimit')}</NoticeBox>
            </>
          )}
          {/* Vor dem Versuch, nicht danach: ein großer OFFENER Eintrag geht am
              Stück hinaus, und das kann auf einem kleinen Gerät scheitern. Die
              Wahl steht direkt darüber (**P14**). */}
          {fAccess === 'open' && fFile != null
            && fFile.size > downloadLimits().openSingleWarnBytes && fFile.size <= downloadLimits().openSingleMaxBytes && (
            <NoticeBox tone="warning">
              {t('spaceDownloads.openBigWarn', { size: formatBytes(fFile.size) })}
            </NoticeBox>
          )}
        </div>
        {/* 5530lw: what stopped the save stands in the form; on the page behind it nobody saw it. */}
        <InlineError className="mt-3">{error}</InlineError>
        <div className="flex justify-end gap-2 mt-4">
          <DialogClose asChild>
            <Button variant="ghost">{t('common.cancel')}</Button>
          </DialogClose>
          <Button
            onClick={() => void handleSave()}
            disabled={!fTitle.trim() || (!editId && !fFile) || busy != null || !hasStorage}
          >
            {busy == null
              ? t('common.save')
              : progress != null
                ? t('spaceDownloads.savingPercent', { percent: Math.round(progress * 100) })
                : t('spaceDownloads.saving')}
          </Button>
        </div>
      </CenteredDialog>

      {/* Öffentliche Seite — der Schalter sagt vorher, was er bedeutet */}
      <CenteredDialog open={publicTarget != null} onClose={() => setPublicTarget(null)}>
        <DialogTitle className="text-lg font-bold text-fg mb-1">
          {t('spaceDownloads.publicTitle')}
        </DialogTitle>
        <DialogDescription className="text-xs text-fg-muted mb-3">
          {publicTarget?.title ?? ''}
        </DialogDescription>
        {publicTarget && !publicTarget.publicListed && (
          <>
            {/* Was hier steht, gehört an DIESE Stelle — nicht in eine
                Hilfe-Seite. Wer den Schalter umlegt, soll es vorher gelesen
                haben. */}
            <NoticeBox tone="danger">{t('spaceDownloads.publicWarnReach')}</NoticeBox>
            <NoticeBox tone="warning" className="mt-2">
              {imprintThere ? t('spaceDownloads.publicWarnLiability')
                : `${t('spaceDownloads.publicWarnLiabilityOnly')}${imprintThere === false ? ` ${t('spaces.siteImprintMissing')}` : ''}`}
            </NoticeBox>
            {sealOk[publicTarget.id] !== true && (
              <NoticeBox tone="accent" className="mt-2">{t('spaceDownloads.publicNeedsSeal')}</NoticeBox>
            )}
          </>
        )}
        {publicTarget?.publicListed && (
          <NoticeBox tone="info">{t('spaceDownloads.publicRemoveHint')}</NoticeBox>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <DialogClose asChild>
            <Button variant="ghost">{t('common.cancel')}</Button>
          </DialogClose>
          <Button
            variant={publicTarget?.publicListed ? 'ghost' : 'primary'}
            onClick={() => { if (publicTarget) void handleTogglePublic(publicTarget, !publicTarget.publicListed); }}
            disabled={!publicTarget || busy === publicTarget.id
              || (!publicTarget.publicListed && sealOk[publicTarget.id] !== true)}
          >
            {publicTarget?.publicListed ? t('spaceDownloads.unpublish') : t('spaceDownloads.publishConfirm')}
          </Button>
        </div>
      </CenteredDialog>

      {/* Wer darf einen gebundenen Eintrag öffnen */}
      <CenteredDialog open={grantTarget != null} onClose={() => { setGrantTarget(null); setGrantError(false); }}>
        <DialogTitle className="text-lg font-bold text-fg mb-1">
          {t('spaceDownloads.grantsTitle')}
        </DialogTitle>
        <DialogDescription className="text-xs text-fg-muted mb-3">
          {t('spaceDownloads.grantsIntro')}
        </DialogDescription>
        <div className="space-y-1 max-h-[50vh] overflow-y-auto">
          {grantTarget && spaceMembers
            .filter((m) => !memberHasDevice(m, actorDeviceId))
            .map((m) => {
              const granted = listDownloadGrants(spaceId, grantTarget.id)
                .some((g) => g.memberDeviceId === m.deviceId);
              const name = memberDisplayName({ deviceId: m.deviceId, displayName: m.displayName ?? '' });
              return (
                <div key={m.deviceId} className="flex items-center gap-3 py-2">
                  <span className="flex-1 min-w-0 text-sm text-fg truncate">{name}</span>
                  <Toggle
                    checked={granted}
                    onChange={(next) => {
                      const ok = next
                        ? grantDownloadAccess({
                          spaceId, entryId: grantTarget.id, memberDeviceId: m.deviceId,
                        })
                        : revokeDownloadAccess(spaceId, grantTarget.id, m.deviceId);
                      setGrantError(!ok);
                      void distributeDownloadEntitlements(spaceId, grantTarget.id);
                      setVersion((v) => v + 1);
                    }}
                    aria-label={t('spaceDownloads.grantToggleAria', { name })}
                  />
                </div>
              );
            })}
        </div>
        <InlineError>{grantError ? t('spaceDownloads.errGrantNotStored') : null}</InlineError>
        <NoticeBox tone="info" className="mt-3">{t('spaceDownloads.grantsRevokeHint')}</NoticeBox>
        <div className="flex justify-end mt-4">
          <DialogClose asChild>
            <Button>{t('common.done')}</Button>
          </DialogClose>
        </div>
      </CenteredDialog>

      {/* Gebundenen Inhalt ansehen — die einzige Stelle, an der sein Klartext
          sichtbar wird, und die gibt ihn nicht heraus (Card 6.95). */}
      <BoundDownloadViewer
        content={viewing?.content ?? null}
        title={viewing?.title ?? ''}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}
