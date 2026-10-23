//! The Signal fields of the bundle (3640i). `accountSig` still covers them
//! (`canonicalBundleString`, `signal/key-manager.ts`), so they must be there;
//! the CLI fills them with real values of the libsignal form the web app's
//! library reads: a Curve25519 identity key and signed pre-key with the 0x05
//! type byte, and an XEdDSA signature of the identity key over the signed
//! pre-key (Signal's XEdDSA spec, §2.3/§3.3). The CLI never speaks the Signal
//! port; the line goes on Olm (the bundle's `olm` part).

use curve25519_dalek::constants::ED25519_BASEPOINT_TABLE;
use curve25519_dalek::montgomery::MontgomeryPoint;
use curve25519_dalek::scalar::Scalar;
use sha2::{Digest, Sha512};

/// A clamped X25519 private key and its public key with the 0x05 type byte.
pub struct CurveKey {
    pub private: [u8; 32],
}

impl CurveKey {
    pub fn generate() -> Self {
        let mut k: [u8; 32] = crate::crypto::random_bytes(32).try_into().unwrap();
        k[0] &= 248;
        k[31] &= 127;
        k[31] |= 64;
        CurveKey { private: k }
    }

    pub fn from_private(private: [u8; 32]) -> Self {
        CurveKey { private }
    }

    /// `0x05 | X25519(k, 9)` — libsignal's serialized public key.
    pub fn public_signal(&self) -> Vec<u8> {
        let p: MontgomeryPoint = MontgomeryPoint::mul_base_clamped(self.private);
        [[0x05u8].as_slice(), p.as_bytes()].concat()
    }

    /// XEdDSA signature (64 bytes) of this key over `message`.
    pub fn xeddsa_sign(&self, message: &[u8]) -> [u8; 64] {
        let k = Scalar::from_bytes_mod_order(self.private);
        let ed = (&k * ED25519_BASEPOINT_TABLE).compress();
        // The Edwards key with sign bit 0: negate the scalar when it is 1.
        let a = if ed.as_bytes()[31] & 0x80 != 0 { -k } else { k };
        let big_a = (&a * ED25519_BASEPOINT_TABLE).compress();
        let z = crate::crypto::random_bytes(64);
        let mut h1 = Sha512::new();
        h1.update([0xFEu8]);
        h1.update([0xFFu8; 31]);
        h1.update(a.as_bytes());
        h1.update(message);
        h1.update(&z);
        let r = Scalar::from_hash(h1);
        let big_r = (&r * ED25519_BASEPOINT_TABLE).compress();
        let mut h = Sha512::new();
        h.update(big_r.as_bytes());
        h.update(big_a.as_bytes());
        h.update(message);
        let h = Scalar::from_hash(h);
        let s = r + h * a;
        let mut sig = [0u8; 64];
        sig[..32].copy_from_slice(big_r.as_bytes());
        sig[32..].copy_from_slice(s.as_bytes());
        sig
    }
}
