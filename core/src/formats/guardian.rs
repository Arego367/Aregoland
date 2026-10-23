//! The guardian line's sealed forms (card 5.30 / 2.5.8) and the seal-key
//! certificate that lets them reach a hardware-account device (2952). TS:
//! `src/app/lib/guardian-settings-crypto.ts`, `src/app/lib/guardian-relay-crypto.ts`,
//! `src/app/lib/device-seal-key.ts` (identity form), all on `PWv1`
//! (`cross_owner.rs`). Vectors: `guardian.json`, the other way `guardian-core.json`.
//!
//! ```text
//! setting (guardian → child)   = base64(PWv1(utf8(setting JSON)))   for the child device
//!     a payload that is not base64 of a PWv1 blob is an old plaintext one (before 154f)
//!
//! relay (child → guardians)    = [ base64(PWv1(padded)) ]  one per guardian device, no recipient label
//!     padded = u32be(len(utf8(JSON))) | utf8(JSON) | zeros   → exactly 2048 bytes
//!
//! seal cert (identity form)    = { jwk: {kty,crv,x,y}, at, sig }
//!     sig = base64(ECDSA P-256/SHA-256 r ‖ s) by the identity key over
//!           utf8("aregoland-seal-key:v1|" + deviceId + "|" + canonical JWK + "|" + at)
//!     canonical JWK = JSON.stringify({kty:"EC", crv:"P-256", x, y})
//!     deviceId must be the identity key's fingerprint: hex(SHA-256(raw point)[0..12])
//! ```
//!
//! Why the padding: AES-GCM keeps the length, so without it the envelope size
//! would tell the server how long the preview was and which fields were set.
//! Why the relay has no recipient label: the guardian's device tries each
//! envelope; only the one bound to its own device id opens.
//!
//! Why the seal cert: a device whose identity key lives in hardware (Android
//! keystore) cannot do ECDH with it, so it keeps a software seal key only for
//! opening envelopes. Its identity key signs that seal key once; a sender that
//! checks the cert seals to the seal key instead (`getSealingKey`). A server
//! that slips in another cert fails the signature — only the key whose
//! fingerprint IS the device id can make it.
//!
//! Not here: the account form of the cert (`by: "account"`, passkey devices —
//! a chain through the account-key certificate) and a `WA1:` WebAuthn
//! signature in the identity form; both need a hardware key to be written.
//! A cert that carries `by` is the caller's to route away from
//! [`verify_seal_cert`].

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, P256Public, P256Secret, Result};
use crate::formats::cross_owner;

const IV: usize = 12;

// ── the setting sent to the child ───────────────────────────────────────────

/// Seals a setting for the child device (`encryptGuardianSettingPayload`).
pub fn seal_setting(child_device_id: &str, child: &P256Public, setting_json: &str) -> Result<String> {
    seal_setting_with(child_device_id, child, setting_json, &P256Secret::generate()?, &crypto::random::<IV>()?)
}

/// [`seal_setting`] with the ephemeral key and IV given — for vectors only.
pub fn seal_setting_with(child_device_id: &str, child: &P256Public, setting_json: &str, ephemeral: &P256Secret, iv: &[u8; IV]) -> Result<String> {
    Ok(crypto::b64(&cross_owner::seal_with(child_device_id, child, setting_json.as_bytes(), ephemeral, iv)?))
}

/// What arrived as `payload_encrypted`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Setting {
    /// Opened with this device's key.
    Sealed(String),
    /// Not a sealed payload: the old plaintext form, passed on as it came
    /// (`decryptGuardianSettingPayload`). The caller decides whether it still
    /// takes it.
    Plain(String),
}

/// Opens a setting on the child device. A payload that is base64 of a `PWv1`
/// blob must open; anything else is [`Setting::Plain`].
pub fn open_setting(my_key: &P256Secret, my_device_id: &str, payload: &str) -> Result<Setting> {
    let Ok(bytes) = crypto::b64_decode(payload) else { return Ok(Setting::Plain(payload.to_string())) };
    if !cross_owner::is_pwcv1(&bytes) {
        return Ok(Setting::Plain(payload.to_string()));
    }
    let plain = cross_owner::open(my_key, my_device_id, &bytes)?;
    String::from_utf8(plain.to_vec()).map(Setting::Sealed).map_err(|_| CryptoError::Input("setting is not UTF-8"))
}

// ── the child's relay to every guardian device ──────────────────────────────

/// Every envelope's plaintext is exactly this long.
pub const PADDED_LEN: usize = 2048;
/// The most JSON bytes an envelope carries (`GUARDIAN_RELAY_PAYLOAD_LIMIT`).
pub const PAYLOAD_LIMIT: usize = PADDED_LEN - 4;

fn pad(json: &str) -> Result<Zeroizing<Vec<u8>>> {
    let body = json.as_bytes();
    if body.len() > PAYLOAD_LIMIT {
        return Err(CryptoError::Input("guardian relay payload too large"));
    }
    let mut out = Zeroizing::new(vec![0u8; PADDED_LEN]);
    out[..4].copy_from_slice(&(body.len() as u32).to_be_bytes());
    out[4..4 + body.len()].copy_from_slice(body);
    Ok(out)
}

fn unpad(block: &[u8]) -> Option<&[u8]> {
    if block.len() != PADDED_LEN {
        return None;
    }
    let len = u32::from_be_bytes(block[..4].try_into().unwrap()) as usize;
    (len <= PAYLOAD_LIMIT).then(|| &block[4..4 + len])
}

/// One guardian device to seal for: its id and the key it opens with (its
/// identity key, or its certified seal key — see [`verify_seal_cert`]).
pub struct Recipient<'a> {
    pub device_id: &'a str,
    pub key: &'a P256Public,
}

/// Seals the relay JSON once per guardian device (`sealForRecipients`), in the
/// order given. No recipient, no envelope — never a plaintext.
pub fn seal_relay(recipients: &[Recipient], json: &str) -> Result<Vec<String>> {
    let parts = recipients.iter().map(|_| Ok((P256Secret::generate()?, crypto::random::<IV>()?))).collect::<Result<Vec<_>>>()?;
    seal_relay_with(recipients, json, &parts)
}

/// [`seal_relay`] with one ephemeral key and IV per recipient — for vectors only.
pub fn seal_relay_with(recipients: &[Recipient], json: &str, parts: &[(P256Secret, [u8; IV])]) -> Result<Vec<String>> {
    if parts.len() != recipients.len() {
        return Err(CryptoError::Input("one ephemeral key and IV per recipient"));
    }
    let padded = pad(json)?;
    recipients
        .iter()
        .zip(parts)
        .map(|(r, (eph, iv))| Ok(crypto::b64(&cross_owner::seal_with(r.device_id, r.key, &padded, eph, iv)?)))
        .collect()
}

/// The guardian's side (`openGuardianRelay`): tries every envelope with this
/// device's opening key and gives the JSON text of the first one that opens
/// and has the padded form. `None` when none is for this device. Parsing the
/// JSON is the caller's (the web takes only an object or array).
pub fn open_relay(my_key: &P256Secret, my_device_id: &str, sealed: &[&str]) -> Option<String> {
    sealed.iter().find_map(|item| {
        let bytes = crypto::b64_decode(item).ok()?;
        let plain = cross_owner::open(my_key, my_device_id, &bytes).ok()?;
        String::from_utf8(unpad(&plain)?.to_vec()).ok()
    })
}

// ── the seal-key certificate, identity form ─────────────────────────────────

const SEAL_CERT_DOMAIN: &str = "aregoland-seal-key:v1|";
const DEVICE_ID_BYTES: usize = 12;

/// A device id as the web derives it from an identity key (`deriveDeviceId`):
/// the first 12 bytes of SHA-256 over the raw point, lowercase hex.
pub fn device_id(identity: &P256Public) -> String {
    crypto::hex(&crypto::sha256(&[&identity.raw()])[..DEVICE_ID_BYTES])
}

/// Whether `identity` is the key whose fingerprint is `claimed`
/// (`isKeySelfCertifying`): `AC-` and dashes dropped, case ignored, and only
/// a full 96-bit id (24 hex) counts.
pub fn self_certifies(claimed: &str, identity: &P256Public) -> bool {
    let rest = match claimed.get(..3) {
        Some(head) if head.eq_ignore_ascii_case("AC-") => &claimed[3..],
        _ => claimed,
    };
    let normal: String = rest.chars().filter(|&c| c != '-').flat_map(char::to_lowercase).collect();
    normal.len() == 24 && normal == device_id(identity)
}

/// A seal-key certificate as it travels (`SealCert` without `by`). `x`, `y`
/// are the JWK members exactly as they came: the signature is over them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealCert {
    pub x: String,
    pub y: String,
    /// Issue time, ms since 1970 — the newer cert wins at the receiver.
    pub at: i64,
    /// base64 of the 64-byte r ‖ s signature.
    pub sig: String,
}

fn canonical_jwk(x: &str, y: &str) -> String {
    // x and y are base64url (checked as a point by the caller of this), so
    // they need no JSON escaping.
    format!(r#"{{"kty":"EC","crv":"P-256","x":"{x}","y":"{y}"}}"#)
}

/// The signed text (`sealCertPayload`). `at` is written as JavaScript writes
/// an integer number.
pub fn seal_cert_payload(device_id: &str, x: &str, y: &str, at: i64) -> String {
    format!("{SEAL_CERT_DOMAIN}{device_id}|{}|{at}", canonical_jwk(x, y))
}

/// Issues the identity-form cert: the identity key signs the seal key for
/// this device id (`issueSealCert`, keystore branch). The nonce is RFC 6979,
/// so it is the same signature for the same input.
pub fn issue_seal_cert(identity: &P256Secret, device_id: &str, seal: &P256Public, at: i64) -> SealCert {
    let (x, y) = seal.jwk_xy();
    let sig = crypto::b64(&identity.sign(seal_cert_payload(device_id, &x, &y, at).as_bytes()));
    SealCert { x, y, at, sig }
}

/// Checks a received identity-form cert (`verifySealCert`): the device id must
/// be the identity key's fingerprint, and that key must have signed exactly
/// this seal key for exactly this id and time. Gives the seal key to seal to,
/// or `None`.
pub fn verify_seal_cert(device_id: &str, identity: &P256Public, cert: &SealCert) -> Option<P256Public> {
    let seal = P256Public::from_jwk(&cert.x, &cert.y).ok()?;
    if !self_certifies(device_id, identity) {
        return None;
    }
    let sig = crypto::b64_decode(&cert.sig).ok()?;
    identity.verify(seal_cert_payload(device_id, &cert.x, &cert.y, cert.at).as_bytes(), &sig).then_some(seal)
}
