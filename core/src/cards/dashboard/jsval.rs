//! JavaScript values for card 3's parts (3642q): what `JSON.parse` makes and
//! `JSON.stringify` writes, with JavaScript's member order and strings as
//! UTF-16 code units — the same model card 0's settings part keeps (copied
//! from `cards/app/settings.rs`, which keeps its own private), plus the few
//! string and comparison rules the start page's code leans on.
//!
//! Values that may carry a person's text (tile names, place names) cross the
//! border as JSON TEXT: JavaScript strings may hold half a surrogate pair,
//! which a JSON value read by serde cannot, and the stored bytes must stay
//! the ones `JSON.stringify` writes.

use crate::js::{js_num, JsObject};

/// A value as `JSON.parse` makes it in JavaScript.
#[derive(Debug, Clone)]
pub(crate) enum J {
    Null,
    Bool(bool),
    Num(f64),
    /// UTF-16 code units: JavaScript strings may hold half a surrogate pair.
    Str(Vec<u16>),
    Arr(Vec<J>),
    Obj(JsObject<J>),
}

pub(crate) fn s(text: &str) -> J {
    J::Str(text.encode_utf16().collect())
}

impl J {
    pub(crate) fn is_str(&self, text: &str) -> bool {
        matches!(self, J::Str(u) if u.iter().copied().eq(text.encode_utf16()))
    }

    /// `v[k]` for a named member: only an object has one.
    pub(crate) fn member(&self, k: &str) -> Option<&J> {
        match self {
            J::Obj(o) => o.get(k),
            _ => None,
        }
    }
}

/// JavaScript truthiness (`undefined` is `None`).
pub(crate) fn truthy(v: Option<&J>) -> bool {
    match v {
        None | Some(J::Null) => false,
        Some(J::Bool(b)) => *b,
        Some(J::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(J::Str(u)) => !u.is_empty(),
        Some(J::Arr(_) | J::Obj(_)) => true,
    }
}

/// `String(v)` — what `localStorage.setItem` stores for a value that is not
/// a string. `null` never gets here (the store door throws on it first).
pub(crate) fn to_js_string(v: &J) -> String {
    match v {
        J::Null => "null".into(),
        J::Bool(b) => b.to_string(),
        J::Num(n) => num_string(*n),
        J::Str(u) => String::from_utf16_lossy(u),
        // `Array.prototype.join`: null and undefined are "".
        J::Arr(items) => items.iter().map(|x| if matches!(x, J::Null) { String::new() } else { to_js_string(x) }).collect::<Vec<_>>().join(","),
        J::Obj(_) => "[object Object]".into(),
    }
}

/// `Number.prototype.toString()` (`JSON.stringify` writes the same for a
/// finite number; JSON text never carries another).
pub(crate) fn num_string(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else {
        js_num(n)
    }
}

// ── JSON.parse ──────────────────────────────────────────────────────────────

/// Deeper than this the parse fails. JavaScript throws a RangeError far
/// deeper; every caller here treats a throw like broken JSON.
const MAX_DEPTH: usize = 512;

/// `JSON.parse(text)`; `None` where JavaScript throws.
pub(crate) fn parse(text: &str) -> Option<J> {
    let mut p = Parser { s: text.as_bytes(), i: 0 };
    let v = p.value(0)?;
    p.ws();
    (p.i == p.s.len()).then_some(v)
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.s.len() && matches!(self.s[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.s.get(self.i).copied()
    }

    fn eat(&mut self, word: &[u8]) -> Option<()> {
        if self.s[self.i..].starts_with(word) {
            self.i += word.len();
            Some(())
        } else {
            None
        }
    }

    fn value(&mut self, depth: usize) -> Option<J> {
        if depth > MAX_DEPTH {
            return None;
        }
        self.ws();
        match self.peek()? {
            b'{' => {
                self.i += 1;
                let mut o = JsObject::new();
                self.ws();
                if self.peek()? == b'}' {
                    self.i += 1;
                    return Some(J::Obj(o));
                }
                loop {
                    self.ws();
                    if self.peek()? != b'"' {
                        return None;
                    }
                    let k = String::from_utf16_lossy(&self.string()?);
                    self.ws();
                    if self.peek()? != b':' {
                        return None;
                    }
                    self.i += 1;
                    let v = self.value(depth + 1)?;
                    o.set(&k, v);
                    self.ws();
                    match self.peek()? {
                        b',' => self.i += 1,
                        b'}' => {
                            self.i += 1;
                            return Some(J::Obj(o));
                        }
                        _ => return None,
                    }
                }
            }
            b'[' => {
                self.i += 1;
                let mut items = Vec::new();
                self.ws();
                if self.peek()? == b']' {
                    self.i += 1;
                    return Some(J::Arr(items));
                }
                loop {
                    items.push(self.value(depth + 1)?);
                    self.ws();
                    match self.peek()? {
                        b',' => self.i += 1,
                        b']' => {
                            self.i += 1;
                            return Some(J::Arr(items));
                        }
                        _ => return None,
                    }
                }
            }
            b'"' => self.string().map(J::Str),
            b't' => self.eat(b"true").map(|_| J::Bool(true)),
            b'f' => self.eat(b"false").map(|_| J::Bool(false)),
            b'n' => self.eat(b"null").map(|_| J::Null),
            b'-' | b'0'..=b'9' => self.number(),
            _ => None,
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.peek().is_some_and(|b| b.is_ascii_digit()) {
            self.i += 1;
        }
        self.i - start
    }

    /// `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`, read as the nearest
    /// double (as JavaScript reads it).
    fn number(&mut self) -> Option<J> {
        let start = self.i;
        if self.peek() == Some(b'-') {
            self.i += 1;
        }
        match self.peek()? {
            b'0' => self.i += 1,
            b'1'..=b'9' => {
                self.digits();
            }
            _ => return None,
        }
        if self.peek() == Some(b'.') {
            self.i += 1;
            if self.digits() == 0 {
                return None;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return None;
            }
        }
        std::str::from_utf8(&self.s[start..self.i]).ok()?.parse::<f64>().ok().map(J::Num)
    }

    /// A string literal (at its opening quote) as UTF-16 code units. `\u`
    /// escapes may name half a surrogate pair — JavaScript keeps it.
    fn string(&mut self) -> Option<Vec<u16>> {
        self.i += 1;
        let mut out = Vec::new();
        loop {
            let b = self.peek()?;
            match b {
                b'"' => {
                    self.i += 1;
                    return Some(out);
                }
                b'\\' => {
                    self.i += 1;
                    let e = self.peek()?;
                    self.i += 1;
                    match e {
                        b'"' => out.push(0x22),
                        b'\\' => out.push(0x5c),
                        b'/' => out.push(0x2f),
                        b'b' => out.push(0x08),
                        b'f' => out.push(0x0c),
                        b'n' => out.push(0x0a),
                        b'r' => out.push(0x0d),
                        b't' => out.push(0x09),
                        b'u' => {
                            let hex = std::str::from_utf8(self.s.get(self.i..self.i + 4)?).ok()?;
                            if !hex.bytes().all(|c| c.is_ascii_hexdigit()) {
                                return None;
                            }
                            out.push(u16::from_str_radix(hex, 16).ok()?);
                            self.i += 4;
                        }
                        _ => return None,
                    }
                }
                0x00..=0x1f => return None,
                _ => {
                    // One UTF-8 character (the text is a Rust str).
                    let len = match b {
                        0x00..=0x7f => 1,
                        0xc0..=0xdf => 2,
                        0xe0..=0xef => 3,
                        _ => 4,
                    };
                    let ch = std::str::from_utf8(self.s.get(self.i..self.i + len)?).ok()?;
                    out.extend(ch.encode_utf16());
                    self.i += len;
                }
            }
        }
    }
}

// ── JSON.stringify ──────────────────────────────────────────────────────────

/// `JSON.stringify(v)`.
pub(crate) fn stringify(v: &J) -> String {
    let mut out = String::new();
    write_json(&mut out, v);
    out
}

fn write_json(out: &mut String, v: &J) {
    match v {
        J::Null => out.push_str("null"),
        J::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        J::Num(n) => out.push_str(&js_num(*n)),
        J::Str(u) => quote(out, u),
        J::Arr(items) => {
            out.push('[');
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(out, x);
            }
            out.push(']');
        }
        J::Obj(o) => {
            out.push('{');
            for (i, (k, x)) in o.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                quote(out, &k.encode_utf16().collect::<Vec<_>>());
                out.push(':');
                write_json(out, x);
            }
            out.push('}');
        }
    }
}

/// QuoteJSONString (ECMA-262): the short escapes, `\u00xx` for the other
/// control characters, `\udxxx` for half a surrogate pair, the rest as is.
pub(crate) fn quote(out: &mut String, units: &[u16]) {
    out.push('"');
    for r in char::decode_utf16(units.iter().copied()) {
        match r {
            Ok('"') => out.push_str("\\\""),
            Ok('\\') => out.push_str("\\\\"),
            Ok('\u{8}') => out.push_str("\\b"),
            Ok('\u{c}') => out.push_str("\\f"),
            Ok('\n') => out.push_str("\\n"),
            Ok('\r') => out.push_str("\\r"),
            Ok('\t') => out.push_str("\\t"),
            Ok(c) if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            Ok(c) => out.push(c),
            Err(e) => out.push_str(&format!("\\u{:04x}", e.unpaired_surrogate())),
        }
    }
    out.push('"');
}


// ── helpers of the start page's code ────────────────────────────────────────

impl J {
    /// The string's code units (`typeof v === "string"`).
    pub(crate) fn units(&self) -> Option<&[u16]> {
        match self {
            J::Str(u) => Some(u),
            _ => None,
        }
    }

    /// `typeof v === "number"`: the number.
    pub(crate) fn num(&self) -> Option<f64> {
        match self {
            J::Num(n) => Some(*n),
            _ => None,
        }
    }

    /// The string as Rust text (a half surrogate pair becomes U+FFFD) — for
    /// names the app compares with fixed ASCII names only.
    pub(crate) fn lossy(&self) -> Option<String> {
        self.units().map(String::from_utf16_lossy)
    }
}

/// An object built member by member (a writer's own order).
pub(crate) fn obj(pairs: Vec<(&str, J)>) -> J {
    let mut o = JsObject::new();
    for (k, v) in pairs {
        o.set(k, v);
    }
    J::Obj(o)
}

/// ECMAScript's WhiteSpace and LineTerminator as code units — what `trim()`
/// takes (all of them lie in the Basic Multilingual Plane).
pub(crate) fn is_space_unit(c: u16) -> bool {
    matches!(c, 0x9..=0xd | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}

/// `String.prototype.trim` on code units.
pub(crate) fn trim_units(u: &[u16]) -> &[u16] {
    let start = u.iter().position(|&c| !is_space_unit(c)).unwrap_or(u.len());
    let end = u.iter().rposition(|&c| !is_space_unit(c)).map_or(start, |i| i + 1);
    &u[start..end.max(start)]
}

/// `s.slice(0, n)` on code units (may cut a surrogate pair, as JavaScript does).
pub(crate) fn head_units(u: &[u16], n: usize) -> &[u16] {
    &u[..u.len().min(n)]
}

/// `a < b` for two strings: code unit by code unit.
pub(crate) fn units_lt(a: &[u16], b: &[u16]) -> bool {
    a < b
}

/// `Number(v)` (ToNumber) for a parsed value.
pub(crate) fn to_number(v: &J) -> f64 {
    match v {
        J::Null => 0.0,
        J::Bool(b) => *b as u8 as f64,
        J::Num(n) => *n,
        J::Str(u) => crate::js::js_number(&serde_json::Value::String(String::from_utf16_lossy(u))),
        J::Arr(items) => match items.as_slice() {
            [] => 0.0,
            [one] => match one {
                J::Null => 0.0,
                J::Obj(_) => f64::NAN,
                J::Arr(_) => to_number(one),
                other => crate::js::js_number(&serde_json::Value::String(to_js_string(other))),
            },
            _ => f64::NAN,
        },
        J::Obj(_) => f64::NAN,
    }
}

/// `a > b` with JavaScript's relational rule (`undefined` is `None`): two
/// strings compare by code units, anything else as numbers (NaN is false).
pub(crate) fn js_gt(a: Option<&J>, b: Option<&J>) -> bool {
    match (a, b) {
        (Some(J::Str(x)), Some(J::Str(y))) => units_lt(y, x),
        (Some(x), Some(y)) => to_number(x) > to_number(y),
        _ => false,
    }
}

/// A JSON value (read by serde) as a JavaScript value.
pub(crate) fn from_value(v: &serde_json::Value) -> J {
    use serde_json::Value;
    match v {
        Value::Null => J::Null,
        Value::Bool(b) => J::Bool(*b),
        Value::Number(n) => J::Num(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(t) => s(t),
        Value::Array(items) => J::Arr(items.iter().map(from_value).collect()),
        Value::Object(m) => {
            let mut o = JsObject::new();
            for (k, x) in m {
                o.set(k, from_value(x));
            }
            J::Obj(o)
        }
    }
}
