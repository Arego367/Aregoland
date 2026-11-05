//! The timetable's view per plan against the web app's vectors
//! (circle-timetable-view.json, 4013g; writer
//! `scripts/native-shared/vectors/circle-timetable-view.ts`, written before the
//! web ran it on the core). The scenarios replay through card 11's JSON face
//! the way the adapter (`group-timetable.ts`) calls it, with the view event
//! fired where the adapter fires it — the same answer, the same events and the
//! same stored texts.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::Card;
use people_rig::*;
use serde_json::{json, Value};

const VIEW_EVENT: &str = "aregoland-timetable-view-changed";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-timetable-view.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn arg(st: &Value, k: &str) -> Value {
    serde_json::from_str(st[k].as_str().unwrap()).unwrap()
}

#[test]
fn circle_timetable_view_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            r.now.store(st["now"].as_i64().unwrap(), Ordering::SeqCst);
            if r.common(st) {
                r.check_after("circle-timetable-view", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let mut events: Vec<String> = Vec::new();
            let got = match op {
                "view" => {
                    let v = r.m.query(Card::Circle, json!({ "groupTimetable": { "q": "view", "planId": arg(st, "planId") } })).unwrap();
                    Value::String(v.to_string())
                }
                "setView" => {
                    let v = r.m.act(Card::Circle, json!({ "groupTimetable": { "op": "setView", "planId": arg(st, "planId"), "view": arg(st, "view"), "answers": {} } })).unwrap();
                    // The adapter fires the view event on every set, stored or not.
                    events.push(VIEW_EVENT.into());
                    Value::String(v.to_string())
                }
                "forget" => {
                    r.m.act(Card::Circle, json!({ "groupTimetable": { "op": "forgetViews", "ids": arg(st, "ids"), "answers": {} } })).unwrap();
                    Value::Null
                }
                other => panic!("circle-timetable-view: no op {other}"),
            };
            assert_eq!(got, st["ret"], "circle-timetable-view {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "circle-timetable-view {name} step {i} ({op}): events");
            r.check_after("circle-timetable-view", &name, i, st);
        }
    }
    assert!(steps >= 80, "circle-timetable-view: {steps} steps");
}
