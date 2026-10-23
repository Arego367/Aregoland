/**
 * The shared core as WebAssembly — its one loader (W1, Native-Umbau.md; N2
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
import init, * as wasm from './wasm/aregoland_core.js';

export type CoreModule = typeof wasm;

let loading: Promise<CoreModule> | null = null;
let testBytes: Uint8Array | null = null;

/**
 * Test seam (node smokes): the module's bytes, read from the file by the
 * test — node's fetch cannot load a `file:` URL. Unused in the app.
 */
export function useCoreBytesForTests(bytes: Uint8Array): void {
  testBytes = bytes;
  loading = null;
}

/** Instantiates the module once per page; every caller shares it. */
export function loadCore(): Promise<CoreModule> {
  // `new URL(…, import.meta.url)`: Vite emits the .wasm as an asset and puts
  // its hashed name here; a `?url` import would not load under node.
  loading ??= init({ module_or_path: testBytes ?? new URL('./wasm/aregoland_core_bg.wasm', import.meta.url) })
    .then(() => wasm)
    .catch((e: unknown) => {
      // A failed fetch (offline at first use) must not stick for the page.
      loading = null;
      throw e;
    });
  return loading;
}
