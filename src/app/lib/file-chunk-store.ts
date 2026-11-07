/**
 * Datei-Stück-Speicher — der Unterbau der torrent-artigen Datei-Übertragung
 * zwischen Nutzern.
 *
 * WARUM: Die Datei-Übertragung im Direkt-Chat war schon gestückelt (14-KB-Stücke
 * über den verschlüsselten DataChannel), hielt die Datei aber auf BEIDEN Seiten
 * als EINE Base64-Zeichenkette im Arbeitsspeicher — beim Absender aus
 * `readAsDataURL`, beim Empfänger als `chunks.join('')`. Das ist die eigentliche
 * Größen-Grenze: eine JS-Zeichenkette fasst rund 512 MB, und davon lagen
 * gleichzeitig mehrere Kopien da (Nachricht, Medien-Speicher, Wiederhol-Queue).
 * Eine Datei von 1 TB war damit unmöglich, ohne dass irgendwo eine Zahl stand.
 *
 * WIE: Die Bytes wandern nie mehr als Ganzes durch den Arbeitsspeicher.
 *  - ABSENDER liest die Quelle stückweise (`Blob.slice`) — immer nur ein Stück.
 *  - EMPFÄNGER sammelt die ankommenden Stücke zu Teilen von ~4 MB und legt jeden
 *    Teil sofort als Blob in IndexedDB. Am Ende wird aus den Teilen ein Blob
 *    zusammengesetzt; das kostet keine Bytes im Speicher (der Browser hält Blobs
 *    auf der Platte).
 *  - Bricht die Leitung ab, bleiben die schon abgelegten Teile liegen. Beim
 *    nächsten Versuch sagt der Empfänger, ab welchem Stück er weitermachen will
 *    (`beginIncoming` → Wiederaufnahme-Punkt) — genau das „Torrent-Gefühl":
 *    weitermachen statt von vorn.
 *
 * DAS DRAHT-FORMAT BLEIBT UNVERÄNDERT: Ein Stück ist weiterhin ein 14 000
 * Zeichen langes Base64-Teilstück, und die Teilstücke aneinandergereiht ergeben
 * exakt das Base64 der ganzen Datei. Das geht nur, weil die Roh-Stückgröße durch
 * 3 teilbar ist (10 500 = 14 000 / 4 * 3): dann endet kein Stück mit einem
 * `=`-Füllzeichen und die Reihung stimmt Zeichen für Zeichen mit dem alten Weg
 * überein. Ein Client aus der Zeit davor versteht die Stücke also weiterhin.
 *
 * EISERNE REGEL: Alles hier ist rein lokal. Kein Byte, kein Stück-Verzeichnis und
 * kein Fortschritt geht je an einen Server — der Wiederaufnahme-Punkt lebt beim
 * EMPFÄNGER und wird dem Absender direkt über die E2E-Leitung gesagt.
 */

const DB_NAME = "aregoland-file-chunks";
/** 1: `parts` (Roh-Bytes je Teil) + `meta` (ein Eintrag je Übertragung). */
const DB_VERSION = 1;
const PARTS = "parts";
const META = "meta";

/** Base64-Zeichen pro Draht-Stück — wie vor der Umstellung. */
export const WIRE_CHUNK_B64 = 14_000;
/**
 * Roh-Bytes pro Draht-Stück. Durch 3 teilbar, damit das Base64 eines Stücks
 * genau dem entsprechenden Abschnitt im Base64 der ganzen Datei entspricht
 * (kein Füllzeichen in der Mitte) — nur so bleibt das Draht-Format identisch.
 */
export const WIRE_CHUNK_RAW = (WIRE_CHUNK_B64 / 4) * 3;

/**
 * Wie viele Draht-Stücke zu EINEM abgelegten Teil zusammengefasst werden.
 * 400 × 10 500 B ≈ 4 MB: groß genug, dass eine 1-TB-Datei nicht in Millionen
 * IndexedDB-Zeilen zerfällt, klein genug, dass bei einem Abbruch höchstens
 * ~4 MB neu übertragen werden.
 */
export const PART_CHUNKS = 400;

/** Ab wann sich das Nachfragen des Wiederaufnahme-Punkts überhaupt lohnt. */
export const RESUME_MIN_BYTES = WIRE_CHUNK_RAW * PART_CHUNKS;

/**
 * Leseblock des Finger-Abdrucks (unten). Teil des FORMATS, nicht bloß eine
 * Puffergröße: beide Seiten müssen in denselben Blöcken rechnen, sonst kommt ein
 * anderer Wert heraus. Darum eine eigene Konstante und nicht `WIRE_CHUNK_RAW *
 * PART_CHUNKS` — die Draht-Stückgröße darf sich ändern, ohne dass jeder je
 * gerechnete Abdruck ungültig wird.
 */
export const FINGERPRINT_BLOCK = 4 * 1024 * 1024;

/**
 * So viele Stücke dürfen vorgezogen (also vor ihrem Vorgänger) eintreffen.
 * Der DataChannel liefert geordnet, aber das Entschlüsseln jedes Stücks ist
 * asynchron — die Handler können sich dabei überholen. Ein kleines Fenster
 * fängt das ab; läuft es über, gilt die Übertragung als gerissen und der
 * nächste Versuch setzt am letzten abgelegten Teil wieder auf.
 */
const REORDER_WINDOW = 512;

/** Angefangene Übertragungen fallen nach dieser Zeit weg (Platz zurückgeben). */
const STALE_MS = 7 * 24 * 60 * 60 * 1000;

// ── Base64 ───────────────────────────────────────────────────────────────────
// Bewusst lokal statt aus `room-task-attachments.ts` geliehen: das Modul zieht
// die ganze Haus-Anhang-Kette nach: dieser Speicher sitzt im heißen Empfangspfad
// und soll nichts davon laden.

export function bytesToBase64(bytes: Uint8Array): string {
  // Blockweise statt Byte für Byte: das läuft auch bei mehreren MB (kleine
  // Medien gehen hier durch, wenn sie zur DataURL werden) noch flott, ohne mit
  // einem zu großen Aufruf den Stapel zu sprengen.
  let bin = "";
  const BLOCK = 8192;
  for (let i = 0; i < bytes.length; i += BLOCK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + BLOCK));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ── Absender-Seite: stückweise lesen ────────────────────────────────────────

/**
 * 2943 (I MED 4): does an announced transfer make sense at all? A whole,
 * non-negative size and exactly the chunk count that size needs.
 */
export function isPlausibleIncoming(size: unknown, totalChunks: unknown): boolean {
  return (
    typeof size === "number" && Number.isSafeInteger(size) && size >= 0 &&
    typeof totalChunks === "number" && Number.isSafeInteger(totalChunks) &&
    totalChunks === Math.ceil(size / WIRE_CHUNK_RAW)
  );
}

/**
 * 2943 (I MED 4): the largest file this device takes in at all, whatever the
 * sender announces — a fixed bound, independent of the storage estimate.
 */
export const MAX_INCOMING_FILE_BYTES = 4 * 1024 * 1024 * 1024;

/**
 * 2943 (I MED 4): without a storage estimate (old engine, private mode) only
 * files up to this size are taken — a larger one is refused (fail closed)
 * instead of filling the disk blind.
 */
export const NO_ESTIMATE_MAX_BYTES = 256 * 1024 * 1024;

/** 2943 (I MED 4): why an incoming transfer was refused (told to the sender). */
export type IncomingRefusal = "invalid" | "too_large" | "no_storage";

/**
 * 2943 (I MED 4): `beginIncoming` refused the transfer for good — retrying the
 * same file cannot help, so the receiver tells the sender (p2p-manager).
 * Other errors (store not open) stay plain errors: a later attempt may work.
 */
export class IncomingRefusedError extends Error {
  constructor(readonly reason: IncomingRefusal) {
    super(`incoming transfer refused: ${reason}`);
    this.name = "IncomingRefusedError";
  }
}

/** 2943 (I MED 4): is there room for `bytes` more? `null` when the engine cannot say. */
async function roomFor(bytes: number): Promise<boolean | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (!est || typeof est.quota !== "number" || typeof est.usage !== "number") return null;
    return est.quota - est.usage >= bytes;
  } catch {
    return null;
  }
}

/** Wie viele Draht-Stücke eine Datei dieser Größe hat (0 Bytes → 0 Stücke). */
export function chunkCountForSize(size: number): number {
  return Math.ceil(size / WIRE_CHUNK_RAW);
}

/**
 * Das Base64 EINES Stücks — liest nur diesen Abschnitt der Quelle. Die Quelle
 * darf beliebig groß sein; im Speicher liegt immer nur ein Stück.
 */
export async function readChunkBase64(source: Blob, idx: number): Promise<string> {
  const start = idx * WIRE_CHUNK_RAW;
  const buf = await source.slice(start, start + WIRE_CHUNK_RAW).arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

/**
 * Eine Base64-Zeichenkette zu einem Blob — für die Bestands-Wege, die die Bytes
 * noch als Zeichenkette halten (alte Wiederhol-Queue, kleine Anhänge). Wird in
 * Abschnitten dekodiert, damit kein zweiter Riesen-Puffer entsteht.
 */
export function base64StringToBlob(b64: string, mime?: string): Blob {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < b64.length; i += WIRE_CHUNK_B64) {
    parts.push(base64ToBytes(b64.slice(i, i + WIRE_CHUNK_B64)));
  }
  return new Blob(parts as BlobPart[], mime ? { type: mime } : undefined);
}

// ── Finger-Abdruck einer Datei ──────────────────────────────────────────────

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

type Bytes = Uint8Array<ArrayBuffer>;

async function sha256(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)) as Bytes;
}

/**
 * Der Finger-Abdruck einer Datei — die Zahl, an der der Empfänger erkennt, dass
 * die zusammengesetzten Stücke WIRKLICH die Datei sind, die der Absender
 * gemeint hat.
 *
 * WARUM NICHT EINFACH SHA-256 ÜBER DIE DATEI: dafür müsste die ganze Datei
 * durch EINEN Hash-Aufruf laufen, und `crypto.subtle.digest` kann nur alles auf
 * einmal — die Bytes lägen wieder am Stück im Speicher, also genau die Grenze,
 * die hier fallen soll. Ein mitlaufender Hash aus einem fremden Paket wäre die
 * andere Möglichkeit; er rechnet in reinem JavaScript und damit um ein
 * Vielfaches langsamer als der eingebaute (bei 1 TB ist das der Unterschied
 * zwischen Minuten und Stunden).
 *
 * WIE STATTDESSEN: blockweise, und die Block-Abdrücke werden zu einer Kette
 * gefaltet — dasselbe Prinzip, mit dem auch Torrents die Stücke einer Datei
 * absichern (Abdruck je Stück statt einer über alles):
 *
 *   kette = 32 Null-Bytes
 *   je Block b (der Reihe nach):  kette = SHA256( kette ‖ SHA256(b) )
 *   Ergebnis = SHA256( kette ‖ Länge als Text )
 *
 * Die Länge kommt zum Schluss dazu, damit zwei Dateien, von denen die eine der
 * Anfang der anderen ist, sich sicher unterscheiden.
 *
 * Beide Seiten rechnen mit demselben `FINGERPRINT_BLOCK` — die Blockgröße ist
 * Teil des Formats.
 *
 * EISERNE REGEL: rein lokal. Der Abdruck reist mit der Nachricht (verschlüsselt
 * und von deren Signatur gedeckt), aber gerechnet wird er auf dem Gerät.
 */
export async function fileFingerprint(source: Blob): Promise<string> {
  let chain = new Uint8Array(32) as Bytes;
  for (let start = 0; start < source.size; start += FINGERPRINT_BLOCK) {
    const buf = await source.slice(start, start + FINGERPRINT_BLOCK).arrayBuffer();
    const blockHash = await sha256(new Uint8Array(buf) as Bytes);
    const joined = new Uint8Array(64) as Bytes;
    joined.set(chain, 0);
    joined.set(blockHash, 32);
    chain = await sha256(joined);
  }
  const sizeBytes = new TextEncoder().encode(String(source.size)) as Bytes;
  const tail = new Uint8Array(chain.length + sizeBytes.length) as Bytes;
  tail.set(chain, 0);
  tail.set(sizeBytes, chain.length);
  return toHex(await sha256(tail));
}

// ── Ablage ───────────────────────────────────────────────────────────────────

/** Kopfdaten einer laufenden Empfangs-Übertragung. */
export interface IncomingMeta {
  /** Übertragungs-Id = die Nachrichten-Id des Absenders (`chunkId` am Draht). */
  tid: string;
  fileName: string;
  fileMime: string;
  /** Roh-Größe der Datei in Bytes. */
  size: number;
  totalChunks: number;
}

interface StoredMeta extends IncomingMeta {
  /** Wie viele Teile schon abgelegt sind — daraus folgt der Wiederaufnahme-Punkt. */
  partCount: number;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Wie beim Medien-Speicher: ein Tab mit der alten Fassung darf die
    // Versions-Anhebung nicht ewig blockieren.
    req.onblocked = () => reject(new Error("file_chunk_db_blocked"));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PARTS)) db.createObjectStore(PARTS, { keyPath: ["tid", "part"] });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "tid" });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      // 4483: closed by the browser (its storage cleared, a disk error) — no
      // `versionchange` comes then. Kept, every later transaction threw „The
      // database connection is closing" until the page was reloaded: kind's
      // emulator took no file from kind2 for hours, and since that error is no
      // refusal, kind2 resent each picture without an end.
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const opening = dbPromise;
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function getMeta(db: IDBDatabase, tid: string): Promise<StoredMeta | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META, "readonly");
    const req = tx.objectStore(META).get(tid);
    req.onsuccess = () => resolve((req.result as StoredMeta) ?? null);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? new Error("chunk store transaction aborted")); // 2943 (I MED 5)
  });
}

function putMeta(db: IDBDatabase, meta: StoredMeta): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META, "readwrite");
    tx.objectStore(META).put(meta);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("chunk store transaction aborted")); // 2943 (I MED 5)
  });
}

/** Alle Teile einer Übertragung in Reihenfolge. */
function getParts(db: IDBDatabase, tid: string, count: number): Promise<Blob[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PARTS, "readonly");
    const os = tx.objectStore(PARTS);
    const out: Blob[] = new Array(count);
    let missing = false;
    // Ein Cursor über genau diese Übertragung: `[]` sortiert hinter jede Zahl,
    // deckt also alle Teil-Nummern ab (gleiches Muster wie im Medien-Speicher).
    const req = os.openCursor(IDBKeyRange.bound([tid, 0], [tid, []]));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) {
        for (let i = 0; i < count; i++) if (!out[i]) missing = true;
        resolve(missing ? [] : out);
        return;
      }
      const row = cur.value as { part: number; blob?: Blob; bytes?: Uint8Array };
      // 3375de: a part the store took only as bytes (see putPart) comes back as a Blob too.
      const blob = row.blob ?? (row.bytes ? new Blob([row.bytes as BlobPart]) : undefined);
      if (row.part < count && blob) out[row.part] = blob;
      cur.continue();
    };
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error ?? new Error("chunk store transaction aborted")); // 2943 (I MED 5)
  });
}

function putRow(db: IDBDatabase, row: { tid: string; part: number; blob?: Blob; bytes?: Uint8Array }): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PARTS, "readwrite");
    tx.objectStore(PARTS).put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("chunk store transaction aborted")); // 2943 (I MED 5)
  });
}

/**
 * One part on disk. 3375de: some stores refuse a Blob in IndexedDB — WebKit's
 * in-memory ones (Safari private browsing, an app's non-persistent store) fail
 * the put with a null error, measured on the iPhone (not a QuotaExceededError,
 * which stays a failure) — and the receiver then
 * dropped every file in silence while the sender waited „in Zustellung"
 * forever. The same bytes as a plain array are taken there, so the part goes
 * in that form; `getParts` turns either back into a Blob.
 */
async function putPart(db: IDBDatabase, tid: string, part: number, blob: Blob): Promise<void> {
  try {
    await putRow(db, { tid, part, blob });
  } catch (blobRefused) {
    // A full disk stays a failure — the bytes would not fit either.
    if ((blobRefused as { name?: string } | null)?.name === "QuotaExceededError") throw blobRefused;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    try {
      await putRow(db, { tid, part, bytes });
    } catch {
      throw blobRefused;
    }
  }
}

function deleteTransfer(db: IDBDatabase, tid: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([PARTS, META], "readwrite");
    tx.objectStore(META).delete(tid);
    const req = tx.objectStore(PARTS).openKeyCursor(IDBKeyRange.bound([tid, 0], [tid, []]));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      tx.objectStore(PARTS).delete(cur.primaryKey);
      cur.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("chunk store transaction aborted")); // 2943 (I MED 5)
  });
}

// ── Empfänger-Seite ──────────────────────────────────────────────────────────

/** Was zu einer laufenden Übertragung im Arbeitsspeicher steht. */
interface Live {
  meta: StoredMeta;
  /** Vorgezogene Stücke, die noch auf ihren Vorgänger warten. */
  waiting: Map<number, Uint8Array>;
  /** Stücke des angefangenen, noch nicht abgelegten Teils. */
  buffer: Uint8Array[];
  /** Nächstes erwartetes Stück. */
  nextIdx: number;
  /** Gerissen (Lücke zu groß) — nur noch Wiederaufnahme hilft. */
  broken: boolean;
  /** Schreib-Kette, damit Teile in Reihenfolge abgelegt werden. */
  tail: Promise<unknown>;
}

const live = new Map<string, Live>();

/**
 * Meldet eine eingehende Übertragung an und gibt zurück, ab welchem Stück der
 * Absender senden soll. Passt eine liegengebliebene Übertragung zur Ankündigung
 * (gleicher Name, gleiche Größe, gleiche Stückzahl), wird sie FORTGESETZT —
 * sonst frisch begonnen und der alte Rest weggeräumt.
 *
 * Der Wiederaufnahme-Punkt ist immer eine Teil-Grenze: nur vollständig abgelegte
 * Teile zählen. Ein halb gefüllter Teil aus dem letzten Anlauf lag nur im
 * Arbeitsspeicher und ist mit ihm weg.
 */
export async function beginIncoming(meta: IncomingMeta): Promise<number> {
  // 2943 (I MED 4): the sender's numbers are checked before anything is
  // stored. A count that does not fit the size let extra chunks in, and the
  // final size check then dropped the whole file silently.
  if (!isPlausibleIncoming(meta.size, meta.totalChunks)) {
    throw new IncomingRefusedError("invalid");
  }
  if (meta.size > MAX_INCOMING_FILE_BYTES) throw new IncomingRefusedError("too_large");
  const db = await openDb();
  const prev = await getMeta(db, meta.tid);
  const fits =
    prev &&
    prev.size === meta.size &&
    prev.totalChunks === meta.totalChunks &&
    prev.fileName === meta.fileName &&
    prev.fileMime === meta.fileMime;

  if (!fits && prev) await deleteTransfer(db, meta.tid);

  const partCount = fits ? prev.partCount : 0;
  // 2943 (I MED 4): only take what can be stored — the browser says how much
  // room is left. Without an estimate, a large file is refused (fail closed);
  // a small one goes on as before.
  const already = Math.min(partCount * PART_CHUNKS * WIRE_CHUNK_RAW, meta.size);
  const room = await roomFor(meta.size - already);
  if (room === false || (room === null && meta.size > NO_ESTIMATE_MAX_BYTES)) {
    throw new IncomingRefusedError("no_storage");
  }
  const stored: StoredMeta = { ...meta, partCount, updatedAt: Date.now() };
  await putMeta(db, stored);

  const nextIdx = Math.min(partCount * PART_CHUNKS, meta.totalChunks);
  live.set(meta.tid, {
    meta: stored,
    waiting: new Map(),
    buffer: [],
    nextIdx,
    broken: false,
    tail: Promise.resolve(),
  });
  return nextIdx;
}

/** Schreibt EINEN Teil samt fortgeschriebener Kopfdaten. */
async function writePart(meta: StoredMeta, part: number, blob: Blob): Promise<void> {
  const db = await openDb();
  await putPart(db, meta.tid, part, blob);
  // Kopfdaten ERST nach dem Teil: bricht es dazwischen ab, gilt der Teil als
  // nicht da und wird neu übertragen — nie andersherum (dann fehlten Bytes).
  await putMeta(db, meta);
}

/**
 * Legt den gefüllten Puffer als nächsten Teil ab. Die Schreibvorgänge hängen an
 * einer Kette: liefe der zweite Teil vor dem ersten durch, stünde in den
 * Kopfdaten am Ende die KLEINERE Teil-Zahl und die Wiederaufnahme setzte zu weit
 * vorn auf — Bytes doppelt oder gar nicht.
 */
function flushPart(l: Live): Promise<void> {
  const blob = new Blob(l.buffer as BlobPart[]);
  l.buffer = [];
  const part = l.meta.partCount;
  l.meta = { ...l.meta, partCount: part + 1, updatedAt: Date.now() };
  const snapshot = l.meta;
  const write = () => writePart(snapshot, part, blob);
  const run = l.tail.then(write, write);
  // 2943 (I LOW 7): a part that did not land leaves `partCount` one ahead of
  // the disk — every later part would sit at the wrong number. Broken instead;
  // the next attempt resumes from the last part that really is there.
  l.tail = run.catch(() => { l.broken = true; });
  return run;
}

/**
 * Nimmt ein angekommenes Stück an. Vorgezogene Stücke warten in einem kleinen
 * Fenster auf ihren Vorgänger; schon vorhandene werden übergangen (der
 * Wiederaufnahme-Punkt kann Doppel bringen).
 *
 * `false` heißt: die Übertragung ist gerissen (Lücke größer als das Fenster) —
 * der Aufrufer verwirft sie; der nächste Anlauf setzt am letzten Teil auf.
 */
export async function appendIncomingChunk(tid: string, idx: number, bytes: Uint8Array): Promise<boolean> {
  const l = live.get(tid);
  if (!l || l.broken) return false;
  // 2943 (I MED 4): an index outside the announced count, or a chunk of the
  // wrong length, is not part of this file — the transfer is broken, not
  // silently longer than announced.
  if (!Number.isInteger(idx) || idx < 0 || idx >= l.meta.totalChunks) { l.broken = true; return false; }
  const expectedLen = Math.min(WIRE_CHUNK_RAW, l.meta.size - idx * WIRE_CHUNK_RAW);
  if (bytes.length !== expectedLen) { l.broken = true; return false; }
  if (idx < l.nextIdx) return true; // Doppel — schon verarbeitet
  if (idx > l.nextIdx) {
    if (l.waiting.size >= REORDER_WINDOW) { l.broken = true; return false; }
    l.waiting.set(idx, bytes);
    return true;
  }

  let cur: Uint8Array | undefined = bytes;
  const writes: Promise<void>[] = [];
  while (cur) {
    l.buffer.push(cur);
    l.nextIdx++;
    if (l.buffer.length >= PART_CHUNKS) writes.push(flushPart(l));
    cur = l.waiting.get(l.nextIdx);
    if (cur) l.waiting.delete(l.nextIdx);
  }
  // Letzter Teil: der Rest-Puffer geht raus, sobald das letzte Stück da ist.
  if (l.nextIdx >= l.meta.totalChunks && l.buffer.length > 0) writes.push(flushPart(l));
  await Promise.all(writes);
  return true;
}

/** Sind alle Stücke da? (Ohne die Bytes anzufassen.) */
export function isIncomingComplete(tid: string): boolean {
  const l = live.get(tid);
  return !!l && !l.broken && l.nextIdx >= l.meta.totalChunks;
}

/**
 * Wie viele Bytes einer Übertragung schon auf der Platte liegen — OHNE dass
 * etwas laufen muss.
 *
 * Damit lässt sich einer angefangenen Datei ansehen, dass sie angefangen ist:
 * nach einem App-Neustart weiß niemand mehr, dass da 1,9 von 2,0 GB liegen —
 * die Teile sind da, es fragt nur keiner nach. Gezählt werden nur VOLLSTÄNDIGE
 * Teile; genau die überleben einen Abbruch, und genau ab dort setzt der nächste
 * Anlauf auf.
 *
 * `expectedSize` ist der Abgleich: passt die abgelegte Größe nicht zur
 * erwarteten, gehört der Rest zu einer anderen Datei (`beginIncoming` räumt ihn
 * beim nächsten Anlauf weg) und zählt hier als nichts.
 */
export async function incomingStoredBytes(tid: string, expectedSize: number): Promise<number> {
  try {
    const db = await openDb();
    const meta = await getMeta(db, tid);
    if (!meta || meta.size !== expectedSize) return 0;
    return Math.min(meta.partCount * PART_CHUNKS * WIRE_CHUNK_RAW, meta.size);
  } catch {
    return 0;
  }
}

/**
 * Das nächste Stück, das WIRKLICH fehlt — der Wiederaufnahme-Punkt für eine
 * laufende Übertragung.
 *
 * Wichtig ist der Unterschied zur höchsten angekommenen Stück-Nummer: Stücke
 * können sich überholen (das Entschlüsseln ist asynchron), dann liegt eine
 * höhere Nummer schon da, während eine niedrigere noch fehlt. Wer beim erneuten
 * Nachfragen die höchste nennt, überspringt die Lücke. `null`, wenn zu dieser
 * Kennung nichts läuft.
 */
export function incomingNextIndex(tid: string): number | null {
  const l = live.get(tid);
  return l ? l.nextIdx : null;
}

/**
 * Setzt die abgelegten Teile zu EINEM Blob zusammen. `null`, wenn etwas fehlt
 * oder die Größe nicht stimmt — dann ist nichts halb Fertiges unterwegs, der
 * nächste Anlauf holt die Datei erneut.
 *
 * Das Zusammensetzen kopiert keine Bytes: ein Blob aus Blobs verweist auf die
 * abgelegten Teile.
 *
 * 3425bh: DARUM bleiben die Teile hier liegen — der Aufrufer räumt sie mit
 * {@link dropIncoming} weg, sobald er die Bytes im Medien-Speicher abgelegt hat.
 * In WebKit verweist ein aus IndexedDB gelesener Blob auf die Datei der
 * Datenbank selbst: wurde der Datensatz gelöscht, war der zusammengesetzte Blob
 * tot (`NotFoundError` beim Lesen; gemessen in der Linux-App). Das Versiegeln
 * scheiterte, die Nachricht ging ohne `mediaId` in den Verlauf, und nach einem
 * Neustart stand „Wird geladen …“ für immer. Chromium hält den Blob am Leben;
 * dort ändert das Liegenlassen nichts. Bleibt das Wegräumen aus (App beendet),
 * nimmt `sweepStaleIncoming` die Teile nach der Frist.
 */
export async function finishIncoming(tid: string): Promise<Blob | null> {
  const l = live.get(tid);
  if (!l) return null;
  live.delete(tid);
  if (l.broken) return null;
  try {
    await l.tail;
    const db = await openDb();
    const meta = await getMeta(db, tid);
    if (!meta) return null;
    const parts = await getParts(db, tid, meta.partCount);
    if (parts.length !== meta.partCount) return null;
    const blob = new Blob(parts as BlobPart[], { type: meta.fileMime || "application/octet-stream" });
    if (blob.size !== meta.size) return null;
    return blob;
  } catch {
    return null;
  }
}

/** Wirft eine Übertragung samt Teilen weg (Abbruch, Doppel-Zustellung). */
export async function dropIncoming(tid: string): Promise<void> {
  live.delete(tid);
  try {
    const db = await openDb();
    await deleteTransfer(db, tid);
  } catch { /* nichts abzuräumen */ }
}

/**
 * Räumt angefangene Übertragungen weg, die niemand mehr fortsetzt. Ohne das
 * bliebe der Anfang einer abgebrochenen Riesen-Datei für immer auf der Platte.
 *
 * `keepTids` ist die Antwort auf „aufgegeben oder nur pausiert?". Die Frist
 * allein kann das nicht unterscheiden: `updatedAt` rückt nur vor, wenn ein Teil
 * ABGELEGT wird — eine Übertragung, die seit Tagen auf Netz wartet, altert
 * darum genau wie eine, die niemand mehr will. Wer 900 GB geladen hat und eine
 * Woche offline ist, verlöre sie und finge bei null an.
 *
 * Wer eine Übertragung noch will, sagt es also über diese Menge; der Speicher
 * selbst kann es nicht wissen (er kennt nur Kennungen). Der Haus-Chat füllt sie
 * aus seinem Verlauf (`collectWantedFileTransfers`, space-chat-files.ts); ohne
 * Angabe bleibt es bei der reinen Frist.
 */
export async function sweepStaleIncoming(
  now: number = Date.now(),
  keepTids?: ReadonlySet<string>,
): Promise<void> {
  let db: IDBDatabase;
  try { db = await openDb(); } catch { return; }
  const stale: string[] = await new Promise((resolve) => {
    const out: string[] = [];
    const tx = db.transaction(META, "readonly");
    const req = tx.objectStore(META).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      const m = cur.value as StoredMeta;
      const wanted = keepTids?.has(m.tid) ?? false;
      if (!wanted && now - (m.updatedAt ?? 0) > STALE_MS && !live.has(m.tid)) out.push(m.tid);
      cur.continue();
    };
    req.onerror = () => resolve(out);
  });
  for (const tid of stale) await deleteTransfer(db, tid).catch(() => {});
}

/**
 * Gibt Platz zurück, indem angefangene Übertragungen von HINTEN gekürzt werden
 * — kälteste zuerst, und nur so viel wie nötig.
 *
 * WARUM DAS DER ERSTE POSTEN BEIM PLATZNOT-RÄUMEN IST: ein halb geladener Teil
 * ist nie das einzige Exemplar von irgendetwas. Die Datei liegt vollständig bei
 * den anderen, ihr Abdruck steht in der Nachricht — geholt werden kann sie
 * jederzeit wieder. Verloren geht Fortschritt, nicht Inhalt. Ein Foto dagegen,
 * das auf sein Spiegelbild reduziert wird, ist in Voll-Auflösung weg. Wer beides
 * gegeneinander abwägt, räumt hier zuerst.
 *
 * VON HINTEN, NICHT DIE GANZE ÜBERTRAGUNG: der Wiederaufnahme-Punkt ist die Zahl
 * der abgelegten Teile, die Teile selbst liegen der Reihe nach. Die letzten
 * wegzunehmen und die Zahl zu senken lässt einen kleineren, aber vollständigen
 * Anfang stehen. Sonst kostete es 900 GB Fortschritt, um 1 GB frei zu machen.
 *
 * Laufende Übertragungen (`live`) bleiben unangetastet — ihnen unter den Füßen
 * wegzuräumen risse den Anlauf, der gerade läuft.
 *
 * Gibt die tatsächlich freigemachten Bytes zurück.
 */
export async function evictColdestIncomingParts(toFree: number): Promise<number> {
  if (toFree <= 0) return 0;
  let db: IDBDatabase;
  try { db = await openDb(); } catch { return 0; }
  const metas: StoredMeta[] = await new Promise((resolve) => {
    const out: StoredMeta[] = [];
    const tx = db.transaction(META, "readonly");
    const req = tx.objectStore(META).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      const m = cur.value as StoredMeta;
      if (m.partCount > 0 && !live.has(m.tid)) out.push(m);
      cur.continue();
    };
    req.onerror = () => resolve(out);
  });
  metas.sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0)); // kälteste zuerst
  let freed = 0;
  for (const meta of metas) {
    if (freed >= toFree) break;
    let parts = meta.partCount;
    while (parts > 0 && freed < toFree) {
      const part = parts - 1;
      // Der letzte Teil kann kürzer sein als die anderen; für die Buchführung
      // genügt die Regel-Größe (der Rest ist Rundung, kein Loch).
      const size = Math.min(PART_CHUNKS * WIRE_CHUNK_RAW, Math.max(0, meta.size - part * PART_CHUNKS * WIRE_CHUNK_RAW));
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(PARTS, "readwrite");
          tx.objectStore(PARTS).delete([meta.tid, part]);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error ?? new Error("chunk store transaction aborted")); // 2943 (I MED 5)
        });
      } catch {
        break; // dieser Topf klemmt — nächste Übertragung
      }
      parts = part;
      freed += size;
      // Kopfdaten NACH dem Löschen fortschreiben: bricht es dazwischen ab, gilt
      // der Teil als noch da und wird beim nächsten Anlauf überschrieben — nie
      // andersherum (dann behauptete der Wiederaufnahme-Punkt Bytes, die fehlen).
      try {
        await putMeta(db, { ...meta, partCount: parts, updatedAt: meta.updatedAt });
      } catch {
        break;
      }
    }
    if (parts === 0) await deleteTransfer(db, meta.tid).catch(() => {});
  }
  return freed;
}

/** Nur für Tests: den Arbeitsspeicher-Stand zurücksetzen. */
export function __resetLiveTransfers(): void {
  live.clear();
  dbPromise = null;
}
