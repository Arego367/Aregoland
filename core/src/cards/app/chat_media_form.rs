//! The storage form of chat media (4933i, part 1 of `chat-media.ts`), moved
//! into the core from `src/app/lib/chat-media.ts` (1830, 2912w, 2943, 4352).
//! Asked as card App part `chatmediaform`:
//!
//! * **the kind** (`kindOf`): a voice message is `voice`, a picture message
//!   `photo`, any other attachment `photo` when its MIME is an image or a
//!   video, else `file`;
//! * **the DataURL head** (`head`): bytes that already are a DataURL stay as
//!   they are, bare base64 gets `data:<MIME>;base64,` in front (no MIME:
//!   `application/octet-stream`, an empty MIME stays empty);
//! * **the split at the storage border** (`carry`, 1830): what
//!   `externalizeMedia` and `internalizeMedia` do with one message — keep it,
//!   turn small raw bytes (below 8 MiB) into a DataURL first and ask again,
//!   hand an own-device mirror without an id over to the first-store way, or
//!   store the bytes (raw as a blob from 8 MiB on, else as a DataURL) under a
//!   new id or the one the message carries;
//! * **the way back** (`resolve`, `forWire`): which bytes stand for a
//!   message on the wire (never a blob, never a reduced medium) and on the
//!   screen; whether a stored message goes out at all;
//! * **bytes at a message** (`bytes`, `hasMedia`) and **filling a second
//!   delivery** (`fill`, 1830c): only an entry with a media id, of the same
//!   message type, by a delivery that carries bytes;
//! * **the MIME of bytes** (`mimeOf`, 5988f): the named one, else the blob's
//!   type, else `application/octet-stream`;
//! * **bytes fetched from an own device** (`retrieved`, 4352c): the MIME,
//!   the kind and the form they are filed in;
//! * **reading a record** (`blobOf`, `held`, `afterRead`, `reseal`, 2943):
//!   where the raw bytes of a medium come from, whether a stored medium
//!   counts as held here, when an old plaintext record is sealed anew and
//!   when an opened large one is kept for the tab — and the compare-and-swap
//!   that never writes old content over a newer one.
//!
//! The bytes never cross: the web sends the first five characters of
//! `fileData` (`lead`, enough to tell a DataURL), flags for what lies at a
//! record, sizes as JavaScript's `String(n)`. Absent fields cross as `null`.
//! The store, the sealing, object addresses, the clock and the ids stay on
//! the web.

use serde_json::{json, Map, Value};

use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

/// From this size on a medium lies as raw bytes (a blob), below as a DataURL.
pub const BLOB_MEDIA_MIN_BYTES: f64 = 8.0 * 1024.0 * 1024.0;
/// The MIME of bytes that say nothing about themselves.
pub const OCTET: &str = "application/octet-stream";

fn bad(why: String) -> CoreError {
    CoreError::Format(format!("chatmediaform: {why}"))
}

/// A JavaScript text's truthiness: absent and empty are false.
fn truthy(s: Option<&str>) -> bool {
    s.is_some_and(|s| !s.is_empty())
}

/// `a || b || OCTET` over texts.
fn first_of(a: Option<&str>, b: Option<&str>) -> String {
    [a, b].into_iter().flatten().find(|s| !s.is_empty()).unwrap_or(OCTET).to_string()
}

/// `chatMediaKindOf`.
pub fn kind_of(kind: Option<&str>, mime: Option<&str>) -> &'static str {
    match kind {
        Some("audio") => "voice",
        Some("image") => "photo",
        _ if mime.is_some_and(|m| m.starts_with("image/") || m.starts_with("video/")) => "photo",
        _ => "file",
    }
}

/// The head put in front of `fileData` (`None`: it is a DataURL already).
pub fn head(lead: &str, mime: Option<&str>) -> Option<String> {
    (!lead.starts_with("data:")).then(|| format!("data:{};base64,", mime.unwrap_or(OCTET)))
}

/// One message at the storage border.
#[derive(Debug, Default, Clone)]
pub struct Carrier {
    pub kind: Option<String>,
    /// The first five characters of `fileData`.
    pub lead: Option<String>,
    /// `fileBlob`: its size and type.
    pub blob: Option<(f64, String)>,
    pub mime: Option<String>,
    pub media_id: Option<String>,
}

/// What to do with a message at the storage border.
#[derive(Debug, Clone, PartialEq)]
pub enum Carry {
    /// It stays as it is.
    Keep,
    /// Its small raw bytes become a DataURL with this MIME; then ask again.
    Inline(String),
    /// Take the first-store way (`externalizeMedia`).
    External,
    /// File the raw bytes as a blob.
    PutBlob { kind: &'static str, mime: String, new_id: bool },
    /// File the bytes as a DataURL (`head` in front, `None`: as they are).
    Put { kind: &'static str, head: Option<String>, new_id: bool },
}

/// `externalizeMedia` (`external`) and `internalizeMedia` (not).
pub fn carry(external: bool, m: &Carrier) -> Carry {
    let lead = m.lead.as_deref();
    let id = truthy(m.media_id.as_deref());
    let mime = m.mime.as_deref();
    if let Some((size, ty)) = &m.blob {
        if external && id {
            // a blob beside an id is no first store: the bytes stay put.
        } else if !external && !id {
            return Carry::External;
        } else if *size < BLOB_MEDIA_MIN_BYTES {
            return Carry::Inline(first_of(mime, Some(ty)));
        } else {
            let named = mime.unwrap_or(ty);
            return Carry::PutBlob { kind: kind_of(m.kind.as_deref(), Some(named)), mime: first_of(Some(named), Some(ty)), new_id: external };
        }
    }
    if !truthy(lead) {
        return Carry::Keep;
    }
    if external && id {
        return Carry::Keep;
    }
    if !external && !id {
        return Carry::External;
    }
    Carry::Put { kind: kind_of(m.kind.as_deref(), mime), head: head(lead.unwrap_or(""), mime), new_id: external }
}

/// What lies at a stored record, without its bytes.
#[derive(Debug, Default, Clone, Copy)]
pub struct Held {
    pub blob: bool,
    pub data_url: bool,
}

/// Which bytes stand for a message: `storedBlob`, `storedDataUrl`,
/// `msgBlob`, `fileData` (with its head), or none. `wire`: the way out.
pub fn resolve(wire: bool, m: &Carrier, stored: Option<Held>) -> Option<(&'static str, Option<String>)> {
    if truthy(m.media_id.as_deref()) {
        let s = stored?;
        if s.blob {
            return (!wire).then_some(("storedBlob", None));
        }
        return s.data_url.then_some(("storedDataUrl", None));
    }
    if !wire && m.blob.is_some() {
        return Some(("msgBlob", None));
    }
    let lead = m.lead.as_deref().filter(|l| !l.is_empty())?;
    Some(("fileData", head(lead, m.mime.as_deref())))
}

/// `inlineMediaForWire`: `same` (no media id: already the signed form),
/// `storedDataUrl`, or none (the message must not go out).
pub fn for_wire(m: &Carrier, stored: Option<Held>) -> Option<&'static str> {
    if !truthy(m.media_id.as_deref()) {
        return Some("same");
    }
    resolve(true, m, stored).map(|(from, _)| from)
}

/// Bytes at the message itself (`fileData` or `fileBlob`).
pub fn bytes(m: &Carrier) -> bool {
    truthy(m.lead.as_deref()) || m.blob.is_some()
}

/// `hasMedia`.
pub fn has_media(m: &Carrier) -> bool {
    truthy(m.media_id.as_deref()) || bytes(m)
}

/// `fillMissingChatMedia` before the store is asked: may this delivery
/// fill this entry if nothing lies here for it?
pub fn fill(existing: Option<&Carrier>, incoming: &Carrier) -> bool {
    let Some(e) = existing else { return false };
    if !truthy(e.media_id.as_deref()) || !bytes(incoming) {
        return false;
    }
    e.kind.as_deref().unwrap_or("text") == incoming.kind.as_deref().unwrap_or("text")
}

/// `storeRetrievedChatMedia` (`blob_type` none) and `…Blob`: MIME, kind, form.
pub fn retrieved(mime: Option<&str>, blob_type: Option<&str>, size: f64, kind: Option<&str>) -> (String, &'static str, &'static str) {
    let mime = first_of(mime, blob_type);
    let k = kind_of(kind, Some(&mime));
    (mime, k, if size >= BLOB_MEDIA_MIN_BYTES { "blob" } else { "dataUrl" })
}

/// `getChatMediaBlob`: `blob`, `dataUrl`, or none.
pub fn blob_of(stored: Option<Held>) -> Option<&'static str> {
    let s = stored?;
    if s.blob {
        Some("blob")
    } else if s.data_url {
        Some("dataUrl")
    } else {
        None
    }
}

/// After a put: does this device hold the full original?
pub fn held(s: Held) -> bool {
    s.blob || s.data_url
}

/// After a read: seal the old plaintext record anew? keep the opened one?
pub fn after_read(sealed: bool, blob: bool, data_url: bool, preview: bool) -> (bool, bool) {
    (!sealed && (blob || data_url || preview), sealed && blob)
}

/// A record's plaintext fields as `resealLegacy` compares them.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Plain {
    pub data_url: Option<String>,
    pub preview: Option<String>,
    pub mime: Option<String>,
    pub blob_size: Option<f64>,
}

/// `resealLegacy`'s compare-and-swap: still exactly the plaintext read?
pub fn reseal(cur: Option<(bool, &Plain)>, legacy: &Plain) -> bool {
    let Some((sealed, c)) = cur else { return false };
    !sealed
        && Some(c.data_url.as_deref().unwrap_or("")) == legacy.data_url.as_deref()
        && c.preview == legacy.preview
        && c.mime == legacy.mime
        && c.blob_size.unwrap_or(-1.0) == legacy.blob_size.unwrap_or(-1.0)
}

/// `Number(text)`.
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

/// `{type, lead, blob: null|{size, type}, mime, mediaId}`.
fn carrier(v: &Value, what: &str) -> Result<Carrier, CoreError> {
    let o = object(v, what)?;
    let blob = match o.get("blob") {
        None | Some(Value::Null) => None,
        Some(b) => {
            let b = object(b, "blob")?;
            Some((size(b, "size")?, opt_text(b, "type")?.unwrap_or_default()))
        }
    };
    Ok(Carrier { kind: opt_text(o, "type")?, lead: opt_text(o, "lead")?, blob, mime: opt_text(o, "mime")?, media_id: opt_text(o, "mediaId")? })
}

/// `null` or `{blob, dataUrl}` (flags).
fn stored(a: &Map<String, Value>) -> Result<Option<Held>, CoreError> {
    match a.get("stored") {
        None | Some(Value::Null) => Ok(None),
        Some(s) => {
            let s = object(s, "stored")?;
            Ok(Some(Held { blob: flag(s, "blob")?, data_url: flag(s, "dataUrl")? }))
        }
    }
}

/// `{dataUrl, preview, mime, blobSize}`.
fn plain(v: &Value, what: &str) -> Result<Plain, CoreError> {
    let o = object(v, what)?;
    let blob_size = match o.get("blobSize") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(number(s)),
        Some(_) => return Err(bad("`blobSize` is no number text".into())),
    };
    Ok(Plain { data_url: opt_text(o, "dataUrl")?, preview: opt_text(o, "preview")?, mime: opt_text(o, "mime")?, blob_size })
}

fn carry_json(c: Carry) -> Value {
    match c {
        Carry::Keep => json!({ "do": "keep" }),
        Carry::Inline(mime) => json!({ "do": "inline", "mime": mime }),
        Carry::External => json!({ "do": "external" }),
        Carry::PutBlob { kind, mime, new_id } => json!({ "do": "putBlob", "kind": kind, "mime": mime, "newId": new_id }),
        Carry::Put { kind, head, new_id } => json!({ "do": "put", "kind": kind, "head": head, "newId": new_id }),
    }
}

/// `{"chatmediaform": {"q": "…", "a": "<arguments as JSON text>"}}`.
pub fn query(v: &Value) -> Result<Value, CoreError> {
    let (q, mut m) = Members::tagged(v.clone(), "q", "chatmediaform question").map_err(bad)?;
    let a = m.string("a").map_err(bad)?;
    m.done().map_err(bad)?;
    let a: Value = serde_json::from_str(&a).map_err(|e| bad(format!("the arguments: {e}")))?;
    let Value::Object(a) = a else { return Err(bad("the arguments are no object".into())) };
    let msg = || carrier(a.get("msg").unwrap_or(&Value::Null), "msg");
    Ok(match q.as_str() {
        "kindOf" => json!(kind_of(opt_text(&a, "type")?.as_deref(), opt_text(&a, "mime")?.as_deref())),
        "head" => {
            let lead = opt_text(&a, "lead")?.ok_or_else(|| bad("`lead` is no text".into()))?;
            json!(head(&lead, opt_text(&a, "mime")?.as_deref()))
        }
        "carry" => carry_json(carry(flag(&a, "external")?, &msg()?)),
        "resolve" => match resolve(flag(&a, "wire")?, &msg()?, stored(&a)?) {
            None => Value::Null,
            Some((from, head)) => json!({ "from": from, "head": head }),
        },
        "forWire" => json!(for_wire(&msg()?, stored(&a)?)),
        "bytes" => json!(bytes(&msg()?)),
        "hasMedia" => json!(has_media(&msg()?)),
        "fill" => {
            let existing = match a.get("existing") {
                None | Some(Value::Null) => None,
                Some(e) => Some(carrier(e, "existing")?),
            };
            json!(fill(existing.as_ref(), &carrier(a.get("incoming").unwrap_or(&Value::Null), "incoming")?))
        }
        "retrieved" => {
            let (mime, kind, form) = retrieved(opt_text(&a, "mime")?.as_deref(), opt_text(&a, "blobType")?.as_deref(), size(&a, "size")?, opt_text(&a, "type")?.as_deref());
            json!({ "mime": mime, "kind": kind, "form": form })
        }
        "mimeOf" => json!(first_of(opt_text(&a, "mime")?.as_deref(), opt_text(&a, "blobType")?.as_deref())),
        "blobOf" => json!(blob_of(stored(&a)?)),
        "held" => json!(held(Held { blob: flag(&a, "blob")?, data_url: flag(&a, "dataUrl")? })),
        "afterRead" => {
            let (reseal, cache) = after_read(flag(&a, "sealed")?, flag(&a, "blob")?, flag(&a, "dataUrl")?, flag(&a, "preview")?);
            json!({ "reseal": reseal, "cache": cache })
        }
        "reseal" => {
            let legacy = plain(a.get("legacy").unwrap_or(&Value::Null), "legacy")?;
            let cur = match a.get("cur") {
                None | Some(Value::Null) => None,
                Some(c) => Some((flag(object(c, "cur")?, "sealed")?, plain(c, "cur")?)),
            };
            json!(reseal(cur.as_ref().map(|(s, p)| (*s, p)), &legacy))
        }
        other => return Err(bad(format!("no question `{other}`"))),
    })
}
