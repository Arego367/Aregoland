//! The appearance and language settings of card 0 (0.1.2 colour system,
//! 0.1.92 light/dark/system, 0.30 language) and card 2 (2.4.2 appearance,
//! 2.4.4 named themes, 2.4.42 sharing a theme), moved into the core from
//! `src/app/lib/theme.ts` and `src/app/lib/languages.ts` (3642bg). The web's
//! files are adapters over this since; their comments keep the reasons for
//! what stays there, this file keeps the rules.
//!
//! What stays on the web: painting (`applyTheme`, the design token tables,
//! following the device's light/dark), the `aregoland-theme-updated` event
//! (fired by the adapter after every save that did not throw), the share
//! link (`share-link.ts`), the preview labels (i18n keys) and the boot
//! script `public/boot-theme.js`, which reads `aregoland_dark_mode` with the
//! same rule as [`read_theme_mode`] before any code loads.
//!
//! **Member order is part of the format.** A config is a JavaScript object
//! the caller may store again (`saveTheme(loadTheme())`), with whatever extra
//! members the stored text carried. So configs cross the border as JSON TEXT
//! and this part keeps them as JavaScript does ([`J`]): insertion order,
//! array-index keys first, a repeated name keeps its first place and takes
//! the last value, strings as UTF-16 code units (a stored string spreads into
//! one member per code unit, half surrogates included).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::doors::keys;
use crate::jsv::jv::Jv;
use crate::js::{js_num, JsObject};
use crate::viewmodel::{Context, CoreError};

// ── JavaScript values ───────────────────────────────────────────────────────

/// A value as `JSON.parse` makes it in JavaScript.
#[derive(Debug, Clone)]
enum J {
    Null,
    Bool(bool),
    Num(f64),
    /// UTF-16 code units: JavaScript strings may hold half a surrogate pair.
    Str(Vec<u16>),
    Arr(Vec<J>),
    Obj(JsObject<J>),
}

fn s(text: &str) -> J {
    J::Str(text.encode_utf16().collect())
}

impl J {
    fn is_str(&self, text: &str) -> bool {
        matches!(self, J::Str(u) if u.iter().copied().eq(text.encode_utf16()))
    }

    /// `v[k]` for a named member: only an object has one.
    fn member(&self, k: &str) -> Option<&J> {
        match self {
            J::Obj(o) => o.get(k),
            _ => None,
        }
    }

    /// The own enumerable members `{...v}` copies: a string one per code
    /// unit, an array one per index, an object its members; `null`, numbers
    /// and booleans none.
    fn own_entries(&self) -> Vec<(String, J)> {
        match self {
            J::Str(u) => u.iter().enumerate().map(|(i, c)| (i.to_string(), J::Str(vec![*c]))).collect(),
            J::Arr(items) => items.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
            J::Obj(o) => o.iter().map(|(k, v)| (k.to_string(), v.clone())).collect(),
            J::Null | J::Bool(_) | J::Num(_) => Vec::new(),
        }
    }

    /// `typeof v === "object" && v !== null`.
    fn is_object(&self) -> bool {
        matches!(self, J::Arr(_) | J::Obj(_))
    }
}

/// JavaScript truthiness (`undefined` is `None`).
fn truthy(v: Option<&J>) -> bool {
    match v {
        None | Some(J::Null) => false,
        Some(J::Bool(b)) => *b,
        Some(J::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(J::Str(u)) => !u.is_empty(),
        Some(J::Arr(_) | J::Obj(_)) => true,
    }
}

/// `a === b` (`undefined` is `None`). Two parsed objects are never the same
/// object.
fn strict_eq(a: Option<&J>, b: Option<&J>) -> bool {
    match (a, b) {
        (None, None) | (Some(J::Null), Some(J::Null)) => true,
        (Some(J::Bool(x)), Some(J::Bool(y))) => x == y,
        (Some(J::Num(x)), Some(J::Num(y))) => x == y,
        (Some(J::Str(x)), Some(J::Str(y))) => x == y,
        _ => false,
    }
}

/// `String(v)` — what `localStorage.setItem` stores for a value that is not
/// a string. `null` never gets here (the store door throws on it first).
fn to_js_string(v: &J) -> String {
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
fn num_string(n: f64) -> String {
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
fn parse(text: &str) -> Option<J> {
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
fn stringify(v: &J) -> String {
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
fn quote(out: &mut String, units: &[u16]) {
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

// ── the look ────────────────────────────────────────────────────────────────

/// The members of a config, in the order `DEFAULT_THEME` has them.
const CONFIG_MEMBERS: [&str; 10] =
    ["mode", "accent", "bgTint", "textTint", "iconVivid", "fontSize", "font", "roundness", "density", "reduceMotion"];

/// `DEFAULT_THEME`. Light/dark defaults to „like the device" (0.1.92), the
/// accent to blue (Aras: „mehr Blau").
fn default_theme() -> JsObject<J> {
    let mut o = JsObject::new();
    for (k, v) in [
        ("mode", s("system")),
        ("accent", s("blue")),
        ("bgTint", s("neutral")),
        ("textTint", s("neutral")),
        ("iconVivid", s("standard")),
        ("fontSize", s("normal")),
        ("font", s("system")),
        ("roundness", s("normal")),
        ("density", s("normal")),
        ("reduceMotion", J::Bool(false)),
    ] {
        o.set(k, v);
    }
    o
}

/// `readThemeMode`: the value stored under `aregoland_dark_mode`.
/// `public/boot-theme.js` reads the same key with the same rule — whoever
/// changes one changes both.
///
/// The old values up to 2762: "false" was always a choice (light was never
/// the default) and stays light. "true", on the other hand, was written along
/// by every save while dark was the default — it almost always means „never
/// chosen" and so reads as „like the device".
pub fn read_theme_mode(raw: Option<&str>) -> &'static str {
    match raw {
        Some("light" | "false") => "light",
        Some("dark") => "dark",
        _ => "system",
    }
}

/// `readIconVivid`: everything but "soft" — the old "vivid" too, whose
/// chroma left sRGB (2194b) — reads as "standard", never refused.
fn read_icon_vivid(raw: Option<&J>) -> J {
    s(if raw.is_some_and(|v| v.is_str("soft")) { "soft" } else { "standard" })
}

/// The rule a stored look that JavaScript cannot destructure answers with
/// (`aregoland_theme` holds `null`): `loadTheme` throws a TypeError there.
pub const THEME_NOT_AN_OBJECT: &str = "theme-not-an-object";
/// The rule a save without a mode answers with: the store door reads the
/// value's length and throws a TypeError before anything is written.
pub const THEME_MODE_MISSING: &str = "theme-mode-missing";

fn committed(cx: &Context, key: &crate::doors::LocalKey) -> Option<String> {
    cx.store.get_committed(key).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

/// `{ ...DEFAULT_THEME, ...style, iconVivid: readIconVivid(style.iconVivid),
/// mode }`.
fn complete(style: Vec<(String, J)>, mode: J) -> JsObject<J> {
    let mut out = default_theme();
    let mut icon = None;
    for (k, v) in style {
        if k == "iconVivid" {
            icon = Some(v.clone());
        }
        out.set(&k, v);
    }
    out.set("iconVivid", read_icon_vivid(icon.as_ref()));
    out.set("mode", mode);
    out
}

/// `{ dark, mode, ...style } = v`: the members without those two.
fn style_of(v: &J) -> Vec<(String, J)> {
    v.own_entries().into_iter().filter(|(k, _)| k != "dark" && k != "mode").collect()
}

/// `loadTheme`: light/dark has always lived under `aregoland_dark_mode`, the
/// rest under `aregoland_theme`. Both are read as the store really holds
/// them (a look that was refused is not the look of the next start).
fn load_theme(cx: &Context) -> Result<JsObject<J>, CoreError> {
    let mode = s(read_theme_mode(committed(cx, &keys::AREGOLAND_DARK_MODE).as_deref()));
    let text = committed(cx, &keys::AREGOLAND_THEME).unwrap_or_else(|| "{}".into());
    // Broken JSON reads as `{}`; JSON `null` cannot be destructured.
    let rest = parse(&text).unwrap_or(J::Obj(JsObject::new()));
    if matches!(rest, J::Null) {
        return Err(CoreError::Refused(THEME_NOT_AN_OBJECT));
    }
    Ok(complete(style_of(&rest), mode))
}

// ── named themes (405e) ─────────────────────────────────────────────────────

/// One saved theme: `{ id, name, config }` in that order.
struct Saved {
    id: J,
    name: J,
    config: J,
}

impl Saved {
    fn value(&self) -> J {
        let mut o = JsObject::new();
        o.set("id", self.id.clone());
        o.set("name", self.name.clone());
        o.set("config", self.config.clone());
        J::Obj(o)
    }
}

fn list_text(list: &[Saved]) -> String {
    stringify(&J::Arr(list.iter().map(Saved::value).collect()))
}

/// `profileConfig`: themes from before 2762 carry `dark: boolean` instead of
/// `mode`. A saved theme was a choice, so it becomes light or dark — not
/// „like the device".
fn profile_config(raw: Option<&J>) -> J {
    let raw = raw.filter(|v| v.is_object());
    let mode = raw.and_then(|v| v.member("mode"));
    let dark = raw.and_then(|v| v.member("dark"));
    let resolved = match (mode, dark) {
        (Some(m), _) if ["system", "light", "dark"].iter().any(|k| m.is_str(k)) => m.clone(),
        (_, Some(J::Bool(d))) => s(if *d { "dark" } else { "light" }),
        _ => s("system"),
    };
    J::Obj(complete(raw.map(style_of).unwrap_or_default(), resolved))
}

/// `loadThemeProfiles`: missing members filled from the defaults (as for the
/// active look); rows without a string id and name are left out.
fn load_profiles(cx: &Context) -> Vec<Saved> {
    let text = committed(cx, &keys::AREGOLAND_THEME_PROFILES).unwrap_or_else(|| "[]".into());
    let Some(J::Arr(rows)) = parse(&text) else { return Vec::new() };
    rows.iter()
        .filter_map(|p| {
            let (id, name) = (p.member("id")?, p.member("name")?);
            (matches!(id, J::Str(_)) && matches!(name, J::Str(_))).then(|| Saved {
                id: id.clone(),
                name: name.clone(),
                config: profile_config(p.member("config")),
            })
        })
        .collect()
}

// ── the share code (405f) ───────────────────────────────────────────────────

/// `THEME_SHARE_PREFIX`: Aregoland theme, version 1.
pub const SHARE_PREFIX: &str = "AT1";

// The fixed order of the value lists IS the exchange format — never reorder,
// only append, so old codes stay stable.
const SHARE_ACCENTS: [&str; 8] = ["blue", "indigo", "violet", "teal", "cyan", "green", "amber", "pink"];
const SHARE_TINTS: [&str; 5] = ["neutral", "blue", "green", "violet", "warm"];
// Place 1 was "vivid" — since 2194b it reads as "standard", so old codes still
// open and the digit for "soft" stays where it was.
const SHARE_ICONS: [&str; 3] = ["standard", "standard", "soft"];
const SHARE_FONT_SIZES: [&str; 4] = ["small", "normal", "large", "xlarge"];
const SHARE_FONTS: [&str; 4] = ["system", "serif", "legible", "dyslexic"];
const SHARE_ROUNDNESS: [&str; 3] = ["square", "normal", "round"];
const SHARE_DENSITY: [&str; 3] = ["compact", "normal", "airy"];
// First digit: 0 light, 1 dark were the old light/dark — „like the device"
// came as 2 at the end, so old codes read unchanged.
const SHARE_MODES: [&str; 3] = ["light", "dark", "system"];

/// The lists in digit order, each with its config member.
const SHARE_FIELDS: [(&str, &[&str]); 9] = [
    ("mode", &SHARE_MODES),
    ("accent", &SHARE_ACCENTS),
    ("bgTint", &SHARE_TINTS),
    ("textTint", &SHARE_TINTS),
    ("iconVivid", &SHARE_ICONS),
    ("fontSize", &SHARE_FONT_SIZES),
    ("font", &SHARE_FONTS),
    ("roundness", &SHARE_ROUNDNESS),
    ("density", &SHARE_DENSITY),
];

/// `encodeThemeShare`: "AT1" + one digit per parameter, the index in its
/// list (`indexOf`, so only the very string counts); unknown is 0.
fn encode_share(cfg: &J) -> String {
    let mut out = String::from(SHARE_PREFIX);
    for (k, list) in SHARE_FIELDS {
        let v = cfg.member(k);
        let at = list.iter().position(|x| v.is_some_and(|v| v.is_str(x))).unwrap_or(0);
        out.push_str(&at.to_string());
    }
    out.push(if truthy(cfg.member("reduceMotion")) { '1' } else { '0' });
    out
}

/// `decodeThemeShare`: the first "AT1" + ten ASCII digits anywhere in the
/// input (a pasted link works like a scanned code); an unknown digit falls
/// back to the default, so codes of a later list stay readable.
fn decode_share(input: &str) -> Option<JsObject<J>> {
    let b = input.as_bytes();
    let at = (0..b.len()).find(|&i| {
        b[i..].starts_with(SHARE_PREFIX.as_bytes()) && b.get(i + 3..i + 13).is_some_and(|d| d.iter().all(u8::is_ascii_digit))
    })?;
    let d: Vec<usize> = b[at + 3..at + 13].iter().map(|c| (c - b'0') as usize).collect();
    let defaults = default_theme();
    let mut out = JsObject::new();
    for (i, (k, list)) in SHARE_FIELDS.iter().enumerate() {
        out.set(k, list.get(d[i]).map(|v| s(v)).unwrap_or_else(|| defaults.get(k).expect("a default").clone()));
    }
    out.set("reduceMotion", J::Bool(d[9] == 1));
    Some(out)
}

// ── languages (0.30) ────────────────────────────────────────────────────────

/// The app's languages (code, native name, flag) — the one source the
/// language menus read. The codes must match the locales `src/i18n/i18n.ts`
/// registers.
pub const LANGUAGES: [(&str, &str, &str); 27] = [
    ("ar", "العربية", "🇸🇦"),
    ("bg", "Български", "🇧🇬"),
    ("cs", "Čeština", "🇨🇿"),
    ("da", "Dansk", "🇩🇰"),
    ("de", "Deutsch", "🇩🇪"),
    ("el", "Ελληνικά", "🇬🇷"),
    ("en", "English", "🇬🇧"),
    ("es", "Español", "🇪🇸"),
    ("et", "Eesti", "🇪🇪"),
    ("fi", "Suomi", "🇫🇮"),
    ("fr", "Français", "🇫🇷"),
    ("hr", "Hrvatski", "🇭🇷"),
    ("hu", "Magyar", "🇭🇺"),
    ("it", "Italiano", "🇮🇹"),
    ("lt", "Lietuvių", "🇱🇹"),
    ("lv", "Latviešu", "🇱🇻"),
    ("mt", "Malti", "🇲🇹"),
    ("nl", "Nederlands", "🇳🇱"),
    ("no", "Norsk", "🇳🇴"),
    ("pl", "Polski", "🇵🇱"),
    ("pt", "Português", "🇵🇹"),
    ("ro", "Română", "🇷🇴"),
    ("ru", "Русский", "🇷🇺"),
    ("sk", "Slovenčina", "🇸🇰"),
    ("sl", "Slovenščina", "🇸🇮"),
    ("sv", "Svenska", "🇸🇪"),
    ("uk", "Українська", "🇺🇦"),
];

/// `languageName`: the native name, else the code itself.
pub fn language_name(code: &str) -> &str {
    LANGUAGES.iter().find(|(c, _, _)| *c == code).map(|(_, n, _)| *n).unwrap_or(code)
}

fn languages_text() -> String {
    let rows: Vec<J> = LANGUAGES
        .iter()
        .map(|(c, n, f)| {
            let mut o = JsObject::new();
            o.set("code", s(c));
            o.set("name", s(n));
            o.set("flag", s(f));
            J::Obj(o)
        })
        .collect();
    stringify(&J::Arr(rows))
}

// ── the part ────────────────────────────────────────────────────────────────

/// The settings part of card 0's module. Nothing lives only in memory.
#[derive(Debug, Default)]
pub struct Settings;

/// Configs are their JSON text (`JSON.stringify(cfg)` on the way in, text in
/// JavaScript's member order on the way out).
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum SettingsAction {
    /// `saveTheme`: answers `{ stored }`; refused with
    /// [`THEME_MODE_MISSING`] (the web throws a TypeError) before any write.
    Save { config: String },
    /// `addThemeProfile`; `id` is the caller's `crypto.randomUUID()`.
    /// Answers `{ list, stored }`.
    AddProfile { id: String, name: String, config: String },
    /// `deleteThemeProfile`. Answers `{ list, stored }`.
    DeleteProfile { id: String },
}

/// Questions without members are written `Name {}`: serde lets a unit
/// variant of a tagged enum pass unknown members, a struct variant refuses them.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "q", rename_all = "camelCase", deny_unknown_fields)]
pub enum SettingsQuery {
    /// `readThemeMode(raw)`.
    Mode { raw: Option<String> },
    /// `readIconVivid(raw)` — the caller sends a string, or nothing for any
    /// other value (only the string "soft" counts).
    IconVivid { raw: Option<String> },
    /// `loadTheme` (text); refused with [`THEME_NOT_AN_OBJECT`].
    Theme {},
    /// `DEFAULT_THEME` (text).
    DefaultTheme {},
    /// `loadThemeProfiles` (text).
    Profiles {},
    /// `themesEqual(a, b)` (texts).
    Equal { a: String, b: String },
    /// `encodeThemeShare(cfg)` (text).
    Encode { config: String },
    /// `decodeThemeShare(input)`: the config's text, or `null`.
    Decode { input: String },
    /// `LANGUAGES` (text).
    Languages {},
    /// `languageName(code)`.
    LanguageName { code: String },
    /// The „Links erlauben" switch (allow-links.ts, 838, 4456b): `locked` =
    /// a FSK 0/6 child (`isChildLocked`, as the web knows it). Answers
    /// `{allowed, self, lockedByGuardian, hint}`.
    Links { locked: bool },
    /// `cleanColorRow(value)` (4460b, [`super::color_row`]): `value` is the
    /// row as JSON text (absent: `undefined`); answers the clean row's text.
    ColorRow { value: Option<String> },
    /// `internalApplyColorRow(value)`: the row to write (text), or `null`;
    /// `current` is the stored row's text (`null` when never changed here).
    ColorRowApply { value: Option<String>, current: Option<String> },
    /// The colour rules (4460ax, [`super::event_color::ask`]): `ask` names
    /// the question, `args` its members as one JSON text.
    Color { ask: String, args: String },
}

/// Everything the settings part shows: the active look (`null` when the
/// stored look cannot be read — `loadTheme` throws there) and the named
/// themes, as texts.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsRead {
    pub theme: Option<String>,
    pub profiles: String,
}

/// A JSON text the caller wrote (`JSON.stringify`), as JavaScript reads it;
/// absent: `undefined` (None).
fn json_value(text: Option<&str>) -> Result<Option<Jv>, CoreError> {
    text.map(|t| Jv::parse(t).ok_or_else(|| CoreError::Format("settings: a value is not JSON".into()))).transpose()
}

/// A config text as the caller's object.
fn config(text: &str) -> Result<J, CoreError> {
    parse(text).ok_or_else(|| CoreError::Format("settings: a config is not JSON".into()))
}

impl Settings {
    pub fn read(&self, cx: &Context) -> SettingsRead {
        SettingsRead {
            theme: load_theme(cx).ok().map(|o| stringify(&J::Obj(o))),
            profiles: list_text(&load_profiles(cx)),
        }
    }

    pub fn query(&self, cx: &Context, q: SettingsQuery) -> Result<Value, CoreError> {
        Ok(match q {
            SettingsQuery::Mode { raw } => json!(read_theme_mode(raw.as_deref())),
            SettingsQuery::IconVivid { raw } => json!(if raw.as_deref() == Some("soft") { "soft" } else { "standard" }),
            SettingsQuery::Theme {} => json!(stringify(&J::Obj(load_theme(cx)?))),
            SettingsQuery::DefaultTheme {} => json!(stringify(&J::Obj(default_theme()))),
            SettingsQuery::Profiles {} => json!(list_text(&load_profiles(cx))),
            SettingsQuery::Equal { a, b } => {
                let (a, b) = (config(&a)?, config(&b)?);
                json!(CONFIG_MEMBERS.iter().all(|k| strict_eq(a.member(k), b.member(k))))
            }
            SettingsQuery::Encode { config: c } => json!(encode_share(&config(&c)?)),
            SettingsQuery::Decode { input } => decode_share(&input).map(|o| json!(stringify(&J::Obj(o)))).unwrap_or(Value::Null),
            SettingsQuery::Languages {} => json!(languages_text()),
            SettingsQuery::LanguageName { code } => json!(language_name(&code)),
            SettingsQuery::Links { locked } => links(cx, locked),
            SettingsQuery::ColorRow { value } => {
                let v = json_value(value.as_deref())?;
                json!(super::color_row::row_text(super::color_row::clean(v.as_ref())))
            }
            SettingsQuery::ColorRowApply { value, current } => {
                let (v, c) = (json_value(value.as_deref())?, json_value(current.as_deref())?);
                let c = c.filter(|c| !matches!(c, Jv::Null));
                super::color_row::apply(v.as_ref(), c.as_ref()).map_or(Value::Null, |t| json!(t))
            }
            SettingsQuery::Color { ask, args } => {
                let a = Jv::parse(&args).ok_or_else(|| CoreError::Format("settings: colour arguments are not JSON".into()))?;
                super::event_color::ask(&ask, &a)?
            }
        })
    }

    pub fn act(&mut self, cx: &Context, action: SettingsAction) -> Result<Value, CoreError> {
        match action {
            SettingsAction::Save { config: c } => {
                let cfg = config(&c)?;
                // The store door reads `value.length`: a missing or null mode
                // throws there, before either write.
                let mode = match cfg.member("mode") {
                    None | Some(J::Null) => return Err(CoreError::Refused(THEME_MODE_MISSING)),
                    Some(m) => to_js_string(m),
                };
                // Both writes are tried; `false` means the look does NOT lie
                // there and the next start shows the old one (1445s) — a
                // chosen look is content, so the person learns of it.
                let ok_dark = cx.store.put(&keys::AREGOLAND_DARK_MODE, mode.as_bytes()).is_ok();
                let mut rest = JsObject::new();
                for (k, v) in cfg.own_entries() {
                    if k != "mode" {
                        rest.set(&k, v);
                    }
                }
                let ok_rest = cx.store.put(&keys::AREGOLAND_THEME, stringify(&J::Obj(rest)).as_bytes()).is_ok();
                Ok(json!({ "stored": ok_dark && ok_rest }))
            }
            SettingsAction::AddProfile { id, name, config: c } => {
                let cfg = config(&c)?;
                let mut list = load_profiles(cx);
                // `{ ...config }`: the caller's config as it is, not filled.
                let mut copy = JsObject::new();
                for (k, v) in cfg.own_entries() {
                    copy.set(&k, v);
                }
                list.push(Saved { id: s(&id), name: s(&name), config: J::Obj(copy) });
                let text = list_text(&list);
                let stored = cx.store.put(&keys::AREGOLAND_THEME_PROFILES, text.as_bytes()).is_ok();
                Ok(json!({ "list": text, "stored": stored }))
            }
            SettingsAction::DeleteProfile { id } => {
                let list: Vec<Saved> = load_profiles(cx).into_iter().filter(|p| !p.id.is_str(&id)).collect();
                // Nothing left: the key goes — deleting makes room and so
                // works on a full store too.
                if list.is_empty() {
                    let _ = cx.store.remove(&keys::AREGOLAND_THEME_PROFILES);
                    return Ok(json!({ "list": "[]", "stored": true }));
                }
                let text = list_text(&list);
                let stored = cx.store.put(&keys::AREGOLAND_THEME_PROFILES, text.as_bytes()).is_ok();
                Ok(json!({ "list": text, "stored": stored }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_as_javascript_reads_and_writes_it() {
        for (text, want) in [
            (r#"{"b":1,"a":2,"1":3,"0":4}"#, r#"{"0":4,"1":3,"b":1,"a":2}"#),
            (r#"{"a":1,"b":2,"a":3}"#, r#"{"a":3,"b":2}"#),
            (r#"[1e21,1e-7,0.000001,-0,12.50]"#, r#"[1e+21,1e-7,0.000001,0,12.5]"#),
            (r#""\ud83d\u0007\/""#, r#""\ud83d\u0007/""#),
            (" [ 1 , { } ] ", "[1,{}]"),
        ] {
            assert_eq!(stringify(&parse(text).unwrap()), want, "{text}");
        }
        for bad in ["", "01", "1.", "[1,]", "{\"a\":1,}", "'x'", "\"\u{1}\"", "nul", "1 2", "{a:1}", "\"\\x\""] {
            assert!(parse(bad).is_none(), "{bad:?}");
        }
        let deep = format!("{}{}", "[".repeat(MAX_DEPTH + 2), "]".repeat(MAX_DEPTH + 2));
        assert!(parse(&deep).is_none());
    }

    #[test]
    fn string_of_a_value() {
        for (text, want) in [("12", "12"), ("true", "true"), (r#"["dark",null,["x",1]]"#, "dark,,x,1"), (r#"{"a":1}"#, "[object Object]"), ("1e21", "1e+21")] {
            assert_eq!(to_js_string(&parse(text).unwrap()), want);
        }
    }
}

/// TS `isSelfLinksAllowed` / `isGuardianLinksAllowed`: the value as the store
/// committed it (raw `getItem`), default off.
fn committed_is(cx: &Context, key: &crate::doors::LocalKey, on: &str) -> bool {
    cx.store.get_committed(key).ok().flatten().is_some_and(|b| b == on.as_bytes())
}

/// TS `areLinksAllowed`, `isLinksLockedByGuardian`, `linkBlockedHintKey`: a
/// FSK 0/6 child follows its guardian's value, everyone else their own; both
/// default off.
fn links(cx: &Context, locked: bool) -> Value {
    let own = committed_is(cx, &keys::AREGOLAND_ALLOW_LINKS, "1");
    let allowed = if locked { committed_is(cx, &keys::AREGOLAND_CHILD_ALLOW_LINKS, "true") } else { own };
    json!({
        "allowed": allowed,
        "self": own,
        "lockedByGuardian": locked,
        "hint": if locked { "links.blockedGuardian" } else { "links.blockedSelf" },
    })
}
