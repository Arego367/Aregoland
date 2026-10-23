/**
 * Cross-owner vectors, the other way (3642k): `PWv1` and `enc:pw1:` sealed by
 * the native core (`core/src/formats/cross_owner.rs`, written once by
 * `cargo run --example cross_owner_vectors` and passed through), opened here
 * on every `pnpm build` with the web app's own functions. The web-written half
 * is `cloud.json` → `pwcv1` / `pw1Name`.
 */
import { readFileSync } from 'node:fs';

import { decryptFromSender, decryptStringFromSender } from '../../../src/app/lib/cross-owner-crypto';
import { hex, installEnv, unhex } from './env';

interface CrossOwnerCore {
  recipient: { deviceId: string; privateJwk: JsonWebKey };
  blob: { plaintext: string; blob: string };
  name: { plaintext: string; stored: string };
}

export const core = {
  async build(): Promise<CrossOwnerCore> {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/cross-owner-core.json', import.meta.url), 'utf-8'));
  },
  async check(doc: CrossOwnerCore): Promise<string[]> {
    const bad: string[] = [];
    const env = installEnv('cross-owner-core|check');
    try {
      const { deviceId, privateJwk } = doc.recipient;
      const plain = new Uint8Array(await decryptFromSender(privateJwk, deviceId, new Blob([unhex(doc.blob.blob)])));
      if (hex(plain) !== doc.blob.plaintext) bad.push("cross-owner-core: decryptFromSender does not give the core's PWv1 payload back");
      if ((await decryptStringFromSender(privateJwk, deviceId, doc.name.stored)) !== doc.name.plaintext) bad.push("cross-owner-core: decryptStringFromSender differs on the core's enc:pw1: name");
    } catch (e) {
      bad.push(`cross-owner-core: the app's reader failed — ${String(e)}`);
    } finally {
      env.restore();
    }
    return bad;
  },
};
