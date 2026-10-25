//! What the 2FA scanner reads (card 13 13.4, `Tresor-597.html` „5 2FA
//! hinzufügen"; web `src/app/lib/passwords/otpauth.ts`):
//!
//! * `otpauth://totp/<label>?secret=…` — one account (Key Uri Format), and the
//!   link built back from an account;
//! * `otpauth-migration://offline?data=…` — Google Authenticator's „Konten
//!   übertragen": a protobuf with many accounts, possibly split over several
//!   QR codes, and the collector that joins the codes of one transfer.
//!
//! Only time-based codes are taken: a counter-based (HOTP) account needs its
//! counter kept in step on every device, which a synced vault cannot promise —
//! it is reported as refused, never imported half.
//!
//! The web's readers lean on the platform: `URLSearchParams` (form decoding
//! over UTF-8, a lone surrogate as U+FFFD), `decodeURIComponent` (strict UTF-8,
//! a broken label kept as it was), `atob` (forgiving base64), `TextDecoder`
//! (U+FFFD for broken bytes, a leading BOM dropped), JavaScript's `Number()`
//! and `toUpperCase` and its regular expressions (`.` stops at a line end).
//! Each is written out here for exactly what these readers ask of it; the
//! vectors (`vault-keys.json`) hold them to the browser's answers.
//!
//! A refusal never carries the key: it names only why.

use serde_json::{json, Value};

use super::otp::{base32_decode, normalize_base32};
use super::rows;
use crate::js::{js_num, JsObject};
use crate::jsv::jv::{type_error, u16s, Jv, U16};
use crate::jsv::text::{js_space, trim};
use crate::jsv::wire::Members;
use crate::viewmodel::CoreError;

const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

#[derive(Debug, Clone)]
pub enum OtpauthQuery {
    /// `parseOtpauthUri(text)`.
    Parse { text: Option<String> },
    /// `buildOtpauthUri(account)`.
    Build { account: Option<String> },
    /// `parseMigrationUri(text)`.
    Migration { text: Option<String> },
    /// `MigrationCollector.add(part)` over the collector's state.
    Collect { state: Option<String>, part: Option<String> },
    /// The collector's `read`, `total`, `complete`, `accounts`, `refused`.
    Collected { state: Option<String> },
}

impl OtpauthQuery {
    pub fn from_json(v: Value) -> Result<OtpauthQuery, String> {
        let (q, mut m) = Members::tagged(v, "q", "otpauth query")?;
        let q = match q.as_str() {
            "parse" => OtpauthQuery::Parse { text: m.opt_string("text")? },
            "build" => OtpauthQuery::Build { account: m.opt_string("account")? },
            "migration" => OtpauthQuery::Migration { text: m.opt_string("text")? },
            "collect" => OtpauthQuery::Collect { state: m.opt_string("state")?, part: m.opt_string("part")? },
            "collected" => OtpauthQuery::Collected { state: m.opt_string("state")? },
            other => return Err(format!("otpauth query: unknown variant `{other}`")),
        };
        m.done()?;
        Ok(q)
    }
}

fn value(t: &Option<String>) -> Result<Option<Jv>, CoreError> {
    rows::value(t, "otpauth")
}

fn text_arg(t: &Option<String>, what: &str) -> Result<U16, CoreError> {
    match value(t)? {
        Some(Jv::Str(s)) => Ok(s),
        None => Err(type_error(&format!("Cannot read properties of undefined (reading '{what}')"))),
        Some(Jv::Null) => Err(type_error(&format!("Cannot read properties of null (reading '{what}')"))),
        Some(_) => Err(type_error(&format!("text.{what} is not a function"))),
    }
}

// ── the platform's text rules, as these readers use them ────────────────────

/// A JavaScript string as the UTF-8 bytes `TextEncoder`/`URLSearchParams`
/// make of it (a lone surrogate as U+FFFD).
fn utf8(s: &[u16]) -> Vec<u8> {
    char::decode_utf16(s.iter().copied()).map(|c| c.unwrap_or('\u{fffd}')).collect::<String>().into_bytes()
}

fn hex_val(b: u8) -> Option<u8> {
    (b as char).to_digit(16).map(|d| d as u8)
}

/// The percent-decoding of the form parser: `%XX` is a byte, any other `%` stays.
fn percent_decode(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

/// `new URLSearchParams(init)` (a leading `?` dropped) as name/value pairs.
fn form_params(init: &[u16]) -> Vec<(String, String)> {
    let init = if init.first() == Some(&u16::from(b'?')) { &init[1..] } else { init };
    let bytes = utf8(init);
    let mut out = Vec::new();
    for seq in bytes.split(|&b| b == b'&') {
        if seq.is_empty() {
            continue;
        }
        let (name, val) = match seq.iter().position(|&b| b == b'=') {
            Some(at) => (&seq[..at], &seq[at + 1..]),
            None => (seq, &[][..]),
        };
        let plus = |b: &[u8]| b.iter().map(|&c| if c == b'+' { b' ' } else { c }).collect::<Vec<u8>>();
        let name = String::from_utf8_lossy(&percent_decode(&plus(name))).into_owned();
        let val = String::from_utf8_lossy(&percent_decode(&plus(val))).into_owned();
        out.push((name, val));
    }
    out
}

/// `params.get(name)`: the first value of that name.
fn get<'a>(params: &'a [(String, String)], name: &str) -> Option<&'a str> {
    params.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
}

/// `decodeURIComponent`; `None` where it throws a `URIError`.
fn decode_uri_component(s: &[u16]) -> Option<U16> {
    let mut out = U16::with_capacity(s.len());
    let byte_at = |i: usize| -> Option<u8> {
        if s.get(i) != Some(&u16::from(b'%')) {
            return None;
        }
        let h = s.get(i + 1).filter(|&&u| u < 0x80).and_then(|&u| hex_val(u as u8))?;
        let l = s.get(i + 2).filter(|&&u| u < 0x80).and_then(|&u| hex_val(u as u8))?;
        Some(h * 16 + l)
    };
    let mut i = 0;
    while i < s.len() {
        if s[i] != u16::from(b'%') {
            out.push(s[i]);
            i += 1;
            continue;
        }
        let b = byte_at(i)?;
        i += 3;
        if b < 0x80 {
            out.push(u16::from(b));
            continue;
        }
        let n = b.leading_ones() as usize;
        if !(2..=4).contains(&n) {
            return None;
        }
        let mut octets = vec![b];
        for _ in 1..n {
            let c = byte_at(i)?;
            if c & 0xC0 != 0x80 {
                return None;
            }
            octets.push(c);
            i += 3;
        }
        // A valid UTF-8 encoding of one code point (no overlong form, no
        // surrogate, nothing past U+10FFFF) — else the browser throws.
        let text = std::str::from_utf8(&octets).ok()?;
        out.extend(text.encode_utf16());
    }
    Some(out)
}

/// `encodeURIComponent`; `None` where it throws (a lone surrogate).
fn encode_uri_component(s: &[u16]) -> Option<String> {
    let mut out = String::with_capacity(s.len());
    for c in char::decode_utf16(s.iter().copied()) {
        let c = c.ok()?;
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) {
            out.push(c);
        } else {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    Some(out)
}

/// The form serializer of `URLSearchParams.toString()` for one name or value.
fn form_encode(s: &str, out: &mut String) {
    for b in s.bytes() {
        match b {
            b' ' => out.push('+'),
            b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            _ if b.is_ascii_alphanumeric() => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
}

/// ECMA-262 StringToNumber, for the digits and the period a link names.
fn string_to_number(s: &str) -> f64 {
    let units = u16s(s);
    let t = String::from_utf16_lossy(trim(&units));
    if t.is_empty() {
        return 0.0;
    }
    let radix = |digits: &str, r: u32| {
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(r)) {
            return f64::NAN;
        }
        digits.chars().fold(0.0, |a, c| a * f64::from(r) + f64::from(c.to_digit(r).expect("checked")))
    };
    match t.get(..2) {
        Some("0x" | "0X") => return radix(&t[2..], 16),
        Some("0o" | "0O") => return radix(&t[2..], 8),
        Some("0b" | "0B") => return radix(&t[2..], 2),
        _ => {}
    }
    let (sign, body) = match t.as_bytes()[0] {
        b'+' => (1.0, &t[1..]),
        b'-' => (-1.0, &t[1..]),
        _ => (1.0, t.as_str()),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    // StrUnsignedDecimalLiteral: digits [. digits] | . digits, then [eE][+-]digits.
    let b = body.as_bytes();
    let mut i = 0;
    let digits = |i: &mut usize| {
        let start = *i;
        while *i < b.len() && b[*i].is_ascii_digit() {
            *i += 1;
        }
        *i - start
    };
    let int = digits(&mut i);
    let mut frac = 0;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        frac = digits(&mut i);
    }
    if int + frac == 0 {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        if digits(&mut i) == 0 {
            return f64::NAN;
        }
    }
    if i != b.len() {
        return f64::NAN;
    }
    sign * body.parse::<f64>().unwrap_or(f64::NAN)
}

/// `(text ?? "SHA1").toUpperCase().replace("-", "")` as one of the three
/// names, or `None`. Only characters whose upper case is ASCII can end in a
/// name: ASCII itself and, measured in JavaScript over every code point,
/// ß ı ſ and the Latin ligatures ﬀ–ﬆ.
fn algorithm(text: Option<&str>) -> Option<&'static str> {
    let mut up = String::new();
    for c in text.unwrap_or("SHA1").chars() {
        let m: &str = match c {
            '\u{df}' => "SS",
            '\u{131}' => "I",
            '\u{17f}' => "S",
            '\u{fb00}' => "FF",
            '\u{fb01}' => "FI",
            '\u{fb02}' => "FL",
            '\u{fb03}' => "FFI",
            '\u{fb04}' => "FFL",
            '\u{fb05}' | '\u{fb06}' => "ST",
            c if c.is_ascii() => {
                up.push(c.to_ascii_uppercase());
                continue;
            }
            _ => return None,
        };
        up.push_str(m);
    }
    let v = up.replacen('-', "", 1);
    ["SHA1", "SHA256", "SHA512"].into_iter().find(|a| *a == v)
}

fn lower_ascii(u: u16) -> u16 {
    if (0x41..=0x5A).contains(&u) {
        u + 32
    } else {
        u
    }
}

/// `prefix` at the start, ASCII letters in any case (the `/i` flag).
fn starts_with_ci(s: &[u16], prefix: &str) -> bool {
    s.len() >= prefix.len() && s.iter().zip(prefix.encode_utf16()).all(|(&a, b)| lower_ascii(a) == b)
}

/// A regular expression's `.`: anything but a line end.
fn is_line_end(u: u16) -> bool {
    matches!(u, 0x0A | 0x0D | 0x2028 | 0x2029)
}

fn account_of(secret: &str, account: U16, issuer: U16, algorithm: &str, digits: f64, period: f64) -> Jv {
    let mut a = JsObject::new();
    a.set("secret", Jv::s(secret));
    a.set("account", Jv::Str(account));
    a.set("issuer", Jv::Str(issuer));
    a.set("algorithm", Jv::s(algorithm));
    a.set("digits", Jv::Num(digits));
    a.set("period", Jv::Num(period));
    Jv::Obj(a)
}

fn refused(reason: &str) -> Jv {
    let mut o = JsObject::new();
    o.set("ok", Jv::Bool(false));
    o.set("reason", Jv::s(reason));
    Jv::Obj(o)
}

/// `parseOtpauthUri`: `{ok: true, account}` or `{ok: false, reason}`.
pub fn parse_uri(text: &[u16]) -> Jv {
    let raw = trim(text);
    // /^otpauth:\/\/([a-z]+)\/([^?]*)(?:\?(.*))?$/i
    if !starts_with_ci(raw, "otpauth://") {
        return refused("not_otp");
    }
    let rest = &raw[10..];
    let kind_len = rest.iter().take_while(|&&u| u < 0x80 && (u as u8).is_ascii_alphabetic()).count();
    if kind_len == 0 || rest.get(kind_len) != Some(&u16::from(b'/')) {
        return refused("not_otp");
    }
    let kind: String = rest[..kind_len].iter().map(|&u| (lower_ascii(u) as u8) as char).collect();
    let after = &rest[kind_len + 1..];
    let q = after.iter().position(|&u| u == u16::from(b'?'));
    let (label, query) = match q {
        Some(at) => (&after[..at], Some(&after[at + 1..])),
        None => (after, None),
    };
    if query.is_some_and(|q| q.iter().any(|&u| is_line_end(u))) {
        return refused("not_otp");
    }
    if kind == "hotp" {
        return refused("counter_based");
    }
    if kind != "totp" {
        return refused("not_otp");
    }
    let params = form_params(query.unwrap_or(&[]));
    let Some(secret_text) = get(&params, "secret").filter(|s| !s.is_empty()) else { return refused("no_secret") };
    let secret_units = u16s(secret_text);
    let Some(secret) = normalize_base32(&secret_units) else { return refused("bad_secret") };
    if base32_decode(&u16s(&secret)).is_none_or(|k| k.is_empty()) {
        return refused("bad_secret");
    }
    let label = decode_uri_component(label).unwrap_or_else(|| label.to_vec());
    let colon = label.iter().position(|&u| u == u16::from(b':'));
    let label_issuer = colon.map(|c| trim(&label[..c]).to_vec()).unwrap_or_default();
    let account = trim(colon.map_or(&label[..], |c| &label[c + 1..])).to_vec();
    let issuer = match get(&params, "issuer") {
        Some(i) => trim(&u16s(i)).to_vec(),
        None => label_issuer,
    };
    let Some(algorithm) = algorithm(get(&params, "algorithm")) else { return refused("unsupported") };
    let digits = get(&params, "digits").map_or(6.0, string_to_number);
    let period = get(&params, "period").map_or(30.0, string_to_number);
    if (digits != 6.0 && digits != 8.0) || (period != 30.0 && period != 60.0) {
        return refused("unsupported");
    }
    let mut o = JsObject::new();
    o.set("ok", Jv::Bool(true));
    o.set("account", account_of(&secret, account, issuer, algorithm, digits, period));
    Jv::Obj(o)
}

/// `String(v)` for what an account's members may hold.
fn js_string(v: Option<&Jv>) -> U16 {
    match v {
        None => u16s("undefined"),
        Some(Jv::Null) => u16s("null"),
        Some(Jv::Bool(b)) => u16s(if *b { "true" } else { "false" }),
        Some(Jv::Num(n)) => u16s(&js_num(*n)),
        Some(Jv::Str(s)) => s.clone(),
        Some(Jv::Arr(a)) => {
            let mut out = U16::new();
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(u16::from(b','));
                }
                if !matches!(x, Jv::Null) {
                    out.extend(js_string(Some(x)));
                }
            }
            out
        }
        Some(Jv::Obj(_)) => u16s("[object Object]"),
    }
}

/// `buildOtpauthUri`; `None` where `encodeURIComponent` throws.
pub fn build_uri(a: &Jv) -> Result<Option<String>, CoreError> {
    let issuer = a.prop("issuer")?;
    let account = js_string(a.prop("account")?);
    let label = if issuer.is_some_and(Jv::truthy) {
        let mut l = js_string(issuer);
        l.push(u16::from(b':'));
        l.extend(account);
        l
    } else {
        account
    };
    let usv = |s: U16| char::decode_utf16(s).map(|c| c.unwrap_or('\u{fffd}')).collect::<String>();
    let mut params: Vec<(&str, String)> = vec![("secret", usv(js_string(a.prop("secret")?)))];
    if issuer.is_some_and(Jv::truthy) {
        params.push(("issuer", usv(js_string(issuer))));
    }
    let differs = |k: &str, default: &Jv| a.get(k).is_none_or(|v| !v.strict_eq(default));
    if differs("algorithm", &Jv::s("SHA1")) {
        params.push(("algorithm", usv(js_string(a.get("algorithm")))));
    }
    if differs("digits", &Jv::Num(6.0)) {
        params.push(("digits", usv(js_string(a.get("digits")))));
    }
    if differs("period", &Jv::Num(30.0)) {
        params.push(("period", usv(js_string(a.get("period")))));
    }
    let Some(label) = encode_uri_component(&label) else { return Ok(None) };
    let mut out = format!("otpauth://totp/{label}?");
    for (i, (k, v)) in params.iter().enumerate() {
        if i > 0 {
            out.push('&');
        }
        form_encode(k, &mut out);
        out.push('=');
        form_encode(v, &mut out);
    }
    Ok(Some(out))
}

// ── Google Authenticator transfer ───────────────────────────────────────────

/// `atob` after `-`→`+`, `_`→`/` and every white space out; `None` where it throws.
fn base64_bytes(text: &str) -> Option<Vec<u8>> {
    let mut s: Vec<u8> = Vec::with_capacity(text.len());
    for c in u16s(text) {
        if js_space(c) {
            continue;
        }
        let c = match c {
            0x2D => b'+',
            0x5F => b'/',
            c if c < 0x80 => c as u8,
            _ => return None,
        };
        s.push(c);
    }
    if s.len() % 4 == 0 {
        if s.ends_with(b"==") {
            s.truncate(s.len() - 2);
        } else if s.ends_with(b"=") {
            s.truncate(s.len() - 1);
        }
    }
    if s.len() % 4 == 1 {
        return None;
    }
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &c in &s {
        acc = (acc << 6) | val(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// `TextDecoder().decode`: U+FFFD for broken bytes, a leading BOM dropped.
fn utf8_text(b: &[u8]) -> U16 {
    let b = b.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(b);
    u16s(&String::from_utf8_lossy(b))
}

/// `base32Encode`: bytes → base32 without padding.
pub fn base32_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 8 / 5 + 1);
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in bytes {
        acc = (acc << 8) | u32::from(b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(BASE32[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// JavaScript's ToInt32 of an integral number, `& 7`.
fn wire_of(tag: f64) -> u32 {
    (tag.rem_euclid(4_294_967_296.0) as u64 & 7) as u32
}

/// The protobuf reader of the web: varints as JavaScript numbers (`+=` of
/// `(b & 0x7f) * mul`, up to ten bytes), lengths checked against the end.
struct Proto<'a> {
    buf: &'a [u8],
    pos: f64,
}

impl<'a> Proto<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Proto { buf, pos: 0.0 }
    }
    fn done(&self) -> bool {
        self.pos >= self.buf.len() as f64
    }
    fn varint(&mut self) -> Option<f64> {
        let mut result = 0.0;
        let mut mul = 1.0;
        for _ in 0..10 {
            if self.pos >= self.buf.len() as f64 {
                return None;
            }
            let b = self.buf[self.pos as usize];
            self.pos += 1.0;
            result += f64::from(b & 0x7f) * mul;
            if b & 0x80 == 0 {
                return Some(result);
            }
            mul *= 128.0;
        }
        None
    }
    fn bytes(&mut self) -> Option<&'a [u8]> {
        let len = self.varint()?;
        if self.pos + len > self.buf.len() as f64 {
            return None;
        }
        let start = self.pos as usize;
        self.pos += len;
        Some(&self.buf[start..self.pos as usize])
    }
    fn skip(&mut self, wire: u32) -> Option<()> {
        match wire {
            0 => {
                self.varint()?;
            }
            2 => {
                self.bytes()?;
            }
            1 => self.pos += 8.0,
            5 => self.pos += 4.0,
            _ => return None,
        }
        (self.pos <= self.buf.len() as f64).then_some(())
    }
    fn tag(&mut self) -> Option<(f64, u32)> {
        let tag = self.varint()?;
        Some(((tag / 8.0).floor(), wire_of(tag)))
    }
}

struct RawParams<'a> {
    secret: &'a [u8],
    name: U16,
    issuer: U16,
    algorithm: f64,
    digits: f64,
    kind: f64,
}

fn otp_parameters(buf: &[u8]) -> Option<RawParams<'_>> {
    let mut r = Proto::new(buf);
    let mut p = RawParams { secret: &[], name: U16::new(), issuer: U16::new(), algorithm: 0.0, digits: 0.0, kind: 0.0 };
    while !r.done() {
        let (field, wire) = r.tag()?;
        match (field as u64, wire) {
            (1, 2) if field == 1.0 => p.secret = r.bytes()?,
            (2, 2) if field == 2.0 => p.name = utf8_text(r.bytes()?),
            (3, 2) if field == 3.0 => p.issuer = utf8_text(r.bytes()?),
            (4, 0) if field == 4.0 => p.algorithm = r.varint()?,
            (5, 0) if field == 5.0 => p.digits = r.varint()?,
            (6, 0) if field == 6.0 => p.kind = r.varint()?,
            _ => r.skip(wire)?,
        }
    }
    Some(p)
}

fn starts_with(s: &[u16], p: &[u16]) -> bool {
    s.len() >= p.len() && &s[..p.len()] == p
}

/// `parseMigrationUri`: `null` when it is none or anything in it is broken.
pub fn parse_migration(text: &[u16]) -> Option<Jv> {
    let raw = trim(text);
    if !starts_with_ci(raw, "otpauth-migration://offline?") {
        return None;
    }
    let query = &raw[28..];
    if query.iter().any(|&u| is_line_end(u)) {
        return None;
    }
    let params = form_params(query);
    let data = get(&params, "data").filter(|d| !d.is_empty())?;
    let bytes = base64_bytes(data)?;
    let mut accounts = Vec::new();
    let mut refused = Vec::new();
    let (mut batch_id, mut batch_index, mut batch_size) = (0.0, 0.0, 1.0);
    let mut r = Proto::new(&bytes);
    while !r.done() {
        let (field, wire) = r.tag()?;
        if field == 1.0 && wire == 2 {
            let p = otp_parameters(r.bytes()?)?;
            let name = if p.issuer.is_empty() {
                p.name.clone()
            } else {
                let mut n = p.issuer.clone();
                n.extend(u16s(": "));
                n.extend(p.name.iter().copied());
                n
            };
            let algorithm = match p.algorithm {
                a if a == 0.0 || a == 1.0 => Some("SHA1"),
                a if a == 2.0 => Some("SHA256"),
                a if a == 3.0 => Some("SHA512"),
                _ => None,
            };
            let digits = match p.digits {
                d if d == 0.0 || d == 1.0 => Some(6.0),
                d if d == 2.0 => Some(8.0),
                _ => None,
            };
            let refuse = |reason: &str| {
                let mut o = JsObject::new();
                o.set("name", Jv::Str(name.clone()));
                o.set("reason", Jv::s(reason));
                Jv::Obj(o)
            };
            if p.kind == 1.0 {
                refused.push(refuse("counter_based"));
            } else if p.secret.is_empty() {
                refused.push(refuse("no_secret"));
            } else if let (Some(algorithm), Some(digits)) = (algorithm, digits) {
                // „Issuer:account" can also sit in the name field alone.
                let mut account = p.name.clone();
                let mut issuer = p.issuer.clone();
                let colon = account.iter().position(|&u| u == u16::from(b':'));
                let mut prefix = issuer.clone();
                prefix.push(u16::from(b':'));
                if issuer.is_empty() && colon.is_some() {
                    let c = colon.expect("a colon");
                    issuer = trim(&p.name[..c]).to_vec();
                    account = trim(&p.name[c + 1..]).to_vec();
                } else if !issuer.is_empty() && starts_with(&account, &prefix) {
                    account = trim(&account[prefix.len()..]).to_vec();
                }
                accounts.push(account_of(&base32_encode(p.secret), account, issuer, algorithm, digits, 30.0));
            } else {
                refused.push(refuse("unsupported"));
            }
        } else if field == 3.0 && wire == 0 {
            batch_size = r.varint()?;
        } else if field == 4.0 && wire == 0 {
            batch_index = r.varint()?;
        } else if field == 5.0 && wire == 0 {
            batch_id = r.varint()?;
        } else {
            r.skip(wire)?;
        }
    }
    if batch_size < 1.0 {
        batch_size = 1.0;
    }
    let mut part = JsObject::new();
    part.set("accounts", Jv::Arr(accounts));
    part.set("refused", Jv::Arr(refused));
    part.set("batchId", Jv::Num(batch_id));
    part.set("batchIndex", Jv::Num(batch_index));
    part.set("batchSize", Jv::Num(batch_size));
    Some(Jv::Obj(part))
}

// ── the collector ───────────────────────────────────────────────────────────

/// The collector's state as the web holds it between scans:
/// `{batchId, size, parts}` — the parts in the order they were taken.
struct Collector {
    batch_id: Option<Jv>,
    size: Jv,
    parts: Vec<Jv>,
}

fn collector(state: Option<&Jv>) -> Result<Collector, CoreError> {
    let Some(Jv::Obj(s)) = state else {
        return Ok(Collector { batch_id: None, size: Jv::Num(1.0), parts: Vec::new() });
    };
    let parts = match s.get("parts") {
        Some(Jv::Arr(p)) => p.clone(),
        _ => return Err(CoreError::Format("otpauth: the collector holds no parts".into())),
    };
    Ok(Collector { batch_id: s.get("batchId").filter(|b| !matches!(b, Jv::Null)).cloned(), size: s.get("size").cloned().unwrap_or(Jv::Num(1.0)), parts })
}

fn state_of(c: &Collector) -> Jv {
    let mut s = JsObject::new();
    s.set("batchId", c.batch_id.clone().unwrap_or(Jv::Null));
    s.set("size", c.size.clone());
    s.set("parts", Jv::Arr(c.parts.clone()));
    Jv::Obj(s)
}

fn num(v: Option<&Jv>) -> f64 {
    match v {
        Some(Jv::Num(n)) => *n,
        _ => f64::NAN,
    }
}

/// `Map.has` over the batch indexes (SameValueZero).
fn same_key(a: Option<&Jv>, b: Option<&Jv>) -> bool {
    match (a, b) {
        (Some(Jv::Num(x)), Some(Jv::Num(y))) => x == y || (x.is_nan() && y.is_nan()),
        (Some(x), Some(y)) => x.strict_eq(y),
        (None, None) => true,
        _ => false,
    }
}

impl OtpauthQuery {
    pub fn answer(self) -> Result<Value, CoreError> {
        Ok(match self {
            // As JSON text: a label may hold a lone surrogate.
            OtpauthQuery::Parse { text } => Value::String(parse_uri(&text_arg(&text, "trim")?).text()),
            OtpauthQuery::Build { account } => match value(&account)? {
                None => return Err(type_error("Cannot read properties of undefined (reading 'issuer')")),
                Some(a) => match build_uri(&a)? {
                    Some(uri) => json!({ "uri": uri }),
                    None => json!({ "threw": "URIError" }),
                },
            },
            OtpauthQuery::Migration { text } => rows::text_of(parse_migration(&text_arg(&text, "trim")?).as_ref()),
            OtpauthQuery::Collect { state, part } => {
                let mut c = collector(value(&state)?.as_ref())?;
                let part = value(&part)?.ok_or_else(|| type_error("Cannot read properties of undefined (reading 'batchId')"))?;
                let id = part.prop("batchId")?.cloned();
                // `this.batchId !== part.batchId` (it starts as `null`).
                if !matches!((&c.batch_id, &id), (Some(a), Some(b)) if a.strict_eq(b)) {
                    c.batch_id = id;
                    c.parts.clear();
                }
                c.size = part.prop("batchSize")?.cloned().unwrap_or(Jv::Null);
                let index = part.get("batchIndex");
                let added = !c.parts.iter().any(|p| same_key(p.get("batchIndex"), index));
                if added {
                    c.parts.push(part.clone());
                }
                json!({ "added": added, "state": state_of(&c).text() })
            }
            OtpauthQuery::Collected { state } => {
                let c = collector(value(&state)?.as_ref())?;
                let mut order: Vec<&Jv> = c.parts.iter().collect();
                order.sort_by(|a, b| num(a.get("batchIndex")).partial_cmp(&num(b.get("batchIndex"))).unwrap_or(std::cmp::Ordering::Equal));
                let flat = |list: &mut dyn Iterator<Item = &Jv>, k: &str| {
                    let mut out = Vec::new();
                    for p in list {
                        if let Some(Jv::Arr(items)) = p.get(k) {
                            out.extend(items.iter().cloned());
                        }
                    }
                    Jv::Arr(out).text()
                };
                let read = c.parts.len() as f64;
                json!({
                    "read": c.parts.len(),
                    "total": c.size.to_value(),
                    "complete": matches!(c.size, Jv::Num(s) if read >= s),
                    "accounts": flat(&mut order.into_iter(), "accounts"),
                    "refused": flat(&mut c.parts.iter(), "refused"),
                })
            }
        })
    }
}
