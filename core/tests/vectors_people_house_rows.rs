//! The Menschen house rows (cover 4458, piece 4458ab) against the web app's
//! vectors (people-house-rows.json; writer
//! `scripts/native-shared/vectors/people-house-rows.ts`, written before the
//! web asked the core): card 4's part `houseRows`, handed the stored texts and
//! each step's facts (`in`), gives the same rows and the same hidden callers —
//! and throws where the web threw.

mod people_rig;

use people_rig::*;
use serde_json::{json, Value};

#[test]
fn the_house_rows_step_by_step() {
    let v = vectors("house-rows");
    let mut r = rig();
    let mut raw: std::collections::HashMap<String, Value> = Default::default();
    let mut checked = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        raw.clear();
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let at = format!("house-rows step {i} {}", st["op"]);
            let f = &st["in"];
            let got: Result<Value, String> = match st["op"].as_str().unwrap() {
                "raw" => {
                    let k = st["key"].as_str().unwrap().to_string();
                    r.raw(&k, &st["value"]);
                    raw.insert(k, st["value"].clone());
                    checked += 1;
                    continue;
                }
                "read" => Ok(Value::Null),
                "set" => r.act("menschen", json!({ "op": "setRoom", "id": st["id"], "patch": st["patch"] })).map_err(|e| e.to_string()),
                "rows" => r
                    .ask("houseRows", json!({
                        "q": "rows", "spaces": raw.get("aregoland_spaces"), "chats": raw.get("aregoland_space_chats"),
                        "fails": f["fails"], "unseen": f["unseen"], "textColor": f["textColor"], "words": f["words"],
                    }))
                    .map_err(|e| e.to_string()),
                "hidden" => r.ask("houseRows", json!({ "q": "hidden", "spaces": raw.get("aregoland_spaces") })).map_err(|e| e.to_string()),
                other => panic!("{at}: no op {other}"),
            };
            match &st["ret"] {
                Value::Object(o) if o.contains_key("throws") => {
                    let e = got.expect_err(&format!("{at}: the web threw"));
                    assert!(e.contains("type-error"), "{at}: {e}");
                }
                want => {
                    let got = got.unwrap_or_else(|e| panic!("{at}: {e}"));
                    let want: Value = want.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null);
                    let got: Value = match got {
                        Value::String(t) => serde_json::from_str(&t).unwrap(),
                        other => other,
                    };
                    assert_eq!(got, want, "{at}");
                }
            }
            checked += 1;
        }
    }
    assert!(checked > 20, "too few steps: {checked}");
}
