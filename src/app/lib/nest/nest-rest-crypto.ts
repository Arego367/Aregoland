/**
 * Nest content sealed at rest — the web's path (4307, Aras 4307d; card 10
 * „Nest — content sealed at rest"). The format is the core's
 * (`core/src/formats/nest_rest.rs`, through `wasm_cloud.rs`): the keys, the
 * address, each piece's nonce and AAD, the size arithmetic, the sealed meta,
 * the folder ids and the held proof. The bulk AES-GCM of the pieces is
 * WebCrypto's on those parameters (CEO 3835w). `cloud-nest-rest.json` holds
 * this path and the core's byte-identical.
 *
 * The three keys come from the Nest's rest secret R (4307p) and never go to
 * the Nest: it keeps only sealed bytes under an address it cannot turn back
 * into a file, and R only wrapped under the account secret
 * (`nest-rest-secret.ts` finds R for one Nest).
 */

import { cardsWasm } from "@/app/lib/core/app-core";

export interface NestRestKeys {
  /** Content key (32 raw bytes) — each object's piece key comes from it. */
  rest: Uint8Array;
  /** Key of the sealed metadata (names, types, paths). */
  meta: Uint8Array;
  /** Key of the addresses and folder ids. */
  addr: Uint8Array;
  /** 4307j: key of the sync store's sealed entries. */
  sync: Uint8Array;
  /** 4307j: key of the sync store's pot and id tags. */
  tag: Uint8Array;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexOf(buf: ArrayBuffer | Uint8Array): string {
  const v = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < v.length; i++) s += v[i].toString(16).padStart(2, "0");
  return s;
}

/** The at-rest keys of a Nest's rest secret R (64 hex). */
export async function nestRestKeys(restSecret: string): Promise<NestRestKeys> {
  const k = JSON.parse((await cardsWasm()).nest_rest_keys(restSecret)) as { rest: string; meta: string; addr: string; sync: string; tag: string };
  return { rest: b64ToBytes(k.rest), meta: b64ToBytes(k.meta), addr: b64ToBytes(k.addr), sync: b64ToBytes(k.sync), tag: b64ToBytes(k.tag) };
}

/** The Nest address of a content (its plain SHA-256 hex). */
export async function nestRestAddress(keys: NestRestKeys, plainHash: string): Promise<string> {
  return (await cardsWasm()).nest_rest_address(keys.addr, plainHash);
}

/** The WebCrypto key of one content's pieces. */
export async function nestRestObjectKey(keys: NestRestKeys, plainHash: string): Promise<CryptoKey> {
  const raw = (await cardsWasm()).nest_rest_object_key(keys.rest, plainHash);
  try {
    return await crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } finally {
    raw.fill(0);
  }
}

/** Plain bytes per piece (1 MiB). */
export async function nestRestPiece(): Promise<number> {
  return (await cardsWasm()).nest_rest_piece();
}

/** The sealed size of a content of `plainLen` bytes. */
export async function nestRestSealedLen(plainLen: number): Promise<number> {
  return (await cardsWasm()).nest_rest_sealed_len(plainLen);
}

/** The plain size behind a sealed size; null when no content seals to it. */
export async function nestRestPlainLen(sealedLen: number): Promise<number | null> {
  const n = (await cardsWasm()).nest_rest_plain_len(sealedLen);
  return n < 0 ? null : n;
}

export interface NestRestPieceAt { plainOffset: number; plainLen: number; sealedOffset: number; sealedLen: number; last: boolean }

/** Where piece `index` of a content lies; null past the end. */
export async function nestRestPieceAt(plainLen: number, index: number): Promise<NestRestPieceAt | null> {
  return JSON.parse((await cardsWasm()).nest_rest_piece_at(plainLen, index)) as NestRestPieceAt | null;
}

/** The pieces `[first, last]` covering a plain range; null for none. */
export async function nestRestPiecesForRange(plainLen: number, offset: number, len: number): Promise<[number, number] | null> {
  return JSON.parse((await cardsWasm()).nest_rest_pieces_for_range(plainLen, offset, len)) as [number, number] | null;
}

/** Seals piece `index` (WebCrypto on the core's nonce and AAD). */
export async function nestRestSealPiece(objKey: CryptoKey, index: number, last: boolean, plain: Uint8Array): Promise<Uint8Array> {
  const w = await cardsWasm();
  if (plain.length > w.nest_rest_piece() || (!last && plain.length !== w.nest_rest_piece())) {
    throw new Error("format: a piece is 1 MiB, only the last may be shorter");
  }
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: w.nest_rest_piece_nonce(index) as BufferSource, additionalData: w.nest_rest_piece_aad(index, last) as BufferSource },
    objKey, plain as BufferSource,
  );
  return new Uint8Array(ct);
}

/** Opens piece `index`; null when it is not that piece of that content. */
export async function nestRestOpenPiece(objKey: CryptoKey, index: number, last: boolean, sealed: Uint8Array): Promise<Uint8Array | null> {
  const w = await cardsWasm();
  if (sealed.length < 16 || sealed.length > w.nest_rest_piece() + 16) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: w.nest_rest_piece_nonce(index) as BufferSource, additionalData: w.nest_rest_piece_aad(index, last) as BufferSource },
      objKey, sealed as BufferSource,
    ));
  } catch {
    return null;
  }
}

/** A whole content sealed in memory (small contents; uploads stream piece by piece). */
export async function nestRestSealObject(keys: NestRestKeys, plainHash: string, plain: Uint8Array): Promise<{ sealed: Uint8Array; ctHash: string }> {
  if (hexOf(await crypto.subtle.digest("SHA-256", plain as BufferSource)) !== plainHash) {
    throw new Error("format: the content does not have this hash");
  }
  const key = await nestRestObjectKey(keys, plainHash);
  const out = new Uint8Array(await nestRestSealedLen(plain.length));
  for (let i = 0; ; i++) {
    const at = await nestRestPieceAt(plain.length, i);
    if (!at) break;
    out.set(await nestRestSealPiece(key, i, at.last, plain.subarray(at.plainOffset, at.plainOffset + at.plainLen)), at.sealedOffset);
  }
  return { sealed: out, ctHash: hexOf(await crypto.subtle.digest("SHA-256", out as BufferSource)) };
}

/** Opens a whole sealed content and checks its hash; null when it does not open or is another content. */
export async function nestRestOpenObject(keys: NestRestKeys, plainHash: string, sealed: Uint8Array): Promise<Uint8Array | null> {
  const n = await nestRestPlainLen(sealed.length);
  if (n === null) return null;
  const key = await nestRestObjectKey(keys, plainHash);
  const out = new Uint8Array(n);
  for (let i = 0; ; i++) {
    const at = await nestRestPieceAt(n, i);
    if (!at) break;
    const p = await nestRestOpenPiece(key, i, at.last, sealed.subarray(at.sealedOffset, at.sealedOffset + at.sealedLen));
    if (!p) return null;
    out.set(p, at.plainOffset);
  }
  return hexOf(await crypto.subtle.digest("SHA-256", out as BufferSource)) === plainHash ? out : null;
}

/** Seals a metadata object (names, types, paths) for the Nest. */
export async function nestRestSealMeta(keys: NestRestKeys, meta: unknown): Promise<string> {
  return (await cardsWasm()).nest_rest_seal_meta(keys.meta, JSON.stringify(meta));
}

/** Opens a sealed meta; null when it does not open. */
export async function nestRestOpenMeta<T = unknown>(keys: NestRestKeys, sealed: string): Promise<T | null> {
  const s = (await cardsWasm()).nest_rest_open_meta(keys.meta, sealed);
  if (s === undefined) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

/** The folder id the Nest keeps for a folder. */
export async function nestRestFolderId(keys: NestRestKeys, folder: string): Promise<string> {
  return (await cardsWasm()).nest_rest_folder_id(keys.addr, folder);
}

/** The entry id the Nest keeps for a path inside a folder. */
export async function nestRestEntryId(keys: NestRestKeys, folder: string, path: string): Promise<string> {
  return (await cardsWasm()).nest_rest_entry_id(keys.addr, folder, path);
}

/** Does the Nest's proof show it holds exactly these sealed bytes for this device's nonce? */
export async function nestRestHeldMatches(authToken: string, addr: string, ctHash: string, nonce: string, proof: string): Promise<boolean> {
  return (await cardsWasm()).nest_rest_held_matches(authToken, addr, ctHash, nonce, proof);
}

// ── 4307p: the rest secret R and its wraps ───────────────────────────────────

/** A fresh rest secret R (64 hex) for a Nest that holds none yet. */
export async function nestRestNewSecret(): Promise<string> {
  return (await cardsWasm()).nest_rest_new_secret();
}

/** Which account secret a wrap is under. */
export async function nestRestWrapKid(accountSecret: string): Promise<string> {
  return (await cardsWasm()).nest_rest_wrap_kid(accountSecret);
}

/** R wrapped under an account secret, as the Nest keeps it. */
export async function nestRestWrap(accountSecret: string, restSecret: string): Promise<{ kid: string; wrapped: string }> {
  return JSON.parse((await cardsWasm()).nest_rest_wrap(accountSecret, restSecret)) as { kid: string; wrapped: string };
}

/** Opens a wrap: R, or null when it is not under this account secret or was changed. */
export async function nestRestUnwrap(accountSecret: string, kid: string, wrapped: string): Promise<string | null> {
  return (await cardsWasm()).nest_rest_unwrap(accountSecret, kid, wrapped) ?? null;
}

// ── 4307j: the sync store ────────────────────────────────────────────────────

/** The tag the Nest keeps for a pot's name. */
export async function nestRestSyncPot(keys: NestRestKeys, pot: string): Promise<string> {
  return (await cardsWasm()).nest_rest_sync_pot(keys.tag, pot);
}

/** The tag the Nest keeps for an entry's id inside its pot. */
export async function nestRestSyncId(keys: NestRestKeys, pot: string, id: string): Promise<string> {
  return (await cardsWasm()).nest_rest_sync_id(keys.tag, pot, id);
}

/** One sync entry sealed for its row `(potField, idField)` on the Nest. */
export async function nestRestSyncSeal(keys: NestRestKeys, potField: string, idField: string, entry: unknown): Promise<string> {
  return (await cardsWasm()).nest_rest_sync_seal(keys.sync, potField, idField, JSON.stringify(entry));
}

/** Opens a sealed sync entry of its row; null when it does not open (another row, Nest or a change). */
export async function nestRestSyncOpen<T = unknown>(keys: NestRestKeys, potField: string, idField: string, sealed: string): Promise<T | null> {
  const s = (await cardsWasm()).nest_rest_sync_open(keys.sync, potField, idField, sealed);
  if (s === undefined) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

/**
 * 4354f: the raw 32 bytes of ONE content's piece key. My Nest carries a large
 * waiting order as the content it already holds sealed (the transit object,
 * 4352d); the head my device seals to the recipient names this key, so the
 * recipient opens exactly that object — the key derives from the content key
 * and the content's hash, it opens nothing else and gives no other key away.
 */
export async function nestRestObjectKeyRaw(keys: NestRestKeys, plainHash: string): Promise<Uint8Array> {
  return (await cardsWasm()).nest_rest_object_key(keys.rest, plainHash);
}

/**
 * 4354f: size and SHA-256 of a content's sealed bytes — the bytes the Nest
 * holds and streams — sealed piece by piece, never whole in memory. The seal
 * is deterministic (the nonce of a piece is its index), so this is the very
 * object the upload puts on the Nest.
 */
export async function nestRestSealedDigest(keys: NestRestKeys, plainHash: string, blob: Blob): Promise<{ size: number; sha: string }> {
  const { openSha256Stream } = await import("@/app/lib/sha256-stream");
  const key = await nestRestObjectKey(keys, plainHash);
  const hash = await openSha256Stream();
  let size = 0;
  for (let i = 0; ; i++) {
    const at = await nestRestPieceAt(blob.size, i);
    if (!at) break;
    const plain = new Uint8Array(await blob.slice(at.plainOffset, at.plainOffset + at.plainLen).arrayBuffer());
    const sealed = await nestRestSealPiece(key, i, at.last, plain);
    hash.update(sealed);
    size += sealed.length;
  }
  return { size, sha: hash.digestHex() };
}

/**
 * 4354f: a sealed content opened piece by piece with its object key (raw, as
 * the carried head names it). `null` when its size does not fit, a piece does
 * not open, or the opened bytes are not the content the head names.
 */
export async function nestRestOpenBlob(keyRaw: Uint8Array, sealed: Blob, plain: { size: number; sha: string }): Promise<Blob | null> {
  const n = await nestRestPlainLen(sealed.size);
  if (n === null || n !== plain.size) return null;
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("raw", keyRaw as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
  } catch {
    return null;
  }
  const { openSha256Stream } = await import("@/app/lib/sha256-stream");
  const hash = await openSha256Stream();
  const parts: Uint8Array[] = [];
  for (let i = 0; ; i++) {
    const at = await nestRestPieceAt(n, i);
    if (!at) break;
    const piece = await nestRestOpenPiece(key, i, at.last, new Uint8Array(await sealed.slice(at.sealedOffset, at.sealedOffset + at.sealedLen).arrayBuffer()));
    if (!piece) { hash.digestHex(); return null; }
    hash.update(piece);
    parts.push(piece);
  }
  return hash.digestHex() === plain.sha ? new Blob(parts as BlobPart[]) : null;
}

/**
 * 4354f: the body of a carried `nest:body` packet, opened where its signed form
 * names it as rest-sealed (`rest: {key, size, sha}` — the object key and the
 * plain size and hash). A form without `rest` hands its body back unchanged
 * (a contact's own body, 4353d); `null` = it does not open or is another content.
 */
export async function openCarriedRestBody(rest: unknown, body: Blob): Promise<Blob | null> {
  if (rest === undefined) return body;
  const r = rest as { key?: unknown; size?: unknown; sha?: unknown } | null;
  if (!r || typeof r.key !== "string" || !Number.isSafeInteger(r.size) || typeof r.sha !== "string" || !/^[0-9a-f]{64}$/.test(r.sha)) return null;
  let raw: Uint8Array;
  try { raw = b64ToBytes(r.key); } catch { return null; }
  if (raw.length !== 32) return null;
  try {
    return await nestRestOpenBlob(raw, body, { size: r.size as number, sha: r.sha });
  } finally {
    raw.fill(0);
  }
}
