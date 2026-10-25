//! What the vault's lists beside the entries share (3828): a list stored as
//! one JSON array under its key, read the way the web read it, written back
//! whole, and the values the web hands in as JSON text.

use serde::Serialize;
use serde_json::Value;

use crate::doors::LocalKey;
use crate::jsv::jv::{type_error, Jv};
use crate::store::StoreError;
use crate::viewmodel::{Context, CoreError};

/// A value handed in as JSON text; `None` stays `undefined`.
pub fn value(text: &Option<String>, what: &str) -> Result<Option<Jv>, CoreError> {
    match text {
        None => Ok(None),
        Some(t) => Jv::parse(t).map(Some).ok_or_else(|| CoreError::Format(format!("{what}: a value is no JSON"))),
    }
}

/// A list handed in (`items.filter`): anything else throws.
pub fn list(text: &Option<String>, what: &str) -> Result<Vec<Jv>, CoreError> {
    match value(text, what)? {
        Some(Jv::Arr(a)) => Ok(a),
        _ => Err(type_error("items.filter is not a function")),
    }
}

/// The stored text of `key`. A sealed value that does not open is an error,
/// never an empty list (`entries::load` says why); a store that cannot answer
/// reads as nothing, as `readLocal` does.
pub fn raw(cx: &Context, key: &LocalKey) -> Result<Option<String>, CoreError> {
    match cx.store.get(key) {
        Ok(v) => Ok(v.and_then(|b| String::from_utf8(b).ok())),
        Err(e @ StoreError::Sealed(_)) => Err(CoreError::Store(e)),
        Err(StoreError::Backend(_)) => Ok(None),
    }
}

/// `raw ? JSON.parse(raw) : []`, kept when an array, rows of another shape
/// left out; broken text reads as no rows.
pub fn load(cx: &Context, key: &LocalKey, keep: impl Fn(&Jv) -> bool) -> Result<Vec<Jv>, CoreError> {
    Ok(match raw(cx, key)?.as_deref() {
        None | Some("") => Vec::new(),
        Some(t) => match Jv::parse(t) {
            Some(Jv::Arr(a)) => a.into_iter().filter(|e| keep(e)).collect(),
            _ => Vec::new(),
        },
    })
}

/// `writeLocal(key, JSON.stringify(v))`: `false` when the store did not take it.
pub fn save(cx: &Context, key: &LocalKey, v: &Jv) -> bool {
    cx.store.put(key, v.text().as_bytes()).is_ok()
}

/// `e.id === id` (an id left out never matches a stored one).
pub fn same_id(e: &Jv, id: Option<&Jv>) -> bool {
    match (e.get("id"), id) {
        (Some(a), Some(b)) => a.strict_eq(b),
        (None, None) => true,
        _ => false,
    }
}

pub fn text_of(v: Option<&Jv>) -> Value {
    v.map(|v| Value::String(v.text())).unwrap_or(Value::Null)
}

pub fn done(v: impl Serialize) -> Value {
    serde_json::to_value(v).expect("a plain answer")
}

/// The answer of a writer that stores one record.
#[derive(Debug, Clone, Serialize)]
pub struct Saved {
    /// The record as stored (text), `null` when nothing was stored.
    pub entry: Option<String>,
    /// A write was tried — the web fires its change event then.
    pub wrote: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Removed {
    pub removed: bool,
    pub wrote: bool,
}

pub fn saved(entry: Option<&Jv>, wrote: bool) -> (Value, bool) {
    (done(Saved { entry: entry.map(Jv::text), wrote }), wrote)
}

pub fn removed(removed: bool, wrote: bool) -> (Value, bool) {
    (done(Removed { removed, wrote }), wrote)
}

/// `typeof v === "string"`.
pub fn is_str(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Str(_)))
}

/// `v === undefined || typeof v === "string"`.
pub fn opt_str(v: Option<&Jv>) -> bool {
    v.is_none() || is_str(v)
}

/// `!!v && typeof v === "object"` (an array is an object too).
pub fn is_object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_) | Jv::Arr(_)))
}

/// A string's units in `[a-z0-9…]` terms: ASCII digits only (`\d`).
pub fn all_digits(s: &[u16]) -> bool {
    !s.is_empty() && s.iter().all(|&u| (0x30..=0x39).contains(&u))
}
