//! The files on their way into a chat (4933d), moved into the core from
//! `src/app/lib/incoming-transfers.ts` (3522, card 0.1.111). Asked as card App
//! part `incoming`:
//!
//! * **the kind a file head announces** (`kind`): `image/…` an image,
//!   `audio/…` or a name starting `voice.` (any ASCII case) a voice note,
//!   `video/…` a video, everything else a file — as the finished message;
//! * **the numbers** (`numbers`): 20 s without a piece until the bubble says
//!   „Angehalten" (the designer's value), the screen hears of progress at most
//!   every 250 ms;
//! * **stalled** (`stalled`): 20 s or more since the last piece;
//! * **how much arrived** (`bytes`, `percent`): the size scaled by the pieces,
//!   rounded (none without a size; the whole size without pieces), the whole
//!   percent capped at 100 (100 without pieces);
//! * **a piece never runs back** (`progress`): the larger of what stood and
//!   what came, never above the pieces of the file;
//! * **a second head keeps the furthest point** (`startReceived`): the
//!   largest of the new head's, the same line's and the other device's count;
//! * **one bubble per file** (`head`, 5988e): a head for a file that already
//!   stands under another line of the same chat (the same file from another
//!   of the sender's devices) takes that bubble's place — the first such in
//!   the list's order; the bubble keeps its place in the order: the same
//!   line's, else the other device's, else a new one at the end;
//! * **the bubble's text** (`label`): which text the bar carries — running or
//!   stopped, in bytes with a size, else in percent — with its numbers; the
//!   words and the byte format stay on the web.
//!
//! Numbers cross as JavaScript's `String(n)`, read back with `Number(text)`,
//! and follow JavaScript's `Math.round`, `Math.min` and `Math.max`. The list of
//! transfers, its order and the screen's listeners stay on the web, in memory.

use serde_json::{json, Map, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Seconds without a new piece until the bubble says „Angehalten" (designer's value).
pub const TRANSFER_STALL_MS: f64 = 20_000.0;
/// How often the screen hears about progress at most.
pub const NOTIFY_GAP_MS: f64 = 250.0;

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("incoming: {why}"))
}

/// `Number(text)`.
fn number(text: &str) -> f64 {
    crate::js::js_number(&Value::String(text.to_string()))
}

/// `String(n)` (`-0` reads "0", as JavaScript writes it).
fn num_text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.into()
    } else {
        crate::js::js_num(n)
    }
}

/// `Math.round`: halves towards +∞, `-0` for what rounds to zero from below.
pub(super) fn js_round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// `Math.max(a, b)`: NaN wins, +0 over -0.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_positive() { a } else { b }
    } else if a > b {
        a
    } else {
        b
    }
}

/// `Math.min(a, b)`: NaN wins, -0 over +0.
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() { a } else { b }
    } else if a < b {
        a
    } else {
        b
    }
}

/// `transferKind`.
pub fn transfer_kind(mime: Option<&str>, name: Option<&str>) -> &'static str {
    let mime = mime.unwrap_or("");
    let name = name.unwrap_or("").as_bytes();
    if mime.starts_with("image/") {
        "image"
    } else if mime.starts_with("audio/") || (name.len() >= 6 && name[..6].eq_ignore_ascii_case(b"voice.")) {
        "voice"
    } else if mime.starts_with("video/") {
        "video"
    } else {
        "file"
    }
}

/// `isTransferStalled`.
pub fn is_stalled(last_at: f64, now: f64) -> bool {
    now - last_at >= TRANSFER_STALL_MS
}

/// `transferredBytes`: `None` without a size.
pub fn transferred_bytes(size: Option<f64>, received: f64, total_chunks: f64) -> Option<f64> {
    let size = size?;
    if total_chunks <= 0.0 {
        return Some(size);
    }
    Some(js_round((size * received) / total_chunks))
}

/// `transferPercent`.
pub fn transfer_percent(received: f64, total_chunks: f64) -> f64 {
    if total_chunks <= 0.0 {
        return 100.0;
    }
    js_min(100.0, js_round((received / total_chunks) * 100.0))
}

/// `progressTransfer`'s new count.
pub fn progress(had: f64, received: f64, total_chunks: f64) -> f64 {
    js_min(total_chunks, js_max(had, received))
}

/// `startTransfer`'s count: `received ?? 0`, `had?.received ?? 0`, `same?.received ?? 0`.
pub fn start_received(received: Option<f64>, had: Option<f64>, same: Option<f64>) -> f64 {
    js_max(js_max(received.unwrap_or(0.0), had.unwrap_or(0.0)), same.unwrap_or(0.0))
}

/// `startTransfer`'s merge (5988e): the index of the first entry of `others`
/// (`[lineKey, chatRoomId, msgId]`, in the list's order) that is the same
/// file under another line, and whose place in the order the head keeps —
/// `had` (the same line's), `same` (that entry's) or `new`.
pub fn head(line: &str, room: &str, msg: &str, had: bool, others: &[(String, String, String)]) -> (Option<usize>, &'static str) {
    let same = others.iter().position(|(l, r, m)| r == room && m == msg && l != line);
    let keep = if had {
        "had"
    } else if same.is_some() {
        "same"
    } else {
        "new"
    };
    (same, keep)
}

/// `transferLabel`'s choice: the text's key and its numbers.
pub fn label(size: Option<f64>, received: f64, total_chunks: f64, last_at: f64, now: f64) -> Value {
    let stalled = is_stalled(last_at, now);
    if let (Some(bytes), Some(total)) = (transferred_bytes(size, received, total_chunks), size) {
        let key = if stalled { "chat.transit.stalled" } else { "kreis.momentMediaTransferring" };
        return json!({ "key": key, "done": num_text(bytes), "total": num_text(total) });
    }
    let key = if stalled { "chat.transit.stalledPercent" } else { "kreis.momentMediaTransferringPercent" };
    json!({ "key": key, "percent": num_text(transfer_percent(received, total_chunks)) })
}

/// `{"incoming": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "incoming question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    let args = Args(&a);
    Ok(match q.as_str() {
        "kind" => json!(transfer_kind(args.text("mime")?.as_deref(), args.text("name")?.as_deref())),
        "numbers" => json!({ "stallMs": num_text(TRANSFER_STALL_MS), "notifyGapMs": num_text(NOTIFY_GAP_MS) }),
        "stalled" => json!(is_stalled(args.num("lastAt")?, args.num("now")?)),
        "bytes" => json!(transferred_bytes(args.opt_num("size")?, args.num("received")?, args.num("totalChunks")?).map(num_text)),
        "percent" => json!(num_text(transfer_percent(args.num("received")?, args.num("totalChunks")?))),
        "progress" => json!(num_text(progress(args.num("had")?, args.num("received")?, args.num("totalChunks")?))),
        "startReceived" => json!(num_text(start_received(args.opt_num("received")?, args.opt_num("had")?, args.opt_num("same")?))),
        "head" => {
            let Some(Value::Array(list)) = a.get("others") else { return Err(bad("`others` is no list".into())) };
            let mut others = Vec::with_capacity(list.len());
            for e in list {
                match e.as_array().map(Vec::as_slice) {
                    Some([Value::String(l), Value::String(r), Value::String(m)]) => others.push((l.clone(), r.clone(), m.clone())),
                    _ => return Err(bad("an entry is no [line, room, message]".into())),
                }
            }
            let need = |k: &str| args.text(k)?.ok_or_else(|| bad(format!("`{k}` is no text")));
            let had = match a.get("had") {
                Some(Value::Bool(b)) => *b,
                _ => return Err(bad("`had` is no flag".into())),
            };
            let (same, keep) = head(&need("lineKey")?, &need("chatRoomId")?, &need("msgId")?, had, &others);
            json!({ "same": same, "keep": keep })
        }
        "label" => label(
            args.opt_num("size")?,
            args.num("received")?,
            args.num("totalChunks")?,
            args.num("lastAt")?,
            args.num("now")?,
        ),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}

struct Args<'a>(&'a Map<String, Value>);

impl Args<'_> {
    fn text(&self, k: &str) -> Result<Option<String>, CoreError> {
        match self.0.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            Some(_) => Err(bad(format!("`{k}` is no text"))),
        }
    }

    /// A number as `String(n)`; absent or null: `None`.
    fn opt_num(&self, k: &str) -> Result<Option<f64>, CoreError> {
        match self.0.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(number(s))),
            Some(_) => Err(bad(format!("`{k}` is no number text"))),
        }
    }

    fn num(&self, k: &str) -> Result<f64, CoreError> {
        self.opt_num(k)?.ok_or_else(|| bad(format!("`{k}` is missing")))
    }
}
