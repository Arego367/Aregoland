//! The bundle and the contact payload (3640i), as `signal/key-manager.ts`
//! and `auth/share.ts` build and `signal/peer-bundle-store.ts` checks them.

use crate::crypto::{b64, is_self_certifying, random_bytes, verify};
use crate::state::{now_ms, State};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};

fn canonical_bundle(b: &Value) -> String {
    [
        b["deviceId"].as_str().unwrap_or("").to_string(),
        "signal-bundle:v1".into(),
        b["signalIdentityKey"].as_str().unwrap_or("").to_string(),
        b["registrationId"].to_string(),
        b["signedPreKeyId"].to_string(),
        b["signedPreKey"].as_str().unwrap_or("").to_string(),
        b["signedPreKeySignature"].as_str().unwrap_or("").to_string(),
    ]
    .join(":")
}

fn canonical_olm(b: &Value, identity_key: &str, fallback_key: &str) -> String {
    [
        b["deviceId"].as_str().unwrap_or(""),
        "olm-bundle:v1",
        b["signalIdentityKey"].as_str().unwrap_or(""),
        &b["registrationId"].to_string(),
        identity_key,
        fallback_key,
    ]
    .join(":")
}

/// `{v:1, deviceId, signalIdentityKey, registrationId, signedPreKeyId,
/// signedPreKey, signedPreKeySignature, accountSig, olm:{identityKey,
/// fallbackKey, sig}}`, both signatures by the device key.
pub fn own_bundle(s: &State) -> Value {
    let key = s.device_key();
    let olm = s.olm();
    let mut b = json!({
        "v": 1,
        "deviceId": s.device_id(),
        "signalIdentityKey": b64(&s.signal_identity().public_signal()),
        "registrationId": s.registration_id,
        "signedPreKeyId": s.signed_pre_key_id,
        "signedPreKey": b64(&s.signed_pre_key().public_signal()),
        "signedPreKeySignature": s.signed_pre_key_signature_b64,
    });
    let account_sig = key.sign(&canonical_bundle(&b));
    let identity_key = olm.curve25519_key();
    let fallback_key = olm.fallback_key().expect("a fallback key");
    let olm_sig = key.sign(&canonical_olm(&b, &identity_key, &fallback_key));
    b["accountSig"] = json!(account_sig);
    b["olm"] = json!({ "identityKey": identity_key, "fallbackKey": fallback_key, "sig": olm_sig });
    b
}

/// `verifyPeerBundle`: the key certifies the id, the id is the bundle's,
/// `accountSig` holds, and an Olm part (if any) carries its own valid signature.
pub fn verify_peer(expected_id: &str, jwk: &Value, bundle: &Value) -> bool {
    if bundle["v"] != 1 || bundle["deviceId"].as_str() != Some(expected_id) || !is_self_certifying(expected_id, jwk) {
        return false;
    }
    let Some(account_sig) = bundle["accountSig"].as_str() else { return false };
    if !verify(jwk, &canonical_bundle(bundle), account_sig) {
        return false;
    }
    match bundle.get("olm") {
        None => true,
        Some(o) => match (o["identityKey"].as_str(), o["fallbackKey"].as_str(), o["sig"].as_str()) {
            (Some(ik), Some(fk), Some(sig)) => verify(jwk, &canonical_olm(bundle, ik, fk), sig),
            _ => false,
        },
    }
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
