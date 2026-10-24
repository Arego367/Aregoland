//! „Wie das Gerät" (3642ce, card 0.131): the core's row lookup gives every
//! colour of the token generator's vectors the row `deviceAccentRow()` gave it
//! (`tokens.json` → `deviceAccent.vectors`: greys, system accents, the wrap at
//! 359.5°), and the rule's constants are the generator's.

use aregoland_core::device_accent::{accent_row, accent_row_hex, GREY_BELOW, ROWS};
use serde_json::Value;

fn tokens() -> Value {
    let p = format!("{}/../native/shared/generated/tokens/tokens.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn every_vector_colour_gets_the_generators_row() {
    let t = tokens();
    let vectors = t["deviceAccent"]["vectors"].as_array().unwrap();
    assert!(vectors.len() >= 22);
    let mut greys = 0;
    for v in vectors {
        let hex = v["srgb"].as_str().unwrap();
        let want = v["row"].as_u64().map(|r| r as u16);
        greys += usize::from(want.is_none());
        assert_eq!(accent_row_hex(hex), want, "{hex}");
    }
    assert!(greys >= 3, "the vectors hold greys");
}

#[test]
fn the_constants_are_the_generators() {
    let t = tokens();
    assert_eq!(t["deviceAccent"]["greyBelow"].as_f64(), Some(GREY_BELOW));
    assert_eq!(t["deviceAccent"]["rows"].as_array().unwrap().len(), usize::from(ROWS));
}

#[test]
fn a_row_is_always_one_of_the_rows() {
    for r in (0..=255u16).step_by(17) {
        for g in (0..=255u16).step_by(17) {
            for b in (0..=255u16).step_by(17) {
                if let Some(row) = accent_row(r as u8, g as u8, b as u8) {
                    assert!(row < ROWS);
                }
            }
        }
    }
    assert_eq!(accent_row_hex("#12345"), None);
    assert_eq!(accent_row_hex("0078D4"), None);
    assert_eq!(accent_row_hex("#GG0000"), None);
}
