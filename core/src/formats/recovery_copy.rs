//! The sealed recovery copy at Aregoland (5356av, plan 5148p K): what a new
//! device needs after losing every other one — the account secret and the
//! Nest addresses — sealed to the person's recovery PUBLIC key (5356n), so
//! our server stores it and cannot open it. Opened only with the 7 words or
//! the QR code (the private key through Argon2id under the account's record).
//!
//! Form v1, one size for every account (the padding hides what it holds):
//!
//! ```text
//! blob = 0x01 | eph (65, uncompressed P-256) | iv (12) | AES-256-GCM(key, iv, aad, plain)
//! plain = u32be length | content | zero pad to SIZE
//! key  = HKDF-SHA-256(ECDH(eph, recipient), salt = eph raw | recipient raw,
//!                     info = "aregoland/recovery-copy/v1", 32)
//! aad  = "aregoland/recovery-copy/v1" | 0x01
//! ```
//!
//! The ephemeral key is fresh per seal, so a device that re-seals after a
//! rotation needs only the public half. The content is the caller's JSON
//! (`{v, account_secret, nest, profile}`); this module only seals bytes.
//! Reference blobs from Python `cryptography` in `recovery_copy_vectors.json`.

use zeroize::Zeroizing;

use crate::crypto::{aes_gcm_decrypt, aes_gcm_encrypt, hkdf_sha256, random, CryptoError, P256Public, P256Secret, Result};

pub const VERSION: u8 = 1;
/// The padded plain size: every copy is this big.
pub const SIZE: usize = 4096;
/// The longest content that fits.
pub const MAX_CONTENT: usize = SIZE - 4;
/// The blob's size: version, ephemeral key, iv, padded plain and tag.
pub const BLOB_LEN: usize = 1 + 65 + 12 + SIZE + 16;
const DOMAIN: &[u8] = b"aregoland/recovery-copy/v1";

fn key(shared: &[u8], eph: &[u8; 65], recipient: &[u8; 65]) -> Result<Zeroizing<Vec<u8>>> {
    let mut salt = Vec::with_capacity(130);
    salt.extend_from_slice(eph);
    salt.extend_from_slice(recipient);
    hkdf_sha256(shared, &salt, DOMAIN, 32)
}

fn aad() -> Vec<u8> {
    let mut a = DOMAIN.to_vec();
    a.push(VERSION);
    a
}

/// Seals `content` to `recipient` with a fresh ephemeral key.
pub fn seal(recipient: &P256Public, content: &[u8]) -> Result<Vec<u8>> {
    seal_with(&P256Secret::generate()?, random::<12>()?, recipient, content)
}

/// The same with a given ephemeral key and iv (reference vectors only).
pub(crate) fn seal_with(eph: &P256Secret, iv: [u8; 12], recipient: &P256Public, content: &[u8]) -> Result<Vec<u8>> {
    if content.len() > MAX_CONTENT {
        return Err(CryptoError::Input("recovery copy: content too large"));
    }
    let mut plain = Zeroizing::new(vec![0u8; SIZE]);
    plain[..4].copy_from_slice(&(content.len() as u32).to_be_bytes());
    plain[4..4 + content.len()].copy_from_slice(content);
    let eph_raw = eph.public().raw();
    let k = key(&eph.ecdh(recipient)[..], &eph_raw, &recipient.raw())?;
    let ct = aes_gcm_encrypt(&k, &iv, &aad(), &plain)?;
    let mut out = Vec::with_capacity(BLOB_LEN);
    out.push(VERSION);
    out.extend_from_slice(&eph_raw);
    out.extend_from_slice(&iv);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Opens a blob with the recovery private key: the content, or an error for
/// another key, a changed byte or a foreign form (all the same to the caller).
pub fn open(secret: &P256Secret, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if blob.len() != BLOB_LEN || blob[0] != VERSION {
        return Err(CryptoError::Input("recovery copy: form"));
    }
    let mut eph_raw = [0u8; 65];
    eph_raw.copy_from_slice(&blob[1..66]);
    let eph = P256Public::from_raw(&eph_raw)?;
    let k = key(&secret.ecdh(&eph)[..], &eph_raw, &secret.public().raw())?;
    let plain = aes_gcm_decrypt(&k, &blob[66..78], &aad(), &blob[78..])?;
    let len = u32::from_be_bytes([plain[0], plain[1], plain[2], plain[3]]) as usize;
    if len > MAX_CONTENT || plain[4 + len..].iter().any(|&b| b != 0) {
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

    #[test]
    fn the_reference_blob_is_made_and_opened() {
        let f = fixture();
        let u = &f["unit"];
        let recipient = scalar(&u["recipientScalarHex"]);
        let eph = scalar(&u["ephScalarHex"]);
        let mut iv = [0u8; 12];
        iv.copy_from_slice(&hex_decode(u["ivHex"].as_str().unwrap()).unwrap());
        let content = hex_decode(u["contentHex"].as_str().unwrap()).unwrap();
        let blob = seal_with(&eph, iv, &recipient.public(), &content).unwrap();
        assert_eq!(crate::crypto::hex(&blob), u["blobHex"].as_str().unwrap());
        assert_eq!(blob.len(), BLOB_LEN);
        assert_eq!(&*open(&recipient, &blob).unwrap(), &content[..]);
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
    }
}
