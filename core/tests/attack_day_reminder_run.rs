//! Attacks on card 5's local reminder runner round (4460bq,
//! `core/src/cards/day/reminder_tick.rs`): a switched-off reminder never
//! fires, quiet hours never fire, a hidden title never leaks the
//! appointment's words, a long plan is read once.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let c = json!({ "reminders": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

fn rem(id: &str) -> Value {
    json!({ "eventId": id, "fireAt": 1, "title": "Zahnarzt", "body": "14:00" })
}

#[test]
fn switched_off_and_quiet_never_fire() {
    let r = rig();
    for (push, reminders) in [(false, true), (true, false), (false, false)] {
        let plan = ask(&r, "tickPlan", json!({ "show": [rem("a")], "drop": [rem("a")], "push": push, "reminders": reminders, "quietEnd": null }));
        assert_eq!(plan, json!({ "do": "drop", "remove": ["a"] }), "push {push} reminders {reminders}");
    }
    let plan = ask(&r, "tickPlan", json!({ "show": [rem("a")], "drop": [rem("a"), rem("b")], "push": true, "reminders": true, "quietEnd": 99 }));
    assert_eq!(plan["do"], json!("defer"));
    assert_eq!(plan["remove"], json!(["b"]), "what is shown is kept for the quiet period's end");
}

#[test]
fn a_hidden_title_never_leaks() {
    let r = rig();
    for named in [json!(false), json!(0), json!(""), Value::Null] {
        let shown = ask(&r, "shownText", json!({ "text": { "title": "Zahnarzt", "body": "14:00" }, "named": named, "generic": "Erinnerung" }));
        assert_eq!(shown, json!({ "title": "Erinnerung", "body": "", "toast": "Erinnerung" }), "named {named}");
    }
}

#[test]
fn a_long_plan() {
    let r = rig();
    let all: Vec<Value> = (0..20_000).map(|i| rem(&format!("e{i}"))).collect();
    let half: Vec<Value> = all.iter().step_by(2).cloned().collect();
    let started = std::time::Instant::now();
    let plan = ask(&r, "tickPlan", json!({ "show": half, "drop": all, "push": true, "reminders": true, "quietEnd": 5 }));
    assert_eq!(plan["remove"].as_array().unwrap().len(), 10_000);
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}
