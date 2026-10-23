//! The web app's identity crypto, as the CLI needs it (3640i):
//! P-256 device and account keys as WebCrypto uses them (`src/app/auth/crypto.ts`),
//! the self-certifying device id, ECDSA signatures as base64 of raw r‖s, and
//! the `PWv1` / `enc:pw1:` seal to one recipient (`src/app/lib/cross-owner-crypto.ts`).

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use hkdf::Hkdf;
use p256::ecdsa::signature::{Signer, Verifier};
use p256::ecdsa::{Signature, SigningKey, VerifyingKey};
use p256::elliptic_curve::sec1::{EncodedPoint, FromEncodedPoint, ToEncodedPoint};
use p256::{AffinePoint, NistP256, PublicKey, SecretKey};
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub type Result<T> = std::result::Result<T, String>;

pub fn b64(b: &[u8]) -> String {
    STANDARD.encode(b)
}

pub fn unb64(s: &str) -> Result<Vec<u8>> {
    STANDARD.decode(s.trim()).map_err(|e| format!("base64: {e}"))
}

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut v);
    v
}

pub fn sha256(b: &[u8]) -> [u8; 32] {
    Sha256::digest(b).into()
}

/// A P-256 key pair (device key, account key, session key).
#[derive(Clone)]
pub struct P256 {
    secret: SecretKey,
}

impl P256 {
    pub fn generate() -> Self {
        P256 { secret: SecretKey::random(&mut rand::thread_rng()) }
    }

    pub fn from_d(d_b64url: &str) -> Result<Self> {
        let d = URL_SAFE_NO_PAD.decode(d_b64url).map_err(|e| format!("d: {e}"))?;
        Ok(P256 { secret: SecretKey::from_slice(&d).map_err(|e| format!("d: {e}"))? })
    }

    pub fn d(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.secret.to_bytes())
    }

    pub fn public_raw(&self) -> Vec<u8> {
        self.secret.public_key().to_encoded_point(false).as_bytes().to_vec()
    }

    /// `{kty, crv, x, y}` — the public JWK as the app exports it.
    pub fn jwk(&self) -> Value {
        jwk_of_raw(&self.public_raw())
    }

    /// ECDSA P-256 / SHA-256 over UTF-8, base64 of raw r‖s (WebCrypto's form).
    pub fn sign(&self, message: &str) -> String {
        let sig: Signature = SigningKey::from(&self.secret).sign(message.as_bytes());
        b64(&sig.to_bytes())
    }

    /// The device id this key certifies: SHA-256 of the raw point, the first
    /// 12 bytes as 24 lowercase hex digits (`crypto.ts`).
    pub fn device_id(&self) -> String {
        device_id_of_raw(&self.public_raw())
    }

    /// ECDH with a public JWK; the raw shared secret (WebCrypto's ECDH
    /// `deriveKey` to AES-256 uses exactly these 32 bytes as the key).
    pub fn ecdh_raw(&self, their_jwk: &Value) -> Result<[u8; 32]> {
        self.ecdh(&raw_of_jwk(their_jwk)?)
    }

    fn ecdh(&self, their_raw: &[u8]) -> Result<[u8; 32]> {
        let theirs = PublicKey::from_sec1_bytes(their_raw).map_err(|e| format!("ecdh key: {e}"))?;
        let shared = p256::ecdh::diffie_hellman(self.secret.to_nonzero_scalar(), theirs.as_affine());
        let mut out = [0u8; 32];
        out.copy_from_slice(shared.raw_secret_bytes());
        Ok(out)
    }
}

pub fn device_id_of_raw(raw: &[u8]) -> String {
    hex::encode(&sha256(raw)[..12])
}

pub fn jwk_of_raw(raw: &[u8]) -> Value {
    json!({ "kty": "EC", "crv": "P-256", "x": URL_SAFE_NO_PAD.encode(&raw[1..33]), "y": URL_SAFE_NO_PAD.encode(&raw[33..65]) })
}

/// The raw uncompressed point of a public JWK.
pub fn raw_of_jwk(jwk: &Value) -> Result<Vec<u8>> {
    let x = URL_SAFE_NO_PAD.decode(jwk["x"].as_str().ok_or("jwk without x")?).map_err(|e| format!("jwk x: {e}"))?;
    let y = URL_SAFE_NO_PAD.decode(jwk["y"].as_str().ok_or("jwk without y")?).map_err(|e| format!("jwk y: {e}"))?;
    if jwk["kty"] != "EC" || jwk["crv"] != "P-256" || x.len() != 32 || y.len() != 32 {
        return Err("jwk is not P-256".into());
    }
    let point = EncodedPoint::<NistP256>::from_affine_coordinates(x.as_slice().into(), y.as_slice().into(), false);
    let affine: Option<AffinePoint> = AffinePoint::from_encoded_point(&point).into();
    affine.ok_or("jwk point not on the curve")?;
    Ok(point.as_bytes().to_vec())
}

/// Does `jwk` certify `device_id` (24 lowercase hex, or the app's other forms)?
pub fn is_self_certifying(device_id: &str, jwk: &Value) -> bool {
    raw_of_jwk(jwk).map(|raw| device_id_of_raw(&raw) == normalise_id(device_id)).unwrap_or(false)
}

/// The id as the server compares it: hex, lowercase, without `AC-` and dashes.
pub fn normalise_id(id: &str) -> String {
    id.trim_start_matches("AC-").replace('-', "").to_lowercase()
}

/// Checks a WebCrypto ECDSA signature (base64 r‖s) over UTF-8 with a public JWK.
pub fn verify(jwk: &Value, message: &str, sig_b64: &str) -> bool {
    let (Ok(raw), Ok(sig)) = (raw_of_jwk(jwk), unb64(sig_b64)) else { return false };
    let (Ok(key), Ok(sig)) = (VerifyingKey::from_sec1_bytes(&raw), Signature::from_slice(&sig)) else { return false };
    key.verify(message.as_bytes(), &sig).is_ok()
}

const PW_MAGIC: &[u8; 4] = b"PWv1";

fn pw_key(shared: &[u8; 32], recipient_id: &str) -> Aes256Gcm {
    let hk = Hkdf::<Sha256>::new(Some(&[]), shared);
    let mut key = [0u8; 32];
    hk.expand(format!("aregoland/cross-owner/pwcv1|{recipient_id}").as_bytes(), &mut key).expect("32 bytes");
    Aes256Gcm::new(&key.into())
}

/// `PWv1 | ephemeral point (65) | iv (12) | AES-GCM` for one recipient.
pub fn seal_for(recipient_id: &str, recipient_jwk: &Value, plaintext: &[u8]) -> Result<Vec<u8>> {
    let eph = P256::generate();
    let shared = eph.ecdh(&raw_of_jwk(recipient_jwk)?)?;
    let iv = random_bytes(12);
    let ct = pw_key(&shared, recipient_id).encrypt(Nonce::from_slice(&iv), plaintext).map_err(|_| "seal failed")?;
    Ok([PW_MAGIC.as_slice(), &eph.public_raw(), &iv, &ct].concat())
}

pub fn open_sealed(me: &P256, my_id: &str, blob: &[u8]) -> Result<Vec<u8>> {
    if blob.len() < 4 + 65 + 12 + 16 || &blob[..4] != PW_MAGIC {
        return Err("not a PWv1 blob".into());
    }
    let shared = me.ecdh(&blob[4..69])?;
    pw_key(&shared, my_id).decrypt(Nonce::from_slice(&blob[69..81]), &blob[81..]).map_err(|_| "PWv1 does not open".into())
}

/// `enc:pw1:<base64>` — the string form of a sealed text.
pub fn seal_string(recipient_id: &str, recipient_jwk: &Value, text: &str) -> Result<String> {
    Ok(format!("enc:pw1:{}", b64(&seal_for(recipient_id, recipient_jwk, text.as_bytes())?)))
}

pub fn open_string(me: &P256, my_id: &str, sealed: &str) -> Result<String> {
    let blob = unb64(sealed.strip_prefix("enc:pw1:").ok_or("not enc:pw1:")?)?;
    String::from_utf8(open_sealed(me, my_id, &blob)?).map_err(|e| e.to_string())
}

/// HMAC-SHA256 with a hex key, hex out (pairing proof, server frame proof).
pub fn hmac_hex(key: &[u8], message: &[u8]) -> String {
    use hmac::Mac;
    let mut m = <hmac::Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(message);
    hex::encode(m.finalize().into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_ids_signatures_seal() {
        let k = P256::generate();
        let jwk = k.jwk();
        assert!(is_self_certifying(&k.device_id(), &jwk));
        assert_eq!(k.device_id().len(), 24);
        let s = k.sign("hallo");
        assert!(verify(&jwk, "hallo", &s));
        assert!(!verify(&jwk, "hallo!", &s));
        let k2 = P256::from_d(&k.d()).unwrap();
        assert_eq!(k2.device_id(), k.device_id());
        let sealed = seal_string(&k.device_id(), &jwk, "name").unwrap();
        assert_eq!(open_string(&k, &k.device_id(), &sealed).unwrap(), "name");
        assert!(open_string(&k, "other-id", &sealed).is_err(), "the recipient id is bound in the key");
    }
}
