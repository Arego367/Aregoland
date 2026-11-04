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

// ── the sealed envelope (4308, `formats::nest`) ─────────────────────────────

/// The envelope key of an account token: 32 raw bytes for WebCrypto.
#[wasm_bindgen]
pub fn nest_sealed_key(auth_token: &str) -> Vec<u8> {
    nest::sealed_key(auth_token).to_vec()
}

/// An envelope's front (len ‖ head); the web appends the body and seals it
/// with `nest_iv` (bulk AES on the platform).
#[wasm_bindgen]
pub fn nest_envelope_front(head: &str) -> Result<Vec<u8>, JsError> {
    nest::envelope_front(head).ok_or_else(|| JsError::new("format: an envelope head of 2 bytes to 64 KiB"))
}

/// Where an opened envelope's body starts (from its first four bytes and its
/// length), or -1 when it is no envelope.
#[wasm_bindgen]
pub fn nest_envelope_body_at(first4: &[u8], total: u32) -> i32 {
    nest::envelope_body_at(first4, total as usize).map_or(-1, |at| at as i32)
}

// ── the chunked file format `WCv3` (3835d; card 10 10.37) ────────────────────

use crate::crypto;
use crate::formats::cloud_v3::{self as v3, Layout, Parsed};

fn layout_of(total: f64, head_len: u32, chunk: u32) -> Result<Layout, JsError> {
    if !(total.is_finite() && total >= 0.0) {
        return Err(JsError::new("cloud file size"));
    }
    Layout::of(total as u64, head_len as u64, chunk).map_err(|e| JsError::new(&e.to_string()))
}

/// What a stored file's first bytes say: `v1`, `v2`, `v3`, `newer` or `bad`.
#[wasm_bindgen]
pub fn cloud_file_kind(first: &[u8]) -> String {
    v3::kind(first).to_string()
}

/// The chunk size the app writes.
#[wasm_bindgen]
pub fn cloud_file_v3_chunk() -> u32 {
    v3::CHUNK
}

/// A `WCv3` head from its parts (the wraps as WebCrypto made them).
#[wasm_bindgen]
pub fn cloud_file_v3_head(iv1: &[u8], wrap_d: &[u8], iv3: &[u8], wrap_a: &[u8], prefix: &[u8]) -> Result<Vec<u8>, JsError> {
    fn arr<const N: usize>(b: &[u8], what: &str) -> Result<[u8; N], JsError> {
        b.try_into().map_err(|_| JsError::new(what))
    }
    v3::Head { iv1: arr(iv1, "iv1")?, wrap_d: wrap_d.to_vec(), iv3: arr(iv3, "iv3")?, wrap_a: wrap_a.to_vec(), prefix: arr(prefix, "prefix")?, chunk: v3::CHUNK }
        .encode()
        .map_err(|e| JsError::new(&e.to_string()))
}

/// The head in a file's first bytes: `{"more": n}` (read n bytes and ask
/// again) or `{"headLen", "iv1", "wrapD", "iv3", "wrapA", "prefix", "chunk"}`
/// (bytes in base64); a refusal throws.
#[wasm_bindgen]
pub fn cloud_file_v3_parse(first: &[u8]) -> Result<String, JsError> {
    match v3::Head::parse(first).map_err(|e| JsError::new(&e.to_string()))? {
        Parsed::More(n) => Ok(serde_json::json!({ "more": n }).to_string()),
        Parsed::Head(h, len) => Ok(serde_json::json!({
            "headLen": len,
            "iv1": crypto::b64(&h.iv1), "wrapD": crypto::b64(&h.wrap_d),
            "iv3": crypto::b64(&h.iv3), "wrapA": crypto::b64(&h.wrap_a),
            "prefix": crypto::b64(&h.prefix), "chunk": h.chunk,
        }).to_string()),
    }
}

/// The chunks of a stored file of `total` bytes: `{"chunks", "plain"}`; a
/// size no writer makes throws.
#[wasm_bindgen]
pub fn cloud_file_v3_layout(total: f64, head_len: u32, chunk: u32) -> Result<String, JsError> {
    let l = layout_of(total, head_len, chunk)?;
    Ok(serde_json::json!({ "chunks": l.chunks, "plain": l.plain }).to_string())
}

/// Chunk `index` of a stored file: its sealed bytes `[start, end)`, whether
/// it is the last, and its nonce (base64).
#[wasm_bindgen]
pub fn cloud_file_v3_chunk_at(total: f64, head_len: u32, chunk: u32, prefix: &[u8], index: f64) -> Result<String, JsError> {
    let l = layout_of(total, head_len, chunk)?;
    let prefix: [u8; v3::PREFIX] = prefix.try_into().map_err(|_| JsError::new("prefix"))?;
    if !(index.is_finite() && index >= 0.0 && (index as u64) < l.chunks) {
        return Err(JsError::new("cloud file chunk index"));
    }
    let i = index as u64;
    let r = l.sealed_range(i);
    Ok(serde_json::json!({ "start": r.start, "end": r.end, "last": l.is_last(i), "nonce": crypto::b64(&v3::nonce(&prefix, i as u32, l.is_last(i))) }).to_string())
}

/// The nonce of chunk `index` as the writer seals it.
#[wasm_bindgen]
pub fn cloud_file_v3_nonce(prefix: &[u8], index: u32, last: bool) -> Result<Vec<u8>, JsError> {
    let prefix: [u8; v3::PREFIX] = prefix.try_into().map_err(|_| JsError::new("prefix"))?;
    Ok(v3::nonce(&prefix, index, last).to_vec())
}

/// The plaintext size shown for a stored `WCv3` file. Display only.
#[wasm_bindgen]
pub fn cloud_file_v3_plain_size(total: f64) -> f64 {
    if total.is_finite() && total >= 0.0 { v3::plain_size(total as u64) as f64 } else { 0.0 }
}

/// The SHA-256 that runs along with a large file's pieces (3835aj, card 10
/// 10.59): the record's and the seal's whole-content hash without the whole
/// file in memory. One value, then it is spent (`sha256_stream_already_finished`).
#[wasm_bindgen]
pub struct Sha256Stream {
    inner: crate::cards::cloud::stream::Sha256Stream,
}

#[wasm_bindgen]
impl Sha256Stream {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Sha256Stream {
        Sha256Stream { inner: Default::default() }
    }

    pub fn update(&mut self, bytes: &[u8]) -> Result<(), JsError> {
        self.inner.update(bytes).map_err(JsError::new)
    }

    #[wasm_bindgen(js_name = digestHex)]
    pub fn digest_hex(&mut self) -> Result<String, JsError> {
        self.inner.digest_hex().map_err(JsError::new)
    }

    #[wasm_bindgen(getter, js_name = bytesRead)]
    pub fn bytes_read(&self) -> f64 {
        self.inner.bytes_read()
    }
}

impl Default for Sha256Stream {
    fn default() -> Self {
        Self::new()
    }
}

