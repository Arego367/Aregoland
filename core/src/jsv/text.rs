//! JavaScript's text rules the cards compare and clean with (3642by; first in
//! card 0's reports part, 3642bi).

use std::cmp::Ordering;

/// JavaScript's WhiteSpace and LineTerminator (`trim`, `\s`).
pub fn js_space(u: u16) -> bool {
    matches!(u, 0x09..=0x0D | 0x20 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

/// `String.prototype.trim`.
pub fn trim(s: &[u16]) -> &[u16] {
    let start = s.iter().position(|&u| !js_space(u)).unwrap_or(s.len());
    let end = s.iter().rposition(|&u| !js_space(u)).map_or(start, |i| i + 1);
    &s[start..end]
}

// ── localeCompare ───────────────────────────────────────────────────────────

/// ICU's root order of the printable ASCII marks (non-ignorable): white space,
/// punctuation, symbols, currency, then digits, then letters.
const ASCII_ORDER: &str = "\t\n\u{b}\u{c}\r _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ";

/// (primary, tertiary) weights of one unit; `None` for an ignorable control.
fn weight(u: u16) -> Option<(u32, u8)> {
    if matches!(u, 0x00..=0x08 | 0x0E..=0x1F | 0x7F..=0x9F) {
        return None;
    }
    if u < 0x80 {
        let c = u as u8 as char;
        if c.is_ascii_alphabetic() {
            let base = ASCII_ORDER.find(c.to_ascii_lowercase()).expect("letter in table") as u32;
            return Some((base, c.is_ascii_uppercase() as u8));
        }
        if let Some(i) = ASCII_ORDER.find(c) {
            return Some((i as u32, 0));
        }
    }
    Some((0x1000 + u as u32, 0))
}

/// `a.localeCompare(b)` for the times a node writes (ICU root collation for
/// ASCII: primary weights first, then lower before upper case; anything else
/// by code unit after ASCII).
pub fn collate(a: &[u16], b: &[u16]) -> Ordering {
    let wa: Vec<(u32, u8)> = a.iter().filter_map(|&u| weight(u)).collect();
    let wb: Vec<(u32, u8)> = b.iter().filter_map(|&u| weight(u)).collect();
    wa.iter().map(|w| w.0).cmp(wb.iter().map(|w| w.0)).then_with(|| wa.iter().map(|w| w.1).cmp(wb.iter().map(|w| w.1)))
}

/// `String.prototype.toLowerCase` (Unicode's full mapping, final sigma
/// included); a lone surrogate stays as it is. In the start module for the
/// device list's labels (5461); the cards module keeps its own copies.
pub fn to_lower(s: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(s.len());
    let mut run = String::new();
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok(c) => run.push(c),
            Err(e) => {
                out.extend(run.to_lowercase().encode_utf16());
                run.clear();
                out.push(e.unpaired_surrogate());
            }
        }
    }
    out.extend(run.to_lowercase().encode_utf16());
    out
}
