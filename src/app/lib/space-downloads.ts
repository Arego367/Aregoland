/**
 * Aregoland — Download-Bereich im Haus: Datenmodell und Ablage (Card 6.94).
 *
 * Ein Haus stellt Dateien bereit — in der App für seine Leute und, wenn es eine
 * öffentliche Adresse hat, unter `aregoland.eu/<kürzel>`. Dieses Modul ist die
 * Schicht darunter: was ein Eintrag IST, wo seine Bytes liegen und wer ihn
 * ändern darf. Die Oberfläche sitzt darauf.
 *
 * DREI GETRENNTE ACHSEN (Aras: „Das soll ganz nach dem Gründer liegen. Ein haus
 * hat ein Raum, jedes Raum seine rechte. Das soll auch so sein. Gründer
 * entscheidet was auf öffentliche Seite für alle offen und was nicht."):
 *
 *  1. WO er steht: an einem RAUM (`roomId`). Wer den Raum sieht, sieht den
 *     Eintrag — das ist die vorhandene Raum-Maske (6.68: `memberIds` ∪
 *     `visibleRoles`, Schnittmenge über die Ebenen). Wer ihn ändern darf, sagen
 *     die vorhandenen raum-gebundenen Rechte (6.4: „hochladen"/„löschen").
 *     KEINE eigene Datei-Rechte-Liste. Das ist kein Sparsamkeits-Argument: der
 *     Gründer soll später Mitglieder ab einer Punkte-Zahl automatisch einem Raum
 *     zuteilen dürfen (Idee 1147). Hängt der Zugang am Raum, kommt diese Regel
 *     dazu, ohne dass hier etwas aufgerissen wird.
 *
 *  2. WIE er liegt: `open` oder `bound`.
 *     - `open`  — die Bytes liegen im KLARTEXT. Frei weitergebbar, das ist der
 *       Sinn („nur wir machen es frei teilbar", Aras). Der Raum ordnet dann nur
 *       noch, WO der Eintrag angeboten wird — er ist kein Geheimschutz, und die
 *       Oberfläche verspricht auch keinen.
 *     - `bound` — die Bytes liegen mit einem Eintrags-Schlüssel verschlüsselt
 *       (SFv1, derselbe Blob-Aufbau wie die Ordner-Schlüssel der Haus-Wolke).
 *       Öffnen kann ihn nur, wer eine Berechtigung des Hauses auf sein KONTO hat
 *       (`space-download-entitlements.ts`), und geöffnet wird er ausschließlich
 *       IN DER APP: auf dem Gerät liegt er in der gebundenen Ablage
 *       (`space-download-vault.ts`), sein Klartext entsteht nur im
 *       Arbeitsspeicher (`space-download-open.ts`, **S16**).
 *
 *  3. OB er auf die öffentliche Seite geht: `publicListed`, ein eigener
 *     Schalter, den allein der GRÜNDER umlegt — Datei für Datei, keine Ableitung
 *     aus 1 oder 2 (Vorbild `is_public` am Termin, 6.67). Ein gebundener Eintrag
 *     kann nie öffentlich sein, und ein öffentlicher trägt immer das Siegel des
 *     Hauses. Beides setzt das Schreib-Gate durch (`space-room-cloud.ts`).
 *
 * ABLAGE — Metadaten und Bytes getrennt:
 *  - Die METADATEN sind ein Datensatz des vorhandenen Haus-Wolke-Index
 *    (`space-cloud-index-sync.ts`, Art `download`). Damit erben sie LWW,
 *    Lösch-Notizen, Schnappschuss-Catch-up, Schreib- und Lösch-Nachweis — und
 *    laufen wie der ganze Index rein P2P über die Haus-Sync. Der Server sieht
 *    nichts davon (**S2**).
 *  - Die BYTES liegen im Speicher des HAUSES, nie in unserem: über den
 *    client-direkten Haus-Transport (`space-attachment-transfer.ts`, Weg A auf
 *    einem Brücken-Gerät, sonst Weg B über eine online Brücke). Es gibt hier
 *    ausdrücklich KEINEN Plattform-Rückfall auf unseren Eimer — hat ein Haus
 *    keinen eigenen Speicher eingerichtet, kann es nichts anbieten, und das
 *    sagt die Oberfläche ehrlich, statt still bei uns abzulegen.
 *
 * SIEGEL: `space-download-signature.ts`. Es hängt am Datensatz und bindet den
 * SHA-256 des Klartexts — „diese Datei kommt wirklich von diesem Haus".
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadSpaces, type Space } from "@/app/lib/spaces-domain";
import { canAccessRoom } from "@/app/lib/room-membership";
import {
  readSpaceRecord,
  readSpaceRecords,
  saveAndBroadcastSpaceRecord,
  removeAndBroadcastSpaceRecord,
  type SpaceIndexDownloadRecord,
} from "@/app/lib/space-cloud-index-sync";
import {
  getSpaceAttachmentFolder,
  uploadAttachmentDirect,
  downloadAttachmentDirect,
  deleteAttachmentDirect,
} from "@/app/lib/space-attachment-transfer";
import {
  generateFolderKey,
  encryptFileWithFolderKey,
  decryptFileWithFolderKey,
  type FolderKey,
} from "@/app/lib/space-cloud-folder-key";
import {
  createSpaceDownloadSeal,
  resolveSpaceDownloadSigner,
  verifySpaceDownloadSeal,
  type SpaceDownloadAccess,
  type SpaceDownloadSeal,
} from "@/app/lib/space-download-signature";
import { getMemberRoomRights } from "@/app/lib/space-room-rights-sync";
import { listBridgeDeviceIds } from "@/app/lib/space-cloud-folder-secret-sync";
import {
  storeDownloadEntryKey,
  loadDownloadEntryKey,
  forgetDownloadEntry,
} from "@/app/lib/space-download-entitlements";
import { dropVaultEntry } from "@/app/lib/space-download-vault";

export type { SpaceIndexDownloadRecord } from "@/app/lib/space-cloud-index-sync";
export type { SpaceDownloadAccess } from "@/app/lib/space-download-signature";

/**
 * Schlüssel-Namensraum der Download-Bytes im Eimer — getrennt von den
 * Wolke-Dateien (`space-cloud/…`) und den Anhängen (`room-task-attachments/…`),
 * damit ein Aufräum-Lauf über die eine Art die andere nicht mitnimmt.
 */
export const DOWNLOAD_STORAGE_PREFIX = 'space-downloads';

/** UI-Reaktivität: feuert, wenn sich die Download-Einträge geändert haben. */
export const DOWNLOADS_CHANGED_EVENT = 'aregoland-space-index-downloads-changed';

/** Client-seitig gemünzt (kein Server-Mint) — wie überall in der Haus-Wolke. */
export function downloadStorageKey(spaceId: string, entryId: string): string {
  return `${DOWNLOAD_STORAGE_PREFIX}/${spaceId}/${entryId}`;
}

function mintDownloadId(): string {
  return `scdl-${crypto.randomUUID()}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ── SHA-256 des Klartexts ────────────────────────────────────────────────────

/**
 * Der Anker, an dem das Siegel hängt und an dem ein Herunterladender prüft, dass
 * er dieselben Bytes bekommen hat. Klein geschriebenes Hex — dieselbe Form, die
 * `space-download-signature.ts` erwartet.
 */
export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = data instanceof Uint8Array
    ? (data.slice().buffer as ArrayBuffer)
    : data;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ── Lesen ────────────────────────────────────────────────────────────────────

/** Alle Download-Einträge eines Hauses aus der lokalen Ablage (ungefiltert). */
export function listSpaceDownloads(spaceId: string): SpaceIndexDownloadRecord[] {
  return readSpaceRecords<SpaceIndexDownloadRecord>('download', spaceId)
    .slice()
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/** Ein einzelner Eintrag, oder `undefined`. */
export function getSpaceDownload(entryId: string): SpaceIndexDownloadRecord | undefined {
  return readSpaceRecord<SpaceIndexDownloadRecord>('download', entryId);
}

/**
 * Was ein bestimmtes Gerät im Haus SIEHT — die Raum-Maske aus 6.68, nichts
 * Eigenes. Ein Eintrag, dessen Raum es hier (noch) nicht gibt, fällt weg: der
 * Raum kommt über die Haus-Sync nach, und bis dahin ist „ich weiß nicht, wer
 * das sehen darf" ein Nein.
 */
export function visibleSpaceDownloads(
  spaceId: string,
  deviceId: string,
): SpaceIndexDownloadRecord[] {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || !deviceId) return [];
  const rooms = space.rooms ?? [];
  return listSpaceDownloads(spaceId).filter((entry) => {
    const room = rooms.find((r) => r.id === entry.roomId);
    if (!room) return false;
    return canAccessRoom(rooms, room, deviceId, space.members);
  });
}

/**
 * Die Einträge, die der Gründer auf die öffentliche Seite gestellt hat.
 *
 * Diese Auswahl ist SYNCHRON und prüft das Siegel darum nur daran, dass es
 * dasteht (das Empfangs-Gate hat es strukturell an Eintrag und Inhalt gebunden,
 * und `publicListed` kommt ohnehin nur vom Gründer). Wer die Liste AUSLIEFERT,
 * prüft zusätzlich `downloadSealIsValid` — draußen gibt es kein Gate mehr, das
 * für uns mitdenkt.
 */
export function publicSpaceDownloads(spaceId: string): SpaceIndexDownloadRecord[] {
  return listSpaceDownloads(spaceId).filter((e) => e.publicListed && e.access === 'open' && !!e.seal);
}

/**
 * Prüft das Siegel eines Eintrags vollständig (Krypto). `false` heißt: nicht
 * gesiegelt ODER das Siegel passt nicht zu diesem Haus/Eintrag/Inhalt. Die
 * Oberfläche zeigt beides gleich ehrlich an — „ohne Siegel" ist kein Fehler,
 * sondern ein Zustand (**S6**: der Sicherheits-Zustand ist sichtbar).
 */
export async function downloadSealIsValid(
  entry: SpaceIndexDownloadRecord | null | undefined,
  opts?: { now?: number; grandfathered?: boolean },
): Promise<boolean> {
  if (!entry?.seal) return false;
  const space = loadSpaces().find((s) => s.id === entry.spaceId);
  if (!space?.founderId) return false;
  return verifySpaceDownloadSeal(entry.seal, {
    spaceId: entry.spaceId,
    founderId: space.founderId,
    entryId: entry.id,
    contentHash: entry.contentHash,
    sizeBytes: entry.sizeBytes,
    access: entry.access,
    knownDelegations: (space as { roleDelegations?: never[] }).roleDelegations ?? [],
    now: opts?.now,
    grandfathered: opts?.grandfathered ?? true,
  });
}

// ── Wer darf hier was ────────────────────────────────────────────────────────

/**
 * Darf ich in diesem Raum Einträge einstellen/ersetzen? Dieselbe Staffel wie im
 * Wolke-Index (`mayDeviceWriteIndexRecord`), nur vorwärts gefragt — damit die
 * Oberfläche den Knopf gar nicht erst zeigt, statt eine Änderung zu schreiben,
 * die jeder Empfänger verwirft.
 */
export function mayPublishDownload(spaceId: string, roomId: string, deviceId: string): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || !roomId || !deviceId) return false;
  if (space.founderId === deviceId) return true;
  if (listBridgeDeviceIds(spaceId).includes(deviceId)) return true;
  if (!(space.members ?? []).some((m) => m.deviceId === deviceId)) return false;
  return getMemberRoomRights(spaceId, roomId, deviceId)?.canUpload === true;
}

/** Darf ich diesen Eintrag entfernen? Häkchen „löschen" im Raum des Eintrags. */
export function mayRemoveDownload(spaceId: string, roomId: string, deviceId: string): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || !roomId || !deviceId) return false;
  if (space.founderId === deviceId) return true;
  if (listBridgeDeviceIds(spaceId).includes(deviceId)) return true;
  if (!(space.members ?? []).some((m) => m.deviceId === deviceId)) return false;
  return getMemberRoomRights(spaceId, roomId, deviceId)?.canDelete === true;
}

/** Achse 3 gehört allein dem Gründer — hier steht das an EINER Stelle. */
export function mayListPublicly(spaceId: string, deviceId: string): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return !!space?.founderId && space.founderId === deviceId;
}

/**
 * Hat das Haus überhaupt einen eigenen Speicher, in den ein Angebot passt? Ohne
 * ihn gibt es keinen Download-Bereich — wir legen die Bytes NICHT ersatzweise
 * bei uns ab (**S2**), und ein stiller Rückfall wäre genau das.
 */
export function spaceCanHostDownloads(spaceId: string): boolean {
  return !!getSpaceAttachmentFolder(spaceId);
}

/** Fehler, wenn das Haus keinen eigenen Speicher hat (ehrliche Meldung statt Rückfall). */
export class NoSpaceStorageError extends Error {
  constructor(public readonly spaceId: string) {
    super(`space_downloads_no_storage:${spaceId}`);
    this.name = 'NoSpaceStorageError';
  }
}

// ── Bytes ablegen und holen ──────────────────────────────────────────────────

/**
 * Legt die Bytes eines Eintrags im Haus-Speicher ab und liefert, was der
 * Datensatz darüber festhalten muss.
 *
 * `open` geht im Klartext hinaus — das ist die Sorte, kein Versehen. `bound`
 * wird vorher mit dem Eintrags-Schlüssel verschlüsselt (SFv1); der Schlüssel
 * wird hier ERZEUGT und zurückgegeben, abgelegt wird er nicht: er gehört in die
 * Berechtigungen (`space-download-entitlements.ts`), die ihn pro Konto wrappen.
 *
 * Der Transport ist derselbe, den die Haus-Anhänge nutzen (Weg A/B). Sein
 * Parameter heißt dort `encrypted`, weil der Anhang-Pfad nie Klartext hat;
 * bewegt werden die Bytes so oder so unverändert.
 */
export async function putSpaceDownloadBytes(args: {
  spaceId: string;
  entryId: string;
  access: SpaceDownloadAccess;
  bytes: ArrayBuffer;
  mimeType: string;
  /**
   * Nur für den Sonderfall „nimm genau diesen Schlüssel". Ohne Angabe wird beim
   * ERSETZEN einer gebundenen Datei der schon abgelegte Schlüssel des Eintrags
   * weiterverwendet — und das ist mit Absicht der Standard: ein frischer
   * Schlüssel entwertete jede bereits ausgestellte Berechtigung, das Haus müsste
   * sie allen neu zustellen. Wer wirklich rotieren will, ruft vorher
   * `forgetDownloadEntry` — dann ist es eine bewusste Handlung.
   */
  entryKey?: FolderKey | null;
}): Promise<{
  provider: string;
  storageKey: string;
  contentHash: string;
  sizeBytes: number;
  entryKey: FolderKey | null;
}> {
  if (!spaceCanHostDownloads(args.spaceId)) throw new NoSpaceStorageError(args.spaceId);
  const contentHash = await sha256Hex(args.bytes);
  const sizeBytes = args.bytes.byteLength;
  let entryKey: FolderKey | null = null;
  let blob: Blob;
  if (args.access === 'bound') {
    entryKey = args.entryKey ?? loadDownloadEntryKey(args.spaceId, args.entryId) ?? generateFolderKey();
    blob = await encryptFileWithFolderKey(entryKey, args.bytes);
    // Der Schlüssel bleibt beim Aussteller — ohne ihn könnte er später keine
    // weitere Berechtigung mehr ausstellen. Hier statt beim Aufrufer, damit ihn
    // kein Weg vergessen kann.
    storeDownloadEntryKey(args.spaceId, args.entryId, entryKey);
  } else {
    blob = new Blob([args.bytes], { type: args.mimeType || 'application/octet-stream' });
  }
  const storageKey = downloadStorageKey(args.spaceId, args.entryId);
  const res = await uploadAttachmentDirect({
    spaceId: args.spaceId,
    storageKey,
    encrypted: blob,
    contentType: args.mimeType || 'application/octet-stream',
  });
  if (!res) throw new NoSpaceStorageError(args.spaceId);
  return { provider: res.provider, storageKey: res.storageKey, contentHash, sizeBytes, entryKey };
}

/**
 * Holt die Bytes eines Eintrags SO, WIE SIE IM HAUS-SPEICHER LIEGEN — bei `open`
 * ist das der Klartext, bei `bound` der SFv1-Geheimtext. Hier wird nichts
 * entschlüsselt.
 *
 * Getrennt vom Klartext-Weg darunter, weil die gebundene Ablage auf dem Gerät
 * (`space-download-vault.ts`) genau diese Form braucht: sie legt den Geheimtext
 * hin, nicht den Klartext. `null` heißt „kein Weg zu den Bytes" (keine Brücke
 * online, kein Direkt-Adapter).
 */
export async function fetchSpaceDownloadCipher(
  entry: SpaceIndexDownloadRecord,
): Promise<Blob | null> {
  return downloadAttachmentDirect({
    spaceId: entry.spaceId,
    provider: entry.storageProvider,
    storageKey: entry.storageKey,
    mimeType: entry.mimeType || 'application/octet-stream',
  });
}

/**
 * Macht aus den gespeicherten Bytes den Klartext — und rechnet den SHA-256
 * IMMER gegen: er steht im Datensatz und im Siegel, und ein Speicher, der andere
 * Bytes zurückgibt, fällt hier auf und nicht erst beim Nutzer.
 *
 * Bei `bound` muss der Eintrags-Schlüssel mitkommen (er steckt in der
 * Berechtigung); ohne ihn gibt es nichts zu öffnen, und das ist der Punkt der
 * Sorte. Ein Wurf heißt „falsche Bytes".
 */
export async function decryptSpaceDownloadBytes(args: {
  entry: SpaceIndexDownloadRecord;
  stored: Blob;
  entryKey?: FolderKey | null;
}): Promise<ArrayBuffer> {
  const { entry } = args;
  let plain: ArrayBuffer;
  if (entry.access === 'bound') {
    if (!args.entryKey) throw new Error('space_download_no_entry_key');
    plain = await decryptFileWithFolderKey(args.entryKey, args.stored);
  } else {
    plain = await args.stored.arrayBuffer();
  }
  const hash = await sha256Hex(plain);
  if (hash !== entry.contentHash) throw new Error('space_download_hash_mismatch');
  return plain;
}

/**
 * Holt die Bytes eines Eintrags im Klartext (holen + aufmachen in einem Zug).
 *
 * Für den OFFENEN Eintrag ist das der ganze Weg — er darf als Datei heraus. Ein
 * GEBUNDENER geht dagegen über `space-download-open.ts`: der legt den Geheimtext
 * in die gebundene Ablage und macht ihn nur im Arbeitsspeicher auf, damit der
 * Klartext das Gerät nicht als Datei erreicht (**S16**).
 */
export async function fetchSpaceDownloadBytes(args: {
  entry: SpaceIndexDownloadRecord;
  entryKey?: FolderKey | null;
}): Promise<ArrayBuffer | null> {
  const stored = await fetchSpaceDownloadCipher(args.entry);
  if (!stored) return null;
  return decryptSpaceDownloadBytes({ entry: args.entry, stored, entryKey: args.entryKey });
}

// ── Datensatz schreiben ──────────────────────────────────────────────────────

/**
 * Die Aufbau-Regeln aus Card 6.94, hier auf der SENDE-Seite. Sie spiegeln
 * `downloadRecordIsWellFormed` im Empfangs-Gate: was ein Empfänger verwirft,
 * schreiben wir gar nicht erst — sonst stünde es lokal, wanderte nicht und
 * niemand sähe, warum.
 */
function assertWellFormed(rec: SpaceIndexDownloadRecord): void {
  if (!rec.roomId) throw new Error('space_download_no_room');
  if (rec.access !== 'open' && rec.access !== 'bound') throw new Error('space_download_bad_access');
  if (!/^[0-9a-f]{64}$/.test(rec.contentHash)) throw new Error('space_download_bad_hash');
  if (rec.access === 'bound' && !rec.entryKeyId) throw new Error('space_download_no_key_id');
  if (rec.access === 'open' && rec.entryKeyId !== null) throw new Error('space_download_key_id_on_open');
  if (rec.publicListed && rec.access !== 'open') throw new Error('space_download_bound_cannot_be_public');
  if (rec.publicListed && !rec.seal) throw new Error('space_download_public_needs_seal');
}

/**
 * Einen Eintrag anlegen oder ersetzen. Der Aufrufer hat die Bytes schon abgelegt
 * (`putSpaceDownloadBytes`) und — wenn er darf — das Siegel schon ausgestellt.
 * Gespeichert und an die Haus-Mitglieder gepusht wird über den Index; den
 * Schreib-Nachweis hängt der Index selbst an.
 */
export function saveSpaceDownload(
  entry: SpaceIndexDownloadRecord,
  mode: 'add' | 'update' = 'update',
): SpaceIndexDownloadRecord {
  assertWellFormed(entry);
  const stamped: SpaceIndexDownloadRecord = { ...entry, updatedAt: nowIso() };
  saveAndBroadcastSpaceRecord('download', stamped, mode);
  return stamped;
}

/**
 * Einen neuen Eintrag bauen — ohne ihn zu speichern. Trennt „was ist der
 * Datensatz" von „wann geht er raus", damit der Aufrufer dazwischen siegeln
 * kann (das Siegel bindet Inhalt und Eintrags-Id, braucht die Id also vorher).
 */
export function buildSpaceDownload(args: {
  spaceId: string;
  roomId: string;
  entryId?: string;
  title: string;
  description?: string;
  version?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  storageProvider: string;
  storageKey: string;
  access: SpaceDownloadAccess;
  entryKeyId?: string | null;
  publicListed?: boolean;
  seal?: SpaceDownloadSeal;
  createdByDeviceId: string;
  createdAt?: string;
}): SpaceIndexDownloadRecord {
  const id = args.entryId ?? mintDownloadId();
  return {
    spaceId: args.spaceId,
    id,
    updatedAt: nowIso(),
    roomId: args.roomId,
    title: args.title ?? '',
    description: args.description ?? '',
    version: args.version ?? '',
    fileName: args.fileName ?? '',
    mimeType: args.mimeType || 'application/octet-stream',
    sizeBytes: args.sizeBytes,
    contentHash: args.contentHash,
    storageProvider: args.storageProvider,
    storageKey: args.storageKey,
    access: args.access,
    entryKeyId: args.access === 'bound' ? (args.entryKeyId ?? null) : null,
    publicListed: !!args.publicListed,
    ...(args.seal ? { seal: args.seal } : {}),
    createdByDeviceId: args.createdByDeviceId,
    createdAt: args.createdAt ?? nowIso(),
  };
}

/** Eine frische Eintrags-Id — der Aufrufer braucht sie vor dem Ablegen der Bytes. */
export function newSpaceDownloadId(): string {
  return mintDownloadId();
}

/**
 * Das Siegel des Hauses über einen Eintrag ausstellen — „diese Datei kommt
 * wirklich von uns". Darf der Gründer und, über die vorhandene Vollmacht, wer
 * die Haus-Wolke ohnehin verwaltet (`CAP_ASSIGN_ROOM_RIGHTS`).
 *
 * `null` heißt: ich darf nicht siegeln, oder es kam keine Unterschrift zustande.
 * Der Eintrag bleibt dann OHNE Siegel gültig und nutzbar — er kann nur nicht auf
 * die öffentliche Seite, und die Oberfläche sagt „ohne Siegel" statt so zu tun,
 * als wäre eins da (**S7**).
 */
export async function sealSpaceDownload(
  entry: SpaceIndexDownloadRecord,
  opts?: { allowTouch?: boolean },
): Promise<SpaceDownloadSeal | null> {
  const me = loadIdentity()?.deviceId ?? '';
  const space = loadSpaces().find((s) => s.id === entry.spaceId);
  if (!me || !space?.founderId) return null;
  const signer = await resolveSpaceDownloadSigner({
    spaceId: entry.spaceId,
    founderId: space.founderId,
    roleDelegations: (space as { roleDelegations?: unknown }).roleDelegations,
    myDeviceId: me,
  });
  if (!signer.allowed) return null;
  return createSpaceDownloadSeal({
    spaceId: entry.spaceId,
    entryId: entry.id,
    contentHash: entry.contentHash,
    sizeBytes: entry.sizeBytes,
    fileName: entry.fileName,
    version: entry.version,
    access: entry.access,
    founderId: space.founderId,
    delegation: signer.delegation,
    allowTouch: opts?.allowTouch ?? true,
  });
}

/** Darf ich in diesem Haus siegeln? (Für die Oberfläche, ohne zu unterschreiben.) */
export async function maySealDownloads(spaceId: string, deviceId: string): Promise<boolean> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space?.founderId || !deviceId) return false;
  const signer = await resolveSpaceDownloadSigner({
    spaceId,
    founderId: space.founderId,
    roleDelegations: (space as { roleDelegations?: unknown }).roleDelegations,
    myDeviceId: deviceId,
  });
  return signer.allowed;
}

/**
 * Achse 3 umlegen. Nur der Gründer kommt hier durch — sonst entstünde ein
 * Datensatz, den jedes andere Gerät verwirft, während er hier „öffentlich"
 * aussähe. Ein gebundener Eintrag lässt sich nicht öffentlich schalten.
 *
 * Das Siegel muss VORHER am Eintrag hängen; `sealSpaceDownload` stellt es aus.
 */
export function setSpaceDownloadPublic(
  entryId: string,
  publicListed: boolean,
): SpaceIndexDownloadRecord | null {
  const me = loadIdentity()?.deviceId ?? '';
  const entry = getSpaceDownload(entryId);
  if (!entry || !me) return null;
  if (!mayListPublicly(entry.spaceId, me)) return null;
  if (publicListed && entry.access !== 'open') return null;
  if (publicListed && !entry.seal) return null;
  if (entry.publicListed === publicListed) return entry;
  return saveSpaceDownload({ ...entry, publicListed });
}

/**
 * Einen Eintrag entfernen: erst der Index-Datensatz (mit unterschriebenem
 * Lösch-Nachweis, damit die Löschung auch ein Gerät erreicht, das gerade offline
 * war), dann die Bytes im Haus-Speicher.
 *
 * Reihenfolge mit Absicht: der Datensatz ist das, was die anderen sehen. Bleiben
 * die Bytes liegen (nur ein Brücken-Gerät kann sie löschen), ist das eine Waise
 * im eigenen Speicher des Hauses — hinnehmbar; ein Angebot, das noch in der
 * Liste steht und ins Leere zeigt, wäre es nicht.
 */
export async function removeSpaceDownload(entryId: string): Promise<boolean> {
  const entry = getSpaceDownload(entryId);
  if (!entry) return false;
  await removeAndBroadcastSpaceRecord('download', entry.spaceId, entry.id);
  try {
    await deleteAttachmentDirect({
      spaceId: entry.spaceId,
      provider: entry.storageProvider,
      storageKey: entry.storageKey,
    });
  } catch {
    /* Nur ein Brücken-Gerät kann direkt löschen — sonst bleibt eine Waise. */
  }
  // Schlüssel, Merker und gehaltene Berechtigung gehen mit: ein Eintrag, den es
  // nicht mehr gibt, soll kein Schlüssel-Material hinterlassen (**R6**).
  forgetDownloadEntry(entry.spaceId, entry.id);
  // Und die gebundene Ablage auf diesem Gerät: ein zurückgezogenes Angebot soll
  // keinen Geheimtext hinterlassen, den nie wieder jemand aufmacht.
  await dropVaultEntry(entry.spaceId, entry.id).catch(() => {});
  return true;
}

/** Das Haus, zu dem ein Eintrag gehört (Bequemlichkeit für die Aufrufer). */
export function spaceOfDownload(entry: SpaceIndexDownloadRecord): Space | undefined {
  return loadSpaces().find((s) => s.id === entry.spaceId);
}
