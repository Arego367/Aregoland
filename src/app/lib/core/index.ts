/**
 * The shared core as WebAssembly — its one loader (W1, Vision 1B.2A.3L; N2
 * frame 3642j). Every part of the web app that runs on the core (today the
 * 1:1 sessions, `../olm`; the module steps of N2 one card after the other)
 * asks for it here, so the page instantiates the module once.
 *
 * The module is the crate `core/` built by `pnpm core:wasm` into `./wasm/`
 * — committed, because the gate builds without Rust;
 * `scripts/core-wasm.sh --check` proves the copy is that source's build, and
 * `pnpm build` holds it to its MANIFEST.json. It is loaded only when the first
 * caller needs it: callers `await loadCore()` from a dynamic import, so Vite
 * keeps glue and module in their own chunk (`aregoland-core`; plain `core` is
 * the name Tauri's `@tauri-apps/api/core` gets).
 */
import init, { initSync } from './wasm/aregoland_core.js';
import * as wasm from './wasm/aregoland_core.js';
import { fetchCoreWasm } from './wasm-fetch';

export type CoreModule = typeof wasm;

let loading: Promise<CoreModule> | null = null;
let loaded: CoreModule | null = null;
let testBytes: Uint8Array | null = null;

/**
 * Test seam (node smokes): the module's bytes, read from the file by the
 * test — node's fetch cannot load a `file:` URL. Unused in the app.
 */
export function useCoreBytesForTests(bytes: Uint8Array): void {
  testBytes = bytes;
  loading = null;
  loaded = null;
}

/** Instantiates the module once per page; every caller shares it. */
export function loadCore(): Promise<CoreModule> {
  // `new URL(…, import.meta.url)`: Vite emits the .wasm as an asset and puts
  // its hashed name here; a `?url` import would not load under node.
  loading ??= init({ module_or_path: testBytes ?? fetchCoreWasm(new URL('./wasm/aregoland_core_bg.wasm', import.meta.url)) })
    .then(() => (loaded = wasm))
    .catch((e: unknown) => {
      // A failed fetch (offline at first use) must not stick for the page.
      loading = null;
      throw e;
    });
  return loading;
}

/**
 * 3642n: under node (the smokes, the vector writers, the node daemon) the core
 * starts synchronously from its file on first use — `process.getBuiltinModule`
 * reads it without a static node import, which a browser bundle could not
 * carry. `null` in a browser: there the page starts it at boot (`loadCore`).
 */
export function loadCoreInNode(): CoreModule | null {
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL): Uint8Array } | undefined;
  if (!fs) return null;
  if (!loading) {
    initSync({ module: testBytes ?? fs.readFileSync(new URL('./wasm/aregoland_core_bg.wasm', import.meta.url)) });
    loading = Promise.resolve(wasm);
    loaded = wasm;
  }
  return wasm;
}

/**
 * The module, synchronously — for code that runs per frame and cannot wait
 * (the P2P line's frames, `wire-frame.ts`, `p2p-crypto.ts`). In the browser
 * it stands after boot (`main.tsx` awaits `startAppCore` before the app's own
 * code); under node it starts from its file. Before that it throws.
 */
export function coreNow(): CoreModule {
  if (loaded) return loaded;
  const m = loadCoreInNode();
  if (m) return m;
  throw new Error('core: the module is not loaded yet (startAppCore runs at boot)');
}
