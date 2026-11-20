//! Folding a person's second chat and counting people (cover 4458, piece
//! 4458ae) against the web app's vectors (people-fold.json; writer
//! `scripts/native-shared/vectors/people-fold.ts`, written before the web
//! asked the core): card 4's part `fold` names the target row the web wrote
//! (or that nothing folds), picks the copy of every message the merged history
//! holds, and counts the same people.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

const ME: &str = "a1a1a1a1a1a1a1a1a1a1a1a1";

fn parsed(v: Option<&Value>) -> Value {
    v.and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

#[test]
fn the_fold_step_by_step() {
    let v = vectors("fold");
    let r = rig();
    let ask = |part: &str, q: Value| r.ask(part, q).unwrap();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        let mut before = json!({});
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("fold {} step {i} {}", sc["name"], st["op"]);
            let after = st["after"]["store"].clone();
            let ret = parsed(Some(&st["ret"]));
            match st["op"].as_str().unwrap() {
                "fold" => {
                    let chats = parsed(before.get("aregoland_chats"));
                    let from = chats.as_array().unwrap().iter().find(|c| c["id"] == st["from"]).cloned().unwrap();
                    let to = st["to"].as_str().unwrap();
                    let row = ask("fold", json!({ "q": "row", "to": to, "me": ME, "identity": from.get("identityId") }));
                    let room = from["roomId"].as_str().unwrap_or("");
                    if room.is_empty() || room == to || row["row"].is_null() {
                        assert_eq!(ret, json!(false), "{at}: folds nothing");
                    } else {
                        assert_eq!(ret, json!(true), "{at}");
                        let rows = parsed(after.get("aregoland_chats"));
                        assert!(rows.as_array().unwrap().iter().any(|c| c["id"] == row["row"]), "{at}: no row {}", row["row"]);
                        let old = parsed(before.get(&format!("aregoland_msg_{room}"))).as_array().cloned().unwrap_or_default();
                        let there = parsed(before.get(&format!("aregoland_msg_{to}"))).as_array().cloned().unwrap_or_default();
                        let stamp = |m: &Value| json!({ "id": m["id"], "at": m["at"], "timestamp": m["timestamp"] });
                        let plan = ask("chats", json!({ "q": "foldPlan", "input": json!({ "old": old.iter().map(stamp).collect::<Vec<_>>(), "there": there.iter().map(stamp).collect::<Vec<_>>() }).to_string() }));
                        let order: Vec<String> = serde_json::from_value(plan["order"].clone()).unwrap();
                        let pick = ask("fold", json!({ "q": "pick", "order": order, "there": there.iter().map(|m| m["id"].clone()).collect::<Vec<_>>() }));
                        let merged: Vec<Value> = order
                            .iter()
                            .zip(pick.as_array().unwrap())
                            .map(|(id, p)| {
                                let src = if p == "there" { &there } else { &old };
                                src.iter().find(|m| m["id"] == json!(id)).cloned().unwrap()
                            })
                            .collect();
                        assert_eq!(parsed(after.get(&format!("aregoland_msg_{to}"))), Value::Array(merged), "{at}: the merged history");
                    }
                }
                "count" => {
                    let ids: Vec<String> = serde_json::from_value(st["ids"].clone()).unwrap();
                    let own: Vec<String> = serde_json::from_value(st["own"].clone()).unwrap();
                    let map = &st["map"];
                    let persons: Vec<Value> = ids.iter().map(|id| if own.contains(id) { json!(id) } else { map.get(id).cloned().unwrap_or(json!(id)) }).collect();
                    let flags: Vec<bool> = ids.iter().map(|id| own.contains(id)).collect();
                    assert_eq!(ask("fold", json!({ "q": "count", "own": flags, "persons": persons })), ret, "{at}");
                }
                _ => {}
            }
            before = after;
            checked += 1;
        }
    }
    assert!(checked > 10, "too few steps: {checked}");
}
