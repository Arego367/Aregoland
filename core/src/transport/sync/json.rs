//! JSON the way the web app's `JSON.stringify` / `JSON.parse` treat it, for
//! the values the sync engine STORES and SEALS — so a stored record and a
//! sealed event come out byte for byte as the web app writes them.
//!
//! Two things serde_json (without `preserve_order`, which the core does not
//! turn on) does differently from JavaScript, and both matter here:
//!
//! * **Member order.** A JavaScript object keeps its members in insertion
//!   order — except that array-index keys (`"0"`, `"42"`, any canonical
//!   integer below 2³²−1) come first, ascending. serde_json's `Map` sorts.
//!   [`JsObject`] keeps the JavaScript order.
//! * **Opaque values.** An event, an item of a pot, is the host's JSON: the
//!   engine must hand it on with its members in the order they came, so it
//!   keeps the TEXT ([`raw_members`], [`raw_elements`]) and never re-encodes it.
//!
//! The text forms here assume the input is the output of `JSON.stringify`
//! (compact, no whitespace). Parsed input may have whitespace; the scanner
//! skips it.

use serde_json::Value;

/// A JSON string literal as `JSON.stringify` writes it.
pub fn js_str(s: &str) -> String {
    serde_json::to_string(s).expect("a str always serialises")
}

/// A number as `JSON.stringify` writes it, for the numbers the engine stores
/// (epoch milliseconds, counters). Integral values within ±2⁵³ print without a
/// fraction; others take Rust's shortest form, which equals JavaScript's for
/// every value between 1e-6 and 1e21 (outside that JavaScript writes an
/// exponent — no stored value of the engine lies there).
pub fn js_num(n: f64) -> String {
    if !n.is_finite() {
        return "null".to_string();
    }
    if n == 0.0 {
        return "0".to_string(); // -0 too
    }
    // Number::toString (ECMA-262 6.1.6.1.20) on the shortest round-trip digits.
    let sci = format!("{:e}", n.abs());
    let (mant, exp) = sci.split_once('e').expect("{:e} has an exponent");
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let e: i32 = exp.parse().expect("exponent");
    let point = e + 1; // the n of the spec
    let body = if k <= point && point <= 21 {
        format!("{digits}{}", "0".repeat((point - k) as usize))
    } else if 0 < point && point <= 21 {
        format!("{}.{}", &digits[..point as usize], &digits[point as usize..])
    } else if -6 < point && point <= 0 {
        format!("0.{}{digits}", "0".repeat((-point) as usize))
    } else {
        let sign = if point - 1 < 0 { '-' } else { '+' };
        let tail = if k == 1 { String::new() } else { format!(".{}", &digits[1..]) };
        format!("{}{tail}e{sign}{}", &digits[..1], (point - 1).abs())
    };
    if n < 0.0 {
        format!("-{body}")
    } else {
        body
    }
}

/// Is `k` an array index in JavaScript's sense (canonical decimal, < 2³²−1)?
pub(crate) fn array_index(k: &str) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if k.len() > 1 && k.starts_with('0') {
        return None;
    }
    let v: u64 = k.parse().ok()?;
    if v < u32::MAX as u64 {
        Some(v as u32)
    } else {
        None
    }
}

/// An object with JavaScript's member order.
#[derive(Debug, Clone, PartialEq)]
pub struct JsObject<V> {
    entries: Vec<(String, V)>,
}

impl<V> Default for JsObject<V> {
    fn default() -> Self {
        JsObject { entries: Vec::new() }
    }
}

impl<V> JsObject<V> {
    pub fn new() -> Self {
        JsObject::default()
    }

    pub fn get(&self, k: &str) -> Option<&V> {
        self.entries.iter().find(|(n, _)| n == k).map(|(_, v)| v)
    }

    pub fn get_mut(&mut self, k: &str) -> Option<&mut V> {
        self.entries.iter_mut().find(|(n, _)| n == k).map(|(_, v)| v)
    }

    pub fn contains(&self, k: &str) -> bool {
        self.get(k).is_some()
    }

    /// `obj[k] = v`: an existing member keeps its place, a new one goes where
    /// JavaScript puts it.
    pub fn set(&mut self, k: &str, v: V) {
        if let Some(slot) = self.get_mut(k) {
            *slot = v;
            return;
        }
        let pos = match array_index(k) {
            // Indices first, ascending.
            Some(i) => self.entries.iter().position(|(n, _)| array_index(n).is_none_or(|j| j > i)).unwrap_or(self.entries.len()),
            None => self.entries.len(),
        };
        self.entries.insert(pos, (k.to_string(), v));
    }

    /// `obj[k] ??= make()`.
    pub fn entry(&mut self, k: &str, make: impl FnOnce() -> V) -> &mut V {
        if !self.contains(k) {
            self.set(k, make());
        }
        self.get_mut(k).expect("just set")
    }

    pub fn remove(&mut self, k: &str) -> Option<V> {
        let i = self.entries.iter().position(|(n, _)| n == k)?;
        Some(self.entries.remove(i).1)
    }

    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().map(|(k, _)| k.as_str())
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &V)> {
        self.entries.iter().map(|(k, v)| (k.as_str(), v))
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn retain(&mut self, mut f: impl FnMut(&str, &V) -> bool) {
        self.entries.retain(|(k, v)| f(k, v));
    }

    /// The object as `JSON.stringify` writes it, each value by `value`.
    pub fn to_json(&self, mut value: impl FnMut(&V) -> String) -> String {
        let mut out = String::from("{");
        for (i, (k, v)) in self.entries.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&js_str(k));
            out.push(':');
            out.push_str(&value(v));
        }
        out.push('}');
        out
    }
}

// ── The raw scanner ─────────────────────────────────────────────────────────

/// The end of the JSON value that starts at `i` (whitespace skipped before).
/// Only called on text serde_json has accepted, so it never meets garbage.
fn value_end(s: &[u8], mut i: usize) -> usize {
    i = skip_ws(s, i);
    match s[i] {
        b'"' => string_end(s, i),
        b'{' | b'[' => {
            // Iterative: depth counted, strings skipped as a whole.
            let mut depth = 0usize;
            loop {
                match s[i] {
                    b'"' => {
                        i = string_end(s, i);
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => {
                        depth -= 1;
                        if depth == 0 {
                            return i + 1;
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
        }
        _ => {
            while i < s.len() && !matches!(s[i], b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r') {
                i += 1;
            }
            i
        }
    }
}

fn string_end(s: &[u8], mut i: usize) -> usize {
    i += 1;
    while s[i] != b'"' {
        if s[i] == b'\\' {
            i += 1;
        }
        i += 1;
    }
    i + 1
}

fn skip_ws(s: &[u8], mut i: usize) -> usize {
    while i < s.len() && matches!(s[i], b' ' | b'\t' | b'\n' | b'\r') {
        i += 1;
    }
    i
}

/// The members of a JSON object as (key, raw value text), in their order.
/// `None` when the text is not JSON or not an object.
pub fn raw_members(text: &str) -> Option<Vec<(String, &str)>> {
    if !matches!(serde_json::from_str::<Value>(text), Ok(Value::Object(_))) {
        return None;
    }
    let s = text.as_bytes();
    let mut i = skip_ws(s, 0) + 1;
    let mut out = Vec::new();
    loop {
        i = skip_ws(s, i);
        if s[i] == b'}' {
            return Some(out);
        }
        if s[i] == b',' {
            i += 1;
            continue;
        }
        let ke = string_end(s, i);
        let key: String = serde_json::from_str(&text[i..ke]).ok()?;
        i = skip_ws(s, ke) + 1; // the ':'
        let vs = skip_ws(s, i);
        let ve = value_end(s, vs);
        out.push((key, &text[vs..ve]));
        i = ve;
    }
}

/// The members as `JSON.parse` orders them (array-index keys first; a
/// repeated name keeps its first place and takes the last value).
pub fn js_members(text: &str) -> Option<JsObject<&str>> {
    let mut o = JsObject::new();
    for (k, v) in raw_members(text)? {
        o.set(&k, v);
    }
    Some(o)
}

/// The elements of a JSON array as raw text. `None` when not a JSON array.
pub fn raw_elements(text: &str) -> Option<Vec<&str>> {
    if !matches!(serde_json::from_str::<Value>(text), Ok(Value::Array(_))) {
        return None;
    }
    let s = text.as_bytes();
    let mut i = skip_ws(s, 0) + 1;
    let mut out = Vec::new();
    loop {
        i = skip_ws(s, i);
        if s[i] == b']' {
            return Some(out);
        }
        if s[i] == b',' {
            i += 1;
            continue;
        }
        let ve = value_end(s, i);
        out.push(&text[i..ve]);
        i = ve;
    }
}

// ── Time as `Date` writes and reads it ──────────────────────────────────────

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// `new Date(ms).toISOString()` for years 0..=9999.
pub fn iso(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    )
}

/// `Date.parse` for the forms the app writes: `YYYY-MM-DD`,
/// `YYYY-MM-DDTHH:MM[:SS[.fff…]]` with `Z` or `±HH:MM` (no zone = UTC, as
/// JavaScript reads the date-only form; the app never writes a zoneless
/// date-time). Anything else is `None` — JavaScript's own fallback parser
/// reads more forms, which no device of the account writes.
pub fn parse_iso(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    let num = |from: usize, len: usize| -> Option<i64> {
        let part = s.get(from..from + len)?;
        if !part.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    };
    if b.len() < 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let (y, mo, d) = (num(0, 4)?, num(5, 2)?, num(8, 2)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let mut ms = days_from_civil(y, mo, d) * 86_400_000;
    if b.len() == 10 {
        return Some(ms);
    }
    if b[10] != b'T' || b.len() < 16 || b[13] != b':' {
        return None;
    }
    let (h, mi) = (num(11, 2)?, num(14, 2)?);
    if h > 24 || mi > 59 {
        return None;
    }
    ms += h * 3_600_000 + mi * 60_000;
    let mut i = 16;
    if b.get(i) == Some(&b':') {
        let sec = num(i + 1, 2)?;
        if sec > 59 {
            return None;
        }
        ms += sec * 1000;
        i += 3;
        if b.get(i) == Some(&b'.') {
            let start = i + 1;
            let mut j = start;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            if j == start {
                return None;
            }
            let frac = &s[start..j.min(start + 3)];
            ms += frac.parse::<i64>().ok()? * 10_i64.pow(3 - frac.len() as u32);
            i = j;
        }
    }
    match &s[i..] {
        "" | "Z" => Some(ms),
        zone if zone.len() == 6 && (zone.starts_with('+') || zone.starts_with('-')) && zone.as_bytes()[3] == b':' => {
            let (zh, zm) = (num(i + 1, 2)?, num(i + 4, 2)?);
            let off = zh * 3_600_000 + zm * 60_000;
            Some(if zone.starts_with('+') { ms - off } else { ms + off })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_order() {
        let mut o = JsObject::new();
        o.set("b", 1);
        o.set("7", 2);
        o.set("a", 3);
        o.set("1", 4);
        o.set("01", 5);
        o.set("4294967295", 6);
        assert_eq!(o.to_json(|v| v.to_string()), r#"{"1":4,"7":2,"b":1,"a":3,"01":5,"4294967295":6}"#);
    }

    #[test]
    fn raw() {
        let t = r#"{"a":{"x":[1,"]}"]},"b":"q\"}","c":12.5,"d":null}"#;
        let m = raw_members(t).unwrap();
        assert_eq!(m.iter().map(|(k, v)| (k.as_str(), *v)).collect::<Vec<_>>(), vec![("a", r#"{"x":[1,"]}"]}"#), ("b", r#""q\"}""#), ("c", "12.5"), ("d", "null")]);
        assert_eq!(raw_elements(r#"[ {"a":1} , "x",3]"#).unwrap(), vec![r#"{"a":1}"#, r#""x""#, "3"]);
        assert!(raw_members("[1]").is_none());
        assert!(raw_elements("{").is_none());
    }

    #[test]
    fn numbers() {
        for (n, js) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-3.25, "-3.25"),
            (1_792_583_993_999.5, "1792583993999.5"),
            (1e21, "1e+21"),
            (1.5e21, "1.5e+21"),
            (123_456_789_012_345_680_000.0, "123456789012345680000"),
            (1e-6, "0.000001"),
            (1.5e-7, "1.5e-7"),
            (0.1 + 0.2, "0.30000000000000004"),
            (9_007_199_254_740_993.0, "9007199254740992"),
            (f64::NAN, "null"),
        ] {
            assert_eq!(js_num(n), js, "{n}");
        }
    }

    #[test]
    fn time() {
        assert_eq!(iso(1_792_584_000_000), "2026-10-21T12:00:00.000Z");
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(parse_iso("2026-10-21T12:00:00.000Z"), Some(1_792_584_000_000));
        assert_eq!(parse_iso("2026-10-21T14:00:00+02:00"), Some(1_792_584_000_000));
        assert_eq!(parse_iso("2026-10-21"), Some(1_792_540_800_000));
        assert_eq!(parse_iso("gestern"), None);
        for ms in [1_i64, 951_782_400_000, 4_102_444_800_123] {
            assert_eq!(parse_iso(&iso(ms)), Some(ms));
        }
    }
}
