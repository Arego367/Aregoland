//! Attacks on card 5's reminder sync rules (4460br,
//! `core/src/cards/day/reminder_sync.rs`): a locked device sends nothing,
//! push switched off never leaves times at the server, a refused set is sent
//! at most five times and the remembered stamp is reset once, a long plan's
//! quiet deferrals are read once.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let c = json!({ "reminders": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

#[test]
fn locked_and_push_off_send_nothing() {
    let r = rig();
    for notif in [json!(null), json!("{\"push\":true}"), json!("kaputt")] {
        let plan = ask(&r, "passPlan", json!({ "locked": true, "notif": notif, "pushDefault": true }));
        assert_eq!(plan, json!({ "do": "locked" }), "locked with {notif}");
    }
    for notif in ["{\"push\":false}", "{\"push\":0}", "{\"push\":\"\"}"] {
        let plan = ask(&r, "passPlan", json!({ "locked": false, "notif": notif, "pushDefault": true }));
        assert_eq!(plan["do"], json!("pushOff"), "{notif}");
    }
}

#[test]
fn a_refused_set_goes_at_most_five_times() {
    let r = rig();
    let mut list: Vec<Value> = (0..1000).rev().map(|i| json!({ "id": format!("h{i}"), "fireAt": i })).collect();
    let mut sends = 0;
    loop {
        sends += 1;
        let step = ask(&r, "retryStep", json!({ "outcome": "tooLarge", "attempt": sends - 1, "expiredRetried": false, "ts": 0, "now": 0, "list": list }));
        assert!(sends <= 5, "a sixth send");
        if step["do"] != json!("halve") || step["again"] != json!(true) {
            break;
        }
        let next = step["list"].as_array().unwrap().clone();
        assert_eq!(next.len(), list.len().div_ceil(2));
        assert_eq!(next[0]["fireAt"], json!(0), "the nearest first");
        list = next;
    }
    assert_eq!(sends, 5);
    let once = ask(&r, "retryStep", json!({ "outcome": "expired", "attempt": 1, "expiredRetried": true, "ts": 1e15, "now": 0 }));
    assert_eq!(once["do"], json!("refused"), "the stamp is reset once only");
}

#[test]
fn quiet_deferrals_of_a_long_plan() {
    let r = rig();
    let now = 1_000_000_000.0_f64;
    let all: Vec<Value> = (0..20_000).map(|i| json!({ "eventId": format!("e{i}"), "fireAt": now - f64::from(i) })).collect();
    let started = std::time::Instant::now();
    let need = ask(&r, "quietDeferrals", json!({ "all": all, "windowCount": 1, "now": now }));
    let ats = need["need"].as_array().unwrap().len();
    assert_eq!(ats, 20_000);
    let ends: Vec<Value> = (0..ats).map(|i| if i % 2 == 0 { json!(now + 10.0) } else { json!(now + 20.0) }).collect();
    let got = ask(&r, "quietDeferrals", json!({ "all": all, "windowCount": 1, "now": now, "ends": ends }));
    assert_eq!(got["groups"].as_array().unwrap().len(), 2, "grouped by end");
    assert_eq!(got["picks"].as_array().unwrap().len(), 20_000);
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}
