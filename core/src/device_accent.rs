//! „Wie das Gerät" (card 0.131, 0.1.2 Native; Aras 3496aq): the accent row a
//! device colour picks. The token generator writes 360 fitted rows
//! (`deviceAccent` in `native/shared/generated/tokens/tokens.json`, one per whole
//! OKLCH hue); every native app reads its system's accent colour and asks this
//! one rule which row it is, so Android, Apple, Windows and Linux agree on the
//! row for the same colour. The TS reference is `deviceAccentRow()` in
//! `scripts/native-shared/tokens.ts`; the vectors there are this file's test.
//!
//! Native only: a browser cannot read the system's accent colour.

/// Below this OKLCH chroma a colour counts as grey: no row, the app takes Blau.
pub const GREY_BELOW: f64 = 0.03;
/// One row per whole hue.
pub const ROWS: u16 = 360;

/// sRGB (8-bit) → OKLCH chroma and hue in degrees `[0, 360)`, as `oklchOf`.
pub fn oklch_of(r: u8, g: u8, b: u8) -> (f64, f64) {
    let lin = |v: u8| {
        let s = f64::from(v) / 255.0;
        if s <= 0.04045 { s / 12.92 } else { ((s + 0.055) / 1.055).powf(2.4) }
    };
    let (r, g, b) = (lin(r), lin(g), lin(b));
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    let a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    let bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    let h = bb.atan2(a) * 180.0 / std::f64::consts::PI;
    (a.hypot(bb), (h + 360.0) % 360.0)
}

/// The row for a device colour: its whole hue (`Math.round`, so 359.5° wraps
/// to row 0), or `None` for a grey.
pub fn accent_row(r: u8, g: u8, b: u8) -> Option<u16> {
    let (c, h) = oklch_of(r, g, b);
    if c < GREY_BELOW {
        return None;
    }
    // Math.round: halves go up (floor(x + 0.5)), never away from zero.
    Some(((h + 0.5).floor() as u16) % ROWS)
}

/// `#RRGGBB` (the vectors' form) → its row; `None` also for a malformed colour.
pub fn accent_row_hex(hex: &str) -> Option<u16> {
    let h = hex.strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    accent_row(p(0)?, p(2)?, p(4)?)
}
