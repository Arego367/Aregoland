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
