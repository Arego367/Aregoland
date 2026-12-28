//! The signed Olm bundle of an identity (379e, v2 since 3534g), one set of
//! rules for every platform (3998g, card 0 App Module.md 0.134.8 „The key
//! bundle"): `{v:2, deviceId, registrationId, olm:{identityKey, fallbackKey},
//! accountSig}`. `accountSig` is the account key's signature over
//! [`signed_text`]; the device id is the fingerprint of that key, so a bundle
//! proves itself. Native: `transport::peer::olm`; web: card App's part `olm`
//! (`bundle…`), which checks the signature with the browser's WebCrypto.

use crate::jsv::jv::{lossy, Jv};

/// How often the fallback key — and with it the signed bundle — is renewed.
/// vodozemac keeps the one before, so a peer on last week's bundle gets through.
pub const FALLBACK_KEY_ROTATION_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// Is the fallback key made at `created` due for a new one?
pub fn fallback_due(created: f64, now: f64) -> bool {
    now - created > FALLBACK_KEY_ROTATION_MS
}

/// What `accountSig` signs: every other field of the bundle.
pub fn signed_text(device_id: &str, registration_id: f64, identity_key: &str, fallback_key: &str) -> String {
    [device_id, "olm-bundle:v2", &Jv::Num(registration_id).text(), identity_key, fallback_key].join(":")
}

/// The fields of a well-formed v2 bundle, its signature not checked yet.
#[derive(Debug, Clone, PartialEq)]
pub struct Fields {
    pub device_id: String,
    pub registration_id: f64,
    pub identity_key: String,
    pub fallback_key: String,
    pub account_sig: String,
}

impl Fields {
    /// A v1 bundle (the Signal half) is no longer taken (3534g).
    pub fn of(bundle: &Jv) -> Option<Fields> {
        let text = |v: Option<&Jv>| v.and_then(Jv::as_str).map(lossy);
        if !matches!(bundle.get("v"), Some(Jv::Num(v)) if *v == 2.0) {
            return None;
        }
        let registration_id = match bundle.get("registrationId") {
            Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 => *n,
            _ => return None,
        };
        let olm = bundle.get("olm")?;
        Some(Fields {
            device_id: text(bundle.get("deviceId"))?,
            registration_id,
            identity_key: text(olm.get("identityKey"))?,
            fallback_key: text(olm.get("fallbackKey"))?,
            account_sig: text(bundle.get("accountSig"))?,
        })
    }

    pub fn signed_text(&self) -> String {
        signed_text(&self.device_id, self.registration_id, &self.identity_key, &self.fallback_key)
    }
}

/// A received bundle that names the expected device. What is left to check:
/// the key belongs to that id, and it signed [`Fields::signed_text`].
pub fn received(expected: &str, bundle: &Jv) -> Option<Fields> {
    Fields::of(bundle).filter(|f| f.device_id == expected)
}

/// Does the stored own bundle still say exactly this? 2958in: also the device
/// id — linking gives this device a new one, and a bundle signed under the old
/// id fails at every peer.
pub fn still_holds(stored: &Jv, device_id: &str, registration_id: f64, identity_key: &str, fallback_key: &str) -> bool {
    Fields::of(stored).is_some_and(|f| {
        f.device_id == device_id && f.registration_id == registration_id && f.identity_key == identity_key && f.fallback_key == fallback_key
    })
}
