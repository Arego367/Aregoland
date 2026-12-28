/* tslint:disable */
/* eslint-disable */

export class AppCore {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * [`Self::act`] for a card whose answer IS a text (card 0's part
     * `delivery`, 4454u): that text as it is, not quoted once more — a large
     * answer is then parsed once by the caller, not twice.
     */
    actText(card: number, action: string): string;
    /**
     * Runs one action (JSON) of the card; its outcome as JSON.
     */
    act(card: number, action: string): string;
    /**
     * The card numbers the core carries.
     */
    cards(): Uint8Array;
    /**
     * `world`: `"real"` (live) or `"test"` (dev); `store`: the four
     * functions of the web's store door.
     */
    constructor(world: string, store: any);
    /**
     * Answers one question (JSON) of the card's rules, as JSON.
     */
    query(card: number, q: string): string;
    /**
     * The card's read model as JSON.
     */
    read(card: number): string;
    /**
     * `f(cardNumber)` after every change a module made; the number cancels it.
     */
    subscribe(f: Function): number;
    unsubscribe(id: number): void;
}

/**
 * `formats::media_clean`: one file on its way through the cleaning. The web
 * reads what `next` asks for and joins what it answers.
 */
export class MediaCleaner {
    free(): void;
    [Symbol.dispose](): void;
    constructor(size: number);
    /**
     * First without bytes, then with those just asked for. As JSON:
     * `{"read": [from, to]}`, `{"asIs": true}`, `{"refused": "<why>"}` or
     * `{"parts": […]}` — a range `[from, to]` of the file, `{"zeros": n}` or
     * `{"made": n}` (`piece(n)`).
     */
    next(bytes?: Uint8Array | null): string;
    /**
     * The bytes of a made piece; it is handed over once.
     */
    piece(n: number): Uint8Array;
}

/**
 * The SHA-256 that runs along with a large file's pieces (3835aj, card 10
 * 10.59): the record's and the seal's whole-content hash without the whole
 * file in memory. One value, then it is spent (`sha256_stream_already_finished`).
 */
export class Sha256Stream {
    free(): void;
    [Symbol.dispose](): void;
    digestHex(): string;
    constructor();
    update(bytes: Uint8Array): void;
    readonly bytesRead: number;
}

/**
 * `len` bytes stretched from `input` under a stored record (JSON). A record
 * that is not Argon2id 1.3 at one of the two sets is refused; a device
 * without the memory gets `crypto: bad input: argon2: memory`.
 */
export function argon2id_derive(record: string, input: Uint8Array, len: number): Uint8Array;

/**
 * The raw call (RFC 9106 with secret and associated data) — for the
 * device measurement; the app derives through records.
 */
export function argon2id_raw(password: Uint8Array, salt: Uint8Array, secret: Uint8Array, ad: Uint8Array, m_kib: number, t: number, p: number, len: number): Uint8Array;

/**
 * A fresh record as JSON `{alg, v, m, t, p, salt}`: `set` is `"default"`
 * (m = 64 MiB, t = 3, p = 4) or `"fallback"` (m = 32 MiB, t = 4, p = 4).
 */
export function argon2id_record(set: string): string;

/**
 * BLAKE2b, `out_len` 1–64, key 0–64 bytes.
 */
export function blake2b_hash(out_len: number, key: Uint8Array, data: Uint8Array): Uint8Array;

/**
 * What a stored file's first bytes say: `v1`, `v2`, `v3`, `newer` or `bad`.
 */
export function cloud_file_kind(first: Uint8Array): string;

/**
 * The chunk size the app writes.
 */
export function cloud_file_v3_chunk(): number;

/**
 * Chunk `index` of a stored file: its sealed bytes `[start, end)`, whether
 * it is the last, and its nonce (base64).
 */
export function cloud_file_v3_chunk_at(total: number, head_len: number, chunk: number, prefix: Uint8Array, index: number): string;

/**
 * A `WCv3` head from its parts (the wraps as WebCrypto made them).
 */
export function cloud_file_v3_head(iv1: Uint8Array, wrap_d: Uint8Array, iv3: Uint8Array, wrap_a: Uint8Array, prefix: Uint8Array): Uint8Array;

/**
 * The chunks of a stored file of `total` bytes: `{"chunks", "plain"}`; a
 * size no writer makes throws.
 */
export function cloud_file_v3_layout(total: number, head_len: number, chunk: number): string;

/**
 * The nonce of chunk `index` as the writer seals it.
 */
export function cloud_file_v3_nonce(prefix: Uint8Array, index: number, last: boolean): Uint8Array;

/**
 * The head in a file's first bytes: `{"more": n}` (read n bytes and ask
 * again) or `{"headLen", "iv1", "wrapD", "iv3", "wrapA", "prefix", "chunk"}`
 * (bytes in base64); a refusal throws.
 */
export function cloud_file_v3_parse(first: Uint8Array): string;

/**
 * The plaintext size shown for a stored `WCv3` file. Display only.
 */
export function cloud_file_v3_plain_size(total: number): number;

/**
 * Where an opened envelope's body starts (from its first four bytes and its
 * length), or -1 when it is no envelope.
 */
export function nest_envelope_body_at(first4: Uint8Array, total: number): number;

/**
 * An envelope's front (len ‖ head); the web appends the body and seals it
 * with `nest_iv` (bulk AES on the platform).
 */
export function nest_envelope_front(head: string): Uint8Array;

/**
 * The nonce of one seal: 12 random bytes (AES-GCM, never twice for a key).
 */
export function nest_iv(): Uint8Array;

/**
 * `deriveNestByteMaterial`: `{"channelId", "key" (base64), "authToken"}`.
 */
export function nest_material(eudi_hash: string, account_secret: string): string;

/**
 * Opens a control message's `{iv, ct}`; `undefined` when it does not open.
 */
export function nest_open_bytes(key: Uint8Array, iv: string, ct: string): Uint8Array | undefined;

/**
 * Where a wire body (iv ‖ ciphertext ‖ tag) splits: the ciphertext's offset,
 * or -1 when it is shorter than iv and tag and is not opened at all.
 */
export function nest_piece_split(len: number): number;

/**
 * The Nest address of a content (its plain SHA-256 hex).
 */
export function nest_rest_address(addr_key: Uint8Array, plain_hash: string): string;

/**
 * The entry id of a path inside a folder.
 */
export function nest_rest_entry_id(addr_key: Uint8Array, folder: string, path: string): string;

/**
 * The folder id the Nest keeps.
 */
export function nest_rest_folder_id(addr_key: Uint8Array, folder: string): string;

/**
 * Does the Nest's proof show it holds exactly these sealed bytes?
 */
export function nest_rest_held_matches(auth_token: string, addr: string, ct_hash: string, nonce: string, proof: string): boolean;

/**
 * `{"rest", "meta", "addr"}`, each the 32 raw bytes in base64 — from a
 * Nest's rest secret R (64 hex, 4307p), never from the account secret.
 */
export function nest_rest_keys(rest_secret: string): string;

/**
 * A fresh rest secret R (64 hex) for a Nest that holds none yet.
 */
export function nest_rest_new_secret(): string;

/**
 * The 32 raw bytes of one content's piece key.
 */
export function nest_rest_object_key(rest_key: Uint8Array, plain_hash: string): Uint8Array;

/**
 * Opens a sealed meta; null when it does not open.
 */
export function nest_rest_open_meta(meta_key: Uint8Array, sealed: string): string | undefined;

/**
 * Plain bytes per piece.
 */
export function nest_rest_piece(): number;

/**
 * The AAD of piece `index` (`last` on the final one).
 */
export function nest_rest_piece_aad(index: number, last: boolean): Uint8Array;

/**
 * Piece `index` of a content: `{"plainOffset","plainLen","sealedOffset","sealedLen","last"}`, or null.
 */
export function nest_rest_piece_at(plain_len: number, index: number): string;

/**
 * How many pieces a content of `plain_len` bytes has.
 */
export function nest_rest_piece_count(plain_len: number): number;

/**
 * Does a plain piece of `plain_len` bytes fit its place (only the last may be shorter)?
 */
export function nest_rest_piece_fits(plain_len: number, last: boolean): boolean;

/**
 * The nonce of piece `index`.
 */
export function nest_rest_piece_nonce(index: number): Uint8Array;

/**
 * The pieces covering a plain range: `[first, last]`, or null.
 */
export function nest_rest_pieces_for_range(plain_len: number, offset: number, len: number): string;

/**
 * The plain size behind a sealed size; -1 when none seals to it.
 */
export function nest_rest_plain_len(sealed_len: number): number;

/**
 * Seals a metadata JSON (fresh nonce, the core's AES — it is small).
 */
export function nest_rest_seal_meta(meta_key: Uint8Array, json: string): string;

/**
 * The sealed size of a content of `plain_len` bytes.
 */
export function nest_rest_sealed_len(plain_len: number): number;

/**
 * Can `sealed_len` sealed bytes be one piece?
 */
export function nest_rest_sealed_piece_fits(sealed_len: number): boolean;

/**
 * 4307j: the tag of an entry's id inside its pot.
 */
export function nest_rest_sync_id(tag_key: Uint8Array, pot: string, id: string): string;

/**
 * 4307j: opens a sealed sync entry of its row; `undefined` when it does not open.
 */
export function nest_rest_sync_open(sync_key: Uint8Array, pot_field: string, id_field: string, sealed: string): string | undefined;

/**
 * 4307j: the tag of a pot's name in the Nest's sync store.
 */
export function nest_rest_sync_pot(tag_key: Uint8Array, pot: string): string;

/**
 * 4307j: one sync entry sealed for its row on the Nest.
 */
export function nest_rest_sync_seal(sync_key: Uint8Array, pot_field: string, id_field: string, json: string): string;

/**
 * Opens a wrap with an account secret: R, or `undefined` when it does not open.
 */
export function nest_rest_unwrap(account_secret: string, kid: string, wrapped: string): string | undefined;

/**
 * R wrapped under an account secret: `{"kid", "wrapped"}`.
 */
export function nest_rest_wrap(account_secret: string, rest_secret: string): string;

/**
 * Which account secret a wrap is under (`kid`).
 */
export function nest_rest_wrap_kid(account_secret: string): string;

/**
 * A control message: `{"iv", "ct"}` in base64 (small — sealed here).
 */
export function nest_seal_bytes(key: Uint8Array, plain: Uint8Array): string;

/**
 * The envelope key of an account token: 32 raw bytes for WebCrypto.
 */
export function nest_sealed_key(auth_token: string): Uint8Array;

/**
 * May a `{iv, ct}` (decoded lengths) be opened? A 12-byte iv and at least
 * the 16-byte tag — what `formats::nest::open_bytes` accepts.
 */
export function nest_sealed_ok(iv_len: number, ct_len: number): boolean;

/**
 * Opens a recovery copy with the key typed or scanned (7 words or the QR
 * text) under the account's record: the content as text. Another key, a
 * changed byte or a foreign form all answer `crypto: …` alike.
 */
export function recovery_copy_open(text: string, record: string, blob: string): string;

/**
 * The sealed recovery copy (5356av, `formats::recovery_copy`): `content`
 * (the caller's JSON text) sealed to the recovery public key (raw P-256,
 * base64url) — a base64url blob of one size for every account. Needs only
 * the public half, so any own device re-seals after a rotation.
 */
export function recovery_copy_seal(public_key: string, content: string): string;

/**
 * A new recovery key (5356n) under a fresh record of `set`: JSON `{words
 * (7), qr, record, publicKey (raw, base64url), fingerprint}`. The words and
 * the QR text are shown once and never stored; the rest is the public half.
 */
export function recovery_key_new(set: string): string;

/**
 * A recovery key typed or scanned (7 words or the QR text) under the
 * account's record: JSON `{publicKey, fingerprint}`; a misread code or an
 * unknown word is refused (`crypto: bad input: recovery: …`).
 */
export function recovery_key_open(text: string, record: string): string;

/**
 * The old recovery key, typed or scanned under its record, signs its
 * successor's fingerprint (5356o, `renew_message`): JSON `{pub, sig,
 * fingerprint}` — `fingerprint` is the typed key's, so the caller sees
 * whether it is the account's before it hands the link on.
 */
export function recovery_key_sign_successor(text: string, record: string, next_fp: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_appcore_free: (a: number, b: number) => void;
    readonly __wbg_mediacleaner_free: (a: number, b: number) => void;
    readonly __wbg_sha256stream_free: (a: number, b: number) => void;
    readonly appcore_act: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_actText: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_cards: (a: number, b: number) => void;
    readonly appcore_new: (a: number, b: number, c: number, d: number) => void;
    readonly appcore_query: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_read: (a: number, b: number, c: number) => void;
    readonly appcore_subscribe: (a: number, b: number) => number;
    readonly appcore_unsubscribe: (a: number, b: number) => void;
    readonly argon2id_derive: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly argon2id_raw: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => void;
    readonly argon2id_record: (a: number, b: number, c: number) => void;
    readonly blake2b_hash: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly cloud_file_kind: (a: number, b: number, c: number) => void;
    readonly cloud_file_v3_chunk: () => number;
    readonly cloud_file_v3_chunk_at: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly cloud_file_v3_head: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => void;
    readonly cloud_file_v3_layout: (a: number, b: number, c: number, d: number) => void;
    readonly cloud_file_v3_nonce: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly cloud_file_v3_parse: (a: number, b: number, c: number) => void;
    readonly cloud_file_v3_plain_size: (a: number) => number;
    readonly mediacleaner_new: (a: number) => number;
    readonly mediacleaner_next: (a: number, b: number, c: number, d: number) => void;
    readonly mediacleaner_piece: (a: number, b: number, c: number) => void;
    readonly nest_envelope_body_at: (a: number, b: number, c: number) => number;
    readonly nest_envelope_front: (a: number, b: number, c: number) => void;
    readonly nest_iv: (a: number) => void;
    readonly nest_material: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_open_bytes: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly nest_piece_split: (a: number) => number;
    readonly nest_rest_address: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_entry_id: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly nest_rest_folder_id: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_held_matches: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => number;
    readonly nest_rest_keys: (a: number, b: number, c: number) => void;
    readonly nest_rest_new_secret: (a: number) => void;
    readonly nest_rest_object_key: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_open_meta: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_piece: () => number;
    readonly nest_rest_piece_aad: (a: number, b: number, c: number) => void;
    readonly nest_rest_piece_at: (a: number, b: number, c: number) => void;
    readonly nest_rest_piece_count: (a: number, b: number) => void;
    readonly nest_rest_piece_fits: (a: number, b: number) => number;
    readonly nest_rest_piece_nonce: (a: number, b: number) => void;
    readonly nest_rest_pieces_for_range: (a: number, b: number, c: number, d: number) => void;
    readonly nest_rest_plain_len: (a: number) => number;
    readonly nest_rest_seal_meta: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_sealed_len: (a: number, b: number) => void;
    readonly nest_rest_sealed_piece_fits: (a: number) => number;
    readonly nest_rest_sync_id: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly nest_rest_sync_open: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly nest_rest_sync_pot: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_sync_seal: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly nest_rest_unwrap: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly nest_rest_wrap: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_rest_wrap_kid: (a: number, b: number, c: number) => void;
    readonly nest_seal_bytes: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_sealed_key: (a: number, b: number, c: number) => void;
    readonly nest_sealed_ok: (a: number, b: number) => number;
    readonly recovery_copy_open: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly recovery_copy_seal: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly recovery_key_new: (a: number, b: number, c: number) => void;
    readonly recovery_key_open: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly recovery_key_sign_successor: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly sha256stream_bytesRead: (a: number) => number;
    readonly sha256stream_digestHex: (a: number, b: number) => void;
    readonly sha256stream_new: () => number;
    readonly sha256stream_update: (a: number, b: number, c: number, d: number) => void;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export4: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
