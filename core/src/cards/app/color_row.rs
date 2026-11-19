//! The person's own colour row (card 0 0.1.42, „Free colour for
//! appointments", 4115; one row for the whole app since 4319), moved from
//! `src/app/lib/event-colors.ts` (4460b): the quick choice of colours every
//! colour field of the app shows, which travels to the own devices in the
//! value pot `setting_calendar_colors`.
//!
//! * A row holds only palette tone names (the eight „Kräftig" tones, which
//!   move with light/dark) and free colours `#RRGGBB` (`#abc`, `abc`,
//!   surrounding white space and lower case read as such), each once, at
//!   most 64; a row that is no list, or keeps nothing, is the eight tones.
//! * A row received from the own devices: the last one set wins — it is
//!   written only when it is a list and its cleaned form differs from what
//!   is stored (`null`: nothing to write).
//!
//! In the start module: every colour field reads the row, on any screen,
//! from the first one on (card 0.134.5).
//!
//! What stays on the web: the store key, its read and write, the JSON reading
//! of the stored text (an unreadable one is „never changed here"), the change
//! event, and the colour math of the paint (`event-colors.ts`, the screens).

use crate::jsv::jv::{u16s, Jv, U16};
use crate::jsv::text::trim;

/// The palette tones (`palette-color.ts` `PALETTE_TONES`), in their order —
/// the row a person starts with.
pub const TONES: [&str; 8] = ["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];

/// Most colours a row keeps.
pub const MAX_ROW: usize = 64;

fn is_tone(s: &[u16]) -> bool {
    TONES.iter().any(|t| t.encode_utf16().eq(s.iter().copied()))
}

fn hex_digit(u: u16) -> bool {
    matches!(u, 0x30..=0x39 | 0x41..=0x46 | 0x61..=0x66)
}

/// `normalizeHex`: `#abc`, `abc`, `#AABBCC` (around white space) →
/// `#AABBCC`; anything else `None`.
pub fn normalize_hex(raw: &[u16]) -> Option<U16> {
    let t = trim(raw);
    let body = t.strip_prefix(&[u16::from(b'#')][..]).unwrap_or(t);
    if !(body.len() == 3 || body.len() == 6) || !body.iter().all(|&u| hex_digit(u)) {
        return None;
    }
    let wide: U16 = if body.len() == 3 { body.iter().flat_map(|&u| [u, u]).collect() } else { body.to_vec() };
    let mut out = u16s("#");
    out.extend(wide.into_iter().map(|u| if (0x61..=0x66).contains(&u) { u - 0x20 } else { u }));
    Some(out)
}

fn default_row() -> Vec<Jv> {
    TONES.iter().map(|t| Jv::s(t)).collect()
}

/// `cleanColorRow`: valid, distinct values; never empty.
pub fn clean(raw: Option<&Jv>) -> Vec<Jv> {
    let Some(Jv::Arr(items)) = raw else { return default_row() };
    let mut out: Vec<U16> = Vec::new();
    for v in items {
        let Jv::Str(s) = v else { continue };
        let c = if is_tone(s) { Some(s.clone()) } else { normalize_hex(s) };
        if let Some(c) = c {
            if !out.contains(&c) {
                out.push(c);
            }
        }
        if out.len() >= MAX_ROW {
            break;
        }
    }
    if out.is_empty() {
        default_row()
    } else {
        out.into_iter().map(Jv::Str).collect()
    }
}

/// The row as text (`JSON.stringify`).
pub fn row_text(row: Vec<Jv>) -> String {
    Jv::Arr(row).text()
}

/// `internalApplyColorRow`: the row to write, or `None` — no list, or the
/// stored row (`current`, `null` when never changed here) is the same.
pub fn apply(value: Option<&Jv>, current: Option<&Jv>) -> Option<String> {
    if !matches!(value, Some(Jv::Arr(_))) {
        return None;
    }
    let next = row_text(clean(value));
    let now = current.map_or_else(|| "null".to_string(), Jv::text);
    (now != next).then_some(next)
}
