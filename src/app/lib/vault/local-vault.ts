/**
 * The device vault for `localStorage` (`0 App Module.md` 0.88).
 *
 * Opened once at boot, before any app module loads (`src/main.tsx`). From then
 * on `Storage.prototype` answers `window.localStorage` from a decrypted view in
 * memory, and every write is sealed synchronously and stored in the same call:
 * a full quota still throws at the caller, and a value is on disk when
 * `setItem` returns (0.48). What lies in the browser's store afterwards is the
 * header, the short list of plain keys below, and sealed entries — no key
 * names, no values.
 *
 * The chat texts have a second home (7123): the same sealed entries, but in
 * IndexedDB (`large-store.ts`), which does not end at 5 MiB. Both homes are
 * read before the app starts, so the view answers for both alike. A write there
 * is on its way when `setItem` returns, not on disk: whoever promises
 * something on its strength (a receipt) waits for {@link largeWritesSettled}
 * and asks {@link largeEntryKept}.
 *
 * Deliberately free of app imports: everything here runs before the app code
 * and must not read the store before it is open.
 */

import { chacha20Poly1305Open, chacha20Poly1305Seal, hmacSha256 } from './sync-crypto';
import { bytesToDense, denseLength, denseToBytes } from './dense';
import {
  VAULT_HEADER_KEY, headerMacValid, parseHeader, serializeHeader, signHeader, vaultSubkey,
  type VaultHeader,
} from './header';
import { vaultProviders, type VaultProvider } from './providers';
import { LARGE_DB, LargeStore, isLargeName, mergeLargeCopies, withLargeStore } from './large-store';

/** Prefix of every sealed entry's stored name. */
export const VAULT_ENTRY_PREFIX = 'av1.';

/**
 * Keys that stay in the clear, each with the reason. A key belongs here only if
 * something must read it before the vault can open, and it is neither content
 * nor a secret. (The smoke that held every reason to a sentence was deleted by
 * the cut 2870a69d.)
 */
export const VAULT_PLAIN_KEYS: Readonly<Record<string, string>> = {
  aregoland_dark_mode:
    'Read by public/boot-theme.js, a classic script that runs before any module, to paint the start screen light, dark or as the device is set. A theme choice, no content.',
  aregoland_boot_language:
    'Read by boot-notice.ts when the vault does not open or another window holds the app, to say so in the chosen language. A copy of the language code, no content; the choice itself stays sealed.',
};

const FORMAT = 1;
const FLAG_UTF16 = 1;
/**
 * 7123: a chat entry in `localStorage` that is NEWER than its large home, which
 * refused the write — it wins at the next start. Without this flag such an entry
 * is the old state being moved, or one a page of an older version wrote.
 */
const FLAG_NEWER = 2;
/** 7123: together with FLAG_NEWER — the large home refused the removal; the entry there is to go. */
const FLAG_GONE = 4;
const KNOWN_FLAGS = FLAG_UTF16 | FLAG_NEWER | FLAG_GONE;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** format + flags + nonce + tag + name length */
const ENTRY_OVERHEAD = 2 + NONCE_BYTES + TAG_BYTES + 4;
const STORED_NAME_LENGTH = VAULT_ENTRY_PREFIX.length + denseLength(16);
const LOCK_NAME = 'aregoland-vault';

/**
 * No raw value the vault writes is longer than this (5393). Apple's WebKit
 * (Mac app, Safari, iPhone) keeps a localStorage value of at most 1 KB in
 * memory and reads a longer one from disk on every overwrite or removal —
 * through a cached statement left on its row, so the read transaction never
 * ends and the database's WAL is never checkpointed (card 4.126 `ls-wal`; the
 * Mac test app's WAL stood at 2.45 GB after 16 h). Dense characters are
 * U+0800 and up, a 16-bit string, 2 bytes each: 512 characters are 1 KB.
 */
export const MAX_RAW_CHARS = 512;
/** Sealed bytes one raw value holds: `denseLength(958)` is 512. */
const PART_BYTES = 958;
/** First byte of a head: the sealed entry lies in parts. */
const PARTS_HEAD = 2;
const PARTS_TAG_BYTES = 4;
/** format + tag + u32le part count */
const HEAD_BYTES = 1 + PARTS_TAG_BYTES + 4;
/** A part's stored name: `<stored name>.<8 hex tag>.<n>`, without the digits of n. */
const PART_NAME_BASE_LENGTH = STORED_NAME_LENGTH + 1 + PARTS_TAG_BYTES * 2 + 1;
/**
 * Parts no head names are dropped this long after the opening, once more
 * unnamed then: another tab may be writing them right now, its head comes last.
 */
const ORPHAN_SWEEP_DELAY_MS = 10_000;

export type VaultOpenFailure =
  /** The header is there but not readable. */
  | 'header_unreadable'
  /** Sealed entries exist, but the header that opens them is gone. */
  | 'header_missing'
  /** No slot of this device opens the data key. */
  | 'locked'
  /** The header does not match its data key — it was changed from outside. */
  | 'header_tampered'
  /** The store is too full to hold even the header. */
  | 'storage_full'
  /** No secure random source. */
  | 'no_crypto';

export type VaultOpenResult =
  | { state: 'open'; provider: string; hardware: boolean; migratedNow: number; notAccepted: number; unreadable: number }
  /** The key store cannot be used at all (blocked); the app runs as it did without one. */
  | { state: 'unavailable' }
  | { state: 'failed'; reason: VaultOpenFailure };

interface RawStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
}

interface OpenVault {
  store: Storage;
  raw: RawStorage;
  header: VaultHeader;
  dek: Uint8Array;
  valueKey: Uint8Array;
  nameKey: Uint8Array;
  provider: string;
  hardware: boolean;
  view: Map<string, string>;
  storedByName: Map<string, string>;
  nameByStored: Map<string, string>;
  keysCache: string[] | null;
  /** The chat texts' home; `null` where the browser has no IndexedDB (they lie in `localStorage` then). */
  large: LargeHome | null;
}

/** 7123: what this page knows of the entries in the large home. */
interface LargeHome {
  store: LargeStore;
  /** Stored names there → the sealed bytes, kept only where the native mirror reads them. */
  held: Map<string, Uint8Array | null>;
  /** The number of the latest write per name: an older one's outcome no longer counts. */
  latest: Map<string, number>;
  seq: number;
  running: Set<Promise<void>>;
  /** Names whose current value lies in neither home. */
  lost: Set<string>;
  retry: ReturnType<typeof setTimeout> | null;
}

let vault: OpenVault | null = null;
/**
 * A listener hears the stored name, and — for a write or a removal through the
 * page — the name the page used (4488: the native mirror slows the diagnostics
 * keys down by it). A clear and the vault's own keys come without one.
 */
type RawListener = (rawKey: string, name?: string) => void;
const rawListeners = new Set<RawListener>();

const utf8Encoder = new TextEncoder();
// ignoreBOM: a value that starts with U+FEFF is the person's text, not a byte-
// order mark — without it the decoder dropped that character on every read
// (found by the core's vault vectors, 3642k; the core keeps it).
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// ── Encoding ────────────────────────────────────────────────────────────────

function isPlainKey(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(VAULT_PLAIN_KEYS, name);
}

function isWellFormed(s: string): boolean {
  const native = (s as unknown as { isWellFormed?: () => boolean }).isWellFormed;
  if (typeof native === 'function') return native.call(s);
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
}

function utf16Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[i * 2] = c;
    out[i * 2 + 1] = c >>> 8;
  }
  return out;
}

/** Exact inverse of {@link utf16Bytes}, lone surrogates included (a decoder would replace them). */
function fromUtf16Bytes(bytes: Uint8Array): string {
  const units = new Array<number>(bytes.length / 2);
  for (let i = 0; i < units.length; i++) units[i] = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
  let out = '';
  for (let i = 0; i < units.length; i += 0x2000) out += String.fromCharCode.apply(null, units.slice(i, i + 0x2000));
  return out;
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) { n += 4; i++; } else n += 3;
    } else n += 3;
  }
  return n;
}

function storedKeyFor(v: OpenVault, name: string): string {
  const known = v.storedByName.get(name);
  if (known !== undefined) return known;
  const digest = hmacSha256(v.nameKey, utf16Bytes(name)).subarray(0, 16);
  const stored = VAULT_ENTRY_PREFIX + bytesToDense(digest);
  v.storedByName.set(name, stored);
  v.nameByStored.set(stored, name);
  return stored;
}

function entryAad(flags: number, storedKey: string): Uint8Array {
  const key = utf16Bytes(storedKey);
  const aad = new Uint8Array(2 + key.length);
  aad[0] = FORMAT;
  aad[1] = flags;
  aad.set(key, 2);
  return aad;
}

function sealEntry(v: OpenVault, storedKey: string, name: string, value: string, extraFlags = 0): Uint8Array {
  const flags = (isWellFormed(value) ? 0 : FLAG_UTF16) | extraFlags;
  const nameBytes = utf16Bytes(name);
  let plain: Uint8Array;
  if (flags & FLAG_UTF16) {
    const valueBytes = utf16Bytes(value);
    plain = new Uint8Array(4 + nameBytes.length + valueBytes.length);
    plain.set(valueBytes, 4 + nameBytes.length);
  } else {
    const buf = new Uint8Array(4 + nameBytes.length + value.length * 3);
    const { written } = utf8Encoder.encodeInto(value, buf.subarray(4 + nameBytes.length));
    plain = buf.subarray(0, 4 + nameBytes.length + (written ?? 0));
  }
  new DataView(plain.buffer, plain.byteOffset, 4).setUint32(0, nameBytes.length, true);
  plain.set(nameBytes, 4);
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const sealed = chacha20Poly1305Seal(v.valueKey, nonce, plain, entryAad(flags, storedKey));
  const out = new Uint8Array(2 + NONCE_BYTES + sealed.length);
  out[0] = FORMAT;
  out[1] = flags;
  out.set(nonce, 2);
  out.set(sealed, 2 + NONCE_BYTES);
  return out;
}

function openEntry(v: OpenVault, storedKey: string, storedValue: string): { name: string; value: string } | null {
  return openEntryBytes(v, storedKey, denseToBytes(storedValue));
}

function openEntryBytes(v: OpenVault, storedKey: string, bytes: Uint8Array | null): { name: string; value: string; flags: number } | null {
  if (!bytes || bytes.length < ENTRY_OVERHEAD || bytes[0] !== FORMAT) return null;
  const flags = bytes[1];
  if (flags & ~KNOWN_FLAGS) return null;
  const plain = chacha20Poly1305Open(v.valueKey, bytes.subarray(2, 2 + NONCE_BYTES), bytes.subarray(2 + NONCE_BYTES), entryAad(flags, storedKey));
  if (!plain || plain.length < 4) return null;
  const nameLength = new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0, true);
  if (nameLength % 2 || 4 + nameLength > plain.length) return null;
  const name = fromUtf16Bytes(plain.subarray(4, 4 + nameLength));
  // The name inside must hash back to the name outside; otherwise the entry
  // was sealed for another place.
  if (storedKeyFor(v, name) !== storedKey) return null;
  const valueBytes = plain.subarray(4 + nameLength);
  let value: string;
  if (flags & FLAG_UTF16) {
    if (valueBytes.length % 2) return null;
    value = fromUtf16Bytes(valueBytes);
  } else {
    try { value = utf8Decoder.decode(valueBytes); } catch { return null; }
  }
  return { name, value, flags };
}

// ── Parts: a sealed entry above MAX_RAW_CHARS (5393) ─────────────────────────
//
// A sealed entry whose dense form is longer than MAX_RAW_CHARS lies as a head
// under its stored name (format PARTS_HEAD, a fresh tag, the part count) and
// its sealed bytes cut into parts of PART_BYTES, each its own dense value
// under `<stored name>.<tag>.<n>`. The sealed bytes are the same as in one
// piece, so the AEAD over the whole still decides whether the entry is read.
// A write puts the new parts first, then the head, then removes the old parts:
// an interrupted write leaves parts no head names, never a head without parts.
// Only a store too full for both goes over the old parts in place (5405).

interface PartsHead { tag: string; count: number }

/** Is `rawKey` a part of a sealed entry (no dense character is a dot)? */
export function isVaultPartKey(rawKey: string): boolean {
  return isPartKey(rawKey);
}

function isPartKey(rawKey: string): boolean {
  return rawKey.length > STORED_NAME_LENGTH && rawKey.startsWith(VAULT_ENTRY_PREFIX) && rawKey.charCodeAt(STORED_NAME_LENGTH) === 0x2e;
}

function partKey(storedKey: string, tag: string, n: number): string {
  return `${storedKey}.${tag}.${n}`;
}

function parseHead(value: string | null): PartsHead | null {
  if (value === null || value.length > denseLength(HEAD_BYTES)) return null;
  const b = denseToBytes(value);
  if (!b || b.length !== HEAD_BYTES || b[0] !== PARTS_HEAD) return null;
  const count = new DataView(b.buffer, b.byteOffset + 1 + PARTS_TAG_BYTES, 4).getUint32(0, true);
  if (count < 1) return null;
  return { tag: bytesToHex(b.subarray(1, 1 + PARTS_TAG_BYTES)), count };
}

function headValue(tag: Uint8Array, count: number): string {
  const b = new Uint8Array(HEAD_BYTES);
  b[0] = PARTS_HEAD;
  b.set(tag, 1);
  new DataView(b.buffer, 1 + PARTS_TAG_BYTES, 4).setUint32(0, count, true);
  return bytesToDense(b);
}

/** The sealed bytes under `storedKey` whose raw value is `value`; `null` when absent, not dense or a part is missing. */
function readSealedBytes(raw: RawStorage, storedKey: string, value: string | null): Uint8Array | null {
  if (value === null) return null;
  const head = parseHead(value);
  if (!head) return denseToBytes(value);
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let n = 0; n < head.count; n++) {
    const chunk = denseToBytes(raw.get(partKey(storedKey, head.tag, n)) ?? '');
    if (!chunk) return null;
    chunks.push(chunk);
    length += chunk.length;
  }
  const out = new Uint8Array(length);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

function removeParts(raw: RawStorage, storedKey: string, head: PartsHead | null): void {
  if (!head) return;
  for (let n = 0; n < head.count; n++) {
    try { raw.remove(partKey(storedKey, head.tag, n)); } catch { /* the sweep takes it */ }
  }
}

/**
 * Store sealed bytes under `storedKey`, in one value or in parts. Throws like
 * the plain store when the quota is full; what this write put down is taken
 * back then, and the entry before stays as it was.
 *
 * 5405: fresh parts lie next to the old ones until the head moves, so an
 * overwrite needs the room of both. When the store refuses that and the old
 * entry lies in parts too, the write goes over the old parts in place instead
 * (`putOverOldParts`) — the same room a plain overwrite needs.
 */
function putSealed(raw: RawStorage, storedKey: string, bytes: Uint8Array): void {
  const old = parseHead(raw.get(storedKey));
  if (bytes.length <= PART_BYTES) {
    raw.set(storedKey, bytesToDense(bytes));
  } else {
    let tagBytes: Uint8Array;
    let tag: string;
    do {
      tagBytes = crypto.getRandomValues(new Uint8Array(PARTS_TAG_BYTES));
      tag = bytesToHex(tagBytes);
    } while (old && old.tag === tag);
    const count = Math.ceil(bytes.length / PART_BYTES);
    let written = 0;
    try {
      for (; written < count; written++) {
        raw.set(partKey(storedKey, tag, written), bytesToDense(bytes.subarray(written * PART_BYTES, (written + 1) * PART_BYTES)));
      }
      raw.set(storedKey, headValue(tagBytes, count));
    } catch (error) {
      removeParts(raw, storedKey, { tag, count: written });
      if (!old || !isQuotaError(error)) throw error;
      putOverOldParts(raw, storedKey, bytes, old, tagBytesOf(old.tag), count);
      return;
    }
  }
  removeParts(raw, storedKey, old);
}

/**
 * Write `bytes` over the old entry's own parts and tag (5405), for a store too
 * full for fresh parts beside them. A refused setItem leaves its key as it
 * was, so the writes that need more room go first: the parts the old entry
 * does not have, then the old last part (the only old one that may be
 * shorter). Until the first old part is replaced, a refusal takes back what
 * was put down and the entry before stays readable; after it every write is
 * the same size or smaller, then the head, then the old parts beyond the new
 * count go.
 */
function putOverOldParts(raw: RawStorage, storedKey: string, bytes: Uint8Array, old: PartsHead, tagBytes: Uint8Array, count: number): void {
  const chunk = (n: number) => bytesToDense(bytes.subarray(n * PART_BYTES, (n + 1) * PART_BYTES));
  const added: number[] = [];
  for (let n = old.count; n < count; n++) added.push(n);
  const order = [...added];
  if (old.count - 1 < count) order.push(old.count - 1);
  for (let n = 0; n < Math.min(count, old.count - 1); n++) order.push(n);
  let replaced = false;
  try {
    for (const n of order) {
      raw.set(partKey(storedKey, old.tag, n), chunk(n));
      if (n < old.count) replaced = true;
    }
    raw.set(storedKey, headValue(tagBytes, count));
  } catch (error) {
    if (!replaced) {
      for (const n of added) { try { raw.remove(partKey(storedKey, old.tag, n)); } catch { /* the sweep takes it */ } }
    }
    throw error;
  }
  for (let n = count; n < old.count; n++) {
    try { raw.remove(partKey(storedKey, old.tag, n)); } catch { /* the sweep takes it */ }
  }
}

function tagBytesOf(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function removeSealed(raw: RawStorage, storedKey: string): void {
  const old = parseHead(raw.get(storedKey));
  raw.remove(storedKey);
  removeParts(raw, storedKey, old);
}

/**
 * Drop the parts no head names. A part is kept while its stored name holds a
 * value the vault cannot place (a newer format): kept, never deleted (P16).
 * Returns how many such orphans lie there (with `drop`: were removed).
 */
function sweepOrphanParts(raw: RawStorage, drop: boolean): number {
  const heads = new Map<string, PartsHead | 'keep' | null>();
  let orphans = 0;
  for (const k of raw.keys()) {
    if (!isPartKey(k)) continue;
    const storedKey = k.slice(0, STORED_NAME_LENGTH);
    let head = heads.get(storedKey);
    if (head === undefined) {
      const value = raw.get(storedKey);
      head = parseHead(value);
      if (!head && value !== null) {
        const b = denseToBytes(value);
        if (!b || b[0] !== FORMAT) head = 'keep';
      }
      heads.set(storedKey, head);
    }
    if (head === 'keep') continue;
    if (head) {
      const rest = k.slice(STORED_NAME_LENGTH + 1);
      const dot = rest.indexOf('.');
      const n = Number(rest.slice(dot + 1));
      if (dot > 0 && rest.slice(0, dot) === head.tag && Number.isInteger(n) && n >= 0 && n < head.count && partKey(storedKey, head.tag, n) === k) continue;
    }
    orphans++;
    if (drop) { try { raw.remove(k); } catch { /* next start */ } }
  }
  return orphans;
}

// ── Public reading of the state ──────────────────────────────────────────────

/** Is the vault open in this page? */
export function isVaultOpen(): boolean {
  return vault !== null;
}

/**
 * Characters a write of `value` under `name` occupies in the browser's store.
 * The quota counts these, not the plaintext (0.48 reasons about freed room).
 * Computed without encrypting. A chat text costs nothing there (7123).
 */
export function localStoreCost(name: string, value: string): number {
  if (vault?.large && isLargeName(name)) return 0;
  if (!vault || isPlainKey(name)) return name.length + value.length;
  const valueBytes = isWellFormed(value) ? utf8Length(value) : value.length * 2;
  const bytes = ENTRY_OVERHEAD + name.length * 2 + valueBytes;
  if (bytes <= PART_BYTES) return STORED_NAME_LENGTH + denseLength(bytes);
  const count = Math.ceil(bytes / PART_BYTES);
  let chars = STORED_NAME_LENGTH + denseLength(HEAD_BYTES);
  for (let n = 0; n < count; n++) {
    const chunk = n < count - 1 ? PART_BYTES : bytes - n * PART_BYTES;
    chars += PART_NAME_BASE_LENGTH + String(n).length + denseLength(chunk);
  }
  return chars;
}

// ── Raw access for the native mirror ─────────────────────────────────────────

/** Is `rawKey` something the vault owns in the browser's store? */
export function isVaultRawKey(rawKey: string): boolean {
  return rawKey === VAULT_HEADER_KEY || rawKey.startsWith(VAULT_ENTRY_PREFIX) || isPlainKey(rawKey);
}

/**
 * Every stored name the vault owns right now, an entry in parts once, by its
 * head's name (5393: the native mirror keeps a sealed entry whole). Both homes.
 */
export function vaultRawKeys(): string[] {
  if (!vault) return [];
  const keys = new Set(vault.raw.keys().filter((k) => isVaultRawKey(k) && !isPartKey(k)));
  for (const k of vault.large?.held.keys() ?? []) keys.add(k);
  return [...keys];
}

/**
 * The stored (sealed) value under a stored name — an entry in parts as one
 * dense value, the form it had before 5393 and the opening takes back apart.
 * `null` for a part.
 */
export function vaultRawGet(rawKey: string): string | null {
  if (!vault || isPartKey(rawKey)) return null;
  const large = vault.large?.held.get(rawKey);
  if (large) return bytesToDense(large);
  const value = vault.raw.get(rawKey);
  if (!rawKey.startsWith(VAULT_ENTRY_PREFIX) || !parseHead(value)) return value;
  const bytes = readSealedBytes(vault.raw, rawKey, value);
  return bytes ? bytesToDense(bytes) : null;
}

/**
 * Everything in the browser's own store as it lies there — sealed entries,
 * plain keys and anything else under the origin — counted in the unit its quota
 * counts. Null while no vault is open (the page's view is the store then).
 */
export function rawStoreSize(): { keys: number; chars: number } | null {
  if (!vault) return null;
  const keys = vault.raw.keys();
  let chars = 0;
  for (const k of keys) chars += k.length + (vault.raw.get(k)?.length ?? 0);
  return { keys: keys.length, chars };
}

/**
 * The browser's own store as it lies, read like a `Storage` — what someone
 * looking at the disk would find (the test device's secret scan, 3683). Null
 * while no vault is open: the page's view is the store then.
 */
export function rawStoreView(): Pick<Storage, 'length' | 'key' | 'getItem'> | null {
  if (!vault) return null;
  const raw = vault.raw;
  const keys = raw.keys();
  return { length: keys.length, key: (i) => keys[i] ?? null, getItem: (k) => raw.get(k) };
}

// ── The large home (7123) ────────────────────────────────────────────────────

/** A value in neither home is tried again this often, besides at its next write. */
const LARGE_RETRY_MS = 30_000;

type LargeListener = (name: string, kept: boolean) => void;
const largeListeners = new Set<LargeListener>();

/** Called when a chat text finds room in neither home (`false`), and when it does again. */
export function onLargeTrouble(fn: LargeListener): () => void {
  largeListeners.add(fn);
  return () => largeListeners.delete(fn);
}

/** Every write to the large home made so far has ended, one way or the other. */
export async function largeWritesSettled(): Promise<void> {
  const h = vault?.large;
  if (h?.running.size) await Promise.all(h.running);
}

/** Does the current value of `name` lie on disk? Ask after {@link largeWritesSettled}. */
export function largeEntryKept(name: string): boolean {
  return !vault?.large?.lost.has(name);
}

/** The names whose current value lies in neither home. */
export function largeEntriesLost(): string[] {
  return [...(vault?.large?.lost ?? [])];
}

/** Is the large home open, how many chat texts are there, and how many still lie in the small one? */
export function largeHomeState(): { open: boolean; chats: number; inSmall: number } {
  const v = vault;
  if (!v) return { open: false, chats: 0, inSmall: 0 };
  const names = [...v.view.keys()].filter(isLargeName);
  return { open: v.large !== null, chats: names.length, inSmall: names.filter((n) => v.raw.get(storedKeyFor(v, n)) !== null).length };
}

/** What the large home holds under `name` ON DISK, read over a connection of its own: sealed and opened. */
export async function largeEntryOnDisk(name: string): Promise<{ sealed: Uint8Array; value: string } | null> {
  const v = vault;
  if (!v) return null;
  const storedKey = storedKeyFor(v, name);
  const found = (await withLargeStore((s) => s.entries())).find(([k]) => k === storedKey);
  const entry = found ? openEntryBytes(v, storedKey, found[1]) : null;
  return found && entry ? { sealed: found[1], value: entry.value } : null;
}

/** The native mirror (Tauri) reads the sealed form; a browser has none and saves the memory. */
function mirrorReads(): boolean {
  const w = globalThis as unknown as Record<string, unknown>;
  return !!(w.__TAURI_INTERNALS__ ?? w.__TAURI__);
}

function setLost(h: LargeHome, name: string, lost: boolean): void {
  if (lost === h.lost.has(name)) return;
  if (lost) h.lost.add(name); else h.lost.delete(name);
  for (const fn of largeListeners) {
    try { fn(name, !lost); } catch { /* a listener never breaks a write */ }
  }
}

/** Write (`null`: remove) one entry of the large home. The view is the caller's. */
function writeLarge(v: OpenVault, h: LargeHome, storedKey: string, name: string, value: string | null): void {
  const bytes = value === null ? null : sealEntry(v, storedKey, name, value);
  if (bytes) h.held.set(storedKey, mirrorReads() ? bytes : null);
  else h.held.delete(storedKey);
  const seq = ++h.seq;
  h.latest.set(name, seq);
  const current = () => h.latest.get(name) === seq;
  const run = h.store.apply(storedKey, bytes)
    .catch(async () => {
      if (!current()) return;
      // The connection may be gone (the iPhone ends it in the background).
      await h.store.reconnect();
      if (current()) await h.store.apply(storedKey, bytes);
    })
    .then(() => {
      if (!current()) return;
      // A copy still in the small home is older now. It goes before anything
      // counts as kept: at the next start it would be read beside this one.
      if (v.raw.get(storedKey) !== null) removeSealed(v.raw, storedKey);
      setLost(h, name, false);
    })
    .catch(() => {
      if (!current()) return;
      try {
        putSealed(v.raw, storedKey, sealEntry(v, storedKey, name, value ?? '', value === null ? FLAG_NEWER | FLAG_GONE : FLAG_NEWER));
        setLost(h, name, false);
      } catch {
        setLost(h, name, true);
        armLargeRetry(v, h);
      }
    })
    .finally(() => { h.running.delete(run); });
  h.running.add(run);
}

function armLargeRetry(v: OpenVault, h: LargeHome): void {
  if (h.retry) return;
  h.retry = setTimeout(() => {
    h.retry = null;
    if (vault !== v) return;
    for (const name of [...h.lost]) writeLarge(v, h, storedKeyFor(v, name), name, v.view.get(name) ?? null);
  }, LARGE_RETRY_MS);
}

/**
 * Open the large home, read it into the view and move over what still lies in
 * the small one. Entry by entry: its sealed bytes are committed there before
 * they go here, so an interrupted move leaves one readable copy or two equal
 * ones, and the next start goes on. `null`: no IndexedDB, and nothing was ever
 * moved. Once something was, a home that does not open stops the start — an
 * app that shows empty chats would also sweep their pictures away.
 */
async function openLargeHome(v: OpenVault, freshVault: boolean): Promise<LargeHome | null> {
  const used = v.header.migrated.idb[LARGE_DB] === true;
  let store: LargeStore;
  let entries: Array<[string, Uint8Array]>;
  try {
    if (typeof indexedDB === 'undefined') throw new Error('vault_large_no_idb');
    store = await LargeStore.open();
    // A new vault: what lies there was sealed under a key that is gone.
    if (freshVault) await store.clear();
    entries = await store.entries();
  } catch (error) {
    if (used) throw error;
    console.warn('[vault] no large home, chat texts stay in localStorage', error);
    return null;
  }
  const h: LargeHome = { store, held: new Map(), latest: new Map(), seq: 0, running: new Set(), lost: new Set(), retry: null };
  if (!used) {
    // Said before the first entry moves: from then on this home must open.
    const next = signHeader(v.dek, { ...v.header, migrated: { ...v.header.migrated, idb: { ...v.header.migrated.idb, [LARGE_DB]: true } } });
    try {
      v.raw.set(VAULT_HEADER_KEY, serializeHeader(next));
      v.header = next;
    } catch {
      store.close();
      return null; // not even the header fits: as before, next start again
    }
  }
  const keep = (storedKey: string, bytes: Uint8Array) => h.held.set(storedKey, mirrorReads() ? bytes : null);

  const large = new Map(entries);
  const stray: Array<[string, string, Uint8Array]> = [];
  const inLarge = new Map<string, string>();
  for (const [storedKey, bytes] of large) {
    const entry = openEntryBytes(v, storedKey, bytes);
    keep(storedKey, bytes); // an unreadable one is kept, too (P16)
    if (!entry) continue;
    if (isLargeName(entry.name)) inLarge.set(entry.name, entry.value);
    // A native restore puts here what the small home could not take.
    else stray.push([storedKey, entry.name, bytes]);
  }

  // What the small home still holds of them.
  for (const name of [...v.view.keys()].filter(isLargeName)) {
    const storedKey = storedKeyFor(v, name);
    const bytes = readSealedBytes(v.raw, storedKey, v.raw.get(storedKey));
    const here = openEntryBytes(v, storedKey, bytes);
    if (!bytes || !here) continue; // plaintext the migration could not seal yet
    const there = inLarge.get(name);
    let value: string | null = here.value;
    if (here.flags & FLAG_GONE) value = null;
    else if (!(here.flags & FLAG_NEWER) && there !== undefined && there !== here.value) value = mergeLargeCopies(there, here.value);
    inLarge.delete(name);
    if (value === null) v.view.delete(name);
    else v.view.set(name, value);
    try {
      if (value === null) {
        await store.apply(storedKey, null);
        h.held.delete(storedKey);
      } else if (value !== there) {
        const moved = value === here.value && here.flags === (here.flags & FLAG_UTF16) ? bytes : sealEntry(v, storedKey, name, value);
        await store.apply(storedKey, moved);
        keep(storedKey, moved);
      }
      removeSealed(v.raw, storedKey);
    } catch (error) {
      // It stays where it is and readable; the next write or start moves it.
      console.warn('[vault] a chat text did not move to the large home', error);
    }
  }
  for (const [name, value] of inLarge) v.view.set(name, value);

  for (const [storedKey, name, bytes] of stray) {
    const entry = openEntryBytes(v, storedKey, bytes)!;
    if (!v.view.has(name)) {
      v.view.set(name, entry.value);
      try { putSealed(v.raw, storedKey, bytes); } catch { continue; }
    }
    try { await store.apply(storedKey, null); h.held.delete(storedKey); } catch { /* next start */ }
  }
  return h;
}

/** Called with the stored name after every change this page makes. */
export function onVaultRawChange(fn: RawListener): () => void {
  rawListeners.add(fn);
  return () => rawListeners.delete(fn);
}

function notifyRaw(rawKey: string, name?: string): void {
  for (const fn of rawListeners) {
    try { fn(rawKey, name); } catch { /* a listener never breaks a write */ }
  }
}

// ── Transit: a sealed copy that holds a value while its plaintext is moved ───

const TRANSIT_DB = 'aregoland-vault-transit';
const TRANSIT_STORE = 'entries';

/**
 * Stored names whose sealed copy still lies in transit. A removal has to take
 * that copy too, or the next start puts the removed value back.
 */
const transitHeld = new Set<string>();

function transitDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    try {
      const req = indexedDB.open(TRANSIT_DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(TRANSIT_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function transitRun(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest | void): Promise<unknown> {
  const db = await transitDb();
  // No database means no copy: say so, so that nothing is removed on its strength.
  if (!db) throw new Error('vault_transit_unavailable');
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(TRANSIT_STORE, mode);
      const req = fn(tx.objectStore(TRANSIT_STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** `true` only when the sealed copy is committed. */
async function transitPut(rawKey: string, rawValue: string): Promise<boolean> {
  try {
    await transitRun('readwrite', (s) => s.put(rawValue, rawKey));
    transitHeld.add(rawKey);
    return true;
  } catch {
    return false;
  }
}

async function transitDelete(rawKey: string): Promise<void> {
  try {
    await transitRun('readwrite', (s) => s.delete(rawKey));
    transitHeld.delete(rawKey);
  } catch { /* next boot clears it */ }
}

async function transitClear(): Promise<void> {
  try {
    await transitRun('readwrite', (s) => s.clear());
    transitHeld.clear();
  } catch { /* nothing to clear without the database */ }
}

async function transitEntries(): Promise<Array<[string, string]>> {
  try {
    const db = await transitDb();
    if (!db) return [];
    try {
      return await new Promise((resolve) => {
        const tx = db.transaction(TRANSIT_STORE, 'readonly');
        const store = tx.objectStore(TRANSIT_STORE);
        const keysReq = store.getAllKeys();
        const valuesReq = store.getAll();
        tx.oncomplete = () => {
          const keys = keysReq.result as string[];
          const values = valuesReq.result as string[];
          resolve(keys.map((k, i) => [k, values[i]]));
        };
        tx.onerror = () => resolve([]);
      });
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

// ── Opening ─────────────────────────────────────────────────────────────────

function rawStorage(store: Storage): RawStorage {
  const n = storageNatives();
  const get = n.getItem, set = n.setItem, remove = n.removeItem, key = n.key;
  const length = n.length.get!;
  return {
    get: (k) => get.call(store, k),
    set: (k, v) => set.call(store, k, v),
    remove: (k) => remove.call(store, k),
    keys: () => {
      const n = length.call(store) as number;
      const out: string[] = [];
      for (let i = 0; i < n; i++) {
        const k = key.call(store, i);
        if (k !== null) out.push(k);
      }
      return out;
    },
  };
}

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false;
  return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error.code === 22 || error.code === 1014;
}

function vaultLocks(): LockManager | null {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

async function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = vaultLocks();
  if (locks) return locks.request(LOCK_NAME, { mode: 'exclusive' }, fn) as Promise<T>;
  return fn();
}

/**
 * Without Web Locks (Safari < 15.4, older WebViews) two tabs can both find no
 * header and each create a vault; the later header write wins. How long a new
 * vault waits before it reads its header back — a write in another tab reaches
 * this one through the browser's own storage process, not at once (3204, P1-4).
 */
const FRESH_HEADER_SETTLE_MS = 250;

async function openWithProviders(header: VaultHeader, providers: VaultProvider[]): Promise<{ dek: Uint8Array; provider: string; hardware: boolean } | null> {
  for (const provider of providers) {
    for (const slot of header.slots) {
      if (slot.kind !== provider.kind) continue;
      let dek: Uint8Array | null = null;
      try { dek = await provider.openSlot(slot); } catch { dek = null; }
      if (dek) {
        let hardware = false;
        try { hardware = (await provider.probe()).hardware; } catch { hardware = false; }
        return { dek, provider: provider.kind, hardware };
      }
    }
  }
  return null;
}

/**
 * Open (or create) the vault and put `window.localStorage` behind it. Runs once,
 * at boot, before the app code loads. On `failed` nothing has been changed or
 * deleted, and the app must not start on this store.
 */
export async function openDeviceVault(): Promise<VaultOpenResult> {
  if (vault) return { state: 'open', provider: vault.provider, hardware: vault.hardware, migratedNow: 0, notAccepted: 0, unreadable: 0 };
  if (typeof window === 'undefined' || typeof Storage === 'undefined') return { state: 'unavailable' };
  let store: Storage;
  try {
    store = window.localStorage;
    // A blocked store throws on access; there is nothing to protect then.
    Storage.prototype.getItem.call(store, VAULT_HEADER_KEY);
  } catch {
    return { state: 'unavailable' };
  }
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    return { state: 'failed', reason: 'no_crypto' };
  }
  // From here until the vault is open, a write is held in memory: it would
  // otherwise land in plaintext and then be dropped as not written by this app.
  // Nothing the app loads can write here yet — what can is anything that runs
  // in the page after its load event, which comes before the opening ends.
  holdWrites(store);
  const result = await withVaultLock(() => openLocked(store));
  if (result.state === 'open') replayHeld();
  else if (result.state === 'unavailable') releaseHeld(true);
  // On `failed` the writes stay held: the store is not ours to write then, and
  // the app does not start on it.
  return result;
}

async function openLocked(store: Storage, raced = false): Promise<VaultOpenResult> {
  const raw = rawStorage(store);
  const providers = vaultProviders();
  const parsed = parseHeader(raw.get(VAULT_HEADER_KEY));
  if (parsed === 'invalid') return { state: 'failed', reason: 'header_unreadable' };

  let header: VaultHeader;
  let dek: Uint8Array;
  let provider: string;
  let hardware: boolean;
  let freshVault = false;

  if (parsed === null) {
    if (raw.keys().some((k) => k.startsWith(VAULT_ENTRY_PREFIX))) return { state: 'failed', reason: 'header_missing' };
    dek = crypto.getRandomValues(new Uint8Array(32));
    let chosen: VaultProvider | null = null;
    hardware = false;
    for (const p of providers) {
      try {
        const probe = await p.probe();
        if (probe.usable) { chosen = p; hardware = probe.hardware; break; }
      } catch { /* next provider */ }
    }
    if (!chosen) return { state: 'failed', reason: 'locked' };
    const slot = await chosen.createSlot(dek);
    provider = chosen.kind;
    const id = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    header = signHeader(dek, { v: 1, id, created: Date.now(), slots: [slot], migrated: { local: false, idb: {} } });
    freshVault = true;
  } else {
    const opened = await openWithProviders(parsed, providers);
    if (!opened) return { state: 'failed', reason: 'locked' };
    if (!headerMacValid(opened.dek, parsed)) return { state: 'failed', reason: 'header_tampered' };
    header = parsed;
    ({ dek, provider, hardware } = opened);
  }

  const v: OpenVault = {
    store, raw, header, provider, hardware, dek,
    valueKey: vaultSubkey(dek, 'local-value'),
    nameKey: vaultSubkey(dek, 'local-name'),
    view: new Map(), storedByName: new Map(), nameByStored: new Map(), keysCache: null, large: null,
  };

  if (freshVault) {
    // Without Web Locks another tab may have created its vault while this one
    // probed and built its slot: then that header is the vault, and this tab
    // opens it instead of writing over it (3204, P1-4).
    if (raw.get(VAULT_HEADER_KEY) !== null) return openLocked(store, true);
    const written = await writeFreshHeader(v);
    if (!written) return { state: 'failed', reason: 'storage_full' };
    // Both tabs may have passed that check before either wrote. Read the
    // header back once the other tab's write could have arrived; a foreign id
    // means the other vault won, and nothing has been sealed under this DEK
    // except the entry moved for room, which goes back first. Once, not in a
    // loop: the second pass finds a header and only opens.
    if (!raced && !vaultLocks()) {
      await new Promise((resolve) => setTimeout(resolve, FRESH_HEADER_SETTLE_MS));
      const now = parseHeader(raw.get(VAULT_HEADER_KEY));
      if (now === 'invalid' || now === null || now.id !== header.id) {
        if (written.moved) await undoFreshMove(v, written.moved);
        return openLocked(store, true);
      }
    }
  }

  // Sealed copies left by an interrupted move come back first.
  for (const [rawKey, rawValue] of await transitEntries()) {
    if (raw.get(rawKey) === null && openEntry(v, rawKey, rawValue)) {
      try { putSealed(raw, rawKey, denseToBytes(rawValue)!); } catch { continue; }
    }
    if (raw.get(rawKey) !== null) await transitDelete(rawKey);
    else transitHeld.add(rawKey);
  }

  const plaintext: string[] = [];
  /** Entries still in one value above MAX_RAW_CHARS (written before 5393). */
  const whole: Array<[string, Uint8Array]> = [];
  let unreadable = 0;
  for (const k of raw.keys()) {
    if (k === VAULT_HEADER_KEY) continue;
    if (isPlainKey(k)) {
      const value = raw.get(k);
      if (value !== null) v.view.set(k, value);
    } else if (isPartKey(k)) {
      continue; // read through its head
    } else if (k.startsWith(VAULT_ENTRY_PREFIX)) {
      const value = raw.get(k);
      const bytes = readSealedBytes(raw, k, value);
      const entry = openEntryBytes(v, k, bytes);
      if (entry) {
        v.view.set(entry.name, entry.value);
        if (value!.length > MAX_RAW_CHARS && !isLargeName(entry.name)) whole.push([k, bytes!]);
      }
      // Unreadable sealed entries are kept, never deleted: they may come from
      // a newer format, and deleting is not ours to decide (P16).
      else unreadable++;
    } else {
      plaintext.push(k);
    }
  }

  let migratedNow = 0;
  let notAccepted = 0;
  if (!v.header.migrated.local) {
    const failures = await migratePlaintext(v, plaintext);
    migratedNow = plaintext.length - failures;
    if (failures === 0) {
      v.header = signHeader(v.dek, { ...v.header, migrated: { ...v.header.migrated, local: true } });
      try { raw.set(VAULT_HEADER_KEY, serializeHeader(v.header)); } catch { /* stays pending; next boot retries */ }
    }
  } else {
    // After the migration a plaintext entry was not written by this app: it is
    // not believed, and it does not stay (S16).
    for (const k of plaintext) {
      try { raw.remove(k); notAccepted++; } catch { /* nothing to do */ }
    }
  }

  v.large = await openLargeHome(v, freshVault);

  // 5393: an entry still in one long value goes into parts once. Reading it
  // here cost one more stuck read in Apple's WebKit; the WAL empties at the
  // next start. One that does not fit now stays whole and readable.
  for (const [k, bytes] of whole) {
    try { putSealed(raw, k, bytes); } catch { /* next start */ }
  }
  if (sweepOrphanParts(raw, false) > 0) {
    setTimeout(() => { if (vault === v) sweepOrphanParts(raw, true); }, ORPHAN_SWEEP_DELAY_MS);
  }

  install(v);
  vault = v;
  return { state: 'open', provider, hardware, migratedNow, notAccepted, unreadable };
}

function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** The plaintext entry a new vault sealed to make room for its header. */
interface FreshMove { name: string; value: string; storedKey: string }

/**
 * Write the header of a new vault. If the store is too full for it, the largest
 * plaintext entry is sealed first — its sealed form is smaller, so moving it
 * makes the room. Its sealed copy is committed to the transit store before the
 * plaintext is removed. `null` when the header could not be written; else
 * which entry was moved for it, if one was.
 */
async function writeFreshHeader(v: OpenVault): Promise<{ moved: FreshMove | null } | null> {
  const text = serializeHeader(v.header);
  try {
    v.raw.set(VAULT_HEADER_KEY, text);
    return { moved: null };
  } catch (error) {
    if (!isQuotaError(error)) return null;
  }
  const candidates = v.raw.keys()
    .filter((k) => k !== VAULT_HEADER_KEY && !isPlainKey(k) && !k.startsWith(VAULT_ENTRY_PREFIX))
    .map((k) => [k, v.raw.get(k) ?? ''] as const)
    .sort((a, b) => b[1].length - a[1].length);
  for (const [name, value] of candidates) {
    const storedKey = storedKeyFor(v, name);
    const sealed = sealEntry(v, storedKey, name, value);
    if (!(await transitPut(storedKey, bytesToDense(sealed)))) return null;
    v.raw.remove(name);
    try {
      v.raw.set(VAULT_HEADER_KEY, text);
    } catch {
      try { v.raw.set(name, value); } catch { /* the transit copy holds it */ }
      continue;
    }
    // Written into the header's store the sealed value lies next to its twin in
    // transit until it is placed; the next boot places it if this does not.
    try {
      putSealed(v.raw, storedKey, sealed);
      await transitDelete(storedKey);
    } catch { /* transit keeps it */ }
    return { moved: { name, value, storedKey } };
  }
  return null;
}

/**
 * A new vault lost the race to another tab's: the entry it sealed for room is
 * under a key nobody will hold, so its plaintext goes back where the winning
 * vault's migration finds it. If the plaintext no longer fits, the sealed
 * copies stay (kept, never deleted, as every unreadable entry).
 */
async function undoFreshMove(v: OpenVault, moved: FreshMove): Promise<void> {
  if (v.raw.get(moved.name) === null) {
    const sealed = readSealedBytes(v.raw, moved.storedKey, v.raw.get(moved.storedKey));
    try { removeSealed(v.raw, moved.storedKey); } catch { /* nothing to free */ }
    try {
      v.raw.set(moved.name, moved.value);
    } catch {
      if (sealed !== null) { try { putSealed(v.raw, moved.storedKey, sealed); } catch { /* transit holds it */ } }
      return;
    }
  } else {
    try { removeSealed(v.raw, moved.storedKey); } catch { /* nothing to remove */ }
  }
  await transitDelete(moved.storedKey);
}

/**
 * Bring plaintext entries into the vault, smallest first. Returns how many
 * could not be brought over; those stay as they were and are retried at the
 * next start. Nothing is dropped silently.
 */
async function migratePlaintext(v: OpenVault, names: string[]): Promise<number> {
  const items = names
    .map((k) => [k, v.raw.get(k)] as const)
    .filter((e): e is readonly [string, string] => e[1] !== null)
    .sort((a, b) => a[1].length - b[1].length);
  let failures = 0;
  for (const [name, value] of items) {
    if (v.view.has(name)) {
      // A sealed copy already exists (an earlier start was interrupted after
      // writing it); the plaintext is the older state.
      try { v.raw.remove(name); } catch { /* retried next start */ }
      continue;
    }
    const storedKey = storedKeyFor(v, name);
    const sealed = sealEntry(v, storedKey, name, value);
    let placed = false;
    try {
      putSealed(v.raw, storedKey, sealed);
      placed = true;
    } catch (error) {
      if (isQuotaError(error) && (await transitPut(storedKey, bytesToDense(sealed)))) {
        v.raw.remove(name);
        try {
          putSealed(v.raw, storedKey, sealed);
          placed = true;
        } catch {
          try { v.raw.set(name, value); } catch { /* the transit copy holds it */ }
        }
        if (placed) await transitDelete(storedKey);
      }
    }
    if (placed) {
      try { v.raw.remove(name); } catch { /* retried next start */ }
      v.view.set(name, value);
    } else {
      failures++;
      // It stays readable for this session exactly as before.
      v.view.set(name, value);
    }
  }
  return failures;
}

// ── The prototype ───────────────────────────────────────────────────────────

class VaultReservedKeyError extends TypeError {
  constructor(name: string) {
    super(`vault_reserved_key: ${name}`);
  }
}

interface StorageNatives {
  getItem: Storage['getItem'];
  setItem: Storage['setItem'];
  removeItem: Storage['removeItem'];
  clear: Storage['clear'];
  key: Storage['key'];
  length: PropertyDescriptor;
}

let natives: StorageNatives | null = null;
let storageListener: ((event: StorageEvent) => void) | null = null;

/** The browser's own methods, captured before anything replaces them. */
function storageNatives(): StorageNatives {
  if (!natives) {
    const proto = Storage.prototype;
    natives = {
      getItem: proto.getItem, setItem: proto.setItem, removeItem: proto.removeItem,
      clear: proto.clear, key: proto.key, length: Object.getOwnPropertyDescriptor(proto, 'length')!,
    };
  }
  return natives;
}

type HeldWrite =
  | { op: 'set'; name: string; value: string }
  | { op: 'remove'; name: string }
  | { op: 'clear' };

let held: HeldWrite[] | null = null;

/**
 * Put a holding door on the store while the vault opens. Writes are kept in
 * memory in their order and read back from there; everything else is the
 * browser's own store as it lies. `key()` and `length` are left alone: they
 * only count what already lies there.
 */
function holdWrites(target: Storage): void {
  if (held) return;
  const proto = Storage.prototype;
  const n = storageNatives();
  const queue: HeldWrite[] = [];
  held = queue;
  const reserved = (name: string) => name === VAULT_HEADER_KEY || name.startsWith(VAULT_ENTRY_PREFIX);

  proto.getItem = function getItem(this: Storage, key: string): string | null {
    if (this !== target) return n.getItem.call(this, key);
    const name = String(key);
    for (let i = queue.length - 1; i >= 0; i--) {
      const w = queue[i];
      if (w.op === 'clear') return reserved(name) ? n.getItem.call(target, name) : null;
      if (w.name === name) return w.op === 'set' ? w.value : null;
    }
    return n.getItem.call(target, name);
  };
  proto.setItem = function setItem(this: Storage, key: string, value: string): void {
    if (this !== target) return n.setItem.call(this, key, value);
    const name = String(key);
    if (reserved(name)) throw new VaultReservedKeyError(name);
    queue.push({ op: 'set', name, value: String(value) });
  };
  proto.removeItem = function removeItem(this: Storage, key: string): void {
    if (this !== target) return n.removeItem.call(this, key);
    const name = String(key);
    if (reserved(name)) return;
    queue.push({ op: 'remove', name });
  };
  proto.clear = function clear(this: Storage): void {
    if (this !== target) return n.clear.call(this);
    queue.push({ op: 'clear' });
  };
}

function applyHeld(writes: HeldWrite[], target: Storage): void {
  const proto = Storage.prototype;
  for (const w of writes) {
    // A write that no longer fits is lost the way a full store loses it; the
    // caller could not be told any more.
    try {
      if (w.op === 'set') proto.setItem.call(target, w.name, w.value);
      else if (w.op === 'remove') proto.removeItem.call(target, w.name);
      else proto.clear.call(target);
    } catch { /* see above */ }
  }
}

/** The vault is open and installed: the held writes go through it, in order. */
function replayHeld(): void {
  const writes = held;
  held = null;
  if (writes && vault) applyHeld(writes, vault.store);
}

/** Give the prototype its own methods back; with `apply`, the writes go to the plain store. */
function releaseHeld(apply: boolean): void {
  const writes = held;
  held = null;
  const n = storageNatives();
  const proto = Storage.prototype;
  proto.getItem = n.getItem;
  proto.setItem = n.setItem;
  proto.removeItem = n.removeItem;
  proto.clear = n.clear;
  if (apply && writes) applyHeld(writes, window.localStorage);
}

function install(v: OpenVault): void {
  const proto = Storage.prototype;
  const target = v.store;
  const n = storageNatives();
  const rawGet = n.getItem, rawSet = n.setItem, rawRemove = n.removeItem, rawClear = n.clear, rawKey = n.key;
  const lengthDescriptor = n.length;
  const rawLength = lengthDescriptor.get!;

  const reserved = (name: string) => name === VAULT_HEADER_KEY || name.startsWith(VAULT_ENTRY_PREFIX);

  // A value the migration could not move yet still lies as plaintext under its
  // own name, and maybe sealed in transit. Either one would bring an older state
  // back at the next start, so a write or a removal takes both with it.
  const dropUnmoved = (name: string, rawName: string) => {
    if (!v.header.migrated.local) rawRemove.call(target, name);
    if (transitHeld.has(rawName)) void transitDelete(rawName);
  };

  proto.getItem = function getItem(this: Storage, key: string): string | null {
    if (this !== target) return rawGet.call(this, key);
    const value = v.view.get(String(key));
    return value === undefined ? null : value;
  };

  proto.setItem = function setItem(this: Storage, key: string, value: string): void {
    if (this !== target) return rawSet.call(this, key, value);
    const name = String(key);
    const text = String(value);
    if (reserved(name)) throw new VaultReservedKeyError(name);
    let rawName: string;
    if (isPlainKey(name)) {
      rawName = name;
      rawSet.call(target, name, text);
    } else if (v.large && isLargeName(name)) {
      rawName = storedKeyFor(v, name);
      writeLarge(v, v.large, rawName, name, text);
      dropUnmoved(name, rawName);
    } else {
      rawName = storedKeyFor(v, name);
      // Throws exactly like the plain store when the quota is full; the view
      // is only changed after the sealed value is stored.
      putSealed(v.raw, rawName, sealEntry(v, rawName, name, text));
      dropUnmoved(name, rawName);
    }
    if (!v.view.has(name)) v.keysCache = null;
    v.view.set(name, text);
    notifyRaw(rawName, name);
  };

  proto.removeItem = function removeItem(this: Storage, key: string): void {
    if (this !== target) return rawRemove.call(this, key);
    const name = String(key);
    if (reserved(name)) return;
    const rawName = isPlainKey(name) ? name : storedKeyFor(v, name);
    if (isPlainKey(name)) rawRemove.call(target, rawName);
    else if (v.large && isLargeName(name)) {
      if (v.view.has(name)) writeLarge(v, v.large, rawName, name, null);
      dropUnmoved(name, rawName);
    } else {
      removeSealed(v.raw, rawName);
      dropUnmoved(name, rawName);
    }
    if (v.view.delete(name)) v.keysCache = null;
    notifyRaw(rawName, name);
  };

  proto.clear = function clear(this: Storage): void {
    if (this !== target) return rawClear.call(this);
    const before = vaultRawKeys();
    rawClear.call(target);
    if (v.large) {
      // One by one, so that each removal has the way out a refused one takes.
      for (const name of [...v.view.keys()].filter(isLargeName)) writeLarge(v, v.large, storedKeyFor(v, name), name, null);
      v.large.held.clear();
      void v.large.store.clear().catch(() => undefined);
    }
    void transitClear();
    v.view.clear();
    v.keysCache = null;
    // The vault itself stays: the data key is the device's, not the account's.
    try { rawSet.call(target, VAULT_HEADER_KEY, serializeHeader(v.header)); } catch { /* an empty store takes a header */ }
    for (const k of before) notifyRaw(k);
    notifyRaw(VAULT_HEADER_KEY);
  };

  proto.key = function key(this: Storage, index: number): string | null {
    if (this !== target) return rawKey.call(this, index);
    const keys = v.keysCache ?? (v.keysCache = [...v.view.keys()]);
    const i = Math.trunc(Number(index));
    return i >= 0 && i < keys.length ? keys[i] : null;
  };

  Object.defineProperty(proto, 'length', {
    configurable: true,
    enumerable: lengthDescriptor.enumerable,
    get(this: Storage): number {
      return this === target ? v.view.size : (rawLength.call(this) as number);
    },
  });

  // Other tabs: their writes arrive with stored names and sealed values. This
  // listener is registered before any app listener and hands the app the real
  // name and values instead.
  /** Heads that arrived before all their parts had (5393). */
  const pendingHeads = new Set<string>();
  storageListener = (event: StorageEvent) => {
    if (!event.isTrusted || event.storageArea !== target) return;
    event.stopImmediatePropagation();
    const forward = (name: string | null, oldValue: string | null, newValue: string | null) => {
      window.dispatchEvent(new StorageEvent('storage', { key: name, oldValue, newValue, url: event.url, storageArea: target }));
    };
    if (event.key === null) {
      v.view.clear();
      v.keysCache = null;
      for (const k of v.raw.keys()) {
        if (isPlainKey(k)) {
          const value = v.raw.get(k);
          if (value !== null) v.view.set(k, value);
        } else if (k.startsWith(VAULT_ENTRY_PREFIX) && !isPartKey(k)) {
          const entry = openEntryBytes(v, k, readSealedBytes(v.raw, k, v.raw.get(k)));
          if (entry) v.view.set(entry.name, entry.value);
        }
      }
      pendingHeads.clear();
      forward(null, null, null);
      return;
    }
    if (event.key === VAULT_HEADER_KEY) {
      const next = parseHeader(event.newValue);
      if (next && next !== 'invalid' && next.id === v.header.id && headerMacValid(v.dek, next)) v.header = next;
      return;
    }
    if (isPlainKey(event.key)) {
      if (event.newValue === null) v.view.delete(event.key);
      else v.view.set(event.key, event.newValue);
      v.keysCache = null;
      forward(event.key, event.oldValue, event.newValue);
      return;
    }
    if (!event.key.startsWith(VAULT_ENTRY_PREFIX)) return; // not written through a vault
    let storedKey = event.key;
    if (isPartKey(storedKey)) {
      // Parts come before their head; only a head that arrived ahead of its
      // parts is read again once they are there.
      storedKey = storedKey.slice(0, STORED_NAME_LENGTH);
      if (event.newValue === null || !pendingHeads.has(storedKey)) return;
    }
    let name = v.nameByStored.get(storedKey);
    let value: string | null = null;
    const current = storedKey === event.key ? event.newValue : v.raw.get(storedKey);
    if (current !== null) {
      const entry = openEntryBytes(v, storedKey, readSealedBytes(v.raw, storedKey, current));
      if (!entry) {
        if (parseHead(current)) pendingHeads.add(storedKey);
        return;
      }
      pendingHeads.delete(storedKey);
      name = entry.name;
      value = entry.value;
    } else pendingHeads.delete(storedKey);
    if (name === undefined) return;
    const old = v.view.get(name) ?? null;
    if (value === null) v.view.delete(name);
    else v.view.set(name, value);
    v.keysCache = null;
    forward(name, old, value);
  };
  window.addEventListener('storage', storageListener, { capture: true });
}

