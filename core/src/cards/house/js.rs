//! The JavaScript the house store's web code leaned on, beyond card 4's
//! ([`crate::cards::people::js`]): `??`, a member set in strict code with the
//! `__proto__` rule, and the arguments the adapter hands over as JSON text.

use crate::cards::people::js::{self as pjs, type_err};
use crate::js::JsObject;
use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

pub type R<T> = Result<T, CoreError>;

/// `v == null` (`undefined` is `None`).
pub fn nullish(v: Option<&Jv>) -> bool {
    matches!(v, None | Some(Jv::Null))
}

/// `a ?? b`.
pub fn or(a: Option<&Jv>, b: Jv) -> Jv {
    if nullish(a) { b } else { a.unwrap().clone() }
}

/// `typeof v === "object" && v !== null` (arrays included).
pub fn is_object(v: Option<&Jv>) -> bool {
    matches!(v, Some(Jv::Obj(_)) | Some(Jv::Arr(_)))
}

/// `typeof v === "string"` and its units.
pub fn text(v: Option<&Jv>) -> Option<&[u16]> {
    v.and_then(Jv::as_str)
}

/// `v?.k` — `null`/`undefined` give `undefined`, a primitive or an array has
/// none of the members this code reads.
pub fn opt(v: Option<&Jv>, k: &str) -> Option<Jv> {
    match v {
        Some(Jv::Obj(o)) => o.get(k).cloned(),
        _ => None,
    }
}

/// `obj[k] = v` in strict code on what a store held: an object takes the
/// member — except `__proto__` that is not an own member, which sets the
/// prototype and writes nothing JSON shows; an array takes an index (a hole
/// reads `null`), `length` truncates or grows it, any other name stays out of
/// its JSON; a primitive or `null` throws.
pub fn assign(all: &mut Jv, k: &str, v: Jv) -> R<()> {
    match all {
        Jv::Obj(o) => {
            if k == "__proto__" && !o.contains(k) {
                return Ok(());
            }
            o.set(k, v);
            Ok(())
        }
        Jv::Arr(a) if k == "length" => {
            // `arr.length = v`: only a value whose number is a valid length.
            let n = pjs::number(Some(&v));
            if n.is_nan() || n < 0.0 || n.fract() != 0.0 || n > u32::MAX as f64 {
                return Err(CoreError::Format("RangeError: Invalid array length".into()));
            }
            a.resize(n as usize, Jv::Null);
            Ok(())
        }
        Jv::Arr(_) => pjs::set_member(all, k, v),
        _ => Err(type_err()),
    }
}

/// `delete obj[k]` (own members only; a prototype name is a no-op).
pub fn delete(all: &mut Jv, k: &str) -> R<()> {
    pjs::delete_member(all, k)
}

/// `{...v}` minus the names in `drop`.
pub fn rest(v: &Jv, drop: &[&str]) -> JsObject<Jv> {
    let mut o = v.spread();
    for k in drop {
        o.remove(k);
    }
    o
}

/// `Array.isArray(v) ? v : None`.
pub fn arr(v: Option<&Jv>) -> Option<&Vec<Jv>> {
    match v {
        Some(Jv::Arr(a)) => Some(a),
        _ => None,
    }
}

/// SameValueZero of two values JSON made (two objects are never the same).
pub fn same(a: &Jv, b: &Jv) -> bool {
    a.strict_eq(b)
}

/// A member the adapter hands over as JSON text: absent or `null` text is
/// `undefined`; text that is no JSON is the adapter's fault.
pub fn arg(m: &mut Members, k: &str) -> R<Option<Jv>> {
    match m.opt_string(k).map_err(super::bad)? {
        None => Ok(None),
        Some(t) => pjs::parse(&t).map(Some),
    }
}

/// The same, required.
pub fn need(m: &mut Members, k: &str) -> R<Jv> {
    let t = m.string(k).map_err(super::bad)?;
    pjs::parse(&t)
}

/// A plain string member.
pub fn string(m: &mut Members, k: &str) -> R<String> {
    m.string(k).map_err(super::bad)
}

pub fn boolean(m: &mut Members, k: &str) -> R<bool> {
    m.bool(k).map_err(super::bad)
}

/// A string as a value.
pub fn s(t: &str) -> Jv {
    Jv::Str(u16s(t))
}

/// `[...v]` of a value: an array's elements, a string's code points, else a
/// TypeError (not iterable).
pub fn iterate(v: &Jv) -> R<Vec<Jv>> {
    match v {
        Jv::Arr(a) => Ok(a.clone()),
        Jv::Str(_) => v.iterate().map_err(|_| type_err()),
        _ => Err(type_err()),
    }
}

/// `String(v)` as UTF-16.
pub fn string_of(v: Option<&Jv>) -> U16 {
    match v {
        Some(Jv::Str(s)) => s.clone(),
        other => u16s(&pjs::key_of(other)),
    }
}

/// A value's answer: its JSON text, `null` for `undefined`.
pub fn answer(v: Option<Jv>) -> serde_json::Value {
    match v {
        None => serde_json::Value::Null,
        Some(v) => serde_json::Value::String(v.text()),
    }
}
