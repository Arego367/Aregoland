//! The live line's attachment buffers (4931u), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the `attachment_start` branch of
//! `registerStartBuffer`, `absorbAttachmentChunk`, `sweepAttachmentBuffers`;
//! 11.20/2944e #2/2950q). Asked as card App part `attachrx`:
//!
//! * **an attachment's head** (`start`): only an `attachment_start` (the
//!   envelope and the inner type) whose head the head reader takes
//!   (`circle::attachment_head::read_head`: id form, wire ids, mime, kind,
//!   1…600 chunks); idle buffers go first, the container's admission is
//!   asked (always, also when the line is full), then a refused sender or a
//!   new head beyond 8 per line is refused; the same attachment again starts
//!   empty;
//! * **a chunk** (`chunk`, `chunkAdd`): only an `attachment_chunk` with data
//!   of at most 16,000 characters; a whole index inside the count whose slot
//!   is still empty is taken and refreshes the idle clock; the last chunk
//!   completes the attachment (filed, then acknowledged);
//! * **idle buffers** (`idle`): no chunk for 5 minutes.
//!
//! The buffers, the admission callback and the attachment handler stay on
//! the web; the core decides from what the web holds.

use serde_json::{json, Value};

use crate::cards::circle::attachment_head::read_head;
use crate::jsv::jv::{lossy, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("attachrx: {why}"))
}

/// 2944e #2: half-received attachments one line may hold open at once.
pub const BUFFERS_PER_ROOM: f64 = 8.0;
/// 2944e #2: a half attachment that got no chunk for this long is dropped (ms).
pub const IDLE_MS: f64 = 5.0 * 60_000.0;
/// One chunk is at most this long (`sendAttachment` sends 14,000; some air).
pub const CHUNK_MAX_CHARS: usize = 16_000;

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

/// `${room}|${id}`.
fn key(room: &Jv, id: Option<&Jv>) -> Jv {
    let mut k = crate::cards::app::gossip::to_str(Some(room));
    k.push(b'|' as u16);
    k.extend(crate::cards::app::gossip::to_str(id));
    Jv::Str(k)
}

fn parsed(a: &Jv) -> Option<Jv> {
    let Some(Jv::Str(text)) = a.get("text") else { return None };
    Jv::parse(&lossy(text))
}

/// What becomes of an attachment's head.
fn start(a: &Jv) -> Value {
    if !a.get("t").is_some_and(|t| t.is_str("attachment_start")) {
        return json!({ "v": "none" });
    }
    let Some(s) = parsed(a).filter(|s| s.get("_t").is_some_and(|t| t.is_str("attachment_start"))) else {
        return json!({ "v": "none" });
    };
    // `parseAttachmentStart(start)` reads the head as `JSON.stringify` gives it.
    let Some(head) = Jv::parse(&s.text()).and_then(|r| read_head(&r)) else { return json!({ "v": "none" }) };
    let room = a.get("room").cloned().unwrap_or(Jv::Null);
    let k = key(&room, head.get("attachmentId")).text();
    let f = a.get("f");
    let fact = |n: &str| f.and_then(|f| f.get(n));
    // Idle buffers go, then the line's count and the container's word.
    let Some(per_room) = num(fact("perRoom")) else {
        return json!({ "need": ["room"], "key": k, "head": head.text() });
    };
    let admitted = fact("admitted").is_some_and(Jv::truthy);
    let has = fact("hasKey").is_some_and(Jv::truthy);
    if !admitted || (!has && per_room >= BUFFERS_PER_ROOM) {
        return json!({ "v": "refuse", "key": k });
    }
    json!({ "v": "open", "key": k, "head": head.text() })
}

/// A chunk's shape: its buffer key, or none.
fn chunk(a: &Jv) -> Value {
    let Some(c) = parsed(a) else { return json!({ "v": "none" }) };
    let fits = match c.get("data") {
        Some(Jv::Str(d)) => d.len() <= CHUNK_MAX_CHARS,
        _ => false,
    };
    if !c.get("_t").is_some_and(|t| t.is_str("attachment_chunk")) || !fits {
        return json!({ "v": "none" });
    }
    let room = a.get("room").cloned().unwrap_or(Jv::Null);
    json!({ "v": "chunk", "key": key(&room, c.get("attachmentId")).text() })
}

/// Whether a chunk is taken, and whether it was the last.
fn chunk_add(a: &Jv) -> Value {
    let total = num(a.get("totalChunks")).unwrap_or(0.0);
    let idx = num(a.get("idx"));
    let ok = idx.is_some_and(|i| i.is_finite() && i.fract() == 0.0 && i >= 0.0 && i < total) && a.get("empty").is_some_and(Jv::truthy);
    if !ok {
        return json!({ "add": false });
    }
    let received = num(a.get("received")).unwrap_or(0.0) + 1.0;
    json!({ "add": true, "received": received, "complete": received >= total })
}

/// `{"attachrx": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "attachment buffer question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "start" => start(&a),
        "chunk" => chunk(&a),
        "chunkAdd" => chunk_add(&a),
        "idle" => json!(num(a.get("now")).unwrap_or(0.0) - num(a.get("lastAt")).unwrap_or(0.0) > IDLE_MS),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
