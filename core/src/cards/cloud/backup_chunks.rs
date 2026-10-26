//! A large backup element in parts (3835bf; TS
//! `src/app/lib/cloud-backup-chunks.ts`; card 10 10.43), on the format in
//! `formats::cloud`.
//!
//! The element is cut into parts; each part is sealed on its own and laid as
//! its own object under the parts' root folder, the manifest last. A sealed
//! head in every part (magic, object id from the manifest's path, number,
//! total) binds it to its element and place. What runs here: the part size
//! and count, the parts' paths, the object id, the head given and checked,
//! the manifest's text and its checks against the path. The encryption, the
//! blob slicing and the parts' bytes stay the web's (CEO 3835w): only the
//! 28-byte head crosses, never a part — a part of up to 64 MiB through the
//! module's memory would grow it for good.
//!
//! Numbers are read the way the web read them (JavaScript's `Number`): the
//! size and count as doubles, a head's number and total through `ToUint32`,
//! `Number.isInteger` for a manifest's counts — `1e300` parts passes there as
//! it did.

use crate::formats::cloud::{self, ChunkManifest, ItemMeta, OBJECT_ID, PART_HEADER_LEN, PART_MAGIC};
use crate::jsv::jv::Jv;
use crate::transport::sync::json::js_num;

use super::index::js_string;

const BINARY_CHUNK_SIZE: f64 = 8.0 * 1024.0 * 1024.0;
const MAX_CHUNK_SIZE: f64 = 64.0 * 1024.0 * 1024.0;
const SOFT_MAX_PARTS: f64 = 200_000.0;

/// `chunkSizeFor`: 8 MiB, doubled (up to 64 MiB) only past 200 000 parts.
pub fn size_for(size: f64) -> f64 {
    let mut cs = BINARY_CHUNK_SIZE;
    while cs < MAX_CHUNK_SIZE && (size / cs).ceil() > SOFT_MAX_PARTS {
        cs *= 2.0;
    }
    cs
}

/// `chunkPartCount`: at least one part, also for 0 bytes.
pub fn part_count(size: f64, chunk_size: f64) -> f64 {
    (size / chunk_size.max(1.0)).ceil().max(1.0)
}

/// `chunkPartKey`; `Err` = the refusal's text.
pub fn part_key(manifest_key: &str, index: u64) -> Result<String, String> {
    cloud::part_key(manifest_key, index).map_err(|_| format!("chunk_manifest_key_expected: {manifest_key}"))
}

/// `chunkPartKeys`: the paths of parts `0..parts` (none asked, none refused).
pub fn part_keys(manifest_key: &str, parts: f64) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut i = 0u64;
    while (i as f64) < parts {
        out.push(part_key(manifest_key, i)?);
        i += 1;
    }
    Ok(out)
}

pub fn object_id(manifest_key: &str) -> [u8; OBJECT_ID] {
    cloud::object_id(manifest_key)
}

/// JavaScript's `ToUint32` (what `DataView.setUint32` writes).
fn to_uint32(n: f64) -> u32 {
    if !n.is_finite() {
        return 0;
    }
    n.trunc().rem_euclid(4_294_967_296.0) as u32
}

/// `encodeChunkPart`'s head: magic, object id, number, total (big-endian).
pub fn head(object_id: &[u8; OBJECT_ID], index: f64, total: f64) -> [u8; PART_HEADER_LEN] {
    let mut out = [0u8; PART_HEADER_LEN];
    out[..4].copy_from_slice(PART_MAGIC);
    out[4..4 + OBJECT_ID].copy_from_slice(object_id);
    out[4 + OBJECT_ID..8 + OBJECT_ID].copy_from_slice(&to_uint32(index).to_be_bytes());
    out[8 + OBJECT_ID..].copy_from_slice(&to_uint32(total).to_be_bytes());
    out
}

/// `decodeChunkPart`'s checks on a part's first bytes (`len` = the whole
/// plaintext's length): is it exactly part `index` of `total` of this object?
/// `Err` = the refusal's text.
pub fn check(object_id: &[u8; OBJECT_ID], index: f64, total: f64, first: &[u8], len: usize) -> Result<(), String> {
    if len < PART_HEADER_LEN || first.len() < PART_HEADER_LEN {
        return Err("chunk_part_too_small".into());
    }
    if &first[..4] != PART_MAGIC {
        return Err("chunk_part_bad_magic".into());
    }
    if &first[4..4 + OBJECT_ID] != object_id {
        return Err("chunk_part_wrong_object".into());
    }
    let n = |at: usize| u32::from_be_bytes(first[at..at + 4].try_into().unwrap());
    let (got_index, got_total) = (n(4 + OBJECT_ID), n(8 + OBJECT_ID));
    if got_index as f64 != index {
        return Err(format!("chunk_part_wrong_index: {got_index} != {}", js_num(index)));
    }
    if got_total as f64 != total {
        return Err(format!("chunk_part_wrong_total: {got_total} != {}", js_num(total)));
    }
    Ok(())
}

/// `JSON.stringify` of the manifest an upload writes.
pub fn manifest_text(meta: ItemMeta, size: u64, chunk_size: u64, parts: u64) -> String {
    ChunkManifest { meta, size, chunk_size, parts }.to_json()
}

/// `Number.isInteger`.
fn integer(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) if n.is_finite() && n.fract() == 0.0 => Some(*n),
        _ => None,
    }
}

/// `Date.parse`, for the forms the app writes (`formats::cloud`); anything
/// else is `NaN`, which never equals — the closed side.
fn time(v: Option<&Jv>) -> Option<i64> {
    match v {
        Some(Jv::Str(s)) => cloud::parse_iso_ms(&String::from_utf16_lossy(s)),
        _ => None,
    }
}

/// `readChunkManifest`'s checks on the opened manifest's text against what
/// the path says; `Ok` = the manifest as it came.
pub fn read_manifest(text: &str, expected: &ItemMeta) -> Result<Jv, String> {
    let m = Jv::parse(text).ok_or_else(|| "chunk_manifest_unreadable".to_string())?;
    // `manifest?.v`: a member only an object carries.
    let field = |k: &str| match &m {
        Jv::Obj(_) => m.get(k),
        _ => None,
    };
    let v = field("v");
    if !matches!(v, Some(Jv::Num(n)) if *n == 1.0) {
        return Err(format!("chunk_manifest_version: {}", js_string(v)));
    }
    if !integer(field("parts")).is_some_and(|p| p >= 1.0) {
        return Err("chunk_manifest_bad_parts".into());
    }
    if !integer(field("size")).is_some_and(|s| s >= 0.0) {
        return Err("chunk_manifest_bad_size".into());
    }
    let is = |k: &str, want: &str| field(k).is_some_and(|x| x.is_str(want));
    if !is("itemId", &expected.item_id) || !is("deviceId", &expected.device_id) {
        return Err("chunk_manifest_wrong_item".into());
    }
    match (time(field("updatedAt")), cloud::parse_iso_ms(&expected.updated_at)) {
        (Some(a), Some(b)) if a == b => Ok(m),
        _ => Err("chunk_manifest_wrong_version".into()),
    }
}
