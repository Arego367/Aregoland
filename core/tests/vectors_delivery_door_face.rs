//! Card 0's part `delivery`, the door (4454af), against the web app's own
//! runs: every door case of `vectors/delivery-store.json` (writer
//! `scripts/native-shared/vectors/delivery-store.ts`: each kind on each wire —
//! taken, refused, parked false, unpark and wake throwing, a bare wire, the
//! revoke way, a receipt id of its own) driven through the JSON face the
//! adapter `delivery-pipeline.ts` drives — `doorStart`, then `doorNext`,
//! answering each `mint` with the id the web drew for that target — must
//! make the same calls on the wire in the same order and reach the same
//! outcome. The probe's reports (`sent`) are no calls on the wire.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    match m.act(Card::App, json!({ "delivery": a })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

fn has(list: &[Value], k: &str) -> bool {
    list.iter().any(|x| x == k)
}

#[test]
fn every_door_case_through_the_face_as_the_web_door_did_it() {
    let v = vectors();
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut cases = 0;
    for c in v["doors"].as_array().unwrap() {
        let kind = c["kind"].as_str().unwrap();
        if c.get("serverRelayThrows").is_some() {
            let refused = m.act(Card::App, json!({ "delivery": { "op": "doorStart", "kind": kind, "targets": [], "has": {}, "now": 0 } })).is_err();
            assert!(refused, "{kind}: server-relay goes past the door");
            continue;
        }
        let w = &c["wire"];
        let name = format!("{kind}/{}", w["name"].as_str().unwrap());
        let list = w["has"].as_array().unwrap();
        let calls = c["calls"].as_array().unwrap();
        let targets = c["outcome"]["targets"].clone();
        let acks: Vec<Value> = if has(list, "acknowledges") { w["acknowledges"].as_array().unwrap().clone() } else { vec![] };
        let start = act(&mut m, json!({ "op": "doorStart", "kind": kind, "targets": targets, "same": [], "acknowledges": acks,
            "receiptId": c["request"]["receiptId"], "revoke": c["request"]["revoke"],
            "has": { "ensure": has(list, "ensure"), "park": has(list, "park"), "unpark": has(list, "unpark"), "awaitSpread": has(list, "awaitSpread"),
                     "note": has(list, "note"), "wake": has(list, "wake"), "mirror": has(list, "mirror") }, "now": 0 }));
        let door = start["door"].clone();
        let mut r = start;
        let mut got: Vec<Value> = Vec::new();
        let in_list = |k: &str, t: &Value| w[k].as_array().unwrap().iter().any(|x| x == t);
        loop {
            let s = r["step"].clone();
            let t = s["target"]["deviceId"].clone();
            let mut answer = Value::Null;
            match s["do"].as_str().unwrap() {
                "finished" => break,
                "mirror" => {
                    got.push(json!({ "call": "mirror" }));
                    answer = json!(!w["mirrorThrows"].as_bool().unwrap());
                }
                "ensure" => got.push(json!({ "call": "ensure", "target": t })),
                "park" => {
                    got.push(json!({ "call": "park", "target": t, "ack": s["ack"] }));
                    answer = json!(!in_list("parkFalse", &t));
                }
                "note" => got.push(json!({ "call": "note", "target": t, "phase": s["phase"] })),
                "send" => {
                    got.push(json!({ "call": "send", "target": t, "ack": s["ack"] }));
                    answer = json!(in_list("sendOk", &t));
                }
                "unpark" => {
                    got.push(json!({ "call": "unpark", "target": t, "ack": s["ack"] }));
                    answer = json!(!w["unparkThrows"].as_bool().unwrap());
                }
                "wake" => {
                    got.push(json!({ "call": "wake", "target": t, "how": s["how"] }));
                    answer = json!(!in_list("wakeThrows", &t));
                }
                "sent" => {}
                // The id the web drew for this target: the first it showed on the wire.
                "mint" => {
                    answer = calls.iter().find(|x| x["target"] == t && x["ack"].is_string()).map(|x| x["ack"].clone()).unwrap_or(json!("unminted"));
                }
                other => panic!("{name}: unexpected {other}"),
            }
            r = act(&mut m, json!({ "op": "doorNext", "door": door, "answer": answer, "now": 0 }));
        }
        assert_eq!(&got, calls, "{name}: the calls on the wire");
        let (o, want) = (&r["outcome"], &c["outcome"]);
        for k in ["delivered", "pendingDeviceIds", "parkedDeviceIds", "wokenDeviceIds", "heldDeviceIds", "mirrored"] {
            assert_eq!(o[k], want[k], "{name}: {k}");
        }
        cases += 1;
    }
    assert!(cases > 100, "{cases} door cases");
}
