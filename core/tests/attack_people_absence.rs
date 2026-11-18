//! Attacks on contact absence (4458g). What a contact sends cannot break a
//! day, overrun the text, flood the list or smuggle an audience in; my
//! audience never reaches a contact; `only` never lets an unnamed contact
//! see it, `except` never shows it to a named one; the hold ends — it never
//! runs past the last chained day, for any number of entries; the hidden
//! line is one day only. The wire refuses what it does not know.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn text(r: &Rig, q: Value) -> Value {
    serde_json::from_str(r.ask("absence", q).unwrap().as_str().unwrap()).unwrap()
}

#[test]
fn what_a_contact_sends_is_cut_to_size() {
    let r = rig();
    let mut many: Vec<Value> = (0..500).map(|i| json!({ "id": format!("x{i}"), "from": "2026-11-20", "until": "2026-11-21", "text": "y".repeat(10_000), "audience": { "mode": "only", "contacts": ["SPY"] } })).collect();
    many.insert(0, json!({ "id": "bad", "from": "2026-02-30", "until": "2026-03-01" }));
    many.insert(0, json!({ "id": "back", "from": "2026-11-21", "until": "2026-11-20" }));
    many.insert(0, json!({ "id": "y".repeat(201), "from": "2026-11-20", "until": "2026-11-21" }));
    let out = text(&r, json!({ "q": "sanitize", "raw": Value::Array(many).to_string() }));
    let a = out.as_array().unwrap();
    assert_eq!(a.len(), 20);
    assert!(a.iter().all(|e| e.get("audience").is_none() && e["text"].as_str().unwrap().encode_utf16().count() == 80));
    assert_eq!(a[0]["id"], json!("x0"), "the broken ones never stood");
    for day in ["0099-01-01", "2026-02-29", "2026-11-31", "2026-11-18 ", "+026-11-18", "2026-11-1\u{663}"] {
        assert_eq!(r.ask("absence", json!({ "q": "isDay", "s": json!(day).to_string() })).unwrap(), json!(false), "{day}");
    }
}

#[test]
fn my_audience_decides_and_never_travels() {
    let r = rig();
    let own = json!([{ "id": "o", "from": "2026-11-20", "until": "2026-11-22", "text": "weg", "audience": { "mode": "only", "lists": ["Familie"], "contacts": ["A1"] } },
        { "id": "e", "from": "2026-11-20", "until": "2026-11-22", "text": "", "audience": { "mode": "except", "lists": ["Arbeit"], "contacts": ["B1"] } }]);
    let get = |id: &str, cats: Value| text(&r, json!({ "q": "forRecipient", "own": own.to_string(), "deviceId": id, "categories": cats.to_string(), "today": "2026-11-18" }));
    let ids = |v: Value| v.as_array().unwrap().iter().map(|e| e["id"].clone()).collect::<Vec<_>>();
    assert_eq!(ids(get("A1", json!([]))), vec![json!("o"), json!("e")]);
    assert_eq!(ids(get("Z9", json!([]))), vec![json!("e")], "only: an unnamed contact does not see it");
    assert_eq!(ids(get("B1", json!(["Familie"]))), vec![json!("o")], "except: a named contact does not");
    assert_eq!(ids(get("C1", json!(["Arbeit"]))), Vec::<Value>::new());
    assert!(get("A1", json!([])).as_array().unwrap().iter().all(|e| e.get("audience").is_none()));
    // An unknown mode is no `all`.
    let odd = json!({ "mode": "everyone", "lists": [], "contacts": [] }).to_string();
    assert_eq!(r.ask("absence", json!({ "q": "includes", "audience": odd, "deviceId": "A1", "categories": "[]" })).unwrap(), json!(true));
    let odd = json!({ "mode": "everyone", "lists": [], "contacts": ["A1"] }).to_string();
    assert_eq!(r.ask("absence", json!({ "q": "includes", "audience": odd, "deviceId": "A1", "categories": "[]" })).unwrap(), json!(false));
    assert!(r.ask("absence", json!({ "q": "includes", "audience": "null", "deviceId": "A1", "categories": "[]" })).is_err());
}

#[test]
fn the_hold_always_ends_and_the_line_hides_one_day() {
    let mut r = rig();
    const DAY: f64 = 86_400_000.0;
    // 1,000 chained days: the hold ends at the last one, never past it.
    let days: Vec<Value> = (0..1000).map(|i| json!([i as f64 * DAY, (i + 1) as f64 * DAY])).collect();
    assert_eq!(r.ask("absence", json!({ "q": "hold", "days": days, "triesUntil": 0 })).unwrap(), json!(86_400_000_000i64));
    // A gap stops the chain; an absence that has not begun holds nothing.
    let gap = json!([[0.0, DAY], [2.0 * DAY, 3.0 * DAY]]);
    assert_eq!(r.ask("absence", json!({ "q": "hold", "days": gap, "triesUntil": 0 })).unwrap(), json!(86_400_000i64));
    assert_eq!(r.ask("absence", json!({ "q": "hold", "days": [[DAY, 2.0 * DAY]], "triesUntil": 0 })).unwrap(), Value::Null);
    r.act("absence", json!({ "op": "hide", "deviceId": "A1", "today": "2026-11-18" })).unwrap();
    r.act("absence", json!({ "op": "hide", "deviceId": "B1", "today": "2026-11-19" })).unwrap();
    assert_eq!(r.ask("absence", json!({ "q": "hidden", "deviceId": "A1", "today": "2026-11-19" })).unwrap(), json!(false));
    assert_eq!(r.seen("aregoland_absence_line_hidden").unwrap(), r#"{"B1":"2026-11-19"}"#, "yesterday's marks go");
    assert!(r.ask("absence", json!({ "q": "everything" })).is_err());
    assert!(r.ask("absence", json!({ "q": "hold", "days": [[1]], "triesUntil": 0 })).is_err());
}
