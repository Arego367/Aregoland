//! The bundle and the contact payload (3640i), as `signal/key-manager.ts`
//! and `auth/share.ts` build and `signal/peer-bundle-store.ts` checks them.

use crate::crypto::{is_self_certifying, random_bytes, verify};
use crate::state::{now_ms, State};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

/// `canonicalBundleString` (v2, 3534g): the device id, the registration id
/// and the Olm keys — everything the account signature covers.
fn canonical_bundle(device_id: &str, registration_id: u64, identity_key: &str, fallback_key: &str) -> String {
    [device_id, "olm-bundle:v2", &registration_id.to_string(), identity_key, fallback_key].join(":")
}

/// `{v:2, deviceId, registrationId, olm:{identityKey, fallbackKey},
/// accountSig}`, signed by the device key.
pub fn own_bundle(s: &State) -> Value {
    let key = s.device_key();
    let olm = s.olm();
    let identity_key = olm.curve25519_key();
    let fallback_key = olm.fallback_key().expect("a fallback key");
    let account_sig = key.sign(&canonical_bundle(&s.device_id(), s.registration_id as u64, &identity_key, &fallback_key));
    json!({
        "v": 2,
        "deviceId": s.device_id(),
        "registrationId": s.registration_id,
        "olm": { "identityKey": identity_key, "fallbackKey": fallback_key },
        "accountSig": account_sig,
    })
}

/// `verifyPeerBundle`: a v2 bundle, the key certifies the id, the id is the
/// bundle's, and `accountSig` holds over all of it.
pub fn verify_peer(expected_id: &str, jwk: &Value, bundle: &Value) -> bool {
    if bundle["v"] != 2 || bundle["deviceId"].as_str() != Some(expected_id) || !is_self_certifying(expected_id, jwk) {
        return false;
    }
    let (Some(account_sig), Some(reg), Some(ik), Some(fk)) = (
        bundle["accountSig"].as_str(),
        bundle["registrationId"].as_u64(),
        bundle["olm"]["identityKey"].as_str(),
        bundle["olm"]["fallbackKey"].as_str(),
    ) else {
        return false;
    };
    verify(jwk, &canonical_bundle(expected_id, reg, ik, fk), account_sig)
}

/// The contact payload (`ContactSharePayload`) the server may see: no name,
/// no AL-ID (both travel sealed), base64 of its UTF-8 JSON (`encodePayload`).
pub fn share_payload(s: &State) -> String {
    let (account_jwk, cert, binding) = s.account_proofs();
    let p = json!({
        "v": 1,
        "deviceId": s.device_id(),
        "displayName": "",
        "publicKeyJwk": s.device_key().jwk(),
        "exp": now_ms() + 24 * 60 * 60 * 1000,
        "n": hex::encode(random_bytes(8)),
        "signalBundle": own_bundle(s),
        "accountKeyJwk": account_jwk,
        "accountKeyCert": cert,
        "accountKeySignature": binding,
    });
    STANDARD.encode(p.to_string())
}

pub fn decode_payload(encoded: &str) -> Option<Value> {
    let bytes = STANDARD.decode(encoded.trim()).ok()?;
    let p: Value = serde_json::from_slice(&bytes).ok()?;
    (p["v"] == 1 && p["deviceId"].is_string() && p["publicKeyJwk"].is_object()).then_some(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_bundle_verifies_and_breaks_when_changed() {
        let dir = std::env::temp_dir().join(format!("aregoland-cli-test-{}", hex::encode(random_bytes(6))));
        let s = State::create(&dir, "CLI").unwrap();
        let b = own_bundle(&s);
        let jwk = s.device_key().jwk();
        assert!(verify_peer(&s.device_id(), &jwk, &b));
        let mut forged = b.clone();
        forged["olm"]["identityKey"] = json!("AAAA");
        assert!(!verify_peer(&s.device_id(), &jwk, &forged));
        let p = decode_payload(&share_payload(&s)).unwrap();
        assert_eq!(p["deviceId"], s.device_id());
        assert!(verify_peer(&s.device_id(), &p["publicKeyJwk"], &p["signalBundle"]));
        std::fs::remove_dir_all(dir).ok();
    }
}
