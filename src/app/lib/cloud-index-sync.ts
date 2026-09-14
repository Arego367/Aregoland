/**
 * Cloud-Index-Sync — der Metadaten-Index der NUTZER-Wolke (Dateinamen, Ordner,
 * Größen, Versionen, Tags, Replikate, Einstellungen und
 * die Anbieter-Konten-Referenzen) lebt künftig lokal auf dem Gerät und gleicht
 * sich P2P zwischen den verknüpften Geräten desselben EUDI-Hash über den
 * `device-sync.ts`-Kanal ab (Aufgabe 524a, Schritt A1). Pattern wie
 * `calendar-sync.ts` / `tasks-sync.ts`.
 *
 * Hintergrund (Aras-Entscheidung 521, Verstoß 1): Bislang hielt der Server diesen
 * Index in 16+ Tabellen (Klartext-Dateinamen, Ordner-Hierarchie, Versionen,
 * Replikat-Tracking …). Das verstößt gegen die EISERNE REGEL „der Server speichert
 * nichts" — schon ein verschlüsselter Index wäre Server-Wissen. Hier wird der
 * Index zur reinen Geräte-Sync-Domäne: das Hauptgerät ist die Quelle der Wahrheit,
 * weitere Geräte ziehen ihn P2P nach. Die Datei-BYTES liegen weiter beim externen
 * Anbieter; nur die Metadaten wandern.
 *
 * Dieser Schritt (A1) liefert NUR die Domäne + lokale Ablage. Reads (A2),
 * Schreibwege (A3), Anbieter-Konten/PKCE (A4), Haus-Wolke (A5) und der
 * Server-Abbau (A6) folgen in eigenen Schritten. Bis dahin bleiben die
 * Server-Tabellen stehen; `cloud-api.ts` ist hier noch NICHT umverdrahtet.
 *
 * Töpfe (alle in localStorage, gleicher Browser-Origin) — ein Topf je Record-Art:
 *  - `aregoland_cloud_index_folders`     — CloudIndexFolderRecord[]
 *  - `aregoland_cloud_index_files`       — CloudIndexFileRecord[]
 *  - `aregoland_cloud_index_versions`    — CloudIndexFileVersionRecord[]
 *  - `aregoland_cloud_index_tags`        — CloudIndexFileTagRecord[]
 *  - `aregoland_cloud_index_replicas`    — CloudIndexReplicaRecord[]
 *  - `aregoland_cloud_index_settings`    — CloudIndexSettingsRecord[]  (Singleton id 'default')
 *  - `aregoland_cloud_index_providers`   — CloudIndexProviderAccountRecord[]
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt`-Timestamp pro Datensatz.
 * Datensätze ohne `updatedAt` (Bestand) zählen als epoch und werden vom
 * synchronisierten Stand der anderen Geräte ersetzt, sobald dieser eintrifft.
 *
 * Voll-/Delta-Abgleich, LWW und Lösch-Notizen liegen zentral im gemeinsamen
 * Daten-Verteiler (sync-engine.ts); dieses Modul registriert die sieben Töpfe.
 */

import { definePot, registerSyncPot, syncUpsert, syncRemove, type SyncPot } from "@/app/lib/sync-engine";
import {
  clearTombstone,
  isResurrection,
} from "@/app/lib/device-sync-tombstones";
import { readLocal, writeLocal, type LocalKey, localKey } from "@/app/lib/local-store";

// ── Record-Typen ─────────────────────────────────────────────────────────────
//
// Alle Records tragen `id` (stabiler Schlüssel) + `updatedAt` (ISO, echter
// Änderungs-Zeitpunkt für LWW). Anders als auf dem Server liegen Namen/Adressen
// hier im KLARTEXT — der Index ist die lokale Wahrheit des Nutzers auf seinem
// eigenen Gerät; verschlüsselt wird erst auf der Wire (device-sync-Umschlag).

interface CloudIndexBase {
  id: string;
  updatedAt: string;
}

/** Ordner der Nutzer-Wolke (Server: user_cloud_folders). */
export interface CloudIndexFolderRecord extends CloudIndexBase {
  parentFolderId: string | null;
  name: string;
  storageProvider: string;
  storageConfig: Record<string, unknown> | null;
  /** Lesezeichen-Modus (Card 10.1 Modell b). */
  bookmarkMode?: boolean;
  /**
   * Auslagern-Filter (577d, Card 10.20): welche Datei-Arten dieses Ordners in
   * die Wolke ausgelagert + bereinigt werden. `{ kinds, extensions }` aus
   * `cloud-offload.ts`. Fehlt/null → der Ordner lagert nicht aus.
   */
  offloadFilter?: { kinds: string[]; extensions: string[] } | null;
  createdAt: number;
}

/** Datei der Nutzer-Wolke (Server: user_cloud_files). Bytes bleiben beim Anbieter. */
export interface CloudIndexFileRecord extends CloudIndexBase {
  folderId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: string;
  storageKey: string;
  createdAt: number;
  /** Bei Lesezeichen-Datei gesetzt — externe Share-Adresse. */
  externalUrl?: string | null;
  /** ISO-Datum „darf ab dann gelöscht werden". */
  deletableAfter?: string | null;
  /** Cross-Owner-Patient-Kopie aus einer Haus-Wolke. */
  sourceSpaceId?: string | null;
  sourceSpaceFileId?: string | null;
  sourceSpaceName?: string | null;
  receivedAt?: string | null;
  /** ISO-Timestamp wenn im Papierkorb, sonst null. */
  deletedAt?: string | null;
  /** Per-Datei-Retention-Override; null = Default aus den Settings. */
  retentionMode?: 'all' | 'count' | 'days' | null;
  retentionValue?: number | null;
  /**
   * 851 Stufe 2 „Behalten je Gerät": Anbieter + Schlüssel eines WINZIGEN
   * Spiegelbild-Companion-Objekts in der eigenen Cloud (OneDrive-Thumbnail-
   * Modell). Nur diese kurzen Strings reisen P2P (kein Index-Bloat); ein
   * „nur Vorschau"-Gerät holt darüber das kleine Spiegelbild statt des Vollbilds.
   */
  previewStorageKey?: string | null;
  previewProvider?: string | null;
}

/** Alte (archivierte) Version einer Datei (Server: user_cloud_file_versions). */
export interface CloudIndexFileVersionRecord extends CloudIndexBase {
  fileId: string;
  storageProvider: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  /** Datum, an dem diese Version ursprünglich hochgeladen wurde. */
  createdAt: string;
  /** Datum, an dem sie als „alte Version" archiviert wurde. */
  archivedAt: string;
}

/** Ein Schlagwort an einer Datei (Server: user_cloud_file_tags). id = `${fileId}:${tag}`. */
export interface CloudIndexFileTagRecord extends CloudIndexBase {
  fileId: string;
  tag: string;
}

/**
 * Replikat-Buchführung: welches Gerät hält die Datei lokal im Cache
 * (Server: user_cloud_file_replicas). id = `${fileId}:${deviceId}`. `online`
 * ist Laufzeit-Zustand und wird NICHT gespeichert.
 */
export interface CloudIndexReplicaRecord extends CloudIndexBase {
  fileId: string;
  deviceId: string;
  status: 'cached' | 'dropped';
  deviceName?: string | null;
}

/** Wolke-Einstellungen des Nutzers (Server: user_cloud_settings). Singleton id 'default'. */
export interface CloudIndexSettingsRecord extends CloudIndexBase {
  defaultRetentionMode: 'all' | 'count' | 'days';
  defaultRetentionValue: number | null;
  /**
   * 524z Baustein 2 — max. Upload-Rate des Direkt-Transfers in Bytes/Sekunde.
   * 0/null = unbegrenzt (Default). Rein client-seitig, kein Server.
   */
  uploadRateLimitBps?: number | null;
  /**
   * 579 — max. Download-Rate des Direkt-Transfers in Bytes/Sekunde.
   * 0/null = unbegrenzt (Default). Rein client-seitig, kein Server.
   */
  downloadRateLimitBps?: number | null;
}

/**
 * Referenz auf ein Anbieter-Konto (z.B. OneDrive/Google Drive oder eine
 * Provider-Chain-Position). Die eigentlichen OAuth-Zugangsdaten gehören
 * client-seitig (PKCE, Schritt A4) — hier nur die nicht-geheime Referenz +
 * Anzeige. id = Anbieter-Schlüssel bzw. Konto-ID.
 */
export interface CloudIndexProviderAccountRecord extends CloudIndexBase {
  provider: string;
  label?: string;
  config: Record<string, unknown>;
  /**
   * 548g — nur bei zentralen Wallet-Konten (`account:<uuid>`, NextCloud/Cred)
   * gesetzt: Gesamt-Kontingent in Bytes (null/fehlt = unbekannt) und der letzte
   * client-direkte Verbindungstest. Ordner-Ketten-Positionen (`folderId:pos`) und
   * PKCE-Konten lassen diese Felder leer.
   */
  quotaBytes?: number | null;
  lastTestAt?: string;
  lastTestOk?: boolean;
  /** 548g — Anlege-Zeitpunkt eines Wallet-Kontos (ms); bleibt stabil, während
   *  `updatedAt` bei jedem Test/Kontingent-Update vorrückt. */
  createdAt?: number;
}

export type CloudIndexRecord =
  | CloudIndexFolderRecord
  | CloudIndexFileRecord
  | CloudIndexFileVersionRecord
  | CloudIndexFileTagRecord
  | CloudIndexReplicaRecord
  | CloudIndexSettingsRecord
  | CloudIndexProviderAccountRecord;

export type CloudIndexKind =
  | 'folder'
  | 'file'
  | 'fileVersion'
  | 'fileTag'
  | 'replica'
  | 'settings'
  | 'providerAccountRef';

/** Snapshot-Nutzlast: pro Record-Art ein Array (leere Arten dürfen fehlen). */
export type CloudIndexSnapshotRecords = Partial<Record<CloudIndexKind, CloudIndexRecord[]>>;

// ── Topf-Registry: Kind → Storage-Key, Lösch-Notiz-Topf, UI-Event ────────────

interface StoreMeta {
  key: LocalKey;
  pot: SyncPot<CloudIndexRecord>;     // Lösch-Notiz-Topf (Aufgabe 370)
  notify: string;  // UI-Reaktivitäts-Event
}

const CLOUD_INDEX_FOLDER_KEY = localKey("aregoland_cloud_index_folders", { travels: "pot", pot: "cloudidx_folder" });
const CLOUD_INDEX_FILE_KEY = localKey("aregoland_cloud_index_files", { travels: "pot", pot: "cloudidx_file" });
const CLOUD_INDEX_FILE_VERSION_KEY = localKey("aregoland_cloud_index_versions", { travels: "pot", pot: "cloudidx_version" });
const CLOUD_INDEX_FILE_TAG_KEY = localKey("aregoland_cloud_index_tags", { travels: "pot", pot: "cloudidx_tag" });
const CLOUD_INDEX_REPLICA_KEY = localKey("aregoland_cloud_index_replicas", { travels: "pot", pot: "cloudidx_replica" });
const CLOUD_INDEX_SETTINGS_KEY = localKey("aregoland_cloud_index_settings", { travels: "pot", pot: "cloudidx_settings" });
const CLOUD_INDEX_PROVIDER_ACCOUNT_REF_KEY = localKey("aregoland_cloud_index_providers", { travels: "pot", pot: "cloudidx_provider" });

const STORE: Record<CloudIndexKind, StoreMeta> = {
  folder:             { key: CLOUD_INDEX_FOLDER_KEY,    pot: definePot<CloudIndexRecord>('cloudidx_folder'),    notify: 'aregoland-cloud-index-folders-changed' },
  file:               { key: CLOUD_INDEX_FILE_KEY,      pot: definePot<CloudIndexRecord>('cloudidx_file'),      notify: 'aregoland-cloud-index-files-changed' },
  fileVersion:        { key: CLOUD_INDEX_FILE_VERSION_KEY,   pot: definePot<CloudIndexRecord>('cloudidx_version'),   notify: 'aregoland-cloud-index-versions-changed' },
  fileTag:            { key: CLOUD_INDEX_FILE_TAG_KEY,       pot: definePot<CloudIndexRecord>('cloudidx_tag'),       notify: 'aregoland-cloud-index-tags-changed' },
  replica:            { key: CLOUD_INDEX_REPLICA_KEY,   pot: definePot<CloudIndexRecord>('cloudidx_replica'),   notify: 'aregoland-cloud-index-replicas-changed' },
  settings:           { key: CLOUD_INDEX_SETTINGS_KEY,   pot: definePot<CloudIndexRecord>('cloudidx_settings'),  notify: 'aregoland-cloud-index-settings-changed' },
  providerAccountRef: { key: CLOUD_INDEX_PROVIDER_ACCOUNT_REF_KEY,  pot: definePot<CloudIndexRecord>('cloudidx_provider'),  notify: 'aregoland-cloud-index-providers-changed' },
};

export const CLOUD_INDEX_KINDS = Object.keys(STORE) as CloudIndexKind[];

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

/** Stempelt ein Objekt mit `updatedAt = jetzt`. */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  return { ...obj, updatedAt: nowIso() };
}

/** Vergleicht zwei `updatedAt`-Werte. Fehlend → epoch (= verliert immer). */
function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: LocalKey, list: unknown): void {
  writeLocal(key, JSON.stringify(list));
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Lese-Helfer für Konsumenten (A2/A3) ──────────────────────────────────────

/** Alle Records einer Art aus der lokalen Ablage (typisiert über den Aufrufer). */
export function readRecords<T extends CloudIndexRecord = CloudIndexRecord>(kind: CloudIndexKind): T[] {
  return safeRead<T>(STORE[kind].key);
}

/** Ein einzelner Record nach id, oder undefined. */
export function readRecord<T extends CloudIndexRecord = CloudIndexRecord>(
  kind: CloudIndexKind,
  id: string,
): T | undefined {
  return readRecords<T>(kind).find((r) => r.id === id);
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/** True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. */
export function internalSaveRecord(kind: CloudIndexKind, record: CloudIndexRecord): boolean {
  const meta = STORE[kind];
  if (isResurrection(meta.pot, record.id, ts(record.updatedAt))) return false;
  const all = safeRead<CloudIndexRecord>(meta.key);
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(meta.pot, record.id);
  safeWrite(meta.key, all);
  dispatch(meta.notify);
  return true;
}

export function internalRemoveRecord(kind: CloudIndexKind, id: string): boolean {
  const meta = STORE[kind];
  const all = safeRead<CloudIndexRecord>(meta.key);
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(meta.key, filtered);
  dispatch(meta.notify);
  return true;
}

// ── Schreib-Helfer (Schreibseite, für A3) ─────────────────────────────────────

/**
 * User-Action: einen Record lokal speichern UND an die verknüpften Geräte
 * verteilen. Stempelt `updatedAt`, falls noch nicht gesetzt.
 */
export function saveAndBroadcastRecord(
  kind: CloudIndexKind,
  record: CloudIndexRecord,
  _mode: 'add' | 'update' = 'update',
): void {
  const stamped = record.updatedAt ? record : stampUpdatedAt(record);
  internalSaveRecord(kind, stamped);
  syncUpsert(STORE[kind].pot, stamped);
}

/** User-Action: einen Record lokal entfernen UND die Löschung verteilen. */
export function removeAndBroadcastRecord(kind: CloudIndexKind, id: string): void {
  internalRemoveRecord(kind, id);
  // syncRemove hinterlässt die Lösch-Notiz (gegen Wiederbelebung durch Dritt-Gerät).
  syncRemove(STORE[kind].pot, id);
}

// ── Registrierung am Verteiler (idempotent) ───────────────────────────────────

let cloudIndexSyncWired = false;

export function initCloudIndexSync(): void {
  if (cloudIndexSyncWired) return;
  cloudIndexSyncWired = true;

  for (const kind of CLOUD_INDEX_KINDS) {
    const meta = STORE[kind];
    registerSyncPot<CloudIndexRecord>({
      pot: meta.pot,
      idOf: (r) => r.id,
      updatedAtOf: (r) => r.updatedAt ?? "",
      applyUpsert: (r) => internalSaveRecord(kind, r),
      applyRemove: (id) => internalRemoveRecord(kind, id),
      readState: () => safeRead<CloudIndexRecord>(meta.key),
    });
  }
}
