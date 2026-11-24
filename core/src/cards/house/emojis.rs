//! A house's own emojis (card 6 6.38, 1172a/239c), moved into the core from
//! `space-custom-emojis.ts` (3901b): the store `aregoland_space_custom_emojis`
//! (house id → list, read through the shelf as `readLocal` does) and the
//! reader of a list that arrives with a house sync.
//!
//! Every member may send the list, so an incoming one keeps only well-formed
//! entries (239c): a shortcode of 1–32 letters, digits or `_`, an id, a PNG or
//! WEBP base64 data URL of at most 256 KiB of text — its type taken from the
//! URL, never from the claimed `mime` (WebKit stored PNGs as „webp") — the
//! first of a shortcode, at most 200 per house and 8 MiB of text together.
//!
//! The limits the forms read (shortcode, upload size, picture edge, file
//! types) and the check of a typed shortcode and a picked file's type are
//! asked here too (5202at).
//!
//! What stays on the web: the change event (the core answers whether the
//! write ran, after which the web fires it), shrinking a picture (canvas),
//! the shortcode parser of the chat.

use serde_json::{json, Value};

use super::js::{self, s, R};
use crate::cards::people::js::{self as pjs, type_err};
use crate::doors::keys;
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::Context;

pub const SHORTCODE_MAX: usize = 32;
pub const DATAURL_MAX_CHARS: usize = 256 * 1024;
pub const MAX_PER_SPACE: usize = 200;
pub const MAX_TOTAL_CHARS: usize = 8 * 1024 * 1024;
/// The raw upload a member may pick (`EMOJI_MAX_BYTES`, 5202at).
pub const MAX_UPLOAD_BYTES: usize = 256 * 1024;
/// The longer edge a picture is shrunk to (`EMOJI_MAX_DIM`, 5202at).
pub const MAX_DIM: usize = 128;
/// The file picker's types (`EMOJI_ACCEPT`, 5202at).
pub const ACCEPT: &str = "image/png,image/webp";

/// `/^image\/(png|webp)$/.test(type)`: the picked file's type a picture is
/// made from (5202at).
pub fn file_type_ok(t: &[u16]) -> bool {
    t == u16s("image/png").as_slice() || t == u16s("image/webp").as_slice()
}

/// `EMOJI_SHORTCODE_PATTERN.test(String(v))`.
pub fn shortcode_ok(v: &[u16]) -> bool {
    (1..=SHORTCODE_MAX).contains(&v.len()) && v.iter().all(|&c| c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16))
}

/// `emojiDataUrlMime(url)`: `image/png` or `image/webp` for a base64 data URL
/// of that type, else `None`.
pub fn data_url_mime(url: &[u16]) -> Option<&'static str> {
    let text: String = url.iter().map(|&c| if c < 128 { c as u8 as char } else { '\u{0}' }).collect();
    let rest = text.strip_prefix("data:")?;
    let (mime, rest) = if let Some(r) = rest.strip_prefix("image/png;base64,") {
        ("image/png", r)
    } else if let Some(r) = rest.strip_prefix("image/webp;base64,") {
        ("image/webp", r)
    } else {
        return None;
    };
    let body = rest.trim_end_matches('=');
    let pad = rest.len() - body.len();
    (!body.is_empty() && pad <= 2 && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')).then_some(mime)
}

/// `sanitizeCustomEmojis(raw, spaceId)`; `now` stands in for an entry
/// without a creation stamp.
pub fn sanitize(raw: Option<&Jv>, space: &Jv, now: &str) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = raw else { return Vec::new() };
    let mut out = Vec::new();
    let mut seen: Vec<U16> = Vec::new();
    let mut total = 0usize;
    let text = |e: &Jv, k: &str| -> Option<U16> { js::opt(Some(e), k).and_then(|v| v.as_str().map(<[u16]>::to_vec)) };
    for e in items {
        if out.len() >= MAX_PER_SPACE {
            break;
        }
        if !pjs::truthy(Some(e)) || !js::is_object(Some(e)) {
            continue;
        }
        let code = text(e, "shortcode").unwrap_or_default();
        if !shortcode_ok(&code) || seen.contains(&code) {
            continue;
        }
        let data = text(e, "imageData").unwrap_or_default();
        if data.len() > DATAURL_MAX_CHARS {
            continue;
        }
        let Some(mime) = data_url_mime(&data) else { continue };
        if total + data.len() > MAX_TOTAL_CHARS {
            continue;
        }
        let Some(id) = text(e, "id").filter(|x| !x.is_empty()) else { continue };
        seen.push(code.clone());
        total += data.len();
        let mut o = JsObject::new();
        o.set("id", Jv::Str(id));
        o.set("spaceId", space.clone());
        o.set("shortcode", Jv::Str(code));
        o.set("imageData", Jv::Str(data));
        o.set("mime", s(mime));
        o.set("createdAt", Jv::Str(text(e, "createdAt").filter(|x| !x.is_empty()).unwrap_or_else(|| u16s(now))));
        if let Some(by) = text(e, "createdBy").filter(|x| !x.is_empty()) {
            o.set("createdBy", Jv::Str(by));
        }
        out.push(Jv::Obj(o));
    }
    out
}

/// `readAll()`: whatever JSON stands there, `{}` where it is none.
fn read_all(cx: &Context) -> Jv {
    let raw = pjs::read(cx, &keys::AREGOLAND_SPACE_CUSTOM_EMOJIS).unwrap_or_else(|| "{}".into());
    pjs::parse_stored(&raw).unwrap_or_else(|| Jv::Obj(JsObject::new()))
}

/// `all[id] ?? []` — a stored `null` throws. A house id naming a member of
/// `Object.prototype` reads that member (no list) where a list method is
/// called on it next (`strict`): a TypeError; the plain read answers none.
fn list_of(all: &Jv, id: &str, strict: bool) -> R<Jv> {
    if strict && matches!(all, Jv::Obj(o) if !o.contains(id) && pjs::has_in(all, id).unwrap_or(false)) {
        return Err(type_err());
    }
    Ok(js::or(pjs::index(Some(all), id)?.as_ref(), Jv::Arr(Vec::new())))
}

/// A list method on what stood there: a list, else a TypeError.
fn as_list(v: Jv) -> R<Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a),
        _ => Err(type_err()),
    }
}

fn write_all(cx: &Context, all: &Jv) -> Value {
    json!({ "ok": pjs::write(cx, &keys::AREGOLAND_SPACE_CUSTOM_EMOJIS, &all.text()), "told": true })
}

fn not_written(ok: bool) -> Value {
    json!({ "ok": ok, "told": false })
}

pub fn query(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        // `null` where the id names a member of `Object.prototype` the stored
        // object does not hold: the adapter reads that member, as the web did.
        "list" => {
            let id = js::string(m, "id")?;
            let all = read_all(cx);
            if matches!(&all, Jv::Obj(o) if !o.contains(&id)) && pjs::has_in(&all, &id).unwrap_or(false) {
                return Ok(Value::Null);
            }
            json!(list_of(&all, &id, false)?.text())
        }
        "sanitize" => {
            let raw = js::arg(m, "raw")?;
            let space = js::need(m, "spaceId")?;
            let now = crate::js::iso(cx.clock.now());
            json!(Jv::Arr(sanitize(raw.as_ref(), &space, &now)).text())
        }
        "mime" => {
            let url = js::need(m, "url")?;
            match js::text(Some(&url)).and_then(data_url_mime) {
                Some(t) => json!(t),
                None => Value::Null,
            }
        }
        // 5202at: the limits the forms and the picture's shrinking read.
        // In the web's order (the answer is the object's JSON text).
        "limits" => json!(format!(
            "{{\"shortcodeMax\":{SHORTCODE_MAX},\"maxBytes\":{MAX_UPLOAD_BYTES},\"maxDim\":{MAX_DIM},\"accept\":{},\"dataUrlMaxChars\":{DATAURL_MAX_CHARS},\"perSpace\":{MAX_PER_SPACE},\"totalChars\":{MAX_TOTAL_CHARS}}}",
            json!(ACCEPT)
        )),
        // 5202at: `EMOJI_SHORTCODE_PATTERN.test(String(sc))`.
        "shortcodeOk" => json!(shortcode_ok(&js::string_of(js::arg(m, "sc")?.as_ref()))),
        // 5202at: may a picture be made from a file of this type?
        "fileType" => json!(file_type_ok(&js::string_of(js::arg(m, "type")?.as_ref()))),
        _ => return Err(super::unknown("emojis", op)),
    })
}

pub fn act(cx: &Context, op: &str, m: &mut Members) -> R<Value> {
    Ok(match op {
        // `addCustomEmoji(emoji)`.
        "add" => {
            let emoji = js::need(m, "emoji")?;
            let code = pjs::prop(Some(&emoji), "shortcode")?.cloned();
            if !shortcode_ok(&js::string_of(code.as_ref())) {
                return Ok(not_written(false));
            }
            let mut all = read_all(cx);
            let space = pjs::key_of(pjs::prop(Some(&emoji), "spaceId")?);
            let mut list = as_list(list_of(&all, &space, true)?)?;
            for e in &list {
                if pjs::same(pjs::prop(Some(e), "shortcode")?, code.as_ref()) {
                    return Ok(not_written(false));
                }
            }
            list.push(emoji);
            js::assign(&mut all, &space, Jv::Arr(list))?;
            write_all(cx, &all)
        }
        // `deleteCustomEmoji(spaceId, emojiId)`.
        "delete" => {
            let space = js::string(m, "spaceId")?;
            let id = js::arg(m, "emojiId")?;
            let mut all = read_all(cx);
            let mut kept = Vec::new();
            for e in as_list(list_of(&all, &space, true)?)? {
                if !pjs::same(pjs::prop(Some(&e), "id")?, id.as_ref()) {
                    kept.push(e);
                }
            }
            js::assign(&mut all, &space, Jv::Arr(kept))?;
            write_all(cx, &all)
        }
        // `replaceCustomEmojis(spaceId, list)`.
        "replace" => {
            let space = js::string(m, "spaceId")?;
            let list = js::need(m, "list")?;
            let mut all = read_all(cx);
            let Jv::Arr(items) = list else { return Err(super::bad("house emojis: `list` is no list".into())) };
            if !items.is_empty() {
                let sid = s(&space);
                let next = items.iter().map(|e| pjs::with_member(e, "spaceId", sid.clone())).collect();
                js::assign(&mut all, &space, Jv::Arr(next))?;
            } else if pjs::has_in(&all, &space).map_err(|_| type_err())? {
                js::delete(&mut all, &space)?;
            } else {
                return Ok(not_written(true));
            }
            write_all(cx, &all)
        }
        _ => return Err(super::unknown("emojis", op)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_urls() {
        assert_eq!(data_url_mime(&u16s("data:image/png;base64,iVBO==")), Some("image/png"));
        assert_eq!(data_url_mime(&u16s("data:image/webp;base64,UklG")), Some("image/webp"));
        assert_eq!(data_url_mime(&u16s("data:image/png;base64,")), None);
        assert_eq!(data_url_mime(&u16s("data:image/png;base64,ab===")), None);
        assert_eq!(data_url_mime(&u16s("data:image/gif;base64,ab")), None);
        assert_eq!(data_url_mime(&u16s("data:image/png;base64,a b")), None);
    }
}
