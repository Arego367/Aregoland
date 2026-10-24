/**
 * 3790: the ciphersuite implementation the app's MLS runs on.
 *
 * ts-mls' own `getCiphersuiteImpl`, with one change: the operations that draw
 * a fresh key — a key pair for a KeyPackage (`hpke.generateKeyPair`,
 * `signature.keygen`) and the ephemeral key inside HPKE (`hpke.seal`,
 * `hpke.exportSecret`) — draw again when WebCrypto refuses the draw.
 *
 * Measured 24.10.2026 on the Linux shell (WebKitGTK, test device kind2,
 * scenario house.mls-remove): `crypto.subtle.generateKey('X25519', …)` threw
 * „OperationError: The operation failed for an operation-specific reason"
 * (wrapped by @hpke as NotSupportedError) while building a KeyPackage — in one
 * run, the scenario green on every other device. One refused draw stopped a
 * whole KeyPackage batch, a Welcome or a commit.
 *
 * A refused draw has handed nothing out, so drawing again is the operation
 * done once. Operations without a fresh draw (open, import, derive, sign)
 * are left as they are: a refusal there is about the input and must surface.
 */

import type * as TsMls from 'ts-mls';

type CiphersuiteImpl = Awaited<ReturnType<typeof TsMls.getCiphersuiteImpl>>;

/** Draws per operation before the refusal goes to the caller. */
export const MLS_FRESH_DRAWS = 3;

async function drawn<T>(op: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < MLS_FRESH_DRAWS; i++) {
    try {
      return await op();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** `impl` with its fresh-key operations drawing again on a refusal. */
export function withFreshDraws(impl: CiphersuiteImpl): CiphersuiteImpl {
  const { hpke, signature } = impl;
  return {
    ...impl,
    hpke: {
      ...hpke,
      generateKeyPair: () => drawn(() => hpke.generateKeyPair()),
      seal: (publicKey, plaintext, info, aad) => drawn(() => hpke.seal(publicKey, plaintext, info, aad)),
      exportSecret: (publicKey, context, length, info) => drawn(() => hpke.exportSecret(publicKey, context, length, info)),
    },
    signature: {
      ...signature,
      keygen: () => drawn(() => signature.keygen()),
    },
  };
}

/** The ciphersuite implementation for `name`, as every MLS caller in the app uses it. */
export async function mlsCiphersuiteImpl(
  mls: typeof TsMls,
  name: Parameters<typeof TsMls.getCiphersuiteFromName>[0],
): Promise<CiphersuiteImpl> {
  return withFreshDraws(await mls.getCiphersuiteImpl(mls.getCiphersuiteFromName(name)));
}
