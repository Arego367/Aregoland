//! 1:1 sessions on vodozemac's Olm (3534c).
//!
//! A thin layer: keys travel as vodozemac's unpadded base64, messages as
//! `(type, bytes)` with type 0 = pre-key message, 1 = normal message, pickles
//! as vodozemac's encrypted pickle under a 32-byte key the caller hands in.
//! Nothing here stores anything; the web app keeps the pickles itself.
//!
//! Sessions use Olm version 1 (vodozemac's default, the audited one Element
//! ships); version 2 is behind vodozemac's experimental feature.
//!
//! There are no one-time keys: no server keeps a key store (379e). A session
//! is opened against the peer's fallback key, which its bundle carries signed.

use vodozemac::olm::{
    Account as VAccount, AccountPickle, OlmMessage, PreKeyMessage, Session as VSession,
    SessionConfig, SessionPickle,
};
use vodozemac::{Curve25519PublicKey, Ed25519PublicKey, Ed25519Signature};

pub type Result<T> = std::result::Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn pickle_key(key: &[u8]) -> Result<&[u8; 32]> {
    key.try_into().map_err(|_| format!("pickle key must be 32 bytes, got {}", key.len()))
}

fn curve_key(b64: &str) -> Result<Curve25519PublicKey> {
    Curve25519PublicKey::from_base64(b64).map_err(err)
}

/// Rebuilds an Olm message from its two parts.
pub fn message_from_parts(message_type: u32, body: &[u8]) -> Result<OlmMessage> {
    OlmMessage::from_parts(message_type as usize, body).map_err(err)
}

/// The sender's Curve25519 identity key inside a pre-key message — what the
/// sender binding of space sync compares with the learned bundle.
pub fn pre_key_identity_key(body: &[u8]) -> Result<String> {
    Ok(PreKeyMessage::from_bytes(body).map_err(err)?.identity_key().to_base64())
}

/// Checks an Ed25519 signature (the fallback key's, in a peer's bundle).
///
/// Only the 43-character form vodozemac writes is taken: vodozemac 0.11.1
/// panics on a 44-character key without padding (it decodes to 33 bytes and
/// `copy_from_slice` aborts — in the web app that kills the module). Found by
/// `tests/attack_fuzz.rs` (3640a).
pub fn verify_ed25519(key_b64: &str, message: &[u8], signature_b64: &str) -> bool {
    if key_b64.len() != 43 {
        return false;
    }
    let (Ok(key), Ok(signature)) =
        (Ed25519PublicKey::from_base64(key_b64), Ed25519Signature::from_base64(signature_b64))
    else {
        return false;
    };
    key.verify(message, &signature).is_ok()
}

pub struct Account(VAccount);

pub struct Encrypted {
    pub message_type: u32,
    pub body: Vec<u8>,
}

pub struct Inbound {
    pub session: Session,
    pub plaintext: Vec<u8>,
}

impl Default for Account {
    fn default() -> Self {
        Self::new()
    }
}

impl Account {
    pub fn new() -> Self {
        Account(VAccount::new())
    }

    pub fn from_pickle(pickle: &str, key: &[u8]) -> Result<Self> {
        let pickle = AccountPickle::from_encrypted(pickle, pickle_key(key)?).map_err(err)?;
        Ok(Account(VAccount::from_pickle(pickle)))
    }

    pub fn pickle(&self, key: &[u8]) -> Result<String> {
        Ok(self.0.pickle().encrypt(pickle_key(key)?))
    }

    pub fn curve25519_key(&self) -> String {
        self.0.curve25519_key().to_base64()
    }

    pub fn ed25519_key(&self) -> String {
        self.0.ed25519_key().to_base64()
    }

    pub fn sign(&self, message: &[u8]) -> String {
        self.0.sign(message).to_base64()
    }

    /// Makes a new fallback key; the one before stays usable until the next
    /// rotation (vodozemac keeps current + previous). Returns the new key.
    pub fn generate_fallback_key(&mut self) -> Option<String> {
        self.0.generate_fallback_key();
        self.fallback_key()
    }

    /// The current fallback key, the one the bundle carries.
    ///
    /// vodozemac reports only keys not marked as published, so this layer
    /// never marks them: there is no key server to publish to (379e), the
    /// bundle carries the key for as long as it is current.
    pub fn fallback_key(&self) -> Option<String> {
        self.0.fallback_key().into_values().next().map(|k| k.to_base64())
    }

    pub fn create_outbound_session(
        &self,
        identity_key: &str,
        fallback_key: &str,
    ) -> Result<Session> {
        let session = self
            .0
            .create_outbound_session(
                SessionConfig::version_1(),
                curve_key(identity_key)?,
                curve_key(fallback_key)?,
            )
            .map_err(err)?;
        Ok(Session(session))
    }

    /// Opens the session a peer started with a pre-key message. The identity
    /// key is the one the caller learned for that peer; a pre-key message
    /// carrying another one is refused.
    pub fn create_inbound_session(
        &mut self,
        their_identity_key: &str,
        pre_key_body: &[u8],
    ) -> Result<Inbound> {
        let message = PreKeyMessage::from_bytes(pre_key_body).map_err(err)?;
        let result = self
            .0
            .create_inbound_session(
                SessionConfig::version_1(),
                curve_key(their_identity_key)?,
                &message,
            )
            .map_err(err)?;
        Ok(Inbound { session: Session(result.session), plaintext: result.plaintext })
    }
}

pub struct Session(VSession);

impl Session {
    pub fn from_pickle(pickle: &str, key: &[u8]) -> Result<Self> {
        let pickle = SessionPickle::from_encrypted(pickle, pickle_key(key)?).map_err(err)?;
        Ok(Session(VSession::from_pickle(pickle)))
    }

    pub fn pickle(&self, key: &[u8]) -> Result<String> {
        Ok(self.0.pickle().encrypt(pickle_key(key)?))
    }

    pub fn session_id(&self) -> String {
        self.0.session_id()
    }

    /// Whether a pre-key message belongs to this session (a resent first
    /// message must not open a second session).
    pub fn matches_pre_key(&self, pre_key_body: &[u8]) -> bool {
        PreKeyMessage::from_bytes(pre_key_body)
            .map(|m| m.session_id() == self.0.session_id())
            .unwrap_or(false)
    }

    pub fn encrypt(&mut self, plaintext: &[u8]) -> Result<Encrypted> {
        let (message_type, body) = self.0.encrypt(plaintext).map_err(err)?.to_parts();
        Ok(Encrypted { message_type: message_type as u32, body })
    }

    pub fn decrypt(&mut self, message_type: u32, body: &[u8]) -> Result<Vec<u8>> {
        self.0.decrypt(&message_from_parts(message_type, body)?).map_err(err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [7; 32];

    fn pair() -> (Account, Account, Session, Session) {
        let alice = Account::new();
        let mut bob = Account::new();
        let bob_fallback = bob.generate_fallback_key().unwrap();
        assert_eq!(bob.fallback_key().unwrap(), bob_fallback);
        let mut a = alice.create_outbound_session(&bob.curve25519_key(), &bob_fallback).unwrap();
        let first = a.encrypt(b"hallo").unwrap();
        assert_eq!(first.message_type, 0);
        assert_eq!(pre_key_identity_key(&first.body).unwrap(), alice.curve25519_key());
        let inbound = bob.create_inbound_session(&alice.curve25519_key(), &first.body).unwrap();
        assert_eq!(inbound.plaintext, b"hallo");
        assert!(inbound.session.matches_pre_key(&first.body));
        (alice, bob, a, inbound.session)
    }

    #[test]
    fn both_directions() {
        let (_, _, mut a, mut b) = pair();
        let reply = b.encrypt(b"zurueck").unwrap();
        assert_eq!(reply.message_type, 1);
        assert_eq!(a.decrypt(reply.message_type, &reply.body).unwrap(), b"zurueck");
        let next = a.encrypt(b"weiter").unwrap();
        assert_eq!(next.message_type, 1);
        assert_eq!(b.decrypt(1, &next.body).unwrap(), b"weiter");
    }

    #[test]
    fn wrong_identity_refused() {
        let alice = Account::new();
        let mallory = Account::new();
        let mut bob = Account::new();
        let fallback = bob.generate_fallback_key().unwrap();
        let mut a = alice.create_outbound_session(&bob.curve25519_key(), &fallback).unwrap();
        let first = a.encrypt(b"x").unwrap();
        assert!(bob.create_inbound_session(&mallory.curve25519_key(), &first.body).is_err());
    }

    #[test]
    fn pickles_round_trip_and_need_the_key() {
        let (alice, _, mut a, b) = pair();
        let p = alice.pickle(&KEY).unwrap();
        assert_eq!(Account::from_pickle(&p, &KEY).unwrap().curve25519_key(), alice.curve25519_key());
        assert!(Account::from_pickle(&p, &[8; 32]).is_err());
        assert!(Account::from_pickle(&p, &[7; 31]).is_err());
        let sp = b.pickle(&KEY).unwrap();
        let mut b2 = Session::from_pickle(&sp, &KEY).unwrap();
        assert_eq!(b2.session_id(), a.session_id());
        let m = a.encrypt(b"nach dem laden").unwrap();
        assert_eq!(b2.decrypt(m.message_type, &m.body).unwrap(), b"nach dem laden");
        assert!(Session::from_pickle(&sp, &[8; 32]).is_err());
    }

    #[test]
    fn rotation_keeps_the_previous_key() {
        let alice = Account::new();
        let mut bob = Account::new();
        let old = bob.generate_fallback_key().unwrap();
        let new = bob.generate_fallback_key().unwrap();
        assert_ne!(old, new);
        assert_eq!(bob.fallback_key().unwrap(), new);
        // A peer still holding the old bundle can open a session once more.
        let mut a = alice.create_outbound_session(&bob.curve25519_key(), &old).unwrap();
        let first = a.encrypt(b"alt").unwrap();
        assert!(bob.create_inbound_session(&alice.curve25519_key(), &first.body).is_ok());
        // Two rotations later the old key is gone.
        bob.generate_fallback_key();
        bob.generate_fallback_key();
        let mut a = alice.create_outbound_session(&bob.curve25519_key(), &old).unwrap();
        let first = a.encrypt(b"zu alt").unwrap();
        assert!(bob.create_inbound_session(&alice.curve25519_key(), &first.body).is_err());
    }

    #[test]
    fn signatures() {
        let alice = Account::new();
        let s = alice.sign(b"bundle");
        assert!(verify_ed25519(&alice.ed25519_key(), b"bundle", &s));
        assert!(!verify_ed25519(&alice.ed25519_key(), b"bundle!", &s));
        assert!(!verify_ed25519(&Account::new().ed25519_key(), b"bundle", &s));
    }

    #[test]
    fn tampered_message_refused() {
        let (_, _, mut a, mut b) = pair();
        let mut m = a.encrypt(b"echt").unwrap();
        let last = m.body.len() - 1;
        m.body[last] ^= 1;
        assert!(b.decrypt(m.message_type, &m.body).is_err());
    }
}
