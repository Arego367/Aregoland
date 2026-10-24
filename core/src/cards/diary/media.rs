//! A diary medium (card 12.4, 12.9; from `lib/diary-media.ts`): the sealed
//! record it lies in, and the rules about its bytes.
//!
//! **Sealed at rest (3406).** What lies in the media store is
//! `{id, kind, storedAt, sealed: {v: 1, head}}`: `id`, `kind` and `storedAt`
//! stay open — they are the indexes the backup run and the reduction walk by
//! key cursor without opening a record — and `head` is the JSON text
//! `{dataUrl, preview}` sealed with AES-256-GCM under the device's at-rest
//! key (`formats::sealed_store`), associated data
//! `aregoland-diary-media|<id>|head`, so a record copied under another id
//! does not open. A record that does not open (key lost, record changed or
//! moved) reads as „not here" — never a half-open medium — and the want and
//! cloud paths fetch it again. Records from before 3406 are plaintext; they
//! are read as they are (the web re-seals them on first read).
//!
//! Where the bytes stay: on the web the records lie in IndexedDB
//! (`aregoland-diary-media`), sealed by WebCrypto under a NON-extractable key
//! — the core never sees that key, and a store of megabytes of media is not
//! the core's synchronous store. The web keeps that store and its sealing;
//! this module is the same record for the native apps (their platform key
//! store hands the 32-byte key), proven equal to the web's by
//! `vectors/diary.json` (`sealedRecords`).
//!
//! **The byte rules** (questions, so both platforms answer alike; the web
//! hands in the first characters of a DataURL, never the bytes):
//!
//! * a want is answered only with real bytes: a „preview only" device holds
//!   the record with `dataUrl === ""` — answering with that would store an
//!   empty record on the wanting device and withdraw its want, and the photo
//!   would never arrive (2951e);
//! * arriving bytes count only as a `data:` URL; anything else would
//!   overwrite a want with nothing;
//! * something viewable already here (the original, or this device's own
//!   preview) is kept, and the want counts as answered;
//! * a restored DataURL is a voice note when it is `data:audio…`, else a photo.

use serde_json::{json, Value};

use super::wire::{Members, Read};
use crate::jsv::jv::Jv;
use crate::crypto::{self, CryptoError};
use crate::formats::sealed_store::{self, IdbValue, SealedBytes, IV_LEN};

#[derive(Debug, Clone)]
pub enum MediaQuery {
    /// May the held record answer a want? `held`: `null` (nothing here) or
    /// `{dataUrl}` (its head).
    Answers { held: Option<Value> },
    /// Arriving bytes `{id, kind, dataUrl}` (`dataUrl` its head): the kind to
    /// store them as, or `null` when they do not count.
    Accept { media: Option<Value> },
    /// Is something viewable here already? `existing`: `null` or
    /// `{dataUrl, preview}` (heads).
    Viewable { existing: Option<Value> },
    /// The kind of a DataURL the backup restores.
    KindOf { data_url: String },
}

impl MediaQuery {
    pub(super) fn read(q: &str, mut m: Members) -> Read<MediaQuery> {
        let a = match q {
            "answers" => MediaQuery::Answers { held: m.value("held") },
            "accept" => MediaQuery::Accept { media: m.value("media") },
            "viewable" => MediaQuery::Viewable { existing: m.value("existing") },
            "kindOf" => MediaQuery::KindOf { data_url: m.string("dataUrl")? },
            _ => return m.unknown(),
        };
        m.done()?;
        Ok(a)
    }
}

fn jv(v: &Option<Value>) -> Jv {
    v.as_ref().map(Jv::from_value).unwrap_or(Jv::Null)
}

fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

fn starts_with(v: Option<&Jv>, prefix: &str) -> Option<bool> {
    let s = v?.as_str()?;
    let p: Vec<u16> = prefix.encode_utf16().collect();
    Some(s.starts_with(&p))
}

/// What a restored DataURL is.
pub fn kind_of(data_url: &str) -> &'static str {
    if data_url.starts_with("data:audio") {
        "voice"
    } else {
        "photo"
    }
}

pub(super) fn query(q: MediaQuery) -> Value {
    match q {
        MediaQuery::Answers { held } => {
            let held = jv(&held);
            json!(held.truthy() && truthy(held.get("dataUrl")))
        }
        MediaQuery::Accept { media } => {
            let m = jv(&media);
            if !m.truthy() || m.get("id").and_then(Jv::as_str).is_none() || starts_with(m.get("dataUrl"), "data:") != Some(true) {
                return Value::Null;
            }
            json!(if m.get("kind").is_some_and(|k| k.is_str("voice")) { "voice" } else { "photo" })
        }
        MediaQuery::Viewable { existing } => {
            let e = jv(&existing);
            json!(e.truthy() && (truthy(e.get("dataUrl")) || truthy(e.get("preview"))))
        }
        MediaQuery::KindOf { data_url } => json!(kind_of(&data_url)),
    }
}

// ── the record (native) ─────────────────────────────────────────────────────

/// A medium as every reader gets it, opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiaryMedia {
    pub id: String,
    /// `"photo"` or `"voice"`.
    pub kind: String,
    /// The DataURL; `""` on a „preview only" device (the original lies in
    /// the own cloud).
    pub data_url: String,
    /// The small mirror image, only on a reduced device.
    pub preview: Option<String>,
    pub stored_at: String,
}

/// A record as it lies in the store, sealed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedMedia {
    pub id: String,
    pub kind: String,
    pub stored_at: String,
    pub head: SealedBytes,
}

/// What lies under an id: sealed, or a plaintext record from before 3406.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoredMedia {
    Sealed(SealedMedia),
    Legacy(DiaryMedia),
}

/// The associated data of a record's head: what the sealed piece IS.
pub fn aad(id: &str) -> String {
    format!("aregoland-diary-media|{id}|head")
}

/// `JSON.stringify({ dataUrl, preview })` — an absent preview is left out.
pub fn head_text(data_url: &str, preview: Option<&str>) -> String {
    let mut o = Jv::obj();
    o.set("dataUrl", Jv::s(data_url));
    if let Some(p) = preview {
        o.set("preview", Jv::s(p));
    }
    Jv::Obj(o).text()
}

/// Seals a medium under the at-rest key, with a fresh IV.
pub fn seal(key: &[u8; 32], m: &DiaryMedia) -> crypto::Result<SealedMedia> {
    seal_with(key, m, &crypto::random::<IV_LEN>()?)
}

/// [`seal`] with the IV given — for vectors only.
pub fn seal_with(key: &[u8; 32], m: &DiaryMedia, iv: &[u8; IV_LEN]) -> crypto::Result<SealedMedia> {
    let head = sealed_store::seal_text_with(key, &head_text(&m.data_url, m.preview.as_deref()), &aad(&m.id), iv)?;
    Ok(SealedMedia { id: m.id.clone(), kind: m.kind.clone(), stored_at: m.stored_at.clone(), head })
}

/// Opens a stored record. `None` when it does not open — key lost, a byte
/// changed, the record copied under another id: that reads as „not here".
pub fn open(key: &[u8; 32], stored: &StoredMedia) -> Option<DiaryMedia> {
    match stored {
        StoredMedia::Legacy(m) => Some(m.clone()),
        StoredMedia::Sealed(r) => {
            let text = sealed_store::open_text(key, &r.head, &aad(&r.id)).ok()?;
            let head = Jv::parse(&text)?;
            let field = |k: &str| head.get(k).and_then(Jv::as_str).map(crate::jsv::jv::lossy);
            Some(DiaryMedia {
                id: r.id.clone(),
                kind: r.kind.clone(),
                data_url: field("dataUrl").unwrap_or_default(),
                preview: field("preview"),
                stored_at: r.stored_at.clone(),
            })
        }
    }
}

fn idb_str(s: &str) -> IdbValue {
    IdbValue::String(s.to_string())
}

/// The record as the store keeps it (`{id, kind, storedAt, sealed: {v: 1,
/// head: {iv: Uint8Array, data: ArrayBuffer}}}`, the IndexedDB value).
pub fn to_idb(r: &SealedMedia) -> IdbValue {
    let head = IdbValue::Object(vec![("iv".into(), IdbValue::Uint8Array(r.head.iv.to_vec())), ("data".into(), IdbValue::ArrayBuffer(r.head.data.clone()))]);
    let sealed = IdbValue::Object(vec![("v".into(), IdbValue::Number(1.into())), ("head".into(), head)]);
    IdbValue::Object(vec![
        ("id".into(), idb_str(&r.id)),
        ("kind".into(), idb_str(&r.kind)),
        ("storedAt".into(), idb_str(&r.stored_at)),
        ("sealed".into(), sealed),
    ])
}

/// Reads a stored record. A record whose `sealed.head` is not a sealed
/// value (`isSealedBytes`) is refused, never read as plaintext.
pub fn from_idb(v: &IdbValue) -> Result<StoredMedia, CryptoError> {
    let IdbValue::Object(o) = v else { return Err(CryptoError::Input("diary media: a record is an object")) };
    let get = |k: &str| o.iter().find(|(n, _)| n == k).map(|(_, v)| v);
    let text = |k: &str| match get(k) {
        Some(IdbValue::String(s)) => Some(s.clone()),
        _ => None,
    };
    let id = text("id").ok_or(CryptoError::Input("diary media: no id"))?;
    let kind = text("kind").unwrap_or_default();
    let stored_at = text("storedAt").unwrap_or_default();
    match get("sealed") {
        None | Some(IdbValue::Null) => Ok(StoredMedia::Legacy(DiaryMedia {
            id,
            kind,
            data_url: text("dataUrl").unwrap_or_default(),
            preview: text("preview"),
            stored_at,
        })),
        Some(IdbValue::Object(s)) => {
            let head = s.iter().find(|(n, _)| n == "head").map(|(_, v)| v);
            let Some(IdbValue::Object(h)) = head else { return Err(CryptoError::Input("diary media: no sealed head")) };
            let iv = h.iter().find(|(n, _)| n == "iv").map(|(_, v)| v);
            let data = h.iter().find(|(n, _)| n == "data").map(|(_, v)| v);
            match (iv, data) {
                (Some(IdbValue::Uint8Array(iv)), Some(IdbValue::ArrayBuffer(data))) if iv.len() == IV_LEN => {
                    let mut ivb = [0u8; IV_LEN];
                    ivb.copy_from_slice(iv);
                    Ok(StoredMedia::Sealed(SealedMedia { id, kind, stored_at, head: SealedBytes { iv: ivb, data: data.clone() } }))
                }
                _ => Err(CryptoError::Input("diary media: the head is not a sealed value")),
            }
        }
        Some(_) => Err(CryptoError::Input("diary media: the sealed part is not an object")),
    }
}
