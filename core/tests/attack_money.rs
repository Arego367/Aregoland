//! Card 9 Money under attack (3642v). The part holds no secret and no
//! permission, but it holds the one thing a forger wants to copy: our donation
//! account. The scanner says „Spenden-Code von Aregoland" when a scanned code
//! carries OUR IBAN (card 9.3) — so a code that only LOOKS like ours must never
//! be taken for ours, and a hostile code must never crash the reader.

use std::sync::Arc;

use aregoland_core::cards::money::epc::{is_own_donation_iban, parse};
use aregoland_core::cards::money::DONATION_IBAN;
use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn u(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn code(iban: &str) -> String {
    ["BCD", "002", "1", "SCT", "", "Aras Wilkat", iban, "", "", "", "Spende"].join("\n")
}

/// Asked as the scanner's adapter asks: the raw text as JSON text.
fn read(m: &AppModel, raw: &str) -> Value {
    let t = m.query(Card::Money, json!({ "epc": { "q": "parse", "raw": serde_json::to_string(raw).unwrap() } })).unwrap();
    serde_json::from_str(t.as_str().unwrap()).unwrap()
}

fn own(m: &AppModel, iban: &str) -> bool {
    let q = json!({ "epc": { "q": "ownIban", "iban": serde_json::to_string(iban).unwrap(), "donationIban": serde_json::to_string(DONATION_IBAN).unwrap() } });
    m.query(Card::Money, q).unwrap().as_bool().unwrap()
}

#[test]
fn our_own_code_is_ours() {
    let m = model();
    let t = read(&m, &code("DE78 2004 1177 0757 9634 00"));
    assert_eq!(t["iban"], json!("DE78200411770757963400"));
    assert!(own(&m, t["iban"].as_str().unwrap()));
}

#[test]
fn a_look_alike_account_is_not_ours() {
    let m = model();
    for forged in [
        "DE78 2004 1177 0757 9634 01",       // one digit off
        "DE78\u{200b}200411770757963400",    // a zero-width space is no JavaScript whitespace
        "DE78\u{2060}200411770757963400",    // word joiner
        "D\u{0415}78200411770757963400",     // Cyrillic Е
        "DE７８200411770757963400",          // fullwidth digits
        "DE78200411770757963400\u{0085}",    // NEL is no JavaScript whitespace either
        "DE78200411770757963400X",
        "DE7820041177075796340",
    ] {
        // Either the reader refuses it outright, or it reads an IBAN that is not ours.
        let t = read(&m, &code(forged));
        if !t.is_null() {
            assert!(!own(&m, t["iban"].as_str().unwrap()), "{forged:?} read as our own account");
        }
        assert!(!is_own_donation_iban(&u(forged), &u(DONATION_IBAN)), "{forged:?} taken for ours");
    }
}

#[test]
fn the_account_cannot_be_smuggled_through_line_ends() {
    let m = model();
    // A lone CR splits a line exactly like LF: the forger cannot move our IBAN
    // into line 7 of one reader and a foreign one into line 7 of another.
    let crlf = code("DE02120300000000202051").replace('\n', "\r\n");
    let cr = code("DE02120300000000202051").replace('\n', "\r");
    for raw in [crlf, cr] {
        let t = read(&m, &raw);
        assert_eq!(t["iban"], json!("DE02120300000000202051"));
        assert!(!own(&m, "DE02120300000000202051"));
    }
    // A U+2028 is no line end for the reader (JavaScript's `split("\n")`).
    let ls = ["BCD", "002", "1", "SCT", "", "X", "DE78200411770757963400", "", "", "", "Spende"].join("\u{2028}");
    assert!(read(&m, &ls).is_null());
}

#[test]
fn hostile_codes_never_crash_the_reader() {
    let m = model();
    // A small deterministic stream of nasty texts: many lines, half surrogate
    // pairs, control characters, huge lines.
    let mut seed: u64 = 0x9e37_79b9_7f4a_7c15;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let alphabet: Vec<u16> = [&u("BCDSCTINSTde0123456789 \t\r\n\u{a0}\u{3000}\u{feff}ßıﬀ€")[..], &[0xD800, 0xDC00, 0xDBFF, 0x0000, 0xFFFF]].concat();
    for round in 0..3000 {
        let len = (next() % if round % 100 == 0 { 20_000 } else { 200 }) as usize;
        let mut s: Vec<u16> = Vec::with_capacity(len + 40);
        if round % 2 == 0 {
            s.extend(u("BCD\n002\n1\nSCT\n\n"));
        }
        for _ in 0..len {
            s.push(alphabet[(next() % alphabet.len() as u64) as usize]);
        }
        if let Some(t) = parse(&s) {
            // Whatever it took, the IBAN it hands on is ASCII-shaped.
            assert!(t.iban.len() >= 5 && t.iban.len() <= 34 && t.iban.iter().all(|&c| c < 0x80), "{:?}", String::from_utf16_lossy(&t.iban));
            assert!(t.text().starts_with("{\"recipient\":"));
        }
        // Through the border too, as JSON text with lone surrogates escaped.
        let text: String = {
            let mut out = String::from("\"");
            for &c in &s {
                match c {
                    0x22 => out.push_str("\\\""),
                    0x5C => out.push_str("\\\\"),
                    0x20..=0x7E => out.push(c as u8 as char),
                    _ => out.push_str(&format!("\\u{c:04x}")),
                }
            }
            out.push('"');
            out
        };
        m.query(Card::Money, json!({ "epc": { "q": "parse", "raw": text } })).unwrap();
    }
}
