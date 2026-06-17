/**
 * Device-Sync — P2P-Synchronisation zwischen verknüpften Geräten desselben EUDI-Hash
 * (Aufgabe 1070, Sub b).
 *
 * Architektur:
 *  - Channel-ID wird via HKDF aus dem EUDI-Hash abgeleitet, der EUDI-Hash selbst
 *    erscheint nicht auf der Wire. Alle eigenen Geräte landen über dieselbe HKDF
 *    auf demselben Channel — kein Server-Schlüsselaustausch nötig.
 *  - Symmetrischer Sync-Key (AES-GCM-256) ebenfalls aus EUDI-Hash via HKDF.
 *  - Server tritt NUR als Relay/Signaling auf — kein Inhalts-Puffer (Aufgabe 370).
 *    Ist beim Senden kein anderes Gerät online, geht das Event verloren; der
 *    Abgleich holt es beim nächsten direkten Treffen über den Schnappschuss nach.
 *    Bewusster Trade-off der harten Regel „Server nie Speicher" (Aregoland.md).
 *  - Snapshot-Anfrage beim Join: ein anderes online-Gerät antwortet mit komplettem
 *    Zustand PLUS Lösch-Notizen (`device-sync-tombstones.ts`), neues Gerät wendet
 *    Last-Write-Wins-Merge an. Die Lösch-Notizen verhindern, dass ein gelöschter
 *    Eintrag vom Gegen-Gerät wiederbelebt wird (257b).
 *
 * Trust-Modell: alle verknüpften Geräte sind „derselbe Mensch". Forward-Secrecy
 * wäre Theater — wer den EUDI-Hash hat, kann sowieso ein neues Gerät linken.
 */

import { loadIdentity, getEudiHash } from "@/app/auth/identity";

const SIGNALING_URL =
  (import.meta as any).env?.VITE_SIGNALING_URL ??
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws-signal`;

const HKDF_INFO_VERSION = "v1";
const HKDF_SALT_CHANNEL = "aregoland-device-sync-channel";
const HKDF_SALT_KEY = "aregoland-device-sync-key";

const RECONNECT_BASE_DELAY = 5_000;
const RECONNECT_MAX_DELAY = 30_000;
const SEEN_LIMIT = 500;
const RECENT_SNAPSHOT_WINDOW_MS = 60_000;

// ── Event-Typen ──────────────────────────────────────────────────────────────

import type {
  CalendarEvent,
  TimeBlock,
  CalendarBirthday,
  CalendarLayer,
  CalendarLabel,
  InviteStatus,
  Task,
  TaskList,
} from "@/app/types";
import type { ReceivedInvitation } from "@/app/lib/calendar-invitations";
import type {
  WorldFilter,
  WorldList,
  WorldSeenRecord,
  WorldSettings,
} from "@/app/lib/world-types";
import type { ChildProfileEntry } from "@/app/lib/guardian-children";
import type { GuardianAuditDetail } from "@/app/lib/guardian-audit-local";
import type { TombstoneBundle } from "@/app/lib/device-sync-tombstones";

/** TaskList ohne `items`-View-Feld auf der Wire (Wahrheit ist die flache Tasks-Liste). */
export type TaskListSync = Omit<TaskList, "items">;

export type DeviceSyncEvent =
  | { type: 'contact_add'; contact: ContactSyncRecord; ts: string }
  | { type: 'contact_remove'; deviceId: string; ts: string }
  | { type: 'contact_block'; deviceId: string; ts: string }
  | { type: 'contact_unblock'; deviceId: string; ts: string }
  | { type: 'request_snapshot'; ts: string }
  | { type: 'snapshot'; contacts: ContactSyncRecord[]; blocked: string[]; tombstones?: TombstoneBundle; ts: string }
  // Calendar (1079 / Welle C) — Last-Write-Wins via `updatedAt` auf Empfänger-Seite.
  | { type: 'calendar_event_add'; event: CalendarEvent; ts: string }
  | { type: 'calendar_event_update'; event: CalendarEvent; ts: string }
  | { type: 'calendar_event_remove'; eventId: string; ts: string }
  | { type: 'calendar_block_add'; block: TimeBlock; ts: string }
  | { type: 'calendar_block_update'; block: TimeBlock; ts: string }
  | { type: 'calendar_block_remove'; blockId: string; ts: string }
  | { type: 'calendar_birthday_add'; birthday: CalendarBirthday; ts: string }
  | { type: 'calendar_birthday_update'; birthday: CalendarBirthday; ts: string }
  | { type: 'calendar_birthday_remove'; birthdayId: string; ts: string }
  | { type: 'calendar_layer_add'; layer: CalendarLayer; ts: string }
  | { type: 'calendar_layer_update'; layer: CalendarLayer; ts: string }
  | { type: 'calendar_layer_remove'; spaceId: string; ts: string }
  | { type: 'calendar_label_add'; label: CalendarLabel; ts: string }
  | { type: 'calendar_label_update'; label: CalendarLabel; ts: string }
  | { type: 'calendar_label_remove'; labelId: string; ts: string }
  | { type: 'calendar_invitation_add'; invitation: ReceivedInvitation; ts: string }
  | {
      type: 'calendar_invitation_update';
      eventId: string;
      status: InviteStatus;
      updatedAt: string;
      ts: string;
    }
  | { type: 'calendar_invitation_remove'; eventId: string; ts: string }
  | {
      type: 'calendar_snapshot';
      events: CalendarEvent[];
      blocks: TimeBlock[];
      birthdays: CalendarBirthday[];
      layers: CalendarLayer[];
      labels: CalendarLabel[];
      invitations: ReceivedInvitation[];
      tombstones?: TombstoneBundle;
      ts: string;
    }
  // Tasks / TaskLists (Tag-Modul Sub d, 1086d) — Last-Write-Wins via `updatedAt`.
  | { type: 'task_add'; task: Task; ts: string }
  | { type: 'task_update'; task: Task; ts: string }
  | { type: 'task_remove'; taskId: string; ts: string }
  | { type: 'task_list_add'; list: TaskListSync; ts: string }
  | { type: 'task_list_update'; list: TaskListSync; ts: string }
  | { type: 'task_list_remove'; listId: string; ts: string }
  | { type: 'tasks_snapshot'; tasks: Task[]; lists: TaskListSync[]; tombstones?: TombstoneBundle; ts: string }
  // Wolke (Aufgabe 1226a) — Speicher-Modus-Geräte ziehen die Datei nach Upload-
  // Event nach und cachen sie lokal. Mirror-Geräte ignorieren das Event.
  // Der Sender hat den Upload bereits via /user-cloud-file/commit registriert
  // (inkl. eigenem Replica-Eintrag); andere Geräte müssen nur runterladen.
  | {
      type: 'cloud_file_added';
      fileId: string;
      folderId: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      ts: string;
    }
  // Wolke (Aufgabe 1226a) — Datei wurde gelöscht; andere Geräte räumen ihren
  // lokalen Cache mit weg (sonst halten sie ewig tote Bytes).
  | { type: 'cloud_file_removed'; fileId: string; ts: string }
  // Welt (Aufgabe 1382) — Filter, Listen, Gesehen-Status und globale Welt-
  // Einstellungen syncen über LWW analog Tasks/Calendar.
  | { type: 'world_filter_add'; filter: WorldFilter; ts: string }
  | { type: 'world_filter_update'; filter: WorldFilter; ts: string }
  | { type: 'world_filter_remove'; filterId: string; ts: string }
  | { type: 'world_list_add'; list: WorldList; ts: string }
  | { type: 'world_list_update'; list: WorldList; ts: string }
  | { type: 'world_list_remove'; listId: string; ts: string }
  | { type: 'world_seen_add'; record: WorldSeenRecord; ts: string }
  | { type: 'world_seen_remove'; itemId: string; ts: string }
  | { type: 'world_settings_update'; settings: WorldSettings; ts: string }
  | {
      type: 'world_snapshot';
      filters: WorldFilter[];
      lists: WorldList[];
      seen: WorldSeenRecord[];
      settings: WorldSettings;
      tombstones?: TombstoneBundle;
      ts: string;
    }
  // Kind-Profil (368i / A2) — dauerhafte Namensquelle des Verwalters E2E auf den
  // eigenen Geräten, statt aus user_directory vom Server. LWW via `updatedAt`.
  | { type: 'child_profile_upsert'; childId: string; profile: ChildProfileEntry; ts: string }
  | { type: 'child_profile_remove'; childId: string; ts: string }
  | { type: 'child_profile_snapshot'; profiles: Record<string, ChildProfileEntry>; tombstones?: TombstoneBundle; ts: string }
  // Verwalter-Verlauf-Detail (368l / Weg A) — der Klartext-Name zu einer
  // Verwalter-Aktion ("Kontakt Lena freigegeben") liegt nur lokal beim Verwalter
  // und gleicht E2E über die eigenen Geräte ab. JOIN zum server-blinden Verlauf
  // über `auditId` (= guardian_audit_log.id). Dedupe nach `auditId`.
  | { type: 'guardian_audit_upsert'; entry: GuardianAuditDetail; ts: string }
  | { type: 'guardian_audit_snapshot'; entries: GuardianAuditDetail[]; ts: string }
  // Eigenes Profil (Aufgabe 483) — Name/Bild/Status/… des Konto-Inhabers E2E
  // zwischen den eigenen verknüpften Geräten. Vorher lag das (Erwachsenen-)Profil
  // NUR lokal in `aregoland_profile`, eine Namens-/Bild-Änderung auf einem Gerät
  // landete nie auf dem zweiten. LWW via `updatedAt` (eigener Zeitstempel,
  // getrennt vom Kontakt-Teilen-Zeitstempel — siehe own-profile-sync.ts).
  | { type: 'own_profile_upsert'; profile: OwnProfileSync; updatedAt: string; ts: string }
  | { type: 'own_profile_snapshot'; profile: OwnProfileSync; updatedAt: string; ts: string };

export interface ContactSyncRecord {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
}

/**
 * Eigenes Profil (Konto-Inhaber) für den Device-Sync (Aufgabe 483) — die Felder
 * aus `aregoland_profile` plus der `displayName` aus `aregoland_identity` (wirkt
 * auf QR-Code und Kontaktkarte). Vollständig inklusive Avatar — anders als der
 * gedeckelte Kontakt-Teilen-Payload, denn verknüpfte Geräte sind „derselbe
 * Mensch" und sollen das ganze Profil bekommen.
 */
export interface OwnProfileSync {
  firstName: string;
  lastName: string;
  nickname: string;
  status: string;
  socialLinks: { platform: string; username: string }[];
  addresses: { label: string; street: string; houseNumber: string; zipCode: string; city: string; country: string }[];
  contactEntries: { type: string; label: string; value: string }[];
  avatarBase64: string | null;
  displayName: string;
}

interface WireEnvelope {
  id: string;
  sender: string;
  iv: string;          // base64
  ciphertext: string;  // base64
}

// ── HKDF-Material ────────────────────────────────────────────────────────────

async function deriveSyncMaterial(eudiHash: string): Promise<{ channelId: string; key: CryptoKey }> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw', enc.encode(eudiHash), 'HKDF', false, ['deriveBits']
  );
  const channelBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_CHANNEL), info: enc.encode(HKDF_INFO_VERSION) },
    baseKey, 256
  );
  const keyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_KEY), info: enc.encode(HKDF_INFO_VERSION) },
    baseKey, 256
  );
  const channelId = base64UrlNoPad(new Uint8Array(channelBits)).slice(0, 32);
  const key = await crypto.subtle.importKey('raw', keyBits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { channelId, key };
}

function base64UrlNoPad(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ── Verschlüsselung pro Event ────────────────────────────────────────────────

async function encryptEvent(key: CryptoKey, event: DeviceSyncEvent): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(event));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(cipher)) };
}

async function decryptEvent(key: CryptoKey, ivB64: string, ctB64: string): Promise<DeviceSyncEvent | null> {
  try {
    const iv = base64ToBytes(ivB64);
    const ct = base64ToBytes(ctB64);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ct as BufferSource);
    return JSON.parse(new TextDecoder().decode(plain)) as DeviceSyncEvent;
  } catch {
    return null;
  }
}

// ── Manager ──────────────────────────────────────────────────────────────────

export type EventHandler = (event: DeviceSyncEvent, fromDeviceId: string) => void;

class DeviceSyncManager {
  private ws: WebSocket | null = null;
  private channelId: string | null = null;
  private key: CryptoKey | null = null;
  private eudiHash: string | null = null;
  private ownDeviceId: string | null = null;
  private handlers: Set<EventHandler> = new Set();
  private seen: Set<string> = new Set();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private lastSnapshotRequestAt = 0;
  private outboundQueue: DeviceSyncEvent[] = [];

  /** Startet Sync wenn EUDI-Hash + Identität verfügbar sind. Idempotent. */
  async start(): Promise<void> {
    if (!this.stopped) return;
    const eudi = getEudiHash();
    const identity = loadIdentity();
    if (!eudi || !identity) return;

    this.eudiHash = eudi;
    this.ownDeviceId = identity.deviceId;
    const { channelId, key } = await deriveSyncMaterial(eudi);
    this.channelId = channelId;
    this.key = key;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
  }

  onEvent(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Broadcast eines Events an alle anderen verknüpften Geräte. */
  async broadcast(event: DeviceSyncEvent): Promise<void> {
    if (this.stopped) return;
    if (!this.key || !this.channelId || !this.ownDeviceId) {
      this.outboundQueue.push(event);
      return;
    }
    if (!this.ws || this.ws.readyState !== 1) {
      this.outboundQueue.push(event);
      return;
    }
    const { iv, ciphertext } = await encryptEvent(this.key, event);
    const id = crypto.randomUUID();
    this.seen.add(id);
    if (this.seen.size > SEEN_LIMIT) {
      const arr = Array.from(this.seen);
      this.seen = new Set(arr.slice(arr.length - SEEN_LIMIT));
    }
    const envelope: WireEnvelope = { id, sender: this.ownDeviceId, iv, ciphertext };
    this.ws.send(JSON.stringify(envelope));
  }

  private connect(): void {
    if (this.stopped || !this.channelId) return;
    const room = `device-sync:${this.channelId}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(SIGNALING_URL);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.reconnectAttempts = 0;
      ws.send(JSON.stringify({ type: 'join', roomId: room }));
      // Snapshot anfordern (für Backfill nach Offline-Phase oder Erstgerät-Init)
      const now = Date.now();
      if (now - this.lastSnapshotRequestAt > RECENT_SNAPSHOT_WINDOW_MS) {
        this.lastSnapshotRequestAt = now;
        const req: DeviceSyncEvent = { type: 'request_snapshot', ts: new Date().toISOString() };
        // Nach kurzer Verzögerung — andere Peers müssen erst joined sein
        setTimeout(() => { this.broadcast(req).catch(() => {}); }, 800);
      }
      // Outbound-Queue abarbeiten
      const queued = this.outboundQueue.splice(0);
      for (const ev of queued) this.broadcast(ev).catch(() => {});
    };
    ws.onmessage = async (msg) => {
      let parsed: any;
      try { parsed = JSON.parse(typeof msg.data === 'string' ? msg.data : ''); } catch { return; }
      if (!parsed || typeof parsed !== 'object') return;
      // Server-System-Frames ignorieren
      if (parsed.type === 'joined' || parsed.type === 'peer_joined' || parsed.type === 'peer_left') return;
      const env = parsed as WireEnvelope;
      if (!env.id || !env.iv || !env.ciphertext || !env.sender) return;
      if (env.sender === this.ownDeviceId) return;
      if (this.seen.has(env.id)) return;
      this.seen.add(env.id);
      if (!this.key) return;
      const event = await decryptEvent(this.key, env.iv, env.ciphertext);
      if (!event) return;
      for (const h of this.handlers) {
        try { h(event, env.sender); } catch {}
      }
    };
    ws.onclose = () => {
      this.ws = null;
      if (!this.stopped) this.scheduleReconnect();
    };
    ws.onerror = () => {
      try { ws.close(); } catch {}
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = Math.min(RECONNECT_BASE_DELAY * Math.pow(2, this.reconnectAttempts), RECONNECT_MAX_DELAY);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}

// ── Singleton ─────────────────────────────────────────────────────────────────

let singleton: DeviceSyncManager | null = null;

export function getDeviceSync(): DeviceSyncManager {
  if (!singleton) singleton = new DeviceSyncManager();
  return singleton;
}

/** Wird beim App-Start aufgerufen, sobald eine Identität + EUDI-Hash existieren. */
export async function startDeviceSync(): Promise<void> {
  await getDeviceSync().start();
}

export function stopDeviceSync(): void {
  if (singleton) singleton.stop();
}
