//! `PWv1` — a copy sealed for one recipient device (cross-owner copy, card
//! 6.74 / 10.7; TS `src/app/lib/cross-owner-crypto.ts`), and its text form
//! `enc:pw1:` + base64(PWv1).
//!
//! ```text
//! "PWv1" | ephemeral P-256 public key (65, uncompressed) | iv (12) | AES-GCM ciphertext ‖ tag
//! key = HKDF-SHA-256(ECDH(ephemeral, recipient), salt empty,
//!                    info utf8("aregoland/cross-owner/pwcv1|<recipientDeviceId>"))
//! ```
//!
//! The recipient key is the device's P-256 key — or, where the recipient has
//! a certified seal key (2952, `getSealingKey`), that one; choosing it is the
//! caller's (the guardian/identity module's), the format is the same.

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, P256Public, P256Secret, Result};

pub const MAGIC: &[u8; 4] = b"PWv1";
pub const NAME_PREFIX: &str = "enc:pw1:";
const PUB: usize = 65;
pub const IV: usize = 12;
pub const HEADER_LEN: usize = 4 + PUB + IV;
const INFO_PREFIX: &str = "aregoland/cross-owner/pwcv1";

fn key(shared: &[u8], recipient_device_id: &str) -> Result<Zeroizing<Vec<u8>>> {
    crypto::hkdf_sha256(shared, b"", format!("{INFO_PREFIX}|{recipient_device_id}").as_bytes(), 32)
}

/// Seals `plaintext` for the recipient with a fresh ephemeral key and IV.
pub fn seal(recipient_device_id: &str, recipient: &P256Public, plaintext: &[u8]) -> Result<Vec<u8>> {
    seal_with(recipient_device_id, recipient, plaintext, &P256Secret::generate()?, &crypto::random::<IV>()?)
}

/// [`seal`] with the ephemeral key and IV given — for vectors only.
pub fn seal_with(recipient_device_id: &str, recipient: &P256Public, plaintext: &[u8], ephemeral: &P256Secret, iv: &[u8; IV]) -> Result<Vec<u8>> {
    let (mut out, k) = seal_head(recipient_device_id, recipient, ephemeral, iv)?;
    out.extend_from_slice(&crypto::aes_gcm_encrypt(&k, iv, b"", plaintext)?);
    Ok(out)
}

/// The header of a `PWv1` blob (`"PWv1"`, the ephemeral public key, the IV)
/// and the content key — for a caller that seals the content itself (the
/// web's bulk AES stays WebCrypto's, CEO 3835w).
pub fn seal_head(recipient_device_id: &str, recipient: &P256Public, ephemeral: &P256Secret, iv: &[u8; IV]) -> Result<(Vec<u8>, Zeroizing<Vec<u8>>)> {
    let shared = ephemeral.ecdh(recipient);
    let k = key(&shared[..], recipient_device_id)?;
    let mut head = Vec::with_capacity(HEADER_LEN);
    head.extend_from_slice(MAGIC);
    head.extend_from_slice(&ephemeral.public().raw());
    head.extend_from_slice(iv);
    Ok((head, k))
}

/// The content key and IV of a `PWv1` header for this device — the content
/// is opened by the caller. The header must be whole and carry the magic.
pub fn open_head(my_key: &P256Secret, my_device_id: &str, head: &[u8]) -> Result<(Zeroizing<Vec<u8>>, [u8; IV])> {
    if !is_pwcv1(head) || head.len() < HEADER_LEN {
        return Err(CryptoError::Input("PWv1 header"));
    }
    let ephemeral = P256Public::from_raw(&head[4..4 + PUB])?;
    let shared = my_key.ecdh(&ephemeral);
    let k = key(&shared[..], my_device_id)?;
    let mut iv = [0u8; IV];
    iv.copy_from_slice(&head[4 + PUB..HEADER_LEN]);
    Ok((k, iv))
}

/// Opens a `PWv1` blob with the recipient's own key and device id.
pub fn open(my_key: &P256Secret, my_device_id: &str, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if !is_pwcv1(blob) || blob.len() < HEADER_LEN + 16 {
        return Err(CryptoError::Input("PWv1 blob"));
    }
    let (k, iv) = open_head(my_key, my_device_id, &blob[..HEADER_LEN])?;
    crypto::aes_gcm_decrypt(&k, &iv, b"", &blob[HEADER_LEN..])
}

pub fn is_pwcv1(blob: &[u8]) -> bool {
    blob.starts_with(MAGIC)
}

/// Plaintext size of a `PWv1` blob of `encrypted` bytes.
pub fn plaintext_size(encrypted: usize) -> usize {
    encrypted.saturating_sub(HEADER_LEN + 16)
}

/// `enc:pw1:` + base64(PWv1(utf8(text))).
pub fn seal_text(recipient_device_id: &str, recipient: &P256Public, text: &str) -> Result<String> {
    Ok(format!("{NAME_PREFIX}{}", crypto::b64(&seal(recipient_device_id, recipient, text.as_bytes())?)))
}

/// The text of an `enc:pw1:` value; a value without the prefix is old plain
/// text and comes back as it is (as the web app reads it).
pub fn open_text(my_key: &P256Secret, my_device_id: &str, stored: &str) -> Result<String> {
    let Some(b64) = stored.strip_prefix(NAME_PREFIX) else { return Ok(stored.to_string()) };
    let plain = open(my_key, my_device_id, &crypto::b64_decode(b64)?)?;
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("PWv1 text is not UTF-8"))
}
