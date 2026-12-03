//! Attacks on card 5's absence flow (4460bg, `core/src/cards/day/absence_flow.rs`):
//! nothing goes to the house's placeholder or back to the asking device, a
//! stranger's sync never replaces the list, nothing but a founder device
//! takes a report, „Krank" never leaves without its consent nor shows
//! without it, a long device list is read once.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let c = json!({ "absence": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

#[test]
fn never_to_the_placeholder_nor_back_to_me() {
    let r = rig();
    assert_eq!(ask(&r, "relayTo", json!({ "target": "aregoland" })), json!(false));
    let t = ask(&r, "pullTargets", json!({ "founderId": "f", "requesterId": "me", "founderDevices": ["me", "f", "me"] }));
    assert_eq!(t, json!(["f"]));
    let route = ask(&r, "route", json!({ "kind": "report", "spaceId": "s", "acts": false, "founderDevices": ["me", "f"], "me": "me", "absence": { "id": "a" } }));
    assert_eq!(route["to"], json!(["f"]));
    let route = ask(&r, "route", json!({ "kind": "withdraw", "spaceId": "s", "acts": false, "founderDevices": ["f"], "me": "me", "absenceId": "a" }));
    assert_eq!(route, json!({ "do": "none" }), "no withdrawal without the stored record");
}

#[test]
fn only_the_founder_writes() {
    let r = rig();
    let sync = json!({ "kind": "sync", "spaceId": "s", "senderId": "x", "absences": [] });
    assert_eq!(ask(&r, "relayPlan", json!({ "msg": sync }))["need"], json!(true), "card 6 is asked first");
    assert_eq!(ask(&r, "relayPlan", json!({ "msg": sync, "space": true, "founderSender": false })), json!({ "do": "none" }));
    for kind in ["report", "withdraw", "request_sync"] {
        let msg = json!({ "kind": kind, "spaceId": "s" });
        assert_eq!(ask(&r, "relayPlan", json!({ "msg": msg, "space": true, "founderDevice": false })), json!({ "do": "none" }), "{kind} on a member's device");
        assert_eq!(ask(&r, "relayPlan", json!({ "msg": msg, "space": false, "founderDevice": true })), json!({ "do": "none" }), "{kind} for an unknown Haus");
    }
}

#[test]
fn sick_needs_its_consent_and_long_lists() {
    let r = rig();
    assert_eq!(ask(&r, "sickConsented", json!({ "record": { "type": "sick" } })), json!(false));
    assert_eq!(ask(&r, "sickConsented", json!({ "record": { "type": "sick", "sickConsentAt": "" } })), json!(false));
    assert_eq!(ask(&r, "shownType", json!({ "absence": { "type": "sick", "sickConsentAt": 0 } })), json!("unstated"));
    let devices: Vec<Value> = (0..20_000).map(|i| json!(format!("d{i}"))).collect();
    let started = std::time::Instant::now();
    let t = ask(&r, "pullTargets", json!({ "founderId": "d0", "requesterId": "d7", "founderDevices": devices }));
    assert_eq!(t.as_array().unwrap().len(), 19_999);
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}
