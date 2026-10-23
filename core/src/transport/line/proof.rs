//! The line's ownership proof (auth_v 3) — the core's `ownership-proof.ts`.
//!
//! The identity signs ONE session key of this app run, cached for four
//! minutes (`PROOF_MAX_AGE_MS`); per line the session key signs the nonce the
//! server gave that line. Signed strings (formats in `formats::account`):
//!
//! ```text
//! identity → "aregoland/ws-session/v1|<deviceId>|<session x>|<session y>|<timestamp ms>"
//! session  → "aregoland/ws-bind/v1|<deviceId>|<line nonce>|<auth|join|auth-identity>|<frame key hex or empty>"
//! ```
//!
//! The age is an ABSOLUTE difference, as in the TS: a clock that jumps back
//! must not keep a stamp fresh for ever (the server rejects it the same way).
//!
//! The signers are traits, so a key that needs a touch (Android keystore,
//! WebAuthn) plugs in: `sign` returning `None` is the cancelled touch / the
//! locked phone — no proof, and the next call asks again (nothing cached).
//! One [`Prover`] is shared by every line of the app run ([`SharedProver`]):
//! one touch per four minutes for all of them, as the TS module does.

use std::sync::{Arc, Mutex};

use crate::crypto::{self, P256Public, P256Secret};
use crate::formats::account::{self, LinePurpose};
use crate::transport::Millis;

/// TS `PROOF_MAX_AGE_MS`: the server takes ±5 minutes, the app re-signs at 4.
pub const PROOF_MAX_AGE_MS: Millis = 4 * 60 * 1000;

/// Something that signs a text with a P-256 key and gives the identity
/// signature form (`signData`: base64 r ‖ s, or `WA1:` for WebAuthn).
pub trait Signer: Send {
    fn public_key(&self) -> P256Public;
    /// `None` = cannot sign now (touch cancelled, phone locked, no key).
    fn sign(&mut self, data: &str) -> Option<String>;
}

/// The device identity: a signer that also names its device id and its
/// public key as the JWK text the frames carry (`publicKeyJwk`).
pub trait IdentitySigner: Signer {
    fn device_id(&self) -> &str;
    /// The JSON text of `publicKeyJwk`, inserted into frames verbatim. The web
    /// sends the stored JWK (`{"kty","crv","x","y","ext"}`); the server only
    /// reads kty/crv/x/y.
    fn public_jwk_text(&self) -> String {
        jwk_text(&self.public_key())
    }
}

/// `{"kty":"EC","crv":"P-256","x":…,"y":…}` — the order `sessionKeyOfThisRun` writes.
pub fn jwk_text(key: &P256Public) -> String {
    let (x, y) = key.jwk_xy();
    format!(
        "{{\"kty\":\"EC\",\"crv\":\"P-256\",\"x\":{},\"y\":{}}}",
        serde_json::Value::String(x),
        serde_json::Value::String(y)
    )
}

/// A software P-256 key (the web's `keyType: 'jwk'` identity, and the session key).
pub struct SoftwareKey {
    secret: P256Secret,
    public: P256Public,
}

impl SoftwareKey {
    pub fn new(secret: P256Secret) -> SoftwareKey {
        let public = secret.public();
        SoftwareKey { secret, public }
    }
    /// A fresh key (TS `generateKey`, non-extractable in the web; here it never
    /// leaves the machine either).
    pub fn generate() -> crypto::Result<SoftwareKey> {
        Ok(SoftwareKey::new(P256Secret::generate()?))
    }
}

impl Signer for SoftwareKey {
    fn public_key(&self) -> P256Public {
        self.public.clone()
    }
    fn sign(&mut self, data: &str) -> Option<String> {
        Some(account::sign_data(&self.secret, data))
    }
}

/// A software identity: the key, its device id (derived, self-certifying),
/// and the JWK text it sends.
pub struct SoftwareIdentity {
    key: SoftwareKey,
    device_id: String,
    jwk_text: String,
}

impl SoftwareIdentity {
    pub fn new(secret: P256Secret) -> SoftwareIdentity {
        let key = SoftwareKey::new(secret);
        let device_id = account::device_id(&key.public);
        let jwk_text = jwk_text(&key.public);
        SoftwareIdentity { key, device_id, jwk_text }
    }
    /// The same with the JWK text the web stored (e.g. with `"ext":true`).
    pub fn with_jwk_text(secret: P256Secret, jwk_text: String) -> SoftwareIdentity {
        SoftwareIdentity { jwk_text, ..SoftwareIdentity::new(secret) }
    }
}

impl Signer for SoftwareIdentity {
    fn public_key(&self) -> P256Public {
        self.key.public_key()
    }
    fn sign(&mut self, data: &str) -> Option<String> {
        self.key.sign(data)
    }
}

impl IdentitySigner for SoftwareIdentity {
    fn device_id(&self) -> &str {
        &self.device_id
    }
    fn public_jwk_text(&self) -> String {
        self.jwk_text.clone()
    }
}

/// The proof fields of one `auth` / `join` frame (TS `LineProofFields`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProofFields {
    pub device_id: String,
    pub public_jwk_text: String,
    pub signature: String,
    pub timestamp: String,
    pub session_key: P256Public,
    pub binding: String,
}

struct SessionProof {
    timestamp_ms: Millis,
    signature: String,
}

/// TS `getSessionProof` + `getLineProof`: the identity, this run's session
/// key, and the cached identity signature over it.
pub struct Prover {
    identity: Box<dyn IdentitySigner>,
    session: Box<dyn Signer>,
    cached: Option<SessionProof>,
}

/// One prover for all lines of the app run.
pub type SharedProver = Arc<Mutex<Prover>>;

impl Prover {
    /// With a fresh session key from the system's randomness.
    pub fn new(identity: Box<dyn IdentitySigner>) -> crypto::Result<Prover> {
        Ok(Prover::new_with(identity, Box::new(SoftwareKey::generate()?)))
    }

    /// With a given session signer (tests, vectors).
    pub fn new_with(identity: Box<dyn IdentitySigner>, session: Box<dyn Signer>) -> Prover {
        Prover { identity, session, cached: None }
    }

    pub fn shared(self) -> SharedProver {
        Arc::new(Mutex::new(self))
    }

    pub fn device_id(&self) -> String {
        self.identity.device_id().to_string()
    }

    /// The identity's `publicKeyJwk` text, as the frames carry it.
    pub fn public_jwk_text(&self) -> String {
        self.identity.public_jwk_text()
    }

    /// TS `resetOwnershipProof`: forget the cached signature (after a refusal,
    /// "Jetzt ausweisen", identity change). The next proof signs anew.
    pub fn reset(&mut self) {
        self.cached = None;
    }

    /// `getIdentityLineProof` (3301 F6): a further own identity vouches for
    /// this run's session key — signed fresh, nothing cached — and the
    /// session key binds the line's nonce with purpose `auth-identity`.
    pub fn identity_proof(&mut self, now: Millis, identity: &mut dyn IdentitySigner, nonce: &str) -> Option<ProofFields> {
        let device_id = identity.device_id().to_string();
        if device_id.is_empty() || nonce.is_empty() {
            return None;
        }
        let session_key = self.session.public_key();
        let timestamp = now.to_string();
        let signature = identity.sign(&account::session_proof_data(&device_id, &session_key, &timestamp))?;
        let binding = self.session.sign(&account::line_binding_data(&device_id, nonce, LinePurpose::AuthIdentity, ""))?;
        Some(ProofFields { device_id, public_jwk_text: identity.public_jwk_text(), signature, timestamp, session_key, binding })
    }

    /// The fields for a frame on a line with `nonce`. `None` when the identity
    /// cannot sign now (then nothing is cached, the next call asks again) or
    /// the session key cannot.
    pub fn proof(&mut self, now: Millis, nonce: &str, purpose: LinePurpose, frame_key_hex: &str) -> Option<ProofFields> {
        let device_id = self.identity.device_id().to_string();
        if device_id.is_empty() || nonce.is_empty() {
            return None;
        }
        let session_key = self.session.public_key();
        let fresh = matches!(&self.cached, Some(c) if (now - c.timestamp_ms).abs() <= PROOF_MAX_AGE_MS);
        if !fresh {
            let ts = now.to_string();
            let signature = self.identity.sign(&account::session_proof_data(&device_id, &session_key, &ts))?;
            self.cached = Some(SessionProof { timestamp_ms: now, signature });
        }
        let cached = self.cached.as_ref()?;
        let binding = self.session.sign(&account::line_binding_data(&device_id, nonce, purpose, frame_key_hex))?;
        Some(ProofFields {
            device_id,
            public_jwk_text: self.identity.public_jwk_text(),
            signature: cached.signature.clone(),
            timestamp: cached.timestamp_ms.to_string(),
            session_key,
            binding,
        })
    }
}
