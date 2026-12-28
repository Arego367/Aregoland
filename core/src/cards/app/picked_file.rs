//! What a file the person picked is (2067, 5195), moved into the core from
//! `src/app/lib/picked-file-type.ts` (5988bv). Asked as card App part
//! `pickedfile`:
//!
//! * **its MIME type** (`mime`): the one the picker named, else the one its
//!   ending stands for, else an empty text. Android's picker hands over
//!   `content://` files whose type the WebView sometimes does not resolve — a
//!   video then counted as something else (support #101, 2067);
//! * **which medium of a moment it is** (`momentKind`, 5195): a photo, a
//!   video or an audio by its MIME type, else none — documents, archives and
//!   unknown types do not belong in a moment.
//!
//! The file itself stays on the platform.

use serde_json::{json, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// `.webm` and `.ogv` are videos; `.ogg` and `.opus` are the voice messages of
/// messengers (5195: one was taken for a video).
const BY_ENDING: [(&str, &str); 31] = [
    ("mp4", "video/mp4"),
    ("m4v", "video/mp4"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("mkv", "video/x-matroska"),
    ("avi", "video/x-msvideo"),
    ("3gp", "video/3gpp"),
    ("3gpp", "video/3gpp"),
    ("ogv", "video/ogg"),
    ("mpg", "video/mpeg"),
    ("mpeg", "video/mpeg"),
    ("mp3", "audio/mpeg"),
    ("m4a", "audio/mp4"),
    ("aac", "audio/aac"),
    ("ogg", "audio/ogg"),
    ("oga", "audio/ogg"),
    ("opus", "audio/ogg"),
    ("wav", "audio/wav"),
    ("flac", "audio/flac"),
    ("weba", "audio/webm"),
    ("amr", "audio/amr"),
    ("3ga", "audio/3gpp"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("png", "image/png"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("heic", "image/heic"),
    ("heif", "image/heif"),
    ("bmp", "image/bmp"),
    ("avif", "image/avif"),
];

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("pickedfile: {why}"))
}

/// `named` if the picker said one, else by the ending of `name`, else empty.
pub fn mime<'a>(named: &'a str, name: &str) -> &'a str {
    if !named.is_empty() {
        return named;
    }
    let Some((_, ending)) = name.rsplit_once('.') else { return "" };
    BY_ENDING.iter().find(|(e, _)| ending.eq_ignore_ascii_case(e)).map_or("", |(_, m)| m)
}

pub fn moment_kind(mime: &str) -> Option<&'static str> {
    [("image/", "photo"), ("video/", "video"), ("audio/", "audio")].into_iter().find(|(head, _)| mime.starts_with(head)).map(|(_, kind)| kind)
}

/// `{"pickedfile": {"q": "mime", "a": "{\"type\", \"name\"}"}}` or
/// `{"q": "momentKind", "a": "{\"mime\"}"}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "pickedfile question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let text = |k: &str| a.get(k).and_then(Value::as_str).ok_or_else(|| bad(format!("`{k}` is no text")));
    Ok(match q.as_str() {
        "mime" => json!(mime(text("type")?, text("name")?)),
        "momentKind" => json!(moment_kind(text("mime")?)),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
