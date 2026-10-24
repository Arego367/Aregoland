//! A JavaScript value as the web app's report and support code holds it
//! (3642bi): objects keep JavaScript's member order, strings are UTF-16 code
//! units. Both matter for the stored bytes — the ticket list and the page
//! reports are written back with every member they had, in their order, and
//! a text cut by `slice` may end in half a surrogate pair, which
//! `JSON.stringify` writes as `\udxxx`. serde_json's `Value` keeps neither, so
//! this part parses and writes its stored JSON itself ([`Jv::parse`],
//! [`Jv::text`]).
//!
//! Towards the UI a value goes as serde_json `Value` ([`Jv::to_value`]); there
//! a lone surrogate becomes U+FFFD (it shows as that anyway). The stored bytes
//! keep it.

use serde_json::Value;

use crate::js::{js_num, JsObject};

/// A JavaScript string: UTF-16 code units.
pub type U16 = Vec<u16>;

pub fn u16s(s: &str) -> U16 {
    s.encode_utf16().collect()
}

pub fn lossy(s: &[u16]) -> String {
    String::from_utf16_lossy(s)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Jv {
    Null,
    Bool(bool),
    Num(f64),
    Str(U16),
    Arr(Vec<Jv>),
    Obj(JsObject<Jv>),
}

/// A JavaScript `TypeError` — what the web code threw on a broken record.
pub fn type_error(what: &str) -> crate::viewmodel::CoreError {
    crate::viewmodel::CoreError::Format(format!("TypeError: {what}"))
}

impl Jv {
    pub fn s(s: &str) -> Jv {
        Jv::Str(u16s(s))
    }

    pub fn obj() -> JsObject<Jv> {
        JsObject::new()
    }

    /// `v.k` of an object; `undefined` (None) for anything else. Callers that
    /// must throw on `null` use [`Jv::prop`].
    pub fn get(&self, k: &str) -> Option<&Jv> {
        match self {
            Jv::Obj(o) => o.get(k),
            _ => None,
        }
    }

    /// `v.k` as JavaScript evaluates it: `null.k` throws, a primitive or an
    /// array has none of the members this code reads.
    pub fn prop(&self, k: &str) -> Result<Option<&Jv>, crate::viewmodel::CoreError> {
        match self {
            Jv::Null => Err(type_error(&format!("Cannot read properties of null (reading '{k}')"))),
            Jv::Obj(o) => Ok(o.get(k)),
            _ => Ok(None),
        }
    }

    pub fn truthy(&self) -> bool {
        match self {
            Jv::Null => false,
            Jv::Bool(b) => *b,
            Jv::Num(n) => *n != 0.0 && !n.is_nan(),
            Jv::Str(s) => !s.is_empty(),
            Jv::Arr(_) | Jv::Obj(_) => true,
        }
    }

    pub fn as_str(&self) -> Option<&[u16]> {
        match self {
            Jv::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn is_str(&self, s: &str) -> bool {
        self.as_str().is_some_and(|x| x.iter().copied().eq(s.encode_utf16()))
    }

    pub fn is_obj(&self) -> bool {
        matches!(self, Jv::Obj(_))
    }

    /// `===` for two values that are not the same object: objects and arrays
    /// are never equal (two parsed values never share one).
    pub fn strict_eq(&self, o: &Jv) -> bool {
        match (self, o) {
            (Jv::Num(a), Jv::Num(b)) => a == b,
            (Jv::Arr(_), _) | (Jv::Obj(_), _) => false,
            _ => self == o,
        }
    }

    /// `{...v}`: an object's own members; a string's units and an array's
    /// elements under their index; nothing of any other value.
    pub fn spread(&self) -> JsObject<Jv> {
        match self {
            Jv::Obj(o) => o.clone(),
            Jv::Str(s) => {
                let mut o = JsObject::new();
                for (i, c) in s.iter().enumerate() {
                    o.set(&i.to_string(), Jv::Str(vec![*c]));
                }
                o
            }
            Jv::Arr(a) => {
                let mut o = JsObject::new();
                for (i, v) in a.iter().enumerate() {
                    o.set(&i.to_string(), v.clone());
                }
                o
            }
            _ => JsObject::new(),
        }
    }

    /// `[...v]`: an array's elements, a string's code points; anything else is
    /// not iterable and throws.
    pub fn iterate(&self) -> Result<Vec<Jv>, crate::viewmodel::CoreError> {
        match self {
            Jv::Arr(a) => Ok(a.clone()),
            Jv::Str(s) => Ok(code_points(s).into_iter().map(Jv::Str).collect()),
            _ => Err(type_error("value is not iterable")),
        }
    }

    // ── serde_json across the border ────────────────────────────────────────

    pub fn from_value(v: &Value) -> Jv {
        match v {
            Value::Null => Jv::Null,
            Value::Bool(b) => Jv::Bool(*b),
            Value::Number(n) => Jv::Num(n.as_f64().unwrap_or(f64::NAN)),
            Value::String(s) => Jv::s(s),
            Value::Array(a) => Jv::Arr(a.iter().map(Jv::from_value).collect()),
            Value::Object(m) => {
                let mut o = JsObject::new();
                for (k, v) in m {
                    o.set(k, Jv::from_value(v));
                }
                Jv::Obj(o)
            }
        }
    }

    pub fn to_value(&self) -> Value {
        match self {
            Jv::Null => Value::Null,
            Jv::Bool(b) => Value::Bool(*b),
            Jv::Num(n) => num_value(*n),
            Jv::Str(s) => Value::String(lossy(s)),
            Jv::Arr(a) => Value::Array(a.iter().map(Jv::to_value).collect()),
            Jv::Obj(o) => Value::Object(o.iter().map(|(k, v)| (k.to_string(), v.to_value())).collect()),
        }
    }

    // ── JSON.stringify ──────────────────────────────────────────────────────

    /// `JSON.stringify(v)` (well-formed: a lone surrogate as `\udxxx`).
    pub fn text(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
    }

    fn write(&self, out: &mut String) {
        match self {
            Jv::Null => out.push_str("null"),
            Jv::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Jv::Num(n) => out.push_str(&js_num(*n)),
            Jv::Str(s) => write_str(s, out),
            Jv::Arr(a) => {
                out.push('[');
                for (i, v) in a.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    v.write(out);
                }
                out.push(']');
            }
            Jv::Obj(o) => {
                out.push('{');
                for (i, (k, v)) in o.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_str(&u16s(k), out);
                    out.push(':');
                    v.write(out);
                }
                out.push('}');
            }
        }
    }

    // ── JSON.parse ──────────────────────────────────────────────────────────

    /// `JSON.parse(text)`; `None` where JavaScript throws.
    pub fn parse(text: &str) -> Option<Jv> {
        let b = text.as_bytes();
        let mut p = Parser { s: text, b, i: 0 };
        p.ws();
        let v = p.value(0)?;
        p.ws();
        (p.i == b.len()).then_some(v)
    }
}

/// A number as a serde value: whole numbers within ±2⁵³ as integers.
pub fn num_value(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// The code points of a UTF-16 string, each as its units (a lone surrogate
/// is a code point of its own, as JavaScript's string iterator yields it).
pub fn code_points(s: &[u16]) -> Vec<U16> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        if is_high(s[i]) && i + 1 < s.len() && is_low(s[i + 1]) {
            out.push(vec![s[i], s[i + 1]]);
            i += 2;
        } else {
            out.push(vec![s[i]]);
            i += 1;
        }
    }
    out
}

fn is_high(u: u16) -> bool {
    (0xD800..0xDC00).contains(&u)
}

fn is_low(u: u16) -> bool {
    (0xDC00..0xE000).contains(&u)
}

/// A string literal as `JSON.stringify` writes it.
pub fn write_str(s: &[u16], out: &mut String) {
    out.push('"');
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        match u {
            0x22 => out.push_str("\\\""),
            0x5C => out.push_str("\\\\"),
            0x08 => out.push_str("\\b"),
            0x0C => out.push_str("\\f"),
            0x0A => out.push_str("\\n"),
            0x0D => out.push_str("\\r"),
            0x09 => out.push_str("\\t"),
            0..=0x1F => out.push_str(&format!("\\u{u:04x}")),
            _ if is_high(u) && i + 1 < s.len() && is_low(s[i + 1]) => {
                let c = 0x10000 + (((u as u32) - 0xD800) << 10) + ((s[i + 1] as u32) - 0xDC00);
                out.push(char::from_u32(c).expect("a surrogate pair is a char"));
                i += 1;
            }
            0xD800..=0xDFFF => out.push_str(&format!("\\u{u:04x}")),
            _ => out.push(char::from_u32(u as u32).expect("a BMP unit off the surrogates is a char")),
        }
        i += 1;
    }
    out.push('"');
}

/// `JSON.stringify(s)` of a string.
pub fn str_text(s: &[u16]) -> String {
    let mut out = String::new();
    write_str(s, &mut out);
    out
}

struct Parser<'a> {
    s: &'a str,
    b: &'a [u8],
    i: usize,
}

/// Deeper than this the parser gives up (JavaScript's stack would too, later).
const MAX_DEPTH: usize = 512;

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }

    fn eat(&mut self, lit: &[u8]) -> Option<()> {
        if self.b[self.i..].starts_with(lit) {
            self.i += lit.len();
            Some(())
        } else {
            None
        }
    }

    fn value(&mut self, depth: usize) -> Option<Jv> {
        if depth > MAX_DEPTH {
            return None;
        }
        match self.peek()? {
            b'n' => self.eat(b"null").map(|_| Jv::Null),
            b't' => self.eat(b"true").map(|_| Jv::Bool(true)),
            b'f' => self.eat(b"false").map(|_| Jv::Bool(false)),
            b'"' => self.string().map(Jv::Str),
            b'[' => {
                self.i += 1;
                let mut out = Vec::new();
                self.ws();
                if self.peek()? == b']' {
                    self.i += 1;
                    return Some(Jv::Arr(out));
                }
                loop {
                    self.ws();
                    out.push(self.value(depth + 1)?);
                    self.ws();
                    match self.peek()? {
                        b',' => self.i += 1,
                        b']' => {
                            self.i += 1;
                            return Some(Jv::Arr(out));
                        }
                        _ => return None,
                    }
                }
            }
            b'{' => {
                self.i += 1;
                let mut o = JsObject::new();
                self.ws();
                if self.peek()? == b'}' {
                    self.i += 1;
                    return Some(Jv::Obj(o));
                }
                loop {
                    self.ws();
                    if self.peek()? != b'"' {
                        return None;
                    }
                    let k = self.string()?;
                    self.ws();
                    if self.peek()? != b':' {
                        return None;
                    }
                    self.i += 1;
                    self.ws();
                    let v = self.value(depth + 1)?;
                    // A repeated name keeps its first place and takes the last value.
                    o.set(&lossy(&k), v);
                    self.ws();
                    match self.peek()? {
                        b',' => self.i += 1,
                        b'}' => {
                            self.i += 1;
                            return Some(Jv::Obj(o));
                        }
                        _ => return None,
                    }
                }
            }
            b'-' | b'0'..=b'9' => self.number(),
            _ => None,
        }
    }

    fn number(&mut self) -> Option<Jv> {
        let start = self.i;
        if self.peek() == Some(b'-') {
            self.i += 1;
        }
        match self.peek()? {
            b'0' => self.i += 1,
            b'1'..=b'9' => self.digits(),
            _ => return None,
        }
        if self.peek() == Some(b'.') {
            self.i += 1;
            if !self.peek()?.is_ascii_digit() {
                return None;
            }
            self.digits();
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if !self.peek()?.is_ascii_digit() {
                return None;
            }
            self.digits();
        }
        let lexeme = std::str::from_utf8(&self.b[start..self.i]).ok()?;
        lexeme.parse::<f64>().ok().map(Jv::Num)
    }

    fn digits(&mut self) {
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.i += 1;
        }
    }

    fn string(&mut self) -> Option<U16> {
        self.i += 1; // the opening quote
        let mut out = Vec::new();
        loop {
            let c = self.peek()?;
            match c {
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
                        b'\\' => out.push(0x5C),
                        b'/' => out.push(0x2F),
                        b'b' => out.push(0x08),
                        b'f' => out.push(0x0C),
                        b'n' => out.push(0x0A),
                        b'r' => out.push(0x0D),
                        b't' => out.push(0x09),
                        b'u' => {
                            let h = std::str::from_utf8(self.b.get(self.i..self.i + 4)?).ok()?;
                            if !h.bytes().all(|x| x.is_ascii_hexdigit()) {
                                return None;
                            }
                            out.push(u16::from_str_radix(h, 16).ok()?);
                            self.i += 4;
                        }
                        _ => return None,
                    }
                }
                0..=0x1F => return None,
                _ => {
                    // One UTF-8 char of the text, as its UTF-16 units.
                    // The text is a str and `i` stands on a char boundary.
                    let ch = self.s[self.i..].chars().next()?;
                    let mut buf = [0u16; 2];
                    out.extend_from_slice(ch.encode_utf16(&mut buf));
                    self.i += ch.len_utf8();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_keeps_order_and_halves() {
        for t in [
            r#"[{"b":1,"a":[1,2],"1":"x"}]"#,
            r#"{"s":"\ud83d","t":"😀","u":"ä "}"#,
            r#"[1e21,-0,0.1,1.5]"#,
        ] {
            let v = Jv::parse(t).unwrap();
            let again = Jv::parse(&v.text()).unwrap();
            assert_eq!(v, again);
        }
        assert_eq!(Jv::parse(r#"{"b":1,"1":2}"#).unwrap().text(), r#"{"1":2,"b":1}"#);
        assert_eq!(Jv::parse(r#""\ud83d""#).unwrap().text(), r#""\ud83d""#);
        assert_eq!(Jv::parse(r#""ä ""#).unwrap().text(), "\"\u{e4}\u{2028}\"");
        assert_eq!(Jv::parse("[1e21,-0]").unwrap().text(), "[1e+21,0]");
        for bad in ["", "kaputt", "[1,]", "{\"a\":1,}", "01", "[1 2]", "\"\t\"", "1.", "-", "{a:1}"] {
            assert!(Jv::parse(bad).is_none(), "{bad}");
        }
    }
}
