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
use crate::formats::nest_rest;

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


// ── a picked medium without its embedded metadata (5988bv) ──────────────────

/// `formats::media_clean`: one file on its way through the cleaning. The web
/// reads what `next` asks for and joins what it answers.
#[wasm_bindgen]
pub struct MediaCleaner {
    inner: crate::formats::media_clean::MediaCleaner,
    made: Vec<Vec<u8>>,
}

#[wasm_bindgen]
impl MediaCleaner {
    #[wasm_bindgen(constructor)]
    pub fn new(size: f64) -> MediaCleaner {
        MediaCleaner { inner: crate::formats::media_clean::MediaCleaner::new(size.max(0.0) as u64), made: Vec::new() }
    }

    /// First without bytes, then with those just asked for. As JSON:
    /// `{"read": [from, to]}`, `{"asIs": true}`, `{"refused": "<why>"}` or
    /// `{"parts": […]}` — a range `[from, to]` of the file, `{"zeros": n}` or
    /// `{"made": n}` (`piece(n)`).
    pub fn next(&mut self, bytes: Option<Vec<u8>>) -> String {
        use crate::formats::media_clean::{Part, Step};
        let v = match self.inner.next(bytes) {
            Step::Read(from, to) => serde_json::json!({ "read": [from, to] }),
            Step::AsIs => serde_json::json!({ "asIs": true }),
            Step::Refused(why) => serde_json::json!({ "refused": why }),
            Step::Done(parts) => {
                let made = &mut self.made;
                let list: Vec<serde_json::Value> = parts
                    .into_iter()
                    .map(|p| match p {
                        Part::Range(from, to) => serde_json::json!([from, to]),
                        Part::Zeros(n) => serde_json::json!({ "zeros": n }),
                        Part::Made(b) => {
                            made.push(b);
                            serde_json::json!({ "made": made.len() - 1 })
                        }
                    })
                    .collect();
                serde_json::json!({ "parts": list })
            }
        };
        v.to_string()
    }

    /// The bytes of a made piece; it is handed over once.
    pub fn piece(&mut self, n: usize) -> Vec<u8> {
        self.made.get_mut(n).map(std::mem::take).unwrap_or_default()
    }
}

// ── content sealed at rest in the Nest (4307, `formats::nest_rest`) ─────────
// The keys never reach the Nest. Bulk AES of the pieces stays WebCrypto on
// `nest_rest_piece_nonce` / `nest_rest_piece_aad` (CEO 3835w); the rest here.

fn rest_err(e: crate::crypto::CryptoError) -> JsError {
    JsError::new(&e.to_string())
}

/// `{"rest", "meta", "addr"}`, each the 32 raw bytes in base64 — from a
/// Nest's rest secret R (64 hex, 4307p), never from the account secret.
#[wasm_bindgen]
pub fn nest_rest_keys(rest_secret: &str) -> Result<String, JsError> {
    let k = nest_rest::rest_keys(rest_secret).map_err(rest_err)?;
    let b = |x: &[u8; 32]| crate::crypto::b64(x);
    Ok(serde_json::json!({ "rest": b(&k.rest), "meta": b(&k.meta), "addr": b(&k.addr), "sync": b(&k.sync), "tag": b(&k.tag) }).to_string())
}

/// 4307j: the tag of a pot's name in the Nest's sync store.
#[wasm_bindgen]
pub fn nest_rest_sync_pot(tag_key: &[u8], pot: &str) -> Result<String, JsError> {
    Ok(nest_rest::sync_pot_tag(&*key32(tag_key)?, pot))
}

/// 4307j: the tag of an entry's id inside its pot.
#[wasm_bindgen]
pub fn nest_rest_sync_id(tag_key: &[u8], pot: &str, id: &str) -> Result<String, JsError> {
    Ok(nest_rest::sync_id_tag(&*key32(tag_key)?, pot, id))
}

/// 4307j: one sync entry sealed for its row on the Nest.
#[wasm_bindgen]
pub fn nest_rest_sync_seal(sync_key: &[u8], pot_field: &str, id_field: &str, json: &str) -> Result<String, JsError> {
    nest_rest::seal_sync(&*key32(sync_key)?, pot_field, id_field, json).map_err(rest_err)
}

/// 4307j: opens a sealed sync entry of its row; `undefined` when it does not open.
#[wasm_bindgen]
pub fn nest_rest_sync_open(sync_key: &[u8], pot_field: &str, id_field: &str, sealed: &str) -> Option<String> {
    nest_rest::open_sync(&*key32(sync_key).ok()?, pot_field, id_field, sealed).ok()
}

/// The Nest address of a content (its plain SHA-256 hex).
#[wasm_bindgen]
pub fn nest_rest_address(addr_key: &[u8], plain_hash: &str) -> Result<String, JsError> {
    nest_rest::address(&*key32(addr_key)?, plain_hash).map_err(rest_err)
}

/// The 32 raw bytes of one content's piece key.
#[wasm_bindgen]
pub fn nest_rest_object_key(rest_key: &[u8], plain_hash: &str) -> Result<Vec<u8>, JsError> {
    Ok(nest_rest::object_key(&*key32(rest_key)?, plain_hash).map_err(rest_err)?.to_vec())
}

/// Plain bytes per piece.
#[wasm_bindgen]
pub fn nest_rest_piece() -> f64 {
    nest_rest::REST_PIECE as f64
}

/// The nonce of piece `index`.
#[wasm_bindgen]
pub fn nest_rest_piece_nonce(index: u32) -> Vec<u8> {
    nest_rest::piece_nonce(index as u64).to_vec()
}

/// The AAD of piece `index` (`last` on the final one).
#[wasm_bindgen]
pub fn nest_rest_piece_aad(index: u32, last: bool) -> Vec<u8> {
    nest_rest::piece_aad(index as u64, last)
}

fn whole(n: f64) -> Result<u64, JsError> {
    if n.is_finite() && n >= 0.0 && n.fract() == 0.0 && n <= 9_007_199_254_740_991.0 {
        Ok(n as u64)
    } else {
        Err(JsError::new("format: a size is a whole number from 0"))
    }
}

/// How many pieces a content of `plain_len` bytes has.
#[wasm_bindgen]
pub fn nest_rest_piece_count(plain_len: f64) -> Result<f64, JsError> {
    Ok(nest_rest::piece_count(whole(plain_len)?) as f64)
}

/// The sealed size of a content of `plain_len` bytes.
#[wasm_bindgen]
pub fn nest_rest_sealed_len(plain_len: f64) -> Result<f64, JsError> {
    Ok(nest_rest::sealed_len(whole(plain_len)?) as f64)
}

/// The plain size behind a sealed size; -1 when none seals to it.
#[wasm_bindgen]
pub fn nest_rest_plain_len(sealed_len: f64) -> f64 {
    whole(sealed_len).ok().and_then(nest_rest::plain_len_of).map_or(-1.0, |n| n as f64)
}

/// Piece `index` of a content: `{"plainOffset","plainLen","sealedOffset","sealedLen","last"}`, or null.
#[wasm_bindgen]
pub fn nest_rest_piece_at(plain_len: f64, index: u32) -> Result<String, JsError> {
    Ok(match nest_rest::piece_at(whole(plain_len)?, index as u64) {
        Some((po, pl, so, sl, last)) => serde_json::json!({ "plainOffset": po, "plainLen": pl, "sealedOffset": so, "sealedLen": sl, "last": last }).to_string(),
        None => "null".into(),
    })
}

/// Does a plain piece of `plain_len` bytes fit its place (only the last may be shorter)?
#[wasm_bindgen]
pub fn nest_rest_piece_fits(plain_len: f64, last: bool) -> bool {
    whole(plain_len).is_ok_and(|n| nest_rest::piece_fits(n, last))
}

/// Can `sealed_len` sealed bytes be one piece?
#[wasm_bindgen]
pub fn nest_rest_sealed_piece_fits(sealed_len: f64) -> bool {
    whole(sealed_len).is_ok_and(nest_rest::sealed_piece_fits)
}

/// The pieces covering a plain range: `[first, last]`, or null.
#[wasm_bindgen]
pub fn nest_rest_pieces_for_range(plain_len: f64, offset: f64, len: f64) -> Result<String, JsError> {
    Ok(match nest_rest::pieces_for_range(whole(plain_len)?, whole(offset)?, whole(len)?) {
        Some((a, b)) => serde_json::json!([a, b]).to_string(),
        None => "null".into(),
    })
}

/// Seals a metadata JSON (fresh nonce, the core's AES — it is small).
#[wasm_bindgen]
pub fn nest_rest_seal_meta(meta_key: &[u8], json: &str) -> Result<String, JsError> {
    nest_rest::seal_meta(&*key32(meta_key)?, json).map_err(rest_err)
}

/// Opens a sealed meta; null when it does not open.
#[wasm_bindgen]
pub fn nest_rest_open_meta(meta_key: &[u8], sealed: &str) -> Option<String> {
    nest_rest::open_meta(&*key32(meta_key).ok()?, sealed).ok()
}

/// The folder id the Nest keeps.
#[wasm_bindgen]
pub fn nest_rest_folder_id(addr_key: &[u8], folder: &str) -> Result<String, JsError> {
    Ok(nest_rest::folder_id(&*key32(addr_key)?, folder))
}

/// The entry id of a path inside a folder.
#[wasm_bindgen]
pub fn nest_rest_entry_id(addr_key: &[u8], folder: &str, path: &str) -> Result<String, JsError> {
    Ok(nest_rest::entry_id(&*key32(addr_key)?, folder, path))
}

/// A fresh rest secret R (64 hex) for a Nest that holds none yet.
#[wasm_bindgen]
pub fn nest_rest_new_secret() -> Result<String, JsError> {
    nest_rest::new_rest_secret().map_err(rest_err)
}

/// Which account secret a wrap is under (`kid`).
#[wasm_bindgen]
pub fn nest_rest_wrap_kid(account_secret: &str) -> Result<String, JsError> {
    nest_rest::wrap_kid(account_secret).map_err(rest_err)
}

/// R wrapped under an account secret: `{"kid", "wrapped"}`.
#[wasm_bindgen]
pub fn nest_rest_wrap(account_secret: &str, rest_secret: &str) -> Result<String, JsError> {
    let (kid, wrapped) = nest_rest::wrap_rest_secret(account_secret, rest_secret).map_err(rest_err)?;
    Ok(serde_json::json!({ "kid": kid, "wrapped": wrapped }).to_string())
}

/// Opens a wrap with an account secret: R, or `undefined` when it does not open.
#[wasm_bindgen]
pub fn nest_rest_unwrap(account_secret: &str, kid: &str, wrapped: &str) -> Option<String> {
    nest_rest::unwrap_rest_secret(account_secret, kid, wrapped).ok()
}

/// Does the Nest's proof show it holds exactly these sealed bytes?
#[wasm_bindgen]
pub fn nest_rest_held_matches(auth_token: &str, addr: &str, ct_hash: &str, nonce: &str, proof: &str) -> bool {
    nest_rest::held_proof_matches(auth_token, addr, ct_hash, nonce, proof)
}
