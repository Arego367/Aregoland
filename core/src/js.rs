//! JavaScript's value rules, for the module cards (N2, 3642bf). A card's core
//! module must store the bytes and give the answers the web app gave, and the
//! web app's code leans on JavaScript's coercions — `Number(v)`, truthiness,
//! `===`, object member order. The JSON text helpers live with the sync engine
//! that needed them first (`transport::sync::json`) and are re-exported here,
//! so a module card names one place.

use serde_json::Value;

pub use crate::transport::sync::json::{iso, js_members, js_num, js_str, parse_iso, raw_elements, raw_members, JsObject};

/// JavaScript's `Number(v)` for a JSON value: `null`, `false`, `""` and `[]`
/// are 0, `true` is 1, a string is read after trimming (decimal, `0x`/`0o`/`0b`,
/// `Infinity`), an array is the number of its `String()`, an object is NaN.
pub fn js_number(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => *b as u8 as f64,
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => string_to_number(s),
        Value::Array(items) => match items.as_slice() {
            [] => 0.0,
            [one] => match one {
                // `String([x])` is `String(x)`, `String([null])` is "".
                Value::Null => 0.0,
                Value::Array(_) => js_number(one),
                Value::Object(_) => f64::NAN,
                _ => string_to_number(&js_string(one)),
            },
            _ => f64::NAN, // "a,b"
        },
        Value::Object(_) => f64::NAN,
    }
}

/// `String(v)` for a JSON value.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.as_f64().map(js_num).unwrap_or_else(|| n.to_string()),
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// ECMA-262 StringToNumber: whitespace trimmed, empty is 0.
fn string_to_number(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if t.is_empty() {
        return 0.0;
    }
    let radix = |digits: &str, r: u32| u64::from_str_radix(digits, r).map(|n| n as f64).unwrap_or(f64::NAN);
    match t.get(..2) {
        Some("0x" | "0X") => return radix(&t[2..], 16),
        Some("0o" | "0O") => return radix(&t[2..], 8),
        Some("0b" | "0B") => return radix(&t[2..], 2),
        _ => {}
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    // Rust also reads "inf", "nan" and "1_0"-free forms JavaScript refuses.
    if t.bytes().any(|b| b.is_ascii_alphabetic() && !matches!(b, b'e' | b'E')) {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

/// JavaScript truthiness of a JSON value (`undefined` is `None`, falsy).
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `v.k` of a parsed value (`undefined` for a non-object or a missing member).
pub fn member<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    v.and_then(|o| o.as_object()).and_then(|o| o.get(k))
}

/// `a ?? b`: `a` unless it is `undefined` or `null`.
pub fn or_nullish(a: Option<&Value>, b: Value) -> Value {
    match a {
        None | Some(Value::Null) => b,
        Some(v) => v.clone(),
    }
}

/// A relational comparison `a OP b` of a stored value against a number, as
/// JavaScript does it for the values the app stores: a number compares, a
/// numeric string is read, `undefined` and anything NaN compare false.
pub fn num_of(v: Option<&Value>) -> Option<f64> {
    let n = match v? {
        Value::Number(n) => n.as_f64()?,
        other @ (Value::String(_) | Value::Bool(_) | Value::Null | Value::Array(_)) => js_number(other),
        Value::Object(_) => return None,
    };
    (!n.is_nan()).then_some(n)
}

/// `typeof v === "number"`: the number, or `None`.
pub fn as_js_number(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// `JSON.parse(text)`, `None` where JavaScript throws.
pub fn parse(text: &str) -> Option<Value> {
    serde_json::from_str(text).ok()
}

/// HTML's forgiving `atob`: ASCII white space dropped, up to two `=` at a
/// length of 4n dropped, a length of 4n+1 or a stray character throws
/// (`None`), the bits past the last whole byte ignored. (Moved here from the
/// app lock part, 3642 P2P step: the P2P line's text form reads it too.)
pub fn atob(s: &str) -> Option<Vec<u8>> {
    let mut t: Vec<u8> = s.bytes().filter(|b| !matches!(b, b'\t' | b'\n' | 0x0c | b'\r' | b' ')).collect();
    if !s.is_ascii() {
        return None;
    }
    if t.len() % 4 == 0 {
        for _ in 0..2 {
            if t.last() == Some(&b'=') {
                t.pop();
            }
        }
    }
    if t.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(t.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in t {
        let d = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        acc = (acc << 6) | d as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn number_as_javascript_reads_it() {
        for (v, want) in [
            (json!(null), 0.0),
            (json!(false), 0.0),
            (json!(true), 1.0),
            (json!(""), 0.0),
            (json!(" 6 "), 6.0),
            (json!("0x10"), 16.0),
            (json!("1e2"), 100.0),
            (json!([]), 0.0),
            (json!([16]), 16.0),
            (json!([[16]]), 16.0),
            (json!([null]), 0.0),
            (json!([""]), 0.0),
        ] {
            assert_eq!(js_number(&v), want, "{v}");
        }
        for v in [json!("x"), json!("inf"), json!("nan"), json!([1, 2]), json!({}), json!([{}]), json!("0x")] {
            assert!(js_number(&v).is_nan(), "{v}");
        }
    }

    #[test]
    fn truthiness() {
        assert!(!truthy(None));
        assert!(!truthy(Some(&json!(0))));
        assert!(!truthy(Some(&json!(""))));
        assert!(truthy(Some(&json!("0"))));
        assert!(truthy(Some(&json!([]))));
        assert!(truthy(Some(&json!({}))));
    }
}

/// `Date.parse` of the form `toISOString` writes (`YYYY-MM-DDTHH:mm:ss.sssZ`,
/// years 0000–9999) — V8 takes day 29–31 of any month and counts on into the
/// next one, as the day arithmetic here does. Anything else: `None` (asked).
pub fn iso_form_ms(s: &[u16]) -> Option<f64> {
    if s.len() != 24 {
        return None;
    }
    let t = crate::jsv::jv::lossy(s);
    let b = t.as_bytes();
    if b.len() != 24 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || b[19] != b'.' || b[23] != b'Z' {
        return None;
    }
    let num = |from: usize, len: usize| -> Option<i64> {
        let d = &b[from..from + len];
        d.iter().all(u8::is_ascii_digit).then(|| d.iter().fold(0i64, |n, c| n * 10 + (c - b'0') as i64))
    };
    let (y, mo, d) = (num(0, 4)?, num(5, 2)?, num(8, 2)?);
    let (h, mi, se, ms) = (num(11, 2)?, num(14, 2)?, num(17, 2)?, num(20, 3)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 59 {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    Some((days * 86_400_000 + h * 3_600_000 + mi * 60_000 + se * 1000 + ms) as f64)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}
