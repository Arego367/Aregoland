//! Attacks on the move of the old calendar queue (4460ct). The old text lies
//! in the device's own storage, but it is whatever an older version or a
//! broken write left there:
//!
//! 1. A text that is no list moves nothing and never throws — the web threw
//!    at every start on `null`, an object or a number.
//! 2. A counter cannot make the move note runs without end: at most 1000.
//! 3. Only an object with a kind moves; the entry goes as it stood, nothing
//!    of it is dropped or added.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::{rig, Rig};
use serde_json::{json, Value};

fn legacy(r: &mut Rig, text: &str) -> Value {
    let c = json!({ "invitations": { "q": "legacy", "args": json!({ "text": text }).to_string() } });
    let Ok(Value::String(t)) = r.m.query(Card::Day, c) else { panic!("legacy {text}") };
    serde_json::from_str::<Value>(&t).unwrap()["v"].clone()
}

#[test]
fn a_text_that_is_no_list_moves_nothing() {
    let mut r = rig();
    for text in ["null", "{}", "5", "{\"kind\":\"rsvp\"}", "true"] {
        assert_eq!(legacy(&mut r, text), json!([]), "{text}");
    }
}

#[test]
fn the_notes_are_bounded() {
    let mut r = rig();
    let got = legacy(&mut r, r#"[{"kind":"rsvp","eventId":"e","attempts":1e300}]"#);
    assert_eq!(got[0]["notes"], json!(1000));
    let got = legacy(&mut r, r#"[{"kind":"rsvp","eventId":"e","attempts":"7"}]"#);
    assert_eq!(got[0]["notes"], json!(7), "a counter text is read as the old loop read it");
}

#[test]
fn only_an_entry_with_a_kind_moves_as_it_stood() {
    let mut r = rig();
    let got = legacy(&mut r, r#"[{"eventId":"x"},{"kind":"rsvp","eventId":"e","extra":{"a":1},"triesUntil":5}]"#);
    assert_eq!(got, json!([{ "item": { "kind": "rsvp", "eventId": "e", "extra": { "a": 1 }, "triesUntil": 5 }, "notes": 0, "until": 5 }]));
}
