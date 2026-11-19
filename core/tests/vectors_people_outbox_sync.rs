//! The contact outbox travelling to the own devices (cover 4458, piece
//! 4458aa) against the web app's vectors (people-outbox-sync.json; writer
//! `scripts/native-shared/vectors/people-outbox-sync.ts`, written before the
//! web asked the core): card 4's part `outbox` answers which jobs travel and
//! as what, the figures, the mirror (what went out to the own devices, in the
//! web's order, never while a sister's job is taken in), and the plans for a
//! sister's job — over the store each step left.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const OUTBOX: &str = "aregoland_contact_outbox";

fn text(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn jobs(store: &Value) -> Vec<Value> {
    store.get(OUTBOX).and_then(|v| v.as_str()).map(|t| serde_json::from_str(t).unwrap()).unwrap_or_default()
}

#[test]
fn the_outbox_travels_step_by_step() {
    let v = vectors("outbox-sync");
    let r = rig();
    let ask = |q: Value| r.ask("outbox", q).unwrap();
    let mut wired = false;
    let mut mirrored: Vec<(String, String)> = Vec::new();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let mut before = Value::Null;
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("outbox-sync {} step {i} {}", sc["name"], st["op"]);
            let after = &st["after"]["store"];
            let ret = text(&st["ret"]);
            let sent = st["sent"].as_array().cloned().unwrap_or_default();
            // The core reads the store as the step before left it.
            r.raw(OUTBOX, before.get(OUTBOX).unwrap_or(&Value::Null));
            let op = st["op"].as_str().unwrap();
            match op {
                "tables" => {
                    let t = ask(json!({ "q": "tables" }));
                    for k in ["maxAgeMs", "wakeGapMs", "max"] {
                        assert_eq!(t[k].as_f64(), ret[k].as_f64(), "{at}: {k}");
                    }
                }
                "travels" => assert_eq!(ask(json!({ "q": "travels", "item": st["item"] })), ret, "{at}"),
                "travelling" => assert_eq!(text(&ask(json!({ "q": "travelling" }))), ret, "{at}"),
                "init" if !wired => {
                    wired = true;
                    // `initContactOutboxSync` notes what stands as mirrored, in the core's own texts.
                    let m = ask(json!({ "q": "mirror", "mirrored": [] }));
                    mirrored = m["entries"].as_array().unwrap().iter().map(|e| (s(&e[0]), s(&e[1]))).collect();
                }
                "adopt" => {
                    let plan = ask(json!({ "q": "adopt", "item": st["item"] }));
                    match plan["do"].as_str().unwrap() {
                        "none" => {
                            assert_eq!(ret, json!(false), "{at}");
                            assert_eq!(jobs(after), jobs(&before), "{at}: nothing changes");
                        }
                        "add" => {
                            let item: Value = serde_json::from_str(st["item"].as_str().unwrap()).unwrap();
                            let present = jobs(after).iter().any(|j| j["kind"] == item["kind"] && j["targetDeviceId"] == item["targetDeviceId"]);
                            assert_eq!(ret, json!(present), "{at}");
                        }
                        _ => {
                            assert_eq!(ret, json!(true), "{at}");
                            let item: Value = serde_json::from_str(st["item"].as_str().unwrap()).unwrap();
                            let tables = ask(json!({ "q": "tables" }));
                            let here = jobs(after).into_iter().find(|j| j["kind"] == item["kind"] && j["targetDeviceId"] == item["targetDeviceId"]).unwrap();
                            assert_eq!(here["triesUntil"].as_f64().unwrap(), plan["at"].as_f64().unwrap() + tables["maxAgeMs"].as_f64().unwrap(), "{at}: the restarted deadline");
                        }
                    }
                }
                "forget" => {
                    let plan = ask(json!({ "q": "forget", "potId": st["id"] }));
                    if plan.is_null() || plan["present"] == json!(false) {
                        assert_eq!(ret, json!(false), "{at}");
                    } else {
                        assert_eq!(ret, json!(true), "{at}");
                        assert!(!jobs(after).iter().any(|j| j["kind"] == plan["kind"] && j["targetDeviceId"] == plan["target"]), "{at}");
                    }
                }
                _ => {}
            }
            // After every write the mirror runs over the store it left (once the pot is wired).
            if wired && matches!(op, "add" | "remove" | "wake" | "restart" | "adopt" | "forget") {
                r.raw(OUTBOX, after.get(OUTBOX).unwrap_or(&Value::Null));
                let m = ask(json!({ "q": "mirror", "mirrored": mirrored.iter().map(|(a, b)| json!([a, b])).collect::<Vec<_>>() }));
                mirrored = m["entries"].as_array().unwrap().iter().map(|e| (s(&e[0]), s(&e[1]))).collect();
                let quiet = matches!(op, "adopt" | "forget");
                let mut want: Vec<Value> = Vec::new();
                if !quiet {
                    for t in m["upsert"].as_array().unwrap() {
                        let so = ask(json!({ "q": "syncOf", "item": t }));
                        want.push(json!({ "op": "upsert", "id": so["id"], "updatedAt": so["at"], "item": text(t) }));
                    }
                    for id in m["remove"].as_array().unwrap() {
                        want.push(json!({ "op": "remove", "id": id }));
                    }
                }
                assert_eq!(sent, want, "{at}: what went to the own devices");
            } else {
                assert!(sent.is_empty(), "{at}: sent without a write");
            }
            before = after.clone();
            checked += 1;
        }
    }
    assert!(checked > 30, "too few steps: {checked}");
}
