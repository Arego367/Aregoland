//! House cloud, slice e (card 6 6.141 part 8e, 4015e): the pieces of a
//! download entry — the rules of `space-download-chunks.ts` (1215a).
//!
//! * **When an entry is cut** (`chunkBytesFor`): an open entry only above
//!   1 GiB — up to there it stays ONE object, which its public link needs; a
//!   bound one from its first full piece of 8 MiB. Anything that is no
//!   positive finite size is not cut.
//! * **How many pieces** (at least one), **where each lies** (`<key>.c<i>`,
//!   a name suffix, so no folder is made per piece) and **the room they take**
//!   (every piece costs its 48-byte head and the SFv1 envelope on top).
//! * **The head of a piece** (`SDC1`, number, count, length, the SHA-256 of
//!   its plain bytes — 48 bytes, big-endian, numbers as JavaScript's `>>> 0`
//!   makes them) and **the checks on reading one back**, in this order: too
//!   small, the magic, the number, the count, the length the record demands;
//!   after the body is opened the length again and the checksum.
//!
//! The hashing and the AES of a bound piece stay on the web (a piece is 8 MiB);
//! this answers what the head says and whether a body that came out fits it.
//! The range rules of the stream are card 10's (`cloud/stream.rs`, 3835aj).

use super::js;
use super::roles::{tpl, Run, Stop, S};
use crate::cards::cooking::jsx::Lit;
use crate::cards::people::js as pjs;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::wire::Members;
use base64::Engine;

pub const OPS: [&str; 8] = ["chunkBytesFor", "chunkCountFor", "chunkStorageKey", "storedSizeFor", "chunkHeader", "chunkHeaderCheck", "chunkBodyCheck", "downloadLimits"];

/// Plain bytes per piece — the transfer engine's piece (A13).
pub const DOWNLOAD_CHUNK_BYTES: f64 = 8.0 * 1024.0 * 1024.0;
/// Up to here an open entry stays one object (its public link hangs on it).
pub const OPEN_SINGLE_MAX_BYTES: f64 = 1024.0 * 1024.0 * 1024.0;
/// From here an open entry tells beforehand what it costs (1215c, P14): it goes as ONE object.
pub const OPEN_SINGLE_WARN_BYTES: f64 = 256.0 * 1024.0 * 1024.0;
/// The head: magic(4), number(4), count(4), length(4), SHA-256(32).
pub const CHUNK_HEADER_BYTES: usize = 48;
/// What a piece costs beyond its plain bytes: the head, the SFv1 magic, IV and GCM tag.
pub const CHUNK_OVERHEAD_BYTES: f64 = (CHUNK_HEADER_BYTES + 4 + 12 + 16) as f64;
const MAGIC: [u8; 4] = *b"SDC1";

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

/// `chunkBytesFor(access, sizeBytes)`: `0` = one object.
fn chunk_bytes_for(access: Option<&Jv>, size: Option<&Jv>) -> f64 {
    let Some(Jv::Num(n)) = size else { return 0.0 };
    if !n.is_finite() || *n <= 0.0 {
        return 0.0;
    }
    let bound = matches!(access, Some(Jv::Str(t)) if *t == u16s("bound"));
    let limit = if bound { DOWNLOAD_CHUNK_BYTES } else { OPEN_SINGLE_MAX_BYTES };
    if *n > limit { DOWNLOAD_CHUNK_BYTES } else { 0.0 }
}

/// `storedSizeFor(sizeBytes, chunkBytes)`.
fn stored_size(size: Option<&Jv>, chunk: Option<&Jv>) -> f64 {
    pjs::number(size) + super::download_records::chunk_count(size, chunk) * CHUNK_OVERHEAD_BYTES
}

/// `v >>> 0`.
fn uint32(v: Option<&Jv>) -> u32 {
    let n = pjs::number(v);
    if !n.is_finite() {
        return 0;
    }
    (n.trunc().rem_euclid(4_294_967_296.0)) as u32
}

fn hex_bytes(v: Option<&Jv>) -> Option<Vec<u8>> {
    let Some(Jv::Str(t)) = v else { return None };
    let s = crate::jsv::jv::lossy(t);
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

/// The 48-byte head of a piece (`buildHeader`), as base64.
fn header(index: Option<&Jv>, count: Option<&Jv>, length: Option<&Jv>, hash: Option<&Jv>) -> S<Jv> {
    let Some(hash) = hex_bytes(hash).filter(|h| h.len() == 32) else { return Err(Stop::Err(super::bad("chunkHeader: `hash` is no SHA-256 in hex".into()))) };
    let mut head = Vec::with_capacity(CHUNK_HEADER_BYTES);
    head.extend_from_slice(&MAGIC);
    for v in [index, count, length] {
        head.extend_from_slice(&uint32(v).to_be_bytes());
    }
    head.extend_from_slice(&hash);
    Ok(Jv::Str(u16s(&b64().encode(head))))
}

fn reason(r: &str) -> Jv {
    let mut o = Lit::new();
    o.set("reason", Some(Jv::Str(u16s(r))));
    o.done()
}

/// The checks on the head of a piece read back (`readChunkFrame` up to the
/// body): `{reason}` or `{length}`.
fn header_check(head: Option<&Jv>, frame_len: Option<&Jv>, index: Option<&Jv>, count: Option<&Jv>, expected: Option<&Jv>) -> S<Jv> {
    if pjs::number(frame_len) < CHUNK_HEADER_BYTES as f64 {
        return Ok(reason("too_small"));
    }
    let bytes = match head {
        Some(Jv::Str(t)) => b64().decode(crate::jsv::jv::lossy(t)).map_err(|_| Stop::Err(super::bad("chunkHeaderCheck: `head` is no base64".into())))?,
        _ => return Err(Stop::Err(super::bad("chunkHeaderCheck: no `head`".into()))),
    };
    if bytes.len() < CHUNK_HEADER_BYTES {
        return Err(Stop::Err(super::bad("chunkHeaderCheck: the head is shorter than the frame says".into())));
    }
    if bytes[..4] != MAGIC {
        return Ok(reason("bad_magic"));
    }
    let word = |off: usize| f64::from(u32::from_be_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]]));
    let is = |v: Option<&Jv>, n: f64| matches!(v, Some(Jv::Num(x)) if *x == n);
    if !is(index, word(4)) {
        return Ok(reason("wrong_index"));
    }
    if !is(count, word(8)) {
        return Ok(reason("wrong_count"));
    }
    let length = word(12);
    if expected.is_some() && !is(expected, length) {
        return Ok(reason("wrong_length"));
    }
    let mut o = Lit::new();
    o.set("length", Some(Jv::Num(length)));
    Ok(o.done())
}

/// The checks on the opened body: its length against the head, its checksum.
fn body_check(length: Option<&Jv>, plain_len: Option<&Jv>, want: Option<&Jv>, got: Option<&Jv>) -> Jv {
    if pjs::number(plain_len) != pjs::number(length) {
        return reason("wrong_length");
    }
    match (hex_bytes(want), hex_bytes(got)) {
        (Some(w), Some(g)) if w == g && w.len() == 32 => Jv::Null,
        _ => reason("hash_mismatch"),
    }
}

pub(super) fn run(_r: &mut Run, op: &str, m: &mut Members) -> S<Option<Jv>> {
    let mut a = |k: &str| js::arg(m, k);
    Ok(Some(match op {
        "chunkBytesFor" => {
            let (acc, size) = (a("access")?, a("sizeBytes")?);
            Jv::Num(chunk_bytes_for(acc.as_ref(), size.as_ref()))
        }
        "chunkCountFor" => {
            let (size, cb) = (a("sizeBytes")?, a("chunkBytes")?);
            Jv::Num(super::download_records::chunk_count(size.as_ref(), cb.as_ref()))
        }
        "chunkStorageKey" => {
            let (base, i) = (a("baseKey")?, a("index")?);
            let mut out = tpl(base.as_ref());
            out.extend(u16s(".c"));
            out.extend(tpl(i.as_ref()));
            Jv::Str(out)
        }
        // 5201i: the limits the web shows and cuts by (no web copy).
        "downloadLimits" => {
            let mut o = crate::cards::cooking::jsx::Lit::new();
            o.set("chunkBytes", Some(Jv::Num(DOWNLOAD_CHUNK_BYTES)));
            o.set("openSingleMaxBytes", Some(Jv::Num(OPEN_SINGLE_MAX_BYTES)));
            o.set("openSingleWarnBytes", Some(Jv::Num(OPEN_SINGLE_WARN_BYTES)));
            o.set("chunkHeaderBytes", Some(Jv::Num(CHUNK_HEADER_BYTES as f64)));
            o.set("chunkOverheadBytes", Some(Jv::Num(CHUNK_OVERHEAD_BYTES)));
            o.done()
        }
        "storedSizeFor" => {
            let (size, cb) = (a("sizeBytes")?, a("chunkBytes")?);
            Jv::Num(stored_size(size.as_ref(), cb.as_ref()))
        }
        "chunkHeader" => {
            let (i, c, l, h) = (a("index")?, a("count")?, a("length")?, a("hash")?);
            header(i.as_ref(), c.as_ref(), l.as_ref(), h.as_ref())?
        }
        "chunkHeaderCheck" => {
            let (h, fl, i, c, e) = (a("head")?, a("frameLength")?, a("index")?, a("count")?, a("expectedLength")?);
            header_check(h.as_ref(), fl.as_ref(), i.as_ref(), c.as_ref(), e.as_ref())?
        }
        "chunkBodyCheck" => {
            let (l, pl, w, g) = (a("length")?, a("plainLength")?, a("want")?, a("got")?);
            body_check(l.as_ref(), pl.as_ref(), w.as_ref(), g.as_ref())
        }
        _ => return Err(super::unknown("roles", op).into()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_wrap_as_javascript_does() {
        assert_eq!(uint32(Some(&Jv::Num(-1.0))), u32::MAX);
        assert_eq!(uint32(Some(&Jv::Num(1.5))), 1);
        assert_eq!(uint32(Some(&Jv::Num(f64::NAN))), 0);
        assert_eq!(uint32(Some(&Jv::Num(4_294_967_296.0))), 0);
    }

    #[test]
    fn an_open_entry_stays_whole_up_to_a_gibibyte() {
        let open = Jv::Str(u16s("open"));
        let bound = Jv::Str(u16s("bound"));
        assert_eq!(chunk_bytes_for(Some(&open), Some(&Jv::Num(OPEN_SINGLE_MAX_BYTES))), 0.0);
        assert_eq!(chunk_bytes_for(Some(&open), Some(&Jv::Num(OPEN_SINGLE_MAX_BYTES + 1.0))), DOWNLOAD_CHUNK_BYTES);
        assert_eq!(chunk_bytes_for(Some(&bound), Some(&Jv::Num(DOWNLOAD_CHUNK_BYTES + 1.0))), DOWNLOAD_CHUNK_BYTES);
    }
}
