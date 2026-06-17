/**
 * Aregoland — Cloud-Geräteabgleich: Sicherungs-Motor + Wiederherstellung
 * (Aufgabe 486n = 486a/486b/486c, „ein Block").
 *
 * Setzt auf das vorhandene Fundament auf:
 *   - Index (Server, nur verschlüsselte Liste):      `cloud-backup-api.ts`   (486h)
 *   - Byte-Transfer CLIENT-DIREKT zur eigenen Cloud:  `cloud-backup-transfer.ts` (486l)
 *   - Verschlüsselung (Schlüssel aus dem Ausweis):    `cloud-crypto.ts`       (486a)
 *   - Wählbarer Umfang pro Gerät:                     `cloud-backup-scope.ts` (486b)
 *   - Cloud-Zugang (P2P-verteilt, nie zum Server):    `cloud-access-sync.ts`  (486k)
 *
 * WAS DIESER MOTOR TUT:
 *   runCloudBackup()  — sammelt pro Inhalts-Typ (Kachel-Struktur) die lokalen Daten,
 *     verschlüsselt sie auf DIESEM Gerät, lädt sie DIREKT in die eigene Cloud des
 *     Nutzers und trägt nur den verschlüsselten Index-Eintrag am Server ein. Lädt
 *     inkrementell: ändert sich ein Inhalts-Typ nicht, wird er nicht erneut hochgeladen.
 *   runCloudRestore() — holt den Index, wählt pro Inhalts-Typ die NEUESTE Datei über
 *     alle eigenen Geräte (neueste Änderung gewinnt), lädt sie aus der eigenen Cloud,
 *     entschlüsselt und schreibt sie lokal zurück. Das ist Aras' „PC verbrennt → neues
 *     Gerät → alles ist wieder da" (486c).
 *
 * DATEN-MODELL (bewusst PRO GERÄT pro Inhalts-Typ EINE Datei):
 *   Jedes Gerät besitzt für jeden Inhalts-Typ genau eine Backup-Datei
 *   (`fileId = base64url("<deviceId>:<category>")`). So überschreiben sich die Geräte
 *   NICHT gegenseitig (kein „stale"-Konflikt), und beim Wiederherstellen gewinnt pro
 *   Inhalts-Typ schlicht der jüngste Stand über alle Geräte. `content_type` trägt im
 *   Klartext die Kategorie (kein Geheimnis), der Datei-/Ordnername ist verschlüsselt.
 *
 * EISERNE REGEL: Bytes liegen NUR in der eigenen Cloud des Nutzers. Der Server hält
 * nur den verschlüsselten Index. Der Schlüssel wird aus dem Ausweis (EUDI-Hash)
 * abgeleitet und verlässt die eigenen Geräte nie. KEIN Server-Puffer.
 *
 * Der I/O-Rand (Speicher, Krypto, Netz) ist als {@link CloudBackupDeps} injizierbar,
 * damit der Backup→Restore-Rundlauf ohne echten Cloud-Bucket testbar ist
 * (`tests/cloud-backup-engine.smoke.mjs`).
 */

import {
  CLOUD_BACKUP_CATEGORIES,
  shouldBackupCategory,
  shouldLoadCategory,
  type CloudBackupCategoryId,
} from '@/app/lib/cloud-backup-scope';
import {
  backupStorageKey,
  commitBackupFile,
  createBackupFolder,
  fetchBackupIndex,
  listBackupFolders,
  type BackupFile,
  type BackupIndex,
} from '@/app/lib/cloud-backup-api';
import {
  uploadBackupObject,
  downloadBackupObject,
  isBackupTransferAvailable,
} from '@/app/lib/cloud-backup-transfer';
import { encryptBackupBlob, decryptBackupBlob, isCloudBackupKeyAvailable } from '@/app/lib/cloud-crypto';
import { loadIdentity, loadAlId, getSigningKey } from '@/app/auth/identity';
import type { SigningKey } from '@/app/auth/crypto';

// ── Kategorie → lokale Speicher-Schlüssel ─────────────────────────────────────
//
// Spiegelt die `BACKUP_KEYS`/`SETTINGS_KEYS` aus `backup.ts`, gruppiert nach der
// App-Kachel-Struktur (Aras' Entscheidung 486a/486d). Statische Schlüssel +
// optionale dynamische Präfixe (Chats schreiben pro Raum eigene Schlüssel).
// `cloudFiles`/`chatMedia` haben heute keine lokal einsammelbare Quelle (die
// Wolke-Liste führt der Server pro Gerät, Medien liegen on-demand als Einzel-
// Dateien) — sie bleiben hier leer und werden übersprungen, bis ihre Quelle steht.

interface CategorySource {
  keys: string[];
  /** Dynamische Präfixe — alle passenden Schlüssel werden mitgenommen. */
  prefixes?: string[];
  /** Diese Kategorie betrifft DIESES Gerät (Einstellungen) — Info für die Doku. */
  perDevice?: boolean;
}

/**
 * Konto-Anker: AL-ID, privater Schlüssel und EUDI-Hash. Wird IMMER mitgesichert
 * (vgl. `cloud-backup-scope`: `identity` ist bewusst keine abwählbare Kategorie),
 * sonst ließe sich auf einem neuen Gerät gar nichts entschlüsseln/wiederherstellen.
 */
const ACCOUNT_KEYS = ['aregoland_identity', 'aregoland_eudi_hash', 'aregoland_al_id'];

const CATEGORY_SOURCES: Record<CloudBackupCategoryId, CategorySource> = {
  profile: { keys: ['aregoland_profile'] },
  people: { keys: ['aregoland_contacts', 'aregoland_contact_categories', 'aregoland_contact_status', 'aregoland_blocked'] },
  calendar: {
    keys: [
      'aregoland_calendar_events', 'aregoland_calendar_time_blocks', 'aregoland_calendar_labels',
      'aregoland_calendar_birthdays', 'aregoland_calendar_days_config', 'aregoland_calendar_layers',
      'aregoland_calendar_event_defaults',
    ],
  },
  tasks: { keys: ['aregoland_tasks', 'aregoland_task_lists'] },
  spaces: { keys: ['aregoland_spaces', 'aregoland_spaces_order', 'aregoland_space_appearance', 'aregoland_deleted_spaces', 'aregoland_space_versions'] },
  world: { keys: ['aregoland_world_filters', 'aregoland_world_lists', 'aregoland_world_seen', 'aregoland_world_settings'] },
  settings: {
    perDevice: true,
    keys: [
      'aregoland_language', 'aregoland_dark_mode', 'aregoland_discoverable', 'aregoland_start_screen',
      'aregoland_tabs', 'aregoland_notifications', 'aregoland_privacy_visibility', 'aregoland_fsk',
      'aregoland_child_profiles', 'aregoland_child_settings',
    ],
  },
  cloudFiles: { keys: [] },
  chats: { keys: ['aregoland_chats'], prefixes: ['aregoland_msg_', 'aregoland_chatbg_'] },
  chatMedia: { keys: [] },
};

/** Sichtbare deutsche Ordnernamen (Kachel-Struktur, Aras' Wunsch). */
const CATEGORY_FOLDER: Record<CloudBackupCategoryId, string> = {
  profile: 'Profil',
  people: 'Menschen',
  calendar: 'Kalender',
  tasks: 'Aufgaben',
  spaces: 'Haus',
  world: 'Welt',
  settings: 'Backups',
  cloudFiles: 'Wolke',
  chats: 'Chats',
  chatMedia: 'Chats',
};

const ROOT_FOLDER_NAME = 'Aregoland';
const ACCOUNT_CONTENT_TYPE = 'account';
const ACCOUNT_FILE_NAME = 'Konto';

// ── Zustand: was wurde zuletzt hochgeladen / geladen ──────────────────────────

const UPLOAD_STATE_KEY = 'aregoland_cloud_backup_upload_state';
const LOAD_STATE_KEY = 'aregoland_cloud_backup_load_state';
const ENABLED_KEY = 'aregoland_cloud_backup_enabled';

interface UploadEntry { hash: string; changeTs: string; }

// ── Injizierbarer I/O-Rand (Default = echte Module) ───────────────────────────

export interface KVStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  keys(): string[];
}

export interface BackupContext {
  deviceId: string;
  alId: string;
  signingKey: SigningKey;
}

export interface CloudBackupDeps {
  store: KVStore;
  now(): number;
  context(): BackupContext | null;
  ready(): boolean;
  encrypt(plain: ArrayBuffer): Promise<Blob>;
  decrypt(blob: Blob): Promise<ArrayBuffer>;
  upload(storageKey: string, blob: Blob): Promise<void>;
  download(storageKey: string): Promise<Blob>;
  /** Stellt die nötigen Ordner sicher und liefert Ordnername → id. */
  ensureFolders(ctx: BackupContext, folderNames: string[]): Promise<Map<string, string>>;
  commit(ctx: BackupContext, args: {
    fileId: string; folderId: string; name: string; contentType: string;
    sizeBytes: number; storageKey: string; changeTs: string;
  }): Promise<void>;
  fetchIndex(deviceId: string, since: string | null): Promise<BackupIndex>;
}

function localStorageKVStore(): KVStore {
  return {
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => localStorage.setItem(k, v),
    keys: () => {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) out.push(k);
      }
      return out;
    },
  };
}

/**
 * Default-Ports: echte Module. Der Cloud-Anbieter wird vom CLIENT-DIREKTEN
 * Transfer (486l) selbst signiert — der Server stellt KEINE Upload-Adresse aus.
 */
export function defaultCloudBackupDeps(): CloudBackupDeps {
  return {
    store: localStorageKVStore(),
    now: () => Date.now(),
    context: () => {
      const identity = loadIdentity();
      const alId = loadAlId();
      if (!identity || !alId) return null;
      try {
        return { deviceId: identity.deviceId, alId, signingKey: getSigningKey(identity) };
      } catch {
        return null;
      }
    },
    ready: () => isCloudBackupKeyAvailable() && isBackupTransferAvailable(),
    encrypt: (plain) => encryptBackupBlob(plain),
    decrypt: (blob) => decryptBackupBlob(blob),
    upload: (storageKey, blob) => uploadBackupObject(storageKey, blob),
    download: (storageKey) => downloadBackupObject(storageKey),
    ensureFolders: async (ctx, folderNames) => {
      // „Aregoland" (Wurzel) → je ein Kachel-Unterordner. Idempotent: vorhandene
      // Ordner werden anhand des entschlüsselten Namens wiederverwendet.
      const map = new Map<string, string>();
      const roots = await listBackupFolders(ctx.deviceId, null);
      let rootId = await findFolderId(ctx.deviceId, roots, ROOT_FOLDER_NAME);
      if (!rootId) {
        rootId = (await createBackupFolder(ctx.signingKey, ctx.deviceId, ROOT_FOLDER_NAME, null)).id;
      }
      const children = await listBackupFolders(ctx.deviceId, rootId);
      for (const name of folderNames) {
        let id = await findFolderId(ctx.deviceId, children, name);
        if (!id) {
          id = (await createBackupFolder(ctx.signingKey, ctx.deviceId, name, rootId)).id;
        }
        map.set(name, id);
      }
      return map;
    },
    commit: async (ctx, args) => {
      await commitBackupFile(ctx.signingKey, ctx.deviceId, {
        fileId: args.fileId,
        folderId: args.folderId,
        name: args.name,
        contentType: args.contentType,
        sizeBytes: args.sizeBytes,
        storageKey: args.storageKey,
        storageProvider: 'user-cloud',
        changeTs: args.changeTs,
      });
    },
    fetchIndex: (deviceId, since) => fetchBackupIndex(deviceId, since),
  };
}

async function findFolderId(
  deviceId: string,
  folders: { id: string; name: string }[],
  plainName: string,
): Promise<string | null> {
  const { decryptCloudName } = await import('@/app/lib/cloud-crypto');
  for (const f of folders) {
    try {
      if ((await decryptCloudName(deviceId, f.name)) === plainName) return f.id;
    } catch { /* ungelesener Fremdname → überspringen */ }
  }
  return null;
}

// ── Pure Helfer (ohne I/O — direkt testbar) ───────────────────────────────────

function b64urlEncode(s: string): string {
  // btoa über UTF-8-sichere Bytes
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Stabile, geräte-eigene fileId pro Inhalts-Typ — idempotent über Läufe. */
export function backupFileId(deviceId: string, contentType: string): string {
  return `cbfile-${b64urlEncode(`${deviceId}:${contentType}`)}`;
}

/** Sammelt die lokalen Schlüssel eines Inhalts-Typs als Klartext-Objekt. */
export function collectCategory(store: KVStore, source: CategorySource): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const k of source.keys) {
    const v = store.getItem(k);
    if (v !== null) out[k] = v;
  }
  if (source.prefixes?.length) {
    for (const k of store.keys()) {
      if (source.prefixes.some((p) => k.startsWith(p))) {
        const v = store.getItem(k);
        if (v !== null) out[k] = v;
      }
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Schreibt ein Kategorie-Klartext-Objekt lokal zurück (Wiederherstellung). */
export function applyCategory(store: KVStore, payload: Record<string, unknown>): string[] {
  const written: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (typeof k !== 'string' || !k.startsWith('aregoland')) continue;
    store.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    written.push(k);
  }
  return written;
}

/** SHA-256-Hex eines Strings (Änderungs-Erkennung, keine kryptografische Rolle). */
async function hashString(s: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s) as BufferSource);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/**
 * Wählt pro `content_type` die NEUESTE nicht-gelöschte Datei (über alle Geräte) —
 * das ist die „neueste Änderung gewinnt"-Regel beim Wiederherstellen.
 */
export function pickNewestPerContentType(files: BackupFile[]): Map<string, BackupFile> {
  const map = new Map<string, BackupFile>();
  for (const f of files) {
    if (f.deleted_at) continue;
    const cur = map.get(f.content_type);
    if (!cur || Date.parse(f.updated_at) > Date.parse(cur.updated_at)) {
      map.set(f.content_type, f);
    }
  }
  return map;
}

// ── Zustands-Lesen/Schreiben ──────────────────────────────────────────────────

function readUploadState(store: KVStore): Record<string, UploadEntry> {
  try {
    const raw = store.getItem(UPLOAD_STATE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, UploadEntry>) : {};
  } catch { return {}; }
}

function readLoadState(store: KVStore): Record<string, string> {
  try {
    const raw = store.getItem(LOAD_STATE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch { return {}; }
}

// ── Master-Schalter ───────────────────────────────────────────────────────────

/** Ist der automatische Cloud-Abgleich (dieser Motor) eingeschaltet? */
export function isCloudBackupEnabled(): boolean {
  try { return localStorage.getItem(ENABLED_KEY) === 'true'; } catch { return false; }
}

/** Schaltet den automatischen Cloud-Abgleich an/aus. */
export function setCloudBackupEnabled(enabled: boolean): void {
  try { localStorage.setItem(ENABLED_KEY, enabled ? 'true' : 'false'); } catch { /* Quota */ }
  window.dispatchEvent(new Event('aregoland-cloud-backup-enabled-changed'));
}

// ── Sicherungs-Motor (Hochladen) ──────────────────────────────────────────────

export interface CloudBackupResult {
  ran: boolean;
  reason?: 'not-ready' | 'no-context';
  uploaded: string[];
  unchanged: string[];
  failed: { category: string; error: string }[];
}

interface BackupItem {
  category: string;
  source: CategorySource;
  folderName: string;
  always: boolean;
}

function backupItems(includeScope: boolean): BackupItem[] {
  const items: BackupItem[] = [
    { category: ACCOUNT_CONTENT_TYPE, source: { keys: ACCOUNT_KEYS }, folderName: CATEGORY_FOLDER.settings, always: true },
  ];
  for (const cat of CLOUD_BACKUP_CATEGORIES) {
    if (includeScope && !shouldBackupCategory(cat.id)) continue;
    const source = CATEGORY_SOURCES[cat.id];
    if (!source.keys.length && !source.prefixes?.length) continue; // keine lokale Quelle
    items.push({ category: cat.id, source, folderName: CATEGORY_FOLDER[cat.id], always: false });
  }
  return items;
}

/**
 * Sichert die ausgewählten Inhalts-Typen in die eigene Cloud — inkrementell
 * (unveränderte werden übersprungen). `respectScope=false` ignoriert die Pro-
 * Gerät-Auswahl (für „jetzt alles sichern").
 */
export async function runCloudBackup(
  deps: CloudBackupDeps = defaultCloudBackupDeps(),
  opts: { respectScope?: boolean } = {},
): Promise<CloudBackupResult> {
  const respectScope = opts.respectScope ?? true;
  const result: CloudBackupResult = { ran: false, uploaded: [], unchanged: [], failed: [] };
  if (!deps.ready()) { result.reason = 'not-ready'; return result; }
  const ctx = deps.context();
  if (!ctx) { result.reason = 'no-context'; return result; }
  result.ran = true;

  const items = backupItems(respectScope);
  const folderNames = Array.from(new Set(items.map((i) => i.folderName)));
  const folders = await deps.ensureFolders(ctx, folderNames);
  const uploadState = readUploadState(deps.store);

  for (const item of items) {
    try {
      const payload = collectCategory(deps.store, item.source);
      if (!payload) { result.unchanged.push(item.category); continue; }

      const json = JSON.stringify(payload);
      const hash = await hashString(json);
      const fileId = backupFileId(ctx.deviceId, item.category);
      const prev = uploadState[fileId];
      if (prev && prev.hash === hash) { result.unchanged.push(item.category); continue; }

      const changeTs = new Date(deps.now()).toISOString();
      const blob = await deps.encrypt(new TextEncoder().encode(json).buffer as ArrayBuffer);
      const storageKey = backupStorageKey(ctx.alId, fileId);
      await deps.upload(storageKey, blob);

      const folderId = folders.get(item.folderName);
      if (!folderId) throw new Error('folder_missing');
      const fileName = item.category === ACCOUNT_CONTENT_TYPE
        ? `${ACCOUNT_FILE_NAME} (${ctx.deviceId.slice(-6)})`
        : `${item.folderName} (${ctx.deviceId.slice(-6)})`;
      await deps.commit(ctx, {
        fileId, folderId, name: fileName, contentType: item.category,
        sizeBytes: blob.size, storageKey, changeTs,
      });

      uploadState[fileId] = { hash, changeTs };
      result.uploaded.push(item.category);
    } catch (err) {
      result.failed.push({ category: item.category, error: err instanceof Error ? err.message : String(err) });
    }
  }

  try { deps.store.setItem(UPLOAD_STATE_KEY, JSON.stringify(uploadState)); } catch { /* Quota */ }
  return result;
}

// ── Wiederherstellung (Herunterladen) ─────────────────────────────────────────

export interface CloudRestoreResult {
  ran: boolean;
  reason?: 'not-ready' | 'no-context';
  restored: string[];
  skipped: string[];
  failed: { category: string; error: string }[];
}

/**
 * Stellt die in der eigenen Cloud liegenden Inhalts-Typen lokal wieder her.
 *   - `respectScope=true`:  nur die zum Laden ausgewählten Typen (laufender Abgleich).
 *   - `respectScope=false`: ALLES (Erstabgleich / „PC verbrennt → neues Gerät", 486c).
 *   - `force=true`:         auch unveränderte erneut laden (sonst nur Neueres als zuletzt).
 * Der Konto-Anker (`account`) wird IMMER wiederhergestellt.
 */
export async function runCloudRestore(
  deps: CloudBackupDeps = defaultCloudBackupDeps(),
  opts: { respectScope?: boolean; force?: boolean } = {},
): Promise<CloudRestoreResult> {
  const respectScope = opts.respectScope ?? true;
  const force = opts.force ?? false;
  const result: CloudRestoreResult = { ran: false, restored: [], skipped: [], failed: [] };
  if (!deps.ready()) { result.reason = 'not-ready'; return result; }
  const ctx = deps.context();
  if (!ctx) { result.reason = 'no-context'; return result; }
  result.ran = true;

  const index = await deps.fetchIndex(ctx.deviceId, null);
  const newest = pickNewestPerContentType(index.files);
  const loadState = readLoadState(deps.store);

  for (const [contentType, file] of newest) {
    const isAccount = contentType === ACCOUNT_CONTENT_TYPE;
    if (!isAccount) {
      const known = CLOUD_BACKUP_CATEGORIES.some((c) => c.id === contentType);
      if (!known) { result.skipped.push(contentType); continue; }
      if (respectScope && !shouldLoadCategory(contentType as CloudBackupCategoryId)) {
        result.skipped.push(contentType);
        continue;
      }
    }
    if (!force && loadState[file.id] && Date.parse(loadState[file.id]) >= Date.parse(file.updated_at)) {
      result.skipped.push(contentType);
      continue;
    }
    try {
      const blob = await deps.download(file.storage_key);
      const plain = await deps.decrypt(blob);
      const payload = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
      applyCategory(deps.store, payload);
      loadState[file.id] = file.updated_at;
      result.restored.push(contentType);
    } catch (err) {
      result.failed.push({ category: contentType, error: err instanceof Error ? err.message : String(err) });
    }
  }

  try { deps.store.setItem(LOAD_STATE_KEY, JSON.stringify(loadState)); } catch { /* Quota */ }
  return result;
}

/**
 * Listet (ohne herunterzuladen), was in der eigenen Cloud zum Wiederherstellen
 * bereitliegt — für die Vorschau im 486c-Fluss („das findet sich in deiner Cloud").
 */
export async function listRestorableCategories(
  deps: CloudBackupDeps = defaultCloudBackupDeps(),
): Promise<{ contentType: string; updatedAt: string; sizeBytes: number }[]> {
  const ctx = deps.context();
  if (!ctx) return [];
  const index = await deps.fetchIndex(ctx.deviceId, null);
  return Array.from(pickNewestPerContentType(index.files).values())
    .map((f) => ({ contentType: f.content_type, updatedAt: f.updated_at, sizeBytes: f.size_bytes }));
}
