/**
 * ARE-306 Phase 2 — Verschlüsselte Backup-Datei
 *
 * Zwei-Schlüssel-System:
 *   Schlüssel = PBKDF2(EUDI-Hash + Arego-ID)   → AES-GCM-256
 *   Fallback:  PBKDF2(Passwort + Arego-ID)      → AES-GCM-256  (Szenario B)
 *
 * Backup-Inhalt (konfigurierbar):
 *   - Arego-ID + Private Key
 *   - Kalender & Zeitblöcke
 *   - Lokale Einstellungen
 *   - Blockliste
 *   - Space-IDs
 *   - Chat-Verläufe (opt-in)
 */

// ── Typen ─────────────────────────────────────────────────────────────────────

export interface BackupManifest {
  version: 2;
  createdAt: string;
  aregolandId: string;
  /** Welche Daten-Kategorien enthalten sind */
  includedCategories: string[];
  /** Ob Chats enthalten sind (opt-in) */
  includesChats: boolean;
  /** Verschlüsselungsmethode */
  encryption: 'eudi' | 'password';
}

export interface BackupData {
  manifest: BackupManifest;
  identity: unknown;
  calendar: unknown;
  timeBlocks: unknown;
  calendarLabels: unknown;
  calendarBirthdays: unknown;
  calendarDaysConfig: unknown;
  calendarLayers: unknown;
  calendarEventDefaults: unknown;
  settings: unknown;
  blocklist: unknown;
  spaces: unknown;
  spacesOrder: unknown;
  spaceAppearance: unknown;
  deletedSpaces: unknown;
  profile: unknown;
  fsk: unknown;
  eudiHash: unknown;
  tabs: unknown;
  privacyVisibility: unknown;
  notifications: unknown;
  childProfiles: unknown;
  childSettings: unknown;
  contactCategories: unknown;
  contacts: unknown;
  contactStatus: unknown;
  spaceChats: unknown;
  spaceVersions: unknown;
  officialTiles: unknown;
  /** Map aregoland_chatbg_<roomId> → value */
  chatBackgrounds?: Record<string, unknown>;
  /** Opt-in */
  chats?: unknown;
  chatMessages?: Record<string, unknown>;
}

export interface BackupPreview {
  categories: { key: string; label: string; count: number; sizeBytes: number }[];
  totalSizeBytes: number;
  hasEudi: boolean;
  aregolandId: string;
}

// ── Konstanten ────────────────────────────────────────────────────────────────

const BACKUP_MAGIC = 'AREGOLAND-BACKUP-V2';
const PBKDF2_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

// Backup-relevante localStorage Keys
const BACKUP_KEYS: { key: string; field: keyof BackupData }[] = [
  { key: 'aregoland_identity', field: 'identity' },
  { key: 'aregoland_calendar_events', field: 'calendar' },
  { key: 'aregoland_calendar_time_blocks', field: 'timeBlocks' },
  { key: 'aregoland_calendar_labels', field: 'calendarLabels' },
  { key: 'aregoland_calendar_birthdays', field: 'calendarBirthdays' },
  { key: 'aregoland_calendar_days_config', field: 'calendarDaysConfig' },
  { key: 'aregoland_calendar_layers', field: 'calendarLayers' },
  { key: 'aregoland_calendar_event_defaults', field: 'calendarEventDefaults' },
  { key: 'aregoland_blocked', field: 'blocklist' },
  { key: 'aregoland_spaces', field: 'spaces' },
  { key: 'aregoland_spaces_order', field: 'spacesOrder' },
  { key: 'aregoland_space_appearance', field: 'spaceAppearance' },
  { key: 'aregoland_deleted_spaces', field: 'deletedSpaces' },
  { key: 'aregoland_profile', field: 'profile' },
  { key: 'aregoland_fsk', field: 'fsk' },
  { key: 'aregoland_eudi_hash', field: 'eudiHash' },
  { key: 'aregoland_tabs', field: 'tabs' },
  { key: 'aregoland_privacy_visibility', field: 'privacyVisibility' },
  { key: 'aregoland_notifications', field: 'notifications' },
  { key: 'aregoland_child_profiles', field: 'childProfiles' },
  { key: 'aregoland_child_settings', field: 'childSettings' },
  { key: 'aregoland_contact_categories', field: 'contactCategories' },
  { key: 'aregoland_contacts', field: 'contacts' },
  { key: 'aregoland_contact_status', field: 'contactStatus' },
  { key: 'aregoland_space_chats', field: 'spaceChats' },
  { key: 'aregoland_space_versions', field: 'spaceVersions' },
  { key: 'aregoland_official_tiles', field: 'officialTiles' },
];

const CHATBG_PREFIX = 'aregoland_chatbg_';

// Einstellungs-Keys die beim Import wiederhergestellt werden
const SETTINGS_KEYS = [
  'aregoland_language',
  'aregoland_dark_mode',
  'aregoland_hide_online',
  'aregoland_discoverable',
  'aregoland_start_screen',
];

// ── Crypto-Hilfsfunktionen ────────────────────────────────────────────────────

async function deriveKey(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function buildSecret(aregolandId: string, eudiHashOrPassword: string): string {
  return `${eudiHashOrPassword}:${aregolandId}`;
}

async function encryptData(plaintext: Uint8Array, key: CryptoKey): Promise<{ iv: Uint8Array; ciphertext: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext as BufferSource));
  return { iv, ciphertext };
}

async function decryptData(ciphertext: Uint8Array, iv: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ciphertext as BufferSource));
}

// ── Backup-Vorschau ───────────────────────────────────────────────────────────

function estimateSize(key: string): number {
  const v = localStorage.getItem(key);
  return v ? new Blob([v]).size : 0;
}

function countItems(key: string): number {
  try {
    const v = localStorage.getItem(key);
    if (!v) return 0;
    const parsed = JSON.parse(v);
    if (Array.isArray(parsed)) return parsed.length;
    if (typeof parsed === 'object' && parsed !== null) return Object.keys(parsed).length;
    return 1;
  } catch {
    return 0;
  }
}

export function getBackupPreview(): BackupPreview {
  const identity = localStorage.getItem('aregoland_identity');
  let aregolandId = '';
  try {
    aregolandId = identity ? JSON.parse(identity).aregolandId ?? '' : '';
  } catch { /* */ }

  const categories: BackupPreview['categories'] = [
    { key: 'identity', label: 'backupCatIdentity', count: identity ? 1 : 0, sizeBytes: estimateSize('aregoland_identity') },
    { key: 'calendar', label: 'backupCatCalendar', count: countItems('aregoland_calendar_events') + countItems('aregoland_calendar_time_blocks'), sizeBytes: estimateSize('aregoland_calendar_events') + estimateSize('aregoland_calendar_time_blocks') + estimateSize('aregoland_calendar_labels') + estimateSize('aregoland_calendar_birthdays') },
    { key: 'settings', label: 'backupCatSettings', count: SETTINGS_KEYS.filter(k => localStorage.getItem(k) !== null).length + BACKUP_KEYS.filter(b => ['profile', 'tabs', 'notifications', 'privacyVisibility'].includes(b.field as string) && localStorage.getItem(b.key) !== null).length, sizeBytes: SETTINGS_KEYS.reduce((s, k) => s + estimateSize(k), 0) + estimateSize('aregoland_profile') + estimateSize('aregoland_tabs') + estimateSize('aregoland_notifications') },
    { key: 'blocklist', label: 'backupCatBlocklist', count: countItems('aregoland_blocked'), sizeBytes: estimateSize('aregoland_blocked') },
    { key: 'spaces', label: 'backupCatSpaces', count: countItems('aregoland_spaces'), sizeBytes: estimateSize('aregoland_spaces') + estimateSize('aregoland_spaces_order') + estimateSize('aregoland_space_appearance') },
  ];

  // Chat-Größe schätzen (dynamische Keys)
  let chatSize = estimateSize('aregoland_chats');
  let chatCount = countItems('aregoland_chats');
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('aregoland_msg_')) {
      chatSize += estimateSize(k);
      chatCount += countItems(k);
    }
  }
  categories.push({ key: 'chats', label: 'backupCatChats', count: chatCount, sizeBytes: chatSize });

  return {
    categories,
    totalSizeBytes: categories.reduce((s, c) => s + c.sizeBytes, 0),
    hasEudi: !!localStorage.getItem('aregoland_eudi_hash'),
    aregolandId,
  };
}

// ── Backup-Daten sammeln ──────────────────────────────────────────────────────

function collectBackupData(includeChats: boolean): BackupData {
  const data: Record<string, unknown> = {};

  for (const { key, field } of BACKUP_KEYS) {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      try { data[field] = JSON.parse(raw); } catch { data[field] = raw; }
    } else {
      data[field] = null;
    }
  }

  // Einstellungs-Einzelwerte
  const settingsObj: Record<string, unknown> = {};
  for (const k of SETTINGS_KEYS) {
    const v = localStorage.getItem(k);
    if (v !== null) settingsObj[k] = v;
  }
  data.settings = settingsObj;

  // Chat-Hintergründe pro Raum (immer mit-gesichert, parallel zum Chat-Prefix-Scan)
  const chatBackgrounds: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(CHATBG_PREFIX)) {
      try { chatBackgrounds[k] = JSON.parse(localStorage.getItem(k)!); } catch { chatBackgrounds[k] = localStorage.getItem(k); }
    }
  }
  data.chatBackgrounds = chatBackgrounds;

  // Chats (opt-in)
  if (includeChats) {
    data.chats = (() => { try { return JSON.parse(localStorage.getItem('aregoland_chats') ?? 'null'); } catch { return null; } })();
    const messages: Record<string, unknown> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('aregoland_msg_')) {
        try { messages[k] = JSON.parse(localStorage.getItem(k)!); } catch { messages[k] = localStorage.getItem(k); }
      }
    }
    data.chatMessages = messages;
  }

  const identity = data.identity as Record<string, unknown> | null;

  data.manifest = {
    version: 2,
    createdAt: new Date().toISOString(),
    aregolandId: (identity?.aregolandId as string | undefined) ?? '',
    includedCategories: BACKUP_KEYS.map(b => b.field).filter(f => data[f] != null),
    includesChats: includeChats,
    encryption: localStorage.getItem('aregoland_eudi_hash') ? 'eudi' : 'password',
  } satisfies BackupManifest;

  return data as unknown as BackupData;
}

// ── Export ─────────────────────────────────────────────────────────────────────

export async function createEncryptedBackup(
  eudiHashOrPassword: string,
  includeChats: boolean,
  encryptionMethod: 'eudi' | 'password',
): Promise<Uint8Array> {
  const data = collectBackupData(includeChats);
  (data.manifest as BackupManifest).encryption = encryptionMethod;

  const json = JSON.stringify(data);
  const plaintext = new TextEncoder().encode(json);

  const aregolandId = (data.manifest as BackupManifest).aregolandId;
  const secret = buildSecret(aregolandId, eudiHashOrPassword);
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await deriveKey(secret, salt);
  const { iv, ciphertext } = await encryptData(plaintext, key);

  // Dateiformat: MAGIC | salt (16) | iv (12) | ciphertext (rest)
  const magic = new TextEncoder().encode(BACKUP_MAGIC);
  const methodByte = new Uint8Array([encryptionMethod === 'eudi' ? 1 : 2]);
  const result = new Uint8Array(magic.length + 1 + salt.length + iv.length + ciphertext.length);
  let offset = 0;
  result.set(magic, offset); offset += magic.length;
  result.set(methodByte, offset); offset += 1;
  result.set(salt, offset); offset += salt.length;
  result.set(iv, offset); offset += iv.length;
  result.set(ciphertext, offset);

  return result;
}

export function downloadBackup(data: Uint8Array, aregolandId: string): void {
  const blob = new Blob([data as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const date = new Date().toISOString().slice(0, 10);
  a.download = `aregoland-backup-${aregolandId}-${date}.aregoland`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── Import ────────────────────────────────────────────────────────────────────

export interface BackupFileInfo {
  valid: boolean;
  encryptionMethod: 'eudi' | 'password' | null;
  raw: Uint8Array;
}

export function readBackupFile(buffer: ArrayBuffer): BackupFileInfo {
  const bytes = new Uint8Array(buffer);
  const magic = new TextEncoder().encode(BACKUP_MAGIC);

  if (bytes.length < magic.length + 1 + SALT_BYTES + IV_BYTES + 1) {
    return { valid: false, encryptionMethod: null, raw: bytes };
  }

  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) return { valid: false, encryptionMethod: null, raw: bytes };
  }

  const methodByte = bytes[magic.length];
  const encryptionMethod = methodByte === 1 ? 'eudi' : methodByte === 2 ? 'password' : null;
  if (!encryptionMethod) return { valid: false, encryptionMethod: null, raw: bytes };

  return { valid: true, encryptionMethod, raw: bytes };
}

export async function decryptBackup(
  fileInfo: BackupFileInfo,
  eudiHashOrPassword: string,
  aregolandId: string,
): Promise<BackupData | null> {
  if (!fileInfo.valid) return null;

  const magic = new TextEncoder().encode(BACKUP_MAGIC);
  const bytes = fileInfo.raw;
  let offset = magic.length + 1; // skip magic + method byte

  const salt = bytes.slice(offset, offset + SALT_BYTES); offset += SALT_BYTES;
  const iv = bytes.slice(offset, offset + IV_BYTES); offset += IV_BYTES;
  const ciphertext = bytes.slice(offset);

  const secret = buildSecret(aregolandId, eudiHashOrPassword);
  const key = await deriveKey(secret, salt);

  try {
    const plaintext = await decryptData(ciphertext, iv, key);
    const json = new TextDecoder().decode(plaintext);
    return JSON.parse(json) as BackupData;
  } catch {
    return null; // Falscher Schlüssel oder korrumpierte Datei
  }
}

// ── Restore ───────────────────────────────────────────────────────────────────

export function restoreBackup(data: BackupData): { restored: string[]; skipped: string[] } {
  const restored: string[] = [];
  const skipped: string[] = [];

  // Identität wiederherstellen
  if (data.identity) {
    localStorage.setItem('aregoland_identity', JSON.stringify(data.identity));
    restored.push('identity');
  }

  // EUDI-Hash
  if (data.eudiHash && typeof data.eudiHash === 'string') {
    localStorage.setItem('aregoland_eudi_hash', data.eudiHash);
    restored.push('eudiHash');
  } else if (data.eudiHash) {
    localStorage.setItem('aregoland_eudi_hash', JSON.stringify(data.eudiHash));
    restored.push('eudiHash');
  }

  // Kalender
  for (const { key, field } of BACKUP_KEYS) {
    if (field === 'identity' || field === 'eudiHash' || field === 'settings') continue;
    const val = (data as unknown as Record<string, unknown>)[field];
    if (val != null) {
      localStorage.setItem(key, typeof val === 'string' ? val : JSON.stringify(val));
      restored.push(field);
    } else {
      skipped.push(field);
    }
  }

  // Einstellungen (flache Werte)
  if (data.settings && typeof data.settings === 'object') {
    const s = data.settings as Record<string, string>;
    for (const [k, v] of Object.entries(s)) {
      if (SETTINGS_KEYS.includes(k)) {
        localStorage.setItem(k, v);
      }
    }
    restored.push('settings');
  }

  // Chat-Hintergründe pro Raum (immer wiederhergestellt)
  if (data.chatBackgrounds && typeof data.chatBackgrounds === 'object') {
    for (const [k, v] of Object.entries(data.chatBackgrounds as Record<string, unknown>)) {
      if (k.startsWith(CHATBG_PREFIX)) {
        localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    }
    restored.push('chatBackgrounds');
  }

  // Chats (opt-in)
  if (data.chats) {
    localStorage.setItem('aregoland_chats', JSON.stringify(data.chats));
    restored.push('chats');
  }
  if (data.chatMessages && typeof data.chatMessages === 'object') {
    for (const [k, v] of Object.entries(data.chatMessages as Record<string, unknown>)) {
      if (k.startsWith('aregoland_msg_')) {
        localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    }
    restored.push('chatMessages');
  }

  return { restored, skipped };
}

// ── ARE-308 Phase 4: Chat Opt-in Persistenz ──────────────────────────────────

const CHAT_OPTIN_KEY = 'aregoland_backup_chat_optin';

/** Liest die persistierte Chat-Opt-in-Einstellung. */
export function getChatBackupOptIn(): boolean {
  return localStorage.getItem(CHAT_OPTIN_KEY) === 'true';
}

/** Speichert die Chat-Opt-in-Einstellung persistent. */
export function setChatBackupOptIn(enabled: boolean): void {
  localStorage.setItem(CHAT_OPTIN_KEY, enabled ? 'true' : 'false');
}

// ── Szenario-Check ────────────────────────────────────────────────────────────

export type BackupScenario = 'A' | 'B';

/** Bestimmt das Backup-Szenario basierend auf vorhandenen Daten */
export function getBackupScenario(): BackupScenario {
  const hasEudi = !!localStorage.getItem('aregoland_eudi_hash');
  if (hasEudi) return 'A'; // EUDI + Arego-ID → voll verschlüsselt
  return 'B';               // kein EUDI → Passwort + Arego-ID
}

