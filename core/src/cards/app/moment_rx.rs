//! The live line's moment buffers (4931i), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the `moment_start` branch of
//! `registerStartBuffer`, `absorbMomentChunk`, `momentResumeFrom`,
//! `sweepMomentBuffers`; 1490l/1490af/1490bd/1490be/1758l/3005x/4220i).
//! Asked as card App part `momentrx` (5988d: also `receive`, the receive
//! bound of a moment's medium, and `numbers`, its stall times and small-version cap):
//!
//! * **a moment's head** (`start`): only a `moment_start` with an id and a
//!   whole chunk count (no ceiling — moment media has no size limit, the
//!   buffer is sparse); its kind (video, audio, else photo); a small version
//!   is taken by itself while it announces no more than the small bound (the
//!   size a head stands for: the sender's figure only where the chunk count
//!   agrees, else the count's — 4931al),
//!   anything else is decided by the receive bound (asked as a fact) and,
//!   refused, held with its kind, size, cause and send id instead of
//!   buffered; idle buffers go first, then a new head beyond 8 per line is
//!   refused (no receipt, the sender sends again); the same original again
//!   (same count, kind and size, original form on both) keeps the chunks
//!   that came, anything else starts empty;
//! * **a chunk** (`chunk`, `chunkAdd`): a chunk longer than the moment chunk
//!   drops its buffer; a whole index inside the count, not there yet, is
//!   taken and refreshes the idle clock; progress is reported once per whole
//!   percent (not for a small version); the last chunk completes the moment
//!   (`postField`: the medium's field — a small version is an image);
//! * **where a broken transfer resumes** (`resumeFrom`, 4220i): the first
//!   chunk not here of a half original, else 0;
//! * **idle buffers** (`idle`): no chunk for 5 minutes;
//! * **the size a head stands for** (`headBytes`, 4931al): asked by itself too.
//!
//! The buffers, their chunk maps, the sweep timer, the receive bound's
//! decision and the moment handler stay on the web; the core decides from
//! what the web holds.

use serde_json::{json, Value};

use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("momentrx: {why}"))
}

/// 3005x: half-received moments one line may hold open at once.
pub const BUFFERS_PER_ROOM: f64 = 8.0;
/// 3005x: a half moment that got no chunk for this long is dropped (ms).
pub const IDLE_MS: f64 = 5.0 * 60_000.0;
/// 3005x: the sweep's beat (ms).
pub const SWEEP_MS: f64 = 60_000.0;
/// 3005x: the length of one moment chunk (base64 characters).
pub const CHUNK_CHARS: usize = 14_000;
/// 1490be: the most a small version may announce and still be taken by itself.
pub const SMALL_MAX_BYTES: f64 = 2.0 * 1024.0 * 1024.0;

/// 3892: an asked medium without a byte for this long is asked again.
pub const STALL_MS: f64 = 45_000.0;
/// 3892: how often the receiver looks for an asked medium whose bytes stopped.
pub const STALL_ROUND_MS: f64 = 15_000.0;

/// A number as the web hands it: the infinite and `NaN` cross by name.
fn wide(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => *n,
        Some(v @ Jv::Str(_)) if v.is_str("Infinity") => f64::INFINITY,
        Some(v @ Jv::Str(_)) if v.is_str("-Infinity") => f64::NEG_INFINITY,
        _ => f64::NAN,
    }
}

/// 1490af/3347w/3613 (5988d): take a moment's medium in, or why not
/// (`take`, `size`, `cellular`). Asked → taken. Above the device's value it
/// waits; a photo under „Immer fragen" (a value of 0 or less) counts against
/// the default instead. A video on mobile data waits, also below the value —
/// except under „Nie fragen" (an infinite value) and with videos on mobile
/// data switched on.
pub fn receive(a: &Jv) -> &'static str {
    if a.get("asked").is_some_and(Jv::truthy) {
        return "take";
    }
    let kind = |k: &str| a.get("kind").is_some_and(|v| v.is_str(k));
    let flag = |k: &str| a.get(k).is_some_and(Jv::truthy);
    let limit = wide(a.get("limit"));
    let bytes = wide(a.get("bytes"));
    let bound = if kind("photo") && limit <= 0.0 { super::auto_policy::AUTO_FETCH_DEFAULT_BYTES } else { limit };
    if bound <= 0.0 || bytes > bound {
        return "size";
    }
    if kind("video") && limit != f64::INFINITY && !flag("videoOnCellular") && flag("cellular") {
        return "cellular";
    }
    "take"
}

fn args(m: &mut Members) -> Result<Jv, CoreError> {
    let a = m.string("a").map_err(bad)?;
    match Jv::parse(&a) {
        Some(v @ Jv::Obj(_)) => Ok(v),
        _ => Err(bad("the arguments are no object".into())),
    }
}

fn num(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `Number.isSafeInteger(n)`.
fn safe_int(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0
}

/// `isChunkCount(n)`: a safe whole number above 0.
fn chunk_count(v: Option<&Jv>) -> Option<f64> {
    num(v).filter(|n| safe_int(*n) && *n > 0.0)
}

fn key(room: &Jv, id: &Jv) -> Jv {
    let mut k = crate::cards::app::gossip::to_str(Some(room));
    k.push(b'|' as u16);
    k.extend(crate::cards::app::gossip::to_str(Some(id)));
    Jv::Str(k)
}

fn kind_of(v: Option<&Jv>) -> &'static str {
    match v {
        Some(k) if k.is_str("video") => "video",
        Some(k) if k.is_str("audio") => "audio",
        _ => "photo",
    }
}

/// 1490af/4931al: the size a head stands for. The sender's own figure is used
/// only where the chunk count agrees with it — a safe whole number between
/// the count's lower bound (all chunks but the last full, less 1 KiB of air)
/// and its upper one; otherwise the count itself is the size (its upper
/// bound). A head cannot claim to be small and then bring many chunks.
pub fn head_bytes(total: f64, media: Option<&Jv>) -> f64 {
    let raw = CHUNK_CHARS as f64 * 3.0 / 4.0;
    let upper = (total * CHUNK_CHARS as f64 * 3.0 / 4.0).ceil();
    let lower = (((total - 1.0) * raw).floor() - 1_024.0).max(0.0);
    match num(media) {
        Some(m) if safe_int(m) && m >= lower && m <= upper => m,
        _ => upper,
    }
}

/// What becomes of a moment's head.
fn start(a: &Jv) -> Value {
    // The envelope and the inner type both name a moment's head.
    if !a.get("t").is_some_and(|t| t.is_str("moment_start")) {
        return json!({ "v": "none" });
    }
    let Some(Jv::Str(text)) = a.get("text") else { return json!({ "v": "none" }) };
    let Some(s) = Jv::parse(&lossy(text)) else { return json!({ "v": "none" }) };
    let id = s.get("momentId").cloned().unwrap_or(Jv::Null);
    let Some(total) = chunk_count(s.get("totalChunks")).filter(|_| s.get("_t").is_some_and(|t| t.is_str("moment_start")) && id.truthy()) else {
        return json!({ "v": "none" });
    };
    let room = a.get("room").cloned().unwrap_or(Jv::Null);
    let k = key(&room, &id);
    let kind = kind_of(s.get("mediaKind"));
    let f = a.get("f");
    let fact = |n: &str| f.and_then(|f| f.get(n));
    // 4931al: the size a head stands for (`momentHeadBytes`, 1490af).
    let bytes = head_bytes(total, s.get("mediaBytes"));
    let small = s.get("mediaForm").is_some_and(|m| m.is_str("small")) && bytes <= SMALL_MAX_BYTES;
    if !small && a.get("hasAdmit").is_some_and(Jv::truthy) {
        match fact("verdict") {
            None => return json!({ "need": ["verdict"], "momentId": id.text(), "kind": kind, "bytes": bytes }),
            Some(v) if !v.is_str("take") => {
                let mut held = Jv::obj();
                held.set("kind", Jv::s(kind));
                held.set("bytes", Jv::Num(bytes));
                held.set("cause", v.clone());
                if let Some(send @ Jv::Str(_)) = s.get("sendId") {
                    held.set("sendId", send.clone());
                }
                return json!({ "v": "hold", "key": k.text(), "held": Jv::Obj(held).text() });
            }
            _ => {}
        }
    }
    // Taken: the held entry goes, idle buffers go, then the line's cap.
    let Some(per_room) = num(fact("perRoom")) else { return json!({ "need": ["room"], "key": k.text() }) };
    let has = fact("hasKey").is_some_and(Jv::truthy);
    if !has && per_room >= BUFFERS_PER_ROOM {
        return json!({ "v": "refuse", "key": k.text() });
    }
    let media_bytes = num(s.get("mediaBytes")).filter(|n| safe_int(*n));
    // 4220i: the same original again keeps what came.
    let before = fact("before").filter(|b| !matches!(b, Jv::Null));
    let resumed = before.is_some_and(|b| {
        !small
            && !b.get("small").is_some_and(Jv::truthy)
            && media_bytes.is_some()
            && num(b.get("totalChunks")) == Some(total)
            && b.get("mediaKind").is_some_and(|m| m.is_str(kind))
            && num(b.get("mediaBytes")) == media_bytes
    });
    let original = match num(s.get("originalBytes")) {
        Some(n) if safe_int(n) && n >= 0.0 => n,
        _ => 0.0,
    };
    let ob = s.get("_ob").filter(|o| o.truthy()).map(Jv::text);
    json!({
        "v": "open", "key": k.text(), "kind": kind, "totalChunks": total, "resumed": resumed,
        "mediaBytes": media_bytes, "small": if small { json!({ "originalBytes": original }) } else { Value::Null },
        "ob": ob, "moment": s.get("moment").map(Jv::text), "sweepMs": SWEEP_MS,
    })
}

/// A chunk's shape: its buffer key, index and whether it is too long.
fn chunk(a: &Jv) -> Value {
    let Some(Jv::Str(text)) = a.get("text") else { return json!({ "v": "none" }) };
    let Some(c) = Jv::parse(&lossy(text)) else { return json!({ "v": "none" }) };
    if !c.get("_t").is_some_and(|t| t.is_str("moment_chunk")) {
        return json!({ "v": "none" });
    }
    let room = a.get("room").cloned().unwrap_or(Jv::Null);
    let id = c.get("momentId").cloned().unwrap_or(Jv::Null);
    let data = match c.get("data") {
        Some(Jv::Str(d)) => Some(d.len()),
        _ => None,
    };
    json!({ "v": "chunk", "key": key(&room, &id).text(), "dataLen": data, "tooLong": data.is_some_and(|n| n > CHUNK_CHARS) })
}

/// Whether a chunk is taken, and what it reports.
fn chunk_add(a: &Jv) -> Value {
    let total = num(a.get("totalChunks")).unwrap_or(0.0);
    let idx = num(a.get("idx"));
    let ok = idx.is_some_and(|i| i.is_finite() && i.fract() == 0.0 && i >= 0.0 && i < total) && !a.get("has").is_some_and(Jv::truthy);
    if !ok {
        return json!({ "add": false });
    }
    let received = num(a.get("received")).unwrap_or(0.0) + 1.0;
    let pct = |r: f64| ((r * 100.0) / total).floor();
    let progress = !a.get("small").is_some_and(Jv::truthy) && pct(received) != pct(received - 1.0);
    json!({ "add": true, "received": received, "progress": progress, "complete": received >= total })
}

/// `{"momentrx": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "moment buffer question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "start" => start(&a),
        "chunk" => chunk(&a),
        "chunkAdd" => chunk_add(&a),
        "postField" => json!(if a.get("small").is_some_and(Jv::truthy) { "photo" } else { kind_of(a.get("kind")) }),
        "resumeFrom" => {
            let total = num(a.get("totalChunks")).unwrap_or(0.0);
            if a.get("small").is_some_and(Jv::truthy) || !a.get("hasBytes").is_some_and(Jv::truthy) {
                return Ok(json!(0));
            }
            let have: std::collections::HashSet<i64> = match a.get("have") {
                Some(Jv::Arr(l)) => l.iter().filter_map(|x| num(Some(x))).map(|n| n as i64).collect(),
                _ => Default::default(),
            };
            let mut i = 0.0;
            while i < total && have.contains(&(i as i64)) {
                i += 1.0;
            }
            json!(if i < total { i } else { 0.0 })
        }
        "headBytes" => json!(head_bytes(num(a.get("totalChunks")).unwrap_or(0.0), a.get("mediaBytes"))),
        "idle" => json!(num(a.get("now")).unwrap_or(0.0) - num(a.get("lastAt")).unwrap_or(0.0) > IDLE_MS),
        // 5988d: the receive bound and the moment media's numbers.
        "receive" => json!(receive(&a)),
        "numbers" => json!({ "stallMs": STALL_MS, "stallRoundMs": STALL_ROUND_MS, "smallMaxBytes": SMALL_MAX_BYTES }),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
