/**
 * Aregoland — das Regal in Stücken (Card 6.94/6.95, Aufgabe 1215a).
 *
 * WARUM: Der alte Weg zog jede Datei am Stück durch den Arbeitsspeicher — und
 * zwar bis zu fünfmal gleichzeitig (gemessen: das 7,4- bis 8,3-Fache der
 * Dateigröße). Auf einem Handy-üblichen 2-GB-Budget stirbt damit schon eine
 * 224-MB-Datei, und zwar OHNE Fehler: die Anzeige-Einheit wird beendet, die App
 * ist weg. Über 2 GB geht auf keinem Gerät etwas (feste Browser-Grenze), und ein
 * am Stück abgelegtes Paket ab 2 GB ist danach samt jedem Ausschnitt daraus
 * unlesbar. Deshalb muss die ABLAGE aus Stücken bestehen, nicht nur das Rechnen.
 *
 * WAS EIN STÜCK IST: ein eigenes Objekt im Haus-Speicher (`<key>.c0`, `.c1`, …)
 * und eine eigene Zeile in der gebundenen Ablage auf dem Gerät. Nie liegt mehr
 * als eine Handvoll Stücke gleichzeitig im Arbeitsspeicher.
 *
 * DAS STÜCK-FORMAT `SDC1`:
 *   0..3    "SDC1"                        Magic
 *   4..7    laufende Nummer (u32, big endian)
 *   8..11   Anzahl der Stücke (u32, big endian)
 *   12..15  Klartext-Länge dieses Stücks (u32, big endian)
 *   16..47  SHA-256 des Klartexts DIESES Stücks (32 Byte)
 *   48..    Nutzlast — gebunden: der SFv1-Blob des Stücks; offen: der Klartext
 *
 * DIE PRÜFSUMME JE STÜCK steht damit am Stück selbst, nicht in einer Liste
 * daneben: ein falsches Stück fällt dort auf, wo es ankommt, und nicht erst,
 * wenn Gigabytes später der Hash über das Ganze nicht stimmt.
 *
 * BEI GEBUNDENEN EINTRÄGEN ist dieser Kopf zusätzlich MITGEDECKT: er geht als
 * `aad` in die AES-GCM-Verschlüsselung des Stücks (`space-cloud-folder-key.ts`).
 * Damit ist die Prüfsumme kryptographisch gebunden — ein Stück lässt sich weder
 * vertauschen noch aus einem anderen Eintrag unterschieben noch umnummerieren,
 * ohne dass das Aufmachen fehlschlägt. Beim OFFENEN Eintrag gibt es keinen
 * Schlüssel und darum auch keine solche Deckung: dort ist der Kopf ein
 * Fehler-Prüfer (Verstümmelung, Abbruch, falsche Reihenfolge), kein
 * Echtheits-Beweis. Der Echtheits-Anker bleibt dort, wo er immer war — der
 * SHA-256 über das Ganze im Datensatz und im Siegel des Hauses (**S7**: wir
 * behaupten nichts, was der Bau nicht trägt).
 *
 * DER INHALT-HASH ÜBER DAS GANZE ändert sich durch all das NICHT. Er wird beim
 * Einstellen mitlaufend gerechnet (`sha256-stream.ts`) und beim Holen wieder
 * mitlaufend gegengerechnet — derselbe Wert wie zuvor, nur ohne die Datei je am
 * Stück im Speicher zu halten.
 */
import {
  encryptFileWithFolderKey,
  decryptFolderKeyBytes,
  type FolderKey,
} from '@/app/lib/space-cloud-folder-key';
import { DEFAULT_CHUNK_SIZE } from '@/app/lib/cloud-transfer-engine';

/** Klartext-Bytes je Stück. Dieselbe Zahl, mit der der Transfer-Motor stückelt (**A13**). */
export const DOWNLOAD_CHUNK_BYTES = DEFAULT_CHUNK_SIZE; // 8 MiB

/**
 * Bis hierher bleibt ein OFFENER Eintrag EIN Objekt im Haus-Speicher.
 *
 * Nicht aus Bequemlichkeit: an diesem einen Objekt hängt die öffentliche Adresse
 * (`derivePublicDownloadUrl`, Card 6.94 Schritt D). Wer ihn stückelt, nimmt jeder
 * öffentlich gestellten Datei ihren direkten Link. Also wird nur das gestückelt,
 * was am Stück ohnehin nicht mehr ginge — die Grenze liegt unter der harten
 * Browser-Schranke von 2 GB, mit Luft für den Geheimtext-Aufschlag.
 *
 * Ein GEBUNDENER Eintrag hat nie eine öffentliche Adresse (er kann gar nicht
 * öffentlich sein) und liegt zusätzlich auf dem Gerät — er wird darum ab dem
 * ersten vollen Stück gestückelt.
 */
export const OPEN_SINGLE_MAX_BYTES = 1024 * 1024 * 1024; // 1 GiB

/**
 * Ab hier wird beim OFFENEN Eintrag vorher gesagt, worauf man sich einlässt
 * (1215c, **P14**). Er geht als EIN Objekt hinaus, und der Transport packt es
 * dafür einmal am Stück aus — auf einem kleinen Gerät kann das schiefgehen. Das
 * ist keine Sperre, sondern die Auskunft, die zur Wahl gehört: gebunden wird
 * dieselbe Datei in Stücken übertragen.
 */
export const OPEN_SINGLE_WARN_BYTES = 256 * 1024 * 1024; // 256 MiB

const MAGIC = new Uint8Array([0x53, 0x44, 0x43, 0x31]); // "SDC1"
/** Magic(4) + Nummer(4) + Anzahl(4) + Länge(4) + SHA-256(32). */
export const CHUNK_HEADER_BYTES = 48;

/**
 * Was ein Stück ÜBER den Klartext hinaus kostet: der SDC1-Kopf, dazu beim
 * gebundenen Eintrag das SFv1-Magic, der IV und der GCM-Anhang. Beim offenen
 * Eintrag ist es weniger — hier wird großzügig gerechnet, weil die Zahl für die
 * Platz-Frage vor dem Ablegen dient und ein zu knapper Schätzwert genau dort
 * schadet.
 */
export const CHUNK_OVERHEAD_BYTES = CHUNK_HEADER_BYTES + 4 + 12 + 16;

/** Wie viel Platz ein gestückelter Eintrag insgesamt belegt. */
export function storedSizeFor(sizeBytes: number, chunkBytes: number): number {
  return sizeBytes + chunkCountFor(sizeBytes, chunkBytes) * CHUNK_OVERHEAD_BYTES;
}

/** Etwas an einem Stück stimmt nicht — Nummer, Anzahl, Länge oder Prüfsumme. */
export class SpaceDownloadChunkError extends Error {
  constructor(public readonly reason: string, public readonly index: number) {
    super(`space_download_chunk_${reason}`);
    this.name = 'SpaceDownloadChunkError';
  }
}

/**
 * Wie dieser Eintrag abgelegt wird: `0` = am Stück (ein Objekt, wie bisher),
 * sonst die Klartext-Bytes je Stück. Reine Rechnung, ohne Seiteneffekt — die
 * Sende-Seite und die Lese-Seite müssen zur selben Antwort kommen.
 */
export function chunkBytesFor(access: 'open' | 'bound', sizeBytes: number): number {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return 0;
  const limit = access === 'bound' ? DOWNLOAD_CHUNK_BYTES : OPEN_SINGLE_MAX_BYTES;
  return sizeBytes > limit ? DOWNLOAD_CHUNK_BYTES : 0;
}

/** Wie viele Stücke eine Datei dieser Größe hat (mindestens eines). */
export function chunkCountFor(sizeBytes: number, chunkBytes: number): number {
  if (!chunkBytes || chunkBytes <= 0) return 1;
  return Math.max(1, Math.ceil(sizeBytes / chunkBytes));
}

/**
 * Der Speicher-Schlüssel eines Stücks. Bewusst ein Namens-Anhang und kein
 * weiterer Pfad-Abschnitt: so bleibt alles im selben Ordner, den es schon gibt
 * (bei WebDAV spart das je Stück ein Anlegen von Ordnern).
 */
export function chunkStorageKey(baseKey: string, index: number): string {
  return `${baseKey}.c${index}`;
}

function writeU32(out: Uint8Array, off: number, value: number): void {
  out[off] = (value >>> 24) & 0xff;
  out[off + 1] = (value >>> 16) & 0xff;
  out[off + 2] = (value >>> 8) & 0xff;
  out[off + 3] = value & 0xff;
}

function readU32(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return new Uint8Array(digest);
}

function buildHeader(index: number, count: number, length: number, hash: Uint8Array): Uint8Array {
  const head = new Uint8Array(CHUNK_HEADER_BYTES);
  head.set(MAGIC, 0);
  writeU32(head, 4, index);
  writeU32(head, 8, count);
  writeU32(head, 12, length);
  head.set(hash, 16);
  return head;
}

/**
 * Ein Stück fertig machen: Prüfsumme rechnen, Kopf bauen und — bei einem
 * gebundenen Eintrag — den Klartext mit dem Eintrags-Schlüssel verschlüsseln,
 * mit dem Kopf als mitgedeckter Zugabe.
 *
 * Der Klartext des Stücks wird hier nicht festgehalten: was herausgeht, ist der
 * fertige Blob, und der Aufrufer kann das Stück danach fallen lassen.
 */
export async function buildChunkFrame(args: {
  index: number;
  count: number;
  plain: Uint8Array;
  /** `null` = offener Eintrag (Klartext bleibt Klartext). */
  entryKey: FolderKey | null;
}): Promise<Blob> {
  const hash = await sha256Bytes(args.plain);
  const head = buildHeader(args.index, args.count, args.plain.length, hash);
  if (!args.entryKey) {
    return new Blob([head as BlobPart, args.plain as BlobPart], { type: 'application/octet-stream' });
  }
  const cipher = await encryptFileWithFolderKey(
    args.entryKey,
    args.plain.slice().buffer as ArrayBuffer,
    head,
  );
  return new Blob([head as BlobPart, cipher], { type: 'application/octet-stream' });
}

/**
 * Ein Stück aufmachen und prüfen. Wirft, sobald etwas nicht passt — Nummer,
 * Anzahl, Länge oder Prüfsumme. Liefert den Klartext DIESES Stücks.
 *
 * `expectedLength` ist die Länge, die das Stück laut Datensatz haben MUSS
 * (volle Stücke `chunkBytes`, das letzte den Rest). Der Kopf allein sagt nur,
 * dass Kopf und Nutzlast zueinander passen — ein kürzeres, in sich stimmiges
 * Stück verschöbe sonst jeden Byte-Bereich dahinter.
 */
export async function readChunkFrame(args: {
  frame: Uint8Array;
  index: number;
  count: number;
  entryKey: FolderKey | null;
  expectedLength?: number;
}): Promise<Uint8Array> {
  const { frame, index, count } = args;
  if (frame.length < CHUNK_HEADER_BYTES) throw new SpaceDownloadChunkError('too_small', index);
  for (let i = 0; i < MAGIC.length; i++) {
    if (frame[i] !== MAGIC[i]) throw new SpaceDownloadChunkError('bad_magic', index);
  }
  if (readU32(frame, 4) !== index) throw new SpaceDownloadChunkError('wrong_index', index);
  if (readU32(frame, 8) !== count) throw new SpaceDownloadChunkError('wrong_count', index);
  const length = readU32(frame, 12);
  if (args.expectedLength !== undefined && length !== args.expectedLength) {
    throw new SpaceDownloadChunkError('wrong_length', index);
  }
  const head = frame.subarray(0, CHUNK_HEADER_BYTES);
  const body = frame.subarray(CHUNK_HEADER_BYTES);
  let plain: Uint8Array;
  if (args.entryKey) {
    // Der Kopf hängt als mitgedeckte Zugabe an der Verschlüsselung: stimmt daran
    // ein Byte nicht, geht das Stück gar nicht erst auf.
    plain = new Uint8Array(await decryptFolderKeyBytes(args.entryKey, body, head));
  } else {
    plain = body;
  }
  if (plain.length !== length) throw new SpaceDownloadChunkError('wrong_length', index);
  const want = frame.subarray(16, 48);
  const got = await sha256Bytes(plain);
  for (let i = 0; i < 32; i++) {
    if (got[i] !== want[i]) throw new SpaceDownloadChunkError('hash_mismatch', index);
  }
  return plain;
}
