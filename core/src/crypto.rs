//! The primitives every format of the core is built from (N2, 3642k;
//! Native-Umbau.md §1.2 row „Primitives"). Each one gives the bytes WebCrypto
//! gives for the same call, so a format written here and one written by the
//! web app are the same bytes:
//!
//! * AES-GCM — `encrypt` output is ciphertext ‖ 16-byte tag, any IV length
//!   WebCrypto takes (12 in every format we have), AES-128 or AES-256.
//! * HKDF-SHA-256 — `deriveBits`; an empty salt is the hash length of zeros.
//! * HMAC-SHA-256, SHA-256, PBKDF2-HMAC-SHA-256.
//! * P-256 ECDH — `deriveBits(…, 256)` = the shared point's x coordinate.
//! * P-256 ECDSA with SHA-256 — signatures in WebCrypto's form, r ‖ s (64
//!   bytes), not DER; verify refuses a non-canonical (high-s is accepted, as
//!   WebCrypto does).
//! * ChaCha20-Poly1305 (RFC 8439) — the vault's AEAD.
//! * Key forms: P-256 public keys raw (65 bytes, 0x04 ‖ x ‖ y), as SPKI, or
//!   as JWK `{kty:"EC",crv:"P-256",x,y}`; private keys as JWK with `d`.
//!
//! Crates: RustCrypto (`aes-gcm`, `chacha20poly1305`, `hkdf`, `hmac`,
//! `sha2`, `pbkdf2`, `p256`) — Aras' Yes for the core's crypto crates, 3642g.
//!
//! Our own, no crate (5356b; Aras 5148ah, CEO 5148ao): BLAKE2b (RFC 7693,
//! `crypto::blake2b`) and Argon2id (RFC 9106, `crypto::argon2`) — the
//! memory-hard stretch for what a person types or writes down.

pub mod argon2;
pub mod blake2b;

use aes_gcm::aead::consts::U12;
use aes_gcm::aead::generic_array::GenericArray;
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes128Gcm, Aes256Gcm, AesGcm};
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use hmac::{Hmac, Mac};
use p256::ecdsa::signature::{Signer, Verifier};
use p256::elliptic_curve::sec1::{EncodedPoint, FromEncodedPoint, ToEncodedPoint};
use p256::pkcs8::{DecodePublicKey, EncodePublicKey};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CryptoError {
    /// Authentication failed: wrong key, changed bytes, wrong associated data.
    Open,
    /// A key, IV or length outside what the primitive takes.
    Input(&'static str),
    /// The system's randomness failed.
    Random,
}

impl std::fmt::Display for CryptoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CryptoError::Open => write!(f, "does not open"),
            CryptoError::Input(w) => write!(f, "bad input: {w}"),
            CryptoError::Random => write!(f, "no randomness"),
        }
    }
}

impl std::error::Error for CryptoError {}

pub type Result<T> = std::result::Result<T, CryptoError>;

// ── randomness ──────────────────────────────────────────────────────────────

/// Fills `buf` from the system's randomness (the browser's
/// `crypto.getRandomValues` on WebAssembly).
pub fn fill_random(buf: &mut [u8]) -> Result<()> {
    getrandom::getrandom(buf).map_err(|_| CryptoError::Random)
}

pub fn random<const N: usize>() -> Result<[u8; N]> {
    let mut b = [0u8; N];
    fill_random(&mut b)?;
    Ok(b)
}

// ── hashes, MACs, KDFs ──────────────────────────────────────────────────────

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

pub fn hmac_sha256(key: &[u8], parts: &[&[u8]]) -> [u8; 32] {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC takes any key length");
    for p in parts {
        m.update(p);
    }
    m.finalize().into_bytes().into()
}

/// Constant-time check of an HMAC-SHA-256 tag (full or truncated to ≥ 16 bytes).
pub fn hmac_sha256_verify(key: &[u8], parts: &[&[u8]], tag: &[u8]) -> bool {
    if tag.len() < 16 || tag.len() > 32 {
        return false;
    }
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC takes any key length");
    for p in parts {
        m.update(p);
    }
    m.verify_truncated_left(tag).is_ok()
}

/// HKDF-SHA-256 as WebCrypto's `deriveBits({name:"HKDF"}, …, len·8)`.
pub fn hkdf_sha256(ikm: &[u8], salt: &[u8], info: &[u8], len: usize) -> Result<Zeroizing<Vec<u8>>> {
    let hk = hkdf::Hkdf::<Sha256>::new(Some(salt), ikm);
    let mut out = Zeroizing::new(vec![0u8; len]);
    hk.expand(info, &mut out).map_err(|_| CryptoError::Input("hkdf length"))?;
    Ok(out)
}

/// PBKDF2-HMAC-SHA-256 as WebCrypto's `deriveBits({name:"PBKDF2", hash:"SHA-256"}, …)`.
pub fn pbkdf2_sha256(password: &[u8], salt: &[u8], iterations: u32, len: usize) -> Result<Zeroizing<Vec<u8>>> {
    if iterations == 0 {
        return Err(CryptoError::Input("pbkdf2 iterations"));
    }
    let mut out = Zeroizing::new(vec![0u8; len]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password, salt, iterations, &mut out);
    Ok(out)
}

// ── AES-GCM ─────────────────────────────────────────────────────────────────

fn gcm_iv(iv: &[u8]) -> Result<&GenericArray<u8, U12>> {
    if iv.len() != 12 {
        // WebCrypto takes other IV lengths; none of our formats uses one.
        return Err(CryptoError::Input("AES-GCM IV must be 12 bytes"));
    }
    Ok(GenericArray::from_slice(iv))
}

/// AES-GCM encrypt: ciphertext ‖ tag (16). Key 16 or 32 bytes.
pub fn aes_gcm_encrypt(key: &[u8], iv: &[u8], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    let nonce = gcm_iv(iv)?;
    let payload = Payload { msg: plaintext, aad };
    match key.len() {
        32 => Aes256Gcm::new_from_slice(key).unwrap().encrypt(nonce, payload),
        16 => Aes128Gcm::new_from_slice(key).unwrap().encrypt(nonce, payload),
        _ => return Err(CryptoError::Input("AES-GCM key must be 16 or 32 bytes")),
    }
    .map_err(|_| CryptoError::Input("AES-GCM input too long"))
}

/// AES-GCM decrypt of ciphertext ‖ tag.
pub fn aes_gcm_decrypt(key: &[u8], iv: &[u8], aad: &[u8], sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let nonce = gcm_iv(iv)?;
    if sealed.len() < 16 {
        return Err(CryptoError::Open);
    }
    let payload = Payload { msg: sealed, aad };
    let out = match key.len() {
        32 => Aes256Gcm::new_from_slice(key).unwrap().decrypt(nonce, payload),
        16 => Aes128Gcm::new_from_slice(key).unwrap().decrypt(nonce, payload),
        _ => return Err(CryptoError::Input("AES-GCM key must be 16 or 32 bytes")),
    };
    out.map(Zeroizing::new).map_err(|_| CryptoError::Open)
}

#[allow(dead_code)]
type _AssertGcmNonce = AesGcm<aes_gcm::aes::Aes256, U12>;

// ── ChaCha20-Poly1305 ───────────────────────────────────────────────────────

pub fn chacha20poly1305_seal(key: &[u8], nonce: &[u8], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>> {
    use chacha20poly1305::ChaCha20Poly1305;
    if key.len() != 32 || nonce.len() != 12 {
        return Err(CryptoError::Input("ChaCha20-Poly1305 key 32, nonce 12"));
    }
    ChaCha20Poly1305::new_from_slice(key)
        .unwrap()
        .encrypt(GenericArray::from_slice(nonce), Payload { msg: plaintext, aad })
        .map_err(|_| CryptoError::Input("ChaCha20-Poly1305 input too long"))
}

pub fn chacha20poly1305_open(key: &[u8], nonce: &[u8], aad: &[u8], sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    use chacha20poly1305::ChaCha20Poly1305;
    if key.len() != 32 || nonce.len() != 12 {
        return Err(CryptoError::Input("ChaCha20-Poly1305 key 32, nonce 12"));
    }
    ChaCha20Poly1305::new_from_slice(key)
        .unwrap()
        .decrypt(GenericArray::from_slice(nonce), Payload { msg: sealed, aad })
        .map(Zeroizing::new)
        .map_err(|_| CryptoError::Open)
}

// ── encodings ───────────────────────────────────────────────────────────────

pub fn b64(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

pub fn b64_decode(s: &str) -> Result<Vec<u8>> {
    STANDARD.decode(s).map_err(|_| CryptoError::Input("base64"))
}

pub fn b64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// base64url as browsers accept it in a JWK: without padding (padding tolerated).
pub fn b64url_decode(s: &str) -> Result<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(s.trim_end_matches('=')).map_err(|_| CryptoError::Input("base64url"))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn hex_decode(s: &str) -> Result<Vec<u8>> {
    if s.len() % 2 != 0 {
        return Err(CryptoError::Input("hex"));
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|_| CryptoError::Input("hex")))
        .collect()
}

// ── P-256 ───────────────────────────────────────────────────────────────────

/// A P-256 public key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct P256Public(p256::PublicKey);

/// A P-256 private key (zeroized on drop by the crate).
#[derive(Clone)]
pub struct P256Secret(p256::SecretKey);

impl std::fmt::Debug for P256Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("P256Secret(…)")
    }
}

impl P256Public {
    /// Raw SEC1 point, as WebCrypto's `exportKey("raw")`: 65 bytes uncompressed
    /// (a 33-byte compressed point is taken too).
    pub fn from_raw(raw: &[u8]) -> Result<P256Public> {
        p256::PublicKey::from_sec1_bytes(raw).map(P256Public).map_err(|_| CryptoError::Input("P-256 point"))
    }

    pub fn raw(&self) -> [u8; 65] {
        let ep = self.0.to_encoded_point(false);
        let mut out = [0u8; 65];
        out.copy_from_slice(ep.as_bytes());
        out
    }

    pub fn from_spki(der: &[u8]) -> Result<P256Public> {
        p256::PublicKey::from_public_key_der(der).map(P256Public).map_err(|_| CryptoError::Input("P-256 SPKI"))
    }

    pub fn spki(&self) -> Vec<u8> {
        self.0.to_public_key_der().expect("P-256 SPKI encodes").into_vec()
    }

    /// From the JWK members `x`, `y` (base64url, 32 bytes each).
    pub fn from_jwk(x: &str, y: &str) -> Result<P256Public> {
        let (x, y) = (b64url_decode(x)?, b64url_decode(y)?);
        if x.len() != 32 || y.len() != 32 {
            return Err(CryptoError::Input("P-256 JWK coordinate length"));
        }
        let ep = EncodedPoint::<p256::NistP256>::from_affine_coordinates(GenericArray::from_slice(&x), GenericArray::from_slice(&y), false);
        Option::from(p256::PublicKey::from_encoded_point(&ep)).map(P256Public).ok_or(CryptoError::Input("P-256 JWK point"))
    }

    /// The JWK members `x`, `y` (base64url without padding).
    pub fn jwk_xy(&self) -> (String, String) {
        let ep = self.0.to_encoded_point(false);
        (b64url(ep.x().unwrap()), b64url(ep.y().unwrap()))
    }

    /// ECDSA P-256 / SHA-256 verify of a WebCrypto signature (r ‖ s, 64 bytes).
    pub fn verify(&self, message: &[u8], signature: &[u8]) -> bool {
        let Ok(sig) = p256::ecdsa::Signature::from_slice(signature) else { return false };
        p256::ecdsa::VerifyingKey::from(&self.0).verify(message, &sig).is_ok()
    }
}

impl P256Secret {
    pub fn generate() -> Result<P256Secret> {
        loop {
            let bytes = Zeroizing::new(random::<32>()?);
            if let Ok(k) = p256::SecretKey::from_slice(&bytes[..]) {
                return Ok(P256Secret(k));
            }
        }
    }

    /// From the JWK member `d` (base64url, 32 bytes).
    pub fn from_jwk_d(d: &str) -> Result<P256Secret> {
        let d = Zeroizing::new(b64url_decode(d)?);
        p256::SecretKey::from_slice(&d).map(P256Secret).map_err(|_| CryptoError::Input("P-256 JWK d"))
    }

    pub fn from_bytes(d: &[u8]) -> Result<P256Secret> {
        p256::SecretKey::from_slice(d).map(P256Secret).map_err(|_| CryptoError::Input("P-256 scalar"))
    }

    /// The JWK member `d`.
    pub fn jwk_d(&self) -> Zeroizing<String> {
        Zeroizing::new(b64url(&self.0.to_bytes()))
    }

    pub fn public(&self) -> P256Public {
        P256Public(self.0.public_key())
    }

    /// ECDH as WebCrypto's `deriveBits({name:"ECDH", public}, key, 256)`.
    pub fn ecdh(&self, peer: &P256Public) -> Zeroizing<[u8; 32]> {
        let shared = p256::ecdh::diffie_hellman(self.0.to_nonzero_scalar(), peer.0.as_affine());
        let mut out = Zeroizing::new([0u8; 32]);
        out.copy_from_slice(shared.raw_secret_bytes());
        out
    }

    /// ECDSA P-256 / SHA-256, r ‖ s (64 bytes). Deterministic nonce (RFC 6979)
    /// — a verifier cannot tell it from WebCrypto's random one.
    pub fn sign(&self, message: &[u8]) -> [u8; 64] {
        let sig: p256::ecdsa::Signature = p256::ecdsa::SigningKey::from(&self.0).sign(message);
        let mut out = [0u8; 64];
        out.copy_from_slice(&sig.to_bytes());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hkdf_empty_salt_is_zero_salt() {
        let a = hkdf_sha256(b"ikm", b"", b"info", 42).unwrap();
        let b = hkdf_sha256(b"ikm", &[0u8; 32], b"info", 42).unwrap();
        assert_eq!(*a, *b);
    }

    #[test]
    fn rfc4231_hmac_case_2() {
        let tag = hmac_sha256(b"Jefe", &[b"what do ya want ", b"for nothing?"]);
        assert_eq!(hex(&tag), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        assert!(hmac_sha256_verify(b"Jefe", &[b"what do ya want for nothing?"], &tag[..16]));
        assert!(!hmac_sha256_verify(b"Jefe", &[b"what do ya want for nothing!"], &tag));
    }

    #[test]
    fn aes_gcm_round_trip_and_refusals() {
        let key = [3u8; 32];
        let iv = [9u8; 12];
        let ct = aes_gcm_encrypt(&key, &iv, b"aad", b"hallo").unwrap();
        assert_eq!(ct.len(), 5 + 16);
        assert_eq!(&**aes_gcm_decrypt(&key, &iv, b"aad", &ct).unwrap(), b"hallo");
        assert_eq!(aes_gcm_decrypt(&key, &iv, b"aaD", &ct), Err(CryptoError::Open));
        let mut bad = ct.clone();
        bad[0] ^= 1;
        assert_eq!(aes_gcm_decrypt(&key, &iv, b"aad", &bad), Err(CryptoError::Open));
        assert!(aes_gcm_encrypt(&key[..20], &iv, b"", b"").is_err());
    }

    #[test]
    fn p256_forms_ecdh_and_signatures() {
        let a = P256Secret::generate().unwrap();
        let b = P256Secret::generate().unwrap();
        assert_eq!(*a.ecdh(&b.public()), *b.ecdh(&a.public()));
        let pa = a.public();
        assert_eq!(P256Public::from_raw(&pa.raw()).unwrap(), pa);
        assert_eq!(P256Public::from_spki(&pa.spki()).unwrap(), pa);
        let (x, y) = pa.jwk_xy();
        assert_eq!(P256Public::from_jwk(&x, &y).unwrap(), pa);
        let again = P256Secret::from_jwk_d(&a.jwk_d()).unwrap();
        assert_eq!(again.public(), pa);
        let sig = a.sign(b"text");
        assert!(pa.verify(b"text", &sig));
        assert!(!pa.verify(b"texT", &sig));
        assert!(!b.public().verify(b"text", &sig));
        assert!(!pa.verify(b"text", &sig[..63]));
    }

    #[test]
    fn pbkdf2_rfc_like_vector() {
        // RFC 7914 §11 PBKDF2-HMAC-SHA-256 test vector (c = 1).
        let out = pbkdf2_sha256(b"passwd", b"salt", 1, 64).unwrap();
        assert_eq!(&hex(&out)[..32], "55ac046e56e3089fec1691c22544b605");
    }
}
