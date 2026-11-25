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
import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

// 4015e: the plan and the head's rules run on the core (`core/src/cards/house/
// download_chunks.rs`, card 6 6.141 part 8e, start module) — `SDC1`, number,
// count, length and checksum, built and checked there; the SHA-256 and the AES
// of a piece stay here (a piece is 8 MiB).

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromB64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * The limits of a house download, from the core (5201i; `download_chunks.rs`):
 * `chunkBytes` — plain bytes per piece, the transfer engine's piece (**A13**);
 * `openSingleMaxBytes` — up to here an OPEN entry stays ONE object in the house
 * storage (its public address hangs on it, card 6.94 step D; below the browser's
 * 2 GB wall); `openSingleWarnBytes` — from here an open entry tells beforehand
 * what it costs (1215c, **P14**: one object, unpacked once by the transport);
 * `chunkHeaderBytes` — a piece's head: magic(4), number(4), count(4), length(4),
 * SHA-256(32); `chunkOverheadBytes` — what a piece costs beyond its plain bytes
 * (the head, the SFv1 magic, IV and GCM tag; generous, it serves the space question).
 */
export function downloadLimits(): { chunkBytes: number; openSingleMaxBytes: number; openSingleWarnBytes: number; chunkHeaderBytes: number; chunkOverheadBytes: number } {
  return houseRoles('downloadLimits', {});
}

/** Wie viel Platz ein gestückelter Eintrag insgesamt belegt. */
export function storedSizeFor(sizeBytes: number, chunkBytes: number): number {
  return houseRoles('storedSizeFor', { sizeBytes: T(sizeBytes), chunkBytes: T(chunkBytes) });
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
  return houseRoles('chunkBytesFor', { access: T(access), sizeBytes: T(sizeBytes) });
}

/** Wie viele Stücke eine Datei dieser Größe hat (mindestens eines). */
export function chunkCountFor(sizeBytes: number, chunkBytes: number): number {
  return houseRoles('chunkCountFor', { sizeBytes: T(sizeBytes), chunkBytes: T(chunkBytes) });
}

/**
 * Der Speicher-Schlüssel eines Stücks. Bewusst ein Namens-Anhang und kein
 * weiterer Pfad-Abschnitt: so bleibt alles im selben Ordner, den es schon gibt
 * (bei WebDAV spart das je Stück ein Anlegen von Ordnern).
 */
export function chunkStorageKey(baseKey: string, index: number): string {
  return houseRoles('chunkStorageKey', { baseKey: T(baseKey), index: T(index) });
}



async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return new Uint8Array(digest);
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
  const head = fromB64(houseRoles<string>('chunkHeader', { index: T(args.index), count: T(args.count), length: T(args.plain.length), hash: T(toHex(hash)) }));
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
  const headBytes = downloadLimits().chunkHeaderBytes;
  const head = frame.subarray(0, headBytes);
  const padded = new Uint8Array(headBytes);
  padded.set(head);
  const checked = houseRoles<{ reason?: string; length?: number }>('chunkHeaderCheck', {
    head: T(toB64(padded)), frameLength: T(frame.length), index: T(index), count: T(count), expectedLength: T(args.expectedLength),
  });
  if (checked.reason) throw new SpaceDownloadChunkError(checked.reason, index);
  const body = frame.subarray(headBytes);
  // The head rides as covered extra on the encryption: one byte off and the piece does not open at all.
  const plain = args.entryKey ? new Uint8Array(await decryptFolderKeyBytes(args.entryKey, body, head)) : body;
  const fit = houseRoles<{ reason: string } | null>('chunkBodyCheck', {
    length: T(checked.length), plainLength: T(plain.length), want: T(toHex(frame.subarray(16, 48))), got: T(toHex(await sha256Bytes(plain))),
  });
  if (fit) throw new SpaceDownloadChunkError(fit.reason, index);
  return plain;
}
