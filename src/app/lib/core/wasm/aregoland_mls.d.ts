/* tslint:disable */
/* eslint-disable */

/**
 * `key_packages`: a JSON list of base64 key packages (empty: a key update).
 * Adds `"commit"` and `"welcome"` (or null) to the answer.
 */
export function mls_add(state: Uint8Array, space_id: string, key_packages: string): string;

/**
 * Whether a commit carries an UpdatePath, read with this state's keys (the
 * test mode's removal proof, 3645c).
 */
export function mls_commit_has_path(state: Uint8Array, space_id: string, commit: Uint8Array): boolean;

/**
 * Adds `"message"` (a private message) to the answer.
 */
export function mls_encrypt(state: Uint8Array, space_id: string, plaintext: Uint8Array): string;

/**
 * MLS-Exporter over a kept exporter secret (the house cloud's file keys).
 */
export function mls_exporter(exporter_secret: Uint8Array, label: string, context: Uint8Array, length: number): Uint8Array;

export function mls_found(_private: Uint8Array, space_id: string): string;

/**
 * `{"groupInfo", "epoch"}` for a member that catches up.
 */
export function mls_group_info(state: Uint8Array, space_id: string): string;

/**
 * A stored group state (core or ts-mls): `{"state", "legacy"}`.
 */
export function mls_group_open(state: Uint8Array, space_id: string): string;

export function mls_info(state: Uint8Array, space_id: string): string;

export function mls_join(_private: Uint8Array, welcome: Uint8Array, space_id: string): string;

/**
 * The device id a key package names, or undefined.
 */
export function mls_key_package_identity(key_package: Uint8Array): string | undefined;

/**
 * `[{"public", "private"}]`: `count` fresh key packages of `device_id`.
 */
export function mls_key_packages(device_id: string, count: number): string;

/**
 * A bag value (core state or ts-mls JSON) beside its public key package, as
 * the private state that joins with it.
 */
export function mls_private_open(_public: Uint8Array, bag_value: string): Uint8Array;

/**
 * `{"kind": "application"|"commit"|"proposal", …}`: an application message
 * with `"sender"` and `"plaintext"` (base64), a commit with `"stillMember"`;
 * `"after"` is the new state, or null when the commit removed this device.
 */
export function mls_process(state: Uint8Array, space_id: string, message: Uint8Array): string;

/**
 * `device_ids`: a JSON list. `null` when none of them is in the group; else
 * the answer with `"commit"` and `"removed"`.
 */
export function mls_remove(state: Uint8Array, space_id: string, device_ids: string): string | undefined;

/**
 * `{"kind": "joined", …after, "commit"}`, `{"kind": "selfRemoved"}` or
 * `{"kind": "notAhead"}`.
 */
export function mls_resync(state: Uint8Array, space_id: string, group_info: Uint8Array): string;

/**
 * The wire format an `MLSMessage` names, or undefined.
 */
export function mls_wire_kind(message: Uint8Array): string | undefined;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly mls_add: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_commit_has_path: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_encrypt: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_exporter: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly mls_found: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly mls_group_info: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly mls_group_open: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly mls_info: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly mls_join: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_key_package_identity: (a: number, b: number, c: number) => void;
    readonly mls_key_packages: (a: number, b: number, c: number, d: number) => void;
    readonly mls_private_open: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly mls_process: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_remove: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_resync: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly mls_wire_kind: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export2: (a: number, b: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number, d: number) => number;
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
