//! The cards module's byte face for card 10 (3835k): what carries bytes
//! crosses here as `Uint8Array` instead of the JSON face's text. Pure
//! functions over `crate::formats::nest` (the Nest byte transport, card
//! 10.22 ff.): no store, no state.
//!
//! **Bulk AES stays on the platform, the formats stay in the core (CEO
//! 3835w).** The core's software AES runs at ~11 MB/s in WebAssembly, the
//! browser's at hundreds; so for pieces and mesh chunks the core hands the
//! web the parameters — the nonce, where a wire body splits, whether a sealed
//! form may be opened at all — and the web seals with WebCrypto. Small seals
//! (control messages) run here. The key is the 32 raw bytes of
//! `nest_material`'s `key`; native apps use the core's AES throughout.

use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

use crate::formats::nest::{self, Sealed};

fn key32(key: &[u8]) -> Result<Zeroizing<[u8; 32]>, JsError> {
    let mut k = Zeroizing::new([0u8; 32]);
    if key.len() != 32 {
        return Err(JsError::new("format: a Nest key has 32 bytes"));
    }
    k.copy_from_slice(key);
    Ok(k)
}

/// `deriveNestByteMaterial`: `{"channelId", "key" (base64), "authToken"}`.
#[wasm_bindgen]
pub fn nest_material(eudi_hash: &str, account_secret: &str) -> Result<String, JsError> {
    let m = nest::derive_material(eudi_hash, account_secret).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(serde_json::json!({ "channelId": m.channel_id, "key": crate::crypto::b64(m.key.as_ref()), "authToken": m.auth_token.as_str() }).to_string())
}

/// The nonce of one seal: 12 random bytes (AES-GCM, never twice for a key).
#[wasm_bindgen]
pub fn nest_iv() -> Result<Vec<u8>, JsError> {
    crate::crypto::random::<{ nest::IV_LEN }>().map(|iv| iv.to_vec()).map_err(|e| JsError::new(&e.to_string()))
}

/// Where a wire body (iv ‖ ciphertext ‖ tag) splits: the ciphertext's offset,
/// or -1 when it is shorter than iv and tag and is not opened at all.
#[wasm_bindgen]
pub fn nest_piece_split(len: u32) -> i32 {
    if (len as usize) < nest::IV_LEN + 16 { -1 } else { nest::IV_LEN as i32 }
}

/// May a `{iv, ct}` (decoded lengths) be opened? A 12-byte iv and at least
/// the 16-byte tag — what `formats::nest::open_bytes` accepts.
#[wasm_bindgen]
pub fn nest_sealed_ok(iv_len: u32, ct_len: u32) -> bool {
    iv_len as usize == nest::IV_LEN && ct_len >= 16
}

/// A control message: `{"iv", "ct"}` in base64 (small — sealed here).
#[wasm_bindgen]
pub fn nest_seal_bytes(key: &[u8], plain: &[u8]) -> Result<String, JsError> {
    let s = nest::seal_bytes(&*key32(key)?, plain).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(serde_json::json!({ "iv": s.iv, "ct": s.ct }).to_string())
}

/// Opens a control message's `{iv, ct}`; `undefined` when it does not open.
#[wasm_bindgen]
pub fn nest_open_bytes(key: &[u8], iv: &str, ct: &str) -> Option<Vec<u8>> {
    let k = key32(key).ok()?;
    nest::open_bytes(&k, &Sealed { iv: iv.to_string(), ct: ct.to_string() }).ok().map(|p| p.to_vec())
}
