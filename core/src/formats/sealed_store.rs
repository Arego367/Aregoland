//! Media and files sealed at rest under the device's at-rest key (2943 I,
//! from Audit-2912; TS `src/app/lib/media-at-rest.ts`), and the value
//! encoding of the IndexedDB mirror dump (2949be; TS
//! `src/app/lib/native/idb-mirror.ts`).
//!
//! ```text
//! small value (sealBytes / sealText)   { iv (12), data = AES-256-GCM(key, iv, aad = utf8(<aad>), plain) ‖ tag }
//! blob (sealBlob)                      segment 0 | segment 1 | … back to back, each
//!                                      iv (12) | AES-256-GCM(key, iv, aad = utf8("<aad>|<index>|end" or "…|more"), ≤ 4 MiB) ‖ tag (16)
//!                                      "end" marks the last segment; an empty blob is one empty segment.
//! ```
//!
//! Why the AAD: it names WHAT a sealed piece is (`chat-media|<id>`,
//! `pending-file|<id>|meta`, …). A record copied under another id, a segment
//! moved, reordered, or a blob cut after a segment fails to open instead of
//! decrypting into the wrong place.
//!
//! THE KEY. In the browser the at-rest key is a NON-EXTRACTABLE `CryptoKey`
//! (AES-GCM-256, `extractable: false`, kept by structured clone in its own
//! IndexedDB `aregoland-at-rest-key`): script can use it but never read its
//! bytes, so no browser key ever reaches the core. In the core the key is 32
//! raw bytes the platform key store hands out (Android Keystore / Apple
//! Keychain / the desktop's secret store) — device-local, never backed up,
//! never synced, exactly like the browser's. So a record the browser sealed
//! never opens in the core (and the other way round); a device whose key is
//! gone fetches the media again over the normal retrieval path (own cloud,
//! own devices), as the web app does.

use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, Result};

pub const IV_LEN: usize = 12;
pub const TAG_LEN: usize = 16;
/// Plaintext bytes per sealed blob segment (`SEGMENT_BYTES`).
pub const SEGMENT_BYTES: usize = 4 * 1024 * 1024;
/// One full sealed segment: iv, 4 MiB ciphertext, tag.
pub const SEALED_SEGMENT_BYTES: usize = IV_LEN + SEGMENT_BYTES + TAG_LEN;

// ── small values ────────────────────────────────────────────────────────────

/// A sealed small value (`SealedBytes`): IV and ciphertext ‖ tag, kept as
/// two fields of the record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedBytes {
    pub iv: [u8; IV_LEN],
    pub data: Vec<u8>,
}

/// Seals a small value under `aad` with a fresh IV (`sealBytes`).
pub fn seal_bytes(key: &[u8; 32], plain: &[u8], aad: &str) -> Result<SealedBytes> {
    seal_bytes_with(key, plain, aad, &crypto::random::<IV_LEN>()?)
}

/// [`seal_bytes`] with the IV given — for vectors only.
pub fn seal_bytes_with(key: &[u8; 32], plain: &[u8], aad: &str, iv: &[u8; IV_LEN]) -> Result<SealedBytes> {
    Ok(SealedBytes { iv: *iv, data: crypto::aes_gcm_encrypt(key, iv, aad.as_bytes(), plain)? })
}

/// Opens a small value sealed under `aad` (`openBytes`).
pub fn open_bytes(key: &[u8; 32], sealed: &SealedBytes, aad: &str) -> Result<Zeroizing<Vec<u8>>> {
    crypto::aes_gcm_decrypt(key, &sealed.iv, aad.as_bytes(), &sealed.data)
}

/// `sealText`: [`seal_bytes`] over the text's UTF-8.
pub fn seal_text(key: &[u8; 32], text: &str, aad: &str) -> Result<SealedBytes> {
    seal_bytes(key, text.as_bytes(), aad)
}

/// [`seal_text`] with the IV given — for vectors only.
pub fn seal_text_with(key: &[u8; 32], text: &str, aad: &str, iv: &[u8; IV_LEN]) -> Result<SealedBytes> {
    seal_bytes_with(key, text.as_bytes(), aad, iv)
}

/// `openText`. Broken UTF-8 is refused where the app's `TextDecoder` would
/// put U+FFFD — only the key's holder could have sealed such bytes.
pub fn open_text(key: &[u8; 32], sealed: &SealedBytes, aad: &str) -> Result<String> {
    let plain = open_bytes(key, sealed, aad)?;
    String::from_utf8(plain.to_vec()).map_err(|_| CryptoError::Input("sealed text is not UTF-8"))
}

// ── blobs, segment by segment ───────────────────────────────────────────────

fn segment_aad(aad: &str, index: usize, last: bool) -> String {
    format!("{aad}|{index}|{}", if last { "end" } else { "more" })
}

/// Number of segments a plaintext of `len` bytes is sealed in (at least one:
/// an empty blob is one empty segment).
pub fn segment_count(len: usize) -> usize {
    len.div_ceil(SEGMENT_BYTES).max(1)
}

/// Seals segment `index` of a blob — for a caller that streams a file
/// segment by segment and never holds it whole (as the web app does).
pub fn seal_segment(key: &[u8; 32], aad: &str, index: usize, last: bool, plain: &[u8], iv: &[u8; IV_LEN]) -> Result<Vec<u8>> {
    if plain.len() > SEGMENT_BYTES {
        return Err(CryptoError::Input("at-rest segment longer than 4 MiB"));
    }
    let ct = crypto::aes_gcm_encrypt(key, iv, segment_aad(aad, index, last).as_bytes(), plain)?;
    let mut out = Vec::with_capacity(IV_LEN + ct.len());
    out.extend_from_slice(iv);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Opens segment `index` — `piece` is the sealed segment as cut from the
/// blob at multiples of [`SEALED_SEGMENT_BYTES`]; `last` says whether the
/// cut reached the blob's end.
pub fn open_segment(key: &[u8; 32], aad: &str, index: usize, last: bool, piece: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if piece.len() < IV_LEN + TAG_LEN {
        return Err(CryptoError::Input("at-rest segment short"));
    }
    crypto::aes_gcm_decrypt(key, &piece[..IV_LEN], segment_aad(aad, index, last).as_bytes(), &piece[IV_LEN..])
}

/// Seals a whole blob (`sealBlob`), each segment with a fresh IV.
pub fn seal_blob(key: &[u8; 32], plain: &[u8], aad: &str) -> Result<Vec<u8>> {
    let mut ivs = Vec::with_capacity(segment_count(plain.len()));
    for _ in 0..segment_count(plain.len()) {
        ivs.push(crypto::random::<IV_LEN>()?);
    }
    seal_blob_with(key, plain, aad, &ivs)
}

/// [`seal_blob`] with one IV per segment given — for vectors only.
pub fn seal_blob_with(key: &[u8; 32], plain: &[u8], aad: &str, ivs: &[[u8; IV_LEN]]) -> Result<Vec<u8>> {
    let n = segment_count(plain.len());
    if ivs.len() != n {
        return Err(CryptoError::Input("one IV per at-rest segment"));
    }
    let mut out = Vec::with_capacity(plain.len() + n * (IV_LEN + TAG_LEN));
    for (index, iv) in ivs.iter().enumerate() {
        let start = index * SEGMENT_BYTES;
        let end = plain.len().min(start + SEGMENT_BYTES);
        out.extend_from_slice(&seal_segment(key, aad, index, index + 1 == n, &plain[start..end], iv)?);
    }
    Ok(out)
}

/// Opens a whole blob (`openBlob`). Fails if any segment is changed, missing,
/// moved, or the blob is cut or extended.
pub fn open_blob(key: &[u8; 32], sealed: &[u8], aad: &str) -> Result<Zeroizing<Vec<u8>>> {
    // As the app: an empty input is one segment that is too short, and a
    // last cut shorter than iv and tag is refused, not skipped.
    let mut out = Zeroizing::new(Vec::with_capacity(sealed.len()));
    let mut offset = 0;
    let mut index = 0;
    loop {
        let end = sealed.len().min(offset + SEALED_SEGMENT_BYTES);
        let last = end >= sealed.len();
        out.extend_from_slice(&open_segment(key, aad, index, last, &sealed[offset..end])?);
        offset = end;
        index += 1;
        if offset >= sealed.len() {
            return Ok(out);
        }
    }
}

// ── the IndexedDB mirror value encoding ─────────────────────────────────────

/// A value of a mirrored IndexedDB record as the dump sees it: JSON values
/// plus the two byte forms the mirrored stores hold. Native side only: the
/// mirror runs in the native shells (the browser does no dump), and the
/// web app ships no `serde_json`.
#[derive(Debug, Clone, PartialEq)]
pub enum IdbValue {
    Null,
    Bool(bool),
    Number(serde_json::Number),
    String(String),
    /// `ArrayBuffer` → `{"__ab": base64}`.
    ArrayBuffer(Vec<u8>),
    /// `Uint8Array` → `{"__u8": base64}`.
    Uint8Array(Vec<u8>),
    Array(Vec<IdbValue>),
    Object(Vec<(String, IdbValue)>),
}

/// `encodeIdbValue`: the two byte forms tagged, arrays and objects recursively.
pub fn encode_idb_value(v: &IdbValue) -> serde_json::Value {
    use serde_json::{json, Value};
    match v {
        IdbValue::Null => Value::Null,
        IdbValue::Bool(b) => Value::Bool(*b),
        IdbValue::Number(n) => Value::Number(n.clone()),
        IdbValue::String(s) => Value::String(s.clone()),
        IdbValue::ArrayBuffer(b) => json!({ "__ab": crypto::b64(b) }),
        IdbValue::Uint8Array(b) => json!({ "__u8": crypto::b64(b) }),
        IdbValue::Array(a) => Value::Array(a.iter().map(encode_idb_value).collect()),
        IdbValue::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), encode_idb_value(v))).collect()),
    }
}

/// `decodeIdbValue`: an object with exactly one member `__ab` or `__u8` that
/// is a string is the byte form (bad base64 is refused, as `atob` throws);
/// everything else as it is.
pub fn decode_idb_value(v: &serde_json::Value) -> Result<IdbValue> {
    use serde_json::Value;
    Ok(match v {
        Value::Null => IdbValue::Null,
        Value::Bool(b) => IdbValue::Bool(*b),
        Value::Number(n) => IdbValue::Number(n.clone()),
        Value::String(s) => IdbValue::String(s.clone()),
        Value::Array(a) => IdbValue::Array(a.iter().map(decode_idb_value).collect::<Result<_>>()?),
        Value::Object(o) => {
            if o.len() == 1 {
                if let Some(Value::String(s)) = o.get("__ab") {
                    return Ok(IdbValue::ArrayBuffer(crypto::b64_decode(s)?));
                }
                if let Some(Value::String(s)) = o.get("__u8") {
                    return Ok(IdbValue::Uint8Array(crypto::b64_decode(s)?));
                }
            }
            IdbValue::Object(o.iter().map(|(k, v)| Ok((k.clone(), decode_idb_value(v)?))).collect::<Result<_>>()?)
        }
    })
}
