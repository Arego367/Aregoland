/**
 * The core's MLS module (3901a; CEO 3901n, card 0.134.5): the house groups on
 * openmls, built from the same crate with the cargo feature `mls-module`. Its
 * own chunk and its own .wasm, fetched only when a house of this device runs
 * on MLS — never in the start load, never with the cards module. The MLS
 * library files (`src/app/lib/mls/*`) are its adapters and import this file
 * only dynamically.
 */
import init, { initSync } from './wasm/aregoland_mls.js';
import * as wasm from './wasm/aregoland_mls.js';
import { fetchCoreWasm } from './wasm-fetch';

export type MlsModule = typeof wasm;

let loading: Promise<MlsModule> | null = null;
let ready = false;

/** Instantiates the MLS module once per page; a failed fetch does not stick. */
export function loadMlsModule(): Promise<MlsModule> {
  loading ??= (async () => {
    // Under node (smokes, vector writers) from its file; node's fetch cannot
    // load a `file:` URL.
    const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const fs = proc?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL): Uint8Array } | undefined;
    if (fs) {
      initSync({ module: fs.readFileSync(new URL('./wasm/aregoland_mls_bg.wasm', import.meta.url)) });
    } else {
      await init({ module_or_path: fetchCoreWasm(new URL('./wasm/aregoland_mls_bg.wasm', import.meta.url)) });
    }
    ready = true;
    return wasm;
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** Whether the module stands (a sync caller answers its closed side until then). */
export function mlsModuleReady(): boolean {
  return ready;
}
