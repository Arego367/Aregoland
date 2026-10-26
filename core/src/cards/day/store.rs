//! The store door as card 5's stores meet it (3897a): `readLocal` (a write
//! the browser refused is read back from the web's shelf), `localStorage.getItem`
//! (past the shelf — the counter-proposal inbox and the widget filter read so),
//! `writeLocal`, and `JSON.stringify` of a value that crossed the border with
//! its `undefined` members marked ([`super::js`]): a member holding
//! `undefined` is left out, an element holding it is `null`, a number JSON has
//! no word for is `null`, and numbers read as `Number::toString` writes them.

use crate::doors::LocalKey;
use crate::jsv::jv::{write_str, Jv};
use crate::viewmodel::Context;

use super::js::is_undef;

/// `readLocal(key)`.
pub fn read(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `localStorage.getItem(key)`: what the store really holds.
pub fn committed(cx: &Context, key: &LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `writeLocal(key, text)`: `true` when the store took it.
pub fn write(cx: &Context, key: &LocalKey, text: &str) -> bool {
    cx.store.put(key, text.as_bytes()).is_ok()
}

/// `JSON.stringify(v)`; `None` for `undefined` itself.
pub fn stringify(v: &Jv) -> Option<String> {
    if is_undef(v) {
        return None;
    }
    let mut out = String::new();
    put(v, &mut out);
    Some(out)
}

fn put(v: &Jv, out: &mut String) {
    match v {
        Jv::Null => out.push_str("null"),
        Jv::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Jv::Num(n) => out.push_str(&if n.is_finite() { number_text(*n) } else { "null".into() }),
        Jv::Str(s) => write_str(s, out),
        Jv::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if is_undef(x) {
                    out.push_str("null");
                } else {
                    put(x, out);
                }
            }
            out.push(']');
        }
        Jv::Obj(o) => {
            out.push('{');
            let mut first = true;
            for (k, x) in o.iter() {
                if is_undef(x) {
                    continue;
                }
                if !first {
                    out.push(',');
                }
                first = false;
                write_str(&k.encode_utf16().collect::<Vec<u16>>(), out);
                out.push(':');
                put(x, out);
            }
            out.push('}');
        }
    }
}

/// `Number::toString(n)` for a finite number (ECMA-262 6.1.6.1.20): the
/// shortest digits that read back as `n`, in plain or exponent form.
pub fn number_text(n: f64) -> String {
    if n == 0.0 {
        return "0".into();
    }
    if n < 0.0 {
        return format!("-{}", number_text(-n));
    }
    // Rust's `{:e}` gives the shortest round-trip digits: "d.ddde±x".
    let sci = format!("{n:e}");
    let (mant, exp) = sci.split_once('e').expect("{:e} has an exponent");
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i64;
    let e: i64 = exp.parse().expect("{:e} exponent is a number");
    let point = e + 1; // ECMA's n
    if k <= point && point <= 21 {
        format!("{digits}{}", "0".repeat((point - k) as usize))
    } else if 0 < point && point <= 21 {
        format!("{}.{}", &digits[..point as usize], &digits[point as usize..])
    } else if -6 < point && point <= 0 {
        format!("0.{}{digits}", "0".repeat((-point) as usize))
    } else {
        let sign = if point - 1 < 0 { '-' } else { '+' };
        let rest = if k > 1 { format!(".{}", &digits[1..]) } else { String::new() };
        format!("{}{rest}e{sign}{}", &digits[..1], (point - 1).abs())
    }
}

#[cfg(test)]
mod tests {
    use super::number_text;

    #[test]
    fn numbers_as_javascript_writes_them() {
        for (n, t) in [
            (1.0, "1"), (1.5, "1.5"), (123456789.0, "123456789"), (1e21, "1e+21"), (1e20, "100000000000000000000"),
            (0.000001, "0.000001"), (0.0000001, "1e-7"), (1.25e-7, "1.25e-7"), (-2.5, "-2.5"), (1.7976931348623157e308, "1.7976931348623157e+308"),
            (5e-324, "5e-324"), (0.1, "0.1"), (123.456, "123.456"), (1.2345e25, "1.2345e+25"),
        ] {
            assert_eq!(number_text(n), t, "{n}");
        }
    }
}
