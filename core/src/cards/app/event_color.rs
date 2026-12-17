//! The colour of a thing (card 0 0.1.42, „Free colour for appointments",
//! 4115; the colour choice of the whole app since 4319), moved from
//! `src/app/lib/event-colors.ts` (4460ax):
//!
//! * the ready colours — twelve hues in three shades (Hell, Kräftig,
//!   Dunkel) and five greys, measured on the sheet; the eight „Kräftig"
//!   hues that ARE a palette tone are stored as the tone's name (they move
//!   with light/dark), every other one as `#RRGGBB`; each with its name:
//!   the tone's own, „<hue> hell", „<hue> dunkel" or the bare word;
//! * a stored colour's value: a tone name stays, a free colour (`#` and
//!   three or six hex digits) is normalised, every other legacy form goes
//!   the palette way (the tone `palette-color.ts` reads, handed in);
//! * a value's facts: the ready colour it IS, its hex, the nearest ready
//!   colour in OKLab (the space the palette is defined in), the words around
//!   its name („≈", „Farbe:", „ähnlich wie");
//! * the lettering on a free colour (black or white, whichever holds the
//!   higher contrast) and whether its swatch needs an outline;
//! * the records that keep a tone beside a free colour (World tiles, 4319).
//!
//! In the start module: every colour field and every painted appointment
//! reads them, on any screen, from the first one on (card 0.134.5).
//!
//! What stays on the web: the CSS classes of a tone (presentation,
//! `palette-color.ts`), the i18n texts, the legacy tone reading
//! (`toPaletteTone`, a VIEW helper of the screens) and a cache per value.
//! The native apps have no `palette-color.ts`: they leave `tone` out of
//! `colorOf` and the core reads it the same way (`palette_tone`, 4477ha).

use serde_json::{json, Value};

use crate::viewmodel::CoreError;

use crate::jsv::jv::{Jv, U16};

use crate::jsv::text::{js_space, trim};

use super::color_row::{normalize_hex, TONES};

const BASES: [&str; 12] = [
    "red", "orange", "ochre", "yellow", "yellowGreen", "green", "turquoise", "skyBlue", "blue", "indigo", "violet", "pink",
];
const GRAYS: [&str; 5] = ["white", "lightGray", "gray", "darkGray", "black"];

/// Measured on the sheet (dev build 9858394): Hell, Kräftig, Dunkel, Grautöne.
const HEX: [&str; 41] = [
    "#FCA0A7", "#F9A782", "#E7B369", "#C8C26B", "#9FCE85", "#73D4AC", "#57D4D4", "#65CDF3", "#8DC1FF", "#B6B4FF", "#D9A8EF", "#F1A1CE",
    "#D85164", "#D55C13", "#C07200", "#978900", "#559B1B", "#00A46C", "#00A3A6", "#0098D2", "#3186E9", "#7E72E7", "#AC61CB", "#CA549D",
    "#8F2E3D", "#8D3700", "#7E4700", "#615700", "#326402", "#006A42", "#00696B", "#00618B", "#17559B", "#504799", "#703A86", "#853166",
    "#FFFFFF", "#C8C8C8", "#8A8A8A", "#4A4A4A", "#000000",
];

/// The „Kräftig" hues that ARE a palette tone.
fn tone_of_base(base: &str) -> Option<&'static str> {
    Some(match base {
        "yellow" => "amber",
        "green" => "green",
        "turquoise" => "teal",
        "skyBlue" => "cyan",
        "blue" => "blue",
        "indigo" => "indigo",
        "violet" => "violet",
        "pink" => "pink",
        _ => return None,
    })
}

/// One ready colour.
pub struct Ready {
    pub value: String,
    pub hex: &'static str,
    pub shade: &'static str,
    pub base: &'static str,
}

/// `READY_COLORS`.
pub fn ready() -> Vec<Ready> {
    HEX.iter()
        .enumerate()
        .map(|(i, &hex)| {
            if i >= 36 {
                return Ready { value: hex.to_string(), hex, shade: "gray", base: GRAYS[i - 36] };
            }
            let base = BASES[i % 12];
            let shade = if i < 12 {
                "light"
            } else if i < 24 {
                "strong"
            } else {
                "dark"
            };
            let tone = if shade == "strong" { tone_of_base(base) } else { None };
            Ready { value: tone.map_or_else(|| hex.to_string(), str::to_string), hex, shade, base }
        })
        .collect()
}

fn is_tone_str(s: &str) -> bool {
    TONES.contains(&s)
}

fn is_tone(s: &[u16]) -> bool {
    TONES.iter().any(|t| t.encode_utf16().eq(s.iter().copied()))
}

/// `readyName`'s branches: the tone's own name, „<hue> hell", „<hue>
/// dunkel", or the bare word.
fn name_spec(c: &Ready) -> Value {
    let word = format!("common.colors.{}", c.base);
    if c.shade == "strong" && is_tone_str(&c.value) {
        return json!({ "tone": c.value });
    }
    match c.shade {
        "light" => json!({ "of": "common.colors.lightOf", "word": word }),
        "dark" => json!({ "of": "common.colors.darkOf", "word": word }),
        _ => json!({ "word": word }),
    }
}

/// The ready colours as the screens read them, with their names.
pub fn ready_table() -> Value {
    Value::Array(
        ready()
            .iter()
            .map(|c| json!({ "value": c.value, "hex": c.hex, "shade": c.shade, "baseKey": format!("common.colors.{}", c.base), "name": name_spec(c) }))
            .collect(),
    )
}

fn text(s: &[u16]) -> String {
    crate::jsv::jv::lossy(s)
}

/// `isFreeColor(stored)`: a string, a hex colour, written with its `#`.
pub fn is_free(stored: Option<&Jv>) -> bool {
    let Some(Jv::Str(s)) = stored else { return false };
    normalize_hex(s).is_some() && trim(s).first() == Some(&u16::from(b'#'))
}

/// `toEventColor(stored)`; `tone` is `toPaletteTone(stored)`.
pub fn value_of(stored: Option<&Jv>, tone: &str) -> Value {
    if let Some(Jv::Str(s)) = stored {
        if is_tone(s) {
            return json!(text(s));
        }
    }
    if is_free(stored) {
        if let Some(Jv::Str(s)) = stored {
            return json!(text(&normalize_hex(s).unwrap_or_default()));
        }
    }
    json!(tone)
}

/// `readyColorOf(value)`: the index of the ready colour this value IS;
/// `upper` is `value.toUpperCase()`, handed in (the platform's Unicode case
/// tables stay out of the start module).
fn ready_index(value: &[u16], upper: &[u16], table: &[Ready]) -> Option<usize> {
    let v: &[u16] = if is_tone(value) { value } else { upper };
    table.iter().position(|c| c.value.encode_utf16().eq(v.iter().copied()))
}

fn hex_digit(u: u16) -> Option<u32> {
    char::from_u32(u32::from(u)).and_then(|c| c.to_digit(16))
}

/// `parseInt(s, 16)`, correctly rounded as JavaScript gives it.
fn parse_int16(s: &[u16]) -> f64 {
    let mut i = 0;
    while i < s.len() && js_space(s[i]) {
        i += 1;
    }
    let mut neg = false;
    if i < s.len() && (s[i] == u16::from(b'-') || s[i] == u16::from(b'+')) {
        neg = s[i] == u16::from(b'-');
        i += 1;
    }
    if i + 1 < s.len() && s[i] == u16::from(b'0') && (s[i + 1] == u16::from(b'x') || s[i + 1] == u16::from(b'X')) {
        i += 2;
    }
    let digits: Vec<u32> = s[i..].iter().map_while(|&u| hex_digit(u)).collect();
    if digits.is_empty() {
        return f64::NAN;
    }
    // The bits from the first set one on.
    let mut bits: Vec<bool> = digits.iter().flat_map(|d| (0..4).rev().map(move |k| (d >> k) & 1 == 1)).collect();
    let lead = bits.iter().position(|&b| b).unwrap_or(bits.len());
    bits.drain(..lead);
    let n = if bits.is_empty() {
        0.0
    } else if bits.len() <= 53 {
        bits.iter().fold(0u64, |acc, &b| (acc << 1) | u64::from(b)) as f64
    } else {
        let mut m = bits[..53].iter().fold(0u64, |acc, &b| (acc << 1) | u64::from(b));
        let round = bits[53];
        let sticky = bits[54..].iter().any(|&b| b);
        if round && (sticky || m & 1 == 1) {
            m += 1;
        }
        let shift = bits.len() - 53;
        (m as f64) * 2f64.powi(i32::try_from(shift).unwrap_or(i32::MAX))
    };
    if neg {
        -n
    } else {
        n
    }
}

/// `ToInt32(x)` as its 32 bits.
fn int32_bits(x: f64) -> u32 {
    if !x.is_finite() {
        return 0;
    }
    let m = x.trunc() % 4_294_967_296.0;
    let m = if m < 0.0 { m + 4_294_967_296.0 } else { m };
    m as u32
}

/// `rgb(hex)`: `parseInt(hex.slice(1), 16)` split into its three bytes.
fn rgb(hex: &[u16]) -> [f64; 3] {
    let n = int32_bits(parse_int16(hex.get(1..).unwrap_or(&[])));
    [f64::from((n >> 16) & 255), f64::from((n >> 8) & 255), f64::from(n & 255)]
}

fn lin(c: f64) -> f64 {
    let v = c / 255.0;
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn luminance(hex: &[u16]) -> f64 {
    let [r, g, b] = rgb(hex).map(lin);
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

/// `inkFor(hex)`: black or white, whichever has the higher contrast.
pub fn ink(hex: &[u16]) -> &'static str {
    let l = luminance(hex);
    if 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 {
        "#FFFFFF"
    } else {
        "#000000"
    }
}

/// `needsOutline(hex)`: light enough to need an outline on a light surface.
pub fn outline(hex: &[u16]) -> bool {
    luminance(hex) > 0.7
}

fn oklab(hex: &[u16]) -> [f64; 3] {
    let [r, g, b] = rgb(hex).map(lin);
    let l = (0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b).cbrt();
    let m = (0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b).cbrt();
    let s = (0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b).cbrt();
    [
        0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s,
        1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s,
        0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s,
    ]
}

/// `nearestReady(hex)`: the index of the nearest ready colour.
pub fn nearest(hex: &[u16], table: &[Ready]) -> usize {
    let a = oklab(hex);
    let mut best = 0;
    let mut best_d = f64::INFINITY;
    for (i, c) in table.iter().enumerate() {
        let h: U16 = c.hex.encode_utf16().collect();
        let b = oklab(&h);
        let (x, y, z) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        let d = x * x + y * y + z * z;
        if d < best_d {
            best_d = d;
            best = i;
        }
    }
    best
}

/// A value's facts: the ready colour it is, its hex, the ready colour its
/// name is read from and the words around that name.
pub fn facts(value: &[u16], upper: &[u16]) -> Value {
    let table = ready();
    // `nearestReady` reads the text as hex whatever it is (a tone name too).
    let near = nearest(value, &table);
    match ready_index(value, upper, &table) {
        Some(i) => json!({
            "ready": i,
            "hex": table[i].hex,
            "nearest": near,
            "name": i,
            "short": null,
            "sentence": "common.colors.colorIs",
        }),
        None => json!({
            "ready": null,
            "hex": text(upper),
            "nearest": near,
            "name": near,
            "short": "common.colors.near",
            "sentence": "common.colors.colorSimilar",
        }),
    }
}

/// `toneAndColor(picked)`: `value` is `toEventColor(picked)`, `valueTone`
/// its `toPaletteTone`.
pub fn tone_and_color(value: &[u16], value_tone: &str) -> Value {
    if is_tone(value) {
        return json!({ "tone": text(value) });
    }
    json!({ "tone": value_tone, "color": text(value) })
}

/// `colorOfToned(rec)`: its free colour where valid, else its tone — which
/// of the two the value is read from.
pub fn toned_source(color: Option<&Jv>) -> &'static str {
    if is_free(color) {
        "color"
    } else {
        "tone"
    }
}

fn units<'a>(a: &'a Jv, k: &str) -> &'a [u16] {
    match a.get(k) {
        Some(Jv::Str(s)) => s,
        _ => &[],
    }
}

fn utf8(a: &Jv, k: &str) -> String {
    text(units(a, k))
}

/// A member that is a JSON text of its own (`stored`, `color`): its value,
/// absent when the member is (`undefined`).
fn inner(a: &Jv, k: &str) -> Result<Option<Jv>, CoreError> {
    match a.get(k) {
        None => Ok(None),
        Some(Jv::Str(s)) => Jv::parse(&text(s)).map(Some).ok_or_else(|| CoreError::Format("colour: a value is not JSON".into())),
        Some(_) => Err(CoreError::Format("colour: a value is not a JSON text".into())),
    }
}

/// `FALLBACK_TONE`: the tone where nothing in a stored value names one.
const FALLBACK_TONE: &str = "blue";

/// Below this OKLCH chroma a colour is practically grey: its hue is noise.
const GREY_CHROMA: f64 = 0.02;

/// `PALETTE_HUES`: each tone's OKLCH hue (`--icon-<t>-h` in `theme.css`).
const TONE_HUES: [(&str, f64); 8] = [
    ("amber", 70.0),
    ("green", 150.0),
    ("teal", 180.0),
    ("cyan", 215.0),
    ("blue", 252.0),
    ("indigo", 277.0),
    ("violet", 300.0),
    ("pink", 350.0),
];

/// `TAILWIND_NAME_TONE`: the legacy colour names (calendar, gradients) and their tone.
fn tone_of_name(name: &str) -> Option<&'static str> {
    Some(match name {
        "amber" | "yellow" | "orange" => "amber",
        "green" | "emerald" | "lime" => "green",
        "teal" => "teal",
        "cyan" | "sky" => "cyan",
        "blue" => "blue",
        "indigo" => "indigo",
        "violet" | "purple" | "fuchsia" => "violet",
        "pink" | "rose" | "red" => "pink",
        _ => return None,
    })
}

/// `paletteToneFromGradient`: the name of the first `/from-([a-z]+)-\d/`.
fn tone_of_gradient(s: &[u16]) -> &'static str {
    let lower = |u: u16| (u16::from(b'a')..=u16::from(b'z')).contains(&u);
    let from: Vec<u16> = "from-".encode_utf16().collect();
    for i in 0..s.len() {
        if !s[i..].starts_with(&from) {
            continue;
        }
        let start = i + from.len();
        let end = start + s[start..].iter().take_while(|&&u| lower(u)).count();
        let digit = s.get(end + 1).is_some_and(|&u| (u16::from(b'0')..=u16::from(b'9')).contains(&u));
        if end > start && s.get(end) == Some(&u16::from(b'-')) && digit {
            return tone_of_name(&text(&s[start..end])).unwrap_or(FALLBACK_TONE);
        }
    }
    FALLBACK_TONE
}

/// `parseHex` of `palette-color.ts`: `#abc` / `#aabbcc` / `aabbcc` as its three bytes.
fn parse_hex(s: &[u16]) -> Option<[f64; 3]> {
    let raw = trim(s);
    let raw = raw.strip_prefix(&[u16::from(b'#')][..]).unwrap_or(raw);
    let full: Vec<u16> = if raw.len() == 3 { raw.iter().flat_map(|&u| [u, u]).collect() } else { raw.to_vec() };
    if full.len() != 6 || !full.iter().all(|&u| char::from_u32(u32::from(u)).is_some_and(|c| c.is_ascii_hexdigit())) {
        return None;
    }
    let byte = |i: usize| f64::from(hex_digit(full[i]).unwrap_or(0) * 16 + hex_digit(full[i + 1]).unwrap_or(0));
    Some([byte(0), byte(2), byte(4)])
}

/// `paletteToneFromHex`: the tone whose hue lies nearest in OKLCH; no hex or grey → the fallback.
fn tone_of_hex(s: &[u16]) -> &'static str {
    let Some([r, g, b]) = parse_hex(s) else { return FALLBACK_TONE };
    let [r, g, b] = [r, g, b].map(lin);
    let l = (0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b).cbrt();
    let m = (0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b).cbrt();
    let s = (0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b).cbrt();
    let a = 1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s;
    let bb = 0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s;
    if (a * a + bb * bb).sqrt() < GREY_CHROMA {
        return FALLBACK_TONE;
    }
    let hue = (bb.atan2(a) * 180.0 / std::f64::consts::PI + 360.0) % 360.0;
    let mut best = FALLBACK_TONE;
    let mut best_distance = f64::INFINITY;
    for (tone, h) in TONE_HUES {
        let d = (hue - h).abs() % 360.0;
        let d = if d > 180.0 { 360.0 - d } else { d };
        if d < best_distance {
            best_distance = d;
            best = tone;
        }
    }
    best
}

/// `toPaletteTone(stored)` (4477ha, for the native apps): a tone name stays,
/// a gradient reads its `from-` name, a bare colour name its tone, the rest
/// as hex. `lower` is `stored.trim().toLowerCase()`, handed in (the
/// platform's Unicode case tables stay out of the start module).
pub fn palette_tone(stored: Option<&Jv>, lower: &[u16]) -> &'static str {
    let Some(Jv::Str(s)) = stored else { return FALLBACK_TONE };
    if let Some(t) = TONES.iter().find(|t| t.encode_utf16().eq(s.iter().copied())) {
        return *t;
    }
    let from: Vec<u16> = "from-".encode_utf16().collect();
    if s.windows(from.len()).any(|w| w == from.as_slice()) {
        return tone_of_gradient(s);
    }
    tone_of_name(&text(lower)).unwrap_or_else(|| tone_of_hex(s))
}

/// One colour question: `readyColors`; `colorOf` (`stored` as JSON text,
/// `tone` — absent, the core reads it, with `lower`); `colorFacts` (`value`, `upper` = `value.toUpperCase()`); `ink`
/// (`hex`); `normalizeHex` (`raw`); `toneAndColor` (`value`, `valueTone`);
/// `tonedSource` (`color` as JSON text).
pub fn ask(q: &str, a: &Jv) -> Result<Value, CoreError> {
    Ok(match q {
        "readyColors" => ready_table(),
        "colorOf" => {
            let v = inner(a, "stored")?;
            let tone = match a.get("tone") {
                Some(_) => utf8(a, "tone"),
                None => palette_tone(v.as_ref(), units(a, "lower")).to_string(),
            };
            json!({ "value": value_of(v.as_ref(), &tone), "free": is_free(v.as_ref()) })
        }
        "colorFacts" => facts(units(a, "value"), units(a, "upper")),
        "ink" => json!({ "ink": ink(units(a, "hex")), "outline": outline(units(a, "hex")) }),
        "normalizeHex" => normalize_hex(units(a, "raw")).map_or(Value::Null, |h| json!(text(&h))),
        "toneAndColor" => tone_and_color(units(a, "value"), &utf8(a, "valueTone")),
        "tonedSource" => json!(toned_source(inner(a, "color")?.as_ref())),
        _ => return Err(CoreError::Format(format!("colour: unknown question `{q}`"))),
    })
}
