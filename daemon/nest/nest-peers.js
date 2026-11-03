// The account's own devices the Nest keeps a direct line with (cover 4220,
// Stage 1 part 2). Asked AS this Nest, signed, on the server's registry
// (`/identity/list` — the same door `nest-rotation.js` uses): every device
// under the account anchor that is not split off into a profile of its own
// and is not this Nest. `null` = no answer (the caller keeps what it has: no
// answer shrinks nothing).

import { importPrivateKey, signWithKey } from '../identity.js';

const LIST_TIMEOUT_MS = 15_000;

export async function listOwnDevices({ serverUrl, eudiHash, nestId, identity, fetchImpl = fetch }) {
  try {
    const timestamp = new Date().toISOString();
    const key = await importPrivateKey(identity.privateKeyJwk);
    const signature = await signWithKey(key, `${nestId}identity_list${eudiHash}${timestamp}`);
    const res = await fetchImpl(`${serverUrl}/identity/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eudi_hash: eudiHash, device_id: nestId, signature, timestamp, public_key_jwk: identity.publicKeyJwk }),
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const list = Array.isArray(body?.linked_identities) ? body.linked_identities : null;
    if (!list || !list.some((d) => d?.device_id === nestId)) return null;
    return list
      .filter((d) => typeof d?.device_id === 'string' && d.device_id !== nestId && !d.is_separated)
      .map((d) => d.device_id);
  } catch {
    return null;
  }
}
