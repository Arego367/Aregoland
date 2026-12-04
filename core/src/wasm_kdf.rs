//! The cards module's face of our own key stretch (5356b): Argon2id
//! (`crate::crypto::argon2`) and BLAKE2b (`crate::crypto::blake2b`) as
//! WebAssembly. Pure functions, no store. The same Rust runs native, so a
//! record made on the web opens in the apps and back
//! (`native/shared/generated/vectors/kdf.json`).
//!
//! Secrets cross as `Uint8Array`; the caller zeroes its copy after use (the
//! module's own memory — 64 MiB of blocks — is zeroed by the core).

use wasm_bindgen::prelude::*;

use crate::crypto::argon2::{self, KdfRecord, Params};
use crate::crypto::blake2b;

fn err(e: crate::crypto::CryptoError) -> JsError {
    JsError::new(&format!("crypto: {e}"))
}

/// A fresh record as JSON `{alg, v, m, t, p, salt}`: `set` is `"default"`
/// (m = 64 MiB, t = 3, p = 4) or `"fallback"` (m = 32 MiB, t = 4, p = 4).
#[wasm_bindgen]
pub fn argon2id_record(set: &str) -> Result<String, JsError> {
    let params = match set {
        "default" => argon2::DEFAULT,
        "fallback" => argon2::FALLBACK,
        other => return Err(JsError::new(&format!("format: no Argon2id set {other:?}"))),
    };
    let record = KdfRecord::fresh(params).map_err(err)?;
    serde_json::to_string(&record).map_err(|e| JsError::new(&format!("format: {e}")))
}

/// `len` bytes stretched from `input` under a stored record (JSON). A record
/// that is not Argon2id 1.3 at one of the two sets is refused; a device
/// without the memory gets `crypto: bad input: argon2: memory`.
#[wasm_bindgen]
pub fn argon2id_derive(record: &str, input: &[u8], len: usize) -> Result<Vec<u8>, JsError> {
    let record: KdfRecord = serde_json::from_str(record).map_err(|e| JsError::new(&format!("format: Argon2id record: {e}")))?;
    record.derive(input, len).map(|k| k.to_vec()).map_err(err)
}

/// The raw call (RFC 9106 with secret and associated data) — for the vector
/// writer and the device measurement; the app derives through records.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn argon2id_raw(password: &[u8], salt: &[u8], secret: &[u8], ad: &[u8], m_kib: u32, t: u32, p: u32, len: usize) -> Result<Vec<u8>, JsError> {
    argon2::argon2id(password, salt, secret, ad, Params { m_kib, t, p }, len).map(|k| k.to_vec()).map_err(err)
}

/// BLAKE2b, `out_len` 1–64, key 0–64 bytes.
#[wasm_bindgen]
pub fn blake2b_hash(out_len: usize, key: &[u8], data: &[u8]) -> Result<Vec<u8>, JsError> {
    blake2b::blake2b(out_len, key, data).map_err(err)
}

/// A new recovery key (5356n) under a fresh record of `set`: JSON `{words
/// (7), qr, record, publicKey (raw, base64url), fingerprint}`. The words and
/// the QR text are shown once and never stored; the rest is the public half.
#[wasm_bindgen]
pub fn recovery_key_new(set: &str) -> Result<String, JsError> {
    use crate::formats::recovery_key::{fingerprint_v2, RecoveryWords};
    let record: KdfRecord = serde_json::from_str(&argon2id_record(set)?).map_err(|e| JsError::new(&format!("format: {e}")))?;
    let words = RecoveryWords::generate().map_err(err)?;
    let public = words.key(&record).map_err(err)?.public();
    Ok(serde_json::json!({
        "words": words.words(),
        "qr": words.qr_text(),
        "record": record,
        "publicKey": crate::crypto::b64url(&public.raw()),
        "fingerprint": fingerprint_v2(&public),
    })
    .to_string())
}

/// A recovery key typed or scanned (7 words or the QR text) under the
/// account's record: JSON `{publicKey, fingerprint}`; a misread code or an
/// unknown word is refused (`crypto: bad input: recovery: …`).
#[wasm_bindgen]
pub fn recovery_key_open(text: &str, record: &str) -> Result<String, JsError> {
    use crate::formats::recovery_key::{fingerprint_v2, RecoveryWords};
    let record: KdfRecord = serde_json::from_str(record).map_err(|e| JsError::new(&format!("format: Argon2id record: {e}")))?;
    let public = RecoveryWords::parse(text).map_err(err)?.key(&record).map_err(err)?.public();
    Ok(serde_json::json!({ "publicKey": crate::crypto::b64url(&public.raw()), "fingerprint": fingerprint_v2(&public) }).to_string())
}

/// The old recovery key, typed or scanned under its record, signs its
/// successor's fingerprint (5356o, `renew_message`): JSON `{pub, sig,
/// fingerprint}` — `fingerprint` is the typed key's, so the caller sees
/// whether it is the account's before it hands the link on.
#[wasm_bindgen]
pub fn recovery_key_sign_successor(text: &str, record: &str, next_fp: &str) -> Result<String, JsError> {
    use crate::formats::recovery_key::{fingerprint_v2, renew_message, RecoveryWords};
    if next_fp.len() != 64 || !next_fp.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
        return Err(JsError::new("format: successor fingerprint"));
    }
    let record: KdfRecord = serde_json::from_str(record).map_err(|e| JsError::new(&format!("format: Argon2id record: {e}")))?;
    let secret = RecoveryWords::parse(text).map_err(err)?.key(&record).map_err(err)?;
    let public = secret.public();
    Ok(serde_json::json!({
        "pub": crate::crypto::b64url(&public.raw()),
        "sig": crate::crypto::b64url(&secret.sign(&renew_message(next_fp))),
        "fingerprint": fingerprint_v2(&public),
    })
    .to_string())
}

/// The sealed recovery copy (5356av, `formats::recovery_copy`): `content`
/// (the caller's JSON text) sealed to the recovery public key (raw P-256,
/// base64url) — a base64url blob of one size for every account. Needs only
/// the public half, so any own device re-seals after a rotation.
#[wasm_bindgen]
pub fn recovery_copy_seal(public_key: &str, content: &str) -> Result<String, JsError> {
    let raw = crate::crypto::b64url_decode(public_key).map_err(err)?;
    let public = crate::crypto::P256Public::from_raw(&raw).map_err(err)?;
    let blob = crate::formats::recovery_copy::seal(&public, content.as_bytes()).map_err(err)?;
    Ok(crate::crypto::b64url(&blob))
}

/// Opens a recovery copy with the key typed or scanned (7 words or the QR
/// text) under the account's record: the content as text. Another key, a
/// changed byte or a foreign form all answer `crypto: …` alike.
#[wasm_bindgen]
pub fn recovery_copy_open(text: &str, record: &str, blob: &str) -> Result<String, JsError> {
    use crate::formats::recovery_key::RecoveryWords;
    let record: KdfRecord = serde_json::from_str(record).map_err(|e| JsError::new(&format!("format: Argon2id record: {e}")))?;
    let secret = RecoveryWords::parse(text).map_err(err)?.key(&record).map_err(err)?;
    let blob = crate::crypto::b64url_decode(blob).map_err(err)?;
    let content = crate::formats::recovery_copy::open(&secret, &blob).map_err(err)?;
    String::from_utf8(content.to_vec()).map_err(|_| JsError::new("format: recovery copy content is no text"))
}
