import type { SigningKey } from "./crypto";
import type { UserIdentity } from "./identity";

/**
 * Extrahiert das Signatur-Backend einer Identität für signData(). Trifft die
 * Verzweigung Software/WebAuthn an einer einzigen Stelle, damit Caller die
 * Wahl nicht selbst treffen müssen.
 */
export function getSigningKey(identity: UserIdentity): SigningKey {
  if (identity.keyType === 'webauthn') {
    if (!identity.credentialId) throw new Error('webauthn_identity_missing_credential_id');
    return { keyType: 'webauthn', credentialId: identity.credentialId };
  }
  if (identity.keyType === 'android-keystore') {
    if (!identity.keystoreAlias) throw new Error('android_keystore_identity_missing_alias');
    return { keyType: 'android-keystore', keystoreAlias: identity.keystoreAlias };
  }
  if (!identity.privateKeyJwk) throw new Error('software_identity_missing_private_key');
  return { keyType: 'jwk', privateKeyJwk: identity.privateKeyJwk };
}
