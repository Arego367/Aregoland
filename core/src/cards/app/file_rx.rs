//! The live line's file transfer rules (4931v), moved into the core from
//! `src/app/lib/p2p-manager.ts` (the `file` branch of `handleFrame`,
//! `takeFileRefusal`, `beginStreamingFile`, `takeStreamingChunk`,
//! `completeStreamingFile`, `isSaneChunkCount`; 802/879/1188/1758/2912w/
//! 2943 G MED 8/I MED 4/3522). Asked as card App part `filerx`:
//!
//! * **what a file frame is** (`frame`): the receiver's `file_resume` — a
//!   refusal for good (a text id and one of `invalid`, `too_large`,
//!   `no_storage`), else a resume point (a whole number from 0) for a waiting
//!   sender; a head with a size (a number from 0) goes the streaming way; a
//!   chunk of a file that streams is the streaming store's; the head and the
//!   chunks of a house chat's medium (7197) are `house` and `houseChunk`; an older
//!   sender's head is buffered only with a whole chunk count of 1…10,000; its
//!   chunks go to the buffer of their kind, and only with text data of at
//!   most one wire chunk (5402: 14,000 characters plus air, the bound of
//!   `attachrx`) — any other data is dropped before it is stored;
//! * **a buffered chunk** (`chunkAdd`): taken into a slot still empty; the
//!   file is whole at exactly its count;
//! * **the message a whole file becomes** (`filed`): an audio by its mime
//!   (`audio/…`) or a `voice.` name, an image by its mime; the text the name
//!   (a streamed file: a name that is not empty) or „Datei", an audio
//!   „Sprachnachricht"; the buffered data as a data URL of its mime; a group
//!   file when it streams by its group id; acknowledged on a pair room only;
//!   a mime that is no text throws, as the web's did;
//! * **a streaming head** (`streamStart`, `resumeReply`, `streamResumed`):
//!   a text id, a finite size, a count that is none or the size's; the reply
//!   with the resume point or the refusal; where a resume stands;
//! * **a streamed chunk** (`streamChunk`): text data and a whole index;
//! * **the refused files** (`refuse`): at most 500, the oldest goes first;
//! * **a file head's announcement** (`head`, 3522, 4931ah): only with a
//!   non-empty text id; group, sender, name and mime only as texts, the size
//!   only as a finite number;
//! * **a buffered chunk's slot** (`slot`, 4931ah): the slot `String(idx)`
//!   names when that is the canonical text of a whole number inside the
//!   count — as an array index reads it (`-0`, `1.0`, `1e0`, `"1"` and `[1]`
//!   name slot 0 or 1; `"01"`, `"-0"`, `"1.0"` none).
//!
//! The buffers, the streaming entries, the chunk store, the resume waiters,
//! the refused files and the handlers stay on the web.

use serde_json::{json, Value};

use crate::cards::app::attach_rx::CHUNK_MAX_CHARS;
use crate::cards::app::gossip::to_str;
use crate::jsv::jv::{lossy, u16s, Jv};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("filerx: {why}"))
}

/// 2912w: the most chunks a buffered (older sender's) file may announce.
pub const MAX_BUFFERED_CHUNKS: f64 = 10_000.0;
/// 2943 (I MED 4): refused files remembered per device.
pub const MAX_REFUSED_FILES: f64 = 500.0;
/// 2943 (I MED 4): the reasons a receiver refuses a file for good.
pub const REFUSALS: [&str; 3] = ["invalid", "too_large", "no_storage"];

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

fn whole(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0
}

/// `isSaneChunkCount(n)`: a whole number 1…10,000.
fn sane_count(v: Option<&Jv>) -> Option<f64> {
    num(v).filter(|n| whole(*n) && *n > 0.0 && *n <= MAX_BUFFERED_CHUNKS)
}

/// `${room}|${id}`.
fn key(room: Option<&Jv>, id: Option<&Jv>) -> String {
    let mut k = to_str(room);
    k.push(b'|' as u16);
    k.extend(to_str(id));
    Jv::Str(k).text()
}

fn is(v: Option<&Jv>, t: &str) -> bool {
    v.is_some_and(|x| x.is_str(t))
}

/// What a file frame is.
fn frame(a: &Jv) -> Value {
    let none = json!({ "v": "none" });
    let Some(Jv::Str(text)) = a.get("text") else { return none };
    let Some(p @ Jv::Obj(_)) = Jv::parse(&lossy(text)) else { return none };
    let t = p.get("_t");
    let room = a.get("room");
    let id = p.get("chunkId");
    if is(t, "file_resume") {
        // 2943 (I MED 4): the receiver refused the file for good.
        if let Some(c @ Jv::Str(s)) = id {
            if !s.is_empty() && REFUSALS.iter().any(|r| is(p.get("refused"), r)) {
                return json!({ "v": "refused", "chunkId": c.text(), "reason": p.get("refused").map(Jv::to_value) });
            }
        }
        let from = num(p.get("fromIdx")).filter(|n| whole(*n) && *n >= 0.0);
        return json!({ "v": "resume", "key": key(room, id), "fromIdx": from });
    }
    // 7197: a medium of a house chat (6.24) has a sink of its own and always streams; an app that does not know these two takes nothing.
    if is(t, "house_file_start") {
        return if num(p.get("size")).is_some_and(|n| n >= 0.0) { json!({ "v": "house" }) } else { none };
    }
    if is(t, "house_file_chunk") {
        return json!({ "v": "houseChunk" });
    }
    let start = is(t, "file_start") || is(t, "group_file_start");
    // 879: a head with a size can resume — its chunks go to the disk store.
    if start && num(p.get("size")).is_some_and(|n| n >= 0.0) {
        return json!({ "v": "stream" });
    }
    let chunk = is(t, "file_chunk") || is(t, "group_file_chunk");
    if chunk {
        match a.get("f").and_then(|f| f.get("streaming")) {
            None => return json!({ "need": ["streaming"], "key": key(room, id) }),
            Some(s) if s.truthy() => return json!({ "v": "streamChunk" }),
            _ => {}
        }
    }
    let group = is(t, "group_file_start") || is(t, "group_file_chunk");
    if start {
        // 2943 (G MED 8) / 2912w: the peer's count is bounded before a buffer of that size is laid.
        return match sane_count(p.get("totalChunks")) {
            Some(n) => json!({ "v": "start", "group": group, "key": key(room, id), "totalChunks": n }),
            None => none,
        };
    }
    if chunk {
        // 5402: a buffered chunk joins into the file's data URL as text — only text data of one wire chunk.
        if !buffered_data(p.get("data")) {
            return none;
        }
        return json!({ "v": "chunk", "group": group, "key": key(room, id) });
    }
    none
}

/// 5402: a buffered chunk's data — text of at most one wire chunk (UTF-16 units).
fn buffered_data(d: Option<&Jv>) -> bool {
    matches!(d, Some(Jv::Str(s)) if s.len() <= CHUNK_MAX_CHARS)
}

/// `/^voice\./i.test(String(name ?? ''))`.
fn voice_name(name: Option<&Jv>) -> bool {
    let s = match name {
        None | Some(Jv::Null) => Vec::new(),
        n => to_str(n),
    };
    s.len() >= 6 && s[..5].iter().zip(u16s("voice")).all(|(&c, w)| c < 0x80 && (c as u8).to_ascii_lowercase() as u16 == w) && s[5] == b'.' as u16
}

fn starts(v: Option<&Jv>, p: &str) -> bool {
    match v {
        Some(Jv::Str(s)) => s.starts_with(&u16s(p)),
        _ => false,
    }
}

/// The message a whole file becomes.
pub(crate) fn filed(a: &Jv) -> Value {
    let mime = a.get("fileMime");
    // `fileMime?.startsWith(…)`: a mime that is no text throws.
    if mime.is_some_and(|m| !matches!(m, Jv::Null | Jv::Str(_))) {
        return json!({ "throws": true });
    }
    let name = a.get("fileName");
    let stream = a.get("stream").is_some_and(Jv::truthy);
    let audio = starts(mime, "audio/") || voice_name(name);
    let text = if audio {
        Jv::s("Sprachnachricht")
    } else if stream {
        name.filter(|n| n.truthy()).cloned().unwrap_or_else(|| Jv::s("Datei"))
    } else {
        name.filter(|n| !matches!(n, Jv::Null)).cloned().unwrap_or_else(|| Jv::s("Datei"))
    };
    let kind = if starts(mime, "image/") { "image" } else if audio { "audio" } else { "file" };
    let mut prefix = u16s("data:");
    prefix.extend(to_str(mime));
    prefix.extend(u16s(";base64,"));
    let pair = a.get("room").and_then(Jv::as_str).is_some_and(|r| r.contains(&(b':' as u16)));
    json!({
        "text": text.text(), "type": kind, "dataPrefix": Jv::Str(prefix).text(), "ack": pair,
        "group": a.get("groupId").is_some_and(Jv::truthy),
    })
}

/// A streaming head's checks.
fn stream_start(a: &Jv) -> Value {
    if !matches!(a.get("chunkId"), Some(Jv::Str(_))) || !num(a.get("size")).is_some_and(f64::is_finite) {
        return json!({ "v": "none" });
    }
    // `chunkCountForSize(size)` is the chunk store's; asked as a fact.
    let Some(expected) = num(a.get("f").and_then(|f| f.get("expected"))) else {
        return json!({ "need": ["expected"] });
    };
    // 2912w: the announced count must match the announced size.
    match a.get("totalChunks") {
        Some(Jv::Num(n)) if *n == expected => {}
        None => {}
        _ => return json!({ "v": "none" }),
    }
    json!({ "v": "open", "totalChunks": expected })
}

/// The receiver's reply to a streaming head.
fn resume_reply(a: &Jv) -> Value {
    let mut o = Jv::obj();
    o.set("_t", Jv::s("file_resume"));
    o.set("chunkId", a.get("chunkId").cloned().unwrap_or(Jv::Null));
    match a.get("refused") {
        // Refused for good: point -1 (an older sender ignores it and times out).
        Some(r) => {
            o.set("fromIdx", Jv::Num(-1.0));
            o.set("refused", r.clone());
        }
        None => o.set("fromIdx", a.get("fromIdx").cloned().unwrap_or(Jv::Num(0.0))),
    }
    json!(Jv::Obj(o).text())
}

/// 3522: what a file head announces (`announceFileStart`), or none.
fn head(a: &Jv) -> Value {
    let h = a.get("head");
    let get = |k: &str| h.and_then(|h| match h {
        Jv::Obj(_) => h.get(k),
        _ => None,
    });
    let Some(id @ Jv::Str(s)) = get("chunkId") else { return json!({ "v": "none" }) };
    if s.is_empty() {
        return json!({ "v": "none" });
    }
    let mut o = Jv::obj();
    o.set("chunkId", id.clone());
    for k in ["groupId", "senderDeviceId", "fileName", "fileMime"] {
        if let Some(v @ Jv::Str(_)) = get(k) {
            o.set(k, v.clone());
        }
    }
    if let Some(n @ Jv::Num(x)) = get("size") {
        if x.is_finite() {
            o.set("size", n.clone());
        }
    }
    json!({ "v": "start", "info": Jv::Obj(o).text() })
}

/// The slot a buffered chunk's index names, as `chunks[idx]` reads it.
fn slot(a: &Jv) -> Value {
    let len = num(a.get("length")).unwrap_or(0.0);
    // `ToPropertyKey(idx)`: the index's text; an array slot only for the canonical text of a whole number.
    let key = String::from_utf16_lossy(&to_str(a.get("idx")));
    let slot = key.parse::<u64>().ok().filter(|i| i.to_string() == key && (*i as f64) < len);
    json!({ "slot": slot })
}

/// `{"filerx": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "file transfer question").map_err(bad)?;
    let a = args(&mut m)?;
    m.done().map_err(bad)?;
    Ok(match q.as_str() {
        "frame" => frame(&a),
        "chunkAdd" => {
            if !a.get("empty").is_some_and(Jv::truthy) {
                return Ok(json!({ "add": false }));
            }
            let received = num(a.get("received")).unwrap_or(0.0) + 1.0;
            json!({ "add": true, "received": received, "complete": Some(received) == num(a.get("totalChunks")) })
        }
        "filed" => filed(&a),
        "streamStart" => stream_start(&a),
        "resumeReply" => resume_reply(&a),
        "streamResumed" => {
            let from = num(a.get("fromIdx")).unwrap_or(0.0);
            let total = num(a.get("totalChunks")).unwrap_or(0.0);
            json!({ "progress": if from > 0.0 { json!(from.min(total)) } else { Value::Null }, "complete": from >= total })
        }
        "streamChunk" => {
            let idx = num(a.get("idx")).filter(|n| whole(*n));
            let take = a.get("dataIsText").is_some_and(Jv::truthy) && idx.is_some();
            let total = num(a.get("totalChunks")).unwrap_or(0.0);
            json!({ "take": take, "progress": idx.map(|i| (i + 1.0).min(total)) })
        }
        "head" => head(&a),
        "slot" => slot(&a),
        "refuse" => json!({ "evictOldest": num(a.get("size")).unwrap_or(0.0) >= MAX_REFUSED_FILES && !a.get("has").is_some_and(Jv::truthy) }),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
