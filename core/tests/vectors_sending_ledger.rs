//! The sending ledger through card 0's part `delivery` (4454p) against the
//! web app's own runs (`vectors/sending-ledger.json`, written by
//! `scripts/native-shared/vectors/sending-ledger.ts` before the web ran it on
//! the core): the write-behind (what the store holds after each step, when
//! the waiting list is stored, the stored text moving on), adopting another
//! identity's ledger, dropping records, the change notes and the device-sync
//! changes; merge and ended targets over pairs of records.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/sending-ledger.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn text(v: Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

fn stored(store: &MemoryStore) -> Value {
    match store.get(&keys::AREGOLAND_SENDING_LEDGER).unwrap() {
        Some(b) => Value::String(String::from_utf8(b).unwrap()),
        None => Value::Null,
    }
}

#[test]
fn every_step_writes_and_announces_as_the_web_did() {
    let v = vectors();
    for sc in v["scenarios"].as_array().unwrap() {
        let store = Arc::new(MemoryStore::default());
        let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
        let mut armed = false;
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let a: Value = serde_json::from_str(st["args"].as_str().unwrap()).unwrap();
            let at = format!("{} step {i} ({})", sc["name"], a["op"]);
            let now = a["now"].clone();
            let act = |m: &mut AppModel, x: Value| text(m.act(Card::App, json!({ "delivery": x })).unwrap());
            let done = match a["op"].as_str().unwrap() {
                "parked" | "reached" => Some(act(&mut m, json!({ "op": a["op"], "id": a["id"], "target": a["target"], "receipt": a["receipt"], "now": now }))),
                "ended" => Some(act(&mut m, json!({ "op": "ended", "target": a["target"], "receipt": a["receipt"], "now": now }))),
                "adopt" => Some(act(&mut m, json!({ "op": "adopt", "raw": a["raw"].to_string(), "identity": a["identity"] }))),
                "drop" => Some(act(&mut m, json!({ "op": "drop", "ids": a["ids"] }))),
                "flush" => Some(act(&mut m, json!({ "op": "flush" }))),
                "timer" => {
                    // The web fired every timer; the ledger's own is its flush, if one was arranged.
                    if armed { Some(act(&mut m, json!({ "op": "flush" }))) } else { None }
                }
                "foreign" => {
                    store.put(&keys::AREGOLAND_SENDING_LEDGER, a["text"].as_str().unwrap().as_bytes()).unwrap();
                    None
                }
                "read" => {
                    // The text itself: a record's member order is part of its stored form.
                    let d = act(&mut m, json!({ "op": "ledgerGet", "id": a["id"] }));
                    assert_eq!(json!(serde_json::to_string(&d["ret"]).unwrap()), json!(serde_json::to_string(&serde_json::from_str::<Value>(st["result"].as_str().unwrap()).unwrap()).unwrap()), "{at}");
                    Some(d)
                }
                "pot" => {
                    let d = act(&mut m, json!({ "op": "ledgerPot" }));
                    assert_eq!(d["ret"], serde_json::from_str::<Value>(st["result"].as_str().unwrap()).unwrap(), "{at}");
                    Some(d)
                }
                other => panic!("unknown op {other}"),
            };
            if let Some(d) = &done {
                if d["dropped"] == true || a["op"] == "flush" || a["op"] == "timer" {
                    armed = false;
                }
                if d["schedule"] == true {
                    armed = true;
                }
                if !matches!(a["op"].as_str(), Some("flush" | "timer" | "read" | "pot")) {
                    assert_eq!(d["changed"] == true, st["events"].as_u64().unwrap() > 0, "{at}: change note");
                }
                if matches!(a["op"].as_str(), Some("ended" | "adopt" | "drop")) {
                    assert_eq!(d["ret"], st["result"], "{at}: answer");
                }
                let sync: Vec<Value> = d["sync"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|o| match o["op"].as_str().unwrap() {
                        "upsert" => json!(["upsert", "sending_ledger", o["value"]["id"], serde_json::to_string(&o["value"]).unwrap()]),
                        _ => json!(["remove", "sending_ledger", o["id"], null]),
                    })
                    .collect();
                let want: Vec<Value> = st["sync"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| {
                        let mut x = x.clone();
                        if let Some(s) = x[3].as_str() {
                            x[3] = json!(serde_json::to_string(&serde_json::from_str::<Value>(s).unwrap()).unwrap());
                        }
                        x
                    })
                    .collect();
                assert_eq!(json!(sync), json!(want), "{at}: device sync");
            }
            assert_eq!(stored(&store), st["stored"], "{at}: stored text");
        }
    }
}

#[test]
fn merges_and_ended_targets_as_the_web_gave_them() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in v["merges"].as_array().unwrap() {
        let got = m.query(Card::App, json!({ "delivery": { "q": "merge", "mine": c["mine"], "theirs": c["theirs"] } })).unwrap();
        assert_eq!(got, c["ret"], "{c}");
    }
    for c in v["ended"].as_array().unwrap() {
        let rec: Value = serde_json::from_str(c["record"].as_str().unwrap()).unwrap();
        let q = if rec.is_null() { json!({ "q": "endedTargets", "record": null }) } else { json!({ "q": "endedTargets", "record": c["record"] }) };
        let got = m.query(Card::App, json!({ "delivery": q })).unwrap();
        assert_eq!(got, c["ret"], "{c}");
    }
}
