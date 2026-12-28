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
 *
 * IN STÜCKEN (1215a): Was nicht mehr am Stück durch den Arbeitsspeicher passt,
 * wird geschnitten — Stück für Stück gelesen, verschlüsselt und als EIGENES
 * Objekt abgelegt (`<storageKey>.c0`, `.c1`, …). Der Datensatz merkt sich dazu
 * nur eine Zahl (`chunkBytes`); fehlt sie, liegt der Eintrag am Stück, so wie
 * jeder Eintrag vor 1215 (**S15**). Der Inhalt-Hash über das GANZE bleibt
 * derselbe Wert wie zuvor — er läuft beim Schneiden mit
 * (`sha256-stream.ts`), statt eine Voll-Kopie zu verlangen. Das Format der
 * Stücke steht in `space-download-chunks.ts`.
 */

import { roleRules } from "@/app/lib/space-role-signature";
import { getSpaceFolderProviderFullConfig } from "@/app/lib/space-cloud-folder-secret-sync";
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";
import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { loadSpaces, type Space } from "@/app/lib/spaces-domain";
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
  chunkBytesFor,
  chunkCountFor,
  chunkStorageKey,
  buildChunkFrame,
  readChunkFrame,
} from "@/app/lib/space-download-chunks";
import { openSha256Stream, sha256HexOfBlob } from "@/app/lib/sha256-stream";
import {
  type SpaceDownloadAccess,
  type SpaceDownloadSeal,
} from "@/app/lib/space-download-signature";
import { listBridgeDeviceIds } from "@/app/lib/space-cloud-folder-secret-sync";
import {
  storeDownloadEntryKey,
  loadDownloadEntryKey,
  forgetDownloadEntry,
} from "@/app/lib/space-download-entitlements";
import { dropVaultEntry, listVaultEntryIds } from "@/app/lib/space-download-vault";
import { flushTombstones } from "@/app/lib/device-sync-tombstones";

/**
 * Der Lösch-Notiz-Topf der Download-Einträge im Wolke-Index
 * (`space-cloud-index-sync.ts`, `STORE.download.pot`); die Notiz ist dort als
 * `<spaceId>:<entryId>` geschlüsselt.
 */
const DOWNLOAD_TOMBSTONE_POT = 'spaceidx_download';
void DOWNLOAD_TOMBSTONE_POT;

/*
 * 4015d: the record's decisions run on the core (`core/src/cards/house/
 * download_records.rs`, card 6 6.141 part 8d, start module); this file answers
 * what only the web has (card 10's records, the bridges, the provider config,
 * the URL parser, this device in a house, the signed roles' checks and signing)
 * and keeps the bytes, their crypto and the saving and sending.
 */
export const DOWNLOAD_RULES: HouseSyncRules = {
  ...roleRules,
  record: (kind: string, id: string) => T(readSpaceRecord(kind as never, id)) ?? null,
  records: (kind: string, spaceId: string) => T(readSpaceRecords(kind as never, spaceId)) ?? '[]',
  bridges: (spaceId: string) => listBridgeDeviceIds(spaceId),
  providerConfig: (spaceId: string, folderId: string, position: number) => T(getSpaceFolderProviderFullConfig(spaceId, folderId, position)) ?? null,
  urlParts: (text: string) => {
    try {
      const u = new URL(text);
      return JSON.stringify({ origin: u.origin, username: u.username, password: u.password, search: u.search, hash: u.hash });
    } catch {
      return null;
    }
  },
  me: (spaceId: string) => hausIdentity(spaceId)?.deviceId ?? '',
};
const RULES = DOWNLOAD_RULES;
const ask = <R>(op: string, args: Record<string, string | undefined>): R => houseRoles<R>(op, args, RULES);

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
  return houseRoles('downloadStorageKey', { spaceId: T(spaceId), entryId: T(entryId) });
}

function mintDownloadId(): string {
  return `scdl-${crypto.randomUUID()}`;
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
  return ask('listSpaceDownloads', { spaceId: T(spaceId) });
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
  return ask('visibleSpaceDownloads', { spaceId: T(spaceId), deviceId: T(deviceId) });
}

/**
 * Die Einträge, die der Gründer auf die öffentliche Seite gestellt hat.
 *
 * Diese Auswahl ist SYNCHRON und prüft das Siegel darum nur daran, dass es
 * dasteht (das Empfangs-Gate hat es strukturell an Eintrag und Inhalt gebunden,
 * und `publicListed` kommt ohnehin nur vom Gründer). Wer die Liste AUSLIEFERT
 * (`broadcastPublicDownloads`), prüft zusätzlich `downloadSealIsValid` und lässt
 * weg, was nicht besteht — draußen gibt es kein Gate mehr, das für uns
 * mitdenkt.
 */
export function publicSpaceDownloads(spaceId: string): SpaceIndexDownloadRecord[] {
  return ask('publicSpaceDownloads', { spaceId: T(spaceId) });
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
  return houseRolesAsync<boolean>('downloadSealIsValid', { entry: T(entry), opts: T(opts) }, RULES);
}

// ── Wer darf hier was ────────────────────────────────────────────────────────

/**
 * Darf ich in diesem Raum Einträge einstellen/ersetzen? Dieselbe Staffel wie im
 * Wolke-Index (`mayDeviceWriteIndexRecord`), nur vorwärts gefragt — damit die
 * Oberfläche den Knopf gar nicht erst zeigt, statt eine Änderung zu schreiben,
 * die jeder Empfänger verwirft.
 */
export function mayPublishDownload(spaceId: string, roomId: string, deviceId: string): boolean {
  return ask('mayPublishDownload', { spaceId: T(spaceId), roomId: T(roomId), deviceId: T(deviceId) });
}

/** Darf ich diesen Eintrag entfernen? Häkchen „löschen" im Raum des Eintrags. */
export function mayRemoveDownload(spaceId: string, roomId: string, deviceId: string): boolean {
  return ask('mayRemoveDownload', { spaceId: T(spaceId), roomId: T(roomId), deviceId: T(deviceId) });
}

/** Achse 3 gehört allein dem Gründer — hier steht das an EINER Stelle. */
export function mayListPublicly(spaceId: string, deviceId: string): boolean {
  return ask('mayListPublicly', { spaceId: T(spaceId), deviceId: T(deviceId) });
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

/** Was nach dem Ablegen im Datensatz stehen muss. */
export interface PutSpaceDownloadResult {
  provider: string;
  storageKey: string;
  contentHash: string;
  sizeBytes: number;
  entryKey: FolderKey | null;
  /** 0 = am Stück abgelegt; sonst die Klartext-Bytes je Stück. */
  chunkBytes: number;
}

/**
 * Legt die Bytes eines Eintrags im Haus-Speicher ab und liefert, was der
 * Datensatz darüber festhalten muss.
 *
 * DIE DATEI WIRD NIE AM STÜCK GELESEN. Der Aufrufer übergibt sie als Blob (die
 * Datei-Auswahl gibt genau das her); gelesen wird abschnittsweise. Was in EIN
 * Stück passt, geht wie bisher als ein Objekt hinaus; alles Größere wird
 * geschnitten und Stück für Stück abgelegt (`space-download-chunks.ts`). Im
 * Arbeitsspeicher liegt dabei immer nur ein Stück — daran hängt, ob eine große
 * Datei überhaupt eingestellt werden kann.
 *
 * `open` geht im Klartext hinaus — das ist die Sorte, kein Versehen. `bound`
 * wird vorher mit dem Eintrags-Schlüssel verschlüsselt (SFv1, je Stück einzeln);
 * der Schlüssel wird hier ERZEUGT und zurückgegeben, abgelegt wird er nicht: er
 * gehört in die Berechtigungen (`space-download-entitlements.ts`), die ihn pro
 * Konto wrappen.
 *
 * Der Transport ist derselbe, den die Haus-Anhänge nutzen (Weg A/B). Sein
 * Parameter heißt dort `encrypted`, weil der Anhang-Pfad nie Klartext hat;
 * bewegt werden die Bytes so oder so unverändert.
 */
export async function putSpaceDownloadFile(args: {
  spaceId: string;
  entryId: string;
  access: SpaceDownloadAccess;
  /** Die Quelle. Wird abschnittsweise gelesen, nie als Ganzes. */
  file: Blob;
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
  /**
   * Der Datensatz, der ERSETZT wird. Ist er da, gehen die neuen Bytes unter
   * einen FRISCHEN Speicher-Schlüssel: die alte Fassung bleibt unberührt
   * liegen, bis der neue Datensatz gespeichert ist
   * ({@link dropSupersededDownloadObjects}). Scheitert der Upload mittendrin,
   * steht die veröffentlichte Fassung also noch ganz da.
   */
  previous?: SpaceIndexDownloadRecord | null;
  /** Fortschritt in Bytes — eine große Datei dauert, und das soll man sehen. */
  onProgress?: (doneBytes: number, totalBytes: number) => void;
}): Promise<PutSpaceDownloadResult> {
  if (!spaceCanHostDownloads(args.spaceId)) throw new NoSpaceStorageError(args.spaceId);
  const sizeBytes = args.file.size;
  const contentType = args.mimeType || 'application/octet-stream';
  const baseKey = args.previous
    ? replacementStorageKey(args.spaceId, args.entryId, args.previous.storageKey)
    : downloadStorageKey(args.spaceId, args.entryId);
  let entryKey: FolderKey | null = null;
  if (args.access === 'bound') {
    // 5201i: which key — the given one, else the stored one, else a fresh one — is the core's.
    const stored = args.entryKey ? null : loadDownloadEntryKey(args.spaceId, args.entryId);
    const pick = ask<'given' | 'stored' | 'fresh' | null>('downloadEntryKeyPick', { access: T(args.access), given: T(!!args.entryKey), stored: T(!!stored) });
    entryKey = pick === 'given' ? args.entryKey! : pick === 'stored' ? stored! : generateFolderKey();
    // Der Schlüssel bleibt beim Aussteller — ohne ihn könnte er später keine
    // weitere Berechtigung mehr ausstellen. Hier statt beim Aufrufer, damit ihn
    // kein Weg vergessen kann. Lässt er sich nicht ablegen, geht auch nichts
    // hoch: eine gebundene Datei ohne Schlüssel kann niemand mehr öffnen.
    storeDownloadEntryKey(args.spaceId, args.entryId, entryKey);
  }
  const chunkBytes = chunkBytesFor(args.access, sizeBytes);

  if (!chunkBytes) {
    // Am Stück — genau wie vor 1215. Der Hash läuft trotzdem abschnittsweise,
    // und beim offenen Eintrag geht die Datei unverändert weiter: kein
    // `arrayBuffer()` auf unserer Seite.
    const contentHash = await sha256HexOfBlob(args.file);
    const blob = args.access === 'bound'
      ? await encryptFileWithFolderKey(entryKey!, await args.file.arrayBuffer())
      : args.file;
    const res = await uploadAttachmentDirect({
      spaceId: args.spaceId, storageKey: baseKey, encrypted: blob, contentType,
    });
    if (!res) throw new NoSpaceStorageError(args.spaceId);
    args.onProgress?.(sizeBytes, sizeBytes);
    return { provider: res.provider, storageKey: res.storageKey, contentHash, sizeBytes, entryKey, chunkBytes: 0 };
  }

  const chunkCount = chunkCountFor(sizeBytes, chunkBytes);
  const hash = await openSha256Stream();
  let provider = '';
  let written = 0;
  try {
    for (let i = 0; i < chunkCount; i++) {
      const start = i * chunkBytes;
      const buf = await args.file.slice(start, Math.min(start + chunkBytes, sizeBytes)).arrayBuffer();
      const plain = new Uint8Array(buf);
      hash.update(plain);
      const frame = await buildChunkFrame({ index: i, count: chunkCount, plain, entryKey });
      const res = await uploadAttachmentDirect({
        spaceId: args.spaceId,
        storageKey: chunkStorageKey(baseKey, i),
        encrypted: frame,
        contentType: 'application/octet-stream',
      });
      if (!res) throw new NoSpaceStorageError(args.spaceId);
      provider = res.provider;
      written = i + 1;
      args.onProgress?.(Math.min(start + chunkBytes, sizeBytes), sizeBytes);
    }
  } catch (err) {
    // Was schon oben liegt, wieder herunternehmen: ein abgebrochener Upload soll
    // keine halbe Datei im Speicher des Hauses zurücklassen. Das sind NUR die
    // eigenen, frischen Schlüssel — die veröffentlichte Fassung liegt beim
    // Ersetzen unter einem anderen und bleibt unberührt. Best effort — nur ein
    // Brücken-Gerät kann direkt löschen.
    for (const storageKey of ask<string[]>('downloadRollbackKeys', { baseKey: T(baseKey), written: T(written) })) {
      try {
        await deleteAttachmentDirect({
          spaceId: args.spaceId, provider, storageKey,
        });
      } catch { /* Waise bleibt liegen — der Datensatz zeigt nicht auf sie. */ }
    }
    throw err;
  }
  return {
    provider,
    storageKey: baseKey,
    contentHash: hash.digestHex(),
    sizeBytes,
    entryKey,
    chunkBytes,
  };
}

/**
 * Ein frischer Speicher-Schlüssel für die NEUE Fassung eines ersetzten
 * Eintrags — nie derselbe wie der der alten, sonst überschriebe der Upload die
 * Bytes, auf die der gültige Datensatz noch zeigt.
 */
function replacementStorageKey(spaceId: string, entryId: string, previousKey: string): string {
  for (;;) {
    const key = ask<string | null>('downloadReplacementKey', {
      spaceId: T(spaceId), entryId: T(entryId), previousKey: T(previousKey), draw: T(crypto.randomUUID().replace(/-/g, '').slice(0, 12)),
    });
    if (key !== null) return key;
  }
}

/** Was an Speicher-Objekten zu einem Datensatz gehört — Lage und Schlüssel. */
type DownloadObjects = Pick<
  SpaceIndexDownloadRecord,
  'spaceId' | 'storageProvider' | 'storageKey' | 'sizeBytes' | 'chunkBytes'
>;

/** Alle Objekt-Schlüssel eines Eintrags: einer am Stück, sonst einer je Stück. */
export function downloadObjectKeys(entry: DownloadObjects): string[] {
  return ask('downloadObjectKeys', { entry: T(entry) });
}

/**
 * Die Objekte eines Eintrags im Haus-Speicher löschen — die in `keep` genannten
 * ausgenommen. Best effort: nur ein Brücken-Gerät kann direkt löschen, sonst
 * bleibt eine Waise im eigenen Speicher des Hauses.
 */
export async function dropSpaceDownloadObjects(
  entry: DownloadObjects,
  keep: ReadonlySet<string> = new Set(),
): Promise<void> {
  for (const storageKey of downloadObjectKeys(entry)) {
    if (keep.has(storageKey)) continue;
    try {
      await deleteAttachmentDirect({
        spaceId: entry.spaceId,
        provider: entry.storageProvider,
        storageKey,
      });
    } catch { /* nur eine Brücke kann löschen — sonst bleibt eine Waise. */ }
  }
}

/**
 * Nach dem ERSETZEN: die Objekte der alten Fassung wegräumen — aber erst, wenn
 * der neue Datensatz wirklich gespeichert ist. Gelesen wird darum der Stand der
 * Ablage, nicht der, den der Aufrufer zu haben glaubt: zeigt sie noch auf die
 * alten Bytes (Speichern gescheitert), bleibt alles liegen. Liefert, ob
 * geräumt wurde.
 */
export async function dropSupersededDownloadObjects(
  previous: SpaceIndexDownloadRecord,
): Promise<boolean> {
  const current = getSpaceDownload(previous.id);
  const plan = ask<{ drop: boolean; keep: string[] }>('downloadSuperseded', { previous: T(previous), current: T(current ?? null) });
  if (!plan.drop) return false;
  await dropSpaceDownloadObjects(previous, new Set(plan.keep));
  return true;
}

/**
 * Wie dieser Eintrag abgelegt ist: `null` = am Stück (ein Objekt), sonst die
 * Stückelung. Beide Seiten — Ablegen und Holen — rechnen mit derselben Auskunft.
 */
export function downloadChunkPlan(
  entry: SpaceIndexDownloadRecord,
): { chunkBytes: number; chunkCount: number } | null {
  return ask('downloadChunkPlan', { entry: T(entry) });
}

/**
 * Holt die Bytes eines Eintrags SO, WIE SIE IM HAUS-SPEICHER LIEGEN — bei `open`
 * ist das der Klartext, bei `bound` der SFv1-Geheimtext. Hier wird nichts
 * entschlüsselt. Gilt für den Eintrag AM STÜCK; für die Stück-Form ist
 * {@link fetchSpaceDownloadChunk} der Weg.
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

/** EIN Stück eines gestückelten Eintrags, so wie es im Haus-Speicher liegt. */
export async function fetchSpaceDownloadChunk(
  entry: SpaceIndexDownloadRecord,
  index: number,
): Promise<Blob | null> {
  return downloadAttachmentDirect({
    spaceId: entry.spaceId,
    provider: entry.storageProvider,
    storageKey: chunkStorageKey(entry.storageKey, index),
    mimeType: 'application/octet-stream',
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
  // 5201i: the branch and the hash's verdict are the core's.
  const plan = ask<'plain' | 'decrypt' | string>('downloadDecryptPlan', { access: T(entry.access), hasKey: T(!!args.entryKey) });
  let plain: ArrayBuffer;
  if (plan === 'decrypt') plain = await decryptFileWithFolderKey(args.entryKey!, args.stored);
  else if (plan === 'plain') plain = await args.stored.arrayBuffer();
  else throw new Error(plan);
  const hash = await sha256Hex(plain);
  if (!ask<boolean>('downloadHashOk', { hash: T(hash), contentHash: T(entry.contentHash) })) throw new Error('space_download_hash_mismatch');
  return plain;
}

/**
 * EIN Stück aufmachen und prüfen — Nummer, Anzahl, Länge und Prüfsumme des
 * Stücks. Der Hash über das GANZE gehört nicht hierher: er entsteht erst aus
 * allen Stücken zusammen, und der Aufrufer rechnet ihn mit.
 */
export async function readSpaceDownloadChunk(args: {
  entry: SpaceIndexDownloadRecord;
  frame: Blob;
  index: number;
  count: number;
  entryKey?: FolderKey | null;
}): Promise<Uint8Array> {
  if (args.entry.access === 'bound' && !args.entryKey) {
    throw new Error('space_download_no_entry_key');
  }
  const bytes = new Uint8Array(await args.frame.arrayBuffer());
  return readChunkFrame({
    frame: bytes,
    index: args.index,
    count: args.count,
    entryKey: args.entry.access === 'bound' ? (args.entryKey ?? null) : null,
    expectedLength: expectedChunkLength(args.entry, args.index, args.count),
  });
}

/**
 * Wie lang der Klartext von Stück `index` laut Datensatz sein MUSS: jedes volle
 * Stück `chunkBytes`, das letzte den Rest. Ohne diesen Vergleich nähme der
 * Strom ein kürzeres (in sich stimmiges) Stück an und reichte verschobene Bytes
 * heraus, lange bevor der Hash über das Ganze etwas sagen kann. `undefined`,
 * wenn der Datensatz keine Stückelung nennt.
 */
export function expectedChunkLength(
  entry: Pick<SpaceIndexDownloadRecord, 'sizeBytes' | 'chunkBytes'>,
  index: number,
  count: number,
): number | undefined {
  return ask<number | null>('expectedChunkLength', { entry: T(entry), index: T(index), count: T(count) }) ?? undefined;
}

/**
 * Holt den Inhalt eines Eintrags im Klartext (holen + aufmachen in einem Zug) —
 * als Blob, nicht als ein Speicher-Block: ab 2 GB gäbe es den gar nicht mehr,
 * und ein Blob aus Teilen kostet keinen zusätzlichen Arbeitsspeicher.
 *
 * Für den OFFENEN Eintrag ist das der ganze Weg — er darf als Datei heraus. Ein
 * GEBUNDENER geht dagegen über `space-download-open.ts`: der legt den Geheimtext
 * in die gebundene Ablage und macht ihn nur im Arbeitsspeicher auf, damit der
 * Klartext das Gerät nicht als Datei erreicht (**S16**).
 */
export async function fetchSpaceDownloadContent(args: {
  entry: SpaceIndexDownloadRecord;
  entryKey?: FolderKey | null;
  onProgress?: (doneBytes: number, totalBytes: number) => void;
}): Promise<Blob | null> {
  const { entry } = args;
  const mime = entry.mimeType || 'application/octet-stream';
  const plan = downloadChunkPlan(entry);
  if (!plan) {
    const stored = await fetchSpaceDownloadCipher(entry);
    if (!stored) return null;
    const plain = await decryptSpaceDownloadBytes({ entry, stored, entryKey: args.entryKey });
    args.onProgress?.(entry.sizeBytes, entry.sizeBytes);
    return new Blob([plain], { type: mime });
  }
  const parts: Blob[] = [];
  const hash = await openSha256Stream();
  for (let i = 0; i < plan.chunkCount; i++) {
    const frame = await fetchSpaceDownloadChunk(entry, i);
    if (!frame) return null;
    const plain = await readSpaceDownloadChunk({
      entry, frame, index: i, count: plan.chunkCount, entryKey: args.entryKey,
    });
    hash.update(plain);
    parts.push(new Blob([plain as BlobPart]));
    args.onProgress?.(Math.min((i + 1) * plan.chunkBytes, entry.sizeBytes), entry.sizeBytes);
  }
  // Der Anker bleibt der Hash über das GANZE — die Prüfsummen der Stücke sagen
  // nur, dass jedes Stück heil ist, nicht dass es die versprochene Datei ergibt.
  if (hash.digestHex() !== entry.contentHash) throw new Error('space_download_hash_mismatch');
  return new Blob(parts, { type: mime });
}

// ── Datensatz schreiben ──────────────────────────────────────────────────────

/*
 * The build rules of card 6.94 on the SENDING side (`downloadRecordProblem` in
 * the core) mirror every receiver's gate: what a receiver drops is never
 * written here — it would stand locally, never travel, and nobody would see why.
 */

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
  const out = ask<{ error?: string; record?: SpaceIndexDownloadRecord }>('downloadToSave', { entry: T(entry) });
  if (out.error) throw new Error(out.error);
  const stamped = out.record!;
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
  /** 0/weggelassen = am Stück abgelegt; sonst Klartext-Bytes je Stück. */
  chunkBytes?: number;
  publicListed?: boolean;
  seal?: SpaceDownloadSeal;
  createdByDeviceId: string;
  createdAt?: string;
  /** 3005c: the creator's proof of the entry being replaced — carried unchanged. */
  createProof?: SpaceIndexDownloadRecord['createProof'];
}): SpaceIndexDownloadRecord {
  return ask('buildSpaceDownload', { args: T(args), minted: args.entryId == null ? T(mintDownloadId()) : undefined });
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
  const me = hausIdentity(entry?.spaceId)?.deviceId ?? '';
  return houseRolesAsync<SpaceDownloadSeal | null>('sealSpaceDownload', { entry: T(entry), opts: T(opts), me: T(me) }, RULES);
}

/** Darf ich in diesem Haus siegeln? (Für die Oberfläche, ohne zu unterschreiben.) */
/**
 * 3510cd — after the founder account's key turned over (or the founder
 * changed): every sealed entry of the house whose seal names a former founder
 * or carries the retired key is sealed anew, same entry, same content — so a
 * member keeps seeing „sealed" once the old key is refused. Returns how many.
 */
export async function resealRetiredDownloads(spaceId: string): Promise<number> {
  let done = 0;
  for (const entry of await houseRolesAsync<SpaceIndexDownloadRecord[]>('resealCandidates', { spaceId: T(spaceId) }, RULES)) {
    const seal = await sealSpaceDownload(entry, { allowTouch: false });
    if (!seal) break; // may not seal here, or no certificate — the next round
    saveSpaceDownload({ ...entry, seal }, 'update');
    done++;
  }
  return done;
}

export async function maySealDownloads(spaceId: string, deviceId: string): Promise<boolean> {
  return houseRolesAsync<boolean>('maySealDownloads', { spaceId: T(spaceId), deviceId: T(deviceId) }, RULES);
}

/**
 * Achse 3 umlegen. Nur der Gründer kommt hier durch — sonst entstünde ein
 * Datensatz, den jedes andere Gerät verwirft, während er hier „öffentlich"
 * aussähe. Ein gebundener Eintrag lässt sich nicht öffentlich schalten.
 *
 * Das Siegel muss VORHER am Eintrag hängen; `sealSpaceDownload` stellt es aus.
 * Freigeschaltet wird nur, wenn es die volle Prüfung besteht
 * ({@link downloadSealIsValid}) — nicht schon, weil es dasteht.
 */
export async function setSpaceDownloadPublic(
  entryId: string,
  publicListed: boolean,
): Promise<SpaceIndexDownloadRecord | null> {
  const entry = await houseRolesAsync<SpaceIndexDownloadRecord | null>('publicSwitchCheck', { entryId: T(entryId), publicListed: T(publicListed) }, RULES);
  if (!entry) return null;
  // Read again after the wait: the record may have changed meanwhile.
  const out = ask<{ ret?: SpaceIndexDownloadRecord; save?: SpaceIndexDownloadRecord } | null>('publicSwitchApply', { entryId: T(entryId), entry: T(entry), publicListed: T(publicListed) });
  if (!out) return null;
  return out.save ? saveSpaceDownload(out.save) : (out.ret ?? null);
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
  // Ein gestückelter Eintrag ist nicht EIN Objekt, sondern viele — jedes einzeln.
  await dropSpaceDownloadObjects(entry);
  await forgetDownloadLocally(entry.spaceId, entry.id);
  return true;
}

/**
 * Was dieses Gerät zu einem Eintrag hält, der nicht mehr existiert: Schlüssel,
 * Merker, gehaltene Berechtigung und die gebundene Ablage. Ein Eintrag, den es
 * nicht mehr gibt, soll kein Schlüssel-Material und keinen Geheimtext
 * hinterlassen, den nie wieder jemand aufmacht (**R6**).
 */
export async function forgetDownloadLocally(spaceId: string, entryId: string): Promise<void> {
  forgetDownloadEntry(spaceId, entryId);
  await dropVaultEntry(spaceId, entryId).catch(() => {});
}

/**
 * Nachräumen nach einer Löschung, die ein ANDERES Gerät gemacht hat. Der Index
 * nimmt den Datensatz dann still heraus und setzt eine Lösch-Notiz; Schlüssel,
 * Berechtigungen und die gebundene Ablage dieses Geräts wüssten davon nichts.
 *
 * Geräumt wird nur, was BELEGT gelöscht ist: kein Datensatz mehr da UND eine
 * Lösch-Notiz für genau diesen Eintrag. „Datensatz fehlt" allein reicht nicht —
 * so sieht auch ein Upload aus, dessen Datensatz gerade erst entsteht.
 * Liefert die Anzahl der geräumten Einträge.
 */
export async function sweepRemovedDownloads(spaceId: string): Promise<number> {
  if (!spaceId) return 0;
  const vaultIds = await listVaultEntryIds(spaceId).catch(() => [] as string[]);
  // 7179: the question reads the stored notes, and a sibling's may still wait.
  flushTombstones();
  const ids = ask<string[]>('sweepCandidates', { spaceId: T(spaceId), vaultIds: T(vaultIds) });
  for (const entryId of ids) await forgetDownloadLocally(spaceId, entryId);
  return ids.length;
}

/** Das Haus, zu dem ein Eintrag gehört (Bequemlichkeit für die Aufrufer). */
export function spaceOfDownload(entry: SpaceIndexDownloadRecord): Space | undefined {
  return loadSpaces().find((s) => s.id === entry.spaceId);
}
