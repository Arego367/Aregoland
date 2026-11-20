//! Card 6's own-house mirror (4459i, `core/src/cards/house/sync/mirror.rs`)
//! against the web app's vectors (own-house.json; writer
//! `scripts/native-shared/vectors/own-house.ts`, written before
//! `own-house-mirror.ts` ran on the core). The content hash, the entries of
//! the wrong form and the leaves of no house replay here exactly; the scans
//! and received entries across the own devices (house states built by the
//! web) are held byte for byte through the web adapter, their rules asserted
//! in `attack_own_house.rs`.

mod house_sync_rig;

use house_sync_rig::*;
use serde_json::{json, Map, Value};

fn q(op: &str, args: Value) -> Value {
    let mut m = Map::new();
    for (k, v) in args.as_object().unwrap() {
        m.insert(k.clone(), Value::String(v.to_string()));
    }
    match ask(&rig(), &json!({}), op, m).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

#[test]
fn own_house_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/own-house.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let arg = |st: &Value, k: &str| -> Value { serde_json::from_str(st[k].as_str().unwrap()).unwrap() };
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            match st["op"].as_str().unwrap() {
                "hash" => assert_eq!(q("ownHash", json!({ "text": arg(st, "s") })), want["ret"], "{st}"),
                "applyRaw" => {
                    // As `applyOwnHouseItem` on a device that holds no house and no marks.
                    let item = arg(st, "raw");
                    let mut taken = q("ownIsItem", json!({ "item": item })) == json!(true);
                    if taken {
                        taken = if item.get("ended").is_some() {
                            q("ownEndedPlan", json!({ "item": item, "dead": false, "held": false })) == json!(true)
                        } else if item.get("left").is_some() {
                            q("ownLeftPlan", json!({ "item": item, "known": null, "row": null, "held": false }))["do"] != json!("refuse")
                        } else {
                            false
                        };
                    }
                    assert_eq!(json!(taken), want["ret"], "{st}");
                }
                "leftRaw" => {
                    let made = q("ownLeft", json!({ "spaceId": arg(st, "spaceId"), "leave": arg(st, "leave"), "now": 0 }));
                    assert_eq!(made, Value::Null, "{st}");
                    assert_eq!(want["sent"], json!([]));
                }
                _ => continue,
            }
            n += 1;
        }
    }
    assert_eq!(n, 19);
}
