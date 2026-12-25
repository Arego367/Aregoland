//! The backup source and the preview reduction of chat media (4933i, part 2
//! of `chat-media.ts`), moved into the core from `src/app/lib/chat-media.ts`
//! (851ag, 851ai, 940, 2943). Asked as card App part `chatmediabackup`:
//!
//! * **the list** (`list`, 2943): every medium of one origin with its
//!   version for the backup engine — `storedAt`, or the oldest possible
//!   version (`UNOPENABLE_VERSION`) for a sealed record whose head does not
//!   open, so a restore takes the cloud copy over it;
//! * **a read** (`read`): a large medium goes out as its raw bytes behind a
//!   one-line head (`rawHead`: `AREGO-RAW1`, a newline, `{"mime":…}`, a
//!   newline), a DataURL as itself, a medium reduced to its preview not at
//!   all (`null` — never an empty shell that could overwrite the original);
//! * **a write** (`rawRead`, `dataKind`, `kindForMime`): whether the bytes
//!   fetched back are such a raw envelope (the head within its first 523
//!   bytes, handed in one byte per character; a broken head gives the
//!   default MIME), where the body starts (a byte offset, 5956), and the
//!   kind of a medium from its MIME or its DataURL head;
//! * **the view** (`view`): full original and/or preview at this device;
//! * **an original from the cloud** (`isDataUrl`, 5988f): without the raw
//!   envelope only a DataURL counts, anything else is no original;
//! * **the consent to reduce** (`consent`, `consentRaw`, 940, 5988f): off
//!   unless this device's stored text is exactly `1`; a yes is written as
//!   `1`, a no takes the stored text away;
//! * **the reduction to the preview** (`reduce`, `gate`, `freed`, 851ag/940):
//!   nothing without this device's consent, the raw-bytes way and the
//!   DataURL way, the `shouldMakePreview` gate, and the bytes freed —
//!   `max(0, original − preview)`.
//!
//! The bytes never cross: the web sends the first bytes of a probe or the
//! first characters of a DataURL, flags for what lies at a record, sizes as
//! JavaScript's `String(n)`. The store, the sealing, the object addresses, the preview
//! making and the blobs stay on the web.

use serde_json::{json, Map, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

use super::tap_preview::should_preview;

/// The version an unopenable record reports: `new Date(0).toISOString()`.
pub const UNOPENABLE_VERSION: &str = "1970-01-01T00:00:00.000Z";
/// The first line of the raw envelope.
pub const RAW_MAGIC: &str = "AREGO-RAW1\n";
/// How far past the magic the head's end is looked for.
pub const HEAD_MAX: usize = 512;
/// The MIME of bytes that say nothing about themselves.
pub const OCTET: &str = "application/octet-stream";

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("chatmediabackup: {why}"))
}

/// `kindForMime`.
pub fn kind_for_mime(mime: &str) -> &'static str {
    if mime.starts_with("audio/") {
        "voice"
    } else if mime.starts_with("image/") || mime.starts_with("video/") {
        "photo"
    } else {
        "file"
    }
}

/// The kind a DataURL's head tells (`write` without an item kind).
pub fn data_kind(lead: &str) -> &'static str {
    if lead.starts_with("data:audio") {
        "voice"
    } else if lead.starts_with("data:image") || lead.starts_with("data:video") {
        "photo"
    } else {
        "file"
    }
}

/// The MIME the raw head names: `mime || blobType || OCTET`.
pub fn head_mime(mime: Option<&str>, blob_type: Option<&str>) -> String {
    [mime, blob_type].into_iter().flatten().find(|s| !s.is_empty()).unwrap_or(OCTET).to_string()
}

/// `blobWithRawHeader`'s head line.
pub fn raw_head(mime: &str) -> String {
    format!("{RAW_MAGIC}{{\"mime\":{}}}\n", crate::js::js_str(mime))
}

/// What `readRawHeader` reads from a probe: `None` when it is no raw
/// envelope; else the MIME (any truthy value the head names, else the
/// default) and the end of the head line as a BYTE offset into the blob.
///
/// The probe carries the blob's first bytes one per character (U+0000 to
/// U+00FF, `String.fromCharCode` of each byte), so a character index here is
/// a byte offset there — whatever the head holds: a non-ASCII MIME or a
/// broken byte (5956; a decoded text counted UTF-16 units and cut the body
/// too early). The head line itself is decoded as UTF-8 here, a broken
/// sequence becoming U+FFFD, as the web's `TextDecoder` does.
pub fn raw_read(probe: &str) -> Option<(Value, usize)> {
    let rest = probe.strip_prefix(RAW_MAGIC)?;
    let line: Vec<u8> = rest.chars().take_while(|&c| c != '\n').map(|c| c as u32 as u8).collect();
    if line.len() == rest.chars().count() {
        return None;
    }
    let end = RAW_MAGIC.len() + line.len();
    let head = String::from_utf8_lossy(&line);
    let mime = crate::js::parse(&head)
        .and_then(|p| p.as_object().and_then(|o| o.get("mime")).cloned())
        .filter(|m| crate::js::truthy(Some(m)))
        .unwrap_or_else(|| json!(OCTET));
    Some((mime, end))
}

/// The stored text of a given consent.
pub const CONSENT_ON: &str = "1";

/// `mayReplaceOriginalWithPreview`: only an explicit yes counts.
pub fn consent(raw: Option<&str>) -> bool {
    raw == Some(CONSENT_ON)
}

/// What lies at a stored record, without its bytes.
#[derive(Debug, Default, Clone)]
pub struct Media {
    /// The raw bytes: their size and type.
    pub blob: Option<(f64, String)>,
    pub mime: Option<String>,
    pub data_url: bool,
    /// `preview` is not nullish.
    pub preview: bool,
}

/// `read`: `None` (nothing to back up), `Some(None)` the DataURL, or
/// `Some(Some(head))` the raw bytes behind this head.
pub fn read(media: Option<&Media>) -> Option<Option<String>> {
    let m = media?;
    if let Some((_, ty)) = &m.blob {
        return Some(Some(raw_head(&head_mime(m.mime.as_deref(), Some(ty)))));
    }
    m.data_url.then_some(None)
}

/// `getChatMediaView`: `None`, or the full original's form (`blobUrl`,
/// `dataUrl`, none) and whether the preview stands.
pub fn view(media: Option<&Media>) -> Option<(Option<&'static str>, bool)> {
    let m = media?;
    let full = if m.blob.is_some() {
        Some("blobUrl")
    } else if m.data_url {
        Some("dataUrl")
    } else {
        None
    };
    Some((full, m.preview))
}

/// What `reduceChatMediaToPreview` does next.
#[derive(Debug, Clone, PartialEq)]
pub enum Reduce {
    /// Return 0.
    None,
    /// Read the medium, then ask again.
    Read,
    /// From the raw bytes: this MIME; `make` when no preview stands yet.
    Blob { mime: String, make: bool },
    /// From the DataURL (parsed on the web, then `gate`); `make` as above.
    DataUrl { make: bool },
}

/// `reduceChatMediaToPreview`'s way: `media` is `None` while not yet read,
/// `Some(None)` when nothing lies here.
pub fn reduce(consent: bool, media: Option<Option<&Media>>) -> Reduce {
    if !consent {
        return Reduce::None;
    }
    let Some(media) = media else { return Reduce::Read };
    let Some(m) = media else { return Reduce::None };
    if let Some((size, ty)) = &m.blob {
        // `media.mime || media.blob.type` — no default here.
        let mime = m.mime.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| ty.clone());
        if !gate(Some((&mime, *size))) {
            return Reduce::None;
        }
        return Reduce::Blob { mime, make: !m.preview };
    }
    if !m.data_url {
        return Reduce::None;
    }
    Reduce::DataUrl { make: !m.preview }
}

/// `info && shouldMakePreview(info.mime, info.sizeBytes)`.
pub fn gate(info: Option<(&str, f64)>) -> bool {
    info.is_some_and(|(mime, size)| should_preview(Some(mime).filter(|m| !m.is_empty()), size))
}

/// `Math.max(0, original - preview)`.
pub fn freed(original: f64, preview: f64) -> f64 {
    let d = original - preview;
    if d.is_nan() {
        f64::NAN
    } else if d > 0.0 {
        d
    } else {
        0.0
    }
}

/// `String(n)` (`-0` reads "0").
fn num_text(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.into()
    } else {
        crate::js::js_num(n)
    }
}

fn number(text: &str) -> f64 {
    crate::js::js_number(&Value::String(text.to_string()))
}

fn opt_text(a: &Map<String, Value>, k: &str) -> Result<Option<String>, CoreError> {
    match a.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(bad(format!("`{k}` is no text"))),
    }
}

fn text(a: &Map<String, Value>, k: &str) -> Result<String, CoreError> {
    opt_text(a, k)?.ok_or_else(|| bad(format!("`{k}` is no text")))
}

fn flag(a: &Map<String, Value>, k: &str) -> Result<bool, CoreError> {
    match a.get(k) {
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(bad(format!("`{k}` is no flag"))),
    }
}

fn size(a: &Map<String, Value>, k: &str) -> Result<f64, CoreError> {
    match a.get(k) {
        Some(Value::String(s)) => Ok(number(s)),
        _ => Err(bad(format!("`{k}` is no number text"))),
    }
}

fn object<'a>(v: &'a Value, what: &str) -> Result<&'a Map<String, Value>, CoreError> {
    v.as_object().ok_or_else(|| bad(format!("`{what}` is no object")))
}

/// `null` or `{blob: null|{size, type}, mime, dataUrl, preview}`.
fn media(v: &Value) -> Result<Option<Media>, CoreError> {
    if v.is_null() {
        return Ok(None);
    }
    let o = object(v, "media")?;
    let blob = match o.get("blob") {
        None | Some(Value::Null) => None,
        Some(b) => {
            let b = object(b, "blob")?;
            Some((size(b, "size")?, opt_text(b, "type")?.unwrap_or_default()))
        }
    };
    Ok(Some(Media { blob, mime: opt_text(o, "mime")?, data_url: flag(o, "dataUrl")?, preview: flag(o, "preview")? }))
}

/// The probe: the bytes of `blob.slice(0, RAW_MAGIC.length + 512)`, one
/// character each (5956) — a character past U+00FF means decoded text was
/// handed in, whose index would be no byte offset; a longer probe is none.
fn probe(a: &Map<String, Value>) -> Result<String, CoreError> {
    let p = text(a, "probe")?;
    if p.chars().any(|c| c as u32 > 0xFF) {
        return Err(bad("the probe carries a character that is no byte".into()));
    }
    if p.chars().count() > RAW_MAGIC.len() + HEAD_MAX {
        return Err(bad("the probe is longer than the head may be".into()));
    }
    Ok(p)
}

/// `{metas: [{id, kind, storedAt}], unopenable: [id]}` → the list.
fn list(a: &Map<String, Value>) -> Result<Value, CoreError> {
    let metas = a.get("metas").and_then(Value::as_array).ok_or_else(|| bad("`metas` is no list".into()))?;
    let bad_ids = a.get("unopenable").and_then(Value::as_array).ok_or_else(|| bad("`unopenable` is no list".into()))?;
    let mut ids = std::collections::BTreeSet::new();
    for id in bad_ids {
        ids.insert(id.as_str().ok_or_else(|| bad("an unopenable id is no text".into()))?);
    }
    let mut out = Vec::with_capacity(metas.len());
    for m in metas {
        let o = object(m, "meta")?;
        let id = text(o, "id")?;
        let version = if ids.contains(id.as_str()) { json!(UNOPENABLE_VERSION) } else { o.get("storedAt").cloned().unwrap_or(Value::Null) };
        out.push(json!({ "id": id, "updatedAt": version, "kind": o.get("kind").cloned().unwrap_or(Value::Null) }));
    }
    Ok(Value::Array(out))
}

/// `{"chatmediabackup": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "chatmediabackup question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    let the_media = || match a.get("media") {
        None => Err(bad("`media` is missing".into())),
        Some(v) => media(v),
    };
    Ok(match q.as_str() {
        "list" => list(&a)?,
        "kindForMime" => json!(kind_for_mime(&text(&a, "mime")?)),
        "dataKind" => json!(data_kind(&text(&a, "lead")?)),
        "rawHead" => json!(raw_head(&head_mime(opt_text(&a, "mime")?.as_deref(), opt_text(&a, "blobType")?.as_deref()))),
        "rawRead" => match raw_read(&probe(&a)?) {
            None => Value::Null,
            Some((mime, end)) => {
                // `kindForMime` throws on a MIME that is no text: `kind` null.
                let kind = mime.as_str().map(kind_for_mime);
                json!({ "mime": mime, "end": end, "kind": kind })
            }
        },
        "read" => match read(the_media()?.as_ref()) {
            None => Value::Null,
            Some(None) => json!({ "from": "dataUrl" }),
            Some(Some(head)) => json!({ "from": "raw", "head": head }),
        },
        "view" => match view(the_media()?.as_ref()) {
            None => Value::Null,
            Some((full, preview)) => json!({ "full": full, "preview": preview }),
        },
        "reduce" => {
            let consent = flag(&a, "consent")?;
            let read = match a.get("media") {
                None => None,
                Some(v) => Some(media(v)?),
            };
            match reduce(consent, read.as_ref().map(Option::as_ref)) {
                Reduce::None => json!({ "do": "none" }),
                Reduce::Read => json!({ "do": "read" }),
                Reduce::Blob { mime, make } => json!({ "do": "blob", "mime": mime, "make": make }),
                Reduce::DataUrl { make } => json!({ "do": "dataUrl", "make": make }),
            }
        }
        "gate" => match a.get("info") {
            None | Some(Value::Null) => json!(false),
            Some(i) => {
                let i = object(i, "info")?;
                json!(gate(Some((&opt_text(i, "mime")?.unwrap_or_default(), size(i, "size")?))))
            }
        },
        "isDataUrl" => json!(text(&a, "lead")?.starts_with("data:")),
        "consent" => json!(consent(opt_text(&a, "raw")?.as_deref())),
        "consentRaw" => json!(flag(&a, "allowed")?.then_some(CONSENT_ON)),
        "freed" => json!(num_text(freed(size(&a, "original")?, size(&a, "preview")?))),
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
