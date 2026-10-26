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
 * Wire schützt sie der libsignal-Envelope der Haus-Sync. Der Server sieht nur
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
 *  - Der libsignal-authentifizierte Absender muss in diesem Haus MITGLIED sein.
 *  - Jeder Datensatz muss auf dasselbe Haus lauten (`recordFitsSpace`).
 *  - Kein Schreiben überschreibt und keine Löschung entfernt einen lokal
 *    liegenden Eintrag eines ANDEREN Hauses.
 *  - Lösch-Notizen tragen das Haus im Schlüssel ({@link tombKey}).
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

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces, memberHasDevice } from "@/app/lib/spaces-domain";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  type TombstoneBundle,
} from "@/app/lib/device-sync-tombstones";
import {
  createSpaceIndexDeleteProof,
  verifySpaceIndexDeleteProof,
  type SpaceIndexDeleteProof,
} from "@/app/lib/space-cloud-index-delete-signature";
import {
  createSpaceIndexWriteProof,
  verifySpaceIndexWriteProof,
  createSpaceIndexCreateProof,
  verifySpaceIndexCreateProof,
  CREATE_PROOF_CUTOFF_MS,
  SELF_CREATED_KINDS,
  type SpaceIndexWriteProof,
  type SpaceIndexCreateProof,
} from "@/app/lib/space-cloud-index-write-signature";
import type { SpaceDownloadSeal } from "@/app/lib/space-download-signature";
import { writeLocal, readLocalList, type LocalKey, localKey } from "@/app/lib/local-store";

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
const ALL_POTS = SPACE_INDEX_KINDS.map((k) => STORE[k].pot);
const KNOWN_KINDS = new Set<string>(SPACE_INDEX_KINDS);

/**
 * 1051a: Schlüssel einer Lösch-Notiz — mit dem HAUS davor. Die Töpfe sind
 * hausübergreifend (ein Gerät hält alle seine Häuser in denselben `spaceidx_*`),
 * und eine Notiz wird auch für einen hier UNBEKANNTEN Eintrag gesetzt (das ist
 * ihr Zweck: sie soll ihn vorbeugend abweisen). Ohne das Haus im Schlüssel
 * verdeckte eine berechtigte Löschung in Haus A einen später eintreffenden
 * Eintrag aus Haus B, dessen Id sie nur zu nennen brauchte.
 *
 * Bestand: vor 1051a geschriebene Notizen tragen die blosse Id. Sie werden
 * weiter GELESEN (sonst käme eine längst gelöschte Datei über einen alten
 * Schnappschuss zurück — der 257b-Bug), aber nicht mehr geschrieben.
 */
function tombKey(spaceId: string, id: string): string {
  return `${spaceId}:${id}`;
}

/** Verdeckt eine Lösch-Notiz diesen Eintrag? Neue (haus-gebundene) + Bestands-Form. */
function isIndexResurrection(pot: string, spaceId: string, id: string, recordTsMs: number): boolean {
  return isResurrection(pot, tombKey(spaceId, id), recordTsMs) || isResurrection(pot, id, recordTsMs);
}

/**
 * 944a: True nur für die hier im Code festgelegten Record-Arten. Die Art aus dem
 * Paket wählt den Speicher-Topf aus — ohne diese Schranke benennte der Absender
 * den Topf selbst (`STORE['__proto__']` liefert das Prototyp-Objekt, `STORE[x]`
 * einer unbekannten Art `undefined`, beides mit Müll-Schreibvorgängen bzw.
 * einem stillen Abbruch der ganzen Nachricht als Folge). `Set.has` statt
 * Objekt-Zugriff, damit `__proto__`/`constructor` nicht durchrutschen.
 */
function isKnownKind(kind: unknown): kind is SpaceIndexKind {
  return typeof kind === 'string' && KNOWN_KINDS.has(kind);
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
  const now = Date.now();
  const prev = obj.updatedAt ? Date.parse(obj.updatedAt) : NaN;
  const at = Number.isFinite(prev) ? Math.max(now, Math.min(prev + 1, now + STAMP_FUTURE_TOLERANCE_MS)) : now;
  return { ...withoutWriteProof(obj), updatedAt: new Date(at).toISOString() };
}

/** Derselbe Datensatz ohne `writeProof`. */
function withoutWriteProof<T>(obj: T): T {
  if (!obj || typeof obj !== 'object' || !('writeProof' in obj)) return obj;
  const copy = { ...obj } as T & { writeProof?: unknown };
  delete copy.writeProof;
  return copy;
}

/** How far ahead of the own clock a re-stamp may follow an old stamp. */
const STAMP_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Vergleicht zwei `updatedAt`-Werte. Fehlend → epoch (= verliert immer). */
function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead<T>(key: string): T[] {
  // Through the shelf, like the writes (`writeLocal`): a list that could only be
  // shelved (storage full) is still what this device holds.
  return readLocalList<T>(key);
}

function safeWrite(key: LocalKey, list: unknown): void {
  writeLocal(key, JSON.stringify(list));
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
  return safeRead<T>(STORE[kind].key).filter((r) => r.spaceId === spaceId);
}

/** Ein einzelner Record nach id, oder undefined. */
export function readSpaceRecord<T extends SpaceIndexRecord = SpaceIndexRecord>(
  kind: SpaceIndexKind,
  id: string,
): T | undefined {
  return safeRead<T>(STORE[kind].key).find((r) => r.id === id);
}

/**
 * 3764j: the folder whose storage chain a house folder writes and reads with —
 * its top ancestor (card 10.5: only top folders carry a chain, subfolders
 * inherit it; the server resolved it so until A6b). An unknown folder, or one
 * whose parents run in a circle, answers with the last folder reached.
 */
export function spaceChainFolderId(spaceId: string, folderId: string): string {
  const parents = new Map<string, string | null>();
  for (const f of readSpaceRecords<SpaceIndexFolderRecord>('folder', spaceId)) parents.set(f.id, f.parentFolderId ?? null);
  let cur = folderId;
  const seen = new Set<string>([cur]);
  for (;;) {
    const parent = parents.get(cur);
    if (!parent || seen.has(parent)) return cur;
    seen.add(parent);
    cur = parent;
  }
}

// ── internalSave / internalRemove (LWW, kein Re-Broadcast) ────────────────────

/** True, wenn die lokale Ablage durch diesen Aufruf verändert wurde. */
export function internalSaveSpaceRecord(kind: SpaceIndexKind, record: SpaceIndexRecord): boolean {
  const meta = STORE[kind];
  if (isIndexResurrection(meta.pot, record.spaceId, record.id, ts(record.updatedAt))) return false;
  const all = safeRead<SpaceIndexRecord>(meta.key);
  const idx = all.findIndex((r) => r.id === record.id);
  if (idx >= 0) {
    // 1051a: Die Töpfe sind hausübergreifend und nach `id` geschlüsselt — ein
    // Datensatz überschreibt darum NIE einen gleichnamigen aus einem anderen
    // Haus. Sonst böge ein Mitglied von Haus A Name und Speicher-Ort einer Datei
    // aus Haus B um, ohne je in B gewesen zu sein (die Id genügte). Record-Ids
    // sind hausübergreifend eindeutig; ein legitimer Wechsel des Hauses an einer
    // bestehenden Id gibt es nicht.
    if (all[idx].spaceId !== record.spaceId) return false;
    if (ts(all[idx].updatedAt) >= ts(record.updatedAt)) return false;
    all[idx] = record;
  } else {
    all.push(record);
  }
  clearTombstone(meta.pot, tombKey(record.spaceId, record.id));
  clearTombstone(meta.pot, record.id);
  safeWrite(meta.key, all);
  dispatch(meta.notify);
  return true;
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
  const meta = STORE[kind];
  const all = safeRead<SpaceIndexRecord>(meta.key);
  const local = all.find((r) => r.id === id);
  if (local && local.spaceId !== spaceId) return false;
  markTombstone(meta.pot, tombKey(spaceId, id), deletedAtMs);
  const filtered = all.filter((r) => r.id !== id);
  if (filtered.length === all.length) return false;
  safeWrite(meta.key, filtered);
  dispatch(meta.notify);
  return true;
}

// ── Empfänger-Auflösung + Broadcast über die Haus-Sync ────────────────────────

/**
 * Die aktuellen Mitglieder-DeviceIds eines Hauses aus der lokalen Space-Ablage,
 * ohne das eigene Gerät (an sich selbst sendet man nichts). Der Gründer ist über
 * `founderId` mit dabei, falls er nicht ohnehin in der Mitglieder-Liste steht.
 */
function spaceRecipients(spaceId: string): string[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return [];
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  const ids = new Set<string>();
  for (const m of space.members) if (m.deviceId) ids.add(m.deviceId);
  if (space.founderId) ids.add(space.founderId);
  ids.delete(me);
  ids.delete('aregoland');
  return Array.from(ids);
}

/**
 * 1051a: Gehört `deviceId` zu diesem Haus? Dieselbe Quelle wie die
 * Empfänger-Auflösung — die lokale Space-Ablage inklusive `founderId` (der
 * Gründer steht nicht in jedem Roster). Kennen wir das Haus nicht, ist die
 * Antwort NEIN (fail-closed, wie `mayDeviceDeleteIndexRecord`): dann haben wir
 * nichts, wogegen wir prüfen könnten.
 */
function isSpaceMember(spaceId: string, deviceId: string): boolean {
  const who = (deviceId ?? '').trim();
  if (!spaceId || !who) return false;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space) return false;
  if (space.founderId && space.founderId === who) return true;
  return (space.members ?? []).some(m => memberHasDevice(m, who));
}

/** Eine Index-Nachricht an alle Mitglieder eines Hauses pushen (fire-and-forget). */
function broadcastToSpace(spaceId: string, message: SpaceCloudIndexMessage): void {
  for (const recipient of spaceRecipients(spaceId)) {
    sendSpaceSync(recipient, message).catch(() => {});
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
  const meta = STORE[kind];
  const all = safeRead<SpaceIndexRecord>(meta.key);
  const idx = all.findIndex((r) => r.id === record.id && r.spaceId === record.spaceId);
  if (idx < 0 || all[idx].updatedAt !== record.updatedAt) return;
  if (all[idx].writeProof) return;   // 1051e: einen vorhandenen nie ersetzen
  all[idx] = { ...all[idx], writeProof: proof };
  safeWrite(meta.key, all);
}

/**
 * 3005c: a record I created that carries no creation proof yet gets one — on
 * the stored copy (same `updatedAt`, no write proof yet, so nothing it would
 * break) and on the returned copy that is about to be signed and sent.
 * Unchanged when I am not the creator, it has one already, or signing fails.
 */
async function withOwnCreateProof(kind: SpaceIndexKind, record: SpaceIndexRecord): Promise<SpaceIndexRecord> {
  if (record.createProof || !SELF_CREATED_KINDS.includes(kind)) return record;
  const createProof = await createSpaceIndexCreateProof({ kind, record });
  if (!createProof) return record;
  const meta = STORE[kind];
  const all = safeRead<SpaceIndexRecord>(meta.key);
  const idx = all.findIndex((r) => r.id === record.id && r.spaceId === record.spaceId);
  if (idx < 0 || all[idx].updatedAt !== record.updatedAt || all[idx].writeProof || all[idx].createProof) return record;
  all[idx] = { ...all[idx], createProof };
  safeWrite(meta.key, all);
  return { ...record, createProof };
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
const AUTHORED_KINDS: readonly SpaceIndexKind[] = ['folder', 'file', 'fileVersion', 'fileDeleteRequest'];

/** Portion je Runde — dazwischen wird der Oberfläche der Vortritt gelassen. */
const BACKFILL_CHUNK = 25;
/** Obergrenze je Haus-Öffnen. Was übrig bleibt, kommt beim nächsten Mal dran. */
const BACKFILL_MAX_PER_RUN = 500;

/**
 * Habe ICH diesen Datensatz gemacht — belegt aus dem Datensatz selbst, nicht
 * geraten? Ein fremder wird NIE unterschrieben: sonst beglaubigte der
 * Überbringer fremden Inhalt und die Grenze aus 1051b stünde wieder offen.
 */
function isOwnAuthored(kind: SpaceIndexKind, rec: SpaceIndexRecord, me: string): boolean {
  if (kind === 'fileDeleteRequest') {
    // Der Antragsteller ist der Urheber — aber nur, solange der Antrag offen
    // ist. Sobald entschieden wurde, stammt der Stand vom Verwalter, nicht mehr
    // von ihm (und das Empfangs-Gate liesse ihn ohnehin nicht durch).
    const req = rec as SpaceIndexFileDeleteRequestRecord;
    return req.requestedByDeviceId === me && req.status === 'pending';
  }
  return (rec as { createdByDeviceId?: unknown }).createdByDeviceId === me;
}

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

async function runBackfill(spaceId: string, me: string): Promise<number> {
  let done = 0;
  for (const kind of AUTHORED_KINDS) {
    const meta = STORE[kind];
    const todo = readSpaceRecords(kind, spaceId).filter((rec) =>
      !rec.writeProof
      && isOwnAuthored(kind, rec, me)
      && !isIndexResurrection(meta.pot, spaceId, rec.id, ts(rec.updatedAt)));
    for (const rec of todo) {
      if (done >= BACKFILL_MAX_PER_RUN) return done;
      if (done > 0 && done % BACKFILL_CHUNK === 0) await yieldToUi();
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

/**
 * Obergrenze des Archivs (neueste zuerst) — wie beim Entzugs-Archiv der
 * Raum-Rechte (898). Länger als die 180 Tage der Lösch-Notizen muss ein Nachweis
 * nicht überleben: danach kann kein so alter Datensatz mehr auftauchen. Läuft
 * ein sehr betriebsames Haus über den Deckel, fällt der ÄLTESTE Nachweis aus dem
 * Archiv — die Löschung selbst bleibt lokal bestehen (Lösch-Notiz), nur das
 * Weiterreichen an ein lange offline gewesenes Gerät entfällt.
 */
const MAX_DELETIONS = 500;
/**
 * `storeDeletionProof` sweeps in the same call it writes. A test that passes a fixed
 * calendar date as the deletion time therefore turns red on its own once that
 * date is DELETION_RETENTION_MS old — deletion times in tests hang on the run's clock
 * (`Date.now()`). A fixed `updatedAt` on entries without a deletion proof does
 * not age and may stay.
 */
const DELETION_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

function readDeletions(): SpaceIndexDeleteProof[] {
  return safeRead<SpaceIndexDeleteProof>(DELETIONS_KEY);
}

/** Nachweis ins Archiv legen (neueste zuerst, je Eintrag nur der jüngste). */
function storeDeletionProof(proof: SpaceIndexDeleteProof): void {
  const at = Date.parse(proof.deleted_at) || 0;
  const sameRecord = (p: SpaceIndexDeleteProof) =>
    p.space_id === proof.space_id && p.record_kind === proof.record_kind && p.record_id === proof.record_id;
  const existing = readDeletions();
  if (existing.some((p) => sameRecord(p) && (Date.parse(p.deleted_at) || 0) >= at)) return;
  const cutoff = Date.now() - DELETION_RETENTION_MS;
  const kept = [proof, ...existing.filter((p) => !sameRecord(p))]
    .filter((p) => (Date.parse(p.deleted_at) || 0) >= cutoff)
    .sort((a, b) => (Date.parse(b.deleted_at) || 0) - (Date.parse(a.deleted_at) || 0))
    .slice(0, MAX_DELETIONS);
  safeWrite(DELETIONS_KEY, kept);
}

/** Die archivierten Lösch-Nachweise eines Hauses (für den Schnappschuss). */
function deletionsForSpace(spaceId: string): SpaceIndexDeleteProof[] {
  return readDeletions().filter((p) => p.space_id === spaceId);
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
  if (deletion) storeDeletionProof(deletion);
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
 * Byte-Budget je Schnappschuss-Nachricht (roh, vor Base64 + Envelope). Der
 * Haus-Sync nimmt höchstens 1 MiB Body an (`SPACE_SYNC_MAX_BODY_BYTES`) — ein
 * ungeteilter Schnappschuss eines großen Hauses reißt das Limit und geht STILL
 * verloren. Mit den Lösch-Nachweisen (je ~1 KB) gilt das erst recht, darum wie
 * bei den Raum-Rechten (898) in mehrere Nachrichten geteilt.
 */
const SNAPSHOT_BUDGET_BYTES = 300_000;

function chunkBySize<T>(items: readonly T[], budget: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const item of items) {
    const s = JSON.stringify(item)?.length ?? 0;
    if (cur.length > 0 && size + s > budget) { out.push(cur); cur = []; size = 0; }
    cur.push(item);
    size += s;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Pro-Haus-Schnappschuss als Folge von Nachrichten: erst die unterschriebenen
 * Lösch-Nachweise, dann die Datensätze (je Record-Art gestückelt). Jede
 * Teil-Nachricht ist für sich gültig und mergebar — die Reihenfolge ist
 * unerheblich, weil beide Seiten den Zeit-Anker vergleichen (Lösch-Notiz gegen
 * `updatedAt`). Die unsignierten Lösch-Notizen hängen an der ERSTEN Nachricht
 * und sind reine Rücksicht auf Geräte vor 944b.
 */
function buildSpaceSnapshots(spaceId: string): SpaceCloudIndexSnapshotMessage[] {
  const head = { kind: 'space-cloud-index' as const, op: 'snapshot' as const, space_id: spaceId };
  const out: SpaceCloudIndexSnapshotMessage[] = [];
  for (const deletions of chunkBySize(deletionsForSpace(spaceId), SNAPSHOT_BUDGET_BYTES)) {
    out.push({ ...head, records: {}, tombstones: {}, deletions, ts: nowIso() });
  }
  for (const kind of SPACE_INDEX_KINDS) {
    const items = readSpaceRecords(kind, spaceId);
    if (items.length === 0) continue;
    for (const chunk of chunkBySize(items, SNAPSHOT_BUDGET_BYTES)) {
      const records: SpaceIndexSnapshotRecords = {};
      records[kind] = chunk;
      out.push({ ...head, records, tombstones: {}, deletions: [], ts: nowIso() });
    }
  }
  if (out.length === 0) out.push({ ...head, records: {}, tombstones: {}, deletions: [], ts: nowIso() });
  out[0].tombstones = legacyTombstonesForSpace(spaceId);
  return out;
}

/**
 * Die Lösch-Notizen DIESES Hauses in der Bestands-Form (blosse Id) — allein für
 * Geräte vor 944b, die noch aus dem Bündel lernen. Hier nimmt sie niemand mehr
 * an (944b), und seit 1051a tragen sie das Haus im Schlüssel: es wird für die
 * Wire wieder abgestreift, und die Notizen der ANDEREN Häuser bleiben draußen —
 * bisher reiste ihre Record-Id an jedes Mitglied jedes Hauses mit.
 */
function legacyTombstonesForSpace(spaceId: string): TombstoneBundle {
  const prefix = `${spaceId}:`;
  const out: TombstoneBundle = {};
  for (const [pot, set] of Object.entries(exportTombstones(ALL_POTS))) {
    for (const [key, at] of Object.entries(set)) {
      if (!key.startsWith(prefix)) continue;
      (out[pot] ??= {})[key.slice(prefix.length)] = at;
    }
  }
  return out;
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (kein Re-Broadcast). */
function pruneTombstoned(): void {
  for (const kind of SPACE_INDEX_KINDS) {
    const meta = STORE[kind];
    const all = safeRead<SpaceIndexRecord>(meta.key);
    const keep = all.filter((r) => !isIndexResurrection(meta.pot, r.spaceId, r.id, ts(r.updatedAt)));
    if (keep.length !== all.length) {
      safeWrite(meta.key, keep);
      dispatch(meta.notify);
    }
  }
}

/**
 * Beim Öffnen eines Hauses den Wolke-Index P2P nachfragen — an alle Mitglieder
 * (jedes online erreichbare antwortet mit seinem Schnappschuss; der Empfänger
 * merged per LWW). Ersetzt den früheren Server-Abruf. Fire-and-forget.
 */
export function requestSpaceCloudIndex(spaceId: string): void {
  const me = hausIdentity(spaceId)?.deviceId ?? '';
  if (!me) return;
  broadcastToSpace(spaceId, {
    kind: 'space-cloud-index',
    op: 'request',
    space_id: spaceId,
    requester_id: me,
    ts: nowIso(),
  });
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
  if (!proof || typeof proof !== 'object') return false;
  if (!isKnownKind(proof.record_kind)) return false;
  if (!(await verifySpaceIndexDeleteProof(proof, { spaceId, now }))) return false;
  // 1051a: Haus-Grenze VOR der Rechte-Frage. Der Nachweis nennt nur eine Id, und
  // die Töpfe sind hausübergreifend — liegt hier ein Eintrag dieser Id aus einem
  // anderen Haus, geht ihn diese Löschung nichts an. Sonst räumte ein Mitglied
  // von Haus A (wo es löschen darf) einen Eintrag aus Haus B ab.
  const localBefore = readSpaceRecord(proof.record_kind, proof.record_id);
  if (localBefore && localBefore.spaceId !== spaceId) return false;
  const at = Date.parse(proof.deleted_at) || now;
  // Lazy geladen — `space-room-cloud` liest seinerseits aus DIESEM Modul.
  const { mayDeviceDeleteIndexRecord } = await import("@/app/lib/space-room-cloud");
  const allowed = mayDeviceDeleteIndexRecord({
    spaceId,
    kind: proof.record_kind,
    recordId: proof.record_id,
    claimedRoomId: proof.room_id,
    signerDeviceId: proof.signer_id,
    at,
    // Der Empfangs-Zeitpunkt, NICHT der aus dem Nachweis: `deleted_at` schreibt
    // der Löschende selbst. Ohne dieses zweite „Jetzt" datierte ein
    // Ex-Bevollmächtigter jede Löschung in sein altes Vollmacht-Fenster zurück.
    now,
  });
  if (!allowed) return false;
  // Gegenrichtung zum Replay-Schutz: liegt bei uns ein NEUERER Datensatz (der
  // Eintrag wurde nach der Löschung neu angelegt), darf ein — echt signierter,
  // aber alter — Nachweis ihn nicht abräumen.
  // 2949r: the tombstone never lies ahead of the receive time — `deleted_at` may
  // sit up to the proof's tolerance in the future, and a tombstone there refused
  // every later legitimate write of the record as a "resurrection".
  const tombAt = Math.min(at, now);
  if (localBefore && ts(localBefore.updatedAt) > tombAt) return true;
  internalRemoveSpaceRecord(proof.record_kind, spaceId, proof.record_id, tombAt);
  storeDeletionProof(proof);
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
interface DeferredWrite {
  spaceId: string;
  kind: SpaceIndexKind;
  record: SpaceIndexRecord;
  signerId: string;
  /** Zeit-Anker des Datensatzes (`updatedAt`) — für die Vollmacht-Prüfung. */
  at: number;
  /** Wann zurückgelegt (Empfangszeit). */
  since: number;
}

const deferredWrites: DeferredWrite[] = [];
const MAX_DEFERRED = 500;
const DEFERRED_TTL_MS = 10 * 60 * 1000;

function sameDeferred(a: DeferredWrite, kind: SpaceIndexKind, spaceId: string, id: string): boolean {
  return a.kind === kind && a.spaceId === spaceId && a.record.id === id;
}

function deferWrite(entry: DeferredWrite): void {
  const idx = deferredWrites.findIndex((d) => sameDeferred(d, entry.kind, entry.spaceId, entry.record.id));
  if (idx >= 0) {
    if (ts(deferredWrites[idx].record.updatedAt) >= entry.at) return;
    deferredWrites.splice(idx, 1);
  }
  deferredWrites.push(entry);
  if (deferredWrites.length > MAX_DEFERRED) {
    deferredWrites.splice(0, deferredWrites.length - MAX_DEFERRED);
  }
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
async function decideWrite(entry: DeferredWrite, now: number): Promise<'allow' | 'deny' | 'unresolved'> {
  const { mayDeviceWriteIndexRecord } = await import("@/app/lib/space-room-cloud");
  return mayDeviceWriteIndexRecord({
    spaceId: entry.spaceId,
    kind: entry.kind,
    record: entry.record,
    signerDeviceId: entry.signerId,
    at: entry.at,
    now,
  });
}

/** Record kinds that name a creator (`createdByDeviceId`). */
const CREATOR_KINDS: readonly SpaceIndexKind[] = ['folder', 'file', 'fileVersion', 'download'];

/**
 * 3005c — who really created an incoming record. The write proof only says who
 * wrote it LAST; the creator it names is the writer's own claim. The claim
 * stands when
 *  - the signer IS the claimed creator, or
 *  - a copy here (or, for a version, its file here) already names the same
 *    creator — then it is settled, and the creator rule in
 *    `mayDeviceWriteIndexRecord` guards changes to it, or
 *  - the creator's own creation proof in the record holds, or
 *  - the record was created before {@link CREATE_PROOF_CUTOFF_MS} (stock and
 *    devices that run the 7-days-late live app create without a proof).
 * Otherwise the record is CREDITED TO THE SIGNER instead of refused: refusing
 * hid such a file on every fresh device for good (2949ag), while the signer is
 * the one person the record provably comes from. The rewritten copy loses both
 * proofs (they no longer fit); this device then does not forward it, the other
 * members still hold and forward the original.
 */
async function settleIncomingCreator(
  kind: SpaceIndexKind,
  record: SpaceIndexRecord,
  spaceId: string,
  signer: string,
): Promise<SpaceIndexRecord> {
  if (!CREATOR_KINDS.includes(kind)) return record;
  const claimed = (record as { createdByDeviceId?: unknown }).createdByDeviceId;
  if (typeof claimed !== 'string' || !claimed || claimed === signer) return record;
  const creatorOf = (r: SpaceIndexRecord | undefined) =>
    r && r.spaceId === spaceId ? (r as { createdByDeviceId?: unknown }).createdByDeviceId : undefined;
  if (creatorOf(readSpaceRecord(kind, record.id)) === claimed) return record;
  if (kind === 'fileVersion') {
    const fileId = (record as SpaceIndexFileVersionRecord).fileId;
    if (typeof fileId === 'string' && creatorOf(readSpaceRecord('file', fileId)) === claimed) return record;
  }
  if (await verifySpaceIndexCreateProof(record, { spaceId, kind })) return record;
  const createdAt = Date.parse(String((record as { createdAt?: unknown }).createdAt ?? ''));
  if (Number.isFinite(createdAt) && createdAt < CREATE_PROOF_CUTOFF_MS) return record;
  const bare = { ...record, createdByDeviceId: signer } as SpaceIndexRecord & { createdByDeviceId: string };
  delete bare.writeProof;
  delete bare.createProof;
  return bare;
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
  const proof = await verifySpaceIndexWriteProof(record, { spaceId, kind, now });
  if (!proof) return false;
  const settled = await settleIncomingCreator(kind, record, spaceId, proof.signer_id);
  const entry: DeferredWrite = {
    spaceId, kind, record: settled, signerId: proof.signer_id, at: ts(record.updatedAt), since: now,
  };
  const verdict = await decideWrite(entry, now);
  if (verdict === 'unresolved') { deferWrite(entry); return false; }
  if (verdict !== 'allow') return false;
  return internalSaveSpaceRecord(kind, entry.record);
}

/**
 * Zurückgelegte Datensätze erneut prüfen. In Runden, weil ein eben übernommener
 * Ordner den nächsten freischalten kann (Ordner → Unter-Ordner → Datei); die
 * Rundenzahl ist gedeckelt, damit ein defekter Index keine Endlosschleife baut.
 */
async function drainDeferredWrites(now: number): Promise<void> {
  for (let round = 0; round < 8 && deferredWrites.length > 0; round++) {
    let progress = false;
    for (const entry of deferredWrites.slice()) {
      if (now - entry.since > DEFERRED_TTL_MS) { dropDeferred(entry); continue; }
      const verdict = await decideWrite(entry, now);
      if (verdict === 'unresolved') continue;
      dropDeferred(entry);
      if (verdict === 'allow' && internalSaveSpaceRecord(entry.kind, entry.record)) progress = true;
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
  /** libsignal-authentifizierte Absender-Geräte-Id (`enc.sender_device_id`). */
  senderDeviceId: string;
}

/**
 * 1051a: Wirkt dieser Datensatz im Haus des Umschlags? Das `spaceId` IM
 * Datensatz entscheidet nicht darüber, wohin er gehört — es muss zum Umschlag
 * passen, sonst nennte der Absender sein Haus selbst.
 */
function recordFitsSpace(kind: SpaceIndexKind, rec: unknown, spaceId: string): rec is SpaceIndexRecord {
  if (!rec || typeof rec !== 'object') return false;
  const base = rec as SpaceIndexBase;
  if (typeof base.id !== 'string' || !base.id) return false;
  if (base.spaceId !== spaceId) return false;
  // Die Aufbewahrungs-Einstellungen SIND das Haus: ihre Id ist die Haus-Id.
  // Ohne diese Prüfung legte ein Mitglied von Haus A einen `settings`-Datensatz
  // mit der Id von Haus B an — gelesen wird er über `readSpaceRecord('settings',
  // spaceId)` nach Id, nicht nach Haus, und griffe damit in B.
  if (kind === 'settings' && base.id !== spaceId) return false;
  return true;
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
        for (const snap of buildSpaceSnapshots(spaceId)) {
          await sendSpaceSync(sender, snap).catch(() => {});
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
      for (const kind of SPACE_INDEX_KINDS) {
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
