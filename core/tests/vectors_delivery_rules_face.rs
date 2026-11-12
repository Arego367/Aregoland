//! Card 0's part `delivery`, the delivery table (4454e), against the web
//! app's own runs: every row and every decision of `vectors/delivery-rules.json`
//! (writer `scripts/native-shared/vectors/delivery.ts`) and the held end of
//! `vectors/delivery-held.json` (writer `…/vectors/delivery-held.ts`), asked
//! through the JSON face `delivery-pipeline.ts` calls — the same answers
//! `transport_delivery_rules.rs` holds on `transport::delivery::rule` itself.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn file(name: &str) -> Value {
    let p = format!("{}/../native/shared/generated/vectors/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

#[test]
fn every_row_and_decision_as_the_web_took_it() {
    let (v, m) = (file("delivery-rules.json"), model());
    let rows = ask(&m, json!({ "q": "rules" }));
    let kinds: Vec<&str> = v["kinds"].as_array().unwrap().iter().map(|k| k["kind"].as_str().unwrap()).collect();
    let mut have: Vec<&str> = rows.as_object().unwrap().keys().map(String::as_str).collect();
    have.sort();
    assert_eq!(have, kinds, "the table's kinds");
    for k in v["kinds"].as_array().unwrap() {
        let kind = k["kind"].as_str().unwrap();
        let at = |w: &str| format!("{kind}: {w}");
        assert_eq!(rows[kind], k["rule"], "{}", at("row"));
        for (key, ack) in [("acknowledges", true), ("notAcknowledges", false)] {
            assert_eq!(ask(&m, json!({ "q": "clearedBy", "kind": kind, "acknowledges": ack })), k["clearedBy"][key], "{}", at("clearedBy"));
            assert_eq!(ask(&m, json!({ "q": "receiptIdToward", "kind": kind, "ackId": "ack-0001", "acknowledges": ack })), k["receiptIdToward"][key], "{}", at("receiptIdToward"));
            assert_eq!(ask(&m, json!({ "q": "travellingKind", "name": kind, "acknowledges": ack })), k["travellingKind"][key], "{}", at("travellingKind"));
        }
        assert_eq!(ask(&m, json!({ "q": "receiptIdToward", "kind": kind, "ackId": null, "acknowledges": true })), k["receiptIdToward"]["noAckId"], "{}", at("noAckId"));
        assert_eq!(ask(&m, json!({ "q": "waitsForReceipt", "kind": kind })), k["waitsForReceipt"], "{}", at("waitsForReceipt"));
        let from = &k["triesUntil"]["from"];
        assert_eq!(ask(&m, json!({ "q": "triesUntilFor", "kind": kind, "from": from })), k["triesUntil"]["until"], "{}", at("triesUntil"));
        let mt = &k["missingTriesUntil"];
        assert_eq!(ask(&m, json!({ "q": "missingTriesUntil", "kind": kind, "triesUntil": null, "now": mt["now"] })), mt["result"], "{}", at("missing"));
        let set = json!(mt["now"].as_i64().unwrap() + 1);
        assert_eq!(ask(&m, json!({ "q": "missingTriesUntil", "kind": kind, "triesUntil": set, "now": mt["now"] })), mt["givenSet"], "{}", at("missing set"));
        assert_eq!(ask(&m, json!({ "q": "quietAfterFor", "kind": kind })), k["quietAfter"], "{}", at("quietAfter"));
        for (send, chan, rev) in [("send", "channelsSend", false), ("revoke", "channelsRevoke", true)] {
            assert_eq!(ask(&m, json!({ "q": "wakeFor", "kind": kind, "revoke": rev })), k["wake"][send], "{}", at("wake"));
            assert_eq!(ask(&m, json!({ "q": "wakeChannels", "kind": kind, "revoke": rev })), k["wake"][chan], "{}", at("channels"));
        }
    }
    for c in v["knownKind"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "knownKind", "name": c["input"] })), c["result"], "knownKind {}", c["input"]);
    }
    for c in v["tryingEnded"].as_array().unwrap() {
        assert_eq!(ask(&m, json!({ "q": "tryingEnded", "triesUntil": c["triesUntil"], "now": c["now"] })), c["result"], "tryingEnded {c}");
    }
    assert_eq!(ask(&m, json!({ "q": "longestDeadlineMs" })), v["longestDeadlineMs"]);
}

/// The adapter's two phases: asked without `hold`, the face names the cases
/// where the row consults an absence; then the contact card's answer comes along.
fn held(m: &AppModel, q: &str, c: &Value, now: Option<&Value>) -> Value {
    let mut ask_v = json!({ "q": q, "kind": c["kind"], "target": c["target"], "triesUntil": c["triesUntil"], "attempts": c["attempts"] });
    if let Some(n) = now {
        ask_v["now"] = n.clone();
    }
    let first = ask(m, ask_v.clone());
    if first.get("needsHold") == Some(&json!(true)) {
        ask_v["hold"] = c["hold"].clone();
        return ask(m, ask_v);
    }
    first
}

#[test]
fn every_held_end_as_the_web_held_it() {
    let (v, m) = (file("delivery-held.json"), model());
    let nows = v["now"].as_array().unwrap();
    let mut asked = 0;
    for c in v["cases"].as_array().unwrap() {
        let first = ask(&m, json!({ "q": "heldTriesUntil", "kind": c["kind"], "target": c["target"], "triesUntil": c["triesUntil"], "attempts": c["attempts"] }));
        if first.get("needsHold").is_some() {
            asked += 1;
        }
        assert_eq!(held(&m, "heldTriesUntil", c, None), c["held"], "held {c}");
        for (i, now) in nows.iter().enumerate() {
            assert_eq!(held(&m, "tryingEndedFor", c, Some(now)), c["ended"][i], "ended at {now}: {c}");
        }
    }
    assert!(asked > 0, "the face never asked for the absence");
}
