//! The sealed recovery copy at Aregoland (5356av, plan 5148p K): what a new
//! device needs after losing every other one — the account secret and the
//! Nest addresses — sealed to the person's recovery PUBLIC key (5356n), so
//! our server stores it and cannot open it. Opened only with the 7 words or
//! the QR code (the private key through Argon2id under the account's record).
//!
//! One size for every account (the padding hides what it holds):
//!
//! ```text
//! blob = ver | eph (65, uncompressed P-256) | iv (12) | AES-256-GCM(key, iv, aad, plain)
//! plain = u32be length | content | zero pad to the form's size
//! key  = HKDF-SHA-256(ECDH(eph, recipient), salt = eph raw | recipient raw,
//!                     info = "aregoland/recovery-copy/v1", 32)
//! aad  = "aregoland/recovery-copy/v1" | ver
//! ```
//!
//! Form 2 (5931d) pads to 16 KiB: the copy carries the separated profiles
//! too, and 4 KiB held only a few. A device seals form 2; form 1 (4 KiB,
//! 5356av) still opens, so a copy an older app left stays readable.
//!
//! The ephemeral key is fresh per seal, so a device that re-seals after a
//! rotation needs only the public half. The content is the caller's JSON
//! (`{v, account_secret, nest, profile}`); this module only seals bytes.
//! Reference blobs from Python `cryptography` in `recovery_copy_vectors.json`.

use zeroize::Zeroizing;

use crate::crypto::{aes_gcm_decrypt, aes_gcm_encrypt, hkdf_sha256, random, CryptoError, P256Public, P256Secret, Result};

/// The form a device seals.
pub const VERSION: u8 = 2;
/// The padded plain size of form 2: every copy is this big.
pub const SIZE: usize = 16384;
/// The padded plain size of form 1 (5356av), still opened.
pub const SIZE_V1: usize = 4096;
/// The longest content that fits.
pub const MAX_CONTENT: usize = SIZE - 4;
/// The blob's size: version, ephemeral key, iv, padded plain and tag.
pub const BLOB_LEN: usize = blob_len(SIZE);
/// A form-1 blob's size (4190).
pub const BLOB_LEN_V1: usize = blob_len(SIZE_V1);

const fn blob_len(size: usize) -> usize {
    1 + 65 + 12 + size + 16
}

/// The padded size of a form, None for one we do not know.
fn size_of(version: u8) -> Option<usize> {
    match version {
        1 => Some(SIZE_V1),
        2 => Some(SIZE),
        _ => None,
    }
}
const DOMAIN: &[u8] = b"aregoland/recovery-copy/v1";

fn key(shared: &[u8], eph: &[u8; 65], recipient: &[u8; 65]) -> Result<Zeroizing<Vec<u8>>> {
    let mut salt = Vec::with_capacity(130);
    salt.extend_from_slice(eph);
    salt.extend_from_slice(recipient);
    hkdf_sha256(shared, &salt, DOMAIN, 32)
}

fn aad(version: u8) -> Vec<u8> {
    let mut a = DOMAIN.to_vec();
    a.push(version);
    a
}

/// Seals `content` to `recipient` with a fresh ephemeral key.
pub fn seal(recipient: &P256Public, content: &[u8]) -> Result<Vec<u8>> {
    seal_with(VERSION, &P256Secret::generate()?, random::<12>()?, recipient, content)
}

/// The same in a given form with a given ephemeral key and iv (reference vectors only).
pub(crate) fn seal_with(version: u8, eph: &P256Secret, iv: [u8; 12], recipient: &P256Public, content: &[u8]) -> Result<Vec<u8>> {
    let size = size_of(version).ok_or(CryptoError::Input("recovery copy: form"))?;
    if content.len() > size - 4 {
        return Err(CryptoError::Input("recovery copy: content too large"));
    }
    let mut plain = Zeroizing::new(vec![0u8; size]);
    plain[..4].copy_from_slice(&(content.len() as u32).to_be_bytes());
    plain[4..4 + content.len()].copy_from_slice(content);
    let eph_raw = eph.public().raw();
    let k = key(&eph.ecdh(recipient)[..], &eph_raw, &recipient.raw())?;
    let ct = aes_gcm_encrypt(&k, &iv, &aad(version), &plain)?;
    let mut out = Vec::with_capacity(blob_len(size));
    out.push(version);
    out.extend_from_slice(&eph_raw);
    out.extend_from_slice(&iv);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Opens a blob with the recovery private key: the content, or an error for
/// another key, a changed byte or a foreign form (all the same to the caller).
/// Form 1 and form 2 both open.
pub fn open(secret: &P256Secret, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let size = blob.first().copied().and_then(size_of).ok_or(CryptoError::Input("recovery copy: form"))?;
    if blob.len() != blob_len(size) {
        return Err(CryptoError::Input("recovery copy: form"));
    }
    let mut eph_raw = [0u8; 65];
    eph_raw.copy_from_slice(&blob[1..66]);
    let eph = P256Public::from_raw(&eph_raw)?;
    let k = key(&secret.ecdh(&eph)[..], &eph_raw, &secret.public().raw())?;
    let plain = aes_gcm_decrypt(&k, &blob[66..78], &aad(blob[0]), &blob[78..])?;
    let len = u32::from_be_bytes([plain[0], plain[1], plain[2], plain[3]]) as usize;
    if len > size - 4 || plain[4 + len..].iter().any(|&b| b != 0) {
        return Err(CryptoError::Input("recovery copy: padding"));
    }
    Ok(Zeroizing::new(plain[4..4 + len].to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::hex_decode;
    use serde_json::Value;

    fn fixture() -> Value {
        serde_json::from_str(include_str!("recovery_copy_vectors.json")).unwrap()
    }

    fn scalar(v: &Value) -> P256Secret {
        P256Secret::from_bytes(&hex_decode(v.as_str().unwrap()).unwrap()).unwrap()
    }

    fn reference(part: &str, version: u8, len: usize) {
        let f = fixture();
        let u = &f[part];
        let recipient = scalar(&u["recipientScalarHex"]);
        let eph = scalar(&u["ephScalarHex"]);
        let mut iv = [0u8; 12];
        iv.copy_from_slice(&hex_decode(u["ivHex"].as_str().unwrap()).unwrap());
        let content = hex_decode(u["contentHex"].as_str().unwrap()).unwrap();
        let blob = seal_with(version, &eph, iv, &recipient.public(), &content).unwrap();
        assert_eq!(crate::crypto::hex(&blob), u["blobHex"].as_str().unwrap());
        assert_eq!(blob.len(), len);
        assert_eq!(&*open(&recipient, &blob).unwrap(), &content[..]);
    }

    #[test]
    fn the_reference_blob_is_made_and_opened() {
        reference("unit2", 2, BLOB_LEN);
    }

    #[test]
    fn a_form_one_blob_still_opens() {
        reference("unit", 1, BLOB_LEN_V1);
        assert_eq!(BLOB_LEN_V1, 4190);
        assert_eq!(BLOB_LEN, 16478);
    }

    #[test]
    fn a_fresh_seal_opens_and_every_copy_has_one_size() {
        let k = P256Secret::generate().unwrap();
        let a = seal(&k.public(), b"{}").unwrap();
        let b = seal(&k.public(), &vec![b'x'; MAX_CONTENT]).unwrap();
        assert_eq!(a.len(), b.len());
        assert_ne!(seal(&k.public(), b"{}").unwrap(), a, "fresh ephemeral key and iv");
        assert_eq!(&*open(&k, &a).unwrap(), b"{}");
        assert_eq!(open(&k, &b).unwrap().len(), MAX_CONTENT);
        assert!(seal(&k.public(), &vec![0u8; MAX_CONTENT + 1]).is_err());
    }

    #[test]
    fn refusals() {
        let k = P256Secret::generate().unwrap();
        let other = P256Secret::generate().unwrap();
        let blob = seal(&k.public(), b"geheim").unwrap();
        assert!(open(&other, &blob).is_err(), "another key");
        for i in [0usize, 1, 40, 66, 77, 78, 2000, BLOB_LEN - 1] {
            let mut bad = blob.clone();
            bad[i] ^= 1;
            assert!(open(&k, &bad).is_err(), "byte {i}");
        }
        assert!(open(&k, &blob[..BLOB_LEN - 1]).is_err(), "cut");
        let mut longer = blob.clone();
        longer.push(0);
        assert!(open(&k, &longer).is_err(), "longer");
        let mut other_form = blob.clone();
        other_form[0] = 1;
        assert!(open(&k, &other_form).is_err(), "form 1 byte on a form 2 blob");
        other_form[0] = 3;
        assert!(open(&k, &other_form).is_err(), "unknown form");
        assert!(open(&k, &[]).is_err(), "empty");
    }
}
