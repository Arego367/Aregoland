/**
 * Device-Sync — P2P-Synchronisation zwischen verknüpften Geräten desselben EUDI-Hash
 * (Aufgabe 1070, Sub b).
 *
 * Architektur:
 *  - Channel-ID wird via HKDF aus dem EUDI-Hash abgeleitet, der EUDI-Hash selbst
 *    erscheint nicht auf der Wire. Alle eigenen Geräte landen über dieselbe HKDF
 *    auf demselben Channel — kein Server-Schlüsselaustausch nötig. Die Channel-ID
 *    ist NUR Treffpunkt (der Server sieht sie beim Signaling ohnehin), sie trägt
 *    keine Vertraulichkeit.
 *  - Symmetrischer Sync-Key (AES-GCM-256) via HKDF aus dem KONTO-GEHEIMNIS
 *    (account-secret.ts) — einem client-only Zufallswert, der NIE zum Server geht
 *    und nur über die saubere Geräte-Kopplung (device-pairing.ts) verteilt wird.
 *    Früher kam der Key aus dem eudi_hash; den kennt der Server aber im Klartext
 *    (/eudi/register) und hätte den Key nachrechnen können (660-Audit, Fix 662).
 *  - Transport (Aufgabe 577l): DIREKT Gerät-zu-Gerät über WebRTC-DataChannels
 *    (`device-sync-mesh.ts`), pro eigenem Peer-Gerät eine Leitung. Der Server
 *    hilft NUR beim Sich-Finden (Offer/Answer/ICE über einen Pro-Paar-Raum) und
 *    berührt die Daten NIE. Einzige Ausnahme: der Live-Notweg — scheitert direktes
 *    P2P am Netz (NAT/CGNAT) und ist der Peer online, reicht der Server den schon
 *    verschlüsselten Umschlag GEZIELT live durch (nichts gespeichert). Ist kein
 *    Gerät online, wartet das Event lokal in der Outbox (device-sync-outbox.ts)
 *    und der Abgleich holt es beim nächsten Treffen über den Schnappschuss nach.
 *    Eiserne Regel „Server nie Speicher / nie Durchreichen" (Aregoland.md).
 *  - Snapshot-Anfrage beim Join: ein anderes online-Gerät antwortet mit komplettem
 *    Zustand PLUS Lösch-Notizen (`device-sync-tombstones.ts`), neues Gerät wendet
 *    Last-Write-Wins-Merge an. Die Lösch-Notizen verhindern, dass ein gelöschter
 *    Eintrag vom Gegen-Gerät wiederbelebt wird (257b).
 *
 * Trust-Modell: alle verknüpften Geräte sind „derselbe Mensch". Forward-Secrecy
 * wäre Theater — wer das Konto-Geheimnis hat, IST eines der eigenen Geräte
 * (es reist nur über die E2E-Geräte-Kopplung).
 */

import { loadIdentity, getEudiHash, getSigningKey, listOwnClusterDevices, type UserIdentity } from "@/app/auth/identity";
import { ensureAccountSecret, getPrevAccountSecret } from "@/app/auth/account-secret";
import { handleRotationFrame, nudgeRotationDelivery } from "@/app/auth/account-secret-rotation";
import { showAppToast } from "@/app/lib/app-toast";
import i18n from "@/i18n/i18n";
import { sendSyncWakeup } from "@/app/lib/signal/push-wakeup";
import { recordContact } from "@/app/auth/security-lock";
import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";
import {
  enqueueDeviceSyncOutbox,
  removeDeviceSyncOutbox,
  loadDeviceSyncOutbox,
} from "@/app/lib/device-sync-outbox";
import { DeviceSyncMesh } from "@/app/lib/device-sync-mesh";

const HKDF_INFO_VERSION = "v1";
const HKDF_SALT_CHANNEL = "aregoland-device-sync-channel";
const HKDF_SALT_KEY = "aregoland-device-sync-key";

const SEEN_LIMIT = 500;
const RECENT_SNAPSHOT_WINDOW_MS = 60_000;
// 607g (Befund 2+3): zeitgesteuerter Selbst-Heil-Takt — hält das Mesh wach, lernt
// neu verknüpfte Geräte und holt den Erst-Schnappschuss nach, AUCH ohne ein
// Lifecycle-Ereignis (Vordergrund/Online/Weckruf). Bewusst gemächlich (Akku/Netz).
const PERIODIC_HEAL_MS = 30_000;
// 607g (Befund 2): Marker „dieses Gerät hat seit dem Koppeln noch KEINEN
// Schnappschuss bekommen". Gesetzt vom Pairing-Flow (Tür C) VOR dem Reload,
// gelöscht beim ersten empfangenen Schnappschuss. Treibt das Erst-Abgleich-
// Nachfordern (nicht nur EIN Versuch direkt nach dem Reload).
const NEEDS_INITIAL_SNAPSHOT_KEY = "aregoland_device_sync_needs_initial";
// 607g (Befund 1, eudi_hash-Race): kurzes Sicherheitsnetz, falls die Boot-Kette
// minimal vor dem Pairing-Reload-Write des Ankers läuft — nur im Kopplungsfall.
const START_RETRY_MS = 2_000;
const START_RETRY_MAX = 12;
// 607g (Befund 2): Obergrenze fürs drossel-freie Erst-Schnappschuss-Nachfordern in
// EINER Treffen-Phase. Da jeder Domänen-Handler auf `request_snapshot` IMMER mit
// einem `*_snapshot` antwortet (auch leer), klärt sich der Marker normal schon in
// Runde 1-2. Greift die Grenze, ist der Peer zwar „erreichbar", schluckt die
// Antwort aber dauerhaft (kaputter Kanal) — dann lohnt weiteres Hämmern im 30-s-
// Takt nicht. Der Zähler wird bei JEDEM frischen Treffen (`onPeerReachable`)
// zurückgesetzt, sodass ein späteres Geschwister-Gerät wieder volle Versuche hat.
const INITIAL_SNAPSHOT_MAX_ASKS = 40;
// 662p: Abgleich-Ausfall sichtbar machen. Kann dieses Gerät die Umschläge eines
// Geschwister-Geräts wiederholt NICHT entschlüsseln (AES-GCM schlägt fehl), hat
// die Gegenseite ein anderes Konto-Geheimnis — der Abgleich steht dauerhaft
// still. Ab dieser Zahl Fehlversuche in Folge (pro Absender, ohne einen einzigen
// Erfolg dazwischen) gilt der Ausfall als erwiesen und wird persistiert. Mit dem
// richtigen Schlüssel schlägt GCM praktisch nie fehl; die Schwelle fängt einzelne
// kaputte Frames ab.
const DECRYPT_FAIL_THRESHOLD = 3;
const SYNC_BROKEN_KEY = "aregoland_device_sync_broken";
// Mindestabstand fürs Fortschreiben von `lastAt` eines schon persistierten
// Ausfalls (jeder weitere unlesbare Frame wäre sonst ein Storage-Write).
const SYNC_BROKEN_TOUCH_MS = 60_000;

// 634a: Mindestabstand zwischen zwei Weckruf-Schüben an die eigenen Geräte.
// `wakeOwnDevices` wird aus vielen Auslösern gerufen (App-Vordergrund/Fokus/Online/
// Plattform-Weckruf via `nudge`, der 30-s-Heiltakt, jeder `broadcast` mit Outbox-
// Eintrag). Auf einem Handy flackert die Sichtbarkeit (hidden/visible) im Minuten-
// takt — jedes Flackern feuerte bisher einen Weckruf, was das Server-Rate-Limit
// (5/min pro Gerät auf `/push/sync-wakeup`) sofort sprengte (Dauer-429). Eine
// gedrosselte Rate hält die Weckrufe darunter; der Heiltakt (30 s) holt versäumte
// Treffen ohnehin nach, der Outbox-Eintrag wartet bis zum nächsten Treffen.
const WAKE_THROTTLE_MS = 30_000;

// ── Event-Typen ──────────────────────────────────────────────────────────────

import type {
  CalendarEvent,
  TimeBlock,
  BlockTypeDef,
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
import { clampFutureTimestamps } from "@/app/lib/device-sync-clock";
import type { StoredMessage } from "@/app/lib/chats";
import type {
  CloudIndexKind,
  CloudIndexRecord,
  CloudIndexSnapshotRecords,
} from "@/app/lib/cloud-index-sync";
import type { NestDevicePlacement } from "@/app/lib/nest/nest-types";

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
  // Block-Typ-Katalog (640) — eigene Block-Typen + Overrides, LWW via `updatedAt`.
  | { type: 'calendar_block_type_upsert'; def: BlockTypeDef; ts: string }
  | {
      type: 'calendar_snapshot';
      events: CalendarEvent[];
      blocks: TimeBlock[];
      blockTypes?: BlockTypeDef[];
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
  // Wolke-Index (Aufgabe 524a, Schritt A1) — der Metadaten-Index der Nutzer-Wolke
  // (Ordner/Dateien/Versionen/Tags/Replikate/Share-Meta/Settings/Anbieter-Konten)
  // wandert vom Server auf die Geräte und gleicht sich hier P2P ab. Generischer
  // Kanal: `kind` benennt die Record-Art, `record` trägt den Datensatz (id +
  // updatedAt). LWW via `record.updatedAt` auf Empfänger-Seite (cloud-index-sync.ts).
  | { type: 'cloudidx_add'; kind: CloudIndexKind; record: CloudIndexRecord; ts: string }
  | { type: 'cloudidx_update'; kind: CloudIndexKind; record: CloudIndexRecord; ts: string }
  | { type: 'cloudidx_remove'; kind: CloudIndexKind; id: string; ts: string }
  | { type: 'cloudidx_snapshot'; records: CloudIndexSnapshotRecords; tombstones?: TombstoneBundle; ts: string }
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
  | { type: 'own_profile_snapshot'; profile: OwnProfileSync; updatedAt: string; ts: string }
  // Konto-Geräte-Liste (Aufgabe 506, Multi-Device Phase 1) — jedes Gerät kündigt
  // sich selbst (deviceId + Public-Key + Hauptgerät-Marker) E2E auf dem
  // Geräte-Sync-Kanal an, sodass jedes verknüpfte Gerät die VOLLE Liste aller
  // Konto-Geräte kennt. Grundlage dafür, die Liste anschließend signiert an
  // Kontakte zu teilen (Phase 2, account-devices.ts / contact-device-rosters.ts),
  // damit ein Anruf/Chat alle Geräte erreicht. LWW via `device.updatedAt`.
  | { type: 'account_device_announce'; device: AccountDevice; ts: string }
  | { type: 'account_devices_snapshot'; devices: AccountDevice[]; ts: string }
  // Konto-Schlüssel (Aufgabe 635, Schicht 2) — der stabile, gerätübergreifende
  // Identitäts-Anker einer Person (ECDSA P-256, Eigenbau über WebCrypto). Privat +
  // öffentlich reisen NUR P2P E2E zwischen den eigenen verknüpften Geräten (der
  // device-sync-Umschlag ist schon E2E-verschlüsselt, der Server sieht nur
  // Ciphertext), NIE über den Server. Ein neu verknüpftes Gerät zieht den Schlüssel
  // beim ersten Treffen über `account_key_snapshot`. Konvergenz: ältester
  // `createdAt` gewinnt (account-key.ts). Pattern wie `cloud_access_*`.
  | { type: 'account_key'; key: AccountKeyRecord; ts: string }
  | { type: 'account_key_snapshot'; key: AccountKeyRecord | null; ts: string }
  // Cloud-Zugang Geräteabgleich (Aufgabe 486k) — die Zugangsdaten der EIGENEN Cloud
  // des Nutzers (z.B. Hetzner) werden NUR P2P E2E zwischen den eigenen verknüpften
  // Geräten verteilt, NIE über den Server (Variante C, Aras' Entscheidung). Da der
  // device-sync-Umschlag schon E2E-verschlüsselt ist (Schlüssel aus dem Konto-
  // Geheimnis, account-secret.ts — 662), sieht der Server nur Ciphertext. Ein neu
  // verknüpftes Gerät bekommt den Zugang
  // beim ersten P2P-Treffen über `cloud_access_snapshot`. LWW via `updatedAt`.
  | { type: 'cloud_access_upsert'; access: BackupCloudAccessSync; updatedAt: string; ts: string }
  | { type: 'cloud_access_snapshot'; access: BackupCloudAccessSync | null; updatedAt: string; ts: string }
  // Ordner-Anbieter-Geheimnisse (Aufgabe 524ax) — die SECRET-Felder der Ordner-
  // Provider-Kette der NUTZER-Wolke (S3 `secretKey`, WebDAV/SFTP `password` /
  // `privateKey` / `passphrase`) leben künftig client-seitig kanonisch und werden
  // NUR P2P E2E zwischen den eigenen verknüpften Geräten verteilt — NIE über den
  // Server (auch nicht verschlüsselt zwischengepuffert; der device-sync-Umschlag ist
  // schon E2E-verschlüsselt, der Server sieht nur Ciphertext). Pattern wie
  // `cloud_access_*`. LWW via `updatedAt`; ein neu verknüpftes Gerät zieht den
  // Bestand beim ersten Treffen über `folder_provider_secret_snapshot`. Foundation
  // für den client-direkten Byte-Transfer (524ay); das parallele Server-Posting der
  // Secrets bleibt vorerst bestehen, bis 524ay es abbaut (kein Bruch).
  | { type: 'folder_provider_secret_upsert'; record: FolderProviderSecretSync; ts: string }
  | { type: 'folder_provider_secret_remove'; id: string; ts: string }
  | { type: 'folder_provider_secret_snapshot'; records: FolderProviderSecretSync[]; tombstones?: TombstoneBundle; ts: string }
  // Cloud-Backup-Manifest (Aufgabe 486t) — „was ist neu?" läuft P2P statt über einen
  // Server-Index. Ein abgleichendes Gerät fragt mit `backup_manifest_request`
  // („mein Stand ist von X"), das Hauptgerät / ein online Gerät antwortet aus seiner
  // lokalen Upload-Historie mit `backup_manifest` (welche Pakete es in die eigene
  // Cloud gelegt hat — KEINE Bytes, nur Pfade + Zeitstempel). Reine Koordination;
  // die Bytes holt der Frager danach client-direkt aus der eigenen Cloud (486l).
  | { type: 'backup_manifest_request'; since: string | null; ts: string }
  | { type: 'backup_manifest'; entries: BackupManifestEntry[]; ts: string }
  // Kleine App-/Modul-Einstellungen (Aufgabe 483m) — z.B. der Wetter-Heimstandort.
  // Ein registry-getriebener generischer Kanal (`settings-sync.ts`): pro Einstellung
  // ein stabiler `settingKey` + ein JSON-serialisierbarer `value`. LWW via
  // `updatedAt` (echter Änderungs-Zeitpunkt, nicht Abgleich-Zeitpunkt — wie beim
  // eigenen Profil). Läuft rein P2P über denselben Kanal, KEINE Cloud nötig.
  | { type: 'app_setting_upsert'; settingKey: string; value: unknown; updatedAt: string; ts: string }
  | { type: 'app_settings_snapshot'; entries: { settingKey: string; value: unknown; updatedAt: string }[]; ts: string }
  // Chat-Spiegel (Aufgabe 506, Multi-Device Phase 4c) — eine gesendete/empfangene
  // Nachricht E2E zwischen den EIGENEN verknüpften Geräten spiegeln, damit die
  // Unterhaltung auf ALLEN eigenen Geräten erscheint (nicht nur auf dem Gerät, das
  // die P2P-Nachricht zufällig bekam/sendete). `canonicalRoomId` bündelt alle
  // Geräte EINES Kontakts in eine Unterhaltung (resolveCanonicalRoomId, 506h);
  // Entdopplung über `message.id` (msgId, wie 454n). Server speichert nichts —
  // reiner P2P-Relay-Spiegel, KEIN Server-Index der Nachrichten.
  | { type: 'chat_message_mirror'; canonicalRoomId: string; message: StoredMessage; ts: string }
  // Backfill für ein neu verknüpftes / offline gewesenes eigenes Gerät: gedeckelt
  // (letzte N je Room) und OHNE Datei-Bytes (nur Text/Anruf/Marker) — Größe/Kosten.
  | { type: 'chat_messages_snapshot'; conversations: { roomId: string; messages: StoredMessage[] }[]; ts: string }
  // Anruf-Klingel-Koordination (Aufgabe 506) — ein eingehender Anruf klingelt per
  // Fan-out auf ALLEN eigenen Geräten. Nimmt/lehnt EIN Gerät den Anruf ab, sagt es
  // den Schwester-Geräten über diesen Kanal Bescheid (`callerDeviceId` = das
  // anrufende Gerät), damit sie den Ring SOFORT beenden — statt bis zum 30s-Timeout
  // weiterzuklingeln (Aras: „lege ich aufs Handy auf, klingelt der PC weiter").
  // Best-effort, rein P2P; der Server speichert nichts.
  | { type: 'call_handled'; callerDeviceId: string; ts: string }
  // Nest-Bereichs-Wahl (Aufgabe 577a, Schicht 1) — jedes Gerät kündigt seine
  // eigene Pro-Bereich-Wahl (Alle Geräte / Nur dieses Gerät / Nicht dieses Gerät)
  // E2E auf dem Geräte-Sync-Kanal an, sodass jedes Gerät die Wahl aller Geräte
  // kennt und daraus die Nest-Verteilung ableitet (rein P2P, kein Server).
  // LWW via `record.updatedAt`. Verwaltet von `nest/nest-placement-sync.ts`.
  | { type: 'nest_placement_announce'; record: NestDevicePlacement; ts: string }
  | { type: 'nest_placement_snapshot'; records: NestDevicePlacement[]; ts: string };

export interface ContactSyncRecord {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
  /** 359: öffentliche AL-ID des Kontakts (reist im selben StoredContact mit). */
  alId?: string;
  /** 635 (Schicht 2): öffentlicher Konto-Schlüssel des Kontakts (stabiler Anker). */
  accountKeyJwk?: JsonWebKey;
}

/**
 * Ein Gerät eines Kontos (Aufgabe 506, Multi-Device). Selbst-zertifizierend:
 * `deviceId` ist der Fingerabdruck von `publicKeyJwk` (siehe
 * `deriveDeviceIdFromJwk`), darum kann jeder Empfänger die Echtheit eines
 * Eintrags allein prüfen — er muss nur nachrechnen, dass die ID zum Schlüssel
 * passt. `isMain` markiert das Hauptgerät. `updatedAt` (ISO, echter Änderungs-
 * Zeitpunkt) trägt die Last-Write-Wins-Auflösung beim Zusammenführen.
 */
export interface AccountDevice {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  isMain: boolean;
  updatedAt: string;
}

/**
 * Konto-Schlüssel (Aufgabe 635, Schicht 2) — der stabile, gerätübergreifende
 * Identitäts-Anker einer Person. ECDSA-P-256-Schlüsselpaar (privat + öffentlich als
 * JWK); der private Teil reist NUR über diesen E2E-Geräte-Sync zu den eigenen
 * weiteren Geräten. `createdAt` (ISO) trägt die Konvergenz (ältester gewinnt). Logik
 * in `account-key.ts`.
 */
export interface AccountKeyRecord {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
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

/**
 * Cloud-Zugang für den Geräteabgleich (Aufgabe 486k). Das ist der Anbieter-Zugang
 * der EIGENEN Cloud des Nutzers (z.B. eine Hetzner Storage Box als WebDAV/SFTP, ein
 * eigener S3-Bucket), den der Byte-Transfer (486n) nutzt, um direkt — am Server
 * vorbei — in die eigene Cloud zu schreiben/lesen. `provider` ist der bekannte
 * Anbieter-Schlüssel (`webdav` | `sftp` | `custom-s3` …, vgl. ProviderChainSheet),
 * `config` trägt die anbieter-spezifischen Felder (url/username/password bzw.
 * endpoint/accessKey/secretKey …). Dieser Block wird NUR P2P E2E verteilt; der
 * Server bekommt ihn nie zu sehen. `label` ist optional rein für die Anzeige.
 */
export interface BackupCloudAccessSync {
  provider: string;
  config: Record<string, unknown>;
  label?: string;
}

/**
 * Ein Ordner-Anbieter-Geheimnis für den Geräteabgleich (Aufgabe 524ax). Trägt NUR
 * die geheimen Felder einer Cred-Provider-Config (S3 `secretKey`, WebDAV/SFTP
 * `password`/`privateKey`/`passphrase`) — die nicht-geheimen Felder (endpoint,
 * bucket, accessKey, url, username, host …) liegen ohnehin im providerAccountRef-
 * Index. `id = ${folderId}:${position}` (gleiches Schema wie der providerAccountRef-
 * Record), `provider` zur Validierung der Position. Wird NUR P2P E2E verteilt; der
 * Server bekommt diesen Block nie zu sehen. Verwaltet von `cloud-folder-secret-sync.ts`.
 */
export interface FolderProviderSecretSync {
  id: string;
  folderId: string;
  position: number;
  provider: string;
  secrets: Record<string, unknown>;
  updatedAt: string;
}

/**
 * Ein Eintrag der P2P-„was ist neu?"-Antwort (Aufgabe 486t): ein Backup-Paket, das
 * das antwortende Gerät in die eigene Cloud gelegt hat. Trägt NUR den Pfad und die
 * Metadaten zum Auffinden — KEINE Bytes (die holt der Frager client-direkt). Spiegelt
 * `BackupObjectMeta` aus `cloud-backup-engine.ts`, hier ohne Engine-Import.
 */
export interface BackupManifestEntry {
  storageKey: string;
  category: string;
  deviceId: string;
  updatedAt: string;
  sizeBytes: number;
}

interface WireEnvelope {
  id: string;
  sender: string;
  iv: string;          // base64
  ciphertext: string;  // base64
  /**
   * 483g: Ack-ID einer persistenten Outbox-Änderung. Ist sie gesetzt, quittiert
   * der Empfänger den Empfang mit `{ _dsack: ob }`, woraufhin der Sender den
   * Eintrag aus seiner Outbox löscht. Snapshots/Anfragen tragen sie NICHT.
   */
  ob?: string;
}

/**
 * 483g: Inhaltslose Empfangs-Bestätigung. Trägt NUR die opake Outbox-Ack-ID
 * (eine UUID, kein Inhalt) — der Sender ordnet sie seinem Outbox-Eintrag zu und
 * löscht ihn. `sender` dient nur dazu, das eigene Echo zu ignorieren.
 */
interface WireAck {
  _dsack: string;
  sender: string;
}

const KNOWN_DEVICES_KEY = "aregoland_device_sync_known_devices";

/**
 * Synchroner Blick auf die bisher P2P-entdeckten EIGENEN Geräte (ohne dieses).
 * Für Stellen, die ohne laufende Sync-Instanz wissen müssen, welche deviceIds
 * zum eigenen Konto gehören — z.B. die Rollen-Entscheidung beim Löschen einer
 * geteilten Aufgabe (`dispatchInviteRemovalMessages` in tasks.ts). Best-effort:
 * frisch gekoppelte Geräte tauchen erst nach dem ersten Kanal-Kontakt auf.
 */
export function loadOwnLinkedDeviceIds(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(KNOWN_DEVICES_KEY) ?? "[]");
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// ── Abgleich-Ausfall (662p): Erkennung + persistenter Marker ─────────────────

/** Ein erwiesener Abgleich-Ausfall zu einem Geschwister-Gerät. */
export interface SyncDecryptFailure {
  /** Wann der Ausfall zuerst erwiesen war (ISO). */
  since: string;
  /** Letzter beobachteter unlesbarer Umschlag (ISO). */
  lastAt: string;
}

/**
 * App-weites Signal: der Abgleich-Ausfall-Zustand hat sich geändert (Ausfall
 * erkannt oder geheilt). UI-Stellen hören darauf und lesen den Stand neu über
 * `loadSyncDecryptFailure()`.
 */
export const DEVICE_SYNC_BROKEN_EVENT = "aregoland-device-sync-broken-changed";

type SyncBrokenMap = Record<string, SyncDecryptFailure>;

function loadSyncBrokenMap(): SyncBrokenMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(SYNC_BROKEN_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SyncBrokenMap = {};
    for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
      const e = v as Partial<SyncDecryptFailure> | null;
      if (e && typeof e.since === "string" && typeof e.lastAt === "string") {
        out[id] = { since: e.since, lastAt: e.lastAt };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveSyncBrokenMap(map: SyncBrokenMap): void {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(SYNC_BROKEN_KEY);
    else localStorage.setItem(SYNC_BROKEN_KEY, JSON.stringify(map));
  } catch { /* Quota — Erkennung läuft in der nächsten Sitzung erneut auf */ }
  try { window.dispatchEvent(new CustomEvent(DEVICE_SYNC_BROKEN_EVENT)); } catch { /* SSR/Test */ }
}

/**
 * Aggregierter Blick für die UI: liegt (mindestens) ein erwiesener
 * Abgleich-Ausfall vor? Liefert den ältesten Beginn und den jüngsten
 * beobachteten Fehl-Umschlag über alle betroffenen Geschwister-Geräte.
 */
export function loadSyncDecryptFailure(): SyncDecryptFailure | null {
  const entries = Object.values(loadSyncBrokenMap());
  if (!entries.length) return null;
  let since = entries[0].since;
  let lastAt = entries[0].lastAt;
  for (const e of entries) {
    if (e.since < since) since = e.since;
    if (e.lastAt > lastAt) lastAt = e.lastAt;
  }
  return { since, lastAt };
}

/**
 * Ausfall-Marker vollständig löschen — nach der Neukopplung
 * (RelinkThisDeviceCard übernimmt ein frisches Konto-Geheimnis): die alte
 * Beweislage ist mit dem neuen Schlüssel wertlos. Läuft der Ausfall danach
 * weiter (immer noch falsches Geheimnis), läuft die Erkennung neu auf.
 */
export function clearSyncDecryptFailure(): void {
  // Auch die In-Memory-Fehl-Zähler verwerfen — sonst würde im Alt-Key-Fenster
  // zwischen Geheimnis-Übernahme und Reload schon EIN weiterer unlesbarer Frame
  // den Marker sofort re-persistieren (Zähler stand ja bereits über der Schwelle).
  singleton?.resetDecryptFailureCounters();
  saveSyncBrokenMap({});
}

/** Toast höchstens einmal pro Sitzung — die Dauer-Warnung trägt die Geräte-Seite. */
let brokenToastShown = false;

function maybeShowSyncBrokenToast(): void {
  if (brokenToastShown) return;
  brokenToastShown = true;
  showAppToast({
    text: i18n.t("settings.deviceSyncBrokenToast"),
    type: "warning",
    durationMs: 12_000,
    onClick: () => {
      try { window.dispatchEvent(new CustomEvent("aregoland-open-device-settings")); } catch { /* noop */ }
    },
  });
}

// ── HKDF-Material ────────────────────────────────────────────────────────────

/**
 * 662: Zwei getrennte Eingänge. Die Channel-ID (reiner Treffpunkt, server-sichtbar
 * beim Signaling) kommt weiter aus dem eudi_hash — so finden sich die Geräte eines
 * Kontos unverändert. Der VERSCHLÜSSELUNGS-Schlüssel kommt ausschließlich aus dem
 * Konto-Geheimnis (account-secret.ts), das der Server nie sieht. Ein Gerät ohne
 * das richtige Geheimnis (z.B. per Hash-Recovery statt Kopplung beigetreten) trifft
 * die anderen zwar auf dem Kanal, kann aber nichts entschlüsseln — gewollt.
 */
async function deriveSyncMaterial(eudiHash: string, accountSecret: string): Promise<{ channelId: string; key: CryptoKey }> {
  const enc = new TextEncoder();
  const channelBase = await crypto.subtle.importKey(
    'raw', enc.encode(eudiHash), 'HKDF', false, ['deriveBits']
  );
  const channelBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_CHANNEL), info: enc.encode(HKDF_INFO_VERSION) },
    channelBase, 256
  );
  const keyBase = await crypto.subtle.importKey(
    'raw', enc.encode(accountSecret), 'HKDF', false, ['deriveBits']
  );
  const keyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_KEY), info: enc.encode(HKDF_INFO_VERSION) },
    keyBase, 256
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

/** 486a: Ist das Event ein voller Domänen-Snapshot (Antwort auf request_snapshot)? */
export function isSnapshotEvent(event: DeviceSyncEvent): boolean {
  return event.type === "snapshot" || event.type.endsWith("_snapshot");
}

class DeviceSyncManager {
  /** 577l: direkter Gerät-zu-Gerät-Transport (WebRTC-Mesh). Ersetzt den früheren
   *  Server-WS-Relay als Standard-Pfad. */
  private mesh: DeviceSyncMesh | null = null;
  private channelId: string | null = null;
  private key: CryptoKey | null = null;
  /** 685: Lese-Gnadenfrist nach einer Konto-Geheimnis-Rotation — Umschläge von
   *  Geschwistern, die noch mit dem Vorgänger-Geheimnis senden, bleiben lesbar.
   *  Wird NIE zum Senden benutzt. */
  private prevKey: CryptoKey | null = null;
  private eudiHash: string | null = null;
  private ownDeviceId: string | null = null;
  private handlers: Set<EventHandler> = new Set();
  private seen: Set<string> = new Set();
  private stopped = true;
  /** 577l: Snapshot-Anfrage pro Peer drosseln (war früher global beim WS-Join). */
  private snapshotReqAt: Map<string, number> = new Map();
  private identity: UserIdentity | null = null;
  private knownDevices: Set<string> = new Set();
  private lifecycleWired = false;
  /** 577l: letzter Abruf der Geräte-Liste aus der EUDI-Registry (gedrosselt). */
  private lastSeedAt = 0;
  /** 634a: letzter Weckruf-Schub an die eigenen Geräte (gegen 429-Flut gedrosselt). */
  private lastWakeAt = 0;
  /** 607g (Befund 2+3): zeitgesteuerter Selbst-Heil-Takt (Mesh wach + Erst-Abgleich). */
  private healTimer: ReturnType<typeof setInterval> | null = null;
  /** 607g (Befund 2): true, bis dieses frisch gekoppelte Gerät den Erst-Schnappschuss hat. */
  private needsInitialSnapshot = false;
  /** 607g (Befund 1): Sicherheitsnetz-Retry für start(), falls der Anker noch nicht da war. */
  private startRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private startRetryCount = 0;
  /** 607g (Befund 2): drossel-freie Erst-Schnappschuss-Anfragen seit dem letzten frischen Treffen. */
  private initialSnapshotAsks = 0;
  /** 662p: Entschlüssel-Fehlversuche in Folge pro Absender (Erfolg setzt zurück). */
  private decryptFailCounts: Map<string, number> = new Map();
  /** 662p: letztes `lastAt`-Fortschreiben pro schon persistiertem Ausfall (gedrosselt). */
  private brokenTouchAt: Map<string, number> = new Map();
  /**
   * 486a: Beobachter, die bei JEDEM `broadcast()` synchron (vor dem ersten
   * await) benachrichtigt werden. Der Cloud-Abgleich nutzt das zweifach: (1) als
   * „etwas hat sich geändert"-Signal, um eine gebündelte Cloud-Sicherung
   * anzustoßen, und (2) um die Snapshot-Antworten der Domänen-Handler abzufangen
   * (`captureLocalSnapshots`), ohne deren Snapshot-Bau zu duplizieren.
   */
  private broadcastObservers: Set<(event: DeviceSyncEvent) => void> = new Set();
  /**
   * 577a (Nest): zentraler Sende-Filter. Gibt er für einen Event-Typ `true`
   * zurück, bleibt das Event LOKAL — es wird nicht auf den Kanal gegeben und
   * nicht in die Outbox gelegt (die Beobachter laufen aber, also wirkt es lokal).
   * Die Nest-Schicht setzt ihn (`only-this` hält Menschen/Alltag lokal). Per
   * Injektion gesetzt, um einen Import-Zyklus device-sync ↔ nest zu vermeiden.
   */
  private nestEmitGate: ((eventType: string) => boolean) | null = null;
  private readonly onResume = () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    this.nudge();
  };
  private readonly onOnline = () => this.nudge();
  private readonly onSwMessage = (ev: MessageEvent) => {
    if (ev?.data && typeof ev.data === "object" && (ev.data as any).type === "push-device-sync") {
      this.nudge();
    }
  };
  private readonly onNativeWakeup = (ev: Event) => {
    const detail = (ev as CustomEvent<{ kind?: string }>).detail;
    if (detail?.kind === "sync") this.nudge();
  };

  /** Startet Sync wenn EUDI-Hash + Identität verfügbar sind. Idempotent. */
  async start(): Promise<void> {
    if (!this.stopped) return;
    const eudi = getEudiHash();
    const identity = loadIdentity();
    if (!eudi || !identity) {
      // 607g (Befund 1, eudi_hash-Race): Der Konto-Anker ist evtl. noch nicht
      // persistiert (Boot-Kette minimal vor dem Pairing-Reload-Write). NICHT
      // dauerhaft aufgeben — im Kopplungsfall (Marker gesetzt) kurz nachfassen,
      // sobald Anker + Identität da sind. Normale unverifizierte Einzelkonten
      // (kein Marker) haben berechtigt keinen Anker → kein Polling.
      this.armStartRetry();
      return;
    }
    this.clearStartRetry();

    this.eudiHash = eudi;
    this.identity = identity;
    this.ownDeviceId = identity.deviceId;
    // 607g (Befund 2): Erst-Abgleich-Marker aus dem Pairing-Flow übernehmen.
    try { this.needsInitialSnapshot = localStorage.getItem(NEEDS_INITIAL_SNAPSHOT_KEY) === "1"; }
    catch { this.needsInitialSnapshot = false; }
    this.loadKnownDevices();
    // 662: Der Verschlüsselungs-Schlüssel kommt aus dem Konto-Geheimnis, nicht mehr
    // aus dem server-bekannten eudi_hash. Existiert noch keines (erstes Gerät bzw.
    // Bestandsgerät nach dem Update), wird es hier erzeugt; ein gekoppeltes Gerät
    // hat es vor dem Reload aus dem Kopplungs-Umschlag übernommen (device-pairing.ts).
    const secret = ensureAccountSecret();
    const { channelId, key } = await deriveSyncMaterial(eudi, secret);
    this.channelId = channelId;
    this.key = key;
    // 685: Nach einer Rotation bleibt der Vorgänger-Schlüssel als reine
    // LESE-Gnadenfrist — noch nicht rotierte Geschwister senden übergangsweise
    // weiter mit ihm.
    this.prevKey = null;
    const prevSecret = getPrevAccountSecret();
    if (prevSecret && prevSecret !== secret) {
      try { this.prevKey = (await deriveSyncMaterial(eudi, prevSecret)).key; } catch { this.prevKey = null; }
    }
    this.stopped = false;
    // 577l: WebRTC-Mesh aufsetzen — direkter Transport zu den eigenen Geräten.
    this.mesh = new DeviceSyncMesh({
      onFrame: (raw, fromPeer) => { void this.handleIncomingFrame(raw, fromPeer); },
      onPeerReachable: (peerId) => this.onPeerReachable(peerId),
    });
    this.mesh.start(channelId, this.ownDeviceId);
    this.wireLifecycle();
    // 607g (Befund 2+3): zeitgesteuerter Selbst-Heil-Takt — hält das Mesh wach und
    // holt den Erst-Schnappschuss nach, auch ohne Vordergrund/Online-Ereignis.
    if (this.healTimer) clearInterval(this.healTimer);
    this.healTimer = setInterval(() => this.periodicHeal(), PERIODIC_HEAL_MS);
    // Schon bekannte Geräte sofort anwählen; dann die Liste aus der EUDI-Registry
    // nachziehen (483g) und alle eigenen Geräte wecken, damit sie sich treffen.
    this.syncMeshPeers();
    void this.seedKnownDevices().then(() => this.wakeOwnDevices());
    this.wakeOwnDevices();
    // 662p: Besteht ein persistierter Abgleich-Ausfall aus früheren Sitzungen,
    // einmal pro Sitzung daran erinnern — kein stiller Dauer-Ausfall.
    if (loadSyncDecryptFailure()) maybeShowSyncBrokenToast();
  }

  /** 577l: das Mesh auf den aktuellen Stand der bekannten eigenen Geräte bringen. */
  private syncMeshPeers(): void {
    if (!this.mesh) return;
    void this.mesh.setPeers([...this.knownDevices]);
  }

  /**
   * 577l: Ein Peer ist frisch erreichbar (direkter Kanal offen ODER Notweg) → ihm
   * das in der Outbox Wartende nachreichen und einen Snapshot von ihm anfordern
   * (Backfill nach Offline-Phase / Erstgerät-Init), wie früher beim WS-Join.
   */
  private onPeerReachable(peerId: string): void {
    recordContact(); // 574f Schalter 2: gültiger Server-Kontakt steht (Signaling lief)
    // 685: Steht für dieses Gerät noch eine Konto-Geheimnis-Rotation aus, den
    // Handschlag VOR Outbox/Snapshot anstoßen — so wechselt der Peer auf den
    // neuen Schlüssel, bevor ihn unlesbare (neu verschlüsselte) Frames treffen.
    nudgeRotationDelivery(peerId, (pid, raw) => this.mesh?.sendTo(pid, raw));
    this.drainOutboxTo(peerId);
    this.requestSnapshotFrom(peerId);
    // 607g (Befund 2): Ein frisches Treffen ist eine neue Chance auf den Erst-
    // Schnappschuss — Versuchs-Budget zurücksetzen und sofort (drossel-frei) fragen.
    if (this.needsInitialSnapshot) {
      this.initialSnapshotAsks = 0;
      this.requestInitialSnapshot();
    }
  }

  /** 577l: Alle offenen Outbox-Einträge gezielt an einen frisch verbundenen Peer. */
  private drainOutboxTo(peerId: string): void {
    if (!this.mesh) return;
    const items = loadDeviceSyncOutbox();
    if (!items.length) return;
    logDiag('sync', 'outbox drain', `${items.length} offen → ${diagShortId(peerId)}`); // 564b
    for (const item of items) {
      void this.encodeEnvelope(item.event, item.id).then((raw) => {
        if (raw) this.mesh?.sendTo(peerId, raw);
      });
    }
  }

  /** 577l: Snapshot von einem Peer anfordern (pro Peer gedrosselt). */
  private requestSnapshotFrom(peerId: string): void {
    const now = Date.now();
    const last = this.snapshotReqAt.get(peerId) ?? 0;
    if (now - last < RECENT_SNAPSHOT_WINDOW_MS) return;
    this.snapshotReqAt.set(peerId, now);
    const req: DeviceSyncEvent = { type: 'request_snapshot', ts: new Date().toISOString() };
    void this.encodeEnvelope(req, null).then((raw) => { if (raw) this.mesh?.sendTo(peerId, raw); });
  }

  /**
   * 607g (Befund 2+3): Zeitgesteuerter Selbst-Heil-Takt (PERIODIC_HEAL_MS). Hält
   * das Mesh ohne Lifecycle-Ereignis am Leben (tote Paar-Raum-Sockets neu
   * aufbauen, neu verknüpfte Geräte aus der Registry lernen) und holt den Erst-
   * Schnappschuss nach, solange dieses frisch gekoppelte Gerät noch keinen hat.
   * Frugal: ein Weckruf geht nur raus, wenn es etwas zu holen/zu liefern gibt.
   */
  private periodicHeal(): void {
    if (this.stopped) return;
    this.maybeReseed();        // neu verknüpfte Geräte lernen (intern 60 s gedrosselt)
    this.mesh?.nudgeAll();     // tote/eingefrorene Paar-Raum-Sockets neu aufbauen
    const havePending = loadDeviceSyncOutbox().length > 0;
    if (this.needsInitialSnapshot || havePending) this.wakeOwnDevices();
    if (this.needsInitialSnapshot) this.requestInitialSnapshot();
  }

  /**
   * 607g (Befund 2): Bei JEDEM gerade erreichbaren Peer (direkt ODER Notweg) einen
   * Schnappschuss anfordern — drossel-frei, weil dieses Gerät noch GAR keine Daten
   * hat. Wird so lange wiederholt (heal-Takt), bis ein Schnappschuss ankommt und
   * den Marker löscht. Ist niemand erreichbar, passiert nichts — der nächste Takt
   * versucht es erneut (Eiserne Regel: liegt lokal, gleicht ab, sobald beide online).
   */
  private requestInitialSnapshot(): void {
    if (this.stopped || !this.mesh || !this.needsInitialSnapshot) return;
    if (this.initialSnapshotAsks >= INITIAL_SNAPSHOT_MAX_ASKS) return; // Peer „erreichbar", antwortet aber nie
    const reachable = this.mesh.reachablePeerIds();
    if (!reachable.length) return; // niemand da → Budget unangetastet, nächster Takt erneut
    this.initialSnapshotAsks++;
    const req: DeviceSyncEvent = { type: 'request_snapshot', ts: new Date().toISOString() };
    void this.encodeEnvelope(req, null).then((raw) => {
      if (!raw) return;
      for (const peerId of reachable) this.mesh?.sendTo(peerId, raw);
    });
  }

  /**
   * 607g (Befund 2): Ein Schnappschuss ist eingetroffen → der Erst-Abgleich ist
   * erledigt, den Nachhol-Marker löschen (kein weiteres Nachfordern nötig).
   */
  private markInitialSnapshotReceived(): void {
    if (!this.needsInitialSnapshot) return;
    this.needsInitialSnapshot = false;
    try { localStorage.removeItem(NEEDS_INITIAL_SNAPSHOT_KEY); } catch { /* ignore */ }
    logDiag('sync', 'initial snapshot received (Erstabgleich erledigt)'); // 564b
  }

  /**
   * 607g (Befund 1, eudi_hash-Race): start() erneut versuchen, falls der Konto-
   * Anker beim Boot-Versuch noch nicht persistiert war. NUR im Kopplungsfall
   * (Erst-Abgleich-Marker gesetzt) und bounded — danach übernehmen die Lifecycle-
   * Ereignisse (nudge) das Nachstarten.
   */
  private armStartRetry(): void {
    let isPairing = false;
    try { isPairing = localStorage.getItem(NEEDS_INITIAL_SNAPSHOT_KEY) === "1"; } catch { isPairing = false; }
    if (!isPairing) return;
    if (this.startRetryTimer || this.startRetryCount >= START_RETRY_MAX) return;
    this.startRetryCount++;
    this.startRetryTimer = setTimeout(() => {
      this.startRetryTimer = null;
      if (this.stopped) void this.start();
    }, START_RETRY_MS);
  }

  private clearStartRetry(): void {
    if (this.startRetryTimer) { clearTimeout(this.startRetryTimer); this.startRetryTimer = null; }
    this.startRetryCount = 0;
  }

  /**
   * 483g: Bekannte-Geräte-Liste aus der EUDI-Geräte-Registry (`/identity/list`)
   * vorbefüllen. Bricht das Henne-Ei-Problem des P2P-Lernens: Ein Gerät kann ein
   * anderes wecken, BEVOR sie sich je auf dem Kanal getroffen haben (genau Aras'
   * Fall — die Geräte trafen sich nie gleichzeitig). GETRENNTE Geräte
   * (`isSeparated`, eigener Profil-Cluster) werden übersprungen — sie syncen
   * bewusst nicht mit. Best-effort; ohne Netz greift weiter das P2P-Lernen.
   *
   * Cluster-relativ (683a): Peers = Geräte des EIGENEN Profil-Clusters
   * (listOwnClusterDevices) — ein abgespaltenes Profil wählt so nie die
   * Haupt-Cluster-Geräte an (kein nutzloser Weckruf-/Signaling-Verkehr) und
   * dampft dabei alte Haupt-Cluster-Einträge aus der Zeit vor der Abspaltung
   * aus knownDevices ein.
   */
  private async seedKnownDevices(): Promise<void> {
    this.lastSeedAt = Date.now();
    try {
      const linked = await listOwnClusterDevices();
      // 634a: knownDevices auf die AKTUELL verknüpften Cluster-Geräte
      // eindampfen — sonst sammeln sich über Monate Test-/Alt-Geräte an (rememberDevice
      // entfernt nie, die localStorage-Liste wuchs unbegrenzt). Jeder wakeOwnDevices-
      // Schub fächerte dann auf ein Dutzend TOTE Ziele auf und sprengte das Server-
      // Rate-Limit (5/min pro Sender auf /push/sync-wakeup) im ersten Schub → Dauer-429,
      // sodass auch das echte Schwester-Gerät nicht mehr zuverlässig geweckt wurde (genau
      // Aras' „ich musste die Verbindung manuell wiederherstellen"). Nur eindampfen, wenn
      // die Registry erreichbar war (linked nicht leer) — sonst nichts wegwerfen.
      if (linked.length) {
        const allowed = new Set(linked.map((d) => d.deviceId));
        const self = this.ownDeviceId;
        let changed = false;
        for (const id of [...this.knownDevices]) {
          if (id === self) continue;
          if (!allowed.has(id)) { this.knownDevices.delete(id); changed = true; }
        }
        for (const id of allowed) {
          if (id !== self && !this.knownDevices.has(id)) { this.knownDevices.add(id); changed = true; }
        }
        if (changed) {
          try { localStorage.setItem(KNOWN_DEVICES_KEY, JSON.stringify([...this.knownDevices])); }
          catch { /* Quota */ }
        }
        // 662p: Auch die Abgleich-Ausfall-Marker gegen die Registry eindampfen.
        // Ein ENTFERNTES Gerät sendet nie wieder einen Frame — `noteDecryptSuccess`
        // könnte seinen Eintrag nie heilen, die Warnung klebte sonst für immer,
        // obwohl der Nutzer den Ausfall per Geräte-Löschen behoben hat.
        const broken = loadSyncBrokenMap();
        let brokenChanged = false;
        for (const id of Object.keys(broken)) {
          if (!allowed.has(id)) { delete broken[id]; brokenChanged = true; }
        }
        if (brokenChanged) saveSyncBrokenMap(broken);
      }
      this.syncMeshPeers();
    } catch { /* best-effort */ }
  }

  /**
   * 577l: Die Geräte-Liste aus der EUDI-Registry erneut abrufen (gedrosselt) —
   * so lernt ein laufendes Gerät ein NEU verknüpftes eigenes Gerät und wählt
   * dessen Paar-Raum an. Früher übernahm das der gemeinsame device-sync-Raum
   * (live), den 577l zugunsten der direkten Paar-Räume aufgegeben hat; der
   * autoritative Stand kommt jetzt aus der Registry. Beim App-Vordergrund/Online/
   * Weckruf aufgerufen.
   */
  private maybeReseed(): void {
    if (this.stopped) return;
    if (Date.now() - this.lastSeedAt < 60_000) return;
    void this.seedKnownDevices();
  }

  stop(): void {
    this.stopped = true;
    this.clearStartRetry();
    if (this.healTimer) { clearInterval(this.healTimer); this.healTimer = null; }
    if (this.mesh) { this.mesh.stop(); this.mesh = null; }
    this.unwireLifecycle();
  }

  // ── Lifecycle: Reconnect + Weckruf beim Vordergrund/Online (483g) ────────────

  private wireLifecycle(): void {
    if (this.lifecycleWired || typeof window === "undefined") return;
    this.lifecycleWired = true;
    document.addEventListener("visibilitychange", this.onResume);
    window.addEventListener("focus", this.onResume);
    window.addEventListener("online", this.onOnline);
    navigator.serviceWorker?.addEventListener("message", this.onSwMessage);
    window.addEventListener("aregolandnative:push-wakeup", this.onNativeWakeup);
  }

  /**
   * 710f: Gegenstück zu `wireLifecycle` — beim `stop()` die Listener wieder
   * abmelden. Die Handler sind stabile Klassen-Felder (Pfeilfunktionen), also
   * greift `removeEventListener` sauber. Sonst bliebe ein gestoppter Manager an
   * `focus`/`online`/Weckruf hängen und würde sich über `nudge()` selbst neu
   * starten (u.a. beim Geheimnis-Rotations-Ablauf `stopDeviceSync()` vor der
   * Neukopplung).
   */
  private unwireLifecycle(): void {
    if (!this.lifecycleWired || typeof window === "undefined") return;
    this.lifecycleWired = false;
    document.removeEventListener("visibilitychange", this.onResume);
    window.removeEventListener("focus", this.onResume);
    window.removeEventListener("online", this.onOnline);
    navigator.serviceWorker?.removeEventListener("message", this.onSwMessage);
    window.removeEventListener("aregolandnative:push-wakeup", this.onNativeWakeup);
  }

  /**
   * 483g: „Komm sofort zusammen" — beim App-Vordergrund/Online oder auf einen
   * stillen Sync-Weckruf hin: die device-sync-WS unverzüglich (ohne Backoff-
   * Wartezeit) wieder aufbauen UND die anderen Geräte ihrerseits wecken, damit
   * sich beide im Raum treffen. Outbox/Snapshot ziehen dann das Wartende nach.
   */
  private nudge(): void {
    if (this.stopped) {
      // 607g (Befund 1): Der Anker kam evtl. erst nach dem Boot-Versuch (Selbst-
      // Verifikation ohne Reload / verspätet persistierter Anker) — beim nächsten
      // Lifecycle-Ereignis nachstarten, sobald Anker + Identität da sind.
      if (getEudiHash() && loadIdentity()) void this.start();
      return;
    }
    // 577l: tote/eingefrorene Paar-Raum-Sockets sofort neu aufbauen + Geräte wecken
    // + (gedrosselt) die Geräte-Liste auffrischen, um neu verknüpfte Geräte zu finden.
    this.mesh?.nudgeAll();
    this.maybeReseed();
    this.wakeOwnDevices();
  }

  // ── Bekannte eigene Geräte (für den Weckruf) ─────────────────────────────────

  private loadKnownDevices(): void {
    try {
      const arr = JSON.parse(localStorage.getItem(KNOWN_DEVICES_KEY) ?? "[]");
      if (Array.isArray(arr)) this.knownDevices = new Set(arr.filter((x) => typeof x === "string"));
    } catch { /* leer starten */ }
  }

  /**
   * Merkt sich ein anderes eigenes Gerät, das auf dem Kanal aufgetaucht ist
   * (Envelope/Ack-Absender). So entsteht — rein P2P-entdeckt, ohne Server-Liste —
   * die Ziel-Liste für den Weckruf. Treffen sich beide einmal, kann der Weckruf
   * das Gegengerät künftig gezielt online holen.
   */
  private rememberDevice(deviceId: string): void {
    if (!deviceId || deviceId === this.ownDeviceId || this.knownDevices.has(deviceId)) return;
    this.knownDevices.add(deviceId);
    try { localStorage.setItem(KNOWN_DEVICES_KEY, JSON.stringify([...this.knownDevices])); } catch { /* Quota */ }
    // 577l: ein neu gelerntes eigenes Gerät sofort ins Mesh aufnehmen (anwählen).
    this.syncMeshPeers();
  }

  /**
   * Stillen Sync-Weckruf an alle bekannten eigenen Geräte (best-effort).
   * 634a: gedrosselt auf {@link WAKE_THROTTLE_MS} — die vielen Auslöser
   * (Sichtbarkeits-Flackern via `nudge`, Heiltakt, jeder Broadcast) hätten sonst
   * das Server-Rate-Limit (5/min) gesprengt und die Weckrufe in Dauer-429 versenkt,
   * sodass das Schwester-Gerät gar nicht mehr zuverlässig geweckt wurde.
   */
  private wakeOwnDevices(): void {
    if (!this.identity || this.knownDevices.size === 0) return;
    const now = Date.now();
    if (now - this.lastWakeAt < WAKE_THROTTLE_MS) return;
    this.lastWakeAt = now;
    let signingKey;
    try { signingKey = getSigningKey(this.identity); } catch { return; }
    const myId = this.identity.deviceId;
    const myJwk = this.identity.publicKeyJwk;
    for (const target of this.knownDevices) {
      if (target === myId) continue;
      sendSyncWakeup(myId, signingKey, target, myJwk).catch(() => {});
    }
  }

  onEvent(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** 486a: Beobachter für ausgehende Broadcasts registrieren (siehe Feld-Doku). */
  onBroadcast(observer: (event: DeviceSyncEvent) => void): () => void {
    this.broadcastObservers.add(observer);
    return () => this.broadcastObservers.delete(observer);
  }

  /** 577a (Nest): den zentralen Sende-Filter setzen (siehe `nestEmitGate`). */
  setNestEmitGate(gate: (eventType: string) => boolean): void {
    this.nestEmitGate = gate;
  }

  /**
   * 486a: Ein Event so verarbeiten, als wäre es von einem anderen Gerät
   * eingetroffen — speist es in dieselbe LWW-Merge-Pipeline wie der P2P-Empfang.
   * Der Cloud-Abgleich entschlüsselt eine aus der eigenen Cloud geladene
   * Snapshot-Datei und gibt sie hier hinein; der gesamte Merge-/Tombstone-Code
   * der Domänen-Handler wird wiederverwendet, nichts dupliziert.
   */
  injectEvent(event: DeviceSyncEvent, fromDeviceId = "cloud"): void {
    // 607g (Befund 2): Holt der Cloud-Abgleich den Zustand zurück, ist der Erst-
    // Abgleich ebenfalls erledigt — Marker löschen, kein P2P-Nachfordern mehr nötig.
    if (isSnapshotEvent(event)) this.markInitialSnapshotReceived();
    for (const h of this.handlers) {
      try { h(event, fromDeviceId); } catch { /* ein Handler darf die anderen nicht kippen */ }
    }
  }

  /**
   * 486a: Sammelt von ALLEN Domänen-Handlern ihren aktuellen Snapshot ein, ohne
   * über das Netz zu gehen. Trick: ein lokales `request_snapshot` injizieren —
   * jeder Handler baut daraufhin seinen `*_snapshot` und ruft `broadcast()`,
   * was die Beobachter synchron benachrichtigt. Wir fangen genau diese
   * Snapshot-Events ab. So bleibt der Snapshot-Bau allein in den Handlern.
   */
  captureLocalSnapshots(): DeviceSyncEvent[] {
    const collected: DeviceSyncEvent[] = [];
    const collect = (event: DeviceSyncEvent) => {
      if (isSnapshotEvent(event)) collected.push(event);
    };
    this.broadcastObservers.add(collect);
    try {
      const req: DeviceSyncEvent = { type: "request_snapshot", ts: new Date().toISOString() };
      for (const h of this.handlers) {
        try { h(req, this.ownDeviceId ?? "self"); } catch { /* best-effort */ }
      }
    } finally {
      this.broadcastObservers.delete(collect);
    }
    return collected;
  }

  /**
   * Broadcast eines Events an alle anderen verknüpften Geräte.
   *
   * 483g: Echte Änderungen (alles außer Snapshots/Anfragen) gehen ZUERST in die
   * persistente Outbox — sie überleben das App-Schließen und bleiben liegen, bis
   * ein anderes Gerät den Empfang quittiert. Zusätzlich ein stiller Weckruf, der
   * die anderen Geräte online holt. 577l: Der Live-Versand läuft DIREKT über die
   * WebRTC-Mesh (Gerät-zu-Gerät); ist gerade kein Gerät direkt erreichbar, hält
   * die Outbox die Änderung und reicht sie beim nächsten Treffen (drainOutboxTo) nach.
   */
  async broadcast(event: DeviceSyncEvent): Promise<void> {
    // 486a: Beobachter ZUERST und synchron benachrichtigen (vor jedem await),
    // damit `captureLocalSnapshots` die in den Handlern synchron gebauten
    // Snapshots sicher einsammelt. Läuft auch bei gestopptem Sync, sonst könnte
    // der Cloud-Abgleich keine Snapshots ziehen, wenn der P2P-Kanal aus ist.
    for (const obs of this.broadcastObservers) {
      try { obs(event); } catch { /* Beobachter dürfen den Broadcast nie kippen */ }
    }
    // 577a (Nest): `only-this` hält Menschen/Alltag lokal — das Event lief eben
    // durch die Beobachter (wirkt lokal), geht aber nicht auf den Kanal/Outbox.
    if (this.nestEmitGate) {
      let suppress = false;
      try { suppress = this.nestEmitGate(event.type); } catch { suppress = false; }
      if (suppress) return;
    }
    if (this.stopped) return;
    const id = crypto.randomUUID();
    const ob = enqueueDeviceSyncOutbox(event, id, Date.now());
    logDiag('sync', 'send', `kind=${event.type}${ob ? ' (Outbox)' : ' (flüchtig)'}`); // 564b: nur Ereignis-Art, kein Inhalt
    if (ob) this.wakeOwnDevices();
    const raw = await this.encodeEnvelope(event, ob);
    if (raw && this.mesh) this.mesh.broadcast(raw);
  }

  /**
   * 577l: Verschlüsselt ein Event und gibt den fertigen Wire-Umschlag als String
   * zurück (Transport-unabhängig — derselbe String geht über jeden DataChannel und
   * ggf. den Notweg-Relay). `ob` = Ack-ID (persistente Outbox-Änderung) oder null
   * für flüchtige Events. Stabile Wire-ID = Ack-ID, damit Resends beim Empfänger
   * dedupliziert werden; flüchtige Events bekommen eine frische Zufalls-ID.
   */
  private async encodeEnvelope(event: DeviceSyncEvent, ob: string | null): Promise<string | null> {
    if (!this.key || !this.channelId || !this.ownDeviceId) return null;
    const { iv, ciphertext } = await encryptEvent(this.key, event);
    const id = ob ?? crypto.randomUUID();
    const envelope: WireEnvelope = { id, sender: this.ownDeviceId, iv, ciphertext };
    if (ob) envelope.ob = ob;
    return JSON.stringify(envelope);
  }

  /**
   * 662p: Ein Umschlag eines Geschwister-Geräts war nicht entschlüsselbar.
   * Ab {@link DECRYPT_FAIL_THRESHOLD} Fehlversuchen in Folge (kein Erfolg
   * dazwischen) wird der Ausfall persistiert (überlebt den Reload), die UI
   * benachrichtigt und einmal pro Sitzung ein Toast gezeigt. Ein schon
   * persistierter Ausfall schreibt nur gedrosselt sein `lastAt` fort.
   */
  private noteDecryptFailure(sender: string): void {
    const count = (this.decryptFailCounts.get(sender) ?? 0) + 1;
    this.decryptFailCounts.set(sender, count);
    logDiag('sync', 'decrypt failed (Konto-Geheimnis passt nicht?)', `from=${diagShortId(sender)} #${count}`); // 564b
    if (count < DECRYPT_FAIL_THRESHOLD) return;
    const map = loadSyncBrokenMap();
    const now = new Date().toISOString();
    const existing = map[sender];
    if (existing) {
      const touched = this.brokenTouchAt.get(sender) ?? 0;
      if (Date.now() - touched < SYNC_BROKEN_TOUCH_MS) return;
      this.brokenTouchAt.set(sender, Date.now());
      map[sender] = { since: existing.since, lastAt: now };
      saveSyncBrokenMap(map);
      return;
    }
    map[sender] = { since: now, lastAt: now };
    this.brokenTouchAt.set(sender, Date.now());
    saveSyncBrokenMap(map);
    maybeShowSyncBrokenToast();
  }

  /** 662p: In-Memory-Fehl-Zähler verwerfen (siehe `clearSyncDecryptFailure`). */
  resetDecryptFailureCounters(): void {
    this.decryptFailCounts.clear();
    this.brokenTouchAt.clear();
  }

  /**
   * 662p: Ein Umschlag dieses Absenders war entschlüsselbar → der Zähler fällt
   * zurück und ein persistierter Ausfall zu ihm gilt als geheilt (z.B. nach der
   * Neukopplung der Gegenseite).
   */
  private noteDecryptSuccess(sender: string): void {
    this.decryptFailCounts.delete(sender);
    const map = loadSyncBrokenMap();
    if (!(sender in map)) return;
    delete map[sender];
    this.brokenTouchAt.delete(sender);
    saveSyncBrokenMap(map);
    logDiag('sync', 'decrypt healed (Abgleich-Ausfall vorbei)', `from=${diagShortId(sender)}`); // 564b
  }

  /** Sendet eine inhaltslose Empfangs-Bestätigung gezielt an den Absender (483g). */
  private sendAck(ob: string, toPeer: string): void {
    if (!this.ownDeviceId || !this.mesh) return;
    const ack: WireAck = { _dsack: ob, sender: this.ownDeviceId };
    this.mesh.sendTo(toPeer, JSON.stringify(ack));
  }

  /**
   * 577l: Einen über die Mesh (direkter DataChannel ODER Live-Notweg) eingetroffenen
   * Frame verarbeiten. Identische Umschlag-/Ack-/Dedupe-Logik wie früher der
   * WS-Relay — nur die Leitung darunter ist jetzt direkt Gerät-zu-Gerät.
   */
  private async handleIncomingFrame(raw: string, fromPeer: string): Promise<void> {
    let parsed: any;
    try { parsed = JSON.parse(raw); } catch { return; }
    if (!parsed || typeof parsed !== 'object') return;
    // 685: Konto-Geheimnis-Rotations-Handschlag (offer/request/deliver/ack) —
    // reist bewusst NICHT sync-verschlüsselt (das Geheimnis selbst steckt in
    // einem ECDH-Einmal-Umschlag, alles andere ist signiert). Eigenes Modul.
    if (typeof parsed._dsrot === 'string') {
      void handleRotationFrame(parsed, fromPeer, (pid, msg) => this.mesh?.sendTo(pid, msg));
      return;
    }
    // 483g: Empfangs-Bestätigung eines anderen Geräts → Outbox-Eintrag löschen.
    if (typeof parsed._dsack === 'string') {
      const ack = parsed as WireAck;
      if (ack.sender === this.ownDeviceId) return;
      this.rememberDevice(ack.sender);
      logDiag('sync', 'ack received (Outbox-Eintrag quittiert)', `from=${diagShortId(ack.sender)}`); // 564b
      removeDeviceSyncOutbox(ack._dsack);
      return;
    }
    const env = parsed as WireEnvelope;
    if (!env.id || !env.iv || !env.ciphertext || !env.sender) return;
    if (env.sender === this.ownDeviceId) return;
    // Absender als eigenes Gerät merken (Weckruf-/Mesh-Ziel-Liste).
    this.rememberDevice(env.sender);
    if (this.seen.has(env.id)) {
      // Schon verarbeitet — den Empfang trotzdem quittieren, damit Resends des
      // Senders aufhören (Resend trägt dieselbe stabile Ack-ID).
      if (env.ob) this.sendAck(env.ob, fromPeer);
      return;
    }
    if (!this.key) return;
    let event = await decryptEvent(this.key, env.iv, env.ciphertext);
    // 685: Übergangsfenster nach einer Rotation — der Absender sendet evtl. noch
    // mit dem Vorgänger-Geheimnis. Lesen ja (Gnadenfrist), senden nie damit.
    if (!event && this.prevKey) {
      event = await decryptEvent(this.prevKey, env.iv, env.ciphertext);
    }
    if (!event) {
      // Nicht entschlüsselbar → NICHT quittieren. 662p: mitzählen — wiederholte
      // Fehlschläge vom selben Geschwister-Gerät heißen „anderes Konto-Geheimnis",
      // der Ausfall wird sichtbar gemacht statt still verschluckt.
      this.noteDecryptFailure(env.sender);
      return;
    }
    this.noteDecryptSuccess(env.sender);
    // 710e: Zukunfts-Zeitstempel eines Geschwister-Geräts mit falsch gestellter
    // Uhr auf die Empfangszeit klemmen, BEVOR die Domänen-Handler (LWW-Merge)
    // sie sehen — sonst gewänne ein weit-in-der-Zukunft-Gerät dauerhaft.
    clampFutureTimestamps(event);
    logDiag('sync', 'received', `kind=${event.type} from=${diagShortId(env.sender)}`); // 564b: nur Ereignis-Art
    // 607g (Befund 2): Erst-Abgleich erledigt, sobald irgendein Schnappschuss kam.
    if (isSnapshotEvent(event)) this.markInitialSnapshotReceived();
    this.seen.add(env.id);
    if (this.seen.size > SEEN_LIMIT) {
      const arr = Array.from(this.seen);
      this.seen = new Set(arr.slice(arr.length - SEEN_LIMIT));
    }
    // Erst nach erfolgreichem Entschlüsseln quittieren (483g).
    if (env.ob) this.sendAck(env.ob, fromPeer);
    for (const h of this.handlers) {
      try { h(event, env.sender); } catch {}
    }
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

/**
 * 607g (Befund 2): Vom Pairing-Flow (Tür C) VOR dem Reload aufgerufen — markiert,
 * dass dieses frisch gekoppelte Gerät beim nächsten Treffen mit einem Geschwister-
 * Gerät einen Erst-Schnappschuss anfordern und so lange erneut anfordern soll, bis
 * er ankommt (nicht nur EIN Versuch). Der Marker überlebt den Reload (localStorage).
 */
export function markDeviceNeedsInitialSnapshot(): void {
  try { localStorage.setItem(NEEDS_INITIAL_SNAPSHOT_KEY, "1"); } catch { /* Quota */ }
}

export function stopDeviceSync(): void {
  if (singleton) singleton.stop();
}
