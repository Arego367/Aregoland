//! The JavaScript the people card's web code leaned on (3882a): reading a
//! member the way `v.k` / `v[k]` does, the `in` operator, `includes`, the
//! store door's ways (`readLocal`, `localStorage.getItem`, `writeLocal`,
//! `dropLocal`) and `Date.parse` of the stamps the app writes.
//!
//! Where today's JavaScript threw a `TypeError` (a member of `null`, a string
//! method on a number, `push` on a stored text), the core refuses with
//! [`TYPE_ERROR`] and the adapter throws the `TypeError`.

use crate::doors::LocalKey;
use crate::jsv::jv::{lossy, u16s, Jv, U16};
use crate::jsv::text;
use crate::viewmodel::{Context, CoreError};

/// What the adapters turn into the `TypeError` JavaScript threw.
pub const TYPE_ERROR: &str = "people-type-error";

pub fn type_err() -> CoreError {
    CoreError::Refused(TYPE_ERROR)
}

/// The names every plain object answers through its prototype: `k in obj`
/// is true for them although the stored object does not hold them.
pub(crate) const OBJECT_PROTOTYPE: [&str; 12] = [
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

/// JavaScript's array index: canonical decimal below 2³²−1.
fn array_index(k: &str) -> Option<usize> {
    if k.is_empty() || k.len() > 10 || !k.bytes().all(|b| b.is_ascii_digit()) || (k.len() > 1 && k.starts_with('0')) {
        return None;
    }
    k.parse::<u64>().ok().filter(|v| *v < u32::MAX as u64).map(|v| v as usize)
}

/// `v.k` / `v[k]` on a parsed value (`None` = `undefined`): `null` and
/// `undefined` throw, a string and an array answer their index and `length`,
/// any other primitive has nothing.
pub fn index(v: Option<&Jv>, k: &str) -> Result<Option<Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(type_err()),
        Some(Jv::Obj(o)) => Ok(o.get(k).cloned()),
        Some(Jv::Arr(a)) => Ok(if k == "length" { Some(Jv::Num(a.len() as f64)) } else { array_index(k).and_then(|i| a.get(i).cloned()) }),
        Some(Jv::Str(s)) => Ok(if k == "length" { Some(Jv::Num(s.len() as f64)) } else { array_index(k).and_then(|i| s.get(i).map(|u| Jv::Str(vec![*u]))) }),
        Some(_) => Ok(None),
    }
}

/// `v.k` for the members this card reads off a record (never `length` or an
/// index): `null`/`undefined` throw, a primitive or an array has none.
pub fn prop<'a>(v: Option<&'a Jv>, k: &str) -> Result<Option<&'a Jv>, CoreError> {
    match v {
        None | Some(Jv::Null) => Err(type_err()),
        Some(Jv::Obj(o)) => Ok(o.get(k)),
        Some(_) => Ok(None),
    }
}

/// `k in v`: on an object its own members and the prototype's names; on an
/// array its indices, `length` and the same names; anything else throws.
pub fn has_in(v: &Jv, k: &str) -> Result<bool, CoreError> {
    match v {
        Jv::Obj(o) => Ok(o.contains(k) || OBJECT_PROTOTYPE.contains(&k)),
        Jv::Arr(a) => Ok(k == "length" || array_index(k).is_some_and(|i| i < a.len()) || OBJECT_PROTOTYPE.contains(&k)),
        _ => Err(type_err()),
    }
}

pub fn truthy(v: Option<&Jv>) -> bool {
    v.is_some_and(Jv::truthy)
}

/// `a === b` (`undefined` is `None`); two parsed objects are never the same.
pub fn same(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => a.strict_eq(b),
        _ => false,
    }
}

/// `v === s` for a string `s`.
pub fn is_text(v: Option<&Jv>, s: &str) -> bool {
    v.is_some_and(|v| v.is_str(s))
}

pub fn as_str(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

pub fn trim(s: &[u16]) -> U16 {
    text::trim(s).to_vec()
}

/// `String(v)` the way a property key is made of it.
pub fn key_of(v: Option<&Jv>) -> String {
    match v {
        None => "undefined".into(),
        Some(Jv::Str(s)) => lossy(s),
        Some(Jv::Null) => "null".into(),
        Some(Jv::Bool(b)) => b.to_string(),
        Some(Jv::Num(n)) if n.is_nan() => "NaN".into(),
        Some(Jv::Num(n)) if n.is_infinite() => (if *n > 0.0 { "Infinity" } else { "-Infinity" }).into(),
        Some(Jv::Num(n)) => crate::js::js_num(*n),
        Some(Jv::Arr(a)) => a.iter().map(|x| if matches!(x, Jv::Null) { String::new() } else { key_of(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Jv::Obj(_)) => "[object Object]".into(),
    }
}

/// `list.includes(x)` on whatever the store held: an array compares
/// (SameValueZero), a string searches `String(x)` in itself, anything else
/// has no `includes` and throws.
pub fn includes(list: &Jv, x: Option<&Jv>) -> Result<bool, CoreError> {
    match list {
        Jv::Arr(a) => Ok(match x {
            None => false,
            Some(x) => a.iter().any(|v| v.strict_eq(x)),
        }),
        Jv::Str(s) => {
            let needle = u16s(&key_of(x));
            Ok(needle.is_empty() || s.windows(needle.len()).any(|w| w == needle.as_slice()))
        }
        _ => Err(type_err()),
    }
}

/// `{...base}` then `k: v` set — an existing member keeps its place.
pub fn with_member(base: &Jv, k: &str, v: Jv) -> Jv {
    let mut o = base.spread();
    o.set(k, v);
    Jv::Obj(o)
}

/// `Date.parse(v)` for the stamps the app writes (ISO forms, date-only as
/// UTC); `None` is NaN. A non-string is NaN too — JavaScript would read its
/// `String()` with its legacy parser, which no writer of these stores feeds.
pub fn date_ms(v: Option<&Jv>) -> Option<f64> {
    as_str(v).and_then(|s| crate::js::parse_iso(&lossy(s))).map(|ms| ms as f64)
}

// ── the store door, as `local-store.ts` names its ways ─────────────────────

/// `readLocal(key)`: what the app meant to store (a refused write waiting
/// on the web's shelf counts).
pub fn read(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `localStorage.getItem(key)`: what the store really holds, past the shelf.
/// For a permission only (6912): a list read this way and written back loses
/// the entry whose write the full store refused.
pub fn committed(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `writeLocal(key, text)`: `true` when the store took it.
pub fn write(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok()
}

/// `dropLocal(key)`.
pub fn drop(cx: &Context, key: &LocalKey) {
    let _ = cx.store.remove(key);
}

/// JSON text the web handed over; text that is not JSON is the adapter's
/// fault, never the person's.
pub fn parse(text: &str) -> Result<Jv, CoreError> {
    Jv::parse(text).ok_or_else(|| CoreError::Format("people: an argument is no JSON text".into()))
}

/// The record a caller's object becomes after `JSON.parse(raw)` of a stored
/// text: `None` where JavaScript threw.
pub fn parse_stored(raw: &str) -> Option<Jv> {
    Jv::parse(raw)
}

// ── an object literal while it is built ─────────────────────────────────────

/// `{...a, k: v, …}` while it is built: a member may hold `undefined`
/// (`None`), which keeps its place but `JSON.stringify` leaves out.
pub type Lit = crate::js::JsObject<Option<Jv>>;

/// A caller's object as the adapter hands it: its JSON text and
/// `Object.keys` (members set to `undefined` are only in the keys).
pub fn lit_of(text: &str, keys: Option<&[String]>) -> Result<Lit, CoreError> {
    let v = parse(text)?;
    Ok(lit_from(&v, keys))
}

pub fn lit_from(v: &Jv, keys: Option<&[String]>) -> Lit {
    let mut r = Lit::new();
    if let (Jv::Obj(o), Some(keys)) = (v, keys) {
        for k in keys {
            r.set(k, o.get(k).cloned());
        }
    }
    for (k, x) in v.spread().iter() {
        if !r.contains(k) {
            r.set(k, Some(x.clone()));
        }
    }
    r
}

pub fn lit_get<'a>(r: &'a Lit, k: &str) -> Option<&'a Jv> {
    r.get(k).and_then(Option::as_ref)
}

/// `{...a}` of a literal into another (undefined members included).
pub fn lit_spread(into: &mut Lit, from: &Lit) {
    for (k, v) in from.iter() {
        into.set(k, v.clone());
    }
}

/// The value JSON makes of it: undefined members left out.
pub fn lit_jv(r: &Lit) -> Jv {
    let mut o = crate::js::JsObject::new();
    for (k, v) in r.iter() {
        if let Some(v) = v {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// `Number(v)` of a parsed value (`undefined` is NaN).
pub fn number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Jv::Num(n)) => *n,
        Some(x) => crate::js::js_number(&x.to_value()),
    }
}

/// `typeof v === "number"` and its value.
pub fn num_of(v: Option<&Jv>) -> Option<f64> {
    match v {
        Some(Jv::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `a + b` where `b` is a number: a string concatenates, anything else adds.
pub fn plus_num(a: Option<&Jv>, b: f64) -> Jv {
    match a {
        Some(Jv::Str(s)) => {
            let mut out = s.clone();
            out.extend(u16s(&crate::js::js_num(b)));
            Jv::Str(out)
        }
        Some(Jv::Arr(_)) | Some(Jv::Obj(_)) => Jv::Str(u16s(&format!("{}{}", key_of(a), crate::js::js_num(b)))),
        other => Jv::Num(number(other) + b),
    }
}

/// A number as JavaScript holds it for JSON (NaN and ±Infinity become `null`).
pub fn num_jv(n: f64) -> Jv {
    Jv::Num(n)
}

// ── member writes in strict code (the notes, the contact status) ───────────

/// `all[id] = v` in strict code: an object takes it, an array takes an
/// index (holes read `null` in JSON) and keeps any other name out of its
/// JSON, a primitive throws.
pub fn set_member(all: &mut Jv, id: &str, v: Jv) -> Result<(), CoreError> {
    match all {
        Jv::Obj(o) => o.set(id, v),
        Jv::Arr(a) => {
            if let Some(i) = array_index(id) {
                if i >= a.len() {
                    a.resize(i + 1, Jv::Null);
                }
                a[i] = v;
            }
        }
        _ => return Err(type_err()),
    }
    Ok(())
}

/// `delete all[id]` in strict code: an object loses the member, an array's
/// index becomes a hole; a string's own index or an array's `length` cannot
/// go (throws); anything else is a no-op.
pub fn delete_member(all: &mut Jv, id: &str) -> Result<(), CoreError> {
    match all {
        Jv::Obj(o) => {
            o.remove(id);
        }
        Jv::Arr(a) => {
            if id == "length" {
                return Err(type_err());
            }
            if let Some(i) = array_index(id).filter(|i| *i < a.len()) {
                a[i] = Jv::Null;
            }
        }
        Jv::Str(s) => {
            if id == "length" || array_index(id).is_some_and(|i| i < s.len()) {
                return Err(type_err());
            }
        }
        _ => {}
    }
    Ok(())
}


/// `a + b` (the `+` operator) on two parsed values: a string on either side
/// concatenates their `String()`, anything else adds as numbers.
pub fn plus(a: &Jv, b: Option<&Jv>) -> Jv {
    let as_text = |v: Option<&Jv>| -> U16 { u16s(&key_of(v)) };
    match (a, b) {
        (Jv::Str(_), _) | (_, Some(Jv::Str(_))) | (Jv::Arr(_), _) | (Jv::Obj(_), _) | (_, Some(Jv::Arr(_))) | (_, Some(Jv::Obj(_))) => {
            let mut out = match a { Jv::Str(s) => s.clone(), other => as_text(Some(other)) };
            out.extend(match b { Some(Jv::Str(s)) => s.clone(), other => as_text(other) });
            Jv::Str(out)
        }
        _ => Jv::Num(number(Some(a)) + number(b)),
    }
}
