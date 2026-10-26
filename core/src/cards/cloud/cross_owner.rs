//! A copy sealed for one recipient device, `PWv1` (3835an; TS
//! `src/app/lib/cross-owner-crypto.ts`, 1226b; card 10 10.50), on
//! `formats::cross_owner`.
//!
//! A house sends a member a file (the patient cloud, 10.7): the copy is
//! sealed so only that member's device opens it, independent of the house's
//! MLS epochs. An ephemeral P-256 key, ECDH with the recipient's key, HKDF
//! bound to the recipient's device id — the same blob opened under another
//! device id gives another key and does not open.
//!
//! The core does the key agreement, the derivation and the layout, and
//! checks the keys and the blob as the web did, with its exact refusals. The
//! content's AES stays WebCrypto's (CEO 3835w) — the web gets the content key
//! and IV for one blob; the ephemeral key and the IV come from the web's
//! random source (so a vector run stays deterministic).

use crate::crypto::{P256Public, P256Secret};
use crate::formats::cross_owner::{self, HEADER_LEN, IV, MAGIC};
use crate::jsv::jv::{lossy, Jv};

fn text(v: Option<&Jv>) -> Option<String> {
    match v {
        Some(Jv::Str(s)) if !s.is_empty() => Some(lossy(s)),
        _ => None,
    }
}

fn is_p256(jwk: &Jv) -> bool {
    jwk.get("kty").is_some_and(|k| k.is_str("EC")) && jwk.get("crv").is_some_and(|c| c.is_str("P-256"))
}

/// The recipient's key as the web imported it (`toEcdhJwk`, then the
/// import): a P-256 point, or the refusal's text. Asked before anything is
/// generated, as the web did.
pub fn recipient(recipient: &Jv) -> Result<P256Public, String> {
    let (Some(x), Some(y)) = (text(recipient.get("x")), text(recipient.get("y"))) else {
        return Err("cross_owner_crypto_recipient_key_not_p256".into());
    };
    if !is_p256(recipient) {
        return Err("cross_owner_crypto_recipient_key_not_p256".into());
    }
    P256Public::from_jwk(&x, &y).map_err(|e| format!("DataError: {e}"))
}

/// `encryptForRecipient`'s key part: the header and the content key, or the
/// refusal's text.
pub fn seal(recipient_device_id: &str, recipient_key: &Jv, ephemeral_d: &str, iv: &[u8; IV]) -> Result<(Vec<u8>, Vec<u8>), String> {
    let public = recipient(recipient_key)?;
    let ephemeral = P256Secret::from_jwk_d(ephemeral_d).map_err(|e| format!("DataError: {e}"))?;
    let (head, key) = cross_owner::seal_head(recipient_device_id, &public, &ephemeral, iv).map_err(|e| e.to_string())?;
    Ok((head, key.to_vec()))
}

/// `decryptFromSender`'s key part for a blob of `len` bytes whose first
/// bytes are `head`: the content key and IV, or the refusal's text — in the
/// web's order (size, magic, the own key's `d`, its curve).
pub fn open(my_key: &Jv, my_device_id: &str, head: &[u8], len: usize) -> Result<(Vec<u8>, [u8; IV]), String> {
    if len < HEADER_LEN + 16 || head.len() < HEADER_LEN {
        return Err("cross_owner_crypto_blob_too_small".into());
    }
    if &head[..4] != MAGIC {
        return Err("cross_owner_crypto_bad_magic".into());
    }
    P256Public::from_raw(&head[4..4 + 65]).map_err(|e| format!("DataError: {e}"))?;
    let Some(d) = text(my_key.get("d")) else { return Err("cross_owner_crypto_no_private_d".into()) };
    if !is_p256(my_key) || text(my_key.get("x")).is_none() || text(my_key.get("y")).is_none() {
        return Err("cross_owner_crypto_own_key_not_p256".into());
    }
    let mine = P256Secret::from_jwk_d(&d).map_err(|e| format!("DataError: {e}"))?;
    let (key, iv) = cross_owner::open_head(&mine, my_device_id, &head[..HEADER_LEN]).map_err(|e| e.to_string())?;
    Ok((key.to_vec(), iv))
}

/// `isPwcv1Blob`.
pub fn is_pwcv1(first: &[u8]) -> bool {
    cross_owner::is_pwcv1(first)
}

/// `plaintextSizeFromPwcv1`: `max(0, n - 97)` on any number.
pub fn plain_size(encrypted: f64) -> f64 {
    (encrypted - (HEADER_LEN + 16) as f64).max(0.0)
}

/// `isEncryptedRecipientName`.
pub fn is_sealed_name(stored: &str) -> bool {
    stored.starts_with(cross_owner::NAME_PREFIX)
}
