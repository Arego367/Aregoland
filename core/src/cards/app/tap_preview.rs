//! The tapped notice redeemed at a file's head, and which media get a small
//! preview (4933c), moved into the core from `src/app/lib/file-start-tap.ts`
//! (3522) and `src/app/lib/media-preview.ts` (851). Asked as card App part
//! `tappreview`:
//!
//! * **may the head of a file redeem the tapped notice** (`tapGate`, 3522): a
//!   chat this device has (no id or an empty one: `no-chat`), not hidden
//!   (`hidden`, 3301 H5b), a file that would notify (`silent`), and the person
//!   still where the tap put them — a 1:1 chat from the list or the start
//!   page, a circle also from the Kreis (`screen-<name>`). The answer is the
//!   refusal's reason, or nothing when the web may claim the tap for the chat;
//!   the tap itself and its probe stay on the web;
//! * **the notify switch a file head falls under** (`category`): images and
//!   audio as messages, everything else as files — as the finished message;
//! * **which media get a preview** (851): the way by MIME type (`previewKind`:
//!   `image/…` and `video/…`, any case, else none), whether one is made at all
//!   (`shouldPreview`: a previewable type from 512 KB on) and the preview's
//!   numbers (`numbers`: longest edge 320, JPEG quality 0.6, the 512 KB).
//!
//! Sizes cross as JavaScript's `String(n)`, read back with `Number(text)`.
//! The canvas, the video frame and the data URL's bytes stay on the web.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// Longest edge of a preview — small on purpose (a mirror image, no full view).
pub const PREVIEW_MAX_EDGE: u32 = 320;
/// JPEG quality of a preview.
pub const PREVIEW_QUALITY: f64 = 0.6;
/// From this original size on a preview pays off (512 KB).
pub const PREVIEW_MIN_ORIGINAL_BYTES: f64 = 512.0 * 1024.0;

/// Where a tap may still be redeemed by a 1:1 file.
const SCREENS_1TO1: [&str; 2] = ["menschen", "dashboard"];
/// Where a tap may still be redeemed by a circle's file.
const SCREENS_GROUP: [&str; 3] = ["menschen", "dashboard", "kreis"];

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("tappreview: {why}"))
}

/// `claimTapOnFileStart`'s refusal, `None` when the tap may be claimed.
pub fn tap_refusal(chat_id: Option<&str>, is_group: bool, hidden: bool, would_notify: bool, screen: &str) -> Option<String> {
    if chat_id.is_none_or(str::is_empty) {
        return Some("no-chat".into());
    }
    if hidden {
        return Some("hidden".into());
    }
    if !would_notify {
        return Some("silent".into());
    }
    let ok = if is_group { SCREENS_GROUP.contains(&screen) } else { SCREENS_1TO1.contains(&screen) };
    if !ok {
        return Some(format!("screen-{screen}"));
    }
    None
}

/// `fileStartCategory`.
pub fn file_start_category(mime: Option<&str>) -> &'static str {
    let m = mime.unwrap_or("");
    if m.starts_with("image/") || m.starts_with("audio/") {
        "messages"
    } else {
        "files"
    }
}

/// `previewKindForMime`.
pub fn preview_kind(mime: Option<&str>) -> Option<&'static str> {
    let m = mime.unwrap_or("").to_lowercase();
    if m.starts_with("image/") {
        Some("image")
    } else if m.starts_with("video/") {
        Some("video")
    } else {
        None
    }
}

/// `shouldMakePreview`.
pub fn should_preview(mime: Option<&str>, size: f64) -> bool {
    preview_kind(mime).is_some() && size >= PREVIEW_MIN_ORIGINAL_BYTES
}

/// `{"tappreview": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "tappreview question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    let text = |k: &str| -> Result<Option<String>, CoreError> {
        match a.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            Some(_) => Err(bad(format!("`{k}` is no text"))),
        }
    };
    let flag = |k: &str| -> Result<bool, CoreError> {
        match a.get(k) {
            Some(Value::Bool(b)) => Ok(*b),
            _ => Err(bad(format!("`{k}` is no flag"))),
        }
    };
    Ok(match q.as_str() {
        "tapGate" => {
            let screen = text("screen")?.ok_or_else(|| bad("`screen` is missing".into()))?;
            json!(tap_refusal(text("chatId")?.as_deref(), flag("isGroup")?, flag("hidden")?, flag("wouldNotify")?, &screen))
        }
        "category" => json!(file_start_category(text("mime")?.as_deref())),
        "previewKind" => json!(preview_kind(text("mime")?.as_deref())),
        "shouldPreview" => {
            let size = match a.get("size") {
                Some(Value::String(s)) => crate::js::js_number(&Value::String(s.clone())),
                _ => return Err(bad("`size` is no number text".into())),
            };
            json!(should_preview(text("mime")?.as_deref(), size))
        }
        "numbers" => json!({
            "maxEdge": PREVIEW_MAX_EDGE,
            "quality": PREVIEW_QUALITY,
            "minOriginalBytes": PREVIEW_MIN_ORIGINAL_BYTES as u64,
        }),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
