//! What crosses between people as a short text (card 4; 4458b), moved into
//! the core from `src/app/lib/arego-code.ts` and `src/app/lib/safe-image-src.ts`:
//!
//! * **The QR type stamp (582a):** every Aregoland QR code carries
//!   `AG1<t>:<body>` — `AG1` the scheme and format version, ONE type letter
//!   (`c` contact, `d` device, `s` house, `k` child link, `v` vault device),
//!   `:` and the type's own body. A scanned text is read after `trim()`; a
//!   text without the stamp is `null` (a legacy or foreign code — the
//!   scanner's tolerant reading takes it, `scan-classify.ts`).
//! * **An image address from the wire (2950f):** a group's or a member's
//!   avatar goes into `<img src>` only when the device already holds the
//!   picture — `data:image/…` or `blob:`. Anything else (`https://…` above
//!   all) would make the device fetch from a host a stranger chose.
//!
//! Texts cross as JSON text (a scanned code may hold a lone surrogate; the
//! body comes back with every unit it had). The image address crosses as
//! its head only: the decision reads no further than `data:image/`, and an
//! avatar's data address is tens of kilobytes.
//!
//! What stays on the web: making the QR picture, the scanner, the `<img>`.

use serde_json::{json, Value};

use super::js;
use crate::jsv::jv::{u16s, Jv};
use crate::jsv::text;
use crate::viewmodel::CoreError;

#[derive(Debug, Clone)]
pub enum WireQuery {
    /// `stampAregoCode(type, body)` — `body` JSON text; answers JSON text.
    Stamp { kind: String, body: String },
    /// `parseAregoCode(raw)` — `raw` JSON text; answers `{type, body}` (body
    /// JSON text) or `null`.
    Parse { raw: String },
    /// `localImageSrc(src)` — `head` the address's first units as JSON text
    /// (any value, `null` for none): may it go into `<img src>`?
    ImageSrc { head: String },
}

const SCHEME: &str = "AG1";

/// Type → its one letter; `None` for a name the app does not know.
fn letter(kind: &str) -> Option<char> {
    Some(match kind {
        "contact" => 'c',
        "device" => 'd',
        "space" => 's',
        // 599i: the parent's code a child scans.
        "child" => 'k',
        // 597am: a browser extension asks to become a vault device — its own
        // letter: read as `device` it would be handed the whole account.
        "vault" => 'v',
        _ => return None,
    })
}

fn kind_of(unit: u16) -> Option<&'static str> {
    Some(match unit {
        0x63 => "contact",
        0x64 => "device",
        0x73 => "space",
        0x6B => "child",
        0x76 => "vault",
        _ => return None,
    })
}

fn text_of(t: &str) -> Result<Vec<u16>, CoreError> {
    match js::parse(t)? {
        Jv::Str(s) => Ok(s),
        _ => Err(CoreError::Format("people wire: a text was expected".into())),
    }
}

/// `AG1<t>:<body>`.
pub fn stamp(kind: &str, body: &[u16]) -> Result<Vec<u16>, CoreError> {
    let l = letter(kind).ok_or_else(|| CoreError::Format(format!("people wire: unknown code type `{kind}`")))?;
    let mut out = u16s(SCHEME);
    out.push(l as u16);
    out.push(b':' as u16);
    out.extend_from_slice(body);
    Ok(out)
}

/// The stamp read off a trimmed text: its type and body, or `None`.
pub fn parse(raw: &[u16]) -> Option<(&'static str, Vec<u16>)> {
    let s = text::trim(raw);
    let scheme = u16s(SCHEME);
    if !s.starts_with(&scheme) || s.get(scheme.len() + 1) != Some(&(b':' as u16)) {
        return None;
    }
    let kind = kind_of(s[scheme.len()])?;
    Some((kind, s[scheme.len() + 2..].to_vec()))
}

/// 2950f: only a picture the device holds.
pub fn image_ok(head: &Jv) -> bool {
    match head {
        Jv::Str(s) => s.starts_with(&u16s("data:image/")) || s.starts_with(&u16s("blob:")),
        _ => false,
    }
}

pub fn query(q: WireQuery) -> Result<Value, CoreError> {
    Ok(match q {
        WireQuery::Stamp { kind, body } => json!(Jv::Str(stamp(&kind, &text_of(&body)?)?).text()),
        WireQuery::Parse { raw } => match parse(&text_of(&raw)?) {
            None => Value::Null,
            Some((kind, body)) => json!({ "type": kind, "body": Jv::Str(body).text() }),
        },
        WireQuery::ImageSrc { head } => json!(image_ok(&js::parse(&head)?)),
    })
}
