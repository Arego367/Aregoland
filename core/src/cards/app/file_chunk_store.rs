//! What the incoming file store decides about a transfer (4933f), moved into
//! the core from `src/app/lib/file-chunk-store.ts` (1858, 2943 I MED 4).
//! Asked as card App part `chunkstore`:
//!
//! * **plausible** (`plausible`): the announced size and wire-chunk count
//!   belong together — a safe whole size of at least 0 and exactly
//!   `ceil(size / 10 500)` chunks; anything else (text, a fraction, a missing
//!   value) is not.
//! * **chunk count** (`count`): how many 14 000-character wire chunks a file of
//!   this size has.
//! * **admission** (`admit`): an implausible announcement is refused as
//!   `invalid`, one above 4 GiB as `too_large`, before the store is opened.
//! * **resume point** (`resume`): a stored transfer under the same id counts
//!   only when size, chunk count, name and type are strictly the same; then its
//!   stored parts stay (`partCount`), else it is dropped. The answer names the
//!   bytes still to come (`roomFor`) and the first chunk wanted (`nextIdx`).
//! * **room** (`room`): no room is a refusal (`no_storage`); an engine that
//!   cannot say is trusted only up to 256 MiB.
//! * **a chunk** (`chunk`): broken when its index is no whole number inside the
//!   file or its length is not the one its place needs; a chunk already taken
//!   is a double, a later one waits — at most 512 wait, one more breaks the
//!   transfer — and the next one is taken.
//! * **stored bytes** (`stored`): what the stored parts of a transfer of the
//!   expected size hold.
//! * **eviction** (`evictOrder`, `partBytes`): parts of transfers that are not
//!   running go coldest first; a part holds 400 chunks, the last the rest.
//! * **stale** (`stale`): a transfer untouched for more than seven days.
//! * **finish** (`finishParts`, `finishSize`; 5988c): a finished transfer
//!   counts only when every stored part was read back and the assembled file
//!   has its announced size.
//! * **sweep** (`sweepTakes`; 5988c, 870p): a started transfer goes only when
//!   nobody wants it any more, it is not running and it is stale; an
//!   unreadable age keeps it.
//! * **eviction's cut** (`evictNext`, `evictDrop`; 5988c, 870p): stop once
//!   enough is free, cut parts from the back while some are left, drop a
//!   transfer left with none. Numbers compare as JavaScript's do.
//!
//! The bytes, IndexedDB, the reorder buffer and the storage estimate stay on
//! the web; the core only decides.

use serde_json::{json, Map, Value};

use crate::jsv::jv::num_value;
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Raw bytes per wire chunk (14 000 base64 characters).
pub const WIRE_CHUNK_RAW: f64 = 10_500.0;
/// Wire chunks per stored part.
pub const PART_CHUNKS: f64 = 400.0;
/// The largest incoming file (4 GiB).
pub const MAX_INCOMING_FILE_BYTES: f64 = 4.0 * 1024.0 * 1024.0 * 1024.0;
/// Without a storage estimate, files up to this size are still taken (256 MiB).
pub const NO_ESTIMATE_MAX_BYTES: f64 = 256.0 * 1024.0 * 1024.0;
/// Chunks that may wait for their predecessor.
pub const REORDER_WINDOW: f64 = 512.0;
/// Started transfers older than this are swept (seven days).
pub const STALE_MS: f64 = 7.0 * 24.0 * 60.0 * 60.0 * 1000.0;

const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("chunkstore: {why}"))
}

/// A JSON number, `None` for anything else (text, `null`, missing).
fn number(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// `Number.isSafeInteger`.
fn safe_integer(v: Option<&Value>) -> Option<f64> {
    number(v).filter(|n| n.is_finite() && n.fract() == 0.0 && n.abs() <= MAX_SAFE)
}

/// `isPlausibleIncoming`.
pub fn plausible(size: Option<&Value>, total_chunks: Option<&Value>) -> bool {
    match (safe_integer(size), safe_integer(total_chunks)) {
        (Some(size), Some(total)) => size >= 0.0 && total == (size / WIRE_CHUNK_RAW).ceil(),
        _ => false,
    }
}

/// Why an announcement is refused before the store is opened, if it is.
pub fn admit(size: Option<&Value>, total_chunks: Option<&Value>) -> Option<&'static str> {
    if !plausible(size, total_chunks) {
        return Some("invalid");
    }
    if number(size).unwrap_or(0.0) > MAX_INCOMING_FILE_BYTES {
        return Some("too_large");
    }
    None
}

/// JavaScript's `===` between two members (absent is `undefined`).
fn strictly_same(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::Bool(x)), Some(Value::Bool(y))) => x == y,
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        (Some(Value::String(x)), Some(Value::String(y))) => x == y,
        _ => false,
    }
}

/// The resume point of an admitted transfer over what is stored under its id.
pub struct Resume {
    pub drop: bool,
    pub part_count: f64,
    pub room_for: f64,
    pub next_idx: f64,
}

pub fn resume(meta: &Map<String, Value>, prev: Option<&Map<String, Value>>) -> Result<Resume, CoreError> {
    let size = number(meta.get("size")).ok_or_else(|| bad("`meta.size` is no number".into()))?;
    let total = number(meta.get("totalChunks")).ok_or_else(|| bad("`meta.totalChunks` is no number".into()))?;
    let fits = prev.is_some_and(|p| {
        ["size", "totalChunks", "fileName", "fileMime"].iter().all(|k| strictly_same(p.get(*k), meta.get(*k)))
    });
    let part_count = match prev {
        Some(p) if fits => number(p.get("partCount")).ok_or_else(|| bad("`prev.partCount` is no number".into()))?,
        _ => 0.0,
    };
    let already = (part_count * PART_CHUNKS * WIRE_CHUNK_RAW).min(size);
    Ok(Resume { drop: prev.is_some() && !fits, part_count, room_for: size - already, next_idx: (part_count * PART_CHUNKS).min(total) })
}

/// Is there room enough to take it? `room` is the engine's say, `None` when it cannot.
pub fn room(size: f64, room: Option<bool>) -> bool {
    match room {
        Some(r) => r,
        None => size <= NO_ESTIMATE_MAX_BYTES,
    }
}

/// What happens to one incoming wire chunk of a running transfer.
pub fn chunk(idx: Option<&Value>, len: f64, size: f64, total: f64, next: f64, waiting: f64) -> &'static str {
    let Some(idx) = number(idx).filter(|n| n.is_finite() && n.fract() == 0.0) else { return "broken" };
    if idx < 0.0 || idx >= total {
        return "broken";
    }
    let expected = WIRE_CHUNK_RAW.min(size - idx * WIRE_CHUNK_RAW);
    if len != expected {
        return "broken";
    }
    if idx < next {
        return "dup";
    }
    if idx > next {
        return if waiting >= REORDER_WINDOW { "broken" } else { "wait" };
    }
    "take"
}

/// The bytes the stored parts of a transfer hold, 0 when it is another one.
pub fn stored(size: f64, part_count: f64, expected: Option<&Value>) -> f64 {
    if !strictly_same(Some(&json!(size)), expected) {
        return 0.0;
    }
    (part_count * PART_CHUNKS * WIRE_CHUNK_RAW).min(size)
}

/// The bytes part `part` of a transfer of `size` bytes holds.
pub fn part_bytes(part: f64, size: f64) -> f64 {
    (PART_CHUNKS * WIRE_CHUNK_RAW).min((size - part * PART_CHUNKS * WIRE_CHUNK_RAW).max(0.0))
}

fn updated_at(m: &Map<String, Value>) -> Result<f64, CoreError> {
    match m.get("updatedAt") {
        None | Some(Value::Null) => Ok(0.0),
        Some(v) => v.as_f64().ok_or_else(|| bad("`updatedAt` is no number".into())),
    }
}

fn arguments(v: &Value, what: &str) -> Result<(String, Map<String, Value>), CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "chunkstore question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments of {what}: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    Ok((q, a))
}

fn num(a: &Map<String, Value>, k: &str) -> Result<f64, CoreError> {
    number(a.get(k)).ok_or_else(|| bad(format!("`{k}` is no number")))
}

/// A number as JavaScript reads it after JSON (`NaN` crossed as `null`).
fn loose(a: &Map<String, Value>, k: &str) -> f64 {
    number(a.get(k)).unwrap_or(f64::NAN)
}

fn object<'a>(a: &'a Map<String, Value>, k: &str) -> Result<Option<&'a Map<String, Value>>, CoreError> {
    match a.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(o)) => Ok(Some(o)),
        Some(_) => Err(bad(format!("`{k}` is no object"))),
    }
}

pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, a) = arguments(v, "a chunk store question")?;
    match q.as_str() {
        "plausible" => Ok(json!(plausible(a.get("size"), a.get("totalChunks")))),
        "count" => Ok(num_value((num(&a, "size")? / WIRE_CHUNK_RAW).ceil())),
        "admit" => Ok(admit(a.get("size"), a.get("totalChunks")).map_or(Value::Null, |r| json!(r))),
        "resume" => {
            let meta = object(&a, "meta")?.ok_or_else(|| bad("`meta` is missing".into()))?;
            let r = resume(meta, object(&a, "prev")?)?;
            Ok(json!({
                "drop": r.drop,
                "partCount": num_value(r.part_count),
                "roomFor": num_value(r.room_for),
                "nextIdx": num_value(r.next_idx),
            }))
        }
        "room" => {
            let r = match a.get("room") {
                None | Some(Value::Null) => None,
                Some(Value::Bool(b)) => Some(*b),
                Some(_) => return Err(bad("`room` is no flag".into())),
            };
            Ok(json!(room(num(&a, "size")?, r)))
        }
        "chunk" => Ok(json!(chunk(
            a.get("idx"),
            num(&a, "len")?,
            num(&a, "size")?,
            num(&a, "totalChunks")?,
            num(&a, "next")?,
            num(&a, "waiting")?,
        ))),
        "stored" => Ok(num_value(match object(&a, "meta")? {
            None => 0.0,
            Some(m) => stored(num(m, "size")?, num(m, "partCount")?, a.get("expected")),
        })),
        "partBytes" => Ok(num_value(part_bytes(num(&a, "part")?, num(&a, "size")?))),
        "evictOrder" => {
            let Some(Value::Array(rows)) = a.get("metas") else { return Err(bad("`metas` is no list".into())) };
            let mut out: Vec<(f64, Value)> = Vec::new();
            for r in rows {
                let Value::Object(m) = r else { return Err(bad("a meta is no object".into())) };
                let tid = m.get("tid").cloned().unwrap_or(Value::Null);
                let parts = num(m, "partCount")?;
                let live = matches!(m.get("live"), Some(Value::Bool(true)));
                if parts > 0.0 && !live {
                    out.push((updated_at(m)?, tid));
                }
            }
            // coldest first; equal ages keep their order, as JavaScript's sort does.
            out.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap_or(std::cmp::Ordering::Equal));
            Ok(Value::Array(out.into_iter().map(|(_, t)| t).collect()))
        }
        "stale" => Ok(json!(num(&a, "now")? - updated_at(&a)? > STALE_MS)),
        "finishParts" => Ok(json!(loose(&a, "have") == loose(&a, "partCount"))),
        "finishSize" => Ok(json!(loose(&a, "blobSize") == loose(&a, "size"))),
        "sweepTakes" => {
            let flag = |k: &str| matches!(a.get(k), Some(Value::Bool(true)));
            if flag("wanted") || flag("live") {
                return Ok(json!(false));
            }
            Ok(json!(match (num(&a, "now"), updated_at(&a)) {
                (Ok(now), Ok(at)) => now - at > STALE_MS,
                _ => false,
            }))
        }
        "evictNext" => {
            let (to_free, freed, parts) = (loose(&a, "toFree"), loose(&a, "freed"), loose(&a, "parts"));
            Ok(json!(if freed >= to_free {
                "stop"
            } else if parts > 0.0 && freed < to_free {
                "cut"
            } else {
                "end"
            }))
        }
        "evictDrop" => Ok(json!(loose(&a, "parts") == 0.0)),
        other => Err(bad(format!("no question `{other}`"))),
    }
}
