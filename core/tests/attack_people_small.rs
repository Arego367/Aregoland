//! Attacks on card 4's small rules (4458b). An avatar address a stranger
//! sends never makes the device fetch from a host he chose; a QR code never
//! reads as a type it does not carry (a vault extension's code is never a
//! device's — that one is handed the whole account) and no unknown type is
//! stamped; a picker never folds a stranger into a contact's row on a claim
//! (the choice becomes a recipient), nor lets a claimed main mark pick the
//! row; an assigned Kreis item never reaches a device outside the given
//! recipients; the decline templates cannot fill the store. The wire refuses
//! what it does not know or what does not line up.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn wire(r: &Rig, q: Value) -> Value {
    r.ask("wire", q).unwrap()
}

fn text(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

#[test]
fn an_avatar_address_from_a_stranger_is_never_fetched() {
    let r = rig();
    for bad in ["https://evil.example/p.png", "http://10.0.0.1/x", "//evil.example/x", "javascript:alert(1)", "data:text/html,<script>", "DATA:IMAGE/PNG,x", " data:image/png,x", "blob", "data:image", "ftp://x"] {
        assert_eq!(wire(&r, json!({ "q": "imageSrc", "head": text(bad) })), json!(false), "{bad}");
    }
    for bad in ["5", "null", "{}", "[\"data:image/png\"]", "true"] {
        assert_eq!(wire(&r, json!({ "q": "imageSrc", "head": bad })), json!(false), "{bad}");
    }
    assert_eq!(wire(&r, json!({ "q": "imageSrc", "head": text("data:image/png;b") })), json!(true));
    assert_eq!(wire(&r, json!({ "q": "imageSrc", "head": text("blob:https://a/1") })), json!(true));
    // Not JSON text is the adapter's fault and refused, never a yes.
    assert!(r.ask("wire", json!({ "q": "imageSrc", "head": "data:image/png" })).is_err());
}

#[test]
fn a_code_never_reads_as_a_type_it_does_not_carry() {
    let r = rig();
    let parse = |raw: &str| wire(&r, json!({ "q": "parse", "raw": text(raw) }));
    assert_eq!(parse("AG1v:ext")["type"], json!("vault"));
    assert_eq!(parse("AG1d:dev:pt")["type"], json!("device"));
    for raw in ["AG1V:ext", "AG1D:x", "AG1x:x", "AG1 :x", "AG1\u{0}:x", "AG2d:x", "AG1d", "AG1dd:x", "ag1d:x", "AG1\u{0430}:x", "\u{85}AG1d:x"] {
        assert_eq!(parse(raw), Value::Null, "{raw:?}");
    }
    // The body keeps every unit — a lone surrogate too.
    let out = wire(&r, json!({ "q": "parse", "raw": r#""AG1c:\ud83e""# }));
    assert_eq!(out["body"], json!(r#""\ud83e""#));
    // No unknown type is stamped; the body is JSON text, nothing else.
    assert!(r.ask("wire", json!({ "q": "stamp", "type": "admin", "body": text("x") })).is_err());
    assert!(r.ask("wire", json!({ "q": "stamp", "type": "toString", "body": text("x") })).is_err());
    assert!(r.ask("wire", json!({ "q": "stamp", "type": "device", "body": "5" })).is_err());
    assert!(r.ask("wire", json!({ "q": "stamp", "type": "device", "body": text("x"), "extra": 1 })).is_err());
}

const ANNA: &str = "a1a1a1a1a1a1";
const ANNA2: &str = "a2a2a2a2a2a2";
const BEN: &str = "b1b1b1b1b1b1";

fn picker(r: &Rig, ids: &[&str], rosters: Value, verbund: Value) -> Value {
    r.ask("persons", json!({ "q": "picker", "ids": json!(ids).to_string(), "rosters": rosters.to_string(), "verbund": verbund.to_string(), "pairs": "[]" })).unwrap()
}

#[test]
fn a_picker_folds_nobody_on_a_claim() {
    let r = rig();
    // Ben lists Anna's device in his own list, Anna's main mark included — not attested.
    let claim = json!([{ "knownDeviceId": BEN, "devices": [{ "deviceId": BEN }, { "deviceId": ANNA, "isMain": true }], "attestedIds": [BEN] }]);
    let out = picker(&r, &[BEN, ANNA], claim, json!([]));
    assert_eq!(out["rows"], json!([0, 1]), "Ben and Anna stay two rows");
    // Proven (the server's family group): one row, the main device a contact of its own only when attested.
    let out = picker(&r, &[ANNA2, ANNA], json!([]), json!([[ANNA, ANNA2]]));
    assert_eq!(out["rows"], json!([0]));
    let attested = json!([{ "knownDeviceId": ANNA2, "devices": [{ "deviceId": ANNA2 }, { "deviceId": ANNA, "isMain": true }], "attestedIds": [ANNA2, ANNA] }]);
    let out = picker(&r, &[ANNA2, ANNA], attested, json!([]));
    assert_eq!(out["rows"], json!([1]), "the proven main device represents the person");
    // A main device that is no contact is never a row.
    let out = picker(&r, &[ANNA2], attested_only_main(), json!([]));
    assert_eq!(out["rows"], json!([0]));
    // Non-text ids stay rows of their own; the list must be a list.
    let out = r.ask("persons", json!({ "q": "picker", "ids": "[5, 5, {}, {}]", "rosters": "[]", "verbund": "[]", "pairs": "[]" })).unwrap();
    assert_eq!(out["rows"], json!([0, 2, 3]));
    assert!(r.ask("persons", json!({ "q": "picker", "ids": "{}", "rosters": "[]", "verbund": "[]", "pairs": "[]" })).is_err());
}

fn attested_only_main() -> Value {
    json!([{ "knownDeviceId": ANNA2, "devices": [{ "deviceId": ANNA2 }, { "deviceId": ANNA, "isMain": true }], "attestedIds": [ANNA2, ANNA] }])
}

#[test]
fn unpicking_leaves_no_sibling_and_the_answers_must_line_up() {
    let r = rig();
    let out = r.ask("persons", json!({ "q": "toggle", "ids": [ANNA, BEN, ANNA2], "row": ANNA2, "hits": [true, false, true] })).unwrap();
    assert_eq!(out, json!([BEN]));
    assert!(r.ask("persons", json!({ "q": "toggle", "ids": [ANNA, BEN], "row": ANNA, "hits": [true] })).is_err());
    assert!(r.ask("persons", json!({ "q": "toggle", "ids": [ANNA], "row": ANNA, "hits": ["yes"] })).is_err());
    // One per person: a person whose first id answers no to itself (the empty id) is no row.
    let out = r.ask("persons", json!({ "q": "onePer", "same": [[false, false], [false, true]] })).unwrap();
    assert_eq!(out, json!([1]));
    assert!(r.ask("persons", json!({ "q": "onePer", "same": [true] })).is_err());
}

#[test]
fn an_assigned_item_reaches_nobody_outside_the_recipients() {
    let r = rig();
    let to = r.ask("audience", json!({ "q": "recipients", "ids": ["d1", "d2"], "audience": ["d2", "evil", "d3"] })).unwrap();
    assert_eq!(to, json!(["d2"]));
    let to = r.ask("audience", json!({ "q": "recipients", "ids": ["d1"], "audience": ["evil"] })).unwrap();
    assert_eq!(to, json!([]), "an audience of strangers reaches nobody, not everybody");
    assert!(r.ask("audience", json!({ "q": "of", "members": ["m1", "m2"], "chosen": ["m1"], "devices": [["x"]], "authors": [] })).is_err());
    assert!(r.ask("audience", json!({ "q": "recipients", "ids": ["d1"], "audience": [5] })).is_err());
    assert!(r.ask("audience", json!({ "q": "recipients", "ids": ["d1"], "audience": "d1" })).is_err());
}

#[test]
fn the_decline_templates_cannot_fill_the_store() {
    let mut r = rig();
    let huge = "x".repeat(10_000);
    for i in 0..500 {
        r.act("reject", json!({ "op": "add", "text": text(&format!("{huge}{i}")), "now": i })).unwrap();
    }
    let stored = r.committed("aregoland_reject_templates").unwrap();
    let list: Value = serde_json::from_str(&stored).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 50);
    assert!(list.as_array().unwrap().iter().all(|t| units(t["text"].as_str().unwrap()) == 200));
    assert!(stored.len() < 50 * 240, "the store stays bounded");
    // A stored list from elsewhere is bounded on the first write too.
    let many: Vec<Value> = (0..1000).map(|i| json!({ "id": format!("s{i}"), "text": huge })).collect();
    r.raw("aregoland_reject_templates", &json!(Value::Array(many).to_string()));
    r.act("reject", json!({ "op": "remove", "id": "nope" })).unwrap();
    let list: Value = serde_json::from_str(&r.committed("aregoland_reject_templates").unwrap()).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 50);
    // The default is never removed (it is not stored; nothing is written either).
    r.raw("aregoland_reject_templates", &json!(r#"[{"id":"default","text":"mine"}]"#));
    r.act("reject", json!({ "op": "remove", "id": "default" })).unwrap();
    assert_eq!(r.committed("aregoland_reject_templates").unwrap(), r#"[{"id":"default","text":"mine"}]"#);
    // The text crosses as JSON text of a string, nothing else.
    assert!(r.act("reject", json!({ "op": "add", "text": "[1]", "now": 1 })).is_err());
    assert!(r.act("reject", json!({ "op": "add", "text": "plain", "now": 1 })).is_err());
}
