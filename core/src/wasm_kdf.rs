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
