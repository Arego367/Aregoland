/* tslint:disable */
/* eslint-disable */

export class AppCore {
    free(): void;
    [Symbol.dispose](): void;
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
 * A control message: `{"iv", "ct"}` in base64 (small — sealed here).
 */
export function nest_seal_bytes(key: Uint8Array, plain: Uint8Array): string;

/**
 * May a `{iv, ct}` (decoded lengths) be opened? A 12-byte iv and at least
 * the 16-byte tag — what `formats::nest::open_bytes` accepts.
 */
export function nest_sealed_ok(iv_len: number, ct_len: number): boolean;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_appcore_free: (a: number, b: number) => void;
    readonly appcore_act: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_cards: (a: number, b: number) => void;
    readonly appcore_new: (a: number, b: number, c: number, d: number) => void;
    readonly appcore_query: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly appcore_read: (a: number, b: number, c: number) => void;
    readonly appcore_subscribe: (a: number, b: number) => number;
    readonly appcore_unsubscribe: (a: number, b: number) => void;
    readonly nest_iv: (a: number) => void;
    readonly nest_material: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_open_bytes: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly nest_piece_split: (a: number) => number;
    readonly nest_seal_bytes: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly nest_sealed_ok: (a: number, b: number) => number;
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
