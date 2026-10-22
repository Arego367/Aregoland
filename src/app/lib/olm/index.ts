/**
 * 3534c: the 1:1 sessions on vodozemac (Olm), loaded as WebAssembly.
 *
 * The module is the core crate `core/` (Native-Umbau.md N1) built by
 * `pnpm core:wasm` into `./wasm/` — committed, because the gate builds
 * without Rust; `scripts/core-wasm.sh --check` proves the copy is that
 * source's build. Like the Signal port, it is loaded only when the first
 * session needs it: callers `await loadOlm()` from a dynamic import, so
 * Vite keeps glue and module in their own chunk (`olm`).
 *
 * Messages are `(messageType, body)`: 0 = pre-key message (opens a session),
 * 1 = normal message. Keys are vodozemac's unpadded base64. Pickles are
 * sealed under a 32-byte key the caller holds; nothing here stores anything.
 */
import init, {
  OlmAccount,
  OlmSession,
  preKeyIdentityKey,
  verifyEd25519,
} from './wasm/aregoland_core.js';

export type { OlmAccount, OlmSession, OlmEncrypted, OlmInbound } from './wasm/aregoland_core.js';

/** Message type of a pre-key message (the first of a session). */
export const OLM_PRE_KEY = 0;
/** Message type of every later message. */
export const OLM_NORMAL = 1;

export interface OlmModule {
  OlmAccount: typeof OlmAccount;
  OlmSession: typeof OlmSession;
  preKeyIdentityKey: typeof preKeyIdentityKey;
  verifyEd25519: typeof verifyEd25519;
}

let loading: Promise<OlmModule> | null = null;
let testBytes: Uint8Array | null = null;

/**
 * Test seam (node smokes): the module's bytes, read from the file by the
 * test — node's fetch cannot load a `file:` URL. Unused in the app.
 */
export function useOlmBytesForTests(bytes: Uint8Array): void {
  testBytes = bytes;
  loading = null;
}

/** Instantiates the module once per page; every caller shares it. */
export function loadOlm(): Promise<OlmModule> {
  // `new URL(…, import.meta.url)`: Vite emits the .wasm as an asset and puts
  // its hashed name here; a `?url` import would not load under node.
  loading ??= init({ module_or_path: testBytes ?? new URL('./wasm/aregoland_core_bg.wasm', import.meta.url) })
    .then(() => ({ OlmAccount, OlmSession, preKeyIdentityKey, verifyEd25519 }))
    .catch((e: unknown) => {
      // A failed fetch (offline at first use) must not stick for the page.
      loading = null;
      throw e;
    });
  return loading;
}
