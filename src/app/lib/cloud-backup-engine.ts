/**
 * Aregoland — Cloud-Geräteabgleich: Sicherungs-Motor + Wiederherstellung
 * (Aufgabe 486n = 486a/486b/486c; Discovery ohne Server-Index nach 486t).
 *
 * Setzt auf das vorhandene Fundament auf:
 *   - Byte-Transfer CLIENT-DIREKT zur eigenen Cloud:  `cloud-backup-transfer.ts` (486l)
 *   - Verschlüsselung (Schlüssel aus dem Ausweis):    `cloud-crypto.ts`       (486a)
 *   - Wählbarer Umfang pro Gerät:                     `cloud-backup-scope.ts` (486b)
 *   - Cloud-Zugang (P2P-verteilt, nie zum Server):    `cloud-access-sync.ts`  (486k)
 *   - „Was ist neu?" P2P / Cloud-Listing:             `cloud-backup-manifest.ts` (486t)
 *
 * 486t — KEIN SERVER-INDEX MEHR: Der früher (486g/486h) am Server geführte Backup-
 * Index (`/user-cloud-backup/*`) ist KOMPLETT entfernt. Aras' verschärfte eiserne
 * Regel: der Server hält KEINE Liste / keinen Index / keine Metadaten über die
 * Existenz von Backup-Paketen — auch keine verschlüsselten. „Was ist neu" läuft
 * jetzt P2P zwischen den Geräten (das Hauptgerät/ein online Gerät antwortet aus
 * seiner lokalen Historie), und gibt es gar keinen Partner, listet das Gerät sein
 * EIGENES Cloud-Schließfach direkt (S3 ListObjects — eigene Cloud, kein Server).
 *   → {@link CloudBackupDeps.discover}.
 *
 * 486u — CLOUD IST VOLLQUELLE: Die eigene Cloud trägt IMMER den vollständigen Stand
 * (alle Inhalts-Typen, nicht nur „große Sachen"). Beim Voll-Abgleich (neues/leeres
 * Gerät) wird daher direkt das Cloud-Schließfach gelistet und ALLES Neuere geladen;
 * die P2P-/groß-klein-Aufteilung aus 486t ist nur eine Optimierung für den laufenden
 * Abgleich, wenn ein anderes Gerät online ist. Der cloud-only-Weg liefert jederzeit
 * den ganzen Stand.
 *
 * WAS DIESER MOTOR TUT:
 *   runCloudBackup()  — sammelt pro Inhalts-Typ (Kachel-Struktur) die lokalen Daten,
 *     verschlüsselt sie auf DIESEM Gerät und lädt sie DIREKT in die eigene Cloud des
 *     Nutzers, unter einem SICHTBAREN, parsebaren Schlüssel-Pfad. Inkrementell:
 *     ändert sich ein Inhalts-Typ nicht, wird er nicht erneut hochgeladen.
 *   runCloudRestore() — entdeckt (P2P bzw. Cloud-Listing) die vorliegenden Pakete,
 *     wählt pro Inhalts-Typ das NEUESTE über alle eigenen Geräte (neueste Änderung
 *     gewinnt), lädt es aus der eigenen Cloud, entschlüsselt und schreibt es lokal
 *     zurück. Das ist Aras' „PC verbrennt → neues Gerät → alles ist wieder da" (486c).
 *
 * SICHTBARE STRUKTUR (Aras' Wunsch 486a/486d): Der Schlüssel-Pfad in der eigenen
 * Cloud IST die sichtbare Kachel-Struktur — `Aregoland/<Kachel>/<typ>.<gerät>.bkv1`.
 * Da der Server keine Namen mehr führt, brauchen wir sie nicht mehr zu verschlüsseln
 * (die Sicherheit kommt aus der Verschlüsselung der BYTES, nicht aus dem Verstecken
 * der Namen — genau Aras' Begründung). Der Anbieter (z.B. Hetzner) sieht die Pfade,
 * aber nie den Klartext-Inhalt. `<gerät>` ist der base64url-kodierte deviceId, damit
 * sich die Geräte NICHT gegenseitig überschreiben.
 *
 * EISERNE REGEL: Bytes liegen NUR in der eigenen Cloud des Nutzers. Der Server hält
 * NICHTS (keine Bytes, kein Index, keine Liste). Der Schlüssel wird aus dem Ausweis
 * (EUDI-Hash) abgeleitet und verlässt die eigenen Geräte nie. KEIN Server-Puffer.
 *
 * Der I/O-Rand (Speicher, Krypto, Netz, Discovery) ist als {@link CloudBackupDeps}
 * injizierbar, damit der Backup→Restore-Rundlauf ohne echten Cloud-Bucket testbar
 * ist (`tests/cloud-backup-engine.smoke.mjs`).
 */

import {
  CLOUD_BACKUP_CATEGORIES,
  shouldBackupCategory,
  shouldLoadCategory,
  type CloudBackupCategoryId,
} from '@/app/lib/cloud-backup-scope';
import {
  uploadBackupObject,
  downloadBackupObject,
  listBackupObjects,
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
 *
 * 662: Das Konto-Geheimnis (`aregoland_account_secret`, account-secret.ts) gehört
 * bewusst NICHT hierher — die Sicherung ist mit einem daraus abgeleiteten Schlüssel
 * verschlossen (zirkulär: wer sie öffnen kann, hat das Geheimnis schon), und es
 * darf das Gerät ausschließlich über die E2E-Geräte-Kopplung verlassen.
 */
const ACCOUNT_KEYS = ['aregoland_identity', 'aregoland_eudi_hash', 'aregoland_al_id'];

const CATEGORY_SOURCES: Record<CloudBackupCategoryId, CategorySource> = {
  profile: { keys: ['aregoland_profile'] },
  people: { keys: ['aregoland_contacts', 'aregoland_contact_categories', 'aregoland_contact_categories_at', 'aregoland_contact_status', 'aregoland_blocked'] },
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
  kreis: { keys: ['aregoland_moments'] },
  // Tagebuch: Einträge (Text/Stimmung/Datum) + eigene tägliche Fragen. Die Fotos
  // und Sprachnotizen liegen in der IndexedDB und haben hier bewusst KEINE
  // Quelle — der Motor sammelt nur localStorage (wie cloudFiles/chatMedia).
  diary: { keys: ['aregoland_diary_entries', 'aregoland_diary_settings'] },
  // Taschengeld: Einstellung (Betrag/Rhythmus), Kassenbuch und offene Anfragen.
  // `aregoland_pocket_money_pending_*` ist bewusst NICHT dabei: das ist die
  // Outbox noch nicht zugestellter P2P-Pakete — sie gehört dem Sende-Weg, nicht
  // dem Stand. Ein wiederhergestelltes Gerät würde sie sonst erneut abschicken.
  pocketMoney: { keys: ['aregoland_pocket_money_config', 'aregoland_pocket_money_ledger', 'aregoland_pocket_money_requests'] },
  // `aregoland_chatbg_` ist raus: die Hintergrund-Vorlagen des Chats sind
  // entfallen (der Hintergrund kommt aus dem Erscheinungsbild), den Key schreibt
  // niemand mehr und die Migration räumt Altbestände weg.
  chats: { keys: ['aregoland_chats'], prefixes: ['aregoland_msg_'] },
  chatMedia: { keys: [] },
};

/** Sichtbare deutsche Ordnernamen (Kachel-Struktur, Aras' Wunsch) im Schlüssel-Pfad. */
const CATEGORY_FOLDER: Record<CloudBackupCategoryId, string> = {
  profile: 'Profil',
  people: 'Menschen',
  calendar: 'Kalender',
  tasks: 'Aufgaben',
  spaces: 'Haus',
  world: 'Welt',
  settings: 'Backups',
  cloudFiles: 'Wolke',
  kreis: 'Kreis',
  diary: 'Tagebuch',
  pocketMoney: 'Kreis',
  chats: 'Chats',
  chatMedia: 'Chats',
};

export const ROOT_FOLDER_NAME = 'Aregoland';
const ACCOUNT_CONTENT_TYPE = 'account';
const ACCOUNT_FOLDER = 'Backups';

// ── Zustand: was wurde zuletzt hochgeladen / geladen ──────────────────────────

export const UPLOAD_STATE_KEY = 'aregoland_cloud_backup_upload_state';
const LOAD_STATE_KEY = 'aregoland_cloud_backup_load_state';
const ENABLED_KEY = 'aregoland_cloud_backup_enabled';

interface UploadEntry { hash: string; changeTs: string; storageKey: string; }

// ── Discovery-Meta (ersetzt den früheren Server-Index-Eintrag, 486t) ──────────

/**
 * Ein in der eigenen Cloud vorliegendes Backup-Paket — entweder P2P vom
 * Hauptgerät/online Gerät gemeldet ODER beim direkten Cloud-Listing gefunden.
 * Trägt KEINE Server-Herkunft mehr.
 */
export interface BackupObjectMeta {
  storageKey: string;
  /** Logischer Inhalts-Typ (profile, contacts, account, …) — aus dem Pfad geparst. */
  category: string;
  /** Welches eigene Gerät das Paket geschrieben hat (aus dem Pfad geparst). */
  deviceId: string;
  /** „letzte Änderung" (ISO) — P2P-Änderungs-Zeitstempel bzw. Cloud-`LastModified`. */
  updatedAt: string;
  sizeBytes: number;
}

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
  /**
   * 486t — Entdeckt OHNE Server, welche Pakete in der eigenen Cloud liegen:
   * zuerst P2P (Hauptgerät/online Gerät fragen), sonst direktes Cloud-Listing.
   *
   * 486u — `full: true` macht das DIREKTE Cloud-Listing zur Quelle und überspringt
   * die P2P-Abkürzung: für den Voll-Abgleich (neues/leeres Gerät, „PC verbrennt")
   * ist die eigene Cloud die VOLLSTÄNDIGE Quelle (sie trägt immer den ganzen Stand),
   * während eine P2P-Antwort nur die Uploads der gerade online Geräte abbildet und
   * damit unvollständig sein kann. Die P2P-Abkürzung bleibt nur die Optimierung für
   * den laufenden, inkrementellen Abgleich.
   */
  discover(ctx: BackupContext, opts?: { full?: boolean }): Promise<BackupObjectMeta[]>;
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
 * Transfer (486l) selbst signiert — der Server stellt KEINE Upload-Adresse aus und
 * führt (486t) auch keinen Index mehr.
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
    discover: (ctx, opts) => discoverBackupObjects(ctx, opts),
  };
}

/**
 * 486t/486u-Discovery: erst das Hauptgerät / ein online Gerät P2P fragen, sonst das
 * eigene Cloud-Schließfach direkt listen. Beides ohne Server.
 *
 * `opts.full` (486u): für den Voll-Abgleich die P2P-Abkürzung GANZ überspringen und
 * direkt das Cloud-Schließfach listen — die eigene Cloud ist die vollständige Quelle,
 * eine P2P-Antwort (nur online Geräte) wäre evtl. unvollständig.
 */
async function discoverBackupObjects(
  _ctx: BackupContext,
  opts?: { full?: boolean },
): Promise<BackupObjectMeta[]> {
  // 1) Primärweg — P2P: „mein Stand ist von X, was ist neu?" Antwortet ein eigenes
  //    Gerät (Hauptgerät bevorzugt, sonst irgendein online Gerät), nehmen wir das.
  //    Für den Voll-Abgleich (`full`) ÜBERSPRINGEN wir das: die Cloud ist Vollquelle.
  if (!opts?.full) {
    try {
      const { requestBackupManifest } = await import('@/app/lib/cloud-backup-manifest');
      const peer = await requestBackupManifest(null);
      if (peer) return peer;
    } catch { /* P2P nicht verfügbar → direktes Cloud-Listing */ }
  }

  // 2) Cloud als Vollquelle (486u) bzw. Fallback ohne Partner: eigenes Cloud-
  //    Schließfach DIREKT listen — ALLE Pakete, nicht nur „große Sachen".
  const listing = await listBackupObjects(`${ROOT_FOLDER_NAME}/`);
  const out: BackupObjectMeta[] = [];
  for (const obj of listing) {
    const parsed = parseBackupObjectKey(obj.storageKey);
    if (!parsed) continue;
    out.push({
      storageKey: obj.storageKey,
      category: parsed.category,
      deviceId: parsed.deviceId,
      updatedAt: obj.lastModified,
      sizeBytes: obj.sizeBytes,
    });
  }
  return out;
}

// ── Sichtbarer, parsebarer Schlüssel-Pfad ─────────────────────────────────────

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): string {
  const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * Sichtbarer Schlüssel-Pfad eines Pakets: `Aregoland/<Kachel>/<typ>.<gerät>.bkv1`.
 * `<gerät>` ist base64url(deviceId) — kollisionsfrei und im Pfad parsebar. Da
 * base64url nie `.` enthält und kein Inhalts-Typ einen Punkt trägt, ist `.` ein
 * eindeutiger Trenner.
 */
export function backupObjectKey(folderName: string, category: string, deviceId: string): string {
  return `${ROOT_FOLDER_NAME}/${folderName}/${category}.${b64urlEncode(deviceId)}.bkv1`;
}

/** Liest `category` + `deviceId` aus einem Schlüssel-Pfad zurück (oder null). */
export function parseBackupObjectKey(storageKey: string): { category: string; deviceId: string } | null {
  const file = storageKey.slice(storageKey.lastIndexOf('/') + 1);
  if (!file.endsWith('.bkv1')) return null;
  const core = file.slice(0, -'.bkv1'.length); // <typ>.<gerät>
  const dot = core.indexOf('.');
  if (dot <= 0) return null;
  const category = core.slice(0, dot);
  try {
    return { category, deviceId: b64urlDecode(core.slice(dot + 1)) };
  } catch {
    return null;
  }
}

/** Stabiler Schlüssel-Pfad eines Inhalts-Typs auf DIESEM Gerät — idempotent über Läufe. */
function storageKeyFor(category: string, folderName: string, deviceId: string): string {
  return backupObjectKey(folderName, category, deviceId);
}

// ── Pure Helfer (ohne I/O — direkt testbar) ───────────────────────────────────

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

/**
 * Schlüssel, die ein Restore-Payload NIE setzen darf (662-Härtung): Das
 * Konto-Geheimnis kommt ausschließlich über die E2E-Geräte-Kopplung — ein
 * gefälschtes Cloud-Paket (der Legacy-Lese-Fallback akzeptiert dauerhaft
 * eudi_hash-verschlüsselte Alt-Blobs, die jeder Hash-Kenner fälschen könnte)
 * darf es nicht ersetzen können, sonst wäre der gesamte Sync/Backup danach
 * mitlesbar. Gleiches Substitutions-Risiko für die Geräte-Identität samt
 * privatem Schlüssel und den Konto-Anker: die dürfen nur aus dem `account`-
 * Paket kommen (siehe {@link applyCategory} `opts.allowAccountKeys`), nie aus
 * einem beliebigen Kategorie-Paket.
 */
const RESTORE_NEVER_KEYS = new Set(['aregoland_account_secret']);
const RESTORE_ACCOUNT_ONLY_KEYS = new Set(ACCOUNT_KEYS);

/**
 * Schreibt ein Kategorie-Klartext-Objekt lokal zurück (Wiederherstellung).
 * `opts.allowAccountKeys` nur für das `account`-Paket setzen — sonst werden
 * Identitäts-/Anker-Schlüssel übersprungen (662-Härtung, s.o.).
 */
export function applyCategory(
  store: KVStore,
  payload: Record<string, unknown>,
  opts: { allowAccountKeys?: boolean } = {},
): string[] {
  const written: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (typeof k !== 'string' || !k.startsWith('aregoland')) continue;
    if (RESTORE_NEVER_KEYS.has(k)) continue;
    if (!opts.allowAccountKeys && RESTORE_ACCOUNT_ONLY_KEYS.has(k)) continue;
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
 * Wählt pro `category` das NEUESTE Paket (über alle Geräte) — das ist die
 * „neueste Änderung gewinnt"-Regel beim Wiederherstellen. Gelöschte Pakete
 * tauchen weder im Cloud-Listing noch in einem P2P-Manifest auf (es gibt keinen
 * Grabstein-Index mehr — Löschen = Objekt am Anbieter entfernen, 486t).
 */
export function pickNewestPerContentType(metas: BackupObjectMeta[]): Map<string, BackupObjectMeta> {
  const map = new Map<string, BackupObjectMeta>();
  for (const m of metas) {
    const cur = map.get(m.category);
    if (!cur || Date.parse(m.updatedAt) > Date.parse(cur.updatedAt)) {
      map.set(m.category, m);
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

/**
 * 486t — Lokales Backup-Manifest DIESES Geräts (für die P2P-Antwort „was ist neu?"):
 * was hat dieses Gerät zuletzt in die eigene Cloud gelegt? Quelle ist der
 * Upload-Zustand (keine Server-Liste). Die `cloud-backup-manifest.ts`-P2P-Schicht
 * liest das und beantwortet damit Anfragen anderer eigener Geräte.
 */
export function getLocalBackupManifest(
  store: KVStore = localStorageKVStore(),
  deviceId?: string,
): BackupObjectMeta[] {
  const state = readUploadState(store);
  const out: BackupObjectMeta[] = [];
  for (const [category, entry] of Object.entries(state)) {
    if (!entry?.storageKey) continue;
    const parsed = parseBackupObjectKey(entry.storageKey);
    out.push({
      storageKey: entry.storageKey,
      category,
      deviceId: parsed?.deviceId ?? deviceId ?? '',
      updatedAt: entry.changeTs,
      sizeBytes: 0,
    });
  }
  return out;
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
    { category: ACCOUNT_CONTENT_TYPE, source: { keys: ACCOUNT_KEYS }, folderName: ACCOUNT_FOLDER, always: true },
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
 * Gerät-Auswahl (für „jetzt alles sichern"). KEIN Server-Index-Eintrag mehr:
 * das Paket landet unter seinem sichtbaren, parsebaren Schlüssel-Pfad, die
 * Discovery findet es später P2P bzw. per Cloud-Listing (486t).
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
  const uploadState = readUploadState(deps.store);

  for (const item of items) {
    try {
      const payload = collectCategory(deps.store, item.source);
      if (!payload) { result.unchanged.push(item.category); continue; }

      const json = JSON.stringify(payload);
      const hash = await hashString(json);
      const storageKey = storageKeyFor(item.category, item.folderName, ctx.deviceId);
      const prev = uploadState[item.category];
      if (prev && prev.hash === hash && prev.storageKey === storageKey) {
        result.unchanged.push(item.category);
        continue;
      }

      const changeTs = new Date(deps.now()).toISOString();
      const blob = await deps.encrypt(new TextEncoder().encode(json).buffer as ArrayBuffer);
      await deps.upload(storageKey, blob);

      uploadState[item.category] = { hash, changeTs, storageKey };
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
 * Der Konto-Anker (`account`) wird IMMER wiederhergestellt. Welche Pakete vorliegen,
 * kommt aus der Server-losen Discovery (486t), nicht aus einem Server-Index.
 *
 * 486u — Beim Voll-Abgleich (`respectScope=false`: neues/leeres Gerät, „PC verbrennt")
 * ist die eigene Cloud die VOLLSTÄNDIGE Quelle: die Discovery listet dann direkt das
 * Cloud-Schließfach (ALLE Pakete) statt die evtl. unvollständige P2P-Abkürzung zu
 * nehmen, sodass wirklich der ganze Stand zurückkommt — nicht nur „große Sachen".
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

  // 486u: Voll-Abgleich (kein Scope) → Cloud direkt als Vollquelle listen, P2P-Abkürzung
  // überspringen. Laufender, inkrementeller Abgleich darf die P2P-Optimierung nutzen.
  const metas = await deps.discover(ctx, { full: !respectScope });
  const newest = pickNewestPerContentType(metas);
  const loadState = readLoadState(deps.store);

  for (const [contentType, meta] of newest) {
    const isAccount = contentType === ACCOUNT_CONTENT_TYPE;
    if (!isAccount) {
      const known = CLOUD_BACKUP_CATEGORIES.some((c) => c.id === contentType);
      if (!known) { result.skipped.push(contentType); continue; }
      if (respectScope && !shouldLoadCategory(contentType as CloudBackupCategoryId)) {
        result.skipped.push(contentType);
        continue;
      }
    }
    const seenKey = meta.storageKey;
    if (!force && loadState[seenKey] && Date.parse(loadState[seenKey]) >= Date.parse(meta.updatedAt)) {
      result.skipped.push(contentType);
      continue;
    }
    try {
      const blob = await deps.download(meta.storageKey);
      const plain = await deps.decrypt(blob);
      const payload = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
      // 662-Härtung: Identitäts-/Anker-Schlüssel nur aus dem `account`-Paket
      // annehmen; das Konto-Geheimnis nimmt applyCategory grundsätzlich nie an.
      applyCategory(deps.store, payload, { allowAccountKeys: isAccount });
      loadState[seenKey] = meta.updatedAt;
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
 * 486u: Vorschau für den Voll-Abgleich → Cloud direkt als Vollquelle listen.
 */
export async function listRestorableCategories(
  deps: CloudBackupDeps = defaultCloudBackupDeps(),
): Promise<{ contentType: string; updatedAt: string; sizeBytes: number }[]> {
  const ctx = deps.context();
  if (!ctx) return [];
  const metas = await deps.discover(ctx, { full: true });
  return Array.from(pickNewestPerContentType(metas).values())
    .map((m) => ({ contentType: m.category, updatedAt: m.updatedAt, sizeBytes: m.sizeBytes }));
}
