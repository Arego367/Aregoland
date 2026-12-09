//! The Nest byte transport (577h, 662, 2916c/f, 2949f): the material an
//! account's devices share with their always-on Nest storage device, the
//! sealed control messages and pieces, the per-request signature and the
//! held proof. TS: `src/app/lib/nest/nest-byte-crypto.ts`, `nest-auth.ts`,
//! `nest-piece-client.ts`; the Nest reads the same bytes in
//! `daemon/nest/nest-byte-crypto.js` (and `byte-server.js` for the held
//! proof), so every form here has to agree with both.
//!
//! ```text
//! channelId = base64url(HKDF-SHA-256(utf8(eudiHash),      salt utf8("aregoland-nest-byte-channel"), info "v1", 32))[0..32]
//! key       =           HKDF-SHA-256(utf8(accountSecret), salt utf8("aregoland-nest-byte-key"),     info "v1", 32)
//! authToken = base64url(HKDF-SHA-256(utf8(accountSecret), salt utf8("aregoland-nest-byte-auth"),    info "v1", 32))
//!
//! control message / mesh piece   { iv: base64(iv 12), ct: base64(AES-256-GCM(key, iv, no AAD, plain) ‖ tag) }
//! piece on the wire to the Nest  iv (12) | AES-256-GCM ciphertext ‖ tag (16)
//! request signature              Authorization: Nest-Sig t=<ms>,s=hex(HMAC-SHA-256(utf8(authToken), "<METHOD>\n<path+query>\n<t>"))
//! held proof                     hex(HMAC-SHA-256(utf8(authToken), "nest-held\n<hash>\n<nonce hex>"))
//! sealed envelope key (4308)     HMAC-SHA-256(utf8(authToken), "aregoland-nest-sealed\nv1")
//! sealed envelope (4308)         iv (12) | AES-256-GCM(envelope key, len (4, big endian) ‖ head (utf8 JSON) ‖ body) ‖ tag (16)
//! ```
//!
//! Why two inputs (662): the channel id is only a meeting point and the
//! signaling server sees it, so it may come from the public `eudi_hash`; the
//! key and the token come ONLY from the account secret, which the server never
//! sees — from the `eudi_hash` the server could compute both.
//!
//! Why a signature instead of the token (2916f): over an `http://` address in
//! the home network anyone could read a bearer token and then act as an
//! account device. A signature is good for exactly one request, ten minutes.
//! The HMAC key is the token's TEXT (utf8 of the base64url), not its bytes —
//! as both the app and the Nest use it.
//!
//! Why the held proof (2949f): the app drops its local original once a Nest
//! confirms it holds a file; a plain „done" could come from anyone in between,
//! a fresh nonce under the token cannot.
//!
//! Text bodies are UTF-8; where the app's `TextDecoder` would put U+FFFD for
//! broken bytes, the core refuses them (the bytes are authenticated, so only
//! a sender with the key could write such a body at all).

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, Result};

const SALT_CHANNEL: &[u8] = b"aregoland-nest-byte-channel";
const SALT_KEY: &[u8] = b"aregoland-nest-byte-key";
const SALT_AUTH: &[u8] = b"aregoland-nest-byte-auth";
const INFO: &[u8] = b"v1";

pub const IV_LEN: usize = 12;
const TAG_LEN: usize = 16;
/// Length of the channel id (characters of base64url).
pub const CHANNEL_ID_LEN: usize = 32;
/// How far the signing time may lie from the Nest's clock (`SIGNATURE_WINDOW_MS`).
pub const SIGNATURE_WINDOW_MS: u64 = 10 * 60 * 1000;
/// Bytes of the held nonce the app draws (sent as 32 hex characters).
pub const HELD_NONCE_LEN: usize = 16;

/// The byte-transport material of one account (`deriveNestByteMaterial`).
pub struct NestMaterial {
    /// Meeting point of the account's devices in the second mesh instance.
    pub channel_id: String,
    /// AES-256-GCM key for pieces and control messages. Raw here: the web
    /// app holds it as a non-extractable `CryptoKey`, the Nest as a Buffer.
    pub key: Zeroizing<[u8; 32]>,
    /// The account proof towards the Nest; never sent itself on a signing Nest.
    pub auth_token: Zeroizing<String>,
}

impl std::fmt::Debug for NestMaterial {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "NestMaterial {{ channel_id: {:?}, .. }}", self.channel_id)
    }
}

/// Derives the material from the account's `eudi_hash` (the channel id only)
/// and the account secret (key and token).
pub fn derive_material(eudi_hash: &str, account_secret: &str) -> Result<NestMaterial> {
    let channel = crypto::hkdf_sha256(eudi_hash.as_bytes(), SALT_CHANNEL, INFO, 32)?;
    let key_bits = crypto::hkdf_sha256(account_secret.as_bytes(), SALT_KEY, INFO, 32)?;
    let auth_bits = crypto::hkdf_sha256(account_secret.as_bytes(), SALT_AUTH, INFO, 32)?;
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&key_bits);
    let mut channel_id = crypto::b64url(&channel);
    channel_id.truncate(CHANNEL_ID_LEN);
    Ok(NestMaterial { channel_id, key, auth_token: Zeroizing::new(crypto::b64url(&auth_bits)) })
}

/// The content fingerprint (`sha256Hex`): lowercase hex of SHA-256 — the key
/// under which the Nest keeps, finds and deletes a file.
pub fn sha256_hex(bytes: &[u8]) -> String {
    crypto::hex(&crypto::sha256(&[bytes]))
}

// ── control messages and mesh pieces: { iv, ct } in base64 ──────────────────

/// A sealed control message or mesh piece as the app sends it: both halves
/// in standard base64 (`encryptString` / `encryptBytes`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sealed {
    pub iv: String,
    pub ct: String,
}

/// Seals bytes with a fresh IV (`encryptBytes`).
pub fn seal_bytes(key: &[u8; 32], plain: &[u8]) -> Result<Sealed> {
    seal_bytes_with(key, plain, &crypto::random::<IV_LEN>()?)
}

/// [`seal_bytes`] with the IV given — for vectors only.
pub fn seal_bytes_with(key: &[u8; 32], plain: &[u8], iv: &[u8; IV_LEN]) -> Result<Sealed> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", plain)?;
    Ok(Sealed { iv: crypto::b64(iv), ct: crypto::b64(&ct) })
}

/// Opens `{ iv, ct }` (`decryptBytes`).
pub fn open_bytes(key: &[u8; 32], sealed: &Sealed) -> Result<Zeroizing<Vec<u8>>> {
    let iv = crypto::b64_decode(&sealed.iv)?;
    let ct = crypto::b64_decode(&sealed.ct)?;
    crypto::aes_gcm_decrypt(key, &iv, b"", &ct)
}

/// Seals a control message (`encryptString`): the same as [`seal_bytes`] over its UTF-8.
pub fn seal_control(key: &[u8; 32], text: &str) -> Result<Sealed> {
    seal_bytes(key, text.as_bytes())
}

/// [`seal_control`] with the IV given — for vectors only.
pub fn seal_control_with(key: &[u8; 32], text: &str, iv: &[u8; IV_LEN]) -> Result<Sealed> {
    seal_bytes_with(key, text.as_bytes(), iv)
}

/// Opens a control message (`decryptString`).
pub fn open_control(key: &[u8; 32], sealed: &Sealed) -> Result<String> {
    let plain = open_bytes(key, sealed)?;
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("Nest control message is not UTF-8"))
}

// ── pieces on the wire to and from the Nest: iv ‖ ct ‖ tag ──────────────────

/// Seals one piece (or an upload head, or a legacy whole body) as it goes to
/// the Nest (`nest-piece-client` `seal`): iv ‖ ciphertext ‖ tag.
pub fn seal_piece(key: &[u8; 32], plain: &[u8]) -> Result<Vec<u8>> {
    seal_piece_with(key, plain, &crypto::random::<IV_LEN>()?)
}

/// [`seal_piece`] with the IV given — for vectors only.
pub fn seal_piece_with(key: &[u8; 32], plain: &[u8], iv: &[u8; IV_LEN]) -> Result<Vec<u8>> {
    let ct = crypto::aes_gcm_encrypt(key, iv, b"", plain)?;
    let mut out = Vec::with_capacity(IV_LEN + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Opens a piece from the wire (`nest-piece-client` `open`, the Nest's
/// `decryptUploadBody`); shorter than IV and tag is refused before any crypto.
pub fn open_piece(key: &[u8; 32], wire: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if wire.len() < IV_LEN + TAG_LEN {
        return Err(CryptoError::Input("Nest piece shorter than iv and tag"));
    }
    crypto::aes_gcm_decrypt(key, &wire[..IV_LEN], b"", &wire[IV_LEN..])
}

// ── the request signature ───────────────────────────────────────────────────

fn request_mac(auth_token: &str, method: &str, path_and_query: &str, t: &str) -> [u8; 32] {
    crypto::hmac_sha256(auth_token.as_bytes(), &[method.as_bytes(), b"\n", path_and_query.as_bytes(), b"\n", t.as_bytes()])
}

/// The `Authorization` value for ONE request (`nestSignature`). `method` in
/// capitals as it goes on the request line; `path_and_query` exactly the
/// request target the client sends (path plus `?query`, no fragment) — the
/// Nest checks the target it receives; `t_ms` the signing time in ms, already
/// corrected by the caller's per-Nest clock offset.
pub fn sign_request(auth_token: &str, method: &str, path_and_query: &str, t_ms: u64) -> String {
    let t = t_ms.to_string();
    format!("Nest-Sig t={t},s={}", crypto::hex(&request_mac(auth_token, method, path_and_query, &t)))
}

/// What the Nest says to a signature (`signatureMatches`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignatureCheck {
    Valid,
    /// Correct, but the time lies outside the window: the Nest answers
    /// `401 clock_skew` with its time and the app signs once more.
    Stale,
    Invalid,
}

/// The Nest's side of [`sign_request`], with the same strict header form:
/// `Nest-Sig t=<1..16 digits>,s=<64 lowercase hex>` and nothing else.
pub fn check_request(auth_token: &str, header: &str, method: &str, path_and_query: &str, now_ms: u64) -> SignatureCheck {
    let Some(rest) = header.strip_prefix("Nest-Sig t=") else { return SignatureCheck::Invalid };
    let Some((t, s)) = rest.split_once(",s=") else { return SignatureCheck::Invalid };
    if t.is_empty() || t.len() > 16 || !t.bytes().all(|b| b.is_ascii_digit()) {
        return SignatureCheck::Invalid;
    }
    if !is_lower_hex(s, 64) {
        return SignatureCheck::Invalid;
    }
    let Ok(tag) = crypto::hex_decode(s) else { return SignatureCheck::Invalid };
    let parts: [&[u8]; 5] = [method.as_bytes(), b"\n", path_and_query.as_bytes(), b"\n", t.as_bytes()];
    if !crypto::hmac_sha256_verify(auth_token.as_bytes(), &parts, &tag) {
        return SignatureCheck::Invalid;
    }
    // 16 digits fit a u64; the distance is taken in i128 so no clock overflows.
    let t: u64 = t.parse().expect("1..16 ASCII digits parse");
    if (i128::from(now_ms) - i128::from(t)).abs() <= i128::from(SIGNATURE_WINDOW_MS) {
        SignatureCheck::Valid
    } else {
        SignatureCheck::Stale
    }
}

// ── the request signature v2: a key the Nest cannot sign with (6116d) ───────
// Aras 5927 / rule draft 831: nothing on the Nest's disk may open or stand in
// for the account. The v1 signature is an HMAC under the token — whoever
// checks it holds the token and can sign as the account. v2 signs with a
// P-256 key every account device derives from the same token; the Nest keeps
// only its public half (the VERIFIER) and checks with it. Mirror:
// `nestSignKey` / `nestVerifierFromToken` / `signatureV2Matches` in
// `daemon/nest/nest-byte-crypto.js`.
//
//   d     = HKDF-SHA-256(ikm = token, salt "aregoland-nest-sign", info "v1/<i>", 32)
//           for i = 0, 1, … the first that is a valid P-256 scalar (0 < d < n)
//   line  = `Nest-Sig2 t=<ms>,s=<128 lowercase hex = r ‖ s>` over
//           "METHOD\n<path+query>\n<t>" — the same text as v1.
// It rides as `X-Nest-Sig2` beside the v1 line until the Nest drops the
// token (6116f).

const SALT_SIGN: &[u8] = b"aregoland-nest-sign";

/// The signing key every device of the account derives from the Nest token.
pub fn sign_key(auth_token: &str) -> Result<crypto::P256Secret> {
    for i in 0u32..16 {
        let bits = crypto::hkdf_sha256(auth_token.as_bytes(), SALT_SIGN, format!("v1/{i}").as_bytes(), 32)?;
        if let Ok(k) = crypto::P256Secret::from_bytes(&bits) {
            return Ok(k);
        }
    }
    Err(CryptoError::Input("Nest sign key: no scalar in 16 rounds"))
}

/// The verifier the Nest keeps: JWK `x`, `y` (base64url) of [`sign_key`].
pub fn verifier(auth_token: &str) -> Result<(String, String)> {
    Ok(sign_key(auth_token)?.public().jwk_xy())
}

/// The `X-Nest-Sig2` value for ONE request (same inputs as [`sign_request`]).
pub fn sign_request_v2(auth_token: &str, method: &str, path_and_query: &str, t_ms: u64) -> Result<String> {
    let t = t_ms.to_string();
    let sig = sign_key(auth_token)?.sign(format!("{method}\n{path_and_query}\n{t}").as_bytes());
    Ok(format!("Nest-Sig2 t={t},s={}", crypto::hex(&sig)))
}

fn is_lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

// ── the held proof ──────────────────────────────────────────────────────────

/// A fresh nonce for `GET /nest/held/<hash>?n=<nonce>` (`nestProvesHeld`):
/// 16 random bytes as 32 lowercase hex characters.
pub fn held_nonce() -> Result<String> {
    Ok(crypto::hex(&crypto::random::<HELD_NONCE_LEN>()?))
}

/// The Nest's proof that it holds `hash` (`byte-server.js`, `/nest/held`).
pub fn held_proof(auth_token: &str, hash: &str, nonce: &str) -> String {
    crypto::hex(&crypto::hmac_sha256(auth_token.as_bytes(), &[b"nest-held\n", hash.as_bytes(), b"\n", nonce.as_bytes()]))
}

/// Does `proof` prove that the Nest holds `hash` for the nonce this device
/// drew? As the app: only the exact lowercase hex counts; compared in
/// constant time.
pub fn held_proof_matches(auth_token: &str, hash: &str, nonce: &str, proof: &str) -> bool {
    if !is_lower_hex(proof, 64) {
        return false;
    }
    let Ok(tag) = crypto::hex_decode(proof) else { return false };
    crypto::hmac_sha256_verify(auth_token.as_bytes(), &[b"nest-held\n", hash.as_bytes(), b"\n", nonce.as_bytes()], &tag)
}

// ── the sealed envelope (4308) ──────────────────────────────────────────────
// A Nest at home is reached over plain http; a Nest that says `seal: 1` gets
// the whole request — method, path, headers with the signature, body — in ONE
// sealed body (`POST /nest/sealed`), and answers the same way. The bulk AES
// runs on the platform (CEO 3835w); here are the key and the frame. Mirror:
// `sealedKey` / `sealEnvelope` / `openEnvelope` in `daemon/nest/nest-byte-crypto.js`.

/// The longest head an envelope carries (method, path, a few headers).
pub const ENVELOPE_HEAD_MAX: usize = 64 * 1024;

/// The envelope key of an account token (its TEXT, as the signature uses it).
pub fn sealed_key(auth_token: &str) -> Zeroizing<[u8; 32]> {
    Zeroizing::new(crypto::hmac_sha256(auth_token.as_bytes(), &[b"aregoland-nest-sealed\nv1"]))
}

/// The front of an envelope's plain text: len (4, big endian) ‖ head; the
/// body follows it unchanged. `None` for an empty or too long head.
pub fn envelope_front(head: &str) -> Option<Vec<u8>> {
    let h = head.as_bytes();
    if h.len() < 2 || h.len() > ENVELOPE_HEAD_MAX {
        return None;
    }
    let mut out = Vec::with_capacity(4 + h.len());
    out.extend_from_slice(&(h.len() as u32).to_be_bytes());
    out.extend_from_slice(h);
    Some(out)
}

/// Where an opened envelope's head ends and its body starts, from its first
/// four bytes and its whole length; `None` when it cannot be an envelope.
pub fn envelope_body_at(first4: &[u8], total: usize) -> Option<usize> {
    let n = u32::from_be_bytes(first4.get(..4)?.try_into().ok()?) as usize;
    if n < 2 || n > ENVELOPE_HEAD_MAX || 4 + n > total {
        return None;
    }
    Some(4 + n)
}
