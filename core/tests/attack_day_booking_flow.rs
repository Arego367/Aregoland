//! Attacks on card 5's booking flow (4460av, `core/src/cards/day/booking_flow.rs`):
//! nothing is relayed to the house's placeholder, a stranger's pull gets
//! nothing and a Gast's only the empty view, a Gast's booking is never
//! applied, a booking by someone else never settles a member's counter
//! proposal, I am never among those whose view is due, long member lists
//! are read once.

mod people_rig;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::Store;
use aregoland_core::viewmodel::Card;
use people_rig::rig;
use serde_json::{json, Value};

fn call(r: &mut people_rig::Rig, act: bool, q: &str, args: Value) -> Value {
    let c = json!({ "bookings": { "q": q, "args": args.to_string() } });
    let t = if act { r.m.act(Card::Day, c) } else { r.m.query(Card::Day, c) }.expect("an answer");
    let v: Value = serde_json::from_str(t.as_str().unwrap()).unwrap();
    v["v"].clone()
}

fn ask(r: &people_rig::Rig, q: &str, args: Value) -> Value {
    let c = json!({ "bookings": { "q": q, "args": args.to_string() } });
    let t = r.m.query(Card::Day, c).expect("an answer");
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

#[test]
fn never_to_the_placeholder_and_never_a_strangers_pull() {
    let r = rig();
    assert_eq!(ask(&r, "relayTo", json!({ "target": "aregoland" })), json!(false));
    assert_eq!(ask(&r, "relayTo", json!({ "target": "m1" })), json!(true));
    let pull = json!({ "kind": "request_sync", "requesterId": "x", "spaceId": "h" });
    assert_eq!(ask(&r, "relayPlan", json!({ "msg": pull }))["need"], json!("x"), "card 6 is asked first");
    assert_eq!(ask(&r, "relayPlan", json!({ "msg": pull, "member": false, "visible": true })), json!({ "do": "none" }));
    assert_eq!(ask(&r, "relayPlan", json!({ "msg": pull, "member": true, "visible": false })), json!({ "do": "answer", "empty": true }));
    for kind in ["book_slot", "submit_request"] {
        let msg = json!({ "kind": kind, "spaceId": "h", "memberId": "g", "requestedBy": "g" });
        assert_eq!(ask(&r, "relayPlan", json!({ "msg": msg, "visible": false })), json!({ "do": "distribute" }), "{kind}: a Gast's change is never applied");
    }
    let view = ask(&r, "forViewers", json!({ "msgs": [{ "to": "g", "message": { "kind": "sync", "templates": [{ "id": "t" }] } }], "visible": [false], "spaceId": "h", "moderatorId": "m" }));
    assert_eq!(view[0]["message"]["templates"], json!([]), "a Gast sees no template");
}

#[test]
fn someone_elses_booking_settles_nothing() {
    let mut r = rig();
    let t = json!([{ "id": "t", "createdBy": "m", "slots": [{ "id": "s1", "status": "booked", "bookedBy": "b" }] }]);
    let q = json!([{ "id": "q", "templateId": "t", "requestedBy": "a", "status": "counter", "counterSlotId": "s1" }]);
    r.store.raw_put(&LocalKey::known("aregoland_booking_templates").unwrap(), Some(&t.to_string()));
    r.store.raw_put(&LocalKey::known("aregoland_booking_requests").unwrap(), Some(&q.to_string()));
    assert_eq!(call(&mut r, true, "settleCounter", json!({ "templateId": "t", "slotId": "s1", "memberId": "a" })), json!(false));
    assert_eq!(call(&mut r, true, "settleCounter", json!({ "templateId": "t", "slotId": "s1", "memberId": "b" })), json!(false), "b proposed nothing");
    let held = r.store.inner.get(&LocalKey::known("aregoland_booking_requests").unwrap()).unwrap().unwrap();
    assert_eq!(String::from_utf8(held).unwrap(), q.to_string(), "the request stays a counter proposal");
}

#[test]
fn never_me_and_long_lists() {
    let r = rig();
    let members: Vec<Value> = (0..20_000).map(|i| json!({ "deviceId": format!("d{i}"), "role": "member", "roles": ["b", "a"] })).collect();
    let started = std::time::Instant::now();
    let sigs = ask(&r, "memberSigs", json!({ "members": members }));
    assert_eq!(sigs.as_array().unwrap().len(), 20_000);
    assert_eq!(sigs[0], json!(["d0", "member|a,b"]));
    let due = ask(&r, "changed", json!({ "before": [], "now": sigs, "myId": "d7" }));
    assert_eq!(due.as_array().unwrap().len(), 19_999, "everyone new but me");
    assert!(!due.as_array().unwrap().contains(&json!("d7")));
    assert_eq!(ask(&r, "changed", json!({ "before": sigs, "now": sigs, "myId": "d7" })), json!([]));
    assert!(started.elapsed().as_secs() < 30, "{:?}", started.elapsed());
}
