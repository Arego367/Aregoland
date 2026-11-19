//! Attacks on a report about a house's public page (4457g): what a page, a
//! node or a crafted handover must never achieve.
//!
//! * A changed page never verifies, nor one signed by another key; an
//!   unsigned page reads as unsigned (`null`), never as forged.
//! * The body to the node never carries who reported — only the target, the
//!   reasons, the note, an e-mail if given, a name only with „Urheberrecht".
//! * No control character survives cleaning, no text outgrows its limit, no
//!   e-mail with a space or a second `@` is taken.
//! * A handover never brings in a reason outside the seven or a Bereich id
//!   longer than 40.

use aregoland_core::page_report::query;
use serde_json::{json, Value};

fn ask(q: &str, input: Value) -> Value {
    serde_json::from_str(&query(q, &input.to_string()).unwrap()).unwrap()
}

fn signed() -> Value {
    let p: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/../native/shared/generated/vectors/page-report.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let step = p["steps"].as_array().unwrap().iter().find(|s| s["op"] == "verify" && s["label"] == "signed").unwrap();
    serde_json::from_str::<Value>(step["input"].as_str().unwrap()).unwrap()["data"].clone()
}

#[test]
fn a_changed_or_foreign_page_never_verifies() {
    let page = signed();
    assert_eq!(ask("verify", json!({ "data": page })), json!(true));
    for (path, v) in [("/slug", json!("x")), ("/space/name", json!("Gartenhaus")), ("/site/blocks/willkommen/text", json!("anders")), ("/events/0/title", json!(null))] {
        let mut p = page.clone();
        *p.pointer_mut(path).unwrap() = v;
        assert_eq!(ask("verify", json!({ "data": p })), json!(false), "{path}");
    }
    let mut p = page.clone();
    p["extra"] = json!(1);
    assert_eq!(ask("verify", json!({ "data": p })), json!(false), "a member added");
    let mut p = page.clone();
    p["node_proof"]["key_jwk"]["x"] = json!("WKn-ZIGevcwGIyyrzFoZNBdaq9_TsqzGl96oc0CWuis");
    p["node_proof"]["key_jwk"]["y"] = json!("y77t-RvAHRKTsSGdIYUfweuOvwrvDD-Q3Hv5J0fSKbE");
    assert_eq!(ask("verify", json!({ "data": p })), json!(false), "another key");
    let mut p = page.clone();
    p.as_object_mut().unwrap().remove("node_proof");
    assert_eq!(ask("verify", json!({ "data": p })), json!(null), "unsigned is not forged");
}

#[test]
fn the_node_never_learns_who_reported() {
    let report = json!({
        "snapshot": { "url": "https://h/x", "host": "h", "slug": "x", "house": "H", "seenAt": 1, "data": signed() },
        "target": { "kind": "block", "id": "news", "title": "News" },
        "reasons": ["spam"], "note": "n", "name": "Anna", "goodFaith": true, "contact": "", "alId": "AL-1", "deviceId": "D",
    });
    let body = ask("nodeBody", json!({ "report": report }));
    let keys: Vec<&String> = body.as_object().unwrap().keys().collect();
    for k in &keys {
        assert!(["target", "reasons", "note", "contact", "name", "good_faith"].contains(&k.as_str()), "{k}");
    }
    assert!(body.get("name").is_none(), "a name only with copyright");
    assert_eq!(body["good_faith"], json!(false));
    assert!(!body.to_string().contains("AL-1") && !body.to_string().contains("\"D\""));
}

#[test]
fn cleaning_holds_every_limit() {
    let nasty: String = (0u32..0x80).filter_map(char::from_u32).collect::<String>().repeat(80);
    let t: String = serde_json::from_value(ask("cleanText", json!({ "value": nasty, "max": 4000 }))).unwrap();
    assert!(t.encode_utf16().count() <= 4000);
    assert!(!t.chars().any(|c| (c as u32) < 0x20 && c != '\t' && c != '\n' || c == '\u{7f}' || c == '\r'), "{t:?}");
    for bad in ["a b@c.de", "a@b@c.de", "a@b.\u{2028}de", "ab.de", "a@b.c"] {
        assert_eq!(ask("cleanContact", json!({ "value": bad })), json!(""), "{bad}");
    }
}

#[test]
fn a_handover_brings_nothing_in_beyond_its_limits() {
    let o = json!({ "v": 1, "snapshot": { "data": {} }, "target": { "kind": "block", "id": "x".repeat(500), "title": "t" }, "reasons": ["spam", "steal", "__proto__", "copyright"] });
    let r = ask("handoverRead", json!({ "value": o, "now": 5 }));
    assert_eq!(r["target"]["id"].as_str().unwrap().len(), 40);
    assert_eq!(r["reasons"], json!(["spam", "copyright"]));
    assert_eq!(r["snapshot"]["seenAt"], json!(5));
}
