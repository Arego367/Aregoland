//! The Menschen list order and small rows (cover 4458, piece 4458ac) against
//! the web app's vectors (people-list-order.json; writer
//! `scripts/native-shared/vectors/people-list-order.ts`, written before the
//! web asked the core): card 4's part `listOrder` sorts every tab mode in the
//! web's order (the names ranked by the platform's collation the step
//! recorded), builds the new tab and the Bitte row, and empties the very
//! previews the 539a guard emptied.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

fn text(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

#[test]
fn the_list_order_step_by_step() {
    let v = vectors("list-order");
    let r = rig();
    let ask = |q: Value| r.ask("listOrder", q).unwrap();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("list-order {} step {i} {}", sc["name"], st["op"]);
            let f = &st["in"];
            let ret = text(&st["ret"]);
            match st["op"].as_str().unwrap() {
                "sort" | "sortMenschen" => {
                    let entries: Vec<Value> = serde_json::from_str(st["entries"].as_str().unwrap()).unwrap();
                    let collated: Vec<String> = serde_json::from_value(f["collated"].clone()).unwrap();
                    let rows: Vec<Value> = entries
                        .iter()
                        .map(|e| {
                            let rank = collated.iter().position(|n| n == e["name"].as_str().unwrap()).unwrap();
                            json!([e.get("missedCallCount"), e.get("unreadCount"), e["lastActivity"].get("timestamp"), e.get("lastCallAt"), rank])
                        })
                        .collect();
                    let mode = if st["op"] == json!("sort") { st["mode"].clone() } else { json!("activity") };
                    assert_eq!(ask(json!({ "q": "sort", "mode": mode, "rows": rows })), ret, "{at}");
                }
                "newTab" => {
                    let id = ret["id"].as_str().unwrap();
                    let rand = id.rsplit('-').next().unwrap();
                    let got = text(&ask(json!({ "q": "newTab", "label": st["label"], "now": st["now"], "rand": rand })));
                    assert_eq!(got, ret, "{at}");
                }
                "bitte" => {
                    let b: Value = serde_json::from_str(st["b"].as_str().unwrap()).unwrap();
                    let got = text(&ask(json!({ "q": "bitte", "deviceId": b["deviceId"], "name": f["name"], "askedAt": b["askedAt"] })));
                    assert_eq!(got, ret, "{at}");
                }
                "build" => {
                    let mut pre: Vec<Value> = serde_json::from_str(f["pre"].as_str().unwrap()).unwrap();
                    let types: Vec<Value> = pre.iter().map(|e| e["lastActivity"]["type"].clone()).collect();
                    let clear = ask(json!({ "q": "guard", "types": types, "control": f["control"] }));
                    for i in clear.as_array().unwrap() {
                        pre[i.as_u64().unwrap() as usize]["lastActivity"].as_object_mut().unwrap().remove("preview");
                    }
                    assert_eq!(Value::Array(pre), ret, "{at}");
                    for (id, pair) in f["names"].as_object().unwrap() {
                        let name = ask(json!({ "q": "rowName", "named": pair[0], "unknown": f["unknown"], "peer": pair[1] }));
                        assert!(ret.as_array().unwrap().iter().filter(|e| e["id"] == json!(id)).all(|e| e["name"] == name), "{at}: {id}");
                    }
                }
                _ => {}
            }
            checked += 1;
        }
    }
    assert!(checked > 10, "too few steps: {checked}");
}
