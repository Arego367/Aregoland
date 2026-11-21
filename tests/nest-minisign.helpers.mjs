// A minisign signer for tests (5138): a throwaway Ed25519 key that signs the
// way `cargo tauri signer sign` does — "ED" (BLAKE2b-512 prehash), a trusted
// comment `timestamp:<s>\tfile:<name>` and the global signature over both.
// Used by tests/nest-signed-update.smoke.mjs and tests/nest-update.smoke.mjs;
// the release key never comes near a test.

import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

/** → { keyLine, id, sign(message, { timestamp, legacy }) → minisig text } */
export function testSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const id = randomBytes(8);
  const keyLine = Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64');
  return {
    keyLine,
    id: Buffer.from(id).reverse().toString('hex').toUpperCase(),
    sign(message, { timestamp = 1795214628, legacy = false, comment = null } = {}) {
      const msg = Buffer.from(message);
      const sig = sign(null, legacy ? msg : createHash('blake2b512').update(msg).digest(), privateKey);
      const trusted = comment ?? `timestamp:${timestamp}\tfile:eingabe`;
      const glob = sign(null, Buffer.concat([sig, Buffer.from(trusted)]), privateKey);
      return [
        'untrusted comment: signature from tauri secret key',
        Buffer.concat([Buffer.from(legacy ? 'Ed' : 'ED'), id, sig]).toString('base64'),
        `trusted comment: ${trusted}`,
        glob.toString('base64'),
        '',
      ].join('\n');
    },
  };
}

/** A `sha256sum` list naming `bundleSha` as nest/nest-bundle.tar.gz (plus neighbours). */
export function sumsList(bundleSha, { path = 'nest/nest-bundle.tar.gz' } = {}) {
  return [
    `${'1'.repeat(64)}  build-commit.txt`,
    `${'2'.repeat(64)}  nest/install`,
    `${bundleSha}  ${path}`,
    `${'3'.repeat(64)}  nest/nest-version.json`,
    '',
  ].join('\n');
}
