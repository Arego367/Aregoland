/**
 * 3301 (F5): the person's other identities on this install share its push channel.
 *
 * An FCM token or a web-push subscription belongs to ONE install; until 3301 it
 * also belonged to one account row only — the server took it away from every
 * other id (876), so a put-away profile could never be woken. Now the install
 * registers its channel once, and every other identity it carries proves
 * itself with its own key over
 * `push-register-identity|<its id>|<caller>|<provider>|<ts>|<token>`
 * (`pushSignedStringV2`). The server keeps exactly the identities proven in
 * that request (same EUDI anchor) and drops every other claim on the channel.
 *
 * The wake-up stays content-free and names no identity: an FCM data message is
 * readable by its carrier, and two ids on one token would link them there. The
 * app learns from its own line which identity a message is for.
 *
 * A main identity on a WebAuthn key is left out while a profile is active — its
 * signature would ask the person for a touch on every registration.
 */

import { getSigningKey } from '@/app/auth/identity';
import { signData } from '@/app/auth/crypto';
import { pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';
import { putAwayMainIdentity } from '@/app/lib/profiles';
import { listIdentityKeyIds, readIdentityKeys } from './keys';

export interface PushIdentityProof {
  device_id: string;
  public_key_jwk: JsonWebKey;
  signature: string;
}

/** Proofs of every OTHER identity on this install for one registration. */
export async function pushIdentityProofs(
  callerDeviceId: string,
  provider: 'fcm' | 'webpush' | 'apns' | 'apns-dev' | 'apns-voip' | 'apns-voip-dev',
  timestamp: string,
  token: string,
): Promise<PushIdentityProof[]> {
  const proofs: PushIdentityProof[] = [];
  const data = (id: string) => pushSignedStringV2('push-register-identity', [id, callerDeviceId, provider, timestamp, token]);
  for (const identityId of listIdentityKeyIds()) {
    const keys = readIdentityKeys(identityId);
    if (!keys || keys.deviceId === callerDeviceId) continue;
    try {
      proofs.push({
        device_id: keys.deviceId,
        public_key_jwk: keys.publicKeyJwk,
        signature: await signData({ keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, data(keys.deviceId)),
      });
    } catch { /* this identity stays off the channel this time */ }
  }
  const main = putAwayMainIdentity();
  if (main && main.deviceId !== callerDeviceId && main.keyType !== 'webauthn') {
    try {
      proofs.push({
        device_id: main.deviceId,
        public_key_jwk: main.publicKeyJwk,
        signature: await signData(getSigningKey(main), data(main.deviceId)),
      });
    } catch { /* the main identity stays off the channel this time */ }
  }
  return proofs;
}
