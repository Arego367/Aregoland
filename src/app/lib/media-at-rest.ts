/**
 * Encryption at rest for media bytes kept in IndexedDB (2943 I, from Audit-2912).
 *
 * Chat media (`chat-media.ts`) and the outgoing file queue
 * (`pending-file-store.ts`) used to lie in IndexedDB as plaintext — anyone who
 * copied the browser profile (or a backup of it) had every photo, voice note
 * and attachment. They are now sealed with AES-GCM under ONE device-local key:
 *
 * - generated here once, **non-extractable** (`extractable: false`), and stored
 *   in its own IndexedDB database. IndexedDB keeps a `CryptoKey` by structured
 *   clone, which preserves the flag: the key can be USED by this origin, but
 *   its raw bytes can never be read out by script — not by our code, not by an
 *   injected one.
 * - never leaves the device and is never backed up. Backup/export paths read
 *   media through the normal get path (plaintext) and re-seal nothing; a
 *   restore on a new device seals under that device's key.
 * - if it is lost (site data cleared partially), sealed records cannot be
 *   opened: they read as "not here" and the normal retrieval path (own cloud,
 *   own devices) fetches them again.
 *
 * Every sealed piece carries associated data naming WHAT it is (`aad`): a
 * record copied under another id, or a blob segment moved, reordered or cut
 * off, fails to open instead of decrypting into the wrong place.
 */

const KEY_DB = "aregoland-at-rest-key";
const KEY_DB_VERSION = 1;
const KEY_STORE = "keys";
const KEY_ID = "media-v1";

/** Plaintext bytes per sealed blob segment. */
const SEGMENT_BYTES = 4 * 1024 * 1024;
const IV_BYTES = 12;
const TAG_BYTES = 16;

let keyPromise: Promise<CryptoKey> | null = null;

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(KEY_DB, KEY_DB_VERSION);
    req.onblocked = () => reject(new Error("at_rest_key_db_blocked"));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEY_STORE)) db.createObjectStore(KEY_STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Load the key, or create it on first use. Read-and-create happens in ONE
 * readwrite transaction: IndexedDB serialises those, so two tabs starting at
 * the same moment cannot each store their own key (the loser's records would
 * be unreadable for good). The candidate is generated before the transaction
 * because `generateKey` is async and would let the transaction auto-commit.
 */
async function loadOrCreateKey(): Promise<CryptoKey> {
  const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const db = await openKeyDb();
  return new Promise<CryptoKey>((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readwrite");
    const os = tx.objectStore(KEY_STORE);
    let chosen: CryptoKey | null = null;
    let readDone = false;
    let txDone = false;
    const finish = () => {
      if (!readDone || !txDone) return;
      if (chosen) resolve(chosen);
      else reject(new Error("at_rest_key_missing"));
    };
    const req = os.get(KEY_ID);
    req.onsuccess = () => {
      const existing = (req.result as { key?: CryptoKey } | undefined)?.key;
      if (existing) {
        chosen = existing;
      } else {
        os.put({ id: KEY_ID, key: fresh });
        chosen = fresh;
      }
      readDone = true;
      finish();
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => { txDone = true; finish(); };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

/** The device's at-rest key (created on first call). */
export function atRestKey(): Promise<CryptoKey> {
  if (!keyPromise) {
    keyPromise = loadOrCreateKey();
    // A failed attempt must not stick for the whole session.
    keyPromise.catch(() => { keyPromise = null; });
  }
  return keyPromise;
}

/** Drop the cached key — for tests that simulate a fresh start. */
export function forgetAtRestKeyForTests(): void { // test seam (2943l)
  keyPromise = null;
}

/** A sealed small value: random IV plus AES-GCM ciphertext (tag appended). */
export interface SealedBytes {
  iv: Uint8Array;
  data: ArrayBuffer;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function isSealedBytes(v: unknown): v is SealedBytes {
  return !!v && typeof v === "object"
    && (v as SealedBytes).iv instanceof Uint8Array
    && (v as SealedBytes).data instanceof ArrayBuffer;
}

export async function sealBytes(bytes: Uint8Array, aad: string): Promise<SealedBytes> {
  const key = await atRestKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
    key,
    bytes as Uint8Array<ArrayBuffer>,
  );
  return { iv, data };
}

export async function openBytes(sealed: SealedBytes, aad: string): Promise<Uint8Array> {
  const key = await atRestKey();
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sealed.iv as Uint8Array<ArrayBuffer>, additionalData: enc.encode(aad) },
    key,
    sealed.data,
  );
  return new Uint8Array(plain);
}

export async function sealText(text: string, aad: string): Promise<SealedBytes> {
  return sealBytes(enc.encode(text), aad);
}

export async function openText(sealed: SealedBytes, aad: string): Promise<string> {
  return dec.decode(await openBytes(sealed, aad));
}

function segmentAad(aad: string, index: number, last: boolean): string {
  return `${aad}|${index}|${last ? "end" : "more"}`;
}

/**
 * Seal a blob of any size, segment by segment — never the whole file in memory
 * at once. Layout: `iv ‖ ciphertext+tag` per segment, back to back. The
 * result is grown as a composed Blob, so each segment's buffer can be released
 * as soon as the browser has taken it over.
 */
export async function sealBlob(blob: Blob, aad: string): Promise<Blob> {
  const key = await atRestKey();
  const total = blob.size;
  let out = new Blob([]);
  let index = 0;
  let offset = 0;
  do {
    const end = Math.min(total, offset + SEGMENT_BYTES);
    const last = end >= total;
    const plain = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(segmentAad(aad, index, last)) },
      key,
      plain,
    );
    out = new Blob([out, iv, ct]);
    offset = end;
    index++;
  } while (offset < total);
  return out;
}

/** Counterpart of {@link sealBlob}. Throws if any segment is wrong, missing or out of place. */
export async function openBlob(sealed: Blob, aad: string, type: string): Promise<Blob> {
  const key = await atRestKey();
  const total = sealed.size;
  const step = IV_BYTES + SEGMENT_BYTES + TAG_BYTES;
  let out = new Blob([], { type });
  let index = 0;
  let offset = 0;
  do {
    const end = Math.min(total, offset + step);
    const last = end >= total;
    const piece = new Uint8Array(await sealed.slice(offset, end).arrayBuffer());
    if (piece.length < IV_BYTES + TAG_BYTES) throw new Error("at_rest_segment_short");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: piece.slice(0, IV_BYTES), additionalData: enc.encode(segmentAad(aad, index, last)) },
      key,
      piece.slice(IV_BYTES),
    );
    out = new Blob([out, plain], { type });
    offset = end;
    index++;
  } while (offset < total);
  return out;
}
