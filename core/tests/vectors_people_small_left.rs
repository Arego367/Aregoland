//! Small leftovers (cover 4458, piece 4458af) against the web app's vectors
//! (people-small-left.json; writer `scripts/native-shared/vectors/people-small-left.ts`,
//! written before the web asked the core): card 4's part `small` refuses the
//! bans the web refused, sends each wish to the endpoint the web used, means
//! the same by every answer, maps the switch to the same `accept`, and holds
//! the figures the web held.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

#[test]
fn the_small_leftovers_step_by_step() {
    let v = vectors("small-left");
    let r = rig();
    let ask = |q: Value| r.ask("small", q).unwrap();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("small-left {} step {i} {}", sc["name"], st["op"]);
            let sent = st["sent"].as_array().cloned().unwrap_or_default();
            let ret: Value = st["ret"].as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
            match st["op"].as_str().unwrap() {
                "ban" => {
                    let op = st["op2"].as_str().unwrap();
                    let may = ask(json!({ "q": "banMay", "op": op, "me": "@ME", "target": st["target"] }));
                    if may == json!(false) {
                        assert!(sent.is_empty() && ret == json!(false), "{at}: refused, yet sent");
                        checked += 1;
                        continue;
                    }
                    let wire = ask(json!({ "q": "banWire", "op": op, "me": "@ME", "target": st["target"], "ts": 1 }));
                    assert_eq!(sent[0]["path"], wire["path"], "{at}");
                    assert_eq!(sent[0]["signs"], json!([format!("ban-{op}")]), "{at}");
                    let first = st["answers"].as_array().unwrap().first().and_then(|a| a["status"].as_f64());
                    let after = ask(json!({ "q": "banAfter", "status": first }));
                    assert_eq!(after["ok"], ret, "{at}");
                    // Other waiting wishes go only after a success.
                    if sent.len() > 1 {
                        assert_eq!(after["retryOthers"], json!(true), "{at}: the other wishes");
                    }
                }
                "retry" => {
                    let answers = st["answers"].as_array().cloned().unwrap_or_default();
                    // The run stops at the first network error: no post after a null answer.
                    if let Some(n) = answers.iter().position(Value::is_null) {
                        let after = ask(json!({ "q": "banAfter", "status": null }));
                        assert_eq!(after["stop"], json!(true), "{at}");
                        assert_eq!(sent.len(), n + 1, "{at}: posted past the network error");
                    }
                }
                "policy" => {
                    let w = ask(json!({ "q": "policyWire", "kind": "post", "id": "@ME", "policy": st["p"], "ts": 1 }));
                    assert_eq!(sent[0]["accept"], w["accept"], "{at}");
                    assert_eq!(sent[0]["signs"], json!(["policy-post"]), "{at}");
                }
                "fetch" => assert_eq!(sent[0]["signs"], json!(["policy-fetch"]), "{at}"),
                "tables" => {
                    let t = ask(json!({ "q": "tables" }));
                    for k in ["declinedMs", "sweepIntervalMs", "heardRecentlyMs"] {
                        assert_eq!(t[k].as_f64(), ret[k].as_f64(), "{at}: {k}");
                    }
                }
                _ => {}
            }
            checked += 1;
        }
    }
    assert!(checked >= 10, "too few steps: {checked}");
}
