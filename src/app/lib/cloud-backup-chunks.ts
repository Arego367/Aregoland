/**
 * Aregoland — Sicherung großer Binär-Elemente: Verschlüsselung PRO STÜCK
 *
 * WOZU: Der Sicherungs-Motor (`cloud-backup-engine.ts`) legte jedes große
 * Element als EIN Cloud-Objekt ab und musste es dafür am Stück in den Speicher
 * lesen (`deps.encrypt(await blob.arrayBuffer())`). Ab einer gewissen Größe geht
 * das schief — die Datei wird dann still nicht gesichert (sie landet in
 * `result.failed`). Seit im Direkt-Chat Dateien JEDER Größe ankommen können,
 * trifft das nicht mehr nur ein langes Tagebuch-Video.
 *
 * Entscheidung: KEIN Größen-Deckel. Eine Datei jeder Größe geht in die eigene
 * Cloud. Wäre sie nicht sicherbar, würde sie auch nie aufs Spiegelbild reduziert
 * (`listOwnBinaryItemIdsInCloud` ist die Vorbedingung dafür) — das große Video
 * bliebe auf JEDEM Gerät für immer in voller Größe liegen.
 *
 * WEG: Das Element wird in Stücke geschnitten; JEDES Stück wird für sich
 * verschlüsselt und als EIGENES Cloud-Objekt abgelegt. Nie liegt mehr als ein
 * Stück im Speicher — beim Hochladen (`blob.slice(...)` liest nur den Ausschnitt)
 * wie beim Zurückholen (jedes entschlüsselte Stück wird sofort ein Blob-Teil,
 * zusammengesetzt wird erst am Ende per Referenz).
 *
 * WARUM NICHT `cloud-transfer-engine.ts` (der Vorschlag aus der Aufgabe): Der
 * stückelt zwar den TRANSPORT (S3-Multipart, wiederaufnehmbar), nimmt seine
 * Daten aber als `Uint8Array | ArrayBuffer` entgegen — die ganze Datei liegt dort
 * also schon im Speicher, genau das Problem. Zudem läuft er über die Adapter des
 * Wolke-Stapels (`cloud-storage-adapter.ts`), während der Sicherungs-Pfad seine
 * Anfragen selbst signiert (`cloud-backup-transfer.ts`, SigV4, nur `custom-s3`).
 * Beides zusammenzuzwingen brächte nichts: weil jedes Stück hier ohnehin ein
 * eigenes Objekt ist, genügen die vorhandenen Ein-Objekt-Aufrufe.
 *
 * DIE MARKE KOMMT ZULETZT: Erst wenn ALLE Stücke oben liegen, wird das
 * Manifest-Objekt geschrieben. Nur das Manifest trägt die Endung `.bcv1` und
 * gilt damit als „Element liegt in der Cloud". Ein halb hochgeladenes Element
 * zählt also NICHT als gesichert — sonst würfe die Speicher-Reduktion
 * (`reduceColdestUnderPressure`) das einzige vollständige lokale Exemplar weg.
 *
 * ZWEI GETRENNTE WURZEL-ORDNER: Das Manifest liegt bei den Element-Objekten
 * (`Aregoland-Dateien/…`), die Stücke in einem EIGENEN Wurzel-Ordner
 * (`Aregoland-Teile/…`). Sonst müsste sich das Kategorie-Listing bei einer
 * einzigen großen Datei durch Zehntausende Stück-Objekte wühlen und ein Element
 * fiele hinten aus dem Seiten-Deckel (100×1000, `listBackupObjects`) heraus —
 * dieselbe Falle, die schon zu `Aregoland-Dateien` statt `Aregoland/…` geführt
 * hat. `Aregoland-Dateien/` als Präfix trifft `Aregoland-Teile/…` nicht.
 *
 * DIE STÜCKE SIND AN IHR OBJEKT GEBUNDEN: Jedes Stück trägt in seinem
 * VERSCHLÜSSELTEN Klartext einen Kopf mit Objekt-Kennung, Stück-Nummer und
 * Gesamt-Zahl. Der Kopf ist damit vom GCM-Siegel mitgedeckt. Wer nur Schreib-
 * Zugriff auf den Speicher hat (nicht aber den Schlüssel), kann Stücke also
 * weder vertauschen noch weglassen noch aus einem anderen Element einschleusen —
 * das fiele beim Zusammensetzen sofort auf. Die Objekt-Kennung wird aus dem
 * Manifest-Pfad abgeleitet (SHA-256), ist also ohne Zusatz-Zustand reproduzierbar.
 *
 * DAMIT IST AUCH DER PFAD VERSIEGELT — und das trägt seit 1753 die Frische der
 * großen Elemente: das Manifest wird gegen Element-Id, Gerät und Änderungs-Zeit
 * aus dem Pfad gehalten, und die Objekt-Kennung deckt den VOLLEN Pfad samt
 * Kachel, Art und Millisekunden. Ein Manifest mitsamt seinen Stücken unter einen
 * Pfad zu legen, der einen späteren Zeitpunkt behauptet, scheitert am Siegel.
 * Darum geht seit 1753 jedes Element in diesem Format hoch, auch ein kleines —
 * das EINE `.bbv1`-Objekt versiegelt nichts (`isPreElementBindingWindow` im Motor).
 */

/** Stück-Größe. Über der S3-Mindestgröße und klein genug für ein Telefon. */
export const BINARY_CHUNK_SIZE = 8 * 1024 * 1024;
/** Obergrenze der Stück-Größe, wenn bei sehr großen Dateien hochskaliert wird. */
const MAX_CHUNK_SIZE = 64 * 1024 * 1024;
/** Ab so vielen Stücken wird die Stück-Größe verdoppelt (weniger Objekte). */
const SOFT_MAX_PARTS = 200_000;

/** Eigener Wurzel-Ordner der Stücke — getrennt vom Element-Listing (s.o.). */
export const BINARY_PARTS_ROOT_FOLDER_NAME = 'Aregoland-Teile';
/** Endung des Manifests (die Marke „vollständig oben"). */
export const CHUNK_MANIFEST_SUFFIX = '.bcv1';
/** Endung eines einzelnen Stücks. */
export const CHUNK_PART_SUFFIX = '.bpv1';

// „ABP1" — Aregoland Binär-Part v1. Steht im verschlüsselten Klartext jedes
// Stücks, ist also mitversiegelt (siehe Kopf-Kommentar).
const PART_MAGIC = new Uint8Array([0x41, 0x42, 0x50, 0x31]);
const OBJECT_ID_BYTES = 16;
const PART_HEADER_LEN = PART_MAGIC.length + OBJECT_ID_BYTES + 4 /* Nummer */ + 4 /* Gesamt */;
/** Stück-Nummer im Pfad: feste Breite, damit die Sortierung der Reihenfolge entspricht. */
const PART_INDEX_DIGITS = 9;

/** Fehler beim Zusammensetzen — der Aufrufer meldet ihn pro Element. */
export class ChunkedBinaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChunkedBinaryError';
  }
}

/** Das (verschlüsselte) Manifest eines gestückelten Elements. */
export interface ChunkManifest {
  v: 1;
  itemId: string;
  /** „Zuletzt geändert" (ISO) — muss zum Pfad passen. */
  updatedAt: string;
  deviceId: string;
  /** Klartext-Gesamtgröße in Bytes. */
  size: number;
  chunkSize: number;
  parts: number;
}

/** Der I/O-Rand, den das Stückeln braucht — eine Teilmenge von `CloudBackupDeps`. */
export interface ChunkTransferDeps {
  encrypt(plain: ArrayBuffer): Promise<Blob>;
  decrypt(blob: Blob): Promise<ArrayBuffer>;
  upload(storageKey: string, blob: Blob): Promise<void>;
  download(storageKey: string): Promise<Blob>;
  /**
   * 2949: Removes an object. Optional so a bare transfer edge still fits; the
   * backup engine hands in its full deps, which carry it. Used to take an old
   * marker down before its parts are overwritten (see `uploadChunkedBinary`).
   */
  remove?(storageKey: string): Promise<void>;
}

// ── Pfade ─────────────────────────────────────────────────────────────────────

/**
 * Ordner der Stücke eines Manifests: derselbe Unterpfad, nur unter dem
 * Stück-Wurzel-Ordner und ohne die Manifest-Endung. Der Wurzel-Ordner wird
 * ausgetauscht statt fest verglichen — so bleibt diese Datei unabhängig davon,
 * wie der Element-Wurzel-Ordner im Motor heißt.
 */
function chunkPartFolder(manifestKey: string): string {
  if (!manifestKey.endsWith(CHUNK_MANIFEST_SUFFIX)) {
    throw new ChunkedBinaryError(`chunk_manifest_key_expected: ${manifestKey}`);
  }
  const slash = manifestKey.indexOf('/');
  if (slash <= 0) throw new ChunkedBinaryError(`chunk_manifest_key_expected: ${manifestKey}`);
  const rest = manifestKey.slice(slash + 1, -CHUNK_MANIFEST_SUFFIX.length);
  return `${BINARY_PARTS_ROOT_FOLDER_NAME}/${rest}`;
}

/** Pfad eines einzelnen Stücks (0-basierte Nummer). */
export function chunkPartKey(manifestKey: string, index: number): string {
  return `${chunkPartFolder(manifestKey)}/${String(index).padStart(PART_INDEX_DIGITS, '0')}${CHUNK_PART_SUFFIX}`;
}

/** Alle Stück-Pfade eines Elements — zum Wegräumen (der Aufrufer kennt die Zahl). */
export function chunkPartKeys(manifestKey: string, parts: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < parts; i++) out.push(chunkPartKey(manifestKey, i));
  return out;
}

// ── Stück-Größe und -Zahl ─────────────────────────────────────────────────────

/**
 * Stück-Größe für eine Datei. Normalfall 8 MiB; erst wenn daraus absurd viele
 * Objekte würden, wird verdoppelt (gedeckelt bei 64 MiB, damit ein Telefon nie
 * mehr als ein 64-MiB-Stück im Speicher hat).
 */
export function chunkSizeFor(size: number): number {
  let cs = BINARY_CHUNK_SIZE;
  while (cs < MAX_CHUNK_SIZE && Math.ceil(size / cs) > SOFT_MAX_PARTS) cs *= 2;
  return cs;
}

/** Wie viele Stücke ergibt eine Größe? (Mindestens eines, auch bei 0 Bytes.) */
export function chunkPartCount(size: number, chunkSize: number): number {
  return Math.max(1, Math.ceil(size / Math.max(1, chunkSize)));
}

// ── Stück-Kopf (mitversiegelt) ────────────────────────────────────────────────

/**
 * Objekt-Kennung eines Elements: die ersten 16 Bytes von SHA-256(Manifest-Pfad).
 * Bewusst ABGELEITET statt gewürfelt — so ist sie ohne zusätzlichen gemerkten
 * Zustand reproduzierbar (Wiederaufnahme, erneuter Anlauf) und ein zweiter
 * Anlauf auf denselben Pfad erzeugt keine Stücke, die zum Manifest nicht passen.
 * Sie muss nicht geheim sein: fälschen kann ein Stück nur, wer den Schlüssel hat.
 */
export async function chunkObjectId(manifestKey: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(manifestKey) as BufferSource);
  return new Uint8Array(digest).slice(0, OBJECT_ID_BYTES);
}

/** Klartext eines Stücks: Kopf (Kennung/Nummer/Gesamt) + Nutzbytes. */
export function encodeChunkPart(
  objectId: Uint8Array,
  index: number,
  total: number,
  payload: ArrayBuffer,
): ArrayBuffer {
  const body = new Uint8Array(payload);
  const out = new Uint8Array(PART_HEADER_LEN + body.length);
  out.set(PART_MAGIC, 0);
  out.set(objectId, PART_MAGIC.length);
  const view = new DataView(out.buffer);
  view.setUint32(PART_MAGIC.length + OBJECT_ID_BYTES, index, false);
  view.setUint32(PART_MAGIC.length + OBJECT_ID_BYTES + 4, total, false);
  out.set(body, PART_HEADER_LEN);
  return out.buffer;
}

/**
 * Liest die Nutzbytes eines Stücks zurück und prüft dabei, dass es WIRKLICH das
 * erwartete Stück dieses Elements ist. Wirft sonst — ein vertauschtes,
 * fehlendes oder untergeschobenes Stück darf nie still zu Datenmüll werden.
 */
export function decodeChunkPart(
  objectId: Uint8Array,
  index: number,
  total: number,
  plain: ArrayBuffer,
): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(plain);
  if (buf.length < PART_HEADER_LEN) throw new ChunkedBinaryError('chunk_part_too_small');
  for (let i = 0; i < PART_MAGIC.length; i++) {
    if (buf[i] !== PART_MAGIC[i]) throw new ChunkedBinaryError('chunk_part_bad_magic');
  }
  for (let i = 0; i < OBJECT_ID_BYTES; i++) {
    if (buf[PART_MAGIC.length + i] !== objectId[i]) throw new ChunkedBinaryError('chunk_part_wrong_object');
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const gotIndex = view.getUint32(PART_MAGIC.length + OBJECT_ID_BYTES, false);
  const gotTotal = view.getUint32(PART_MAGIC.length + OBJECT_ID_BYTES + 4, false);
  if (gotIndex !== index) throw new ChunkedBinaryError(`chunk_part_wrong_index: ${gotIndex} != ${index}`);
  if (gotTotal !== total) throw new ChunkedBinaryError(`chunk_part_wrong_total: ${gotTotal} != ${total}`);
  return buf.subarray(PART_HEADER_LEN);
}

import { getAccountSecret } from '@/app/auth/account-secret';

// ── Hochladen ─────────────────────────────────────────────────────────────────

export interface ChunkedUploadOptions {
  /**
   * Wiederaufnahme: bei welchem Stück weitermachen. Die davor liegen schon
   * bestätigt oben — der Aufrufer führt diesen Stand (siehe `pending` im
   * Sicherungs-Zustand). Zu hoch angesetzt wäre gefährlich, zu niedrig kostet
   * nur einen erneuten Upload; darum zählt der Aufrufer erst NACH der Bestätigung hoch.
   */
  startAt?: number;
  /** Nach jedem bestätigten Stück: wie viele liegen jetzt oben. */
  onPart?: (done: number, total: number) => void;
  /**
   * 2949s: asked before every part. `true` stops the upload with
   * `chunk_deferred` before the next part goes out — the device went onto
   * mobile data in the middle of a large video. The parts already up stay;
   * the next run resumes at `startAt`.
   */
  shouldPause?: () => boolean;
}

/**
 * Lädt ein Element gestückelt hoch: jedes Stück für sich verschlüsselt und als
 * eigenes Objekt, das Manifest ZULETZT. Nie liegt mehr als ein Stück im
 * Speicher — `blob.slice()` liefert nur einen Ausschnitt, und erst `arrayBuffer()`
 * darauf holt Bytes.
 */
export async function uploadChunkedBinary(
  deps: ChunkTransferDeps,
  manifestKey: string,
  blob: Blob,
  meta: { itemId: string; updatedAt: string; deviceId: string },
  opts: ChunkedUploadOptions = {},
): Promise<{ parts: number; chunkSize: number }> {
  const size = blob.size;
  const chunkSize = chunkSizeFor(size);
  const total = chunkPartCount(size, chunkSize);
  const objectId = await chunkObjectId(manifestKey);
  const startAt = Math.max(0, Math.min(opts.startAt ?? 0, total));

  // 2949 (E F2): A fresh start may overwrite an element that already lies here
  // complete — after a change of the account secret the engine uploads every item
  // again under the SAME path, now sealed with the new key. From the first new part
  // on, an old marker would describe parts that no key opens together any more, and
  // the listing would still call the element "in the cloud" — the precondition for
  // dropping the local original. So the marker goes first; it comes back last, as
  // always. For a brand-new path this is one delete of nothing.
  // Best effort: a provider without delete permission must still get its backup
  // (the new marker overwrites the old one at the end). The guarantee that counts
  // does not hang on this delete — `ownBinaryItemsSealedWithCurrentSecret`
  // (account-secret.ts) only lists an item once its upload under the current
  // secret finished.
  if (startAt === 0 && deps.remove) {
    try { await deps.remove(manifestKey); } catch { /* see above */ }
  }

  // 2949 (E F2): All parts and the marker must be sealed under ONE account secret.
  // `deps.encrypt` derives the key from the secret that is current at each call, so
  // a rotation in the middle of this upload would leave old-key parts under a
  // new-key marker — an element listed as "in the cloud" that no device can put
  // together again. A change aborts the upload before the marker goes up; the
  // element counts as not backed up and the next run starts it from part 0.
  const secretAtStart = getAccountSecret();
  const assertSameSecret = (): void => {
    if (getAccountSecret() !== secretAtStart) throw new ChunkedBinaryError('chunk_secret_changed');
  };

  for (let index = startAt; index < total; index++) {
    assertSameSecret();
    if (opts.shouldPause?.()) throw new ChunkedBinaryError('chunk_deferred');
    const start = index * chunkSize;
    const slice = blob.slice(start, Math.min(start + chunkSize, size));
    const sealed = await deps.encrypt(encodeChunkPart(objectId, index, total, await slice.arrayBuffer()));
    await deps.upload(chunkPartKey(manifestKey, index), sealed);
    opts.onPart?.(index + 1, total);
  }

  // ZULETZT die Marke. Vorher gilt das Element als „noch nicht in der Cloud" —
  // ohne diese Reihenfolge dürfte die Speicher-Reduktion ein halb hochgeladenes
  // Element für gesichert halten und das letzte volle lokale Exemplar wegwerfen.
  const manifest: ChunkManifest = {
    v: 1,
    itemId: meta.itemId,
    updatedAt: meta.updatedAt,
    deviceId: meta.deviceId,
    size,
    chunkSize,
    parts: total,
  };
  const sealedManifest = await deps.encrypt(
    new TextEncoder().encode(JSON.stringify(manifest)).buffer as ArrayBuffer,
  );
  assertSameSecret();
  await deps.upload(manifestKey, sealedManifest);
  return { parts: total, chunkSize };
}

// ── Zurückholen ───────────────────────────────────────────────────────────────

/**
 * Holt ein gestückeltes Element zurück — Stück für Stück, nie am Stück im
 * Speicher. Jedes entschlüsselte Stück wird sofort ein eigener Blob-Teil; erst
 * am Ende entsteht daraus EIN Blob (der setzt die Teile per Referenz zusammen,
 * ohne sie erneut anzufassen).
 *
 * `expected` kommt aus dem PFAD (Element-Id, Änderungs-Zeit, Gerät). Weicht das
 * Manifest davon ab, wurde es verschoben oder untergeschoben → Abbruch statt
 * stiller Verwechslung.
 */
export async function downloadChunkedBinary(
  deps: ChunkTransferDeps,
  manifestKey: string,
  expected: { itemId: string; updatedAt: string; deviceId: string },
): Promise<Blob> {
  const manifest = await readChunkManifest(deps, manifestKey, expected);
  const objectId = await chunkObjectId(manifestKey);
  const parts: Blob[] = [];
  let assembled = 0;
  for (let index = 0; index < manifest.parts; index++) {
    const sealed = await deps.download(chunkPartKey(manifestKey, index));
    const payload = decodeChunkPart(objectId, index, manifest.parts, await deps.decrypt(sealed));
    assembled += payload.length;
    // Sofort ein Blob-Teil: die entschlüsselten Bytes werden nicht bis zum Ende
    // in einer Liste im Speicher gehalten, sondern wandern in die Blob-Ablage.
    parts.push(new Blob([payload]));
  }
  if (assembled !== manifest.size) {
    throw new ChunkedBinaryError(`chunk_size_mismatch: ${assembled} != ${manifest.size}`);
  }
  return new Blob(parts);
}

/** Lädt das Manifest, entschlüsselt es und prüft es gegen den Pfad. */
export async function readChunkManifest(
  deps: ChunkTransferDeps,
  manifestKey: string,
  expected: { itemId: string; updatedAt: string; deviceId: string },
): Promise<ChunkManifest> {
  const plain = await deps.decrypt(await deps.download(manifestKey));
  let manifest: ChunkManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(plain)) as ChunkManifest;
  } catch {
    throw new ChunkedBinaryError('chunk_manifest_unreadable');
  }
  if (manifest?.v !== 1) throw new ChunkedBinaryError(`chunk_manifest_version: ${manifest?.v}`);
  if (!Number.isInteger(manifest.parts) || manifest.parts < 1) throw new ChunkedBinaryError('chunk_manifest_bad_parts');
  if (!Number.isInteger(manifest.size) || manifest.size < 0) throw new ChunkedBinaryError('chunk_manifest_bad_size');
  if (manifest.itemId !== expected.itemId || manifest.deviceId !== expected.deviceId) {
    throw new ChunkedBinaryError('chunk_manifest_wrong_item');
  }
  // Der Pfad trägt den Zeitstempel nur in Millisekunden — also über die
  // Millisekunden vergleichen, nicht über die Zeichenkette.
  if (Date.parse(manifest.updatedAt) !== Date.parse(expected.updatedAt)) {
    throw new ChunkedBinaryError('chunk_manifest_wrong_version');
  }
  return manifest;
}
