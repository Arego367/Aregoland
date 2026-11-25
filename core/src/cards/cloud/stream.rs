//! Large-file streaming (N2, 3835aj, card 10 10.59) — part `streamRules` and
//! the streaming SHA-256 of the cards module's byte face, from the web app's
//! `space-download-stream.ts` and `sha256-stream.ts`. Vectors:
//! `large-stream.json`.
//!
//! A large house download is read, opened and handed to a player piece by
//! piece (the chunked WCv3 of 10.37); its whole-content hash is still the one
//! SHA-256 over all bytes the record and the house's seal name. The core holds
//! that hash as it runs along (`Sha256Stream`, the byte face hands it the
//! pieces) and the rules of the player's byte ranges: which `Range` header is
//! read how, which pieces cover a range, what the service worker's and the
//! native shell's answers carry. The pieces themselves, their cache and the
//! two answer lines stay on the web.

use crate::jsv::jv::{lossy, Jv};
use sha2::{Digest, Sha256};

/// One answer carries at most this much (`MAX_RANGE_SPAN_BYTES`).
pub const MAX_RANGE_SPAN_BYTES: f64 = 8.0 * 1024.0 * 1024.0;
/// Up to this a native ask without a range goes whole (`NATIVE_FULL_MAX_BYTES`).
pub const NATIVE_FULL_MAX_BYTES: f64 = 64.0 * 1024.0 * 1024.0;
/// So many opened pieces lie in a stream's cache at most (4 × 8 MiB).
pub const MAX_CACHED_CHUNKS: f64 = 4.0;

/// SHA-256 that runs along with the pieces; one value, then it is spent.
pub struct Sha256Stream {
    hasher: Option<Sha256>,
    total: f64,
}

impl Default for Sha256Stream {
    fn default() -> Self {
        Sha256Stream { hasher: Some(Sha256::new()), total: 0.0 }
    }
}

impl Sha256Stream {
    pub fn update(&mut self, bytes: &[u8]) -> Result<(), &'static str> {
        let h = self.hasher.as_mut().ok_or("sha256_stream_already_finished")?;
        h.update(bytes);
        self.total += bytes.len() as f64;
        Ok(())
    }

    /// The value as lower-case hex; a second call (or a later update) is refused.
    pub fn digest_hex(&mut self) -> Result<String, &'static str> {
        let h = self.hasher.take().ok_or("sha256_stream_already_finished")?;
        Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
    }

    pub fn bytes_read(&self) -> f64 {
        self.total
    }
}

/// A read `Range` header.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Range {
    /// No usable range: the whole file goes as a stream.
    None,
    /// Outside the file: 416.
    Unsatisfiable,
    Span { start: f64, end: f64 },
}

/// `String.prototype.trim`'s white space and line terminators.
fn js_space(c: u16) -> bool {
    matches!(c, 0x09..=0x0d | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}

fn digits(s: &[u16]) -> bool {
    s.iter().all(|&c| (b'0' as u16..=b'9' as u16).contains(&c))
}

/// `Number` of a run of ASCII digits ('' is 0).
fn number(s: &[u16]) -> f64 {
    if s.is_empty() {
        return 0.0;
    }
    lossy(s).parse::<f64>().unwrap_or(f64::NAN)
}

/// `parseRangeHeader`: only `bytes=<from>-<to>`, `bytes=<from>-`, `bytes=-<last>`.
pub fn parse_range(header: Option<&Jv>, size: f64) -> Range {
    let Some(Jv::Str(h)) = header.filter(|h| h.truthy()) else { return Range::None };
    let a = h.iter().position(|&c| !js_space(c)).unwrap_or(h.len());
    let b = h.iter().rposition(|&c| !js_space(c)).map_or(a, |i| i + 1);
    let t = &h[a..b.max(a)];
    let prefix: Vec<u16> = "bytes=".encode_utf16().collect();
    if !t.starts_with(&prefix) {
        return Range::None;
    }
    let rest = &t[prefix.len()..];
    let Some(dash) = rest.iter().position(|&c| c == b'-' as u16) else { return Range::None };
    let (raw_start, raw_end) = (&rest[..dash], &rest[dash + 1..]);
    if !digits(raw_start) || !digits(raw_end) {
        return Range::None;
    }
    if raw_start.is_empty() && raw_end.is_empty() {
        return Range::None;
    }
    let (start, end);
    if raw_start.is_empty() {
        // `bytes=-500`: the last 500 bytes.
        let tail = number(raw_end);
        if !tail.is_finite() || tail <= 0.0 {
            return Range::Unsatisfiable;
        }
        start = (size - tail).max(0.0);
        end = size - 1.0;
    } else {
        start = number(raw_start);
        end = if raw_end.is_empty() { size - 1.0 } else { number(raw_end) };
    }
    if !start.is_finite() || !end.is_finite() {
        return Range::None;
    }
    if start >= size || start < 0.0 || end < start {
        return Range::Unsatisfiable;
    }
    Range::Span { start, end: end.min(size - 1.0) }
}

/// `chunksForRange`: (piece, first byte in it, last byte in it) covering an inclusive range.
pub fn chunks_for_range(start: f64, end: f64, chunk: f64, size: f64) -> Vec<(f64, f64, f64)> {
    let mut out = Vec::new();
    if chunk <= 0.0 || size <= 0.0 {
        return out;
    }
    let first = start.min(size - 1.0).max(0.0);
    let last = end.min(size - 1.0).max(first);
    let (first_chunk, last_chunk) = ((first / chunk).floor(), (last / chunk).floor());
    let mut index = first_chunk;
    while index <= last_chunk {
        let chunk_start = index * chunk;
        let chunk_end = (chunk_start + chunk).min(size) - 1.0;
        out.push((index, first.max(chunk_start) - chunk_start, last.min(chunk_end) - chunk_start));
        index += 1.0;
    }
    out
}

/// One span from `start` toward `end`.
pub fn span_end(start: f64, end: f64) -> f64 {
    end.min(start + MAX_RANGE_SPAN_BYTES - 1.0)
}

/// The service worker's head answer: (status, range start, range end, span end); 416 outside the file.
pub fn head_plan(header: Option<&Jv>, size: f64) -> Option<(f64, f64, f64, f64)> {
    let (status, start, end) = match parse_range(header, size) {
        Range::Unsatisfiable => return None,
        Range::None => (200.0, 0.0, (size - 1.0).max(0.0)),
        Range::Span { start, end } => (206.0, start, end),
    };
    Some((status, start, end, span_end(start, end)))
}

/// The native answer: (status, start, end) — a small file without a range whole, else one span; 416 outside.
pub fn native_plan(header: Option<&Jv>, size: f64) -> Option<(f64, f64, f64)> {
    let parsed = parse_range(header, size);
    let (start, wanted_end) = match parsed {
        Range::Unsatisfiable => return None,
        Range::None => (0.0, (size - 1.0).max(0.0)),
        Range::Span { start, end } => (start, end),
    };
    let whole = parsed == Range::None && size <= NATIVE_FULL_MAX_BYTES;
    let end = if whole { wanted_end } else { wanted_end.min(start + MAX_RANGE_SPAN_BYTES - 1.0) };
    Some((if whole { 200.0 } else { 206.0 }, start, end))
}

// ── the view-model interface ────────────────────────────────────────────────

use super::Obj;
use crate::viewmodel::CoreError;
use serde_json::Value;

fn bad(e: String) -> CoreError {
    CoreError::Format(e)
}

fn n(m: &mut Obj, k: &str) -> Result<f64, CoreError> {
    match m.value(k) {
        Some(Jv::Num(x)) => Ok(x),
        _ => Err(bad(format!("cloud streamRules: `{k}` is no number"))),
    }
}

fn header(m: &mut Obj) -> Result<Option<Jv>, CoreError> {
    match m.opt_string("header").map_err(bad)? {
        None => Ok(None),
        Some(t) => Jv::parse(&t).map(Some).ok_or_else(|| bad("cloud streamRules: `header` is no JSON".into())),
    }
}

/// An object with its members in this order, as JSON text (the web's literal order).
fn obj(members: &[(&str, f64)]) -> Value {
    let mut o = Jv::obj();
    for (k, v) in members {
        o.set(*k, Jv::Num(*v));
    }
    Value::String(Jv::Obj(o).text())
}

pub(super) fn query(q: &str, m: &mut Obj) -> Result<Value, CoreError> {
    Ok(match q {
        // 5201i: the stream's limits (no web copy).
        "limits" => obj(&[("maxCachedChunks", MAX_CACHED_CHUNKS), ("maxRangeSpanBytes", MAX_RANGE_SPAN_BYTES), ("nativeFullMaxBytes", NATIVE_FULL_MAX_BYTES)]),
        "range" => {
            let h = header(m)?;
            match parse_range(h.as_ref(), n(m, "size")?) {
                Range::None => Value::String("null".into()),
                Range::Unsatisfiable => Value::String("\"unsatisfiable\"".into()),
                Range::Span { start, end } => obj(&[("start", start), ("end", end)]),
            }
        }
        "chunks" => {
            let (s, e, c, z) = (n(m, "start")?, n(m, "end")?, n(m, "chunkBytes")?, n(m, "size")?);
            let list = chunks_for_range(s, e, c, z)
                .into_iter()
                .map(|(i, f, t)| {
                    let mut o = Jv::obj();
                    o.set("index", Jv::Num(i));
                    o.set("from", Jv::Num(f));
                    o.set("to", Jv::Num(t));
                    Jv::Obj(o)
                })
                .collect();
            Value::String(Jv::Arr(list).text())
        }
        "headPlan" => {
            let h = header(m)?;
            match head_plan(h.as_ref(), n(m, "size")?) {
                None => obj(&[("status", 416.0)]),
                Some((st, a, b, e)) => obj(&[("status", st), ("rangeStart", a), ("rangeEnd", b), ("spanEnd", e)]),
            }
        }
        "nativePlan" => {
            let h = header(m)?;
            match native_plan(h.as_ref(), n(m, "size")?) {
                None => obj(&[("status", 416.0)]),
                Some((st, a, b)) => obj(&[("status", st), ("start", a), ("end", b)]),
            }
        }
        "spanEnd" => crate::jsv::jv::num_value(span_end(n(m, "start")?, n(m, "end")?)),
        other => return Err(bad(format!("cloud streamRules question: unknown variant `{other}`"))),
    })
}
