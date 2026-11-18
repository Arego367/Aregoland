//! The Menschen search (cover 4458, piece 4458d) against the web app's
//! vectors (people-search.json; writer `scripts/native-shared/vectors/people-search.ts`,
//! written before the web ran it on the core): every search through card
//! 4's part `search` as `menschen-search.ts` asks it — the stores laid as the
//! writer laid them, what other cards and the platform answered taken from
//! the step (`in`: the proven index's inputs, the hidden chats and calls,
//! each call's date and time as printed); the same people, rooms, messages
//! (in order, with every member) and calls.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

/// `isCallLogEntry` of `calls.ts` — the web's validation, which stays there.
fn valid_call(e: &Value) -> bool {
    e["id"].is_string()
        && e["contactId"].is_string()
        && e["timestamp"].is_number()
        && matches!(e["callType"].as_str(), Some("audio" | "video"))
        && matches!(e["direction"].as_str(), Some("incoming" | "outgoing" | "missed"))
}

#[test]
fn the_menschen_search_step_by_step() {
    let v = vectors("search");
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 60, "too few steps");
    let r = rig();
    for (i, step) in steps.iter().enumerate() {
        let at = format!("search step {i} {} {}", step["op"], step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        match step["op"].as_str().unwrap() {
            "raw" => r.raw(step["key"].as_str().unwrap(), &step["value"]),
            "family" | "total" => {}
            "search" => {
                let inp = &step["in"];
                let calls: Vec<Value> = r
                    .seen("aregoland_call_log")
                    .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                    .and_then(|v| v.as_array().cloned())
                    .unwrap_or_default()
                    .into_iter()
                    .filter(valid_call)
                    .collect();
                let entries = step["entries"].as_array().unwrap();
                let slim: Vec<Value> = entries.iter().map(|e| json!({ "id": e["id"], "kind": e["kind"], "name": e["name"] })).collect();
                let mut q = json!({
                    "q": "run",
                    "query": step["query"].to_string(),
                    "entries": Value::Array(slim).to_string(),
                    "hiddenChats": inp["hiddenChats"],
                    "throwChats": [],
                    "calls": Value::Array(calls.clone()).to_string(),
                    "hiddenCalls": inp["calls"].as_array().unwrap().iter().map(|c| c["hidden"].clone()).collect::<Vec<_>>(),
                    "when": inp["calls"].as_array().unwrap().iter().map(|c| c["when"].clone()).collect::<Vec<_>>(),
                });
                for k in ["rosters", "verbund", "pairs"] {
                    q[k] = inp["persons"][k].clone();
                }
                let out = r.ask("search", q).unwrap_or_else(|e| panic!("{at}: {e}"));
                let pick = |k: &str| -> Vec<Value> { out[k].as_array().unwrap().iter().map(|n| entries[n.as_u64().unwrap() as usize].clone()).collect() };
                let ret = &step["ret"];
                assert_eq!(Value::Array(pick("people")), ret["people"], "{at}: people");
                assert_eq!(Value::Array(pick("rooms")), ret["rooms"], "{at}: rooms");
                let messages: Value = serde_json::from_str(out["messages"].as_str().unwrap()).unwrap();
                assert_eq!(messages, ret["messages"], "{at}: messages");
                let got: Vec<Value> = out["calls"].as_array().unwrap().iter().map(|n| json!({ "call": calls[n.as_u64().unwrap() as usize] })).collect();
                assert_eq!(Value::Array(got), ret["calls"], "{at}: calls");
            }
            other => panic!("{at}: unknown op {other}"),
        }
    }
}
