//! The own Nest's keys for the native apps (cover 6256, part 6256d; card 10
//! „Nest — signing in", „Nest — content sealed at rest"; card 0.133): what
//! the web's `nest-byte-crypto.ts`, the envelope half of `nest-auth.ts`,
//! `nest-seal2.ts` and `nest-rest-crypto.ts` do with WebCrypto, here on the
//! core's formats (`formats::nest`, `formats::nest_rest`).
//!
//! * [`NestKeys`] — the account's Nest material (`deriveNestByteMaterial`):
//!   the token (for card 10 `nestAuth` `signature`/`signature2`), the piece
//!   seal with the byte key (`sealPiece`/`openPiece`), the v1 envelope under
//!   the key from the token (`sealEnvelope`/`openEnvelope`) and the v2
//!   envelope to the Nest's own key ([`NestKeys::seal_v2`], `sealV2`), whose
//!   answer only the [`NestAnswerKey`] of that request opens. The byte key
//!   never leaves the core.
//! * [`NestRestKeys`] — the keys of one Nest's rest secret R (`nestRestKeys`):
//!   meta and whole objects sealed at rest, the content address.
//! * The wraps of R under the account secret ([`nest_rest_wrap`],
//!   [`nest_rest_unwrap`], [`nest_rest_wrap_kid`], [`nest_rest_new_secret`]).
//!
//! * On [`AppCore`] (6256g): the three own-Nest keys the native app keeps
//!   but the store door only lets it read — or, for R, not even read — and
//!   the account key's signature over a text (the private half stays here).
//!
//! The rules (when to sign, seal, which way, how R is found) stay card 10's
//! JSON parts; the requests and timers are the app's.

use std::sync::Arc;

use zeroize::Zeroizing;

use crate::crypto;
use crate::doors::{keys, LocalKey};
use crate::store::Store as _;
use crate::ffi::{AppCore, CoreFault};
use crate::formats::{nest, nest_rest};

fn bad(detail: impl std::fmt::Display) -> CoreFault {
    CoreFault::Format { detail: format!("nest: {detail}") }
}

/// The magic of a v2 envelope, „NSv2".
const V2_MAGIC: &[u8; 4] = b"NSv2";
const IV: usize = 12;
const TAG: usize = 16;

/// An opened envelope: its head (JSON text) and the body behind it.
#[derive(uniffi::Record)]
pub struct NestOpened {
    pub head: String,
    pub body: Vec<u8>,
}

/// A sealed v2 request and the key its answer opens with.
#[derive(uniffi::Record)]
pub struct NestSealedV2 {
    pub sealed: Vec<u8>,
    pub answer: Arc<NestAnswerKey>,
}

/// Splits an envelope's plain text into head and body (`envelope_body_at`).
fn split(plain: &[u8]) -> Option<NestOpened> {
    let at = nest::envelope_body_at(plain.get(..4)?, plain.len())?;
    let head = std::str::from_utf8(&plain[4..at]).ok()?.to_string();
    Some(NestOpened { head, body: plain[at..].to_vec() })
}

fn front_with(head: &str, body: &[u8]) -> Result<Vec<u8>, CoreFault> {
    let mut plain = nest::envelope_front(head).ok_or_else(|| bad("an envelope head is 2 bytes to 64 KiB"))?;
    plain.extend_from_slice(body);
    Ok(plain)
}

/// The account's Nest material (`deriveNestByteMaterial`, 662).
#[derive(uniffi::Object)]
pub struct NestKeys {
    channel_id: String,
    key: Zeroizing<[u8; 32]>,
    auth_token: Zeroizing<String>,
    sealed_key: Zeroizing<[u8; 32]>,
}

#[uniffi::export]
impl NestKeys {
    /// From the account's `eudi_hash` (the channel only) and its account secret.
    #[uniffi::constructor]
    pub fn new(eudi_hash: String, account_secret: String) -> Result<Arc<NestKeys>, CoreFault> {
        if account_secret.is_empty() {
            return Err(bad("an account secret is needed"));
        }
        let m = nest::derive_material(&eudi_hash, &account_secret).map_err(bad)?;
        let sealed_key = nest::sealed_key(&m.auth_token);
        Ok(Arc::new(NestKeys { channel_id: m.channel_id, key: m.key, auth_token: m.auth_token, sealed_key }))
    }

    /// The meeting point of the account's devices (second mesh instance).
    pub fn channel_id(&self) -> String {
        self.channel_id.clone()
    }

    /// The account's Nest token — handed only to card 10 `nestAuth`
    /// (`signature`, `signature2`), never on the wire.
    pub fn auth_token(&self) -> String {
        self.auth_token.to_string()
    }

    /// A piece sealed with the byte key: iv ‖ ciphertext ‖ tag (`sealPiece`).
    pub fn seal_piece(&self, plain: Vec<u8>) -> Result<Vec<u8>, CoreFault> {
        nest::seal_piece(&self.key, &plain).map_err(bad)
    }

    /// A piece opened with the byte key; null when it does not open (`openPiece`).
    pub fn open_piece(&self, wire: Vec<u8>) -> Option<Vec<u8>> {
        nest::open_piece(&self.key, &wire).ok().map(|p| p.to_vec())
    }

    /// A v1 envelope (`sealEnvelope`): len ‖ head ‖ body, sealed under the key from the token.
    pub fn seal_v1(&self, head: String, body: Vec<u8>) -> Result<Vec<u8>, CoreFault> {
        let plain = Zeroizing::new(front_with(&head, &body)?);
        nest::seal_piece(&self.sealed_key, &plain).map_err(bad)
    }

    /// A v1 envelope opened (`openEnvelope`): null for a wrong key, a broken
    /// one or no head. The head's own check is card 10 `nestAuthFlow` `envelopeHead`.
    pub fn open_v1(&self, sealed: Vec<u8>) -> Option<NestOpened> {
        let plain = nest::open_piece(&self.sealed_key, &sealed).ok()?;
        split(&plain)
    }

    /// A v2 envelope to the Nest's own key (`sealV2`, 6116aj):
    /// "NSv2" ‖ epk (65) ‖ iv (12) ‖ AES-256-GCM(len ‖ head ‖ body) under
    /// HKDF(ECDH, "aregoland/nest-sealed/v2|<nestDeviceId>|req"). `x`, `y`:
    /// the Nest's key from its checked `seal2`.
    pub fn seal_v2(&self, nest_device_id: String, x: String, y: String, head: String, body: Vec<u8>) -> Result<NestSealedV2, CoreFault> {
        seal_v2(&nest_device_id, &x, &y, &head, &body)
    }
}

/// The free half of [`NestKeys::seal_v2`] — a v2 envelope needs no account material.
fn seal_v2(nest_device_id: &str, x: &str, y: &str, head: &str, body: &[u8]) -> Result<NestSealedV2, CoreFault> {
    let nest_key = crypto::P256Public::from_jwk(x, y).map_err(|e| bad(format!("the Nest key: {e}")))?;
    let eph = crypto::P256Secret::generate().map_err(bad)?;
    let shared = eph.ecdh(&nest_key);
    let derive = |what: &str| -> Result<Zeroizing<[u8; 32]>, CoreFault> {
        let k = crypto::hkdf_sha256(&shared[..], &[], format!("aregoland/nest-sealed/v2|{nest_device_id}|{what}").as_bytes(), 32).map_err(bad)?;
        let mut out = Zeroizing::new([0u8; 32]);
        out.copy_from_slice(&k);
        Ok(out)
    };
    let req = derive("req")?;
    let ans = derive("ans")?;
    let plain = Zeroizing::new(front_with(head, body)?);
    let iv = crypto::random::<IV>().map_err(bad)?;
    let ct = crypto::aes_gcm_encrypt(&req[..], &iv, b"", &plain).map_err(bad)?;
    let mut sealed = Vec::with_capacity(4 + 65 + IV + ct.len());
    sealed.extend_from_slice(V2_MAGIC);
    sealed.extend_from_slice(&eph.public().raw());
    sealed.extend_from_slice(&iv);
    sealed.extend_from_slice(&ct);
    Ok(NestSealedV2 { sealed, answer: Arc::new(NestAnswerKey { key: ans }) })
}

/// The key one v2 request's answer opens with (`openV2Answer`).
#[derive(uniffi::Object)]
pub struct NestAnswerKey {
    key: Zeroizing<[u8; 32]>,
}

#[uniffi::export]
impl NestAnswerKey {
    /// The answer opened: iv (12) ‖ AES-256-GCM; null unless it opens and its head says `v: 2`.
    pub fn open(&self, sealed: Vec<u8>) -> Option<NestOpened> {
        if sealed.len() < IV + TAG + 4 {
            return None;
        }
        let plain = crypto::aes_gcm_decrypt(&self.key[..], &sealed[..IV], b"", &sealed[IV..]).ok()?;
        let opened = split(&plain)?;
        let head: serde_json::Value = serde_json::from_str(&opened.head).ok()?;
        (head.is_object() && head.get("v").and_then(serde_json::Value::as_u64) == Some(2)).then_some(opened)
    }
}

/// The keys of one Nest's rest secret R (`nestRestKeys`, 4307p).
#[derive(uniffi::Object)]
pub struct NestRestKeys {
    keys: nest_rest::RestKeys,
}

#[uniffi::export]
impl NestRestKeys {
    /// From R (64 lowercase hex).
    #[uniffi::constructor]
    pub fn new(rest_secret: String) -> Result<Arc<NestRestKeys>, CoreFault> {
        Ok(Arc::new(NestRestKeys { keys: nest_rest::rest_keys(&rest_secret).map_err(bad)? }))
    }

    /// A meta JSON sealed at rest (base64; one JSON value up to 16 KiB).
    pub fn seal_meta(&self, json: String) -> Result<String, CoreFault> {
        nest_rest::seal_meta(&self.keys.meta, &json).map_err(bad)
    }

    /// A sealed meta opened back to its JSON text; null when it does not open.
    pub fn open_meta(&self, sealed: String) -> Option<String> {
        nest_rest::open_meta(&self.keys.meta, &sealed).ok()
    }

    /// The Nest address of a content (its plain SHA-256, lowercase hex).
    pub fn address(&self, plain_hash: String) -> Result<String, CoreFault> {
        nest_rest::address(&self.keys.addr, &plain_hash).map_err(bad)
    }

    /// A whole small object sealed at rest under its content hash.
    pub fn seal_object(&self, plain_hash: String, plain: Vec<u8>) -> Result<Vec<u8>, CoreFault> {
        nest_rest::seal_object(&self.keys.rest, &plain_hash, &plain).map_err(bad)
    }

    /// A whole object opened; null when it does not open.
    pub fn open_object(&self, plain_hash: String, sealed: Vec<u8>) -> Option<Vec<u8>> {
        nest_rest::open_object(&self.keys.rest, &plain_hash, &sealed).ok().map(|p| p.to_vec())
    }
}

/// A wrap of R under an account secret.
#[derive(uniffi::Record)]
pub struct NestRestWrap {
    pub kid: String,
    pub wrapped: String,
}

/// A fresh R (64 lowercase hex) — only when no wrap lies on the Nest (card 10 `nestSeal` `restDecide`).
#[uniffi::export]
pub fn nest_rest_new_secret() -> Result<String, CoreFault> {
    nest_rest::new_rest_secret().map_err(bad)
}

/// Which account secret a wrap is under (32 lowercase hex).
#[uniffi::export]
pub fn nest_rest_wrap_kid(account_secret: String) -> Result<String, CoreFault> {
    nest_rest::wrap_kid(&account_secret).map_err(bad)
}

/// R wrapped under an account secret.
#[uniffi::export]
pub fn nest_rest_wrap(account_secret: String, rest_secret: String) -> Result<NestRestWrap, CoreFault> {
    let (kid, wrapped) = nest_rest::wrap_rest_secret(&account_secret, &rest_secret).map_err(bad)?;
    Ok(NestRestWrap { kid, wrapped })
}

/// R from a wrap; null when it is under another secret or does not open.
#[uniffi::export]
pub fn nest_rest_unwrap(account_secret: String, kid: String, wrapped: String) -> Option<String> {
    nest_rest::unwrap_rest_secret(&account_secret, &kid, &wrapped).ok()
}


/// The own-Nest keys a native caller keeps through [`AppCore::own_nest_keep`]:
/// the own Nest card (`aregoland_own_nest_card`, cache), the checked v2 key
/// per address (`aregoland_nest_seal2`, device) and the rest secrets per
/// address (`aregoland_nest_rest_secrets`, secret — read only here).
fn own_nest_key(name: &str) -> Result<LocalKey, CoreFault> {
    match name {
        "aregoland_own_nest_card" => Ok(keys::AREGOLAND_OWN_NEST_CARD),
        "aregoland_nest_seal2" => Ok(keys::AREGOLAND_NEST_SEAL2),
        "aregoland_nest_rest_secrets" => Ok(keys::AREGOLAND_NEST_REST_SECRETS),
        other => Err(bad(format!("{other:?} is no own-Nest key"))),
    }
}

fn store_fault(e: impl std::fmt::Debug) -> CoreFault {
    CoreFault::Store { detail: format!("nest: {e:?}") }
}

#[uniffi::export]
impl AppCore {
    /// The stored text of one own-Nest key, or null.
    pub fn own_nest_kept(&self, key: String) -> Result<Option<String>, CoreFault> {
        let k = own_nest_key(&key)?;
        let raw = self.store().get(&k).map_err(store_fault)?;
        Ok(raw.map(|b| String::from_utf8_lossy(&b).into_owned()))
    }

    /// Writes one own-Nest key; null removes it.
    pub fn own_nest_keep(&self, key: String, value: Option<String>) -> Result<(), CoreFault> {
        let k = own_nest_key(&key)?;
        match value {
            Some(v) => self.store().put(&k, v.as_bytes()),
            None => self.store().remove(&k),
        }
        .map_err(store_fault)
    }

    /// `signWithAccountKey(data)`: ECDSA P-256 / SHA-256 over the text with
    /// the stored account key (`aregoland_account_key`, its `privateKeyJwk`),
    /// raw `r‖s` in base64 as WebCrypto gives it; null when this device holds
    /// no account key.
    pub fn account_key_sign(&self, data: String) -> Option<String> {
        let raw = self.store().get(&keys::AREGOLAND_ACCOUNT_KEY).ok().flatten()?;
        let rec: serde_json::Value = serde_json::from_slice(&raw).ok()?;
        let d = rec.get("privateKeyJwk")?.get("d")?.as_str()?;
        let key = crypto::P256Secret::from_jwk_d(d).ok()?;
        Some(crypto::b64(&key.sign(data.as_bytes())))
    }
}

/// 6147ge: where piece `index` of a rest-sealed content of `plain_len` bytes
/// lies, plain and sealed (`nest_rest_piece_at`, the web's `nestRestPieceAt`).
#[derive(uniffi::Record)]
pub struct NestRestPiece {
    pub plain_offset: u64,
    pub plain_len: u64,
    pub sealed_offset: u64,
    pub sealed_len: u64,
    pub last: bool,
}

/// 6147ge: the plain size behind `sealed_len` sealed bytes; none when nothing seals to it.
#[uniffi::export]
pub fn nest_rest_plain_len(sealed_len: u64) -> Option<u64> {
    nest_rest::plain_len_of(sealed_len)
}

/// 6147ge: piece `index` of a content of `plain_len` bytes; none past the end.
#[uniffi::export]
pub fn nest_rest_piece_at(plain_len: u64, index: u64) -> Option<NestRestPiece> {
    nest_rest::piece_at(plain_len, index).map(|(plain_offset, plain_len, sealed_offset, sealed_len, last)| NestRestPiece { plain_offset, plain_len, sealed_offset, sealed_len, last })
}

/// 6147ge: opens piece `index` of a content sealed with the object key
/// `obj_key` (32 bytes — a mail body's `rest.key`, 5145/4354f); none when it
/// is not that piece of that content, or the key or size is wrong.
#[uniffi::export]
pub fn nest_rest_open_piece(obj_key: Vec<u8>, index: u64, last: bool, sealed: Vec<u8>) -> Option<Vec<u8>> {
    let key: zeroize::Zeroizing<[u8; 32]> = zeroize::Zeroizing::new(obj_key.as_slice().try_into().ok()?);
    if !nest_rest::sealed_piece_fits(sealed.len() as u64) {
        return None;
    }
    nest_rest::open_piece(&key, index, last, &sealed).ok().map(|p| p.to_vec())
}
