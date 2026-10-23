/**
 * 3534c: the 1:1 sessions on vodozemac (Olm), loaded as WebAssembly.
 *
 * The module is the shared core (`../core`, Native-Umbau.md W1), loaded once
 * per page by its one loader — since the N2 frame (3642j) this file only
 * picks the Olm classes out of it. Like the Signal port, it is loaded only
 * when the first session needs it: callers `await loadOlm()` from a dynamic
 * import, so Vite keeps glue and module in their own chunk (`aregoland-core`).
 *
 * Messages are `(messageType, body)`: 0 = pre-key message (opens a session),
 * 1 = normal message. Keys are vodozemac's unpadded base64. Pickles are
 * sealed under a 32-byte key the caller holds; nothing here stores anything.
 */
import { loadCore, useCoreBytesForTests } from '../core';
import type { OlmAccount, OlmSession, preKeyIdentityKey, verifyEd25519 } from '../core/wasm/aregoland_core.js';

export type { OlmAccount, OlmSession, OlmEncrypted, OlmInbound } from '../core/wasm/aregoland_core.js';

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

/**
 * Test seam (node smokes): the module's bytes, read from the file by the
 * test — node's fetch cannot load a `file:` URL. Unused in the app.
 */
export function useOlmBytesForTests(bytes: Uint8Array): void {
  useCoreBytesForTests(bytes);
}

/** The Olm part of the core, loaded once per page; every caller shares it. */
export function loadOlm(): Promise<OlmModule> {
  return loadCore().then((m) => ({
    OlmAccount: m.OlmAccount,
    OlmSession: m.OlmSession,
    preKeyIdentityKey: m.preKeyIdentityKey,
    verifyEd25519: m.verifyEd25519,
  }));
}
