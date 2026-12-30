/**
 * Haus-Wolke-Index-Sync — der Metadaten-Index der HAUS-Wolke (Ordner, Dateien,
 * alte Versionen, Schlagwörter, Aufbewahrungs-Einstellungen) lebt künftig lokal
 * auf den Geräten der Mitglieder und gleicht sich P2P über die bestehende
 * HAUS-Sync (`sendSpaceSync` / der opake `space_sync_enc`-Envelope, libsignal
 * 1:1, gleicher Kanal wie Ordner-Schlüssel- und Delegations-Verteilung) zwischen
 * den Mitgliedern ab (Aufgabe 524a, Schritt A5).
 *
 * Hintergrund (Aras-Entscheidung 521, Verstoß 1+2): Bislang hielt der Server
 * diesen Index in den `space_cloud_*`-Tabellen (Klartext-/Ciphertext-Dateinamen,
 * Ordner-Hierarchie, Versionen, Tags …). Das verstößt gegen die EISERNE REGEL
 * „der Server speichert nichts" — schon ein verschlüsselter Index wäre
 * Server-Wissen. Hier wird der Index zur reinen Mitglieder-Sync-Domäne: jedes
 * Gerät hält den Index lokal; wer beitritt oder nach Offline-Phase wiederkommt,
 * zieht ihn P2P über einen Schnappschuss vom Haus (Gründer + andere Mitglieder).
 * Die Datei-BYTES liegen weiter beim externen Anbieter; nur die Metadaten wandern.
 *
 * Unterschied zur NUTZER-Wolke (`cloud-index-sync.ts`, A1-A4): dort sync't der
 * Index NUR zwischen den eigenen Geräten desselben Nutzers über `device-sync`.
 * Hier sync't er zwischen VERSCHIEDENEN Nutzern (den Haus-Mitgliedern) über die
 * Haus-Sync — der Transport ist ein anderer, das LWW-/Tombstone-Muster identisch.
 *
 * Namen liegen im Index im KLARTEXT (die lokale Wahrheit des Mitglieds); auf der
 * Wire schützt sie der Olm-Envelope der Haus-Sync. Der Server sieht nur
 * `space_id` (Routing) + Ciphertext, nie den Index-Inhalt.
 *
 * Töpfe (alle in localStorage, ein Topf je Record-Art; alle Häuser gemischt,
 * gefiltert über das `spaceId`-Feld):
 *  - `aregoland_space_index_folders`  — SpaceIndexFolderRecord[]
 *  - `aregoland_space_index_files`    — SpaceIndexFileRecord[]
 *  - `aregoland_space_index_versions` — SpaceIndexFileVersionRecord[]
 *  - `aregoland_space_index_tags`     — SpaceIndexFileTagRecord[]
 *  - `aregoland_space_index_settings` — SpaceIndexSettingsRecord[]  (id = spaceId)
 *  - `aregoland_space_index_delete_requests` — SpaceIndexFileDeleteRequestRecord[] (548f)
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt` pro Datensatz; Lösch-Notizen
 * (Tombstones, Aufgabe 370) verhindern die Wiederbelebung gelöschter Einträge
 * über einen Schnappschuss. Record-Ids sind hausübergreifend eindeutig
 * (Server-UUIDs für Ordner/Dateien/Versionen, `${fileId}:${tag}` für Tags,
 * `spaceId` für die Einstellungen) — die Tombstone-Töpfe sind daher global.
 *
 * HAUS-GRENZE (1051a): weil alle Häuser in denselben Töpfen liegen und dort nach
 * `id` geschlüsselt sind, hätte eine Nachricht aus Haus A sonst in Haus B
 * gewirkt — die Id genügte. Darum gilt am Empfang durchgehend:
 *  - Das Haus kommt aus dem UMSCHLAG (`SpaceCloudIndexEnvelope`), nie aus dem
 *    Datensatz; die Nachricht darf es nur wiederholen.
 *  - Der Olm-authentifizierte Absender muss in diesem Haus MITGLIED sein.
 *  - Jeder Datensatz muss auf dasselbe Haus lauten (`recordFitsSpace`).
 *  - Kein Schreiben überschreibt und keine Löschung entfernt einen lokal
 *    liegenden Eintrag eines ANDEREN Hauses.
 *  - Lösch-Notizen tragen das Haus im Schlüssel (`<house>:<id>`, the core's since 3835cq).
 *
 * SCHREIB-RECHTE (1051b): innerhalb des Hauses entscheidet nicht mehr der blosse
 * Zeitstempel. Jeder eingehende Datensatz braucht den unterschriebenen
 * Schreib-Nachweis seines URHEBERS (`space-cloud-index-write-signature.ts`, am
 * Datensatz statt an der Nachricht — ein Schnappschuss trägt fremde Datensätze
 * weiter), und der Urheber muss in dem Bereich, in dem der Datensatz landet,
 * hochladen dürfen (`mayDeviceWriteIndexRecord`). Was lokal schon liegt, bleibt
 * unangetastet; nur ein NEU eingehender Datensatz ohne Nachweis fällt weg. Ein
 * EIGENER Datensatz ohne Nachweis (Konto kann nicht unterschreiben) bleibt
 * darum lokal — das wird gemeldet ({@link SPACE_INDEX_UNSIGNED_EVENT}), und
 * `backfillOwnWriteProofs` reicht ihn nach, sobald wieder unterschrieben wird.
 */

import { copiesOf, goneInHouse, noteGoneInHouse } from '@/app/lib/house-file-gone';
import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces, memberDeviceIds, memberHasDevice } from "@/app/lib/spaces-domain";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import type { TombstoneBundle } from "@/app/lib/device-sync-tombstones";
import {
  createSpaceIndexDeleteProof,
  type SpaceIndexDeleteProof,
} from "@/app/lib/space-cloud-index-delete-signature";
import {
  createSpaceIndexWriteProof,
  createSpaceIndexCreateProof,
  type SpaceIndexWriteProof,
  type SpaceIndexCreateProof,
  askHouseProofs,
} from "@/app/lib/space-cloud-index-write-signature";
import type { SpaceDownloadSeal } from "@/app/lib/space-download-signature";
import { type LocalKey, localKey } from "@/app/lib/local-store";
import { houseRoles, houseText } from '@/app/lib/core/house-core';
import { actCard, cardsReady, whenCards, queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';

// ── Record-Typen ─────────────────────────────────────────────────────────────
//
// Alle Records tragen `spaceId` (Haus-Zugehörigkeit / Snapshot-Filter), `id`
// (hausübergreifend eindeutiger Schlüssel) und `updatedAt` (ISO, echter
// Änderungs-Zeitpunkt für LWW).

interface SpaceIndexBase {
  spaceId: string;
  id: string;
  updatedAt: string;
  /**
   * 1051b: Schreib-Nachweis des URHEBERS über genau diesen Datensatz. Hängt am
   * Datensatz (nicht an der Nachricht), weil ein Schnappschuss fremde Datensätze
   * weiterträgt. Optional: Bestand von vor 1051b hat keinen — er bleibt lokal
   * gültig, wandert aber nicht mehr zu einem aktualisierten Gerät.
   */
  writeProof?: SpaceIndexWriteProof;
  /**
   * 3005c: the CREATOR's proof that he made this record (folder/file/download;
   * a file version carries its file's). Set once by the creator, carried
   * unchanged by every edit — the receiver needs it when the write proof's
   * signer is not the claimed creator (`settleIncomingCreator`).
   */
  createProof?: SpaceIndexCreateProof;
}

/** Ordner der Haus-Wolke (Server: space_cloud_folders). */
export interface SpaceIndexFolderRecord extends SpaceIndexBase {
  parentFolderId: string | null;
  name: string;
  createdByDeviceId: string;
  createdAt: string;
}

/** Datei der Haus-Wolke (Server: space_cloud_files). Bytes bleiben beim Anbieter. */
export interface SpaceIndexFileRecord extends SpaceIndexBase {
  folderId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: string;
  storageKey: string;
  createdByDeviceId: string;
  createdAt: string;
  /** 2996p: ISO time the CURRENT content was uploaded (new version, restore).
   *  Absent = content never replaced since 2996p → `createdAt`. */
  contentAt?: string | null;
  /** MLS-Epoch der Verschlüsselung (1224a) — null = Klartext/Ordner-Schlüssel. */
  mlsEpoch: number | null;
  /** Ordner-Schlüssel-Generation (418g) — null = nicht so verschlüsselt. */
  folderKeyId: string | null;
  /**
   * 3642af: SHA-256 (lowercase hex) of the PLAIN content of the current body.
   * Signed with the record (the write proof covers every field), so the
   * storage provider cannot swap bodies between records or serve an older
   * version: a body whose plaintext does not hash to this is refused
   * (`decryptSpaceFileBlob`). Set on every upload; for a body from before it
   * the first device with write rights that opens it records it.
   */
  contentHash?: string | null;
  /** ISO-Datum „darf ab dann gelöscht werden" (1226b). */
  deletableAfter: string | null;
  /** Cross-Owner-Audit-Spur (1226b): an dieses Mitglied ausgeliefert. */
  recipientDeviceId: string | null;
  recipientUserFileId: string | null;
  recipientReceivedAt: string | null;
  /** ISO-Timestamp wenn im Papierkorb, sonst null (1242). */
  deletedAt: string | null;
  /** Per-Datei-Retention-Override (1243); null = Default aus den Haus-Settings. */
  retentionMode: 'all' | 'count' | 'days' | null;
  retentionValue: number | null;
  /**
   * 7106: the deletion mark was set or taken back by a member with only the
   * tick „löschen" of the room. They cannot vouch for the content, so the
   * state they marked goes along (its stamps and its writer's proof): a device
   * that does not hold the file yet checks the content by it.
   */
  markedOn?: { updatedAt: string; deletedAt?: string | null; writeProof: SpaceIndexWriteProof };
}

/** 7106: who signed the state a file record was marked on (`markedOn`), and its stamp. */
export interface IndexContentWriter {
  signerDeviceId: string;
  updatedAt: string;
}

/** Alte (archivierte) Version einer Haus-Datei (Server: space_cloud_file_versions). */
export interface SpaceIndexFileVersionRecord extends SpaceIndexBase {
  fileId: string;
  storageProvider: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  mlsEpoch: number | null;
  folderKeyId: string | null;
  /** 3642af: the archived body's plaintext hash, carried from its file record. */
  contentHash?: string | null;
  createdByDeviceId: string;
  createdAt: string;
  archivedAt: string;
}

/** Ein Schlagwort an einer Haus-Datei (Server: space_cloud_file_tags). id = `${fileId}:${tag}`. */
export interface SpaceIndexFileTagRecord extends SpaceIndexBase {
  fileId: string;
  tag: string;
}

/** Aufbewahrungs-Einstellungen eines Hauses (Server: space_cloud_settings). id = spaceId. */
export interface SpaceIndexSettingsRecord extends SpaceIndexBase {
  defaultRetentionMode: 'all' | 'count' | 'days';
  defaultRetentionValue: number | null;
}

/**
 * 548f: Lösch-Antrag eines Mitglieds an die Haus-Admins (früher Server:
 * space_cloud_file_delete_requests). Ein Mitglied (z.B. der Empfänger einer
 * Cross-Owner-Kopie) bittet das Absender-Haus, SEINE Kopie der Datei zu löschen
 * (DSGVO). Wandert über die Haus-Sync wie jeder andere Index-Record (LWW); die
 * Entscheidung der Admins (accept/reject) ist nur ein neuer `updatedAt`-Stempel
 * desselben Records. id = client-erzeugte Antrag-UUID.
 */
export interface SpaceIndexFileDeleteRequestRecord extends SpaceIndexBase {
  spaceFileId: string;
  requestedByDeviceId: string;
  reason: string;
  status: 'pending' | 'accepted' | 'rejected';
  decidedByDeviceId: string;
  decidedAt: string;
  decidedReason: string;
  createdAt: string;
}

/**
 * Ein Eintrag des DOWNLOAD-BEREICHS eines Hauses (Card 6.94). Kein zweiter
 * Wolke-Index: dieselbe Ablage, dieselbe LWW-/Lösch-Notiz-Mechanik, dieselben
 * Schreib-/Lösch-Nachweise wie jeder andere Datensatz hier. Die BYTES liegen im
 * Speicher des HAUSES (`space-downloads.ts`), nie bei uns.
 *
 * Drei getrennte Achsen — sie gehören ausdrücklich NICHT in ein Feld:
 *  1. `roomId`  — wo der Eintrag steht. Wer den Raum sieht (Raum-Maske 6.68),
 *     sieht ihn in der App; wer dort „hochladen"/„löschen" hat (Raum-Rechte 6.4),
 *     darf ihn ändern. KEINE eigene Datei-Rechte-Logik.
 *  2. `access`  — wie er liegt: `open` = Klartext, frei weitergebbar;
 *     `bound` = verschlüsselt und an ein Konto gebunden.
 *  3. `publicListed` — ob er auf die öffentliche Seite des Hauses geht. Das
 *     entscheidet allein der GRÜNDER, Datei für Datei; ein gebundener Eintrag
 *     kann nie öffentlich sein.
 */
export interface SpaceIndexDownloadRecord extends SpaceIndexBase {
  /** Achse 1 — der Raum, an dem der Eintrag hängt. */
  roomId: string;
  /** Anzeige-Titel (Klartext im Index wie alle Index-Namen). */
  title: string;
  description: string;
  /** Fassung, frei vergeben (z.B. „1.4.2"). Darf leer sein. */
  version: string;
  fileName: string;
  mimeType: string;
  /** Größe des KLARTEXTS in Bytes. */
  sizeBytes: number;
  /** SHA-256 des Klartexts, hex — Prüfsumme UND Anker des Haus-Siegels. */
  contentHash: string;
  /** Wo die Bytes liegen (Haus-Speicher, client-direkt). */
  storageProvider: string;
  storageKey: string;
  /**
   * 1215a — Klartext-Bytes je Stück, wenn der Eintrag GESTÜCKELT abgelegt ist:
   * dann liegen unter `<storageKey>.c0`, `.c1`, … einzelne Objekte statt eines
   * einzigen. Fehlt das Feld (oder ist es 0), liegt der Eintrag am Stück — so
   * wie jeder Eintrag vor 1215 (**S15**: der Bestand bleibt lesbar).
   */
  chunkBytes?: number;
  /** Achse 2. */
  access: 'open' | 'bound';
  /** Generation des Eintrags-Schlüssels bei `bound`; `null` bei `open`. */
  entryKeyId: string | null;
  /** Achse 3 — nur der Gründer schreibt hier `true`. */
  publicListed: boolean;
  /** Das Siegel des Hauses über genau diese Datei. Fehlt = nicht gesiegelt. */
  seal?: SpaceDownloadSeal;
  createdByDeviceId: string;
  createdAt: string;
}

export type SpaceIndexRecord =
  | SpaceIndexFolderRecord
  | SpaceIndexFileRecord
  | SpaceIndexFileVersionRecord
  | SpaceIndexFileTagRecord
  | SpaceIndexSettingsRecord
  | SpaceIndexFileDeleteRequestRecord
  | SpaceIndexDownloadRecord;

export type SpaceIndexKind =
  | 'folder'
  | 'file'
  | 'fileVersion'
  | 'fileTag'
  | 'settings'
  | 'fileDeleteRequest'
  | 'download';

/** Schnappschuss-Nutzlast: pro Record-Art ein Array (leere Arten dürfen fehlen). */
export type SpaceIndexSnapshotRecords = Partial<Record<SpaceIndexKind, SpaceIndexRecord[]>>;

// ── Topf-Registry: Kind → Storage-Key, Lösch-Notiz-Topf, UI-Event ────────────

interface StoreMeta {
  key: LocalKey;
  pot: string;     // Lösch-Notiz-Topf (Aufgabe 370)
  notify: string;  // UI-Reaktivitäts-Event
}

const SPACE_INDEX_FOLDER_KEY = localKey("aregoland_space_index_folders", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});
const SPACE_INDEX_FILE_KEY = localKey("aregoland_space_index_files", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});
const SPACE_INDEX_FILE_VERSION_KEY = localKey("aregoland_space_index_versions", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});
const SPACE_INDEX_FILE_TAG_KEY = localKey("aregoland_space_index_tags", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});
const SPACE_INDEX_SETTINGS_KEY = localKey("aregoland_space_index_settings", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});
const SPACE_INDEX_FILE_DELETE_REQUEST_KEY = localKey("aregoland_space_index_delete_requests", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});
const SPACE_INDEX_DOWNLOAD_KEY = localKey("aregoland_space_index_downloads", {
  travels: "space",
  how: "Der Haus-Wolke-Index gleicht sich im Haus-Abgleich zwischen allen Mitglieds-Geräten ab.",
});

const STORE: Record<SpaceIndexKind, StoreMeta> = {
  folder:      { key: SPACE_INDEX_FOLDER_KEY,  pot: 'spaceidx_folder',   notify: 'aregoland-space-index-folders-changed' },
  file:        { key: SPACE_INDEX_FILE_KEY,    pot: 'spaceidx_file',     notify: 'aregoland-space-index-files-changed' },
  fileVersion: { key: SPACE_INDEX_FILE_VERSION_KEY, pot: 'spaceidx_version',  notify: 'aregoland-space-index-versions-changed' },
  fileTag:     { key: SPACE_INDEX_FILE_TAG_KEY,     pot: 'spaceidx_tag',      notify: 'aregoland-space-index-tags-changed' },
  settings:    { key: SPACE_INDEX_SETTINGS_KEY, pot: 'spaceidx_settings', notify: 'aregoland-space-index-settings-changed' },
  fileDeleteRequest: { key: SPACE_INDEX_FILE_DELETE_REQUEST_KEY, pot: 'spaceidx_delreq', notify: 'aregoland-space-index-delete-requests-changed' },
  download:    { key: SPACE_INDEX_DOWNLOAD_KEY, pot: 'spaceidx_download', notify: 'aregoland-space-index-downloads-changed' },
};

export const SPACE_INDEX_KINDS = Object.keys(STORE) as SpaceIndexKind[];
/** 5729: the event every kind's change fires — an open house-cloud view hears all of them. */
export const SPACE_INDEX_CHANGE_EVENTS: readonly string[] = SPACE_INDEX_KINDS.map((k) => STORE[k].notify);
// 3835cq: the stores, their deletion notes and the rules are the core's
// (`core/src/cards/cloud/house_index.rs`, part `houseIndex`, card 10 10.53);
// the core names the keys itself — declared here for the door list.
void STORE;

/** The core's part for the house index (a question). */
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseIndex: q });
/** A question with its closed answer while the cards module loads (condition 1). */
const askOr = <T>(q: Record<string, unknown>, whileLoading: T): T =>
  queryCardOr<T, T>(CoreCard.Cloud, { houseIndex: q }, whileLoading);
/** An action; the events its writes fired go out here, in order. */
function act<T>(a: Record<string, unknown>): T {
  const done = actCard<{ out: T; events: string[] }>(CoreCard.Cloud, { houseIndex: a });
  for (const name of done.events) dispatch(name);
  return done.out;
}
const text = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);

/**
 * 5201c: the sync's caps, beats and orders are the core's
 * (`core/src/cards/cloud/house_index_sync.rs`): the retry beat of the held
 * sends, the rounds of the put-back writes, the backfill's kinds and portions,
 * the order of a snapshot's kinds. Asked once the cards module stands.
 */
interface SyncPolicy {
  heldRetryMs: number;
  deferredRounds: number;
  backfillKinds: SpaceIndexKind[];
  backfillChunk: number;
  backfillMax: number;
  snapshotKinds: SpaceIndexKind[];
}
let syncPolicy: SyncPolicy | null = null;
const policy = (): SyncPolicy => (syncPolicy ??= ask<SyncPolicy>({ q: 'syncPolicy' }));
/** Where a new entry goes in a list kept in arrival order (the core's answer). */
interface Place { skip: boolean; remove: number | null; trim: number }
/** The house record as card 6 keeps it (the roster the core reads), or none. */
const houseRecord = (spaceId: string): string | null => text(loadSpaces().find((s) => s.id === spaceId));

/**
 * 1051a: a deletion note's key carries the HOUSE (`<house>:<id>`); notes of
 * the old form (the bare id) are still read, no longer written. 944a: only
 * the kinds fixed here choose a pot (`Set.has`, so `__proto__` does not slip
 * through). Both are the core's (3835cq).
 */
function isKnownKind(kind: unknown): kind is SpaceIndexKind {
  return ask<boolean>({ q: 'knownKind', kind: text(kind) });
}

// ── Transport-Nutzlast (reist über den Haus-Sync-Envelope) ───────────────────
//
// `kind` diskriminiert sie vom Voll-Sync (kein `kind`), Ordner-Schlüssel
// (`cloud-folder-key`) und Delegation (`cloud-delegation`). `space_id` ist die
// Klartext-Routing-Hilfe, die der Envelope ohnehin braucht.

interface SpaceCloudIndexOpMessage {
  kind: 'space-cloud-index';
  op: 'add' | 'update' | 'remove';
  space_id: string;
  record_kind: SpaceIndexKind;
  /** Bei add/update gesetzt; bei remove leer. */
  record?: SpaceIndexRecord;
  /** Bei remove gesetzt (Bestands-Form; für sich allein nicht mehr annehmbar). */
  record_id?: string;
  /** 944b: Bei remove der unterschriebene Lösch-Nachweis — ohne ihn passiert nichts. */
  deletion?: SpaceIndexDeleteProof;
  ts: string;
}

interface SpaceCloudIndexRequestMessage {
  kind: 'space-cloud-index';
  op: 'request';
  space_id: string;
  /**
   * Wer den Schnappschuss anfragt. Bestands-Feld: seit 1051a geht die Antwort an
   * den authentifizierten Absender des Umschlags, nicht an diese Adresse — sonst
   * ließe ein Mitglied den ganzen Haus-Index an ein beliebiges Gerät schicken.
   * Wird weiter GESENDET (Geräte vor 1051a lesen es).
   */
  requester_id: string;
  ts: string;
}

interface SpaceCloudIndexSnapshotMessage {
  kind: 'space-cloud-index';
  op: 'snapshot';
  space_id: string;
  records: SpaceIndexSnapshotRecords;
  /**
   * Unsignierte Lösch-Notizen. Werden nur noch MITGESCHICKT, damit Geräte vor
   * 944b Löschungen weiterhin mitbekommen — beim Empfang nimmt sie hier niemand
   * mehr an (sie sind frei erfindbar, siehe `deletions`).
   */
  tombstones: TombstoneBundle;
  /** 944b: die unterschriebenen Lösch-Nachweise dieses Hauses. */
  deletions?: SpaceIndexDeleteProof[];
  ts: string;
}

export type SpaceCloudIndexMessage =
  | SpaceCloudIndexOpMessage
  | SpaceCloudIndexRequestMessage
  | SpaceCloudIndexSnapshotMessage;

/** True, wenn ein entschlüsselter Sync-Payload eine Haus-Wolke-Index-Nachricht ist. */
export function isSpaceCloudIndexMessage(payload: unknown): payload is SpaceCloudIndexMessage {
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-cloud-index';
}

// ── Helfer ───────────────────────────────────────────────────────────────────

function nowIso(): string { return new Date().toISOString(); }

/**
 * Stempelt ein Objekt mit `updatedAt = jetzt` — für einen geänderten Datensatz
 * mindestens 1 ms nach seinem alten Stempel (2949r: eine nachgehende Uhr ließ
 * die eigene Änderung sonst gegen den alten Stand verlieren; ein alter Stempel
 * weit in der Zukunft zieht höchstens bis zur Uhr-Toleranz mit). Ein mitkopierter
 * Schreib-Nachweis fällt weg: er deckt den alten Inhalt, `attachWriteProof`
 * ersetzt keinen vorhandenen, und ein Schnappschuss trug den veralteten weiter,
 * den jeder Empfänger verwarf.
 */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  // The new stamp is the core's (2949r: up to 5 minutes after an old stamp ahead).
  const updatedAt = ask<string>({ q: 'stampAt', updatedAt: text(obj.updatedAt) });
  return { ...withoutWriteProof(obj), updatedAt };
}

/** Derselbe Datensatz ohne `writeProof`. */
function withoutWriteProof<T>(obj: T): T {
  if (!obj || typeof obj !== 'object' || !('writeProof' in obj)) return obj;
  const copy = { ...obj } as T & { writeProof?: unknown };
  delete copy.writeProof;
  return copy;
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── Lese-Helfer für Konsumenten (space-cloud-api) ────────────────────────────

/** Alle Records einer Art eines Hauses aus der lokalen Ablage. */
export function readSpaceRecords<T extends SpaceIndexRecord = SpaceIndexRecord>(
  kind: SpaceIndexKind,
  spaceId: string,
): T[] {
  // Through the shelf (a list that could only be shelved is still what this
  // device holds); nothing while the cards module loads.
  return JSON.parse(askOr<string>({ q: 'read', kind, spaceId }, '[]'));
}

/** Ein einzelner Record nach id, oder undefined (while loading: undefined). */
export function readSpaceRecord<T extends SpaceIndexRecord = SpaceIndexRecord>(
  kind: SpaceIndexKind,
  id: string,
): T | undefined {
  const found = askOr<string | null>({ q: 'readOne', kind, id: text(id) }, null);
  return found === null ? undefined : JSON.parse(found);
}

/**
 * 3764j: the folder whose storage chain a house folder writes and reads with —
 * its top ancestor (card 10.5: only top folders carry a chain, subfolders
 * inherit it; the server resolved it so until A6b). An unknown folder, or one
 * whose parents run in a circle, answers with the last folder reached — and,
 * while the cards module loads, with the folder itself.
 */
export function spaceChainFolderId(spaceId: string, folderId: string): string {
  return askOr<string>({ q: 'chainFolder', spaceId, folderId }, folderId);
}

/** The folder and every folder below it (the core's `subtree`, the one `deleteSpaceFolder` walks). */
export function spaceFolderSubtree(spaceId: string, folderId: string): string[] {
  return JSON.parse(queryCardOr<string, string>(CoreCard.Cloud, { houseApi: { q: 'subtree', spaceId, folderId: text(folderId) } }, JSON.stringify([folderId])));
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/**
 * True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. Last write
 * wins; 1051a: a record never overwrites one of the same id from another
 * house, and a deletion note covers it (the core's, 3835cq).
 */
export function internalSaveSpaceRecord(kind: SpaceIndexKind, record: SpaceIndexRecord): boolean {
  return act<boolean>({ op: 'save', kind, record: text(record) });
}

/**
 * Einen Eintrag lokal entfernen + Lösch-Notiz setzen. `spaceId` ist die
 * Haus-Grenze (1051a): liegt hier ein Eintrag dieser Id aus einem ANDEREN Haus,
 * passiert nichts — weder Löschung noch Notiz.
 */
export function internalRemoveSpaceRecord(
  kind: SpaceIndexKind,
  spaceId: string,
  id: string,
  deletedAtMs = Date.now(),
): boolean {
  return act<boolean>({ op: 'remove', kind, spaceId, id, at: deletedAtMs });
}

// ── Empfänger-Auflösung + Broadcast über die Haus-Sync ────────────────────────

/**
 * Die aktuellen Mitglieder-DeviceIds eines Hauses aus der lokalen Space-Ablage,
 * ohne das eigene Gerät (an sich selbst sendet man nichts). Der Gründer ist über
 * `founderId` mit dabei, falls er nicht ohnehin in der Mitglieder-Liste steht.
 */
function spaceRecipients(spaceId: string): string[] {
  // 5201c: the core's (roster order, each once, without `aregoland`).
  return ask<string[]>({ q: 'recipients', space: houseRecord(spaceId), me: hausIdentity(spaceId)?.deviceId ?? '' });
}

/**
 * 1051a: Gehört `deviceId` zu diesem Haus? Dieselbe Quelle wie die
 * Empfänger-Auflösung — die lokale Space-Ablage inklusive `founderId` (der
 * Gründer steht nicht in jedem Roster). Kennen wir das Haus nicht, ist die
 * Antwort NEIN (fail-closed, wie `mayDeviceDeleteIndexRecord`): dann haben wir
 * nichts, wogegen wir prüfen könnten.
 */
function isSpaceMember(spaceId: string, deviceId: string): boolean {
  // 5201c: the core's (card 6's `memberHasDevice` on the roster, the id trimmed).
  return ask<boolean>({ q: 'isMember', space: spaceId ? houseRecord(spaceId) : null, spaceId: spaceId ?? '', deviceId: deviceId ?? '' });
}

/**
 * 6878: this person's devices as this house knows them — the id of this device
 * there (a house may be joined with an own profile) and its siblings on the
 * same roster entry. A request made on the laptop is mine on the phone too.
 */
export function ownHouseDevices(spaceId: string): string[] {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return [];
  const member = (loadSpaces().find((s) => s.id === spaceId)?.members ?? []).find((m) => memberHasDevice(m, me));
  return [...new Set([me, ...(member ? memberDeviceIds(member) : [])])];
}

/** 6878: does `after` answer an open request of this person (the core's)? */
export function answersOwnRequest(before: SpaceIndexFileDeleteRequestRecord, after: SpaceIndexFileDeleteRequestRecord): boolean {
  return askHouseApi<boolean>({ q: 'answersMine', before: text(before), after: text(after), mine: text(ownHouseDevices(after.spaceId)) }) ?? false;
}

const askHouseApi = <T>(q: Record<string, unknown>): T | null => queryCardOr<T, null>(CoreCard.Cloud, { houseApi: q }, null);

function tellDeleteAnswer(spaceId: string, spaceFileId: string, deleted: boolean, requestId: string): void {
  void import('@/app/lib/delete-answer-notice').then((m) => m.noticeDeleteAnswer(spaceId, spaceFileId, deleted, requestId)).catch(() => {});
}

// ── 7102b: who a delete request is for ───────────────────────────────────────
//
// The request, its reason and the answer with its reason go to the devices of
// those whose decision counts and of the person who asked, and to nobody else:
// when sent, when a held send goes again, in a snapshot, on receive (an older
// app still sends them to everyone) and in what already lies here. Who that is
// is card 6's (`deleteRequestReaders`, `core/src/cards/house/room_cloud.rs`),
// from the same rule that offers and takes the decision.

type DeleteRequest = SpaceIndexFileDeleteRequestRecord;

function deleteRequestReaders(spaceId: string, request: DeleteRequest): string[] {
  return houseRoles<string[]>('deleteRequestReaders', { spaceId: houseText(spaceId), requestedByDeviceId: houseText(request.requestedByDeviceId) }) ?? [];
}

/** The delete request a write carries, else `null`; a removal names only an id. */
function requestIn(message: SpaceCloudIndexMessage): DeleteRequest | null {
  return (message.op === 'add' || message.op === 'update') && message.record_kind === 'fileDeleteRequest' ? message.record as DeleteRequest : null;
}

/** Is this request for this device? The own ones always, also under the page's id (3835ed). */
function readsHere(spaceId: string, request: DeleteRequest): boolean {
  const asker = request.requestedByDeviceId;
  if (asker && (ownHouseDevices(spaceId).includes(asker) || asker === hausIdentity(null)?.deviceId)) return true;
  return deleteRequestReaders(spaceId, request).includes(hausIdentity(spaceId)?.deviceId ?? '');
}

/**
 * Drops the delete requests lying here that are not for this device — at
 * start and when a house is opened. Without a deletion note: who may decide
 * later gets the open ones again with the next ask. A house this device does
 * not know is left alone.
 */
export function dropForeignDeleteRequests(only?: string): void {
  if (!cardsReady()) { void whenCards().then(() => dropForeignDeleteRequests(only)).catch(() => {}); return; }
  for (const { id: spaceId } of loadSpaces()) {
    if (only !== undefined && spaceId !== only) continue;
    const ids = readSpaceRecords<DeleteRequest>('fileDeleteRequest', spaceId).filter((r) => !readsHere(spaceId, r)).map((r) => r.id);
    if (ids.length > 0) act({ op: 'forgetRequests', spaceId, ids });
  }
}

/** Whom an index message of this device goes to: the members, a delete request only to its readers' devices (7102b). */
export function indexRecipients(spaceId: string, message: SpaceCloudIndexMessage): string[] {
  const request = requestIn(message);
  if (!request) return spaceRecipients(spaceId);
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  return deleteRequestReaders(spaceId, request).filter((d) => d !== me);
}

/** Eine Index-Nachricht an ihre Empfänger im Haus pushen (fire-and-forget). */
function broadcastToSpace(spaceId: string, message: SpaceCloudIndexMessage, still = false): void {
  for (const recipient of indexRecipients(spaceId, message)) sendOrHold(recipient, message, still);
}

/** The wire of this module (7182): the index changes, asks and their answers go out here, so a scenario can record them. */
export const indexTransport = {
  send: (to: string, message: SpaceCloudIndexMessage, opts?: Parameters<typeof sendSpaceSync>[2]): ReturnType<typeof sendSpaceSync> => sendSpaceSync(to, message, opts),
};

/** One index message to one member; a delete request is addressed device by device (7102b), a `still` one wakes nobody (6575). */
function sendIndex(recipient: string, message: SpaceCloudIndexMessage, still = false): ReturnType<typeof sendSpaceSync> {
  return indexTransport.send(recipient, message, requestIn(message) ? { noFanout: true } : still ? { still: true } : undefined);
}

// ── 3764v: a change made offline goes out once the line is back ──────────────
//
// A change sent while this device has no line (offline, server unreachable,
// no session yet) failed and was gone: the others learned of it only when they
// next asked for this device's snapshot — minutes later or never. A deletion
// made offline (10.16, 4896k) thus reached the founder late, and the folder it
// keeps came back late. Such a send is held (in memory, one per recipient and
// record — the newer replaces the older) and goes again when the browser says
// `online` and on a short beat while something is held. An active refusal
// (4xx) is not repeated. Gone with the session: the next house opening asks
// for the snapshots anyway. 5201c: which send is held, which one stays, the
// cap (500), the lifetime (six hours) and the beat are the core's; the map
// and the timer of this session are the web's.

interface HeldSend { recipient: string; message: SpaceCloudIndexMessage; since: number }
const heldSends = new Map<string, HeldSend>();
let heldTimer: ReturnType<typeof setTimeout> | null = null;
let heldListening = false;
let flushingHeld = false;

/** One held send per recipient and record; requests and snapshots none (the core's). */
function heldKey(recipient: string, m: SpaceCloudIndexMessage): string | null {
  return ask<string | null>({ q: 'heldKey', recipient, message: text(m) });
}

/** A send that failed for want of a line — worth another try (the core's: no line, no seal, 5xx). */
function lineFailed(result: { ok: boolean; reason?: string; status?: number } | undefined): boolean {
  return ask<boolean>({ q: 'lineFailed', result: text(result) });
}

function sendOrHold(recipient: string, message: SpaceCloudIndexMessage, still = false): void {
  const key = heldKey(recipient, message);
  void sendIndex(recipient, message, still).then(
    (r) => { if (key && lineFailed(r)) holdSend(key, recipient, message); },
    () => { if (key) holdSend(key, recipient, message); },
  );
}

function holdSend(key: string, recipient: string, message: SpaceCloudIndexMessage): void {
  // A newer send of the same record replaced this one while it failed; the
  // oldest go past the cap (the core's).
  const held = Array.from(heldSends, ([k, h]) => [k, h.message.ts ?? null]);
  const place = ask<Place>({ q: 'holdPlace', held: text(held), key, ts: text(message.ts) });
  if (place.skip) return;
  heldSends.delete(key);
  heldSends.set(key, { recipient, message, since: Date.now() });
  for (let i = 0; i < place.trim; i++) heldSends.delete(heldSends.keys().next().value as string);
  if (!heldListening && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    heldListening = true;
    window.addEventListener('online', () => { void flushHeldSends(); });
  }
  armHeldRetry();
}

function armHeldRetry(): void {
  if (heldTimer || heldSends.size === 0) return;
  heldTimer = setTimeout(() => { heldTimer = null; void flushHeldSends(); }, policy().heldRetryMs);
  (heldTimer as { unref?: () => void }).unref?.();
}

/** Every held send once more; what fails again stays held. Exported for the smoke. */
export async function flushHeldSends(): Promise<void> {
  if (flushingHeld) return;
  flushingHeld = true;
  try {
    const now = Date.now();
    for (const [key, held] of Array.from(heldSends)) {
      // Taken out first: a newer send of the same record that fails meanwhile is held anew.
      if (heldSends.get(key) !== held) continue;
      heldSends.delete(key);
      // Past its lifetime, or the recipient left the house meanwhile — nothing more for them (the core's).
      const space = held.message.space_id;
      const request = requestIn(held.message);
      if (request && !deleteRequestReaders(space, request).includes(held.recipient)) continue;
      if (!ask<boolean>({ q: 'heldGoes', since: held.since, now, recipient: held.recipient, space: houseRecord(space), me: hausIdentity(space)?.deviceId ?? '' })) continue;
      let failed: boolean;
      try { failed = lineFailed(await sendIndex(held.recipient, held.message)); } catch { failed = true; }
      if (failed && !heldSends.has(key)) heldSends.set(key, held);
    }
  } finally {
    flushingHeld = false;
    armHeldRetry();
  }
}

// ── Schreib-Helfer für Konsumenten (space-cloud-api) ──────────────────────────

/**
 * User-Action: einen Record lokal speichern UND an die Haus-Mitglieder pushen.
 * Stempelt `updatedAt`, falls noch nicht gesetzt. `mode='add'` ist nur ein
 * Hinweis für den Empfänger; die Merge-Logik ist identisch (LWW).
 */
export function saveAndBroadcastSpaceRecord(
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
  mode: 'add' | 'update' = 'update',
): boolean {
  const stamped = record.updatedAt ? record : stampUpdatedAt(record);
  // Only what landed here goes out. A record the local store refused (a newer
  // copy lies here, or the id belongs to another house) was broadcast anyway
  // and could overwrite the others with a state this device does not hold.
  if (!internalSaveSpaceRecord(kind, stamped)) return false;
  // 1051b: Der Nachweis entsteht asynchron (Beglaubigung + Unterschrift), das
  // Speichern bleibt synchron — die Oberfläche soll auf keine Krypto warten, und
  // lokal braucht der eigene Datensatz keinen Nachweis. Erst wenn er da ist,
  // wird er an den gespeicherten Datensatz geheftet und mitgesendet.
  void proveAndBroadcast(kind, stamped, mode);
  return true;
}

/**
 * Fired (with `detail: { spaceId, op }`) when a change of this device could not
 * be signed with the account key: it stays on this device, the other members
 * drop it. The open house cloud says so instead of acting as if it was shared.
 */
export const SPACE_INDEX_UNSIGNED_EVENT = 'aregoland-space-cloud-index-unsigned';

function announceUnsigned(spaceId: string, op: 'write' | 'delete'): void {
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(SPACE_INDEX_UNSIGNED_EVENT, { detail: { spaceId, op } }));
    }
  } catch { /* SSR */ }
}

/**
 * Nachweis ausstellen, an den gespeicherten Datensatz heften und senden. Fängt
 * alles ab: ein fehlgeschlagener Nachweis darf den Sende-Weg nicht abbrechen
 * (der Datensatz liegt lokal schon), und eine unbehandelte Ablehnung aus einem
 * fire-and-forget-Aufruf hätte keinen Empfänger.
 */
async function proveAndBroadcast(
  kind: SpaceIndexKind,
  stampedIn: SpaceIndexRecord,
  mode: 'add' | 'update',
): Promise<void> {
  let stamped = stampedIn;
  let proof: SpaceIndexWriteProof | null = null;
  try {
    // 3005c: the creation proof goes in FIRST — the write proof covers it.
    stamped = await withOwnCreateProof(kind, stamped);
    proof = await createSpaceIndexWriteProof({ kind, record: stamped });
    if (proof) attachWriteProof(kind, stamped, proof);
  } catch { /* kein Nachweis */ }
  // Without a proof no current member accepts the record (1051b) — it is
  // local-only until this device signs again; then `backfillOwnWriteProofs`
  // sends the own records of the kinds with an author. Said, not swallowed.
  if (!proof) announceUnsigned(stamped.spaceId, 'write');
  broadcastToSpace(stamped.spaceId, {
    kind: 'space-cloud-index',
    op: mode === 'add' ? 'add' : 'update',
    space_id: stamped.spaceId,
    record_kind: kind,
    record: proof ? { ...stamped, writeProof: proof } : stamped,
    ts: nowIso(),
  });
}

/**
 * Den frisch ausgestellten Nachweis an den GESPEICHERTEN Datensatz heften — nur
 * solange er noch derselbe ist (gleiche `updatedAt`). Kein LWW-Weg: der Inhalt
 * ändert sich nicht, es kommt nur der Nachweis dazu, und ein neuer Zeitstempel
 * würde die Unterschrift brechen (sie deckt den ganzen Datensatz).
 */
function attachWriteProof(
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
  proof: SpaceIndexWriteProof,
): void {
  // 1051e: einen vorhandenen nie ersetzen (the core's).
  act({ op: 'attachWriteProof', kind, record: text(record), proof: text(proof) });
}

/**
 * 3005c: a record I created that carries no creation proof yet gets one — on
 * the stored copy (same `updatedAt`, no write proof yet, so nothing it would
 * break) and on the returned copy that is about to be signed and sent.
 * Unchanged when I am not the creator, it has one already, or signing fails.
 */
async function withOwnCreateProof(kind: SpaceIndexKind, record: SpaceIndexRecord): Promise<SpaceIndexRecord> {
  if (record.createProof || !askHouseProofs<boolean>({ q: 'selfCreated', kind })) return record;
  const createProof = await createSpaceIndexCreateProof({ kind, record });
  if (!createProof) return record;
  return attachCreateProof(kind, record, createProof);
}

/** The creation proof on the stored copy (same `updatedAt`, no proof on it yet) and the returned one. */
function attachCreateProof(kind: SpaceIndexKind, record: SpaceIndexRecord, createProof: SpaceIndexCreateProof): SpaceIndexRecord {
  return JSON.parse(act<string>({ op: 'attachCreateProof', kind, record: text(record), proof: text(createProof) }));
}

// ── Alt-Bestand nachzeichnen (1051e) ─────────────────────────────────────────
//
// Seit 1051b fällt ein NEU eingehender Datensatz ohne Schreib-Nachweis weg. Was
// vor der Umstellung entstanden ist, hat keinen und bekommt von allein auch
// keinen — für jeden Beitretenden sähe das Haus damit leer aus, obwohl die Bytes
// beim Anbieter liegen. Jedes Gerät zeichnet darum seine EIGENEN Alt-Datensätze
// nach: Nachweis anhängen, sonst nichts ändern.
//
// Das weicht nichts auf. „Das habe ich gemacht" ist genau die Aussage, die
// dasselbe Gerät auch durch ein Neu-Schreiben abgeben könnte, nur ohne den
// Umweg; das Rechte-Gate beim Empfänger (`mayDeviceWriteIndexRecord`) bleibt
// unberührt — ein Gerät, das inzwischen kein „hochladen" mehr hat, kommt auch
// nachgezeichnet nicht durch.

/**
 * Record-Arten mit einem BELEGTEN Urheber im Datensatz. `fileTag` und `settings`
 * tragen keinen — dort liesse sich der Urheber nur raten, also bleiben sie ohne
 * Nachweis (und damit für Beitretende weg; bei den Einstellungen heißt das
 * lediglich, dass der Standard gilt, bei Schlagwörtern fehlt ein Schlagwort).
 * `fileDeleteRequest` steht mit einer eigenen Regel dabei (s.u.).
 *
 * `download` steht bewusst NICHT dabei: die Art gibt es erst seit dem
 * Download-Bereich (Card 6.94), es kann also keinen Bestand von vor 1051b geben,
 * den es zu heilen gälte. Und sie trägt ein Feld, das nur der GRÜNDER setzen
 * darf (`publicListed`) — ein Nachzeichnen auf einem Mitglieds-Gerät erzeugte
 * dort eine Unterschrift, die jeder Empfänger verwirft, während der Eintrag
 * lokal weiter „öffentlich" aussähe.
 */
// 5201c: these kinds (`folder`, `file`, `fileVersion`, `fileDeleteRequest`),
// the portion per round (25, then the page gets its turn) and the cap per
// house opening (500; the rest comes next time) are the core's (`policy()`).


function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Zeichnet die eigenen Alt-Datensätze eines Hauses nach und liefert, wie viele
 * einen Nachweis bekommen haben. Angefasst wird nur, was
 *  - noch KEINEN Nachweis trägt (ein vorhandener wird nie ersetzt),
 *  - nachweislich vom eigenen Gerät stammt ({@link isOwnAuthored}),
 *  - nicht von einer Lösch-Notiz verdeckt ist (was gelöscht gehört, wird nicht
 *    beglaubigt).
 *
 * `updatedAt` bleibt unverändert — ein neuer Zeitstempel gewänne bei jedem
 * Haus-Öffnen den LWW-Vergleich neu und könnte eine berechtigte Löschung aus 944
 * überholen. Damit kommt der Nachweis auch nicht bei Mitgliedern an, die den
 * Datensatz schon halten (gleicher Stempel → LWW verwirft); er wirkt dort, wo er
 * gebraucht wird: im Schnappschuss an ein Gerät, das ihn noch nicht hat.
 *
 * Ein Heilen, keine Garantie: Datensätze von Geräten, die das Haus nicht mehr
 * öffnen, bekommen nie einen Nachweis.
 */
export async function backfillOwnWriteProofs(spaceId: string): Promise<number> {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me || !spaceId) return 0;
  // Das Haus-Öffnen kann den Effekt mehrfach feuern; zwei Durchläufe am selben
  // Haus täten dieselbe Krypto-Arbeit doppelt (schaden würden sie nicht —
  // `attachWriteProof` ist idempotent).
  if (backfillRunning.has(spaceId)) return 0;
  backfillRunning.add(spaceId);
  try {
    return await runBackfill(spaceId, me);
  } finally {
    backfillRunning.delete(spaceId);
  }
}

const backfillRunning = new Set<string>();

/**
 * The own records of a kind still without a proof, not covered by a deletion
 * note. ICH habe ihn gemacht — belegt aus dem Datensatz selbst, nicht geraten
 * (bei einem Lösch-Antrag: mein noch offener); ein fremder wird NIE
 * unterschrieben (the core's, 3835cq).
 */
function backfillTodo(kind: SpaceIndexKind, spaceId: string, me: string): SpaceIndexRecord[] {
  return JSON.parse(ask<string>({ q: 'backfillTodo', kind, spaceId, me }));
}

/**
 * 3835ed: own open delete requests made before the fix name the PAGE's id
 * while the house knows this device under its own profile — every member
 * dropped them. Sent again under the house id (a new stamp, so it wins over
 * the stuck copy); a request already decided is left as it is.
 */
function healOwnDeleteRequests(spaceId: string, me: string): void {
  // Which requests and their new form (house id, new stamp) are the core's (5201c).
  const page = hausIdentity(null)?.deviceId ?? '';
  const healed: SpaceIndexFileDeleteRequestRecord[] = JSON.parse(ask<string>({ q: 'healRequests', spaceId, me, page }));
  for (const req of healed) saveAndBroadcastSpaceRecord('fileDeleteRequest', req, 'update');
}

async function runBackfill(spaceId: string, me: string): Promise<number> {
  if (!cardsReady()) await whenCards();
  healOwnDeleteRequests(spaceId, me);
  const { backfillKinds, backfillChunk, backfillMax } = policy();
  let done = 0;
  for (const kind of backfillKinds) {
    for (const rec of backfillTodo(kind, spaceId, me)) {
      if (done >= backfillMax) return done;
      if (done > 0 && done % backfillChunk === 0) await yieldToUi();
      // 3005c: still unsigned, so the creation proof can go in before the
      // write proof covers it.
      const signed = await withOwnCreateProof(kind, rec);
      const proof = await createSpaceIndexWriteProof({ kind, record: signed });
      // Kein Nachweis heißt: kein Konto-Schlüssel oder keine Beglaubigung. Das
      // gilt dann für ALLE — abbrechen statt hundertmal dasselbe zu versuchen;
      // der nächste Durchlauf holt es nach.
      if (!proof) return done;
      attachWriteProof(kind, signed, proof);
      done++;
    }
  }
  return done;
}

// ── Lösch-Archiv (944b) ───────────────────────────────────────────────────────
//
// Die unterschriebenen Lösch-Nachweise, die wir selbst ausgestellt oder als
// gültig übernommen haben. Sie sind der Ersatz für die frei erfindbare
// Lösch-Notiz auf dem Draht: nur mit einem solchen Nachweis wandert eine
// Löschung zu einem Mitglied, das gerade offline war (Schnappschuss).

const DELETIONS_KEY = localKey("aregoland_space_index_deletions", {
  travels: "space",
  how: "Das Archiv der Lösch-Nachweise fährt im Schnappschuss des Haus-Abgleichs mit.",
});
void DELETIONS_KEY;

/**
 * Nachweis ins Archiv legen (neueste zuerst, je Eintrag nur der jüngste).
 * Obergrenze 500 — wie beim Entzugs-Archiv der Raum-Rechte (898) —, länger als
 * die 180 Tage der Lösch-Notizen überlebt keiner (the core's, 3835cq). Läuft
 * ein sehr betriebsames Haus über den Deckel, fällt der ÄLTESTE Nachweis aus
 * dem Archiv — die Löschung selbst bleibt lokal bestehen.
 */
function storeDeletionProof(proof: SpaceIndexDeleteProof): void {
  act({ op: 'storeDeletion', proof: text(proof) });
}

/**
 * User-Action: einen Record lokal entfernen UND die Löschung an die Mitglieder
 * pushen. Die Löschung trägt seit 944b einen unterschriebenen Nachweis (Konto-
 * Schlüssel-Kette) — ohne ihn nimmt sie kein anderes Gerät mehr an.
 *
 * Kommt kein Nachweis zustande (kein Konto-Schlüssel/keine Beglaubigung), wird
 * die Löschung trotzdem LOKAL vollzogen: die Bytes sind beim Anbieter dann schon
 * weg, ein Index-Eintrag ins Leere wäre der schlimmere Zustand. Sie wandert nur
 * nicht — anders als bei den Raum-Rechten (898), wo eine nicht-wandernde
 * Änderung eine Rechte-Lage vortäuschen würde, die es nicht gibt.
 */
export async function removeAndBroadcastSpaceRecord(
  kind: SpaceIndexKind,
  spaceId: string,
  id: string,
): Promise<void> {
  if (!cardsReady()) await whenCards();
  const deletedAt = nowIso();
  const at = Date.parse(deletedAt) || Date.now();
  // Den Bereich VOR dem Entfernen auflösen — danach ist der Eintrag weg und die
  // Ordner-Kette nicht mehr zu laufen. Lazy geladen, weil `space-room-cloud`
  // seinerseits aus DIESEM Modul liest (Import-Ring).
  let roomId: string | null = null;
  try {
    const { resolveRoomForIndexRecord } = await import("@/app/lib/space-room-cloud");
    roomId = resolveRoomForIndexRecord(spaceId, kind, id).roomId;
  } catch { /* Bereich nicht auflösbar → als „kein Raum" unterschreiben */ }
  const deletion = await createSpaceIndexDeleteProof({ spaceId, kind, recordId: id, roomId, deletedAt });
  // 370: die lokale Löschung hinterlässt eine Lösch-Notiz, sonst belebt ein
  // späterer Schnappschuss eines anderen Mitglieds den Eintrag wieder.
  internalRemoveSpaceRecord(kind, spaceId, id, at);
  if (deletion) {
    storeDeletionProof(deletion);
    if (kind === 'file') noteGoneInHouse(spaceId, id, deletedAt);
  }
  else announceUnsigned(spaceId, 'delete');
  broadcastToSpace(spaceId, {
    kind: 'space-cloud-index',
    op: 'remove',
    space_id: spaceId,
    record_kind: kind,
    record_id: id,
    ...(deletion ? { deletion } : {}),
    ts: deletedAt,
  });
}

// ── Schnappschuss (Catch-up beim Haus-Öffnen / Beitritt) ──────────────────────

/**
 * Pro-Haus-Schnappschuss als Folge von Nachrichten (the core's, 3835cq): erst
 * die unterschriebenen Lösch-Nachweise, dann die Datensätze je Record-Art,
 * gestückelt zu höchstens 300 000 Zeichen je Nachricht (der Haus-Sync nimmt
 * höchstens 1 MiB Body an — ein ungeteilter Schnappschuss eines großen Hauses
 * ginge STILL verloren). Jede Teil-Nachricht ist für sich gültig und
 * mergebar. Die unsignierten Lösch-Notizen dieses Hauses (Bestands-Form, nur
 * für Geräte vor 944b) hängen an der ERSTEN Nachricht.
 */
export function buildSpaceSnapshots(spaceId: string, to: string): SpaceCloudIndexSnapshotMessage[] {
  // 7102b: of the delete requests only those meant for the receiver.
  const requests = readSpaceRecords<DeleteRequest>('fileDeleteRequest', spaceId)
    .filter((r) => deleteRequestReaders(spaceId, r).includes(to)).map((r) => r.id);
  return JSON.parse(ask<string>({ q: 'snapshots', spaceId, requests }));
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (kein Re-Broadcast). */
function pruneTombstoned(): void {
  act({ op: 'prune' });
}

/**
 * Beim Öffnen eines Hauses den Wolke-Index P2P nachfragen — an alle Mitglieder
 * (jedes online erreichbare antwortet mit seinem Schnappschuss; der Empfänger
 * merged per LWW). Ersetzt den früheren Server-Abruf. Fire-and-forget.
 */
export function requestSpaceCloudIndex(spaceId: string, opts: { still?: boolean } = {}): void {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  // 5201c: who gets it is the core's — an opening at start waits for the cards module.
  if (!cardsReady()) { void whenCards().then(() => requestSpaceCloudIndex(spaceId, opts)).catch(() => {}); return; }
  dropForeignDeleteRequests(spaceId);
  broadcastToSpace(spaceId, {
    kind: 'space-cloud-index',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: nowIso(),
  }, opts.still);
  // 1051e: Derselbe Moment ist der richtige, um den eigenen Alt-Bestand
  // nachzuzeichnen — hier hängt der Catch-up ohnehin an EINER Stelle, so kann
  // ihn keine weitere Aufrufstelle vergessen. Portioniert und fire-and-forget:
  // die Anfrage oben wartet nicht darauf, und ist alles nachgezeichnet, kostet
  // der Durchlauf nichts.
  void backfillOwnWriteProofs(spaceId).catch(() => {});
}

// ── Empfangs-Verarbeitung (aufgerufen aus use-inbox-listener) ─────────────────

/**
 * 944b — das Empfangs-Gate für EINE Löschung: sie zählt nur, wenn ihr Nachweis
 * die Unterschrift trägt UND der Unterzeichner in dem betroffenen Bereich
 * löschen durfte. Beides wird lokal entschieden: die Unterschrift über die
 * Konto-Schlüssel-Kette, die Berechtigung über die eigene (seit 898 selbst
 * signierte) Rechte-Lage.
 *
 * Angewandt heißt: Lösch-Notiz auf den SIGNIERTEN Zeitpunkt + Eintrag weg +
 * Nachweis ins Archiv (damit wir die Löschung selbst weiterreichen können).
 */
async function applyVerifiedDeletion(
  proof: SpaceIndexDeleteProof | undefined,
  spaceId: string,
  now: number,
): Promise<boolean> {
  const target = await deletionTarget(proof, spaceId, now);
  if (!target) return false;
  // 4896k: a folder deletion that would leave files of this device's index
  // without their folder is not taken — the deleter did not see them yet.
  if (await keepFolderHoldingFiles(target, spaceId, now)) return true;
  // Lazy geladen — `space-room-cloud` liest seinerseits aus DIESEM Modul.
  const { mayDeviceDeleteIndexRecord } = await import("@/app/lib/space-room-cloud");
  const allowed = mayDeviceDeleteIndexRecord({
    spaceId,
    kind: target.proof.record_kind,
    recordId: target.proof.record_id,
    claimedRoomId: target.proof.room_id,
    signerDeviceId: target.proof.signer_id,
    at: target.at,
    // Der Empfangs-Zeitpunkt, NICHT der aus dem Nachweis: `deleted_at` schreibt
    // der Löschende selbst. Ohne dieses zweite „Jetzt" datierte ein
    // Ex-Bevollmächtigter jede Löschung in sein altes Vollmacht-Fenster zurück.
    now,
  });
  if (!allowed) return false;
  return applyAllowedDeletion(target, spaceId, now);
}

/**
 * 4896k — a folder deletion from a device whose view was behind. Deleting a
 * house folder takes the bytes of every file in it first (`deleteSpaceFolder`,
 * 2912w); a device that holds no such file in ITS index (it has not synced the
 * upload yet) removes the folder record alone. Taken here, the files on this
 * device would hang below a folder that is gone and their bytes would stay at
 * the house storage with nothing to delete them by.
 *
 * So the deletion is not taken while the folder's subtree holds a file record
 * here, and the deleter is told: a device that may write there signs the
 * folder anew (its `updatedAt` now, newer than the deleter's note — last write
 * wins on every device) and hands the deleter its snapshot, so the folder and
 * its files come back there. A device that may not write keeps the folder for
 * itself. Only while the deletion would still win (the folder here is not
 * newer than it) — a re-signed folder answers an old note in a later snapshot
 * with nothing. `true` = kept.
 */
async function keepFolderHoldingFiles(target: DeletionTarget, spaceId: string, now: number): Promise<boolean> {
  const { proof, at } = target;
  // 5201c: whether the rule holds (the folder of this house, not newer than
  // the deletion, a file anywhere in its subtree — the subtree `deleteSpaceFolder`
  // walks), the renewed folder and whom the snapshot goes to are the core's.
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const kept = ask<{ renewed: string | null; renewedAt: number; snapshotTo: string | null } | null>({ q: 'folderKept', proof: text(proof), at, now, spaceId, me });
  if (!kept) return false;
  const { mayDeviceWriteIndexRecord } = await import("@/app/lib/space-room-cloud");
  const renewed: SpaceIndexFolderRecord | null = kept.renewed === null ? null : JSON.parse(kept.renewed);
  if (renewed && mayDeviceWriteIndexRecord({ spaceId, kind: 'folder', record: renewed, signerDeviceId: me, at: kept.renewedAt, now }) === 'allow') {
    if (saveAndBroadcastSpaceRecord('folder', renewed)) {
      const deleter = kept.snapshotTo;
      if (deleter) {
        // After the renewed record is signed and sent (proveAndBroadcast runs async).
        setTimeout(() => { for (const snap of buildSpaceSnapshots(spaceId, deleter)) void sendSpaceSync(deleter, snap).catch(() => {}); }, 2_000);
      }
    }
  }
  console.info(`[space-cloud-index] Ordner ${proof.record_id} bleibt: er hält hier noch Dateien, die das löschende Gerät nicht kannte.`);
  return true;
}

/** A deletion that holds and concerns this house — before its rights are asked. */
export interface DeletionTarget {
  proof: SpaceIndexDeleteProof;
  /** Its time anchor (`deleted_at`, else the receive time). */
  at: number;
  /** The record this device held before (read once, before the rights). */
  localBefore: SpaceIndexRecord | undefined;
}

/**
 * The check half of a deletion (the core's): the proof is an object of a
 * known kind, its signature holds, and no record of this id from ANOTHER
 * house lies here (1051a — the house boundary before the rights question).
 */
async function deletionTarget(
  proof: SpaceIndexDeleteProof | undefined,
  spaceId: string,
  now: number,
): Promise<DeletionTarget | null> {
  if (!cardsReady()) await whenCards();
  const t = ask<{ at: number; localBefore: string | null } | null>({ q: 'deletionTarget', proof: text(proof), spaceId, now });
  if (!t) return null;
  return { proof: proof as SpaceIndexDeleteProof, at: t.at, localBefore: t.localBefore === null ? undefined : JSON.parse(t.localBefore) };
}

/**
 * The apply half, once the signer may delete there (the core's): a NEWER
 * record held here stays (a genuine but old proof does not clear it), and the
 * note never lies ahead of the receive time (2949r).
 * 6878r: a file gone for good is noted at the own copies made from it, and
 * settles an open delete request of this person: they are told, once.
 */
export function applyAllowedDeletion(target: DeletionTarget, spaceId: string, now: number): boolean {
  const { proof, at, localBefore } = target;
  const isFile = proof.record_kind === 'file';
  const settled = isFile ? askHouseApi<string | null>({ q: 'settlesMine', spaceId, proof: text(proof), mine: text(ownHouseDevices(spaceId)) }) : null;
  // An older one than the archive keeps comes with every sync: told only while no copy knows it.
  const known = settled !== null && copiesOf(spaceId, proof.record_id).some((f) => f.sourceDeletedAt);
  // `kept`: a newer record held here stays — nothing removed, nothing to sweep.
  if (act<'kept' | 'removed'>({ op: 'applyDeletion', proof: text(proof), at, localBefore: text(localBefore), spaceId, now }) === 'kept') return true;
  if (isFile) noteGoneInHouse(spaceId, proof.record_id, proof.deleted_at);
  if (settled !== null && (!known || goneInHouse(spaceId, [proof.record_id]).size > 0)) {
    tellDeleteAnswer(spaceId, proof.record_id, true, settled);
  }
  if (proof.record_kind === 'download') {
    // Keys, grants and the bound copy of a download another device deleted
    // (dynamic import: space-downloads imports this module).
    void import("@/app/lib/space-downloads").then((m) => m.sweepRemovedDownloads(spaceId)).catch(() => {});
  }
  return true;
}

// ── Schreib-Gate (1051b) ─────────────────────────────────────────────────────
//
// Ein eingehender Datensatz wird nur übernommen, wenn sein URHEBER ihn
// unterschrieben hat UND in dem Bereich, in dem er landet, hochladen durfte.
// Beides entscheidet der Empfänger selbst: die Unterschrift über die
// Konto-Schlüssel-Kette (`space-cloud-index-write-signature.ts`), die
// Berechtigung über die eigene (seit 898 selbst signierte) Rechte-Lage
// (`mayDeviceWriteIndexRecord`).

/**
 * Ein zurückgelegter Datensatz: Unterschrift ist schon geprüft, nur der Bereich
 * steht noch nicht fest, weil sein Ordner hier fehlt. Nur im Arbeitsspeicher —
 * geht die Sitzung zu Ende, holt der nächste `requestSpaceCloudIndex` den
 * Datensatz ohnehin erneut. Ein Neuanlauf ist billiger als ein Topf, den ein
 * Mitglied mit unauflösbaren Zeilen vollschreiben kann.
 */
export interface DeferredWrite {
  spaceId: string;
  kind: SpaceIndexKind;
  record: SpaceIndexRecord;
  signerId: string;
  /** Zeit-Anker des Datensatzes (`updatedAt`) — für die Vollmacht-Prüfung. */
  at: number;
  /** Wann zurückgelegt (Empfangszeit). */
  since: number;
  /** 7106: of a marked file record, who signed the state the mark was put on. */
  content?: IndexContentWriter | null;
}

const deferredWrites: DeferredWrite[] = [];

/**
 * 5201c: one per kind, house and record — the held one stays when it is at
 * least as new (`at`, the record's own stamp) —, at most 500 (the oldest go):
 * the core's. The list of this session is the web's.
 */
function deferWrite(entry: DeferredWrite): void {
  const row = (d: DeferredWrite) => [d.kind, d.spaceId, d.record.id, d.at];
  const place = ask<Place>({ q: 'deferPlace', held: text(deferredWrites.map(row)), entry: text(row(entry)) });
  if (place.skip) return;
  if (place.remove !== null) deferredWrites.splice(place.remove, 1);
  deferredWrites.push(entry);
  if (place.trim > 0) deferredWrites.splice(0, place.trim);
}

function dropDeferred(entry: DeferredWrite): void {
  const idx = deferredWrites.indexOf(entry);
  if (idx >= 0) deferredWrites.splice(idx, 1);
}

/**
 * Lazy geladen — `space-room-cloud` liest seinerseits aus DIESEM Modul (Import-Ring).
 *
 * `now` ist der Empfangs-Zeitpunkt und kommt von AUSSEN, nicht aus dem
 * Datensatz: `entry.at` ist dessen `updatedAt`, und den unterschreibt der
 * Absender selbst. Das Gate braucht beide (siehe `delegationCarriesAt`). Ein
 * zurückgelegter Datensatz wird beim Nachziehen gegen das DANN gültige „Jetzt"
 * gemessen — verliert seine Vollmacht in den 10 Minuten Wartezeit ihre Deckung,
 * fällt er auf die Rechte seines Absenders als Mitglied zurück.
 */
export async function decideWrite(entry: DeferredWrite, now: number): Promise<'allow' | 'deny' | 'unresolved'> {
  const { mayDeviceWriteIndexRecord } = await import("@/app/lib/space-room-cloud");
  return mayDeviceWriteIndexRecord({
    spaceId: entry.spaceId,
    kind: entry.kind,
    record: entry.record,
    signerDeviceId: entry.signerId,
    at: entry.at,
    now,
    ...(entry.content ? { content: entry.content } : {}),
  });
}

/**
 * 3005c — who really created an incoming record (the core's, 3835cq). The
 * write proof only says who wrote it LAST; the creator it names is the
 * writer's own claim. The claim stands when the signer IS the claimed
 * creator, a copy here (or, for a version, its file here) already names the
 * same creator, the creator's own creation proof in the record holds, or the
 * record was created before the creation-proof cutoff (stock and devices
 * that run the 7-days-late live app create without a proof). Otherwise the
 * record is CREDITED TO THE SIGNER instead of refused (refusing hid such a
 * file for good, 2949ag); the rewritten copy loses both proofs.
 */

/**
 * The check half of an incoming record: its write proof holds, and its
 * creator is settled ({@link settleIncomingCreator}) — before its rights are asked.
 */
export async function incomingWrite(
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
  spaceId: string,
  now: number,
): Promise<DeferredWrite | null> {
  if (!cardsReady()) await whenCards();
  const got = ask<{ signerId: string; record: string; at: number; content: IndexContentWriter | null } | null>({ q: 'incoming', kind, record: text(record) ?? 'null', spaceId, now });
  if (!got) return null;
  return { spaceId, kind, record: JSON.parse(got.record), signerId: got.signerId, at: got.at, since: now, content: got.content };
}

/**
 * Stores a record from another device that passed the gate. 6878: when it
 * brings the answer to an open delete request of this person, they are told —
 * the core decides that from the copy held BEFORE, so once per answer.
 * 7102b: a delete request that is not for this device is not kept.
 */
export function storeAllowedRecord(kind: SpaceIndexKind, record: SpaceIndexRecord): boolean {
  if (kind === 'fileDeleteRequest' && !readsHere(record.spaceId, record as DeleteRequest)) return false;
  const before = kind === 'fileDeleteRequest' ? readSpaceRecord<SpaceIndexFileDeleteRequestRecord>(kind, record.id) : undefined;
  if (!internalSaveSpaceRecord(kind, record)) return false;
  const after = record as SpaceIndexFileDeleteRequestRecord;
  if (before && answersOwnRequest(before, after)) tellDeleteAnswer(after.spaceId, after.spaceFileId, after.status === 'accepted', after.id);
  return true;
}

/**
 * Das Empfangs-Gate für EINEN Datensatz. True, wenn die lokale Ablage sich
 * geändert hat. Ohne gültigen Nachweis passiert nichts; steht der Bereich noch
 * nicht fest, wird der Datensatz zurückgelegt statt verworfen.
 */
async function applyIncomingRecord(
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
  spaceId: string,
  now: number,
): Promise<boolean> {
  const entry = await incomingWrite(kind, record, spaceId, now);
  if (!entry) return false;
  const verdict = await decideWrite(entry, now);
  if (verdict === 'unresolved') { deferWrite(entry); return false; }
  if (verdict !== 'allow') return false;
  return storeAllowedRecord(kind, entry.record);
}

/**
 * Zurückgelegte Datensätze erneut prüfen. In Runden, weil ein eben übernommener
 * Ordner den nächsten freischalten kann (Ordner → Unter-Ordner → Datei); die
 * Rundenzahl ist gedeckelt, damit ein defekter Index keine Endlosschleife baut.
 */
async function drainDeferredWrites(now: number): Promise<void> {
  // The rounds (8) and the ten minutes a write waits are the core's (5201c).
  const rounds = policy().deferredRounds;
  for (let round = 0; round < rounds && deferredWrites.length > 0; round++) {
    let progress = false;
    for (const entry of deferredWrites.slice()) {
      if (!ask<boolean>({ q: 'deferGoes', since: entry.since, now })) { dropDeferred(entry); continue; }
      const verdict = await decideWrite(entry, now);
      if (verdict === 'unresolved') continue;
      dropDeferred(entry);
      if (verdict === 'allow' && storeAllowedRecord(entry.kind, entry.record)) progress = true;
    }
    if (!progress) break;
  }
}

/**
 * 1051a: Der Umschlag, in dem eine Index-Nachricht eingetroffen ist — das
 * einzige, was der Absender NICHT selbst behaupten kann.
 */
export interface SpaceCloudIndexEnvelope {
  /** Haus der Nachricht (Klartext-Routing des `space_sync_enc`-Envelopes). */
  spaceId: string;
  /** Olm-authentifizierte Absender-Geräte-Id (`enc.sender_device_id`). */
  senderDeviceId: string;
}

/**
 * 1051a: Wirkt dieser Datensatz im Haus des Umschlags? Das `spaceId` IM
 * Datensatz entscheidet nicht darüber, wohin er gehört — es muss zum Umschlag
 * passen, sonst nennte der Absender sein Haus selbst.
 */
function recordFitsSpace(kind: SpaceIndexKind, rec: unknown, spaceId: string): rec is SpaceIndexRecord {
  // An object with an id, of this house; the settings ARE the house — their
  // id must be the house's (else a member of A wrote B's settings). The core's.
  return ask<boolean>({ q: 'fits', kind, record: text(rec), spaceId });
}

/**
 * Eine über die Haus-Sync eingetroffene Index-Nachricht verarbeiten:
 *  - add/update → LWW-Merge in die lokale Ablage
 *  - remove     → nur mit gültigem Lösch-Nachweis (944b): Löschung + Lösch-Notiz
 *  - request    → mit dem eigenen Schnappschuss an den Absender antworten
 *  - snapshot   → erst die Lösch-Nachweise, dann die Records per LWW mergen,
 *                 verdeckte lokale Einträge entfernen. Die unsignierten
 *                 Lösch-Notizen des Pakets werden NICHT übernommen (944b).
 *
 * 1051a — die Haus-Grenze steht VOR allem anderen: das Haus kommt aus dem
 * `envelope` (Umschlag), die Nachricht muss dasselbe nennen, und der
 * authentifizierte Absender muss dort Mitglied sein. Wer nicht Mitglied ist,
 * ändert nichts und bekommt auch keinen Schnappschuss.
 */
export async function applyIncomingSpaceCloudIndex(
  message: SpaceCloudIndexMessage,
  envelope: SpaceCloudIndexEnvelope,
): Promise<void> {
  if (!message || !message.space_id) return;
  // 3835cq: the index is the core's — a message at start waits for the cards module.
  if (!cardsReady()) await whenCards();
  const spaceId = envelope?.spaceId ?? '';
  const sender = envelope?.senderDeviceId ?? '';
  // Das Haus steht im Umschlag. Die Nachricht darf es nur wiederholen — weicht
  // sie ab, hat ein Dritter (Server) umgeleitet oder der Absender geschummelt.
  if (!spaceId || message.space_id !== spaceId) return;
  if (!isSpaceMember(spaceId, sender)) return;
  const now = Date.now();
  switch (message.op) {
    case 'add':
    case 'update': {
      if (!isKnownKind(message.record_kind)) return;
      if (recordFitsSpace(message.record_kind, message.record, spaceId)) {
        await applyIncomingRecord(message.record_kind, message.record as SpaceIndexRecord, spaceId, now);
      }
      if (deferredWrites.length > 0) await drainDeferredWrites(now);
      break;
    }
    case 'remove': {
      // Ohne gültigen Nachweis passiert NICHTS — die frühere Bestands-Form
      // (nur `record_id`) ist für sich allein nicht mehr annehmbar, sonst wäre
      // die Unterschrift wertlos.
      await applyVerifiedDeletion(message.deletion, spaceId, now);
      break;
    }
    case 'request': {
      // Der Schnappschuss geht an den AUTHENTIFIZIERTEN Absender, nicht an die
      // im Paket genannte Adresse (`requester_id`, nur noch Bestands-Feld) —
      // sonst ließe ein Mitglied den ganzen Haus-Index an ein beliebiges,
      // haus-fremdes Gerät schicken.
      if (sender !== (hausIdentity(spaceId)?.deviceId ?? '')) {
        for (const snap of buildSpaceSnapshots(spaceId, sender)) {
          // 7182: whoever asked is awake; the copies for their further devices wake none of those.
          await indexTransport.send(sender, snap, { still: true }).catch(() => {});
        }
      }
      break;
    }
    case 'snapshot': {
      // Erst die Löschungen (setzen die Lösch-Notizen), dann die Datensätze — so
      // kann ein im selben Schnappschuss mitgeschickter alter Datensatz einen
      // gelöschten Eintrag nicht wiederbeleben. Das Ergebnis hängt NICHT an
      // dieser Reihenfolge (beide Seiten vergleichen den Zeit-Anker), sie ist
      // die zweite Sicherung.
      for (const proof of Array.isArray(message.deletions) ? message.deletions : []) {
        await applyVerifiedDeletion(proof, spaceId, now);
      }
      const records: SpaceIndexSnapshotRecords =
        message.records && typeof message.records === 'object' ? message.records : {};
      // Record-Arten in Topf-Reihenfolge: Ordner vor Dateien vor Versionen/
      // Schlagwörtern — so steht der Bereich für das Kind schon fest, wenn es
      // dran ist. Was trotzdem zu früh kommt (der Schnappschuss ist gestückelt,
      // die Teile können sich überholen), wird zurückgelegt und gleich danach
      // erneut geprüft.
      for (const kind of policy().snapshotKinds) {
        const items = records[kind];
        if (!Array.isArray(items)) continue;
        for (const rec of items) {
          if (recordFitsSpace(kind, rec, spaceId)) {
            await applyIncomingRecord(kind, rec as SpaceIndexRecord, spaceId, now);
          }
        }
      }
      if (deferredWrites.length > 0) await drainDeferredWrites(now);
      pruneTombstoned();
      break;
    }
  }
}
