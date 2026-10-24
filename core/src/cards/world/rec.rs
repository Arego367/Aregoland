//! A world record the way the web code holds it: a JavaScript object whose
//! members keep JavaScript's order and may be there with the value
//! `undefined` — `normalizeFilter` writes `fskOverride: undefined` into its
//! place, and a later `{...rec, fskOverride: 6}` fills that place, not the
//! end. `JSON.stringify` leaves such members out. Values are [`Jv`] (UTF-16
//! strings, member order), so `slice` and the stored bytes come out as the
//! web wrote them.

use crate::js::{js_number, parse_iso, JsObject};
use crate::jsv::jv::{lossy, str_text, u16s, Jv, U16};

/// A record: `None` is a member that is there with the value `undefined`.
pub type Rec = JsObject<Option<Jv>>;

/// The members of `Object.prototype` — `k in obj` is true for them on every
/// plain object (`"toString" in {}`), which the list merge's `in` check sees.
const PROTO_NAMES: &[&str] = &[
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

/// `k in obj` for a plain object.
pub fn has_in(o: &JsObject<Jv>, k: &str) -> bool {
    o.contains(k) || PROTO_NAMES.contains(&k)
}

/// `obj[k] = v` on a plain object: `__proto__` is the prototype setter, and
/// a string there is ignored — no member comes of it.
pub fn assign(o: &mut JsObject<Jv>, k: &str, v: Jv) {
    if k != "__proto__" {
        o.set(k, v);
    }
}

/// The record of a parsed value (an object; arrays and primitives are none).
/// `keys` are the caller's `Object.keys(obj)`: members there but not in the
/// text held `undefined`.
pub fn rec_of(v: &Jv, keys: Option<&[String]>) -> Option<Rec> {
    let Jv::Obj(o) = v else { return None };
    let mut r = Rec::new();
    match keys {
        Some(keys) => {
            for k in keys {
                r.set(k, o.get(k).cloned());
            }
            // A member the text has but the key list missed still counts.
            for (k, x) in o.iter() {
                if !r.contains(k) {
                    r.set(k, Some(x.clone()));
                }
            }
        }
        None => {
            for (k, x) in o.iter() {
                r.set(k, Some(x.clone()));
            }
        }
    }
    Some(r)
}

/// `rec.k` (`undefined` = `None`).
pub fn get<'a>(r: &'a Rec, k: &str) -> Option<&'a Jv> {
    r.get(k).and_then(|v| v.as_ref())
}

/// `JSON.stringify(rec)`.
pub fn rec_text(r: &Rec) -> String {
    let mut out = String::from("{");
    let mut first = true;
    for (k, v) in r.iter() {
        let Some(v) = v else { continue };
        if !first {
            out.push(',');
        }
        first = false;
        out.push_str(&str_text(&u16s(k)));
        out.push(':');
        out.push_str(&v.text());
    }
    out.push('}');
    out
}

/// `JSON.stringify(list)` of records.
pub fn list_text(rs: &[Rec]) -> String {
    let mut out = String::from("[");
    for (i, r) in rs.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&rec_text(r));
    }
    out.push(']');
    out
}

/// The record as a plain value (a stamp map or a list member).
pub fn rec_jv(r: &Rec) -> Jv {
    let mut o = JsObject::new();
    for (k, v) in r.iter() {
        if let Some(v) = v {
            o.set(k, v.clone());
        }
    }
    Jv::Obj(o)
}

/// `Date.parse(s)` of a JavaScript string (NaN = `None`); the ISO forms the
/// app writes (`transport::sync::json::parse_iso`).
pub fn date_parse(s: &[u16]) -> Option<f64> {
    parse_iso(&lossy(s)).map(|ms| ms as f64)
}

/// `typeof v === "string" && !Number.isNaN(Date.parse(v))`.
pub fn is_date(v: Option<&Jv>) -> bool {
    v.and_then(Jv::as_str).is_some_and(|s| date_parse(s).is_some())
}

/// `ts(v)`: `v ? Date.parse(v) || 0 : 0`.
pub fn ts(v: Option<&Jv>) -> f64 {
    match v {
        Some(x) if x.truthy() => match x {
            Jv::Str(s) => date_parse(s).unwrap_or(0.0),
            // `Date.parse(String(v))` — no non-string reaches here from a
            // normalized record; JavaScript's fallback forms are not read.
            _ => 0.0,
        },
        _ => 0.0,
    }
}

/// `Number(v)` of a value.
pub fn number(v: Option<&Jv>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Jv::Num(n)) => *n,
        Some(x) => js_number(&x.to_value()),
    }
}

/// `a === b` where `a` may be `undefined`.
pub fn strict_eq(a: Option<&Jv>, b: &Jv) -> bool {
    a.is_some_and(|a| a.strict_eq(b))
}

/// `list.includes(x)` (SameValueZero).
pub fn includes(list: &[Jv], x: Option<&Jv>) -> bool {
    let Some(x) = x else { return false };
    list.iter().any(|v| match (v, x) {
        (Jv::Num(a), Jv::Num(b)) => a == b || (a.is_nan() && b.is_nan()),
        _ => v.strict_eq(x),
    })
}

/// `s.slice(0, max)` on UTF-16 units.
pub fn slice(s: &[u16], max: usize) -> U16 {
    s[..s.len().min(max)].to_vec()
}

/// `String(v)` the way a template literal writes it (`undefined` too).
pub fn js_string(v: Option<&Jv>) -> U16 {
    match v {
        None => u16s("undefined"),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Null) => u16s("null"),
        Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
        Some(Jv::Num(n)) => u16s(&crate::js::js_num(*n).replace("null", if n.is_nan() { "NaN" } else if *n > 0.0 { "Infinity" } else { "-Infinity" })),
        Some(Jv::Arr(a)) => join(a, &u16s(",")),
        Some(Jv::Obj(_)) => u16s("[object Object]"),
    }
}

/// `list.join(sep)`: `null`/`undefined` elements are empty.
pub fn join(a: &[Jv], sep: &[u16]) -> U16 {
    let mut out = Vec::new();
    for (i, v) in a.iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(sep);
        }
        if !matches!(v, Jv::Null) {
            out.extend(js_string(Some(v)));
        }
    }
    out
}

/// `s.toLowerCase()` on UTF-16 units: the well-formed runs through Unicode's
/// full lower-case mapping (final sigma included, as JavaScript does), a lone
/// surrogate stays as it is.
pub fn lower(s: &[u16]) -> U16 {
    let mut out = Vec::with_capacity(s.len());
    let mut run: Vec<u16> = Vec::new();
    let flush = |run: &mut Vec<u16>, out: &mut Vec<u16>| {
        if !run.is_empty() {
            out.extend(String::from_utf16(run).expect("a well-formed run").to_lowercase().encode_utf16());
            run.clear();
        }
    };
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        let high = (0xD800..0xDC00).contains(&u);
        let low = (0xDC00..0xE000).contains(&u);
        if high && i + 1 < s.len() && (0xDC00..0xE000).contains(&s[i + 1]) {
            run.push(u);
            run.push(s[i + 1]);
            i += 2;
            continue;
        }
        if high || low {
            flush(&mut run, &mut out);
            out.push(u);
        } else {
            run.push(u);
        }
        i += 1;
    }
    flush(&mut run, &mut out);
    out
}

/// `hay.includes(needle)` on UTF-16 units.
pub fn contains(hay: &[u16], needle: &[u16]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_keep_places_and_undefined() {
        let v = Jv::parse(r#"{"b":1,"a":2}"#).unwrap();
        let keys: Vec<String> = ["b", "x", "a"].iter().map(|s| s.to_string()).collect();
        let mut r = rec_of(&v, Some(&keys)).unwrap();
        assert_eq!(rec_text(&r), r#"{"b":1,"a":2}"#);
        r.set("x", Some(Jv::Num(6.0)));
        assert_eq!(rec_text(&r), r#"{"b":1,"x":6,"a":2}"#);
    }

    #[test]
    fn lower_and_includes() {
        assert_eq!(lossy(&lower(&u16s("ÄÖÜ Maus ΣΑΣ"))), "äöü maus σας");
        let lone = vec![0xD800, 0x41];
        assert_eq!(lower(&lone), vec![0xD800, 0x61]);
        assert!(contains(&u16s("abc"), &u16s("")));
        assert!(contains(&u16s("abc"), &u16s("bc")));
        assert!(!contains(&u16s("abc"), &u16s("cb")));
    }

    #[test]
    fn strings_as_templates_write_them() {
        assert_eq!(lossy(&js_string(None)), "undefined");
        assert_eq!(lossy(&js_string(Some(&Jv::Num(f64::NAN)))), "NaN");
        assert_eq!(lossy(&join(&[Jv::s("a"), Jv::Null, Jv::Num(1.5)], &u16s(" "))), "a  1.5");
    }
}
