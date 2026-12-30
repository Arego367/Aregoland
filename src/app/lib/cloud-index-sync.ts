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
 * Since A6 this index is the only source: `cloud-api.ts` reads and writes it
 * directly, the former server tables are gone.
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
 *
 * Since 3642 (card 10) the pots' rules run in the core (`core/src/cards/cloud/
 * index.rs`, cards module, card 0.134.5): reading, last-write-wins with the
 * deletion notes, removal final for minted ids, the stamp of the user writers.
 * This file is the adapter — the key declarations, the sync-engine
 * registration, `syncUpsert`/`syncRemove` and the window events stay here.
 * Before the cards module stands a call throws `CoreNotReady`: the cloud screen
 * waits for it in its loading state, the pots register once it is there, the
 * receivers that read the index wait for it.
 */

import { definePot, registerSyncPot, syncUpsert, syncRemove, type SyncPot } from "@/app/lib/sync-engine";
import { type LocalKey, localKey } from "@/app/lib/local-store";
import { actCard, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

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
  /** 2996p: ms when the CURRENT content was uploaded (new version, restore).
   *  Absent = content never replaced since 2996p → `createdAt`. */
  contentAt?: number | null;
  /** Bei Lesezeichen-Datei gesetzt — externe Share-Adresse. */
  externalUrl?: string | null;
  /** ISO-Datum „darf ab dann gelöscht werden". */
  deletableAfter?: string | null;
  /** Cross-Owner-Patient-Kopie aus einer Haus-Wolke. */
  sourceSpaceId?: string | null;
  sourceSpaceFileId?: string | null;
  sourceSpaceName?: string | null;
  /** 6878: when the house deleted that file for good (`house-file-gone.ts`). */
  sourceDeletedAt?: string | null;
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
  /**
   * Companion mirror image (851) that belonged to this content. Archived with
   * the content so a restore brings the matching preview back, and purged with
   * the version bytes. Absent on records archived before 2949.
   */
  previewStorageKey?: string | null;
  previewProvider?: string | null;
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

// ── Topf-Registry: Kind → Storage-Key, Lösch-Notiz-Topf ──────────────────────
// (The UI event of each kind is named by the core with every change.)

interface StoreMeta {
  key: LocalKey;
  pot: SyncPot<CloudIndexRecord>;     // Lösch-Notiz-Topf (Aufgabe 370)
}

const CLOUD_INDEX_FOLDER_KEY = localKey("aregoland_cloud_index_folders", { travels: "pot", pot: "cloudidx_folder" });
const CLOUD_INDEX_FILE_KEY = localKey("aregoland_cloud_index_files", { travels: "pot", pot: "cloudidx_file" });
const CLOUD_INDEX_FILE_VERSION_KEY = localKey("aregoland_cloud_index_versions", { travels: "pot", pot: "cloudidx_version" });
const CLOUD_INDEX_FILE_TAG_KEY = localKey("aregoland_cloud_index_tags", { travels: "pot", pot: "cloudidx_tag" });
const CLOUD_INDEX_REPLICA_KEY = localKey("aregoland_cloud_index_replicas", { travels: "pot", pot: "cloudidx_replica" });
const CLOUD_INDEX_SETTINGS_KEY = localKey("aregoland_cloud_index_settings", { travels: "pot", pot: "cloudidx_settings" });
const CLOUD_INDEX_PROVIDER_ACCOUNT_REF_KEY = localKey("aregoland_cloud_index_providers", { travels: "pot", pot: "cloudidx_provider" });

const STORE: Record<CloudIndexKind, StoreMeta> = {
  folder:             { key: CLOUD_INDEX_FOLDER_KEY,    pot: definePot<CloudIndexRecord>('cloudidx_folder') },
  file:               { key: CLOUD_INDEX_FILE_KEY,      pot: definePot<CloudIndexRecord>('cloudidx_file') },
  fileVersion:        { key: CLOUD_INDEX_FILE_VERSION_KEY,   pot: definePot<CloudIndexRecord>('cloudidx_version') },
  fileTag:            { key: CLOUD_INDEX_FILE_TAG_KEY,       pot: definePot<CloudIndexRecord>('cloudidx_tag') },
  replica:            { key: CLOUD_INDEX_REPLICA_KEY,   pot: definePot<CloudIndexRecord>('cloudidx_replica') },
  settings:           { key: CLOUD_INDEX_SETTINGS_KEY,   pot: definePot<CloudIndexRecord>('cloudidx_settings') },
  providerAccountRef: { key: CLOUD_INDEX_PROVIDER_ACCOUNT_REF_KEY,  pot: definePot<CloudIndexRecord>('cloudidx_provider') },
};

export const CLOUD_INDEX_KINDS = Object.keys(STORE) as CloudIndexKind[];

/** Every pot key of the cloud index — the storage-full notice of the cloud screen watches them (2949t). */
export const CLOUD_INDEX_STORAGE_KEYS: readonly LocalKey[] = CLOUD_INDEX_KINDS.map((k) => STORE[k].key);

/** 7093: what the core fires when a folder, a file or a tag of the own cloud changed (`index.rs`) — an open list hears them (`use-cloud-index-live`). */
export const CLOUD_INDEX_LIST_EVENTS: readonly string[] = [
  "aregoland-cloud-index-folders-changed", "aregoland-cloud-index-files-changed", "aregoland-cloud-index-tags-changed",
];
/** The same for the list of provider accounts. */
export const CLOUD_INDEX_ACCOUNT_EVENTS: readonly string[] = ["aregoland-cloud-index-providers-changed"];

// ── Helfer ───────────────────────────────────────────────────────────────────

/** A TypeError the index code throws stays a TypeError for the caller. */
function core<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Cloud, { index: q }));

interface Done<R> { ret: R; events: string[]; stampedAt?: string | null }

/** One action of the index; its window events are fired in the core's order. */
function act<R>(a: Record<string, unknown>): Done<R> {
  const done = core(() => actCard<Done<R>>(CoreCard.Cloud, { index: a }));
  for (const name of done.events) dispatch(name);
  return done;
}

/** Stempelt ein Objekt mit `updatedAt = jetzt` (the core's clock). */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  return { ...obj, updatedAt: ask<string>({ q: "stamp" }) };
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Lese-Helfer für Konsumenten (A2/A3) ──────────────────────────────────────

/**
 * Alle Records einer Art aus der lokalen Ablage (typisiert über den Aufrufer).
 * Read with a refused write's shelf (`readLocal`); a stored text that is no
 * JSON reads as empty.
 */
export function readRecords<T extends CloudIndexRecord = CloudIndexRecord>(kind: CloudIndexKind): T[] {
  return JSON.parse(ask<string>({ q: "records", kind })) as T[];
}

/** Ein einzelner Record nach id, oder undefined. */
export function readRecord<T extends CloudIndexRecord = CloudIndexRecord>(
  kind: CloudIndexKind,
  id: string,
): T | undefined {
  const text = ask<string | null>({ q: "record", kind, id });
  return text === null ? undefined : (JSON.parse(text) as T);
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/**
 * True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. Last write
 * wins on `updatedAt`; a deletion note not older than the record keeps it out,
 * and for folders, files and versions any note is final (the core, `index.rs`).
 * Store first, then clear the note and announce (F6).
 */
export function internalSaveRecord(kind: CloudIndexKind, record: CloudIndexRecord): boolean {
  return act<boolean>({ op: "save", kind, record: JSON.stringify(record) }).ret;
}

/** True when the record was there and is gone; a refused write says false. */
export function internalRemoveRecord(kind: CloudIndexKind, id: string): boolean {
  return act<boolean>({ op: "remove", kind, id }).ret;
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
): boolean {
  // `keys`: a member that is there as `undefined` keeps the slot of the stamp.
  const keys = record && typeof record === "object" ? Object.keys(record) : null;
  const done = act<boolean>({ op: "saveStamped", kind, record: JSON.stringify(record), keys });
  const stamped = done.stampedAt ? { ...record, updatedAt: done.stampedAt } : record;
  syncUpsert(STORE[kind].pot, stamped);
  return done.ret;
}

/** User-Action: einen Record lokal entfernen UND die Löschung verteilen. */
export function removeAndBroadcastRecord(kind: CloudIndexKind, id: string): void {
  internalRemoveRecord(kind, id);
  // syncRemove hinterlässt die Lösch-Notiz (gegen Wiederbelebung durch Dritt-Gerät).
  syncRemove(STORE[kind].pot, id);
}

/** A record the core already saved (the wallet, 3835h) goes to the linked devices. */
export function broadcastIndexRecord(kind: CloudIndexKind, text: string): void {
  syncUpsert(STORE[kind].pot, JSON.parse(text) as CloudIndexRecord);
}

/** A record the core already removed: the removal (with its deletion note) goes out. */
export function broadcastIndexRemoval(kind: CloudIndexKind, id: string): void {
  syncRemove(STORE[kind].pot, id);
}

// ── Registrierung am Verteiler (idempotent) ───────────────────────────────────

let cloudIndexSyncWired = false;

/**
 * 3642: the pots read and write through card 10 in the core's cards module,
 * which loads after the first paint — so they register once it stands. An
 * entry that arrives before is „missed" by the engine (unknown pot): the marker
 * stays and the next exchange brings it again (3630f), nothing is lost.
 */
export function initCloudIndexSync(): Promise<void> {
  if (cloudIndexSyncWired) return Promise.resolve();
  cloudIndexSyncWired = true;
  return whenCards().then(registerCloudIndexPots);
}

function registerCloudIndexPots(): void {
  for (const kind of CLOUD_INDEX_KINDS) {
    const meta = STORE[kind];
    registerSyncPot<CloudIndexRecord>({
      pot: meta.pot,
      idOf: (r) => r.id,
      updatedAtOf: (r) => r.updatedAt ?? "",
      applyUpsert: (r) => internalSaveRecord(kind, r),
      applyRemove: (id) => internalRemoveRecord(kind, id),
      readState: () => readRecords(kind),
    });
  }
}
